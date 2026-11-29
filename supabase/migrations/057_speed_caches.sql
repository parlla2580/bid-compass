-- =========================================================
-- 057: 시장 분석·영업·업계 비교 속도 (2026-11-29)
--  · 측정: 시장 분석·영업 탭이 60초 넘게 안 뜸
--      - my_market·my_missed·my_peers 가 8~21초 걸리다 시간 초과(500) — 저장된 결과가 20시간을 넘기면 화면 요청 때 다시 계산하다 실패
--      - org_competition(기관별 경쟁) 이 '보기(view)'라 부를 때마다 개찰 1년치를 다시 집계 — 한 화면에서 10~20번 불려 DB 전체가 느려짐
--      - 영업의 계약 세부 조회가 5~11초 (품목 코드·계약일 색인 확인 필요)
--  · 고침
--    1) org_competition → 미리 집계해 둔 표(materialized view)에서 읽기. 3시간마다 새로 집계
--    2) 시장 분석·놓친 공고·업계 비교: 저장된 결과가 있으면 오래돼도 바로 돌려줌. 새로 계산은 DB 예약이 함 (시간 제한 없음)
--    3) DB 예약 'analysis-cache' 가 업계 비교까지 미리 계산 + 앞 계산이 안 끝났으면 건너뜀(겹쳐 돌며 DB를 잡지 않게)
--    4) 계약 세부 (품목 코드, 계약일) 색인이 없으면 만듦 (DB 예약으로 한 번)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

-- 1) 기관별 경쟁 — 미리 집계
create materialized view if not exists public.org_competition_mv as
  select coalesce(demand_org, org) as org,
         bid_type,
         count(*)::int as openings,
         percentile_cont(0.5) within group (order by participants)::int as median_participants
  from public.openings
  where participants >= 2
    and opened_at >= now() - interval '1 year'
    and coalesce(demand_org, org) is not null
  group by 1, 2
  having count(*) >= 3;
create unique index if not exists org_competition_mv_key on public.org_competition_mv (org, bid_type);
create or replace view public.org_competition as
  select org, bid_type, openings, median_participants from public.org_competition_mv;
grant select on public.org_competition to anon, authenticated;
revoke all on public.org_competition_mv from anon, authenticated;

select cron.schedule('org-competition', '15 */3 * * *', $job$refresh materialized view concurrently public.org_competition_mv$job$);

-- 2) 저장된 결과 우선 (오래돼도) — 없을 때만 바로 계산
create or replace function public.my_market(p_years int default 3, p_market text default null)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '25s' as $$
declare me bigint := my_verified_bizno(); k text := p_years || '|' || coalesce(p_market, ''); r jsonb;
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  select result into r from analysis_cache where bizno = me and kind = 'market' and arg = k;
  if r is not null then return r; end if;
  r := my_market_live(p_years, p_market);
  insert into analysis_cache (bizno, kind, arg, result) values (me, 'market', k, r)
  on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
  return r;
end $$;
revoke all on function public.my_market(int, text) from anon, public;
grant execute on function public.my_market(int, text) to authenticated;

create or replace function public.my_missed(p_days int default 90, p_market text default null)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '25s' as $$
declare me bigint := my_verified_bizno(); k text := p_days || '|' || coalesce(p_market, ''); r jsonb;
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  select result into r from analysis_cache where bizno = me and kind = 'missed' and arg = k;
  if r is not null then return r; end if;
  r := my_missed_live(p_days, p_market);
  insert into analysis_cache (bizno, kind, arg, result) values (me, 'missed', k, r)
  on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
  return r;
end $$;
revoke all on function public.my_missed(int, text) from anon, public;
grant execute on function public.my_missed(int, text) to authenticated;

create or replace function public.my_peers(p_months int default 12)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '25s' as $$
declare me bigint := my_verified_bizno(); m int := least(greatest(p_months, 3), 36); r jsonb;
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  select result into r from peer_cache where bizno = me and months = m;
  if r is not null then return r; end if;
  r := peers_for(me, m);
  insert into peer_cache (bizno, months, result, at) values (me, m, r, now())
  on conflict (bizno, months) do update set result = excluded.result, at = excluded.at;
  return r;
end $$;
revoke all on function public.my_peers(int) from anon, public;
grant execute on function public.my_peers(int) to authenticated;

-- 3) 미리 계산 — 시장 분석(20시간) · 놓친 공고(2시간) · 업계 비교(20시간) · 겹쳐 돌지 않게
create or replace function public.refresh_analysis_cache()
returns int language plpgsql volatile security definer set search_path = public as $$
declare b bigint; r jsonb; m text; n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_analysis_cache')) then return -1; end if; -- 앞 계산이 아직 도는 중
  for b in select distinct nullif(regexp_replace(bizno, '\D', '', 'g'), '')::bigint from company_verifications where bizno is not null loop
    continue when b is null;
    perform set_config('app.as_bizno', b::text, true);
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'market' and arg = '3|' and at > now() - interval '20 hours') then
      r := my_market_live(3, null);
      insert into analysis_cache values (b, 'market', '3|', r, now()) on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      for m in select x->>'key' from jsonb_array_elements(coalesce(r->'markets', '[]'::jsonb)) x loop
        insert into analysis_cache values (b, 'market', '3|' || m, my_market_live(3, m), now())
        on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      end loop;
      n := n + 1;
    end if;
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'missed' and arg = '90|' and at > now() - interval '2 hours') then
      insert into analysis_cache values (b, 'missed', '90|', my_missed_live(90, null), now())
      on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
    end if;
    if not exists (select 1 from peer_cache where bizno = b and months = 12 and at > now() - interval '20 hours') then
      insert into peer_cache (bizno, months, result, at) values (b, 12, peers_for(b, 12), now())
      on conflict (bizno, months) do update set result = excluded.result, at = excluded.at;
    end if;
  end loop;
  perform set_config('app.as_bizno', '', true);
  return n;
end $$;
revoke all on function public.refresh_analysis_cache() from anon, authenticated, public;

-- 지금 한 번 (1분 안, 스스로 예약 삭제)
select cron.schedule('analysis-cache-now', '* * * * *',
  $job$select public.refresh_analysis_cache(); select cron.unschedule('analysis-cache-now');$job$);

-- 4) 계약 세부 색인 (이미 있으면 그대로) — 큰 표라 DB 예약으로 한 번
select cron.schedule('idx-contract-lines', '* * * * *',
  $job$create index if not exists contract_lines_code_date_idx on public.contract_lines (code, contract_date desc); select cron.unschedule('idx-contract-lines');$job$);

-- 확인: 기관별 경쟁 집계 수 · 계약 세부 색인 여부 · 예약 목록
select (select count(*) from public.org_competition_mv) as org_competition_rows,
       exists (select 1 from pg_indexes where indexname = 'contract_lines_code_date_idx') as contract_lines_idx,
       (select string_agg(jobname, ', ' order by jobname) from cron.job
         where jobname in ('org-competition', 'analysis-cache', 'analysis-cache-now', 'idx-contract-lines')) as jobs;

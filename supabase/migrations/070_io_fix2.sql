-- =========================================================
-- 070: 디스크 I/O 줄이기 3 (2026-12-01, 063 결과)
--  063 에서 확인한 것
--   · 분석 미리 계산(analysis-cache)이 24시간 8회 모두 실패 · 매번 120.0초에서 끊김
--     → 059 의 '함수 안 제한 15분'이 pg_cron 에서는 적용되지 않음(이미 시작된 실행의 2분 제한은 그대로)
--   · 시장 월별 집계(seg-months) 첫 실행 실패 (49초 — 시간 제한은 아님, 원인은 아래 확인 표의 오류 문구)
--   · 투찰 순위 대기 목록 조회 시간 초과가 이틀째 — 과거분으로 대기 목록이 커짐
--   · 063 의 '쿼리별 차이'는 같은 쿼리가 두 줄로 기록된 경우 계산이 틀림 → 통계를 지금 0으로 맞추고 내일 그대로 읽음
--  바꾸는 것
--   1) 분석 미리 계산: 예약 명령에서 먼저 'set statement_timeout' (명령 단위 제한은 이렇게 바꿔야 함) · 한 번에 1개 회사 · 시장 나누기는 상위 3개까지 · 매시 37분
--   2) seg-months: 임시 표 없이 바로 넣음 · 예약 명령에도 제한 15분
--   3) 투찰 순위 대기 목록 전용 색인 — 수집기 조회 조건(details_fetched=false 이고 상태가 개찰완료이거나 비어 있음)과 똑같이
--   4) 쿼리 통계 0으로 (권한이 없으면 건너뜀) · 063 은 내일 '0으로 맞춘 뒤 24시간'을 그대로 보여 줌
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

-- 1) 분석 미리 계산 — 한 번에 1개 회사, 시장 나누기 상위 3개
create or replace function public.refresh_analysis_cache()
returns int language plpgsql volatile security definer set search_path = public
set statement_timeout = '15min' as $$
declare b bigint; r jsonb; m text; n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_analysis_cache')) then return -1; end if;
  for b in
    select x.b from (
      select distinct nullif(regexp_replace(v.bizno, '\D', '', 'g'), '')::bigint as b
      from company_verifications v join auth.users u on u.id = v.user_id
      where v.bizno is not null and u.last_sign_in_at > now() - interval '14 days'
    ) x
    where x.b is not null
    order by (select min(c.at) from analysis_cache c where c.bizno = x.b) nulls first
    limit 1
  loop
    perform set_config('app.as_bizno', b::text, true);
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'market' and arg = '3|' and at > now() - interval '20 hours') then
      r := my_market_live(3, null);
      insert into analysis_cache values (b, 'market', '3|', r, now()) on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      for m in select x->>'key' from jsonb_array_elements(coalesce(r->'markets', '[]'::jsonb)) x limit 3 loop
        insert into analysis_cache values (b, 'market', '3|' || m, my_market_live(3, m), now())
        on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      end loop;
      n := n + 1;
    end if;
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'missed' and arg = '90|' and at > now() - interval '6 hours') then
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
select cron.schedule('analysis-cache', '37 * * * *', $job$set statement_timeout = '15min'; select public.refresh_analysis_cache()$job$);

-- 2) 시장 월별 집계 — 임시 표 없이
create or replace function public.refresh_seg_months()
returns int language plpgsql volatile security definer set search_path = public
set statement_timeout = '15min' as $$
declare n int;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_seg_months')) then return -1; end if;
  delete from market_seg_months where true;
  insert into market_seg_months (seg, ym, n)
  select seg, ym, n from (
    select notice_seg(bid_type, p_code, s_code, industry_mid) as seg,
           date_trunc('month', posted_at at time zone 'Asia/Seoul')::date as ym,
           count(distinct bid_no)::int as n
    from notices
    where posted_at >= date_trunc('month', now() at time zone 'Asia/Seoul') - interval '12 months'
    group by 1, 2
  ) t where seg like '%:%';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.refresh_seg_months() from anon, authenticated, public;
select cron.schedule('seg-months', '30 19 * * *', $job$set statement_timeout = '15min'; select public.refresh_seg_months()$job$);

-- 3) 투찰 순위 대기 목록 — 조회 조건과 똑같은 부분 색인
create index if not exists openings_pending_open_idx on public.openings (opened_at desc, id desc)
  where details_fetched = false and (status = '개찰완료' or status is null);
analyze public.openings;

-- 4) 쿼리 통계 0으로 (내일 063 으로 24시간 사용량을 정확히) — 권한이 없으면 건너뜀
do $$
begin
  perform extensions.pg_stat_statements_reset();
  delete from public.ops_io_snapshot where true;
exception when others then
  raise notice '쿼리 통계 초기화 건너뜀: %', sqlerrm;
end $$;

-- 확인: 예약 · 최근 실패 이유 (seg-months · analysis-cache)
select j.jobname as "예약", j.schedule as "주기", left(j.command, 60) as "명령",
       (select left(d.return_message, 120) from cron.job_run_details d
         where d.jobid = j.jobid and d.status <> 'succeeded' order by d.start_time desc limit 1) as "최근 실패 이유"
from cron.job j where j.jobname in ('analysis-cache', 'seg-months')
union all
select '색인', '', 'openings_pending_open_idx', case when to_regclass('public.openings_pending_open_idx') is null then '없음' else '있음' end;

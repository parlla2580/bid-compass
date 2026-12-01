-- =========================================================
-- 073: 분석 미리 계산 주기 늘리기 (2026-12-01, 사용자 결정 ①안)
--  063(070 초기화 후 3시간): 읽기 24GB 중 refresh_analysis_cache 18GB(75%) · 1회(회사 1곳) 약 6GB · 356.6초
--  바꾸는 것
--   · 예약: 매시 37분 → 6시간마다 37분 (하루 4회)
--   · 회사별 시장 분석·업계 비교 다시 계산: 20시간 → 3일 (최근 3년 투찰 이력 기준이라 하루 이틀 차이는 작음)
--   · 미참여 공고(가벼움, 3시간 18회 0.25GB)는 6시간 그대로
--  계산할 회사가 없으면 바로 끝남 · 하루 최대 약 4회 × 6GB
--  되돌리기: 070 의 1) 부분을 다시 실행
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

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
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'market' and arg = '3|' and at > now() - interval '3 days') then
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
    if not exists (select 1 from peer_cache where bizno = b and months = 12 and at > now() - interval '3 days') then
      insert into peer_cache (bizno, months, result, at) values (b, 12, peers_for(b, 12), now())
      on conflict (bizno, months) do update set result = excluded.result, at = excluded.at;
    end if;
  end loop;
  perform set_config('app.as_bizno', '', true);
  return n;
end $$;
revoke all on function public.refresh_analysis_cache() from anon, authenticated, public;
select cron.schedule('analysis-cache', '37 */6 * * *', $job$set statement_timeout = '15min'; select public.refresh_analysis_cache()$job$);

-- 확인: 주기가 '37 */6 * * *' 이면 정상
select jobname as "예약", schedule as "주기" from cron.job where jobname = 'analysis-cache';

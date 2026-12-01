-- =========================================================
-- 071: seg-months 오류 수정 + 예약 실행 상태 조회 (2026-12-01, 070 결과)
--  · seg-months 실패 이유 = column reference "n" is ambiguous — 함수 변수 n 과 표의 열 n 이름이 겹침 (070 에서도 그대로였음)
--    → 변수 이름을 cnt 로
--  · ops_cron_status() — 예약 작업별 최근 24시간 실행 수·실패 수·최대 시간·마지막 상태 (오류 문구·명령은 보여 주지 않음)
--    로그인 회원만 조회 — 운영자가 SQL 편집기를 열지 않고 확인하는 용도
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

create or replace function public.refresh_seg_months()
returns int language plpgsql volatile security definer set search_path = public
set statement_timeout = '15min' as $$
declare cnt int;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_seg_months')) then return -1; end if;
  delete from market_seg_months where true;
  insert into market_seg_months (seg, ym, n)
  select t.seg, t.ym, t.c from (
    select notice_seg(x.bid_type, x.p_code, x.s_code, x.industry_mid) as seg,
           date_trunc('month', x.posted_at at time zone 'Asia/Seoul')::date as ym,
           count(distinct x.bid_no)::int as c
    from notices x
    where x.posted_at >= date_trunc('month', now() at time zone 'Asia/Seoul') - interval '12 months'
    group by 1, 2
  ) t where t.seg like '%:%';
  get diagnostics cnt = row_count;
  return cnt;
end $$;
revoke all on function public.refresh_seg_months() from anon, authenticated, public;

create or replace function public.ops_cron_status()
returns table (jobname text, schedule text, runs bigint, fails bigint, max_sec numeric, last_status text, last_at timestamptz)
language sql stable security definer set search_path = public as $$
  select j.jobname::text, j.schedule::text,
         count(d.runid), count(d.runid) filter (where d.status <> 'succeeded'),
         round(max(extract(epoch from (d.end_time - d.start_time)))::numeric, 1),
         (select d2.status::text from cron.job_run_details d2 where d2.jobid = j.jobid order by d2.start_time desc limit 1),
         (select d2.start_time from cron.job_run_details d2 where d2.jobid = j.jobid order by d2.start_time desc limit 1)
  from cron.job j left join cron.job_run_details d on d.jobid = j.jobid and d.start_time > now() - interval '24 hours'
  where auth.uid() is not null
  group by j.jobid, j.jobname, j.schedule
  order by j.jobname
$$;
revoke all on function public.ops_cron_status() from anon, public;
grant execute on function public.ops_cron_status() to authenticated;

-- 확인 (SQL 편집기는 로그인 회원이 아니라 위 함수 대신 직접): 예약별 최근 24시간
select j.jobname as "예약", count(d.runid) as "실행", count(d.runid) filter (where d.status <> 'succeeded') as "실패",
       round(max(extract(epoch from (d.end_time - d.start_time)))::numeric, 1) as "최대 초"
from cron.job j left join cron.job_run_details d on d.jobid = j.jobid and d.start_time > now() - interval '24 hours'
group by j.jobname order by j.jobname;

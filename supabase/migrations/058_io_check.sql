-- =========================================================
-- 058: [점검] 디스크 I/O 예산 경고 (2026-11-29 Supabase 메일) — 무엇이 디스크를 많이 쓰는지
--  · 읽기 전용 점검 + 한 가지 정리: 이름이 '-now' 로 끝나는 '한 번만 도는 예약'이 남아 있으면 지움
--    (첫 문장이 실패하면 스스로 지우지 못하고 매분 다시 도는 구조라, 남아 있으면 I/O 를 크게 씀)
--  · 결과는 한 표로: 구분 · 이름 · 내용
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

do $$
declare j record;
begin
  for j in select jobname from cron.job where jobname like '%-now' or jobname = 'idx-contract-lines' loop
    perform cron.unschedule(j.jobname);
    raise notice '남은 한 번용 예약 삭제: %', j.jobname;
  end loop;
end $$;

with
jobs as (
  select '1 예약' as section, j.jobname as name,
         j.schedule || ' · ' || case when j.active then '켜짐' else '꺼짐' end as detail, 0::numeric as ord
  from cron.job j
),
runs as (
  select '2 지난 24시간 실행' as section, coalesce(j.jobname, d.jobid::text) as name,
         count(*) || '회 · 실패 ' || count(*) filter (where d.status <> 'succeeded')
         || ' · 평균 ' || round(avg(extract(epoch from (d.end_time - d.start_time)))::numeric, 1)
         || '초 · 최대 ' || round(max(extract(epoch from (d.end_time - d.start_time)))::numeric, 1) || '초' as detail,
         -sum(extract(epoch from (d.end_time - d.start_time)))::numeric as ord
  from cron.job_run_details d left join cron.job j on j.jobid = d.jobid
  where d.start_time > now() - interval '24 hours'
  group by 2
),
io as (
  select '3 디스크 많이 쓴 쿼리' as section,
         left(regexp_replace(s.query, '\s+', ' ', 'g'), 110) as name,
         s.calls || '회 · 디스크 읽기 ' || pg_size_pretty(s.shared_blks_read * 8192)
         || ' · 임시파일 ' || pg_size_pretty((s.temp_blks_read + s.temp_blks_written) * 8192)
         || ' · 쓰기 ' || pg_size_pretty((s.shared_blks_written + s.shared_blks_dirtied) * 8192)
         || ' · 총 ' || round((s.total_exec_time / 1000)::numeric) || '초' as detail,
         -(s.shared_blks_read + s.temp_blks_read + s.temp_blks_written + s.shared_blks_written)::numeric as ord
  from extensions.pg_stat_statements s
  order by ord limit 15
),
hit as (
  select '4 메모리 적중률' as section, 'heap · index' as name,
         round(100.0 * sum(heap_blks_hit) / nullif(sum(heap_blks_hit + heap_blks_read), 0), 1) || '% · '
         || round(100.0 * sum(idx_blks_hit) / nullif(sum(idx_blks_hit + idx_blks_read), 0), 1) || '%' as detail,
         0::numeric as ord
  from pg_statio_user_tables
),
since as (
  select '5 쿼리 통계 기준 시점' as section, 'pg_stat_statements' as name,
         coalesce((select stats_reset::text from extensions.pg_stat_statements_info), '알 수 없음') as detail, 0::numeric as ord
)
select section as "구분", name as "이름", detail as "내용"
from (select * from jobs union all select * from runs union all select * from io union all select * from hit union all select * from since) t
order by section, ord, name;

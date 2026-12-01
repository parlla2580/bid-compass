-- =========================================================
-- 063: [점검] 디스크 I/O — 059 이후 '하루 동안' 무엇이 디스크를 썼나 (2026-11-30 확인용)
--  · 059 에서 저장한 쿼리 통계(ops_io_snapshot)와 지금 통계의 차이 — 070 이후로는 통계를 0으로 맞춘 시각부터 그대로
--  · 예약 작업 실패 여부(지난 24시간) — 분석·영업 미리 계산이 2분 제한에 다시 걸리지 않는지
--  · 읽기 전용 (아무것도 바꾸지 않음)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

with
base as (select coalesce(min(taken_at), (select stats_reset from extensions.pg_stat_statements_info)) as at from public.ops_io_snapshot),  -- 070 이후엔 스냅숏 대신 통계 초기화 시각
d as (
  select s.queryid, s.query,
         s.calls - coalesce(o.calls, 0) as calls,
         s.shared_blks_read - coalesce(o.blks_read, 0) as rd,
         (s.temp_blks_read + s.temp_blks_written) - coalesce(o.temp_blks, 0) as tmp,
         (s.shared_blks_written + s.shared_blks_dirtied) - coalesce(o.blks_written, 0) as wr
  from extensions.pg_stat_statements s
  left join public.ops_io_snapshot o on o.queryid = s.queryid and o.taken_at = (select at from base)
),
tot as (select sum(greatest(rd, 0)) rd, sum(greatest(tmp, 0)) tmp, sum(greatest(wr, 0)) wr from d),
top as (
  select '2 디스크 많이 쓴 쿼리' as section,
         coalesce(substring(query from '"public"\."([a-z_0-9]+)"\('), substring(query from 'public\.([a-z_0-9]+)\('), left(regexp_replace(query, '\s+', ' ', 'g'), 60)) as name,
         calls || '회 · 읽기 ' || pg_size_pretty(rd * 8192) || ' · 임시 ' || pg_size_pretty(tmp * 8192) || ' · 쓰기 ' || pg_size_pretty(wr * 8192) as detail,
         -(rd + tmp + wr)::numeric as ord
  from d where rd + tmp + wr > 0 order by rd + tmp + wr desc limit 12
),
summary as (
  select '1 합계' as section,
         '기준 이후 ' || round(extract(epoch from now() - (select at from base)) / 3600) || '시간' as name,
         '읽기 ' || pg_size_pretty(rd * 8192) || ' · 임시 ' || pg_size_pretty(tmp * 8192) || ' · 쓰기 ' || pg_size_pretty(wr * 8192) as detail,
         0::numeric as ord
  from tot
),
runs as (
  select '3 예약 실행(24시간)' as section, coalesce(j.jobname, d.jobid::text) as name,
         count(*) || '회 · 실패 ' || count(*) filter (where d.status <> 'succeeded')
         || ' · 최대 ' || round(max(extract(epoch from (d.end_time - d.start_time)))::numeric, 1) || '초' as detail,
         0::numeric as ord
  from cron.job_run_details d left join cron.job j on j.jobid = d.jobid
  where d.start_time > now() - interval '24 hours'
  group by 2
),
hit as (
  select '4 메모리 적중률' as section, 'heap · index' as name,
         round(100.0 * sum(heap_blks_hit) / nullif(sum(heap_blks_hit + heap_blks_read), 0), 1) || '% · '
         || round(100.0 * sum(idx_blks_hit) / nullif(sum(idx_blks_hit + idx_blks_read), 0), 1) || '%' as detail, 0::numeric as ord
  from pg_statio_user_tables
)
select section as "구분", name as "이름", detail as "내용"
from (select * from summary union all select * from top union all select * from runs union all select * from hit) t
order by section, ord, name;

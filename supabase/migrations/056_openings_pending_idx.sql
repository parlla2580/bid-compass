-- =========================================================
-- 056: 투찰 순위 '개찰 대기 목록' 조회 시간 초과 고치기 (2026-11-29)
--  · 증상: 매시 수집의 투찰 순위 단계가 '개찰 대기 목록 조회 실패: statement timeout' (11/27 02:17부터)
--  · 원인: 과거분으로 개찰이 70만 건이 되며, '순위를 아직 안 받은 개찰을 최근 것부터' 찾는 조회가
--          개찰일 색인으로 표 전체를 훑음 (대기 건이 적을수록 더 오래 훑음)
--  · 해결: 순위를 아직 안 받은 개찰만 모은 작은 색인 (개찰일·번호 내림차순 = 수집기 조회 순서와 같음)
--          순위를 받으면 색인에서 빠지므로 크기가 늘 작게 유지됨
--  · 표를 바꾸지 않음. 만드는 동안 개찰 저장이 몇 초 기다릴 수 있음
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

create index if not exists openings_pending_recent_idx
  on public.openings (opened_at desc, id desc)
  where details_fetched = false;

-- 통계 갱신 (새 색인을 바로 쓰도록)
analyze public.openings;

-- 확인: 색인 한 줄 + 순위 대기 개찰 수
select indexname, pg_size_pretty(pg_relation_size(('public.' || indexname)::regclass)) as size,
       (select count(*) from public.openings where details_fetched = false) as pending
from pg_indexes where schemaname = 'public' and indexname = 'openings_pending_recent_idx';

-- =========================================================
-- 064: 개찰·계약(+계약 세부·투찰 순위)을 2024-01 까지 넓히기 (2026-11-29 사용자 결정, 063 로 I/O 확인 뒤 실행)
--  · 과거분 받기(043)의 끝 날짜만 2025-04-01 → 2024-01-01 로 바꿈 → 매시 수집 끝에 2025-03-31 부터 거꾸로
--  · 2025-03-31 이전 날은 개찰·계약만 받음 (공고·사전규격은 054 로 이미 있음) · I/O 를 생각해 한 실행에 2일까지
--  · 투찰 순위는 수집기의 '투찰 순위' 단계가 받지 않은 개찰을 최근 것부터 실행당 3,000건씩 (낙찰정보 API 하루 10만 건 안)
--  · 예상: 개찰·계약 약 455일 → 하루 최대 48일분이라 약 10일 · 용량 약 +10GB 이상(추정, 초과 GB당 월 $0.125)
--  · 멈추려면: update public.backfill_state set stop_day = next_day + 1 where id = 1;
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

update public.backfill_state
set stop_day = date '2024-01-01',
    next_day = least(next_day, date '2025-03-31'),
    fails = 0,
    updated_at = now()
where id = 1;

select next_day as "다음에 받을 날", stop_day as "여기까지", fails as "연속 실패", cardinality(skipped) as "건너뛴 날" from public.backfill_state where id = 1;

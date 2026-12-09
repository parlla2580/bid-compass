-- 085 경쟁사 상세 저장값을 '오래됨'으로 표시 (2026-12-09) — 수요기관 주소(083) 반영을 3일 기다리지 않고 바로
--  084 점검: 수요기관 주소로 시도 확인 71.2% → 98.6% · 시군 48.6% → 95.8% (최근 12개월 개찰 438,041건)
--  계산은 여기서 하지 않음 (저장 시각만 3일 전으로) →
--   · 화면에서 상세를 열 때 다시 계산 (082: 실패하면 예전 값 유지)
--   · 주요 경쟁사는 예약 rivals-cache 가 5분 안에서 차례로 다시 계산
--  여러 번 실행해도 됨 (이미 3일 지난 값은 그대로)
update public.analysis_cache
set at = least(at, now() - interval '3 days 1 minute')
where kind = 'profile' and arg = '';

-- 확인: 오래됨으로 표시된 상세 저장값 수
select count(*) as "다시 계산 대상" from public.analysis_cache where kind = 'profile' and arg = '' and at < now() - interval '3 days';

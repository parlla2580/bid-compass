-- =========================================================
-- 060: 디스크 I/O 줄이기 2 — 수집기가 매시간 부르던 무거운 함수 (2026-11-29, 059 결과)
--  059 에서 드러난 것 (11/7 이후 누적)
--   · refresh_peer_cache 114회 · 디스크 읽기 87GB — 수집기가 매시간 '업계 비교'를 다시 계산
--     → 059 의 분석 미리 계산(3시간마다, 최근 로그인 회사만)이 같은 일을 하므로 수집기 쪽은 끔 (코드 변경)
--   · recent_prespecs 4,204회 · 임시파일 38GB — 사전규격 스냅숏을 1,000행씩 나눠 받느라
--     한 번 만들 때 같은 계산을 여러 번 반복 (페이지마다 전체 정렬)
--     → 한 번에 받는 함수 prespec_snapshot 추가 (결과는 같음)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

create or replace function public.prespec_snapshot(p_days int default 30)
returns jsonb language sql stable security definer set search_path = public
set statement_timeout = '60s' as $$
  select coalesce(jsonb_agg(to_jsonb(r) order by r.received_at desc), '[]'::jsonb)
  from public.recent_prespecs(p_days) r
$$;
revoke all on function public.prespec_snapshot(int) from anon, authenticated, public;
grant execute on function public.prespec_snapshot(int) to service_role;

-- 확인: 건수(최근 30일 사전규격)
select jsonb_array_length(public.prespec_snapshot(30)) as "최근 30일 사전규격";

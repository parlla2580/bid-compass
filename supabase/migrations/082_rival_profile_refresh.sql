-- =========================================================
-- 082: 경쟁사 상세 저장값 갱신 (2026-12-08)
--  074~080 의 rival_profile 은 저장값을 나이와 상관없이 썼음 — 주요 경쟁사 10곳만 예약(rivals-cache)이 3일마다 다시 계산
--  → 관심 경쟁사(081)·개찰 결과에서 이름을 눌러 연 회사는 처음 계산한 값에 머묾
--  변경: 3일이 지난 저장값은 열 때 다시 계산. 다시 계산이 시간 제한(20초)에 걸리면 예전 저장값을 그대로 보여 줌
--        (투찰 1건당 약 4ms · 1천 건 약 4초, 12/8 측정 — 12개월 4~5천 건을 넘는 회사는 처음 계산이 실패할 수 있음)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다. 함수만 바꿔 몇 초 안에 끝납니다.
-- =========================================================

create or replace function public.rival_profile(p_bizno bigint)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '20s' as $$
declare r jsonb; t timestamptz; fresh jsonb;
begin
  if my_verified_bizno() is null then return jsonb_build_object('verified', false); end if;
  select result, at into r, t from analysis_cache where bizno = p_bizno and kind = 'profile' and arg = '';
  if r is null or coalesce((r->>'v')::int, 1) < 3 or t < now() - interval '3 days' then
    begin
      fresh := rival_profile_live(p_bizno);
      insert into analysis_cache values (p_bizno, 'profile', '', fresh, now())
      on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      r := fresh;
    exception when query_canceled then
      -- 예전 판(v<3)이거나 저장값이 없으면 시간 초과를 그대로 알림 (화면: '투찰 건수가 많아 상세 계산 시간이 초과')
      if r is null or coalesce((r->>'v')::int, 1) < 3 then raise; end if;
    end;
  end if;
  return r || jsonb_build_object('verified', true);
end $$;
revoke all on function public.rival_profile(bigint) from anon, public;
grant execute on function public.rival_profile(bigint) to authenticated;

-- 확인: 함수 1
select count(*) as functions from pg_proc p join pg_namespace s on s.oid = p.pronamespace
where s.nspname = 'public' and p.proname = 'rival_profile';

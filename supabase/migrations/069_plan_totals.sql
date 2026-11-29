-- =========================================================
-- 069: 발주계획 전체 합계 (2026-11-29 사용자 요청 — '전체 중 우리 품목이 어느 정도인가')
--  · 연도·유형(물품·용역·공사)별 전체 발주계획 건수·금액 — 연간 계획 화면의 '전체' 줄
--  · 회원마다 표 전체를 세지 않게 1시간 저장(order_plan_totals) — 1시간 지나면 다음 조회 때 다시 계산
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

create table if not exists public.order_plan_totals (
  order_year int not null,
  kind       text not null,
  n          int not null,
  amount     numeric not null,
  at         timestamptz not null default now(),
  primary key (order_year, kind)
);
alter table public.order_plan_totals enable row level security;
revoke all on public.order_plan_totals from anon, authenticated;

create or replace function public.plan_totals(p_year int)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '20s' as $$
begin
  if auth.uid() is null then return '[]'::jsonb; end if;
  if not exists (select 1 from order_plan_totals where order_year = p_year and at > now() - interval '1 hour') then
    delete from order_plan_totals where order_year = p_year;
    insert into order_plan_totals (order_year, kind, n, amount, at)
    select p_year, kind, count(*), coalesce(sum(amount), 0), now() from order_plans where order_year = p_year group by kind;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'n', n, 'amount', amount, 'at', at)) from order_plan_totals where order_year = p_year), '[]'::jsonb);
end $$;
revoke all on function public.plan_totals(int) from anon, public;
grant execute on function public.plan_totals(int) to authenticated;

-- 확인: 2026 유형별 합계
select * from public.order_plan_totals where order_year = 2026;

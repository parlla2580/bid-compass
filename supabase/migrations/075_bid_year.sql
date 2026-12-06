-- =========================================================
-- 075: 입찰 성과 연도별 (2026-12-06 사용자 요청)
--  · my_bid_year(연도): 그 해(한국시간 1/1~12/31) 우리 투찰·낙찰 목록 — 연도 탭·월별 막대·분석이 함께 씀
--  · my_bid_list 와 같은 줄 + 분석용 칸: 기초금액(base) · 1순위 투찰률(first_rate) · 낙찰 투찰률·금액
--  · data_from: 개찰 자료가 있는 첫날 (과거분 받기 진행 위치) — 화면에서 '수록 시작' 표시와 전년 동기 비교 여부에 씀
--  가벼운 조회(우리 회사 투찰만, 사업자번호 색인) · 저장·예약 없음
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 몇 초 안에 끝납니다. 여러 번 실행해도 됩니다.
-- =========================================================

create or replace function public.my_bid_year(p_year int)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select my_verified_bizno() as b),
  span as (select make_timestamptz(p_year, 1, 1, 0, 0, 0, 'Asia/Seoul') as s,
                  make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'Asia/Seoul') as e),
  rows as (
    select o.id, o.title, coalesce(o.demand_org, o.org) as org, o.bid_type, o.opened_at, o.participants,
           r.rank, r.rate, r.amount, r.note, (o.winner_bizno = r.bizno) as won, o.winner_bizno,
           o.base_amount, o.winner_rate, o.winner_amount
    from bid_results r join openings o on o.id = r.opening_id, me, span
    where r.bizno = me.b and o.opened_at >= span.s and o.opened_at < span.e
    union all
    select o.id, o.title, coalesce(o.demand_org, o.org), o.bid_type, o.opened_at, o.participants,
           null, o.winner_rate, o.winner_amount, null, true, o.winner_bizno,
           o.base_amount, o.winner_rate, o.winner_amount
    from openings o, me, span
    where o.winner_bizno = me.b and o.opened_at >= span.s and o.opened_at < span.e
      and not exists (select 1 from bid_results x where x.opening_id = o.id and x.bizno = me.b)
  )
  select case when (select b from me) is null then jsonb_build_object('verified', false) else
    jsonb_build_object('verified', true, 'year', p_year,
      'data_from', (select greatest(next_day + 1, stop_day) from backfill_state where id = 1),
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', x.id, 'title', x.title, 'org', x.org, 'type', x.bid_type, 'opened_at', x.opened_at, 'participants', x.participants,
          'rank', x.rank, 'rate', x.rate, 'amount', x.amount, 'note', x.note, 'won', x.won,
          'winner', case when x.won then null else c.name end,
          'decided', x.winner_bizno is not null,
          'base', x.base_amount, 'win_rate', x.winner_rate, 'win_amount', x.winner_amount,
          'first_rate', case when x.rank is not null then (select min(y.rate) from bid_results y where y.opening_id = x.id and y.rank = 1) end
        ) order by x.opened_at desc)
        from (select * from rows order by opened_at desc limit 5000) x
        left join bid_companies c on c.bizno = x.winner_bizno), '[]'::jsonb))
  end
$$;
revoke all on function public.my_bid_year(int) from anon, public;
grant execute on function public.my_bid_year(int) to authenticated;

-- 확인: true 면 정상
select exists (select 1 from pg_proc where proname = 'my_bid_year') as "연도별 조회";

-- 086 경쟁사 상세: 월별 투찰 내역 300건 제한 없애기 (2026-12-09, 사용자 확정)
--  배경: 079 부터 상세 저장값(analysis_cache 'profile')에 최근 300건 투찰 내역을 넣어 둠 → 투찰이 많은 회사는
--        월별 막대를 눌러도 오래된 달이 비고 '최근 300건까지 표시' · 주요 투찰 기관도 최근 300건 기준
--  바꾸는 것:
--   1) rival_month_bids(사업자번호, 'YYYY-MM') — 그 달 투찰 내역만 그때그때 (사업자번호 색인 사용, 최대 1,000건)
--   2) rival_profile_live v4 — 저장값에서 내역(list) 제거 · 'bid_orgs' = 12개월 전체 기준 투찰 상위 기관 10곳
--   3) rival_profile — v4 아니면 다시 계산 (082 와 같이 실패하면 예전 값 유지 → 화면은 예전 내역으로 대체)
--  예약 rivals-cache 는 그대로 (3일 지난 값을 v4 로 다시 계산)
--  여러 번 실행해도 안전 · 무거운 계산 없음

-- 1) 그 달 투찰 내역
create or replace function public.rival_month_bids(p_bizno bigint, p_ym text)
returns jsonb language plpgsql stable security definer set search_path = public
set statement_timeout = '10s' as $$
declare a timestamptz; z timestamptz;
begin
  if my_verified_bizno() is null or p_ym !~ '^\d{4}-\d{2}$' then return null; end if;
  a := (p_ym || '-01')::date::timestamp at time zone 'Asia/Seoul';
  z := least(((p_ym || '-01')::date + interval '1 month')::timestamp at time zone 'Asia/Seoul', now());
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'org', org, 'at', opened_at, 'type', bid_type,
                                        'won', won, 'amt', amt, 'rank', rank, 'note', note, 'parts', participants) order by opened_at desc)
    from (
      select o.id, o.title, coalesce(o.demand_org, o.org) as org, o.opened_at, o.bid_type,
             coalesce(o.winner_bizno = p_bizno, false) as won,
             case when o.winner_bizno = p_bizno then o.winner_amount end as amt,
             r.rank, r.note, o.participants
      from bid_results r join openings o on o.id = r.opening_id
      where r.bizno = p_bizno and o.opened_at >= a and o.opened_at < z
      order by o.opened_at desc limit 1000
    ) t), '[]'::jsonb);
end $$;
revoke all on function public.rival_month_bids(bigint, text) from anon, public;
grant execute on function public.rival_month_bids(bigint, text) to authenticated;

-- 2) 경쟁사 상세 v4 (080 v3 에서 list → bid_orgs)
create or replace function public.rival_profile_live(p_bizno bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  with b as (
    select o.id, o.bid_type, coalesce(o.demand_org, o.org) as org, o.opened_at, o.title, o.participants,
           coalesce(o.base_amount, o.planned_price) as base,
           coalesce(o.winner_bizno = p_bizno, false) as won,
           case when o.winner_bizno = p_bizno then o.winner_amount end as amt,
           r.rank, r.note,
           n.seg, n.seg_name, n.sido, n.rl
    from bid_results r
    join openings o on o.id = r.opening_id
    left join lateral (
      select notice_seg(x.bid_type, x.p_code, x.s_code, x.industry_mid) as seg,
             case when x.bid_type = '물품' and x.p_code is not null then x.product_name
                  when x.bid_type = '용역' and x.s_code is not null then x.s_name
                  when x.bid_type = '공사' and x.industry_mid is not null then x.industry_mid end as seg_name,
             (select case
                when s like '서울%' then '서울' when s like '부산%' then '부산' when s like '대구%' then '대구'
                when s like '인천%' then '인천' when s like '광주%' then '광주' when s like '대전%' then '대전'
                when s like '울산%' then '울산' when s like '세종%' then '세종' when s like '경기%' then '경기'
                when s like '강원%' then '강원' when s like '충청북%' or s like '충북%' then '충북'
                when s like '충청남%' or s like '충남%' then '충남' when s like '전라북%' or s like '전북%' then '전북'
                when s like '전라남%' or s like '전남%' then '전남' when s like '경상북%' or s like '경북%' then '경북'
                when s like '경상남%' or s like '경남%' then '경남' when s like '제주%' then '제주' else '전국' end
              from (select split_part(coalesce((select v from unnest(x.region_limit) v where v <> '전국' limit 1), '전국'), ' ', 1) as s) z) as sido,
             (select array_agg(v order by v) from unnest(x.region_limit) v where v <> '전국') as rl
      from notices x where x.bid_no = o.bid_no order by x.bid_ord desc limit 1
    ) n on true
    where r.bizno = p_bizno and o.opened_at >= now() - interval '12 months' and o.opened_at <= now()
  ),
  mk as (
    select seg, mode() within group (order by seg_name) as name, min(bid_type) as type,
           count(*) as bids, count(*) filter (where won) as wins, min(opened_at) as first
    from b where seg like '%:%' group by seg
  ),
  og as (
    select org, count(*) as bids, count(*) filter (where won) as wins, coalesce(sum(amt), 0) as amount, min(opened_at) as first
    from b where org is not null group by org
  ),
  sui as (
    select c.org, count(*) as n, coalesce(sum(c.amount), 0) as amount, max(c.contract_date) as last
    from contracts c
    where c.corp_biznos @> array[p_bizno::text] and c.method = '수의계약'
      and c.contract_date >= (now() - interval '12 months')::date and c.org is not null
    group by c.org
  ),
  -- 기관 소재지 (083부터 수요기관 주소 우선) — 기관 이름마다 한 번만 계산
  ol as (select org, org_loc(org) as l from (select distinct org from b) t),
  orr as (
    select l[1] as sido, l[2] as sigun, count(*) as bids, count(*) filter (where won) as wins
    from b left join ol using (org) group by 1, 2
  ),
  orl as (  -- 시군별 공고 지역 제한 묶음 (화면에서 우리 소재지로 참가 가능 여부 판단)
    select sido, sigun, rl, count(*) as n,
           row_number() over (partition by sido, sigun order by count(*) desc) as k
    from (select l[1] as sido, l[2] as sigun, rl from b left join ol using (org)) t
    group by 1, 2, 3
  ),
  bd as (
    select case when base is null or base <= 0 then null
                when base < 50000000 then 1 when base < 100000000 then 2 when base < 300000000 then 3
                when base < 1000000000 then 4 else 5 end as band, won
    from b
  )
  select jsonb_build_object(
    'v', 4, 'bizno', p_bizno, 'at', now(),
    'name', (select name from bid_companies where bizno = p_bizno),
    'bids', (select count(*) from b),
    'wins', (select count(*) from b where won),
    'amount', (select coalesce(sum(amt), 0) from b),
    'markets', coalesce((select jsonb_agg(jsonb_build_object('key', seg, 'name', name, 'type', type, 'bids', bids, 'wins', wins) order by bids desc)
                         from (select * from mk order by bids desc limit 5) t), '[]'::jsonb),
    'new_markets', coalesce((select jsonb_agg(jsonb_build_object('key', seg, 'name', name, 'type', type, 'bids', bids, 'wins', wins, 'first', first) order by bids desc)
                             from (select * from mk where first >= now() - interval '90 days' and bids >= 2 order by bids desc limit 5) t), '[]'::jsonb),
    'new_orgs', coalesce((select jsonb_agg(jsonb_build_object('org', org, 'bids', bids, 'wins', wins, 'first', first) order by wins desc, bids desc)
                          from (select * from og where first >= now() - interval '90 days' order by wins desc, bids desc limit 5) t), '[]'::jsonb),
    'top_orgs', coalesce((select jsonb_agg(jsonb_build_object('org', org, 'wins', wins, 'amount', amount) order by amount desc)
                          from (select * from og where wins > 0 order by amount desc limit 5) t), '[]'::jsonb),
    'sui', coalesce((select jsonb_agg(jsonb_build_object('org', org, 'n', n, 'amount', amount, 'last', last) order by n desc, amount desc)
                     from (select * from sui order by n desc, amount desc limit 5) t), '[]'::jsonb),
    'sui_n', (select coalesce(sum(n), 0) from sui),
    'sui_amount', (select coalesce(sum(amount), 0) from sui),
    -- 079 추가
    'months', coalesce((select jsonb_agg(jsonb_build_object('ym', ym, 'bids', bids, 'wins', wins, 'amount', amount) order by ym)
                        from (select to_char(opened_at at time zone 'Asia/Seoul', 'YYYY-MM') as ym, count(*) as bids,
                                     count(*) filter (where won) as wins, coalesce(sum(amt), 0) as amount
                              from b group by 1) t), '[]'::jsonb),
    -- 086: 투찰 내역(최근 300건)은 저장하지 않고 달을 누를 때 rival_month_bids 로 · 대신 12개월 전체 기준 주요 투찰 기관
    'bid_orgs', coalesce((select jsonb_agg(jsonb_build_object('org', org, 'bids', bids, 'wins', wins) order by bids desc, wins desc)
                          from (select * from og order by bids desc, wins desc limit 10) t), '[]'::jsonb),
    'regions', coalesce((select jsonb_agg(jsonb_build_object('sido', sido, 'bids', bids, 'wins', wins) order by bids desc)
                         from (select coalesce(sido, '전국') as sido, count(*) as bids, count(*) filter (where won) as wins from b group by 1) t), '[]'::jsonb),
    'org_regions', coalesce((select jsonb_agg(jsonb_build_object('sido', x.sido, 'sigun', x.sigun, 'bids', x.bids, 'wins', x.wins,
                               'rl', coalesce((select jsonb_agg(jsonb_build_object('r', y.rl, 'n', y.n) order by y.n desc)
                                               from orl y where y.sido is not distinct from x.sido and y.sigun is not distinct from x.sigun and y.k <= 8), '[]'::jsonb))
                             order by x.bids desc)
                             from orr x), '[]'::jsonb),
    'bands', coalesce((select jsonb_agg(jsonb_build_object('band', band, 'bids', bids, 'wins', wins) order by band)
                       from (select band, count(*) as bids, count(*) filter (where won) as wins from bd where band is not null group by band) t), '[]'::jsonb)
  )
$$;
revoke all on function public.rival_profile_live(bigint) from anon, authenticated, public;

-- 3) 회원이 부르는 함수: v4 아니거나 3일 지나면 다시 계산 (실패하면 예전 값)
create or replace function public.rival_profile(p_bizno bigint)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '20s' as $$
declare r jsonb; t timestamptz; fresh jsonb;
begin
  if my_verified_bizno() is null then return jsonb_build_object('verified', false); end if;
  select result, at into r, t from analysis_cache where bizno = p_bizno and kind = 'profile' and arg = '';
  if r is null or coalesce((r->>'v')::int, 1) < 4 or t < now() - interval '3 days' then
    begin
      fresh := rival_profile_live(p_bizno);
      insert into analysis_cache values (p_bizno, 'profile', '', fresh, now())
      on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      r := fresh;
    exception when query_canceled then
      if r is null or coalesce((r->>'v')::int, 1) < 3 then raise; end if;
    end;
  end if;
  return r || jsonb_build_object('verified', true);
end $$;
revoke all on function public.rival_profile(bigint) from anon, public;
grant execute on function public.rival_profile(bigint) to authenticated;

-- 확인: functions = 3
select count(*) as functions from pg_proc where proname in ('rival_month_bids', 'rival_profile_live', 'rival_profile');

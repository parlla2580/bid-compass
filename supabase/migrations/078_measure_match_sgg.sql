-- =========================================================
-- 078: 076·077 측정에 시군 단위 지역 + 측정 상한 추가 (2026-12-08, 사용자 요청: 공사는 시군 단위로)
--  077 결과: 지역(시도)을 넣어도 공사 유사 업체 일치 13/100 — 공사는 시군 제한이 많아 시도는 너무 넓을 수 있음
--  바꾸는 것: measure_match 의 지역 조건을 글자로 (null 없음 · 'r' 시도 · 's' 시군 · 'sp' 시군 + 같은 시도 전체 제한 공고)
--   · 시군 = 그 회사 투찰 공고 중 시군 단위 제한('경상남도 하동군')에서 가장 많은 곳. 없으면 시도
--   · 측정 상한(ceil10): 그 회사 최근 400건을 번갈아 두 묶음으로 나눠 각각 상위 10곳이 몇 곳 겹치나
--     → 같은 회사 자기 자신과 비교해도 이 정도만 겹친다는 뜻이라, 품목 기반 일치를 이것과 견줘 봄
--  측정용 · 2026-12-20 뒤엔 작동 안 함 · 측정 끝나면 표·함수 삭제
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 몇 초. 여러 번 실행해도 됩니다.
-- =========================================================

drop function if exists public.measure_match(bigint, text);
drop function if exists public.measure_match(bigint, text, boolean, boolean);
create or replace function public.measure_match(p_bizno bigint, p_level text default 'g2', p_region text default null, p_band boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare t text; r jsonb; v_reg text; v_sgg text; v_lo numeric; v_hi numeric; v_key text;
begin
  if now() > '2026-12-20' or p_level not in ('g1', 'g2', 'g3') or coalesce(p_region, 'r') not in ('r', 's', 'sp') then return null; end if;
  select type into t from ops_match where bizno = p_bizno;
  if t is null then return null; end if;
  v_key := p_level || coalesce(p_region, '') || case when p_band then 'b' else '' end;

  create temp table if not exists mm_mine (id int, opened_at timestamptz, g1 text, g2 text, g3 text, reg text, reg2 text, base numeric) on commit drop;
  truncate mm_mine;
  insert into mm_mine
  select o.id, o.opened_at,
         case t when '물품' then n.p_code when '용역' then n.s_code else n.industry_mid end,
         case t when '물품' then left(n.p_code, 8) when '용역' then left(n.s_code, 6) else n.industry_mid end,
         case t when '물품' then left(n.p_code, 6) else n.industry_mid end,
         split_part(n.region_limit[1], ' ', 1), n.region_limit[1], coalesce(o.base_amount, n.base_price, n.est_price)
  from bid_results b join openings o on o.id = b.opening_id
  left join lateral (select x.p_code, x.s_code, x.industry_mid, x.region_limit, x.base_price, x.est_price from notices x where x.bid_no = o.bid_no order by x.bid_ord desc limit 1) n on true
  where b.bizno = p_bizno and o.bid_type = t and o.opened_at >= now() - interval '12 months' and o.opened_at <= now()
    and coalesce(o.participants, 2) >= 2;

  select mode() within group (order by m.reg) into v_reg from mm_mine m where m.reg <> '';
  -- 시군 = 시군 단위 제한(공백 포함) 공고에서 가장 많은 곳. 없으면 시도로
  select mode() within group (order by m.reg2) into v_sgg from mm_mine m where m.reg2 like '% %';
  select percentile_cont(0.1) within group (order by m.base), percentile_cont(0.9) within group (order by m.base) into v_lo, v_hi from mm_mine m where m.base > 0;

  with lv as (select id, opened_at, case p_level when 'g1' then g1 when 'g2' then g2 else g3 end as c from mm_mine),
  top as (select c, count(*) as n, row_number() over (order by count(*) desc, c) as k from lv where c is not null group by c),
  rec as (select id from mm_mine order by opened_at desc limit 200),
  -- 측정 상한: 최근 400건을 번갈아 두 묶음으로 나눠 각각 상위 10곳 → 서로 몇 곳 겹치나 (같은 회사인데도 흔들리는 정도)
  half as (select id, row_number() over (order by opened_at desc) % 2 as h from (select id, opened_at from mm_mine order by opened_at desc limit 400) z),
  hh as (
    select h, bizno, row_number() over (partition by h order by n desc) as k from (
      select half.h, b.bizno, count(*) as n from half join bid_results b on b.opening_id = half.id where b.bizno <> p_bizno group by 1, 2
    ) z
  ),
  hist as (
    select b.bizno, count(*) as n from rec join bid_results b on b.opening_id = rec.id
    where b.bizno <> p_bizno group by 1 order by 2 desc limit 10
  ),
  cand as (
    select m.opening_id, m.opened_at from ops_match_open m
    where m.type = t and (case p_level when 'g1' then m.g1 when 'g2' then m.g2 else m.g3 end) in (select c from top where k <= 3)
  ),
  pm as (
    select c.opening_id from cand c
    join openings o on o.id = c.opening_id
    left join lateral (select x.region_limit, x.base_price, x.est_price from notices x where x.bid_no = o.bid_no order by x.bid_ord desc limit 1) n on true
    where (p_region is null or v_reg is null
           or (p_region = 'r' and split_part(n.region_limit[1], ' ', 1) = v_reg)
           or (p_region in ('s', 'sp') and v_sgg is null and split_part(n.region_limit[1], ' ', 1) = v_reg)
           or (p_region in ('s', 'sp') and n.region_limit[1] = v_sgg)
           or (p_region = 'sp' and n.region_limit[1] = split_part(coalesce(v_sgg, v_reg), ' ', 1)))
      and (not p_band or v_lo is null or coalesce(o.base_amount, n.base_price, n.est_price) between v_lo and v_hi)
    order by c.opened_at desc limit 400
  ),
  prof as (
    select b.bizno, count(*) as n, row_number() over (order by count(*) desc) as k
    from pm join bid_results b on b.opening_id = pm.opening_id where b.bizno <> p_bizno group by 1
  )
  select jsonb_build_object(
    'bids', (select count(*) from mm_mine),
    'reg', v_reg, 'reg_share', round((select count(*) filter (where m.reg = v_reg)::numeric / nullif(count(*), 0) from mm_mine m), 3),
    'band', case when v_lo is not null then jsonb_build_array(round(v_lo), round(v_hi)) end,
    'cov3', round((select count(*) filter (where c in (select c from top where k <= 3))::numeric / nullif(count(*), 0) from lv), 3),
    'market', (select count(*) from cand), 'used', (select count(*) from pm),
    'hist', (select count(*) from hist),
    'ov10', (select count(*) from hist h join prof p on p.bizno = h.bizno and p.k <= 10),
    'ov30', (select count(*) from hist h join prof p on p.bizno = h.bizno and p.k <= 30),
    'sgg', v_sgg,
    'ceil10', (select count(*) from hh a join hh b on b.bizno = a.bizno and b.h = 1 and b.k <= 10 where a.h = 0 and a.k <= 10),
    'ceil30', (select count(*) from hh a join hh b on b.bizno = a.bizno and b.h = 1 and b.k <= 30 where a.h = 0 and a.k <= 10)
  ) into r;

  update ops_match set result = coalesce(result, '{}'::jsonb) || jsonb_build_object(v_key, r), at = now() where bizno = p_bizno;
  return r;
end $$;
revoke all on function public.measure_match(bigint, text, text, boolean) from anon, public;
grant execute on function public.measure_match(bigint, text, text, boolean) to authenticated;


-- 확인: true 면 정상
select exists (select 1 from pg_proc p where p.proname = 'measure_match' and pg_get_function_identity_arguments(p.oid) like '%p_region text%') as "측정 함수";

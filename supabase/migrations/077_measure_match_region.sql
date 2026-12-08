-- =========================================================
-- 077: 076 측정에 지역·금액대 조건 추가 (2026-12-06)
--  076 1차 결과(품명 8자리·요구 업종): 공사·용역은 범위 적중률 97~100% 인데 유사 업체 일치 거의 0
--   → 가설: 공사·용역은 지역제한 입찰이 많아 실제 경쟁사는 같은 시도 업체, 품목·업종만으로 잡은 시장은 전국
--  바꾸는 것: measure_match 에 두 조건 추가 (회원이 추천 설정에 넣는 소재지·금액 범위를 흉내 냄)
--   · p_region: 그 회사 투찰 공고에서 가장 많은 지역제한 시도 = 소재지로 보고, 시장을 그 시도 제한 공고로 좁힘
--   · p_band  : 그 회사 투찰 공고 기초금액 10~90% 구간 = 금액 범위로 보고, 시장을 그 구간 공고로 좁힘
--  측정용 · 2026-12-20 뒤엔 작동 안 함 · 측정 끝나면 표·함수 삭제
-- (12/8 수정) 변수 이름 reg 가 열 이름과 겹쳐 'ambiguous' 오류 → v_ 접두로 바꿈
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 몇 초. 여러 번 실행해도 됩니다.
-- =========================================================

drop function if exists public.measure_match(bigint, text);
create or replace function public.measure_match(p_bizno bigint, p_level text default 'g2', p_region boolean default false, p_band boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare t text; r jsonb; v_reg text; v_lo numeric; v_hi numeric; v_key text;
begin
  if now() > '2026-12-20' or p_level not in ('g1', 'g2', 'g3') then return null; end if;
  select type into t from ops_match where bizno = p_bizno;
  if t is null then return null; end if;
  v_key := p_level || case when p_region then 'r' else '' end || case when p_band then 'b' else '' end;

  create temp table if not exists mm_mine (id int, opened_at timestamptz, g1 text, g2 text, g3 text, reg text, base numeric) on commit drop;
  truncate mm_mine;
  insert into mm_mine
  select o.id, o.opened_at,
         case t when '물품' then n.p_code when '용역' then n.s_code else n.industry_mid end,
         case t when '물품' then left(n.p_code, 8) when '용역' then left(n.s_code, 6) else n.industry_mid end,
         case t when '물품' then left(n.p_code, 6) else n.industry_mid end,
         split_part(n.region_limit[1], ' ', 1), coalesce(o.base_amount, n.base_price, n.est_price)
  from bid_results b join openings o on o.id = b.opening_id
  left join lateral (select x.p_code, x.s_code, x.industry_mid, x.region_limit, x.base_price, x.est_price from notices x where x.bid_no = o.bid_no order by x.bid_ord desc limit 1) n on true
  where b.bizno = p_bizno and o.bid_type = t and o.opened_at >= now() - interval '12 months' and o.opened_at <= now()
    and coalesce(o.participants, 2) >= 2;

  select mode() within group (order by m.reg) into v_reg from mm_mine m where m.reg <> '';
  select percentile_cont(0.1) within group (order by m.base), percentile_cont(0.9) within group (order by m.base) into v_lo, v_hi from mm_mine m where m.base > 0;

  with lv as (select id, opened_at, case p_level when 'g1' then g1 when 'g2' then g2 else g3 end as c from mm_mine),
  top as (select c, count(*) as n, row_number() over (order by count(*) desc, c) as k from lv where c is not null group by c),
  rec as (select id from mm_mine order by opened_at desc limit 200),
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
    where (not p_region or v_reg is null or split_part(n.region_limit[1], ' ', 1) = v_reg)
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
    'ov30', (select count(*) from hist h join prof p on p.bizno = h.bizno and p.k <= 30)
  ) into r;

  update ops_match set result = coalesce(result, '{}'::jsonb) || jsonb_build_object(v_key, r), at = now() where bizno = p_bizno;
  return r;
end $$;
revoke all on function public.measure_match(bigint, text, boolean, boolean) from anon, public;
grant execute on function public.measure_match(bigint, text, boolean, boolean) to authenticated;

-- 확인: true 면 정상
select exists (select 1 from pg_proc where proname = 'measure_match' and pronargs = 4) as "측정 함수";

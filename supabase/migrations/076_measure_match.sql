-- =========================================================
-- 076: 품목·업종 기반 '시장' 정확도 측정 (2026-12-06, 영업 탭 시장 동향 설계 전 — 사용자 요청)
--  질문: 투찰 이력이 없는 회사가 품목·업종만 넣었을 때, 그 품목·업종으로 잡은 '시장'과 '유사 업체'가
--        실제로 그런 회사가 움직이는 시장·경쟁 업체와 얼마나 맞나?
--  방법: 투찰 이력이 있는 회사 30곳(물품·용역·공사 각 10곳, 무작위)을 정답지로 씀
--   · 그 회사가 품목·업종을 상위 1·3·5개 넣었다고 가정 → ① 실제 투찰의 몇 %가 그 안에 드나 (범위 적중률)
--   · 상위 3개로 잡은 시장의 투찰 상위 업체 vs 실제 같은 공고에 자주 들어온 업체 10곳 → ② 유사 업체 일치
--   · 비교 기준: 유형 전체(물품/용역/공사)의 투찰 상위 업체 → 품목·업종이 '유형만 아는 것'보다 나은지
--  코드 단계: 물품 g1 세부품명 10자리 · g2 품명 8자리 · g3 분류 6자리
--             용역 g1 공공조달분류 8자리 · g2 앞 6자리 · g3 요구 업종
--             공사 g1~g3 모두 요구 업종 (공고에 업종만 있음)
--  측정 표·함수는 측정이 끝나면 지움 (다음 번호 SQL). 회사 1곳 측정 = 함수 한 번 호출(가벼움), 2026-12-20 뒤엔 작동 안 함
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 최근 3개월 개찰 목록을 만드는 데 1분 안팎. 여러 번 실행해도 됩니다.
-- =========================================================
set statement_timeout = '15min';

-- 1) 최근 3개월 경쟁 입찰 개찰 + 공고 코드
create table if not exists public.ops_match_open (
  opening_id int primary key, type text not null, opened_at timestamptz, g1 text, g2 text, g3 text
);
revoke all on public.ops_match_open from anon, authenticated;
truncate public.ops_match_open;
insert into public.ops_match_open
select o.id, o.bid_type, o.opened_at,
       case o.bid_type when '물품' then n.p_code when '용역' then n.s_code else n.industry_mid end,
       case o.bid_type when '물품' then left(n.p_code, 8) when '용역' then left(n.s_code, 6) else n.industry_mid end,
       case o.bid_type when '물품' then left(n.p_code, 6) else n.industry_mid end
from openings o
left join lateral (
  select x.p_code, x.s_code, x.industry_mid from notices x where x.bid_no = o.bid_no order by x.bid_ord desc limit 1
) n on true
where o.opened_at >= now() - interval '3 months' and o.opened_at <= now() and coalesce(o.participants, 2) >= 2;
create index if not exists ops_match_open_g1 on public.ops_match_open (type, g1);
create index if not exists ops_match_open_g2 on public.ops_match_open (type, g2);
create index if not exists ops_match_open_g3 on public.ops_match_open (type, g3);

-- 2) 표본 30곳 (처음 한 번만 뽑음) — 최근 12개월 경쟁 입찰 30~600건 · 그 유형이 80% 이상
create table if not exists public.ops_match (
  bizno bigint primary key, type text not null, bids int, share numeric, result jsonb, at timestamptz
);
revoke all on public.ops_match from anon, authenticated;
do $$
begin
  if exists (select 1 from public.ops_match) then return; end if;
  perform setseed(0.42);
  insert into public.ops_match (bizno, type, bids, share)
  with cand as (
    select t.type, r.bizno
    from (values ('물품'), ('용역'), ('공사')) t(type)
    cross join lateral (select m.opening_id from public.ops_match_open m where m.type = t.type and m.g2 is not null order by random() limit 120) o
    join public.bid_results r on r.opening_id = o.opening_id
  ),
  c2 as (select * from (select type, bizno, row_number() over (partition by bizno order by random()) as k from cand) z where k = 1),
  c3 as (select * from (select type, bizno, row_number() over (partition by type order by random()) as k from c2) z where k <= 80),
  st as (
    select c3.type, c3.bizno, count(*) as bids, avg((o.bid_type = c3.type)::int) as share
    from c3 join public.bid_results r on r.bizno = c3.bizno join public.openings o on o.id = r.opening_id
    where o.opened_at >= now() - interval '12 months' and o.opened_at <= now() and coalesce(o.participants, 2) >= 2
    group by 1, 2
  )
  select bizno, type, bids, round(share, 3) from (
    select *, row_number() over (partition by type order by random()) as k from st where bids between 30 and 600 and share >= 0.8
  ) z where k <= 10;
end $$;

-- 3) 비교 기준: 유형 전체 투찰 상위 업체 (유형별 무작위 1,500개 개찰)
create table if not exists public.ops_match_base (type text, bizno bigint, n int);
revoke all on public.ops_match_base from anon, authenticated;
truncate public.ops_match_base;
insert into public.ops_match_base
select type, bizno, n from (
  select o.type, r.bizno, count(*) as n, row_number() over (partition by o.type order by count(*) desc) as k
  from (select type, opening_id from (select type, opening_id, row_number() over (partition by type order by random()) as k from public.ops_match_open) z where k <= 1500) o
  join public.bid_results r on r.opening_id = o.opening_id
  group by 1, 2
) z where k <= 30;

-- 4) 회사 1곳 측정 (p_level = 'g1'|'g2'|'g3' 시장을 잡을 코드 단계)
create or replace function public.measure_match(p_bizno bigint, p_level text default 'g2')
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare t text; r jsonb;
begin
  if now() > '2026-12-20' or p_level not in ('g1', 'g2', 'g3') then return null; end if;
  select type into t from ops_match where bizno = p_bizno;
  if t is null then return null; end if;

  with mine as (
    select o.id, o.opened_at,
           case t when '물품' then n.p_code when '용역' then n.s_code else n.industry_mid end as g1,
           case t when '물품' then left(n.p_code, 8) when '용역' then left(n.s_code, 6) else n.industry_mid end as g2,
           case t when '물품' then left(n.p_code, 6) else n.industry_mid end as g3
    from bid_results b join openings o on o.id = b.opening_id
    left join lateral (select x.p_code, x.s_code, x.industry_mid from notices x where x.bid_no = o.bid_no order by x.bid_ord desc limit 1) n on true
    where b.bizno = p_bizno and o.bid_type = t and o.opened_at >= now() - interval '12 months' and o.opened_at <= now()
      and coalesce(o.participants, 2) >= 2
  ),
  lv as (select id, opened_at, g1, g2, g3, case p_level when 'g1' then g1 when 'g2' then g2 else g3 end as c from mine),
  top as (select c, count(*) as n, row_number() over (order by count(*) desc, c) as k from lv where c is not null group by c),
  rec as (select id from mine order by opened_at desc limit 200),
  hist as (
    select b.bizno, count(*) as n from rec join bid_results b on b.opening_id = rec.id
    where b.bizno <> p_bizno group by 1 order by 2 desc limit 10
  ),
  pm as (
    select m.opening_id from ops_match_open m
    where m.type = t and (case p_level when 'g1' then m.g1 when 'g2' then m.g2 else m.g3 end) in (select c from top where k <= 3)
    order by m.opened_at desc limit 400
  ),
  prof as (
    select b.bizno, count(*) as n, row_number() over (order by count(*) desc) as k
    from pm join bid_results b on b.opening_id = pm.opening_id where b.bizno <> p_bizno group by 1
  ),
  base as (select bizno, row_number() over (order by n desc) as k from ops_match_base where type = t and bizno <> p_bizno)
  select jsonb_build_object(
    'bids', (select count(*) from mine),
    'null', round((select count(*) filter (where c is null)::numeric / nullif(count(*), 0) from lv), 3),
    'cov1', round((select count(*) filter (where c in (select c from top where k <= 1))::numeric / nullif(count(*), 0) from lv), 3),
    'cov3', round((select count(*) filter (where c in (select c from top where k <= 3))::numeric / nullif(count(*), 0) from lv), 3),
    'cov5', round((select count(*) filter (where c in (select c from top where k <= 5))::numeric / nullif(count(*), 0) from lv), 3),
    'codes', (select count(*) from top),
    'top', (select jsonb_agg(c order by k) from top where k <= 3),
    'market', (select count(*) from ops_match_open m where m.type = t and (case p_level when 'g1' then m.g1 when 'g2' then m.g2 else m.g3 end) in (select c from top where k <= 3)),
    'hist', (select count(*) from hist),
    'ov10', (select count(*) from hist h join prof p on p.bizno = h.bizno and p.k <= 10),
    'ov30', (select count(*) from hist h join prof p on p.bizno = h.bizno and p.k <= 30),
    'base10', (select count(*) from hist h join base x on x.bizno = h.bizno and x.k <= 10),
    'base30', (select count(*) from hist h join base x on x.bizno = h.bizno and x.k <= 30)
  ) into r;

  update ops_match set result = coalesce(result, '{}'::jsonb) || jsonb_build_object(p_level, r), at = now() where bizno = p_bizno;
  return r;
end $$;
revoke all on function public.measure_match(bigint, text) from anon, public;
grant execute on function public.measure_match(bigint, text) to authenticated;

-- 5) 표본·결과 읽기 (측정용 · 2026-12-20 뒤엔 빈 값)
create or replace function public.measure_match_list()
returns jsonb language sql stable security definer set search_path = public as $$
  select case when now() > '2026-12-20' then null else jsonb_build_object(
    'open', (select count(*) from ops_match_open),
    'items', (select jsonb_agg(jsonb_build_object('bizno', bizno, 'type', type, 'bids', bids, 'share', share, 'result', result) order by type, bizno) from ops_match)
  ) end
$$;
revoke all on function public.measure_match_list() from anon, public;
grant execute on function public.measure_match_list() to authenticated;

-- 확인: 개찰 수(수만 건) · 표본 수(30 근처) 가 보이면 정상
select (select count(*) from public.ops_match_open) as "최근 3개월 개찰",
       (select count(*) from public.ops_match) as "표본 회사",
       (select count(*) from public.ops_match_base) as "비교 기준";

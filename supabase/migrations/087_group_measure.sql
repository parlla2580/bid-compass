-- =========================================================
-- 087: 업종 그룹 지표 — 안정성 측정 (2026-12-09, 사용자 승인: 측정 먼저 → '표본 적음' 기준 결정)
--  그룹 = 공사·용역: 요구 업종(industry_mid) + 우리 시군 제한 공고 + 같은 시도 전체 제한 공고 (078 'sp')
--         물품: 품명 8자리(p_code) + 그 시도 안 제한 공고 (077 'r')
--  질문: 그룹 공고가 몇 건 이상이어야 '업체 평균 연 투찰'·'낙찰 업체 비율'·'시장 상위 5곳'이 우연에 덜 흔들리나?
--  방법(split-half): 그룹의 최근 12개월 개찰을 시간순으로 번갈아 두 묶음으로 나눠 같은 지표를 따로 계산 → 차이가 작을수록 안정
--   · 그룹 크기(개찰 수) 구간 10~29 · 30~59 · 60~119 · 120~299 · 300~599 × 유형 3 × 12곳 무작위 + 076 표본 회사 30곳의 실제 그룹
--  1) group_open: 최근 12개월 경쟁 입찰 개찰 + 그룹 키 (화면 만들 때 그대로 씀 — 그때 매일 갱신 예약 추가)
--  2) ops_group_sample: 측정할 그룹 (처음 한 번만 뽑음) · 3) measure_group(id) 그룹 1개 측정(가벼움, Claude 가 테스트 계정으로 호출)
--  측정용 표·함수(ops_group_sample, measure_group*)는 화면 확정 후 삭제 · 2026-12-31 뒤엔 작동 안 함
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 최근 12개월 개찰 목록을 만드는 데 1~3분. 여러 번 실행해도 됩니다.
-- =========================================================
set statement_timeout = '15min';

-- 1) 그룹 키가 붙은 최근 12개월 개찰
create table if not exists public.group_open (
  opening_id  bigint primary key,
  type        text not null,     -- 물품·용역·공사
  gkey        text not null,     -- 물품 품명 8자리 · 용역·공사 요구 업종
  rl          text[],            -- 지역 제한 ('전국' 제외, 예: {경상남도 김해시} · {경상남도})
  opened_at   timestamptz not null,
  org         text,              -- 수요기관(없으면 공고기관)
  participants int,
  winner      bigint,
  est         bigint             -- 공고 추정가격
);
create index if not exists group_open_key on public.group_open (type, gkey);
alter table public.group_open enable row level security;
revoke all on public.group_open from anon, authenticated;

create or replace function public.refresh_group_open()
returns int language plpgsql volatile security definer set search_path = public
set statement_timeout = '15min' as $$
declare n int;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_group_open')) then return -1; end if;
  -- 공고 한 건 = 마지막 차수 한 줄 (refresh_seg_months 와 같은 방식 — notices 한 번 훑기)
  create temp table _gn on commit drop as
    select distinct on (bid_no) bid_no,
           case bid_type when '물품' then left(p_code, 8) else industry_mid end as gkey,
           (select array_agg(v order by v) from unnest(region_limit) v where v <> '전국') as rl,
           est_price as est
    from notices
    where posted_at >= now() - interval '14 months'
    order by bid_no, bid_ord desc;
  delete from group_open;
  insert into group_open (opening_id, type, gkey, rl, opened_at, org, participants, winner, est)
    select o.id, o.bid_type, t.gkey, t.rl, o.opened_at, coalesce(o.demand_org, o.org), o.participants, o.winner_bizno, t.est
    from openings o join _gn t on t.bid_no = o.bid_no
    where o.opened_at >= now() - interval '12 months' and o.opened_at <= now()
      and coalesce(o.participants, 2) >= 2 and o.bid_type in ('물품', '용역', '공사') and coalesce(t.gkey, '') <> ''
    on conflict (opening_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.refresh_group_open() from anon, authenticated, public;

select public.refresh_group_open() as "그룹 개찰 행 수";

-- 그룹 크기 계산용 집계 (한 번 훑기): 공사·용역 = 시군 제한 수 + 같은 시도 전체 제한 수 · 물품 = 시도 안 제한 수
drop table if exists _gsize;
create temp table _gsize as
with u as (select g.type, g.gkey, g.opening_id, v from public.group_open g, unnest(g.rl) v),
c as (select type, gkey, v, count(distinct opening_id)::int as n from u where type in ('공사', '용역') group by 1, 2, 3)
select s.type, s.gkey, s.v as sgg, split_part(s.v, ' ', 1) as sido, s.n + coalesce(d.n, 0) as n
from c s left join c d on d.type = s.type and d.gkey = s.gkey and d.v = split_part(s.v, ' ', 1)
where s.v like '% %'
union all
select type, gkey, null, sido, count(distinct opening_id)::int from (select type, gkey, opening_id, split_part(v, ' ', 1) as sido from u where type = '물품') z group by 1, 2, 4;

-- 2) 측정할 그룹 (처음 한 번만 뽑음)
create table if not exists public.ops_group_sample (
  id int primary key, src text not null, type text not null, gkey text not null,
  sgg text, sido text, bizno bigint, n_open int, band text, result jsonb, at timestamptz
);
alter table public.ops_group_sample enable row level security;
revoke all on public.ops_group_sample from anon, authenticated;

do $$
begin
  if exists (select 1 from public.ops_group_sample) then return; end if;
  perform setseed(0.42);
  insert into public.ops_group_sample (id, src, type, gkey, sgg, sido, n_open, band)
  with allg as (select type, gkey, sgg, sido, n from _gsize),
  banded as (
    select *, case when n between 10 and 29 then '10~29' when n between 30 and 59 then '30~59' when n between 60 and 119 then '60~119'
                   when n between 120 and 299 then '120~299' when n between 300 and 599 then '300~599' end as band
    from allg
  ),
  pick as (
    select *, row_number() over (partition by type, band order by random()) as k from banded where band is not null
  )
  select row_number() over (order by type, band, k)::int, 'band', type, gkey, sgg, sido, n, band from pick where k <= 12;

  -- 076 표본 회사 30곳의 실제 그룹: 12개월 투찰에서 가장 많은 그룹 키 · 시군(공사·용역) / 시도(물품)
  insert into public.ops_group_sample (id, src, type, gkey, sgg, sido, bizno)
  select 1000 + row_number() over (order by m.bizno)::int, 'co', m.type, k.gkey,
         case when m.type <> '물품' then k.sgg end,
         case when m.type = '물품' then k.sido else coalesce(split_part(k.sgg, ' ', 1), k.sido) end, m.bizno
  from public.ops_match m
  cross join lateral (
    select (select mode() within group (order by g.gkey) from public.bid_results r join public.group_open g on g.opening_id = r.opening_id
             where r.bizno = m.bizno and g.type = m.type) as gkey
  ) k0
  cross join lateral (
    select k0.gkey,
           (select mode() within group (order by v) from public.bid_results r join public.group_open g on g.opening_id = r.opening_id, unnest(g.rl) v
             where r.bizno = m.bizno and g.type = m.type and g.gkey = k0.gkey and v like '% %') as sgg,
           (select mode() within group (order by split_part(v, ' ', 1)) from public.bid_results r join public.group_open g on g.opening_id = r.opening_id, unnest(g.rl) v
             where r.bizno = m.bizno and g.type = m.type and g.gkey = k0.gkey) as sido
  ) k
  where k0.gkey is not null and coalesce(k.sgg, k.sido) is not null;
end $$;

-- 그룹 크기 분포 (측정 대상 전체 후보 — 유형·구간별 그룹 수)
create table if not exists public.ops_group_dist (type text, band text, groups int, primary key (type, band));
alter table public.ops_group_dist enable row level security;
revoke all on public.ops_group_dist from anon, authenticated;
truncate public.ops_group_dist;
insert into public.ops_group_dist
select type, case when n < 10 then '0~9' when n < 30 then '10~29' when n < 60 then '30~59' when n < 120 then '60~119'
                  when n < 300 then '120~299' when n < 600 then '300~599' else '600+' end, count(*)::int
from _gsize group by 1, 2;

-- 3) 그룹 1개 측정 (번갈아 나눈 두 묶음 + 전체)
create or replace function public.measure_group(p_id int)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '30s' as $$
declare s record; r jsonb; t0 timestamptz := clock_timestamp();
begin
  if now() > '2026-12-31' then return null; end if;
  select * into s from ops_group_sample where id = p_id;
  if s is null then return null; end if;

  create temp table if not exists _mg (opening_id bigint, h int, org text, participants int, winner bigint, est bigint) on commit drop;
  truncate _mg;
  insert into _mg
  select g.opening_id, (row_number() over (order by g.opened_at, g.opening_id) % 2)::int, g.org, g.participants, g.winner, g.est
  from group_open g
  where g.type = s.type and g.gkey = s.gkey
    and case when s.type = '물품' then exists (select 1 from unnest(g.rl) v where split_part(v, ' ', 1) = s.sido)
             else (s.sgg = any(g.rl) or s.sido = any(g.rl)) end;

  create temp table if not exists _mf (h int, bizno bigint, n int, w int) on commit drop;
  truncate _mf;
  insert into _mf
  select m.h, b.bizno, count(*)::int, count(*) filter (where b.bizno = m.winner)::int
  from _mg m join bid_results b on b.opening_id = m.opening_id group by 1, 2;

  with part as (select 0 as h union all select 1 union all select 2),     -- 2 = 전체
  f as (
    select 2 as h, bizno, sum(n)::int as n, sum(w)::int as w from _mf group by bizno
    union all select h, bizno, n, w from _mf
  ),
  st as (
    select p.h,
      (select count(*) from _mg m where p.h = 2 or m.h = p.h) as opens,
      (select count(*) from f where f.h = p.h) as firms,
      (select percentile_cont(0.5) within group (order by n) from f where f.h = p.h) as med,
      (select percentile_cont(0.25) within group (order by n) from f where f.h = p.h) as p25,
      (select percentile_cont(0.75) within group (order by n) from f where f.h = p.h) as p75,
      (select avg((w > 0)::int) from f where f.h = p.h) as win_firms,
      (select avg((n = 1)::int) from f where f.h = p.h) as one_bid,
      (select percentile_cont(0.5) within group (order by participants) from _mg m where (p.h = 2 or m.h = p.h) and participants > 0) as part_med,
      (select sum(est) from _mg m where p.h = 2 or m.h = p.h) as est_sum,
      (select array_agg(bizno) from (select bizno from f where f.h = p.h order by n desc, bizno limit 5) z) as top5,
      (select array_agg(org) from (select org from _mg m where (p.h = 2 or m.h = p.h) and org is not null group by org order by count(*) desc, org limit 5) z) as org5
    from part p
  )
  select jsonb_build_object(
    'all', (select jsonb_build_object('opens', opens, 'firms', firms, 'med', med, 'p25', p25, 'p75', p75, 'win_firms', round(win_firms, 3),
                                      'one_bid', round(one_bid, 3), 'part_med', part_med, 'est_sum', est_sum) from st where h = 2),
    'a', (select jsonb_build_object('opens', opens, 'firms', firms, 'med', med, 'win_firms', round(win_firms, 3), 'part_med', part_med) from st where h = 0),
    'b', (select jsonb_build_object('opens', opens, 'firms', firms, 'med', med, 'win_firms', round(win_firms, 3), 'part_med', part_med) from st where h = 1),
    'top5_same', (select count(*) from (select unnest(top5) from st where h = 0 intersect select unnest(top5) from st where h = 1) z),
    'org5_same', (select count(*) from (select unnest(org5) from st where h = 0 intersect select unnest(org5) from st where h = 1) z),
    'ms', round(extract(epoch from clock_timestamp() - t0) * 1000)
  ) into r;

  update ops_group_sample set result = r, at = now(), n_open = coalesce(n_open, (r->'all'->>'opens')::int) where id = p_id;
  return r;
end $$;
revoke all on function public.measure_group(int) from anon, public;
grant execute on function public.measure_group(int) to authenticated;

-- 측정 목록·결과 읽기 (Claude 가 테스트 계정으로 요약)
create or replace function public.measure_group_list()
returns jsonb language sql stable security definer set search_path = public as $$
  select case when now() > '2026-12-31' then null else jsonb_build_object(
    'sample', (select jsonb_agg(jsonb_build_object('id', id, 'src', src, 'type', type, 'gkey', gkey, 'sgg', sgg, 'sido', sido, 'n', n_open, 'band', band, 'r', result) order by id) from ops_group_sample),
    'dist', (select jsonb_agg(jsonb_build_object('type', type, 'band', band, 'groups', groups)) from ops_group_dist),
    'rows', (select count(*) from group_open)
  ) end
$$;
revoke all on function public.measure_group_list() from anon, public;
grant execute on function public.measure_group_list() to authenticated;


-- 확인
select (select count(*) from public.group_open) as "그룹 개찰",
       (select count(*) from public.ops_group_sample where src = 'band') as "크기별 표본(최대 180)",
       (select count(*) from public.ops_group_sample where src = 'co') as "회사 그룹(최대 30)";

-- 084 수요기관 주소 적용 점검 (2026-12-09) — 읽기 전용, 아무것도 바꾸지 않음. 여러 번 실행해도 됨
--  083 전체 받기 완료(12/9 오후) 뒤: 개찰 기관 이름이 수요기관 이름과 얼마나 일치하는지,
--  지역을 아는 비율이 이름 추정(org_loc_name) 대비 얼마나 올랐는지, 두 방식이 시도를 다르게 본 경우는 몇인지
--  대상: 최근 12개월 개찰 (화면의 경쟁사 투찰 지역과 같은 기준 = 수요기관 이름, 없으면 공고 기관 이름)
--  결과는 한 항목 한 줄 표 (목록 항목은 여러 줄). 수십 초 걸릴 수 있음
set statement_timeout = '5min';

with x as (
with o as (
  select coalesce(demand_org, org) as org, count(*) as n
  from openings
  where opened_at >= now() - interval '12 months' and opened_at <= now() and coalesce(demand_org, org) is not null
  group by 1
),
d as (
  select name, count(*) as codes, count(distinct split_part(rgn_nm, ' ', 1)) as sidos
  from dminstt where rgn_nm is not null group by name
),
j as (
  select o.org, o.n, d.codes, d.sidos, org_loc_name(o.org) as by_name, org_loc(o.org) as final
  from o left join d on d.name = o.org
),
s as (
  select
    count(*) as orgs,
    sum(n) as openings,
    count(*) filter (where codes is not null) as orgs_matched,
    sum(n) filter (where codes is not null) as openings_matched,
    sum(n) filter (where sidos > 1) as openings_ambiguous,
    sum(n) filter (where by_name[1] is not null) as sido_by_name,
    sum(n) filter (where final[1] is not null) as sido_final,
    sum(n) filter (where by_name[2] is not null) as sigun_by_name,
    sum(n) filter (where final[2] is not null) as sigun_final,
    sum(n) filter (where by_name[1] is not null and final[1] is not null and by_name[1] <> final[1]) as sido_disagree
  from j
)
select jsonb_build_object(
  '수요기관 수', (select count(*) from dminstt),
  '주소 있는 수요기관', (select count(*) from dminstt where rgn_nm is not null),
  '개찰 기관 이름 수', s.orgs,
  '개찰 건수', s.openings,
  '이름 일치 기관 비율 %', round(100.0 * s.orgs_matched / nullif(s.orgs, 0), 1),
  '이름 일치 개찰 비율 %', round(100.0 * s.openings_matched / nullif(s.openings, 0), 1),
  '같은 이름 시도 갈림 개찰 %', round(100.0 * s.openings_ambiguous / nullif(s.openings, 0), 1),
  '시도 확인 % (이름 추정 → 주소 우선)', round(100.0 * s.sido_by_name / nullif(s.openings, 0), 1) || ' → ' || round(100.0 * s.sido_final / nullif(s.openings, 0), 1),
  '시군 확인 % (이름 추정 → 주소 우선)', round(100.0 * s.sigun_by_name / nullif(s.openings, 0), 1) || ' → ' || round(100.0 * s.sigun_final / nullif(s.openings, 0), 1),
  '시도 불일치 개찰 %', round(100.0 * s.sido_disagree / nullif(s.openings, 0), 1),
  '불일치 예시', (select jsonb_agg(x) from (select org || ' : ' || by_name[1] || ' → ' || final[1] as x from j
                   where by_name[1] is not null and final[1] is not null and by_name[1] <> final[1] order by n desc limit 8) t),
  '미일치 상위 기관', (select jsonb_agg(x) from (select org || ' (' || n || ')' as x from j where codes is null order by n desc limit 12) t),
  '더원아이티 지역', (select jsonb_agg(x) from (
      select coalesce(l[1], '미상') || ' ' || coalesce(l[2], '') || ' : ' || count(*) as x
      from bid_results r join openings op on op.id = r.opening_id
      cross join lateral (select org_loc(coalesce(op.demand_org, op.org)) as l) z
      where r.bizno = 3148154888 and op.opened_at >= now() - interval '12 months' and op.opened_at <= now()
      group by l[1], l[2] order by count(*) desc limit 5) t)
) as r
from s
)
select e.key as "항목", coalesce(a.v, e.value #>> '{}') as "값"
from x cross join jsonb_each(x.r) e
left join lateral jsonb_array_elements_text(case when jsonb_typeof(e.value) = 'array' then e.value end) a(v) on true
order by e.key;

-- =========================================================
-- 072: 투찰 금액 계산 — 경쟁 규모(예상 참가 · 1순위 기대) + 기관 사정률 검정용 값 (2026-12-01, 사용자 확정 A·D)
--  배경 (12/1 측정, 유형별 최근 개찰 8,000건)
--   · 사정률을 골라 얻는 1순위 이득은 운(무작위 기대값)과 거의 같음 → 1순위 확률은 대부분 '참가 업체 수'가 정함
--   · 같은 기관 과거 참가 수로 예측하면 실제가 절반~2배 안: 물품 64% · 용역 54% · 공사 55% (전체 중앙값 예측 57·38·35%)
--   · 기관별 사정률 경향: 10건 이상 기관 540곳 중 1% 유의 차이 9곳 (우연 기대 5.4곳) → 대부분 경향 없음
--  bid_competition(p_type, p_org, p_base)
--   org  : 같은 기관(수요기관 우선) 같은 유형 최근 개찰 20건의 참가 수 — 25·50·75% · 1순위 기대(평균 1/(참가+1))
--   band : 같은 유형, 기초금액 0.5~2배, 최근 1년 300건
--   type : 같은 유형 최근 1년 2,000건
--   org_sajeong : 같은 기관 최근 3년 사정률 (최대 200건) — 화면에서 전체 분포와 평균 차이 검정
--  공개 조달 데이터라 누구나 · 기관 색인(openings_org_idx, 034) · 제한 5초
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

create or replace function public.bid_competition(p_type text, p_org text, p_base numeric default null)
returns jsonb language sql stable security definer set search_path = public
set statement_timeout = '5s' as $$
  with org_op as (
    select o.participants, o.planned_price, o.base_amount
    from openings o
    where p_org is not null and p_org !~ '조달청'
      and coalesce(o.demand_org, o.org) = p_org and o.bid_type = p_type
      and o.opened_at >= now() - interval '3 years'
    order by coalesce(o.demand_org, o.org), o.opened_at desc
    limit 200
  ),
  org_p as (
    select o.participants as p from openings o
    where p_org is not null and p_org !~ '조달청'
      and coalesce(o.demand_org, o.org) = p_org and o.bid_type = p_type and o.participants > 0
      and o.opened_at >= now() - interval '3 years'
    order by coalesce(o.demand_org, o.org), o.opened_at desc
    limit 20
  ),
  band_p as (
    select o.participants as p from openings o
    where p_base > 0 and o.bid_type = p_type and o.participants > 0
      and o.base_amount between p_base * 0.5 and p_base * 2
      and o.opened_at >= now() - interval '1 year'
    order by o.opened_at desc
    limit 300
  ),
  type_p as (
    select o.participants as p from openings o
    where o.bid_type = p_type and o.participants > 0 and o.opened_at >= now() - interval '1 year'
    order by o.opened_at desc
    limit 2000
  )
  select jsonb_build_object(
    'org',  (select jsonb_build_object('n', count(*), 'p25', percentile_cont(0.25) within group (order by p), 'p50', percentile_cont(0.5) within group (order by p),
                      'p75', percentile_cont(0.75) within group (order by p), 'win', round(avg(1.0 / (p + 1)), 4)) from org_p),
    'band', (select jsonb_build_object('n', count(*), 'p25', percentile_cont(0.25) within group (order by p), 'p50', percentile_cont(0.5) within group (order by p),
                      'p75', percentile_cont(0.75) within group (order by p), 'win', round(avg(1.0 / (p + 1)), 4)) from band_p),
    'type', (select jsonb_build_object('n', count(*), 'p25', percentile_cont(0.25) within group (order by p), 'p50', percentile_cont(0.5) within group (order by p),
                      'p75', percentile_cont(0.75) within group (order by p), 'win', round(avg(1.0 / (p + 1)), 4)) from type_p),
    'org_sajeong', coalesce((select jsonb_agg(round(planned_price::numeric / base_amount * 100, 3)) from org_op
                             where base_amount > 0 and planned_price > 0 and planned_price::numeric / base_amount between 0.9 and 1.1), '[]'::jsonb)
  )
$$;
revoke all on function public.bid_competition(text, text, numeric) from public;
grant execute on function public.bid_competition(text, text, numeric) to anon, authenticated;

-- 확인: 서울대학교 물품 (org 의 n 이 0보다 크면 정상)
select public.bid_competition('물품', '서울대학교', 50000000) - 'org_sajeong' as "결과";

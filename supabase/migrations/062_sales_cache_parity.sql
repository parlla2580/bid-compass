-- =========================================================
-- 062: 영업 미리 계산 — 공사·용역 계약 개수를 예전 화면과 맞춤 (2026-11-29, 061 확인 결과)
--  061 결과: 수의계약 기관 695곳(예전 브라우저 방식) → 475곳(미리 계산)
--  원인: 공사·용역(분류 코드)을 코드마다 최근 250건만 담음. 예전 방식은 코드 묶음 전체에서 최대 3,000건
--  바꿈: 분류 코드는 코드마다 최근 1,000건까지 (물품 세부 줄은 그대로) → 다음 매시 47분에 다시 계산
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

create or replace function public.sales_live(p_codes text[])
returns jsonb language sql stable security definer set search_path = public
set statement_timeout = '10min' as $$
  with c as (select distinct x as code from unnest(p_codes) x where x ~ '^\d{8}$'),
  n as (select greatest(150, 3000 / greatest((select count(*) from c), 1))::int as per),
  lines as (
    select l.* from c cross join lateral (
      select x.contract_id, x.code, x.item_name, x.name, x.unit_price, x.qty from contract_lines x
      where x.code = c.code and x.contract_date <= current_date + 1
      order by x.contract_date desc limit (select per from n)) l
    union
    select l.* from c cross join lateral (
      select x.contract_id, x.code, x.item_name, x.name, x.unit_price, x.qty from contract_lines x
      where x.code = c.code and x.contract_date between current_date - 365 and current_date - 320
      order by x.contract_date desc limit 200) l
  ),
  goods as (
    select contract_id as id, array_agg(distinct code) as codes,
           to_jsonb((array_agg(jsonb_build_object('name', coalesce(nullif(item_name, ''), name, ''), 'unitPrice', unit_price, 'qty', qty)))[1:5]) as items
    from lines group by contract_id
  ),
  cls as (
    select k.id, array[c.code] as codes from c cross join lateral (
      select y.id from contracts y where y.class_code = c.code and y.contract_date <= current_date + 1
      order by y.contract_date desc limit 1000) k
    union
    select k.id, array[c.code] from c cross join lateral (
      select y.id from contracts y where y.class_code = c.code and y.contract_date between current_date - 365 and current_date - 320
      order by y.contract_date desc limit 200) k
  ),
  ids as (select id, codes, items from goods union all select id, codes, null::jsonb from cls),
  merged as (
    select i.id, array_agg(distinct cd) as codes, (array_agg(i.items) filter (where i.items is not null))[1] as items
    from ids i cross join lateral unnest(i.codes) cd group by i.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', k.id, 'bid_type', k.bid_type, 'title', k.title, 'org', k.org, 'org_kind', k.org_kind, 'method', k.method,
    'amount', k.amount, 'contract_date', k.contract_date, 'end_date', k.end_date, 'dept', k.dept, 'demand_orgs', k.demand_orgs,
    'corps', (select coalesce(jsonb_agg(jsonb_build_object('name', e->>'name')), '[]'::jsonb) from jsonb_array_elements(coalesce(k.corps, '[]'::jsonb)) e),
    'notice_no', k.notice_no, 'base_detail', k.base_detail, 'detail_url', k.detail_url,
    'codes', to_jsonb(m.codes), 'items', coalesce(m.items, '[]'::jsonb))), '[]'::jsonb)
  from merged m join contracts k on k.id = m.id
$$;
revoke all on function public.sales_live(text[]) from anon, authenticated, public;

-- 저장된 결과는 그대로 보여 주다가 다음 매시 47분에 새로 계산
update public.sales_cache set at = now() - interval '2 days' where at is not null;

select count(*) as "다시 계산할 묶음" from public.sales_cache where used_at > now() - interval '14 days';

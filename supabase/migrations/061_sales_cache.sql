-- =========================================================
-- 061: 영업 미리 계산 (2026-11-29 영업 개편 확정안)
--  지금: 영업 화면이 열릴 때마다 브라우저가 품목 코드마다 계약 세부를 따로 읽음 → 12~14초 · 디스크 I/O 큼
--  바꿈: 같은 품목 코드 묶음이면 결과를 저장해 두고 바로 돌려줌
--   · 처음 보는 코드 묶음: my_sales 가 '계산할 목록'에 올림 → 예약 'sales-cache'(매시 47분)가 계산
--     (그 사이 화면은 예전 방식으로 보여 줌 — 첫 1회만 느림)
--   · 최근 14일 안에 쓴 묶음만 20시간마다 새로 계산 · 30일 안 쓴 묶음은 지움
--   · '작년 이맘때 구매'용으로 1년 전 같은 시기(오늘-365일 ~ 오늘-320일) 계약도 함께 담음
--   · 업체 정보는 이름만 담음 (대표자명 등은 담지 않음)
--  함께: 경쟁사 시장에 '경쟁사 낙찰' 수 추가 (my_market_live)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
--  ⚠ '지금 한 번' 예약은 쓰지 않음 (058 교훈) — 첫 계산은 다음 매시 47분
-- =========================================================

create table if not exists public.sales_cache (
  key     text primary key,         -- 정렬한 품목 코드를 ',' 로 이은 것
  codes   text[] not null,
  result  jsonb,                    -- null = 아직 계산 전
  at      timestamptz,
  used_at timestamptz not null default now()
);
alter table public.sales_cache enable row level security;
revoke all on public.sales_cache from anon, authenticated;

-- 1) 계산 — 코드마다 최근 계약 + 1년 전 같은 시기 계약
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
      order by y.contract_date desc limit (select per from n)) k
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

-- 2) 화면용 — 저장된 결과가 있으면 돌려주고, 없으면 '계산할 목록'에 올리고 null
create or replace function public.my_sales(p_codes text[])
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare k text; r record;
begin
  if auth.uid() is null then return null; end if;
  if coalesce(array_length(p_codes, 1), 0) > 60 then return null; end if;
  k := array_to_string(array(select distinct x from unnest(p_codes) x where x ~ '^\d{8}$' order by 1), ',');
  if k = '' then return null; end if;
  select result, at into r from sales_cache where key = k;
  if found then
    update sales_cache set used_at = now() where key = k and used_at < now() - interval '1 hour';
    if r.result is null then return null; end if;
    return jsonb_build_object('at', r.at, 'rows', r.result);
  end if;
  insert into sales_cache (key, codes) values (k, string_to_array(k, ',')) on conflict (key) do nothing;
  return null;
end $$;
revoke all on function public.my_sales(text[]) from anon, public;
grant execute on function public.my_sales(text[]) to authenticated;

-- 3) 미리 계산 — 한 번에 3묶음, 계산 전 것부터
create or replace function public.refresh_sales_cache()
returns int language plpgsql volatile security definer set search_path = public
set statement_timeout = '15min' as $$
declare r record; n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_sales_cache')) then return -1; end if;
  delete from sales_cache where used_at < now() - interval '30 days';
  for r in
    select key, codes from sales_cache
    where used_at > now() - interval '14 days' and (at is null or at < now() - interval '20 hours')
    order by at nulls first limit 3
  loop
    update sales_cache set result = sales_live(r.codes), at = now() where key = r.key;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.refresh_sales_cache() from anon, authenticated, public;

select cron.schedule('sales-cache', '47 * * * *', $job$select public.refresh_sales_cache()$job$);

-- 4) 경쟁사 시장에 '경쟁사 낙찰' 수 추가 · 6곳 → 10곳 (영업 탭 목록용)
--    my_market_live = 023 의 시장 계산(049 에서 이름만 바꿈) — 바뀐 곳은 others(경쟁사 시장) 세 줄뿐
create or replace function public.my_market_live(p_years int default 3, p_market text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me bigint := my_verified_bizno();
  since timestamptz := now() - make_interval(years => p_years);
  result jsonb;
begin
  if me is null then
    return jsonb_build_object('verified', false);
  end if;

  with mine_all as (
    select o.id, o.bid_type, coalesce(o.demand_org, o.org) as org, o.opened_at, o.winner_bizno, o.winner_amount,
           1.0 / ln(exp(1.0) + greatest(coalesce(o.participants, 1), 1) - 1) as w,
           case
             when o.bid_type = '물품' and n.p_code is not null then '물품:' || left(n.p_code, 6)
             when o.bid_type = '용역' and n.s_code is not null then '용역:' || left(n.s_code, 6)
             when o.bid_type = '공사' and n.industry_mid is not null then '공사:' || n.industry_mid
             else o.bid_type
           end as seg,
           case
             when o.bid_type = '물품' and n.p_code is not null then n.product_name
             when o.bid_type = '용역' and n.s_code is not null then n.s_name
             when o.bid_type = '공사' and n.industry_mid is not null then n.industry_mid
             else o.bid_type || ' (분류 없음)'
           end as seg_name
    from bid_results r
    join openings o on o.id = r.opening_id
    left join lateral (
      select x.p_code, x.s_code, x.s_name, x.product_name, x.industry_mid
      from notices x where x.bid_no = o.bid_no order by x.bid_ord desc limit 1
    ) n on true
    where r.bizno = me and o.opened_at >= since
  ),
  segs as (
    -- 시장 목록 — 이름은 가장 많이 나온 것
    select seg, count(*) as n, mode() within group (order by seg_name) as name, min(bid_type) as bid_type
    from mine_all group by seg
  ),
  mine as (select * from mine_all where p_market is null or seg = p_market),
  my_w as (select coalesce(sum(w), 0) as total, count(*) as n from mine),
  co as (
    -- 이 시장에 함께 들어온 업체
    select b.bizno, count(*) as shared, sum(m.w) as shared_w, min(m.opened_at) as first_seen, max(m.opened_at) as last_met
    from mine m join bid_results b on b.opening_id = m.id
    where b.bizno <> me
    group by b.bizno
    having count(*) >= case when (select n from my_w) >= 10 then 3 else 2 end
  ),
  cand as (select * from co order by shared_w desc limit 60),
  their as (
    select c.bizno, sum(1.0 / ln(exp(1.0) + greatest(coalesce(o.participants, 1), 1) - 1)) as total_w, count(*) as total_n
    from cand c join bid_results b on b.bizno = c.bizno join openings o on o.id = b.opening_id
    where o.opened_at >= since
    group by c.bizno
  ),
  market as (
    select winner_bizno, sum(winner_amount) as amt, count(*) as wins
    from mine where winner_bizno is not null and winner_amount > 0
    group by winner_bizno
  ),
  scored as (
    select c.bizno, c.shared, c.first_seen, c.last_met, t.total_n, coalesce(mk.wins, 0) as wins, coalesce(mk.amt, 0) as win_amount,
           c.shared_w / nullif(sqrt((select total from my_w) * t.total_w), 0) as sim
    from cand c join their t on t.bizno = c.bizno left join market mk on mk.winner_bizno = c.bizno
  ),
  -- 동점 풀기: 유사도(소수 셋째 자리) → 이 시장 낙찰 횟수 → 최근에 만난 순 → 함께 들어간 수
  top as (select * from scored order by round(sim::numeric, 3) desc nulls last, wins desc, last_met desc, shared desc limit 10),
  market_total as (select coalesce(sum(amt), 0) as amt, coalesce(sum(wins), 0) as n from market),
  others as (
    select coalesce(o.demand_org, o.org) as org, o.bid_type, count(distinct b.bizno) as firms, count(distinct o.id) as openings,
           count(distinct o.id) filter (where o.winner_bizno = b.bizno) as wins
    from top t join bid_results b on b.bizno = t.bizno join openings o on o.id = b.opening_id
    where o.opened_at >= now() - interval '1 year'
      and coalesce(o.demand_org, o.org) is not null
      and (p_market is null or o.bid_type = (select bid_type from segs where seg = p_market))
      and not exists (select 1 from mine m where m.org = coalesce(o.demand_org, o.org))
    group by 1, 2
    having count(distinct b.bizno) >= 2
    order by firms desc, openings desc
    limit 10
  )
  select jsonb_build_object(
    'verified', true,
    'years', p_years,
    'market_key', p_market,
    'markets', coalesce((select jsonb_agg(jsonb_build_object('key', seg, 'name', name, 'type', bid_type, 'openings', n) order by n desc)
                         from (select * from segs order by n desc limit 8) s), '[]'::jsonb),
    'my_openings', (select n from my_w),
    'competitors', coalesce((
      select jsonb_agg(jsonb_build_object(
        'bizno', t.bizno, 'name', coalesce(c.name, '업체명 미상'), 'shared', t.shared, 'their_total', t.total_n,
        'sim', round(t.sim::numeric, 3), 'last_met', t.last_met,
        'wins', t.wins, 'win_amount', t.win_amount)
        order by round(t.sim::numeric, 3) desc nulls last, t.wins desc, t.last_met desc, t.shared desc)
      from top t left join bid_companies c on c.bizno = t.bizno), '[]'::jsonb),
    'market', jsonb_build_object(
      'openings_with_winner', (select n from market_total),
      'total_amount', (select amt from market_total),
      'mine', coalesce((select amt from market where winner_bizno = me), 0),
      'my_wins', coalesce((select wins from market where winner_bizno = me), 0),
      'leaders', coalesce((
        select jsonb_agg(jsonb_build_object('name', coalesce(c.name, '업체명 미상'), 'amount', x.amt, 'wins', x.wins, 'me', x.winner_bizno = me) order by x.amt desc)
        from (select * from market order by amt desc limit 5) x left join bid_companies c on c.bizno = x.winner_bizno), '[]'::jsonb)),
    'other_markets', coalesce((select jsonb_agg(jsonb_build_object('org', org, 'type', bid_type, 'firms', firms, 'openings', openings, 'wins', wins)) from others), '[]'::jsonb),
    'newcomers', coalesce((
      select jsonb_agg(jsonb_build_object('name', coalesce(c.name, '업체명 미상'), 'shared', s.shared, 'first_seen', s.first_seen) order by s.shared desc)
      from (select * from co where first_seen >= now() - interval '90 days' and shared >= 2 order by shared desc limit 5) s
      left join bid_companies c on c.bizno = s.bizno), '[]'::jsonb)
  ) into result;

  return result;
end $$;
revoke all on function public.my_market_live(int, text) from anon, authenticated, public;
-- 저장된 시장 분석은 다음 미리 계산 때 새 값으로 (그 전에는 예전 값을 그대로 보여 줌)
update public.analysis_cache set at = now() - interval '2 days' where kind = 'market';

-- 확인: 예약 · 함수
select j.jobname as "예약", j.schedule as "주기",
       (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'public' and p.proname in ('sales_live', 'my_sales', 'refresh_sales_cache')) as "함수(3이면 정상)"
from cron.job j where j.jobname = 'sales-cache';

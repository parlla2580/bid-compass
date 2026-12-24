-- =========================================================
-- 091: 지역의무 공동도급 반영 · 참가 1곳 제외 (2026-12-24, 사용자 승인)
--  문제(090 확인 때 발견)
--   · 지역의무 공동도급 공사는 지역 제한이 '없음'으로 등록돼 다른 시·도 업체에도 '참가 가능'으로 나옴
--     (12/24 진행 중 공사 약 2,100건 중 62건, 62건 모두 지역 제한 없음)
--   · 참가 업체가 1곳뿐인 수의계약도 미참여 공고에 포함됨
--  근거: 국가계약법 시행령 제72조 제3항 — 공사현장을 관할하는 시·도에 본점이 있는 업체 1인 이상을 공동수급체 구성원으로
--  변경
--   1) notice_duty(raw)  공고 원본 → {rate: 의무 비율, in: [의무 지역]} · 해당 없으면 null
--      의무 지역 이름이 비어 있으면(대부분) 공사현장의 시·도
--   2) duty_can(...)      '참가 가능'인 공사만 원본을 읽어, 우리 소재지가 의무 지역 밖이면 'c'(확인 필요)
--   3) open_notices()     공고 목록에 duty 항목 추가 (공사만 계산)
--   4) my_missed_live / my_missed  위 판정 적용 · 참가 2곳 이상만 · 저장값 v=4
--  공고 표는 바꾸지 않음. 원본을 줄여 저장한 11월 중순 이전 마감 공고에는 이 항목이 없어 예전처럼 판정됨 (수집기는 12/24부터 항목 보관)
--  lib/judge.ts dutyRule · lib/data.ts dutyOf 와 같은 규칙 — 한쪽을 바꾸면 함께 바꿀 것
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다. 함수만 바꿔 몇 초 안에 끝납니다.
-- =========================================================

create or replace function public.notice_duty(p_raw jsonb)
returns jsonb language sql immutable as $$
  select case when p_raw->>'rgnDutyJntcontrctYn' = 'Y' then jsonb_build_object(
    'rate', case when p_raw->>'rgnDutyJntcontrctRt' ~ '^[0-9]+([.][0-9]+)?$' then (p_raw->>'rgnDutyJntcontrctRt')::numeric end,
    'in', coalesce(
      (select jsonb_agg(btrim(v) order by i) from unnest(array[p_raw->>'jntcontrctDutyRgnNm1', p_raw->>'jntcontrctDutyRgnNm2', p_raw->>'jntcontrctDutyRgnNm3']) with ordinality t(v, i) where btrim(v) <> ''),
      case when split_part(btrim(p_raw->>'cnstrtsiteRgnNm'), ' ', 1) ~ '(시|도)$' then jsonb_build_array(split_part(btrim(p_raw->>'cnstrtsiteRgnNm'), ' ', 1)) end,
      '[]'::jsonb)) end
$$;

-- p_can 이 'y'인 공사만 원본을 읽음 (원본이 커서 꼭 필요한 줄만)
create or replace function public.duty_can(p_can text, p_type text, p_id bigint, p_loc text)
returns text language plpgsql stable set search_path = public as $$
declare d jsonb; loc text;
begin
  if p_can is distinct from 'y' or p_type is distinct from '공사' then return p_can; end if;
  select notice_duty(n.raw) into d from notices n where n.id = p_id;
  if d is null then return p_can; end if;
  loc := nullif(region_now(p_loc), '');
  if loc is not null and exists (select 1 from jsonb_array_elements_text(d->'in') v where loc = region_now(v) or starts_with(loc, region_now(v) || ' ')) then return 'y'; end if;
  return 'c';
end $$;

create or replace function public.open_notices()
returns json language sql stable set statement_timeout = '20s' as $$
  select coalesce(json_agg(t), '[]'::json) from (
    select id, bid_no, bid_ord, bid_type, title, org, demand_org, contract, award, est_price, base_price,
           reserve_rate_min, reserve_rate_max, floor_rate, closes_at, region_limit, region_basis, license_limits,
           product_name, url, posted_at, p_code, p_list, s_code, s_name, kind, prearng, ind_lmt,
           a_value, a_apply, net_cost, base_open_at,
           case when bid_type = '공사' then notice_duty(raw) end as duty
    from public.notices
    where source = 'api' and closes_at >= now()
    order by closes_at, id
  ) t;
$$;
grant execute on function public.open_notices() to anon, authenticated;

-- 미참여 공고 (090 → 지역의무 공동도급 · 참가 2곳 이상)
create or replace function public.my_missed_live(p_days int default 90, p_market text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me bigint := my_verified_bizno();
  segs text[]; c record; result jsonb;
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  select * into c from company_basis(me);

  -- 우리 시장 = 최근 3년 우리가 투찰한 공고의 시장 키 (p_market이 있으면 그 시장만)
  select array_agg(distinct s) into segs from (
    select notice_seg(o.bid_type, n.p_code, n.s_code, n.industry_mid) as s
    from bid_results r join openings o on o.id = r.opening_id
    left join lateral (
      select x.p_code, x.s_code, x.industry_mid from notices x where x.bid_no = o.bid_no order by x.bid_ord desc limit 1
    ) n on true
    where r.bizno = me and o.opened_at >= now() - interval '3 years'
  ) t
  where s like '%:%' and (p_market is null or s = p_market);  -- 분류 없는 '물품'·'공사' 같은 넓은 키는 빼야 시장이 뭉개지지 않음

  if segs is null then return jsonb_build_object('verified', true, 'total', 0, 'v', 4, 'basis', c.basis); end if;

  with nt as (
    -- 최근 p_days일에 마감된 우리 시장 공고 (공고번호별 마지막 차수)
    select distinct on (n.bid_no) n.id, n.bid_no, n.title, coalesce(n.demand_org, n.org) as org, n.closes_at,
           n.bid_type, n.contract, n.est_price, n.region_limit, n.license_limits, n.ind_lmt
    from notices n
    where n.posted_at >= now() - make_interval(days => p_days + 30)
      and n.closes_at >= now() - make_interval(days => p_days) and n.closes_at < now()
      and notice_seg(n.bid_type, n.p_code, n.s_code, n.industry_mid) = any(segs)
    order by n.bid_no, n.bid_ord desc
  ),
  op as materialized (
    -- 개찰된 경쟁 입찰만 (유찰·결과 없음·참가 1곳 제외), 우리가 들어갔는지 · 참가할 수 있었는지
    select nt.title, nt.org, o.id as opening_id, o.participants, o.winner_bizno, o.opened_at,
           exists (select 1 from bid_results r where r.opening_id = o.id and r.bizno = me) as joined,
           duty_can(notice_can(nt.bid_type, nt.contract, nt.est_price, nt.region_limit, nt.license_limits, nt.ind_lmt, c.loc, c.codes, c.size), nt.bid_type, nt.id, c.loc) as can
    from nt
    join lateral (
      select * from openings o where o.bid_no = nt.bid_no and o.participants > 1 order by o.opened_at desc limit 1
    ) o on true
  ),
  missed as (select * from op where not joined and can = 'y'),
  open_all as materialized (
    select distinct on (n.bid_no) n.id, n.title, coalesce(n.demand_org, n.org) as org, n.closes_at,
           duty_can(notice_can(n.bid_type, n.contract, n.est_price, n.region_limit, n.license_limits, n.ind_lmt, c.loc, c.codes, c.size), n.bid_type, n.id, c.loc) as can
    from notices n
    where n.source = 'api' and n.closes_at >= now()
      and notice_seg(n.bid_type, n.p_code, n.s_code, n.industry_mid) = any(segs)
    order by n.bid_no, n.bid_ord desc
  ),
  open_now as (select * from open_all where can = 'y')
  select jsonb_build_object(
    'verified', true,
    'v', 4,
    'basis', c.basis,
    'days', p_days,
    -- 참가 가능 기준: 우리 투찰 + 참가 가능했던 미참여
    'total', (select count(*) from op where joined or can = 'y'),
    'joined', (select count(*) from op where joined),
    'missed', (select count(*) from missed),
    -- 뺀 공고: 시장 전체 · 지역·업종상 참가 불가 · 확인 필요(정보 부족·지명경쟁·지역의무 공동도급)
    'market_total', (select count(*) from op),
    'cannot', (select count(*) from op where not joined and can = 'n'),
    'unsure', (select count(*) from op where not joined and can = 'c'),
    'missed_avg_participants', (select round(avg(participants)) from missed),
    'joined_avg_participants', (select round(avg(participants)) from op where joined),
    'missed_org_n', (select count(distinct org) from missed),
    'missed_orgs', coalesce((
      select jsonb_agg(jsonb_build_object('org', org, 'n', n, 'avg_participants', ap) order by n desc, org)
      from (select org, count(*) n, round(avg(participants)) ap from missed group by org order by count(*) desc, org limit 20) t), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('opening_id', m.opening_id, 'title', m.title, 'org', m.org, 'opened_at', m.opened_at,
               'participants', m.participants, 'winner', b.name, 'winner_bizno', m.winner_bizno) order by m.opened_at desc)
      from (select * from missed order by opened_at desc limit 30) m left join bid_companies b on b.bizno = m.winner_bizno), '[]'::jsonb),
    'winners', coalesce((
      select jsonb_agg(jsonb_build_object('bizno', w.winner_bizno, 'name', b.name, 'n', w.n) order by w.n desc)
      from (select winner_bizno, count(*) n from missed where winner_bizno is not null group by 1 order by 2 desc limit 30) w
      left join bid_companies b on b.bizno = w.winner_bizno), '[]'::jsonb),
    'open_now', (select count(*) from open_now),
    'open_market', (select count(*) from open_all),
    'open_list', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'org', org, 'closes_at', closes_at) order by closes_at)
      from (select * from open_now order by closes_at limit 3) t), '[]'::jsonb)
  ) into result;

  return result;
end $$;
revoke all on function public.my_missed_live(int, text) from anon, authenticated, public;

create or replace function public.my_missed(p_days int default 90, p_market text default null)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '25s' as $$
declare
  me bigint := my_verified_bizno(); k text := p_days || '|' || coalesce(p_market, '');
  r jsonb; t timestamptz; fresh jsonb; b text;
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  select result, at into r, t from analysis_cache where bizno = me and kind = 'missed' and arg = k;
  select basis into b from company_basis(me);
  if r is not null and coalesce((r->>'v')::int, 1) >= 4 and r->>'basis' is not distinct from b and t > now() - interval '12 hours' then return r; end if;
  begin
    fresh := my_missed_live(p_days, p_market);
    insert into analysis_cache (bizno, kind, arg, result, at) values (me, 'missed', k, fresh, now())
    on conflict (bizno, kind, arg) do update set result = excluded.result, at = excluded.at;
    return fresh;
  exception when query_canceled then
    if r is null then raise; end if;
    return r;
  end;
end $$;
revoke all on function public.my_missed(int, text) from anon, public;
grant execute on function public.my_missed(int, text) to authenticated;

-- 확인: 함수 5 · 진행 중 지역의무 공동도급 공사 수(12/24 약 62) · 예시 {"in": ["서울특별시"], "rate": 49}
select (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'public' and p.proname in ('notice_duty', 'duty_can', 'open_notices', 'my_missed_live', 'my_missed')) as "함수(5)",
       (select count(*) from notices where source = 'api' and closes_at >= now() and bid_type = '공사' and notice_duty(raw) is not null) as "지역의무 진행 공사",
       notice_duty('{"rgnDutyJntcontrctYn":"Y","rgnDutyJntcontrctRt":"49","jntcontrctDutyRgnNm1":"","cnstrtsiteRgnNm":"서울특별시 관악구"}') as "예시";

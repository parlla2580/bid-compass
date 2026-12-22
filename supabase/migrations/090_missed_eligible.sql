-- =========================================================
-- 090: 미참여 공고를 '참가 가능했던 공고' 기준으로 (2026-12-23)
--  문제: 우리 시장(3년 투찰 시장 키)의 전국 공고를 모두 세어, 다른 지역 제한 공고까지 미참여로 나옴
--        (12/22 점검 계정: 미참여 774건 · 참가율 3% / 받아 본 마감 공고 400건 중 지역·업종상 참가 가능 27건)
--  변경
--   1) notice_can — 공고 목록의 참여 판정(lib/judge.ts)과 같은 규칙: 'y' 참가 가능 · 'c' 확인 필요 · 'n' 참가 불가
--      지역제한 · 업종(면허)제한 · 지명경쟁 · 기업규모 추정. 실제 투찰한 52건은 모두 'y' (12/23 확인)
--   2) my_missed_live — 미참여·참가율·목록·기관·낙찰 업체·진행 공고를 참가 가능 공고로만 집계
--      total = 우리 투찰 + 참가 가능했던 미참여 · 뺀 건수는 cannot(참가 불가)·unsure(확인 필요)로 따로
--   3) my_missed — 소재지·업종·기업규모를 바꾸면 바로 다시 계산 · 12시간 지난 저장값도 다시 계산
--      (057부터 시장을 골라 본 값은 처음 계산한 뒤 갱신되지 않았음). 시간 초과면 예전 값을 그대로 씀
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다. 함수만 바꿔 몇 초 안에 끝납니다.
-- =========================================================

-- 0) 지역 이름 — 통합 전 이름을 현재 이름으로 (lib/data.ts canonicalRegion 과 같음)
create or replace function public.region_now(p text)
returns text language sql immutable as $$
  select regexp_replace(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'), '^(광주광역시|전라남도)(?= |$)', '전남광주통합특별시')
$$;

-- 1) 참가 가능 판정
--  p_loc 소재지 · p_codes 등록 업종 코드(null = 미입력, 빈 배열 = 등록 업종 없음) · p_size 기업규모
create or replace function public.notice_can(
  p_type text, p_contract text, p_est numeric, p_region text[], p_lic jsonb, p_ind_lmt text,
  p_loc text, p_codes text[], p_size text)
returns text language plpgsql immutable as $$
declare
  rl text[]; loc text := nullif(region_now(p_loc), ''); unsure boolean := false; rk int;
begin
  -- 지역 (소재지가 제한 지역과 같거나 그 아래면 충족)
  select array_agg(region_now(v)) into rl from unnest(p_region) v where v is not null and v <> '전국';
  if rl is not null then
    if loc is null then unsure := true;
    elsif not exists (select 1 from unnest(rl) v where loc = v or starts_with(loc, v || ' ')) then
      -- 시도까지만 입력했고 제한이 그 시도 안의 시군구면 알 수 없음
      if position(' ' in loc) = 0 and exists (select 1 from unnest(rl) v where starts_with(v, loc || ' ')) then unsure := true;
      else return 'n'; end if;
    end if;
  end if;
  -- 업종(면허) — 제한그룹 가운데 하나라도 전부 충족하면 됨
  if p_lic is null or jsonb_typeof(p_lic) <> 'array' or jsonb_array_length(p_lic) = 0 then
    if p_ind_lmt = 'Y' then unsure := true; end if;
  elsif p_codes is null then unsure := true;
  elsif not exists (
    select 1 from jsonb_array_elements(p_lic) l
    group by coalesce(l->>'group', '1')
    having bool_and(
      coalesce(l->>'code' = any(p_codes), false)
      or exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(l->'allowed') = 'array' then l->'allowed' else '[]'::jsonb end) a
                 where substring(a from '/(\w+)$') = any(p_codes)))
  ) then return 'n';
  end if;
  -- 지명경쟁은 지명 여부를 알 수 없음
  if p_contract = '지명경쟁' then unsure := true; end if;
  -- 기업규모 추정 (물품·용역 제한경쟁: 1억 미만 소기업·소상공인 / 2.3억 미만 중소기업)
  rk := case p_size when '소기업·소상공인' then 0 when '중소기업' then 1 when '중견기업' then 2 when '대기업' then 3 end;
  if rk is not null and p_type in ('물품', '용역') and p_contract like '제한경쟁%' and p_est > 0
     and ((p_est < 100000000 and rk > 0) or (p_est < 230000000 and rk > 1)) then unsure := true; end if;
  return case when unsure then 'c' else 'y' end;
end $$;

-- 회사 정보 — 이 사업자번호로 회사 확인한 회원의 추천 설정 (여럿이면 가장 최근에 고친 것)
create or replace function public.company_basis(p_bizno bigint)
returns table (loc text, codes text[], size text, basis text)
language sql stable security definer set search_path = public as $$
  select x.loc, x.codes, x.size, md5(concat_ws('|', '090', coalesce(x.loc, '-'), coalesce(array_to_string(x.codes, ','), '-'), coalesce(x.size, '-')))
  from (
    select nullif(btrim(p.location), '') as loc, p.company_size::text as size,
           case when jsonb_typeof(p.industries) = 'array'
                then array(select i->>'code' from jsonb_array_elements(p.industries) i where i->>'code' is not null order by 1) end as codes
    from company_verifications v join company_profiles p on p.user_id = v.user_id
    where regexp_replace(v.bizno, '\D', '', 'g') = lpad(p_bizno::text, 10, '0')
      and regexp_replace(coalesce(p.bizno, ''), '\D', '', 'g') = lpad(p_bizno::text, 10, '0')
    order by p.updated_at desc nulls last limit 1
  ) x
$$;
revoke all on function public.company_basis(bigint) from anon, authenticated, public;

-- 2) 미참여 공고 (079 → 참가 가능 기준)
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

  if segs is null then return jsonb_build_object('verified', true, 'total', 0, 'v', 3, 'basis', c.basis); end if;

  with nt as (
    -- 최근 p_days일에 마감된 우리 시장 공고 (공고번호별 마지막 차수)
    select distinct on (n.bid_no) n.bid_no, n.title, coalesce(n.demand_org, n.org) as org, n.closes_at,
           n.bid_type, n.contract, n.est_price, n.region_limit, n.license_limits, n.ind_lmt
    from notices n
    where n.posted_at >= now() - make_interval(days => p_days + 30)
      and n.closes_at >= now() - make_interval(days => p_days) and n.closes_at < now()
      and notice_seg(n.bid_type, n.p_code, n.s_code, n.industry_mid) = any(segs)
    order by n.bid_no, n.bid_ord desc
  ),
  op as materialized (
    -- 개찰된 것만 (유찰·결과 없음 제외), 우리가 들어갔는지 · 참가할 수 있었는지
    select nt.title, nt.org, o.id as opening_id, o.participants, o.winner_bizno, o.opened_at,
           exists (select 1 from bid_results r where r.opening_id = o.id and r.bizno = me) as joined,
           notice_can(nt.bid_type, nt.contract, nt.est_price, nt.region_limit, nt.license_limits, nt.ind_lmt, c.loc, c.codes, c.size) as can
    from nt
    join lateral (
      select * from openings o where o.bid_no = nt.bid_no and o.participants > 0 order by o.opened_at desc limit 1
    ) o on true
  ),
  missed as (select * from op where not joined and can = 'y'),
  open_all as materialized (
    select distinct on (n.bid_no) n.id, n.title, coalesce(n.demand_org, n.org) as org, n.closes_at,
           notice_can(n.bid_type, n.contract, n.est_price, n.region_limit, n.license_limits, n.ind_lmt, c.loc, c.codes, c.size) as can
    from notices n
    where n.source = 'api' and n.closes_at >= now()
      and notice_seg(n.bid_type, n.p_code, n.s_code, n.industry_mid) = any(segs)
    order by n.bid_no, n.bid_ord desc
  ),
  open_now as (select * from open_all where can = 'y')
  select jsonb_build_object(
    'verified', true,
    'v', 3,
    'basis', c.basis,
    'days', p_days,
    -- 참가 가능 기준: 우리 투찰 + 참가 가능했던 미참여
    'total', (select count(*) from op where joined or can = 'y'),
    'joined', (select count(*) from op where joined),
    'missed', (select count(*) from missed),
    -- 뺀 공고: 시장 전체 · 지역·업종상 참가 불가 · 확인 필요(정보 부족·지명경쟁 등)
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

-- 3) 화면이 부르는 함수 — 저장값이 없거나 · 예전 판이거나 · 회사 정보가 바뀌었거나 · 12시간이 지났으면 다시 계산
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
  if r is not null and coalesce((r->>'v')::int, 1) >= 3 and r->>'basis' is not distinct from b and t > now() - interval '12 hours' then return r; end if;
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

-- 확인: 함수 5 · 예시 판정 y / n
select (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'public' and p.proname in ('region_now', 'notice_can', 'company_basis', 'my_missed_live', 'my_missed')) as "함수(5)",
       notice_can('공사', '제한경쟁', 1, array['경상남도'], null, 'N', '경상남도 창원시', array['5652'], null) as "경남 공고(y)",
       notice_can('공사', '제한경쟁', 1, array['경기도'], null, 'N', '경상남도 창원시', array['5652'], null) as "경기 공고(n)";

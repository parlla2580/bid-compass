-- =========================================================
-- 074: 경쟁사 섹션 개편 (2026-12-06 사용자 확정)
--  바꾸는 것
--   · 주요 경쟁사: '우위' 전적 대신 회사 전체 최근 12개월 투찰·낙찰·낙찰 금액·직전 6개월 대비 (경쟁사 선정은 그대로 = 저장된 시장 분석 '3|')
--   · 회사 상세: 주력 시장 · 신규 진출(최근 90일 처음 투찰한 시장·기관) · 주요 거래 기관(낙찰 + 수의계약 계약)
--   · 신규 진입 업체: 우리 시장(최근 3년 우리 투찰의 시장 키) 공고에 최근 90일 안에 처음 투찰한 회사 (12개월 공고 기준)
--   · 경쟁사 변화(최근 30일, 경쟁사 동향 대체): 신규 기관 · 낙찰 증가 · 저장 기관 낙찰
--  계산 위치 (디스크 I/O)
--   · 12개월 통계·상세·신규 진입 → 분석 미리 계산(analysis-cache, 6시간마다 1곳)에서 3일마다. 화면은 저장값을 나이와 상관없이 씀
--   · 최근 30일 변화 → 화면에서 부를 때 계산, 회사별 1시간 저장 (065 와 같은 방식: 30일 개찰 → 투찰 순위 기본키)
--  가격 습관(투찰률)은 넣지 않음 (사용자 결정)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
--       맨 아래 '지금 한 번'이 최근 14일 로그인 회사 결과를 바로 채웁니다 (회사 수에 따라 몇 분).
-- =========================================================
set statement_timeout = '15min';

-- 1) 회사 상세 (한 회사, 최근 12개월) — 저장: analysis_cache (bizno = 그 회사, kind = 'profile')
create or replace function public.rival_profile_live(p_bizno bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  with b as (
    select o.id, o.bid_type, coalesce(o.demand_org, o.org) as org, o.opened_at,
           coalesce(o.winner_bizno = p_bizno, false) as won,
           case when o.winner_bizno = p_bizno then o.winner_amount end as amt,
           n.seg, n.seg_name
    from bid_results r
    join openings o on o.id = r.opening_id
    left join lateral (
      select notice_seg(x.bid_type, x.p_code, x.s_code, x.industry_mid) as seg,
             case when x.bid_type = '물품' and x.p_code is not null then x.product_name
                  when x.bid_type = '용역' and x.s_code is not null then x.s_name
                  when x.bid_type = '공사' and x.industry_mid is not null then x.industry_mid end as seg_name
      from notices x where x.bid_no = o.bid_no order by x.bid_ord desc limit 1
    ) n on true
    where r.bizno = p_bizno and o.opened_at >= now() - interval '12 months' and o.opened_at <= now()
  ),
  mk as (
    select seg, mode() within group (order by seg_name) as name, min(bid_type) as type,
           count(*) as bids, count(*) filter (where won) as wins, min(opened_at) as first
    from b where seg like '%:%' group by seg
  ),
  og as (
    select org, count(*) as bids, count(*) filter (where won) as wins, coalesce(sum(amt), 0) as amount, min(opened_at) as first
    from b where org is not null group by org
  ),
  sui as (
    select c.org, count(*) as n, coalesce(sum(c.amount), 0) as amount, max(c.contract_date) as last
    from contracts c
    where c.corp_biznos @> array[p_bizno::text] and c.method = '수의계약'
      and c.contract_date >= (now() - interval '12 months')::date and c.org is not null
    group by c.org
  )
  select jsonb_build_object(
    'bizno', p_bizno, 'at', now(),
    'name', (select name from bid_companies where bizno = p_bizno),
    'bids', (select count(*) from b),
    'wins', (select count(*) from b where won),
    'amount', (select coalesce(sum(amt), 0) from b),
    'markets', coalesce((select jsonb_agg(jsonb_build_object('key', seg, 'name', name, 'type', type, 'bids', bids, 'wins', wins) order by bids desc)
                         from (select * from mk order by bids desc limit 5) t), '[]'::jsonb),
    'new_markets', coalesce((select jsonb_agg(jsonb_build_object('key', seg, 'name', name, 'type', type, 'bids', bids, 'wins', wins, 'first', first) order by bids desc)
                             from (select * from mk where first >= now() - interval '90 days' and bids >= 2 order by bids desc limit 5) t), '[]'::jsonb),
    'new_orgs', coalesce((select jsonb_agg(jsonb_build_object('org', org, 'bids', bids, 'wins', wins, 'first', first) order by wins desc, bids desc)
                          from (select * from og where first >= now() - interval '90 days' order by wins desc, bids desc limit 5) t), '[]'::jsonb),
    'top_orgs', coalesce((select jsonb_agg(jsonb_build_object('org', org, 'wins', wins, 'amount', amount) order by amount desc)
                          from (select * from og where wins > 0 order by amount desc limit 5) t), '[]'::jsonb),
    'sui', coalesce((select jsonb_agg(jsonb_build_object('org', org, 'n', n, 'amount', amount, 'last', last) order by n desc, amount desc)
                     from (select * from sui order by n desc, amount desc limit 5) t), '[]'::jsonb),
    'sui_n', (select coalesce(sum(n), 0) from sui),
    'sui_amount', (select coalesce(sum(amount), 0) from sui)
  )
$$;
revoke all on function public.rival_profile_live(bigint) from anon, authenticated, public;

-- 2) 주요 경쟁사 12개월 통계 (여러 회사) — 저장: analysis_cache (우리 회사, kind = 'rivals12')
--    orgs = 최근 30일 전까지 투찰한 기관 (경쟁사 변화의 '신규 기관' 판단용)
create or replace function public.rival_board_live(p_ids bigint[])
returns jsonb language sql stable security definer set search_path = public as $$
  with b as (
    select r.bizno, coalesce(o.demand_org, o.org) as org, o.opened_at,
           coalesce(o.winner_bizno = r.bizno, false) as won,
           case when o.winner_bizno = r.bizno then o.winner_amount end as amt
    from bid_results r join openings o on o.id = r.opening_id
    where r.bizno = any(p_ids) and o.opened_at >= now() - interval '12 months' and o.opened_at <= now()
  )
  select coalesce(jsonb_object_agg(t.bizno::text, t.x), '{}'::jsonb) from (
    select b.bizno, jsonb_build_object(
      'bids', count(*), 'wins', count(*) filter (where won), 'amount', coalesce(sum(amt), 0),
      'bids6', count(*) filter (where opened_at >= now() - interval '6 months'),
      'prev6', count(*) filter (where opened_at < now() - interval '6 months'),
      'wins_prior', count(*) filter (where won and opened_at < now() - interval '30 days'),
      'last', max(opened_at),
      'orgs', coalesce(jsonb_agg(distinct org) filter (where org is not null and opened_at < now() - interval '30 days'), '[]'::jsonb)
    ) as x
    from b group by b.bizno
  ) t
$$;
revoke all on function public.rival_board_live(bigint[]) from anon, authenticated, public;

-- 3) 신규 진입 업체 (우리 시장, 12개월 공고) — 저장: analysis_cache (우리 회사, kind = 'newcomers')
create or replace function public.market_newcomers_live()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me bigint := my_verified_bizno(); segs text[]; r jsonb;
begin
  if me is null then return null; end if;
  select array_agg(distinct s) into segs from (
    select notice_seg(o.bid_type, n.p_code, n.s_code, n.industry_mid) as s
    from bid_results x join openings o on o.id = x.opening_id
    left join lateral (
      select y.p_code, y.s_code, y.industry_mid from notices y where y.bid_no = o.bid_no order by y.bid_ord desc limit 1
    ) n on true
    where x.bizno = me and o.opened_at >= now() - interval '3 years'
  ) t where s like '%:%';
  if segs is null then return jsonb_build_object('firms', 0, 'new', 0, 'items', '[]'::jsonb, 'at', now()); end if;

  with nt as (
    select distinct on (n.bid_no) n.bid_no
    from notices n
    where n.posted_at >= now() - interval '13 months'
      and n.closes_at >= now() - interval '12 months' and n.closes_at < now()
      and notice_seg(n.bid_type, n.p_code, n.s_code, n.industry_mid) = any(segs)
    order by n.bid_no, n.bid_ord desc
  ),
  op as (
    select o.id, o.opened_at, o.winner_bizno
    from nt join lateral (
      select id, opened_at, winner_bizno from openings o where o.bid_no = nt.bid_no and o.participants > 0 order by o.opened_at desc limit 1
    ) o on true
  ),
  f as (
    select x.bizno, min(op.opened_at) as first, count(*) as bids, count(*) filter (where op.winner_bizno = x.bizno) as wins
    from op join bid_results x on x.opening_id = op.id
    where x.bizno <> me
    group by x.bizno
  )
  select jsonb_build_object(
    'at', now(),
    'openings', (select count(*) from op),
    'firms', (select count(*) from f),
    'new', (select count(*) from f where first >= now() - interval '90 days'),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('bizno', t.bizno, 'name', coalesce(c.name, '업체명 미상'), 'first', t.first, 'bids', t.bids, 'wins', t.wins)
                       order by t.bids desc, t.wins desc)
      from (select * from f where first >= now() - interval '90 days' and bids >= 2 order by bids desc, wins desc limit 10) t
      left join bid_companies c on c.bizno = t.bizno), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke all on function public.market_newcomers_live() from anon, authenticated, public;

-- 4) 회사 하나 분 미리 계산 (예약·지금 한 번 공용) — 3일 지난 것만
create or replace function public.refresh_rivals_for(b bigint)
returns void language plpgsql volatile security definer set search_path = public as $$
declare comps jsonb; ids bigint[]; t bigint;
begin
  perform set_config('app.as_bizno', b::text, true);
  select result->'competitors' into comps from analysis_cache where bizno = b and kind = 'market' and arg = '3|';
  if comps is not null and jsonb_array_length(comps) > 0 then
    ids := array(select (x->>'bizno')::bigint from jsonb_array_elements(comps) x);
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'rivals12' and arg = '' and at > now() - interval '3 days') then
      insert into analysis_cache values (b, 'rivals12', '', rival_board_live(ids), now())
      on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
    end if;
    foreach t in array ids loop
      if not exists (select 1 from analysis_cache where bizno = t and kind = 'profile' and arg = '' and at > now() - interval '3 days') then
        insert into analysis_cache values (t, 'profile', '', rival_profile_live(t), now())
        on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      end if;
    end loop;
  end if;
  if not exists (select 1 from analysis_cache where bizno = b and kind = 'newcomers' and arg = '' and at > now() - interval '3 days') then
    insert into analysis_cache values (b, 'newcomers', '', coalesce(market_newcomers_live(), '{}'::jsonb), now())
    on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
  end if;
end $$;
revoke all on function public.refresh_rivals_for(bigint) from anon, authenticated, public;

-- 5) 분석 미리 계산 (073 그대로 + 맨 끝에 경쟁사 미리 계산 한 줄)
create or replace function public.refresh_analysis_cache()
returns int language plpgsql volatile security definer set search_path = public
set statement_timeout = '15min' as $$
declare b bigint; r jsonb; m text; n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_analysis_cache')) then return -1; end if;
  for b in
    select x.b from (
      select distinct nullif(regexp_replace(v.bizno, '\D', '', 'g'), '')::bigint as b
      from company_verifications v join auth.users u on u.id = v.user_id
      where v.bizno is not null and u.last_sign_in_at > now() - interval '14 days'
    ) x
    where x.b is not null
    order by (select min(c.at) from analysis_cache c where c.bizno = x.b) nulls first
    limit 1
  loop
    perform set_config('app.as_bizno', b::text, true);
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'market' and arg = '3|' and at > now() - interval '3 days') then
      r := my_market_live(3, null);
      insert into analysis_cache values (b, 'market', '3|', r, now()) on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      for m in select x->>'key' from jsonb_array_elements(coalesce(r->'markets', '[]'::jsonb)) x limit 3 loop
        insert into analysis_cache values (b, 'market', '3|' || m, my_market_live(3, m), now())
        on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      end loop;
      n := n + 1;
    end if;
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'missed' and arg = '90|' and at > now() - interval '6 hours') then
      insert into analysis_cache values (b, 'missed', '90|', my_missed_live(90, null), now())
      on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
    end if;
    if not exists (select 1 from peer_cache where bizno = b and months = 12 and at > now() - interval '3 days') then
      insert into peer_cache (bizno, months, result, at) values (b, 12, peers_for(b, 12), now())
      on conflict (bizno, months) do update set result = excluded.result, at = excluded.at;
    end if;
    perform refresh_rivals_for(b);   -- 074
  end loop;
  perform set_config('app.as_bizno', '', true);
  return n;
end $$;
revoke all on function public.refresh_analysis_cache() from anon, authenticated, public;

-- 6) 회원이 부르는 함수
-- 6-1) 주요 경쟁사 목록 + 12개월 통계 + 최근 30일 변화
create or replace function public.rival_board()
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '20s' as $$
declare
  me bigint := my_verified_bizno();
  comps jsonb; stats jsonb; stats_at timestamptz; chg jsonb; ids bigint[];
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  select result->'competitors' into comps from analysis_cache where bizno = me and kind = 'market' and arg = '3|';
  if comps is null or jsonb_array_length(comps) = 0 then return jsonb_build_object('verified', true, 'ready', false); end if;
  ids := array(select (x->>'bizno')::bigint from jsonb_array_elements(comps) x);
  select result, at into stats, stats_at from analysis_cache where bizno = me and kind = 'rivals12' and arg = '';

  -- 최근 30일 (1시간 저장)
  select result into chg from analysis_cache where bizno = me and kind = 'rivalchg' and arg = '' and at > now() - interval '1 hour';
  if chg is null then
    with o as (
      select id, coalesce(demand_org, org) as org, opened_at, winner_bizno, winner_amount
      from openings where opened_at >= now() - interval '30 days' and opened_at <= now()
    ),
    b as (
      select o.*, br.bizno from o join bid_results br on br.opening_id = o.id where br.bizno = any(ids)
    )
    select jsonb_build_object(
      'per', coalesce((select jsonb_object_agg(bizno::text, jsonb_build_object('bids', bids, 'wins', wins))
                       from (select bizno, count(*) as bids, count(*) filter (where winner_bizno = bizno) as wins from b group by bizno) p), '{}'::jsonb),
      'orgs', coalesce((select jsonb_agg(jsonb_build_object('bizno', bizno, 'org', org, 'bids', bids, 'wins', wins, 'last', last))
                        from (select bizno, org, count(*) as bids, count(*) filter (where winner_bizno = bizno) as wins, max(opened_at) as last
                              from b where org is not null group by bizno, org) g), '[]'::jsonb)
    ) into chg;
    insert into analysis_cache values (me, 'rivalchg', '', chg, now())
    on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
  end if;

  return jsonb_build_object(
    'verified', true, 'ready', true, 'stats_at', stats_at,
    'rivals', (
      select jsonb_agg(jsonb_build_object(
        'bizno', (c->>'bizno')::bigint, 'name', c->>'name', 'shared', (c->>'shared')::int,
        'stats', stats->(c->>'bizno'),
        'bids30', coalesce((chg->'per'->(c->>'bizno')->>'bids')::int, 0),
        'wins30', coalesce((chg->'per'->(c->>'bizno')->>'wins')::int, 0)))
      from jsonb_array_elements(comps) c),
    -- 신규 기관: 최근 30일 투찰 기관 중 그 전 11개월(12개월 통계 계산 시점 기준)에 없던 곳
    'new_orgs', coalesce((
      select jsonb_agg(g order by (g->>'wins')::int desc, g->>'last' desc)
      from jsonb_array_elements(chg->'orgs') g
      where stats ? (g->>'bizno')
        and not (coalesce(stats->(g->>'bizno')->'orgs', '[]'::jsonb) ? (g->>'org'))), '[]'::jsonb),
    -- 저장 기관 낙찰: 내가 저장한 기관에서 경쟁사가 낙찰
    'saved_wins', coalesce((
      select jsonb_agg(g order by g->>'last' desc)
      from jsonb_array_elements(chg->'orgs') g
      where (g->>'wins')::int > 0
        and exists (select 1 from saved_orgs s where s.user_id = auth.uid() and s.org = g->>'org')), '[]'::jsonb)
  );
end $$;
revoke all on function public.rival_board() from anon, public;
grant execute on function public.rival_board() to authenticated;

-- 6-2) 회사 상세 — 저장값(나이 상관없이), 없으면 바로 계산
create or replace function public.rival_profile(p_bizno bigint)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '20s' as $$
declare r jsonb;
begin
  if my_verified_bizno() is null then return jsonb_build_object('verified', false); end if;
  select result into r from analysis_cache where bizno = p_bizno and kind = 'profile' and arg = '';
  if r is null then
    r := rival_profile_live(p_bizno);
    insert into analysis_cache values (p_bizno, 'profile', '', r, now())
    on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
  end if;
  return r || jsonb_build_object('verified', true);
end $$;
revoke all on function public.rival_profile(bigint) from anon, public;
grant execute on function public.rival_profile(bigint) to authenticated;

-- 6-3) 신규 진입 업체 — 저장값만 (미리 계산이 채움)
create or replace function public.market_newcomers()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me bigint := my_verified_bizno(); r jsonb;
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  select result into r from analysis_cache where bizno = me and kind = 'newcomers' and arg = '';
  if r is null then return jsonb_build_object('verified', true, 'ready', false); end if;
  return r || jsonb_build_object('verified', true, 'ready', true);
end $$;
revoke all on function public.market_newcomers() from anon, public;
grant execute on function public.market_newcomers() to authenticated;

-- 7) 지금 한 번 — 최근 14일 로그인 회사 (시장 분석이 저장된 회사만 경쟁사 계산)
do $$
declare b bigint;
begin
  for b in
    select distinct nullif(regexp_replace(v.bizno, '\D', '', 'g'), '')::bigint
    from company_verifications v join auth.users u on u.id = v.user_id
    where v.bizno is not null and u.last_sign_in_at > now() - interval '14 days'
  loop
    continue when b is null;
    perform refresh_rivals_for(b);
  end loop;
  perform set_config('app.as_bizno', '', true);
end $$;

-- 확인: 회사 수 · 경쟁사 통계 · 상세 · 신규 진입 저장 수 (회사 수와 비슷하면 정상)
select (select count(*) from analysis_cache where kind = 'rivals12') as "경쟁사 통계",
       (select count(*) from analysis_cache where kind = 'profile') as "회사 상세",
       (select count(*) from analysis_cache where kind = 'newcomers') as "신규 진입";

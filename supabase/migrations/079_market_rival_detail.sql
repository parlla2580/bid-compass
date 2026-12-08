-- =========================================================
-- 079: 시장 흐름 확장 + 주요 경쟁사 상세 (2026-12-08 사용자 요청)
--  1) market_seg_months — 시장 키별 월별 공고 수에 '공고 금액(추정가격 합)'·'개찰 수'·'참가 업체 합'을 더하고 24개월로 늘림
--     (전년 동기·성수기·시장 규모·경쟁 강도 추이). 하루 한 번 예약(seg-months, 04:30)이 다시 계산
--  2) my_market_trend — 위 값을 함께 돌려줌 (화면이 계산: 평균 참가 = 참가 합 ÷ 개찰 수)
--  3) rival_profile_live — 월별 투찰·낙찰 · 최근 12개월 투찰 내역(최대 300건) · 참가 지역(지역제한 시도) · 기초금액대별 투찰·낙찰
--     저장값에 판 번호 v=2 를 넣고, 예전 판(v 없음)은 다음에 부를 때·예약이 다시 계산
--  5) my_missed_live — 미참여 공고 목록 30건 + 낙찰 업체 집계
--  4) rival_shared — 우리와 같은 공고에 투찰한 최근 12개월 내역 (보는 회원마다 다름 → 저장하지 않음, 우위 전적은 넣지 않음)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
--       함수·예약만 바꿔 몇 초 안에 끝납니다. 월별 집계는 다음 04:30 예약이 채웁니다(바로 채우는 한 줄은 맨 아래).
-- =========================================================
set statement_timeout = '15min';

-- 1) 월별 집계 표에 열 추가
alter table public.market_seg_months add column if not exists amount   bigint not null default 0;  -- 공고 추정가격 합
alter table public.market_seg_months add column if not exists opened   int    not null default 0;  -- 그 달 개찰 수(참가 수가 있는 것)
alter table public.market_seg_months add column if not exists part_sum bigint not null default 0;  -- 그 개찰들의 참가 업체 합

create or replace function public.refresh_seg_months()
returns int language plpgsql volatile security definer set search_path = public
set statement_timeout = '15min' as $$
declare n int; t0 date := (date_trunc('month', now() at time zone 'Asia/Seoul') - interval '24 months')::date;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_seg_months')) then return -1; end if;
  -- 공고 한 건 = 마지막 차수 한 줄
  create temp table _nt on commit drop as
    select distinct on (bid_no) bid_no, notice_seg(bid_type, p_code, s_code, industry_mid) as seg,
           date_trunc('month', posted_at at time zone 'Asia/Seoul')::date as ym, coalesce(est_price, 0) as est
    from notices
    where posted_at >= t0
    order by bid_no, bid_ord desc;
  create temp table _sm on commit drop as
    select seg, ym, count(*)::int as n, sum(est)::bigint as amount from _nt where seg like '%:%' group by 1, 2;
  create temp table _so on commit drop as
    select t.seg, date_trunc('month', o.opened_at at time zone 'Asia/Seoul')::date as ym,
           count(*)::int as opened, sum(o.participants)::bigint as part_sum
    from openings o join _nt t on t.bid_no = o.bid_no
    where o.opened_at >= t0 and o.opened_at <= now() and o.participants > 0 and t.seg like '%:%'
    group by 1, 2;
  delete from market_seg_months;
  insert into market_seg_months (seg, ym, n, amount, opened, part_sum)
    select coalesce(a.seg, b.seg), coalesce(a.ym, b.ym), coalesce(a.n, 0), coalesce(a.amount, 0), coalesce(b.opened, 0), coalesce(b.part_sum, 0)
    from _sm a full join _so b on b.seg = a.seg and b.ym = a.ym;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.refresh_seg_months() from anon, authenticated, public;

-- 2) 우리 시장 월별 흐름 (24개월)
create or replace function public.my_market_trend(p_market text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me bigint := my_verified_bizno(); segs text[];
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  if p_market is not null then segs := array[p_market];
  else
    select array(select x->>'key' from jsonb_array_elements(result->'markets') x where x->>'key' like '%:%')
      into segs from analysis_cache where bizno = me and kind = 'market' and arg = '3|';
  end if;
  if segs is null or cardinality(segs) = 0 or not exists (select 1 from market_seg_months limit 1) then
    return jsonb_build_object('verified', true, 'ready', false);
  end if;
  return jsonb_build_object('verified', true, 'ready', true, 'months', coalesce((
    select jsonb_agg(jsonb_build_object('ym', to_char(ym, 'YYYY-MM'), 'n', n, 'amount', amount, 'opened', opened, 'part_sum', part_sum) order by ym)
    from (select ym, sum(n)::int as n, sum(amount)::bigint as amount, sum(opened)::int as opened, sum(part_sum)::bigint as part_sum
          from market_seg_months where seg = any(segs) group by ym) t), '[]'::jsonb));
end $$;
revoke all on function public.my_market_trend(text) from anon, public;
grant execute on function public.my_market_trend(text) to authenticated;

-- 3) 회사 상세 (한 회사, 최근 12개월) — 074 에 월별·내역·지역·금액대 추가 (v = 2)
--    지역 = 공고의 지역제한 첫 시도 (제한 없으면 '전국') · 금액대 = 기초금액(없으면 예정가격)
create or replace function public.rival_profile_live(p_bizno bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  with b as (
    select o.id, o.bid_type, coalesce(o.demand_org, o.org) as org, o.opened_at, o.title, o.participants,
           coalesce(o.base_amount, o.planned_price) as base,
           coalesce(o.winner_bizno = p_bizno, false) as won,
           case when o.winner_bizno = p_bizno then o.winner_amount end as amt,
           r.rank, r.note,
           n.seg, n.seg_name, n.sido
    from bid_results r
    join openings o on o.id = r.opening_id
    left join lateral (
      select notice_seg(x.bid_type, x.p_code, x.s_code, x.industry_mid) as seg,
             case when x.bid_type = '물품' and x.p_code is not null then x.product_name
                  when x.bid_type = '용역' and x.s_code is not null then x.s_name
                  when x.bid_type = '공사' and x.industry_mid is not null then x.industry_mid end as seg_name,
             (select case
                when s like '서울%' then '서울' when s like '부산%' then '부산' when s like '대구%' then '대구'
                when s like '인천%' then '인천' when s like '광주%' then '광주' when s like '대전%' then '대전'
                when s like '울산%' then '울산' when s like '세종%' then '세종' when s like '경기%' then '경기'
                when s like '강원%' then '강원' when s like '충청북%' or s like '충북%' then '충북'
                when s like '충청남%' or s like '충남%' then '충남' when s like '전라북%' or s like '전북%' then '전북'
                when s like '전라남%' or s like '전남%' then '전남' when s like '경상북%' or s like '경북%' then '경북'
                when s like '경상남%' or s like '경남%' then '경남' when s like '제주%' then '제주' else '전국' end
              from (select split_part(coalesce((select v from unnest(x.region_limit) v where v <> '전국' limit 1), '전국'), ' ', 1) as s) z) as sido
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
  ),
  bd as (
    select case when base is null or base <= 0 then null
                when base < 50000000 then 1 when base < 100000000 then 2 when base < 300000000 then 3
                when base < 1000000000 then 4 else 5 end as band, won
    from b
  )
  select jsonb_build_object(
    'v', 2, 'bizno', p_bizno, 'at', now(),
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
    'sui_amount', (select coalesce(sum(amount), 0) from sui),
    -- 079 추가
    'months', coalesce((select jsonb_agg(jsonb_build_object('ym', ym, 'bids', bids, 'wins', wins, 'amount', amount) order by ym)
                        from (select to_char(opened_at at time zone 'Asia/Seoul', 'YYYY-MM') as ym, count(*) as bids,
                                     count(*) filter (where won) as wins, coalesce(sum(amt), 0) as amount
                              from b group by 1) t), '[]'::jsonb),
    'list', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'org', org, 'at', opened_at, 'type', bid_type,
                                                          'won', won, 'amt', amt, 'rank', rank, 'note', note, 'parts', participants) order by opened_at desc)
                      from (select * from b order by opened_at desc limit 300) t), '[]'::jsonb),
    'regions', coalesce((select jsonb_agg(jsonb_build_object('sido', sido, 'bids', bids, 'wins', wins) order by bids desc)
                         from (select coalesce(sido, '전국') as sido, count(*) as bids, count(*) filter (where won) as wins from b group by 1) t), '[]'::jsonb),
    'bands', coalesce((select jsonb_agg(jsonb_build_object('band', band, 'bids', bids, 'wins', wins) order by band)
                       from (select band, count(*) as bids, count(*) filter (where won) as wins from bd where band is not null group by band) t), '[]'::jsonb)
  )
$$;
revoke all on function public.rival_profile_live(bigint) from anon, authenticated, public;

-- 회원이 부르는 함수: 예전 판(v 없음)이면 다시 계산
create or replace function public.rival_profile(p_bizno bigint)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '20s' as $$
declare r jsonb;
begin
  if my_verified_bizno() is null then return jsonb_build_object('verified', false); end if;
  select result into r from analysis_cache where bizno = p_bizno and kind = 'profile' and arg = '';
  if r is null or coalesce((r->>'v')::int, 1) < 2 then
    r := rival_profile_live(p_bizno);
    insert into analysis_cache values (p_bizno, 'profile', '', r, now())
    on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
  end if;
  return r || jsonb_build_object('verified', true);
end $$;
revoke all on function public.rival_profile(bigint) from anon, public;
grant execute on function public.rival_profile(bigint) to authenticated;

-- 예약(rivals-cache)도 예전 판을 다시 계산하도록 — 074 와 같고 profile 조건에 판 번호만 더함
create or replace function public.refresh_rivals_job()
returns int language plpgsql volatile security definer set search_path = public as $$
declare b bigint; comps jsonb; ids bigint[]; t bigint; n int := 0; t0 timestamptz := clock_timestamp();
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_rivals_job')) then return -1; end if;
  for b in
    select distinct nullif(regexp_replace(v.bizno, '\D', '', 'g'), '')::bigint
    from company_verifications v join auth.users u on u.id = v.user_id
    where v.bizno is not null and u.last_sign_in_at > now() - interval '14 days'
  loop
    continue when b is null;
    exit when clock_timestamp() - t0 > interval '5 minutes';
    perform set_config('app.as_bizno', b::text, true);
    select result->'competitors' into comps from analysis_cache where bizno = b and kind = 'market' and arg = '3|';
    if comps is not null and jsonb_array_length(comps) > 0 then
      ids := array(select (x->>'bizno')::bigint from jsonb_array_elements(comps) x);
      if not exists (select 1 from analysis_cache where bizno = b and kind = 'rivals12' and arg = '' and at > now() - interval '3 days') then
        insert into analysis_cache values (b, 'rivals12', '', rival_board_live(ids), now())
        on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
        n := n + 1;
      end if;
    end if;
    exit when clock_timestamp() - t0 > interval '5 minutes';
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'newcomers' and arg = '' and at > now() - interval '3 days') then
      insert into analysis_cache values (b, 'newcomers', '', coalesce(market_newcomers_live(), '{}'::jsonb), now())
      on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      n := n + 1;
    end if;
    if ids is not null then
      foreach t in array ids loop
        exit when clock_timestamp() - t0 > interval '5 minutes';
        if not exists (select 1 from analysis_cache where bizno = t and kind = 'profile' and arg = ''
                       and at > now() - interval '3 days' and coalesce((result->>'v')::int, 1) >= 2) then
          insert into analysis_cache values (t, 'profile', '', rival_profile_live(t), now())
          on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
          n := n + 1;
        end if;
      end loop;
    end if;
    ids := null;
  end loop;
  perform set_config('app.as_bizno', '', true);
  return n;
end $$;
revoke all on function public.refresh_rivals_job() from anon, authenticated, public;

-- 4) 우리와 같은 공고 (최근 12개월) — 건수 + 최근 20건. 결과는 낙찰 업체 이름만 (우위 전적 없음)
create or replace function public.rival_shared(p_bizno bigint)
returns jsonb language plpgsql stable security definer set search_path = public
set statement_timeout = '15s' as $$
declare me bigint := my_verified_bizno();
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  return (
    with s as (
      select o.id, o.title, coalesce(o.demand_org, o.org) as org, o.opened_at, o.participants, o.winner_bizno
      from bid_results m
      join bid_results t on t.opening_id = m.opening_id and t.bizno = p_bizno
      join openings o on o.id = m.opening_id
      where m.bizno = me and o.opened_at >= now() - interval '12 months' and o.opened_at <= now()
    )
    select jsonb_build_object('verified', true,
      'n', (select count(*) from s),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'org', org, 'at', opened_at, 'parts', participants,
                                                              'winner', case when winner_bizno = me then '우리 회사'
                                                                             when winner_bizno = p_bizno then '상대'
                                                                             else (select name from bid_companies c where c.bizno = winner_bizno) end) order by opened_at desc)
                         from (select * from s order by opened_at desc limit 20) x), '[]'::jsonb))
  );
end $$;
revoke all on function public.rival_shared(bigint) from anon, public;
grant execute on function public.rival_shared(bigint) to authenticated;

-- 4-2) 미참여 공고 (030 my_missed → 049 에서 my_missed_live 로 이름 바뀜) — 목록 5 → 30건, 낙찰 업체 집계 추가
--      저장값(analysis_cache 'missed')은 예약이 새로 채우며 새 항목이 생김 (그 전엔 화면이 예전 값으로 표시)
create or replace function public.my_missed_live(p_days int default 90, p_market text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me bigint := my_verified_bizno();
  segs text[];
  result jsonb;
begin
  if me is null then return jsonb_build_object('verified', false); end if;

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

  if segs is null then return jsonb_build_object('verified', true, 'total', 0); end if;

  with nt as (
    -- 최근 p_days일에 마감된 우리 시장 공고 (공고번호별 마지막 차수)
    select distinct on (n.bid_no) n.bid_no, n.title, coalesce(n.demand_org, n.org) as org, n.closes_at
    from notices n
    where n.posted_at >= now() - make_interval(days => p_days + 30)
      and n.closes_at >= now() - make_interval(days => p_days) and n.closes_at < now()
      and notice_seg(n.bid_type, n.p_code, n.s_code, n.industry_mid) = any(segs)
    order by n.bid_no, n.bid_ord desc
  ),
  op as (
    -- 개찰된 것만 (유찰·결과 없음 제외), 우리가 들어갔는지
    select nt.*, o.id as opening_id, o.participants, o.winner_bizno, o.opened_at,
           exists (select 1 from bid_results r where r.opening_id = o.id and r.bizno = me) as joined
    from nt
    join lateral (
      select * from openings o where o.bid_no = nt.bid_no and o.participants > 0 order by o.opened_at desc limit 1
    ) o on true
  ),
  missed as (select * from op where not joined),
  open_now as (
    select distinct on (n.bid_no) n.id, n.title, coalesce(n.demand_org, n.org) as org, n.closes_at
    from notices n
    where n.source = 'api' and n.closes_at >= now()
      and notice_seg(n.bid_type, n.p_code, n.s_code, n.industry_mid) = any(segs)
    order by n.bid_no, n.bid_ord desc
  )
  select jsonb_build_object(
    'verified', true,
    'days', p_days,
    'total', (select count(*) from op),
    'joined', (select count(*) from op where joined),
    'missed', (select count(*) from missed),
    'missed_avg_participants', (select round(avg(participants)) from missed),
    'joined_avg_participants', (select round(avg(participants)) from op where joined),
    'missed_orgs', coalesce((
      select jsonb_agg(jsonb_build_object('org', org, 'n', n, 'avg_participants', ap) order by n desc)
      from (select org, count(*) n, round(avg(participants)) ap from missed group by org order by count(*) desc limit 5) t), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('opening_id', m.opening_id, 'title', m.title, 'org', m.org, 'opened_at', m.opened_at,
               'participants', m.participants, 'winner', c.name, 'winner_bizno', m.winner_bizno) order by m.opened_at desc)
      from (select * from missed order by opened_at desc limit 30) m left join bid_companies c on c.bizno = m.winner_bizno), '[]'::jsonb),
    -- 079: 미참여 공고를 낙찰한 업체 (화면에서 주요 경쟁사 표시) · 목록 30건 · 낙찰 업체 번호
    'winners', coalesce((
      select jsonb_agg(jsonb_build_object('bizno', w.winner_bizno, 'name', c.name, 'n', w.n) order by w.n desc)
      from (select winner_bizno, count(*) n from missed where winner_bizno is not null group by 1 order by 2 desc limit 30) w
      left join bid_companies c on c.bizno = w.winner_bizno), '[]'::jsonb),
    'v', 2,
    'open_now', (select count(*) from open_now),
    'open_list', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'org', org, 'closes_at', closes_at) order by closes_at)
      from (select * from open_now order by closes_at limit 3) t), '[]'::jsonb)
  ) into result;

  return result;
end $$;
revoke all on function public.my_missed_live(int, text) from anon, authenticated, public;

-- 5) 예약 — 24개월·개찰 결합으로 2분을 넘을 수 있어 예약 명령 앞에 시간 제한을 따로 씀 (070 과 같은 방식)
select cron.schedule('seg-months', '30 19 * * *', $job$set statement_timeout = '15min'; select public.refresh_seg_months()$job$);

-- 확인 (함수 3개 · 예약 명령에 statement_timeout 포함이면 정상)
select (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'public' and p.proname in ('refresh_seg_months', 'my_market_trend', 'rival_shared')) as "함수(3이면 정상)",
       (select command from cron.job where jobname = 'seg-months') as "예약 명령";
-- 월별 집계는 다음 04:30(한국시간) 예약이 새로 채웁니다. 바로 채우려면 이 파일 실행 뒤 따로 한 줄 실행:
--   set statement_timeout = '15min'; select public.refresh_seg_months();

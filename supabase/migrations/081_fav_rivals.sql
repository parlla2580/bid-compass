-- =========================================================
-- 081: 관심 경쟁사 (2026-12-08 사용자 결정 — 1단계: 마주친 자리에서 ☆ 등록, 검색은 나중)
--  1) fav_rivals — 회원별 관심 경쟁사 (최대 10곳)
--  2) fav_rival_set(사업자번호, 켜기/끄기)
--  3) rival_board — 주요 경쟁사 + 관심 경쟁사(12개월 통계·겹침·최근 30일) · 경쟁사 변화에 '관심 경쟁사 낙찰'
--     관심 경쟁사 통계는 회원 회사별 저장(analysis_cache kind='rivalsfav', 3일 · 목록이 바뀌면 다시 계산)
--  4) my_opening_detail — 개찰 결과 업체에 사업자번호(나라장터 개찰 결과에 공개되는 정보)를 더함 → ☆ 등록용
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다. 함수·작은 표만 만들어 몇 초 안에 끝납니다.
-- =========================================================

-- 1) 관심 경쟁사
create table if not exists public.fav_rivals (
  user_id    uuid not null references auth.users(id) on delete cascade,
  bizno      bigint not null,
  created_at timestamptz not null default now(),
  primary key (user_id, bizno)
);
alter table public.fav_rivals enable row level security;
drop policy if exists "내 관심 경쟁사 읽기" on public.fav_rivals;
create policy "내 관심 경쟁사 읽기" on public.fav_rivals for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.fav_rivals from anon, authenticated;
grant select on public.fav_rivals to authenticated;

-- 2) 켜기/끄기 (회사 확인 회원만 · 최대 10곳)
create or replace function public.fav_rival_set(p_bizno bigint, p_on boolean)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare n int;
begin
  if my_verified_bizno() is null then return jsonb_build_object('ok', false, 'reason', 'verify'); end if;
  if p_bizno is null or p_bizno = my_verified_bizno() then return jsonb_build_object('ok', false, 'reason', 'self'); end if;
  if p_on then
    select count(*) into n from fav_rivals where user_id = auth.uid();
    if n >= 10 and not exists (select 1 from fav_rivals where user_id = auth.uid() and bizno = p_bizno) then
      return jsonb_build_object('ok', false, 'reason', 'limit', 'n', n);
    end if;
    insert into fav_rivals (user_id, bizno) values (auth.uid(), p_bizno) on conflict do nothing;
  else
    delete from fav_rivals where user_id = auth.uid() and bizno = p_bizno;
  end if;
  select count(*) into n from fav_rivals where user_id = auth.uid();
  return jsonb_build_object('ok', true, 'on', p_on, 'n', n);
end $$;
revoke all on function public.fav_rival_set(bigint, boolean) from anon, public;
grant execute on function public.fav_rival_set(bigint, boolean) to authenticated;

-- 3) 경쟁사 보드 (074 + 관심 경쟁사)
create or replace function public.rival_board()
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '20s' as $$
declare
  me bigint := my_verified_bizno();
  comps jsonb; stats jsonb; stats_at timestamptz; chg jsonb; ids bigint[];
  favs bigint[]; fav jsonb; auto_ids bigint[];
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  favs := array(select bizno from fav_rivals where user_id = auth.uid() order by bizno);
  select result->'competitors' into comps from analysis_cache where bizno = me and kind = 'market' and arg = '3|';
  if (comps is null or jsonb_array_length(comps) = 0) and cardinality(favs) = 0 then
    return jsonb_build_object('verified', true, 'ready', false);
  end if;
  comps := coalesce(comps, '[]'::jsonb);
  auto_ids := array(select (x->>'bizno')::bigint from jsonb_array_elements(comps) x);
  ids := array(select distinct unnest(auto_ids || favs) order by 1);
  select result, at into stats, stats_at from analysis_cache where bizno = me and kind = 'rivals12' and arg = '';
  stats := coalesce(stats, '{}'::jsonb);

  -- 관심 경쟁사 12개월 통계 + 우리와 겹침(3년) — 3일 저장, 목록이 바뀌면 다시 계산
  if cardinality(favs) > 0 then
    select result into fav from analysis_cache where bizno = me and kind = 'rivalsfav' and arg = ''
      and at > now() - interval '3 days' and result->'ids' = to_jsonb(favs);
    if fav is null then
      select jsonb_build_object('ids', to_jsonb(favs), 'stats', rival_board_live(favs),
        'shared', coalesce((select jsonb_object_agg(t.bizno::text, t.n) from (
            select t.bizno, count(distinct m.opening_id) as n
            from bid_results m
            join bid_results t on t.opening_id = m.opening_id and t.bizno = any(favs)
            join openings o on o.id = m.opening_id
            where m.bizno = me and o.opened_at >= now() - interval '3 years'
            group by t.bizno) t), '{}'::jsonb))
        into fav;
      insert into analysis_cache values (me, 'rivalsfav', '', fav, now())
      on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
    end if;
    stats := (fav->'stats') || stats;  -- 같은 회사면 주요 경쟁사 저장값 우선
  end if;

  -- 최근 30일 (1시간 저장 · 회사 목록이 바뀌면 다시 계산)
  select result into chg from analysis_cache where bizno = me and kind = 'rivalchg' and arg = ''
    and at > now() - interval '1 hour' and coalesce(result->'ids', to_jsonb(auto_ids)) = to_jsonb(ids);
  if chg is null then
    with o as (
      select id, coalesce(demand_org, org) as org, opened_at, winner_bizno, winner_amount
      from openings where opened_at >= now() - interval '30 days' and opened_at <= now()
    ),
    b as (
      select o.*, br.bizno from o join bid_results br on br.opening_id = o.id where br.bizno = any(ids)
    )
    select jsonb_build_object(
      'ids', to_jsonb(ids),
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
    'rivals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'bizno', (c->>'bizno')::bigint, 'name', c->>'name', 'shared', (c->>'shared')::int,
        'stats', stats->(c->>'bizno'), 'fav', (c->>'bizno')::bigint = any(favs),
        'bids30', coalesce((chg->'per'->(c->>'bizno')->>'bids')::int, 0),
        'wins30', coalesce((chg->'per'->(c->>'bizno')->>'wins')::int, 0)))
      from jsonb_array_elements(comps) c), '[]'::jsonb),
    'favs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'bizno', f.bizno, 'name', coalesce((select name from bid_companies where bizno = f.bizno), '업체명 미상'),
        'shared', coalesce((fav->'shared'->>(f.bizno::text))::int, 0),
        'stats', stats->(f.bizno::text), 'fav', true, 'auto', f.bizno = any(auto_ids),
        'bids30', coalesce((chg->'per'->(f.bizno::text)->>'bids')::int, 0),
        'wins30', coalesce((chg->'per'->(f.bizno::text)->>'wins')::int, 0)) order by f.created_at)
      from fav_rivals f where f.user_id = auth.uid()), '[]'::jsonb),
    -- 신규 기관: 최근 30일 투찰 기관 중 그 전 11개월에 없던 곳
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
        and exists (select 1 from saved_orgs s where s.user_id = auth.uid() and s.org = g->>'org')), '[]'::jsonb),
    -- 081 관심 경쟁사 낙찰 (최근 30일)
    'fav_wins', coalesce((
      select jsonb_agg(g order by g->>'last' desc)
      from jsonb_array_elements(chg->'orgs') g
      where (g->>'wins')::int > 0 and (g->>'bizno')::bigint = any(favs)), '[]'::jsonb)
  );
end $$;
revoke all on function public.rival_board() from anon, public;
grant execute on function public.rival_board() to authenticated;

-- 4) 개찰 결과 — 업체 사업자번호 추가 (066 과 같고 'bizno' 한 줄만 더함)
create or replace function public.my_opening_detail(p_id int)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me bigint := my_verified_bizno();
  o openings%rowtype;
  floor_rate numeric;
  mine boolean;
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  select * into o from openings where id = p_id;
  if not found then return jsonb_build_object('verified', true, 'found', false); end if;
  mine := exists (select 1 from bid_results where opening_id = p_id and bizno = me) or coalesce(o.winner_bizno, 0) = me;
  if not mine and not rl_hit('od:' || md5(auth.uid()::text), 86400, 300) then
    return jsonb_build_object('verified', true, 'found', true, 'limited', true);
  end if;

  select n.floor_rate into floor_rate from notices n
   where n.bid_no = o.bid_no and n.bid_ord = o.bid_ord and n.floor_rate between 50 and 100 limit 1;

  return jsonb_build_object(
    'verified', true, 'found', true, 'mine', mine,
    'opening', jsonb_build_object(
      'id', o.id, 'bid_no', o.bid_no, 'bid_ord', o.bid_ord, 'title', o.title, 'org', o.org, 'demand_org', o.demand_org,
      'type', o.bid_type, 'opened_at', o.opened_at, 'participants', o.participants,
      'base_amount', o.base_amount, 'planned_price', o.planned_price,
      'sajeong', case when o.base_amount > 0 and o.planned_price > 0 then round(o.planned_price::numeric / o.base_amount * 100, 3) end,
      'floor_rate', floor_rate,
      'winner', (select name from bid_companies where bizno = o.winner_bizno),
      'winner_bizno', o.winner_bizno,
      'winner_is_me', o.winner_bizno = me,
      'winner_amount', o.winner_amount, 'winner_rate', o.winner_rate,
      'details_fetched', o.details_fetched),
    'bidders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'rank', b.rank, 'rate', b.rate, 'amount', b.amount, 'note', b.note, 'bizno', b.bizno,
        'name', coalesce(c.name, '업체명 미상'), 'me', b.bizno = me, 'winner', b.bizno = o.winner_bizno) order by b.rank nulls last, b.rate)
      from bid_results b left join bid_companies c on c.bizno = b.bizno
      where b.opening_id = p_id), '[]'::jsonb)
  );
end $$;
revoke all on function public.my_opening_detail(int) from anon, public;
grant execute on function public.my_opening_detail(int) to authenticated;

-- 확인 (표 1 · 함수 3)
select (select count(*) from pg_tables where schemaname = 'public' and tablename = 'fav_rivals') as tables,
       (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
         where s.nspname = 'public' and p.proname in ('fav_rival_set', 'rival_board', 'my_opening_detail')) as functions;

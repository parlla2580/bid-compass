-- =========================================================
-- 065: 경쟁사 동향 (2026-11-29 사용자 요청 — '매일 들어올 이유')
--  · 주요 경쟁사 10곳(시장 분석의 '주요 경쟁사 전적'과 같은 회사)이 최근 N일 개찰에서 어디에 투찰했고 무엇을 낙찰했는지
--  · 투찰은 개찰 때 공개되므로 '개찰 기준' (수집 지연: 개찰 후 대개 1~2시간)
--  · 같은 개찰에 우리도 들어갔으면 우리 순위도 함께 (맞대결)
--  · 계산: 최근 N일 개찰 → 그 개찰의 투찰 순위(기본키 색인)만 읽음. 회사별로 1시간 저장(analysis_cache, kind='rivals')
--  · 주요 경쟁사는 저장된 시장 분석(analysis_cache '3|')에서 읽음 — 아직 없으면 ready=false
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

create or replace function public.rival_activity(p_days int default 7)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '20s' as $$
declare
  me bigint := my_verified_bizno();
  d int := least(greatest(coalesce(p_days, 7), 1), 30);
  k text := d::text;
  r jsonb; comps jsonb; ids bigint[];
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  select result into r from analysis_cache where bizno = me and kind = 'rivals' and arg = k and at > now() - interval '1 hour';
  if r is not null then return r; end if;

  select result->'competitors' into comps from analysis_cache where bizno = me and kind = 'market' and arg = '3|';
  if comps is null or jsonb_array_length(comps) = 0 then return jsonb_build_object('verified', true, 'ready', false); end if;
  ids := array(select (x->>'bizno')::bigint from jsonb_array_elements(comps) x);

  with o as (
    select id, title, coalesce(demand_org, org) as org, bid_type, opened_at, participants, winner_bizno
    from openings where opened_at >= now() - make_interval(days => d) and opened_at <= now()
  ),
  b as (
    select o.*, br.bizno, br.rank, br.rate, br.note
    from o join bid_results br on br.opening_id = o.id
    where br.bizno = any(ids)
  ),
  mine as (
    select br.opening_id, br.rank from bid_results br
    where br.bizno = me and br.opening_id in (select distinct id from b)
  ),
  nm as (select (x->>'bizno')::bigint as bizno, x->>'name' as name from jsonb_array_elements(comps) x),
  per as (
    select b.bizno, count(*) as bids, count(*) filter (where b.winner_bizno = b.bizno) as wins,
           count(*) filter (where exists (select 1 from mine m where m.opening_id = b.id)) as met
    from b group by b.bizno
  )
  select jsonb_build_object(
    'verified', true, 'ready', true, 'days', d, 'at', now(),
    'bids', coalesce((select sum(bids) from per), 0),
    'wins', coalesce((select sum(wins) from per), 0),
    'met', (select count(distinct b.id) from b join mine m on m.opening_id = b.id),
    'rivals', coalesce((
      select jsonb_agg(jsonb_build_object('bizno', n.bizno, 'name', n.name, 'bids', coalesce(p.bids, 0), 'wins', coalesce(p.wins, 0), 'met', coalesce(p.met, 0))
             order by coalesce(p.bids, 0) desc, n.name)
      from nm n left join per p on p.bizno = n.bizno), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(x order by x->>'opened_at' desc) from (
        select jsonb_build_object(
          'opening_id', b.id, 'title', b.title, 'org', b.org, 'type', b.bid_type, 'opened_at', b.opened_at,
          'participants', b.participants, 'bizno', b.bizno, 'name', (select name from nm where nm.bizno = b.bizno),
          'rank', b.rank, 'rate', b.rate, 'below', b.note = 1, 'won', b.winner_bizno = b.bizno,
          'decided', b.winner_bizno is not null, 'my_rank', m.rank, 'met', m.opening_id is not null) as x
        from b left join mine m on m.opening_id = b.id
        order by b.opened_at desc limit 60) t), '[]'::jsonb)
  ) into r;

  insert into analysis_cache (bizno, kind, arg, result, at) values (me, 'rivals', k, r, now())
  on conflict (bizno, kind, arg) do update set result = excluded.result, at = excluded.at;
  return r;
end $$;
revoke all on function public.rival_activity(int) from anon, public;
grant execute on function public.rival_activity(int) to authenticated;

-- 확인: 함수가 보이면 정상
select p.oid::regprocedure as "함수" from pg_proc p join pg_namespace s on s.oid = p.pronamespace
where s.nspname = 'public' and p.proname = 'rival_activity';

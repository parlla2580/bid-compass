-- =========================================================
-- 088: 업종 그룹 지표 (2026-12-15, 사용자 확정 — 087 안정성 측정 결과 반영)
--  화면: 입찰 분석 › 시장 분석 › 업종 그룹 (투찰 이력 없음·회사 미확인 회원은 시장 분석의 본문)
--  그룹 = 같은 업종(공사·용역: 요구 업종 / 물품: 품명 8자리) + 지역
--   · 범위: 공사·용역 = 시군 제한 + 같은 시도 전체 제한 → 시도 안 제한 → 전국 / 물품 = 시도 안 제한 → 전국
--     개찰 30건 미만이면 다음 범위로 넓힘 (087: 30건 이상 묶음은 평균 참가 차이 1~6%) · 전국도 30건 미만이면 '표본 적음'
--  지표 (087에서 안정적인 것 위주): 연 공고·평균 참가(가운데 값)·투찰 업체·연 10건+ 업체·낙찰 업체 비율·월별 개찰
--   · 상위 업체 5·주요 발주기관 5 는 건수와 함께 (기간에 따라 바뀜 — 087: 5곳 중 2~4곳 일치)
--   · '업체 평균 연 투찰'(가운데 값)은 쓰지 않음 (087: 1~6건 작은 정수라 13~67% 흔들림)
--   · 회사 확인 회원: 우리 투찰 N건 · 상위 N%
--  계산: group_cache(3일 유지) — 화면에서 처음 열 때 바로 계산(20초 안), 넘으면 예약 group-cache 가 매시 27분에 계산
--        group_open(087)은 예약 group-open 이 매일 04:40(한국시간) 다시 만듦
--  정리: 076~078·087 측정 표·함수 삭제
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 함수·예약만 만들어 몇 초. 여러 번 실행해도 됩니다.
-- =========================================================

-- 1) 그룹 이름(물품은 세부품명) — 회사 확인 회원의 그룹 후보 이름용
alter table public.group_open add column if not exists gname text;

create or replace function public.refresh_group_open()
returns int language plpgsql volatile security definer set search_path = public
set statement_timeout = '15min' as $$
declare n int;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_group_open')) then return -1; end if;
  create temp table _gn on commit drop as
    select distinct on (bid_no) bid_no,
           case bid_type when '물품' then left(p_code, 8) else industry_mid end as gkey,
           case bid_type when '물품' then product_name else industry_mid end as gname,
           (select array_agg(v order by v) from unnest(region_limit) v where v <> '전국') as rl,
           est_price as est
    from notices
    where posted_at >= now() - interval '14 months'
    order by bid_no, bid_ord desc;
  delete from group_open;
  insert into group_open (opening_id, type, gkey, gname, rl, opened_at, org, participants, winner, est)
    select o.id, o.bid_type, t.gkey, t.gname, t.rl, o.opened_at, coalesce(o.demand_org, o.org), o.participants, o.winner_bizno, t.est
    from openings o join _gn t on t.bid_no = o.bid_no
    where o.opened_at >= now() - interval '12 months' and o.opened_at <= now()
      and coalesce(o.participants, 2) >= 2 and o.bid_type in ('물품', '용역', '공사') and coalesce(t.gkey, '') <> ''
    on conflict (opening_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.refresh_group_open() from anon, authenticated, public;

-- 2) 저장값
create table if not exists public.group_cache (
  key      text primary key,          -- 유형|그룹 키|소재지
  data     jsonb,                     -- null = 계산 대기
  at       timestamptz,
  used_at  timestamptz not null default now()
);
alter table public.group_cache enable row level security;
revoke all on public.group_cache from anon, authenticated;

-- 범위 조건 (scope: sgg = 시군 제한 + 같은 시도 전체 제한 · sido = 시도 안 제한 · all = 전국)
create or replace function public.group_in_scope(rl text[], p_scope text, p_sgg text, p_sido text)
returns boolean language sql immutable as $$
  select case p_scope
    when 'sgg'  then rl && array[p_sgg, p_sido]
    when 'sido' then exists (select 1 from unnest(rl) v where split_part(v, ' ', 1) = p_sido)
    else true end
$$;

-- 3) 그룹 계산 (p_type null 이면 그 키가 가장 많은 유형) · p_loc '경기도 용인시' | '경기도' | null
create or replace function public.group_calc(p_type text, p_gkey text, p_loc text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare t text := p_type; v_sido text; v_sgg text; v_scope text; v_n int; c int; r jsonb;
begin
  if coalesce(p_gkey, '') = '' then return null; end if;
  if t is null then
    select g.type into t from group_open g where g.gkey = p_gkey and g.type in ('공사', '용역', '물품')
    group by g.type order by count(*) desc limit 1;
  end if;
  if t is null then return jsonb_build_object('type', p_type, 'gkey', p_gkey, 'opens', 0); end if;
  v_sido := nullif(split_part(coalesce(p_loc, ''), ' ', 1), '');
  v_sgg := case when p_loc like '% %' then p_loc end;

  -- 범위: 30건 이상인 가장 좁은 범위, 없으면 전국
  for v_scope in select s from unnest(array['sgg', 'sido', 'all']) s loop
    continue when v_scope = 'sgg' and (t = '물품' or v_sgg is null);
    continue when v_scope = 'sido' and v_sido is null;
    select count(*) into c from group_open g where g.type = t and g.gkey = p_gkey and group_in_scope(g.rl, v_scope, v_sgg, v_sido);
    v_n := c;
    exit when c >= 30;
  end loop;

  create temp table if not exists _gg (opening_id bigint, opened_at timestamptz, org text, participants int, winner bigint, est bigint) on commit drop;
  truncate _gg;
  insert into _gg select g.opening_id, g.opened_at, g.org, g.participants, g.winner, g.est
  from group_open g where g.type = t and g.gkey = p_gkey and group_in_scope(g.rl, v_scope, v_sgg, v_sido);

  create temp table if not exists _gf (bizno bigint, n int, w int) on commit drop;
  truncate _gf;
  insert into _gf select b.bizno, count(*)::int, count(*) filter (where b.bizno = g.winner)::int
  from _gg g join bid_results b on b.opening_id = g.opening_id group by b.bizno;

  select jsonb_build_object(
    'v', 1, 'type', t, 'gkey', p_gkey, 'scope', v_scope, 'sgg', v_sgg, 'sido', v_sido,
    'name', (select mode() within group (order by g.gname) from group_open g where g.type = t and g.gkey = p_gkey and g.gname is not null),
    'opens', (select count(*) from _gg),
    'est', (select coalesce(sum(est), 0) from _gg),
    'part_med', (select percentile_cont(0.5) within group (order by participants) from _gg where participants > 0),
    'firms', (select count(*) from _gf),
    'active10', (select count(*) from _gf where n >= 10),
    'win_firms', (select count(*) from _gf where w > 0),
    'months', coalesce((select jsonb_agg(jsonb_build_object('ym', ym, 'n', n) order by ym) from (
        select to_char(opened_at at time zone 'Asia/Seoul', 'YYYY-MM') as ym, count(*) as n from _gg group by 1) z), '[]'::jsonb),
    'top', coalesce((select jsonb_agg(jsonb_build_object('bizno', f.bizno, 'name', c.name, 'n', f.n, 'w', f.w) order by f.n desc, f.w desc, f.bizno)
        from (select * from _gf order by n desc, w desc, bizno limit 5) f left join bid_companies c on c.bizno = f.bizno), '[]'::jsonb),
    'orgs', coalesce((select jsonb_agg(jsonb_build_object('org', org, 'n', n) order by n desc, org) from (
        select org, count(*) as n from _gg where org is not null group by org order by count(*) desc, org limit 5) z), '[]'::jsonb),
    -- 업체별 투찰 건수 분포 [건수, 업체 수] — '우리 상위 N%' 계산용
    'hist', coalesce((select jsonb_agg(jsonb_build_array(n, k) order by n desc) from (select n, count(*) as k from _gf group by n) z), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke all on function public.group_calc(text, text, text) from anon, authenticated, public;

-- 4) 화면 호출 — 저장값(3일) → 없으면 바로 계산(20초 안) → 넘으면 대기 목록에 올리고 pending
create or replace function public.group_get(p_type text, p_gkey text, p_loc text)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '20s' as $$
declare k text; r jsonb; t timestamptz; u timestamptz; me bigint := my_verified_bizno(); mine int; above int;
begin
  if auth.uid() is null or coalesce(p_gkey, '') = '' then return null; end if;
  if p_type is not null and p_type not in ('물품', '용역', '공사') then return null; end if;
  k := coalesce(p_type, '') || '|' || p_gkey || '|' || coalesce(p_loc, '');
  select data, at, used_at into r, t, u from group_cache where key = k;
  if r is null or t < now() - interval '3 days' then
    begin
      r := group_calc(p_type, p_gkey, p_loc);
      insert into group_cache (key, data, at, used_at) values (k, r, now(), now())
      on conflict (key) do update set data = excluded.data, at = now(), used_at = now();
    exception when query_canceled then
      insert into group_cache (key, data, at, used_at) values (k, null, null, now())
      on conflict (key) do update set used_at = now();
      if r is null then return jsonb_build_object('pending', true); end if;   -- 예전 저장값이 있으면 그대로
    end;
  elsif u < now() - interval '1 hour' then
    update group_cache set used_at = now() where key = k;
  end if;
  if r is null then return null; end if;

  -- 회사 확인 회원: 이 그룹에서 우리 투찰 건수 · 상위 N%
  if me is not null and coalesce((r->>'opens')::int, 0) > 0 then
    select count(*) into mine from bid_results b join group_open g on g.opening_id = b.opening_id
    where b.bizno = me and g.type = r->>'type' and g.gkey = p_gkey and group_in_scope(g.rl, r->>'scope', r->>'sgg', r->>'sido');
    if mine > 0 then
      select coalesce(sum((h->>1)::int), 0) into above from jsonb_array_elements(r->'hist') h where (h->>0)::int > mine;
      r := r || jsonb_build_object('mine', mine, 'rank', above + 1);
    end if;
  end if;
  return r - 'hist';
end $$;
revoke all on function public.group_get(text, text, text) from anon, public;
grant execute on function public.group_get(text, text, text) to authenticated;

-- 5) 회사 확인 회원의 그룹 후보 — 최근 12개월 우리 투찰이 많은 그룹 키 3개
create or replace function public.my_group_keys()
returns jsonb language plpgsql stable security definer set search_path = public
set statement_timeout = '10s' as $$
declare me bigint := my_verified_bizno();
begin
  if me is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('type', type, 'gkey', gkey, 'name', name, 'n', n) order by n desc) from (
    select g.type, g.gkey, mode() within group (order by g.gname) as name, count(*) as n
    from bid_results b join group_open g on g.opening_id = b.opening_id
    where b.bizno = me group by 1, 2 order by count(*) desc limit 3) z), '[]'::jsonb);
end $$;
revoke all on function public.my_group_keys() from anon, public;
grant execute on function public.my_group_keys() to authenticated;

-- 6) 예약 작업: 대기·오래된 그룹 계산 (최근 14일 화면에서 쓴 것만, 1회 5분 안)
create or replace function public.refresh_group_job()
returns int language plpgsql volatile security definer set search_path = public as $$
declare x record; n int := 0; t0 timestamptz := clock_timestamp(); p text[];
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_group_job')) then return -1; end if;
  for x in select key from group_cache
           where used_at > now() - interval '14 days' and (data is null or at < now() - interval '3 days')
           order by (data is null) desc, used_at desc limit 30 loop
    exit when clock_timestamp() - t0 > interval '5 minutes';
    p := string_to_array(x.key, '|');
    update group_cache set data = group_calc(nullif(p[1], ''), p[2], nullif(p[3], '')), at = now() where key = x.key;
    n := n + 1;
  end loop;
  delete from group_cache where used_at < now() - interval '30 days';
  return n;
end $$;
revoke all on function public.refresh_group_job() from anon, authenticated, public;

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname in ('group-cache', 'group-open');
  perform cron.schedule('group-cache', '27 * * * *', $job$set statement_timeout = '15min'; select public.refresh_group_job()$job$);
  perform cron.schedule('group-open', '40 19 * * *', $job$set statement_timeout = '15min'; select public.refresh_group_open()$job$);
end $$;

-- 7) 측정용 표·함수 정리 (076~078 · 087)
drop function if exists public.measure_match(bigint, text, text, boolean);
drop function if exists public.measure_match(bigint, text, boolean, boolean);
drop function if exists public.measure_match(bigint, text);
drop function if exists public.measure_group(int);
drop function if exists public.measure_group_list();
drop table if exists public.ops_match;
drop table if exists public.ops_match_open;
drop table if exists public.ops_match_base;
drop table if exists public.ops_group_sample;
drop table if exists public.ops_group_dist;


-- 확인 (함수 6 · 예약 2 · 그룹 개찰 행 수)
select (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
         where s.nspname = 'public' and p.proname in ('refresh_group_open', 'group_in_scope', 'group_calc', 'group_get', 'my_group_keys', 'refresh_group_job')) as "함수(6)",
       (select count(*) from cron.job where jobname in ('group-cache', 'group-open')) as "예약(2)",
       (select count(*) from public.group_open) as "그룹 개찰";

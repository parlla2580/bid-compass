-- =========================================================
-- 068: 투찰률 비교 · 우리 시장 월별 공고 추세 (2026-11-29 사용자 확정)
--  1) my_rate_compare — 경쟁 입찰(2곳 이상)에서 우리 투찰률 vs 낙찰자 투찰률 (유형별 평균·주요 구간)
--     · 우리 기록 수백 건만 읽음 (투찰 순위 사업자번호 색인) → 저장 없이 바로 계산
--  2) market_seg_months — 시장 키(물품 분류 6자리 · 용역 분류 6자리 · 공사 업종)별 월별 공고 수, 하루 한 번 전체 한 번만 계산
--     · 회사마다 공고 표를 훑지 않게(디스크 I/O) — 예약 'seg-months' 매일 04:30(한국시간)
--  3) my_market_trend — 우리 시장(시장 분석과 같은 키)의 최근 12개월 공고 수 (위 표에서 읽기만)
--  ※ 첫 집계는 내일 04:30 예약 때 (SQL 편집기에서 바로 돌리면 시간 제한에 걸려 전체가 취소될 수 있음 — 045 교훈)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

-- 1) 투찰률 비교
create or replace function public.my_rate_compare(p_years int default 3)
returns jsonb language sql stable security definer set search_path = public
set statement_timeout = '20s' as $$
  with me as (select my_verified_bizno() as b),
  x as (
    select o.bid_type as type, r.rate::numeric as mine,
           case when o.winner_bizno is not null and o.winner_rate between 50 and 110 then o.winner_rate::numeric end as win,
           (o.winner_bizno = (select b from me)) as won
    from bid_results r join openings o on o.id = r.opening_id
    where r.bizno = (select b from me)
      and o.opened_at >= now() - make_interval(years => greatest(1, least(p_years, 5)))
      and o.participants >= 2 and r.rate between 50 and 110
  ),
  g as (
    select coalesce(type, '전체') as type, count(*) as n, count(win) as n_win,
           percentile_cont(0.25) within group (order by mine) as m25, percentile_cont(0.5) within group (order by mine) as m50, percentile_cont(0.75) within group (order by mine) as m75,
           percentile_cont(0.25) within group (order by win) as w25, percentile_cont(0.5) within group (order by win) as w50, percentile_cont(0.75) within group (order by win) as w75
    from x group by grouping sets ((type), ())
  )
  select case when (select b from me) is null then jsonb_build_object('verified', false)
    else jsonb_build_object('verified', true, 'groups', coalesce((
      select jsonb_agg(jsonb_build_object('type', type, 'n', n, 'n_win', n_win,
        'mine', jsonb_build_array(round(m25::numeric, 3), round(m50::numeric, 3), round(m75::numeric, 3)),
        'win', case when n_win > 0 then jsonb_build_array(round(w25::numeric, 3), round(w50::numeric, 3), round(w75::numeric, 3)) end)
        order by case type when '전체' then 0 when '물품' then 1 when '용역' then 2 else 3 end)
      from g), '[]'::jsonb)) end
$$;
revoke all on function public.my_rate_compare(int) from anon, public;
grant execute on function public.my_rate_compare(int) to authenticated;

-- 2) 시장 키별 월별 공고 수 (전체 한 번)
create table if not exists public.market_seg_months (
  seg text not null,
  ym  date not null,
  n   int not null,
  primary key (seg, ym)
);
alter table public.market_seg_months enable row level security;
revoke all on public.market_seg_months from anon, authenticated;

create or replace function public.refresh_seg_months()
returns int language plpgsql volatile security definer set search_path = public
set statement_timeout = '15min' as $$
declare n int;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_seg_months')) then return -1; end if;
  create temp table _sm on commit drop as
    select notice_seg(bid_type, p_code, s_code, industry_mid) as seg,
           date_trunc('month', posted_at at time zone 'Asia/Seoul')::date as ym,
           count(distinct bid_no)::int as n
    from notices
    where posted_at >= date_trunc('month', now() at time zone 'Asia/Seoul') - interval '12 months'
    group by 1, 2;
  delete from market_seg_months;
  insert into market_seg_months select seg, ym, n from _sm where seg like '%:%';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.refresh_seg_months() from anon, authenticated, public;

select cron.schedule('seg-months', '30 19 * * *', $job$select public.refresh_seg_months()$job$);

-- 3) 우리 시장 월별 공고 추세 — 시장 키는 저장된 시장 분석('3|')의 시장 목록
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
    select jsonb_agg(jsonb_build_object('ym', to_char(ym, 'YYYY-MM'), 'n', n) order by ym)
    from (select ym, sum(n)::int as n from market_seg_months where seg = any(segs) group by ym) t), '[]'::jsonb));
end $$;
revoke all on function public.my_market_trend(text) from anon, public;
grant execute on function public.my_market_trend(text) to authenticated;

-- 확인: 함수 3개 · 예약
select (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'public' and p.proname in ('my_rate_compare', 'refresh_seg_months', 'my_market_trend')) as "함수(3이면 정상)",
       (select schedule from cron.job where jobname = 'seg-months') as "예약";

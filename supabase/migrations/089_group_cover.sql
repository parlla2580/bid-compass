-- =========================================================
-- 089: 업종 그룹 — 투찰 비율 구간별 업체 수 (2026-12-16, 사용자 요청 '전 공고 투찰 분포 먼저 재 보고 진행')
--  측정(12/16, 테스트 계정 · 최근 공고에서 고른 그룹 75곳의 상위 5곳):
--   · 그룹 개찰 '전부'에 투찰한 업체는 거의 없음(작은 그룹에서만) → '전 공고 투찰'은 쓰지 않음
--   · 공사 시군·시도 그룹은 상위 업체가 80~95% 투찰이 흔함 / 물품·전문 용역은 50% 넘는 업체도 드묾
--  → group_get 이 저장값의 업체별 투찰 건수 분포(hist)로 cover = {c50, c80, c90, c100} 를 덧붙임 (다시 계산 없음)
--     화면: 업체 활동 '상시 투찰 업체'(80%+) · 상위 업체 투찰 비율
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 함수 하나만 바꿔 1초 안. 여러 번 실행해도 됩니다.
-- =========================================================

create or replace function public.group_get(p_type text, p_gkey text, p_loc text)
returns jsonb language plpgsql volatile security definer set search_path = public
set statement_timeout = '20s' as $$
declare k text; r jsonb; t timestamptz; u timestamptz; me bigint := my_verified_bizno(); mine int; above int; cov jsonb;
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

  -- 089: 투찰 비율 구간별 업체 수 (그룹 개찰 중 50·80·90·100% 이상 투찰한 업체) — 저장값의 hist 로 바로 계산
  if coalesce((r->>'opens')::int, 0) > 0 then
    select jsonb_build_object(
             'c50',  coalesce(sum(z.cnt) filter (where z.n * 100 >= z.o * 50), 0),
             'c80',  coalesce(sum(z.cnt) filter (where z.n * 100 >= z.o * 80), 0),
             'c90',  coalesce(sum(z.cnt) filter (where z.n * 100 >= z.o * 90), 0),
             'c100', coalesce(sum(z.cnt) filter (where z.n >= z.o), 0))
      into cov
      from (select (h->>0)::int as n, (h->>1)::int as cnt, (r->>'opens')::int as o from jsonb_array_elements(r->'hist') h) z;
    r := r || jsonb_build_object('cover', cov);
  end if;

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

-- 확인 (함수 1)
select count(*) as "함수(1)" from pg_proc p join pg_namespace s on s.oid = p.pronamespace
 where s.nspname = 'public' and p.proname = 'group_get' and p.prosrc like '%c80%';

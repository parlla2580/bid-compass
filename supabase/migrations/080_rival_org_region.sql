-- =========================================================
-- 080: 경쟁사 지역 = 발주 기관 소재지 (2026-12-08 사용자 결정)
--  079 의 '참가 지역'은 공고 지역 제한 기준이라 지역 업체는 시도 하나로만 모임(테스트 계정 경쟁사 경남 94~99%)
--  → 기관 이름으로 시도·시군을 추정 (기관 주소 데이터 없음. 테스트 계정 경쟁사 기준 시도 84~91%·시군 66~78% 분류, 간이 측정)
--  1) ref_sigun — 시·군 이름표 (lib/data.ts SIGUNGU 에서 만듦. 구 이름은 여러 시도에 겹쳐 빼고, 시도 이름 바로 뒤에 올 때만 인정)
--  2) org_loc(기관 이름) → {시도, 시군}
--  3) rival_profile_live v3 — org_regions(시도·시군별 투찰·낙찰 + 공고 지역 제한 묶음)
--  4) my_org_regions — 우리 회사 최근 12개월 투찰을 같은 방식으로 (보는 회원마다 다름 → 저장하지 않음)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다. 함수만 바꿔 몇 초 안에 끝납니다.
--       경쟁사 상세는 다음에 열 때(또는 rivals-cache 예약이) 새 판으로 다시 계산합니다.
-- =========================================================

-- 1) 시·군 이름표 (시도 짧은 이름, '시·군' 뗀 이름)
create table if not exists public.ref_sigun (sido text not null, name text not null, primary key (sido, name));
insert into public.ref_sigun (sido, name) values
  ('부산','기장'),
  ('대구','달성'),
  ('대구','군위'),
  ('인천','강화'),
  ('인천','옹진'),
  ('울산','울주'),
  ('경기','수원'),
  ('경기','성남'),
  ('경기','의정부'),
  ('경기','안양'),
  ('경기','부천'),
  ('경기','광명'),
  ('경기','평택'),
  ('경기','동두천'),
  ('경기','안산'),
  ('경기','고양'),
  ('경기','과천'),
  ('경기','구리'),
  ('경기','남양주'),
  ('경기','오산'),
  ('경기','시흥'),
  ('경기','군포'),
  ('경기','의왕'),
  ('경기','하남'),
  ('경기','용인'),
  ('경기','파주'),
  ('경기','이천'),
  ('경기','안성'),
  ('경기','김포'),
  ('경기','화성'),
  ('경기','양주'),
  ('경기','포천'),
  ('경기','여주'),
  ('경기','연천'),
  ('경기','가평'),
  ('경기','양평'),
  ('강원','춘천'),
  ('강원','원주'),
  ('강원','강릉'),
  ('강원','동해'),
  ('강원','태백'),
  ('강원','속초'),
  ('강원','삼척'),
  ('강원','홍천'),
  ('강원','횡성'),
  ('강원','영월'),
  ('강원','평창'),
  ('강원','정선'),
  ('강원','철원'),
  ('강원','화천'),
  ('강원','양구'),
  ('강원','인제'),
  ('강원','고성'),
  ('강원','양양'),
  ('충북','청주'),
  ('충북','충주'),
  ('충북','제천'),
  ('충북','보은'),
  ('충북','옥천'),
  ('충북','영동'),
  ('충북','증평'),
  ('충북','진천'),
  ('충북','괴산'),
  ('충북','음성'),
  ('충북','단양'),
  ('충남','천안'),
  ('충남','공주'),
  ('충남','보령'),
  ('충남','아산'),
  ('충남','서산'),
  ('충남','논산'),
  ('충남','계룡'),
  ('충남','당진'),
  ('충남','금산'),
  ('충남','부여'),
  ('충남','서천'),
  ('충남','청양'),
  ('충남','홍성'),
  ('충남','예산'),
  ('충남','태안'),
  ('전북','전주'),
  ('전북','군산'),
  ('전북','익산'),
  ('전북','정읍'),
  ('전북','남원'),
  ('전북','김제'),
  ('전북','완주'),
  ('전북','진안'),
  ('전북','무주'),
  ('전북','장수'),
  ('전북','임실'),
  ('전북','순창'),
  ('전북','고창'),
  ('전북','부안'),
  ('전남','목포'),
  ('전남','여수'),
  ('전남','순천'),
  ('전남','나주'),
  ('전남','광양'),
  ('전남','담양'),
  ('전남','곡성'),
  ('전남','구례'),
  ('전남','고흥'),
  ('전남','보성'),
  ('전남','화순'),
  ('전남','장흥'),
  ('전남','강진'),
  ('전남','해남'),
  ('전남','영암'),
  ('전남','무안'),
  ('전남','함평'),
  ('전남','영광'),
  ('전남','장성'),
  ('전남','완도'),
  ('전남','진도'),
  ('전남','신안'),
  ('경북','포항'),
  ('경북','경주'),
  ('경북','김천'),
  ('경북','안동'),
  ('경북','구미'),
  ('경북','영주'),
  ('경북','영천'),
  ('경북','상주'),
  ('경북','문경'),
  ('경북','경산'),
  ('경북','의성'),
  ('경북','청송'),
  ('경북','영양'),
  ('경북','영덕'),
  ('경북','청도'),
  ('경북','고령'),
  ('경북','성주'),
  ('경북','칠곡'),
  ('경북','예천'),
  ('경북','봉화'),
  ('경북','울진'),
  ('경북','울릉'),
  ('경남','창원'),
  ('경남','진주'),
  ('경남','통영'),
  ('경남','사천'),
  ('경남','김해'),
  ('경남','밀양'),
  ('경남','거제'),
  ('경남','양산'),
  ('경남','의령'),
  ('경남','함안'),
  ('경남','창녕'),
  ('경남','고성'),
  ('경남','남해'),
  ('경남','하동'),
  ('경남','산청'),
  ('경남','함양'),
  ('경남','거창'),
  ('경남','합천'),
  ('제주','제주'),
  ('제주','서귀포')
on conflict do nothing;
alter table public.ref_sigun enable row level security;
revoke all on public.ref_sigun from anon, authenticated;

-- 2) 기관 이름 → {시도, 시군} (모르면 null)
--   ① 정식 시도 이름('경상남도', '부산광역시' …) 바로 뒤의 '○○시·군·구' (예: '경상남도 창원시', '부산광역시 해운대구')
--   ② 시도 정식 이름을 지운 나머지에서 시·군 이름을 찾음 (예: '경상남도김해교육지원청' → 김해, '○○공사 경남지역본부 진주.산청지사' → 진주)
--      찾으면 시도는 그 시·군의 시도로 (예: '부산지방국토관리청 김해국토관리사무소' → 경남 김해)
--   ③ 그래도 시도를 모르면 '경남지역본부'·'부산지방…'처럼 짧은 시도 이름 + 기관 꼬리말
--   한계: 이름에 지역이 없는 전국 기관(예: 한국환경보전원)은 모름 · 이름 속 지역명이 실제 소재지와 다를 수 있음(예: 남해지방해양경찰청)
create or replace function public.org_loc(p text)
returns text[] language plpgsql stable set search_path = public as $$
declare
  s text := coalesce(p, '');
  sdfull text; sd text; sg text; s2 text; m text[]; hit record;
begin
  if s = '' then return array[null, null]::text[]; end if;
  select f, sh into sdfull, sd from (values
      ('서울특별시','서울'),
      ('부산광역시','부산'),
      ('대구광역시','대구'),
      ('인천광역시','인천'),
      ('광주광역시','광주'),
      ('대전광역시','대전'),
      ('울산광역시','울산'),
      ('세종특별자치시','세종'),
      ('경기도','경기'),
      ('강원특별자치도','강원'),
      ('강원도','강원'),
      ('충청북도','충북'),
      ('충청남도','충남'),
      ('전북특별자치도','전북'),
      ('전라북도','전북'),
      ('전남광주통합특별시','전남'),
      ('전라남도','전남'),
      ('경상북도','경북'),
      ('경상남도','경남'),
      ('제주특별자치도','제주')) v(f, sh)
  where strpos(s, f) > 0 order by strpos(s, f), length(f) desc limit 1;
  if sdfull is not null then
    m := regexp_match(substr(s, strpos(s, sdfull) + length(sdfull)), '^\s*([가-힣]{1,5}(시|군|구))(\s|$)');
    if m is not null then sg := m[1]; end if;
  end if;
  if sg is null then
    s2 := regexp_replace(s, '서울특별시|부산광역시|대구광역시|인천광역시|광주광역시|대전광역시|울산광역시|세종특별자치시|경기도|강원특별자치도|강원도|충청북도|충청남도|전북특별자치도|전라북도|전남광주통합특별시|전라남도|경상북도|경상남도|제주특별자치도', ' ', 'g');
    select r.sido, r.name into hit from ref_sigun r
    where strpos(s2, r.name) > 0
    order by strpos(s2, r.name), (r.sido is distinct from sd), length(r.name) desc limit 1;
    if found then sg := hit.name; sd := hit.sido; end if;
  end if;
  if sd is null then
    m := regexp_match(s, '(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(지역본부|본부|지방|지사|지청|지원|교육청|도청|시청|권)');
    if m is null then  -- '(재)경남로봇랜드재단'처럼 이름이 짧은 시도 이름으로 시작
      m := regexp_match(s, '^(?:\(재\)|\(사\)|재단법인\s*|사단법인\s*)?(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)');
    end if;
    if m is not null then sd := m[1]; end if;
  end if;
  -- 이름 다듬기: '창원시'→'창원', '기장군'→'기장' (구는 그대로) · 통합특별시의 광주 구는 광주 칸으로
  if sg is not null and length(sg) > 2 and right(sg, 1) in ('시', '군') then sg := left(sg, length(sg) - 1); end if;
  if sd = '전남' and sg in ('동구', '서구', '남구', '북구', '광산구') and strpos(s, '광주') > 0 then sd := '광주'; end if;
  if sd = '세종' then sg := null; end if;
  return array[sd, sg];
end $$;
revoke all on function public.org_loc(text) from anon, authenticated, public;

-- 3) 경쟁사 상세 v3 (079 + org_regions)
create or replace function public.rival_profile_live(p_bizno bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  with b as (
    select o.id, o.bid_type, coalesce(o.demand_org, o.org) as org, o.opened_at, o.title, o.participants,
           coalesce(o.base_amount, o.planned_price) as base,
           coalesce(o.winner_bizno = p_bizno, false) as won,
           case when o.winner_bizno = p_bizno then o.winner_amount end as amt,
           r.rank, r.note,
           n.seg, n.seg_name, n.sido, n.rl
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
              from (select split_part(coalesce((select v from unnest(x.region_limit) v where v <> '전국' limit 1), '전국'), ' ', 1) as s) z) as sido,
             (select array_agg(v order by v) from unnest(x.region_limit) v where v <> '전국') as rl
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
  -- 080: 기관 소재지(이름으로 추정) — 기관 이름마다 한 번만 계산
  ol as (select org, org_loc(org) as l from (select distinct org from b) t),
  orr as (
    select l[1] as sido, l[2] as sigun, count(*) as bids, count(*) filter (where won) as wins
    from b left join ol using (org) group by 1, 2
  ),
  orl as (  -- 시군별 공고 지역 제한 묶음 (화면에서 우리 소재지로 참가 가능 여부 판단)
    select sido, sigun, rl, count(*) as n,
           row_number() over (partition by sido, sigun order by count(*) desc) as k
    from (select l[1] as sido, l[2] as sigun, rl from b left join ol using (org)) t
    group by 1, 2, 3
  ),
  bd as (
    select case when base is null or base <= 0 then null
                when base < 50000000 then 1 when base < 100000000 then 2 when base < 300000000 then 3
                when base < 1000000000 then 4 else 5 end as band, won
    from b
  )
  select jsonb_build_object(
    'v', 3, 'bizno', p_bizno, 'at', now(),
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
    'org_regions', coalesce((select jsonb_agg(jsonb_build_object('sido', x.sido, 'sigun', x.sigun, 'bids', x.bids, 'wins', x.wins,
                               'rl', coalesce((select jsonb_agg(jsonb_build_object('r', y.rl, 'n', y.n) order by y.n desc)
                                               from orl y where y.sido is not distinct from x.sido and y.sigun is not distinct from x.sigun and y.k <= 8), '[]'::jsonb))
                             order by x.bids desc)
                             from orr x), '[]'::jsonb),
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
  if r is null or coalesce((r->>'v')::int, 1) < 3 then
    r := rival_profile_live(p_bizno);
    insert into analysis_cache values (p_bizno, 'profile', '', r, now())
    on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
  end if;
  return r || jsonb_build_object('verified', true);
end $$;
revoke all on function public.rival_profile(bigint) from anon, public;
grant execute on function public.rival_profile(bigint) to authenticated;

-- 예약(rivals-cache)도 예전 판을 다시 계산하도록 — 079 와 같고 판 번호만 3으로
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
                       and at > now() - interval '3 days' and coalesce((result->>'v')::int, 1) >= 3) then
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


-- 4) 우리 회사 지역 — 최근 12개월 투찰, 기관 소재지 기준
create or replace function public.my_org_regions()
returns jsonb language plpgsql stable security definer set search_path = public
set statement_timeout = '15s' as $$
declare me bigint := my_verified_bizno();
begin
  if me is null then return jsonb_build_object('verified', false); end if;
  return (
    with b as (
      select coalesce(o.demand_org, o.org) as org, coalesce(o.winner_bizno = me, false) as won
      from bid_results r join openings o on o.id = r.opening_id
      where r.bizno = me and o.opened_at >= now() - interval '12 months' and o.opened_at <= now()
    ),
    ol as (select org, org_loc(org) as l from (select distinct org from b) t),
    g as (select l[1] as sido, l[2] as sigun, count(*) as bids, count(*) filter (where won) as wins from b left join ol using (org) group by 1, 2)
    select jsonb_build_object('verified', true, 'n', (select count(*) from b),
      'items', coalesce((select jsonb_agg(jsonb_build_object('sido', sido, 'sigun', sigun, 'bids', bids, 'wins', wins) order by bids desc) from g), '[]'::jsonb))
  );
end $$;
revoke all on function public.my_org_regions() from anon, public;
grant execute on function public.my_org_regions() to authenticated;

-- 확인 (시·군 이름표 158 · 함수 2 · 예시 분류)
select (select count(*) from public.ref_sigun) as sigun_names,
       (select count(*) from pg_proc where proname in ('org_loc', 'my_org_regions')) as functions,
       public.org_loc('경상남도교육청 경상남도김해교육지원청') as ex1,
       public.org_loc('국토교통부 부산지방국토관리청 김해국토관리사무소') as ex2,
       public.org_loc('부산광역시 해운대구') as ex3;

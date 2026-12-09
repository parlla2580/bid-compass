-- 083 수요기관 주소 (2026-12-09)
--  배경: 경쟁사 상세 '투찰 지역'은 기관 이름으로 지역을 추정(080 org_loc) → '한국과학기술정보연구원'처럼
--        이름에 지역이 없는 기관은 전부 '지역 미상' (더원아이티 106건 전부)
--  확인(12/9 시험 호출 probe-dminstt.mjs): 나라장터 사용자정보 서비스 getDminsttInfo02
--   · inqryDiv=1 등록일시 · 2 변경일시 구간 조회 (1년 이상 범위는 '입력범위값 초과', 2개월은 정상)
--   · 항목에 rgnCd(지역 코드 5자리) · rgnNm('경상남도 창원시 마산회원구 합성동') · adrs 가 있음 (시험 1,542건 모두 채워짐)
--   · 기관 코드만으로 조회하는 방식은 없음 → 등록일 기준으로 한 달씩 전체를 한 번 받고, 매시간 변경분을 받음
--  1) dminstt 표 (기관 코드·이름·지역) — 전화·팩스·사업자번호·담당자는 저장하지 않음
--  2) dminstt_backfill 진행 위치 (이번 달 → 1970-01 거꾸로, 수집기 실행당 최대 120개월)
--  3) org_loc: 수요기관 주소가 있으면 그것을 먼저, 없으면 예전 이름 추정(org_loc_name)
--     · 같은 이름이 여러 기관이면 시도까지 같을 때만 사용, 시도가 갈리면 이름 추정
--     · 경쟁사 상세 저장값은 082 에 따라 3일 안에 다시 계산되며 반영됨 (따로 지우지 않음)
--  여러 번 실행해도 안전

-- 1) 수요기관
create table if not exists public.dminstt (
  code        text primary key,            -- 수요기관 코드 (dminsttCd)
  name        text not null,               -- 수요기관명
  rgn_cd      text,                        -- 지역 코드 (시군구 5자리)
  rgn_nm      text,                        -- 지역명 ('대전광역시 유성구')
  adrs        text,                        -- 도로명 주소 (번지·상세 주소 제외)
  kind        text,                        -- 기관 유형 대분류
  deleted     boolean not null default false,
  changed_at  timestamptz,
  updated_at  timestamptz not null default now()
);
create index if not exists dminstt_name_idx on public.dminstt (name);
alter table public.dminstt enable row level security;
revoke all on public.dminstt from anon, authenticated;

-- 2) 전체 받기 진행 위치 (등록월 거꾸로)
create table if not exists public.dminstt_backfill (
  id          int primary key default 1 check (id = 1),
  next_month  date not null,               -- 다음에 받을 달 (1일)
  stop_month  date not null default '1970-01-01',
  fails       int not null default 0,
  updated_at  timestamptz not null default now()
);
insert into public.dminstt_backfill (id, next_month)
values (1, date_trunc('month', (now() at time zone 'Asia/Seoul'))::date)
on conflict (id) do nothing;
alter table public.dminstt_backfill enable row level security;
revoke all on public.dminstt_backfill from anon, authenticated;

-- 3) 이름 추정 (080 org_loc 본문 그대로, 이름만 바꿈)
create or replace function public.org_loc_name(p text)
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

-- 수요기관 주소 우선 → 없으면 이름 추정
create or replace function public.org_loc(p text)
returns text[] language plpgsql stable set search_path = public as $$
declare locs text[][]; n int; sds int;
begin
  if coalesce(p, '') = '' then return array[null, null]::text[]; end if;
  select array_agg(distinct array[l[1], coalesce(l[2], '')]), count(distinct array[l[1], coalesce(l[2], '')]), count(distinct l[1])
    into locs, n, sds
  from (select org_loc_name(d.rgn_nm) as l from dminstt d where d.name = p and d.rgn_nm is not null) t
  where l[1] is not null;
  if n = 1 then return array[locs[1][1], nullif(locs[1][2], '')]; end if;
  if n > 1 and sds = 1 then return array[locs[1][1], null]; end if;  -- 같은 이름이 같은 시도의 여러 시군 → 시도만
  return org_loc_name(p);
end $$;

revoke all on function public.org_loc_name(text) from anon, authenticated, public;
revoke all on function public.org_loc(text) from anon, authenticated, public;

-- 확인 (functions = 2, tables = 2, next_month = 이번 달 1일 · ex1 은 주소를 받기 전엔 {NULL,NULL}, 받은 뒤 {대전,유성구})
select (select count(*) from pg_proc where proname in ('org_loc', 'org_loc_name')) as functions,
       (select count(*) from pg_tables where schemaname = 'public' and tablename in ('dminstt', 'dminstt_backfill')) as tables,
       (select next_month from public.dminstt_backfill where id = 1) as next_month,
       public.org_loc('한국과학기술정보연구원') as ex1,
       public.org_loc('부산광역시 해운대구') as ex2;

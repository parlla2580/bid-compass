-- =========================================================
-- 067: 발주계획 (2026-11-29 사용자 결정 — 연간 영업 계획의 바탕)
--  · 조달청_나라장터 발주계획현황서비스(물품·용역·공사). 시험 호출로 항목 확인 (11/29)
--  · 담당 부서·담당자 이름·전화, 설계도서 열람 장소는 담지 않음 (영업 계획에 필요 없고 개인정보 성격)
--  · 수집: 매시 수집 때 새로 게시된 계획 + 과거분(게시일 기준 거꾸로, 2025-11-01 까지 — 2026·2027 계획)
--  · 화면은 아직 없음 — 먼저 테스트 회사로 우리 품목과 맞는 정도를 잰 뒤 만듦
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

create table if not exists public.order_plans (
  plan_no      text not null,          -- 발주계획 통합번호 (공고의 orderPlanUntyNo 와 같음)
  sno          int not null default 0, -- 발주계획 순번
  kind         text not null,          -- 물품 / 용역 / 공사
  order_year   int,                    -- 발주년도
  order_month  int,                    -- 발주 예정 월
  org          text,                   -- 발주기관
  org_code     text,
  top_org      text,                   -- 총괄기관
  org_kind     text,                   -- 소관구분 (지방자치단체 · 교육기관 …)
  procure      text,                   -- 조달방식 (자체조달 · 중앙조달 …)
  method       text,                   -- 계약방법 (일반경쟁 · 제한경쟁 · 수의계약 …)
  biz_name     text,                   -- 사업명
  amount       numeric,                -- 발주 합계 금액 (원)
  p_code       text,                   -- 물품분류번호 8자리
  p_dtl_code   text,                   -- 세부품명번호 10자리
  p_name       text,                   -- 세부품명
  qty          text,
  unit         text,
  usage        text,                   -- 용도
  biz_type     text,                   -- 업무유형 (신규 · 계속 …)
  cnstty       text,                   -- 공종구분 (공사·용역)
  region       text,                   -- 공사 지역
  notice_nos   text,                   -- 연결된 입찰공고 번호 목록 (원문 그대로)
  posted_at    timestamptz,            -- 게시일시
  changed_at   timestamptz,            -- 변경일시
  url          text,
  collected_at timestamptz not null default now(),
  primary key (plan_no, sno)
);
create index if not exists order_plans_p_code_idx on public.order_plans (p_code, order_year, order_month);
create index if not exists order_plans_when_idx   on public.order_plans (order_year, order_month);
create index if not exists order_plans_org_idx    on public.order_plans (org);
create index if not exists order_plans_posted_idx on public.order_plans (posted_at desc);

alter table public.order_plans enable row level security;
drop policy if exists "order plans read" on public.order_plans;
create policy "order plans read" on public.order_plans for select to authenticated using (true);  -- 공개 조달 정보, 회원만 조회
revoke all on public.order_plans from anon;
grant select on public.order_plans to authenticated;

-- 과거분 진행 위치 (게시일 기준 거꾸로)
create table if not exists public.order_plan_backfill (
  id int primary key default 1 check (id = 1),
  next_day date not null,
  stop_day date not null,
  fails int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.order_plan_backfill enable row level security;
revoke all on public.order_plan_backfill from anon, authenticated;
insert into public.order_plan_backfill (id, next_day, stop_day)
values (1, (now() at time zone 'Asia/Seoul')::date - 1, date '2025-11-01')
on conflict (id) do nothing;

-- 확인
select (select count(*) from public.order_plans) as "발주계획(처음엔 0)",
       b.next_day as "과거분 다음 날", b.stop_day as "여기까지"
from public.order_plan_backfill b where b.id = 1;

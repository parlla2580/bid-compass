-- =========================================================
-- 059: 디스크 I/O 줄이기 (2026-11-29, 058 점검 결과)
--  058 에서 확인한 것
--   · '분석 미리 계산'(analysis-cache)이 지난 24시간 24회 중 22회 실패 — 매번 정확히 120초에서 끊김
--     → 2분 제한에 걸려 계산한 것을 모두 되돌림. 디스크만 쓰고 결과는 남지 않는 상태가 매시 반복
--   · 057 의 '지금 한 번' 예약(jobid 16)도 같은 이유로 실패하며 하루 52회 반복 (058 에서 삭제함)
--   · 표 읽기 메모리 적중률 79% (권장 99% 근처) — DB 가 메모리보다 훨씬 커서 큰 표를 읽을 때마다 디스크
--  바꾸는 것
--   1) 분석 미리 계산: 제한 15분 · 한 번에 2개 회사만(가장 오래된 것부터) · 최근 14일 안에 로그인한 회사만
--      · 놓친 공고 갱신 2시간 → 6시간 · 시장·업계 비교는 그대로 20시간
--   2) 예약 주기: 매시 → 3시간마다 (37분)
--   3) 쿼리 통계 스냅숏 저장 — 내일 060 으로 '하루 동안' 무엇이 디스크를 썼는지 차이로 봄 (지금 숫자는 11/7 부터 누적)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

-- 1) 분석 미리 계산 — 끝까지 마치고(제한 15분), 조금씩(2개 회사), 쓰는 회사만
create or replace function public.refresh_analysis_cache()
returns int language plpgsql volatile security definer set search_path = public
set statement_timeout = '15min' as $$
declare b bigint; r jsonb; m text; n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_analysis_cache')) then return -1; end if; -- 앞 계산이 아직 도는 중
  for b in
    select x.b from (
      select distinct nullif(regexp_replace(v.bizno, '\D', '', 'g'), '')::bigint as b
      from company_verifications v join auth.users u on u.id = v.user_id
      where v.bizno is not null and u.last_sign_in_at > now() - interval '14 days'
    ) x
    where x.b is not null
    order by (select min(c.at) from analysis_cache c where c.bizno = x.b) nulls first
    limit 2
  loop
    perform set_config('app.as_bizno', b::text, true);
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'market' and arg = '3|' and at > now() - interval '20 hours') then
      r := my_market_live(3, null);
      insert into analysis_cache values (b, 'market', '3|', r, now()) on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      for m in select x->>'key' from jsonb_array_elements(coalesce(r->'markets', '[]'::jsonb)) x loop
        insert into analysis_cache values (b, 'market', '3|' || m, my_market_live(3, m), now())
        on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
      end loop;
      n := n + 1;
    end if;
    if not exists (select 1 from analysis_cache where bizno = b and kind = 'missed' and arg = '90|' and at > now() - interval '6 hours') then
      insert into analysis_cache values (b, 'missed', '90|', my_missed_live(90, null), now())
      on conflict (bizno, kind, arg) do update set result = excluded.result, at = now();
    end if;
    if not exists (select 1 from peer_cache where bizno = b and months = 12 and at > now() - interval '20 hours') then
      insert into peer_cache (bizno, months, result, at) values (b, 12, peers_for(b, 12), now())
      on conflict (bizno, months) do update set result = excluded.result, at = excluded.at;
    end if;
  end loop;
  perform set_config('app.as_bizno', '', true);
  return n;
end $$;
revoke all on function public.refresh_analysis_cache() from anon, authenticated, public;

-- 2) 매시 → 3시간마다 (같은 이름으로 다시 예약하면 바뀜)
select cron.schedule('analysis-cache', '37 */3 * * *', $job$select public.refresh_analysis_cache()$job$);

-- 3) 쿼리 통계 스냅숏 (관리용, 앱에서 못 읽음)
create table if not exists public.ops_io_snapshot (
  taken_at  timestamptz not null default now(),
  queryid   bigint,
  query     text,
  calls     bigint,
  blks_read bigint,
  temp_blks bigint,
  blks_written bigint
);
alter table public.ops_io_snapshot enable row level security;
revoke all on public.ops_io_snapshot from anon, authenticated;
insert into public.ops_io_snapshot (queryid, query, calls, blks_read, temp_blks, blks_written)
select s.queryid, left(s.query, 2000), s.calls, s.shared_blks_read, s.temp_blks_read + s.temp_blks_written, s.shared_blks_written + s.shared_blks_dirtied
from extensions.pg_stat_statements s
where not exists (select 1 from public.ops_io_snapshot o where o.taken_at > now() - interval '10 minutes');

-- 확인: 예약 · 계산 대상 회사 수 · 색인 · 디스크 많이 읽은 함수 이름 (058 에서 잘려 보이던 것)
select '예약' as "구분", jobname as "이름", schedule as "내용" from cron.job where jobname = 'analysis-cache'
union all
select '계산 대상 회사', '최근 14일 로그인 / 전체 확인', (
  select count(distinct v.bizno) filter (where u.last_sign_in_at > now() - interval '14 days') || ' / ' || count(distinct v.bizno)
  from public.company_verifications v join auth.users u on u.id = v.user_id)
union all
select '색인', 'contract_lines (code, contract_date)', case when to_regclass('public.contract_lines_code_date_idx') is null then '없음' else '있음' end
union all
select '스냅숏', '저장한 쿼리 수', count(*)::text from public.ops_io_snapshot
union all
select * from (
  select '디스크 많이 읽은 쿼리',
         coalesce(substring(s.query from '"public"\."([a-z_0-9]+)"\('), substring(s.query from 'public\.([a-z_0-9]+)\('), left(regexp_replace(s.query, '\s+', ' ', 'g'), 60)),
         s.calls || '회 · 읽기 ' || pg_size_pretty(s.shared_blks_read * 8192) || ' · 임시 ' || pg_size_pretty((s.temp_blks_read + s.temp_blks_written) * 8192)
  from extensions.pg_stat_statements s
  order by s.shared_blks_read + s.temp_blks_read + s.temp_blks_written desc limit 8
) t;

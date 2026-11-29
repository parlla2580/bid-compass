-- =========================================================
-- 066: 개찰 결과 — 우리가 참여하지 않은 개찰도 보기 (2026-11-29 사용자 지적)
--  · 011 에서 '우리 회사가 참여·낙찰한 개찰만'으로 막아 둠 (그때 화면은 '우리 입찰 분석'의 세부만 있었음)
--  · 경쟁사 동향(065)·발주기관 화면에서 남의 개찰을 누르면 '참여한 개찰만 볼 수 있어요'가 나오던 문제
--  · 개찰 결과(업체·순위·투찰률)는 나라장터에 공개된 정보 → 회사 확인 회원이면 열람
--  · 대량 수집 방지: 우리가 참여하지 않은 개찰은 회원당 하루 300건까지 (기존 호출 제한 rl_hit, 사용자 id 는 해시로만)
--  · 대표자명 등은 원래 담지 않음 (업체명·순위·투찰률·금액만)
-- 실행: Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run. 여러 번 실행해도 됩니다.
-- =========================================================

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
  -- 066: 우리가 참여하지 않은 개찰도 열람 (나라장터에 공개된 개찰 결과) — 대량 수집 방지로 회원당 하루 300건까지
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
      'winner_is_me', o.winner_bizno = me,
      'winner_amount', o.winner_amount, 'winner_rate', o.winner_rate,
      'details_fetched', o.details_fetched),
    'bidders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'rank', b.rank, 'rate', b.rate, 'amount', b.amount, 'note', b.note,
        'name', coalesce(c.name, '업체명 미상'), 'me', b.bizno = me, 'winner', b.bizno = o.winner_bizno) order by b.rank nulls last, b.rate)
      from bid_results b left join bid_companies c on c.bizno = b.bizno
      where b.opening_id = p_id), '[]'::jsonb)
  );
end $$;
revoke all on function public.my_opening_detail(int) from anon, public;
grant execute on function public.my_opening_detail(int) to authenticated;

-- 확인: 함수가 보이면 정상
select p.oid::regprocedure as "함수", p.provolatile as "v 면 정상" from pg_proc p join pg_namespace s on s.oid = p.pronamespace
where s.nspname = 'public' and p.proname = 'my_opening_detail';

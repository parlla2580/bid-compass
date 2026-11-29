import { getSupabase } from './supabase';
import type { Notice } from './data';
import type { Judgment } from './judge';

/*
 * 발주계획 (067 order_plans) — 연간 영업 계획용
 *  · 우리 품목 코드(8자리)와 발주계획의 물품분류번호로 맞춤 (용역·공사는 분류 코드가 없는 계획이 많아 아직 제외)
 *  · 진행 단계: 계획에 연결된 입찰공고 번호(notice_nos)가 있으면 '공고', 그 공고가 마감됐으면 '마감'
 */

export interface OrderPlan {
  plan_no: string; sno: number; kind: string; order_year: number | null; order_month: number | null;
  org: string | null; top_org: string | null; org_kind: string | null; method: string | null; procure: string | null;
  biz_name: string | null; amount: number | null; p_code: string | null; p_dtl_code: string | null; p_name: string | null;
  qty: string | null; unit: string | null; notice_nos: string | null; posted_at: string | null; url: string | null;
  /** 연결된 공고 (있으면) */
  notice?: { id: number; closes_at: string | null } | null;
}

const FIELDS = 'plan_no,sno,kind,order_year,order_month,org,top_org,org_kind,method,procure,biz_name,amount,p_code,p_dtl_code,p_name,qty,unit,notice_nos,posted_at,url';

/** 공고번호 목록 원문 → 공고번호들. 원문은 '공고번호+차수' 붙여 씀 (예: 'R26BK01761092000,R26BK01770872000' → R26BK01761092) — 11/29 확인 */
const noticeNos = (raw: string | null) => (raw ?? '').split(/[,\s]+/).map((t) => t.trim()).filter((t) => t.length >= 10)
  .map((t) => (/^[A-Z0-9]{13}\d{3}$/.test(t) ? t.slice(0, -3) : t.replace(/-\d{2,3}$/, '')));

const planMemo = new Map<string, { at: number; p: Promise<OrderPlan[] | null> }>();
/** 같은 품목·연도는 5분 동안 다시 받지 않음 (월간 일정·영업 대상·연간 계획 탭 이동) */
export function fetchPlans(codes: string[], years: number[]): Promise<OrderPlan[] | null> {
  const k = `${[...codes].sort().join(',')}|${years.join(',')}`;
  const hit = planMemo.get(k);
  if (hit && Date.now() - hit.at < 300e3) return hit.p;
  const p = fetchPlansLive(codes, years).then((r) => { if (r === null) planMemo.delete(k); return r; });
  planMemo.set(k, { at: Date.now(), p });
  return p;
}

async function fetchPlansLive(codes: string[], years: number[]): Promise<OrderPlan[] | null> {
  if (!codes.length) return [];
  const sb = getSupabase();
  // 서버는 한 번에 1,000행까지만 줌 → 1,000행씩 나눠 받음 (11/29: 1,407건 중 1,000건만 와서 11·12월이 비던 문제)
  const plans: OrderPlan[] = [];
  for (let off = 0; off < 10000; off += 1000) {
    const { data, error } = await sb.from('order_plans').select(FIELDS).in('p_code', codes).in('order_year', years)
      .order('order_month', { ascending: true }).order('plan_no', { ascending: true }).range(off, off + 999);
    if (error) return off ? plans : null; // 067 실행 전
    plans.push(...((data ?? []) as OrderPlan[]));
    if (!data || data.length < 1000) break;
  }

  // 연결된 공고 — 번호로 찾아 가장 최근 차수
  const nos = [...new Set(plans.flatMap((p) => noticeNos(p.notice_nos)))];
  const byNo = new Map<string, { id: number; closes_at: string | null }>();
  // 한꺼번에(병렬) — 순서대로 받으면 공고가 많은 회사는 10초 넘게 걸림 (11/29 측정 17초)
  const parts = await Promise.all(Array.from({ length: Math.ceil(nos.length / 150) }, (_, i) =>
    sb.from('notices').select('id,bid_no,closes_at').in('bid_no', nos.slice(i * 150, i * 150 + 150)).then((r) => r.data ?? [])));
  for (const n of parts.flat() as { id: number; bid_no: string; closes_at: string | null }[]) {
    const cur = byNo.get(n.bid_no);
    if (!cur || n.id > cur.id) byNo.set(n.bid_no, { id: n.id, closes_at: n.closes_at });
  }
  for (const p of plans) {
    const hit = noticeNos(p.notice_nos).map((x) => byNo.get(x)).find(Boolean);
    p.notice = hit ?? null;
  }
  return plans;
}

export type PlanStage = '계획' | '공고' | '마감';
export function planStage(p: OrderPlan): PlanStage {
  if (!p.notice) return '계획';
  return p.notice.closes_at && Date.parse(p.notice.closes_at) < Date.now() ? '마감' : '공고';
}

export const isCompetitive = (m: string | null) => !!m && /경쟁/.test(m);
export const isSuui = (m: string | null) => !!m && /수의/.test(m);

/** 연월 키 (2026년 12월 → 202612) · 더하기 */
export const ymKey = (y: number, m: number) => y * 100 + m;
export const addMonth = (k: number, n: number) => { const t = Math.floor(k / 100) * 12 + (k % 100) - 1 + n; return ymKey(Math.floor(t / 12), (t % 12) + 1); };

/** 월별 준비 항목 — 규칙 기반 (일반 절차 기준, 공고마다 다름). byYm: 연월 키 → 그 달 계획 */
export interface PrepItem { key: string; label: string; n: number; href?: string }
export function prepItems(byYm: Map<number, OrderPlan[]>, k: number): PrepItem[] {
  const at = (x: number) => byYm.get(x) ?? [];
  const next2 = at(addMonth(k, 2)), next1 = at(addMonth(k, 1)), now = at(k);
  const out: PrepItem[] = [];
  if (next2.length) out.push({ key: 'prespec', label: '사전규격 확인', n: next2.length, href: '/bids?tab=soon' });
  const comp1 = next1.filter((p) => isCompetitive(p.method));
  if (comp1.length) out.push({ key: 'qualify', label: '참가자격 등록 확인', n: comp1.length });
  const big1 = comp1.filter((p) => (p.amount ?? 0) >= 1e8);
  if (big1.length) out.push({ key: 'credit', label: '신용등급 유효기간 확인', n: big1.length });
  const lim1 = next1.filter((p) => /제한/.test(p.method ?? ''));
  if (lim1.length) out.push({ key: 'record', label: '실적증명 준비', n: lim1.length });
  const sui = now.filter((p) => isSuui(p.method));
  if (sui.length) out.push({ key: 'contact', label: '발주기관 연락', n: sui.length });
  return out;
}

/** 발주계획 → 적합도 계산용 공고 모양 (2026-11-29) — 사업명·세부품명·예산만 있고 지역·면허 제한 정보는 없음 → 판정은 '참여 가능'으로 둠 */
export function planAsNotice(p: OrderPlan): Notice {
  return {
    id: -1, type: (p.kind as Notice['type']) ?? '물품', title: p.biz_name ?? p.p_name ?? '', org: p.org ?? '', demandOrg: null,
    estPrice: p.amount ? Math.round(Number(p.amount) / 1.1) : 0, d: 14, regionLimit: null, licenseLimits: null,
    products: p.p_dtl_code || p.p_code ? [{ code: p.p_dtl_code ?? p.p_code ?? '', name: p.p_name ?? '' }] : [],
    productName: p.p_name ?? null,
  } as unknown as Notice;
}
export const PLAN_JUDGMENT: Judgment = { status: 'eligible', reasons: [] };

/** 연도·유형별 전체 발주계획 건수·금액 (069, 1시간 저장). 실행 전이면 null */
export interface PlanTotal { kind: string; n: number; amount: number; at: string }
export async function fetchPlanTotals(year: number): Promise<PlanTotal[] | null> {
  const r = await getSupabase().rpc('plan_totals', { p_year: year });
  if (r.error) return null;
  return ((r.data ?? []) as PlanTotal[]).map((x) => ({ ...x, n: Number(x.n), amount: Number(x.amount) }));
}

/** 유효 기준 — 적합도 60% 이상 (2026-11-29 사용자 결정) + 우리 투찰 금액대 안
 *  적합도만으로는 99%가 유효로 나옴(계획은 세부품명 코드가 정확해 적합도가 높음). 5억 원 넘는 계획 7%가 금액의 64%(서버가 일부인 시스템 사업) → 금액대로 거름 */
export const VALID_FIT = 60;
export function inBand(p: OrderPlan, band: [number, number] | null): boolean {
  if (!band) return true;
  const est = Number(p.amount ?? 0) / 1.1; // 계획 금액은 부가세 포함 → 추정가격으로
  return est > 0 && est >= band[0] * 0.5 && est <= band[1] * 1.5; // 금액대 양 끝에 여유
}

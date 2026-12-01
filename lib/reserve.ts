import type { BidType } from './data';
import { getSupabase } from './supabase';

/* =========================================================
 * 사정률 분포 (F4-1 확장 · F7-6/F7-10)
 * 사정률 = 예정가격 ÷ 기초금액 × 100
 * 예정가격은 복수예비가격(보통 15개) 중 많이 추첨된 4개의 평균이라 100% 근처에 몰린다.
 * 이번 공고의 사정률은 추첨으로 정해지므로 '예측'이 아니라 '과거 분포' 참고 정보로만 쓴다.
 * ========================================================= */

export interface SajeongPoint { rate: number; sameOrg: boolean }
export interface SajeongDist {
  points: SajeongPoint[];
  sorted: number[];   // 전체 사정률 오름차순
}

const PAGE = 1000;
const PAGES = 5;

export async function fetchSajeongDist(type: BidType, org?: string | null, demandOrg?: string | null): Promise<SajeongDist> {
  const sb = getSupabase();
  const since = new Date(Date.now() - 3 * 365 * 86400e3).toISOString();
  const pages = await Promise.all(
    Array.from({ length: PAGES }, (_, i) =>
      sb.from('openings').select('planned_price, base_amount, org, demand_org')
        .eq('bid_type', type).not('planned_price', 'is', null).gt('base_amount', 0).gte('opened_at', since)
        .order('opened_at', { ascending: false }).range(i * PAGE, i * PAGE + PAGE - 1)),
  );
  const err = pages.find((p) => p.error)?.error;
  if (err) throw err;
  const central = !!org && /조달청/.test(org);
  const points: SajeongPoint[] = [];
  for (const p of pages) {
    for (const r of p.data ?? []) {
      const rate = (Number(r.planned_price) / Number(r.base_amount)) * 100;
      if (!(rate > 90 && rate < 110)) continue; // 단가·분할 등 비교가 안 되는 값 제외
      const sameOrg = (!!org && !central && r.org === org) || (!!demandOrg && r.demand_org === demandOrg);
      points.push({ rate, sameOrg });
    }
  }
  return { points, sorted: points.map((p) => p.rate).sort((a, b) => a - b) };
}

/** 사정률 s 이하로 정해진 비율 (= 이 사정률로 썼을 때 하한 이상이었을 비율) */
export function cdf(sorted: number[], s: number): number {
  if (!sorted.length) return 0;
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] <= s) lo = m + 1; else hi = m; }
  return lo / sorted.length;
}

export const quantile = (sorted: number[], q: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))] : 100;

/* ---------- 되돌려보기: 과거 개찰에 이 사정률로 썼다면 (Supabase 함수, 006) ---------- */
/** luck: 아무 데나 썼을 때 기대 1순위 수 (027 이후) */
export interface Backtest { n: number; below: number; first: number; top3: number; luck?: number }
export interface BacktestCurve { n: number; luck: number; points: { s: number; first: number; top3: number; below: number }[] }

/** 사정률별 1순위·3위 안·하한 미달 (027) — 실행 전이면 null */
export async function fetchBacktestCurve(type: BidType, floor: number, from = 98, to = 102, step = 0.25): Promise<BacktestCurve | null> {
  const { data, error } = await getSupabase().rpc('bid_backtest_curve', { p_type: type, p_floor: floor, p_from: from, p_to: to, p_step: step });
  if (error) return null;
  return data as BacktestCurve;
}

export async function fetchBacktest(type: BidType, sajeong: number, floor: number): Promise<Backtest | null> {
  const { data, error } = await getSupabase().rpc('bid_backtest', { p_type: type, p_sajeong: sajeong, p_floor: floor, p_limit: 1000 });
  if (error) return null; // 006 실행 전이거나 오류 — 화면에서 숨김
  return data as Backtest;
}

/* ---------- 경쟁 규모 (072 bid_competition) — 투찰 금액 계산 A·D (2026-12-01) ---------- */
export interface PartStat { n: number; p25: number | null; p50: number | null; p75: number | null; win: number | null }
export interface Competition { org: PartStat; band: PartStat; type: PartStat; org_sajeong: number[] }

const compCache = new Map<string, Promise<Competition | null>>();
/** 기관 = 수요기관 우선 (화면 전체와 같은 기준). 072 실행 전이면 null */
export function fetchCompetition(type: BidType, org: string | null, base: number | null): Promise<Competition | null> {
  const k = `${type}|${org ?? ''}|${base ?? ''}`;
  if (!compCache.has(k)) {
    compCache.set(k, Promise.resolve(getSupabase().rpc('bid_competition', { p_type: type, p_org: org, p_base: base && base > 0 ? base : null }))
      .then(({ data, error }) => (error ? null : (data as Competition)))
      .catch(() => null));
  }
  return compCache.get(k)!;
}

/** 기관 사정률 경향 검정 — 기관 평균이 전체 분포 평균과 다른지 (z, 유의수준 1%) */
export function orgTrend(orgRates: number[], all: number[]): { n: number; mean: number; z: number; sig: boolean } | null {
  const n = orgRates.length;
  if (n < 5 || all.length < 100) return null;
  const mu = all.reduce((a, b) => a + b, 0) / all.length;
  const sd = Math.sqrt(all.reduce((a, b) => a + (b - mu) ** 2, 0) / all.length);
  const mean = orgRates.reduce((a, b) => a + b, 0) / n;
  const z = (mean - mu) / (sd / Math.sqrt(n));
  return { n, mean, z, sig: Math.abs(z) >= 2.58 };
}

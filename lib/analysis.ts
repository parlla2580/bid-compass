import type { Notice } from './data';
import { GENERIC, words } from './notices';
import { idf, type Stats } from './stats';
import { getSupabase } from './supabase';

/* =========================================================
 * F7 입찰 분석 — 회사 확인을 마친 회원 본인의 개찰 이력 (Supabase 함수)
 * ========================================================= */

export interface NearMiss {
  id: number;
  title: string;
  org: string | null;
  opened_at: string;
  rank: number;
  rate: number;
  first_rate: number;
  gap: number;
  participants: number | null;
}

export interface BidReport {
  verified: boolean;
  years?: number;
  total?: number;
  won?: number;
  below_floor?: number;
  avg_rate?: number | null;
  avg_participants?: number | null;
  near_misses?: NearMiss[];
  below_floor_list?: { id: number; title: string; org: string | null; opened_at: string; rate: number }[];
  by_type?: Record<string, { total: number; won: number }>;
  top_orgs?: { org: string; total: number; won: number }[];
  /** 투찰 순위까지 받은 건수 (나머지는 낙찰 결과만) */
  detailed?: number;
  /** 투찰 순위를 받은 개찰 중 낙찰 수 (012) */
  won_detailed?: number;
  /** 낙찰자 결정 전 건수 (017) */
  pending?: number;
  /** 050: 개찰 60일 지났는데 낙찰자·우리 순위 정보 없음 (결과 없음) */
  unknown?: number;
  /** 038: 1곳 참가(수의·견적·단가계약) 투찰 건수와 그중 낙찰 — 위 값들에서는 빠져 있음 */
  single?: number;
  single_won?: number;
}

export async function fetchMyReport(years = 3): Promise<BidReport> {
  const { data, error } = await getSupabase().rpc('my_bid_report', { p_years: years });
  if (error) throw error;
  return (data ?? { verified: false }) as BidReport;
}

export interface HistoryItem {
  title: string;
  org: string | null;
  demand_org: string | null;
  bid_type: string;
  opened_at: string;
  amount: number | null;
  won: boolean;
  rank: number | null;
}

export async function fetchMyHistory(): Promise<HistoryItem[]> {
  const { data, error } = await getSupabase().rpc('my_bid_history', { p_years: 3, p_limit: 300 });
  if (error) throw error;
  return (data ?? []) as HistoryItem[];
}

/* ---------- F7-4 이력 기반 유사도 (v2, 2026-11-12) ----------
 * 공고명 낱말의 TF-IDF 코사인 유사도 — 드문 낱말이 겹칠수록 높게 (입찰 일반어 제외, 정보량 낮은 낱말은 경사로 감쇠)
 *   + 같은 기관이면 남은 거리의 30%를 더 가깝게, 다른 사업유형이면 ×0.8, 비슷한 금액대(±2배)면 남은 거리의 10%
 *   + 낙찰 이력 ×1.3, 최근 1년 ×1.2 (상한 1)
 * H = 가장 비슷한 1건 + 둘째 건은 남은 거리의 25% (0~1). 같은 기관 가산은 내용 유사도 0.15 이상일 때만
 */
export interface Similarity {
  /** 0~1 */
  score: number;
  /** 가장 비슷한 과거 공고 */
  best: HistoryItem | null;
}

export function prepareHistory(items: HistoryItem[]) {
  const now = Date.now();
  return items.map((h) => ({
    h,
    w: words(h.title),
    weight: (h.won ? 1.3 : 1) * (now - new Date(h.opened_at).getTime() < 365 * 86400e3 ? 1.2 : 1),
  }));
}

export function similarity(n: Notice, hist: ReturnType<typeof prepareHistory>, stats: Stats | null = null): Similarity {
  if (!hist.length) return { score: 0, best: null };
  const target = words(`${n.title} ${n.productName ?? ''}`);
  // 낱말 가중치 = idf² × 정보량 경사(idf 3.5 이하 0 → 5.5 이상 1). 입찰 일반어는 0
  const weightOf = (w: string) => {
    if (GENERIC.test(w)) return 0;
    const v = idf(stats, w);
    return stats ? v * v * Math.max(0, Math.min(1, (v - 3.5) / 2)) : 1;
  };
  const norm = (ws: Set<string>) => Math.sqrt([...ws].reduce((x, w) => x + weightOf(w), 0));
  const tNorm = norm(target);
  if (!tNorm) return { score: 0, best: null };
  const top: { s: number; h: HistoryItem }[] = [];
  for (const { h, w, weight } of hist) {
    let dot = 0;
    for (const x of w) if (target.has(x)) dot += weightOf(x);
    if (!dot) continue;
    let s = dot / (tNorm * norm(w));
    // 같은 기관 가산은 내용도 어느 정도 겹칠 때만 (기관만 같고 내용이 다른 공고가 높게 나오던 문제)
    if (s >= 0.15 && h.org && (h.org === n.org || (!!n.demandOrg && h.demand_org === n.demandOrg))) s += 0.3 * (1 - s);
    if (h.bid_type !== n.type) s *= 0.8;
    if (h.amount && n.estPrice && Math.abs(Math.log10(h.amount / n.estPrice)) < 0.3) s += 0.1 * (1 - s);
    top.push({ s: Math.min(1, s * weight), h });
  }
  if (!top.length) return { score: 0, best: null };
  top.sort((a, b) => b.s - a.s);
  // 가장 비슷한 1건 + 둘째는 남은 거리의 25%만 (이력이 많은 회사에서 점수가 부풀던 문제)
  const score = top[0].s + (1 - top[0].s) * 0.25 * (top[1]?.s ?? 0);
  return { score, best: top[0].h };
}

/* ---------- 우리 시장 (010) ---------- */
export interface MarketCompetitor { bizno: number; name: string; shared: number; their_total: number; sim: number; wins: number; win_amount: number; last_met?: string }
export interface MarketSeg { key: string; name: string; type: string; openings: number }

export interface MyMarket {
  verified: boolean;
  years?: number;
  /** 시장 나누기 (023) — 우리 투찰을 품목·분류·면허로 나눈 목록 */
  markets?: MarketSeg[];
  market_key?: string | null;
  my_openings?: number;
  competitors?: MarketCompetitor[];
  market?: { openings_with_winner: number; total_amount: number; mine: number; leaders: { name: string; amount: number; wins: number; me: boolean }[] };
  /** wins = 그 기관에서 경쟁사가 낙찰한 수 (061 부터) */
  other_markets?: { org: string; type: string; firms: number; openings: number; wins?: number }[];
  newcomers?: { name: string; shared: number; first_seen: string }[];
}

export async function fetchMyMarket(years = 3, market: string | null = null): Promise<MyMarket | null> {
  const sb = getSupabase();
  // 023: 시장 나누기 — 실행 전이면 예전 함수(전체 시장)로
  const r = await sb.rpc('my_market', { p_years: years, p_market: market });
  if (!r.error) return r.data as MyMarket;
  if (market) return null;
  const old = await sb.rpc('my_market', { p_years: years });
  if (old.error) return null; // 010 실행 전이면 숨김
  return old.data as MyMarket;
}

/* ---------- 입찰 이력 목록과 개찰 1건 요약 (011) ---------- */
export interface MyBidItem {
  id: number; title: string; org: string | null; type: string; opened_at: string; participants: number | null;
  rank: number | null; rate: number | null; amount: number | null; note: number | null; won: boolean; winner: string | null;
  /** 최종낙찰자 결정 여부 (017). 없으면 화면에서 추정 */
  decided?: boolean;
}

export type BidOutcome = 'won' | 'below' | 'pending' | 'lost' | 'unknown';

/** 투찰 결과 분류 — 낙찰 / 하한 미달 / 결정 전(적격심사·PQ 중) / 탈락 / 결과 없음(오래도록 낙찰자 없음: 유찰 등) */
export function bidOutcome(i: MyBidItem, now = Date.now()): BidOutcome {
  if (i.won) return 'won';
  if (i.note === 1) return 'below';
  const decided = i.decided ?? !!i.winner; // 017 실행 전: 낙찰자 이름이 있으면 결정된 것으로
  if (decided) return 'lost';
  const old = now - new Date(i.opened_at).getTime() > 60 * 86400e3;
  // 050: 개찰 60일 지났고 우리 순위가 2위 이하면 탈락이 확실 — 순위도 낙찰자도 없을 때만 '결과 없음'
  if (old && (i.rank ?? 0) >= 2) return 'lost';
  return old ? 'unknown' : 'pending';
}

export const outcomeLabel = (i: MyBidItem, o = bidOutcome(i)) =>
  o === 'won' ? '낙찰' : o === 'below' ? '하한 미달' : o === 'pending' ? (i.rank === 1 ? '1위 · 심사 중' : i.rank ? `${i.rank}위 · 결정 전` : '결정 전')
    : o === 'unknown' ? '결과 없음' : i.rank ? `${i.rank}위` : '탈락';

/** 같은 화면의 여러 카드가 동시에 부르면 한 번만 조회 (2026-11-22 전체 테스트: 입찰 분석 첫 화면에서 5번 호출) — 30초 · 로그인 사용자별 */
let listCache: { key: string; at: number; p: Promise<MyBidItem[] | null> } | null = null;
export async function fetchMyBidList(): Promise<MyBidItem[] | null> {
  const sb = getSupabase();
  const key = (await sb.auth.getSession()).data.session?.user.id ?? '';
  if (listCache && listCache.key === key && Date.now() - listCache.at < 30_000) return listCache.p;
  const p = (async () => {
    const { data, error } = await sb.rpc('my_bid_list', { p_years: 3, p_limit: 500 });
    if (error || !data?.verified) return null;
    return data.items as MyBidItem[];
  })();
  listCache = { key, at: Date.now(), p };
  p.then((r) => { if (r === null && listCache?.p === p) listCache = null; }, () => { if (listCache?.p === p) listCache = null; });
  return p;
}

/* ---------- 연도별 투찰 (075, 2026-12-06 입찰 성과 연도 탭) ---------- */
export interface YearBidItem extends MyBidItem {
  /** 075 이후: 기초금액 · 같은 개찰 1순위 투찰률 · 최종 낙찰 투찰률·금액 */
  base?: number | null; first_rate?: number | null; win_rate?: number | null; win_amount?: number | null;
}
export interface YearBids { year: number; items: YearBidItem[]; dataFrom: string | null; /** 075 칸(기초금액·1순위)이 있는지 */ full: boolean }
/** 한국시간 기준 연도 */
export const kstYear = (d: Date | string | number = Date.now()) => new Date(new Date(d).getTime() + 9 * 3600e3).getUTCFullYear();
export const kstMonth = (d: Date | string | number) => new Date(new Date(d).getTime() + 9 * 3600e3).getUTCMonth() + 1;
const yearCache = new Map<string, { at: number; p: Promise<YearBids | null> }>();
export async function fetchMyBidYear(year: number): Promise<YearBids | null> {
  const sb = getSupabase();
  const key = `${(await sb.auth.getSession()).data.session?.user.id ?? ''}|${year}`;
  const hit = yearCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.p;
  const p = (async (): Promise<YearBids | null> => {
    const r = await sb.rpc('my_bid_year', { p_year: year });
    if (!r.error) {
      if (!r.data?.verified) return null;
      return { year, items: (r.data.items ?? []) as YearBidItem[], dataFrom: r.data.data_from ?? null, full: true };
    }
    // 075 실행 전: 예전 목록(그 해까지 덮는 기간)에서 연도만 걸러 씀 — 기초금액·1순위 칸 없음
    const years = Math.max(1, kstYear() - year + 1);
    const old = await sb.rpc('my_bid_list', { p_years: years, p_limit: 5000 });
    if (old.error || !old.data?.verified) return null;
    const items = ((old.data.items ?? []) as YearBidItem[]).filter((i) => kstYear(i.opened_at) === year);
    return { year, items, dataFrom: null, full: false };
  })();
  yearCache.set(key, { at: Date.now(), p });
  p.catch(() => yearCache.delete(key));
  return p;
}

export interface OpeningBidder { rank: number | null; rate: number | null; amount: number | null; note: number | null; name: string; me: boolean; winner: boolean; /** 081 */ bizno?: number }
export interface OpeningDetail {
  verified: boolean;
  found?: boolean;
  /** 066: 우리가 참여(또는 낙찰)한 개찰인지 · 하루 열람 한도 초과 */
  mine?: boolean;
  limited?: boolean;
  opening?: {
    id: number; bid_no: string; bid_ord: string; title: string; org: string | null; demand_org: string | null; type: string;
    opened_at: string; participants: number | null; base_amount: number | null; planned_price: number | null;
    sajeong: number | null; floor_rate: number | null; winner: string | null; winner_is_me: boolean; /** 081 */ winner_bizno?: number | null;
    winner_amount: number | null; winner_rate: number | null; details_fetched: boolean;
  };
  bidders?: OpeningBidder[];
}

export async function fetchOpeningDetail(id: number): Promise<OpeningDetail | null> {
  const { data, error } = await getSupabase().rpc('my_opening_detail', { p_id: id });
  if (error) return null;
  return data as OpeningDetail;
}

/* ---------- 시장 분석 개편 (030) ---------- */
export interface Missed {
  days: number; total: number; joined: number; missed: number;
  missed_avg_participants: number | null; joined_avg_participants: number | null;
  missed_orgs: { org: string; n: number; avg_participants: number | null }[];
  recent: { opening_id: number; title: string; org: string; opened_at: string; participants: number | null; winner: string | null; winner_bizno?: number | null }[];
  /** 079: 미참여 공고를 낙찰한 업체 (없으면 079 전 저장값) */
  winners?: { bizno: number; name: string | null; n: number }[];
  /** 090: 3 이상이면 total·missed·목록·진행 공고가 모두 '참가 가능' 기준 (그 전 저장값은 시장 전체 기준) */
  v?: number;
  /** 090: 시장 전체 개찰 · 지역·업종상 참가 불가 · 확인 필요(정보 부족·지명경쟁) */
  market_total?: number; cannot?: number; unsure?: number;
  /** 090: 미참여 기관 수 전체 (missed_orgs 는 상위 20곳) */
  missed_org_n?: number;
  /** 090: 진행 공고 중 시장 전체 */
  open_market?: number;
  open_now: number;
  open_list: { id: number; title: string; org: string; closes_at: string }[];
}

/** 우리 시장인데 안 들어간 공고 + 지금 열린 우리 시장 공고 (030). 실행 전이면 null */
export async function fetchMissed(market: string | null = null, days = 90): Promise<Missed | null> {
  const r = await getSupabase().rpc('my_missed', { p_days: days, p_market: market });
  if (r.error || !r.data?.verified) return null;
  return { missed_orgs: [], recent: [], open_list: [], open_now: 0, joined: 0, missed: 0, total: 0, days, missed_avg_participants: null, joined_avg_participants: null, ...r.data } as Missed;
}

/* ---------- 경쟁사 (074, 2026-12-06) — 주요 경쟁사 12개월 통계 · 회사 상세 · 신규 진입 업체 · 최근 30일 변화 ---------- */
export interface RivalStats {
  bids: number; wins: number; amount: number;
  /** 최근 6개월 · 그 전 6개월 투찰 */
  bids6: number; prev6: number;
  /** 최근 30일 전까지 11개월 낙찰 (낙찰 증가 판단) */
  wins_prior: number; last: string | null;
}
export interface BoardRival { bizno: number; name: string; shared: number; stats: RivalStats | null; bids30: number; wins30: number; /** 081 관심 경쟁사 */ fav?: boolean; /** 관심 경쟁사이면서 주요 경쟁사 */ auto?: boolean }
export interface RivalOrgEvent { bizno: number; org: string; bids: number; wins: number; last: string }
export interface RivalBoard {
  verified: boolean; ready?: boolean; stats_at?: string | null;
  rivals?: BoardRival[];
  new_orgs?: RivalOrgEvent[];
  saved_wins?: RivalOrgEvent[];
  /** 081 관심 경쟁사 (등록 순) · 최근 30일 낙찰 */
  favs?: BoardRival[];
  fav_wins?: RivalOrgEvent[];
}
/** 실행 전(074)·회사 확인 전·시장 분석 전이면 null */
export async function fetchRivalBoard(): Promise<RivalBoard | null> {
  const r = await getSupabase().rpc('rival_board');
  if (r.error || !r.data?.verified || !r.data?.ready) return null;
  return r.data as RivalBoard;
}

export interface ProfileMarket { key: string; name: string | null; type: string; bids: number; wins: number; first?: string }
export interface RivalProfile {
  bizno: number; name: string | null; at: string;
  bids: number; wins: number; amount: number;
  markets: ProfileMarket[];
  new_markets: ProfileMarket[];
  new_orgs: { org: string; bids: number; wins: number; first: string }[];
  top_orgs: { org: string; wins: number; amount: number }[];
  sui: { org: string; n: number; amount: number; last: string }[];
  sui_n: number; sui_amount: number;
  /** 079(v=2) 추가 — 없으면 예전 저장값 */
  v?: number;
  months?: { ym: string; bids: number; wins: number; amount: number }[];
  /** 079~v3: 최근 300건 내역 (086 v4부터 저장 안 함 → fetchRivalMonth) */
  list?: RivalBid[];
  /** 086(v=4): 12개월 전체 기준 투찰 상위 기관 10곳 */
  bid_orgs?: { org: string; bids: number; wins: number }[];
  regions?: { sido: string; bids: number; wins: number }[];
  /** 기초금액대 1: 5천만 미만 · 2: 5천만~1억 · 3: 1억~3억 · 4: 3억~10억 · 5: 10억 이상 */
  bands?: { band: number; bids: number; wins: number }[];
  /** 080(v=3): 발주 기관 소재지(기관 이름으로 추정)별 투찰·낙찰 + 공고 지역 제한 묶음(rl) */
  org_regions?: OrgRegion[];
}
export interface RivalBid { id: number; title: string; org: string | null; at: string; type: string; won: boolean; amt: number | null; rank: number | null; note: number | null; parts: number | null }
const months = new Map<string, Promise<RivalBid[] | null>>();
/** 그 회사의 한 달 투찰 내역 (086). 실행 전이거나 실패하면 null → 화면은 저장값(list)으로 대체 */
export function fetchRivalMonth(bizno: number, ym: string): Promise<RivalBid[] | null> {
  const k = `${bizno}|${ym}`;
  if (!months.has(k)) {
    months.set(k, (async () => {
      const r = await getSupabase().rpc('rival_month_bids', { p_bizno: bizno, p_ym: ym });
      if (r.error || !Array.isArray(r.data)) { months.delete(k); return null; }
      return r.data as RivalBid[];
    })());
  }
  return months.get(k)!;
}
export interface OrgRegion { sido: string | null; sigun: string | null; bids: number; wins: number; rl?: { r: string[] | null; n: number }[] }
let myRegions: Promise<{ n: number; items: OrgRegion[] } | null> | null = null;
/** 우리 회사 최근 12개월 투찰 — 기관 소재지별 (080). 실행 전이면 null */
export function fetchMyOrgRegions() {
  if (!myRegions) {
    myRegions = (async () => {
      const r = await getSupabase().rpc('my_org_regions');
      if (r.error || !r.data?.verified) { myRegions = null; return null; }
      return { n: r.data.n ?? 0, items: r.data.items ?? [] };
    })();
  }
  return myRegions;
}
export interface RivalShared { n: number; items: { id: number; title: string; org: string | null; at: string; parts: number | null; winner: string | null }[] }
/** 우리와 같은 공고에 투찰한 최근 12개월 (079). 실행 전이면 null */
const shareds = new Map<number, Promise<RivalShared | null>>();
export function fetchRivalShared(bizno: number): Promise<RivalShared | null> {
  if (!shareds.has(bizno)) {
    shareds.set(bizno, (async () => {
      const r = await getSupabase().rpc('rival_shared', { p_bizno: bizno });
      if (r.error || !r.data?.verified) { shareds.delete(bizno); return null; }
      return { n: r.data.n ?? 0, items: r.data.items ?? [] };
    })());
  }
  return shareds.get(bizno)!;
}
const profiles = new Map<number, Promise<RivalProfile | 'timeout' | null>>();
/** 'timeout' = 투찰이 아주 많은 회사라 계산 시간(20초) 초과 (1건당 약 4ms, 12/8 측정) */
export function fetchRivalProfile(bizno: number): Promise<RivalProfile | 'timeout' | null> {
  if (!profiles.has(bizno)) {
    profiles.set(bizno, (async () => {
      const r = await getSupabase().rpc('rival_profile', { p_bizno: bizno });
      if (r.error?.code === '57014') { profiles.delete(bizno); return 'timeout'; }
      if (r.error || !r.data?.verified) { profiles.delete(bizno); return null; }
      return r.data as RivalProfile;
    })());
  }
  return profiles.get(bizno)!;
}
/** 회사 상세 주소 — 다른 화면에서 들어오면 back=1 (상세의 ← 가 온 화면으로 돌아감) */
export const rivalHref = (bizno: number) => `/analysis?tab=market&view=rivals&rival=${bizno}&back=1`;

export interface Newcomers {
  at: string; openings: number; firms: number; new: number;
  items: { bizno: number; name: string; first: string; bids: number; wins: number }[];
}
/** 미리 계산 전이면 ready=false → undefined 대신 'pending' */
export async function fetchNewcomers(): Promise<Newcomers | 'pending' | null> {
  const r = await getSupabase().rpc('market_newcomers');
  if (r.error || !r.data?.verified) return null;
  if (!r.data.ready) return 'pending';
  return r.data as Newcomers;
}

/* ---------- 투찰률 비교 · 우리 시장 월별 추세 (068) ---------- */
export interface RateGroup { type: string; n: number; n_win: number; mine: [number, number, number]; win: [number, number, number] | null }
/** 경쟁 입찰에서 우리 투찰률 vs 낙찰자 투찰률 [주요 구간 아래, 평균(가운데 값), 주요 구간 위]. 068 실행 전·회사 확인 전이면 null */
export async function fetchRateCompare(years = 3): Promise<RateGroup[] | null> {
  const r = await getSupabase().rpc('my_rate_compare', { p_years: years });
  if (r.error || !r.data?.verified) return null;
  return (r.data.groups ?? []) as RateGroup[];
}
/** 우리 시장 최근 12개월 공고 수 (시장 분석과 같은 시장 키). 집계 전이면 ready=false */
/** 079: 공고 금액(추정가격 합) · 개찰 수 · 참가 업체 합 (실행 전이면 없음) · 24개월 */
export interface TrendMonth { ym: string; n: number; amount?: number; opened?: number; part_sum?: number }
export async function fetchMarketTrend(market: string | null = null): Promise<{ ready: boolean; months: TrendMonth[] } | null> {
  const r = await getSupabase().rpc('my_market_trend', { p_market: market });
  if (r.error || !r.data?.verified) return null;
  return { ready: !!r.data.ready, months: r.data.months ?? [] };
}

/* ---------- 익명 업계 비교 (033) ---------- */
export interface Peers {
  verified: boolean; months: number; n: number; enough: boolean;
  me: { bids: number; settled: number; won: number; rate: number | null } | null;
  rate: { p25: number; p50: number; p75: number } | null;
  bids: { p25: number; p50: number; p75: number } | null;
  /** 우리보다 낙찰률이 낮은 경쟁사 비율 (0~1) */
  below: number | null;
  bids_below: number | null;
}

/** 033 실행 전이거나 회사 확인 전이면 null */
export async function fetchPeers(months = 12): Promise<Peers | null> {
  const r = await getSupabase().rpc('my_peers', { p_months: months });
  if (r.error || !r.data?.verified) return null;
  return r.data as Peers;
}

/* ---------- 발주기관 카드 (034) ---------- */
export interface OrgProfile {
  org: string; notices: number; openings: number; decided: number;
  /** 035: 통계에서 뺀 참가 1곳 이하 개찰(단가계약 등). 034만 실행했으면 없음 */
  single?: number;
  d_from: string | null; d_to: string | null;
  months: { ym: string; n: number }[];
  by_type: Record<string, { n: number; participants: number | null }>;
  sajeong: { n: number; p25: number; p50: number; p75: number } | null;
  win_rate: { n: number; p25: number; p50: number; p75: number } | null;
  winners: { name: string; wins: number }[];
}

/** 034 실행 전이면 null · 같은 기관은 5분 동안 다시 부르지 않음 (공고 상세 요약 카드 → 발주기관 화면) */
const orgCache = new Map<string, { at: number; p: Promise<OrgProfile | null> }>();
export function fetchOrgProfile(org: string, months = 12): Promise<OrgProfile | null> {
  const key = `${org}|${months}`;
  const hit = orgCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60e3) return hit.p;
  const p = (async () => {
    const r = await getSupabase().rpc('org_profile', { p_org: org, p_months: months });
    if (r.error || !r.data) return null;
    return r.data as OrgProfile;
  })();
  p.catch(() => orgCache.delete(key));
  orgCache.set(key, { at: Date.now(), p });
  return p;
}

/** 발주 많은 달 — 월 평균의 1.5배 이상 · 3건 이상 ('3월' 형태) */
export function orgPeaks(months: OrgProfile['months']): string[] {
  const avg = months.length ? months.reduce((s, m) => s + m.n, 0) / months.length : 0;
  return months.filter((m) => m.n >= avg * 1.5 && m.n >= 3).map((m) => `${Number(m.ym.slice(5))}월`);
}

/** 최근 본 기관 (이 기기에만 · 최대 8곳) */
const RECENT_ORGS = 'bc.recentOrgs';
export function recentOrgs(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_ORGS) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 8) : []; } catch { return []; }
}
export function rememberOrg(org: string) {
  try { localStorage.setItem(RECENT_ORGS, JSON.stringify([org, ...recentOrgs().filter((o) => o !== org)].slice(0, 8))); } catch { /* 저장 못 해도 무시 */ }
}

/** 개찰 결과 해설 (051) — 최근 개찰마다 1순위 투찰률 · 사정률 · 하한율. 051 실행 전이면 빈 목록 */
export interface ResultNote { id: number; rank: number | null; rate: number | null; note: number | null; first_rate: number | null; sajeong: number | null; floor_rate: number | null }
export async function fetchResultNotes(days = 14): Promise<Map<number, ResultNote>> {
  const r = await getSupabase().rpc('my_result_notes', { p_days: days });
  const m = new Map<number, ResultNote>();
  if (r.error || !r.data?.verified) return m;
  for (const x of (r.data.items ?? []) as ResultNote[]) m.set(x.id, x);
  return m;
}

/**
 * 개찰 결과 한 줄 해설 — 이름표 + 숫자 (2026-11-24 아하 포인트 ③)
 *  낙찰: 투찰률 · 사정률 / 탈락: 1순위와 N%p · 사정률 / 하한 미달: 하한선까지 부족 N%p · 사정률
 */
export function resultLine(o: BidOutcome, b: { rank: number | null; rate: number | null }, n?: ResultNote): string | null {
  const rate = n?.rate ?? b.rate;
  const sj = n?.sajeong != null ? `사정률 ${Number(n.sajeong).toFixed(2)}%` : null;
  const parts: (string | null)[] = [];
  if (o === 'won') parts.push(rate != null ? `투찰률 ${Number(rate).toFixed(3)}%` : null, sj);
  else if (o === 'below') {
    const gap = rate != null && n?.floor_rate != null ? Number(n.floor_rate) - Number(rate) : null;
    parts.push(gap != null && gap > 0 ? `하한선까지 부족 ${gap.toFixed(3)}%p` : null, sj);
  } else if (o === 'lost') {
    const gap = rate != null && n?.first_rate != null ? Math.abs(Number(rate) - Number(n.first_rate)) : null;
    parts.push(gap != null && (b.rank ?? 0) > 1 ? `1순위와 ${gap.toFixed(3)}%p` : null, sj);
  }
  const s = parts.filter(Boolean).join(' · ');
  return s || null;
}

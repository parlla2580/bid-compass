import type { Notice, Profile } from './data';
import type { Judgment } from './judge';
import type { HistoryItem, Similarity } from './analysis';
import type { Competition } from './notices';
import { fitScore, type Fit } from './fit';
import { isRelevant, licenseHit, productMatch, relevanceOf, type ProductMatch, type RelevanceReason } from './match';
import type { Stats } from './stats';

export interface MatchResult {
  fit: Fit | null;
  product: ProductMatch | null;
  rel: RelevanceReason;
  /** 맞춤 공고 = 참여 가능 + 관련 있음 */
  matched: boolean;
  /** 업종 일치 공고 = 참여 가능 + 우리 업종을 요구하지만 맞춤 관문은 못 넘음 (흔한 업종 · 지역 제한 없음 등) */
  industryOnly: boolean;
}

/**
 * 맞춤 여부·적합도 — 공고 목록과 공고 상세가 같은 값을 쓰도록 한 곳에서 계산 (2026-12-23)
 *
 * 품목을 넣은 회사는 관문이 0.4 → 0.7로 높아져, 업종으로 맞던 공고가 품목을 추가하는 순간 빠졌음
 *  (12/22 점검: 전기공사업 27건 → LED조명 추가 0건) → 업종 기준으로 한 번 더 보고, 거기서 맞으면 맞춤으로 둠
 */
export function matchNotice(n: Notice, p: Profile, j: Judgment, similar: Similarity | null, history: HistoryItem[], comp: Competition | null, stats: Stats | null): MatchResult {
  const view = (profile: Profile) => {
    const product = productMatch(n, profile.products, stats);
    const fit = fitScore(n, profile, j, similar, history, product, comp, stats);
    let rel = relevanceOf(n, profile, j, product, similar);
    // 맞춤 점수 v4 관문 — 흔한 품목·업종만 맞는 공고는 접음 (꼭 볼 단어는 예외)
    if (fit && !fit.gate && isRelevant(rel) && rel !== 'keyword') rel = 'weak';
    return { fit, product, rel, matched: j.status === 'eligible' && isRelevant(rel) };
  };

  let r = view(p);
  if (!r.matched && j.status === 'eligible' && p.products?.length && p.industries?.length) {
    const byIndustry = view({ ...p, products: null });
    if (byIndustry.matched) r = { ...byIndustry, product: r.product };
  }
  return { ...r, industryOnly: !r.matched && j.status === 'eligible' && r.rel === 'weak' && licenseHit(n, p, j) };
}

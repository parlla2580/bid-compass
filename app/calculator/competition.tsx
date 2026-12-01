'use client';

import { Tip } from '@/components/tip';
import type { BidType } from '@/lib/data';
import type { Competition, PartStat } from '@/lib/reserve';

/*
 * 경쟁 규모 (2026-12-01 사용자 확정 A) — "이 공고, 경쟁 몇 곳?"
 *  · 1순위는 사정률 추첨에 크게 좌우 → 확률을 가장 크게 바꾸는 건 참가 업체 수
 *  · 기준: 같은 기관 최근 개찰 3건 이상 → 그 기관 / 아니면 비슷한 금액대(기초금액 0.5~2배) 20건 이상 / 아니면 유형 전체
 *  · 1순위 기대 = 지난 개찰마다 1/(참가 수 + 우리 1곳) 의 평균 (사정률 곡선의 '무작위 기대값'과 같은 계산)
 *  · 12/1 측정: 실제 참가 수가 예측의 절반~2배 안 — 물품 64% · 용역 54% · 공사 55% → '추정' 배지, 범위로
 */

const pick = (c: Competition): { s: PartStat; label: string } | null => {
  if (c.org?.n >= 3) return { s: c.org, label: `같은 기관 최근 ${c.org.n}건` };
  if (c.band?.n >= 20) return { s: c.band, label: `비슷한 금액대 ${c.band.n}건` };
  if (c.type?.n >= 20) return { s: c.type, label: '' };
  return null;
};
const r0 = (v: number | null) => Math.round(v ?? 0);
const pct = (v: number) => (v < 0.1 ? `${(v * 100).toFixed(1)}%` : `${Math.round(v * 100)}%`);

export function CompetitionCard({ c, type }: { c: Competition | null | undefined; type: BidType }) {
  if (!c) return null;
  const hit = pick(c);
  if (!hit || hit.s.p50 == null || hit.s.win == null) return null;
  const { s, label } = hit;
  const typeMid = c.type?.p50 ?? null;
  const ratio = typeMid ? (s.p50 ?? 0) / typeMid : 1;
  const tone = label && typeMid ? (ratio <= 0.67 ? '경쟁 적음' : ratio >= 1.5 ? '경쟁 많음' : null) : null;

  return (
    <div className="rounded-box bg-white p-5 lg:col-span-2 lg:flex lg:items-center lg:gap-6 lg:p-6">
      <h2 className="flex shrink-0 items-center gap-1.5 text-[15px] font-bold">경쟁 규모
        <span className="rounded bg-warn/10 px-1.5 py-0.5 text-[11px] font-semibold text-warn">추정</span>
        <Tip title="경쟁 규모">
          1순위는 사정률 추첨에 크게 좌우돼서, 확률을 가장 크게 바꾸는 건 참가 업체 수예요.
          같은 기관의 지난 개찰이 3건 이상이면 그 기관 기준, 아니면 기초금액이 비슷한(0.5~2배) {type} 개찰 기준이에요.
          평균은 가운데 값(중앙값), 주요 구간은 가운데 50%예요.
          1순위 기대는 지난 개찰마다 &lsquo;참가 업체 + 우리 1곳&rsquo; 중 1순위가 될 확률의 평균이에요.
          실제 참가 수는 이 예측의 절반~2배 안에 드는 경우가 55~64%라(2026-12-01 측정) 참고용이에요.
        </Tip>
      </h2>
      <dl className="mt-3 grid grid-cols-2 gap-2 lg:mt-0 lg:w-[380px] lg:shrink-0">
        <div className="rounded-2xl bg-fill px-3.5 py-3">
          <dt className="text-[12px] text-mute">예상 참가 · 평균</dt>
          <dd className="mt-0.5 text-[22px] font-bold tabular-nums leading-tight">{r0(s.p50).toLocaleString()}<span className="text-[15px]">곳</span></dd>
          <dd className="mt-0.5 text-[12px] tabular-nums text-mute">주요 구간 {r0(s.p25).toLocaleString()}~{r0(s.p75).toLocaleString()}곳</dd>
        </div>
        <div className="rounded-2xl bg-fill px-3.5 py-3">
          <dt className="text-[12px] text-mute">1순위 기대</dt>
          <dd className="mt-0.5 text-[22px] font-bold tabular-nums leading-tight text-brand">{pct(s.win!)}</dd>
          <dd className="mt-0.5 text-[12px] text-mute">추첨 기준</dd>
        </div>
      </dl>
      <p className="mt-2 flex flex-wrap gap-1 text-[12px] tabular-nums lg:mt-0">
        {tone && <span className={`rounded px-1.5 py-0.5 font-semibold ${tone === '경쟁 적음' ? 'bg-ok/10 text-ok' : 'bg-bad/10 text-bad'}`}>{tone}</span>}
        {label && <span className="rounded bg-fill px-1.5 py-0.5 text-sub">{label}</span>}
        {typeMid != null && <span className="rounded bg-fill px-1.5 py-0.5 text-sub">{type} 평균 {r0(typeMid).toLocaleString()}곳</span>}
      </p>
    </div>
  );
}

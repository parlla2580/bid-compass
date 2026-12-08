'use client';

import { useEffect, useMemo, useState } from 'react';
import { COPY } from '@/lib/copy';
import { Term } from '@/components/term';
import { Tip } from '@/components/tip';
import type { BidType } from '@/lib/data';
import { fmtWon } from '@/lib/format';
import { bidAmount } from './rules';
import { BacktestCurveChart } from './backtest-curve';
import { cdf, fetchBacktest, fetchSajeongDist, orgTrend, quantile, type Backtest, type SajeongDist } from '@/lib/reserve';
import { LoadingBox } from '@/components/loading';

/*
 * 사정률 분포로 투찰금액 정하기
 * - 과거 사정률 분포(같은 유형 전체)
 * - (D, 2026-12-01) 같은 기관 점은 '기관 경향 있음'(평균 차이 1% 유의)일 때만 — 12/1 측정상 대부분 기관은 경향이 우연 수준
 *   경향 없음이면 `기관 경향 없음` 배지만 (점이 패턴처럼 보이는 오해 방지)
 * - 슬라이더로 사정률을 고르면 투찰금액 = 기초금액 × 사정률 × 낙찰하한율
 * - 이 사정률로 썼을 때 실제 사정률이 더 높게 나오면 하한 미달 → 과거 분포로 그 비율을 보여줌
 */

const STRATEGIES = [
  { key: 'safe', label: '안정형', q: 0.85, desc: '미달 위험 낮음 · 금액 높음' },
  { key: 'mid', label: '중심형', q: 0.5, desc: '가장 흔한 사정률' },
  { key: 'bold', label: '공격형', q: 0.3, desc: '금액 낮음 · 미달 위험 큼' },
] as const;

const BIN = 0.25;

export function SajeongPanel({ type, base, floor, range, org, demandOrg, onUse, a = 0, orgRates = null }: {
  /** 같은 기관 최근 3년 사정률 (072) — null 이면 기관 판단 숨김 */
  orgRates?: number[] | null;
  /** 공사 A값 — 있으면 투찰금액 = (기초금액 × 사정률 − A) × 낙찰하한율 + A */
  a?: number;
  type: BidType;
  base: number;
  floor: number;
  /** 예비가격 범위 ± (%) */
  range: number;
  org?: string | null;
  demandOrg?: string | null;
  onUse: (amount: number) => void;
}) {
  const [dist, setDist] = useState<SajeongDist | null>(null);
  const [failed, setFailed] = useState(false);
  const [s, setS] = useState<number | null>(null);
  const [bt, setBt] = useState<Backtest | null>(null);

  useEffect(() => {
    setDist(null);
    fetchSajeongDist(type, org, demandOrg).then((d) => { setDist(d); setS(Math.round(quantile(d.sorted, 0.5) * 100) / 100); }).catch(() => setFailed(true));
  }, [type, org, demandOrg]);

  // 되돌려보기 — 슬라이더를 멈추면 조회
  useEffect(() => {
    if (s === null || !floor) return;
    const t = setTimeout(() => fetchBacktest(type, s, floor).then(setBt), 400);
    return () => clearTimeout(t);
  }, [type, s, floor]);

  const R = Math.max(range || 2, 2);
  const lo = 100 - R - 0.5, hi = 100 + R + 0.5;
  const bins = useMemo(() => {
    const n = Math.round((hi - lo) / BIN);
    const all = new Array(n).fill(0), mine = new Array(n).fill(0);
    for (const p of dist?.points ?? []) {
      const i = Math.floor((p.rate - lo) / BIN);
      if (i < 0 || i >= n) continue;
      all[i]++;
    }
    for (const r of orgRates ?? []) {
      const i = Math.floor((r - lo) / BIN);
      if (i >= 0 && i < n) mine[i]++;
    }
    return { all, mine, max: Math.max(1, ...all) };
  }, [dist, orgRates, lo, hi]);
  const trend = useMemo(() => (orgRates && dist ? orgTrend(orgRates, dist.sorted) : null), [orgRates, dist]);

  if (failed) return null;
  const sorted = dist?.sorted ?? [];
  const cur = s ?? 100;
  const amount = bidAmount(base, cur, floor, a);
  const ok = cdf(sorted, cur);
  const W = 600, H = 150, x = (v: number) => ((v - lo) / (hi - lo)) * W;

  return (
    <div className="rounded-box bg-white p-5 lg:col-span-2 lg:p-6">
      <h2 className="flex items-center gap-1 text-[17px] font-bold">사정률로 투찰금액 정하기
        <Tip title="사정률 분포"><Term k="예정가격" />은 예비가격 여러 개 중 추첨한 몇 개의 평균이라 사정률이 100% 근처에 몰립니다.</Tip>
      </h2>
      <p className="mt-1 text-[14px] text-mute">지난 {type} 개찰 {sorted.length.toLocaleString()}건 · <Term k="사정률" /> 분포</p>

      {!dist ? <LoadingBox className="mt-4 h-40" tone="fill" /> : sorted.length < 30 ? (
        <p className="mt-4 text-[15px] text-mute">비교할 과거 개찰 부족</p>
      ) : (
        <div className="mt-5 lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-8">
          <div>
            {/* 분포 그래프 */}
            <svg viewBox={`0 0 ${W} ${H + 24}`} className="w-full" role="img" aria-label={`사정률 분포, 선택 ${cur.toFixed(2)}%`}>
              <rect x={0} y={0} width={x(cur)} height={H} fill="#EEF3FE" />
              {bins.all.map((c, i) => {
                const h = (c / bins.max) * (H - 10);
                const bx = (i / bins.all.length) * W;
                const left = lo + (i + 1) * BIN <= cur;
                return <rect key={i} x={bx + 1} y={H - h} width={W / bins.all.length - 2} height={h} rx={2} fill={left ? '#2563EB' : '#C9CED6'} />;
              })}
              {trend?.sig && bins.mine.map((c, i) => c > 0 && (
                <circle key={`m${i}`} cx={(i + 0.5) * (W / bins.all.length)} cy={H - (bins.all[i] / bins.max) * (H - 10) - 8} r={4} fill="#191C21" />
              ))}
              <line x1={x(cur)} x2={x(cur)} y1={0} y2={H} stroke="#191C21" strokeWidth={2} />
              {[lo + 0.5, 100, hi - 0.5].map((v) => (
                <text key={v} x={x(v)} y={H + 18} textAnchor="middle" fontSize={13} fill="#8A929E">{v.toFixed(0)}%</text>
              ))}
            </svg>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-mute">
              <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-brand align-middle" />이 사정률 이하로 정해진 개찰</span>
              {trend?.sig && <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-ink align-middle" />같은 기관 {trend.n}건</span>}
            </div>
            {orgRates && orgRates.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1 text-[12px] tabular-nums">
                {!trend ? <span className="rounded bg-fill px-1.5 py-0.5 text-sub">기관 개찰 {orgRates.length}건 · 판단 보류</span>
                  : trend.sig ? <>
                    <span className="rounded bg-brand-soft px-1.5 py-0.5 font-semibold text-brand">기관 경향 있음</span>
                    <span className="rounded bg-fill px-1.5 py-0.5 text-sub">기관 평균 {trend.mean.toFixed(2)}%</span>
                  </> : <span className="rounded bg-fill px-1.5 py-0.5 font-semibold text-sub">기관 경향 없음</span>}
                {trend && <span className="rounded bg-fill px-1.5 py-0.5 text-sub">기관 {trend.n}건</span>}
                <Tip title="기관 사정률 경향">
                  같은 기관의 지난 개찰(최근 3년) 사정률 평균이 {type} 전체와 다른지 통계 검정(유의수준 1%)한 결과입니다.
                  5건 미만이면 판단하지 않습니다. 2026-12-01 측정에서 10건 이상 낸 기관 540곳 중 차이가 있는 곳은 9곳으로,
                  우연히 나올 수 있는 수(약 5곳)와 비슷했습니다. 사정률은 추첨이라 대부분 기관에 경향이 없습니다.
                </Tip>
              </div>
            )}

            <input type="range" className="range mt-4" min={lo + 0.5} max={hi - 0.5} step={0.01} value={cur}
              aria-label="내가 걸 사정률" style={{ '--p': `${((cur - (lo + 0.5)) / (hi - lo - 1)) * 100}%` } as React.CSSProperties}
              onChange={(e) => setS(Number(e.target.value))} />
            <div className="mt-3 grid grid-cols-3 gap-1 rounded-btn bg-line/60 p-1">
              {STRATEGIES.map((st) => {
                const v = Math.round(quantile(sorted, st.q) * 100) / 100;
                const on = Math.abs(v - cur) < 0.005;
                return (
                  <button key={st.key} type="button" onClick={() => setS(v)} title={st.desc}
                    className={`rounded-[10px] py-2 text-[14px] font-semibold transition ${on ? 'bg-white text-ink shadow-sm' : 'text-mute'}`}>
                    {st.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[13px] text-mute">{STRATEGIES.find((st) => Math.abs(Math.round(quantile(sorted, st.q) * 100) / 100 - cur) < 0.005)?.desc ?? '직접 선택'}</p>
            {floor > 0 && <BacktestCurveChart type={type} floor={floor} R={R} lo={lo} hi={hi} cur={cur} />}
          </div>

          {/* 결과 */}
          <div className="mt-5 lg:mt-0">
            <p className="text-[14px] text-mute">사정률 {cur.toFixed(2)}%로 쓰면</p>
            <p className="mt-1 text-[28px] font-bold tabular-nums tracking-tight">{fmtWon(amount)}</p>
            <p className="text-[13px] text-mute">{a ? `(기초금액 × ${cur.toFixed(2)}% − A) × 낙찰하한율 ${floor}% + A` : `기초금액 × ${cur.toFixed(2)}% × 낙찰하한율 ${floor}%`}</p>

            {/* 지난 개찰 대입 — 한 가지 기준(fetchBacktest)만 보여 줌. 분포 누적(cdf)·곡선 값과 숫자가 3가지로 갈리던 문제 정리 (2026-11-22) */}
            <div className="mt-4 border-t border-line pt-4">
              <p className="flex items-center gap-1 text-[13px] text-mute">지난 개찰에 대입{bt && bt.n >= 30 ? ` · ${bt.n.toLocaleString()}건` : ''}
                <Tip title="지난 개찰에 대입">이 금액 방식으로 지난 개찰에 썼다면 어땠을지 본 결과입니다. 다음 개찰의 낙찰 확률은 아닙니다.</Tip>
              </p>
              {bt && bt.n >= 30 ? (
                <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
                  {[
                    { k: '1순위', v: bt.first / bt.n, tone: 'text-brand' },
                    { k: '3위 안', v: bt.top3 / bt.n, tone: 'text-ink' },
                    { k: '하한 미달', v: bt.below / bt.n, tone: bt.below / bt.n >= 0.5 ? 'text-bad' : 'text-ink' },
                  ].map((x) => (
                    <div key={x.k} className="rounded-2xl bg-fill px-2 py-2.5">
                      <dt className="text-[12px] text-mute">{x.k}</dt>
                      <dd className={`mt-0.5 text-[18px] font-bold tabular-nums ${x.tone}`}>{Math.round(x.v * 1000) / 10}%</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <dl className="mt-2 grid grid-cols-2 gap-2 text-center">
                  <div className="rounded-2xl bg-fill px-2 py-2.5"><dt className="text-[12px] text-mute">하한 통과</dt><dd className="mt-0.5 text-[18px] font-bold tabular-nums">{Math.round(ok * 100)}%</dd></div>
                  <div className="rounded-2xl bg-fill px-2 py-2.5"><dt className="text-[12px] text-mute">하한 미달</dt><dd className={`mt-0.5 text-[18px] font-bold tabular-nums ${ok < 0.5 ? 'text-bad' : ''}`}>{Math.round((1 - ok) * 100)}%</dd></div>
                </dl>
              )}
            </div>
            <button type="button" onClick={() => onUse(amount)} className="mt-4 h-12 w-full rounded-cta bg-ink text-[15px] font-semibold text-white active:scale-[.98]">
              금액 적용
            </button>
          </div>
        </div>
      )}
      <p className="mt-4 text-[12px] leading-relaxed text-mute">
        {COPY.drawUnknown} {COPY.firstNotWin}
      </p>
    </div>
  );
}

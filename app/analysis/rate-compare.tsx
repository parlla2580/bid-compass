'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { LoadingBox } from '@/components/loading';
import { fetchRateCompare, type RateGroup } from '@/lib/analysis';

/*
 * 투찰률 비교 (2026-11-29 확정, 068) — '얼마를 써야 이기나'
 *  경쟁 입찰(2곳 이상)에서 우리 투찰률 vs 같은 공고 낙찰자 투찰률 · 평균(가운데 값) · 주요 구간(가운데 50%)
 *  유형마다 투찰률대가 달라 유형별로 고름. 표본 수는 배지로 (적으면 우연일 수 있음)
 */
const r3 = (v: number) => `${v.toFixed(3)}%`;
const MIN = 10;

function Range({ lo, hi, mid, min, max, tone }: { lo: number; hi: number; mid: number; min: number; max: number; tone: string }) {
  const x = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  return (
    <div className="relative h-3 rounded-full bg-fill">
      <div className={`absolute top-0 h-3 rounded-full ${tone} opacity-40`} style={{ left: x(lo), width: `calc(${x(hi)} - ${x(lo)})` }} />
      <div className={`absolute -top-0.5 h-4 w-1 rounded-full ${tone}`} style={{ left: `calc(${x(mid)} - 2px)` }} />
    </div>
  );
}

export function RateCompareCard() {
  const [g, setG] = useState<RateGroup[] | null | undefined>(undefined);
  const [type, setType] = useState<string | null>(null);
  useEffect(() => { fetchRateCompare(3).then(setG).catch(() => setG(null)); }, []);
  if (g === undefined) return <Card title="투찰률 비교"><LoadingBox className="h-24" tone="fill" /></Card>;
  if (!g) return null;
  const types = g.filter((x) => x.type !== '전체' && x.n >= MIN && x.win);
  if (!types.length) return null;
  const cur = types.find((x) => x.type === type) ?? types[0];
  const win = cur.win!;
  const gap = cur.mine[1] - win[1];
  const min = Math.min(cur.mine[0], win[0]) - 0.3, max = Math.max(cur.mine[2], win[2]) + 0.3;
  return (
    <Card title={<span className="flex items-center gap-1">투찰률 비교<Tip title="투찰률 비교">2곳 이상 참가한 경쟁 입찰에서 우리 투찰률과 같은 공고 낙찰자의 투찰률입니다(최근 3년). 평균은 가운데 값(중앙값), 주요 구간은 가운데 50%입니다. 공고마다 사정률·하한율이 달라 참고용입니다.</Tip></span>}
      aside={<span className="whitespace-nowrap rounded bg-fill px-1.5 py-0.5 text-[12px] tabular-nums text-mute">경쟁 입찰 {cur.n.toLocaleString()}건</span>}>
      {types.length > 1 && (
        <div className="mb-3 flex gap-1.5">
          {types.map((t) => <button key={t.type} type="button" onClick={() => setType(t.type)} className={`h-8 rounded-full px-3 text-[13px] font-semibold ${t.type === cur.type ? 'bg-ink text-white' : 'bg-white text-sub ring-1 ring-line'}`}>{t.type}</button>)}
        </div>
      )}
      <div className="space-y-3">
        {[['우리', cur.mine, 'bg-brand'], ['낙찰자', win, 'bg-ink']].map(([label, v, tone]) => {
          const [lo, mid, hi] = v as number[];
          return (
            <div key={label as string}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px]">
                <span className="font-semibold">{label as string}</span>
                <span className="tabular-nums text-sub">평균 <b className="text-[15px] text-ink">{r3(mid)}</b> <span className="text-mute">· 주요 구간 {r3(lo)}~{r3(hi)}</span></span>
              </div>
              <Range lo={lo} mid={mid} hi={hi} min={min} max={max} tone={tone as string} />
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex items-center justify-between rounded-xl bg-fill px-4 py-3">
        <span className="text-[13px] text-sub">평균 차이</span>
        <span className="text-[17px] font-bold tabular-nums">{gap > 0 ? '+' : ''}{gap.toFixed(3)}%p <span className="text-[13px] font-medium text-mute">{gap > 0.001 ? '우리가 높음' : gap < -0.001 ? '우리가 낮음' : '같음'}</span></span>
      </div>
      {cur.n < 30 && <p className="mt-2 text-[12px] text-mute">표본 적음 · 참고용</p>}
      <Link href="/calculator" className="mt-3 flex items-center justify-center gap-0.5 text-[14px] font-semibold text-brand">투찰 금액 계산<ChevronRight className="h-4 w-4" /></Link>
    </Card>
  );
}

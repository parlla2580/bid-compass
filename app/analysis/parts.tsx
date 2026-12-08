'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import type { NearMiss } from '@/lib/analysis';
import { fmtDate, fmtRate } from '@/lib/format';

/* 입찰 성과 화면 공용 조각 (2026-12-06 연도 탭 개편 때 page.tsx 에서 분리) */

/** 어디서 잘하나 — [유형 | 기관] 전환. 유형은 3칸 숫자, 기관은 낙찰률 순 막대 + 우리 평균선 */
export function BreakdownCard({ byType, orgs, open }: { byType: Record<string, { total: number; won: number }>; orgs: { org: string; total: number; won: number }[]; open: Map<string, { all: number; matched: number }> }) {
  const [view, setView] = useState<'type' | 'org'>('type');
  const [sort, setSort] = useState<'total' | 'rate'>('total');
  const types = (['물품', '용역', '공사'] as const).map((t) => ({ label: t, ...(byType[t] ?? { total: 0, won: 0 }) }));
  const sumT = types.reduce((a, t) => a + t.total, 0), sumW = types.reduce((a, t) => a + t.won, 0);
  const avg = sumT ? sumW / sumT : 0;
  const rate = (o: { won: number; total: number }) => (o.total ? o.won / o.total : 0);
  const rows = [...orgs].sort((a, b) => (sort === 'rate' ? rate(b) - rate(a) || b.total - a.total : b.total - a.total));
  const maxRate = Math.max(avg, ...rows.map(rate), 0.01);
  const seg = (on: boolean) => `rounded-[10px] px-3 py-1.5 text-[14px] font-semibold transition ${on ? 'bg-white text-ink shadow-sm' : 'text-mute'}`;
  return (
    <Card title="유형·기관별 낙찰률" aside={
      <div className="flex gap-1 rounded-btn bg-line/60 p-1" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'type'} onClick={() => setView('type')} className={seg(view === 'type')}>유형</button>
        <button type="button" role="tab" aria-selected={view === 'org'} onClick={() => setView('org')} className={seg(view === 'org')}>기관</button>
      </div>
    }>
      {view === 'type' ? (
        <div className="grid grid-cols-3 gap-2">
          {types.map((t) => {
            const r = rate(t), best = t.total > 0 && types.every((x) => x.total === 0 || rate(x) <= r);
            return (
              <div key={t.label} className={`rounded-2xl p-3 text-center ${t.total ? 'bg-fill' : 'bg-fill/50'}`}>
                <p className="text-[14px] font-semibold text-sub">{t.label}</p>
                <p className={`mt-1 text-[22px] font-bold tabular-nums ${!t.total ? 'text-mute' : best ? 'text-brand' : 'text-ink'}`}>{t.total ? `${Math.round(r * 100)}%` : '–'}</p>
                <p className="mt-0.5 whitespace-nowrap text-[12px] tabular-nums text-mute">{t.total ? `${t.won}/${t.total}건` : '투찰 없음'}</p>
                <div className="mx-auto mt-2 h-1.5 w-full rounded-full bg-white"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${r * 100}%` }} /></div>
              </div>
            );
          })}
        </div>
      ) : rows.length ? (
        <>
          <div className="mb-3 flex items-center justify-between text-[13px] text-mute">
            <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-0.5 bg-ink" />우리 평균 {Math.round(avg * 100)}%</span>
            <span className="flex gap-2">
              {(['total', 'rate'] as const).map((k) => (
                <button key={k} type="button" onClick={() => setSort(k)} className={sort === k ? 'font-semibold text-ink' : ''}>{k === 'total' ? '투찰 많은 순' : '낙찰률 순'}</button>
              ))}
            </span>
          </div>
          <ul className="space-y-4">
            {rows.map((o) => {
              const r = rate(o);
              return (
                <li key={o.org}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-[14px]">
                    <Link href={`/orgs?name=${encodeURIComponent(o.org)}`} className="flex min-w-0 items-center gap-0.5 hover:opacity-80"><span className="truncate">{o.org}</span><ChevronRight className="h-4 w-4 shrink-0 text-mute" /></Link>
                    <span className="shrink-0 tabular-nums text-mute">{o.won}/{o.total}건 · <b className={`font-semibold ${r > avg ? 'text-brand' : 'text-ink'}`}>{Math.round(r * 100)}%</b></span>
                  </div>
                  <div className="relative h-2.5 rounded-full bg-fill">
                    <div className={`absolute inset-y-0 left-0 rounded-full ${r > avg ? 'bg-brand' : 'bg-dim'}`} style={{ width: `${(r / maxRate) * 100}%` }} />
                    <i className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `${(avg / maxRate) * 100}%` }} />
                  </div>
                  {(() => {
                    const op = open.get(o.org);
                    if (!op?.all) return <p className="mt-1.5 text-[13px] text-mute">지금 열린 공고 없음</p>;
                    const href = `/bids?${op.matched ? '' : 'tab=all&'}org=${encodeURIComponent(o.org)}`;
                    return (
                      <Link href={href} className="mt-1.5 inline-flex items-center gap-0.5 text-[13px] font-semibold text-brand">
                        이 기관 지금 공고 {op.all}건{op.matched ? ` · 맞춤 ${op.matched}` : ''}<ChevronRight className="h-4 w-4" />
                      </Link>
                    );
                  })()}
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-[12px] text-mute">파란 막대 = 우리 평균보다 낙찰률 높은 기관 · 투찰 적은 기관은 우연 가능</p>
        </>
      ) : <p className="py-6 text-center text-[14px] text-mute">기관별로 볼 만큼 투찰 부족</p>}
    </Card>
  );
}

export function Legend() {
  return (
    <span className="flex items-center gap-3 text-[12px] text-mute">
      <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-line" />투찰</span>
      <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-brand" />낙찰</span>
    </span>
  );
}

/** 낙찰률 도넛 */
export function Donut({ value, label }: { value: number; label: string }) {
  const r = 52, c = 2 * Math.PI * r;
  return (
    <div className="relative mx-auto h-[150px] w-[150px] lg:h-[180px] lg:w-[180px]">
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={r} fill="none" stroke="#F1F3F5" strokeWidth="12" />
        <circle cx="60" cy="60" r={r} fill="none" stroke="#2563EB" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${Math.max(0.001, value) * c} ${c}`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[13px] text-mute">{label}</span>
        <span className="text-[28px] font-bold tabular-nums text-brand">{(value * 100).toFixed(1)}<span className="text-[16px]">%</span></span>
      </div>
    </div>
  );
}

export function Mini({ label, value, unit, tone = 'text-ink', sub }: { label: string; value: string; unit: string; tone?: string; sub?: ReactNode }) {
  return (
    <div className="text-center lg:text-left">
      <p className="text-[13px] text-mute">{label}</p>
      <p className={`mt-0.5 text-[24px] font-bold tabular-nums lg:text-[28px] ${tone}`}>{value}<span className="ml-0.5 text-[14px] font-medium text-mute">{unit}</span></p>
      {/* 덧붙이는 숫자는 따로 작은 배지 (예: 경쟁 입찰 낙찰 0 + 1곳 참가 낙찰 1) */}
      {sub && <p className="mt-0.5 whitespace-nowrap text-cap text-mute">{sub}</p>}
    </div>
  );
}

/** 투찰 순위까지 받은 비율 — 데이터 신뢰도 표시 */
export function Coverage({ total, detailed }: { total: number; detailed?: number }) {
  if (detailed === undefined || !total) return null;
  const p = Math.min(1, detailed / total);
  return (
    <div className="mt-4">
      <div className="flex justify-between text-[12px] text-mute">
        <span>투찰 순위까지 받은 건</span><span className="tabular-nums">{detailed}/{total}건</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-fill"><div className="h-1.5 rounded-full bg-mute/60" style={{ width: `${p * 100}%` }} /></div>
      {p < 1 && (
        <p className="mt-1.5 flex items-center gap-1">
          <span className="rounded-md bg-fill px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-sub">순위 미수집 {(total - detailed).toLocaleString()}건</span>
          <Tip title="순위 미수집">투찰 순위가 아직 들어오지 않은 개찰입니다. 이 건들은 아깝게 놓친 공고·하한 미달에 아직 안 잡힙니다. 순위는 계속 채워집니다.</Tip>
        </p>
      )}
    </div>
  );
}

/** 아깝게 놓친 공고 — 1순위와의 차이(%p)를 막대로, 짧을수록 아까움 */
export function GapBars({ items }: { items: NearMiss[] }) {
  const max = Math.max(0.5, ...items.map((m) => Number(m.gap)));
  return (
    <More items={items} render={(m) => (
      <li key={m.id} className="py-3">
        <Link href={`/analysis/${m.id}`} className="flex items-start justify-between gap-3 hover:text-brand">
          <p className="line-clamp-1 text-[15px] font-medium">{m.title}</p>
          <p className="shrink-0 text-[15px] font-semibold tabular-nums text-warn">{m.gap}%p</p>
        </Link>
        <div className="mt-1.5 h-1.5 rounded-full bg-fill"><div className="h-1.5 rounded-full bg-warn/70" style={{ width: `${(Number(m.gap) / max) * 100}%` }} /></div>
        <p className="mt-1 text-[12px] text-mute">{m.rank}위{m.participants ? `/${m.participants}개사` : ''} · 내 {fmtRate(m.rate)} · 1순위 {fmtRate(m.first_rate)} · {fmtDate(new Date(m.opened_at))}</p>
      </li>
    )} />
  );
}

/** 3개만 보여주고 더 보기 */
export function More<T>({ items, render }: { items: T[]; render: (x: T) => React.ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="divide-y divide-line">{(all ? items : items.slice(0, 3)).map(render)}</ul>
      {items.length > 3 && (
        <button type="button" onClick={() => setAll(!all)} className="w-full py-2 text-[14px] font-medium text-sub">{all ? '접기' : `${items.length - 3}건 더 보기`}</button>
      )}
    </>
  );
}


/** 하위 화면 머리 — 뒤로 + 제목 (2026-12-08 UI 개편 2단계: 분석 카드를 하위 화면으로) */
export function SubHeader({ title, sub, onBack, right }: { title: string; sub?: string; onBack: () => void; right?: React.ReactNode }) {
  return (
    <div className="-ml-2 flex items-center gap-1 pt-1">
      <button type="button" onClick={onBack} aria-label="뒤로" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink hover:bg-white/70">
        <ArrowLeft className="h-[22px] w-[22px]" />
      </button>
      <div className="min-w-0">
        <h2 className="truncate text-t4 font-bold">{title}</h2>
        {sub && <p className="text-t7 text-mute">{sub}</p>}
      </div>
      {right && <div className="ml-auto pl-2">{right}</div>}
    </div>
  );
}

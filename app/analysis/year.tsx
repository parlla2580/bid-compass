'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { Delta, ListRow } from '@/components/list-row';
import { LoadingBox } from '@/components/loading';
import { BTN_PRIMARY } from '@/components/ui';
import { bidOutcome, fetchMyBidYear, kstMonth, kstYear, outcomeLabel, type NearMiss, type YearBidItem, type YearBids } from '@/lib/analysis';
import { fmtDate, fmtRate, fmtShort } from '@/lib/format';
import { usePlanData } from '@/app/orgs/plan';
import { BreakdownCard, Coverage, Donut, GapBars, Legend, Mini, More, SubHeader } from './parts';

/*
 * 입찰 성과 — 연도 탭 (2026-12-06 사용자 요청)
 *  · 탭 = [전년 | 당해 | 다음 해], 한국시간 1월 1일에 자동으로 바뀜 · 기본은 당해
 *  · 전년·당해: 성적 요약(+전년 동기) → 월별 막대(누르면 그 달 내역) → 투찰 내역 → 분석(경쟁 규모·금액대·순위·유형·기관·놓친 공고·하한 미달)
 *  · 다음 해: 투찰 기록이 있을 수 없음 → 그 해 발주 계획(우리 품목) 요약 + 당해 실적
 *  · 숫자 기준은 예전과 같음: 낙찰률·분석은 경쟁 입찰(참가 2곳 이상) · 결과 난 것만(결정 전·결과 없음 제외)
 *  · '평균'은 가운데 값(중앙값)
 */

export const yearTabs = () => { const y = kstYear(); return { thisYear: y, years: [y - 1, y, y + 1] }; };

export function YearTabs({ years, thisYear, year, onPick }: { years: number[]; thisYear: number; year: number; onPick: (y: number) => void }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex rounded-full bg-white p-1" role="tablist" aria-label="연도">
        {years.map((y) => (
          <button key={y} type="button" role="tab" aria-selected={y === year} onClick={() => onPick(y)}
            className={`rounded-full px-4 py-1.5 text-[14px] font-semibold tabular-nums transition ${y === year ? 'bg-ink text-white' : 'text-mute'}`}>
            {y}년{y > thisYear && <span className={`ml-1 text-cap font-medium ${y === year ? 'text-white/70' : 'text-mute'}`}>계획</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- 계산 ---------- */
const median = (a: number[]) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const isComp = (i: YearBidItem) => (i.participants ?? 2) >= 2;
const settled = (i: YearBidItem) => { const o = bidOutcome(i); return o === 'won' || o === 'lost' || o === 'below'; };
const winAmount = (i: YearBidItem) => (i.won ? Number(i.amount ?? i.win_amount ?? 0) : 0);

interface Agg { comp: number; single: number; singleWon: number; won: number; below: number; pending: number; unknown: number; decided: number; rate: number | null; winAmt: number; midRate: number | null; midPart: number | null; detailed: number }
function aggregate(items: YearBidItem[]): Agg {
  const comp = items.filter(isComp), single = items.filter((i) => !isComp(i));
  const n = (o: string) => comp.filter((i) => bidOutcome(i) === o).length;
  const won = n('won'), pending = n('pending'), unknown = n('unknown');
  const decided = Math.max(0, comp.length - pending - unknown);
  return {
    comp: comp.length, single: single.length, singleWon: single.filter((i) => i.won).length,
    won, below: n('below'), pending, unknown, decided, rate: decided ? won / decided : null,
    winAmt: items.reduce((s, i) => s + winAmount(i), 0),
    midRate: median(comp.filter((i) => i.note == null && i.rate).map((i) => Number(i.rate))),
    midPart: median(comp.filter((i) => i.participants).map((i) => Number(i.participants))),
    detailed: comp.filter((i) => bidOutcome(i) !== 'pending' && bidOutcome(i) !== 'unknown' && (i.rank != null || i.note != null)).length,
  };
}

/** 그 해 데이터 + 비교할 앞 해 데이터 */
function useYear(year: number) {
  const [d, setD] = useState<{ cur: YearBids | null; prev: YearBids | null } | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setD(undefined);
    Promise.all([fetchMyBidYear(year), fetchMyBidYear(year - 1).catch(() => null)])
      .then(([cur, prev]) => { if (live) setD({ cur, prev }); })
      .catch(() => { if (live) setD({ cur: null, prev: null }); });
    return () => { live = false; };
  }, [year]);
  return d;
}

/* ---------- 전년·당해 ---------- */
/*
 * 2026-12-08 UI 개편 2단계: 분석 카드 6개를 한 화면에 늘어놓지 않고 '투찰 분석' 메뉴(핵심 숫자 한 줄씩) → 누르면 하위 화면(?view=)
 *  첫 화면 = 성적 요약 · 월별 · 투찰 내역 · 투찰 분석 메뉴
 */
export type YearView = 'comp' | 'rank' | 'amount' | 'mix' | 'near' | 'below';
export const YEAR_VIEWS: Record<YearView, string> = { comp: '경쟁 규모별 낙찰률', rank: '순위 분포', amount: '금액대별 성과', mix: '유형·기관별 낙찰률', near: '아깝게 놓친 공고', below: '낙찰하한선 미달' };

export function YearSection({ year, thisYear, openOf, onPickYear, view = null, onView }: { year: number; thisYear: number; openOf: Map<string, { all: number; matched: number }>; onPickYear: (y: number) => void; view?: YearView | null; onView: (v: YearView | null) => void }) {
  const d = useYear(year);
  const [month, setMonth] = useState<number | null>(null);
  useEffect(() => setMonth(null), [year]);
  if (d === undefined) return <LoadingBox className="h-60" />;
  if (!d.cur) return <p className="rounded-box bg-white p-5 text-[15px] text-sub">잠시 뒤 다시 시도해 주세요 <span className="text-mute">· 연도별 기록 불러오기 실패</span></p>;
  const { items, dataFrom } = d.cur;
  const partial = dataFrom && dataFrom > `${year}-01-01` ? dataFrom : null;

  if (!items.length) {
    return (
      <section className="rounded-box bg-white px-6 py-12 text-center">
        <h2 className="text-[18px] font-bold">{year}년 투찰 기록 없음</h2>
        {partial && <p className="mx-auto mt-1.5 inline-flex rounded-full bg-fill px-2.5 py-0.5 text-[12px] font-medium text-mute">수록 {partial.slice(0, 4)}.{Number(partial.slice(5, 7))}.{Number(partial.slice(8, 10))}~</p>}
        {year === thisYear && (
          <div className="mx-auto mt-6 max-w-[320px]"><button type="button" onClick={() => onPickYear(year - 1)} className={BTN_PRIMARY}>{year - 1}년 실적 보기</button></div>
        )}
      </section>
    );
  }

  // 비교: 당해 = 전년 같은 날까지(전년 동기) · 지난 해 = 앞 해 전체. 앞 해 자료가 덜 받아졌으면 비교하지 않음
  const prevCovered = d.prev && (d.prev.full ? !(dataFrom && dataFrom > `${year - 1}-01-01`) : year === thisYear);
  let prevItems: YearBidItem[] | null = null;
  if (prevCovered && d.prev) {
    if (year === thisYear) {
      const cut = new Date(); cut.setFullYear(cut.getFullYear() - 1);
      prevItems = d.prev.items.filter((i) => new Date(i.opened_at) <= cut);
    } else prevItems = d.prev.items;
  }
  const cmpLabel = year === thisYear ? '전년 동기' : `${year - 1}년`;

  if (view) {
    const card = view === 'comp' ? <CompSizeCard items={items} /> : view === 'rank' ? <RankCard items={items} /> : view === 'amount' ? <AmountCard items={items} full={d.cur.full} />
      : view === 'mix' ? <YearBreakdown items={items} openOf={openOf} /> : view === 'near' ? <NearMissCard items={items} full={d.cur.full} /> : <BelowCard items={items} />;
    return (
      <>
        {/* 머리는 묶음 이름, 카드 제목이 항목 이름 (같은 제목이 두 번 나오지 않게) */}
        <SubHeader title={`${year}년 투찰 분석`} sub="경쟁 입찰 · 결과 확정분" onBack={() => onView(null)} />
        {card ?? <p className="rounded-box bg-white px-5 py-10 text-center text-t6 text-mute">표본 부족</p>}
      </>
    );
  }
  const monthItems = month ? items.filter((i) => kstMonth(i.opened_at) === month) : items;

  return (
    <>
      <Summary items={items} prev={prevItems} cmpLabel={cmpLabel} partial={partial} year={year} thisYear={thisYear} />
      <MonthBars items={items} year={year} thisYear={thisYear} month={month} onPick={(m) => {
        setMonth(m);
        if (m) setTimeout(() => document.getElementById('year-history')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30);
      }} />
      <YearHistory key={`${year}-${month ?? 0}`} items={monthItems} month={month} onClearMonth={() => setMonth(null)} />

      <AnalysisMenu year={year} items={items} full={d.cur.full} onView={onView} />
    </>
  );
}

function Summary({ items, prev, cmpLabel, partial, year, thisYear }: { items: YearBidItem[]; prev: YearBidItem[] | null; cmpLabel: string; partial: string | null; year: number; thisYear: number }) {
  const a = useMemo(() => aggregate(items), [items]);
  const p = useMemo(() => (prev ? aggregate(prev) : null), [prev]);
  const excluded = [a.pending ? `결정 전 ${a.pending}` : null, a.unknown ? `결과 없음 ${a.unknown}` : null].filter(Boolean).join(' · ');
  // 증감은 색 글자 (2026-12-08 UI 개편 1단계 — 회색 상자 배지 대신)
  const sub = (cur: number, prv: number | undefined) => (!p || prv == null ? undefined
    : prv ? <Delta label={cmpLabel} value={((cur - prv) / prv) * 100} /> : <span className="text-cap text-mute">{cmpLabel} 0건</span>);
  const rateDelta = p && a.rate != null && p.rate != null ? <Delta label={cmpLabel} value={(a.rate - p.rate) * 100} unit="%p" /> : null;
  return (
    <section className="grid gap-3 rounded-box bg-white p-5 lg:grid-cols-[220px_1fr] lg:items-center lg:gap-8 lg:p-7">
      <div>
        <Donut value={a.rate ?? 0} label="경쟁 입찰 낙찰률" />
        <p className="mt-1 text-center text-[12px] text-mute">결과 확정 {a.decided.toLocaleString()}건 중 낙찰 {a.won.toLocaleString()}건</p>
        {rateDelta && <p className="mt-1 text-center">{rateDelta}</p>}
        {excluded && (
          <p className="mt-1 flex items-center justify-center gap-1 text-[12px] text-mute">{excluded} 제외
            <Tip title="제외한 투찰">결정 전은 아직 낙찰자가 정해지지 않은 공고입니다. 결과 없음은 개찰 뒤 60일이 지나도 낙찰자 정보가 없는 공고(유찰 등)입니다.</Tip>
          </p>
        )}
      </div>
      <div>
        <p className="mb-2 flex flex-wrap items-center gap-1.5 text-[12px] text-mute">
          <span className="font-semibold text-sub">{year}년{year === thisYear ? ' 누계' : ''}</span>
          {partial && <span className="rounded bg-warn/10 px-1.5 py-0.5 font-semibold text-warn">수록 {Number(partial.slice(5, 7))}.{Number(partial.slice(8, 10))}~</span>}
          {p && <span className="flex items-center gap-1">비교 {cmpLabel}<Tip title="비교 기준">{year === thisYear ? '전년 동기는 작년 1월 1일부터 작년 오늘까지입니다.' : `${year - 1}년 1년 전체와 비교합니다.`} 증감은 비율, 낙찰률은 %p 차이입니다.</Tip></span>}
        </p>
        <div className="grid grid-cols-3 gap-2">
          <Mini label="경쟁 입찰" value={a.comp.toLocaleString()} unit="건" sub={sub(a.comp, p?.comp)} />
          <Mini label="낙찰" value={a.won.toLocaleString()} unit="건" tone="text-brand" sub={sub(a.won, p?.won)} />
          <Mini label="하한 미달" value={a.below.toLocaleString()} unit="건" tone={a.below ? 'text-bad' : 'text-ink'} sub={sub(a.below, p?.below)} />
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-2 text-[14px]">
          <div className="rounded-2xl bg-fill px-3 py-3 lg:px-4">
            <dt className="flex items-center gap-1 text-[12px] text-mute">낙찰 금액<Tip title="낙찰 금액">그 해 낙찰한 공고의 낙찰 금액 합계입니다. 1곳 참가(수의계약 등) 낙찰도 포함합니다.</Tip></dt>
            <dd className="mt-0.5 font-semibold tabular-nums">{a.winAmt ? `${fmtShort(a.winAmt)}원` : '–'}</dd>
            {p && p.winAmt > 0 && <dd className="mt-0.5"><Delta label={cmpLabel} value={((a.winAmt - p.winAmt) / p.winAmt) * 100} /></dd>}
          </div>
          <div className="rounded-2xl bg-fill px-3 py-3 lg:px-4"><dt className="text-[12px] text-mute">평균 투찰률</dt><dd className="mt-0.5 font-semibold tabular-nums">{a.midRate ? fmtRate(a.midRate) : '–'}</dd></div>
          <div className="rounded-2xl bg-fill px-3 py-3 lg:px-4"><dt className="flex items-center gap-1 text-[12px] text-mute">평균 경쟁<Tip title="평균">평균은 가운데 값(중앙값)입니다. 하한 미달 투찰은 투찰률 평균에서 뺐습니다.</Tip></dt><dd className="mt-0.5 font-semibold tabular-nums">{a.midPart ? `${Math.round(a.midPart).toLocaleString()}곳` : '–'}</dd></div>
        </dl>
        {!!a.single && <p className="mt-2 flex items-center gap-1 text-cap tabular-nums text-mute">1곳 참가 {a.single.toLocaleString()} · 낙찰 {a.singleWon.toLocaleString()} 별도
          <Tip title="경쟁 입찰만 계산">참가 업체가 1곳인 개찰(수의계약·단가계약 등)은 거의 다 낙찰돼서 낙찰률 계산에서 뺐습니다. 투찰 내역에는 모두 있습니다.</Tip></p>}
        <Coverage total={a.decided} detailed={a.detailed} />
      </div>
    </section>
  );
}

/** 월별 투찰·낙찰 — 막대를 누르면 그 달 내역 */
function MonthBars({ items, year, thisYear, month, onPick }: { items: YearBidItem[]; year: number; thisYear: number; month: number | null; onPick: (m: number | null) => void }) {
  const months = useMemo(() => {
    const list = Array.from({ length: 12 }, (_, i) => ({ m: i + 1, total: 0, won: 0, amt: 0 }));
    for (const i of items) { const x = list[kstMonth(i.opened_at) - 1]; x.total++; if (i.won) { x.won++; x.amt += winAmount(i); } }
    return list;
  }, [items]);
  const nowM = year === thisYear ? kstMonth(Date.now()) : 12;
  const max = Math.max(1, ...months.map((m) => m.total));
  const sel = month ? months[month - 1] : null;
  return (
    <Card title="월별 투찰·낙찰" aside={<Legend />}>
      <div className="flex h-40 items-end gap-1 lg:gap-3">
        {months.map((m) => {
          const future = m.m > nowM, on = month === m.m, dim = month != null && !on;
          return (
            <button key={m.m} type="button" disabled={future || !m.total} aria-pressed={on} aria-label={`${m.m}월 투찰 ${m.total}건 낙찰 ${m.won}건`}
              onClick={() => onPick(on ? null : m.m)}
              className={`group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1 rounded-lg pt-1 transition disabled:cursor-default ${on ? 'bg-brand-soft' : 'enabled:hover:bg-fill'} ${dim ? 'opacity-40' : ''}`}>
              <span className="text-cap tabular-nums text-mute">{m.total || ''}</span>
              <div className="relative w-[70%] max-w-[36px] rounded-t-md bg-line" style={{ height: `${(m.total / max) * 80}%` }}>
                <div className="absolute inset-x-0 bottom-0 rounded-t-md bg-brand" style={{ height: m.total ? `${(m.won / m.total) * 100}%` : 0 }} />
              </div>
              <span className={`whitespace-nowrap pb-1 text-cap tabular-nums ${on ? 'font-bold text-brand' : future ? 'text-line' : 'text-mute'}`}>{m.m}월</span>
            </button>
          );
        })}
      </div>
      {sel ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-fill px-4 py-2.5 text-[14px] tabular-nums">
          <b className="font-bold">{sel.m}월</b>
          <span className="text-sub">투찰 <b className="font-semibold text-ink">{sel.total}</b></span>
          <span className="text-sub">낙찰 <b className="font-semibold text-brand">{sel.won}</b></span>
          {sel.amt > 0 && <span className="text-sub">낙찰 금액 <b className="font-semibold text-ink">{fmtShort(sel.amt)}원</b></span>}
          <button type="button" onClick={() => onPick(null)} className="ml-auto text-[13px] font-semibold text-mute">전체 보기</button>
        </div>
      ) : <p className="mt-2 text-center text-[12px] text-mute">막대를 누르면 그 달 투찰 내역</p>}
    </Card>
  );
}

/** 투찰 내역 — 그 해(또는 고른 달) 전체 */
function YearHistory({ items, month, onClearMonth }: { items: YearBidItem[]; month: number | null; onClearMonth: () => void }) {
  const router = useRouter();
  const [f, setF] = useState<'all' | 'won' | 'pending' | 'lost' | 'below' | 'unknown'>('all');
  const [n, setN] = useState(5);
  const by = (o: string) => items.filter((i) => bidOutcome(i) === o);
  const pick = { all: items, won: by('won'), pending: by('pending'), lost: by('lost'), below: by('below'), unknown: by('unknown') };
  const rows = pick[f];
  const tag = (i: YearBidItem) => {
    const o = bidOutcome(i);
    const c = o === 'won' ? 'bg-brand text-white' : o === 'below' ? 'bg-bad/10 text-bad' : o === 'pending' ? 'bg-brand-soft text-brand' : 'bg-fill text-sub';
    return o === 'pending' && i.rank ? { t: `${i.rank}위`, s: i.rank === 1 ? '심사 중' : '결정 전', c } : { t: outcomeLabel(i, o), s: null, c };
  };
  return (
    <div id="year-history" className="scroll-mt-20">
      <Card title="투찰 내역" aside={<span className="text-t7 tabular-nums text-mute">1곳 참가 포함 · {items.length.toLocaleString()}건</span>}>
        <div className="no-scrollbar -mt-1 mb-2 flex gap-1.5 overflow-x-auto">
          {month && (
            <button type="button" onClick={onClearMonth} className="flex shrink-0 items-center gap-0.5 rounded-full bg-brand px-3 py-1 text-[13px] font-semibold text-white">
              {month}월<X className="h-3.5 w-3.5" aria-label="달 선택 해제" />
            </button>
          )}
          {([['all', '전체'], ['won', '낙찰'], ['pending', '결정 전'], ['lost', '탈락'], ['below', '하한 미달'], ['unknown', '결과 없음']] as const).filter(([k]) => (k !== 'pending' && k !== 'unknown') || pick[k].length > 0).map(([k, label]) => (
            <button key={k} type="button" onClick={() => { setF(k); setN(5); }} aria-pressed={f === k}
              className={`shrink-0 rounded-full border px-3 py-1 text-[13px] font-medium ${f === k ? 'border-ink bg-ink text-white' : 'border-line bg-white text-sub'}`}>
              {label} {pick[k].length}
            </button>
          ))}
        </div>
        {rows.length ? (
          <>
            {/* PC: 표 (2026-12-08 UI 개편 3단계) — 결과 · 공고명 · 기관 · 개찰일 · 참가 · 투찰률 · 낙찰 업체 */}
            <table className="hidden w-full table-fixed text-t7 lg:table">
              <thead>
                <tr className="border-b border-line text-left text-cap text-mute">
                  <th className="w-[76px] py-2 font-medium">결과</th>
                  <th className="py-2 font-medium">공고명</th>
                  <th className="w-[18%] py-2 font-medium">기관</th>
                  <th className="w-[84px] py-2 font-medium">개찰일</th>
                  <th className="w-[56px] py-2 text-right font-medium">참가</th>
                  <th className="w-[84px] py-2 text-right font-medium">투찰률</th>
                  <th className="w-[16%] py-2 pl-4 font-medium">낙찰 업체</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.slice(0, n).map((i) => {
                  const t = tag(i);
                  return (
                    <tr key={`t${i.id}`} className="cursor-pointer hover:bg-fill/60" onClick={() => router.push(`/analysis/${i.id}`)}>
                      <td className="py-2.5"><span className={`inline-block min-w-[52px] rounded-full px-2 py-0.5 text-center text-cap font-semibold ${t.c}`}>{t.t}</span></td>
                      <td className="truncate py-2.5 pr-3"><Link href={`/analysis/${i.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:underline">{i.title}</Link></td>
                      <td className="truncate py-2.5 pr-3 text-sub">{i.org ?? ''}</td>
                      <td className="py-2.5 tabular-nums text-mute">{fmtDate(new Date(i.opened_at))}</td>
                      <td className="py-2.5 text-right tabular-nums text-sub">{i.participants ?? ''}</td>
                      <td className="py-2.5 text-right tabular-nums text-ink">{i.rate ? fmtRate(i.rate) : ''}</td>
                      <td className="truncate py-2.5 pl-4 text-mute">{i.won ? '우리' : i.winner ?? ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="flex justify-end pr-7 text-cap text-mute lg:hidden">투찰률</p>
            <ul className="divide-y divide-line lg:hidden">
              {rows.slice(0, n).map((i) => {
                const t = tag(i);
                return (
                  <li key={`${i.id}`}>
                    <Link href={`/analysis/${i.id}`} className="flex items-center gap-3 py-3 hover:bg-fill/60">
                      <span className={`w-[56px] shrink-0 py-1 text-center text-[12px] font-semibold leading-tight ${t.s ? 'rounded-xl' : 'rounded-full'} ${t.c}`}>{t.t}{t.s && <span className="block text-cap font-medium">{t.s}</span>}</span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-[15px] font-medium">{i.title}</span>
                        <span className="mt-0.5 block truncate text-[12px] text-mute">{i.org ?? ''} · {fmtDate(new Date(i.opened_at))}{i.participants ? ` · ${i.participants}곳 참가` : ''}{!i.won && i.winner ? ` · 낙찰 ${i.winner}` : ''}</span>
                      </span>
                      <span className="shrink-0 text-right text-[13px] tabular-nums text-sub">{i.rate ? fmtRate(i.rate) : ''}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-mute" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </>
        ) : <p className="py-6 text-center text-[14px] text-mute">해당 공고 없음</p>}
        {rows.length > n && <button type="button" onClick={() => setN(n + 20)} className="w-full py-2 text-[14px] font-medium text-sub">{Math.min(20, rows.length - n)}건 더 보기</button>}
      </Card>
    </div>
  );
}

/** 투찰 분석 메뉴 — 줄마다 이름표 + 핵심 숫자, 누르면 하위 화면 (자료가 모자라 카드가 안 나오는 줄은 숨김) */
function AnalysisMenu({ year, items, full, onView }: { year: number; items: YearBidItem[]; full: boolean; onView: (v: YearView) => void }) {
  const rows = useMemo(() => {
    const comp = items.filter(isComp), done = comp.filter(settled);
    const out: { v: YearView; sub: string; value?: ReactNode }[] = [];
    const sized = done.filter((i) => i.participants);
    if (sized.length >= 5) {
      const won = sized.filter((i) => i.won).length, exp = sized.reduce((x, i) => x + 1 / i.participants!, 0);
      // 2026-12-08 사용자: '66 / 기대 39.6'·'평균 업체 40.4건'도 이해하기 어려움 → 건수 대신 낙찰률 두 개(우리 vs 참가 업체 평균)
      const x = exp ? won / exp : 0;
      out.push({ v: 'comp', sub: `우리 낙찰률 ${pctR(won / sized.length)} · 참가 업체 평균 ${pctR(exp / sized.length)}`,
        value: exp >= 2
          ? <span className={x >= 1.2 ? 'text-ok' : x <= 0.8 ? 'text-bad' : ''}>{x.toFixed(1)}<span className="font-medium text-mute">배</span></span>
          : <span className="text-[12px] font-semibold text-mute">표본 적음</span> });
    }
    const ranked = comp.filter((i) => i.rank != null || i.note === 1);
    if (ranked.length >= 5) out.push({ v: 'rank', sub: '1순위 · 2~3 · 4~10 · 11+ · 하한 미달', value: <>1순위 {ranked.filter((i) => i.rank === 1).length}<span className="font-medium text-mute">건</span></> });
    if (done.filter((i) => Number((full ? i.base : null) ?? i.amount ?? 0) > 0).length >= 5) out.push({ v: 'amount', sub: `${full ? '기초금액' : '투찰 금액'} 구간별 낙찰률` });
    if (done.length) out.push({ v: 'mix', sub: `유형 ${new Set(done.map((i) => i.type)).size} · 기관 ${new Set(done.map((i) => i.org).filter(Boolean)).size}곳` });
    if (full) {
      const near = comp.filter((i) => !i.won && i.note == null && i.rank != null && i.rank >= 2 && i.rank <= 5 && i.first_rate != null && i.rate != null && bidOutcome(i) === 'lost').length;
      out.push({ v: 'near', sub: '2~5순위 · 1순위와 차이 작은 순', value: <>{Math.min(near, 10)}<span className="font-medium text-mute">건</span></> });
    }
    const below = comp.filter((i) => i.note === 1).length;
    out.push({ v: 'below', sub: '하한율보다 낮게 투찰', value: <span className={below ? 'text-bad' : ''}>{below}<span className="font-medium text-mute">건</span></span> });
    return out;
  }, [items, full]);
  return (
    <Card title={<span className="flex flex-wrap items-baseline gap-x-2">{year}년 투찰 분석<span className="text-t7 font-medium text-mute">경쟁 입찰 · 결과 확정분</span></span>}>
      <div className="-my-2 divide-y divide-line">
        {rows.map((r) => <ListRow key={r.v} onClick={() => onView(r.v)} title={YEAR_VIEWS[r.v]} sub={r.sub} value={r.value} />)}
      </div>
    </Card>
  );
}

/* ---------- 분석 ---------- */
const Bar = ({ v, tone = 'bg-brand' }: { v: number; tone?: string }) => (
  <div className="h-2 rounded-full bg-fill"><div className={`h-2 rounded-full ${tone}`} style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%` }} /></div>
);
const pct0 = (v: number) => `${Math.round(v * 100)}%`;
/** 낙찰률 — 10% 미만은 소수 한 자리 (참가 업체 평균은 1~2%대가 많음) */
const pctR = (v: number) => (v < 0.1 ? `${(v * 100).toFixed(1)}%` : `${Math.round(v * 100)}%`);

/** 경쟁 규모별 낙찰률 vs 추첨 기대 — 사정률 추첨이라 '참가 수 대비 얼마나 땄나'가 실력에 더 가까움 (12/1 측정) */
function CompSizeCard({ items }: { items: YearBidItem[] }) {
  const BANDS: [number, number, string][] = [[2, 10, '2~10곳'], [11, 50, '11~50곳'], [51, 200, '51~200곳'], [201, Infinity, '201곳+']];
  const base = items.filter((i) => isComp(i) && settled(i) && i.participants);
  if (base.length < 5) return null;
  const rows = BANDS.map(([lo, hi, label]) => {
    const r = base.filter((i) => i.participants! >= lo && i.participants! <= hi);
    return { label, n: r.length, won: r.filter((i) => i.won).length, exp: r.reduce((s, i) => s + 1 / i.participants!, 0) };
  }).filter((r) => r.n);
  const won = base.filter((i) => i.won).length, exp = base.reduce((s, i) => s + 1 / i.participants!, 0);
  const ratio = exp ? won / exp : 0;
  const maxR = Math.max(0.01, ...rows.map((r) => r.won / r.n));
  return (
    <Card title={<span className="flex items-center gap-1.5">경쟁 규모별 낙찰률
      <Tip title="참가 업체 평균">모든 참가 업체가 같은 확률로 낙찰된다고 볼 때의 낙찰률입니다. 10곳이 참가한 공고는 10%, 100곳이 참가한 공고는 1%이며, 우리가 투찰한 공고마다 이 값을 평균했습니다. 우리 낙찰률이 참가 업체 평균의 1.7배면 같은 경쟁 조건에서 평균보다 1.7배 자주 낙찰했다는 뜻입니다. 사정률이 추첨으로 정해져 참가 업체 수가 낙찰 가능성을 크게 좌우하므로 낙찰 건수보다 이 비교가 실력에 더 가깝습니다. 건수가 적으면 우연일 수 있고, 1순위 뒤 심사에서 바뀐 결과도 포함합니다.</Tip></span>}>
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-fill px-3 py-3"><p className="text-[12px] text-mute">우리 낙찰률</p><p className="mt-0.5 text-[20px] font-bold tabular-nums text-brand">{pctR(won / base.length)}</p><p className="text-cap tabular-nums text-mute">{base.length}건 중 {won}건</p></div>
        <div className="rounded-2xl bg-fill px-3 py-3"><p className="text-[12px] text-mute">참가 업체 평균</p><p className="mt-0.5 text-[20px] font-bold tabular-nums">{pctR(exp / base.length)}</p><p className="text-cap text-mute">추첨 확률</p></div>
        {/* 기대가 2건 미만이면 1~2건 낙찰로 배수가 크게 흔들림 → 배수 대신 '표본 적음' */}
        <div className="rounded-2xl bg-fill px-3 py-3"><p className="text-[12px] text-mute">평균 대비</p>
          {exp >= 2
            ? <p className={`mt-0.5 text-[20px] font-bold tabular-nums ${ratio >= 1.2 ? 'text-ok' : ratio <= 0.8 ? 'text-bad' : ''}`}>{ratio.toFixed(1)}<span className="text-[13px] font-medium text-mute">배</span></p>
            : <p className="mt-1.5"><span className="rounded bg-white px-1.5 py-0.5 text-[12px] font-semibold text-mute">표본 적음</span></p>}
        </div>
      </div>
      <ul className="mt-4 space-y-3">
        {rows.map((r) => {
          const rt = r.won / r.n, x = r.exp ? r.won / r.exp : 0;
          return (
            <li key={r.label}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-[14px]">
                <span className="font-medium">{r.label}</span>
                <span className="flex items-center gap-1.5 tabular-nums text-mute">
                  {r.n >= 10 && r.exp >= 2 && x >= 1.5 && <span className="rounded bg-ok/10 px-1.5 py-0.5 text-cap font-semibold text-ok">평균 이상</span>}
                  {r.n >= 10 && r.exp >= 2 && x <= 0.5 && <span className="rounded bg-bad/10 px-1.5 py-0.5 text-cap font-semibold text-bad">평균 이하</span>}
                  {r.won}/{r.n}건 · <b className="font-semibold text-ink">{pctR(rt)}</b>
                </span>
              </div>
              <Bar v={rt / maxR} />
              <p className="mt-1 text-[12px] tabular-nums text-mute">참가 업체 평균 {pctR(r.exp / r.n)}</p>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** 순위 분포 — 결과 확정된 경쟁 입찰의 우리 순위 */
function RankCard({ items }: { items: YearBidItem[] }) {
  const base = items.filter((i) => isComp(i) && (i.rank != null || i.note === 1));
  if (base.length < 5) return null;
  const o = (i: YearBidItem) => bidOutcome(i);
  const r1 = base.filter((i) => i.rank === 1 && i.note !== 1);
  const r1won = r1.filter((i) => i.won).length, r1pend = r1.filter((i) => o(i) === 'pending').length, r1miss = r1.length - r1won - r1pend;
  const groups = [
    { k: '1순위', n: r1.length, tone: 'bg-brand' },
    { k: '2~3위', n: base.filter((i) => i.note !== 1 && i.rank! >= 2 && i.rank! <= 3).length, tone: 'bg-brand/60' },
    { k: '4~10위', n: base.filter((i) => i.note !== 1 && i.rank! >= 4 && i.rank! <= 10).length, tone: 'bg-brand/30' },
    { k: '11위 이하', n: base.filter((i) => i.note !== 1 && i.rank! >= 11).length, tone: 'bg-line' },
    { k: '하한 미달', n: base.filter((i) => i.note === 1).length, tone: 'bg-bad/60' },
  ];
  const tot = groups.reduce((s, g) => s + g.n, 0) || 1;
  return (
    <Card title={<span className="flex items-center gap-1.5">순위 분포
      <Tip title="순위 분포">투찰 순위를 받은 경쟁 입찰 기준입니다. 1순위 후 미낙찰은 1순위였지만 최종 낙찰자가 다른 개찰로, 적격심사 미통과·서류 미제출·낙찰 포기 등이 섞여 있고 자료로 구분할 수 없습니다.</Tip></span>}
      aside={<span className="text-[13px] tabular-nums text-mute">{tot.toLocaleString()}건</span>}>
      <div className="flex h-3 overflow-hidden rounded-full bg-fill">
        {groups.map((g) => g.n ? <div key={g.k} className={g.tone} style={{ width: `${(g.n / tot) * 100}%` }} /> : null)}
      </div>
      <ul className="mt-3 divide-y divide-line">
        {groups.map((g) => (
          <li key={g.k} className="flex items-center gap-2 py-2.5 text-[14px]">
            <i className={`h-2.5 w-2.5 shrink-0 rounded-sm ${g.tone}`} />
            <span className="flex-1">{g.k}</span>
            <span className="tabular-nums text-mute">{pct0(g.n / tot)}</span>
            <b className="w-14 text-right font-semibold tabular-nums">{g.n.toLocaleString()}건</b>
          </li>
        ))}
      </ul>
      {r1.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-1.5 text-[12px] tabular-nums">
          <span className="rounded bg-brand-soft px-1.5 py-0.5 font-semibold text-brand">1순위 낙찰 {r1won}</span>
          {r1miss > 0 && <span className="rounded bg-fill px-1.5 py-0.5 font-semibold text-sub">1순위 후 미낙찰 {r1miss}</span>}
          {r1pend > 0 && <span className="rounded bg-fill px-1.5 py-0.5 text-sub">심사 중 {r1pend}</span>}
        </p>
      )}
    </Card>
  );
}

/** 금액대별 성과 — 기초금액(075 전엔 투찰 금액) 기준 */
function AmountCard({ items, full }: { items: YearBidItem[]; full: boolean }) {
  const BANDS: [number, number, string][] = [[0, 5e7, '5천만 미만'], [5e7, 2e8, '5천만~2억'], [2e8, 1e9, '2억~10억'], [1e9, Infinity, '10억 이상']];
  const val = (i: YearBidItem) => Number((full ? i.base : null) ?? i.amount ?? 0);
  const base = items.filter((i) => isComp(i) && settled(i) && val(i) > 0);
  if (base.length < 5) return null;
  const rows = BANDS.map(([lo, hi, label]) => {
    const r = base.filter((i) => val(i) >= lo && val(i) < hi);
    return { label, n: r.length, won: r.filter((i) => i.won).length, amt: r.reduce((s, i) => s + winAmount(i), 0) };
  }).filter((r) => r.n);
  const best = rows.filter((r) => r.n >= 5).sort((a, b) => b.won / b.n - a.won / a.n)[0];
  const maxN = Math.max(...rows.map((r) => r.n));
  return (
    <Card title="금액대별 성과" aside={<span className="text-[13px] text-mute">{full ? '기초금액' : '투찰 금액'} 기준</span>}>
      <div className="mb-2 grid grid-cols-[1fr_auto_auto] gap-x-3 text-cap text-mute"><span>투찰 건수</span><span className="w-12 text-right">낙찰률</span><span className="w-16 text-right">낙찰 금액</span></div>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.label} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 text-[14px]">
            <div className="min-w-0">
              <p className="mb-1 flex items-center gap-1.5"><span className="font-medium">{r.label}</span><span className="tabular-nums text-mute">{r.n}건</span>
                {best?.label === r.label && rows.length > 1 && <span className="rounded bg-brand-soft px-1.5 py-0.5 text-cap font-semibold text-brand">낙찰률 최고</span>}</p>
              <Bar v={r.n / maxN} tone="bg-dim" />
            </div>
            <b className="w-12 text-right font-semibold tabular-nums">{pct0(r.won / r.n)}</b>
            <span className="w-16 text-right tabular-nums text-sub">{r.amt ? fmtShort(r.amt) : '–'}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** 유형·기관별 낙찰률 — 그 해 기준 */
function YearBreakdown({ items, openOf }: { items: YearBidItem[]; openOf: Map<string, { all: number; matched: number }> }) {
  const { byType, orgs } = useMemo(() => {
    const base = items.filter((i) => isComp(i) && settled(i));
    const byType: Record<string, { total: number; won: number }> = {};
    const om = new Map<string, { total: number; won: number }>();
    for (const i of base) {
      const t = (byType[i.type] ??= { total: 0, won: 0 }); t.total++; if (i.won) t.won++;
      if (!i.org) continue;
      const o = om.get(i.org) ?? { total: 0, won: 0 }; o.total++; if (i.won) o.won++; om.set(i.org, o);
    }
    const orgs = [...om].map(([org, v]) => ({ org, ...v })).sort((a, b) => b.total - a.total).slice(0, 5);
    return { byType, orgs };
  }, [items]);
  if (!Object.keys(byType).length) return null;
  return <BreakdownCard byType={byType} orgs={orgs} open={openOf} />;
}

function NearMissCard({ items, full }: { items: YearBidItem[]; full: boolean }) {
  if (!full) return null; // 075 전엔 1순위 투찰률이 없음
  const list: NearMiss[] = items
    .filter((i) => isComp(i) && !i.won && i.note == null && i.rank != null && i.rank >= 2 && i.rank <= 5 && i.first_rate != null && i.rate != null && bidOutcome(i) === 'lost')
    .map((i) => ({ id: i.id, title: i.title, org: i.org, opened_at: i.opened_at, rank: i.rank!, rate: Number(i.rate), first_rate: Number(i.first_rate), gap: Number(Math.abs(Number(i.rate) - Number(i.first_rate)).toFixed(3)), participants: i.participants }))
    .sort((a, b) => a.gap - b.gap).slice(0, 10);
  return (
    <Card title="아깝게 놓친 공고" aside={<span className="text-[13px] text-mute">1순위와 차이</span>}>
      {list.length ? <GapBars items={list} /> : <p className="py-6 text-center text-[14px] text-mute">해당 공고 없음</p>}
    </Card>
  );
}

function BelowCard({ items }: { items: YearBidItem[] }) {
  const comp = items.filter(isComp);
  const list = comp.filter((i) => i.note === 1);
  return (
    <Card title="낙찰하한선 미달" aside={<span className="text-[13px] text-mute">하한율보다 낮게 투찰</span>}>
      {list.length ? (
        <>
          <p className="text-[15px] text-sub">하한 미달 <b className="text-[20px] font-bold text-bad">{list.length}건</b> <span className="text-mute">/ 경쟁 입찰 {comp.length}건</span></p>
          <div className="mt-3"><Bar v={comp.length ? list.length / comp.length : 0} tone="bg-bad" /></div>
          <More items={list} render={(m) => (
            <li key={m.id}>
              <Link href={`/analysis/${m.id}`} className="flex items-center gap-2 py-3 hover:bg-fill/60">
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-1 text-[15px] font-medium">{m.title}</span>
                  <span className="mt-0.5 block text-[13px] text-mute">{m.org ?? ''} · {fmtDate(new Date(m.opened_at))} · 투찰률 {fmtRate(m.rate)}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-mute" />
              </Link>
            </li>
          )} />
          <Link href="/calculator" className="mt-2 inline-flex items-center text-[15px] font-semibold text-brand">투찰 금액 계산<ChevronRight className="h-4 w-4" /></Link>
        </>
      ) : <p className="py-6 text-center text-[14px] text-mute">하한 미달 없음</p>}
    </Card>
  );
}

/* ---------- 다음 해: 발주 계획 + 당해 실적 ---------- */
export function NextYearSection({ year, thisYear }: { year: number; thisYear: number }) {
  const { plans, isValid, hasProducts } = usePlanData();
  const [cur, setCur] = useState<YearBids | null | undefined>(undefined);
  useEffect(() => { fetchMyBidYear(thisYear).then(setCur).catch(() => setCur(null)); }, [thisYear]);
  const a = useMemo(() => (cur ? aggregate(cur.items) : null), [cur]);

  let planBody: React.ReactNode;
  if (!hasProducts) {
    planBody = (
      <div className="py-4 text-center">
        <p className="text-[15px] font-semibold">주요 품목 등록 시 발주 계획 표시</p>
        <div className="mx-auto mt-4 max-w-[300px]"><Link href="/mypage?edit=company" className={BTN_PRIMARY}>주요 품목 등록하기</Link></div>
      </div>
    );
  } else if (plans === undefined) planBody = <LoadingBox className="h-32" tone="fill" />;
  else if (plans === null) planBody = <p className="py-4 text-[14px] text-sub">발주계획 준비 중 <span className="text-mute">· 잠시 뒤 다시</span></p>;
  else {
    const yp = plans.filter((p) => p.order_year === year);
    const valid = yp.filter(isValid);
    const amt = yp.reduce((s, p) => s + Number(p.amount ?? 0), 0);
    const ms = Array.from({ length: 12 }, (_, i) => { const r = yp.filter((p) => p.order_month === i + 1); return { m: i + 1, n: r.length, v: r.filter(isValid).length }; });
    const maxN = Math.max(1, ...ms.map((m) => m.n));
    planBody = (
      <>
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-2xl bg-fill px-3 py-3"><p className="text-[12px] text-mute">우리 품목 계획</p><p className="mt-0.5 text-[20px] font-bold tabular-nums">{yp.length.toLocaleString()}<span className="text-[13px] font-medium text-mute">건</span></p></div>
          <div className="rounded-2xl bg-fill px-3 py-3"><p className="flex items-center gap-1 text-[12px] text-mute">유효 계획<Tip title="유효 계획">적합도 60% 이상이고 우리 투찰 금액대 안에 드는 계획입니다.</Tip></p><p className="mt-0.5 text-[20px] font-bold tabular-nums text-brand">{valid.length.toLocaleString()}<span className="text-[13px] font-medium text-mute">건</span></p></div>
          <div className="rounded-2xl bg-fill px-3 py-3"><p className="text-[12px] text-mute">예산 합계</p><p className="mt-0.5 text-[20px] font-bold tabular-nums">{amt ? fmtShort(amt) : '–'}</p></div>
        </div>
        {yp.length ? (
          <div className="mt-4 flex h-28 items-end gap-1 lg:gap-3">
            {ms.map((m) => (
              <div key={m.m} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                <span className="text-cap tabular-nums text-mute">{m.n || ''}</span>
                <div className="relative w-[70%] max-w-[36px] rounded-t-md bg-line" style={{ height: `${(m.n / maxN) * 80}%` }}>
                  <div className="absolute inset-x-0 bottom-0 rounded-t-md bg-brand" style={{ height: m.n ? `${(m.v / m.n) * 100}%` : 0 }} />
                </div>
                <span className="whitespace-nowrap text-cap tabular-nums text-mute">{m.m}월</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-4 flex flex-wrap items-center justify-center gap-1.5 text-[13px] text-mute">게시된 계획 없음
            <span className="text-cap font-medium text-mute">물품 계획 1월 집중 게시</span>
          </p>
        )}
        <Link href="/orgs?tab=sales&view=plan" className="mt-4 flex items-center justify-center gap-0.5 rounded-btn bg-fill py-3 text-[15px] font-semibold text-brand">연간 계획 전체<ChevronRight className="h-4 w-4" /></Link>
      </>
    );
  }

  return (
    <>
      <Card title={<span className="flex items-center gap-1.5">{year}년 발주 계획
        <Tip title="발주 계획">발주기관이 나라장터에 올린 {year}년 발주계획 중 우리 주요 품목과 같은 것입니다. 실제 공고의 약 70%가 발주계획을 거쳐 나오고, 발주 월·예산은 계획이라 달라질 수 있습니다. 투찰 기록은 그 해가 되면 쌓입니다.</Tip></span>}
        aside={<span className="flex items-center gap-2 text-[12px] text-mute"><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-line" />전체</span><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-brand" />유효</span></span>}>
        {planBody}
      </Card>
      {a && (a.comp + a.single) > 0 && (
        <Card title={`${thisYear}년 실적`} aside={<span className="text-[12px] text-mute">기준 실적</span>}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[['경쟁 입찰', `${a.comp.toLocaleString()}건`], ['낙찰', `${(a.won + a.singleWon).toLocaleString()}건`], ['낙찰률', a.rate != null ? `${(a.rate * 100).toFixed(1)}%` : '–'], ['낙찰 금액', a.winAmt ? `${fmtShort(a.winAmt)}원` : '–']].map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-fill px-3 py-3"><p className="text-[12px] text-mute">{k}</p><p className="mt-0.5 text-[17px] font-bold tabular-nums">{v}</p></div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

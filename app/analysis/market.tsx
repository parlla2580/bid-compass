'use client';

import { RivalSection } from '@/components/rivals';
import { fetchMarketTrend } from '@/lib/analysis';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ChevronRight, Lightbulb } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { fmtDate } from '@/lib/format';
import { fetchMissed, fetchMyBidList, fetchMyMarket, type Missed, type MyMarket } from '@/lib/analysis';
import { bucketPhrase, winPattern, type WinPattern } from '@/lib/win-pattern';
import { LoadingBox } from '@/components/loading';
import { ListRow } from '@/components/list-row';
import { SubHeader } from './parts';

/*
 * 입찰 분석 — 「시장 분석」 (010 my_market · 030 my_h2h · my_missed)
 * 2026-11-18 개편: 묘사(누가 있나) 대신 질문 셋에 답하고, 답마다 다음 행동(공고)으로 잇기
 *  Q1 우리는 어떤 판에서 이기나 — 내 투찰 기록을 조건별로 나눈 낙찰률 (lib/win-pattern)
 *  Q2 경쟁사 — 주요 경쟁사(겹침·12개월 투찰·낙찰·상세) · 신규 진입 · 최근 30일 변화 (074, components/rivals.tsx)
 *     2026-12-06: '우위' 전적·시장 지도(우리 투찰 공고만으로 계산해 시장 점유로 읽히지 않음)·경쟁사 동향 목록을 대체
 *  Q3 우리 시장인데 놓친 공고 — 들어간 비율, 놓친 기관, 지금 열린 공고 (030 my_missed)
 * 근거 건수를 항상 함께 보여 주고, 표본이 적으면 숨기거나 '참고'로
 */

const MIN_RELIABLE = 10;
const chip = (on: boolean) => `h-9 shrink-0 rounded-full px-3.5 text-[14px] font-semibold transition ${on ? 'bg-ink text-white' : 'bg-white text-sub ring-1 ring-line'}`; // 우리 시장 개찰이 이보다 적으면 '데이터가 쌓이는 중' 표시

/*
 * 2026-12-08 UI 개편: 카드 늘어놓기 → 시장 고르기 + 핵심 숫자 3칸 + '시장 분석' 메뉴(줄마다 핵심 숫자) → 하위 화면(?tab=market&view=)
 */
export type MarketView = 'win' | 'flow' | 'missed' | 'rivals';
export const MARKET_VIEWS: Record<MarketView, string> = { win: '강점 구간', flow: '시장 흐름', missed: '우리 시장인데 놓친 공고', rivals: '경쟁사' };

export function MarketSection({ view = null, onView }: { view?: MarketView | null; onView: (v: MarketView | null) => void }) {
  const [m, setM] = useState<MyMarket | null | undefined>(undefined);
  const [seg, setSeg] = useState<string | null>(null);
  // 시장 목록은 처음(전체) 결과의 것을 계속 씀
  const [segs, setSegs] = useState<MyMarket['markets']>(undefined);
  const [allN, setAllN] = useState(0);
  const [rivalOrgs, setRivalOrgs] = useState(0); // 경쟁사 진출 기관 (전체 시장 기준)
  useEffect(() => {
    setM(undefined);
    fetchMyMarket(3, seg).then((r) => { setM(r); if (!seg && r?.markets) { setSegs(r.markets); setAllN(r.my_openings ?? 0); setRivalOrgs(r.other_markets?.length ?? 0); } }).catch(() => setM(null));
  }, [seg]);
  // Q1 — 전체 투찰 기준 (시장을 골라도 그대로)
  const [wp, setWp] = useState<WinPattern | null | undefined>(undefined);
  useEffect(() => { fetchMyBidList().then((l) => setWp(l ? winPattern(l) : null)).catch(() => setWp(null)); }, []);
  // Q3
  const [missed, setMissed] = useState<Missed | null | undefined>(undefined);
  useEffect(() => { setMissed(undefined); fetchMissed(seg).then(setMissed).catch(() => setMissed(null)); }, [seg]);

  const segName = seg ? segs?.find((x) => x.key === seg)?.name : null;
  const chips = segs && segs.length > 1 && (
    <div className="no-scrollbar -mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-1">
      <button type="button" onClick={() => setSeg(null)} className={chip(!seg)}>전체 {allN}</button>
      {segs.map((x) => (
        <button key={x.key} type="button" onClick={() => setSeg(x.key)} className={chip(seg === x.key)}>
          <span className="text-cap opacity-70">{x.type}</span> {x.name} {x.openings}
        </button>
      ))}
    </div>
  );
  const marketTitle = segName ? `'${segName}' 시장` : '우리 시장';

  // 하위 화면 — 시장에 따라 바뀌는 화면(흐름·놓친 공고)은 시장 고르기도 함께
  if (view) {
    const bySeg = view === 'flow' || view === 'missed';
    return (
      <section className="space-y-3 lg:space-y-4">
        <SubHeader title="시장 분석" sub={bySeg ? marketTitle : '전체 투찰 기준'} onBack={() => onView(null)} />
        {bySeg && chips}
        {m === undefined && !segs ? <LoadingBox className="h-48" /> : m === null || (m && !m.verified) ? null
          : view === 'win' ? <WinPatternCard wp={wp} />
          : view === 'flow' ? <MarketFlowCard d={missed} seg={seg} />
          : view === 'missed' ? <MissedCard d={missed} />
          : <RivalSection bare mySegs={(segs ?? []).map((x) => x.key)} footer={rivalOrgs > 0 ? <div className="mt-3"><ToSales label="경쟁사 진출 기관" n={rivalOrgs} plain chip="rival" /></div> : null} />}
      </section>
    );
  }

  // 시장을 바꾸는 동안에도 시장 고르기는 그대로 보이게
  if (m === undefined) return segs ? <section className="space-y-3"><div className="px-1 pt-4"><h2 className="text-t4 font-bold">{marketTitle}</h2>{chips}</div><LoadingBox className="h-48" /></section> : <LoadingBox className="h-48" />;
  if (!m || !m.verified) return null; // 010 실행 전이거나 회사 확인 전

  const n = m.my_openings ?? 0;
  const thin = n < MIN_RELIABLE;
  const share = missed && missed.total ? missed.joined / missed.total : null;
  const h = wp?.headline;
  const rows: { v: MarketView; sub: string; value?: React.ReactNode }[] = [];
  if (wp === undefined || (wp && wp.dims.length)) rows.push({ v: 'win', sub: wp === undefined ? '불러오는 중' : h ? `${bucketPhrase(h.key, h.hi.label)} ${pct(h.hi.rate)} vs ${pct(h.lo.rate)}` : '조건별 차이 뚜렷하지 않음',
    value: wp ? <><span className="font-medium text-mute">평균 </span>{pct(wp.rate)}</> : undefined });
  rows.push({ v: 'flow', sub: '참가율 · 월별 공고 12개월', value: share === null ? undefined : pct(share) });
  if (missed === undefined || (missed && missed.total)) rows.push({ v: 'missed', sub: missed ? `최근 ${missed.days}일 · 미참여 기관 ${missed.missed_orgs.length}곳` : '불러오는 중',
    value: missed ? <>{(missed.total - missed.joined).toLocaleString()}<span className="font-medium text-mute">건</span></> : undefined });
  rows.push({ v: 'rivals', sub: '주요 경쟁사 · 신규 진입 · 최근 30일 변화' });

  return (
    <section className="space-y-3 lg:space-y-4">
      <div className="px-1 pt-4">
        <h2 className="text-t4 font-bold">{marketTitle}</h2>
        {chips}
        <p className="mt-1 text-t7 text-mute">우리가 투찰한 개찰 {n.toLocaleString()}건 기준{thin ? ' · 근거 적음' : ''}</p>
      </div>

      {/* 핵심 숫자 3칸 — 최근 90일 우리 시장 */}
      <div className="grid grid-cols-3 divide-x divide-line rounded-box bg-white py-4 lg:py-5">
        {[
          { label: `참가율`, value: share === null ? '–' : pct(share), unit: '' },
          { label: '미참여 공고', value: missed ? (missed.total - missed.joined).toLocaleString() : '–', unit: '건' },
          { label: '진행 공고', value: missed ? missed.open_now.toLocaleString() : '–', unit: '건' },
        ].map((x) => (
          <div key={x.label} className="min-w-0 px-3 text-center lg:px-6 lg:text-left">
            <p className="whitespace-nowrap text-cap text-mute sm:text-t7">{x.label}</p>
            <p className="mt-1 text-t3 font-bold tabular-nums">{x.value}{x.unit && <span className="ml-0.5 text-t7 font-medium text-mute">{x.unit}</span>}</p>
          </div>
        ))}
      </div>

      <Card title={<span className="flex flex-wrap items-baseline gap-x-2">시장 분석<span className="text-t7 font-medium text-mute">최근 {missed?.days ?? 90}일 · 3년 투찰 시장</span></span>}>
        <div className="-my-2 divide-y divide-line">
          {rows.map((r) => <ListRow key={r.v} onClick={() => onView(r.v)} title={MARKET_VIEWS[r.v]} sub={r.sub} value={r.value} />)}
        </div>
      </Card>
    </section>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Q1 강점 구간 (구 우리가 이기는 판, 2026-11-22 이름 변경) — 조건별 낙찰률 막대 + 평균선, 뚜렷한 차이 하나를 맨 위 한 줄로 */
function WinPatternCard({ wp }: { wp: WinPattern | null | undefined }) {
  if (wp === undefined) return <LoadingBox className="h-48" />;
  if (!wp || !wp.dims.length) return null;
  const h = wp.headline;
  return (
    <div className="rounded-box bg-white p-5 lg:p-6">
      <p className="flex items-center gap-1 text-[13px] font-semibold text-brand">강점 구간
        <Tip title="강점 구간">우리 투찰 {wp.n}건을 참가 업체 수·금액대 등으로 나눠 본 낙찰률이에요. 세로 선은 우리 평균({pct(wp.rate)})이에요.</Tip>
      </p>
      {h ? (
        <div className="mt-1.5 flex gap-2.5">
          <Lightbulb className="mt-1 h-5 w-5 shrink-0 text-brand" />
          <div className="min-w-0">
            <p className="text-[18px] font-bold leading-snug tracking-tight">
              <span className="text-brand">{bucketPhrase(h.key, h.hi.label)}</span> 낙찰률 {pct(h.hi.rate)}<span className="mx-1.5 font-medium text-mute">vs</span><br className="sm:hidden" />{bucketPhrase(h.key, h.lo.label)} {pct(h.lo.rate)}
            </p>
            {h.hi.href && <Link href={h.hi.href} className="mt-2 inline-flex items-center text-[14px] font-semibold text-brand">지금 열린 {h.hi.label} 공고 보기<ChevronRight className="h-4 w-4" /></Link>}
          </div>
        </div>
      ) : (
        <p className="mt-1.5 text-[16px] font-bold leading-snug">조건별 낙찰률 차이 뚜렷하지 않음</p>
      )}

      <div className="mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {wp.dims.map((d) => (
          <div key={d.key}>
            <p className="mb-2 text-[13px] font-semibold text-sub">{d.title}</p>
            <ul className="space-y-2">
              {d.buckets.map((b) => {
                const up = b.rate > wp.rate;
                const row = (
                  <>
                    <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px]">
                      <span className="min-w-0 truncate text-ink">{b.label}</span>
                      <span className="shrink-0 tabular-nums"><b className="font-semibold text-ink">{pct(b.rate)}</b><span className="ml-1 text-mute">{b.n}건</span></span>
                    </div>
                    <div className="relative h-2 rounded-full bg-fill">
                      <div className={`h-2 rounded-full ${up ? 'bg-brand' : 'bg-brand-tint'}`} style={{ width: `${Math.max(2, b.rate * 100)}%` }} />
                      <span className="absolute -top-0.5 h-3 w-px bg-ink/40" style={{ left: `${wp.rate * 100}%` }} aria-hidden />
                    </div>
                  </>
                );
                return <li key={b.label}>{b.href ? <Link href={b.href} className="block rounded-lg hover:opacity-80">{row}</Link> : row}</li>;
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Q3 놓친 공고 — 우리 시장에서 들어간 비율, 놓친 공고가 많은 기관, 지금 열린 공고 */
function MissedCard({ d }: { d: Missed | null | undefined }) {
  if (d === undefined) return <LoadingBox className="h-48" />;
  if (!d || !d.total) return null;
  return (
    <Card title="우리 시장인데 놓친 공고" aside={<span className="text-[13px] text-mute">최근 {d.days}일</span>}>
      {/* 참가율은 2026-11-29 '시장 흐름' 카드로 올림 */}
      <p className="text-[15px] text-sub">미참여 공고 <b className="text-[22px] font-bold tracking-tight text-ink">{(d.total - d.joined).toLocaleString()}</b><span className="text-[13px] text-mute">건 · 전체 {d.total.toLocaleString()}건</span></p>

      {d.missed_orgs.length > 0 && <div className="mt-4"><ToSales label="미참여 기관" n={d.missed_orgs.length} plain chip="missed" /></div>}

      {d.open_now > 0 && (
        <div className="mt-4 rounded-xl bg-brand-soft px-4 py-3">
          <p className="text-[14px] font-semibold text-brand">지금 열린 우리 시장 공고 {d.open_now.toLocaleString()}건</p>
          <ul className="mt-1.5 space-y-1">
            {d.open_list.map((o) => (
              <li key={o.id}>
                <Link href={`/bids/${o.id}`} className="flex items-baseline justify-between gap-3 text-[14px] hover:underline">
                  <span className="min-w-0 truncate text-ink">{o.title}</span>
                  <span className="shrink-0 text-[12px] text-mute">{fmtDate(new Date(o.closes_at))} 마감</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}


/** 영업 탭으로 가는 한 줄 (같은 주제의 목록은 영업에) */
function ToSales({ label, n, plain, chip }: { label: string; n: number; plain?: boolean; chip: 'rival' | 'missed' }) {
  return (
    <Link href={`/orgs?tab=sales&view=prospects&chip=${chip}`} className={`flex items-center gap-2 ${plain ? 'rounded-xl bg-fill px-4 py-3' : 'rounded-box bg-white px-5 py-4'} hover:opacity-80`}>
      <span className="flex-1 text-[15px] font-semibold">{label}</span>
      <span className="text-[15px] font-bold tabular-nums">{n.toLocaleString()}곳</span>
      <span className="flex items-center text-[13px] font-semibold text-brand">영업<ChevronRight className="h-4 w-4" /></span>
    </Link>
  );
}

/** 시장 흐름 — 참가율 + 최근 12개월 우리 시장 공고 수 */
function MarketFlowCard({ d, seg }: { d: Missed | null | undefined; seg: string | null }) {
  const [t, setT] = useState<{ ready: boolean; months: { ym: string; n: number }[] } | null | undefined>(undefined);
  useEffect(() => { setT(undefined); fetchMarketTrend(seg).then(setT).catch(() => setT(null)); }, [seg]);
  if (d === undefined && t === undefined) return <LoadingBox className="h-40" />;
  const share = d && d.total ? d.joined / d.total : null;
  // 이번 달은 아직 덜 찬 달이라 빼고 마지막 12개월 (막대가 낮아 보이는 착시 방지)
  const thisYm = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7);
  const months = t?.ready ? t.months.filter((x) => x.ym < thisYm).slice(-12) : [];
  const max = Math.max(1, ...months.map((x) => x.n));
  const last = months.at(-1), prev = months[0];
  return (
    <Card title={<span className="flex items-center gap-1">시장 흐름<Tip title="시장 흐름">우리 시장은 최근 3년 우리가 투찰한 공고의 품목·분류·업종이에요(추천 설정이 아니라 투찰 이력 기준). 참가율은 최근 {d?.days ?? 90}일 개찰된 우리 시장 공고 중 우리가 투찰한 비율, 막대는 월별 공고 수예요(하루 한 번 집계).</Tip></span>}>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-fill px-3 py-2.5">
          <p className="text-[12px] text-mute">참가율 · 최근 {d?.days ?? 90}일</p>
          <p className="text-[20px] font-bold tabular-nums">{share === null ? '–' : pct(share)}</p>
          {d && d.total > 0 && <p className="text-[12px] tabular-nums text-mute">{d.joined.toLocaleString()} / {d.total.toLocaleString()}건</p>}
        </div>
        <div className="rounded-xl bg-fill px-3 py-2.5">
          <p className="text-[12px] text-mute">월 공고 · {last ? `${Number(last.ym.slice(5))}월` : '최근 달'}</p>
          <p className="text-[20px] font-bold tabular-nums">{last ? `${last.n.toLocaleString()}건` : '–'}</p>
          {last && months.length > 1 && <p className="text-[12px] tabular-nums text-mute">{Number(prev.ym.slice(5))}월 {prev.n.toLocaleString()}건 대비</p>}
        </div>
      </div>
      {t === undefined ? <LoadingBox className="mt-3 h-20" tone="fill" /> : months.length > 1 ? (
        <div className="mt-4 flex h-20 items-end gap-1">
          {months.map((x, i) => (
            <div key={x.ym} className="flex min-w-0 flex-1 flex-col items-center gap-1">
              <div className={`w-full rounded-t ${i === months.length - 1 ? 'bg-brand' : 'bg-brand-tint'}`} style={{ height: `${Math.max(2, (x.n / max) * 56)}px` }} />
              <span className="text-[10px] tabular-nums text-mute">{Number(x.ym.slice(5))}</span>
            </div>
          ))}
        </div>
      ) : <p className="mt-3 text-[13px] text-mute">월별 공고 집계 중 · 매일 04:30 갱신</p>}
    </Card>
  );
}

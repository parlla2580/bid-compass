'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { LoadingBox } from '@/components/loading';
import { Delta } from '@/components/list-row';
import { fetchMarketTrend, type Missed, type MyMarket, type TrendMonth } from '@/lib/analysis';
import { fmtDate, fmtShort } from '@/lib/format';
import { addMonth, ymKey } from '@/lib/plans';
import { usePlanData } from '@/app/orgs/plan';

/*
 * 시장 분석 › 시장 흐름 · 미참여 공고 (2026-12-08 사용자 요청: '횡하다', '미참여 기관 5곳 영업이 다짜고짜')
 *  시장 흐름 = 참가율 · 월 공고(전년 동기) · 월별 막대(전년 동기 겹침) · 성수기 · 시장 규모·경쟁 강도(079) · 다가오는 발주 계획
 *  미참여 공고 = 미참여 N건 · 경쟁 강도 비교 · 주요 경쟁사 낙찰 · 미참여 공고 목록 · 진행 공고 · 신규 발주처 링크
 */

const pct = (v: number) => `${Math.round(v * 100)}%`;
const mon = (ym: string) => Number(ym.slice(5));
const prevYm = (ym: string) => `${Number(ym.slice(0, 4)) - 1}-${ym.slice(5)}`;
const chg = (a: number, b: number | undefined) => (b ? ((a - b) / b) * 100 : null);
const avgPart = (x: TrendMonth[]) => { const o = x.reduce((s, m) => s + (m.opened ?? 0), 0); return o ? x.reduce((s, m) => s + (m.part_sum ?? 0), 0) / o : null; };

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-fill px-3 py-2.5">
      <p className="text-[12px] text-mute">{label}</p>
      <p className="text-[20px] font-bold tabular-nums">{value}</p>
      {sub && <div className="text-[12px] tabular-nums text-mute">{sub}</div>}
    </div>
  );
}

/** 막대 12개 — 전년 동기는 뒤에 옅은 막대로 겹침 */
function Bars({ months, val, prev, fmt }: { months: TrendMonth[]; val: (m: TrendMonth) => number; prev?: (m: TrendMonth) => number | undefined; fmt: (n: number) => string }) {
  const [pick, setPick] = useState<string | null>(null);
  const max = Math.max(1, ...months.map((m) => Math.max(val(m), prev?.(m) ?? 0)));
  const cur = months.find((m) => m.ym === pick) ?? months.at(-1)!;
  const pv = prev?.(cur);
  return (
    <div className="mt-4">
      <p className="mb-2 flex items-baseline gap-2 text-[13px] tabular-nums">
        <b className="font-semibold">{Number(cur.ym.slice(2, 4))}.{mon(cur.ym)}월 {fmt(val(cur))}</b>
        {pv != null && pv > 0 && <span className="text-mute">전년 동기 {fmt(pv)}</span>}
      </p>
      <div className="flex h-24 items-end gap-1">
        {months.map((m) => {
          const p = prev?.(m);
          return (
            <button key={m.ym} type="button" onClick={() => setPick(m.ym)} aria-label={`${mon(m.ym)}월`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
              <div className="relative flex w-full flex-1 items-end justify-center">
                {p != null && p > 0 && <div className="absolute bottom-0 w-full rounded-t bg-line" style={{ height: `${(p / max) * 100}%` }} />}
                <div className={`relative w-3/5 rounded-t ${m.ym === cur.ym ? 'bg-brand' : 'bg-brand-tint'}`} style={{ height: `${Math.max(2, (val(m) / max) * 100)}%` }} />
              </div>
              <span className={`text-[10px] tabular-nums ${m.ym === cur.ym ? 'font-semibold text-ink' : 'text-mute'}`}>{mon(m.ym)}</span>
            </button>
          );
        })}
      </div>
      {prev && <p className="mt-2 flex gap-3 text-[11px] text-mute"><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-brand-tint" />최근 12개월</span><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-line" />전년 동기</span></p>}
    </div>
  );
}

export function MarketFlowView({ d, seg }: { d: Missed | null | undefined; seg: string | null }) {
  const [t, setT] = useState<{ ready: boolean; months: TrendMonth[] } | null | undefined>(undefined);
  useEffect(() => { setT(undefined); fetchMarketTrend(seg).then(setT).catch(() => setT(null)); }, [seg]);
  const [metric, setMetric] = useState<'amount' | 'part'>('amount');
  if (d === undefined && t === undefined) return <LoadingBox className="h-48" />;

  const share = d && d.total ? d.joined / d.total : null;
  // 이번 달은 덜 찬 달이라 빼고 최근 12개월 · 전년 동기는 같은 달 (24개월 보관 — 079)
  const thisYm = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7);
  const all = t?.ready ? t.months.filter((x) => x.ym < thisYm) : [];
  const byYm = new Map(all.map((m) => [m.ym, m]));
  const months = all.slice(-12);
  const prior = months.map((m) => byYm.get(prevYm(m.ym))).filter(Boolean) as TrendMonth[];
  const hasPrev = prior.length >= 6;
  const last = months.at(-1);
  const lastPrev = last ? byYm.get(prevYm(last.ym)) : undefined;

  // 성수기 — 달력 월별 평균 공고 수 상위 3개 (12개월 이상 있을 때)
  const peaks = (() => {
    if (all.length < 12) return [];
    const by = new Map<number, number[]>();
    for (const m of all) by.set(mon(m.ym), [...(by.get(mon(m.ym)) ?? []), m.n]);
    const avg = [...by].map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length] as const);
    const overall = avg.reduce((s, [, v]) => s + v, 0) / avg.length;
    return avg.sort((a, b) => b[1] - a[1]).slice(0, 3).filter(([, v]) => v >= overall * 1.2).map(([k, v]) => ({ m: k, x: v / overall }));
  })();

  // 시장 규모·경쟁 강도 (079 전이면 값이 0 → 카드 숨김)
  const hasAmt = months.some((m) => (m.amount ?? 0) > 0);
  const hasPart = months.some((m) => (m.opened ?? 0) > 0);
  const amt12 = months.reduce((s, m) => s + (m.amount ?? 0), 0);
  const amtPrev = prior.reduce((s, m) => s + (m.amount ?? 0), 0);
  const part12 = avgPart(months), partPrev = avgPart(prior);

  return (
    <div className="space-y-3 lg:space-y-4">
      <Card title={<span className="flex items-center gap-1">시장 흐름<Tip title="시장 흐름">우리 시장은 최근 3년 우리가 투찰한 공고의 품목·분류·업종입니다(추천 설정이 아니라 투찰 이력 기준). 참가율은 최근 {d?.days ?? 90}일 우리 시장 개찰 중 {(d?.v ?? 0) >= 3 ? '소재지·업종으로 참가할 수 있었던 공고에' : ''} 우리가 투찰한 비율입니다. 월별 공고는 지역과 관계없이 시장 전체입니다. 월별 막대는 공고 게시 기준이며 이번 달(집계 중)은 뺍니다. 옅은 막대는 전년 동기입니다. 막대를 누르면 그 달 숫자를 봅니다.</Tip></span>}>
        <div className="grid grid-cols-2 gap-2">
          <Tile label={`참가율 · 최근 ${d?.days ?? 90}일`} value={share === null ? '–' : pct(share)}
            sub={d && d.total > 0 ? `${d.joined.toLocaleString()} / ${d.total.toLocaleString()}건` : undefined} />
          <Tile label={`월 공고 · ${last ? `${mon(last.ym)}월` : '최근 달'}`} value={last ? `${last.n.toLocaleString()}건` : '–'}
            sub={last && lastPrev ? <Delta value={chg(last.n, lastPrev.n)} label="전년 동기" /> : undefined} />
        </div>
        {t === undefined ? <LoadingBox className="mt-3 h-24" tone="fill" /> : months.length > 1
          ? <Bars months={months} val={(m) => m.n} prev={hasPrev ? (m) => byYm.get(prevYm(m.ym))?.n : undefined} fmt={(n) => `${n.toLocaleString()}건`} />
          : <p className="mt-3 text-[13px] text-mute">월별 공고 집계 중 · 매일 04:30 갱신</p>}
        {peaks.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
            <span className="flex items-center gap-1 text-[13px] font-semibold">성수기<Tip title="성수기">보관 중인 최근 {all.length}개월의 같은 달 평균 공고 수가 전체 월평균보다 20% 이상 많은 달(최대 3개)입니다. 발주 시기에 맞춰 준비 일정을 잡는 데 참고합니다.</Tip></span>
            {peaks.map((p) => <span key={p.m} className="rounded bg-brand-soft px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-brand">{p.m}월 · 평월 {p.x.toFixed(1)}배</span>)}
          </div>
        )}
      </Card>

      {(hasAmt || hasPart) && (
        <Card title={<span className="flex items-center gap-1">시장 규모 · 경쟁 강도<Tip title="시장 규모 · 경쟁 강도">공고 금액은 우리 시장 공고의 추정가격 합(게시 월 기준)입니다. 평균 참가는 그 달 개찰된 우리 시장 공고의 참가 업체 수 평균(산술평균)입니다. 증감은 그 전 12개월 대비입니다.</Tip></span>}>
          <div className="grid grid-cols-2 gap-2">
            <Tile label="공고 금액 · 12개월" value={hasAmt ? `${fmtShort(amt12)}원` : '–'} sub={hasPrev && amtPrev ? <Delta value={chg(amt12, amtPrev)} label="이전 12개월" /> : undefined} />
            <Tile label="평균 참가 · 12개월" value={part12 ? `${Math.round(part12).toLocaleString()}곳` : '–'} sub={hasPrev && part12 && partPrev ? <Delta value={chg(part12, partPrev)} label="이전 12개월" /> : undefined} />
          </div>
          <div className="mt-3 flex gap-1">
            {hasAmt && <button type="button" onClick={() => setMetric('amount')} className={`h-8 rounded-full px-3 text-[13px] font-semibold ${metric === 'amount' ? 'bg-fill text-ink' : 'text-mute'}`}>공고 금액</button>}
            {hasPart && <button type="button" onClick={() => setMetric('part')} className={`h-8 rounded-full px-3 text-[13px] font-semibold ${metric === 'part' || !hasAmt ? 'bg-fill text-ink' : 'text-mute'}`}>평균 참가</button>}
          </div>
          {metric === 'amount' && hasAmt
            ? <Bars key="a" months={months} val={(m) => m.amount ?? 0} prev={hasPrev ? (m) => byYm.get(prevYm(m.ym))?.amount : undefined} fmt={(n) => `${fmtShort(n)}원`} />
            : <Bars key="p" months={months} val={(m) => (m.opened ? (m.part_sum ?? 0) / m.opened : 0)}
                prev={hasPrev ? (m) => { const p = byYm.get(prevYm(m.ym)); return p?.opened ? (p.part_sum ?? 0) / p.opened : undefined; } : undefined}
                fmt={(n) => `${Math.round(n).toLocaleString()}곳`} />}
        </Card>
      )}

      <UpcomingPlans />
    </div>
  );
}

/** 다가오는 발주 계획 — 이번 달부터 3개월 (우리 품목 기준 · 영업 › 연간 계획과 같은 데이터) */
function UpcomingPlans() {
  const { plans, byYm, isValid, thisYear, thisMonth, hasProducts } = usePlanData();
  if (!hasProducts || !plans?.length) return null;
  const cur = ymKey(thisYear, thisMonth);
  const cells = [0, 1, 2].map((i) => {
    const k = addMonth(cur, i), list = byYm.get(k) ?? [], valid = list.filter(isValid);
    return { k, n: list.length, valid: valid.length, amount: valid.reduce((s, p) => s + Number(p.amount ?? 0), 0) };
  });
  if (!cells.some((c) => c.n)) return null;
  return (
    <Card title={<span className="flex items-center gap-1.5">다가오는 발주 계획<span className="rounded bg-fill px-1.5 py-0.5 text-cap font-semibold text-sub">우리 품목 기준</span>
      <Tip title="다가오는 발주 계획">나라장터 발주계획 중 주요 품목(추천 설정)과 맞는 계획입니다. 유효는 적합도 60% 이상이면서 우리 투찰 금액대 안의 계획이고, 예산은 유효 계획의 합입니다. 시장 흐름(투찰 이력 기준)과 기준이 다릅니다.</Tip></span>}>
      <div className="grid grid-cols-3 gap-2">
        {cells.map((c) => (
          <div key={c.k} className="rounded-xl bg-fill px-3 py-2.5">
            <p className="text-[12px] text-mute">{c.k % 100}월</p>
            <p className="text-[18px] font-bold tabular-nums">{c.valid.toLocaleString()}<span className="text-[13px] font-medium text-mute">건</span></p>
            <p className="text-[12px] tabular-nums text-mute">{c.amount ? `${fmtShort(c.amount)}원` : `전체 ${c.n}건`}</p>
          </div>
        ))}
      </div>
      <Link href="/orgs?view=plan" className="mt-3 flex items-center justify-center gap-0.5 text-[14px] font-semibold text-brand">연간 계획<ChevronRight className="h-4 w-4" /></Link>
    </Card>
  );
}

/* ---------- 미참여 공고 ---------- */

export function MissedView({ d, market }: { d: Missed | null | undefined; market: MyMarket | null | undefined }) {
  const [n, setN] = useState(10);
  const rivals = useMemo(() => new Set((market?.competitors ?? []).map((c) => c.bizno)), [market]);
  if (d === undefined) return <LoadingBox className="h-48" />;
  const can = (d?.v ?? 0) >= 3; // 090: 참가 가능 기준
  if (!d || !d.total) return <p className="rounded-box bg-white px-5 py-10 text-center text-[15px] text-mute">최근 {d?.days ?? 90}일 {can && d?.market_total ? '참가 가능한' : '우리 시장'} 개찰 없음</p>;
  const missed = d.total - d.joined;
  const rivalWins = (d.winners ?? []).filter((w) => rivals.has(w.bizno));
  const rivalWinN = rivalWins.reduce((s, w) => s + w.n, 0);
  const isRival = (b?: number | null) => b != null && rivals.has(b);

  return (
    <div className="space-y-3 lg:space-y-4">
      <Card title={<span className="flex items-center gap-1">미참여 공고<Tip title="미참여 공고">최근 {d.days}일 마감·개찰된 우리 시장(최근 3년 투찰 이력의 품목·분류·업종) 공고 중 {can ? '우리 소재지와 등록 업종으로 참가할 수 있었으나 ' : '우리가 '}투찰하지 않은 공고입니다. {can && '참가 업체가 2곳 이상인 경쟁 입찰만 셉니다. 지사 참가와 공고문의 실적·기술 조건은 반영되지 않습니다. '}평균 참가는 산술평균이고, 주요 경쟁사는 시장 분석의 경쟁사 10곳입니다.</Tip></span>}
        aside={<span className="text-[13px] text-mute">최근 {d.days}일</span>}>
        <div className={`grid gap-2 ${d.winners ? 'grid-cols-3' : 'grid-cols-2'}`}>
          <Tile label="미참여" value={<>{missed.toLocaleString()}<span className="text-[13px] font-medium text-mute">건</span></>} sub={`${can ? '참가 가능' : '전체'} ${d.total.toLocaleString()}건`} />
          <Tile label="평균 참가" value={d.missed_avg_participants != null ? <>{d.missed_avg_participants.toLocaleString()}<span className="text-[13px] font-medium text-mute">곳</span></> : '–'}
            sub={d.joined_avg_participants != null ? `참가 공고 ${d.joined_avg_participants.toLocaleString()}곳` : undefined} />
          {d.winners && <Tile label="경쟁사 낙찰" value={<>{rivalWinN.toLocaleString()}<span className="text-[13px] font-medium text-mute">건</span></>} sub={`${rivalWins.length}곳`} />}
        </div>
        {can && ((d.cannot ?? 0) > 0 || (d.unsure ?? 0) > 0) && (
          <p className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-sub">
            {(d.cannot ?? 0) > 0 && <span className="rounded bg-fill px-1.5 py-0.5 tabular-nums">참가 불가 제외 {d.cannot!.toLocaleString()}건</span>}
            {(d.unsure ?? 0) > 0 && <span className="rounded bg-fill px-1.5 py-0.5 tabular-nums">확인 필요 제외 {d.unsure!.toLocaleString()}건</span>}
            <Tip title="제외한 공고">참가 불가는 지역 제한이나 업종(면허) 제한에 우리 회사가 해당하지 않는 공고입니다. 확인 필요는 다른 시·도 업체와 공동수급해야 하는 지역의무 공동도급 공사, 지명경쟁, 제한 내용·회사 정보가 부족해 판정할 수 없는 공고입니다.</Tip>
          </p>
        )}
        {d.missed_avg_participants != null && d.joined_avg_participants != null && d.joined_avg_participants > 0 && (() => {
          const r = d.missed_avg_participants / d.joined_avg_participants;
          if (r > 0.8 && r < 1.25) return null;
          return <p className="mt-3"><span className={`rounded px-1.5 py-0.5 text-[12px] font-semibold ${r <= 0.8 ? 'bg-ok-soft text-ok' : 'bg-fill text-sub'}`}>
            {r <= 0.8 ? `미참여 공고 경쟁 ${Math.round((1 - r) * 100)}% 낮음` : `미참여 공고 경쟁 ${Math.round((r - 1) * 100)}% 높음`}</span></p>;
        })()}
      </Card>

      {d.recent.length > 0 && (
        <Card title="미참여 공고 목록" aside={<span className="text-[13px] tabular-nums text-mute">최근 {d.recent.length}건</span>}>
          <ul className="-mt-1 divide-y divide-line">
            {d.recent.slice(0, n).map((r) => (
              <li key={r.opening_id}>
                <Link href={`/analysis/${r.opening_id}`} className="block py-3 hover:opacity-80">
                  <p className="line-clamp-2 text-[14px] font-medium leading-snug">{r.title}</p>
                  <p className="mt-1 truncate text-[12px] tabular-nums text-mute">{fmtDate(new Date(r.opened_at))}{r.participants ? ` · ${r.participants.toLocaleString()}곳 참가` : ''} · {r.org}</p>
                  {r.winner && (
                    <p className="mt-1 flex items-center gap-1 text-[12px]">
                      <span className="text-mute">낙찰</span><span className="truncate text-sub">{r.winner}</span>
                      {isRival(r.winner_bizno) && <span className="shrink-0 rounded bg-caution-soft px-1.5 py-0.5 text-cap font-semibold text-caution">주요 경쟁사</span>}
                    </p>
                  )}
                </Link>
              </li>
            ))}
          </ul>
          {d.recent.length > n && <button type="button" onClick={() => setN((v) => v + 10)} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">{d.recent.length - n}건 더 보기</button>}
        </Card>
      )}

      {d.open_now > 0 && (
        <Card title={can ? '진행 중 공고 · 참가 가능' : '진행 중 공고'} aside={<span className="text-[13px] tabular-nums text-mute">{d.open_now.toLocaleString()}건</span>}>
          <ul className="-mt-1 divide-y divide-line">
            {d.open_list.map((o) => (
              <li key={o.id}>
                <Link href={`/bids/${o.id}`} className="flex items-baseline justify-between gap-3 py-3 text-[14px] hover:opacity-80">
                  <span className="min-w-0 truncate">{o.title}</span>
                  <span className="shrink-0 text-[12px] text-mute">{fmtDate(new Date(o.closes_at))} 마감</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {d.missed_orgs.length > 0 && (
        <Link href="/orgs?view=prospects&chip=missed" className="flex items-center gap-2 rounded-box bg-white px-5 py-4 hover:opacity-80">
          <span className="flex-1 text-[15px] font-semibold">미참여 기관 전체<span className="ml-1.5 text-[13px] font-normal text-mute">영업 › 신규 발주처</span></span>
          <ChevronRight className="h-5 w-5 text-mute" />
        </Link>
      )}
    </div>
  );
}

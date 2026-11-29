'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Lock } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { LoadingBox } from '@/components/loading';
import { fmtShort } from '@/lib/format';
import { fetchMissed, fetchMyMarket, type Missed, type MyMarket } from '@/lib/analysis';
import { useJudged, useStore } from '@/lib/store';
import { useSoon } from '@/app/bids/soon';
import type { SalesContract } from '@/lib/sales';

/*
 * 영업 신호 카드 (2026-11-29 영업 개편 확정안)
 *  ② 경쟁사 시장 — 경쟁사 2곳 이상이 들어갔는데 우리는 0건인 기관 (my_market.other_markets, 회사 확인 회원)
 *  ③ 놓친 기관 — 우리 시장 공고를 많이 냈는데 우리가 안 들어간 기관 (my_missed.missed_orgs, 회사 확인 회원)
 *  ④ 작년 이맘때 구매 — 1년 전 오늘부터 6주 사이 우리 품목을 산 기관 (영업 계약 목록, 061)
 *  ⑤ 사전규격 기관 — 우리 일과 맞는 사전규격을 낸 기관 (공고 › 곧 나올과 같은 기준)
 *  화면은 이름표 + 숫자, 설명은 ⓘ. 행을 누르면 기관 화면, '지금 공고 N'을 누르면 그 기관 공고
 */

const ROWS = 5;
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const shiftDay = (d: string, n: number) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);
const md = (d: string) => `${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}`;

/** 지금 열린 공고 수 — 기관 이름(수요기관·공고기관) 기준 */
function useOpenByOrg() {
  const judged = useJudged();
  return useMemo(() => {
    const m = new Map<string, number>();
    for (const j of judged ?? []) {
      if (j.notice.d < 0) continue;
      for (const k of new Set([j.notice.demandOrg ?? j.notice.org, j.notice.org])) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [judged]);
}

function Row({ org, tag, badges, open }: { org: string; tag?: string | null; badges: (string | null | false | undefined)[]; open?: number }) {
  return (
    <li className="flex items-center gap-2 py-2.5">
      <Link href={`/orgs?name=${encodeURIComponent(org)}`} className="min-w-0 flex-1 hover:opacity-80">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[15px] font-semibold">{org}</span>
          {tag && <span className="shrink-0 rounded bg-fill px-1.5 py-0.5 text-[11px] text-mute">{tag}</span>}
        </span>
        <span className="mt-1 flex flex-wrap gap-1">
          {badges.filter(Boolean).map((b) => <span key={b as string} className="whitespace-nowrap rounded bg-fill px-1.5 py-0.5 text-[12px] tabular-nums text-sub">{b}</span>)}
        </span>
      </Link>
      {open ? (
        <Link href={`/bids?tab=all&org=${encodeURIComponent(org)}`} className="flex shrink-0 items-center whitespace-nowrap rounded-btn bg-brand-soft px-2.5 py-1.5 text-[13px] font-semibold text-brand">
          지금 공고 {open}<ChevronRight className="h-3.5 w-3.5" />
        </Link>
      ) : <ChevronRight className="h-4 w-4 shrink-0 text-mute" />}
    </li>
  );
}

function More({ n, all, onClick }: { n: number; all: boolean; onClick: () => void }) {
  if (n <= ROWS) return null;
  return <button type="button" onClick={onClick} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">{all ? '접기' : `${n - ROWS}곳 더 보기`}</button>;
}

/** ②·③ — 회사 확인 회원만 (사업자번호로 경쟁사·우리 시장을 계산) */
export function RivalSignals() {
  const { competition } = useStore();
  const openByOrg = useOpenByOrg();
  const [m, setM] = useState<MyMarket | null | undefined>(undefined);
  const [miss, setMiss] = useState<Missed | null | undefined>(undefined);
  const [allR, setAllR] = useState(false);
  const [allM, setAllM] = useState(false);

  useEffect(() => {
    fetchMyMarket(3).then(setM).catch(() => setM(null));
    fetchMissed(null, 90).then(setMiss).catch(() => setMiss(null));
  }, []);

  if (m === undefined) return <LoadingBox className="h-32" />;
  if (!m?.verified) {
    return (
      <Link href="/mypage?verify=1" className="flex items-center gap-3 rounded-box bg-white px-5 py-4 hover:bg-white/70">
        <Lock className="h-4 w-4 shrink-0 text-mute" />
        <span className="flex-1 text-[15px]"><b className="font-semibold">경쟁사 시장 · 놓친 기관</b><span className="ml-1.5 text-[13px] text-mute">회사 확인 후 열림</span></span>
        <ChevronRight className="h-5 w-5 text-mute" />
      </Link>
    );
  }

  const rivals = m.other_markets ?? [];
  const missed = miss?.missed_orgs ?? [];
  return (
    <>
      <Card title="경쟁사 시장" aside={<Tip title="경쟁사 시장">자주 겨루는 회사 2곳 이상이 최근 1년 들어갔지만 우리는 들어간 적 없는 기관이에요. 평균 참가는 이 기관 공고의 참가 업체 수 가운데 값이에요. 경쟁사가 많이 가는 곳은 경쟁이 센 곳일 수도 있어요.</Tip>}>
        {rivals.length ? (
          <>
            <ul className="-my-1 divide-y divide-line">
              {rivals.slice(0, allR ? 20 : ROWS).map((o) => {
                const c = competition?.byOrg.get(`${o.org}|${o.type}`);
                return <Row key={`${o.org}|${o.type}`} org={o.org} tag={o.type} open={openByOrg.get(o.org)}
                  badges={[`경쟁사 ${o.firms}곳`, o.wins != null && `경쟁사 낙찰 ${o.wins}`, `공고 ${o.openings}건`, c && `평균 참가 ${c.median}곳`]} />;
              })}
            </ul>
            <More n={rivals.length} all={allR} onClick={() => setAllR((v) => !v)} />
          </>
        ) : <p className="py-4 text-center text-[14px] text-mute">경쟁사 시장 없음</p>}
      </Card>

      <Card title="놓친 기관" aside={<Tip title="놓친 기관">최근 90일 우리 시장(우리가 투찰한 품목·분류) 공고를 냈는데 우리가 들어가지 않은 기관이에요. 많이 놓친 순이에요.</Tip>}>
        {miss === undefined ? <LoadingBox className="h-24" tone="fill" /> : missed.length ? (
          <>
            <ul className="-my-1 divide-y divide-line">
              {missed.slice(0, allM ? 20 : ROWS).map((o) => (
                <Row key={o.org} org={o.org} open={openByOrg.get(o.org)}
                  badges={[`놓친 공고 ${o.n}건`, o.avg_participants != null && `평균 참가 ${o.avg_participants}곳`]} />
              ))}
            </ul>
            <More n={missed.length} all={allM} onClick={() => setAllM((v) => !v)} />
          </>
        ) : <p className="py-4 text-center text-[14px] text-mute">놓친 기관 없음</p>}
      </Card>
    </>
  );
}

/** ④ 작년 이맘때 구매 — 1년 전 오늘 ~ 6주 뒤 계약 (061 미리 계산에 담김) */
export function LastYearCard({ list }: { list: SalesContract[] }) {
  const [all, setAll] = useState(false);
  const today = kstToday();
  const from = shiftDay(today, -365), to = shiftDay(today, -320);
  const orgs = useMemo(() => {
    const m = new Map<string, { org: string; kind: string | null; n: number; amount: number; title: string }>();
    for (const c of list) {
      if (!c.date || c.date < from || c.date > to) continue;
      const o = m.get(c.buyer) ?? { org: c.buyer, kind: c.buyerKind, n: 0, amount: 0, title: c.title };
      o.n++; o.amount += c.amount;
      m.set(c.buyer, o);
    }
    return [...m.values()].sort((a, b) => b.n - a.n || b.amount - a.amount);
  }, [list, from, to]);
  const openByOrg = useOpenByOrg();
  if (!orgs.length) return null;
  return (
    <Card title={<span className="flex items-center gap-1.5">작년 이맘때 구매<span className="rounded bg-fill px-1.5 py-0.5 text-[11px] font-medium text-mute">{md(from)}~{md(to)}</span></span>}
      aside={<Tip title="작년 이맘때 구매">작년 오늘부터 6주 사이에 우리 품목을 산 기관이에요. 비교할 수 있는 해가 아직 1년뿐이라 해마다 사는지는 알 수 없어요.</Tip>}>
      <ul className="-my-1 divide-y divide-line">
        {orgs.slice(0, all ? 20 : ROWS).map((o) => (
          <Row key={o.org} org={o.org} tag={o.kind} open={openByOrg.get(o.org)} badges={[`${o.n}건`, o.amount > 0 && `${fmtShort(o.amount)}원`]} />
        ))}
      </ul>
      <More n={orgs.length} all={all} onClick={() => setAll((v) => !v)} />
    </Card>
  );
}

/** ⑤ 사전규격 기관 — 공고 › 곧 나올과 같은 '우리 일과 맞는' 사전규격, 기관별로 */
export function PrespecOrgsCard() {
  const { matches } = useSoon();
  const [all, setAll] = useState(false);
  const orgs = useMemo(() => {
    const m = new Map<string, { org: string; n: number; budget: number }>();
    for (const { p } of matches ?? []) {
      if (p.status === 'closed' || p.status === 'noticed') continue;
      const org = p.demandOrg || p.org;
      if (!org) continue;
      const o = m.get(org) ?? { org, n: 0, budget: 0 };
      o.n++; o.budget += p.budget ?? 0;
      m.set(org, o);
    }
    return [...m.values()].sort((a, b) => b.n - a.n || b.budget - a.budget);
  }, [matches]);
  if (matches === null) return <LoadingBox className="h-24" />;
  if (!orgs.length) return null;
  return (
    <Card title="사전규격 기관" aside={<Tip title="사전규격 기관">정식 공고 전에 규격서를 먼저 공개한, 우리 일과 맞는 사업을 낸 기관이에요. 공고 › 곧 나올에서 사업별로 볼 수 있어요.</Tip>}>
      <ul className="-my-1 divide-y divide-line">
        {orgs.slice(0, all ? 20 : ROWS).map((o) => (
          <Row key={o.org} org={o.org} badges={[`사전규격 ${o.n}건`, o.budget > 0 && `예산 ${fmtShort(o.budget)}원`]} />
        ))}
      </ul>
      <More n={orgs.length} all={all} onClick={() => setAll((v) => !v)} />
      <Link href="/bids?tab=soon" className="mt-2 flex items-center justify-center gap-0.5 text-[14px] font-semibold text-brand">곧 나올 공고<ChevronRight className="h-4 w-4" /></Link>
    </Card>
  );
}

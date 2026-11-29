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
 * 영업 기회 — 카드 하나 + 관점 탭 (2026-11-29 사용자 확정)
 *  카드 네 개가 똑같이 생겨 구분이 안 됨 + 테스트 회사 기준 두 신호 이상 겹치는 기관 1곳/40곳 → 관점은 탭으로 고름
 *  탭: 경쟁사 진출 · 미참여 · 전년 동기 · 사전규격 (건수 표시)
 *   · 경쟁사 진출 — 자주 겨루는 회사 2곳 이상이 최근 1년 들어갔는데 우리는 0건 (my_market.other_markets, 회사 확인 회원)
 *   · 미참여 — 최근 90일 우리 시장 공고를 냈는데 우리가 들어가지 않은 기관 (my_missed.missed_orgs, 회사 확인 회원)
 *   · 전년 동기 — 1년 전 오늘부터 6주 사이 우리 품목을 산 기관 (영업 계약 목록, 061)
 *   · 사전규격 — 우리 일과 맞는 사전규격을 낸 기관 (공고 › 곧 나올과 같은 기준)
 *  한 줄 = 기관 · 유형 / 핵심 숫자 하나 굵게 / 보조 숫자는 회색 글씨 · 오른쪽 '진행 공고 N'
 */

type TabKey = 'rival' | 'missed' | 'prior' | 'prespec';
interface Opp { org: string; tag?: string | null; key: string; sub: string[] }

const ROWS = 5;
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const shiftDay = (d: string, n: number) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);
const md = (d: string) => `${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}`;

const TIPS: Record<TabKey, string> = {
  rival: '자주 겨루는 회사 2곳 이상이 최근 1년 들어갔지만 우리는 들어간 적 없는 기관이에요. 평균 참가는 이 기관 공고의 참가 업체 수 가운데 값이에요. 경쟁사가 많은 곳은 경쟁이 센 곳일 수도 있어요.',
  missed: '최근 90일 우리 시장(우리가 투찰한 품목·분류) 공고를 냈는데 우리가 참여하지 않은 기관이에요. 미참여 공고가 많은 순이에요.',
  prior: '전년 같은 날부터 6주 사이에 우리 품목을 계약한 기관이에요. 비교할 수 있는 해가 아직 1년뿐이라 해마다 사는지는 알 수 없어요.',
  prespec: '정식 공고 전에 규격서를 먼저 공개한, 우리 일과 맞는 사업을 낸 기관이에요. 공고 › 곧 나올에서 사업별로 볼 수 있어요.',
};

/** 진행 공고 수 — 기관 이름(수요기관·공고기관) 기준 */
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

function Row({ o, open }: { o: Opp; open?: number }) {
  return (
    <li className="flex items-center gap-2 py-3">
      <Link href={`/orgs?name=${encodeURIComponent(o.org)}`} className="min-w-0 flex-1 hover:opacity-80">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[15px] font-semibold">{o.org}</span>
          {o.tag && <span className="shrink-0 rounded bg-fill px-1.5 py-0.5 text-[11px] text-mute">{o.tag}</span>}
        </span>
        <span className="mt-0.5 block text-[14px] font-bold tabular-nums text-ink">{o.key}</span>
        {o.sub.length > 0 && <span className="block truncate text-[12px] tabular-nums text-mute">{o.sub.join(' · ')}</span>}
      </Link>
      {open ? (
        <Link href={`/bids?tab=all&org=${encodeURIComponent(o.org)}`} className="flex shrink-0 items-center whitespace-nowrap rounded-btn bg-brand-soft px-2.5 py-1.5 text-[13px] font-semibold text-brand">
          진행 공고 {open}<ChevronRight className="h-3.5 w-3.5" />
        </Link>
      ) : <ChevronRight className="h-4 w-4 shrink-0 text-mute" />}
    </li>
  );
}

/** 영업 기회 — 관점 탭 네 개를 한 카드에 */
export function OpportunityCard({ list }: { list: SalesContract[] }) {
  const { competition } = useStore();
  const openByOrg = useOpenByOrg();
  const { matches } = useSoon();
  const [m, setM] = useState<MyMarket | null | undefined>(undefined);
  const [miss, setMiss] = useState<Missed | null | undefined>(undefined);
  const [tab, setTab] = useState<TabKey | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    fetchMyMarket(3).then(setM).catch(() => setM(null));
    fetchMissed(null, 90).then(setMiss).catch(() => setMiss(null));
  }, []);
  const verified = !!m?.verified;

  const today = kstToday();
  const from = shiftDay(today, -365), to = shiftDay(today, -320);

  const data = useMemo<Record<TabKey, Opp[] | null>>(() => {
    const rival: Opp[] | null = m === undefined ? null : (m?.other_markets ?? []).map((o) => {
      const c = competition?.byOrg.get(`${o.org}|${o.type}`);
      return { org: o.org, tag: o.type, key: `경쟁사 ${o.firms}곳`,
        sub: [o.wins != null ? `경쟁사 낙찰 ${o.wins}` : '', `공고 ${o.openings}건`, c ? `평균 참가 ${c.median}곳` : ''].filter(Boolean) };
    });
    const missed: Opp[] | null = miss === undefined ? null : (miss?.missed_orgs ?? []).map((o) => ({
      org: o.org, key: `미참여 공고 ${o.n}건`, sub: o.avg_participants != null ? [`평균 참가 ${o.avg_participants}곳`] : [] }));
    const pm = new Map<string, { org: string; kind: string | null; n: number; amount: number }>();
    for (const c of list) {
      if (!c.date || c.date < from || c.date > to) continue;
      const o = pm.get(c.buyer) ?? { org: c.buyer, kind: c.buyerKind, n: 0, amount: 0 };
      o.n++; o.amount += c.amount; pm.set(c.buyer, o);
    }
    const prior: Opp[] = [...pm.values()].sort((a, b) => b.n - a.n || b.amount - a.amount)
      .map((o) => ({ org: o.org, tag: o.kind, key: `계약 ${o.n}건`, sub: o.amount > 0 ? [`${fmtShort(o.amount)}원`] : [] }));
    let prespec: Opp[] | null = null;
    if (matches) {
      const sm = new Map<string, { org: string; n: number; budget: number }>();
      for (const { p } of matches) {
        if (p.status === 'closed' || p.status === 'noticed') continue;
        const org = p.demandOrg || p.org; if (!org) continue;
        const o = sm.get(org) ?? { org, n: 0, budget: 0 };
        o.n++; o.budget += p.budget ?? 0; sm.set(org, o);
      }
      prespec = [...sm.values()].sort((a, b) => b.n - a.n || b.budget - a.budget)
        .map((o) => ({ org: o.org, key: `사전규격 ${o.n}건`, sub: o.budget > 0 ? [`예산 ${fmtShort(o.budget)}원`] : [] }));
    }
    return { rival, missed, prior, prespec };
  }, [m, miss, list, matches, competition, from, to]);

  const tabs: { k: TabKey; label: string; locked?: boolean }[] = [
    { k: 'rival', label: '경쟁사 진출', locked: m !== undefined && !verified },
    { k: 'missed', label: '미참여', locked: m !== undefined && !verified },
    { k: 'prior', label: '전년 동기' },
    { k: 'prespec', label: '사전규격' },
  ];
  // 처음 여는 탭 — 회사 확인 회원은 경쟁사 진출, 아니면 건수가 있는 첫 탭
  const first: TabKey = m === undefined ? 'rival' : tabs.find((t) => !t.locked && (data[t.k]?.length ?? 0) > 0)?.k ?? 'prior';
  const cur = tab ?? first;
  const curTab = tabs.find((t) => t.k === cur)!;
  const rows = data[cur];

  return (
    <Card title="영업 기회" aside={<Tip title={curTab.label}>{TIPS[cur]}</Tip>}>
      <div role="tablist" className="no-scrollbar -mx-5 mb-1 flex gap-1.5 overflow-x-auto px-5 lg:mx-0 lg:px-0">
        {tabs.map((t) => {
          const on = t.k === cur;
          const n = data[t.k]?.length;
          return (
            <button key={t.k} type="button" role="tab" aria-selected={on} onClick={() => { setTab(t.k); setAll(false); }}
              className={`flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3.5 text-[14px] font-semibold transition ${on ? 'bg-ink text-white' : 'bg-white text-sub ring-1 ring-line'}`}>
              {t.locked && <Lock className="h-3.5 w-3.5" />}{t.label}
              {!t.locked && n != null && <span className={`tabular-nums ${on ? 'text-white/70' : 'text-mute'}`}>{n.toLocaleString()}</span>}
            </button>
          );
        })}
      </div>
      {cur === 'prior' && <p className="mb-1 mt-2 text-[12px] tabular-nums text-mute">{md(from)}~{md(to)} (전년)</p>}

      {curTab.locked ? (
        <Link href="/mypage?verify=1" className="mt-3 flex items-center gap-2 rounded-xl bg-fill px-4 py-3 text-[14px] hover:opacity-80">
          <Lock className="h-4 w-4 text-mute" /><span className="flex-1 font-semibold">회사 확인 후 열림</span><ChevronRight className="h-4 w-4 text-mute" />
        </Link>
      ) : rows === null ? <LoadingBox className="mt-3 h-24" tone="fill" /> : rows.length ? (
        <>
          <ul className="divide-y divide-line">
            {rows.slice(0, all ? 20 : ROWS).map((o) => <Row key={`${o.org}|${o.tag ?? ''}`} o={o} open={openByOrg.get(o.org)} />)}
          </ul>
          {rows.length > ROWS && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">
              {all ? '접기' : `${Math.min(rows.length, 20) - ROWS}곳 더 보기`}
            </button>
          )}
          {cur === 'prespec' && <Link href="/bids?tab=soon" className="mt-2 flex items-center justify-center gap-0.5 text-[14px] font-semibold text-brand">곧 나올 공고<ChevronRight className="h-4 w-4" /></Link>}
        </>
      ) : <p className="py-6 text-center text-[14px] text-mute">해당 기관 없음</p>}
    </Card>
  );
}

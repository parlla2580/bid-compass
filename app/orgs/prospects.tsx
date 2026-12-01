'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Lock } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { LoadingBox } from '@/components/loading';
import { fmtShort } from '@/lib/format';
import { fetchMissed, fetchMyBidList, fetchMyMarket, type Missed, type MyBidItem, type MyMarket } from '@/lib/analysis';
import { useJudged } from '@/lib/store';
import { useInbox } from '@/lib/inbox';
import { useSoon } from '@/app/bids/soon';
import { ymKey } from '@/lib/plans';
import { usePlanData } from './plan';
import { SaveBtn } from './sales';

/*
 * 신규 발주처 (2026-12-01 사용자 확정) — "아직 거래가 없지만 우리 품목을 살 기관"
 *  이유: 경쟁사 진출 · 미참여 공고 · 발주 계획(유효) · 사전규격
 *  거래 관계(회사 확인 회원, 최근 3년 개찰 기준): 낙찰한 기관 = 기존 거래처 → 기본은 숨기고 '기존 거래처 포함' 토글로
 *   (사용자: 한 기관이 공고를 여러 건 내니 낙찰 기관을 아예 빼는 건 맞지 않음 → 숨김 + 토글)
 *   투찰만 하고 진 기관은 그대로 두고 '투찰 N회 · 낙찰 0' 배지
 *  정렬: 진행 공고 있음 → 이유 개수 → 금액(유효 발주 계획)
 */

type Reason = 'rival' | 'missed' | 'plan' | 'prespec';
const CHIPS: { k: Reason | 'all'; label: string; verified?: boolean }[] = [
  { k: 'all', label: '전체' }, { k: 'rival', label: '경쟁사 진출', verified: true }, { k: 'missed', label: '미참여 공고', verified: true },
  { k: 'plan', label: '발주 계획' }, { k: 'prespec', label: '사전규격' },
];
const PAGE = 20;

interface Prospect { org: string; badges: { k: Reason; text: string }[]; open: number; value: number; bids: number; wins: number }

export function ProspectsView({ chip: chip0 }: { chip?: string | null }) {
  const judged = useJudged();
  const { isSavedOrg, saveOrg, unsaveOrg } = useInbox();
  const { matches } = useSoon();
  const { plans, isValid, thisYear, thisMonth } = usePlanData();
  const [chip, setChip] = useState<Reason | 'all'>(CHIPS.some((c) => c.k === chip0) ? (chip0 as Reason) : 'all');
  const [withExisting, setWithExisting] = useState(false);
  const [n, setN] = useState(PAGE);
  const [m, setM] = useState<MyMarket | null | undefined>(undefined);
  const [miss, setMiss] = useState<Missed | null | undefined>(undefined);
  const [bids, setBids] = useState<MyBidItem[] | null | undefined>(undefined);
  useEffect(() => {
    fetchMyMarket(3).then(setM).catch(() => setM(null));
    fetchMissed(null, 90).then(setMiss).catch(() => setMiss(null));
    fetchMyBidList().then(setBids).catch(() => setBids(null));
  }, []);
  const verified = !!m?.verified;

  const all = useMemo(() => {
    const map = new Map<string, Prospect>();
    const get = (org: string) => { let t = map.get(org); if (!t) { t = { org, badges: [], open: 0, value: 0, bids: 0, wins: 0 }; map.set(org, t); } return t; };
    for (const o of m?.other_markets ?? []) get(o.org).badges.push({ k: 'rival', text: `경쟁사 진출 · 경쟁사 ${o.firms}곳` });
    for (const o of miss?.missed_orgs ?? []) get(o.org).badges.push({ k: 'missed', text: `미참여 공고 ${o.n}건` });
    const cur = ymKey(thisYear, thisMonth);
    const pm = new Map<string, { n: number; amt: number }>();
    for (const p of plans ?? []) {
      if (!p.org || !p.order_year || !p.order_month || ymKey(p.order_year, p.order_month) < cur || !isValid(p)) continue;
      const x = pm.get(p.org) ?? { n: 0, amt: 0 }; x.n++; x.amt += Number(p.amount ?? 0); pm.set(p.org, x);
    }
    for (const [org, x] of pm) { const t = get(org); t.badges.push({ k: 'plan', text: `발주 계획 ${x.n}건 · ${fmtShort(x.amt)}원` }); t.value += x.amt; }
    const sp = new Map<string, number>();
    for (const { p } of matches ?? []) {
      if (p.status !== 'opinion' && p.status !== 'waiting') continue;
      const org = p.demandOrg || p.org; if (org) sp.set(org, (sp.get(org) ?? 0) + 1);
    }
    for (const [org, c] of sp) get(org).badges.push({ k: 'prespec', text: `사전규격 ${c}건` });
    // 거래 관계 — 우리 투찰 이력(최근 3년 개찰)
    for (const b of bids ?? []) { const t = map.get(b.org ?? ''); if (!t) continue; t.bids++; if (b.won) t.wins++; }
    const open = new Map<string, number>();
    for (const j of judged ?? []) { if (j.notice.d < 0) continue; for (const k of new Set([j.notice.demandOrg ?? j.notice.org, j.notice.org])) open.set(k, (open.get(k) ?? 0) + 1); }
    for (const t of map.values()) t.open = open.get(t.org) ?? 0;
    return [...map.values()].sort((a, b) => Number(b.open > 0) - Number(a.open > 0) || b.badges.length - a.badges.length || b.value - a.value);
  }, [m, miss, plans, isValid, matches, bids, judged, thisYear, thisMonth]);

  const existing = all.filter((t) => t.wins > 0).length;
  const base = withExisting ? all : all.filter((t) => t.wins === 0);
  const counts: Record<string, number> = { all: base.length };
  for (const t of base) for (const b of t.badges) counts[b.k] = (counts[b.k] ?? 0) + 1;
  const rows = chip === 'all' ? base : base.filter((t) => t.badges.some((b) => b.k === chip));
  const loading = plans === undefined && m === undefined;
  const lockedChip = CHIPS.find((c) => c.k === chip)?.verified && m !== undefined && !verified;

  return (
    <section className="space-y-3 lg:space-y-4">
      <Card title={
        <span className="flex items-center gap-1">신규 발주처
          <Tip title="신규 발주처">우리 회사가 아직 낙찰한 적 없는 기관 중 우리 품목을 살 가능성이 높은 곳이에요. 경쟁사가 투찰한 기관, 우리 품목 공고를 냈지만 우리가 들어가지 않은 기관, 발주계획·사전규격을 낸 기관을 모았어요. 거래 이력은 최근 3년 개찰 기준이고, 이미 낙찰한 기관은 「기존 거래처 포함」으로 함께 볼 수 있어요.</Tip>
        </span>}
        aside={<span className="text-[13px] tabular-nums text-mute">{rows.length.toLocaleString()}곳</span>}>
        <p className="-mt-2 mb-3 flex flex-wrap items-center gap-1.5 text-[12px] text-mute">
          <span>{verified ? '낙찰 이력 0건' : '거래 이력 확인 불가 · 회사 확인 전'}</span><span>·</span><span>진행 공고 → 이유 개수 → 발주 계획 금액 순</span>
        </p>
        <div role="tablist" className="no-scrollbar -mx-5 mb-2 flex gap-1.5 overflow-x-auto px-5 lg:mx-0 lg:flex-wrap lg:px-0">
          {CHIPS.map((c) => {
            const locked = c.verified && m !== undefined && !verified;
            const on = chip === c.k;
            return (
              <button key={c.k} type="button" role="tab" aria-selected={on} onClick={() => { setChip(c.k); setN(PAGE); }}
                className={`flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold ${on ? 'bg-ink text-white' : 'bg-white text-sub ring-1 ring-line'}`}>
                {locked && <Lock className="h-3.5 w-3.5" />}{c.label}
                {!locked && counts[c.k] != null && <span className={`tabular-nums ${on ? 'text-white/70' : 'text-mute'}`}>{counts[c.k].toLocaleString()}</span>}
              </button>
            );
          })}
        </div>
        {verified && existing > 0 && (
          <label className="mb-2 flex cursor-pointer items-center gap-2 text-[13px] text-sub">
            <input type="checkbox" checked={withExisting} onChange={(e) => { setWithExisting(e.target.checked); setN(PAGE); }} className="h-4 w-4 accent-brand" />
            기존 거래처 포함 <span className="tabular-nums text-mute">{existing}</span>
          </label>
        )}

        {lockedChip ? (
          <Link href="/mypage?verify=1" className="flex items-center gap-2 rounded-xl bg-fill px-4 py-3 text-[14px] hover:opacity-80">
            <Lock className="h-4 w-4 text-mute" /><span className="flex-1 font-semibold">회사 확인 후 열림</span><ChevronRight className="h-4 w-4 text-mute" />
          </Link>
        ) : loading ? <LoadingBox className="h-40" tone="fill" /> : rows.length ? (
          <>
            <ul className="divide-y divide-line">
              {rows.slice(0, n).map((t) => (
                <li key={t.org} className="flex items-start gap-2 py-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/orgs?name=${encodeURIComponent(t.org)}`} className="flex items-center gap-1 hover:opacity-80">
                      <span className="truncate text-[15px] font-semibold">{t.org}</span><ChevronRight className="h-4 w-4 shrink-0 text-mute" />
                    </Link>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {t.open > 0 && <Link href={`/bids?tab=all&org=${encodeURIComponent(t.org)}`} className="whitespace-nowrap rounded bg-brand-soft px-1.5 py-0.5 text-[12px] font-semibold text-brand">진행 공고 {t.open} ›</Link>}
                      {t.badges.map((b) => <span key={b.k} className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] tabular-nums ${b.k === chip ? 'bg-ink text-white' : 'bg-fill text-sub'}`}>{b.text}</span>)}
                      {t.wins > 0 ? <span className="whitespace-nowrap rounded border border-line px-1.5 py-0.5 text-[12px] tabular-nums text-mute">기존 거래 · 낙찰 {t.wins}회</span>
                        : t.bids > 0 ? <span className="whitespace-nowrap rounded border border-line px-1.5 py-0.5 text-[12px] tabular-nums text-mute">투찰 {t.bids}회 · 낙찰 0</span> : null}
                    </div>
                  </div>
                  <SaveBtn saved={isSavedOrg(t.org)} onSave={() => (isSavedOrg(t.org) ? unsaveOrg(t.org) : saveOrg({ org: t.org, kind: null, watch: [] }))} />
                </li>
              ))}
            </ul>
            {rows.length > n && <button type="button" onClick={() => setN((v) => v + PAGE)} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">{(rows.length - n).toLocaleString()}곳 더 보기</button>}
          </>
        ) : <p className="py-6 text-center text-[14px] text-mute">해당 기관 없음</p>}
      </Card>
    </section>
  );
}

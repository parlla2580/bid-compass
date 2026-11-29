'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Lock } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { LoadingBox } from '@/components/loading';
import { fmtShort } from '@/lib/format';
import { fetchMissed, fetchMyMarket, type Missed, type MyMarket } from '@/lib/analysis';
import { daysTo, fetchSalesContracts, groupByOrg, productCodes, type SalesContract, type SalesOrg } from '@/lib/sales';
import { useJudged, useStore } from '@/lib/store';
import { useInbox } from '@/lib/inbox';
import { useSoon } from '@/app/bids/soon';
import { ymKey } from '@/lib/plans';
import { usePlanData } from './plan';
import { recurring, SalesSection, SaveBtn, watchOf } from './sales';

/*
 * 영업 대상 (2026-11-29 영업 탭 재구성) — "어느 기관에 연락할까"
 *  흩어져 있던 기관 목록(이번 주 추천 기관 · 영업 기회 · 수의계약 기관 전체)을 기관 한 줄 + 이유 배지 하나로
 *  이유: 반복 계약 D-N · 수의계약 N회 · 경쟁사 진출 · 미참여 · 발주 예정(유효) · 사전규격
 *  정렬(사용자 위임, 추천안): ① 지금 행동 가능(진행 공고 있음 · 반복 계약 30일 안) ② 이유 개수 ③ 금액(유효 발주 예정 + 수의계약)
 *  같은 기관 = 이름이 똑같을 때만 합침 (데이터마다 이름 표기가 다를 수 있음)
 */

type Reason = 'repeat' | 'sui' | 'rival' | 'missed' | 'plan' | 'prespec';
const CHIPS: { k: Reason | 'all'; label: string; verified?: boolean }[] = [
  { k: 'all', label: '전체' }, { k: 'repeat', label: '반복 계약' }, { k: 'sui', label: '수의계약' },
  { k: 'rival', label: '경쟁사 진출', verified: true }, { k: 'missed', label: '미참여', verified: true },
  { k: 'plan', label: '발주 예정' }, { k: 'prespec', label: '사전규격' },
];
const PAGE = 20;

interface Target {
  org: string; kind: string | null; sales?: SalesOrg;
  badges: { k: Reason; text: string; hot?: boolean }[];
  open: number; act: boolean; value: number;
}

export function TargetsView({ focus, chip: chip0 }: { focus?: string | null; chip?: string | null }) {
  const { profile } = useStore();
  const judged = useJudged();
  const { isSavedOrg, saveOrg, unsaveOrg } = useInbox();
  const { matches } = useSoon();
  const { plans, isValid, thisYear, thisMonth } = usePlanData();
  const [chip, setChip] = useState<Reason | 'all'>(focus ? 'sui' : CHIPS.some((c) => c.k === chip0) ? (chip0 as Reason) : 'all');
  const [n, setN] = useState(PAGE);

  const codes = useMemo(() => productCodes(profile.products, profile.muted, profile.industries), [profile.products, profile.muted, profile.industries]);
  const [list, setList] = useState<SalesContract[] | null | undefined>(undefined);
  useEffect(() => { if (!codes.size) { setList([]); return; } fetchSalesContracts(codes).then(setList).catch(() => setList(null)); }, [codes]);
  const [m, setM] = useState<MyMarket | null | undefined>(undefined);
  const [miss, setMiss] = useState<Missed | null | undefined>(undefined);
  useEffect(() => {
    fetchMyMarket(3).then(setM).catch(() => setM(null));
    fetchMissed(null, 90).then(setMiss).catch(() => setMiss(null));
  }, []);
  const verified = !!m?.verified;

  const targets = useMemo(() => {
    const map = new Map<string, Target>();
    const get = (org: string, kind: string | null = null) => {
      let t = map.get(org);
      if (!t) { t = { org, kind, badges: [], open: 0, act: false, value: 0 }; map.set(org, t); }
      if (!t.kind && kind) t.kind = kind;
      return t;
    };
    // 수의계약 · 반복 계약 (영업 계약 목록, 1인 견적 수의계약)
    for (const o of groupByOrg((list ?? []).filter((c) => c.noNotice))) {
      const t = get(o.name, o.kind); t.sales = o;
      const d = o.nextEnd ? daysTo(o.nextEnd) : null;
      if (d !== null && d <= 90 && recurring(o)) { t.badges.push({ k: 'repeat', text: `반복 계약 D-${d}`, hot: d <= 30 }); if (d <= 30) t.act = true; }
      t.badges.push({ k: 'sui', text: `수의계약 ${o.count}회 · ${fmtShort(o.amount)}원` });
      t.value += o.amount;
    }
    // 경쟁사 진출 · 미참여 (회사 확인 회원)
    for (const o of m?.other_markets ?? []) get(o.org).badges.push({ k: 'rival', text: `경쟁사 진출 · 경쟁사 ${o.firms}곳` });
    for (const o of miss?.missed_orgs ?? []) get(o.org).badges.push({ k: 'missed', text: `미참여 ${o.n}건` });
    // 발주 예정 — 이번 달 이후 유효한 계획
    const cur = ymKey(thisYear, thisMonth);
    const pm = new Map<string, { n: number; amt: number }>();
    for (const p of plans ?? []) {
      if (!p.org || !p.order_year || !p.order_month || ymKey(p.order_year, p.order_month) < cur || !isValid(p)) continue;
      const x = pm.get(p.org) ?? { n: 0, amt: 0 }; x.n++; x.amt += Number(p.amount ?? 0); pm.set(p.org, x);
    }
    for (const [org, x] of pm) { const t = get(org); t.badges.push({ k: 'plan', text: `발주 예정 ${x.n}건 · ${fmtShort(x.amt)}원` }); t.value += x.amt; }
    // 사전규격 — 우리 일과 맞는 것, 의견·대기 중
    const sp = new Map<string, number>();
    for (const { p } of matches ?? []) {
      if (p.status !== 'opinion' && p.status !== 'waiting') continue;
      const org = p.demandOrg || p.org; if (org) sp.set(org, (sp.get(org) ?? 0) + 1);
    }
    for (const [org, c] of sp) get(org).badges.push({ k: 'prespec', text: `사전규격 ${c}건` });
    // 진행 공고 (지금 투찰 가능)
    const open = new Map<string, number>();
    for (const j of judged ?? []) {
      if (j.notice.d < 0) continue;
      for (const k of new Set([j.notice.demandOrg ?? j.notice.org, j.notice.org])) open.set(k, (open.get(k) ?? 0) + 1);
    }
    for (const t of map.values()) { t.open = open.get(t.org) ?? 0; if (t.open > 0 && t.badges.some((b) => b.k !== 'sui')) t.act = true; }
    return [...map.values()].sort((a, b) => Number(b.act) - Number(a.act) || b.badges.length - a.badges.length || b.value - a.value);
  }, [list, m, miss, plans, isValid, matches, judged, thisYear, thisMonth]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: targets.length };
    for (const t of targets) for (const b of t.badges) c[b.k] = (c[b.k] ?? 0) + 1;
    return c;
  }, [targets]);
  const rows = chip === 'all' ? targets : targets.filter((t) => t.badges.some((b) => b.k === chip));
  const loading = list === undefined && plans === undefined;
  const toggleSave = (t: Target) => (isSavedOrg(t.org) ? unsaveOrg(t.org) : saveOrg({ org: t.org, kind: t.kind, watch: t.sales ? watchOf(t.sales) : [] }));

  return (
    <section className="space-y-3 lg:space-y-4">
      <div role="tablist" className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5 lg:mx-0 lg:flex-wrap lg:px-0">
        {CHIPS.map((c) => {
          const locked = c.verified && m !== undefined && !verified;
          const on = chip === c.k;
          return (
            <button key={c.k} type="button" role="tab" aria-selected={on} onClick={() => { setChip(c.k); setN(PAGE); }}
              className={`flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3.5 text-[14px] font-semibold ${on ? 'bg-ink text-white' : 'bg-white text-sub ring-1 ring-line'}`}>
              {locked && <Lock className="h-3.5 w-3.5" />}{c.label}
              {!locked && counts[c.k] != null && <span className={`tabular-nums ${on ? 'text-white/70' : 'text-mute'}`}>{counts[c.k].toLocaleString()}</span>}
            </button>
          );
        })}
      </div>

      {chip === 'sui' ? <SalesSection mode="list" focus={focus} /> : (CHIPS.find((c) => c.k === chip)?.verified && m !== undefined && !verified) ? (
        <Link href="/mypage?verify=1" className="flex items-center gap-2 rounded-box bg-white px-5 py-4 text-[15px] hover:bg-white/70">
          <Lock className="h-4 w-4 text-mute" /><span className="flex-1 font-semibold">회사 확인 후 열림</span><ChevronRight className="h-5 w-5 text-mute" />
        </Link>
      ) : (
        <Card title={<span className="flex items-center gap-1">영업 대상<Tip title="영업 대상">우리 품목·시장과 관련된 기관을 이유와 함께 모았어요. 진행 공고가 있거나 반복 계약이 30일 안에 끝나는 기관 → 이유가 많은 기관 → 금액(유효 발주 예정 + 수의계약)이 큰 기관 순이에요. 기관 이름이 데이터마다 다르면 따로 보일 수 있어요.</Tip></span>}
          aside={<span className="text-[13px] tabular-nums text-mute">{rows.length.toLocaleString()}곳</span>}>
          {loading ? <LoadingBox className="h-40" tone="fill" /> : rows.length ? (
            <>
              <ul className="-my-1 divide-y divide-line">
                {rows.slice(0, n).map((t) => (
                  <li key={t.org} className="flex items-start gap-2 py-3">
                    <div className="min-w-0 flex-1">
                      <Link href={`/orgs?name=${encodeURIComponent(t.org)}`} className="flex items-center gap-1 hover:opacity-80">
                        <span className="truncate text-[15px] font-semibold">{t.org}</span><ChevronRight className="h-4 w-4 shrink-0 text-mute" />
                      </Link>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {t.open > 0 && (
                          <Link href={`/bids?tab=all&org=${encodeURIComponent(t.org)}`} className="whitespace-nowrap rounded bg-brand-soft px-1.5 py-0.5 text-[12px] font-semibold text-brand">진행 공고 {t.open} ›</Link>
                        )}
                        {t.badges.map((b) => (
                          <span key={b.k} className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] tabular-nums ${b.hot ? 'bg-warn/10 font-semibold text-warn' : b.k === chip ? 'bg-ink text-white' : 'bg-fill text-sub'}`}>{b.text}</span>
                        ))}
                      </div>
                    </div>
                    <SaveBtn saved={isSavedOrg(t.org)} onSave={() => toggleSave(t)} />
                  </li>
                ))}
              </ul>
              {rows.length > n && <button type="button" onClick={() => setN((v) => v + PAGE)} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">{(rows.length - n).toLocaleString()}곳 더 보기</button>}
            </>
          ) : <p className="py-6 text-center text-[14px] text-mute">해당 기관 없음</p>}
        </Card>
      )}
    </section>
  );
}

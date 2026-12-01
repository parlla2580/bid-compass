'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { LoadingBox } from '@/components/loading';
import { fetchSalesContracts, productCodes, type SalesContract } from '@/lib/sales';
import { useJudged, useStore } from '@/lib/store';
import { useInbox } from '@/lib/inbox';
import { useSoon } from '@/app/bids/soon';
import { ymKey } from '@/lib/plans';
import { usePlanData } from './plan';

/*
 * 월간 일정 (2026-12-01 사용자 확정 — 달력 + 꼭 챙길 것만, 준비 항목 제거)
 *  · 106건이 늘어서 무엇이 중요한지 안 보이던 문제 → 달력(날짜마다 색 점) + 날짜를 누르면 그날 할 일
 *  · 넣는 것: 입찰 마감(저장한 공고) · 계약 종료(저장한 기관) · 의견 마감(우리 품목과 가장 잘 맞는 사전규격 상위)
 *  · 발주 예정은 날짜가 아니라 월 단위라 달력 밖 한 줄 → 연간 계획
 */

type Kind = '입찰 마감' | '계약 종료' | '의견 마감';
interface Item { key: string; date: string; kind: Kind; org: string; title: string; saved?: boolean; href: string }

const KINDS: { k: Kind; dot: string; tone: string }[] = [
  { k: '입찰 마감', dot: 'bg-ink', tone: 'bg-ink text-white' },
  { k: '계약 종료', dot: 'bg-warn', tone: 'bg-warn/10 text-warn' },
  { k: '의견 마감', dot: 'bg-brand', tone: 'bg-brand-soft text-brand' },
];
const TONE = Object.fromEntries(KINDS.map((x) => [x.k, x.tone])) as Record<Kind, string>;
const DOT = Object.fromEntries(KINDS.map((x) => [x.k, x.dot])) as Record<Kind, string>;
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const PRESPEC_TOP = 10; // 의견 마감은 달마다 가장 잘 맞는 10건까지
const ymd = (d: Date) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);

export function ScheduleView() {
  const { profile, saved } = useStore();
  const judged = useJudged();
  const { savedOrgs } = useInbox();
  const { matches } = useSoon();
  const { byYm, isValid, thisYear, thisMonth } = usePlanData();
  const today = ymd(new Date());
  const months = [ymKey(thisYear, thisMonth), thisMonth === 12 ? ymKey(thisYear + 1, 1) : ymKey(thisYear, thisMonth + 1)];
  const [k, setK] = useState(months[0]);
  const y = Math.floor(k / 100), mo = k % 100;
  const ym = `${y}-${String(mo).padStart(2, '0')}`;
  const [day, setDay] = useState<string | null>(null);
  const [only, setOnly] = useState<Kind | null>(null);

  const codes = useMemo(() => productCodes(profile.products, profile.muted, profile.industries), [profile.products, profile.muted, profile.industries]);
  const [list, setList] = useState<SalesContract[] | null | undefined>(undefined);
  useEffect(() => { if (!codes.size) { setList([]); return; } fetchSalesContracts(codes).then(setList).catch(() => setList(null)); }, [codes]);

  const items = useMemo(() => {
    const out = new Map<string, Item>();
    const savedSet = new Set(savedOrgs.map((s) => s.org));
    // 입찰 마감 — 저장한 공고
    const savedIds = new Set(saved);
    for (const j of judged ?? []) {
      if (!savedIds.has(j.notice.id)) continue;
      const d = ymd(j.notice.closesAt);
      if (d.startsWith(ym)) out.set(`n:${j.notice.id}`, { key: `n:${j.notice.id}`, date: d, kind: '입찰 마감', org: j.notice.demandOrg ?? j.notice.org, title: j.notice.title, href: `/bids/${j.notice.id}` });
    }
    // 계약 종료 — 저장한 기관만 (전체 만료 예정은 '계약 만료 예정' 탭 · 여기 넣으면 12월 한 달에 259건이라 다시 묻힘, 12/1 확인)
    for (const c of list ?? []) {
      if (!c.endDate?.startsWith(ym) || !savedSet.has(c.buyer)) continue;
      const sv = true;
      out.set(`c:${c.id}`, { key: `c:${c.id}`, date: c.endDate, kind: '계약 종료', org: c.buyer, title: c.title, saved: sv, href: `/orgs?name=${encodeURIComponent(c.buyer)}` });
    }
    for (const s of savedOrgs) for (const w of s.watch) {
      if (!w.end?.startsWith(ym) || out.has(`c:${w.id}`)) continue;
      out.set(`c:${w.id}`, { key: `c:${w.id}`, date: w.end, kind: '계약 종료', org: s.org, title: w.title, saved: true, href: `/orgs?name=${encodeURIComponent(s.org)}` });
    }
    // 의견 마감 — 우리 품목과 가장 잘 맞는 사전규격 상위 N
    const pre = (matches ?? []).filter(({ p }) => p.opinionClose && (p.status === 'opinion' || p.status === 'waiting') && ymd(p.opinionClose).startsWith(ym))
      .sort((a, b) => b.sim - a.sim).slice(0, PRESPEC_TOP);
    for (const { p } of pre) out.set(`p:${p.id}`, { key: `p:${p.id}`, date: ymd(p.opinionClose!), kind: '의견 마감', org: p.demandOrg || p.org || '', title: p.title, href: '/bids?tab=soon' });
    return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [list, savedOrgs, saved, judged, matches, ym]);

  const byDay = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of items) if (!only || it.kind === only) m.set(it.date, [...(m.get(it.date) ?? []), it]);
    return m;
  }, [items, only]);
  // 처음 고른 날: 이번 달이면 오늘 이후 가장 가까운 일정 날(없으면 오늘), 다음 달이면 첫 일정 날
  const firstDay = [...byDay.keys()].find((d) => d >= today) ?? [...byDay.keys()][0] ?? (k === months[0] ? today : `${ym}-01`);
  const sel = day && day.startsWith(ym) ? day : firstDay;
  const selItems = byDay.get(sel) ?? [];
  const count = (kd: Kind) => items.filter((x) => x.kind === kd).length;

  // 달력 칸
  const first = new Date(Date.UTC(y, mo - 1, 1));
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(first.getUTCDay()).fill(null), ...Array.from({ length: lastDay }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)];
  while (cells.length % 7) cells.push(null);

  const plans = byYm.get(k) ?? [];
  const valid = plans.filter(isValid).length;
  const loading = list === undefined || matches === null;
  const dd = (d: string) => Math.round((Date.parse(d) - Date.parse(today)) / 86400e3);

  return (
    <section className="space-y-3 lg:space-y-4">
      <Card title={<span className="flex items-center gap-1">{mo}월 일정<Tip title="월간 일정">입찰 마감은 저장한 공고, 계약 종료는 저장한 기관의 계약, 의견 마감은 우리 품목과 가장 잘 맞는 사전규격 {PRESPEC_TOP}건까지예요. 날짜를 누르면 그날 일정이 보여요.</Tip></span>}
        aside={
          <span className="flex rounded-full bg-fill p-0.5 text-[12px] font-semibold">
            {months.map((x) => <button key={x} type="button" onClick={() => { setK(x); setDay(null); }} className={`rounded-full px-2.5 py-0.5 ${x === k ? 'bg-white text-ink shadow-sm' : 'text-mute'}`}>{x % 100}월</button>)}
          </span>}>
        {/* 종류별 건수 — 누르면 그 종류만 */}
        <div className="grid grid-cols-3 gap-2">
          {KINDS.map(({ k: kd, dot }) => {
            const on = only === kd;
            return (
              <button key={kd} type="button" onClick={() => setOnly(on ? null : kd)} aria-pressed={on}
                className={`rounded-xl px-3 py-2 text-left transition ${on ? 'bg-ink text-white' : 'bg-fill'}`}>
                <span className={`flex items-center gap-1 text-[12px] ${on ? 'text-white/80' : 'text-mute'}`}><i className={`inline-block h-2 w-2 rounded-full ${dot}`} />{kd}</span>
                <span className="block text-[18px] font-bold tabular-nums">{loading ? '–' : count(kd)}<span className="ml-0.5 text-[12px] font-medium opacity-70">건</span></span>
              </button>
            );
          })}
        </div>

        {/* 달력 */}
        <div className="mt-4 grid grid-cols-7 text-center text-[11px] text-mute">{WD.map((w, i) => <span key={w} className={i === 0 ? 'text-bad' : ''}>{w}</span>)}</div>
        <div className="mt-1 grid grid-cols-7 gap-y-1">
          {cells.map((d, i) => {
            if (!d) return <span key={`e${i}`} />;
            const its = byDay.get(d) ?? [];
            const kinds = [...new Set(its.map((x) => x.kind))];
            const isSel = d === sel, isToday = d === today, past = d < today;
            return (
              <button key={d} type="button" onClick={() => setDay(d)} aria-label={`${Number(d.slice(8))}일 일정 ${its.length}건`}
                className={`mx-auto flex h-11 w-11 flex-col items-center justify-center rounded-xl text-[14px] tabular-nums ${isSel ? 'bg-ink text-white' : isToday ? 'ring-1 ring-brand' : ''} ${past && !isSel ? 'text-mute' : ''}`}>
                <span className={isToday && !isSel ? 'font-bold text-brand' : ''}>{Number(d.slice(8))}</span>
                <span className="mt-0.5 flex h-1.5 gap-0.5">{kinds.map((kd) => <i key={kd} className={`h-1.5 w-1.5 rounded-full ${isSel ? 'bg-white' : DOT[kd]}`} />)}</span>
              </button>
            );
          })}
        </div>

        {/* 고른 날 일정 */}
        <div className="mt-4 border-t border-line pt-3">
          <p className="flex items-center gap-2 text-[14px] font-bold tabular-nums">
            {Number(sel.slice(5, 7))}.{Number(sel.slice(8))} ({WD[new Date(`${sel}T00:00:00Z`).getUTCDay()]})
            <span className={`text-[13px] ${dd(sel) < 0 ? 'text-mute' : dd(sel) <= 7 ? 'text-bad' : 'text-mute'}`}>{dd(sel) < 0 ? '지남' : dd(sel) === 0 ? '오늘' : `D-${dd(sel)}`}</span>
            <span className="ml-auto text-[12px] font-medium text-mute">{selItems.length}건</span>
          </p>
          {loading && !items.length ? <LoadingBox className="mt-2 h-16" tone="fill" /> : selItems.length ? (
            <ul className="mt-1 divide-y divide-line">
              {selItems.map((it) => (
                <li key={it.key}>
                  <Link href={it.href} className="flex items-start gap-2 py-2.5 hover:opacity-80">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${TONE[it.kind]}`}>{it.kind}</span>
                        {it.saved && <span className="whitespace-nowrap rounded bg-fill px-1.5 py-0.5 text-[11px] text-sub">저장 기관</span>}
                        <span className="min-w-0 truncate text-[14px] font-semibold">{it.org}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[13px] text-sub">{it.title}</span>
                    </span>
                    <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-mute" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="py-4 text-center text-[13px] text-mute">일정 없음</p>}
        </div>
      </Card>

      {/* 발주 예정 — 월 단위라 달력 밖 한 줄 */}
      <Link href="/orgs?tab=sales&view=plan" className="flex items-center gap-2 rounded-box bg-white px-5 py-4 hover:bg-white/70">
        <span className="flex-1 text-[15px] font-semibold">{mo}월 발주 예정</span>
        <span className="text-[14px] tabular-nums text-sub">{plans.length.toLocaleString()}건 · 유효 {valid.toLocaleString()}</span>
        <span className="flex items-center text-[13px] font-semibold text-brand">연간 계획<ChevronRight className="h-4 w-4" /></span>
      </Link>
    </section>
  );
}

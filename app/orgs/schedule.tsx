'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { LoadingBox } from '@/components/loading';
import { fmtShort } from '@/lib/format';
import { fetchSalesContracts, productCodes, type SalesContract } from '@/lib/sales';
import { useJudged, useStore } from '@/lib/store';
import { useInbox } from '@/lib/inbox';
import { useSoon } from '@/app/bids/soon';
import { ymKey } from '@/lib/plans';
import { MonthBody, PlanRow, usePlanData } from './plan';
import { NOT_CONTRACT, ONEOFF, RECUR } from './sales';

/*
 * 월간 일정 (2026-11-29 영업 탭 재구성 — 영업 탭의 첫 화면) — "이번 달에 챙길 것"
 *  날짜가 있는 일을 날짜순 한 목록으로: 계약 종료(반복 계약·저장 기관) · 사전규격 의견 마감 · 입찰 마감(저장 공고)
 *  + 준비 항목(체크) + 그 달 발주 예정(발주계획, 적합도)
 *  달은 [이번 달 | 다음 달]
 */

type Kind = '계약 종료' | '사전규격' | '입찰 마감';
interface Item { key: string; date: string; kind: Kind; org: string; title: string; saved?: boolean; href: string }

const KST = () => new Date(Date.now() + 9 * 3600e3);
const ymd = (d: Date) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
const md = (d: string) => `${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}`;
const dday = (d: string, today: string) => Math.round((Date.parse(d) - Date.parse(today)) / 86400e3);
const TONE: Record<Kind, string> = { '계약 종료': 'bg-warn/10 text-warn', 사전규격: 'bg-brand-soft text-brand', '입찰 마감': 'bg-ink text-white' };
const isRecurTitle = (t: string) => { const x = t.replace(NOT_CONTRACT, ''); return RECUR.test(x) && !ONEOFF.test(x); };

function Row({ it }: { it: Item }) {
  return (
    <li>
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
  );
}

const WD = ['일', '월', '화', '수', '목', '금', '토'];
/** 날짜별 묶음 — 같은 날 일정이 많을 때(예: 사전규격 의견 마감 18건) 날짜를 한 번만 */
function Agenda({ items, today }: { items: Item[]; today: string }) {
  const groups = new Map<string, Item[]>();
  for (const it of items) groups.set(it.date, [...(groups.get(it.date) ?? []), it]);
  return (
    <div className="space-y-3">
      {[...groups].map(([d, list]) => {
        const dd = dday(d, today);
        return (
          <div key={d}>
            <p className="flex items-center gap-2 border-b border-line pb-1.5 text-[13px] font-bold tabular-nums">
              <span>{md(d)} ({WD[new Date(`${d}T00:00:00Z`).getUTCDay()]})</span>
              <span className={dd < 0 ? 'text-mute' : dd <= 7 ? 'text-bad' : 'text-mute'}>{dd < 0 ? '지남' : dd === 0 ? '오늘' : `D-${dd}`}</span>
              <span className="ml-auto font-medium text-mute">{list.length}건</span>
            </p>
            <ul className="divide-y divide-line">{list.map((it) => <Row key={it.key} it={it} />)}</ul>
          </div>
        );
      })}
    </div>
  );
}

export function ScheduleView() {
  const { profile, saved } = useStore();
  const judged = useJudged();
  const { savedOrgs } = useInbox();
  const { matches } = useSoon();
  const { plans, byYm, scoreOf, isValid, thisYear, thisMonth } = usePlanData();
  const now = KST();
  const today = now.toISOString().slice(0, 10);
  const months = [ymKey(thisYear, thisMonth), thisMonth === 12 ? ymKey(thisYear + 1, 1) : ymKey(thisYear, thisMonth + 1)];
  const [k, setK] = useState(months[0]);
  const [showPast, setShowPast] = useState(false);
  const [n, setN] = useState(5);
  const ym = `${Math.floor(k / 100)}-${String(k % 100).padStart(2, '0')}`;

  // 계약 종료 — 영업 계약 목록(061 미리 계산)
  const codes = useMemo(() => productCodes(profile.products, profile.muted, profile.industries), [profile.products, profile.muted, profile.industries]);
  const [list, setList] = useState<SalesContract[] | null | undefined>(undefined);
  useEffect(() => {
    if (!codes.size) { setList([]); return; }
    fetchSalesContracts(codes).then(setList).catch(() => setList(null));
  }, [codes]);

  const items = useMemo(() => {
    const out = new Map<string, Item>();
    const savedSet = new Set(savedOrgs.map((s) => s.org));
    // ① 계약 종료 — 반복 계약(유지보수·임차 등)이거나 저장한 기관
    for (const c of list ?? []) {
      if (!c.endDate?.startsWith(ym)) continue;
      const sv = savedSet.has(c.buyer);
      if (!sv && !isRecurTitle(c.title)) continue;
      out.set(`c:${c.id}`, { key: `c:${c.id}`, date: c.endDate, kind: '계약 종료', org: c.buyer, title: c.title, saved: sv, href: `/orgs?name=${encodeURIComponent(c.buyer)}` });
    }
    for (const s of savedOrgs) for (const w of s.watch) {
      if (!w.end?.startsWith(ym) || out.has(`c:${w.id}`)) continue;
      out.set(`c:${w.id}`, { key: `c:${w.id}`, date: w.end, kind: '계약 종료', org: s.org, title: w.title, saved: true, href: `/orgs?name=${encodeURIComponent(s.org)}` });
    }
    // ② 사전규격 의견 마감 — 우리 일과 맞는 것
    for (const { p } of matches ?? []) {
      if (!p.opinionClose || (p.status !== 'opinion' && p.status !== 'waiting')) continue;
      const d = ymd(p.opinionClose);
      if (!d.startsWith(ym)) continue;
      out.set(`p:${p.id}`, { key: `p:${p.id}`, date: d, kind: '사전규격', org: p.demandOrg || p.org || '', title: p.title, href: '/bids?tab=soon' });
    }
    // ③ 입찰 마감 — 저장한 공고
    const savedIds = new Set(saved);
    for (const j of judged ?? []) {
      if (!savedIds.has(j.notice.id)) continue;
      const d = ymd(j.notice.closesAt);
      if (!d.startsWith(ym)) continue;
      out.set(`n:${j.notice.id}`, { key: `n:${j.notice.id}`, date: d, kind: '입찰 마감', org: j.notice.demandOrg ?? j.notice.org, title: j.notice.title, href: `/bids/${j.notice.id}` });
    }
    return [...out.values()].sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  }, [list, savedOrgs, matches, saved, judged, ym]);

  const upcoming = items.filter((x) => x.date >= today);
  const past = items.filter((x) => x.date < today);
  const rows = byYm.get(k) ?? [];
  const valid = rows.filter(isValid);
  const loading = list === undefined || matches === null;

  return (
    <section className="space-y-3 lg:space-y-4">
      <Card title={<span className="flex items-center gap-1">{k % 100}월 일정<Tip title="월간 일정">계약 종료는 우리 품목의 반복 계약(유지보수·임차 등)과 저장한 기관의 계약, 사전규격은 우리 일과 맞는 사업의 의견 마감일, 입찰 마감은 저장한 공고예요. 계약 종료일은 다시 발주하는 날이 아니라 연락해 볼 때예요.</Tip></span>}
        aside={
          <span className="flex rounded-full bg-fill p-0.5 text-[12px] font-semibold">
            {months.map((m) => <button key={m} type="button" onClick={() => { setK(m); setN(5); }} className={`rounded-full px-2.5 py-0.5 ${m === k ? 'bg-white text-ink shadow-sm' : 'text-mute'}`}>{m % 100}월</button>)}
          </span>}>
        <p className="-mt-2 mb-3 text-[12px] tabular-nums text-mute">일정 {items.length}건 · 발주 예정 {rows.length}건 (유효 {valid.length}건)</p>

        {/* 준비 항목 */}
        {plans && <MonthBody k={k} byYm={byYm} rows={rows} scoreOf={scoreOf} part="prep" />}

        {/* 날짜순 일정 */}
        <div className="mt-3">
          {loading && !items.length ? <LoadingBox className="h-24" tone="fill" /> : upcoming.length ? (
            <Agenda items={upcoming} today={today} />
          ) : <p className="py-4 text-center text-[14px] text-mute">{k === months[0] ? '남은 일정 없음' : '일정 없음'}</p>}
          {past.length > 0 && (
            <>
              <button type="button" onClick={() => setShowPast((v) => !v)} className="mt-1 flex w-full items-center justify-center gap-1 py-2 text-[13px] font-semibold text-mute">
                지난 일정 {past.length}건<ChevronDown className={`h-4 w-4 transition ${showPast ? 'rotate-180' : ''}`} />
              </button>
              {showPast && <Agenda items={past} today={today} />}
            </>
          )}
        </div>
      </Card>

      {/* 그 달 발주 예정 — 적합도 · 진행 단계 */}
      <Card title={<span className="flex items-center gap-1">{k % 100}월 발주 예정<Tip title="발주 예정">발주계획 중 우리 품목과 같은 것이에요. 공고가 나온 계획은 그 공고의 적합도, 아직 계획 단계면 사업명·세부품명·예산으로 추정한 적합도예요. 유효는 적합도 60% 이상이면서 우리 투찰 금액대 안인 계획이에요.</Tip></span>}
        aside={<span className="text-[13px] tabular-nums text-mute">{rows.length}건 · 유효 {valid.length} · {fmtShort(valid.reduce((s, p) => s + Number(p.amount ?? 0), 0))}원</span>}>
        {plans === undefined ? <LoadingBox className="h-24" tone="fill" /> : rows.length ? (
          <>
            <ul className="divide-y divide-line">{rows.slice(0, n).map((p) => <PlanRow key={`${p.plan_no}-${p.sno}`} p={p} score={scoreOf(p)} />)}</ul>
            {rows.length > n && <button type="button" onClick={() => setN((v) => v + 10)} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">{rows.length - n}건 더 보기</button>}
          </>
        ) : <p className="py-4 text-center text-[14px] text-mute">발주 예정 없음</p>}
        <Link href="/orgs?tab=sales&view=plan" className="mt-2 flex items-center justify-center gap-0.5 text-[14px] font-semibold text-brand">연간 계획<ChevronRight className="h-4 w-4" /></Link>
      </Card>
    </section>
  );
}

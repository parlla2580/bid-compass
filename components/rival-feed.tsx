'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Card } from './layout';
import { Tip } from './tip';
import { LoadingBox } from './loading';
import { fetchRivalActivity, type RivalActivity, type RivalItem } from '@/lib/analysis';
import { fmtRate, plain } from '@/lib/format';

/*
 * 경쟁사 동향 (2026-11-29, 065) — 주요 경쟁사 10곳이 최근 30일 개찰에서 어디에 투찰했고 무엇을 낙찰했는지
 *  · 투찰은 개찰 때 공개 → '개찰 기준'. 수집 지연은 개찰 후 대개 1~2시간
 *  · compact(홈): 숫자 세 개 + 3건 · 전체(시장 분석): 경쟁사 고르기 + 목록
 *  · 회사 확인 전이거나 시장 분석이 아직 없으면 그리지 않음
 */

// 7일은 너무 적음(테스트 회사: 주요 경쟁사 10곳 7일 2건 · 30일 27건) → 30일. 계산 1초 미만, 1시간 저장
const DAYS = 30;
const TIP = '시장 분석의 주요 경쟁사 10곳이 최근 30일 개찰에서 투찰한 공고예요. 투찰은 개찰 때 공개돼서 개찰 기준이고, 개찰 후 대개 1~2시간 안에 반영돼요. 맞대결은 같은 공고에 우리도 투찰한 경우예요.';
const md = (iso: string) => { const d = new Date(new Date(iso).getTime() + 9 * 3600e3); return `${d.getUTCMonth() + 1}.${d.getUTCDate()}`; };

function Result({ i }: { i: RivalItem }) {
  const [t, c] = i.won ? ['낙찰', 'bg-brand text-white']
    : i.below ? ['하한 미달', 'bg-fill text-mute']
    : !i.decided && i.rank === 1 ? ['1위 · 심사 중', 'bg-brand-soft text-brand']
    : [i.rank ? `${i.rank}위` : '순위 없음', 'bg-fill text-sub'];
  return <span className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] font-semibold ${c}`}>{t}</span>;
}

function Row({ i, showName = true }: { i: RivalItem; showName?: boolean }) {
  return (
    <li>
      <Link href={`/analysis/${i.opening_id}`} className="flex items-start gap-2 py-3 hover:opacity-80">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <Result i={i} />
            {showName && <span className="truncate text-[15px] font-semibold">{i.name ?? '업체명 미상'}</span>}
          </span>
          <span className="mt-1 block truncate text-[14px] text-ink">{plain(i.title)}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] tabular-nums text-mute">
            <span className="truncate">{i.org ?? ''} · {md(i.opened_at)}{i.participants ? ` · ${i.participants}곳 참가` : ''}</span>
            {i.met && <span className="whitespace-nowrap rounded bg-fill px-1.5 py-0.5 font-semibold text-sub">맞대결 · 우리 {i.my_rank ? `${i.my_rank}위` : '순위 없음'}</span>}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5 pt-0.5 text-[13px] tabular-nums text-sub">{i.rate ? fmtRate(i.rate) : ''}<ChevronRight className="h-4 w-4 text-mute" /></span>
      </Link>
    </li>
  );
}

function Stats({ a }: { a: RivalActivity }) {
  const box = 'rounded-xl bg-fill px-3 py-2.5';
  return (
    <div className="grid grid-cols-3 gap-2">
      <div className={box}><p className="text-[12px] text-mute">투찰</p><p className="text-[18px] font-bold tabular-nums">{(a.bids ?? 0).toLocaleString()}<span className="ml-0.5 text-[13px] font-medium text-mute">건</span></p></div>
      <div className={box}><p className="text-[12px] text-mute">낙찰</p><p className="text-[18px] font-bold tabular-nums">{(a.wins ?? 0).toLocaleString()}<span className="ml-0.5 text-[13px] font-medium text-mute">건</span></p></div>
      <div className={box}><p className="text-[12px] text-mute">맞대결</p><p className="text-[18px] font-bold tabular-nums">{(a.met ?? 0).toLocaleString()}<span className="ml-0.5 text-[13px] font-medium text-mute">건</span></p></div>
    </div>
  );
}

function useRivals() {
  const [a, setA] = useState<RivalActivity | null | undefined>(undefined);
  useEffect(() => { fetchRivalActivity(DAYS).then(setA).catch(() => setA(null)); }, []);
  return a;
}

const Head = () => <span className="flex items-center gap-1">경쟁사 동향<Tip title="경쟁사 동향">{TIP}</Tip></span>;
const Aside = () => <span className="whitespace-nowrap text-[12px] text-mute">개찰 기준 · 최근 {DAYS}일</span>;

/** 홈 — 숫자 세 개 + 최근 3건 (낙찰·맞대결 먼저) */
export function RivalFeedCompact({ className = '' }: { className?: string }) {
  const a = useRivals();
  const top = useMemo(() => {
    const items = a?.items ?? [];
    const key = (i: RivalItem) => (i.won ? 2 : 0) + (i.met ? 1 : 0);
    return [...items].sort((x, y) => key(y) - key(x) || y.opened_at.localeCompare(x.opened_at)).slice(0, 3);
  }, [a]);
  if (!a) return null; // 회사 확인 전·시장 분석 전·불러오는 중에는 홈에 자리를 차지하지 않음
  return (
    <Card title={<Head />} aside={<Aside />} className={className}>
      <Stats a={a} />
      {top.length ? <ul className="mt-1 divide-y divide-line">{top.map((i) => <Row key={`${i.opening_id}-${i.bizno}`} i={i} />)}</ul>
        : <p className="py-4 text-center text-[14px] text-mute">최근 30일 경쟁사 투찰 없음</p>}
      <Link href="/analysis?tab=market" className="mt-1 flex items-center justify-center gap-0.5 text-[14px] font-semibold text-brand">경쟁사 동향 전체<ChevronRight className="h-4 w-4" /></Link>
    </Card>
  );
}

/** 시장 분석 — 경쟁사 고르기 + 목록 */
export function RivalFeed() {
  const a = useRivals();
  const [who, setWho] = useState<number | null>(null);
  const [n, setN] = useState(10);
  if (a === undefined) return <Card title={<Head />} aside={<Aside />}><LoadingBox className="h-32" tone="fill" /></Card>;
  if (!a) return null;
  const items = (a.items ?? []).filter((i) => who === null || i.bizno === who);
  const chip = (on: boolean) => `flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold ${on ? 'bg-ink text-white' : 'bg-white text-sub ring-1 ring-line'}`;
  return (
    <Card title={<Head />} aside={<Aside />}>
      <Stats a={a} />
      <div className="no-scrollbar -mx-5 mt-3 flex gap-1.5 overflow-x-auto px-5 lg:mx-0 lg:flex-wrap lg:px-0">
        <button type="button" onClick={() => { setWho(null); setN(10); }} className={chip(who === null)}>전체</button>
        {(a.rivals ?? []).filter((r) => r.bids > 0).map((r) => (
          <button key={r.bizno} type="button" onClick={() => { setWho(r.bizno); setN(10); }} className={chip(who === r.bizno)}>
            {r.name}<span className={who === r.bizno ? 'text-white/70' : 'text-mute'}>{r.bids}</span>
          </button>
        ))}
      </div>
      {items.length ? (
        <>
          <ul className="mt-1 divide-y divide-line">{items.slice(0, n).map((i) => <Row key={`${i.opening_id}-${i.bizno}`} i={i} showName={who === null} />)}</ul>
          {items.length > n && <button type="button" onClick={() => setN((v) => v + 10)} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">{items.length - n}건 더 보기</button>}
        </>
      ) : <p className="py-6 text-center text-[14px] text-mute">최근 30일 투찰 없음</p>}
    </Card>
  );
}

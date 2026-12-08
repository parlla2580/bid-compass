'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, Star } from 'lucide-react';
import { Card } from './layout';
import { Tip } from './tip';
import { LoadingBox } from './loading';
import { fetchNewcomers, fetchRivalBoard, rivalHref, type BoardRival, type Newcomers, type RivalBoard } from '@/lib/analysis';
import { fmtShort } from '@/lib/format';

/*
 * 경쟁사 (2026-12-06 사용자 확정, 074) — 시장 분석 '주요 경쟁사 전적'·'시장 지도'·'경쟁사 동향'을 대체
 *  · 주요 경쟁사: 누구인가(겹침) · 얼마나 투찰·낙찰했나(회사 전체 최근 12개월) · 회사를 누르면 주력 시장·신규 진출·주요 거래 기관
 *  · 신규 진입: 우리 시장 공고에 최근 90일 안에 처음 투찰한 회사
 *  · 경쟁사 변화(최근 30일): 저장 기관 낙찰 · 낙찰 증가 · 신규 기관 — 사건이 없으면 비워 둠
 *  · '우위' 전적은 뺌: 1순위는 대부분 사정률 추첨이라 순위 비교가 실력을 뜻하지 않음 (12/1 측정)
 *  · 가격 습관(투찰률)은 넣지 않음 (사용자 결정)
 */

const md = (iso: string) => { const d = new Date(new Date(iso).getTime() + 9 * 3600e3); return `${d.getUTCMonth() + 1}.${d.getUTCDate()}`; };
const won = (n: number) => `${fmtShort(n)}원`;
const tab = (on: boolean) => `h-9 shrink-0 rounded-full px-3.5 text-[14px] font-semibold transition ${on ? 'bg-ink text-white' : 'bg-white text-sub ring-1 ring-line'}`;
const small = (on: boolean) => `h-8 shrink-0 rounded-full px-3 text-[13px] font-semibold ${on ? 'bg-fill text-ink' : 'text-mute'}`;
const badge = 'whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] font-semibold';

function useBoard() {
  const [b, setB] = useState<RivalBoard | null | undefined>(undefined);
  useEffect(() => { fetchRivalBoard().then(setB).catch(() => setB(null)); }, []);
  return b;
}

/* ---------- 경쟁사 변화 (최근 30일) ---------- */

type ChangeKind = '관심 경쟁사 낙찰' | '저장 기관 낙찰' | '낙찰 증가' | '신규 기관';
interface Change { key: string; kind: ChangeKind; bizno: number; name: string; org?: string; extra?: number; nums: string; rank: number }

/** 관심 경쟁사(등록 순) + 주요 경쟁사 — 같은 회사는 한 번 */
function allRivals(b: RivalBoard): BoardRival[] {
  const favs = b.favs ?? [];
  const seen = new Set(favs.map((f) => f.bizno));
  return [...favs, ...(b.rivals ?? []).filter((r) => !seen.has(r.bizno))];
}

/** 낙찰 증가 = 최근 30일 낙찰 3건 이상이면서 그 전 11개월 월평균의 2배 이상 */
const SURGE_MIN = 3;
function changesOf(b: RivalBoard): Change[] {
  const all = allRivals(b);
  const name = new Map(all.map((r) => [r.bizno, r.name]));
  const out: Change[] = [];
  const saved = new Set<string>();
  // 081 관심 경쟁사 낙찰 — 같은 일이 저장 기관 낙찰에도 걸리면 한 줄만
  for (const e of b.fav_wins ?? []) {
    saved.add(`${e.bizno}|${e.org}`);
    out.push({ key: `f${e.bizno}${e.org}`, kind: '관심 경쟁사 낙찰', bizno: e.bizno, name: name.get(e.bizno) ?? '업체명 미상', org: e.org, nums: `낙찰 ${e.wins} · 투찰 ${e.bids}`, rank: 4 });
  }
  for (const e of b.saved_wins ?? []) {
    if (saved.has(`${e.bizno}|${e.org}`)) continue;
    saved.add(`${e.bizno}|${e.org}`);
    out.push({ key: `s${e.bizno}${e.org}`, kind: '저장 기관 낙찰', bizno: e.bizno, name: name.get(e.bizno) ?? '업체명 미상', org: e.org, nums: `낙찰 ${e.wins} · 투찰 ${e.bids}`, rank: 3 });
  }
  for (const r of all) {
    if (!r.stats) continue;
    const avg = r.stats.wins_prior / 11;
    if (r.wins30 >= SURGE_MIN && r.wins30 >= 2 * Math.max(avg, 0.5)) {
      out.push({ key: `w${r.bizno}`, kind: '낙찰 증가', bizno: r.bizno, name: r.name, nums: `최근 30일 낙찰 ${r.wins30} · 월평균 ${avg.toFixed(1)}`, rank: 2 });
    }
  }
  // 신규 기관은 같은 회사끼리 한 줄로 (2026-12-08: 한 회사가 여러 기관에 들어가면 줄이 길어짐)
  const byCo = new Map<number, { orgs: { org: string; bids: number; wins: number }[] }>();
  for (const e of b.new_orgs ?? []) {
    if (saved.has(`${e.bizno}|${e.org}`)) continue;
    const g = byCo.get(e.bizno) ?? { orgs: [] };
    g.orgs.push({ org: e.org, bids: e.bids, wins: e.wins });
    byCo.set(e.bizno, g);
  }
  for (const [bizno, g] of byCo) {
    g.orgs.sort((x, y) => y.wins - x.wins || y.bids - x.bids);
    const bids = g.orgs.reduce((a, o) => a + o.bids, 0), wins = g.orgs.reduce((a, o) => a + o.wins, 0);
    out.push({ key: `n${bizno}`, kind: '신규 기관', bizno, name: name.get(bizno) ?? '업체명 미상', org: g.orgs[0].org, extra: g.orgs.length - 1,
      nums: wins ? `낙찰 ${wins} · 투찰 ${bids}` : `투찰 ${bids}`, rank: wins ? 1.5 : 1 });
  }
  return out.sort((x, y) => y.rank - x.rank);
}

const KIND_TONE: Record<Change['kind'], string> = {
  '관심 경쟁사 낙찰': 'bg-[#FFF6D6] text-[#8A6400]',
  '저장 기관 낙찰': 'bg-bad/10 text-bad',
  '낙찰 증가': 'bg-warn/10 text-warn',
  '신규 기관': 'bg-brand-soft text-brand',
};

function ChangeRow({ c }: { c: Change }) {
  return (
    <li className="py-3">
      <p className="flex items-center gap-1.5">
        <span className={`${badge} ${KIND_TONE[c.kind]}`}>{c.kind}</span>
        <Link href={rivalHref(c.bizno)} className="flex min-w-0 items-center hover:opacity-80"><span className="truncate text-[15px] font-semibold">{c.name}</span><ChevronRight className="h-4 w-4 shrink-0 text-mute" /></Link>
      </p>
      <p className="mt-1 flex items-center justify-between gap-3 text-[13px] tabular-nums">
        {c.org ? (
          <span className="flex min-w-0 items-center gap-1">
            <Link href={`/orgs?name=${encodeURIComponent(c.org)}`} className="min-w-0 truncate text-sub hover:opacity-80">{c.org}</Link>
            {!!c.extra && <span className="shrink-0 text-mute">외 {c.extra}곳</span>}
          </span>
        ) : <span />}
        <span className="shrink-0 text-mute">{c.nums}</span>
      </p>
    </li>
  );
}

const CHANGE_TIP = '주요 경쟁사 10곳과 관심 경쟁사의 최근 30일 개찰 기준입니다. 관심 경쟁사 낙찰은 ☆로 등록한 회사가 낙찰한 경우, 저장 기관 낙찰은 내가 저장한 기관에서 경쟁사가 낙찰한 경우, 낙찰 증가는 최근 30일 낙찰이 3건 이상이면서 그 전 11개월 월평균의 2배 이상인 경우, 신규 기관은 그 전 11개월 동안 투찰하지 않던 기관에 투찰한 경우입니다(같은 회사는 한 줄로 묶고 외 N곳으로 표시). 투찰은 개찰 때 공개돼서 개찰 후 대개 1~2시간 안에 반영됩니다.';
const ChangeHead = () => <span className="flex items-center gap-1">경쟁사 변화<Tip title="경쟁사 변화">{CHANGE_TIP}</Tip></span>;
const ChangeAside = () => <span className="whitespace-nowrap text-[12px] text-mute">최근 30일 · 개찰 기준</span>;

const KINDS: ChangeKind[] = ['관심 경쟁사 낙찰', '저장 기관 낙찰', '낙찰 증가', '신규 기관'];

function ChangesCard({ b, limit = 5, className = '', more }: { b: RivalBoard; limit?: number; className?: string; more?: ReactNode }) {
  const all = useMemo(() => changesOf(b), [b]);
  const [kind, setKind] = useState<ChangeKind | null>(null);
  const [n, setN] = useState(limit);
  const counts = KINDS.map((k) => [k, all.filter((c) => c.kind === k).length] as const).filter(([, c]) => c > 0);
  const list = kind ? all.filter((c) => c.kind === kind) : all;
  return (
    <Card title={<ChangeHead />} aside={<ChangeAside />} className={className}>
      {all.length ? (
        <>
          {/* 종류 칩 — 전체 화면에서 두 종류 이상일 때만 */}
          {!more && counts.length > 1 && (
            <div className="no-scrollbar -mt-1 mb-1 flex gap-1 overflow-x-auto">
              <button type="button" onClick={() => { setKind(null); setN(limit); }} className={small(kind === null)}>전체 {all.length}</button>
              {counts.map(([k, c]) => <button key={k} type="button" onClick={() => { setKind(k); setN(limit); }} className={small(kind === k)}>{k} {c}</button>)}
            </div>
          )}
          <ul className="-mt-2 divide-y divide-line">{list.slice(0, n).map((c) => <ChangeRow key={c.key} c={c} />)}</ul>
          {!more && list.length > n && <button type="button" onClick={() => setN((v) => v + 10)} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">{list.length - n}건 더 보기</button>}
        </>
      ) : <p className="py-4 text-center text-[14px] text-mute">최근 30일 경쟁사 변화 없음</p>}
      {more}
    </Card>
  );
}

/** 홈 — 변화 3건 (없으면 자리를 차지하지 않음) */
export function RivalChangesCompact({ className = '' }: { className?: string }) {
  const b = useBoard();
  if (!b || !changesOf(b).length) return null;
  return (
    <ChangesCard b={b} limit={3} className={className}
      more={<Link href="/analysis?tab=market&view=rivals" className="mt-1 flex items-center justify-center gap-0.5 text-[14px] font-semibold text-brand">경쟁사 전체<ChevronRight className="h-4 w-4" /></Link>} />
  );
}

/* 회사 상세는 components/rival-detail.tsx (2026-12-08: 펼치기 → 하위 화면) */
const none = (t: string) => <p className="py-1.5 text-[14px] text-mute">{t}</p>;
export type OpenRival = (bizno: number, name: string) => void;

/* ---------- 주요 경쟁사 · 신규 진입 ---------- */

/** 직전 6개월 대비 투찰 변화 — 그 전 6개월 10건 이상이고 ±30% 이상일 때만 */
function trendOf(r: BoardRival): number | null {
  const s = r.stats;
  if (!s || s.prev6 < 10) return null;
  const c = (s.bids6 - s.prev6) / s.prev6;
  return Math.abs(c) >= 0.3 ? c : null;
}

function RivalRow({ r, onOpen }: { r: BoardRival; onOpen: OpenRival }) {
  const s = r.stats;
  const t = trendOf(r);
  return (
    <li>
      <button type="button" onClick={() => onOpen(r.bizno, r.name)} className="flex w-full items-center gap-2 py-3 text-left hover:opacity-80">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1">
            {r.fav && <Star aria-label="관심 경쟁사" className="h-3.5 w-3.5 shrink-0" fill="#F5B301" stroke="#F5B301" />}
            <span className="truncate text-[15px] font-semibold">{r.name}</span>
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] tabular-nums text-mute">
            <span>겹침 {r.shared.toLocaleString()}건</span>
            {s && <span>· 투찰 {s.bids.toLocaleString()}</span>}
            {t !== null && <span className={`${badge} ${t > 0 ? 'bg-caution-soft text-caution' : 'bg-fill text-sub'}`}>투찰 {t > 0 ? '▲' : '▼'}{Math.round(Math.abs(t) * 100)}%</span>}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[17px] font-bold tabular-nums leading-tight">{s ? `낙찰 ${s.wins.toLocaleString()}` : '계산 중'}</span>
          {s && s.amount > 0 && <span className="block text-[12px] tabular-nums text-mute">{won(s.amount)}</span>}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-mute" />
      </button>
    </li>
  );
}

const RIVAL_TIP = '주요 경쟁사는 ☆로 등록한 관심 경쟁사(최대 10곳, 맨 위)와 최근 3년 우리와 투찰 이력이 가장 비슷한 회사 10곳입니다. 겹침은 우리와 같은 공고에 투찰한 횟수(3년)입니다. 투찰·낙찰·낙찰 금액은 우리와 상관없이 그 회사 전체의 최근 12개월 개찰 기준이고, 낙찰은 최종낙찰자 기준입니다. 투찰 추세는 직전 6개월 대비 최근 6개월 투찰 변화(±30% 이상일 때)입니다. 투찰 ▲▼는 직전 6개월 대비 최근 6개월 투찰 변화입니다. 회사를 누르면 월별 투찰·낙찰, 우리와 겹친 공고, 참가 지역, 금액대, 주요 거래 기관을 봅니다. 통계는 3일마다 다시 계산합니다.';
const NEW_TIP = '우리 시장(최근 3년 우리가 투찰한 품목·업종)의 최근 12개월 공고에서, 최근 90일 안에 처음 투찰한 회사입니다. 2건 이상 투찰한 회사만 보입니다. 수집 기간보다 전에 투찰한 이력은 반영되지 않습니다.';

function NewcomerList({ d, onOpen }: { d: Newcomers | 'pending' | null | undefined; onOpen: OpenRival }) {
  if (d === undefined) return <LoadingBox className="h-32" tone="fill" />;
  if (d === null) return none('불러오지 못함');
  if (d === 'pending') return <p className="py-4 text-center text-[14px] text-mute">계산 중 · 다음 미리 계산 때 표시됩니다</p>;
  return (
    <div>
      <p className="flex flex-wrap items-baseline gap-x-2 text-[14px] text-sub">
        신규 진입 <b className="text-[20px] font-bold tabular-nums text-ink">{d.new.toLocaleString()}</b>곳
        <span className="text-[13px] tabular-nums text-mute">참가 업체 {d.firms.toLocaleString()}곳 · 공고 {d.openings.toLocaleString()}건 · 최근 12개월</span>
      </p>
      {d.items.length ? (
        <ul className="mt-1 divide-y divide-line">
          {d.items.map((c) => (
            <li key={c.bizno}>
              <button type="button" onClick={() => onOpen(c.bizno, c.name)} className="flex w-full items-center gap-2 py-3 text-left hover:opacity-80">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{c.name}</span>
                  <span className="mt-1 block text-[12px] tabular-nums text-mute">첫 투찰 {md(c.first)}</span>
                </span>
                <span className="shrink-0 text-[13px] tabular-nums text-mute">투찰 {c.bids} · 낙찰 {c.wins}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-mute" />
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="py-4 text-center text-[14px] text-mute">최근 90일 신규 진입 없음</p>}
    </div>
  );
}

/** 시장 분석 — 경쟁사 (주요 경쟁사 · 신규 진입) + 경쟁사 변화 */
export function RivalSection({ onOpen, footer, bare = false }: { onOpen: OpenRival; footer?: ReactNode; bare?: boolean }) {
  const b = useBoard();
  const [view, setView] = useState<'rivals' | 'new'>('rivals');
  const [sort, setSort] = useState<'shared' | 'amount'>('shared');
  const [nc, setNc] = useState<Newcomers | 'pending' | null | undefined>(undefined);
  useEffect(() => { if (view === 'new' && nc === undefined) fetchNewcomers().then(setNc).catch(() => setNc(null)); }, [view, nc]);

  if (b === undefined) return <LoadingBox className="h-48" />;
  if (!b) return null; // 074 실행 전 · 회사 확인 전 · 시장 분석 전

  const order = (x: BoardRival, y: BoardRival) => sort === 'amount' ? (y.stats?.amount ?? -1) - (x.stats?.amount ?? -1) : y.shared - x.shared;
  // 081: 관심 경쟁사는 위에 고정, 주요 경쟁사는 겹치지 않게
  const favs = [...(b.favs ?? [])].sort(order);
  const favSet = new Set(favs.map((f) => f.bizno));
  const rivals = (b.rivals ?? []).filter((r) => !favSet.has(r.bizno)).sort(order);
  const autoN = (b.rivals ?? []).length;
  return (
    <>
      {!bare && <div className="px-1 pt-2"><h3 className="text-[17px] font-bold">경쟁사</h3></div>}
      {/* bare = 하위 화면(폭 760) → 한 줄로 쌓음 */}
      <div className={`grid gap-3 lg:items-start lg:gap-4 ${bare ? '' : 'lg:grid-cols-2'}`}>
        <Card>
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-2">
              <button type="button" onClick={() => setView('rivals')} className={tab(view === 'rivals')}>주요 경쟁사 {autoN + favs.filter((f) => !f.auto).length}</button>
              <button type="button" onClick={() => setView('new')} className={tab(view === 'new')}>신규 진입{nc && nc !== 'pending' ? ` ${nc.new}` : ''}</button>
            </div>
            <Tip title={view === 'rivals' ? '주요 경쟁사' : '신규 진입'}>{view === 'rivals' ? RIVAL_TIP : NEW_TIP}</Tip>
          </div>
          {view === 'rivals' ? (
            <div className="mt-3">
              <div className="flex gap-1">
                <button type="button" onClick={() => setSort('shared')} className={small(sort === 'shared')}>겹침순</button>
                <button type="button" onClick={() => setSort('amount')} className={small(sort === 'amount')}>낙찰 금액순</button>
              </div>
              {favs.length > 0 ? (
                <>
                  <p className="mt-3 flex items-center gap-1 text-[12px] font-semibold text-sub"><Star className="h-3 w-3" fill="#F5B301" stroke="#F5B301" />관심 경쟁사 {favs.length}</p>
                  <ul className="divide-y divide-line">{favs.map((r) => <RivalRow key={r.bizno} r={r} onOpen={onOpen} />)}</ul>
                  {rivals.length > 0 && <p className="mt-3 border-t border-line pt-3 text-[12px] font-semibold text-sub">유사 이력 경쟁사 {rivals.length}</p>}
                </>
              ) : (
                <p className="mt-2 flex items-center gap-1 text-[12px] text-mute"><Star className="h-3 w-3" />관심 경쟁사 등록 · 개찰 결과·경쟁사 상세의 ☆</p>
              )}
              <ul className="divide-y divide-line">
                {rivals.map((r) => <RivalRow key={r.bizno} r={r} onOpen={onOpen} />)}
              </ul>
              {footer}
            </div>
          ) : <div className="mt-3"><NewcomerList d={nc} onOpen={onOpen} /></div>}
        </Card>
        <ChangesCard b={b} />
      </div>
    </>
  );
}

'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Card } from './layout';
import { Tip } from './tip';
import { LoadingBox } from './loading';
import { fetchMyOrgRegions, fetchRivalMonth, fetchRivalProfile, fetchRivalShared, type OrgRegion, type RivalBid, type RivalProfile, type RivalShared } from '@/lib/analysis';
import { canonicalRegion, hasSigungu, splitLocation } from '@/lib/data';
import { useStore } from '@/lib/store';
import { MapPin } from 'lucide-react';
import { KoreaMap } from './korea-map';
import { fmtShort } from '@/lib/format';

/*
 * 경쟁사 상세 (2026-12-08 사용자 요청: '보기 어렵다', '월별 어디에 투찰했고 얼마나 낙찰 받았나', 지도)
 *  요약(12개월) · 월별 투찰·낙찰(달을 누르면 그 달 내역) · 우리와 겹친 공고 · 참가 지역(시도 타일 지도) · 금액대 ·
 *  주력 시장 · 신규 진출 · 주요 거래 기관(수의계약 포함)
 *  우위 전적·투찰률 습관은 넣지 않음 (12/6 사용자 결정)
 *  (12/9 사용자 확정) 순서 = 질문 우선순위: 12개월 → 경쟁 관계(겹침·참가 가능·우리 투찰 지역) → 월별 → 주요 거래 기관 →
 *  겹친 공고 → 신규 진출 → 지역·금액대 → 주력 시장 · 시군별 막대 비교는 숫자가 작아 의미가 없어 삭제
 */

const won = (n: number) => `${fmtShort(n)}원`;
const kst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600e3);
const ymOf = (iso: string) => kst(iso).toISOString().slice(0, 7);
const md = (iso: string) => { const d = kst(iso); return `${d.getUTCMonth() + 1}.${d.getUTCDate()}`; };
const mon = (ym: string) => Number(ym.slice(5));
const badge = 'whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] font-semibold';
const tile = 'rounded-xl bg-fill px-3 py-2.5';
const none = (t: string) => <p className="py-1.5 text-[14px] text-mute">{t}</p>;
const OrgLink = ({ org }: { org: string }) => <Link href={`/orgs?name=${encodeURIComponent(org)}`} className="truncate hover:opacity-80">{org}</Link>;
const Line = ({ left, right }: { left: ReactNode; right: ReactNode }) => (
  <li className="flex items-center justify-between gap-3 py-2 text-[14px]">
    <span className="flex min-w-0 items-center gap-1.5">{left}</span>
    <span className="shrink-0 tabular-nums text-mute">{right}</span>
  </li>
);
const Title = ({ t, tip }: { t: string; tip?: string }) => <span className="flex items-center gap-1">{t}{tip && <Tip title={t}>{tip}</Tip>}</span>;

function Result({ i }: { i: RivalBid }) {
  if (i.won) return <span className={`${badge} bg-ok-soft text-ok`}>낙찰</span>;
  if (i.note === 1) return <span className={`${badge} bg-bad-soft text-bad`}>하한 미달</span>;
  if (i.rank) return <span className={`${badge} bg-fill text-sub`}>{i.rank}순위</span>;
  return <span className={`${badge} bg-fill text-mute`}>투찰</span>;
}

/** 지난 12개월 칸 (빈 달 포함) */
function last12(): string[] {
  const now = kst(new Date().toISOString());
  const out: string[] = [];
  for (let k = 11; k >= 0; k--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

function Monthly({ p }: { p: RivalProfile }) {
  const [metric, setMetric] = useState<'bids' | 'amount'>('bids');
  const by = new Map((p.months ?? []).map((m) => [m.ym, m]));
  const cells = last12().map((ym) => by.get(ym) ?? { ym, bids: 0, wins: 0, amount: 0 });
  const [pick, setPick] = useState<string>(() => [...cells].reverse().find((c) => c.bids > 0)?.ym ?? cells.at(-1)!.ym);
  const [n, setN] = useState(10);
  const max = Math.max(1, ...cells.map((c) => (metric === 'bids' ? c.bids : c.amount)));
  const cur = cells.find((c) => c.ym === pick)!;
  // 086: 달을 누를 때 그 달 내역을 불러옴 · 실패(086 실행 전 등)하면 예전 저장값(최근 300건)으로
  const [got, setGot] = useState<{ ym: string; items: RivalBid[] | null } | null>(null);
  useEffect(() => {
    let on = true;
    if (!cur.bids) { setGot({ ym: pick, items: [] }); return; }
    setGot(null);
    fetchRivalMonth(p.bizno, pick).then((r) => { if (on) setGot({ ym: pick, items: r }); }).catch(() => { if (on) setGot({ ym: pick, items: null }); });
    return () => { on = false; };
  }, [p.bizno, pick, cur.bids]);
  // 막대(months)는 '지금부터 12개월' 기준이라 맨 앞 달은 일부만 셈 → 내역도 같은 범위로 자름
  const from = (() => { const d = new Date(); d.setMonth(d.getMonth() - 12); return d.getTime(); })();
  const live = got?.ym === pick ? got.items?.filter((i) => new Date(i.at).getTime() >= from) ?? null : undefined;
  const items = live ?? (live === null ? (p.list ?? []).filter((i) => ymOf(i.at) === pick) : []);
  const cut = live === null && items.length < cur.bids; // 예전 저장값은 최근 300건까지
  const small = (on: boolean) => `h-8 rounded-full px-3 text-[13px] font-semibold ${on ? 'bg-fill text-ink' : 'text-mute'}`;
  return (
    <Card title={<Title t="월별 투찰 · 낙찰" tip="그 회사 전체의 최근 12개월 개찰 기준입니다(우리와 겹친 공고만이 아닙니다). 막대를 누르면 그 달 투찰 내역을 봅니다. 기관은 수요기관 기준입니다." />}>
      <div className="flex gap-1">
        <button type="button" onClick={() => setMetric('bids')} className={small(metric === 'bids')}>투찰 · 낙찰</button>
        <button type="button" onClick={() => setMetric('amount')} className={small(metric === 'amount')}>낙찰 금액</button>
      </div>
      <p className="mt-3 flex flex-wrap items-baseline gap-x-2 text-[13px] tabular-nums">
        <b className="font-semibold">{Number(pick.slice(2, 4))}.{mon(pick)}월</b>
        <span>투찰 <b>{cur.bids.toLocaleString()}</b></span>
        <span>낙찰 <b className="text-ok">{cur.wins.toLocaleString()}</b></span>
        {cur.amount > 0 && <span className="text-mute">{won(cur.amount)}</span>}
      </p>
      <div className="mt-2 flex h-28 items-end gap-1">
        {cells.map((c) => {
          const v = metric === 'bids' ? c.bids : c.amount;
          const on = c.ym === pick;
          return (
            <button key={c.ym} type="button" onClick={() => { setPick(c.ym); setN(10); }} aria-label={`${mon(c.ym)}월`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
              <div className="relative flex w-full flex-1 items-end justify-center">
                <div className={`relative w-3/5 overflow-hidden rounded-t ${on ? 'bg-brand-tint ring-2 ring-brand' : 'bg-brand-tint'}`} style={{ height: v ? `${Math.max(3, (v / max) * 100)}%` : '2px' }}>
                  {metric === 'bids' && c.wins > 0 && <div className="absolute bottom-0 w-full bg-brand" style={{ height: `${(c.wins / Math.max(1, c.bids)) * 100}%`, minHeight: 2 }} />}
                  {metric === 'amount' && v > 0 && <div className="absolute inset-0 bg-brand" />}
                </div>
              </div>
              <span className={`text-[10px] tabular-nums ${on ? 'font-semibold text-ink' : 'text-mute'}`}>{mon(c.ym)}</span>
            </button>
          );
        })}
      </div>
      {metric === 'bids' && <p className="mt-2 flex gap-3 text-[11px] text-mute"><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-brand-tint" />투찰</span><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-brand" />낙찰</span></p>}

      <div className="mt-3 border-t border-line pt-1">
        {live === undefined && cur.bids > 0 ? <p className="py-6 text-center text-[13px] text-mute">불러오는 중</p> : items.length ? (
          <ul className="divide-y divide-line">
            {items.slice(0, n).map((i) => (
              <li key={i.id}>
                <Link href={`/analysis/${i.id}`} className="flex items-start gap-2 py-2.5 hover:opacity-80">
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-1 text-[14px]">{i.title}</span>
                    <span className="mt-0.5 block truncate text-[12px] tabular-nums text-mute">{md(i.at)}{i.parts ? ` · ${i.parts.toLocaleString()}곳 참가` : ''} · {i.org ?? '기관 미상'}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5">
                    <Result i={i} />
                    {i.won && i.amt ? <span className="text-[12px] tabular-nums text-sub">{won(i.amt)}</span> : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : none(cur.bids ? '내역 보관 기간 밖' : '투찰 없음')}
        {items.length > n && <button type="button" onClick={() => setN((v) => v + 20)} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">{items.length - n}건 더 보기</button>}
        {cut && items.length > 0 && items.length <= n && <p className="pt-2 text-[12px] text-mute">최근 300건까지 표시</p>}
      </div>
    </Card>
  );
}

function Shared({ bizno }: { bizno: number }) {
  const [d, setD] = useState<RivalShared | null | undefined>(undefined);
  const [n, setN] = useState(5);
  useEffect(() => { fetchRivalShared(bizno).then(setD).catch(() => setD(null)); }, [bizno]);
  if (d === null) return null; // 079 실행 전
  return (
    <Card title={<Title t="우리와 겹친 공고" tip="최근 12개월 개찰 중 우리 회사와 이 회사가 함께 투찰한 공고입니다(최근 20건 표시). 낙찰 업체를 함께 보여 줍니다. 1순위는 대부분 사정률 추첨이라 승패 전적은 따로 내지 않습니다." />}
      aside={d ? <span className="text-[13px] tabular-nums text-mute">12개월 {d.n.toLocaleString()}건</span> : undefined}>
      {d === undefined ? <LoadingBox className="h-24" tone="fill" /> : d.items.length ? (
        <>
          <ul className="-mt-1 divide-y divide-line">
            {d.items.slice(0, n).map((i) => (
              <li key={i.id}>
                <Link href={`/analysis/${i.id}`} className="flex items-start gap-2 py-2.5 hover:opacity-80">
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-1 text-[14px]">{i.title}</span>
                    <span className="mt-0.5 block truncate text-[12px] tabular-nums text-mute">{md(i.at)}{i.parts ? ` · ${i.parts.toLocaleString()}곳 참가` : ''} · {i.org ?? '기관 미상'}</span>
                  </span>
                  {i.winner === '우리 회사' ? <span className={`${badge} shrink-0 bg-ok-soft text-ok`}>우리 낙찰</span>
                    : i.winner === '상대' ? <span className={`${badge} shrink-0 bg-caution-soft text-caution`}>상대 낙찰</span>
                    : <span className="max-w-[96px] shrink-0 truncate text-[12px] text-mute">{i.winner ?? '낙찰 미정'}</span>}
                </Link>
              </li>
            ))}
          </ul>
          {d.items.length > n && <button type="button" onClick={() => setN(20)} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">{d.items.length - n}건 더 보기</button>}
        </>
      ) : none('최근 12개월 겹친 공고 없음')}
    </Card>
  );
}

/** 추천 설정 소재지('경상남도 창원시 의창구') → 지도 칸 이름('경남', '창원') */
const SIDO_SHORT: Record<string, string> = {
  서울특별시: '서울', 부산광역시: '부산', 대구광역시: '대구', 인천광역시: '인천', 대전광역시: '대전', 울산광역시: '울산', 세종특별자치시: '세종',
  경기도: '경기', 강원특별자치도: '강원', 충청북도: '충북', 충청남도: '충남', 전북특별자치도: '전북', 전남광주통합특별시: '전남', 경상북도: '경북', 경상남도: '경남', 제주특별자치도: '제주',
};
function myPlace(loc: string | null): { sido: string | null; sigun: string | null } {
  const { sido, sigungu } = splitLocation(loc);
  if (!sido) return { sido: null, sigun: null };
  const first = sigungu?.split(/\s+/)[0] ?? null;
  const sigun = first && first.length > 2 && /[시군]$/.test(first) ? first.slice(0, -1) : first;
  const short = SIDO_SHORT[sido] ?? null;
  // 광주·전남 통합 이름: 광주 구는 광주 칸
  return { sido: short === '전남' && sigun && ['동구', '서구', '남구', '북구', '광산구'].includes(sigun) && /광주/.test(loc ?? '') ? '광주' : short, sigun };
}
/** 우리 소재지로 공고 지역 제한을 통과하는지 (lib/judge 와 같은 기준 · 시군 미입력이면 판단 보류 = 통과로 셈) */
const canJoin = (loc: string, r: string[]) => {
  const l = canonicalRegion(loc);
  return r.some((x) => { const c = canonicalRegion(x); return l === c || l.startsWith(c + ' ') || (!hasSigungu(loc) && c.startsWith(l + ' ')); });
};

const REGION_TIP = '발주 기관의 소재지 기준입니다. 나라장터 수요기관 주소를 먼저 쓰고, 주소를 찾지 못한 기관은 기관 이름으로 추정합니다(예: 경상남도교육청 김해교육지원청 → 경남 김해). 둘 다 확인되지 않으면 지역 미상으로 세고, 아래 주요 투찰 기관(12개월 투찰 상위)에서 확인할 수 있습니다. 진할수록 상대 투찰이 많은 지역이고, 📍는 추천 설정의 우리 소재지입니다. 울릉도·독도는 오른쪽 위 상자에 경북 값으로 표시합니다. 시도를 누르면 그 시도의 상대·우리 투찰과 상대 투찰 상위 시군을 봅니다.';

function Regions({ p }: { p: RivalProfile }) {
  const { profile } = useStore();
  const [my, setMy] = useState<{ n: number; items: OrgRegion[] } | null | undefined>(undefined);
  useEffect(() => { fetchMyOrgRegions().then(setMy).catch(() => setMy(null)); }, []);
  const rows = p.org_regions ?? [];
  const total = rows.reduce((s, r) => s + r.bids, 0);
  const sidoOf = (list: OrgRegion[]) => { const m = new Map<string, { bids: number; wins: number }>(); for (const r of list) if (r.sido) { const x = m.get(r.sido) ?? { bids: 0, wins: 0 }; x.bids += r.bids; x.wins += r.wins; m.set(r.sido, x); } return m; };
  const rs = sidoOf(rows), ms = sidoOf(my?.items ?? []);
  const unknown = rows.filter((r) => !r.sido).reduce((s, r) => s + r.bids, 0);
  const known = total - unknown;
  const topOrgs = (() => {
    const m = new Map<string, [number, number]>();
    if (p.bid_orgs) return p.bid_orgs.slice(0, 5).map((x) => [x.org, x.bids, x.wins] as const);  // 086: 12개월 전체
    for (const i of p.list ?? []) if (i.org) { const x = m.get(i.org) ?? [0, 0]; x[0]++; if (i.won) x[1]++; m.set(i.org, x); }
    return [...m].sort((a, b) => b[1][0] - a[1][0]).slice(0, 5).map(([o, [n, w]]) => [o, n, w] as const);
  })();
  const home = myPlace(profile.location);
  const top = [...rs].sort((a, b) => b[1].bids - a[1].bids)[0]?.[0] ?? home.sido;
  const [pick, setPick] = useState<string | null>(null);
  const cur = pick ?? top;
  if (!total) return null;

  // 고른 시도의 상대 투찰 상위 시군 (시군 미상은 제외)
  const topSg = rows.filter((r) => r.sido === cur && r.sigun).sort((a, b) => b.bids - a.bids).slice(0, 3);
  const rc = rs.get(cur), mc = ms.get(cur);

  return (
    <Card title={<Title t="투찰 지역" tip={REGION_TIP} />} aside={<span className="text-[13px] tabular-nums text-mute">발주 기관 기준 · 12개월</span>}>
      {known === 0 ? (
        <p className="flex flex-wrap items-center gap-1.5 text-[13px]">
          <span className={`${badge} bg-fill text-sub`}>지역 미상 {unknown.toLocaleString()}건</span>
          <span className="text-mute">기관 소재지 확인 불가</span>
        </p>
      ) : <>
      <KoreaMap values={new Map([...rs].map(([k, v]) => [k, v.bids]))} pick={cur} home={home.sido} onPick={setPick} />
      {/* 상위 시도 칩 — 지도에서 작은 광역시도 바로 고를 수 있게 */}
      <div className="mt-2 flex flex-wrap justify-center gap-1.5">
        {[...rs].sort((x, y) => y[1].bids - x[1].bids).slice(0, 6).map(([sd, v]) => (
          <button key={sd} type="button" onClick={() => setPick(sd)}
            className={`h-7 rounded-full px-2.5 text-[12px] tabular-nums ${cur === sd ? 'bg-ink text-white' : 'bg-fill text-sub'}`}>
            {sd} {v.bids.toLocaleString()}
          </button>
        ))}
      </div>
      <p className="mt-2 flex flex-wrap justify-center gap-x-3 text-[11px] text-mute">
        <span>상대 투찰 {total.toLocaleString()}건</span>
        {unknown > 0 && <span className={unknown * 10 >= total * 3 ? 'font-semibold text-caution' : ''}>지역 미상 {unknown.toLocaleString()}건</span>}
        {home.sido && <span className="flex items-center gap-0.5"><MapPin className="h-3 w-3 text-bad" />우리 소재지</span>}
      </p>

      <div className="mt-3 border-t border-line pt-3">
        <p className="flex flex-wrap items-baseline gap-x-2 text-[14px]">
          <b className="font-semibold">{cur}</b>
          <span className="tabular-nums text-sub">상대 투찰 {(rc?.bids ?? 0).toLocaleString()} · 낙찰 {(rc?.wins ?? 0).toLocaleString()}</span>
          {my && <span className="tabular-nums text-mute">우리 투찰 {(mc?.bids ?? 0).toLocaleString()}</span>}
        </p>
        {topSg.length > 0 && <p className="mt-1 text-[13px] tabular-nums text-mute">{topSg.map((r) => `${r.sigun} ${r.bids}`).join(' · ')}</p>}
      </div>
      </>}

      {/* 주요 투찰 기관 — 지역을 모르는 기관(전국 기관 등)도 여기서 보임 (086부터 12개월 전체, 그 전 저장값은 최근 300건) */}
      {topOrgs.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-[13px] font-semibold text-sub">주요 투찰 기관</p>
          <ul className="mt-1">
            {topOrgs.map(([org, n, w]) => (
              <li key={org} className="flex items-center justify-between gap-3 py-1.5 text-[14px]">
                <OrgLink org={org} />
                <span className="shrink-0 tabular-nums text-mute">투찰 {n}{w ? ` · 낙찰 ${w}` : ''}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

const REL_TIP = '최근 12개월 기준입니다. 겹침은 우리 회사와 이 회사가 함께 투찰한 공고 수이고, 비율은 이 회사 전체 투찰 중 그 비중입니다. 비중이 높을수록 우리 시장에 집중한 회사입니다. 참가 가능은 이 회사가 투찰한 공고 중 우리 소재지(추천 설정)로도 참가할 수 있는 공고의 비율이며, 공고의 지역 제한만 봅니다(업종 면허·실적 제한은 보지 않음). 우리 투찰 지역은 이 회사 투찰 중 우리가 최근 12개월 투찰한 시군(발주 기관 소재지)에서 나온 비율입니다.';
/** 경쟁 관계 — '진짜 경쟁자인가' (12/9 사용자 확정) */
function Relation({ p }: { p: RivalProfile }) {
  const { profile } = useStore();
  const [sh, setSh] = useState<RivalShared | null | undefined>(undefined);
  const [my, setMy] = useState<{ n: number; items: OrgRegion[] } | null | undefined>(undefined);
  useEffect(() => { fetchRivalShared(p.bizno).then(setSh).catch(() => setSh(null)); }, [p.bizno]);
  useEffect(() => { fetchMyOrgRegions().then(setMy).catch(() => setMy(null)); }, []);
  const rows = p.org_regions ?? [];
  // 참가 가능 — 지역 제한 묶음(rl) 기준 · 제한 없음(r null)은 참가 가능
  let can = 0, all = 0;
  if (profile.location) for (const r of rows) for (const g of r.rl ?? []) { all += g.n; if (!g.r?.length || canJoin(profile.location, g.r)) can += g.n; }
  // 우리 투찰 지역 — 같은 시도·시군
  const mine = new Set((my?.items ?? []).filter((r) => r.sido).map((r) => `${r.sido}|${r.sigun ?? ''}`));
  const known = rows.filter((r) => r.sido).reduce((s, r) => s + r.bids, 0);
  const inMine = rows.filter((r) => r.sido && mine.has(`${r.sido}|${r.sigun ?? ''}`)).reduce((s, r) => s + r.bids, 0);
  const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;
  const cells: { k: string; v: string; sub: string }[] = [];
  if (sh) cells.push({ k: '겹침', v: `${sh.n.toLocaleString()}건`, sub: p.bids ? `비중 ${pct(sh.n, p.bids)}` : '' });
  if (all > 0) cells.push({ k: '참가 가능', v: pct(can, all), sub: '지역 제한 기준' });
  if (my && my.n > 0 && known > 0) cells.push({ k: '우리 투찰 지역', v: pct(inMine, known), sub: '상대 투찰 중' });
  if (sh === undefined || my === undefined) return <LoadingBox className="h-24" />;
  if (!cells.length) return null;
  return (
    <Card title={<Title t="경쟁 관계" tip={REL_TIP} />} aside={<span className="text-[13px] text-mute">12개월</span>}>
      <div className={`grid gap-2 ${cells.length === 3 ? 'grid-cols-3' : cells.length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {cells.map((c) => (
          <div key={c.k} className={tile}>
            <p className="text-[12px] text-mute">{c.k}</p>
            <p className="text-[18px] font-bold tabular-nums">{c.v}</p>
            {c.sub && <p className="text-[12px] tabular-nums text-mute">{c.sub}</p>}
          </div>
        ))}
      </div>
      {my && my.n > 0 && my.n < 10 && <p className="mt-2"><span className={`${badge} bg-fill text-mute`}>우리 표본 적음 · 12개월 {my.n}건</span></p>}
    </Card>
  );
}

const BANDS = ['', '5천만 미만', '5천만~1억', '1억~3억', '3억~10억', '10억 이상'];
function Bands({ p }: { p: RivalProfile }) {
  const rows = p.bands ?? [];
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.map((r) => r.bids));
  return (
    <Card title={<Title t="금액대" tip="기초금액(없으면 예정가격) 기준 투찰·낙찰 건수입니다. 막대는 투찰, 진한 부분은 낙찰입니다." />}>
      <ul className="space-y-2.5">
        {[1, 2, 3, 4, 5].map((b) => {
          const r = rows.find((x) => x.band === b) ?? { band: b, bids: 0, wins: 0 };
          return (
            <li key={b} className="flex items-center gap-2 text-[13px]">
              <span className="w-[72px] shrink-0 text-sub">{BANDS[b]}</span>
              <span className="relative h-3 flex-1 overflow-hidden rounded-full bg-fill">
                <span className="absolute inset-y-0 left-0 rounded-full bg-brand-tint" style={{ width: `${(r.bids / max) * 100}%` }} />
                <span className="absolute inset-y-0 left-0 rounded-full bg-brand" style={{ width: `${(r.wins / max) * 100}%` }} />
              </span>
              <span className="w-[92px] shrink-0 text-right tabular-nums text-mute">{r.bids.toLocaleString()} · <b className="text-ok">{r.wins.toLocaleString()}</b></span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-right text-[11px] text-mute">투찰 · 낙찰</p>
    </Card>
  );
}

export function RivalDetail({ bizno, mySegs, onName }: { bizno: number; mySegs: Set<string>; onName?: (n: string) => void }) {
  const [p, setP] = useState<RivalProfile | 'timeout' | null | undefined>(undefined);
  useEffect(() => { setP(undefined); fetchRivalProfile(bizno).then((r) => { setP(r); if (r && r !== 'timeout' && r.name) onName?.(r.name); }).catch(() => setP(null)); }, [bizno]); // eslint-disable-line react-hooks/exhaustive-deps
  if (p === undefined) return <LoadingBox className="h-64" />;
  if (p === 'timeout') return <p className="rounded-box bg-white px-5 py-10 text-center text-[15px] text-mute">투찰 건수가 많아 상세 계산 시간이 초과되었습니다</p>;
  if (!p) return <p className="rounded-box bg-white px-5 py-10 text-center text-[15px] text-mute">상세 계산 중입니다 · 잠시 뒤 다시 열어 주세요</p>;
  const rate = p.bids ? p.wins / p.bids : 0;
  const news = p.new_markets.length + p.new_orgs.length;
  const v2 = (p.v ?? 1) >= 2;
  return (
    <div className="space-y-3 lg:space-y-4">
      <Card title={<Title t="최근 12개월" tip="그 회사 전체의 최근 12개월 개찰 기준입니다. 낙찰은 최종낙찰자 기준이고, 낙찰 금액은 낙찰한 투찰 금액의 합입니다." />}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className={tile}><p className="text-[12px] text-mute">투찰</p><p className="text-[18px] font-bold tabular-nums">{p.bids.toLocaleString()}</p></div>
          <div className={tile}><p className="text-[12px] text-mute">낙찰</p><p className="text-[18px] font-bold tabular-nums">{p.wins.toLocaleString()}</p></div>
          <div className={tile}><p className="text-[12px] text-mute">낙찰률</p><p className="text-[18px] font-bold tabular-nums">{p.bids ? `${(rate * 100).toFixed(rate < 0.1 ? 1 : 0)}%` : '–'}</p></div>
          <div className={tile}><p className="text-[12px] text-mute">낙찰 금액</p><p className="text-[18px] font-bold tabular-nums">{p.amount ? won(p.amount) : '0원'}</p></div>
        </div>
      </Card>

      {v2 && p.org_regions && <Relation p={p} />}
      {v2 && <Monthly p={p} />}
      <Card title={<Title t="주요 거래 기관" tip="최근 12개월 낙찰 금액 상위 기관(개찰 기준)과, 계약 데이터의 수의계약 거래처입니다." />}>
        {p.top_orgs.length ? (
          <ul className="-my-1">{p.top_orgs.map((o) => <Line key={o.org} left={<><span className={`${badge} bg-ok-soft text-ok`}>낙찰</span><OrgLink org={o.org} /></>} right={`${o.wins}건 · ${won(o.amount)}`} />)}</ul>
        ) : none('최근 12개월 낙찰 없음')}
        {p.sui.length > 0 && (
          <>
            <p className="mt-3 flex items-center justify-between border-t border-line pt-3 text-[12px] text-mute"><span>수의계약 거래처</span><span className="tabular-nums">{p.sui_n.toLocaleString()}건 · {won(p.sui_amount)}</span></p>
            <ul>{p.sui.map((o) => <Line key={o.org} left={<><span className={`${badge} bg-caution-soft text-caution`}>수의계약</span><OrgLink org={o.org} /></>} right={`${o.n}건 · ${won(o.amount)}`} />)}</ul>
          </>
        )}
      </Card>
      <Shared bizno={bizno} />
      <Card title="신규 진출" aside={<span className="text-[13px] text-mute">최근 90일 · {news}건</span>}>
        {news ? (
          <ul className="-my-1">
            {p.new_markets.map((m) => (
              <Line key={m.key}
                left={<><span className={`${badge} bg-fill text-sub`}>시장</span><span className="truncate">{m.name ?? m.key}</span>{mySegs.has(m.key) && <span className={`${badge} bg-brand-soft text-brand`}>우리 시장</span>}</>}
                right={`투찰 ${m.bids} · 낙찰 ${m.wins}`} />
            ))}
            {p.new_orgs.map((o) => (
              <Line key={o.org} left={<><span className={`${badge} bg-fill text-sub`}>기관</span><OrgLink org={o.org} /></>} right={o.wins ? `낙찰 ${o.wins} · 투찰 ${o.bids}` : `투찰 ${o.bids}`} />
            ))}
          </ul>
        ) : none('신규 진출 없음')}
      </Card>
      {v2 && (p.org_regions ? <Regions p={p} /> : null)}
      {v2 && <Bands p={p} />}

      <Card title="주력 시장">
        {p.markets.length ? (
          <ul className="-my-1">{p.markets.map((m) => (
            <Line key={m.key}
              left={<><span className="shrink-0 text-[12px] text-mute">{m.type}</span><span className="truncate">{m.name ?? m.key}</span>{mySegs.has(m.key) && <span className={`${badge} bg-brand-soft text-brand`}>우리 시장</span>}</>}
              right={`투찰 ${m.bids} · 낙찰 ${m.wins}`} />
          ))}</ul>
        ) : none('분류된 시장 없음')}
      </Card>


    </div>
  );
}

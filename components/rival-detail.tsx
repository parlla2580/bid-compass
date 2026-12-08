'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Card } from './layout';
import { Tip } from './tip';
import { LoadingBox } from './loading';
import { fetchRivalProfile, fetchRivalShared, type RivalProfile, type RivalShared } from '@/lib/analysis';
import { fmtShort } from '@/lib/format';

/*
 * 경쟁사 상세 (2026-12-08 사용자 요청: '보기 어렵다', '월별 어디에 투찰했고 얼마나 낙찰 받았나', 지도)
 *  요약(12개월) · 월별 투찰·낙찰(달을 누르면 그 달 내역) · 우리와 겹친 공고 · 참가 지역(시도 타일 지도) · 금액대 ·
 *  주력 시장 · 신규 진출 · 주요 거래 기관(수의계약 포함)
 *  우위 전적·투찰률 습관은 넣지 않음 (12/6 사용자 결정)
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

type Item = NonNullable<RivalProfile['list']>[number];
function Result({ i }: { i: Item }) {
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
  const items = (p.list ?? []).filter((i) => ymOf(i.at) === pick);
  const cut = items.length < cur.bids; // 내역은 최근 300건까지
  const small = (on: boolean) => `h-8 rounded-full px-3 text-[13px] font-semibold ${on ? 'bg-fill text-ink' : 'text-mute'}`;
  return (
    <Card title={<Title t="월별 투찰 · 낙찰" tip="그 회사 전체의 최근 12개월 개찰 기준입니다(우리와 겹친 공고만이 아닙니다). 막대를 누르면 그 달 투찰 내역을 봅니다. 기관은 수요기관 기준이고, 내역은 최근 300건까지 보관합니다." />}>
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
        {items.length ? (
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

/* 시도 타일 지도 — 대략적인 위치 (열, 행) */
const SIDO: [string, number, number][] = [
  ['서울', 1, 0], ['강원', 2, 0],
  ['인천', 0, 1], ['경기', 1, 1], ['충북', 2, 1], ['경북', 3, 1],
  ['충남', 0, 2], ['세종', 1, 2], ['대전', 2, 2], ['대구', 3, 2],
  ['전북', 0, 3], ['경남', 2, 3], ['울산', 3, 3],
  ['광주', 0, 4], ['전남', 1, 4], ['부산', 3, 4],
  ['제주', 0, 5],
];
function Regions({ p }: { p: RivalProfile }) {
  const by = new Map((p.regions ?? []).map((r) => [r.sido, r]));
  const total = (p.regions ?? []).reduce((s, r) => s + r.bids, 0);
  const nat = by.get('전국');
  const local = (p.regions ?? []).filter((r) => r.sido !== '전국');
  const max = Math.max(1, ...local.map((r) => r.bids));
  const [pick, setPick] = useState<string | null>(() => local[0]?.sido ?? null);
  if (!total) return null;
  const cur = pick ? by.get(pick) : undefined;
  const tone = (n: number) => { const x = n / max; return !n ? 'bg-fill text-mute' : x > 0.66 ? 'bg-brand text-white' : x > 0.33 ? 'bg-brand/60 text-white' : x > 0.1 ? 'bg-brand-tint text-brand-strong' : 'bg-brand-soft text-brand'; };
  return (
    <Card title={<Title t="참가 지역" tip="공고의 참가 지역 제한(시도) 기준입니다. 회사 소재지가 아닙니다. 지역 제한이 없는 공고는 전국으로 셉니다. 진할수록 투찰이 많은 지역이고, 칸을 누르면 숫자를 봅니다." />}
      aside={<span className="text-[13px] tabular-nums text-mute">12개월 {total.toLocaleString()}건</span>}>
      <div className="mx-auto grid max-w-[300px] grid-cols-4 gap-1.5">
        {SIDO.map(([s, c, r]) => {
          const n = by.get(s)?.bids ?? 0;
          return (
            <button key={s} type="button" onClick={() => setPick(s)} style={{ gridColumn: c + 1, gridRow: r + 1 }}
              className={`flex h-12 flex-col items-center justify-center rounded-lg text-[12px] leading-tight ${tone(n)} ${pick === s ? 'ring-2 ring-ink ring-offset-1' : ''}`}>
              <span className="font-semibold">{s}</span>
              <span className="tabular-nums opacity-80">{n ? n.toLocaleString() : '·'}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className={tile}>
          <p className="text-[12px] text-mute">{pick ?? '지역'}</p>
          <p className="text-[15px] font-bold tabular-nums">투찰 {(cur?.bids ?? 0).toLocaleString()} · 낙찰 {(cur?.wins ?? 0).toLocaleString()}</p>
        </div>
        <div className={tile}>
          <p className="text-[12px] text-mute">전국 · 지역 제한 없음</p>
          <p className="text-[15px] font-bold tabular-nums">투찰 {(nat?.bids ?? 0).toLocaleString()} · 낙찰 {(nat?.wins ?? 0).toLocaleString()}</p>
        </div>
      </div>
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
  const [p, setP] = useState<RivalProfile | null | undefined>(undefined);
  useEffect(() => { setP(undefined); fetchRivalProfile(bizno).then((r) => { setP(r); if (r?.name) onName?.(r.name); }).catch(() => setP(null)); }, [bizno]); // eslint-disable-line react-hooks/exhaustive-deps
  if (p === undefined) return <LoadingBox className="h-64" />;
  if (!p) return <p className="rounded-box bg-white px-5 py-10 text-center text-[15px] text-mute">상세 계산 중 · 잠시 뒤 다시 열어 주세요</p>;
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

      {v2 && <Monthly p={p} />}
      <Shared bizno={bizno} />
      {v2 && <div className="grid gap-3 sm:grid-cols-2 sm:items-start lg:gap-4"><Regions p={p} /><Bands p={p} /></div>}

      <Card title="주력 시장">
        {p.markets.length ? (
          <ul className="-my-1">{p.markets.map((m) => (
            <Line key={m.key}
              left={<><span className="shrink-0 text-[12px] text-mute">{m.type}</span><span className="truncate">{m.name ?? m.key}</span>{mySegs.has(m.key) && <span className={`${badge} bg-brand-soft text-brand`}>우리 시장</span>}</>}
              right={`투찰 ${m.bids} · 낙찰 ${m.wins}`} />
          ))}</ul>
        ) : none('분류된 시장 없음')}
      </Card>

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
    </div>
  );
}

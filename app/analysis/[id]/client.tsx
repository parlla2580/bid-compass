'use client';

import { FavStar } from '@/components/fav-star';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { COPY } from '@/lib/copy';
import { useEffect, useMemo, useState } from 'react';
import { Card } from '@/components/layout';
import { BidTracker } from '@/components/first-rank-card';
import { fmtDateTime, fmtShort, fmtWon, fmtRate } from '@/lib/format';
import { fetchOpeningDetail, rivalHref, type OpeningBidder, type OpeningDetail } from '@/lib/analysis';
import { useStore } from '@/lib/store';
import { Tip } from '@/components/tip';
import { PriceFlow } from '@/components/price-flow';
import { TERMS } from '@/lib/terms';
import { LoadingBox } from '@/components/loading';

/*
 * 개찰 결과 요약 — 기초금액·예정가격·사정률·낙찰자, 참가업체 투찰률 분포(밀도 곡선 + 점)
 * 011 my_opening_detail — 066 부터 참여하지 않은 개찰도 (회사 확인 회원, 하루 300건)
 */
export default function OpeningView({ id }: { id: number }) {
  const { account, loaded } = useStore();
  const [d, setD] = useState<OpeningDetail | null | undefined>(undefined);
  useEffect(() => { if (account) fetchOpeningDetail(id).then(setD).catch(() => setD(null)); }, [id, account]);

  if (!loaded || (account && d === undefined)) return <main className="space-y-3 px-5 pt-4 lg:px-0">{[0, 1].map((i) => <LoadingBox key={i} className="h-40" spin={i === 0} />)}</main>;
  if (!account || !d || !d.verified || !d.found || !d.opening || d.limited) {
    return (
      <main className="px-5 pt-16 text-center lg:px-0">
        <p className="text-[15px] text-sub">{!account ? '로그인이 필요합니다' : d && !d.verified ? '회사 확인을 마친 회원만 볼 수 있습니다' : d?.limited ? '오늘 열람 한도(300건) 초과 · 내일 다시 볼 수 있습니다' : '개찰 결과 없음'}</p>
        <Link href="/analysis" className="mt-3 inline-block text-[15px] font-semibold text-brand">입찰 분석으로</Link>
      </main>
    );
  }

  const o = d.opening;
  const bidders = d.bidders ?? [];
  const me = bidders.find((b) => b.me);
  const valid = bidders.filter((b) => b.note === null && b.rate !== null);
  const floor = o.floor_rate ?? estimateFloor(bidders);

  const pending = !o.winner && !o.winner_is_me; // 적격심사·PQ 등으로 낙찰자 결정 전
  // 결과는 문장 대신 짧은 이름표로 (2026-11-18 사용자: '~어요'는 자리만 차지)
  const verdict = o.winner_is_me ? { t: '낙찰', c: 'bg-brand text-white' }
    : me?.note === 1 ? { t: '하한 미달', c: 'bg-bad-soft text-bad' }
      : me?.rank ? { t: `${me.rank}위`, c: 'bg-ink text-white' }
        : d.mine === false ? { t: '미참여', c: 'bg-fill text-sub' } : { t: '결과 확인 중', c: 'bg-fill text-sub' };

  return (
    <main className="space-y-3 px-5 pb-28 lg:space-y-4 lg:px-0 lg:pb-0">
      <section className="pt-1">
        <p className="text-[14px] text-mute">{o.type} · {o.demand_org ?? o.org} · 개찰 {fmtDateTime(new Date(o.opened_at))}</p>
        <h1 className="mt-1.5 text-[22px] font-bold leading-snug tracking-tight lg:text-[26px]">{o.title}</h1>
        <p className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[15px] text-sub">
          <span className={`rounded-md px-2 py-0.5 text-[15px] font-bold ${verdict.c}`}>{verdict.t}</span>
          {me?.rate ? <span className="tabular-nums">{fmtRate(me.rate)}{me.amount ? <span className="text-mute"> · {fmtWon(me.amount)}</span> : null}</span> : null}
        </p>
      </section>

      {/* 결과 차이 — 이름표 + 금액 + 위치 막대 (2026-11-18 로드맵 1) */}
      <Review o={o} bidders={bidders} floor={floor} />

      {/* 입찰 진행 추적 — 1순위였거나 낙찰한 건 (기획 16장 A1) */}
      <BidTracker openingId={o.id} bidNo={o.bid_no} openedAt={o.opened_at} rank={me?.rank ?? null} won={o.winner_is_me} decided={!pending} />

      {/* 핵심 숫자 */}
      <section className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3">
        <Stat k="낙찰자" v={o.winner_is_me ? '우리 회사' : o.winner ?? '결정 전'} href={!o.winner_is_me && o.winner_bizno ? rivalHref(o.winner_bizno) : undefined} sub={pending ? `1순위 ${bidders.find((b) => b.rank === 1)?.name ?? '-'}` : undefined} small />
        {/* 2026-11-29 PPT 피드백 6: 낙찰금액은 브랜드색 테두리로 강조 + ⓘ 금액 흐름 (빨강은 나쁜 신호 전용) */}
        <Stat k="낙찰금액" hl tip={<Tip title="낙찰금액">{TERMS['낙찰금액']}<PriceFlow now="낙찰금액" /></Tip>}
          v={o.winner_amount ? `${fmtShort(o.winner_amount)}원` : '–'} sub={o.winner_rate ? `낙찰률 ${fmtRate(o.winner_rate)}` : undefined} />
        <Stat k="사정률" tip={<Tip title="사정률">{TERMS['사정률']}<PriceFlow now="사정률" /></Tip>}
          v={o.sajeong ? `${o.sajeong}%` : '–'} sub={o.planned_price ? `예정가격 ${fmtShort(o.planned_price)}원` : undefined} />
        <Stat k="참가업체" v={o.participants ? `${o.participants.toLocaleString()}곳` : '–'} sub={o.base_amount ? `기초금액 ${fmtShort(o.base_amount)}원` : undefined} />
      </section>

      {/* 분포 — 투찰률 / 건 사정률 */}
      {valid.length >= 2 ? <DistributionCard o={o} bidders={bidders} floor={floor} /> : (
        <Card title="참가업체 분포">
          <p className="py-8 text-center text-[14px] text-mute">{o.details_fetched ? '분포를 그릴 만큼 투찰 기록이 없습니다' : '이 개찰은 아직 투찰 순위를 받지 못했습니다. 곧 채워집니다.'}</p>
        </Card>
      )}

      {/* 순위표 — 나와 1순위 주변 */}
      {bidders.length > 0 && <Ranking bidders={bidders} />}

      <p className="px-1 text-[13px] leading-relaxed text-mute">{COPY.reference} {COPY.firstNotWin}</p>
    </main>
  );
}

function Stat({ k, v, sub, small, hl, tip, href }: { k: string; v: string; sub?: string; small?: boolean; hl?: boolean; tip?: React.ReactNode; href?: string }) {
  return (
    <div className={`rounded-box bg-white px-4 py-4 lg:px-5 ${hl ? 'ring-2 ring-brand' : ''}`}>
      <p className={`flex items-center gap-1 text-[13px] ${hl ? 'font-semibold text-brand' : 'text-mute'}`}>{k}{tip}</p>
      {href
        ? <Link href={href} className={`mt-1 flex items-center font-bold ${small ? 'text-[17px]' : 'text-[22px]'} hover:text-brand`} title={v}><span className="truncate">{v}</span><ChevronRight className="h-4 w-4 shrink-0 text-mute" /></Link>
        : <p className={`mt-1 truncate font-bold ${small ? 'text-[17px]' : 'text-[22px]'} ${hl ? 'text-brand' : ''}`} title={v}>{v}</p>}
      {sub && <p className="mt-0.5 truncate text-[12px] text-mute">{sub}</p>}
    </div>
  );
}

/** 하한율이 없으면 투찰 기록으로 추정 (미달 업체 최고와 유효 업체 최저의 중간) */
/*
 * 결과 차이 — 결과마다 '얼마 차이였나'를 금액으로 (투찰률 차이 × 예정가격)
 *  · 낙찰·1순위: 2순위와의 차이 / 하한선과의 거리
 *  · 2위 이하: 1순위와의 차이, 그 사이 업체 수 — "○원 낮게 썼다면 1순위"
 *  · 하한 미달: 하한선(추정)보다 얼마 낮았나
 *  금액 차이는 개찰 뒤에야 알 수 있는 값(예정가격은 추첨) — 다음 입찰의 정답처럼 쓰지 않게 문구로 밝힘
 */
function Review({ o, bidders, floor: noticeFloor }: { o: NonNullable<OpeningDetail['opening']>; bidders: OpeningBidder[]; floor: number | null }) {
  // 공사는 A값 때문에 실제 하한선이 공고 하한율보다 높음 → 투찰 기록으로 추정한 선을 먼저 (027과 같은 원칙)
  const floor = (o.type === '공사' ? estimateFloor(bidders) : null) ?? noticeFloor;
  const me = bidders.find((b) => b.me);
  const P = o.planned_price ?? 0;
  if (!me || me.rate == null || !P) return null;
  const valid = bidders.filter((b) => b.note === null && b.rate != null).sort((a, b) => Number(a.rate) - Number(b.rate));
  const won = (pp: number) => fmtWon(Math.round((Math.abs(pp) / 100) * P));
  const myRate = Number(me.rate);
  const idx = valid.findIndex((b) => b.me);
  const first = valid[0];
  const second = valid[1];

  // 이름표 + 금액 하나 (문장 없이)
  let label: string, amount: string;
  if (me.note === 1 && floor) { label = '하한선까지 부족'; amount = won(floor - myRate); }
  else if (idx === 0 && second) { label = '2순위와 차이'; amount = won(Number(second.rate) - myRate); }
  else if (idx > 0 && first) { label = '1순위와 차이'; amount = won(myRate - Number(first.rate)); }
  else return null;

  // 위치 막대 — 하한선 · 다른 업체 · 1순위 · 우리 (투찰률 기준)
  const pts = [myRate, Number(first?.rate ?? myRate), ...(floor ? [floor] : []), ...(second ? [Number(second.rate)] : [])];
  const near = valid.slice(0, Math.max(idx + 1, 2) + 3).map((b) => Number(b.rate));
  const lo = Math.min(...pts, ...near), hi = Math.max(...pts, ...near);
  const pad = (hi - lo) * 0.12 || 0.01;
  const xn = (r: number) => ((r - (lo - pad)) / (hi - lo + 2 * pad)) * 100;
  const x = (r: number) => `${xn(r)}%`;
  const firstIsMe = idx === 0;
  // 하한선 이름이 1순위·우리 이름과 겹치면 막대 위로
  const floorUp = !!floor && [first && !firstIsMe ? Number(first.rate) : null, myRate].some((r) => r != null && Math.abs(xn(r) - xn(floor)) < 14);

  return (
    <section className="rounded-box bg-white px-5 pb-5 pt-4">
      <p className="flex items-center gap-1 text-[13px] text-mute">
        {label}
        <Tip title="금액 차이">투찰률 차이를 금액으로 바꾼 값입니다. 예정가격은 추첨이라 다음 입찰에 그대로 쓸 수는 없습니다.</Tip>
      </p>
      <p className={`mt-0.5 text-[28px] font-bold tabular-nums tracking-tight ${me.note === 1 ? 'text-bad' : 'text-ink'}`}>{amount}</p>
      <div className="relative mt-7 h-10">
        <div className="absolute inset-x-0 top-[9px] h-0.5 rounded-full bg-line" />
        {floor && (
          <span className="absolute top-0 -translate-x-1/2" style={{ left: x(floor) }}>
            <span className="mx-auto block h-5 w-0.5 bg-bad/70" />
            <span className={`block whitespace-nowrap text-cap text-bad ${floorUp ? 'absolute -top-5 left-1/2 -translate-x-1/2' : 'mt-1'}`}>하한선</span>
          </span>
        )}
        {near.filter((r, i) => i !== idx && i !== 0).map((r, i) => (
          <span key={i} className="absolute top-[6px] h-2 w-2 -translate-x-1/2 rounded-full bg-dim" style={{ left: x(r) }} />
        ))}
        {!firstIsMe && first && (
          <span className="absolute top-[3px] -translate-x-1/2 text-center" style={{ left: x(Number(first.rate)) }}>
            <span className="mx-auto block h-3.5 w-3.5 rounded-full bg-ink ring-2 ring-white" />
            <span className="mt-1 block whitespace-nowrap text-cap text-sub">1순위</span>
          </span>
        )}
        <span className="absolute top-[2px] -translate-x-1/2 text-center" style={{ left: x(myRate) }}>
          <span className="mx-auto block h-4 w-4 rounded-full bg-brand ring-2 ring-white" />
          <span className="mt-1 block whitespace-nowrap text-cap font-semibold text-brand">우리</span>
        </span>
      </div>
    </section>
  );
}

function estimateFloor(b: OpeningBidder[]): number | null {
  const below = b.filter((x) => x.note === 1 && x.rate).map((x) => Number(x.rate));
  const ok = b.filter((x) => x.note === null && x.rate).map((x) => Number(x.rate));
  if (!ok.length) return null;
  return below.length ? (Math.max(...below) + Math.min(...ok)) / 2 : null;
}

/** 분포 카드 — [투찰률 | 업체가 건 사정률] 두 가지 눈금 */
function DistributionCard({ o, bidders, floor }: { o: NonNullable<OpeningDetail['opening']>; bidders: OpeningBidder[]; floor: number | null }) {
  const canSajeong = !!o.base_amount && !!floor && !!o.sajeong;
  const [mode, setMode] = useState<'rate' | 'sajeong'>('rate');
  const m = canSajeong ? mode : 'rate';
  // 업체가 건 사정률 = 투찰금액 ÷ (기초금액 × 하한율). 실제 사정률보다 높게 건 업체만 하한 이상
  const val = (b: OpeningBidder) => m === 'rate'
    ? (b.rate !== null ? Number(b.rate) : null)
    : (b.amount ? (Number(b.amount) / (Number(o.base_amount) * (floor! / 100))) * 100 : null);
  return (
    <Card title="참가업체 분포" aside={canSajeong ? (
      <div className="flex rounded-[10px] bg-line/60 p-0.5 text-[13px]">
        {([['rate', '투찰률'], ['sajeong', '건 사정률']] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setMode(k)} aria-pressed={m === k}
            className={`rounded-[8px] px-3 py-1 font-semibold ${m === k ? 'bg-white text-ink shadow-sm' : 'text-mute'}`}>{label}</button>
        ))}
      </div>
    ) : <span className="text-[13px] text-mute">투찰률 = 투찰금액 ÷ 예정가격</span>}>
      <p className="-mt-1 mb-2 text-[13px] text-mute">
        {m === 'rate'
          ? '투찰률 = 투찰금액 ÷ 예정가격. 빨간 선보다 낮으면 하한 미달입니다.'
          : '건 사정률 = 투찰금액 ÷ (기초금액 × 하한율). 빨간 선보다 높게 건 곳만 하한을 넘었습니다.'}
      </p>
      <Distribution bidders={bidders} value={val}
        cut={m === 'rate' ? floor : Number(o.sajeong)}
        cutLabel={m === 'rate' ? `하한 ${floor?.toFixed(3)}%${o.floor_rate === null ? '(추정)' : ''}` : `실제 사정률 ${o.sajeong}%`} />
    </Card>
  );
}

/** 밀도 곡선(가우시안 커널) + 업체별 점 — 기준선, 우리, 낙찰자(없으면 1순위) 표시 */
function Distribution({ bidders, value, cut, cutLabel }: { bidders: OpeningBidder[]; value: (b: OpeningBidder) => number | null; cut: number | null; cutLabel: string }) {
  const pts = bidders.map((b) => ({ ...b, r: value(b) })).filter((p): p is OpeningBidder & { r: number } => p.r !== null && p.r > 0);
  const rates = pts.map((p) => p.r).sort((a, b) => a - b);
  const q = (p: number) => rates[Math.min(rates.length - 1, Math.max(0, Math.round(p * (rates.length - 1))))];
  // 낙찰자가 아직 없으면(적격심사 중 등) 1순위를 대신 표시
  const winP = pts.find((p) => p.winner);
  const firstP = winP ? null : pts.find((p) => p.rank === 1);
  const lead = winP ?? firstP;
  const meP = pts.find((p) => p.me);
  const marks = [cut, lead?.r, meP?.r].filter((x): x is number => x != null);
  let lo = Math.min(q(0.02), ...marks) - 0.3, hi = Math.max(q(0.98), ...marks) + 0.3;
  if (hi - lo < 1) { lo -= 0.5; hi += 0.5; }
  const W = 640, H = 210, padB = 28, top = 62, plotH = H - padB - top;
  const x = (v: number) => ((v - lo) / (hi - lo)) * W;
  const anchor = (v: number) => (x(v) > W - 90 ? 'end' : x(v) < 90 ? 'start' : 'middle');

  const curve = useMemo(() => {
    const inR = rates.filter((r) => r >= lo && r <= hi);
    if (inR.length < 2) return '';
    const mean = inR.reduce((s, v) => s + v, 0) / inR.length;
    const sd = Math.sqrt(inR.reduce((s, v) => s + (v - mean) ** 2, 0) / inR.length) || 0.1;
    const bw = Math.max(0.03, 1.06 * sd * Math.pow(inR.length, -0.2)); // 실버만 규칙
    const steps = 120, ys: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const v = lo + ((hi - lo) * i) / steps;
      ys.push(inR.reduce((s, r) => s + Math.exp(-0.5 * ((v - r) / bw) ** 2), 0));
    }
    const max = Math.max(...ys) || 1;
    return ys.map((y, i) => `${i ? 'L' : 'M'}${((i / steps) * W).toFixed(1)},${(top + plotH - (y / max) * plotH).toFixed(1)}`).join(' ');
  }, [rates, lo, hi, plotH]);

  const stack = new Map<number, number>();
  const dots = pts.filter((p) => p.r >= lo && p.r <= hi).map((p) => {
    const bin = Math.round(x(p.r) / 6);
    const n = stack.get(bin) ?? 0; stack.set(bin, n + 1);
    return { ...p, cx: x(p.r), cy: H - padB - 4 - Math.min(n, 8) * 5 };
  });
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const fmt = (v: number) => `${v.toFixed(3)}%`;

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="참가업체 분포">
        {cut !== null && cut >= lo && cut <= hi && (
          <>
            <rect x={0} y={top} width={x(cut)} height={H - padB - top} fill="#FDECEC" opacity={0.6} />
            <line x1={x(cut)} x2={x(cut)} y1={44} y2={H - padB} stroke="#E5484D" strokeWidth={1.5} strokeDasharray="4 3" />
            {/* 1순위·낙찰 선과 가까우면 라벨을 반대쪽으로 */}
            <text x={x(cut)} y={38} dx={lead && Math.abs(x(lead.r) - x(cut)) < 140 ? (lead.r >= cut ? -6 : 6) : 0}
              textAnchor={lead && Math.abs(x(lead.r) - x(cut)) < 140 ? (lead.r >= cut ? 'end' : 'start') : anchor(cut)} fontSize={12} fill="#E5484D">{cutLabel}</text>
          </>
        )}
        {curve && <path d={curve} fill="none" stroke="#9DB7F4" strokeWidth={2} />}
        {dots.map((p, i) => (
          <circle key={i} cx={p.cx} cy={p.cy} r={p.me || p === lead ? 0 : 2.2} fill={p.note === 1 ? '#C9CED6' : '#93B4F5'} />
        ))}
        {lead && lead.r >= lo && lead.r <= hi && (
          <g>
            <line x1={x(lead.r)} x2={x(lead.r)} y1={18} y2={H - padB} stroke="#2563EB" strokeWidth={2} strokeDasharray={winP ? undefined : '5 3'} />
            <circle cx={x(lead.r)} cy={H - padB - 4} r={6} fill="#2563EB" stroke="#fff" strokeWidth={2} />
            <text x={x(lead.r)} y={12} textAnchor={anchor(lead.r)} fontSize={13} fontWeight={700} fill="#2563EB">{winP ? '낙찰' : '1위'}</text>
          </g>
        )}
        {meP && meP.r >= lo && meP.r <= hi && !meP.winner && (
          <g>
            <line x1={x(meP.r)} x2={x(meP.r)} y1={56} y2={H - padB} stroke="#191C21" strokeWidth={2} />
            <circle cx={x(meP.r)} cy={H - padB - 4} r={6} fill="#191C21" stroke="#fff" strokeWidth={2} />
            <text x={x(meP.r)} y={52} textAnchor={anchor(meP.r)} fontSize={13} fontWeight={700} fill="#191C21">우리</text>
          </g>
        )}
        <line x1={0} x2={W} y1={H - padB} y2={H - padB} stroke="#E8EAED" />
        {ticks.map((t, i) => <text key={t} x={x(t)} y={H - 8} textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'} fontSize={12} fill="#8A929E">{t.toFixed(2)}%</text>)}
      </svg>
      {/* U13(2026-11-22): 그래프 위 라벨은 '1위'·'우리'만 — 숫자는 여기 한 줄 (라벨이 겹쳐 읽기 어려웠음) */}
      <div className="mt-2 grid grid-cols-2 gap-2 text-[13px]">
        {lead && <p className="rounded-xl bg-brand-soft px-3 py-2"><span className="text-brand">{winP ? '낙찰' : '1위 · 낙찰자 결정 전'}</span><b className="mt-0.5 block tabular-nums text-ink">{fmt(lead.r)}</b></p>}
        {meP && !meP.winner && <p className="rounded-xl bg-fill px-3 py-2"><span className="text-sub">우리</span><b className="mt-0.5 block tabular-nums text-ink">{fmt(meP.r)}</b></p>}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-mute">
        <span><i className="mr-1 inline-block h-0.5 w-4 bg-brand align-middle" />{winP ? '낙찰자' : '1위'}</span>
        <span><i className="mr-1 inline-block h-0.5 w-4 bg-ink align-middle" />우리 회사</span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-full align-middle" style={{ background: '#93B4F5' }} />다른 업체</span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-full align-middle" style={{ background: '#C9CED6' }} />하한 미달</span>
        <span>곡선: 업체들이 몰린 정도</span>
      </div>
      {pts.length - dots.length > 0 && <p className="mt-1 text-[12px] text-mute">범위 밖 {pts.length - dots.length}곳은 그래프에서 생략했습니다</p>}
    </div>
  );
}

/** 순위표 — 1~5위와 우리 회사 앞뒤 */
function Ranking({ bidders }: { bidders: OpeningBidder[] }) {
  const ranked = bidders.filter((b) => b.rank !== null);
  const meIdx = ranked.findIndex((b) => b.me);
  const show = new Set<number>([0, 1, 2, 3, 4]);
  if (meIdx >= 0) [meIdx - 1, meIdx, meIdx + 1].forEach((i) => i >= 0 && show.add(i));
  const rows = ranked.map((b, i) => ({ b, i })).filter(({ i }) => show.has(i));
  const below = bidders.filter((b) => b.note === 1).length;
  return (
    <Card title="순위" aside={<span className="text-[13px] text-mute">순위 {ranked.length}곳{below ? ` · 하한 미달 ${below}곳` : ''}</span>}>
      <ul className="divide-y divide-line">
        {rows.map(({ b, i }, k) => (
          <li key={i} className={`flex items-center gap-3 py-2.5 text-[14px] ${b.me ? 'font-semibold' : ''}`}>
            {k > 0 && rows[k - 1].i !== i - 1 && <span className="sr-only">…</span>}
            <span className="w-10 shrink-0 tabular-nums text-mute">{b.rank}위</span>
            <span className="min-w-0 flex-1 truncate">
              {!b.me && b.bizno ? <Link href={rivalHref(b.bizno)} className="underline decoration-line underline-offset-4 hover:text-brand">{b.name}</Link> : b.me ? '우리 회사' : b.name}
              {b.winner && <span className="ml-1.5 text-[12px] font-semibold text-brand">낙찰</span>}
            </span>
            <span className="shrink-0 tabular-nums text-sub">{fmtRate(b.rate)}</span>
            <span className="hidden w-28 shrink-0 text-right tabular-nums text-mute sm:block">{b.amount ? fmtWon(b.amount) : ''}</span>
            {/* 081 관심 경쟁사 ☆ — 사업자번호가 오는 판(081 뒤)부터 */}
            <span className="-my-1 -mr-2 w-8 shrink-0">{!b.me && b.bizno ? <FavStar bizno={b.bizno} name={b.name} /> : null}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

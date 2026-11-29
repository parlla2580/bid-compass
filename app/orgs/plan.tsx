'use client';

import { ExtLink } from '@/components/ext-link';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Circle, ExternalLink } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { LoadingBox } from '@/components/loading';
import { BTN_PRIMARY } from '@/components/ui';
import { fmtShort } from '@/lib/format';
import { productCodes } from '@/lib/sales';
import { useJudged, useStore } from '@/lib/store';
import { amountBand, fitScore } from '@/lib/fit';
import { productMatch } from '@/lib/match';
import { prepareHistory, similarity } from '@/lib/analysis';
import { ScoreRing } from '@/components/notice-row';
import { useInbox } from '@/lib/inbox';
import { addMonth, fetchPlans, fetchPlanTotals, inBand, isCompetitive, isSuui, PLAN_JUDGMENT, planAsNotice, planStage, prepItems, VALID_FIT, ymKey, type OrderPlan, type PlanTotal } from '@/lib/plans';

/*
 * 연간 영업 계획 (2026-11-29 사용자 확정 — 기관 › 영업 › [연간 계획]). 이번 달 카드는 같은 날 '월간 일정' 탭으로 옮김
 *  ② 연간 요약: 발주 예정 · 예산 · 기관 + 계약방법 · 집중 시기
 *  ③ 월별 막대 → ④ 월별 계획(다음 달 펼침, 나머지 접힘) → ⑤ 품목·기관
 *  데이터: 발주계획(067) 중 우리 품목 분류 코드와 맞는 것. 물품 위주 (용역·공사는 분류 코드가 없는 계획이 많아 아직 제외)
 */

const kstNow = () => new Date(Date.now() + 9 * 3600e3);
const won = (n: number) => (n > 0 ? `${fmtShort(n)}원` : '–');
const STAGE_TONE: Record<string, string> = { 계획: 'bg-fill text-sub', 공고: 'bg-brand text-white', 마감: 'bg-fill text-mute' };

export function PlanRow({ p, score }: { p: OrderPlan; score: number | null }) {
  const stage = planStage(p);
  const body = (
    <>
      <span className="shrink-0"><ScoreRing score={score} /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">{p.biz_name ?? p.p_name ?? '사업명 없음'}</span>
        <span className="mt-0.5 block truncate text-[12px] text-mute">{p.org ?? ''}</span>
        <span className="mt-0.5 block text-[12px] tabular-nums text-sub">예산 {won(Number(p.amount ?? 0))}{p.method ? ` · ${p.method}` : ''}</span>
      </span>
      <span className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] font-semibold ${STAGE_TONE[stage]}`}>{stage}</span>
    </>
  );
  return (
    <li>
      {p.notice ? <Link href={`/bids/${p.notice.id}`} className="flex items-start gap-2 py-2.5 hover:opacity-80">{body}</Link>
        : p.url ? <ExtLink href={p.url} name="g2b" className="flex items-start gap-2 py-2.5 hover:opacity-80">{body}</ExtLink>
          : <div className="flex items-start gap-2 py-2.5">{body}</div>}
    </li>
  );
}

export function MonthBody({ k, byYm, rows, scoreOf, part = 'all' }: { k: number; byYm: Map<number, OrderPlan[]>; rows: OrderPlan[]; scoreOf: (p: OrderPlan) => number | null; part?: 'all' | 'prep' | 'rows' }) {
  const { state, toggleCheck } = useInbox();
  const [n, setN] = useState(5);
  const prep = prepItems(byYm, k);
  const key = `plan:${k}`;
  const checks = state(key).checks;
  return (
    <div className="space-y-3">
      {part !== 'rows' && prep.length > 0 && (
        <div>
          <p className="mb-1.5 flex items-center justify-between text-[13px] font-semibold text-sub">
            <span className="flex items-center gap-1">준비 항목<Tip title="준비 항목">발주 2개월 전 사전규격, 1개월 전 참가자격·신용등급(경쟁 1억 원 이상)·실적증명(제한경쟁), 발주 월 수의계약 기관 연락 기준이에요. 일반 절차 기준이라 실제 요구는 공고문을 확인하세요.</Tip></span>
            <span className="tabular-nums text-mute">{prep.filter((x) => checks.includes(x.key)).length}/{prep.length}</span>
          </p>
          <ul className="divide-y divide-line rounded-2xl bg-fill/60">
            {prep.map((x) => {
              const on = checks.includes(x.key);
              return (
                <li key={x.key} className="flex items-center gap-2.5 px-3.5 py-2.5">
                  <button type="button" onClick={() => toggleCheck(key, x.key)} aria-pressed={on} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                    {on ? <CheckCircle2 className="h-[18px] w-[18px] shrink-0 text-brand" /> : <Circle className="h-[18px] w-[18px] shrink-0 text-mute" />}
                    <span className={`text-[14px] ${on ? 'text-mute line-through' : 'font-medium text-ink'}`}>{x.label}</span>
                    <span className="whitespace-nowrap text-[12px] tabular-nums text-mute">{x.n}건</span>
                  </button>
                  {x.href && <Link href={x.href} className="shrink-0 text-mute"><ChevronRight className="h-4 w-4" /></Link>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {part === 'prep' ? null : rows.length ? (
        <div>
          <p className="mb-0.5 flex items-center gap-1 text-[13px] font-semibold text-sub">발주 예정<Tip title="적합도">공고가 나온 계획은 그 공고의 적합도, 아직 계획 단계면 사업명·세부품명·예산으로 추정한 적합도예요. 계획에는 지역·면허 제한 정보가 없어 공고가 나오면 달라질 수 있어요.</Tip></p>
          <ul className="divide-y divide-line">{rows.slice(0, n).map((p) => <PlanRow key={`${p.plan_no}-${p.sno}`} p={p} score={scoreOf(p)} />)}</ul>
          {rows.length > n && <button type="button" onClick={() => setN((v) => v + 10)} className="mt-1 h-9 w-full rounded-btn bg-fill text-[13px] font-semibold text-sub">{rows.length - n}건 더 보기</button>}
        </div>
      ) : <p className="py-2 text-[13px] text-mute">발주 예정 없음</p>}
    </div>
  );
}

/** 발주계획 데이터 + 적합도 + 유효 판정 — 연간 계획·월간 일정·영업 대상이 함께 씀 (2026-11-29 영업 탭 재구성) */
export function usePlanData() {
  const { profile, history, competition, stats } = useStore();
  const judged = useJudged();
  const codes = useMemo(() => [...productCodes(profile.products, profile.muted, null).keys()], [profile.products, profile.muted]);
  const now = kstNow();
  const thisYear = now.getUTCFullYear(), thisMonth = now.getUTCMonth() + 1;
  const [plans, setPlans] = useState<OrderPlan[] | null | undefined>(undefined);

  useEffect(() => {
    if (!codes.length) { setPlans([]); return; }
    setPlans(undefined);
    fetchPlans(codes, [thisYear, thisYear + 1]).then(setPlans).catch(() => setPlans(null));
  }, [codes, thisYear]);

  // 적합도 — 공고가 나온 계획은 그 공고의 적합도(맞춤 목록과 같은 값), 아니면 계획 내용으로 추정 (2026-11-29 사용자 요청)
  const hist = useMemo(() => prepareHistory(history), [history]);
  const fitById = useMemo(() => new Map((judged ?? []).map((j) => [j.notice.id, j.fit?.score ?? null])), [judged]);
  const scores = useMemo(() => {
    const m = new Map<string, number | null>();
    for (const p of plans ?? []) {
      const key = `${p.plan_no}-${p.sno}`;
      if (p.notice && fitById.has(p.notice.id)) { m.set(key, fitById.get(p.notice.id) ?? null); continue; }
      const n = planAsNotice(p);
      const f = fitScore(n, profile, PLAN_JUDGMENT, hist.length ? similarity(n, hist, stats) : null, history, productMatch(n, profile.products, stats), competition, stats);
      m.set(key, f?.score ?? null);
    }
    return m;
  }, [plans, fitById, profile, hist, history, competition, stats]);
  const scoreOf = (p: OrderPlan) => scores.get(`${p.plan_no}-${p.sno}`) ?? null;

  const byYm = useMemo(() => {
    const m = new Map<number, OrderPlan[]>();
    for (const p of plans ?? []) {
      if (!p.order_year || !p.order_month) continue;
      const k = ymKey(p.order_year, p.order_month);
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    // 지금 투찰할 수 있는 '공고' → 아직 '계획' → '마감' 순, 같은 단계는 적합도 높은 순 → 예산 큰 순
    const rank = { 공고: 0, 계획: 1, 마감: 2 } as const;
    const sc = (p: OrderPlan) => scores.get(`${p.plan_no}-${p.sno}`) ?? -1;
    for (const v of m.values()) v.sort((a, b) => rank[planStage(a)] - rank[planStage(b)] || sc(b) - sc(a) || Number(b.amount ?? 0) - Number(a.amount ?? 0));
    return m;
  }, [plans, scores]);

  // 유효 = 적합도 60%+ · 우리 투찰 금액대(지난 투찰 10~90% 구간, 없으면 추천 설정의 금액 범위) 안
  const band = amountBand(history) ?? (profile.priceRange as [number, number] | null) ?? null;
  const isValid = (p: OrderPlan) => (scoreOf(p) ?? 0) >= VALID_FIT && inBand(p, band);
  return { profile, plans, byYm, scoreOf, isValid, thisYear, thisMonth, hasProducts: !!profile.products?.length };
}

export function PlanView() {
  const { profile, plans, byYm, scoreOf, isValid, thisYear, thisMonth } = usePlanData();
  const [year, setYear] = useState(thisYear);
  const [open, setOpen] = useState<Set<number>>(new Set([addMonth(ymKey(thisYear, thisMonth), 1)]));
  const [totals, setTotals] = useState<PlanTotal[] | null | undefined>(undefined);
  useEffect(() => { setTotals(undefined); fetchPlanTotals(year).then(setTotals).catch(() => setTotals(null)); }, [year]);

  if (!profile.products?.length) {
    return (
      <div className="rounded-box bg-white px-6 py-10 text-center">
        <p className="text-[17px] font-bold">주요 품목 등록 시 연간 계획 생성</p>
        <div className="mx-auto mt-5 max-w-[320px]"><Link href="/mypage?edit=company" className={BTN_PRIMARY}>주요 품목 등록하기</Link></div>
      </div>
    );
  }
  if (plans === undefined) return <LoadingBox className="h-48" />;
  if (plans === null) return <p className="rounded-box bg-white p-5 text-[15px] text-sub">발주계획 준비 중 <span className="text-mute">· 잠시 뒤 다시</span></p>;

  const cur = ymKey(thisYear, thisMonth);
  const yearPlans = plans.filter((p) => p.order_year === year);
  const total = yearPlans.reduce((s, p) => s + Number(p.amount ?? 0), 0);
  const orgs = new Map<string, { n: number; amt: number }>();
  const items = new Map<string, { n: number; amt: number }>();
  for (const p of yearPlans) {
    const o = orgs.get(p.org ?? '') ?? { n: 0, amt: 0 }; o.n++; o.amt += Number(p.amount ?? 0); orgs.set(p.org ?? '', o);
    const it = items.get(p.p_name ?? '') ?? { n: 0, amt: 0 }; it.n++; it.amt += Number(p.amount ?? 0); items.set(p.p_name ?? '', it);
  }
  const months = Array.from({ length: 12 }, (_, i) => { const r = byYm.get(ymKey(year, i + 1)) ?? []; return { m: i + 1, k: ymKey(year, i + 1), n: r.length, v: r.filter(isValid).length }; });
  const maxN = Math.max(1, ...months.map((x) => x.n));
  const peaks = [...months].filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 2).sort((a, b) => a.m - b.m);
  const comp = yearPlans.filter((p) => isCompetitive(p.method)).length, sui = yearPlans.filter((p) => isSuui(p.method)).length;
  const toggle = (k: number) => setOpen((s) => { const t = new Set(s); if (t.has(k)) t.delete(k); else t.add(k); return t; });
  const jump = (k: number) => { setOpen((s) => new Set(s).add(k)); setTimeout(() => document.getElementById(`m-${k}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30); };
  const latest = plans.reduce((m, p) => (p.posted_at && p.posted_at > m ? p.posted_at : m), '');

  return (
    <section className="space-y-3 lg:space-y-4">
      {/* 이번 달 카드는 2026-11-29 '월간 일정' 탭으로 이동 */}
      {/* ② 연간 요약 */}
      <Card title={
        <span className="flex items-center gap-2">{year} 연간 계획
          <span className="flex rounded-full bg-fill p-0.5 text-[12px] font-semibold">
            {[thisYear, thisYear + 1].map((y) => <button key={y} type="button" onClick={() => setYear(y)} className={`rounded-full px-2.5 py-0.5 ${y === year ? 'bg-white text-ink shadow-sm' : 'text-mute'}`}>{y}</button>)}
          </span>
        </span>}
        aside={<Tip title="연간 계획">발주기관이 나라장터에 올린 발주계획 중 우리 주요 품목(물품분류)과 같은 것이에요. 실제 공고의 약 70%가 발주계획을 거쳐 나오고, 발주 월·예산은 계획이라 달라질 수 있어요. 물품 계획은 대부분 1월에 올라와요.</Tip>}>
        <p className="-mt-2 mb-3 flex flex-wrap items-center gap-1.5 text-[12px] text-mute">
          <span>발주계획 기준{latest ? ` · ${Number(latest.slice(5, 7))}.${Number(latest.slice(8, 10))} 갱신` : ''}</span>
          {year > thisYear && thisMonth >= 11 && <span className="rounded bg-fill px-1.5 py-0.5 font-semibold text-sub">게시 진행 중 · 1월 집중</span>}
        </p>
        {/* 전체 중 우리 품목 · 유효(적합도 60%+) — 2026-11-29 사용자: '전체 500억 중 우리에게 유효한 게 얼마인가' */}
        {(() => {
          const kinds = [...new Set(yearPlans.map((p) => p.kind))];
          const tot = (totals ?? []).filter((t) => (kinds.length ? kinds : ['물품']).includes(t.kind));
          const allN = tot.reduce((x, t) => x + t.n, 0), allA = tot.reduce((x, t) => x + t.amount, 0);
          const valid = yearPlans.filter(isValid);
          const validA = valid.reduce((x, p) => x + Number(p.amount ?? 0), 0);
          const pc = (a: number, b: number) => (b > 0 ? `${(a / b * 100).toFixed(a / b < 0.1 ? 1 : 0)}%` : '–');
          const Row = ({ label, n, amt, sub, strong }: { label: React.ReactNode; n: number | null; amt: number | null; sub?: string; strong?: boolean }) => (
            <div className="flex items-start justify-between gap-3 py-2">
              <span className={`text-[14px] ${strong ? 'font-bold' : 'text-sub'}`}>{label}</span>
              <span className="text-right">
                <span className={`block whitespace-nowrap tabular-nums ${strong ? 'text-[16px] font-bold' : 'text-[14px] font-semibold'}`}>{n === null ? '–' : `${n.toLocaleString()}건`} · {amt === null ? '–' : won(amt)}</span>
                {sub && <span className="block whitespace-nowrap text-[12px] tabular-nums text-mute">{sub}</span>}
              </span>
            </div>
          );
          return (
            <div className="divide-y divide-line rounded-2xl bg-fill/60 px-4">
              <Row label={`${(kinds.length ? kinds : ['물품']).join('·')} 전체`} n={totals === undefined ? null : allN} amt={totals === undefined ? null : allA} />
              <Row label="우리 품목" n={yearPlans.length} amt={total} sub={allN ? `건수 ${pc(yearPlans.length, allN)} · 금액 ${pc(total, allA)}` : undefined} />
              <Row strong label={<span className="flex items-center gap-1">유효<Tip title="유효">적합도 {VALID_FIT}% 이상이면서 우리 투찰 금액대 안의 계획이에요. 금액대는 지난 투찰 금액의 가운데 80% 구간(없으면 추천 설정의 금액 범위)이고, 양 끝에 여유를 둬요. 서버가 일부로 들어간 수십억 원짜리 시스템 사업처럼 품목만 겹치는 계획을 거르기 위해서예요.</Tip></span>} n={valid.length} amt={validA}
                sub={yearPlans.length ? `우리 품목의 건수 ${pc(valid.length, yearPlans.length)} · 금액 ${pc(validA, total)}` : undefined} />
            </div>
          );
        })()}
        <p className="mt-2 flex flex-wrap gap-x-2 text-[12px] tabular-nums text-sub">
          <span>기관 {orgs.size.toLocaleString()}곳 · 경쟁 {comp} · 수의 {sui}</span>
          {peaks.length > 0 && <span>· 집중 시기 {peaks.map((x) => `${x.m}월`).join('·')}</span>}
        </p>

        {/* ③ 월별 막대 */}
        <p className="mt-4 flex items-center gap-3 text-[11px] text-mute"><span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm bg-brand" />유효</span><span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm bg-[#C9D7F9]" />우리 품목</span></p>
        <div className="mt-2 flex h-24 items-end gap-1">
          {months.map((x) => (
            <button key={x.m} type="button" onClick={() => jump(x.k)} className="flex min-w-0 flex-1 flex-col items-center gap-1" aria-label={`${x.m}월 ${x.n}건 · 유효 ${x.v}건`}>
              <span className="text-[10px] tabular-nums text-mute">{x.n || ''}</span>
              {/* 전체(연한) 위에 유효(진한) 겹침 · 지난 달은 흐리게 */}
              <span className={`flex w-full flex-col justify-end overflow-hidden rounded-t bg-[#C9D7F9] ${x.k < cur ? 'opacity-40' : ''} ${x.k === cur ? 'ring-2 ring-brand ring-offset-1' : ''}`} style={{ height: `${Math.max(2, (x.n / maxN) * 56)}px` }}>
                <span className="w-full bg-brand" style={{ height: `${x.n ? (x.v / x.n) * 100 : 0}%` }} />
              </span>
              <span className={`text-[11px] tabular-nums ${x.k === cur ? 'font-bold text-brand' : 'text-mute'}`}>{x.m}</span>
            </button>
          ))}
        </div>
      </Card>

      {/* ④ 월별 계획 */}
      <Card title="월별 계획">
        <ul className="-my-1 divide-y divide-line">
          {months.map((x) => {
            const rows = byYm.get(x.k) ?? [];
            const on = open.has(x.k);
            const past = x.k < cur;
            return (
              <li key={x.k} id={`m-${x.k}`} className="py-1">
                <button type="button" onClick={() => toggle(x.k)} aria-expanded={on} className="flex w-full items-center gap-2 py-2.5 text-left">
                  <span className={`w-10 shrink-0 text-[15px] font-bold tabular-nums ${past ? 'text-mute' : ''}`}>{x.m}월</span>
                  <span className="flex-1 text-[13px] tabular-nums text-sub">{rows.length ? `발주 예정 ${rows.length}건 · ${won(rows.reduce((s, p) => s + Number(p.amount ?? 0), 0))}` : '발주 예정 없음'}</span>
                  {x.k === cur && <span className="rounded bg-brand px-1.5 py-0.5 text-[11px] font-semibold text-white">이번 달</span>}
                  {x.k === addMonth(cur, 1) && <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-semibold text-brand">다음 달</span>}
                  {past && <span className="rounded bg-fill px-1.5 py-0.5 text-[11px] text-mute">지남</span>}
                  <ChevronDown className={`h-4 w-4 shrink-0 text-mute transition ${on ? 'rotate-180' : ''}`} />
                </button>
                {on && <div className="pb-3"><MonthBody k={x.k} byYm={byYm} rows={rows} scoreOf={scoreOf} /></div>}
              </li>
            );
          })}
        </ul>
      </Card>

      {/* ⑤ 품목·기관 */}
      {yearPlans.length > 0 && (
        <div className="grid gap-3 lg:grid-cols-2 lg:gap-4">
          <Card title="품목별">
            <ul className="space-y-2">
              {[...items].sort((a, b) => b[1].amt - a[1].amt).slice(0, 5).map(([name, v]) => (
                <li key={name} className="flex items-center justify-between gap-3 text-[14px]">
                  <span className="min-w-0 truncate font-medium">{name || '품목 미상'}</span>
                  <span className="shrink-0 tabular-nums text-sub">{v.n}건 · {won(v.amt)}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="주요 기관">
            <ul className="space-y-2">
              {[...orgs].sort((a, b) => b[1].amt - a[1].amt).slice(0, 5).map(([name, v]) => (
                <li key={name}>
                  <Link href={`/orgs?name=${encodeURIComponent(name)}`} className="flex items-center justify-between gap-3 text-[14px] hover:opacity-80">
                    <span className="min-w-0 truncate font-medium">{name || '기관 미상'}</span>
                    <span className="flex shrink-0 items-center tabular-nums text-sub">{v.n}건 · {won(v.amt)}<ChevronRight className="h-4 w-4 text-mute" /></span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      <p className="flex items-center gap-1 px-1 text-[12px] text-mute">
        나라장터 발주계획 · 물품분류 기준<ExtLink href="https://www.g2b.go.kr" name="g2b" className="inline-flex items-center text-mute"><ExternalLink className="h-3 w-3" /></ExtLink>
      </p>
    </section>
  );
}

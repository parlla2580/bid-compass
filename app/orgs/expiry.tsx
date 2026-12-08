'use client';

import Link from 'next/link';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { LoadingBox } from '@/components/loading';
import { BTN_PRIMARY } from '@/components/ui';
import { fmtShort } from '@/lib/format';
import { daysTo, fetchSalesContracts, groupByOrg, productCodes, type SalesContract, type SalesOrg } from '@/lib/sales';
import { useJudged, useStore } from '@/lib/store';
import { useInbox } from '@/lib/inbox';
import { Contracts, NOT_CONTRACT, ONEOFF, RECUR, SalesSection, SaveBtn, watchOf } from './sales';

/*
 * 계약 만료 예정 (2026-12-01 사용자 확정 — 영업 탭의 첫 화면)
 *  · 기관이 다른 업체와 1인 견적 수의계약으로 맺은 '기간 계약'(유지보수·임차·라이선스·위탁 운영 등) 중 끝나 가는 것
 *  · 물품 구매는 종료일이 사실상 납품 기한이라 '만료'와 맞지 않아 제외 (사용자 동의)
 *  · 카드 하나 = 기관 하나: D-N · 기관·부서 · 계약명 · 현재 업체 · 금액 · 종료일 · 이 기관 수의계약 건수
 *  · 맨 아래: 수의계약 기관 전체(조건 검색) — 예전 목록 그대로
 */

const isPeriodTitle = (t: string) => { const x = t.replace(NOT_CONTRACT, ''); return RECUR.test(x) && !ONEOFF.test(x); };
const WINDOWS = [30, 60, 90] as const;
const md = (d: string) => `${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}`;

interface Expiring { org: SalesOrg; c: SalesContract; d: number; more: number }

function ExpiryCard({ e, saved, onSave, open }: { e: Expiring; saved: boolean; onSave: () => void; open: number }) {
  const [show, setShow] = useState(false);
  const { org: o, c, d } = e;
  return (
    <li className="py-3.5">
      <div className="flex items-start gap-3">
        <div className={`w-14 shrink-0 rounded-xl py-2 text-center ${d <= 30 ? 'bg-warn/10 text-warn' : 'bg-fill text-sub'}`}>
          <p className="text-[18px] font-bold tabular-nums leading-tight">D-{d}</p>
          <p className="text-cap tabular-nums">{md(c.endDate!)}</p>
        </div>
        <div className="min-w-0 flex-1">
          <Link href={`/orgs?name=${encodeURIComponent(o.name)}`} className="flex items-center gap-1 hover:opacity-80">
            <span className="truncate text-[15px] font-bold">{o.name}</span><ChevronRight className="h-4 w-4 shrink-0 text-mute" />
          </Link>
          {c.dept && <p className="truncate text-[12px] text-mute">{c.dept}</p>}
          <p className="mt-1 line-clamp-2 text-[14px] leading-snug text-ink">{c.title}</p>
          <p className="mt-1 flex flex-wrap gap-1 text-[12px] tabular-nums">
            {c.vendors[0] && <span className="rounded bg-fill px-1.5 py-0.5 font-semibold text-sub">현재 업체 {c.vendors[0]}</span>}
            {c.amount > 0 && <span className="rounded bg-fill px-1.5 py-0.5 text-sub">{fmtShort(c.amount)}원</span>}
            <span className="rounded bg-fill px-1.5 py-0.5 text-sub">이 기관 수의계약 {o.count}건</span>
            {e.more > 0 && <span className="rounded bg-fill px-1.5 py-0.5 text-sub">만료 예정 +{e.more}</span>}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => setShow((v) => !v)} aria-expanded={show} className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-btn bg-fill px-2.5 text-[13px] font-semibold text-sub">
              계약 이력<ChevronDown className={`h-4 w-4 transition ${show ? 'rotate-180' : ''}`} />
            </button>
            {open > 0 && (
              <Link href={`/bids?tab=all&org=${encodeURIComponent(o.name)}`} className="inline-flex h-8 items-center whitespace-nowrap rounded-btn bg-brand-soft px-2.5 text-[13px] font-semibold text-brand">
                진행 공고 {open}<ChevronRight className="h-4 w-4" />
              </Link>
            )}
          </div>
          {show && <Contracts o={o} />}
        </div>
        <SaveBtn saved={saved} onSave={onSave} />
      </div>
    </li>
  );
}

/** PC(1024px+) 표 — 줄을 누르면 계약 이력 펼침 */
function ExpiryTable({ rows, isSaved, onSave, openOf }: { rows: Expiring[]; isSaved: (o: string) => boolean; onSave: (o: SalesOrg) => void; openOf: (o: string) => number }) {
  const [show, setShow] = useState<string | null>(null);
  return (
    <table className="hidden w-full table-fixed text-[14px] lg:table">
      <colgroup><col className="w-[64px]" /><col className="w-[156px]" /><col /><col className="w-[72px]" /><col className="w-[72px]" /><col className="w-[40px]" /></colgroup>
      <thead>
        <tr className="border-b border-line text-left text-[12px] text-mute">
          <th className="py-2 font-medium">종료</th><th className="py-2 font-medium">기관</th><th className="py-2 font-medium">계약명 · 현재 업체</th>
          <th className="py-2 text-right font-medium">금액</th><th className="py-2 text-right font-medium">진행 공고</th><th />
        </tr>
      </thead>
      <tbody>
        {rows.map((e) => {
          const { org: o, c, d } = e, open = openOf(o.name), on = show === o.name;
          return (
            <Fragment key={o.name}>
              <tr onClick={() => setShow(on ? null : o.name)} aria-expanded={on} className={`cursor-pointer border-b border-line align-top hover:bg-fill/50 ${on ? 'bg-fill/50' : ''}`}>
                <td className="py-3">
                  <p className={`font-bold tabular-nums ${d <= 30 ? 'text-warn' : 'text-ink'}`}>D-{d}</p>
                  <p className="text-cap tabular-nums text-mute">{md(c.endDate!)}</p>
                </td>
                <td className="py-3 pr-3">
                  <Link href={`/orgs?name=${encodeURIComponent(o.name)}`} onClick={(ev) => ev.stopPropagation()} className="block truncate font-semibold hover:underline">{o.name}</Link>
                  <p className="truncate text-[12px] text-mute">{c.dept ? `${c.dept} · ` : ''}수의계약 {o.count}건{e.more > 0 ? ` · 만료 예정 +${e.more}` : ''}</p>
                </td>
                <td className="py-3 pr-3">
                  <p className="line-clamp-2 leading-snug">{c.title}</p>
                  {c.vendors[0] && <p className="mt-0.5 truncate text-[12px] text-mute">현재 업체 {c.vendors[0]}</p>}
                </td>
                <td className="py-3 text-right tabular-nums">{c.amount > 0 ? fmtShort(c.amount) : '-'}</td>
                <td className="py-3 text-right tabular-nums">
                  {open > 0 ? <Link href={`/bids?tab=all&org=${encodeURIComponent(o.name)}`} onClick={(ev) => ev.stopPropagation()} className="font-semibold text-brand hover:underline">{open}건</Link> : <span className="text-dim">-</span>}
                </td>
                <td className="py-2" onClick={(ev) => ev.stopPropagation()}><div className="flex justify-end"><SaveBtn saved={isSaved(o.name)} onSave={() => onSave(o)} /></div></td>
              </tr>
              {on && <tr className="border-b border-line"><td /><td colSpan={5} className="pb-3 pr-2"><Contracts o={o} /></td></tr>}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

export function ExpiryView({ focus, showAll }: { focus?: string | null; showAll?: boolean }) {
  const { profile } = useStore();
  const judged = useJudged();
  const { isSavedOrg, saveOrg, unsaveOrg } = useInbox();
  const codes = useMemo(() => productCodes(profile.products, profile.muted, profile.industries), [profile.products, profile.muted, profile.industries]);
  const [list, setList] = useState<SalesContract[] | null | undefined>(undefined);
  useEffect(() => { if (!codes.size) { setList([]); return; } fetchSalesContracts(codes).then(setList).catch(() => setList(null)); }, [codes]);
  const [win, setWin] = useState<number>(90);
  const [n, setN] = useState(10);
  const [all, setAll] = useState(!!showAll || !!focus);

  // 기관별 가장 가까운 만료 예정 기간 계약 (1인 견적 수의계약)
  const expiring = useMemo(() => {
    const out: Expiring[] = [];
    for (const o of groupByOrg((list ?? []).filter((c) => c.noNotice))) {
      const ends = o.contracts.filter((c) => c.endDate && isPeriodTitle(c.title)).map((c) => ({ c, d: daysTo(c.endDate!) }))
        .filter((x) => x.d >= 0 && x.d <= 90).sort((a, b) => a.d - b.d);
      if (ends.length) out.push({ org: o, c: ends[0].c, d: ends[0].d, more: ends.length - 1 });
    }
    return out.sort((a, b) => a.d - b.d || b.c.amount - a.c.amount);
  }, [list]);
  const openByOrg = useMemo(() => {
    const m = new Map<string, number>();
    for (const j of judged ?? []) { if (j.notice.d < 0) continue; for (const k of new Set([j.notice.demandOrg ?? j.notice.org, j.notice.org])) m.set(k, (m.get(k) ?? 0) + 1); }
    return m;
  }, [judged]);
  const suiOrgs = useMemo(() => groupByOrg((list ?? []).filter((c) => c.noNotice)).length, [list]);

  if (!codes.size) {
    return (
      <div className="rounded-box bg-white px-6 py-10 text-center">
        <p className="text-[17px] font-bold">주요 품목 등록 시 계약 만료 예정 표시</p>
        <div className="mx-auto mt-5 max-w-[320px]"><Link href="/mypage?edit=company" className={BTN_PRIMARY}>주요 품목 등록하기</Link></div>
      </div>
    );
  }
  const rows = expiring.filter((e) => e.d <= win);
  const toggleSave = (o: SalesOrg) => (isSavedOrg(o.name) ? unsaveOrg(o.name) : saveOrg({ org: o.name, kind: o.kind, watch: watchOf(o) }));

  return (
    <section className="space-y-3 lg:space-y-4">
      <Card title={
        <span className="flex items-center gap-1.5">계약 만료 예정
          <span className="rounded bg-fill px-1.5 py-0.5 text-cap font-semibold text-sub">수의계약</span>
          <Tip title="계약 만료 예정">기관이 다른 업체와 1인 견적 수의계약으로 맺은 유지보수·임차 같은 기간 계약 중, 끝나 가는 계약입니다. 끝날 무렵 다음 계약 업체를 다시 정하는 경우가 있어, 종료 전에 담당 부서에 연락해 볼 수 있습니다. 기준: 우리 품목·업종과 같은 계약 · 종료 90일 안 · 물품 구매(납품)는 제외. 저장하면 종료 30일 전에 알려 드립니다.</Tip>
        </span>}>
        <div className="-mt-1 mb-2 flex gap-1.5">
          {WINDOWS.map((w) => {
            const c = expiring.filter((e) => e.d <= w).length;
            return (
              <button key={w} type="button" onClick={() => { setWin(w); setN(10); }}
                className={`h-8 rounded-full px-3 text-[13px] font-semibold ${win === w ? 'bg-ink text-white' : 'bg-white text-sub ring-1 ring-line'}`}>
                {w}일 안 <span className={`tabular-nums ${win === w ? 'text-white/70' : 'text-mute'}`}>{c}</span>
              </button>
            );
          })}
        </div>
        {list === undefined ? <LoadingBox className="h-40" tone="fill" /> : list === null ? <p className="py-6 text-center text-[14px] text-mute">잠시 뒤 다시 시도해 주세요</p> : rows.length ? (
          <>
            <ExpiryTable rows={rows.slice(0, n)} isSaved={isSavedOrg} onSave={toggleSave} openOf={(o) => openByOrg.get(o) ?? 0} />
            <ul className="-my-1 divide-y divide-line lg:hidden">
              {rows.slice(0, n).map((e) => <ExpiryCard key={e.org.name} e={e} saved={isSavedOrg(e.org.name)} onSave={() => toggleSave(e.org)} open={openByOrg.get(e.org.name) ?? 0} />)}
            </ul>
            {rows.length > n && <button type="button" onClick={() => setN((v) => v + 10)} className="mt-1 h-10 w-full rounded-btn bg-fill text-[14px] font-semibold text-sub">{rows.length - n}곳 더 보기</button>}
          </>
        ) : <p className="py-6 text-center text-[14px] text-mute">{win}일 안에 끝나는 기간 계약 없음</p>}
      </Card>

      {/* 수의계약 기관 전체 — 예전 목록(조건 검색) 그대로 */}
      {all ? <SalesSection mode="list" focus={focus} /> : (
        <button type="button" onClick={() => setAll(true)} className="flex w-full items-center justify-between rounded-box bg-white px-5 py-4 text-left text-[15px] font-semibold hover:bg-white/70">
          <span>수의계약 기관 전체 <span className="text-mute">{suiOrgs.toLocaleString()}곳</span></span>
          <ChevronDown className="h-5 w-5 text-mute" />
        </button>
      )}
    </section>
  );
}

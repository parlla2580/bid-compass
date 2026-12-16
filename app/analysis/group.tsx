'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Card } from '@/components/layout';
import { Tip } from '@/components/tip';
import { Badge } from '@/components/list-row';
import { LoadingBox } from '@/components/loading';
import { useStore } from '@/lib/store';
import { rivalHref } from '@/lib/analysis';
import { fetchGroup, fetchMyGroupKeys, groupLoc, groupPicks, scopeLabel, type GroupPick, type GroupStats } from '@/lib/group';
import { fmtShort } from '@/lib/format';

/*
 * 업종 그룹 (2026-12-15, 088) — 같은 업종·지역 업체 묶음의 최근 12개월
 *  087 측정: 평균 참가·낙찰 업체 비율은 안정적 / '업체 평균 연 투찰'(가운데 값)은 흔들려 쓰지 않음 / 상위 업체·기관은 기간에 따라 바뀜
 *  첫 줄 = 연 공고 · 평균 참가 (회사 확인 회원이 이 그룹에 투찰했으면 우리 N건 · 상위 N%)
 *  개찰 30건 미만이면 범위를 넓히고(시군 → 시도 → 전국) 그래도 모자라면 '표본 적음'
 */

const MIN_OPENS = 30;
const chip = (on: boolean) => `h-9 shrink-0 rounded-full px-3.5 text-[14px] font-semibold transition ${on ? 'bg-ink text-white' : 'bg-white text-sub ring-1 ring-line'}`;

export const GROUP_TIP = '같은 업종(공사·용역은 공고의 요구 업종, 물품은 품명)이면서 같은 지역 제한 공고에 투찰한 업체 묶음입니다. 공사·용역은 소재지 시군 제한 공고와 같은 시도 전체 제한 공고를, 물품은 시도 안 제한 공고를 봅니다. 최근 12개월 개찰이 30건보다 적으면 범위를 시도, 전국 순서로 넓힙니다. 경쟁 입찰(참가 2곳 이상) 개찰 결과 기준입니다.';

/** 시장 분석 메뉴 줄의 보조 문구용 — 첫 그룹 이름 */
export function useGroupPicks(verified: boolean) {
  const { profile } = useStore();
  const [ours, setOurs] = useState<{ type: string; gkey: string; name: string | null }[] | undefined>(verified ? undefined : []);
  useEffect(() => { if (verified) fetchMyGroupKeys().then(setOurs).catch(() => setOurs([])); }, [verified]);
  const picks = useMemo(() => (ours ? groupPicks(profile, ours) : undefined), [profile, ours]);
  return { picks, loc: groupLoc(profile.location) };
}

export function GroupView({ verified }: { verified: boolean }) {
  const { picks, loc } = useGroupPicks(verified);
  const [k, setK] = useState(0);
  const pick = picks?.[k] ?? null;
  const [g, setG] = useState<GroupStats | 'pending' | null | undefined>(undefined);
  useEffect(() => {
    if (!pick) return;
    setG(undefined);
    fetchGroup(pick, loc).then(setG).catch(() => setG(null));
  }, [pick, loc]);

  if (picks === undefined) return <LoadingBox className="h-48" />;
  if (!picks.length) {
    return (
      <section className="rounded-box bg-white px-6 py-10 text-center">
        <h3 className="text-t4 font-bold">업종 그룹</h3>
        <p className="mx-auto mt-2 max-w-[400px] text-[15px] leading-relaxed text-sub">추천 설정에 업종이나 품목을 넣으면 같은 업종·지역 업체 묶음의 활동을 확인할 수 있습니다.</p>
        <Link href="/mypage?edit=prefs" className="mt-5 inline-flex h-11 items-center rounded-btn bg-brand px-5 text-[15px] font-semibold text-white">추천 설정</Link>
      </section>
    );
  }

  return (
    <div className="space-y-3 lg:space-y-4">
      {picks.length > 1 && (
        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {picks.map((p, i) => (
            <button key={`${p.type}|${p.gkey}`} type="button" onClick={() => setK(i)} className={chip(i === k)}>
              {p.type && <span className="text-cap opacity-70">{p.type} </span>}{p.label}
            </button>
          ))}
        </div>
      )}
      {g === undefined ? <LoadingBox className="h-64" />
        : g === null ? <p className="rounded-box bg-white p-5 text-[15px] text-sub">잠시 뒤 다시 시도해 주세요 <span className="text-mute">· 업종 그룹 불러오기 실패</span></p>
        : g === 'pending' ? <p className="rounded-box bg-white p-5 text-[15px] text-sub">계산 중입니다. 한 시간 안에 다시 확인해 주세요.</p>
        : !g.opens ? <p className="rounded-box bg-white p-5 text-[15px] text-sub">최근 12개월 경쟁 입찰 개찰이 없습니다 <span className="text-mute">· {pick?.label}</span></p>
        : <GroupBody g={g} pick={pick!} loc={loc} verified={verified} />}
    </div>
  );
}

function GroupBody({ g, pick, loc, verified }: { g: GroupStats; pick: GroupPick; loc: string | null; verified: boolean }) {
  const thin = g.opens < MIN_OPENS;
  const pctTop = g.mine && g.rank && g.firms ? Math.max(1, Math.ceil((g.rank / g.firms) * 100)) : null;
  /** 그룹 개찰 대비 투찰 비율(%) */
  const share = (n: number) => (g.opens ? Math.min(100, Math.round((n / g.opens) * 100)) : 0);
  /** 상시 투찰 업체(개찰 80%+) — 표본 적음·0곳이면 숨김 (089 전 저장값엔 없음) */
  const always = !thin && g.cover?.c80 ? g.cover.c80 : 0;
  // 최근 12개월(이번 달 포함)을 0건 달까지 채움 — 개찰이 없는 달이 빠지면 막대 간격이 달라 보임
  const months = useMemo(() => {
    const by = new Map(g.months.map((m) => [m.ym, m.n]));
    const k = new Date(Date.now() + 9 * 3600e3);
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth() - 11 + i, 1));
      const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      return { ym, n: by.get(ym) ?? 0 };
    });
  }, [g.months]);
  const max = Math.max(1, ...months.map((m) => m.n));
  // 공사·용역은 시군까지 넣어야 시군 제한 공고를 봄
  const needSgg = g.type !== '물품' && !(loc && loc.includes(' '));
  return (
    <>
      <section className="rounded-box bg-white px-5 py-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="text-t5 font-bold">{g.name ?? pick.label}</h3>
          <Tip title="업종 그룹">{GROUP_TIP}</Tip>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <Badge>{g.type}</Badge>
          <Badge tone="brand">{scopeLabel(g)}</Badge>
          {thin && <Badge tone="caution">표본 적음</Badge>}
          {!loc ? <Badge>소재지 입력 시 정확도 향상</Badge> : needSgg ? <Badge>시군 입력 시 정확도 향상</Badge> : null}
        </div>

        {g.mine ? (
          <div className="mt-4 flex items-baseline gap-2">
            <span className="text-t7 text-mute">우리 투찰</span>
            <span className="text-t2 font-bold tabular-nums">{g.mine.toLocaleString()}<span className="ml-0.5 text-t6 font-medium text-mute">건</span></span>
            {pctTop != null && <span className="text-t5 font-bold tabular-nums text-brand">상위 {pctTop}%</span>}
            <span className="text-t7 tabular-nums text-mute">개찰 대비 {share(g.mine)}%</span>
          </div>
        ) : null}

        <div className="mt-4 grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-fill px-3 py-3">
            <p className="text-[12px] text-mute">연 공고</p>
            <p className="mt-0.5 text-[20px] font-bold tabular-nums">{g.opens.toLocaleString()}<span className="text-[13px] font-medium text-mute">건</span></p>
            {g.est > 0 && <p className="text-cap tabular-nums text-mute">추정가격 합 {fmtShort(g.est)}</p>}
          </div>
          <div className="rounded-2xl bg-fill px-3 py-3">
            <p className="flex items-center gap-1 text-[12px] text-mute">평균 참가<Tip title="평균 참가">공고 한 건에 참가한 업체 수의 가운데 값(중앙값)입니다.</Tip></p>
            <p className="mt-0.5 text-[20px] font-bold tabular-nums">{g.part_med != null ? Math.round(g.part_med).toLocaleString() : '–'}<span className="text-[13px] font-medium text-mute">곳</span></p>
          </div>
        </div>
      </section>

      <Card title={<span className="flex items-center gap-1.5">업체 활동<Tip title="업체 활동">이 그룹 공고에 최근 12개월 동안 한 번 이상 투찰한 업체 기준입니다. 대부분의 업체는 1년에 몇 건만 투찰하고 소수 업체가 많이 투찰하므로, 업체 수와 연 10건 이상 업체를 함께 표시합니다. 상시 투찰은 이 그룹 개찰의 80% 이상에 투찰한 업체입니다.</Tip></span>}>
        <div className={`grid ${always ? 'grid-cols-4' : 'grid-cols-3'} divide-x divide-line`}>
          {[
            { k: '투찰 업체', v: g.firms.toLocaleString(), u: '곳' },
            { k: '연 10건+', v: g.active10.toLocaleString(), u: '곳' },
            ...(always ? [{ k: '상시 투찰', v: always.toLocaleString(), u: '곳' }] : []),
            { k: '낙찰 업체', v: g.firms ? `${Math.round((g.win_firms / g.firms) * 100)}` : '–', u: '%' },
          ].map((x) => (
            <div key={x.k} className="min-w-0 px-2 text-center first:pl-0 last:pr-0">
              <p className="whitespace-nowrap text-cap text-mute sm:text-t7">{x.k}</p>
              <p className={`mt-1 whitespace-nowrap font-bold tabular-nums ${always ? 'text-t5' : 'text-t4'}`}>{x.v}<span className="ml-0.5 text-t7 font-medium text-mute">{x.u}</span></p>
            </div>
          ))}
        </div>
      </Card>

      {g.months.length > 0 && (
        <Card title="월별 개찰">
          <div className="flex h-28 items-end gap-1">
            {months.map((m) => (
              <div key={m.ym} className="flex flex-1 flex-col items-center gap-1">
                <span className="text-[11px] tabular-nums text-mute">{m.n}</span>
                <div className={`w-full rounded-t ${m.n ? 'bg-brand/70' : 'bg-line'}`} style={{ height: `${m.n ? Math.max(4, (m.n / max) * 72) : 2}px` }} />
                <span className="text-[11px] tabular-nums text-mute">{Number(m.ym.slice(5))}월</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {g.top.length > 0 && (
        <Card title={<span className="flex items-center gap-1.5">상위 업체<Tip title="상위 업체">최근 12개월 이 그룹에서 투찰 건수가 많은 업체입니다. 괄호 안은 그룹 개찰 대비 투찰 비율입니다. 기간에 따라 순서가 바뀔 수 있습니다.</Tip></span>}>
          <ul className="-my-1 divide-y divide-line">
            {g.top.map((t) => {
              const row = (
                <>
                  <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{t.name ?? '업체명 미상'}</span>
                  <span className="shrink-0 text-[13px] tabular-nums text-mute">투찰 {t.n.toLocaleString()}({share(t.n)}%) · 낙찰 <b className="font-semibold text-ink">{t.w.toLocaleString()}</b></span>
                </>
              );
              return (
                <li key={t.bizno}>
                  {verified
                    ? <Link href={rivalHref(t.bizno)} className="flex items-center gap-3 py-2.5 hover:opacity-80">{row}<ChevronRight className="h-4 w-4 shrink-0 text-mute" /></Link>
                    : <div className="flex items-center gap-3 py-2.5">{row}</div>}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {g.orgs.length > 0 && (
        <Card title={<span className="flex items-center gap-1.5">주요 발주기관<Tip title="주요 발주기관">최근 12개월 이 그룹 개찰이 많은 수요기관입니다. 기간에 따라 순서가 바뀔 수 있습니다.</Tip></span>}>
          <ul className="-my-1 divide-y divide-line">
            {g.orgs.map((o) => (
              <li key={o.org} className="flex items-center gap-3 py-2.5">
                <span className="min-w-0 flex-1 truncate text-[15px]">{o.org}</span>
                <span className="shrink-0 text-[13px] tabular-nums text-mute">{o.n.toLocaleString()}건</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

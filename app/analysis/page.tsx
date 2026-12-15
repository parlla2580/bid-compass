'use client';

import Link from 'next/link';
import { COPY } from '@/lib/copy';
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Download } from 'lucide-react';
import { SignupSheet } from '@/components/signup-sheet';
import { VerifyBox } from '@/components/verify-box';
import { fetchMyVerification } from '@/lib/verify-client';
import { Card, Header, PageTitle, Shell } from '@/components/layout';
import { BTN_PRIMARY } from '@/components/ui';
import { fetchMyReport, type BidReport } from '@/lib/analysis';
import { MARKET_VIEWS, MarketSection, type MarketView } from './market';
import { GroupView } from './group';
import { PeersCard } from './peers';
import { RateCompareCard } from './rate-compare';
import { useJudged, useStore } from '@/lib/store';
import { HIST_STRONG } from '@/lib/fit';
import { InlineCompass, LoadingBox } from '@/components/loading';
import { NextYearSection, YEAR_VIEWS, YearSection, YearTabs, yearTabs, type YearView } from './year';
import { SubHeader } from './parts';
import { ListRow } from '@/components/list-row';


const CUM_VIEWS = { rate: '투찰률 비교', peers: '업계 비교' } as const;
type AnyView = YearView | keyof typeof CUM_VIEWS | MarketView;
const asView = (v: string | null): AnyView | null => (v && (v in YEAR_VIEWS || v in CUM_VIEWS || v in MARKET_VIEWS) ? (v as AnyView) : null);
const isMarketView = (v: AnyView | null): v is MarketView => !!v && v in MARKET_VIEWS;
const isYearView = (v: AnyView | null): v is YearView => !!v && v in YEAR_VIEWS;

/** F7 입찰 분석 — 성적표(F7-1), 아깝게 놓친 공고(F7-2), 하한선 미달(F7-3), 기관·유형별 */
export default function AnalysisPage() {
  const { loaded, account, profile, updateProfile } = useStore();
  const judged = useJudged();
  const [report, setReport] = useState<BidReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signup, setSignup] = useState(false);

  useEffect(() => {
    if (!account) return;
    fetchMyReport(3).then(setReport).catch((e: Error) => setError(e.message));
  }, [account, profile.corpName]);
  // 서버는 회사 확인됨(분석 열림)인데 업체명이 비어 있으면 채움 — 마이페이지·상단 업체명이 '확인 전'처럼 보이지 않게 (2026-11-18)
  useEffect(() => {
    if (!report?.verified || profile.corpName) return;
    fetchMyVerification().then((v) => { if (v) updateProfile({ corpName: v.corpName, naraRegistered: true }); }).catch(() => {});
  }, [report?.verified, profile.corpName]); // eslint-disable-line react-hooks/exhaustive-deps

  // 맞춤 공고 중 '이력' 근거가 있는 공고 — 맞춤 공고 수의 부분집합이 되도록 같은 기준 사용
  const matched = useMemo(() => (judged ?? []).filter((j) => j.matched), [judged]);
  const fromHistory = useMemo(() => matched.filter((j) => j.fit?.factors.some((f) => f.key === 'history' && f.value >= HIST_STRONG)), [matched]);
  const [tab, setTab] = useState<'me' | 'market'>('me');
  // 2026-12-06 연도 탭: [전년 | 당해 | 다음 해] · 한국시간 1월 1일에 바뀜 · 기본 당해 · 주소(?year=)에 남김
  const { years, thisYear } = yearTabs();
  const [year, setYear] = useState(thisYear);
  // 2026-12-08 UI 개편 2단계: 분석 카드는 하위 화면(?view=) — 브라우저 뒤로가기로 닫힘
  const [view, setView] = useState<AnyView | null>(null);
  const urlFor = (v: AnyView | null, y = year) => {
    const q = new URLSearchParams();
    if (tab === 'market') q.set('tab', 'market');
    else if (y !== thisYear) q.set('year', String(y));
    if (v) q.set('view', v);
    return `/analysis${q.size ? `?${q}` : ''}`;
  };
  const openView = (v: AnyView) => {
    setView(v);
    try { window.history.pushState({ ...window.history.state, bcView: 1 }, '', urlFor(v)); } catch { /* 무시 */ }
    window.scrollTo(0, 0);
  };
  const closeView = () => {
    if (window.history.state?.bcView) { window.history.back(); return; }
    setView(null);
    try { window.history.replaceState(window.history.state, '', urlFor(null)); } catch { /* 무시 */ }
  };
  useEffect(() => {
    const sync = () => setView(asView(new URLSearchParams(window.location.search).get('view')));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  // 영업은 2026-11-22 '기관' 탭으로 이동 — 예전 주소(?tab=sales&org=기관, 알림 링크)는 그쪽으로 넘김
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('tab') === 'sales') window.location.replace(`/orgs?tab=sales${q.get('org') ? `&org=${encodeURIComponent(q.get('org')!)}` : ''}`);
    else if (q.get('tab') === 'market') setTab('market');
    const y = Number(q.get('year'));
    if (years.includes(y)) setYear(y);
    setView(asView(q.get('view')));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 2026-11-29 PPT 피드백 7: 탭을 주소에 남김 — 시장 분석에서 공고를 열었다가 뒤로 오면 시장 분석으로 (예전엔 입찰 성과로 돌아감)
  const pickTab = (t: 'me' | 'market') => {
    setTab(t); setView(null);
    try { window.history.replaceState(window.history.state, '', t === 'market' ? '/analysis?tab=market' : year !== thisYear ? `/analysis?year=${year}` : '/analysis'); } catch { /* 무시 */ }
  };
  const pickYear = (y: number) => {
    setYear(y);
    try { window.history.replaceState(window.history.state, '', y !== thisYear ? `/analysis?year=${y}` : '/analysis'); } catch { /* 무시 */ }
  };
  // 기관별 지금 열린 공고 수 (어디서 잘하나 → 공고로 바로 이어짐)
  const openOf = useMemo(() => {
    const m = new Map<string, { all: number; matched: number }>();
    for (const j of judged ?? []) {
      if (j.notice.d < 0) continue;
      for (const k of new Set([j.notice.demandOrg ?? j.notice.org, j.notice.org])) {
        const v = m.get(k) ?? { all: 0, matched: 0 };
        v.all++; if (j.matched) v.matched++;
        m.set(k, v);
      }
    }
    return m;
  }, [judged]);

  // 지금 탭에 맞는 하위 화면이 열려 있나 (열려 있으면 제목·탭을 숨기고 하위 화면 머리만)
  const subOpen = tab === 'market' ? isMarketView(view) : !!view && !isMarketView(view) && (!isYearView(view) || year <= thisYear);
  let body: React.ReactNode;
  if (!loaded) body = <LoadingBox className="h-40" />;
  else if (!account) {
    body = (
      <Empty title="가입하면 우리 회사 입찰 성과를 확인할 수 있습니다"
        text="가입할 때 사업자등록번호와 대표자명으로 회사를 확인하면, 나라장터 투찰 이력을 찾아 바로 분석해 드립니다.">
        <button type="button" onClick={() => setSignup(true)} className={BTN_PRIMARY}>가입하고 입찰 성과 보기</button>
        <Link href="/login" className="mt-2 block py-2 text-center text-[15px] font-semibold text-sub">이미 가입했다면 로그인</Link>
      </Empty>
    );
  } else if (error) { console.warn('분석 불러오기 실패:', error); body = <p className="rounded-box bg-white p-5 text-[15px] text-sub">잠시 뒤 다시 시도해 주세요 <span className="text-mute">· 분석 불러오기 실패</span></p>; }
  else if (!report) body = <LoadingBox className="h-40" />;
  // 회사 미확인·투찰 이력 없음 — 시장 분석은 업종 그룹이 본문 (2026-12-15, 088)
  else if (tab === 'market' && (!report.verified || !report.total)) {
    body = (
      <section className="space-y-3 lg:max-w-[760px] lg:space-y-4">
        <div className="px-1 pt-4">
          <h2 className="text-t4 font-bold">업종 그룹</h2>
          <p className="mt-1 text-t7 text-mute">같은 업종·지역 업체 · 최근 12개월{report.verified ? '' : ' · 추천 설정 업종·품목 기준'}</p>
        </div>
        <GroupView verified={!!report.verified} />
      </section>
    );
  }
  else if (!report.verified) {
    body = (
      <Empty title="회사 확인 후 열림" text="우리 회사 입찰 기록 · 확인된 회원 본인만" note="타사 기록 조회 불가">
        {profile.bizno
          ? <VerifyBox bizno={profile.bizno} className="" onVerified={(corpName) => updateProfile({ corpName, naraRegistered: true })} />
          : <Link href="/mypage?edit=company" className={BTN_PRIMARY}>사업자등록번호 넣기</Link>}
      </Empty>
    );
  } else if (!report.total) {
    body = (
      <Empty title="아직 입찰한 기록이 없습니다"
        text="나라장터 개찰 결과에서 우리 회사 투찰을 찾지 못했습니다. 입찰보다 수의계약으로 납품하는 회사라면, 수의계약 기관부터 찾아보세요.">
        <Link href="/orgs?tab=sales&chip=sui" className={BTN_PRIMARY}>수의계약 기관 보기</Link>
        <Link href="/bids" className="mt-3 block text-center text-[14px] font-semibold text-sub">지금 참여 가능한 공고 보기</Link>
      </Empty>
    );
  } else {
    body = (
      // 하위 화면은 PC에서도 읽기 좋은 폭으로 (카드 하나가 1200px로 늘어나지 않게)
      <div className={`space-y-3 lg:space-y-4 ${subOpen ? 'lg:max-w-[760px]' : ''}`}>
        {tab === 'market' ? <MarketSection view={isMarketView(view) ? view : null} onView={(v) => (v ? openView(v) : closeView())} /> : (
          <>
            {view === 'rate' || view === 'peers' ? (
              <>
                <SubHeader title="누적 비교" sub="연도 무관" onBack={closeView} />
                {/* 투찰률 비교 (2026-11-29, 068) — 우리 vs 낙찰자 · 익명 업계 비교 (로드맵 3, 033) */}
                {view === 'rate' ? <RateCompareCard /> : <PeersCard />}
              </>
            ) : isYearView(view) && year <= thisYear ? (
              <YearSection year={year} thisYear={thisYear} openOf={openOf} onPickYear={pickYear} view={view} onView={(v) => (v ? openView(v) : closeView())} />
            ) : (
              <>
                <YearTabs years={years} thisYear={thisYear} year={year} onPick={pickYear} />
                {year > thisYear
                  ? <NextYearSection year={year} thisYear={thisYear} />
                  : <YearSection year={year} thisYear={thisYear} openOf={openOf} onPickYear={pickYear} onView={(v) => v && openView(v)} />}

                {/* 기간이 정해진 비교 — 연도 선택과 별개 (2026-12-08: 카드 두 개 → 메뉴 두 줄) */}
                <Card title={<span className="flex flex-wrap items-baseline gap-x-2">누적 비교<span className="text-t7 font-medium text-mute">연도 무관</span></span>}>
                  <div className="-my-2 divide-y divide-line">
                    <ListRow onClick={() => openView('rate')} title={CUM_VIEWS.rate} sub="우리 vs 낙찰자 · 평균·주요 구간" />
                    <ListRow onClick={() => openView('peers')} title={CUM_VIEWS.peers} sub="같은 시장 업체 익명 비교" />
                  </div>
                </Card>
              </>
            )}
            {!view && fromHistory.length > 0 && (
              <Link href="/bids?hist=1" className="flex items-center gap-3 rounded-box bg-white px-5 py-4 text-[15px] hover:bg-white/70">
                <span className="flex-1 text-sub">실적 기반 공고 <b className="font-semibold tabular-nums text-brand">{fromHistory.length.toLocaleString()}</b> <span className="text-mute">· 추천 <span className="tabular-nums">{matched.length.toLocaleString()}</span></span></span>
                <ChevronRight className="h-5 w-5 text-mute" />
              </Link>
            )}
          </>
        )}

        <p className="px-1 text-[13px] leading-relaxed text-mute">
          {COPY.reference} {COPY.referenceMore}
        </p>
      </div>
    );
  }

  return (
    <Shell wide>
      <Header />
      <main className="space-y-4 px-5 pb-28 lg:px-0 lg:pb-0">
        {!subOpen && <div className="-mx-5 lg:mx-0"><PageTitle title="우리 회사 입찰 분석" sub={`${profile.corpName ? `${profile.corpName} · ` : ''}나라장터 개찰 결과 기준`} /></div>}
        {account && !subOpen && (
          <div className="flex items-center gap-2">
            <div className="flex flex-1 rounded-btn bg-line/60 p-1 lg:flex-none" role="tablist">
              {([['me', '입찰 성과'], ['market', '시장 분석']] as const).map(([t, label]) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => pickTab(t)}
                  className={`flex-1 whitespace-nowrap rounded-[10px] px-2 py-2 text-[15px] font-semibold transition sm:px-3 lg:px-5 ${tab === t ? 'bg-white text-ink shadow-sm' : 'text-mute'}`}>{label}</button>
              ))}
            </div>
            {!!report?.total && <ExportButton corpName={profile.corpName ?? null} />}
          </div>
        )}
        {body}
      </main>
      <SignupSheet open={signup} onClose={() => setSignup(false)} reason="회사를 확인하면 입찰 성과를 바로 확인할 수 있습니다." onDone={() => setSignup(false)} />
    </Shell>
  );
}

function Empty({ title, text, note, children }: { title: string; text: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-box bg-white px-6 py-12 text-center">
      <h2 className="text-[20px] font-bold">{title}</h2>
      <p className="mx-auto mt-2 max-w-[440px] text-[15px] leading-relaxed text-sub">{text}</p>
      {/* W18(2026-11-22): 덧붙임은 같은 문장에 넣지 않고 따로 한 줄 */}
      {note && <p className="mx-auto mt-1.5 inline-flex items-center gap-1 rounded-full bg-fill px-2.5 py-0.5 text-[12px] font-medium text-mute">{note}</p>}
      <div className="mx-auto mt-6 max-w-[360px]">{children}</div>
    </section>
  );
}

/** 엑셀로 받기 — 누를 때만 작성기를 불러옴 */
function ExportButton({ corpName }: { corpName: string | null }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setErr(null);
    try {
      const [{ buildAnalysisWorkbook }, { downloadXlsx }] = await Promise.all([import('@/lib/export'), import('@/lib/xlsx')]);
      const { name, sheets } = await buildAnalysisWorkbook(corpName);
      downloadXlsx(name, sheets);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '내려받지 못했습니다');
    } finally { setBusy(false); }
  };
  return (
    <div className="relative shrink-0">
      <button type="button" onClick={run} disabled={busy} aria-label="엑셀로 받기"
        className="flex h-[44px] shrink-0 items-center gap-1.5 rounded-btn bg-white px-3 text-[14px] font-semibold text-sub disabled:opacity-60 sm:px-3.5">
        {busy ? <InlineCompass className="h-[18px] w-[18px]" /> : <Download className="h-[18px] w-[18px]" />}<span className="hidden whitespace-nowrap min-[400px]:inline">{busy ? '만드는 중' : '엑셀'}</span>
      </button>
      {err && <p className="absolute right-0 top-full z-10 mt-1 w-56 rounded-xl bg-ink px-3 py-2 text-[13px] text-white">{err}</p>}
    </div>
  );
}


'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Search, SlidersHorizontal } from 'lucide-react';
import { Sheet, useToast } from '@/components/feedback';
import { MuteSheet } from '@/components/mute';
import { NoticeRow, RowList } from '@/components/notice-row';
import { BTN_PRIMARY, CTA_PRIMARY, CTA_SOFT, NoticesState, ResultIcon, STATUS_STYLE, chipClass } from '@/components/ui';
import { isCatalog, type Notice } from '@/lib/data';
import { fmtDateTime, fmtWon } from '@/lib/format';
import { STATUS_LABEL, type Status } from '@/lib/judge';
import { fetchNoticesByIds } from '@/lib/notices';
import { useJudged, useStore, type Judged } from '@/lib/store';
import { useSeen } from '@/lib/seen';
import { AWARD_GROUPS, noticeAward } from '@/lib/award';
import { HIST_STRONG } from '@/lib/fit';
import { SoonList, useSoon } from './soon';
import { Tip } from '@/components/tip';
import { LoadingBox } from '@/components/loading';

/*
 * 공고 (v3.1) — 공고는 이 화면 한 곳에서만
 *  탭: 맞춤 공고 / 전체 / 저장
 *  목록은 한 줄씩, 데스크탑은 오른쪽에 미리보기
 */

type Tab = 'match' | 'soon' | 'all' | 'saved';
type SortKey = 'relevance' | 'deadline' | 'latest' | 'price';

const SORT_LABEL: Record<SortKey, string> = { relevance: '적합도순', deadline: '마감임박순', latest: '최신순', price: '금액순' };
const SORTERS: Record<SortKey, (a: Judged, b: Judged) => number> = {
  relevance: (a, b) => (b.fit?.score ?? -1) - (a.fit?.score ?? -1) || b.relevance - a.relevance,
  deadline: (a, b) => a.notice.d - b.notice.d,
  latest: (a, b) => b.notice.postedAt.getTime() - a.notice.postedAt.getTime(),
  price: (a, b) => b.notice.estPrice - a.notice.estPrice,
};

type Pred = (n: Notice, status: Status) => boolean;
interface Group { key: string; label: string; options: [string, Pred][] }
const sidoOf = (r: string) => r.split(' ')[0];

function buildGroups(notices: Notice[]): Group[] {
  const sidos = [...new Set(notices.flatMap((n) => (n.regionLimit ?? []).map(sidoOf)))].sort();
  const contracts = [...new Set(notices.map((n) => n.contract))].sort();
  return [
    { key: 'status', label: '판정 결과', options: (['eligible', 'check', 'ineligible'] as Status[]).map((s) => [STATUS_LABEL[s], (_, st) => st === s]) },
    { key: 'type', label: '사업유형', options: (['공사', '물품', '용역'] as const).map((t) => [t, (n) => n.type === t]) },
    { key: 'region', label: '지역', options: [
      ['제한 없음', (n) => !n.regionLimit],
      ...sidos.map((r): [string, Pred] => [r, (n) => !!n.regionLimit?.some((x) => sidoOf(x) === r)]),
    ] },
    { key: 'price', label: '추정가격', options: [
      ['1억 미만', (n) => n.estPrice < 1e8],
      ['1억~5억', (n) => n.estPrice >= 1e8 && n.estPrice < 5e8],
      ['5억 이상', (n) => n.estPrice >= 5e8],
    ] },
    { key: 'deadline', label: '마감일', options: [
      ['3일 이내', (n) => n.d <= 3],
      ['7일 이내', (n) => n.d <= 7],
      ['8일 이상', (n) => n.d > 7],
    ] },
    { key: 'award', label: '무엇으로 겨루나', options: AWARD_GROUPS.map((g): [string, Pred] => [g.label, (n) => { const a = noticeAward(n); return !!a && g.kinds.includes(a.kind); }]) },
    { key: 'contract', label: '계약방식', options: contracts.map((c): [string, Pred] => [c, (n) => n.contract === c]) },
  ];
}

type Filters = Record<string, string | null>;
const EMPTY: Filters = { status: null, type: null, region: null, price: null, deadline: null, award: null, contract: null };
const PAGE = 30;

/** 분석의 기관 기준과 같게 — 수요기관이 있으면 수요기관 */
const orgOfNotice = (n: Notice) => n.demandOrg ?? n.org;

export default function BidList() {
  const params = useSearchParams();
  const router = useRouter();
  const judged = useJudged();
  const { notices, noticesError, profile, saved } = useStore();
  const tp = params.get('tab');
  const tab: Tab = tp === 'all' || tp === 'saved' || tp === 'soon' ? tp : 'match';
  const soon = useSoon();
  const setTab = (t: Tab) => router.replace(t === 'match' ? '/bids' : `/bids?tab=${t}`, { scroll: false });

  const GROUPS = useMemo(() => buildGroups(notices ?? []), [notices]);
  // 주소로 필터를 받음 (예: 시장 분석 '강점 구간'에서 ?price=1억 미만, ?type=물품)
  const [filters, setFilters] = useState<Filters>(() => ({
    ...EMPTY,
    ...Object.fromEntries((['type', 'price', 'award'] as const).map((k) => [k, params.get(k)]).filter(([, v]) => v)),
    deadline: params.get('status') === 'imminent' ? '3일 이내' : null,
  }));
  const [draft, setDraft] = useState<Filters>(filters);
  const [sheet, setSheet] = useState(false);
  // 시장 리포트 등에서 ?q=검색어 로 들어오면 바로 검색 (2026-11-24)
  const [q, setQ] = useState(params.get('q') ?? '');
  const [sort, setSort] = useState<SortKey>(() => {
    const s = params.get('sort');
    return s && s in SORTERS ? (s as SortKey) : 'relevance';
  });
  const [selected, setSelected] = useState<Notice | null>(null);
  const [mute, setMute] = useState<Notice | null>(null);
  // 실적 기반(참여·낙찰 이력과 가까운) 공고만 (입찰 분석에서 넘어오면 켜짐)
  const [histOnly, setHistOnly] = useState(params.get('hist') === '1');
  // 기관 한정 (입찰 분석 '어디서 잘하나'에서 넘어오면 켜짐)
  const [orgOnly, setOrgOnly] = useState<string | null>(params.get('org'));
  // 열어 본 공고 · 지난 확인 이후 신규 공고 (lib/seen)
  const seen = useSeen();
  // '안 본 공고만'을 켠 순간의 열어 본 공고 — 켠 뒤에 연 공고가 목록에서 바로 사라지지 않게
  const [hideIds, setHideIds] = useState<Set<number> | null>(null);
  const unseenOnly = hideIds !== null;
  // 홈 '이어서 보기'에서 ?new=1 로 들어오면 신규 공고만
  const [freshOnly, setFreshOnly] = useState(params.get('new') === '1');
  const setUnseenOnly = (on: boolean) => setHideIds(on ? new Set((judged ?? []).filter((j) => seen.isSeen(j.notice.id)).map((j) => j.notice.id)) : null);
  const maxId = useMemo(() => (notices ?? []).reduce((m, n) => Math.max(m, n.id), 0), [notices]);
  const { visitList } = seen;
  useEffect(() => { if (maxId) visitList(maxId); }, [maxId, visitList]);

  // 검색·필터 (맞춤·전체 공통)
  const query = q.trim().toLowerCase();
  const pass = (j: Judged) =>
    GROUPS.every((g) => {
      const v = filters[g.key];
      const opt = v ? g.options.find(([label]) => label === v) : null;
      return !opt || opt[1](j.notice, j.judgment.status);
    }) && (!orgOnly || orgOfNotice(j.notice) === orgOnly || j.notice.org === orgOnly) && (!query || j.notice.title.toLowerCase().includes(query) || j.notice.org.toLowerCase().includes(query) || !!j.notice.demandOrg?.toLowerCase().includes(query));
  // 봤음 필터는 따로 — 켜도 위 칩(맞춤 전체·이력과 비슷한)의 숫자가 사라지지 않게 (2026-11-18 사용자 피드백)
  const seenOk = (j: Judged) => (!hideIds || !hideIds.has(j.notice.id)) && (!freshOnly || !!seen.isFresh(j.notice.id));

  const base = useMemo(() => (judged ?? []).filter(pass).sort(SORTERS[sort]), [judged, filters, q, sort, GROUPS, orgOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => base.filter(seenOk), [base, hideIds, freshOnly, seen.prevMark]); // eslint-disable-line react-hooks/exhaustive-deps
  const isHist = (j: Judged) => !!j.fit?.factors.some((f) => f.key === 'history' && f.value >= HIST_STRONG);
  // 쇼핑몰·단가계약(다수공급자·각 수요기관)은 맞춤 목록에서 따로 접음 — 수천억 원·몇 년 뒤 마감으로 위쪽을 차지했음 (2026-11-18)
  const matchedBase = base.filter((j) => j.matched && !isCatalog(j.notice));
  const matchedAll = all.filter((j) => j.matched && !isCatalog(j.notice));
  const catalogRows = all.filter((j) => j.matched && isCatalog(j.notice));
  const histCount = matchedBase.filter(isHist).length;
  const matched = histOnly ? matchedAll.filter(isHist) : matchedAll;
  const checkRows = all.filter((j) => j.judgment.status === 'check');
  // 품목 분류만 가까운 공고(관문 미달)는 따로 접어 보여줌 — 맞춤은 정확하게, 0건은 피하게 (2026-11-16 의자 업체 점검)
  const similarRows = all.filter((j) => j.judgment.status === 'eligible' && j.rel === 'weak' && (j.product?.sim ?? 0) >= 0.5);
  // 우리 업종을 요구하는데 맞춤에는 못 든 공고 — '적합도 낮은 공고' 2천 건에 묻히지 않게 따로 (2026-12-23, 서울 청소업체 36건 중 27건이 묻혀 있었음)
  const industryRows = all.filter((j) => j.industryOnly && !isCatalog(j.notice) && !similarRows.includes(j));
  const shownApart = new Set([...similarRows, ...industryRows]);
  const otherRows = all.filter((j) => j.judgment.status === 'eligible' && (j.rel === 'none' || j.rel === 'weak') && !shownApart.has(j));
  const excludedRows = all.filter((j) => j.judgment.status === 'eligible' && j.rel === 'excluded');

  // 저장 공고 — 마감된 공고도 보이도록 id로 불러옴
  const [savedNotices, setSavedNotices] = useState<Notice[] | null>(null);
  useEffect(() => {
    if (tab !== 'saved') return;
    if (!saved.length) return setSavedNotices([]);
    fetchNoticesByIds(saved).then((l) => setSavedNotices(l.sort((a, b) => (a.d < 0 ? 999 : a.d) - (b.d < 0 ? 999 : b.d)))).catch(() => setSavedNotices([]));
  }, [tab, saved]);

  const activeFilters = GROUPS.filter((g) => filters[g.key]);
  const byId = useMemo(() => new Map((judged ?? []).map((j) => [j.notice.id, j])), [judged]);
  const sel = selected ? byId.get(selected.id) ?? { notice: selected } : null;

  const chips = (value: Filters, set: (f: Filters) => void, g: Group) =>
    ['전체', ...g.options.map(([l]) => l)].map((label) => {
      const on = (value[g.key] ?? '전체') === label;
      return (
        <button key={label} type="button" aria-pressed={on} onClick={() => set({ ...value, [g.key]: label === '전체' ? null : label })}
          className={`rounded-full border px-3.5 py-1.5 text-[14px] font-medium transition ${chipClass(on)}`}>{label}</button>
      );
    });

  const counts = { match: matchedAll.length, soon: soon.matches?.length ?? 0, all: all.length, saved: saved.length };

  return (
    <>
      <div className="px-5 pt-3 lg:px-0 lg:pt-6">
        <h1 className="text-[24px] font-bold tracking-tight lg:text-[28px]">공고</h1>
      </div>

      {/* 탭 + 검색 */}
      <div className="sticky top-14 z-20 bg-canvas/95 px-5 pb-2 pt-3 backdrop-blur lg:static lg:bg-transparent lg:px-0">
        <div className="flex border-b border-line" role="tablist">
          {([['match', '맞춤 공고'], ['soon', '사전규격'], ['all', '전체'], ['saved', '저장']] as const).filter(([t]) => t !== 'soon' || !soon.error || tab === 'soon').map(([t, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setSelected(null); }}
              className={`-mb-px border-b-2 px-3 pb-2.5 pt-1 text-[16px] font-semibold transition ${tab === t ? 'border-ink text-ink' : 'border-transparent text-mute'}`}>
              {label} <span className="text-[14px] font-medium">{judged || t === 'saved' || (t === 'soon' && soon.matches) ? counts[t].toLocaleString() : ''}</span>
            </button>
          ))}
        </div>
        {tab !== 'saved' && tab !== 'soon' && (
          <div className="mt-3 flex gap-2">
            <label className="relative block flex-1">
              <span className="sr-only">공고 검색</span>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-mute" />
              <input type="search" placeholder="공고명, 기관명 검색" value={q} onChange={(e) => setQ(e.target.value)}
                className="h-11 w-full rounded-btn bg-white pl-12 pr-4 text-[15px] placeholder:text-mute focus:outline-none focus:ring-2 focus:ring-brand/30" />
            </label>
            <button type="button" onClick={() => { setDraft(filters); setSheet(true); }}
              className={`flex h-11 shrink-0 items-center gap-1.5 rounded-btn bg-white px-4 text-[15px] font-semibold ${activeFilters.length ? 'text-brand' : 'text-sub'}`}>
              <SlidersHorizontal className="h-4 w-4" />필터{activeFilters.length > 0 && ` ${activeFilters.length}`}
            </button>
            <label className="relative hidden items-center lg:flex">
              <span className="sr-only">정렬</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}
                className="h-11 appearance-none rounded-btn bg-white pl-4 pr-9 text-[15px] font-semibold text-sub focus:outline-none">
                {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 h-4 w-4 text-mute" />
            </label>
          </div>
        )}
        {activeFilters.length > 0 && tab !== 'saved' && tab !== 'soon' && (
          <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto">
            {activeFilters.map((g) => (
              <button key={g.key} type="button" onClick={() => setFilters({ ...filters, [g.key]: null })}
                className="shrink-0 rounded-full border border-line bg-white px-3 py-1 text-[13px] text-sub">{filters[g.key]} ×</button>
            ))}
          </div>
        )}
      </div>

      <div className="px-5 pb-28 pt-2 lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start lg:gap-5 lg:px-0 lg:pb-0">
        <main className="min-w-0">
          {orgOnly && tab !== 'soon' && (
            <div className="mb-3 flex items-center gap-2 rounded-box bg-brand-soft px-4 py-3 text-[14px]">
              <span className="min-w-0 flex-1 truncate text-sub"><b className="font-semibold text-ink">{orgOnly}</b> 공고만</span>
              <button type="button" onClick={() => { setOrgOnly(null); router.replace(tab === 'match' ? '/bids' : `/bids?tab=${tab}`, { scroll: false }); }}
                className="shrink-0 rounded-full bg-white px-3 py-1 text-[13px] font-medium text-sub">전체 보기 ×</button>
            </div>
          )}
          {/* 2026-11-29 PPT 피드백 7: 두 단 — [맞춤 전체 · 실적 기반] 아래에 그 안에서 거르는 [신규 · 미열람] 작은 체크
              ('이력과 비슷한' 말투 지양 · 신규·미열람 숫자는 위에서 고른 범위 기준) */}
          {(tab === 'match' || tab === 'all') && judged && (
            <div className="mb-3 space-y-2">
              {tab === 'match' && histCount > 0 && (
                <div className="no-scrollbar -mx-5 flex items-center gap-1.5 overflow-x-auto px-5 lg:mx-0 lg:px-0">
                  {([[false, '맞춤 전체', matchedBase.length], [true, '실적 기반', histCount]] as const).map(([v, label, n]) => (
                    <button key={String(v)} type="button" aria-pressed={histOnly === v} onClick={() => setHistOnly(v)} className={chipCls(histOnly === v)}>
                      {label} <span className="tabular-nums opacity-70">{n.toLocaleString()}</span>
                    </button>
                  ))}
                  <Tip title="실적 기반">우리 회사가 참여·낙찰한 공고와 품목·기관·금액이 가까운 공고입니다.</Tip>
                </div>
              )}
              <div className="flex items-center gap-3">
                <SeenChips rows={tab === 'match' ? (histOnly ? matchedBase.filter(isHist) : matchedBase) : base} on={unseenOnly} setOn={setUnseenOnly} fresh={freshOnly} setFresh={setFreshOnly} />
              </div>
            </div>
          )}
          {/* 공사 면허만 있는 회사는 업종으로 이미 맞추므로 품목 안내를 띄우지 않음
              U5(2026-11-22): '석면해체.제거업'처럼 이름에 '공사업'이 없는 면허도 있어, 맞춤 공고에 물품이 하나도 없으면 숨김 */}
          {tab === 'match' && !profile.products?.length && !(profile.industries?.length && (
            profile.industries.every((i) => /공사업|건설업/.test(i.name)) || (judged !== null && matchedAll.length > 0 && !matchedAll.some((j) => j.notice.type === '물품'))
          )) && (
            <Link href="/mypage?edit=company" className="mb-3 flex items-center gap-3 rounded-box bg-white px-5 py-4 text-[15px] hover:bg-white/70">
              <span className="flex-1 text-sub"><b className="font-semibold text-ink">주요 품목</b> 입력 시 맞춤 정확도 향상</span>
              <ChevronRight className="h-5 w-5 text-mute" />
            </Link>
          )}

          {tab === 'soon' ? <SoonList {...soon} /> : tab !== 'saved' ? (
            <NoticesState notices={notices} error={noticesError}>
              <div className="mb-2 flex items-center justify-between lg:hidden">
                <p className="flex items-center gap-1 text-[13px] text-mute">{tab === 'match' ? '적합도 높은 순' : `총 ${all.length.toLocaleString()}건`}
                  <Tip title="목록 보는 법">왼쪽 원은 적합도입니다. 진한 파랑일수록 우리 회사와 잘 맞습니다. 제목 앞 파란 점은 신규 공고, 회색 제목은 열람한 공고입니다.</Tip>
                </p>
                <label className="relative flex items-center">
                  <span className="sr-only">정렬</span>
                  <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="appearance-none bg-transparent py-1 pl-2 pr-6 text-[13px] font-medium text-sub focus:outline-none">
                    {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-0 h-4 w-4 text-mute" />
                </label>
              </div>
              {tab === 'match' ? (
                <>
                  <Paged rows={matched} lead="score" selected={selected} onSelect={setSelected}
                    empty={similarRows.length ? '우리 품목과 같은 공고는 지금 없습니다. 아래 비슷한 품목 공고를 확인해 보세요' : industryRows.length ? '맞춤 공고 없음 · 아래 업종 일치 공고 확인' : '조건에 맞는 맞춤 공고가 없습니다'} />
                  {/* 맞춤이 적고 묶음도 작으면 펼쳐 둠 · 소프트웨어처럼 수백 건인 업종은 접어 둠 */}
                  <Folded title="업종 일치 공고" hint="참여 가능 · 등록 업종 요구" rows={industryRows} lead="score" selected={selected} onSelect={setSelected} defaultOpen={matched.length < 10 && industryRows.length <= 50} />
                  <Folded title="비슷한 품목 공고" hint="우리 품목과 분류가 가까운 공고" rows={similarRows} lead="score" selected={selected} onSelect={setSelected} defaultOpen={!matched.length} />
                  <Folded title="쇼핑몰·단가계약 공고" hint="조달청이 여러 기관 물품을 한꺼번에 계약하거나 종합쇼핑몰에 올리는 계약입니다. 한 번의 입찰로 낙찰자를 정하는 공고와 다릅니다" rows={catalogRows} lead="score" selected={selected} onSelect={setSelected} />
                  <Folded title="확인 필요" hint="정보 부족 · 지역의무 공동도급 · 지명경쟁" rows={checkRows} lead="status" selected={selected} onSelect={setSelected} />
                  <Folded title="적합도 낮은 공고" hint="참여 가능 · 업종·품목 일치 낮음" rows={otherRows} lead="score" selected={selected} onSelect={setSelected} />
                  <Folded title="제외 키워드 적용 공고" hint={`'${(profile.keywords?.minus ?? []).join("', '")}'이(가) 들어간 공고입니다`} rows={excludedRows} lead="score" selected={selected} onSelect={setSelected} />
                </>
              ) : (
                <Paged rows={all} lead="status" selected={selected} onSelect={setSelected} empty="조건에 맞는 공고가 없습니다" />
              )}
            </NoticesState>
          ) : !savedNotices ? <LoadingBox className="h-40" /> : savedNotices.length ? (
            <RowList>{savedNotices.map((n) => <NoticeRow key={n.id} item={byId.get(n.id) ?? { notice: n }} lead="none" active={selected?.id === n.id} onSelect={desktopSelect(setSelected)} />)}</RowList>
          ) : (
            <p className="rounded-box bg-white px-5 py-14 text-center text-[15px] text-mute">저장한 공고가 없습니다. 공고 상세에서 저장할 수 있습니다.</p>
          )}
        </main>

        {/* 데스크탑 미리보기 */}
        <aside className="sticky top-6 hidden lg:block">
          {tab === 'soon' ? (
            <div className="rounded-box bg-white px-6 py-8 text-[14px] leading-relaxed text-sub">
              <p className="text-[16px] font-bold text-ink">사전규격이란?</p>
              <p className="mt-2">발주기관이 입찰공고 전에 규격서와 배정예산을 미리 공개한 사업입니다. 공고가 나오기 전에 준비를 시작하고, 의견 마감 전이면 규격에 의견을 낼 수 있습니다.</p>
              <p className="mt-2 text-mute">공고가 나오면 &apos;공고 게시&apos;로 바뀌고 공고 상세로 이어집니다.</p>
            </div>
          ) : sel ? <Preview item={sel} onMute={setMute} /> : (
            <div className="rounded-box bg-white px-6 py-16 text-center text-[15px] text-mute">공고를 고르면 여기에서 미리 볼 수 있습니다</div>
          )}
        </aside>
      </div>

      <MuteSheet notice={mute} onClose={() => setMute(null)} />
      <Sheet title="필터" open={sheet} onClose={() => setSheet(false)}
        footer={
          <div className="flex gap-2">
            <button type="button" onClick={() => setDraft(EMPTY)} className={`${CTA_SOFT} w-1/3`}>초기화</button>
            <button type="button" onClick={() => { setFilters(draft); setSheet(false); }} className={BTN_PRIMARY}>적용하기</button>
          </div>
        }>
        <div className="space-y-6">
          {GROUPS.filter((g) => tab !== 'match' || g.key !== 'status').map((g) => (
            <fieldset key={g.key}>
              <legend className="mb-2.5 text-[15px] font-semibold">{g.label}</legend>
              <div className="flex flex-wrap gap-2">{chips(draft, setDraft, g)}</div>
            </fieldset>
          ))}
        </div>
      </Sheet>
    </>
  );
}

/** 데스크탑(1024px 이상)에서만 미리보기 선택, 모바일은 상세로 이동 */
function desktopSelect(set: (n: Notice) => void) {
  if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches) return set;
  return undefined;
}

function useIsDesktop() {
  const [d, setD] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1024px)');
    const on = () => setD(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return d;
}

/** 길게 이어지는 목록 — 끝에 닿으면 더 붙임 */
function Paged({ rows, lead, selected, onSelect, empty }: {
  rows: Judged[]; lead: 'score' | 'status'; selected: Notice | null; onSelect: (n: Notice) => void; empty: string;
}) {
  const desk = useIsDesktop();
  const [shown, setShown] = useState(PAGE);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => setShown(PAGE), [rows.length]);
  useEffect(() => {
    const el = end.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setShown((s) => s + PAGE), { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [rows.length, shown]);
  if (!rows.length) return <p className="rounded-box bg-white px-5 py-14 text-center text-[15px] text-mute">{empty}</p>;
  return (
    <>
      <RowList>
        {rows.slice(0, shown).map((j) => (
          <NoticeRow key={j.notice.id} item={j} lead={lead} active={selected?.id === j.notice.id} onSelect={desk ? onSelect : undefined} />
        ))}
      </RowList>
      {shown < rows.length && <div ref={end} className="py-4 text-center text-[13px] text-mute">불러오는 중…</div>}
    </>
  );
}

/** 접힌 묶음 — '확인 필요', '다른 참여 가능' */
function Folded({ title, hint, rows, lead, selected, onSelect, defaultOpen = false }: {
  title: string; hint: string; rows: Judged[]; lead: 'score' | 'status'; selected: Notice | null; onSelect: (n: Notice) => void; defaultOpen?: boolean;
}) {
  // 직접 누르기 전에는 defaultOpen 을 따라감 — 공고를 불러오기 전(0건) 값으로 굳지 않게
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? defaultOpen;
  if (!rows.length) return null;
  return (
    <section className="mt-4">
      <button type="button" aria-expanded={open} onClick={() => setToggled(!open)}
        className="flex w-full items-center justify-between rounded-box bg-white px-5 py-4 text-left">
        <span>
          <span className="block text-[15px] font-semibold">{title} {rows.length.toLocaleString()}건</span>
          <span className="mt-0.5 block text-[13px] text-mute">{hint}</span>
        </span>
        <ChevronDown className={`h-5 w-5 text-mute transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="mt-2"><Paged rows={rows} lead={lead} selected={selected} onSelect={onSelect} empty="" /></div>}
    </section>
  );
}

/** 데스크탑 오른쪽 미리보기 */
function Preview({ item, onMute }: { item: Judged | { notice: Notice; judgment?: undefined; fit?: undefined }; onMute: (n: Notice) => void }) {
  const { account, saved, toggleSaved } = useStore();
  const toast = useToast();
  const n = item.notice;
  const on = saved.includes(n.id);
  return (
    <section className="rounded-box bg-white p-6">
      <p className="text-[13px] text-mute">{n.type} · {n.demandOrg && n.demandOrg !== n.org ? n.demandOrg : n.org}</p>
      <h2 className="mt-1 text-[18px] font-bold leading-snug">{n.title}</h2>
      <dl className="mt-4 grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-fill px-4 py-3"><dt className="text-[12px] text-mute">추정가격</dt><dd className="mt-0.5 text-[16px] font-bold">{n.estPrice ? fmtWon(n.estPrice) : '미공개'}</dd></div>
        <div className="rounded-2xl bg-fill px-4 py-3"><dt className="text-[12px] text-mute">마감</dt><dd className={`mt-0.5 text-[16px] font-bold ${n.d >= 0 && n.d <= 3 ? 'text-bad' : ''}`}>{n.closesAt.getFullYear() === new Date().getFullYear() ? fmtDateTime(n.closesAt).slice(5) : fmtDateTime(n.closesAt)}</dd></div>
      </dl>
      {item.judgment && (
        <div className="mt-5">
          <div className="flex items-center justify-between">
            <p className={`flex items-center gap-1.5 text-[15px] font-semibold ${STATUS_STYLE[item.judgment.status].text}`}>
              <span className={`h-2 w-2 rounded-full ${STATUS_STYLE[item.judgment.status].dot}`} />{STATUS_LABEL[item.judgment.status]}
            </p>
            {item.fit && <p className="text-[15px] font-bold text-brand">적합도 {item.fit.score}%</p>}
          </div>
          {account ? (
            <ul className="mt-3 space-y-2 text-[14px]">
              {item.judgment.reasons.map((r) => <li key={r.rule} className="flex gap-2"><ResultIcon result={r.result} /><span className="text-sub">{r.text}</span></li>)}
              {item.fit?.factors.slice(0, 3).map((f) => <li key={f.key} className="flex gap-2 text-sub"><span className="w-4 text-center text-mute">·</span>{f.text}</li>)}
            </ul>
          ) : <p className="mt-2 text-[14px] text-mute">가입하면 판정 근거와 맞춤 이유를 볼 수 있습니다</p>}
        </div>
      )}
      <div className="mt-6 space-y-2">
        <Link href={`/bids/${n.id}`} className={CTA_PRIMARY}>자세히 보기</Link>
        <div className="flex gap-2">
          {account && (
            <button type="button" onClick={() => toast(toggleSaved(n.id) ? '저장했습니다' : '저장을 취소했습니다')} className={`${CTA_SOFT} h-12 flex-1 text-[15px]`}>
              {on ? '저장됨' : '저장하기'}
            </button>
          )}
          {item.judgment?.status === 'eligible' && (
            <button type="button" onClick={() => onMute(n)} className={`${CTA_SOFT} h-12 flex-1 text-[15px]`}>관심 없음</button>
          )}
        </div>
      </div>
    </section>
  );
}

const chipCls = (on: boolean) => `h-9 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-[14px] font-medium transition ${chipClass(on)}`;

/** 신규 · 미열람 — 작은 체크 (위 칩 범위 안에서 거름). 숫자는 봤음 필터를 켜도 그대로 (2026-11-18 · 2026-11-29) */
function SeenChips({ rows, on, setOn, fresh: freshOn, setFresh }: { rows: Judged[]; on: boolean; setOn: (v: boolean) => void; fresh: boolean; setFresh: (v: boolean) => void }) {
  const { isSeen, isFresh, prevMark } = useSeen();
  const fresh = prevMark === null ? 0 : rows.filter((j) => isFresh(j.notice.id) && !isSeen(j.notice.id)).length;
  const unseen = rows.filter((j) => !isSeen(j.notice.id)).length;
  const box = (v: boolean) => `flex h-4 w-4 items-center justify-center rounded border ${v ? 'border-brand bg-brand text-white' : 'border-line bg-white'}`;
  const cls = (v: boolean) => `flex h-8 shrink-0 items-center gap-1.5 text-[13px] font-medium ${v ? 'text-ink' : 'text-sub'}`;
  return (
    <>
      {prevMark !== null && (
        <button type="button" aria-pressed={freshOn} onClick={() => setFresh(!freshOn)} className={cls(freshOn)}>
          <span className={box(freshOn)}>{freshOn && <Check className="h-3 w-3" strokeWidth={3} />}</span>
          <i className="inline-block h-1.5 w-1.5 rounded-full bg-brand" />신규 <span className="tabular-nums text-mute">{fresh.toLocaleString()}</span>
        </button>
      )}
      <button type="button" aria-pressed={on} onClick={() => setOn(!on)} className={cls(on)}>
        <span className={box(on)}>{on && <Check className="h-3 w-3" strokeWidth={3} />}</span>
        미열람 <span className="tabular-nums text-mute">{unseen.toLocaleString()}</span>
      </button>
    </>
  );
}

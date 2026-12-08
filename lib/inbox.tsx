'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { bidOutcome, fetchMyBidList, fetchResultNotes, fetchRivalBoard, resultLine, type MyBidItem, type ResultNote } from './analysis';
import { fetchFirstRanks, type FirstRank } from './first-rank';
import { useJudged, useStore } from './store';
import { fire, getSupabase, supabaseEnabled } from './supabase';
import { fetchPrespecs, matchPrespecs, type Prespec } from './prespecs';
import { fetchQualifyBy } from './briefing';
import { calcHref, isCatalog } from './data';
import { fmtKorean } from './format';

/*
 * 알림함 (기획 16장 A1)
 *  해야 할 일 — 기한이 있고, 끝내야 사라짐: 1순위 서류 제출, 저장 공고 마감 임박
 *  소식       — 읽으면 끝: 결과 확정(낙찰·3위 안), 오늘 새 맞춤 공고
 * 알림 목록은 그때그때 만들고, 회원별 '읽음·제출했어요·체크한 서류'만 저장 (019 inbox_state, 없으면 이 기기)
 */

export type InboxKind = 'action' | 'news';
export type InboxIcon = 'trophy' | 'clock' | 'win' | 'result' | 'new' | 'org' | 'soon' | 'change' | 'report';

export interface InboxItem {
  key: string;
  kind: InboxKind;
  icon: InboxIcon;
  title: string;
  sub: string;
  href: string;
  /** 기한 (해야 할 일) */
  due: Date | null;
  /** 정렬용 시각 */
  at: Date;
  /** 바로 끝낼 수 있는 해야 할 일의 버튼 이름 (예: 확인했어요) */
  doneLabel?: string;
}

/** 저장한 기관 (021) — watch: 저장할 때 본 진행 중 계약 */
export interface SavedOrg { org: string; kind: string | null; watch: { id: string; title: string; end: string }[] }
const ORG_LOCAL = 'bc3:orgs';
/** 계약 종료나기 이만큼 전부터 알림 */
export const ORG_END_DAYS = 60;

export interface ItemState { read_at: string | null; done_at: string | null; checks: string[] }

const LOCAL = 'bc3:inbox';
const readLocal = (): Record<string, ItemState> => { try { return JSON.parse(localStorage.getItem(LOCAL) ?? '{}'); } catch { return {}; } };
const writeLocal = (v: Record<string, ItemState>) => { try { localStorage.setItem(LOCAL, JSON.stringify(v)); } catch { /* 저장소를 못 써도 동작 */ } };
const EMPTY: ItemState = { read_at: null, done_at: null, checks: [] };

const kstDay = (d = new Date()) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
/** 이번 주 월요일 (한국시간) */
const kstMonday = (d = new Date()) => { const k = new Date(d.getTime() + 9 * 3600e3); k.setUTCDate(k.getUTCDate() - ((k.getUTCDay() + 6) % 7)); return k.toISOString().slice(0, 10); };

interface InboxValue {
  items: InboxItem[];
  /** 끝나지 않은 해야 할 일 */
  actions: InboxItem[];
  news: InboxItem[];
  unread: number;
  firstRanks: FirstRank[];
  savedOrgs: SavedOrg[];
  isSavedOrg: (org: string) => boolean;
  /** 저장/해제. watch를 주면 저장(또는 갱신) */
  saveOrg: (o: SavedOrg) => void;
  unsaveOrg: (org: string) => void;
  state: (key: string) => ItemState;
  markRead: (keys: string[]) => void;
  setDone: (key: string, done: boolean) => void;
  toggleCheck: (key: string, check: string) => void;
  loading: boolean;
  /** 주간 리포트 (2026-11-27 아하 포인트 ④, 이메일은 도메인 생기면) — 최근 7일 */
  weekly: Weekly | null;
}

export interface Weekly {
  /** 이번 주 월요일 (한국시간 YYYY-MM-DD) */
  week: string;
  newMatched: number;
  topNew: { id: number; title: string; score: number | null; d: number }[];
  closingSaved: { id: number; title: string; d: number }[];
  results: { won: number; lost: number; below: number; pending: number };
  bestMiss: { id: number; title: string; line: string } | null;
  orgNew: number;
  orgEnd: { org: string; title: string; d: number }[];
  soon: number;
}

const InboxContext = createContext<InboxValue | null>(null);

export function InboxProvider({ children }: { children: ReactNode }) {
  const { account, profile, saved, savedChanges, notices, stats } = useStore();
  const judged = useJudged();
  const verified = !!account && !!profile.corpName;
  const [firstRanks, setFirstRanks] = useState<FirstRank[]>([]);
  const [bids, setBids] = useState<MyBidItem[]>([]);
  // 051: 최근 개찰 해설(1순위 차이·사정률·하한율)
  const [notes, setNotes] = useState<Map<number, ResultNote>>(new Map());
  const [st, setSt] = useState<Record<string, ItemState>>({});
  const [server, setServer] = useState(false);
  const [loading, setLoading] = useState(true);
  const [orgs, setOrgs] = useState<SavedOrg[]>([]);
  // 사전규격(사전규격, 022) — 화면이 먼저 뜨도록 조금 늦게 받음
  const [pre, setPre] = useState<Prespec[] | null>(null);
  useEffect(() => {
    if (!account || !profile.products?.length) { setPre(null); return; }
    const t = setTimeout(() => { fetchPrespecs().then(setPre).catch(() => setPre(null)); }, 2500);
    return () => clearTimeout(t);
  }, [account, profile.products]);
  const [orgServer, setOrgServer] = useState(false);
  // 081 관심 경쟁사 낙찰 — 관심 경쟁사가 있을 때만 경쟁사 보드를 받음 (없으면 호출하지 않음)
  const [favWins, setFavWins] = useState<{ bizno: number; name: string; org: string; last: string }[]>([]);
  useEffect(() => {
    if (!account || !supabaseEnabled) { setFavWins([]); return; }
    const t = setTimeout(async () => {
      try {
        const { count } = await getSupabase().from('fav_rivals').select('bizno', { count: 'exact', head: true });
        if (!count) { setFavWins([]); return; }
        const b = await fetchRivalBoard();
        const name = new Map((b?.favs ?? []).map((f) => [f.bizno, f.name]));
        setFavWins((b?.fav_wins ?? []).map((e) => ({ bizno: e.bizno, name: name.get(e.bizno) ?? '업체명 미상', org: e.org, last: e.last })));
      } catch { setFavWins([]); }
    }, 3000);
    return () => clearTimeout(t);
  }, [account]);
  // 저장 공고의 참가자격 등록 마감 — 입찰 마감 3일 안쪽 공고만 받음
  const [qual, setQual] = useState<Map<number, Date>>(new Map());
  const soonIds = useMemo(() => (notices ?? []).filter((n) => saved.includes(n.id) && n.d >= 0 && n.d <= 3).map((n) => n.id).sort((a, b) => a - b).join(','), [notices, saved]);
  useEffect(() => {
    if (!account || !soonIds || !supabaseEnabled) { setQual(new Map()); return; }
    fetchQualifyBy(soonIds.split(',').map(Number)).then(setQual).catch(() => setQual(new Map()));
  }, [account, soonIds]);

  // 저장한 기관 — 서버(021) 우선, 없으면 이 기기
  useEffect(() => {
    const local = () => { try { return JSON.parse(localStorage.getItem(ORG_LOCAL) ?? '[]') as SavedOrg[]; } catch { return []; } };
    if (!account || !supabaseEnabled) { setOrgServer(false); setOrgs(account ? local() : []); return; }
    getSupabase().from('saved_orgs').select('org,kind,watch').order('created_at', { ascending: false }).then(({ data, error }) => {
      if (error) { setOrgServer(false); setOrgs(local()); return; }
      setOrgServer(true);
      setOrgs((data ?? []).map((r) => ({ org: r.org, kind: r.kind, watch: Array.isArray(r.watch) ? r.watch : [] })));
    });
  }, [account]);

  const writeOrgs = useCallback((f: (cur: SavedOrg[]) => SavedOrg[]) => {
    setOrgs((cur) => {
      const next = f(cur);
      if (!orgServer) { try { localStorage.setItem(ORG_LOCAL, JSON.stringify(next)); } catch { /* 저장소를 못 써도 동작 */ } }
      return next;
    });
  }, [orgServer]);
  const saveOrg = useCallback((o: SavedOrg) => {
    // 이미 저장된 기관은 자리 유지(목록 갱신), 새 기관은 맨 앞
    writeOrgs((cur) => cur.some((x) => x.org === o.org) ? cur.map((x) => (x.org === o.org ? o : x)) : [o, ...cur]);
    if (orgServer && account) fire(getSupabase().from('saved_orgs').upsert({ user_id: account.id, org: o.org, kind: o.kind, watch: o.watch, updated_at: new Date().toISOString() }), '기관 저장');
  }, [writeOrgs, orgServer, account]);
  const unsaveOrg = useCallback((org: string) => {
    writeOrgs((cur) => cur.filter((x) => x.org !== org));
    if (orgServer && account) fire(getSupabase().from('saved_orgs').delete().eq('user_id', account.id).eq('org', org), '기관 저장 해제');
  }, [writeOrgs, orgServer, account]);

  // 회원 입찰 이력 → 1순위·결과
  useEffect(() => {
    if (!verified) { setFirstRanks([]); setBids([]); setNotes(new Map()); setLoading(false); return; }
    fetchResultNotes(14).then(setNotes).catch(() => setNotes(new Map()));
    setLoading(true);
    Promise.all([fetchFirstRanks().catch(() => []), fetchMyBidList().catch(() => null)])
      .then(([f, b]) => { setFirstRanks(f); setBids(b ?? []); })
      .finally(() => setLoading(false));
  }, [verified]);

  // 상태 불러오기 — 서버(019) 우선, 없으면 이 기기
  useEffect(() => {
    if (!account || !supabaseEnabled) { setServer(false); setSt(readLocal()); return; }
    getSupabase().from('inbox_state').select('item_key,read_at,done_at,checks').then(({ data, error }) => {
      if (error) { setServer(false); setSt(readLocal()); return; }
      setServer(true);
      setSt(Object.fromEntries((data ?? []).map((r) => [r.item_key, { read_at: r.read_at, done_at: r.done_at, checks: r.checks ?? [] }])));
    });
  }, [account]);

  const persist = useCallback((key: string, next: ItemState) => {
    setSt((cur) => {
      const all = { ...cur, [key]: next };
      if (!server) writeLocal(all);
      return all;
    });
    if (server && account) {
      fire(getSupabase().from('inbox_state').upsert({ user_id: account.id, item_key: key, ...next, updated_at: new Date().toISOString() }), '알림 상태');
    }
  }, [server, account]);

  const state = useCallback((key: string) => st[key] ?? EMPTY, [st]);

  // 주간 리포트 — 최근 7일 (알림함 '이번 주 리포트' + /inbox/weekly)
  const weekly = useMemo<Weekly | null>(() => {
    if (!account) return null;
    const now = Date.now(), wk = 7 * 86400e3;
    const matched = (judged ?? []).filter((j) => j.matched && !isCatalog(j.notice) && j.notice.d >= 0 && now - j.notice.postedAt.getTime() <= wk);
    const topNew = [...matched].sort((a, b) => (b.fit?.score ?? 0) - (a.fit?.score ?? 0)).slice(0, 3)
      .map((j) => ({ id: j.notice.id, title: j.notice.title, score: j.fit?.score ?? null, d: j.notice.d }));
    const closingSaved = (notices ?? []).filter((n) => saved.includes(n.id) && n.d >= 0 && n.d <= 7).sort((a, b) => a.d - b.d)
      .map((n) => ({ id: n.id, title: n.title, d: n.d }));
    const recent = bids.filter((b) => now - new Date(b.opened_at).getTime() <= wk);
    const res = { won: 0, lost: 0, below: 0, pending: 0 };
    let bestMiss: Weekly['bestMiss'] = null; let bestGap = Infinity;
    for (const b of recent) {
      const o = bidOutcome(b);
      if (o === 'won') res.won++; else if (o === 'below') res.below++; else if (o === 'lost') res.lost++; else res.pending++;
      const n = notes.get(b.id);
      if (o === 'lost' && n?.first_rate != null && n.rate != null && (b.rank ?? 0) > 1) {
        const g = Math.abs(Number(n.rate) - Number(n.first_rate));
        if (g < bestGap) { bestGap = g; bestMiss = { id: b.id, title: b.title, line: resultLine(o, b, n) ?? '' }; }
      }
    }
    const names = new Set(orgs.map((o) => o.org));
    const orgNew = names.size ? (notices ?? []).filter((n) => n.d >= 0 && now - n.postedAt.getTime() <= wk && [n.demandOrg, n.org].some((x) => x && names.has(x))).length : 0;
    const orgEnd = orgs.flatMap((o) => o.watch.map((w) => ({ org: o.org, title: w.title, d: Math.ceil((new Date(`${w.end}T23:59:59+09:00`).getTime() - now) / 86400e3) })))
      .filter((x) => x.d >= 0 && x.d <= ORG_END_DAYS).sort((a, b) => a.d - b.d);
    const soon = pre ? matchPrespecs(pre, profile, stats).filter((m) => m.p.receivedAt && now - m.p.receivedAt.getTime() <= wk && m.p.status !== 'noticed').length : 0;
    return { week: kstMonday(), newMatched: matched.length, topNew, closingSaved, results: res, bestMiss, orgNew, orgEnd, soon };
  }, [account, judged, notices, saved, bids, notes, orgs, pre, profile, stats]);

  const items = useMemo<InboxItem[]>(() => {
    const out: InboxItem[] = [];
    if (!account) return out; // 알림함은 회원 전용
    // 1) 1순위 서류 제출
    for (const f of firstRanks) {
      out.push({
        key: `first:${f.item.id}`, kind: 'action', icon: 'trophy',
        title: f.kind === 'qual' ? '적격심사 1순위 · 서류 제출' : f.kind === 'quote' ? '견적 1순위 · 계약 서류 확인' : '1순위입니다! 낙찰자 결정을 기다립니다',
        sub: f.item.title, href: `/analysis/${f.item.id}`, due: f.due, at: new Date(f.item.opened_at),
      });
    }
    // 2) 저장한 공고 마감 임박 (오늘·내일)
    for (const n of notices ?? []) {
      if (!saved.includes(n.id) || n.d < 0 || n.d > 1) continue;
      out.push({ key: `due:${n.id}`, kind: 'action', icon: 'clock', title: n.d === 0 ? '저장한 공고가 오늘 마감됩니다' : '저장한 공고가 내일 마감됩니다', sub: n.title, href: `/bids/${n.id}`, due: n.closesAt, at: n.closesAt });
    }
    // 2-0) 저장한 공고의 참가자격 등록 마감 (오늘·내일, 입찰 마감보다 1시간 넘게 먼저일 때) — 놓치면 투찰 자체가 안 됨
    for (const n of notices ?? []) {
      const q = qual.get(n.id);
      if (!q || !saved.includes(n.id) || q.getTime() < Date.now() || n.closesAt.getTime() - q.getTime() < 3600e3) continue;
      const day = Math.round((new Date(kstDay(q)).getTime() - new Date(kstDay()).getTime()) / 86400e3);
      if (day > 1) continue;
      const hm = new Date(q.getTime() + 9 * 3600e3).toISOString().slice(11, 16);
      out.push({ key: `qual:${n.id}`, kind: 'action', icon: 'clock', title: `참가자격 등록이 ${day === 0 ? '오늘' : '내일'} ${hm}에 마감됩니다`,
        sub: `${n.title} · 입찰 마감보다 먼저입니다. 이 품목·업종이 나라장터 업체정보에 등록돼 있는지 확인하세요`, href: `/bids/${n.id}`, due: q, at: q, doneLabel: '확인 완료' });
    }
    // 2-0-1) 저장한 공고의 기초금액이 공개됨 (최근 3일, 026) — 그때부터 투찰금액을 계산할 수 있음
    for (const n of notices ?? []) {
      const at = n.baseOpenAt;
      if (!at || !n.basePrice || !saved.includes(n.id) || n.d < 0 || at.getTime() > Date.now() || Date.now() - at.getTime() > 3 * 86400e3) continue;
      out.push({ key: `base:${n.id}`, kind: 'news', icon: 'new', title: '저장 공고 기초금액 공개',
        sub: `${n.title} · 기초금액 ${fmtKorean(n.basePrice)} — 이제 투찰금액을 계산할 수 있습니다`, href: calcHref(n), due: null, at });
    }
    // 2-1) 저장한 공고가 정정·취소됨 — 정정은 [확인했어요]로 끝내는 해야 할 일, 취소는 소식
    for (const c of savedChanges) {
      const at = new Date(c.at);
      if (c.cancelled) {
        out.push({ key: `chg:${c.from}`, kind: 'news', icon: 'change', title: '저장 공고 취소', sub: `${c.title} · 저장 목록에서 뺐습니다`, href: `/bids/${c.from}`, due: null, at });
        continue;
      }
      const n = notices?.find((x) => x.id === c.to);
      out.push({ key: `chg:${c.from}`, kind: 'action', icon: 'change', title: '저장 공고 정정',
        sub: `${c.diff.length ? c.diff.join(' · ') : '첨부·조건이 바뀌었을 수 있습니다. 공고문을 확인하세요'} · ${c.title}`,
        href: `/bids/${c.to}`, due: n && n.d >= 0 ? n.closesAt : null, at, doneLabel: '확인 완료' });
    }
    // 3) 결과 확정 — 최근 14일. 낙찰·순위·하한 미달 모두 (2026-11-18: 결과마다 '결과 차이'로 이어짐)
    const since = Date.now() - 14 * 86400e3;
    for (const b of bids) {
      if (new Date(b.opened_at).getTime() < since) continue;
      const o = bidOutcome(b);
      // 2026-11-24 ③: 결과마다 한 줄 해설(1순위와 차이·사정률·하한선까지)을 앞에, 공고명은 뒤에
      const line = resultLine(o, b, notes.get(b.id));
      const sub = line ? `${line} · ${b.title}` : b.title;
      if (o === 'won') out.push({ key: `result:${b.id}`, kind: 'news', icon: 'win', title: '개찰 결과 · 낙찰 🎉', sub, href: `/analysis/${b.id}`, due: null, at: new Date(b.opened_at) });
      else if (o === 'lost' || o === 'below') out.push({ key: `result:${b.id}`, kind: 'news', icon: 'result',
        title: o === 'below' ? '개찰 결과 · 하한 미달' : `개찰 결과${b.rank ? ` · ${b.rank}위` : ''}`,
        sub, href: `/analysis/${b.id}`, due: null, at: new Date(b.opened_at) });
    }
    // 4) 저장한 기관 — 진행 중 계약이 곧 끝남 (해야 할 일, [확인했어요]로 끝냄)
    const now = Date.now();
    for (const o of orgs) {
      for (const w of o.watch) {
        const end = new Date(`${w.end}T23:59:59+09:00`);
        const left = (end.getTime() - now) / 86400e3;
        if (left < 0 || left > ORG_END_DAYS) continue;
        out.push({ key: `orgend:${o.org}:${w.id}`, kind: 'action', icon: 'org', title: '저장한 기관의 계약이 곧 끝납니다', sub: `${o.org} · ${w.title}`,
          href: `/orgs?tab=sales&org=${encodeURIComponent(o.org)}`, due: end, at: new Date(end.getTime() - ORG_END_DAYS * 86400e3), doneLabel: '확인 완료' });
      }
    }
    // 5) 저장한 기관이 신규 공고를 냄 (최근 7일 게시, 마감 전)
    if (orgs.length) {
      const names = new Set(orgs.map((o) => o.org));
      for (const n of notices ?? []) {
        if (n.d < 0 || now - n.postedAt.getTime() > 7 * 86400e3) continue;
        const hit = [n.demandOrg, n.org].find((x) => x && names.has(x));
        if (!hit) continue;
        out.push({ key: `orgnew:${n.id}`, kind: 'news', icon: 'org', title: '저장 기관 신규 공고', sub: `${hit} · ${n.title}`, href: `/bids/${n.id}`, due: null, at: n.postedAt });
      }
    }
    // 6) 맞춤 사전규격 — 최근 24시간에 새로 공개된 사전규격 중 우리 일과 맞는 것
    if (pre) {
      const fresh = matchPrespecs(pre, profile, stats).filter((m) => m.p.receivedAt && now - m.p.receivedAt.getTime() <= 86400e3 && m.p.status !== 'noticed')
        .sort((a, b) => (b.p.budget ?? 0) - (a.p.budget ?? 0));
      if (fresh.length) {
        const top = fresh[0].p;
        out.push({ key: `soon:${kstDay()}`, kind: 'news', icon: 'soon', title: `맞춤 사전규격 ${fresh.length}건`,
          sub: `${top.title}${fresh.length > 1 ? ` 외 ${fresh.length - 1}건` : ''} · 공고 전에 규격서를 볼 수 있습니다`, href: '/bids?tab=soon', due: null, at: top.receivedAt! });
      }
    }
    // 9) 관심 경쟁사 낙찰 — 최근 7일 개찰
    for (const w of favWins) {
      const at = new Date(w.last);
      if (now - at.getTime() > 7 * 86400e3) continue;
      out.push({ key: `favwin:${w.bizno}:${w.org}:${w.last.slice(0, 10)}`, kind: 'news', icon: 'result', title: '관심 경쟁사 낙찰',
        sub: `${w.name} · ${w.org}`, href: `/analysis?tab=market&view=rivals&rival=${w.bizno}`, due: null, at });
    }
    // 8) 이번 주 리포트 — 주마다 하나 (월요일 09:00 기준 정렬)
    if (weekly) {
      const r = weekly.results;
      const bits = [`신규 맞춤 공고 ${weekly.newMatched}`, r.won + r.lost + r.below ? `개찰 ${r.won + r.lost + r.below} · 낙찰 ${r.won}` : null,
        weekly.orgEnd.length ? `계약 종료 기관 ${weekly.orgEnd.length}` : null, weekly.soon ? `사전규격 ${weekly.soon}` : null].filter(Boolean);
      out.push({ key: `weekly:${weekly.week}`, kind: 'news', icon: 'report', title: '이번 주 리포트', sub: bits.join(' · '),
        href: '/inbox/weekly', due: null, at: new Date(`${weekly.week}T09:00:00+09:00`) });
    }
    // 7) 오늘 새 맞춤 공고
    const fresh = (judged ?? []).filter((j) => j.matched && j.notice.isNew && !isCatalog(j.notice)).length;
    if (fresh > 0) out.push({ key: `new:${kstDay()}`, kind: 'news', icon: 'new', title: `오늘 신규 맞춤 공고 ${fresh}건`, sub: '적합도 높은 순', href: '/bids?sort=latest', due: null, at: new Date() });
    return out.sort((a, b) => b.at.getTime() - a.at.getTime());
  }, [account, firstRanks, notices, saved, savedChanges, qual, bids, notes, judged, orgs, pre, profile, stats, weekly, favWins]);

  const value = useMemo<InboxValue>(() => {
    const actions = items.filter((i) => i.kind === 'action' && !state(i.key).done_at)
      .sort((a, b) => (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity));
    const news = items.filter((i) => i.kind === 'news');
    const unread = [...actions, ...news].filter((i) => !state(i.key).read_at).length;
    return {
      items, actions, news, unread, firstRanks, state, loading, weekly,
      savedOrgs: orgs, isSavedOrg: (org) => orgs.some((o) => o.org === org), saveOrg, unsaveOrg,
      markRead: (keys) => keys.forEach((k) => { const s = state(k); if (!s.read_at) persist(k, { ...s, read_at: new Date().toISOString() }); }),
      setDone: (k, done) => { const s = state(k); persist(k, { ...s, read_at: s.read_at ?? new Date().toISOString(), done_at: done ? new Date().toISOString() : null }); },
      toggleCheck: (k, c) => { const s = state(k); const set = new Set(s.checks); if (set.has(c)) set.delete(c); else set.add(c); persist(k, { ...s, checks: [...set] }); },
    };
  }, [items, state, persist, firstRanks, loading, orgs, saveOrg, unsaveOrg, weekly]);

  return <InboxContext.Provider value={value}>{children}</InboxContext.Provider>;
}

export function useInbox(): InboxValue {
  const v = useContext(InboxContext);
  if (!v) throw new Error('InboxProvider가 필요합니다');
  return v;
}

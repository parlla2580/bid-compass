import type { Profile } from './data';
import { getSupabase } from './supabase';

/* =========================================================
 * 업종 그룹 지표 (088) — 같은 업종·지역 업체 묶음의 최근 12개월 활동
 *  그룹 = 공사·용역 요구 업종 / 물품 품명 8자리 + 지역(30건 미만이면 시도 → 전국으로 넓힘)
 * ========================================================= */

export type GroupScope = 'sgg' | 'sido' | 'all';

export interface GroupStats {
  type: string;
  gkey: string;
  name: string | null;
  scope: GroupScope;
  sgg: string | null;
  sido: string | null;
  opens: number;
  /** 공고 추정가격 합 */
  est: number;
  /** 공고당 참가 업체 (가운데 값) */
  part_med: number | null;
  firms: number;
  /** 연 10건 이상 투찰 업체 */
  active10: number;
  /** 낙찰 1건 이상 업체 */
  win_firms: number;
  months: { ym: string; n: number }[];
  top: { bizno: number; name: string | null; n: number; w: number }[];
  orgs: { org: string; n: number }[];
  /** 089: 그룹 개찰 중 50·80·90·100% 이상 투찰한 업체 수 */
  cover?: { c50: number; c80: number; c90: number; c100: number };
  /** 회사 확인 회원: 이 그룹에서 우리 투찰 건수 · 순위(1 = 가장 많음) */
  mine?: number;
  rank?: number;
}

export interface GroupPick {
  /** null = 업종 이름이 공사·용역 중 많은 쪽 */
  type: string | null;
  gkey: string;
  label: string;
  /** 우리 투찰 이력에서 온 그룹 */
  ours?: boolean;
}

/** 그룹 후보 — 우리 투찰 이력 상위 3개(회사 확인 회원) + 추천 설정 업종·품목 */
export function groupPicks(profile: Pick<Profile, 'industries' | 'products'>, ours: { type: string; gkey: string; name: string | null }[]): GroupPick[] {
  const out: GroupPick[] = [];
  const seen = new Set<string>();
  const add = (p: GroupPick) => { if (seen.has(p.gkey)) return; seen.add(p.gkey); out.push(p); };
  for (const o of ours) add({ type: o.type, gkey: o.gkey, label: o.name ?? (o.type === '물품' ? `품명 ${o.gkey}` : o.gkey), ours: true });
  for (const i of profile.industries ?? []) if (i.name) add({ type: null, gkey: i.name, label: i.name });
  for (const p of profile.products ?? []) if (p.code?.length >= 8) add({ type: '물품', gkey: p.code.slice(0, 8), label: p.name });
  return out.slice(0, 8);
}

let keys: Promise<{ type: string; gkey: string; name: string | null }[]> | null = null;
export function fetchMyGroupKeys() {
  keys ??= (async () => {
    const r = await getSupabase().rpc('my_group_keys');
    if (r.error || !Array.isArray(r.data)) { keys = null; return []; }
    return r.data;
  })();
  return keys;
}

const cache = new Map<string, Promise<GroupStats | 'pending' | null>>();
/** 그룹 지표. 088 실행 전·실패면 null, 계산이 오래 걸리면 'pending' (예약이 한 시간 안에 계산) */
export function fetchGroup(p: GroupPick, loc: string | null): Promise<GroupStats | 'pending' | null> {
  const k = `${p.type ?? ''}|${p.gkey}|${loc ?? ''}`;
  if (!cache.has(k)) {
    cache.set(k, (async () => {
      const r = await getSupabase().rpc('group_get', { p_type: p.type, p_gkey: p.gkey, p_loc: loc });
      if (r.error || !r.data) { cache.delete(k); return null; }
      if (r.data.pending) { cache.delete(k); return 'pending'; }
      return r.data as GroupStats;
    })());
  }
  return cache.get(k)!;
}

/** 소재지 → '시도 시군' (공고 지역 제한 표기와 맞춤 — 프로필엔 '경상남도 창원시 마산합포구 오동동'처럼 동까지 있을 수 있음) */
export function groupLoc(loc: string | null | undefined): string | null {
  const w = (loc ?? '').trim().split(/\s+/).filter(Boolean);
  return w.length ? w.slice(0, 2).join(' ') : null;
}

/** 범위 이름표 — 시군 + 시도 / 시도 / 전국 */
export function scopeLabel(g: Pick<GroupStats, 'scope' | 'sgg' | 'sido'>): string {
  if (g.scope === 'sgg' && g.sgg) return `${g.sgg.split(' ').slice(1).join(' ')} · ${g.sido}`;
  if (g.scope === 'sido' && g.sido) return g.sido;
  return '전국';
}

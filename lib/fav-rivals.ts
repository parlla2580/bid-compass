'use client';

import { useEffect, useState } from 'react';
import { getSupabase } from './supabase';

/*
 * 관심 경쟁사 (081, 2026-12-08) — 회원별 최대 10곳. 개찰 결과·경쟁사 상세의 ☆ 로 등록
 * 화면 여러 곳(순위표·상세 제목·경쟁사 목록)이 같은 목록을 보도록 모듈 하나에 둠
 */
export const FAV_MAX = 10;
let favs: Set<number> | null = null;
let loading: Promise<void> | null = null;
const subs = new Set<(s: Set<number>) => void>();
const emit = () => subs.forEach((f) => f(new Set(favs ?? [])));

function load() {
  if (!loading) {
    loading = (async () => {
      const { data, error } = await getSupabase().from('fav_rivals').select('bizno');
      if (error) return; // 081 실행 전·비회원이면 ☆ 를 숨김 (favs = null)
      favs = new Set((data ?? []).map((r: { bizno: number }) => Number(r.bizno)));
      emit();
    })();
  }
  return loading;
}

/** 등록·해제 후 경쟁사 화면이 다시 읽도록 */
export const favVersion = { n: 0 };

export async function setFavRival(bizno: number, on: boolean): Promise<'ok' | 'limit' | 'verify' | 'error'> {
  const r = await getSupabase().rpc('fav_rival_set', { p_bizno: bizno, p_on: on });
  if (r.error) return 'error';
  if (!r.data?.ok) return r.data?.reason === 'limit' ? 'limit' : r.data?.reason === 'verify' ? 'verify' : 'error';
  if (!favs) favs = new Set();
  if (on) favs.add(bizno); else favs.delete(bizno);
  favVersion.n++;
  emit();
  return 'ok';
}

export function useFavRivals(): Set<number> | null {
  const [s, setS] = useState<Set<number> | null>(favs ? new Set(favs) : null);
  useEffect(() => {
    subs.add(setS);
    load();
    return () => { subs.delete(setS); };
  }, []);
  return s;
}

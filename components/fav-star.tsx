'use client';

import { Star } from 'lucide-react';
import { useState } from 'react';
import { useToast } from './feedback';
import { FAV_MAX, setFavRival, useFavRivals } from '@/lib/fav-rivals';

/** 관심 경쟁사 ☆ (081) — 개찰 결과 순위표·경쟁사 상세 제목 옆 */
export function FavStar({ bizno, name, size = 'sm' }: { bizno: number; name?: string; size?: 'sm' | 'md' }) {
  const favs = useFavRivals();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!favs) return null;
  const on = favs.has(bizno);
  const click = async (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (busy) return;
    setBusy(true);
    const r = await setFavRival(bizno, !on);
    setBusy(false);
    if (r === 'ok') toast(on ? '관심 경쟁사에서 해제했습니다' : `관심 경쟁사로 등록했습니다${name ? ` · ${name}` : ''}`);
    else if (r === 'limit') toast(`관심 경쟁사는 ${FAV_MAX}곳까지 등록할 수 있습니다`);
    else if (r === 'verify') toast('회사 확인 후 등록할 수 있습니다');
    else toast('잠시 후 다시 시도해 주세요');
  };
  const box = size === 'md' ? 'h-10 w-10' : 'h-8 w-8';
  return (
    <button type="button" onClick={click} aria-pressed={on} aria-label={on ? '관심 경쟁사 해제' : '관심 경쟁사 등록'}
      className={`flex ${box} shrink-0 items-center justify-center rounded-full hover:bg-fill ${busy ? 'opacity-50' : ''}`}>
      <Star className={size === 'md' ? 'h-[22px] w-[22px]' : 'h-[18px] w-[18px]'} fill={on ? '#F5B301' : 'none'} stroke={on ? '#F5B301' : 'currentColor'} strokeWidth={on ? 1.5 : 1.8} color="#9AA0A6" />
    </button>
  );
}

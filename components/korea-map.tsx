'use client';

import { KR_SIDO, KR_ULLEUNG, KR_VIEW } from '@/lib/korea-map';

/**
 * 시도 단계 구분 지도 (2026-12-09 사용자 요청: 네모 타일 → 실제 한국 지도 모양)
 *  · 진하기 = 값 / 최댓값 · 작은 광역시·특별시는 원(누르기 쉬운 크기)으로 · 고른 시도는 검은 테두리 · 📍 우리 소재지
 *  · 울릉도·독도는 오른쪽 위 상자 (경북 값)
 */
const TONE: [string, string][] = [
  ['#F1F3F5', '#8B95A1'],  // 0
  ['#EEF3FE', '#1D4ED8'],  // ~10%
  ['#C9D7F9', '#1D4ED8'],  // ~33%
  ['#7FA2F2', '#FFFFFF'],  // ~66%
  ['#2563EB', '#FFFFFF'],  // 그 이상
];
const toneOf = (n: number, max: number) => { if (!n) return TONE[0]; const x = n / max; return x > 0.66 ? TONE[4] : x > 0.33 ? TONE[3] : x > 0.1 ? TONE[2] : TONE[1]; };

function Pin({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`} pointerEvents="none" aria-label="우리 소재지">
      <path d="M0,0 C-4.5,-5 -5.5,-7 -5.5,-9.5 A5.5,5.5 0 1 1 5.5,-9.5 C5.5,-7 4.5,-5 0,0 Z" fill="#F04452" stroke="#fff" strokeWidth="1.2" />
      <circle cx="0" cy="-9.5" r="2" fill="#fff" />
    </g>
  );
}

export function KoreaMap({ values, pick, home, onPick }: {
  values: Map<string, number>;
  pick: string | null;
  home: string | null;
  onPick: (sd: string) => void;
}) {
  const max = Math.max(1, ...values.values());
  const sel = KR_SIDO.find((s) => s.sd === pick);
  const gb = values.get('경북') ?? 0;
  const [uf] = toneOf(gb, max);
  const [bx, by, bw, bh] = KR_ULLEUNG.box;
  return (
    <svg viewBox={`0 0 ${KR_VIEW.w} ${KR_VIEW.h}`} className="mx-auto block w-full max-w-[300px] select-none" role="img" aria-label="시도별 상대 투찰 지도">
      {KR_SIDO.map((s) => (
        <path key={s.sd} d={s.d} fill={toneOf(values.get(s.sd) ?? 0, max)[0]} stroke="#fff" strokeWidth={0.8} strokeLinejoin="round"
          className="cursor-pointer" onClick={() => onPick(s.sd)}>
          <title>{`${s.sd} ${(values.get(s.sd) ?? 0).toLocaleString()}건`}</title>
        </path>
      ))}
      {sel && !sel.small && <path d={sel.d} fill="none" stroke="#191F28" strokeWidth={1.6} strokeLinejoin="round" pointerEvents="none" />}
      <g className="cursor-pointer" onClick={() => onPick('경북')}>
        <rect x={bx} y={by} width={bw} height={bh} rx={3} fill="#fff" stroke={pick === '경북' ? '#191F28' : '#E5E8EB'} />
        <path d={KR_ULLEUNG.d} fill={uf} />
        <circle cx={KR_ULLEUNG.dokdo[0]} cy={KR_ULLEUNG.dokdo[1]} r={1.4} fill={uf} />
      </g>
      {KR_SIDO.map((s) => {
        const n = values.get(s.sd) ?? 0;
        const [f, t] = toneOf(n, max);
        if (s.small) return (
          <g key={s.sd} className="cursor-pointer" onClick={() => onPick(s.sd)}>
            <circle cx={s.x} cy={s.y} r={10.5} fill={f} stroke={pick === s.sd ? '#191F28' : '#fff'} strokeWidth={pick === s.sd ? 1.8 : 1.2} />
            <text x={s.x} y={s.y + 3} textAnchor="middle" fontSize={8.5} fontWeight={600} fill={t}>{s.sd}</text>
          </g>
        );
        return (
          <g key={s.sd} pointerEvents="none">
            <text x={s.x} y={s.y - 1} textAnchor="middle" fontSize={12.5} fontWeight={600} fill={t}>{s.sd}</text>
            <text x={s.x} y={s.y + 11} textAnchor="middle" fontSize={10.5} fill={t} opacity={0.85} style={{ fontVariantNumeric: 'tabular-nums' }}>{n ? n.toLocaleString() : '·'}</text>
          </g>
        );
      })}
      {home && (() => { const h = KR_SIDO.find((s) => s.sd === home); return h ? <Pin x={h.small ? h.x + 8 : h.x + 19} y={h.small ? h.y - 6 : h.y - 3} /> : null; })()}
    </svg>
  );
}

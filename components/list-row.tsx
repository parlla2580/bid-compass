import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

/*
 * 공통 목록 줄 (2026-12-08 UI 개편 1단계)
 *  [앞(상태·아이콘)] [제목 / 배지 줄 / 보조 회색 글씨] [오른쪽 핵심 숫자 / 작은 보조] [>]
 *  화면마다 조금씩 달랐던 줄 모양을 하나로. 줄 사이 구분선은 부모가 divide-y 로
 */
export function ListRow({ href, onClick, lead, title, badges, sub, value, valueSub, chevron = !!(href || onClick), className = '' }: {
  href?: string; onClick?: () => void; lead?: ReactNode; title: ReactNode; badges?: ReactNode; sub?: ReactNode;
  value?: ReactNode; valueSub?: ReactNode; chevron?: boolean; className?: string;
}) {
  const body = (
    <>
      {lead && <span className="shrink-0">{lead}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-t6 font-semibold text-ink">{title}</span>
        {badges && <span className="mt-1 flex flex-wrap items-center gap-1">{badges}</span>}
        {sub && <span className="mt-0.5 block truncate text-t7 text-mute">{sub}</span>}
      </span>
      {(value != null || valueSub != null) && (
        <span className="shrink-0 text-right">
          {value != null && <span className="block text-t6 font-bold tabular-nums text-ink">{value}</span>}
          {valueSub != null && <span className="block text-cap tabular-nums text-mute">{valueSub}</span>}
        </span>
      )}
      {chevron && <ChevronRight className="h-4 w-4 shrink-0 text-mute" aria-hidden />}
    </>
  );
  const cls = `flex w-full items-center gap-3 py-3.5 text-left ${href || onClick ? 'transition active:bg-fill/60 hover:bg-fill/40' : ''} ${className}`;
  if (href) return <Link href={href} className={cls}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={cls}>{body}</button>;
  return <div className={cls}>{body}</div>;
}

/** 증감 — 색 글자 (오르면 ▲빨강, 내리면 ▼파랑, 0이면 회색). 회색 상자 배지 대신 (2026-12-08) */
export function Delta({ value, unit = '%', digits = unit === '%' ? 0 : 1, label, className = '' }: { value: number | null | undefined; unit?: string; digits?: number; label?: string; className?: string }) {
  if (value == null || !Number.isFinite(value)) return null;
  const f = 10 ** digits;
  const r = Math.round(value * f) / f;
  const tone = r > 0 ? 'text-up' : r < 0 ? 'text-down' : 'text-mute';
  const n = Math.abs(r).toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return (
    <span className={`inline-flex items-center gap-1 text-cap font-semibold tabular-nums ${className}`}>
      {label && <span className="font-medium text-mute">{label}</span>}
      <span className={tone}>{r > 0 ? '▲' : r < 0 ? '▼' : ''}{n}{unit}</span>
    </span>
  );
}

/** 상태 배지 — 색은 상태에만. neutral 은 회색 */
const TONE = {
  brand: 'bg-brand-soft text-brand',
  bad: 'bg-bad-soft text-bad',
  ok: 'bg-ok-soft text-ok',
  caution: 'bg-caution-soft text-caution',
  neutral: 'bg-fill text-sub',
} as const;
export function Badge({ tone = 'neutral', children, className = '' }: { tone?: keyof typeof TONE; children: ReactNode; className?: string }) {
  return <span className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-[3px] text-cap font-semibold leading-[14px] ${TONE[tone]} ${className}`}>{children}</span>;
}

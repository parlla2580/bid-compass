'use client';

import Link from 'next/link';
import type { Notice } from '@/lib/data';
import { fmtShort } from '@/lib/format';
import { dutyLabel } from '@/lib/judge';
import type { Judged } from '@/lib/store';
import { useSeen } from '@/lib/seen';
import { noticeAward, awardTone } from '@/lib/award';
import { STATUS_STYLE } from './ui';

/*
 * 공고 한 줄 (v3.1) — 세로로만 훑는 목록
 *  왼쪽: 맞춤 점수(맞춤 탭) 또는 판정 점(전체 탭)
 *  가운데: 신규 공고 점 · 제목 / 기관 · 유형(회색 글자)
 *  오른쪽: 금액 / 마감(3일 이내만 빨강)
 *  열어 본 공고는 제목이 회색, 파란 점은 지난 확인 이후 새로 들어온 공고(첫 방문이면 오늘 올라온 공고) — lib/seen
 */

const dday = (d: number) => (d < 0 ? '마감' : d === 0 ? '오늘' : d > 365 ? '장기 접수' : `D-${d}`);

export function NoticeRow({ item, lead = 'score', active, onSelect }: {
  item: Judged | { notice: Notice; judgment?: undefined; fit?: undefined };
  /** score: 맞춤 점수 / status: 판정 점 / none */
  lead?: 'score' | 'status' | 'none';
  active?: boolean;
  /** 데스크탑 미리보기 — 있으면 클릭 시 상세로 가지 않고 선택 */
  onSelect?: (n: Notice) => void;
}) {
  const n = item.notice;
  const { isSeen, isFresh, markSeen } = useSeen();
  const seen = isSeen(n.id);
  const fresh = !seen && (isFresh(n.id) ?? n.isNew);
  const award = noticeAward(n);
  const body = (
    <>
      {lead !== 'none' && (
        <span className="flex w-11 shrink-0 justify-center">
          {lead === 'score'
            ? <ScoreRing score={item.fit?.score ?? null} />
            : item.judgment && <span className={`mt-2 h-2 w-2 rounded-full ${STATUS_STYLE[item.judgment.status].dot}`} aria-label={item.judgment.status} />}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-1.5">
          {fresh && <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-label="신규 공고" />}
          <span className={`line-clamp-2 text-[15px] leading-snug lg:line-clamp-1 ${seen ? 'font-normal text-mute' : 'font-medium text-ink'}`}>
            {seen && <span className="sr-only">열어 본 공고, </span>}{n.title}
          </span>
        </span>
        <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[13px] text-mute">
          {award && <span className={`shrink-0 rounded px-1.5 py-px text-[12px] font-medium ${awardTone(award.kind)}`} title={award.desc}>{award.label}</span>}
          {n.duty && <span className="shrink-0 rounded bg-fill px-1.5 py-px text-[12px] font-medium text-sub" title={dutyLabel(n.duty)}>지역의무{n.duty.rate ? ` ${n.duty.rate}%` : ''}</span>}
          <span className="truncate">{n.demandOrg && n.demandOrg !== n.org ? n.demandOrg : n.org} · {n.type}</span>
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-[15px] font-semibold tabular-nums">{n.estPrice ? <><span className="mr-0.5 text-cap font-normal text-mute">추정</span>{fmtShort(n.estPrice)}</> : <span className="text-[13px] font-normal text-mute">미공개</span>}</span>
        <span className={`mt-1 block text-[13px] tabular-nums ${n.d >= 0 && n.d <= 3 ? 'font-semibold text-bad' : 'text-mute'}`}>{dday(n.d)}</span>
      </span>
    </>
  );
  const cls = `flex w-full items-start gap-3 px-4 py-3.5 text-left transition lg:px-5 ${active ? 'bg-brand-soft' : 'hover:bg-fill/70'}`;
  return onSelect
    ? <button type="button" onClick={() => { markSeen(n.id); onSelect(n); }} className={cls} aria-pressed={active}>{body}</button>
    : <Link href={`/bids/${n.id}`} onClick={() => markSeen(n.id)} className={cls}>{body}</Link>;
}

/** 한 장 안에 구분선으로 나눈 목록 */
export function RowList({ children }: { children: React.ReactNode }) {
  return <div className="divide-y divide-line overflow-hidden rounded-box bg-white">{children}</div>;
}

/** 적합도 색 — 80 이상 진한 파랑, 60~79 연한 파랑, 60 미만 회색 */
export const fitTone = (score: number | null) =>
  score === null ? { stroke: '#E8EAED', text: 'text-mute' }
    : score >= 80 ? { stroke: '#2563EB', text: 'text-brand' }
      : score >= 60 ? { stroke: '#93B4F5', text: 'text-brand/70' }
        : { stroke: '#C9CED6', text: 'text-mute' };

/** 적합도 — 원형 게이지 + % (2026-11-22 사용자 결정: 단계 배지 대신 숫자로 되돌림 · 색으로 높낮이) */
export function ScoreRing({ score }: { score: number | null }) {
  const r = 17, c = 2 * Math.PI * r;
  const tone = fitTone(score);
  return (
    <span className="relative flex h-10 w-10 items-center justify-center" title={score === null ? undefined : `적합도 ${score}%`} aria-label={score === null ? '적합도 없음' : `적합도 ${score}%`}>
      <svg viewBox="0 0 40 40" className="absolute inset-0 -rotate-90">
        <circle cx="20" cy="20" r={r} fill="none" stroke="#E8EAED" strokeWidth="3" />
        {score !== null && <circle cx="20" cy="20" r={r} fill="none" stroke={tone.stroke} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />}
      </svg>
      <span className={`text-[12px] font-bold tabular-nums ${tone.text}`}>{score ?? '–'}{score !== null && <span className="text-[9px]">%</span>}</span>
    </span>
  );
}

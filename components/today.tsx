'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { ICON } from '@/app/inbox/client';
import { useInbox, type InboxItem } from '@/lib/inbox';
import { useStore, type Judged } from '@/lib/store';
import { ListRow } from '@/components/list-row';

/*
 * 홈 「오늘」 (2026-12-08 UI 개편 2단계, 아하 포인트 '내 일을 알고 있다')
 *  알림함의 해야 할 일 + 안 읽은 소식(결과·기초금액·정정·저장 기관 공고)을 이름표 + 숫자 한 줄씩
 *  + 저장 공고 마감 D-2~3 (알림함은 오늘·내일만). 비면 카드 자체를 숨김 → 아래 적합 공고가 첫 화면
 */
const NEWS_KEYS = ['result:', 'base:', 'chg:', 'orgnew:'];
const dday = (due: Date) => {
  const d = Math.ceil((due.getTime() - Date.now()) / 86400e3);
  return d < 0 ? '기한 경과' : d === 0 ? '오늘' : `D-${d}`;
};
export function label(i: InboxItem): string {
  const k = i.key.split(':')[0];
  if (k === 'first') return i.title.includes('견적') ? '견적 1순위 · 서류 확인' : i.title.includes('적격') ? '1순위 · 적격심사 서류' : '1순위 · 결정 대기';
  if (k === 'due') return '입찰 마감';
  if (k === 'qual') return '참가자격 등록 마감';
  if (k === 'chg') return i.kind === 'action' ? '공고 정정' : '공고 취소';
  if (k === 'orgend') return '저장 기관 계약 종료';
  if (k === 'result') return '개찰 결과';
  if (k === 'base') return '기초금액 공개';
  if (k === 'orgnew') return '저장 기관 신규 공고';
  return i.title;
}
export function value(i: InboxItem) {
  if (i.due) {
    const d = Math.ceil((i.due.getTime() - Date.now()) / 86400e3);
    return <span className={d <= 1 ? 'text-bad' : ''}>{dday(i.due)}</span>;
  }
  if (i.key.startsWith('result:')) {
    const r = i.title.split('·')[1]?.replace('🎉', '').trim() ?? '';
    return <span className={r === '낙찰' ? 'text-brand' : r === '하한 미달' ? 'text-bad' : ''}>{r}</span>;
  }
  return null;
}
/** 개찰 결과 부제 = 공고명 ('1순위와 0.1%p · 공고명' 에서 뒤 조각) */
const titleOf = (i: InboxItem) => i.sub.split(' · ').slice(1).join(' · ') || i.sub;
/** 부제 — 긴 안내 문장은 빼고 앞 조각만 (예: 공고명 · 기관) */
const subOf = (i: InboxItem) => (i.key.startsWith('qual:') ? i.sub.split(' · ')[0] : i.sub);

export function TodayCard({ soon }: { soon: Judged[] }) {
  const { account } = useStore();
  const { actions, news, state } = useInbox();
  if (!account) return null;
  const acts = [...actions].sort((a, b) => (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity));
  const fresh = news.filter((n) => NEWS_KEYS.some((k) => n.key.startsWith(k)) && !state(n.key).read_at);
  const dueIds = new Set(acts.filter((a) => a.key.startsWith('due:')).map((a) => a.key.slice(4)));
  const later = soon.filter((j) => j.notice.d >= 2 && !dueIds.has(String(j.notice.id)));
  if (!acts.length && !fresh.length && !later.length) return null;

  // 개찰 결과가 2건 이상이면 한 줄로 묶음 (결과 소식이 할 일 자리를 다 차지하지 않게)
  const results = fresh.filter((n) => n.key.startsWith('result:'));
  const others = fresh.filter((n) => !n.key.startsWith('result:'));
  const outcome = (i: InboxItem) => i.title.split('·')[1]?.replace('🎉', '').trim() ?? '';
  const won = results.filter((r) => outcome(r) === '낙찰').length, below = results.filter((r) => outcome(r) === '하한 미달').length;
  const resultRows = results.length >= 2
    ? [{ key: 'results', href: '/inbox', icon: (won ? 'win' : 'result') as InboxItem['icon'], title: '개찰 결과',
        sub: [`낙찰 ${won}`, below ? `하한 미달 ${below}` : null, results.length - won - below ? `순위 ${results.length - won - below}` : null].filter(Boolean).join(' · '),
        value: <span className={won ? 'text-brand' : ''}>{results.length}<span className="font-medium text-mute">건</span></span> }]
    : results.map((i) => ({ key: i.key, href: i.href, icon: i.icon, title: label(i), sub: titleOf(i), value: value(i) }));
  const rows = [
    ...acts.map((i) => ({ key: i.key, href: i.href, icon: i.icon, title: label(i), sub: subOf(i), value: value(i) })),
    ...later.map((j) => ({ key: `soon:${j.notice.id}`, href: `/bids/${j.notice.id}`, icon: 'clock' as const, title: '입찰 마감', sub: j.notice.title, value: <>D-{j.notice.d}</> })),
    ...resultRows,
    ...others.map((i) => ({ key: i.key, href: i.href, icon: i.icon, title: label(i), sub: subOf(i), value: value(i) })),
  ].slice(0, 5);
  const count = acts.length + later.length + (results.length >= 2 ? 1 : results.length) + others.length;

  return (
    <section className="mt-5 rounded-box bg-white px-5 pb-2 pt-4 lg:px-6">
      <div className="flex items-baseline justify-between">
        <h2 className="text-t4 font-bold">오늘 <span className="tabular-nums text-brand">{count}</span><span className="ml-0.5 text-t6 font-medium text-mute">건</span></h2>
        <Link href="/inbox" className="flex items-center text-t7 font-semibold text-mute hover:text-sub">알림 전체<ChevronRight className="h-4 w-4" /></Link>
      </div>
      <div className="mt-1 divide-y divide-line">
        {rows.map((r) => {
          const { I, c } = ICON[r.icon];
          return (
            <ListRow key={r.key} href={r.href} title={r.title} sub={r.sub} value={r.value}
              lead={<span className={`flex h-9 w-9 items-center justify-center rounded-full ${c}`}><I className="h-[18px] w-[18px]" /></span>} />
          );
        })}
      </div>
    </section>
  );
}

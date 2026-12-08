'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { useStore } from '@/lib/store';
import { useInbox } from '@/lib/inbox';
import { recentOrgs } from '@/lib/analysis';
import { daysTo } from '@/lib/sales';
import { label, value } from '@/components/today';

/*
 * PC 오른쪽 '내 패널' (2026-12-08 UI 개편 3단계, 토스증권 PC의 오른쪽 사이드바 방식)
 *  넓은 화면(1280px+)에서만. 어느 화면에 있든 내 할 일 · 저장 공고(마감 순) · 저장 기관 · 최근 본 기관을 한 번에
 *  공고 목록(오른쪽에 공고 미리보기가 있음)·투찰 금액 계산(입력 화면 폭 필요)·로그인 전 화면에서는 숨김
 */
const HIDE = ['/bids', '/calculator', '/login', '/start'];
const orgHref = (o: string) => `/orgs?name=${encodeURIComponent(o)}`;

export function SidePanel() {
  const path = usePathname();
  const { account, loaded, saved, notices } = useStore();
  const { actions, savedOrgs } = useInbox();
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => { setRecent(recentOrgs()); }, [path]);
  const savedList = useMemo(() => (notices ?? []).filter((n) => saved.includes(n.id) && n.d >= 0).sort((a, b) => a.d - b.d), [notices, saved]);
  if (HIDE.some((h) => path.startsWith(h))) return null;

  return (
    <aside className="sticky top-0 hidden h-screen w-[300px] shrink-0 overflow-y-auto border-l border-line bg-white px-5 py-6 xl:block" aria-label="내 패널">
      {!loaded ? null : !account ? (
        <div className="rounded-2xl bg-fill p-4">
          <p className="text-t6 font-semibold">로그인</p>
          <p className="mt-0.5 text-t7 text-mute">저장 공고 · 저장 기관 · 할 일</p>
          <Link href="/login" className="mt-3 flex h-10 items-center justify-center rounded-btn bg-ink text-t7 font-semibold text-white hover:bg-ink/90">로그인</Link>
        </div>
      ) : (
        <div className="space-y-7">
          {/* 홈에는 「오늘」 카드가 있어 할 일은 빼고 */}
          {path !== '/' && actions.length > 0 && (
            <Group title="할 일" n={actions.length} more="/inbox">
              {[...actions].sort((a, b) => (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity)).slice(0, 4).map((i) => (
                <Row key={i.key} href={i.href} title={label(i)} sub={i.sub.split(' · ')[0]} value={value(i)} />
              ))}
            </Group>
          )}
          <Group title="저장 공고" n={savedList.length} more="/bids?tab=saved" empty="공고 화면에서 저장">
            {savedList.slice(0, 5).map((n) => (
              <Row key={n.id} href={`/bids/${n.id}`} title={n.title} sub={n.demandOrg ?? n.org}
                value={<span className={n.d <= 3 ? 'text-bad' : ''}>{n.d === 0 ? '오늘' : `D-${n.d}`}</span>} />
            ))}
          </Group>
          <Group title="저장 기관" n={savedOrgs.length} more="/orgs?tab=saved" empty="기관 화면에서 저장">
            {savedOrgs.slice(0, 5).map((o) => {
              const next = o.watch.map((w) => w.end).filter((e) => daysTo(e) >= 0).sort()[0];
              return <Row key={o.org} href={orgHref(o.org)} title={o.org} sub={o.kind ?? undefined} value={next ? <span className="text-warn">D-{daysTo(next)}</span> : null} />;
            })}
          </Group>
          {recent.length > 0 && (
            <Group title="최근 본 기관">
              {recent.slice(0, 5).map((o) => <Row key={o} href={orgHref(o)} title={o} />)}
            </Group>
          )}
        </div>
      )}
    </aside>
  );
}

function Group({ title, n, more, empty, children }: { title: string; n?: number; more?: string; empty?: string; children: ReactNode }) {
  const has = Array.isArray(children) ? children.length > 0 : !!children;
  return (
    <section>
      <div className="mb-1 flex items-center justify-between">
        <h2 className="text-t7 font-bold text-sub">{title}{n != null && <span className="ml-1 tabular-nums text-mute">{n}</span>}</h2>
        {more && <Link href={more} className="flex items-center text-cap font-semibold text-mute hover:text-sub">전체<ChevronRight className="h-3.5 w-3.5" /></Link>}
      </div>
      {has ? <div className="divide-y divide-line">{children}</div> : empty && <p className="py-2 text-cap text-mute">{empty}</p>}
    </section>
  );
}

function Row({ href, title, sub, value }: { href: string; title: string; sub?: string; value?: ReactNode }) {
  return (
    <Link href={href} className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-2.5 hover:bg-fill/70">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-t7 font-medium text-ink">{title}</span>
        {sub && <span className="block truncate text-cap text-mute">{sub}</span>}
      </span>
      {value != null && <span className="shrink-0 text-t7 font-semibold tabular-nums">{value}</span>}
    </Link>
  );
}

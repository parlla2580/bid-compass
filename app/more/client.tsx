'use client';

import Link from 'next/link';
import { Bell, Bookmark, Building2, Calculator, ChevronRight, ClipboardCheck, FileText, Scale, Settings2, ShieldCheck, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { useStore } from '@/lib/store';
import { useInbox } from '@/lib/inbox';
import { ListRow } from '@/components/list-row';

/*
 * 전체 (2026-12-08 하단 메뉴 개편) — 하단 메뉴에 없는 기능 모음
 *  투찰 도구 · 영업(기관 찾기·저장) · 내 정보(알림·추천 설정·마이페이지) · 약관
 */
export default function MoreView() {
  const { account, profile, loaded } = useStore();
  const { unread } = useInbox();
  const corp = account && profile.corpName ? profile.corpName : null;
  return (
    <main className="space-y-3 px-5 pb-28 pt-2 lg:px-0 lg:pb-0">
      <Link href={account ? '/mypage' : '/login'} className="flex items-center gap-3 rounded-box bg-white px-5 py-4 active:bg-white/70">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand"><UserRound className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-t5 font-bold">{!loaded ? ' ' : corp ?? (account ? '회사 확인 필요' : '로그인')}</span>
          <span className="block text-t7 text-mute">{account ? '마이페이지' : '저장 공고·입찰 분석 이어 보기'}</span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-mute" />
      </Link>

      <Group title="투찰 도구">
        <Item href="/calculator" Icon={Calculator} label="투찰 금액 계산" />
        <Item href="/calculator?tab=score" Icon={ClipboardCheck} label="적격심사 점수" />
      </Group>

      <Group title="영업">
        <Item href="/orgs?tab=find" Icon={Building2} label="기관 찾기" />
        <Item href="/orgs?tab=saved" Icon={Bookmark} label="저장 기관" />
        <Item href="/bids?tab=saved" Icon={FileText} label="저장 공고" />
      </Group>

      <Group title="내 정보">
        <Item href="/inbox" Icon={Bell} label="알림" value={unread > 0 ? <span className="rounded-full bg-bad px-1.5 text-cap font-bold leading-[18px] text-white">{unread > 99 ? '99+' : unread}</span> : null} />
        <Item href="/mypage?edit=prefs" Icon={Settings2} label="추천 설정" />
        <Item href="/mypage" Icon={UserRound} label="마이페이지" />
      </Group>

      <Group title="약관">
        <Item href="/terms" Icon={Scale} label="이용약관" />
        <Item href="/privacy" Icon={ShieldCheck} label="개인정보 처리방침" />
      </Group>
    </main>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-box bg-white py-2">
      <h2 className="px-5 pb-1 pt-3 text-t7 font-semibold text-mute">{title}</h2>
      <div>{children}</div>
    </section>
  );
}

function Item({ href, Icon, label, value }: { href: string; Icon: typeof Bell; label: string; value?: ReactNode }) {
  return (
    <ListRow href={href} className="px-5"
      lead={<span className="flex h-9 w-9 items-center justify-center rounded-xl bg-fill text-sub"><Icon className="h-[18px] w-[18px]" /></span>}
      title={label} value={value} />
  );
}

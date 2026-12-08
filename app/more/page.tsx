import type { Metadata } from 'next';
import { Header, PageTitle, Shell } from '@/components/layout';
import MoreView from './client';

export const metadata: Metadata = { title: '전체' };

export default function MorePage() {
  return (
    <Shell>
      <Header />
      <PageTitle title="전체" />
      <MoreView />
    </Shell>
  );
}

'use client';

import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from 'react';

/*
 * 외부 페이지(나라장터 등)는 팝업 창으로 (2026-11-29 사용자: 새 탭으로 넘어가 은근 불편)
 *  · 나라장터는 화면 안 삽입(iframe)을 막아 팝업이 최선
 *  · 모바일 브라우저는 팝업 크기 옵션을 무시하고 새 탭으로 여는 게 기본 동작 · 팝업 차단 시에도 새 탭(href)
 *  · 첨부파일 내려받기 링크에는 쓰지 않음 (빈 팝업 창이 남음)
 */
export function openPopup(e: MouseEvent, url: string, name = 'external') {
  const w = Math.min(1280, window.screen.availWidth - 80), h = Math.min(960, window.screen.availHeight - 80);
  const left = Math.round((window.screen.availWidth - w) / 2), top = Math.round((window.screen.availHeight - h) / 2);
  const pop = window.open(url, name, `popup=yes,width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`);
  if (pop) { e.preventDefault(); pop.focus(); }
}

export function ExtLink({ href, name, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; name?: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" {...rest} onClick={(e) => { rest.onClick?.(e); if (!e.defaultPrevented) openPopup(e, href, name); }}>
      {children}
    </a>
  );
}

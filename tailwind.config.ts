import type { Config } from 'tailwindcss';

// 디자인 시스템 토큰 — prototype/assets/tw-config.js와 동일
const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: '#2563EB',
        accent: '#F59E0B',
        // v3 디자인 기준 — 포인트 1색 + 회색 위계
        canvas: '#F4F5F7', // 바탕
        ink: '#191C21',    // 본문·제목
        sub: '#4B5360',    // 보조 글자
        mute: '#8A929E',   // 흐린 글자·라벨
        line: '#E8EAED',   // 구분선
        fill: '#F1F3F5',   // 옅은 채움 (입력칸·보조 버튼)
        brand: { DEFAULT: '#2563EB', soft: '#EEF3FE', tint: '#C9D7F9', strong: '#1D4ED8' },
        // 상태 색 — 색은 상태에만 쓴다 (2026-12-08 UI 개편 1단계: 화면 곳곳의 #색상값을 의미 이름으로)
        ok: { DEFAULT: '#12A150', soft: '#E7F6EC' },
        warn: '#E08A00',
        bad: { DEFAULT: '#E5484D', soft: '#FDECEC' },
        caution: { DEFAULT: '#B45309', soft: '#FFF4E5', strong: '#92400E' }, // 회사 확인 필요 등 안내
        dim: '#C9CED6', // 막대 차트의 '해당 없음'·하한 미달 회색
        // 증감 — 오르면 빨강, 내리면 파랑 (국내 금융 관례)
        up: '#E5484D',
        down: '#2563EB',
      },
      /*
       * 글자 단계 (2026-12-08) — 새 화면은 이 이름만 쓴다. 가장 작은 글자는 cap(12px)
       *  t1 30 큰 숫자 · t2 26 화면 핵심 숫자 · t3 22 페이지 제목(모바일) · t4 20 섹션 제목
       *  t5 17 카드 제목·강조 본문 · t6 15 본문 · t7 13 보조 · cap 12 캡션·배지
       */
      fontSize: {
        t1: ['30px', { lineHeight: '1.3' }],
        t2: ['26px', { lineHeight: '1.3' }],
        t3: ['22px', { lineHeight: '1.35' }],
        t4: ['20px', { lineHeight: '1.4' }],
        t5: ['17px', { lineHeight: '1.45' }],
        t6: ['15px', { lineHeight: '1.5' }],
        t7: ['13px', { lineHeight: '1.5' }],
        cap: ['12px', { lineHeight: '1.45' }],
      },
      fontFamily: {
        sans: ['"Pretendard Variable"', 'Pretendard', '-apple-system', 'BlinkMacSystemFont', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        card: '20px',
        btn: '12px',
        box: '20px',  // v3 카드
        cta: '14px',  // v3 버튼
      },
    },
  },
  plugins: [],
};

export default config;

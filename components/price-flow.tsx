/*
 * 금액 흐름 — 기초금액 → 예정가격 → 투찰금액 → 낙찰금액 (2026-11-29 PPT 피드백 6)
 *  · ⓘ 안에 넣는 작은 그림. 지금 보고 있는 금액(now)을 굵게, 낙찰금액은 늘 브랜드색 테두리
 *  · 빨강은 '하한 미달' 같은 나쁜 신호에 쓰므로 낙찰금액 강조에 쓰지 않음
 *  · 근거: 원본 공고 필드 totPrdprcNum(예비가격 15개) · drwtPrdprcNum(추첨 4개) · prearngPrceDcsnMthdNm(복수예가)
 */
export type FlowStep = '기초금액' | '예정가격' | '투찰금액' | '낙찰금액';

const STEPS: { k: FlowStep; d: string }[] = [
  { k: '기초금액', d: '발주기관 공개' },
  { k: '예정가격', d: '개찰 때 추첨' },
  { k: '투찰금액', d: '업체가 제출' },
  { k: '낙찰금액', d: '하한선 이상 최저' },
];

export function PriceFlow({ now }: { now?: FlowStep }) {
  // 툴팁 폭(약 256px)에 맞춰 세로 4단
  return (
    <span className="mt-2 block space-y-0.5">
      {STEPS.map((s, i) => (
        <span key={s.k} className="block">
          <span className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 ${s.k === '낙찰금액' ? 'bg-brand/30 ring-1 ring-brand' : 'bg-white/10'}`}>
            <span className={now === s.k ? 'font-bold text-white' : 'text-white/85'}>{i + 1}. {s.k}</span>
            <span className="text-[11px] text-white/60">{s.d}</span>
          </span>
        </span>
      ))}
      <span className="block pt-1 text-[11px] leading-snug text-white/70">예정가격은 개찰 때 정해져요. 투찰금액은 예정가격을 모르는 상태에서 써요.</span>
    </span>
  );
}

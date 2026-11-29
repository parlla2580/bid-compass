/*
 * 금액 흐름 — 기초금액 → 예정가격 → 투찰금액 → 낙찰금액 (2026-11-29 PPT 피드백 6)
 *  · 네 용어(기초금액·예정가격·투찰금액·낙찰금액)의 모든 툴팁에 같은 그림 — 의미가 다른 툴팁(추정가격·낙찰하한율·사정률 등)에는 넣지 않음
 *  · 지금 보고 있는 용어(now)만 굵게 + 브랜드색 테두리 (2026-11-29 사용자 피드백: 강조는 해당 항목에)
 *  · 빨강은 '하한 미달' 같은 나쁜 신호에 쓰므로 쓰지 않음
 *  · 근거: 원본 공고 필드 totPrdprcNum(예비가격 15개) · drwtPrdprcNum(추첨 4개) · prearngPrceDcsnMthdNm(복수예가)
 */
export type FlowStep = '기초금액' | '사정률' | '예정가격' | '투찰금액' | '낙찰금액';
/** 흐름 그림을 넣는 용어 — 사정률은 1→2 사이 연결로 (2026-11-29 사용자: 사정률도 포함) */
export const FLOW_STEPS: readonly string[] = ['기초금액', '사정률', '예정가격', '투찰금액', '낙찰금액'];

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
          {/* 기초금액 → 예정가격 사이: 사정률 (예정가격 ÷ 기초금액) */}
          {s.k === '예정가격' && (
            <span className={`mb-0.5 ml-3 flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] ${now === '사정률' ? 'bg-brand/40 font-semibold text-white ring-1 ring-brand' : 'text-white/60'}`}>
              ↓ 사정률<span className={now === '사정률' ? 'text-white' : 'text-white/45'}>예정가격 ÷ 기초금액</span>
            </span>
          )}
          <span className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 ${now === s.k ? 'bg-brand/40 ring-1 ring-brand' : 'bg-white/10'}`}>
            <span className={now === s.k ? 'font-bold text-white' : 'text-white/70'}>{i + 1}. {s.k}</span>
            <span className={`text-[11px] ${now === s.k ? 'font-semibold text-white' : 'text-white/50'}`}>{s.d}</span>
          </span>
        </span>
      ))}
      <span className="block pt-1 text-[11px] leading-snug text-white/70">예정가격은 개찰 때 정해져요. 투찰금액은 예정가격을 모르는 상태에서 써요.</span>
    </span>
  );
}

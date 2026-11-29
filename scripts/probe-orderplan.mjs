// 발주계획현황서비스(조달청) 시험 호출 — 작업 이름·응답 항목 확인용 (2026-11-29). 인증키 값은 출력하지 않음
//  담당자 이름·전화·이메일처럼 보이는 항목은 값을 가림
const KEY = process.env.NARA_API_KEY;
const BASE = 'https://apis.data.go.kr/1230000/ao/OrderPlanSttusService';
const OPS = ['getOrderPlanSttusListThng', 'getOrderPlanSttusListCnstwk', 'getOrderPlanSttusListServc',
  'getOrderPlanSttusListThngPPSSrch', 'getOrderPlanSttusListCnstwkPPSSrch', 'getOrderPlanSttusListServcPPSSrch'];
const HIDE = /tel|email|ofcl|nm$|faxno/i;
const now = new Date(); const ym = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
const dt = (d) => `${ym(d)}${String(d.getDate()).padStart(2, '0')}`;
const from = new Date(now.getTime() - 7 * 86400e3);
const d1 = new Date(now.getTime() - 1 * 86400e3);
const nm = ym(new Date(now.getFullYear(), now.getMonth() + 1, 1));
const VARIANTS = [
  // 1~3 (목록): 조회구분 + 발주년월 + 게시일시 모두
  { inqryDiv: '1', orderBgnYm: ym(now), orderEndYm: ym(now), inqryBgnDt: `${dt(d1)}0000`, inqryEndDt: `${dt(now)}2359` },
  { inqryDiv: '2', orderBgnYm: ym(now), orderEndYm: ym(now), inqryBgnDt: `${dt(d1)}0000`, inqryEndDt: `${dt(now)}2359` },
  { inqryDiv: '1', orderBgnYm: nm, orderEndYm: nm },
  { inqryDiv: '2', orderBgnYm: nm, orderEndYm: nm },
  // 5~7 (나라장터 검색): 범위 좁게
  { orderBgnYm: ym(now), orderEndYm: ym(now), inqryBgnDt: `${dt(d1)}0000`, inqryEndDt: `${dt(now)}2359` },
  { orderBgnYm: nm, orderEndYm: nm, inqryBgnDt: `${dt(now)}0000`, inqryEndDt: `${dt(now)}2359` },
];
for (const op of OPS.filter((o) => /Thng/.test(o))) {
  for (const extra of VARIANTS) {
    if (op.endsWith('PPSSrch') !== !('inqryDiv' in extra)) continue;
    const qs = new URLSearchParams({ serviceKey: KEY, pageNo: '1', numOfRows: '3', type: 'json', ...extra });
    try {
      const res = await fetch(`${BASE}/${op}?${qs}`);
      const text = await res.text();
      let j = null; try { j = JSON.parse(text); } catch { }
      const body = j?.response?.body;
      const head = j?.response?.header ?? j?.['nkoneps.com.response.ResponseError']?.header;
      console.log(`\n== ${op} ${JSON.stringify(Object.fromEntries(Object.entries(extra)))} → HTTP ${res.status} · ${head?.resultCode ?? ''} ${head?.resultMsg ?? text.slice(0, 120).replace(/\s+/g, ' ')} · total ${body?.totalCount ?? '-'}`);
      const items = body?.items; const first = Array.isArray(items) ? items[0] : items?.item?.[0] ?? items?.item;
      if (first) for (const [k, v] of Object.entries(first)) console.log(`   ${k} = ${HIDE.test(k) && !/insttnm|bizNm|prdctClsfcNoNm|dtilPrdctClsfcNoNm|orderInsttNm|jrsdctnDivNm|cntrctMthdNm|cnsttyDivNm|bsnsTyNm/i.test(k) ? '(가림)' : String(v).slice(0, 80)}`);
    } catch (e) { console.log(`== ${op} 실패 ${e.message}`); }
  }
}

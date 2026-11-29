// 발주계획 시험 2 — 조회 범위 한도·건수 (값은 건수·결과 코드만 출력)
const KEY = process.env.NARA_API_KEY;
const BASE = 'https://apis.data.go.kr/1230000/ao/OrderPlanSttusService';
const T = [
  ['Thng', '202601', '202612', '202611280000', '202611292359'],
  ['Thng', '202611', '202611', '202611010000', '202611292359'],
  ['Thng', '202611', '202611', '202611220000', '202611292359'],
  ['Thng', '202601', '202612', '202611220000', '202611292359'],
  ['Thng', '202701', '202712', '202611010000', '202611292359'],
  ['Thng', '202601', '202612', '202601010000', '202601312359'],
  ['Servc', '202601', '202612', '202611280000', '202611292359'],
  ['Cnstwk', '202601', '202612', '202611280000', '202611292359'],
];
for (const [k, a, b, c, d] of T) {
  const qs = new URLSearchParams({ serviceKey: KEY, pageNo: '1', numOfRows: '1', type: 'json', inqryDiv: '1', orderBgnYm: a, orderEndYm: b, inqryBgnDt: c, inqryEndDt: d });
  const j = await (await fetch(`${BASE}/getOrderPlanSttusList${k}?${qs}`)).json().catch(() => null);
  const h = j?.response?.header ?? j?.['nkoneps.com.response.ResponseError']?.header;
  console.log(`${k} 발주 ${a}~${b} · 게시 ${c.slice(0, 8)}~${d.slice(0, 8)} → ${h?.resultCode} ${h?.resultMsg} · total ${j?.response?.body?.totalCount ?? '-'}`);
}

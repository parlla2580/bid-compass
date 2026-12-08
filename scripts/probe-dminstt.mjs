// 수요기관 주소 시험 (2026-12-08) — 나라장터 사용자정보 서비스(UsrInfoService02, 이미 운영 승인)에서
// 수요기관 정보(주소)를 받을 수 있는지 작업 이름·항목만 확인. 인증키는 출력하지 않고, 전화·이메일·담당자 값도 출력하지 않음
const KEY = process.env.NARA_API_KEY;
const BASE = 'https://apis.data.go.kr/1230000/ao/UsrInfoService02';
// 작업 이름 후보 (공식 명세를 확인하지 못해 여러 개를 시험) · 시험 기관 = 한국과학기술정보연구원(Z004831), 조달청(1230000)
const OPS = ['getDminsttInfo02', 'getDminsttInfo', 'getDmndInsttInfo02', 'getDminsttList02', 'getDminsttInfoList02', 'getPrcrmntDminsttInfo02'];
const PARAMS = [
  { inqryDiv: '2', dminsttCd: 'Z004831' },
  { inqryDiv: '3', dminsttNm: '한국과학기술정보연구원' },
  { inqryDiv: '1', inqryBgnDt: '202611010000', inqryEndDt: '202611302359' },
];
// 기관 이름·코드·주소·지역 항목만 값을 보이고, 나머지는 항목 이름만
const hide = (k) => !/dminstt(Nm|Cd)|adrs|addr|rgn|zip|sido|sgg|insttTy|Clsfc/i.test(k);
for (const op of OPS) {
  for (const p of PARAMS) {
    const qs = new URLSearchParams({ serviceKey: KEY, pageNo: '1', numOfRows: '2', type: 'json', ...p });
    const res = await fetch(`${BASE}/${op}?${qs}`).catch(() => null);
    const text = res ? await res.text() : '';
    let j = null; try { j = JSON.parse(text); } catch { /* XML 오류 */ }
    const h = j?.response?.header;
    const items = j?.response?.body?.items;
    const first = Array.isArray(items) ? items[0] : items?.item ? [].concat(items.item)[0] : null;
    const shown = first ? Object.fromEntries(Object.entries(first).map(([k, v]) => [k, hide(k) ? '(생략)' : v])) : null;
    console.log(`${op} ${JSON.stringify(p)} → HTTP ${res?.status} ${h?.resultCode ?? ''} ${h?.resultMsg ?? text.replace(/\s+/g, ' ').slice(0, 80)} · total ${j?.response?.body?.totalCount ?? '-'}`);
    if (shown) console.log('  항목:', JSON.stringify(shown));
  }
}

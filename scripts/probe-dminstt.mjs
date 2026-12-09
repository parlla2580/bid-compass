// 수요기관 주소 시험 (2026-12-09, 2차) — 나라장터 사용자정보 서비스(UsrInfoService02)의 getDminsttInfo02
// 1차 결과: inqryDiv=1(기간) 정상 · 주소 항목 rgnCd·rgnNm·adrs 있음 · inqryDiv=2·3 은 오류 08
// 2차 확인: ① 넓은 기간으로 전체 건수(한 번에 다 받을 수 있는지) ② 한 번에 받을 수 있는 줄 수 ③ 코드·이름 조회 변수
// 인증키는 출력하지 않고, 전화·팩스·사업자번호 등은 출력하지 않음 (기관 이름·코드·지역만)
const KEY = process.env.NARA_API_KEY;
const URL0 = 'https://apis.data.go.kr/1230000/ao/UsrInfoService02/getDminsttInfo02';
const pick = (it) => it && { cd: it.dminsttCd, nm: it.dminsttNm, rgnCd: it.rgnCd, rgnNm: it.rgnNm, adrs: it.adrs, chg: it.chgDt, rgst: it.rgstDt, del: it.dltYn };

async function call(p, rows = '2') {
  const qs = new URLSearchParams({ serviceKey: KEY, pageNo: '1', numOfRows: rows, type: 'json', ...p });
  const res = await fetch(`${URL0}?${qs}`).catch(() => null);
  const text = res ? await res.text() : '';
  let j = null; try { j = JSON.parse(text); } catch { /* XML */ }
  const h = j?.response?.header;
  const body = j?.response?.body;
  const items = Array.isArray(body?.items) ? body.items : body?.items?.item ? [].concat(body.items.item) : [];
  const err = j?.['nkoneps.com.response.ResponseError']?.header;
  console.log(`${JSON.stringify(p)} rows=${rows} → HTTP ${res?.status} ${h?.resultCode ?? err?.resultCode ?? ''} ${h?.resultMsg ?? err?.resultMsg ?? text.replace(/\s+/g, ' ').slice(0, 160)} · total ${body?.totalCount ?? '-'} · got ${items.length}`);
  return items;
}

// ① 기간을 넓혀 전체 건수
for (const [b, e] of [['200001010000', '202612092359'], ['201001010000', '202612092359'], ['202501010000', '202612092359']]) {
  const it = await call({ inqryDiv: '1', inqryBgnDt: b, inqryEndDt: e });
  if (it[0]) console.log('   첫 줄', JSON.stringify(pick(it[0])));
}
// ② 한 번에 받을 수 있는 줄 수
await call({ inqryDiv: '1', inqryBgnDt: '202501010000', inqryEndDt: '202612092359' }, '999');
// ③ 코드·이름 조회 변수 후보 (한국과학기술정보연구원 Z004831)
for (const p of [
  { inqryDiv: '2', dminsttCd: 'Z004831', inqryBgnDt: '200001010000', inqryEndDt: '202612092359' },
  { inqryDiv: '2', dminsttCd: 'Z004831' },
  { inqryDiv: '3', dminsttNm: '한국과학기술정보연구원', inqryBgnDt: '200001010000', inqryEndDt: '202612092359' },
  { inqryDiv: '1', dminsttCd: 'Z004831', inqryBgnDt: '200001010000', inqryEndDt: '202612092359' },
  { inqryDiv: '1', dminsttNm: '한국과학기술정보연구원', inqryBgnDt: '200001010000', inqryEndDt: '202612092359' },
]) {
  const it = await call(p, '5');
  for (const x of it.slice(0, 3)) console.log('   ', JSON.stringify(pick(x)));
}

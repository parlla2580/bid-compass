'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Sheet } from './feedback';
import { BTN_PRIMARY, INPUT_CLS } from './ui';
import { maskBizNo } from '@/lib/format';
import { verifyCompany } from '@/lib/verify-client';
import { useStore } from '@/lib/store';
import { InlineCompass } from '@/components/loading';

/**
 * 회원가입 — 이메일(아이디)·비밀번호·사업자등록번호·대표자명·약관 동의를 한 화면에서 (2026-11-18 사용자 결정으로 v2.2 방식 복원)
 *  흐름: 간편 시작에서 사업자번호 → 공고 '자세히 보기' 등에서 가입 시트 → 대표자명을 나라장터와 대조해 회사 확인
 *  · 대조 실패(대표자명 다름)면 가입하지 않음. 나라장터 미등록 번호는 한 번 더 누르면 확인 없이 가입(입찰 분석은 잠김)
 *  · 가입 직후 로그인 상태로 한 번 더 확인 → 서버가 회사 확인을 기록 (입찰 분석은 이 기록으로만 열림, 016)
 *  · 대표자명은 저장하지 않음. 가입 뒤에 확인하지 못한 회원은 마이페이지·입찰 분석의 회사 확인 상자로
 * (11/16~18에는 가입을 이메일·비밀번호만으로 줄였었음 — 분석이 열리는 기준과 화면 표시가 어긋나는 혼란이 있어 되돌림)
 */
export function SignupSheet({ open, onClose, onDone, reason }: {
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
  reason: string;
}) {
  const { signUp, updateProfile, profile } = useStore();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [bizno, setBizno] = useState('');
  const [ceo, setCeo] = useState('');
  const [unregisteredOk, setUnregisteredOk] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [agreePrivacy, setAgreePrivacy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 간편 시작에서 넣은 사업자번호는 미리 채움
  useEffect(() => {
    if (open && profile.bizno && !bizno) setBizno(maskBizNo(profile.bizno));
  }, [open, profile.bizno, bizno]);

  const digits = bizno.replace(/\D/g, '');

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('이메일 주소를 확인해 주세요');
    if (pw.length < 8) return setError('비밀번호는 8자 이상 입력해 주세요');
    if (pw !== pw2) return setError('비밀번호가 서로 다릅니다');
    if (digits.length !== 10) return setError('사업자등록번호 10자리를 입력해 주세요');
    if (ceo.trim().length < 2) return setError('대표자명을 입력해 주세요');
    if (!agreeTerms || !agreePrivacy) return setError('필수 약관에 동의해 주세요');

    setBusy(true);
    try {
      // 1) 회사 확인 — 대표자명이 다르면 가입하지 않음
      const v = await verifyCompany(digits, ceo);
      if (v.status === 'mismatch') throw new Error('대표자명이 나라장터 등록 정보와 다릅니다. 사업자등록증의 성명을 붙여 써서 넣어 주세요. 대표자가 최근 바뀌었다면 나라장터 업체정보도 바꿔야 합니다.');
      if (v.status === 'unregistered' && !unregisteredOk) {
        setUnregisteredOk(true);
        throw new Error('나라장터에 입찰참가자격이 등록되지 않은 번호라 회사 확인을 할 수 없습니다. 번호가 맞다면 한 번 더 누르면 가입됩니다 (입찰 분석은 등록 후 열립니다).');
      }

      // 2) 계정 생성 (가입 전 정보는 이 단계에서 서버로 옮겨짐)
      const r = await signUp(email, pw);
      if (r.error) throw new Error(r.error);

      // 3) 확인된 회사면 로그인 상태로 한 번 더 확인 → 서버가 기록. 업종·소재지는 비어 있을 때만 채움
      if (v.status === 'verified') {
        await verifyCompany(digits, ceo).catch(() => null);
        updateProfile({
          bizno: digits,
          naraRegistered: true,
          corpName: v.corpName ?? null,
          ...(profile.industries?.length ? {} : { industries: v.industries ?? [] }),
          ...(profile.location ? {} : { location: v.location ?? null }),
        });
      } else {
        updateProfile({ bizno: digits, naraRegistered: false, corpName: null });
      }
      onDone?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const field = (id: string, label: string, input: React.ReactNode, hint?: string) => (
    <div>
      <label htmlFor={id} className="mb-2 block text-[14px] text-sub">{label}</label>
      {input}
      {hint && <p className="mt-1 text-xs text-mute">{hint}</p>}
    </div>
  );

  return (
    <Sheet title="회원가입" open={open} onClose={onClose}
      footer={
        <button type="button" onClick={submit} disabled={busy} className={BTN_PRIMARY}>
          {busy && <InlineCompass className="h-5 w-5" />}{busy ? '회사 확인하는 중…' : '가입하고 계속 보기'}
        </button>
      }>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="-mt-1 text-[15px] text-sub">{reason}</p>
        {field('su-email', '이메일 (아이디)', <input id="su-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.co.kr" className={INPUT_CLS} />)}
        <div className="grid grid-cols-2 gap-2">
          {field('su-pw', '비밀번호', <input id="su-pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="8자 이상" className={INPUT_CLS} />)}
          {field('su-pw2', '비밀번호 확인', <input id="su-pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="한 번 더" className={INPUT_CLS} />)}
        </div>
        {pw2 && pw !== pw2 && <p className="-mt-2 text-[13px] text-bad">비밀번호가 서로 다릅니다</p>}
        {field('su-bizno', '사업자등록번호',
          <input id="su-bizno" inputMode="numeric" maxLength={12} value={bizno} onChange={(e) => { setBizno(maskBizNo(e.target.value)); setUnregisteredOk(false); }} placeholder="000-00-00000" className={INPUT_CLS} />)}
        {field('su-ceo', '대표자명',
          <input id="su-ceo" autoComplete="off" value={ceo} onChange={(e) => setCeo(e.target.value)} placeholder="사업자등록증의 대표자 성명" className={INPUT_CLS} />,
          '나라장터 등록 정보와 맞춰 회사를 확인합니다. 공동대표는 한 분 이름만. 대표자명은 저장하지 않습니다.')}
        {error && <p role="alert" className="-mt-1 rounded-xl bg-bad-soft px-3.5 py-2.5 text-[14px] leading-relaxed text-bad">{error}</p>}

        <div className="space-y-2 rounded-btn bg-fill p-4 text-[14px]">
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={agreeTerms && agreePrivacy}
              onChange={(e) => { setAgreeTerms(e.target.checked); setAgreePrivacy(e.target.checked); }} />
            전체 동의
          </label>
          <div className="space-y-1.5 border-t border-line pt-2 text-sub">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={agreeTerms} onChange={(e) => setAgreeTerms(e.target.checked)} />
              <span className="flex-1">[필수] 이용약관 동의</span>
              <Link href="/terms" target="_blank" className="text-xs text-mute underline">보기</Link>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={agreePrivacy} onChange={(e) => setAgreePrivacy(e.target.checked)} />
              <span className="flex-1">[필수] 개인정보 수집·이용 동의</span>
              <Link href="/privacy" target="_blank" className="text-xs text-mute underline">보기</Link>
            </label>
          </div>
        </div>

        <p className="text-center text-xs text-mute">
          이미 회원이라면 <Link href="/login" className="font-semibold text-primary">로그인</Link>
        </p>
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

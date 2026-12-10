import React, { useState, useEffect } from 'react';
import {
  X,
  Check,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Camera,
  Image as ImageIcon,
  MapPin,
  Bell,
  Mail,
  ShieldCheck,
  Lock,
  AlertCircle,
  RotateCcw,
  Pencil,
  BookOpen,
  MessageCircle,
  Disc,
  Download,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { NaturalistPersona, UserAccount } from '../types';
import { NATURALIST_PERSONAS } from '../data/hotspots';
import { PersonaBadgeIcon } from './PersonaBadgeIcon';
import {
  CharacterAvatar,
  CharacterPickerSheet,
  ONBOARDING_SKIN_TONES,
  QUIZ_PLACE_OPTIONS,
  QUIZ_MOMENT_OPTIONS,
  QUIZ_RAIN_OPTIONS,
  renderQuizOptionIcon,
  computeQuizPersonaResult,
} from './OnboardingCharacterPicker';
import yellowCosmosPhoto from '../assets/specimens/unsplash_4ByFHyNdoD4.png';
import monarchButterflyPhoto from '../assets/specimens/unsplash_Ja_FIdTNJaQ.png';
import { KINGFISHER_PHOTO } from '../data/specimenImages';
import { applyStickerBorder, loadImage } from '../utils/cutoutProcessor';
import { isValidReferralCodeFormat, normalizeReferralCode } from '../utils/referralEvent';

export type OnboardingFlowStep =
  | 'splash'
  | 'preview' // A-02 시작 화면 (3장 수집 카드 팬)
  | 'demo_camera' // A-02c 샘플 카메라 체험 (미니멀 셔터 + 스캔)
  | 'demo_reveal' // 4a 이름 알려주기 (노랑코스모스 포착)
  | 'demo_card' // 4b 첫 도감 카드/스티커 완성 미리보기
  | 'terms_age' // A-09 서비스 이용 동의
  | 'birthdate' // A-13 생년월일 입력
  | 'guardian_info' // A-09c 보호자 정보 입력
  | 'guardian_sent' // A-09d/e/f 보호자 메일 발송 & 결과
  | 'nickname' // A-04 닉네임 + 캐릭터 입력
  | 'quiz_place' // A-18 유형 질문 1
  | 'quiz_moment' // A-19 유형 질문 2
  | 'quiz_rain' // A-20 유형 질문 3
  | 'quiz_result' // A-21 유형 결과
  | 'persona' // A-07 탐험가 유형 직접 고르기 (9종)
  | 'permissions' // A-08 권한 안내
  | 'complete' // A-12 시작 완료
  | 'paywall'; // A-22 요금제 (만 14세 이상)

export interface OnboardingCompletePayload {
  selectedPersona?: NaturalistPersona;
  targetTab?: 'archive' | 'lens';
  preferredLocations?: string[];
  visitFrequency?: string;
  purposes?: string[];
  account?: UserAccount;
  isNewSignup?: boolean;
  appliedReferralCode?: string;
  selectedPlan?: 'yearly' | 'monthly' | 'lifetime';
}

export interface OnboardingModalProps {
  onComplete: (payload?: OnboardingCompletePayload) => void;
  onLoginSuccess: (account: UserAccount, options?: { isNewSignup?: boolean }) => void;
  userAccount?: UserAccount;
  initialPersona?: NaturalistPersona;
  initialStep?: OnboardingFlowStep;
  initialReferralCode?: string;
}

type AuthSheetMode =
  | null
  | 'login' // A-03 기존 계정 로그인
  | 'signup_select' // A-03s 신규 가입 계정 선택
  | 'loading' // A-03d 연결 중
  | 'error' // A-03b 로그인 실패
  | 'already_registered' // A-03c 이미 가입한 계정
  | 'expired'; // A-03e 세션 만료

const FORBIDDEN_NICKNAMES = new Set([
  '운영자',
  '관리자',
  '어드민',
  'admin',
  'moalog',
  '모아로그',
]);

const DUPLICATE_NICKNAMES = new Set([
  '달빛산책',
  '하천지기',
  '모아탐험가',
]);

const GUARDIAN_CONSENT_CHECKLIST = [
  '법정대리인(보호자) 이메일 본인 확인 완료',
  '만 14세 미만 아동의 개인정보 수집·이용 동의',
  '안전 보호 설정 적용 (메모 쓰기·프로필 공개·랭킹 비활성)',
  '도감·뱃지·리포트·탐험맵 조회 기능 정상 이용 가능',
  '만 14세 도달 시 설정에서 일반 계정 전환 가능',
  '보호자 동의 일시 및 확인 이력 안전 보관',
];

function formatBirthDisplay(digits: string): string {
  const clean = digits.replace(/\D/g, '').slice(0, 8);
  if (clean.length <= 4) return clean;
  if (clean.length <= 6) return `${clean.slice(0, 4)}.${clean.slice(4)}`;
  return `${clean.slice(0, 4)}.${clean.slice(4, 6)}.${clean.slice(6)}`;
}

function validateBirthDateDigits(digits: string): {
  valid: boolean;
  error: string;
  isUnder14?: boolean;
  formatted?: string;
} {
  if (digits.length < 8) {
    return { valid: false, error: '' };
  }
  const year = Number(digits.slice(0, 4));
  const month = Number(digits.slice(4, 6));
  const day = Number(digits.slice(6, 8));
  const now = new Date();
  const currentYear = now.getFullYear();

  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) {
    return { valid: false, error: '올바른 날짜를 입력해 주세요' };
  }

  const dob = new Date(year, month - 1, day);
  if (
    dob.getFullYear() !== year ||
    dob.getMonth() !== month - 1 ||
    dob.getDate() !== day
  ) {
    return { valid: false, error: '올바른 날짜를 입력해 주세요' };
  }

  const todayEnd = new Date(currentYear, now.getMonth(), now.getDate(), 23, 59, 59, 999);
  if (dob.getTime() > todayEnd.getTime()) {
    return { valid: false, error: '오늘 이후 날짜는 입력할 수 없어요' };
  }

  let age = currentYear - year;
  const monthDiff = now.getMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < day)) {
    age--;
  }

  return {
    valid: true,
    error: '',
    isUnder14: age < 14,
    formatted: `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`,
  };
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  onComplete,
  onLoginSuccess,
  userAccount,
  initialPersona,
  initialStep = 'splash',
  initialReferralCode = '',
}) => {
  const [step, setStep] = useState<OnboardingFlowStep>(initialStep);
  const [enteredViaDemo, setEnteredViaDemo] = useState(false);
  const [skippedDemo, setSkippedDemo] = useState(false);
  const [revealManualPause, setRevealManualPause] = useState(false);

  // Demo camera & real die-cut cosmos sticker cache (4b)
  const [isDemoScanning, setIsDemoScanning] = useState(false);
  const [cosmosStickerUrl, setCosmosStickerUrl] = useState<string | null>(null);

  // Auth sheet state (A-03 / A-03s / A-03b / A-03c / A-03d / A-03e)
  const [authSheetMode, setAuthSheetMode] = useState<AuthSheetMode>(null);
  const [authLoadingText, setAuthLoadingText] = useState('로그인하고 있어요');
  const [pendingAccount, setPendingAccount] = useState<UserAccount | null>(null);
  const [lastTriedProvider, setLastTriedProvider] = useState<'google' | 'apple'>('google');

  // Terms & Birthdate (A-09 / A-13 / A-09b / A-10 / A-11)
  const [signupAgeGroup, setSignupAgeGroup] = useState<'adult_or_teen14' | 'under14' | null>(null);
  const [birthDigits, setBirthDigits] = useState('');
  const [birthError, setBirthError] = useState('');
  const [agreeAll, setAgreeAll] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [agreePrivacy, setAgreePrivacy] = useState(false);
  const [agreeLocation, setAgreeLocation] = useState(false);
  const [agreeMarketing, setAgreeMarketing] = useState(false);
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);
  const [isUnder14SheetOpen, setIsUnder14SheetOpen] = useState(false);

  // Guardian consent (A-09c / A-09d / A-09e / A-09f)
  const [guardianName, setGuardianName] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [guardianEmailError, setGuardianEmailError] = useState('');
  const [guardianStatus, setGuardianStatus] = useState<'sent' | 'confirmed' | 'failed'>('sent');
  const [guardianResendNotice, setGuardianResendNotice] = useState(false);

  // Character, Nickname & Quiz (A-04 ~ A-22)
  const [characterId, setCharacterId] = useState(0);
  const [skinTone, setSkinTone] = useState<string>(ONBOARDING_SKIN_TONES[0]);
  const [isCharacterSheetOpen, setIsCharacterSheetOpen] = useState(false);
  const [nickname, setNickname] = useState('');
  const [nicknameError, setNicknameError] = useState('');
  const [referralInput, setReferralInput] = useState(initialReferralCode);
  const [referralError, setReferralError] = useState('');
  const [quizPlaceId, setQuizPlaceId] = useState('');
  const [quizMomentId, setQuizMomentId] = useState('');
  const [quizRainId, setQuizRainId] = useState('');
  const [quizReason, setQuizReason] = useState('');
  const [cameFromManualPersona, setCameFromManualPersona] = useState(false);
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]);
  const [selectedPersona, setSelectedPersona] = useState<NaturalistPersona | null>(
    initialPersona && initialStep !== 'splash' ? null : null
  );
  const [selectedPlan, setSelectedPlan] = useState<'yearly' | 'monthly' | 'lifetime'>('yearly');

  // Splash auto-advance (A-01)
  useEffect(() => {
    if (step !== 'splash') return;
    const timer = setTimeout(() => {
      if (userAccount?.isLoggedIn) {
        if (userAccount.guardianConsentPending) {
          setPendingAccount(userAccount);
          setGuardianName(userAccount.guardianConsent?.guardianName || '');
          setGuardianEmail(userAccount.guardianConsent?.guardianEmail || '');
          setGuardianStatus('sent');
          setStep('guardian_sent');
        } else {
          onComplete({ selectedPersona: initialPersona || 'general', targetTab: 'archive' });
        }
      } else {
        setStep('preview');
      }
    }, 1250);
    return () => clearTimeout(timer);
  }, [step, userAccount, initialPersona, onComplete]);

  // Pre-build the real die-cut white-bordered sticker from bundled yellowCosmosPhoto
  useEffect(() => {
    if (cosmosStickerUrl) return;
    let cancelled = false;

    const buildCosmosSticker = async () => {
      try {
        const img = await loadImage(yellowCosmosPhoto, '노랑코스모스');
        if (cancelled) return;

        const size = 440;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        const scale = Math.max(size / (img.naturalWidth || size), size / (img.naturalHeight || size));
        const drawW = (img.naturalWidth || size) * scale;
        const drawH = (img.naturalHeight || size) * scale;
        const offsetX = (size - drawW) * 0.5;
        const offsetY = (size - drawH) * 0.78;
        ctx.drawImage(img, offsetX, offsetY, drawW, drawH);

        const imgData = ctx.getImageData(0, 0, size, size);
        const data = imgData.data;
        const mask = new Uint8Array(size * size);

        // Identify vivid orange/golden petals + central stamens and slender green stem
        for (let y = 0; y < size; y++) {
          const ny = y / size;
          const stemCenterX =
            ny < 0.72
              ? 0.625 * size
              : 0.625 * size - ((ny - 0.72) / 0.28) * (0.145 * size);

          for (let x = 0; x < size; x++) {
            const nx = x / size;
            const pos = y * size + x;
            const idx = pos * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];

            const inBlossomZone = nx >= 0.2 && nx <= 0.76 && ny >= 0.17 && ny <= 0.74;
            const isOrangePetal = inBlossomZone && r >= 92 && r - b >= 52 && r >= g * 0.84;

            const inCenterZone = nx >= 0.34 && nx <= 0.62 && ny >= 0.28 && ny <= 0.58;
            const isStamenDetail = inCenterZone && r >= 55 && r - b >= 22;

            const inStemCorridor = ny >= 0.53 && ny <= 0.99 && Math.abs(x - stemCenterX) <= 0.065 * size;
            const isLimeStem =
              inStemCorridor && g >= 115 && g - b >= 40 && g >= r * 0.86 && r >= 65;

            if (isOrangePetal || isStamenDetail || isLimeStem) {
              mask[pos] = 1;
            }
          }
        }

        // Keep single connected component starting from blossom seed so bokeh spots disappear
        const visited = new Uint8Array(size * size);
        const connected = new Uint8Array(size * size);
        const queue: number[] = [];

        const seedYStart = Math.floor(0.32 * size);
        const seedYEnd = Math.floor(0.56 * size);
        const seedXStart = Math.floor(0.34 * size);
        const seedXEnd = Math.floor(0.62 * size);
        for (let sy = seedYStart; sy <= seedYEnd; sy++) {
          for (let sx = seedXStart; sx <= seedXEnd; sx++) {
            const p = sy * size + sx;
            if (mask[p] && !visited[p]) {
              visited[p] = 1;
              connected[p] = 1;
              queue.push(p);
            }
          }
        }

        let head = 0;
        while (head < queue.length) {
          const p = queue[head++];
          const px = p % size;
          const py = Math.floor(p / size);
          for (let dy = -2; dy <= 2; dy++) {
            const ny = py + dy;
            if (ny < 0 || ny >= size) continue;
            for (let dx = -2; dx <= 2; dx++) {
              const nx = px + dx;
              if (nx < 0 || nx >= size) continue;
              const np = ny * size + nx;
              if (mask[np] && !visited[np]) {
                visited[np] = 1;
                connected[np] = 1;
                queue.push(np);
              }
            }
          }
        }

        // Clean 1px interior fill (morphological close on small speckles)
        const filled = new Uint8Array(connected);
        for (let y = 2; y < size - 2; y++) {
          for (let x = 2; x < size - 2; x++) {
            const p = y * size + x;
            if (!connected[p]) {
              let hits = 0;
              if (connected[p - 2]) hits++;
              if (connected[p + 2]) hits++;
              if (connected[p - size * 2]) hits++;
              if (connected[p + size * 2]) hits++;
              if (hits >= 3) filled[p] = 1;
            }
          }
        }

        // Apply alpha & tight bounding crop
        let minX = size;
        let minY = size;
        let maxX = 0;
        let maxY = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const p = y * size + x;
            const idx = p * 4;
            if (!filled[p]) {
              data[idx + 3] = 0;
            } else {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
              const isEdge =
                x === 0 ||
                x === size - 1 ||
                y === 0 ||
                y === size - 1 ||
                !filled[p - 1] ||
                !filled[p + 1] ||
                !filled[p - size] ||
                !filled[p + size];
              if (isEdge) {
                data[idx + 3] = 200;
              }
            }
          }
        }

        if (maxX <= minX || maxY <= minY) return;
        ctx.putImageData(imgData, 0, 0);

        const pad = 12;
        const cropW = maxX - minX + 1;
        const cropH = maxY - minY + 1;
        const trimmed = document.createElement('canvas');
        trimmed.width = cropW + pad * 2;
        trimmed.height = cropH + pad * 2;
        const tCtx = trimmed.getContext('2d');
        if (!tCtx) return;
        tCtx.drawImage(canvas, minX, minY, cropW, cropH, pad, pad, cropW, cropH);

        const stickerCanvas = applyStickerBorder(trimmed, 8, '#ffffff', true);
        if (!cancelled) {
          setCosmosStickerUrl(stickerCanvas.toDataURL('image/png'));
        }
      } catch {
        // Keep clean fallback preview if canvas fails
      }
    };

    buildCosmosSticker();
    return () => {
      cancelled = true;
    };
  }, [cosmosStickerUrl]);

  // Auto-advance 4a (demo_reveal) -> 4b (demo_card) smoothly unless paused by back navigation
  useEffect(() => {
    if (step !== 'demo_reveal' || revealManualPause) return;
    const timer = setTimeout(() => {
      setStep('demo_card');
    }, 1250);
    return () => clearTimeout(timer);
  }, [step, revealManualPause]);

  // Keep agreeAll synced when individual items toggle
  useEffect(() => {
    setAgreeAll(agreeTerms && agreePrivacy && agreeLocation && agreeMarketing);
  }, [agreeTerms, agreePrivacy, agreeLocation, agreeMarketing]);

  // Clear marketing consent automatically if birthdate determines under14
  useEffect(() => {
    if (signupAgeGroup === 'under14') {
      setAgreeMarketing(false);
    }
  }, [signupAgeGroup]);

  const handleToggleAgreeAll = () => {
    const next = !agreeAll;
    setAgreeAll(next);
    setAgreeTerms(next);
    setAgreePrivacy(next);
    setAgreeLocation(next);
    setAgreeMarketing(next);
  };

  // Birthdate keypad handlers (A-13)
  const birthValidation = validateBirthDateDigits(birthDigits);

  const handleBirthDigitPress = (digit: string) => {
    setBirthDigits((prev) => {
      if (prev.length >= 8) return prev;
      const next = prev + digit;
      if (next.length === 8) {
        const res = validateBirthDateDigits(next);
        setBirthError(res.valid ? '' : res.error);
      } else {
        setBirthError('');
      }
      return next;
    });
  };

  const handleBirthBackspace = () => {
    setBirthDigits((prev) => prev.slice(0, -1));
    setBirthError('');
  };

  const handleBirthSubmit = () => {
    const res = validateBirthDateDigits(birthDigits);
    if (!res.valid) {
      if (res.error) setBirthError(res.error);
      return;
    }
    setBirthError('');
    const nextGroup = res.isUnder14 ? 'under14' : 'adult_or_teen14';
    setSignupAgeGroup(nextGroup);
    if (nextGroup === 'under14') {
      setAgreeMarketing(false);
      setIsUnder14SheetOpen(true);
    } else {
      setAuthSheetMode('signup_select');
    }
  };

  // Support physical keyboard input while on birthdate step
  useEffect(() => {
    if (step !== 'birthdate' || isUnder14SheetOpen || authSheetMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleBirthDigitPress(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBirthBackspace();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleBirthSubmit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Demo camera shutter -> inline lime laser scan (3) -> 4a reveal
  const handleDemoShutter = () => {
    if (isDemoScanning) return;
    setIsDemoScanning(true);
    setTimeout(() => {
      setIsDemoScanning(false);
      setRevealManualPause(false);
      setStep('demo_reveal');
    }, 1200);
  };

  const handleSkipDemoToSignup = () => {
    setIsDemoScanning(false);
    setSkippedDemo(true);
    setStep('terms_age');
  };

  // Social Auth handler for both A-03 (existing login) & A-03s (new signup)
  const handleSelectAuthProvider = (
    provider: 'google' | 'apple',
    context: 'login' | 'signup_select'
  ) => {
    setLastTriedProvider(provider);
    setAuthLoadingText(context === 'login' ? '로그인하고 있어요' : '계정을 연결하고 있어요');
    setAuthSheetMode('loading');

    setTimeout(() => {
      const email =
        provider === 'google' ? 'explorer@gmail.com' : 'explorer@icloud.com';
      const isUnder14 = signupAgeGroup === 'under14';

      if (context === 'login') {
        const returningAccount: UserAccount = {
          isLoggedIn: true,
          id: `${provider}_returning`,
          email,
          name: provider === 'google' ? '자연 관찰자' : 'Apple 탐험가',
          nickname: '자연관찰자',
          provider,
          connectedAt: new Date().toLocaleDateString('ko-KR'),
          ageGroup: 'adult_or_teen14',
          isUnder14: false,
        };
        setAuthSheetMode(null);
        onLoginSuccess(returningAccount, { isNewSignup: false });
        onComplete({
          account: returningAccount,
          targetTab: 'archive',
          isNewSignup: false,
        });
        return;
      }

      // New signup account creation (A-03s -> A-03d)
      // Under-14 creates account in "동의 대기" state BEFORE guardian email (A-09c)
      const createdAccount: UserAccount = {
        isLoggedIn: true,
        id: `${provider}_${Date.now()}`,
        email,
        name: isUnder14 ? '어린이 탐험가' : '새 탐험가',
        provider,
        connectedAt: new Date().toLocaleDateString('ko-KR'),
        ageGroup: isUnder14 ? 'under14' : 'adult_or_teen14',
        isUnder14,
        birthDate: formatBirthDisplay(birthDigits) || undefined,
        avatarId: characterId,
        avatarSkinTone: skinTone,
        guardianConsentPending: isUnder14,
      };

      setPendingAccount(createdAccount);
      setAuthSheetMode(null);

      if (isUnder14) {
        setStep('guardian_info');
      } else {
        setStep('nickname');
      }
    }, 650);
  };

  // A-09 CTA click -> A-13 Birthdate
  const handleTermsContinue = () => {
    if (!agreeTerms || !agreePrivacy) return;
    setStep('birthdate');
  };

  // A-09b CTA ("확인하고 시작하기") -> A-03s FIRST (account created in "동의 대기") -> A-09c
  const handleConfirmUnder14Notice = () => {
    setIsUnder14SheetOpen(false);
    setAuthSheetMode('signup_select');
  };

  // A-09c guardian submit
  const handleSubmitGuardianInfo = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = guardianName.trim();
    const trimmedEmail = guardianEmail.trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!trimmedName) return;
    if (!emailRegex.test(trimmedEmail)) {
      setGuardianEmailError('올바른 이메일 주소를 입력해 주세요');
      return;
    }

    setGuardianEmailError('');
    setGuardianStatus('sent');
    setGuardianResendNotice(false);
    setPendingAccount((prev) =>
      prev
        ? {
            ...prev,
            guardianConsentPending: true,
            guardianConsent: {
              guardianName: trimmedName,
              guardianEmail: trimmedEmail,
              consentedAt: '',
            },
          }
        : prev
    );
    setStep('guardian_sent');
  };

  const handleConfirmGuardianConsent = () => {
    const consentedAt = new Date().toLocaleDateString('ko-KR');
    setPendingAccount((prev) =>
      prev
        ? {
            ...prev,
            guardianConsentPending: false,
            guardianConsent: {
              guardianName: guardianName.trim(),
              guardianEmail: guardianEmail.trim(),
              consentedAt,
            },
          }
        : prev
    );
    setStep('nickname');
  };

  const handleCancelUnder14Signup = () => {
    setPendingAccount(null);
    setGuardianName('');
    setGuardianEmail('');
    setGuardianStatus('sent');
    setSignupAgeGroup(null);
    setBirthDigits('');
    setBirthError('');
    setStep('preview');
  };

  // A-04 nickname validation & submit (mandatory, no skip)
  const validateNickname = (value: string): string => {
    const trimmed = value.trim();
    if (!trimmed) return '닉네임을 입력해 주세요';
    if (trimmed.length < 2) return '2자 이상 입력해 주세요';
    if (trimmed.length > 12) return '12자 이하로 입력해 주세요';
    if (!/^[가-힣a-zA-Z0-9_]+$/.test(trimmed)) {
      return '한글, 영문, 숫자, 밑줄(_)만 사용할 수 있어요';
    }
    const lower = trimmed.toLowerCase();
    if (FORBIDDEN_NICKNAMES.has(lower)) {
      return '사용할 수 없는 닉네임이에요 · 다른 이름을 입력해 주세요';
    }
    if (DUPLICATE_NICKNAMES.has(lower)) {
      return '이미 사용 중인 닉네임이에요';
    }
    return '';
  };

  const handleNicknameSubmit = () => {
    const err = validateNickname(nickname);
    if (err) {
      setNicknameError(err);
      return;
    }
    const trimmedRef = referralInput.trim();
    if (trimmedRef && signupAgeGroup !== 'under14' && !isValidReferralCodeFormat(trimmedRef)) {
      setReferralError('초대 코드 형식을 확인해 주세요 (예: MOA-AB12)');
      return;
    }
    const cleanNick = nickname.trim();
    setNicknameError('');
    setReferralError('');
    setPendingAccount((prev) =>
      prev
        ? {
            ...prev,
            name: cleanNick,
            nickname: cleanNick,
            avatarId: characterId,
            avatarSkinTone: skinTone,
            birthDate: formatBirthDisplay(birthDigits) || prev.birthDate,
            nicknameUpdatedAt: new Date().toISOString(),
          }
        : {
            isLoggedIn: true,
            email: 'explorer@gmail.com',
            name: cleanNick,
            nickname: cleanNick,
            avatarId: characterId,
            avatarSkinTone: skinTone,
            birthDate: formatBirthDisplay(birthDigits) || undefined,
            nicknameUpdatedAt: new Date().toISOString(),
            provider: lastTriedProvider,
            ageGroup: signupAgeGroup || 'adult_or_teen14',
            isUnder14: signupAgeGroup === 'under14',
          }
    );
    setStep('quiz_place');
  };

  // A-12 / A-22 final entry
  const handleFinishOnboarding = (
    targetTab: 'archive' | 'lens',
    chosenPlan?: 'yearly' | 'monthly' | 'lifetime'
  ) => {
    const chosenPersona: NaturalistPersona = selectedPersona || 'general';
    const cleanNick = nickname.trim() || pendingAccount?.nickname || '탐험가';
    const normalizedRef =
      signupAgeGroup !== 'under14' && referralInput.trim() && isValidReferralCodeFormat(referralInput.trim())
        ? normalizeReferralCode(referralInput.trim())
        : undefined;
    const finalAccount: UserAccount = pendingAccount
      ? {
          ...pendingAccount,
          name: cleanNick,
          nickname: cleanNick,
          avatarId: characterId,
          avatarSkinTone: skinTone,
          birthDate: formatBirthDisplay(birthDigits) || pendingAccount.birthDate,
          guardianConsentPending: false,
        }
      : {
          isLoggedIn: true,
          email: 'explorer@gmail.com',
          name: cleanNick,
          nickname: cleanNick,
          avatarId: characterId,
          avatarSkinTone: skinTone,
          birthDate: formatBirthDisplay(birthDigits) || undefined,
          provider: lastTriedProvider,
          connectedAt: new Date().toLocaleDateString('ko-KR'),
          ageGroup: signupAgeGroup || 'adult_or_teen14',
          isUnder14: signupAgeGroup === 'under14',
          guardianConsentPending: false,
        };

    onLoginSuccess(finalAccount, { isNewSignup: true });
    onComplete({
      selectedPersona: chosenPersona,
      targetTab,
      preferredLocations: selectedLocations,
      account: finalAccount,
      isNewSignup: true,
      appliedReferralCode: normalizedRef,
      selectedPlan: signupAgeGroup === 'under14' ? undefined : chosenPlan,
    });
  };

  const activePersonaProfile = NATURALIST_PERSONAS[selectedPersona || 'general'];

  const renderProgressHeader = (stepIndex: number, onBack: () => void, totalSteps = 7) => (
    <div className="shrink-0 bg-[#fbfbfb]">
      <div className="px-4 pt-3 pb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="w-10 h-10 -ml-2 rounded-full text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center cursor-pointer transition-colors"
          aria-label="뒤로"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="w-10" />
      </div>
      <div className="w-full h-[2px] bg-[#e6e9e5]">
        <div
          className="h-full bg-black transition-all duration-300"
          style={{ width: `${Math.min(100, Math.round((stepIndex / totalSteps) * 100))}%` }}
        />
      </div>
    </div>
  );

  // Hexagonal metallic S badge rendered on collectible card footer
  const renderHexSBadge = (gradId: string, sizeClass = 'w-8 h-9') => (
    <svg viewBox="0 0 36 40" className={`${sizeClass} shrink-0 drop-shadow-[0_2px_4px_rgba(0,0,0,0.35)]`} fill="none">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="36" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8FD0FF" />
          <stop offset="48%" stopColor="#3B93E8" />
          <stop offset="100%" stopColor="#1D67BA" />
        </linearGradient>
      </defs>
      <path
        d="M18 1.5L33 10.2V29.8L18 38.5L3 29.8V10.2L18 1.5Z"
        fill={`url(#${gradId})`}
        stroke="#E4F1FF"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M18 5.2L29.5 11.9V28.1L18 34.8L6.5 28.1V11.9L18 5.2Z"
        stroke="white"
        strokeOpacity="0.35"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <text
        x="18"
        y="25.5"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="16"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        S
      </text>
    </svg>
  );

  // Reusable collectible dex card for the 3-card fan showcase in A-02
  const renderCollectibleCard = (params: {
    gradId: string;
    badgeLabel: string;
    badgeAccent: string;
    imageSrc: string;
    imagePos?: string;
    koreanName: string;
    scientificName: string;
    location: string;
    featured?: boolean;
  }) => (
    <div
      className={`rounded-[20px] p-[3px] bg-gradient-to-b from-[#d8ded7] via-[#9aa29a] to-[#5e635e] ${
        params.featured
          ? 'w-[192px] shadow-[0_22px_46px_rgba(20,24,20,0.22)]'
          : 'w-[162px] shadow-[0_14px_30px_rgba(20,24,20,0.16)]'
      }`}
    >
      <div className="rounded-[17px] bg-[#2a2d2b] overflow-hidden border border-white/15">
        <div className={params.featured ? 'p-[7px] pb-0' : 'p-[6px] pb-0'}>
          <div className="relative aspect-square rounded-[11px] overflow-hidden bg-[#1e211e]">
            <img
              src={params.imageSrc}
              alt={params.koreanName}
              className={`w-full h-full object-cover ${params.imagePos || 'object-center'}`}
            />
            <div className="absolute top-0 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-b-[10px] bg-[#2a2d2b] border-x border-b border-white/10 shadow-2xs whitespace-nowrap">
              <span
                className="text-[10.5px] font-bold tracking-tight"
                style={{ color: params.badgeAccent }}
              >
                {params.badgeLabel}
              </span>
            </div>
          </div>
        </div>

        <div
          className={`flex items-end justify-between gap-2 text-left ${
            params.featured ? 'px-3 pt-2.5 pb-3' : 'px-2.5 pt-2 pb-2.5'
          }`}
        >
          <div className="min-w-0">
            <p
              className={`font-bold text-white tracking-[-0.02em] truncate leading-tight ${
                params.featured ? 'text-[16px]' : 'text-[13.5px]'
              }`}
            >
              {params.koreanName}
            </p>
            <p
              className={`font-medium text-[#b8bfb7] truncate leading-tight mt-0.5 ${
                params.featured ? 'text-[10.5px]' : 'text-[9px]'
              }`}
            >
              {params.scientificName}
            </p>
            <p
              className={`font-medium text-[#8d958c] truncate leading-tight mt-1 ${
                params.featured ? 'text-[9.5px]' : 'text-[8.5px]'
              }`}
            >
              {params.location}
            </p>
          </div>
          {renderHexSBadge(params.gradId, params.featured ? 'w-7 h-8' : 'w-6 h-7')}
        </div>
      </div>
    </div>
  );

  // 4-segment progress indicator bar used in Demo Steps 2, 3, 4a, 4b
  const renderDemoSegmentBar = (filledSegments: number, dark: boolean) => (
    <div className="flex-1 max-w-[200px] mx-auto flex items-center gap-1.5">
      {[1, 2, 3, 4].map((idx) => (
        <span
          key={idx}
          className={`h-[3px] flex-1 rounded-full transition-colors duration-300 ${
            idx <= filledSegments
              ? dark
                ? 'bg-white'
                : 'bg-[#202320]'
              : dark
              ? 'bg-white/25'
              : 'bg-[#e3e6e2]'
          }`}
        />
      ))}
    </div>
  );

  return (
    <div
      id="onboarding-flow-container"
      className="fixed inset-0 z-50 bg-[#fbfbfb] text-[#202320] flex flex-col overflow-hidden select-none"
    >
      <AnimatePresence mode="wait">
        {/* ================= A-01: 스플래시 ================= */}
        {step === 'splash' && (
          <motion.div
            key="a01-splash"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              if (!userAccount?.isLoggedIn) setStep('preview');
            }}
            className="w-full h-full flex flex-col items-center justify-between px-6 py-12 cursor-pointer bg-[#fbfbfb]"
          >
            <div />
            <div className="flex flex-col items-center space-y-5 text-center">
              <div className="w-20 h-20 rounded-[24px] bg-[#f4fbdd] border border-[#c4eb43] flex items-center justify-center shadow-2xs">
                <span className="text-[32px] font-bold text-[#202320] tracking-tight">M</span>
              </div>
              <div className="space-y-1.5">
                <h1 className="text-[32px] font-bold text-[#202320] tracking-[-0.02em]">Moalog</h1>
                <p className="text-[14px] text-[#626961]">찍으면, 도감이 된다</p>
              </div>
            </div>
            <div className="w-32 h-1 rounded-full bg-[#e6e9e5] overflow-hidden">
              <motion.div
                className="h-full bg-black"
                initial={{ width: 0 }}
                animate={{ width: '100%' }}
                transition={{ duration: 1.2, ease: 'easeInOut' }}
              />
            </div>
          </motion.div>
        )}

        {/* ================= 1 · A-02: 시작 화면 (3장 수집 카드 팬) ================= */}
        {step === 'preview' && (
          <motion.div
            key="a02-start"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between px-5 pt-6 pb-8 overflow-y-auto bg-[#fbfbfb]"
          >
            {/* Fanned 3-card showcase */}
            <div className="my-auto pt-4 pb-6 relative flex items-center justify-center min-h-[300px]">
              {/* Subtle soft floor glow */}
              <div className="absolute bottom-3 w-[250px] h-10 rounded-full bg-[#d9ded8]/65 blur-xl pointer-events-none" />

              {/* Left Card: Bird No.002 물총새 */}
              <motion.div
                initial={{ opacity: 0, x: -24, rotate: 0 }}
                animate={{ opacity: 1, x: -86, rotate: -3.5 }}
                transition={{ duration: 0.45, ease: 'easeOut', delay: 0.06 }}
                className="absolute z-10 origin-bottom"
              >
                {renderCollectibleCard({
                  gradId: 'onbHexLeft',
                  badgeLabel: 'Bird · No.002',
                  badgeAccent: '#7BC0F8',
                  imageSrc: KINGFISHER_PHOTO,
                  koreanName: '물총새',
                  scientificName: 'Alcedo atthis',
                  location: '서울 양재천 둔치',
                })}
              </motion.div>

              {/* Right Card: Insect No.008 제주왕나비 */}
              <motion.div
                initial={{ opacity: 0, x: 24, rotate: 0 }}
                animate={{ opacity: 1, x: 86, rotate: 3.5 }}
                transition={{ duration: 0.45, ease: 'easeOut', delay: 0.09 }}
                className="absolute z-10 origin-bottom"
              >
                {renderCollectibleCard({
                  gradId: 'onbHexRight',
                  badgeLabel: 'Insect · No.008',
                  badgeAccent: '#F3C75E',
                  imageSrc: monarchButterflyPhoto,
                  koreanName: '제주왕나비',
                  scientificName: 'Danaus plexippus',
                  location: '제주 곶자왈',
                })}
              </motion.div>

              {/* Center Hero Card: Plant No.001 노랑코스모스 */}
              <motion.div
                initial={{ opacity: 0, y: 12, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.4, ease: 'easeOut' }}
                className="relative z-20"
              >
                {renderCollectibleCard({
                  gradId: 'onbHexCenter',
                  badgeLabel: 'Plant · No.001',
                  badgeAccent: '#90DB3F',
                  imageSrc: yellowCosmosPhoto,
                  imagePos: 'object-[50%_78%]',
                  koreanName: '노랑코스모스',
                  scientificName: 'Cosmos sulphureus',
                  location: '서울 양재천 둔치',
                  featured: true,
                })}
              </motion.div>
            </div>

            {/* Bottom Copy + Primary Experience CTA + Login Link */}
            <div className="space-y-6 pt-2 text-center">
              <div className="space-y-2">
                <p className="text-[13px] font-semibold text-[#8c948a]">10칸까지 무료</p>
                <h2 className="text-[28px] font-bold text-[#202320] tracking-[-0.025em] leading-[1.24]">
                  찍으면 도감 카드가 돼요
                </h2>
                <p className="text-[14px] text-[#626961] leading-[1.5]">
                  길에서 만난 생물, 이름까지 알려드려요
                </p>
              </div>

              <div className="space-y-3.5">
                <button
                  type="button"
                  id="btn-onboarding-start"
                  onClick={() => {
                    setEnteredViaDemo(true);
                    setSkippedDemo(false);
                    setStep('demo_camera');
                  }}
                  className="w-full h-14 bg-black hover:bg-[#202320] text-white rounded-xl text-[15px] font-bold transition-all active:scale-[0.99] cursor-pointer"
                >
                  체험해 보기
                </button>
                <button
                  type="button"
                  id="btn-onboarding-open-login"
                  onClick={() => setAuthSheetMode('login')}
                  className="w-full py-1.5 text-center text-[13.5px] font-semibold text-[#7b8379] hover:text-[#202320] transition-colors cursor-pointer"
                >
                  이미 계정이 있어요 · 로그인
                </button>
              </div>
            </div>
          </motion.div>
        )}

        {/* ================= 2 & 3 · 샘플 카메라 & 스캔 (권한 요청 없음, 칸 차감 없음) ================= */}
        {step === 'demo_camera' && (
          <motion.div
            key="a02c-demo-camera"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="w-full h-full max-w-md mx-auto bg-black text-white flex flex-col justify-between"
          >
            {/* Minimal Top Bar: X | 4-Segment Progress (1/4) | 건너뛰기 */}
            <div className="px-4 pt-3.5 pb-2 flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsDemoScanning(false);
                  setStep('preview');
                }}
                className="w-10 h-10 -ml-2 rounded-full text-white/90 hover:text-white hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>

              {renderDemoSegmentBar(1, true)}

              <button
                type="button"
                onClick={handleSkipDemoToSignup}
                className="text-[13px] font-semibold text-white/75 hover:text-white px-1 py-2 shrink-0 cursor-pointer transition-colors"
              >
                건너뛰기
              </button>
            </div>

            {/* Headline & Subtitle */}
            <div className="px-6 pt-3 pb-4 text-center shrink-0 min-h-[78px] flex flex-col justify-center">
              <AnimatePresence mode="wait">
                {!isDemoScanning ? (
                  <motion.div
                    key="demo-cam-copy"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.18 }}
                  >
                    <h2 className="text-[24px] font-bold text-white tracking-[-0.02em]">
                      찍어 보세요
                    </h2>
                    <p className="text-[13.5px] text-white/65 mt-1">
                      샘플 사진이에요. 아래 버튼을 눌러요
                    </p>
                  </motion.div>
                ) : (
                  <motion.div
                    key="demo-scan-copy"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.18 }}
                  >
                    <h2 className="text-[24px] font-bold text-white tracking-[-0.02em]">
                      어떤 생물일까요?
                    </h2>
                    <p className="text-[13.5px] text-white/65 mt-1">샘플 사진이에요</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Square Cosmos Sample Viewfinder + Lime Laser Sweep */}
            <div className="relative w-full aspect-square bg-[#121512] overflow-hidden shrink-0">
              <img
                src={yellowCosmosPhoto}
                alt="노랑코스모스 샘플 화면"
                className="w-full h-full object-cover object-[50%_78%]"
              />

              {isDemoScanning && (
                <>
                  <div className="absolute inset-0 bg-black/15 pointer-events-none" />
                  <motion.div
                    initial={{ top: '10%' }}
                    animate={{ top: ['10%', '88%', '24%'] }}
                    transition={{ duration: 1.15, ease: 'easeInOut' }}
                    className="absolute left-0 right-0 pointer-events-none"
                  >
                    <div className="w-full h-[2.5px] bg-[#b5f249] shadow-[0_0_16px_4px_rgba(181,242,73,0.9)]" />
                    <div className="w-full h-12 -mt-12 bg-gradient-to-t from-[#b5f249]/25 to-transparent" />
                  </motion.div>
                </>
              )}
            </div>

            {/* Bottom Single Tactile Shutter Button -> Status Text */}
            <div className="flex-1 flex items-center justify-center px-6 pb-6 min-h-[116px]">
              <AnimatePresence mode="wait">
                {!isDemoScanning ? (
                  <motion.button
                    key="demo-shutter-btn"
                    type="button"
                    initial={{ opacity: 0, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.92 }}
                    onClick={handleDemoShutter}
                    className="w-[72px] h-[72px] rounded-full border-[3px] border-white p-[4px] flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
                    aria-label="샘플 촬영"
                  >
                    <span className="w-full h-full rounded-full bg-white block" />
                  </motion.button>
                ) : (
                  <motion.p
                    key="demo-scanning-label"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="text-[15px] font-bold text-white tracking-[-0.01em]"
                  >
                    생물을 찾고 있어요
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        )}

        {/* ================= 4a · 이름 알려주기 (노랑코스모스) ================= */}
        {step === 'demo_reveal' && (
          <motion.div
            key="a02d-demo-reveal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="w-full h-full max-w-md mx-auto bg-[#fbfbfb] flex flex-col justify-between px-5 pb-8"
          >
            {/* Top Bar: < | 4-Segment Progress (2/4) | 건너뛰기 */}
            <div className="pt-3.5 pb-2 flex items-center gap-3 shrink-0 -mx-1">
              <button
                type="button"
                onClick={() => {
                  setRevealManualPause(false);
                  setStep('demo_camera');
                }}
                className="w-10 h-10 -ml-1 rounded-full text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center cursor-pointer transition-colors"
                aria-label="뒤로"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              {renderDemoSegmentBar(2, false)}

              <button
                type="button"
                onClick={handleSkipDemoToSignup}
                className="text-[13px] font-semibold text-[#7b8379] hover:text-[#202320] px-1 py-2 shrink-0 cursor-pointer transition-colors"
              >
                건너뛰기
              </button>
            </div>

            <div className="my-auto py-4 flex flex-col items-center text-center">
              <p className="text-[13px] font-semibold text-[#8c948a]">찾았어요</p>
              <h2 className="text-[26px] font-bold text-[#202320] tracking-[-0.025em] mt-1">
                노랑코스모스
              </h2>
              <p className="text-[13.5px] text-[#626961] mt-1.5">
                도감 카드로 만들고 있어요
              </p>

              <motion.button
                type="button"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.3 }}
                onClick={() => {
                  setRevealManualPause(false);
                  setStep('demo_card');
                }}
                className="mt-9 w-full max-w-[292px] aspect-square rounded-[24px] overflow-hidden bg-[#1e2619] shadow-[0_14px_34px_rgba(32,35,32,0.1)] cursor-pointer focus:outline-none"
                aria-label="도감 카드 만들기 계속하기"
              >
                <img
                  src={yellowCosmosPhoto}
                  alt="노랑코스모스"
                  className="w-full h-full object-cover object-[50%_78%]"
                />
              </motion.button>
            </div>

            <div className="h-14 shrink-0 flex items-center justify-center">
              {revealManualPause && (
                <button
                  type="button"
                  onClick={() => {
                    setRevealManualPause(false);
                    setStep('demo_card');
                  }}
                  className="w-full h-14 bg-black hover:bg-[#202320] text-white rounded-xl text-[15px] font-bold transition-all active:scale-[0.99] cursor-pointer"
                >
                  도감 카드 보기
                </button>
              )}
            </div>
          </motion.div>
        )}

        {/* ================= 4b · 첫 카드 — 누끼 도감 스티커 완성 ================= */}
        {step === 'demo_card' && (
          <motion.div
            key="a02e-demo-card"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="w-full h-full max-w-md mx-auto bg-[#fbfbfb] flex flex-col justify-between px-5 pb-8"
          >
            {/* Top Bar: < | 4-Segment Progress (3/4) | 건너뛰기 */}
            <div className="pt-3.5 pb-2 flex items-center gap-3 shrink-0 -mx-1">
              <button
                type="button"
                onClick={() => {
                  setRevealManualPause(true);
                  setStep('demo_reveal');
                }}
                className="w-10 h-10 -ml-1 rounded-full text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center cursor-pointer transition-colors"
                aria-label="뒤로"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              {renderDemoSegmentBar(3, false)}

              <button
                type="button"
                onClick={handleSkipDemoToSignup}
                className="text-[13px] font-semibold text-[#7b8379] hover:text-[#202320] px-1 py-2 shrink-0 cursor-pointer transition-colors"
              >
                건너뛰기
              </button>
            </div>

            <div className="my-auto py-4 flex flex-col items-center text-center">
              <h2 className="text-[26px] font-bold text-[#202320] tracking-[-0.025em]">
                도감 카드가 돼요
              </h2>
              <p className="text-[13.5px] text-[#626961] mt-1.5">
                가입하면 내가 찍은 사진으로 만들어져요
              </p>

              {/* Die-cut cosmos sticker on clean light gray stage */}
              <div className="mt-9 w-full max-w-[292px] aspect-square rounded-[24px] bg-[#f5f6f5] flex items-center justify-center p-5 overflow-hidden">
                <motion.img
                  src={cosmosStickerUrl || yellowCosmosPhoto}
                  alt="노랑코스모스 스티커 도감 카드"
                  initial={{ scale: 0.88, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', damping: 20, stiffness: 260 }}
                  className={
                    cosmosStickerUrl
                      ? 'max-w-[88%] max-h-[92%] w-auto h-auto object-contain'
                      : 'w-44 h-44 rounded-full object-cover object-[50%_78%] ring-4 ring-white shadow-md'
                  }
                />
              </div>
            </div>

            <div className="shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSkippedDemo(false);
                  setStep('terms_age');
                }}
                className="w-full h-14 bg-black hover:bg-[#202320] text-white rounded-xl text-[15px] font-bold transition-all active:scale-[0.99] cursor-pointer"
              >
                가입하고 내 도감 만들기
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-09: 서비스 이용 동의 ================= */}
        {step === 'terms_age' && (
          <motion.div
            key="a09-terms-age"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between overflow-hidden"
          >
            <div className="shrink-0 bg-[#fbfbfb]">
              <div className="px-4 pt-3.5 pb-2 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setStep(enteredViaDemo && !skippedDemo ? 'demo_card' : 'preview')}
                  className="w-10 h-10 -ml-2 rounded-full text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                {enteredViaDemo ? renderDemoSegmentBar(4, false) : <div className="flex-1" />}
                <div className="w-10 shrink-0" />
              </div>
              {!enteredViaDemo && (
                <div className="w-full h-[2px] bg-[#e6e9e5]">
                  <div className="h-full bg-black transition-all duration-300" style={{ width: '14%' }} />
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-4 pt-5 pb-6 flex flex-col justify-between">
              <div className="space-y-6">
                <div>
                  <h2 className="text-[26px] font-bold text-[#202320] tracking-[-0.02em]">
                    서비스 이용 동의
                  </h2>
                  <p className="text-[14px] text-[#626961] mt-1">
                    시작하기 전에 동의가 필요해요
                  </p>
                </div>

                {/* Agree All Box — initially unchecked */}
                <button
                  type="button"
                  onClick={handleToggleAgreeAll}
                  className="w-full p-4 rounded-2xl bg-[#f4f5f4] flex items-center gap-3 text-left cursor-pointer"
                >
                  <span
                    className={`w-5 h-5 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                      agreeAll ? 'bg-black text-white' : 'bg-[#b7bdb5] text-white'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                  <span className="text-[16px] font-bold text-[#202320]">약관 모두 동의하기</span>
                </button>

                {/* Individual Terms — all initially unchecked */}
                <div className="space-y-4 px-1">
                  {/* 1. 필수 회원 이용약관 (opens A-10) */}
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setAgreeTerms(!agreeTerms)}
                      className="flex items-center gap-3 text-left cursor-pointer flex-1 py-1"
                    >
                      <Check
                        className={`w-4 h-4 stroke-[2.6] shrink-0 transition-colors ${
                          agreeTerms ? 'text-black' : 'text-[#d2d7d1]'
                        }`}
                      />
                      <span className="text-[13px] font-semibold text-[#8c948a]">필수</span>
                      <span className="text-[15px] text-[#202320]">회원 이용약관</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLegalModal('terms')}
                      className="p-1.5 text-[#202320] hover:bg-[#f4f5f4] rounded-lg cursor-pointer"
                      aria-label="회원 이용약관 전문 보기"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  {/* 2. 필수 개인정보 수집/이용 (opens A-11) */}
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setAgreePrivacy(!agreePrivacy)}
                      className="flex items-center gap-3 text-left cursor-pointer flex-1 py-1"
                    >
                      <Check
                        className={`w-4 h-4 stroke-[2.6] shrink-0 transition-colors ${
                          agreePrivacy ? 'text-black' : 'text-[#d2d7d1]'
                        }`}
                      />
                      <span className="text-[13px] font-semibold text-[#8c948a]">필수</span>
                      <span className="text-[15px] text-[#202320]">개인정보 수집/이용</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLegalModal('privacy')}
                      className="p-1.5 text-[#202320] hover:bg-[#f4f5f4] rounded-lg cursor-pointer"
                      aria-label="개인정보 수집/이용 전문 보기"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  {/* 3. 선택 위치기반 서비스 이용약관 */}
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setAgreeLocation(!agreeLocation)}
                      className="flex items-center gap-3 text-left cursor-pointer flex-1 py-1"
                    >
                      <Check
                        className={`w-4 h-4 stroke-[2.6] shrink-0 transition-colors ${
                          agreeLocation ? 'text-black' : 'text-[#d2d7d1]'
                        }`}
                      />
                      <span className="text-[13px] font-semibold text-[#8c948a]">선택</span>
                      <span className="text-[15px] text-[#202320]">위치기반 서비스 이용약관</span>
                    </button>
                  </div>

                  {/* 4. 선택 마케팅 정보 수신 동의 */}
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setAgreeMarketing(!agreeMarketing)}
                      className="flex items-center gap-3 text-left cursor-pointer flex-1 py-1"
                    >
                      <Check
                        className={`w-4 h-4 stroke-[2.6] shrink-0 transition-colors ${
                          agreeMarketing ? 'text-black' : 'text-[#d2d7d1]'
                        }`}
                      />
                      <span className="text-[13px] font-semibold text-[#8c948a]">선택</span>
                      <span className="text-[15px] text-[#202320]">마케팅 정보 수신 동의</span>
                    </button>
                  </div>
                </div>
              </div>

              <p className="text-[12px] text-[#8c948a] leading-relaxed pt-6">
                선택 항목에 동의하지 않아도 기본 서비스는 이용할 수 있어요.
              </p>
            </div>

            <div className="px-4 pb-6 pt-2 bg-[#fbfbfb] shrink-0">
              <button
                type="button"
                disabled={!agreeTerms || !agreePrivacy}
                onClick={handleTermsContinue}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] disabled:bg-[#e8e8e8] disabled:text-[#a5aca4] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                동의하고 계속하기
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-13 / A-13b / A-13d: 생년월일 입력 ================= */}
        {step === 'birthdate' && (
          <motion.div
            key="a13-birthdate"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between overflow-hidden bg-[#fbfbfb]"
          >
            {renderProgressHeader(1, () => setStep('terms_age'), 7)}

            <div className="flex-1 px-4 pt-6 pb-4 flex flex-col justify-between">
              <div className="space-y-7">
                <div>
                  <h2 className="text-[24px] font-bold text-[#202320] tracking-[-0.02em]">
                    생년월일을 알려 주세요
                  </h2>
                  <p className="text-[13px] text-[#626961] mt-1.5">
                    나이에 맞는 안전한 탐험 환경을 준비할게요
                  </p>
                </div>

                <div>
                  <span className="text-[13px] font-semibold text-[#8c948a] block mb-2">
                    생년월일
                  </span>
                  <div
                    className={`py-2.5 border-b flex items-center text-[22px] font-bold tracking-[0.02em] transition-colors ${
                      birthError
                        ? 'border-[#dc2626]'
                        : birthDigits.length > 0
                        ? 'border-black'
                        : 'border-[#e6e9e5]'
                    }`}
                  >
                    <span
                      className={`inline-block w-[2px] h-[22px] mr-0.5 rounded-full ${
                        birthError ? 'bg-[#dc2626]' : 'bg-[#202320] animate-pulse'
                      }`}
                    />
                    {birthDigits.length === 0 ? (
                      <span className="text-[#8c948a] font-bold">YYYY.MM.DD</span>
                    ) : (
                      <span className="text-[#202320] tabular-nums">
                        {formatBirthDisplay(birthDigits)}
                      </span>
                    )}
                  </div>
                  {birthError && (
                    <p className="text-[12px] font-semibold text-[#dc2626] mt-2">
                      {birthError}
                    </p>
                  )}
                </div>
              </div>

              <div className="pt-4">
                <button
                  type="button"
                  disabled={!birthValidation.valid}
                  onClick={handleBirthSubmit}
                  className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] disabled:bg-[#e8e8e8] disabled:text-[#a5aca4] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  다음
                </button>
              </div>
            </div>

            {/* Custom 3x4 Numeric Keypad matching A-13 */}
            <div className="bg-[#dcdfe4] px-2.5 pt-2.5 pb-6 rounded-t-[20px] grid grid-cols-3 gap-2 shrink-0">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => handleBirthDigitPress(digit)}
                  className="h-12 rounded-[10px] bg-white hover:bg-[#f4f5f4] active:bg-[#e8eae7] text-[22px] font-medium text-[#202320] shadow-[0_1px_0_rgba(0,0,0,0.16)] flex items-center justify-center transition-colors cursor-pointer"
                >
                  {digit}
                </button>
              ))}
              <div />
              <button
                type="button"
                onClick={() => handleBirthDigitPress('0')}
                className="h-12 rounded-[10px] bg-white hover:bg-[#f4f5f4] active:bg-[#e8eae7] text-[22px] font-medium text-[#202320] shadow-[0_1px_0_rgba(0,0,0,0.16)] flex items-center justify-center transition-colors cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                onClick={handleBirthBackspace}
                aria-label="지우기"
                className="h-12 rounded-[10px] hover:bg-black/5 active:bg-black/10 text-[#202320] flex items-center justify-center transition-colors cursor-pointer"
              >
                <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 5H20C21.1 5 22 5.9 22 7V17C22 18.1 21.1 19 20 19H9L2 12L9 5Z" />
                  <path d="M13 9.5L17.5 14" />
                  <path d="M17.5 9.5L13 14" />
                </svg>
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-09c: 보호자 정보 입력 ================= */}
        {step === 'guardian_info' && (
          <motion.form
            key="a09c-guardian-info"
            onSubmit={handleSubmitGuardianInfo}
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between overflow-hidden"
          >
            <div className="px-4 pt-3 pb-1 shrink-0">
              <button
                type="button"
                onClick={() => setStep('birthdate')}
                className="w-10 h-10 -ml-2 rounded-full text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center cursor-pointer"
                aria-label="뒤로"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pt-2 pb-6 space-y-7">
              <div>
                <h2 className="text-[24px] font-bold text-[#202320] tracking-[-0.02em]">
                  보호자 정보를 알려 주세요
                </h2>
                <p className="text-[13px] text-[#626961] mt-1">
                  만 14세 미만은 보호자의 동의가 필요해요
                </p>
              </div>

              <div className="space-y-6">
                <div>
                  <label className="text-[13px] font-semibold text-[#8c948a] block mb-1">
                    보호자 성명
                  </label>
                  <input
                    type="text"
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value)}
                    placeholder="성명"
                    className="w-full py-2.5 bg-transparent border-b border-[#e6e9e5] focus:border-black text-[18px] font-bold text-[#202320] placeholder:text-[#a5aca4] focus:outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="text-[13px] font-semibold text-[#8c948a] block mb-1">
                    보호자 이메일
                  </label>
                  <input
                    type="email"
                    value={guardianEmail}
                    onChange={(e) => {
                      setGuardianEmail(e.target.value);
                      if (guardianEmailError) setGuardianEmailError('');
                    }}
                    placeholder="guardian@email.com"
                    className={`w-full py-2.5 bg-transparent border-b text-[18px] font-bold text-[#202320] placeholder:text-[#a5aca4] focus:outline-none transition-colors ${
                      guardianEmailError ? 'border-[#ff5100]' : 'border-[#e6e9e5] focus:border-black'
                    }`}
                  />
                  {guardianEmailError && (
                    <p className="text-[12px] text-[#ff5100] font-semibold mt-1.5">
                      {guardianEmailError}
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="px-4 pb-6 pt-2 bg-[#fbfbfb] shrink-0">
              <button
                type="submit"
                disabled={!guardianName.trim() || !guardianEmail.trim()}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] disabled:bg-[#e8e8e8] disabled:text-[#a5aca4] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                동의 메일 보내기
              </button>
            </div>
          </motion.form>
        )}

        {/* ================= A-09d / A-09e / A-09f: 보호자 동의 확인 ================= */}
        {step === 'guardian_sent' && (
          <motion.div
            key="a09d-guardian-sent"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between overflow-hidden"
          >
            <div className="px-4 pt-3 pb-1 shrink-0">
              <button
                type="button"
                onClick={() => setStep('guardian_info')}
                className="w-10 h-10 -ml-2 rounded-full text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center cursor-pointer"
                aria-label="뒤로"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            </div>

            {guardianStatus === 'sent' && (
              <>
                <div className="flex-1 overflow-y-auto px-4 py-6 flex flex-col items-center justify-center text-center space-y-5">
                  <div className="w-16 h-16 rounded-full bg-[#f4fbdd] border border-[#c4eb43] text-[#6d8911] flex items-center justify-center">
                    <Mail className="w-7 h-7" />
                  </div>
                  <div className="space-y-2">
                    <span className="inline-block px-3 py-1 rounded-full bg-[#f4f5f4] text-[12px] font-bold text-[#626961]">
                      동의 대기 중
                    </span>
                    <h2 className="text-[24px] font-bold text-[#202320] tracking-[-0.02em]">
                      동의 메일을 보냈어요
                    </h2>
                    <p className="text-[14px] text-[#626961] leading-relaxed">
                      <strong className="text-[#202320]">{guardianEmail}</strong>으로 보낸 메일에서<br />
                      {guardianName}님의 동의 확인을 완료해 주세요
                    </p>
                  </div>

                  {guardianResendNotice && (
                    <div className="px-3.5 py-2 rounded-xl bg-[#f4fbdd] border border-[#c4eb43] text-[12px] font-semibold text-[#6d8911]">
                      동의 메일을 다시 보냈어요
                    </div>
                  )}

                  <div className="flex items-center justify-center gap-4 pt-1">
                    <button
                      type="button"
                      onClick={() => setGuardianResendNotice(true)}
                      className="text-[13px] font-bold text-[#202320] underline cursor-pointer"
                    >
                      메일 다시 보내기
                    </button>
                    <span className="text-[#d2d7d1]">|</span>
                    <button
                      type="button"
                      onClick={() => setStep('guardian_info')}
                      className="text-[13px] font-semibold text-[#626961] hover:text-[#202320] cursor-pointer"
                    >
                      이메일 바꾸기
                    </button>
                  </div>
                </div>

                <div className="px-4 pb-6 pt-2 space-y-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setGuardianStatus('confirmed')}
                    className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] text-white text-[15px] font-bold cursor-pointer"
                  >
                    보호자 동의 완료 확인
                  </button>
                  <button
                    type="button"
                    onClick={() => setGuardianStatus('failed')}
                    className="w-full py-2 text-center text-[13px] text-[#8c948a] hover:text-[#202320] font-semibold cursor-pointer"
                  >
                    동의 거절 · 만료 시 안내 보기
                  </button>
                </div>
              </>
            )}

            {guardianStatus === 'confirmed' && (
              <>
                <div className="flex-1 overflow-y-auto px-4 pt-2 pb-6 space-y-5">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-full bg-[#f4fbdd] border border-[#c4eb43] text-[#6d8911] flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-6 h-6" />
                    </div>
                    <div>
                      <h2 className="text-[22px] font-bold text-[#202320] tracking-[-0.02em]">
                        보호자 동의가 완료되었어요
                      </h2>
                      <p className="text-[13px] text-[#626961]">
                        {guardianName}님({guardianEmail}) 확인 완료
                      </p>
                    </div>
                  </div>

                  <div className="bg-white rounded-[20px] border border-[#e6e9e5] p-4 space-y-3">
                    {GUARDIAN_CONSENT_CHECKLIST.map((item) => (
                      <div key={item} className="flex items-start gap-2.5">
                        <span className="w-5 h-5 rounded-full bg-[#f4fbdd] text-[#6d8911] flex items-center justify-center shrink-0 mt-0.5">
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </span>
                        <span className="text-[13px] text-[#202320] leading-snug">{item}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="px-4 pb-6 pt-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleConfirmGuardianConsent}
                    className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] text-white text-[15px] font-bold cursor-pointer"
                  >
                    계속하기
                  </button>
                </div>
              </>
            )}

            {guardianStatus === 'failed' && (
              <>
                <div className="flex-1 overflow-y-auto px-4 py-6 flex flex-col items-center justify-center text-center space-y-4">
                  <div className="w-16 h-16 rounded-full bg-[#fff1eb] text-[#ff5100] flex items-center justify-center">
                    <AlertCircle className="w-7 h-7" />
                  </div>
                  <div className="space-y-1.5">
                    <h2 className="text-[22px] font-bold text-[#202320]">
                      보호자 동의를 받지 못했어요
                    </h2>
                    <p className="text-[14px] text-[#626961] leading-relaxed">
                      동의 링크가 만료되었거나 거절되었어요.<br />
                      이메일을 다시 확인하거나 가입을 취소할 수 있어요.
                    </p>
                  </div>
                </div>

                <div className="px-4 pb-6 pt-2 space-y-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setGuardianStatus('sent');
                      setStep('guardian_info');
                    }}
                    className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] text-white text-[15px] font-bold cursor-pointer"
                  >
                    보호자 정보 다시 입력하기
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelUnder14Signup}
                    className="w-full h-12 rounded-xl bg-white border border-[#e6e9e5] text-[#ff5100] text-[14px] font-bold cursor-pointer"
                  >
                    가입 취소하기
                  </button>
                </div>
              </>
            )}
          </motion.div>
        )}

        {/* ================= A-04 / A-04b / A-04d / A-04f: 닉네임과 캐릭터 ================= */}
        {step === 'nickname' && (
          <motion.div
            key="a04-nickname"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between overflow-hidden"
          >
            {renderProgressHeader(
              2,
              () => setStep(signupAgeGroup === 'under14' ? 'guardian_sent' : 'birthdate'),
              7
            )}

            <div className="flex-1 overflow-y-auto px-4 pt-6 pb-6 space-y-7">
              <div>
                <h2 className="text-[24px] font-bold text-[#202320] tracking-[-0.02em]">
                  닉네임과 캐릭터를 정해 주세요
                </h2>
                <p className="text-[13px] text-[#626961] mt-1">
                  탐험맵과 댓글에 함께 보여요
                </p>
              </div>

              <div>
                <div className="flex items-end gap-4">
                  <button
                    type="button"
                    onClick={() => setIsCharacterSheetOpen(true)}
                    className="relative shrink-0 group cursor-pointer focus:outline-none"
                    aria-label="캐릭터 고르기"
                  >
                    <CharacterAvatar
                      characterId={characterId}
                      skinTone={skinTone}
                      sizeClass="w-14 h-14"
                    />
                    <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-white border border-[#e6e9e5] shadow-xs flex items-center justify-center text-[#202320] group-hover:scale-105 transition-transform">
                      <Pencil className="w-3 h-3" />
                    </span>
                  </button>

                  <div className="flex-1 min-w-0">
                    <label className="text-[12.5px] font-semibold text-[#8c948a] block mb-1">
                      닉네임
                    </label>
                    <div
                      className={`flex items-center gap-2 border-b pb-2 transition-colors ${
                        nicknameError
                          ? 'border-[#dc2626]'
                          : 'border-[#e6e9e5] focus-within:border-black'
                      }`}
                    >
                      <input
                        type="text"
                        maxLength={12}
                        value={nickname}
                        onChange={(e) => {
                          const v = e.target.value;
                          setNickname(v);
                          if (nicknameError) setNicknameError(validateNickname(v));
                        }}
                        placeholder="모아로그 닉네임"
                        autoFocus
                        className="w-full bg-transparent text-[20px] font-bold text-[#202320] placeholder:text-[#a5aca4] focus:outline-none"
                      />
                      {nickname.length > 0 && (
                        <span className="text-[12.5px] tabular-nums text-[#8c948a] shrink-0">
                          <strong className="text-[#202320]">{nickname.length}</strong>/12
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {nicknameError && (
                  <p className="text-[12px] font-semibold text-[#dc2626] mt-2">
                    {nicknameError}
                  </p>
                )}
              </div>

              {signupAgeGroup !== 'under14' && (
                <div className="pt-1 space-y-1.5">
                  <label className="text-[12.5px] font-semibold text-[#8c948a] block">
                    친구 초대 코드 <span className="font-normal">· 선택 (첫 기록 시 +1칸)</span>
                  </label>
                  <input
                    type="text"
                    maxLength={12}
                    value={referralInput}
                    onChange={(e) => {
                      setReferralInput(e.target.value.toUpperCase());
                      if (referralError) setReferralError('');
                    }}
                    placeholder="예: MOA-AB12"
                    className={`w-full py-2 bg-transparent border-b text-[15px] font-mono font-bold text-[#202320] placeholder:text-[#a5aca4] focus:outline-none transition-colors ${
                      referralError ? 'border-[#dc2626]' : 'border-[#e6e9e5] focus:border-black'
                    }`}
                  />
                  {referralError ? (
                    <p className="text-[12px] font-semibold text-[#dc2626]">{referralError}</p>
                  ) : referralInput.trim() && isValidReferralCodeFormat(referralInput.trim()) ? (
                    <p className="text-[12px] font-semibold text-[#6d8911]">
                      출시 이벤트 초대 코드 적용됨 · 첫 생물 1종 기록 시 +1칸 증정
                    </p>
                  ) : null}
                </div>
              )}
            </div>

            <div className="px-4 pb-6 pt-2 bg-[#fbfbfb] shrink-0">
              <button
                type="button"
                disabled={!nickname.trim()}
                onClick={handleNicknameSubmit}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] disabled:bg-[#e8e8e8] disabled:text-[#a5aca4] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                계속하기
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-18 / A-18c: 유형 질문 1 · 가고 싶은 곳 ================= */}
        {step === 'quiz_place' && (
          <motion.div
            key="a18-quiz-place"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between overflow-hidden"
          >
            {renderProgressHeader(3, () => setStep('nickname'), 7)}

            <div className="px-4 pt-5 pb-3 shrink-0">
              <h2 className="text-[23px] font-bold text-[#202320] tracking-[-0.02em]">
                주말에 놀러 간다면 어디가 끌려요?
              </h2>
              <p className="text-[13px] text-[#626961] mt-1">
                1 / 3 · 마음이 가는 곳 하나만 골라 주세요
              </p>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-2.5">
              {QUIZ_PLACE_OPTIONS.map((opt) => {
                const isSelected = quizPlaceId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setQuizPlaceId(opt.id);
                      if (opt.locationTag) {
                        setSelectedLocations([opt.locationTag]);
                      }
                    }}
                    className={`w-full px-4 py-3.5 rounded-[18px] bg-white text-left flex items-center gap-3.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'border-2 border-black'
                        : 'border border-[#e6e9e5] hover:border-[#d2d7d1]'
                    }`}
                  >
                    <div className="w-11 h-11 rounded-xl bg-[#f4f5f4] flex items-center justify-center shrink-0">
                      {renderQuizOptionIcon(opt.icon)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-[15px] font-bold text-[#202320]">{opt.title}</h3>
                      <p className="text-[12.5px] text-[#7b8379] mt-0.5">{opt.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="px-4 pb-6 pt-2 bg-[#fbfbfb] shrink-0 border-t border-[#f4f5f4]">
              <button
                type="button"
                disabled={!quizPlaceId}
                onClick={() => setStep('quiz_moment')}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] disabled:bg-[#e8e8e8] disabled:text-[#a5aca4] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                계속하기
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-19: 유형 질문 2 · 발걸음이 멈춘 이유 ================= */}
        {step === 'quiz_moment' && (
          <motion.div
            key="a19-quiz-moment"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between overflow-hidden"
          >
            {renderProgressHeader(4, () => setStep('quiz_place'), 7)}

            <div className="px-4 pt-5 pb-3 shrink-0">
              <h2 className="text-[23px] font-bold text-[#202320] tracking-[-0.02em]">
                산책하다 문득 멈춰 선 이유는?
              </h2>
              <p className="text-[13px] text-[#626961] mt-1">
                2 / 3 · 고민하지 말고 직감으로 골라 보세요
              </p>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-2.5">
              {QUIZ_MOMENT_OPTIONS.map((opt) => {
                const isSelected = quizMomentId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setQuizMomentId(opt.id)}
                    className={`w-full px-4 py-3.5 rounded-[18px] bg-white text-left flex items-center gap-3.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'border-2 border-black'
                        : 'border border-[#e6e9e5] hover:border-[#d2d7d1]'
                    }`}
                  >
                    <div className="w-11 h-11 rounded-xl bg-[#f4f5f4] flex items-center justify-center shrink-0">
                      {renderQuizOptionIcon(opt.icon)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-[15px] font-bold text-[#202320]">{opt.title}</h3>
                      <p className="text-[12.5px] text-[#7b8379] mt-0.5">{opt.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="px-4 pb-6 pt-2 bg-[#fbfbfb] shrink-0 border-t border-[#f4f5f4]">
              <button
                type="button"
                disabled={!quizMomentId}
                onClick={() => setStep('quiz_rain')}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] disabled:bg-[#e8e8e8] disabled:text-[#a5aca4] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                계속하기
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-20: 유형 질문 3 · 비 그친 오후 ================= */}
        {step === 'quiz_rain' && (
          <motion.div
            key="a20-quiz-rain"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between overflow-hidden"
          >
            {renderProgressHeader(5, () => setStep('quiz_moment'), 7)}

            <div className="px-4 pt-5 pb-3 shrink-0">
              <h2 className="text-[23px] font-bold text-[#202320] tracking-[-0.02em]">
                비가 그친 오후, 어떤 산책을 할까요?
              </h2>
              <p className="text-[13px] text-[#626961] mt-1">
                3 / 3 · 마음이 가는 걸 골라 주세요
              </p>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-2.5">
              {QUIZ_RAIN_OPTIONS.map((opt) => {
                const isSelected = quizRainId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setQuizRainId(opt.id)}
                    className={`w-full px-4 py-3.5 rounded-[18px] bg-white text-left flex items-center gap-3.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'border-2 border-black'
                        : 'border border-[#e6e9e5] hover:border-[#d2d7d1]'
                    }`}
                  >
                    <div className="w-11 h-11 rounded-xl bg-[#f4f5f4] flex items-center justify-center shrink-0">
                      {renderQuizOptionIcon(opt.icon)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-[15px] font-bold text-[#202320]">{opt.title}</h3>
                      <p className="text-[12.5px] text-[#7b8379] mt-0.5">{opt.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="px-4 pb-6 pt-2 bg-[#fbfbfb] shrink-0 border-t border-[#f4f5f4]">
              <button
                type="button"
                disabled={!quizRainId}
                onClick={() => {
                  const result = computeQuizPersonaResult(quizPlaceId, quizMomentId, quizRainId);
                  setSelectedPersona(result.persona);
                  setQuizReason(result.reason);
                  setCameFromManualPersona(false);
                  setStep('quiz_result');
                }}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] disabled:bg-[#e8e8e8] disabled:text-[#a5aca4] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                결과 보기
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-21: 유형 결과 ================= */}
        {step === 'quiz_result' && (
          <motion.div
            key="a21-quiz-result"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between bg-[#fbfbfb] overflow-hidden"
          >
            <div className="shrink-0 bg-[#fbfbfb]">
              <div className="px-4 pt-3 pb-2.5">
                <button
                  type="button"
                  onClick={() => setStep('quiz_rain')}
                  className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] shadow-2xs text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              </div>
              <div className="w-full h-[2px] bg-[#e6e9e5]">
                <div className="h-full bg-black transition-all duration-300" style={{ width: '86%' }} />
              </div>
            </div>

            <div className="flex-1 flex items-center justify-center px-5 py-6">
              <div className="w-full bg-white rounded-[28px] border border-[#f0f2ef] shadow-[0_10px_30px_rgba(20,24,20,0.04)] px-6 py-11 flex flex-col items-center text-center">
                <PersonaBadgeIcon persona={selectedPersona || 'general'} size="lg" />
                <p className="text-[13px] font-medium text-[#7b8379] mt-6">당신은</p>
                <h2 className="text-[22px] font-bold text-[#202320] tracking-[-0.02em] mt-1">
                  {activePersonaProfile.title}
                </h2>
                <p className="text-[13.5px] text-[#626961] mt-2 leading-relaxed">
                  {quizReason || activePersonaProfile.description}
                </p>
              </div>
            </div>

            <div className="px-4 pb-6 pt-2 space-y-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setCameFromManualPersona(false);
                  setStep('permissions');
                }}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] text-white text-[15px] font-bold transition-colors cursor-pointer"
              >
                이 유형으로 시작하기
              </button>
              <button
                type="button"
                onClick={() => setStep('persona')}
                className="w-full py-2 text-center text-[14px] text-[#626961] hover:text-[#202320] font-semibold cursor-pointer"
              >
                다른 유형 고르기
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-07 / A-07c: 탐험가 유형 직접 고르기 (9종) ================= */}
        {step === 'persona' && (
          <motion.div
            key="a07-persona"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between overflow-hidden"
          >
            {renderProgressHeader(6, () => setStep('quiz_result'), 7)}

            <div className="px-4 pt-5 pb-3 shrink-0">
              <h2 className="text-[24px] font-bold text-[#202320] tracking-[-0.02em]">
                당신의 탐험가 유형은 무엇인가요
              </h2>
              <p className="text-[13px] text-[#626961] mt-1">
                내 칭호에서 언제든 바꿀 수 있어요
              </p>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-2.5">
              {Object.values(NATURALIST_PERSONAS).map((p) => {
                const isSelected = selectedPersona === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPersona(p.id)}
                    className={`w-full px-4 py-3.5 rounded-[18px] bg-white text-left flex items-center gap-3.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'border-2 border-black'
                        : 'border border-[#e6e9e5] hover:border-[#d2d7d1]'
                    }`}
                  >
                    <PersonaBadgeIcon persona={p.id} size="md" />
                    <div className="flex-1 min-w-0">
                      <h3 className="text-[15px] font-bold text-[#202320]">{p.title}</h3>
                      <p className="text-[12.5px] text-[#8c948a] mt-0.5 truncate">{p.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="px-4 pb-6 pt-2 space-y-2.5 bg-[#fbfbfb] shrink-0 border-t border-[#f4f5f4]">
              <button
                type="button"
                disabled={!selectedPersona}
                onClick={() => {
                  setCameFromManualPersona(true);
                  setStep('permissions');
                }}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] disabled:bg-[#e8e8e8] disabled:text-[#a5aca4] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                계속하기
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedPersona('general');
                  setCameFromManualPersona(true);
                  setStep('permissions');
                }}
                className="w-full py-2 text-center text-[14px] text-[#8c948a] hover:text-[#202320] font-semibold cursor-pointer"
              >
                건너뛰기
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-08: 권한 안내 (OS 팝업 미호출) ================= */}
        {step === 'permissions' && (
          <motion.div
            key="a08-permissions"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between overflow-hidden"
          >
            <div className="px-4 pt-3 pb-1 shrink-0">
              <button
                type="button"
                onClick={() => setStep(cameFromManualPersona ? 'persona' : 'quiz_result')}
                className="w-10 h-10 -ml-2 rounded-full text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center cursor-pointer"
                aria-label="뒤로"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pt-2 pb-6 space-y-7">
              <div>
                <h2 className="text-[26px] font-bold text-[#202320] tracking-[-0.02em] leading-[1.3]">
                  필요할 때 하나씩<br />물어볼게요
                </h2>
                <p className="text-[13px] text-[#626961] mt-2 leading-relaxed">
                  해당 기능 사용 시 요청해요 · 거부해도 기본 이용 가능
                </p>
              </div>

              <div className="space-y-5">
                <div className="flex items-center gap-4">
                  <div className="w-[52px] h-[52px] rounded-full bg-[#f4f5f4] flex items-center justify-center shrink-0 text-[#48525d]">
                    <Camera className="w-6 h-6" />
                  </div>
                  <div>
                    <p className="text-[15px] font-bold text-[#202320]">
                      카메라 <span className="text-[#ff5100]">(필수)</span>
                    </p>
                    <p className="text-[13px] text-[#8c948a] mt-0.5">
                      즉시 생물 식별 · 도감 등록
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <div className="w-[52px] h-[52px] rounded-full bg-[#f4f5f4] flex items-center justify-center shrink-0 text-[#5fa800]">
                    <ImageIcon className="w-6 h-6" />
                  </div>
                  <div>
                    <p className="text-[15px] font-bold text-[#202320]">사진 (선택)</p>
                    <p className="text-[13px] text-[#8c948a] mt-0.5">
                      앨범 사진 불러오기 · 도감 저장
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <div className="w-[52px] h-[52px] rounded-full bg-[#f4f5f4] flex items-center justify-center shrink-0 text-[#ef4452]">
                    <MapPin className="w-6 h-6" />
                  </div>
                  <div>
                    <p className="text-[15px] font-bold text-[#202320]">위치 정보 (선택)</p>
                    <p className="text-[13px] text-[#8c948a] mt-0.5">
                      발견 장소 기록 · 탐험맵 표시
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <div className="w-[52px] h-[52px] rounded-full bg-[#f4f5f4] flex items-center justify-center shrink-0 text-[#f2b705]">
                    <Bell className="w-6 h-6" />
                  </div>
                  <div>
                    <p className="text-[15px] font-bold text-[#202320]">알림 (선택)</p>
                    <p className="text-[13px] text-[#8c948a] mt-0.5">
                      뱃지 해금 · 출석 · 댓글 소식
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-4 pb-6 pt-2 bg-[#fbfbfb] shrink-0">
              <button
                type="button"
                onClick={() => setStep('complete')}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] text-white text-[15px] font-bold transition-colors cursor-pointer"
              >
                확인했어요
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-12: 시작 완료 (0 / 10칸) ================= */}
        {step === 'complete' && (
          <motion.div
            key="a12-complete"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between px-4 py-4 overflow-y-auto bg-[#fbfbfb]"
          >
            <div className="shrink-0 pt-1">
              <button
                type="button"
                onClick={() => setStep('permissions')}
                className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] shadow-2xs text-[#202320] flex items-center justify-center cursor-pointer"
                aria-label="뒤로"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            </div>

            <div className="my-auto py-6 flex items-center justify-center">
              <div className="w-full bg-white rounded-[28px] border border-[#f0f2ef] shadow-[0_10px_30px_rgba(20,24,20,0.04)] px-6 py-11 flex flex-col items-center text-center">
                <PersonaBadgeIcon persona={selectedPersona || 'general'} size="lg" />
                <h2 className="text-[22px] font-bold text-[#202320] tracking-[-0.02em] mt-6">
                  초보 {activePersonaProfile.title}
                </h2>
                <p className="text-[13.5px] text-[#626961] mt-1.5">
                  {nickname.trim() || pendingAccount?.nickname || '탐험가'}님, 준비가 끝났어요
                </p>
              </div>
            </div>

            <div className="space-y-4 pb-3 shrink-0">
              {/* Empty 0 / 10칸 Gauge Card */}
              <div className="bg-white rounded-[20px] border border-[#f0f2ef] shadow-2xs p-4 space-y-3">
                <div className="flex items-center justify-between text-[14px]">
                  <span className="font-bold text-[#202320]">무료 도감</span>
                  <span className="tabular-nums text-[#8c948a]">
                    <strong className="text-[#202320]">0</strong> / 10칸
                  </span>
                </div>
                <div className="grid grid-cols-10 gap-1.5">
                  {Array.from({ length: 10 }).map((_, idx) => (
                    <div key={idx} className="h-1.5 rounded-full bg-[#f4f5f4]" />
                  ))}
                </div>
                {signupAgeGroup !== 'under14' &&
                referralInput.trim() &&
                isValidReferralCodeFormat(referralInput.trim()) && (
                  <p className="text-[12px] font-semibold text-[#6d8911] pt-1 border-t border-[#f4f5f4]">
                    초대 혜택 적용 중 · 첫 기록 시 +1칸 추가
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (signupAgeGroup === 'under14') {
                    handleFinishOnboarding('lens');
                  } else {
                    setStep('paywall');
                  }
                }}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] text-white text-[15px] font-bold transition-colors cursor-pointer"
              >
                첫 생물 포착하기
              </button>
            </div>
          </motion.div>
        )}

        {/* ================= A-22: 요금제 안내 (시작 완료 뒤 · 만 14세 이상만) ================= */}
        {step === 'paywall' && (
          <motion.div
            key="a22-paywall"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="w-full h-full max-w-md mx-auto flex flex-col justify-between px-4 pt-3 pb-6 overflow-y-auto bg-[#fbfbfb]"
          >
            {/* Top Fan Stage + Top-Left Circular X Button */}
            <div className="relative pt-2 pb-1 shrink-0">
              <button
                type="button"
                onClick={() => handleFinishOnboarding('lens')}
                className="absolute top-0 left-0 z-30 w-10 h-10 rounded-full bg-white border border-[#e6e9e5] shadow-2xs text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center cursor-pointer"
                aria-label="무료로 시작하기"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="relative flex items-center justify-center h-[196px] mt-1">
                <div className="absolute bottom-2 w-[230px] h-8 rounded-full bg-[#d9ded8]/70 blur-lg pointer-events-none" />

                <div className="absolute -translate-x-[94px] translate-y-2 -rotate-[10deg] scale-[0.68] z-10 origin-bottom">
                  {renderCollectibleCard({
                    gradId: 'onbPaywallLeft',
                    badgeLabel: 'Plant · No.001',
                    badgeAccent: '#90DB3F',
                    imageSrc: yellowCosmosPhoto,
                    imagePos: 'object-[50%_78%]',
                    koreanName: '노랑코스모스',
                    scientificName: 'Cosmos sulphureus',
                    location: '서울 양재천 둔치',
                  })}
                </div>

                <div className="absolute translate-x-[94px] translate-y-2 rotate-[8deg] scale-[0.68] z-10 origin-bottom">
                  {renderCollectibleCard({
                    gradId: 'onbPaywallRight',
                    badgeLabel: 'Insect · No.008',
                    badgeAccent: '#F3C75E',
                    imageSrc: monarchButterflyPhoto,
                    koreanName: '제주왕나비',
                    scientificName: 'Danaus plexippus',
                    location: '제주 곶자왈',
                  })}
                </div>

                <div className="relative z-20 scale-[0.76] origin-center">
                  {renderCollectibleCard({
                    gradId: 'onbPaywallCenter',
                    badgeLabel: 'Bird · No.012',
                    badgeAccent: '#7BC0F8',
                    imageSrc: KINGFISHER_PHOTO,
                    koreanName: '물총새',
                    scientificName: 'Alcedo atthis',
                    location: '서울 양재천 둔치',
                    featured: true,
                  })}
                </div>
              </div>
            </div>

            {/* Headline & Benefits */}
            <div className="space-y-5 my-auto py-2">
              <div className="text-center space-y-1">
                <h2 className="text-[24px] font-bold text-[#202320] tracking-[-0.025em]">
                  만난 생물, 전부 내 도감에
                </h2>
                <p className="text-[13.5px] text-[#626961]">
                  10칸에서 멈추지 않고 계속 모아요
                </p>
              </div>

              <div className="space-y-3 px-2">
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-full bg-[#f4f5f4] flex items-center justify-center text-[#202320] shrink-0">
                    <BookOpen className="w-4 h-4" />
                  </span>
                  <span className="text-[14.5px] font-bold text-[#202320]">
                    도감 칸이 무제한이에요
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-full bg-[#f4f5f4] flex items-center justify-center text-[#202320] shrink-0">
                    <MessageCircle className="w-4 h-4" />
                  </span>
                  <span className="text-[14.5px] font-bold text-[#202320]">
                    척척박사에게 마음껏 물어봐요
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-full bg-[#f4f5f4] flex items-center justify-center text-[#202320] shrink-0">
                    <Disc className="w-4 h-4" />
                  </span>
                  <span className="text-[14.5px] font-bold text-[#202320]">
                    움직이는 순간을 Live로 남겨요
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-full bg-[#f4f5f4] flex items-center justify-center text-[#202320] shrink-0">
                    <Download className="w-4 h-4" />
                  </span>
                  <span className="text-[14.5px] font-bold text-[#202320]">
                    사진을 원본 화질로 간직해요
                  </span>
                </div>
              </div>

              {/* 3 Pricing Options */}
              <div className="grid grid-cols-3 gap-2.5 pt-2">
                {[
                  {
                    id: 'yearly' as const,
                    label: '연간',
                    price: '29,000원',
                    sub: '월 2,417원꼴',
                    badge: '27% 할인',
                  },
                  {
                    id: 'monthly' as const,
                    label: '월간',
                    price: '3,300원',
                    sub: '매달 결제',
                  },
                  {
                    id: 'lifetime' as const,
                    label: '평생',
                    price: '58,000원',
                    sub: '한 번만 결제',
                  },
                ].map((plan) => {
                  const isSelected = selectedPlan === plan.id;
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      onClick={() => setSelectedPlan(plan.id)}
                      className={`relative rounded-[18px] bg-white pt-4 pb-3.5 px-2 text-center transition-all cursor-pointer ${
                        isSelected
                          ? 'border-2 border-black shadow-xs'
                          : 'border border-[#e6e9e5] hover:border-[#c7cdc5]'
                      }`}
                    >
                      {plan.badge && (
                        <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-[#b5f249] text-[#202320] text-[10.5px] font-bold whitespace-nowrap">
                          {plan.badge}
                        </span>
                      )}
                      <p className="text-[12.5px] font-semibold text-[#626961]">{plan.label}</p>
                      <p className="text-[17px] font-bold text-[#202320] tracking-tight mt-0.5 tabular-nums">
                        {plan.price}
                      </p>
                      <p className="text-[11px] text-[#8c948a] mt-1">{plan.sub}</p>
                    </button>
                  );
                })}
              </div>

              <p className="text-[12.5px] text-[#626961] text-center">
                한 번이라도 구독하면 모은 도감은 평생 남아요
              </p>
            </div>

            <div className="space-y-2.5 pt-2 shrink-0">
              <button
                type="button"
                onClick={() => handleFinishOnboarding('lens', selectedPlan)}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] text-white text-[15px] font-bold transition-colors cursor-pointer"
              >
                {selectedPlan === 'yearly'
                  ? '연 29,000원으로 시작하기'
                  : selectedPlan === 'monthly'
                  ? '월 3,300원으로 시작하기'
                  : '58,000원으로 평생 소장하기'}
              </button>
              <p className="text-[11.5px] text-[#8c948a] text-center">
                {selectedPlan === 'yearly'
                  ? '해마다 자동 갱신 · 언제든 해지할 수 있어요'
                  : selectedPlan === 'monthly'
                  ? '매달 자동 갱신 · 언제든 해지할 수 있어요'
                  : '1회 결제로 평생 이용 · 추가 비용이 없어요'}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= A-09b: 만 14세 미만 보호 안내 시트 (A-09 위에 오버레이) ================= */}
      <AnimatePresence>
        {isUnder14SheetOpen && (
          <div
            className="fixed inset-0 z-60 bg-black/50 backdrop-blur-xs flex items-end justify-center"
            onClick={() => setIsUnder14SheetOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[28px] max-w-md w-full p-6 shadow-2xl space-y-5 pb-8 border-t border-[#e6e9e5]"
            >
              <div className="w-9 h-1 rounded-full bg-[#d2d7d1] mx-auto -mt-2" />
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <h3 className="text-[20px] font-bold text-[#202320]">만 14세 미만 이용 안내</h3>
                  <p className="text-[13px] text-[#626961]">
                    안전한 탐험을 위해 일부 커뮤니티 기능이 제한돼요
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsUnder14SheetOpen(false)}
                  className="w-9 h-9 rounded-full bg-[#f4f5f4] text-[#626961] flex items-center justify-center shrink-0 cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 rounded-[20px] bg-[#f4f5f4] space-y-2.5 text-[13px]">
                <div className="flex items-center gap-2 text-[#202320] font-semibold">
                  <Check className="w-4 h-4 text-[#6d8911] shrink-0" />
                  <span>그대로 이용: 도감 · 뱃지 · 리포트 · 기기 저장</span>
                </div>
                <div className="flex items-center gap-2 text-[#8c948a]">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>14세부터 이용: 메모 쓰기 · 프로필 공개 · 랭킹 노출</span>
                </div>
              </div>

              <p className="text-[12px] text-[#626961] leading-relaxed">
                계정을 만든 뒤 보호자 이메일로 동의를 받으면 바로 시작할 수 있어요.
              </p>

              <button
                type="button"
                onClick={handleConfirmUnder14Notice}
                className="w-full h-14 rounded-xl bg-black hover:bg-[#202320] text-white text-[15px] font-bold cursor-pointer"
              >
                확인하고 시작하기
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================= A-03 / A-03s / A-03b / A-03c / A-03d / A-03e Auth Sheet ================= */}
      <AnimatePresence>
        {authSheetMode && (
          <div
            className="fixed inset-0 z-70 bg-black/55 backdrop-blur-xs flex items-end justify-center"
            onClick={() => {
              if (authSheetMode !== 'loading') setAuthSheetMode(null);
            }}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[28px] max-w-md w-full p-6 shadow-2xl space-y-5 pb-8 border-t border-[#e6e9e5]"
            >
              <div className="w-9 h-1 rounded-full bg-[#d2d7d1] mx-auto -mt-2" />

              {(authSheetMode === 'login' || authSheetMode === 'signup_select') && (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <h4 className="text-[20px] font-bold text-[#202320]">
                        {authSheetMode === 'login'
                          ? '다시 만나서 반가워요'
                          : '어떤 계정으로 시작할까요?'}
                      </h4>
                      <p className="text-[13px] text-[#626961]">
                        {authSheetMode === 'login'
                          ? '가입했던 계정으로 로그인해 주세요'
                          : '계정을 연결하면 도감과 기록이 안전하게 보관돼요'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAuthSheetMode(null)}
                      className="w-9 h-9 rounded-full bg-[#f4f5f4] text-[#626961] hover:text-[#202320] flex items-center justify-center shrink-0 cursor-pointer"
                      aria-label="닫기"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => handleSelectAuthProvider('google', authSheetMode)}
                      className="w-full h-14 px-4 rounded-xl border border-[#e6e9e5] bg-white hover:bg-[#f4f5f4] text-[#202320] text-[15px] font-bold flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                    >
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                        <path
                          fill="#4285F4"
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                        />
                      </svg>
                      <span>Google로 계속하기</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectAuthProvider('apple', authSheetMode)}
                      className="w-full h-14 px-4 rounded-xl bg-black hover:bg-[#202320] text-white text-[15px] font-bold flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                    >
                      <span className="text-base leading-none"></span>
                      <span>Apple로 계속하기</span>
                    </button>
                  </div>

                  <p className="text-[12px] text-[#8c948a] text-center">
                    {authSheetMode === 'login'
                      ? '로그인하면 내 도감과 모든 기록을 바로 불러와요'
                      : '선택한 계정으로 보호자 확인 및 도감 저장을 진행해요'}
                  </p>
                </>
              )}

              {authSheetMode === 'loading' && (
                <div className="py-10 flex flex-col items-center text-center space-y-3">
                  <div className="w-10 h-10 rounded-full border-3 border-black border-t-transparent animate-spin" />
                  <p className="text-[18px] font-bold text-[#202320]">{authLoadingText}</p>
                  <p className="text-[13px] text-[#8c948a]">잠시만 기다려 주세요</p>
                </div>
              )}

              {authSheetMode === 'error' && (
                <div className="py-4 text-center space-y-4">
                  <div className="w-12 h-12 rounded-full bg-[#fff1eb] text-[#ff5100] flex items-center justify-center mx-auto">
                    <AlertCircle className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-[18px] font-bold text-[#202320]">로그인하지 못했어요</h4>
                    <p className="text-[13px] text-[#626961]">다시 시도해 주세요</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAuthSheetMode('login')}
                    className="w-full h-13 rounded-xl bg-black text-white text-[14px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>다시 시도</span>
                  </button>
                </div>
              )}

              {authSheetMode === 'already_registered' && (
                <div className="py-4 text-center space-y-4">
                  <h4 className="text-[18px] font-bold text-[#202320]">이미 가입한 계정이에요</h4>
                  <p className="text-[13px] text-[#626961]">
                    기존 도감과 기록으로 바로 들어갈까요?
                  </p>
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => handleSelectAuthProvider(lastTriedProvider, 'login')}
                      className="w-full h-13 rounded-xl bg-black text-white text-[14px] font-bold cursor-pointer"
                    >
                      기존 계정으로 로그인
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthSheetMode('signup_select')}
                      className="w-full py-2 text-[13px] text-[#8c948a] font-semibold cursor-pointer"
                    >
                      다른 계정 고르기
                    </button>
                  </div>
                </div>
              )}

              {authSheetMode === 'expired' && (
                <div className="py-4 text-center space-y-4">
                  <h4 className="text-[18px] font-bold text-[#202320]">로그인이 만료되었어요</h4>
                  <p className="text-[13px] text-[#626961]">보안을 위해 다시 로그인해 주세요</p>
                  <button
                    type="button"
                    onClick={() => setAuthSheetMode('login')}
                    className="w-full h-13 rounded-xl bg-black text-white text-[14px] font-bold cursor-pointer"
                  >
                    다시 로그인하기
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================= A-04e: 캐릭터 고르기 시트 ================= */}
      <CharacterPickerSheet
        isOpen={isCharacterSheetOpen}
        initialCharacterId={characterId}
        initialSkinTone={skinTone}
        onClose={() => setIsCharacterSheetOpen(false)}
        onConfirm={(nextId, nextTone) => {
          setCharacterId(nextId);
          setSkinTone(nextTone);
          setIsCharacterSheetOpen(false);
        }}
      />

      {/* ================= A-10 & A-11: 약관 / 개인정보 전문 모달 ================= */}
      <AnimatePresence>
        {legalModal && (
          <div
            className="fixed inset-0 z-80 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setLegalModal(null)}
          >
            <motion.div
              initial={{ y: 32, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 32, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[28px] sm:rounded-[28px] max-w-md w-full max-h-[86vh] flex flex-col overflow-hidden border border-[#e6e9e5]"
            >
              <div className="w-9 h-1 rounded-full bg-[#d2d7d1] mx-auto mt-2.5 shrink-0" />
              <div className="px-5 py-3 flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={() => setLegalModal(null)}
                  className="w-9 h-9 rounded-full bg-[#f4f5f4] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
                <h3 className="text-[16px] font-bold text-[#202320]">
                  {legalModal === 'terms' ? '회원 이용약관' : '개인정보 수집/이용'}
                </h3>
                <div className="w-9" />
              </div>

              <div className="flex-1 overflow-y-auto px-5 pt-2 pb-6 space-y-5 text-[13.5px] text-[#3e443d] leading-[1.65]">
                <p className="text-[15px] font-bold text-[#202320]">최종 수정일 26.11.11</p>
                {legalModal === 'terms' ? (
                  <>
                    <p>
                      모아로그 서비스를 이용해 주셔서 감사합니다. 본 약관은 모아로그 앱(이하 &lsquo;서비스&rsquo;)을 이용하는 회원과 모아로그 사이의 권리와 의무를 정합니다.
                    </p>
                    <div className="space-y-1.5">
                      <p className="font-bold text-[#202320]">1. 서비스</p>
                      <p>
                        회원이 촬영하거나 올린 사진으로 생물의 이름과 정보를 알려 주고, 도감·리포트·뱃지·탐험맵을 제공합니다. 식별 결과는 참고용이며 정확성을 보장하지 않습니다.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <p className="font-bold text-[#202320]">2. 계정</p>
                      <p>
                        Google 또는 Apple 계정으로 가입합니다. 계정 정보는 정확하게 유지해야 하며 다른 사람과 공유할 수 없습니다. 만 14세 미만은 탐험맵 메모 쓰기, 프로필 공개, 랭킹 노출이 제한됩니다.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <p className="font-bold text-[#202320]">3. 콘텐츠</p>
                      <p>
                        회원이 올린 사진과 메모의 권리는 회원에게 있습니다. 서비스 제공과 공유 기능에 필요한 범위에서만 사용하며, 탐험맵에 공개한 내용은 다른 회원이 볼 수 있습니다.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <p className="font-bold text-[#202320]">4. 이용권과 결제</p>
                      <p>
                        무료는 도감 10칸이며 촬영은 제한이 없습니다. 이용권은 도감 칸 제한 해제와 추가 기능을 제공하며, 한 번이라도 구독하면 모은 도감은 평생 보관됩니다.
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <p>
                      모아로그(이하 &lsquo;회사&rsquo;)는 회원의 개인정보를 소중하게 다루며, 관련 법령을 지킵니다.
                    </p>
                    <div className="space-y-1.5">
                      <p className="font-bold text-[#202320]">1. 수집하는 항목</p>
                      <p>
                        필수: Google 또는 Apple 계정 식별자, 이메일, 닉네임, 촬영·업로드한 사진. 선택: 위치 정보(관찰 장소 기록), 알림 수신 정보, 마케팅 수신 동의 여부. 서비스 이용 중 기기 정보와 이용 기록이 자동으로 생성됩니다.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <p className="font-bold text-[#202320]">2. 이용 목적</p>
                      <p>
                        생물 식별, 도감·리포트·뱃지 제공, 탐험맵 표시, 이용권 결제 확인, 공지와 고객 지원에 사용합니다. 마케팅 정보는 동의한 회원에게만 보냅니다.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <p className="font-bold text-[#202320]">3. 보관과 삭제</p>
                      <p>
                        회원이 계정을 삭제하면 도감·사진·메모·랭킹 기록을 모두 삭제합니다. 결제 기록은 관련 법령에 따라 정해진 기간 동안 보관합니다.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <p className="font-bold text-[#202320]">4. 제3자 제공과 위탁</p>
                      <p>
                        사진은 생물 식별 처리를 위해 식별 서비스 제공 업체에 전달될 수 있으며, 식별 목적 외로 사용하지 않습니다. 커뮤니티 공개 시 위치 메타데이터는 안전하게 처리됩니다.
                      </p>
                    </div>
                  </>
                )}
              </div>

              <div className="px-5 py-4 border-t border-[#e6e9e5] shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (legalModal === 'terms') setAgreeTerms(true);
                    else setAgreePrivacy(true);
                    setLegalModal(null);
                  }}
                  className="w-full h-13 rounded-xl bg-black text-white text-[14px] font-bold cursor-pointer"
                >
                  동의하고 닫기
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

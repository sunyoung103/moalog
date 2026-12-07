import React, { useState, useEffect } from 'react';
import {
  X,
  Check,
  ChevronRight,
  ChevronLeft,
  CheckCircle2,
  RotateCcw,
  Gift,
  Sparkles,
  Play,
  GraduationCap,
  Infinity as InfinityIcon,
  Layers,
  LockOpen,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import confetti from 'canvas-confetti';
import { Specimen, UserStats, UserAccount } from '../types';
import { getFreeSlotSummary } from '../utils/referralEvent';
import { getAppFeatureFlags } from '../utils/launchPolicy';
import { HexGradeBadge } from './detail/ScoreRubricModal';

export type ProUpsellContext = 'general' | 'slot_limit' | 'live_photo' | 'chatbot_limit';

interface SubscriptionModalProps {
  isOpen: boolean;
  onClose: () => void;
  userStats: UserStats;
  userAccount?: UserAccount;
  collectedCount?: number;
  collectedSpecimens?: Specimen[];
  pendingSpecimen?: Specimen | null;
  initialContext?: ProUpsellContext;
  onOpenInviteEvent?: () => void;
  onSubscribe: (planType: 'monthly' | 'yearly' | 'lifetime' | 'free') => void;
  onShowToast: (msg: string) => void;
}

const PILLAR_TABS: Array<{ id: 'slot' | 'live' | 'chat'; label: string }> = [
  { id: 'slot', label: '무제한 도감' },
  { id: 'live', label: 'Live 1.5초' },
  { id: 'chat', label: '척척박사 30회' },
];

function contextToPillar(ctx: ProUpsellContext): 'slot' | 'live' | 'chat' {
  if (ctx === 'live_photo') return 'live';
  if (ctx === 'chatbot_limit') return 'chat';
  return 'slot';
}

export const SubscriptionModal = ({
  isOpen,
  onClose,
  userStats,
  userAccount,
  collectedCount,
  collectedSpecimens = [],
  pendingSpecimen,
  initialContext = 'general',
  onOpenInviteEvent,
  onSubscribe,
  onShowToast,
}: SubscriptionModalProps) => {
  const isSubscribed = Boolean(userStats.isProUser);
  const [currentStep, setCurrentStep] = useState<'compare' | 'select' | 'success' | 'manage'>(() =>
    isSubscribed ? 'manage' : 'select'
  );

  const [selectedPlan, setSelectedPlan] = useState<'yearly' | 'monthly' | 'lifetime'>('yearly');
  const [activePillar, setActivePillar] = useState<'slot' | 'live' | 'chat'>(() =>
    contextToPillar(initialContext)
  );
  const [isLivePreviewPlaying, setIsLivePreviewPlaying] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setCurrentStep(isSubscribed ? 'manage' : 'select');
      setActivePillar(contextToPillar(initialContext));
      setIsLivePreviewPlaying(true);
      setIsCancelModalOpen(false);
      setIsProcessing(false);
    }
  }, [isOpen, isSubscribed, initialContext]);

  if (!isOpen) return null;

  const { under14: isUnder14, friendInviteActive } = getAppFeatureFlags(userAccount);
  const slotSummary = getFreeSlotSummary(
    userStats,
    typeof collectedCount === 'number'
      ? Math.max(0, collectedCount)
      : Math.max(0, 10 - (userStats.freeScans ?? 10))
  );
  const collectedFreeCount = slotSummary.usedSlots;

  // Build up to 3 preview specimens for the light-mode card fan
  const previewCards = (() => {
    const base = [...collectedSpecimens.filter((s) => s.isCollected && !s.isPending)];
    if (pendingSpecimen && !base.some((b) => b.id === pendingSpecimen.id)) {
      base.unshift(pendingSpecimen);
    }
    return base.slice(0, 3);
  })();

  const heroSpecimen = pendingSpecimen || previewCards[0] || null;
  const heroPhotoUrl =
    heroSpecimen?.observations?.[0]?.photoUrl || heroSpecimen?.stickerImage || '';

  const headlineContent = (() => {
    if (initialContext === 'live_photo') {
      return {
        kicker: 'Live 포토 무제한 보관',
        line1: '날갯짓과 흔들림까지',
        highlight: '1.5초 Live',
        line2: '로 남겨요',
        sub: '셔터를 누르기 전후의 살아있는 순간을 고화질 원본 그대로 보관해요',
      };
    }
    if (initialContext === 'chatbot_limit') {
      return {
        kicker: 'AI 척척박사 6배 확장',
        line1: '궁금한 자연의 비밀,',
        highlight: '하루 30회',
        line2: '물어보세요',
        sub: '무료 5회 제한 없이 동정 포인트와 생태 이야기를 깊이 있게 탐색해요',
      };
    }
    if (initialContext === 'slot_limit') {
      return {
        kicker: `${slotSummary.totalFreeSlots}칸 달성 · 다음 칸 열기`,
        line1: pendingSpecimen ? `${pendingSpecimen.koreanName}부터` : `${slotSummary.totalFreeSlots}칸을 넘어,`,
        highlight: '끝까지',
        line2: '모아 보세요',
        sub: `${collectedFreeCount} / ${slotSummary.totalFreeSlots}칸 사용 중 · 제한 없이 무제한으로 도감을 채워요`,
      };
    }
    return {
      kicker: 'MOALOG PRO',
      line1: `${slotSummary.totalFreeSlots}칸을 넘어,`,
      highlight: '끝까지',
      line2: '모아 보세요',
      sub: `${collectedFreeCount} / ${slotSummary.totalFreeSlots}칸 사용 중 · 도감 칸과 Live, 척척박사를 자유롭게`,
    };
  })();

  const ctaLabel = (() => {
    if (isProcessing) return '처리 중...';
    if (selectedPlan === 'lifetime') return '영구 이용권 시작하기 · 58,000원';
    if (selectedPlan === 'monthly') return '월 구독 시작하기 · 월 3,300원';
    return '연간 구독 시작하기 · 월 2,417원';
  })();

  const handleCheckout = () => {
    setIsProcessing(true);

    setTimeout(() => {
      setIsProcessing(false);
      setCurrentStep('success');
      onSubscribe(selectedPlan);

      confetti({
        particleCount: 80,
        spread: 90,
        origin: { y: 0.6 },
      });

      onShowToast(
        selectedPlan === 'yearly'
          ? '연간 정기 구독(29,000원)이 활성화되었어요!'
          : selectedPlan === 'lifetime'
          ? '영구 이용권(58,000원)이 적용되었어요!'
          : '월간 정기 구독(3,300원)이 활성화되었어요!'
      );
    }, 600);
  };

  return (
    <div
      id="subscription-paywall-modal"
      className="fixed inset-0 z-[110] bg-black/45 backdrop-blur-xs flex flex-col justify-end sm:justify-center items-center p-0 sm:p-4 select-none"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: '100%', opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: '100%', opacity: 0 }}
        transition={{ type: 'spring', damping: 28, stiffness: 300 }}
        onClick={(e) => e.stopPropagation()}
        className="bg-[#fbfbfb] rounded-t-[28px] sm:rounded-[28px] max-w-md w-full max-h-[93vh] sm:max-h-[90vh] flex flex-col shadow-2xl overflow-hidden relative border border-[#e6e9e5]"
      >
        {/* Mobile sheet handle */}
        <div className="w-9 h-1 rounded-full bg-[#d2d7d1] mx-auto mt-3 mb-1 sm:hidden shrink-0" />

        {/* ==============================================================
            이용권 관리 (ACTIVE PRO MEMBER — Light Collector Pass)
            ============================================================== */}
        {currentStep === 'manage' && (
          <div className="flex-1 flex flex-col justify-between overflow-hidden">
            <div className="px-4 pt-3 pb-2 flex items-center justify-between shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                aria-label="뒤로"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <h3 className="text-[16px] font-bold text-[#202320]">이용권 관리</h3>
              <button
                type="button"
                onClick={onClose}
                className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-3 space-y-4 flex-1 overflow-y-auto scrollbar-none">
              <div
                className={`rounded-[24px] p-5 border space-y-3.5 ${
                  isSubscribed
                    ? 'bg-gradient-to-br from-[#f6fde7] via-white to-[#eef8eb] border-[#c4eb43] shadow-xs text-[#202320]'
                    : 'bg-white text-[#202320] border-[#e6e9e5]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                      isSubscribed
                        ? 'bg-[#c4eb43] text-[#202320]'
                        : 'bg-[#f4f5f4] text-[#555c54]'
                    }`}
                  >
                    {isSubscribed ? 'MOALOG PRO 이용 중' : '무료'}
                  </span>
                  <span className="text-[12px] tabular-nums text-[#626961] font-medium">
                    {isSubscribed
                      ? userStats.planType === 'lifetime'
                        ? '평생 무제한 이용'
                        : userStats.planType === 'monthly'
                        ? '다음 결제일 2026.11.27'
                        : '다음 결제일 2027.10.25'
                      : '기본 도감 이용'}
                  </span>
                </div>

                <div>
                  <h4 className="text-[20px] font-bold tracking-tight text-[#202320]">
                    {isSubscribed
                      ? userStats.planType === 'lifetime'
                        ? '영구 이용권 (평생 소장)'
                        : userStats.planType === 'monthly'
                        ? '월간 구독'
                        : '연간 구독'
                      : '무료 도감 이용 중'}
                  </h4>
                  <p className="text-[13px] mt-0.5 tabular-nums text-[#555c54]">
                    {isSubscribed
                      ? userStats.planType === 'lifetime'
                        ? '58,000원 · 1회 결제로 평생 무제한'
                        : userStats.planType === 'monthly'
                        ? '3,300원 / 월'
                        : '29,000원 / 년 (월 2,417원꼴)'
                      : `기본 기능 이용 가능 (${slotSummary.totalFreeSlots}칸 제한)`}
                  </p>
                </div>

                <div className="pt-3 border-t border-[#dfe8cf] flex items-center justify-between text-[13px]">
                  <span className="text-[#555c54]">내 도감</span>
                  <span className="font-bold tabular-nums text-[#526b07] flex items-center gap-1">
                    {isSubscribed ? (
                      <>
                        <InfinityIcon className="w-4 h-4" />
                        <span>무제한 칸 활성화됨</span>
                      </>
                    ) : (
                      `${slotSummary.usedSlots} / ${slotSummary.totalFreeSlots}칸`
                    )}
                  </span>
                </div>
              </div>

              <div className="bg-white rounded-[22px] p-5 border border-[#e6e9e5] space-y-3">
                <h4 className="text-[14px] font-bold text-[#202320]">포함된 혜택</h4>
                <div className="space-y-2.5 text-[13px] text-[#555c54]">
                  {[
                    '도감 칸 무제한 확장',
                    '원본 사진 및 Live 1.5초 모션 저장',
                    'AI 척척박사 하루 30회 질문',
                    '모은 도감 기록 평생 안전 유지',
                  ].map((benefit) => (
                    <div key={benefit} className="flex items-center gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#f4fbdd] border border-[#c4eb43] text-[#5c7608] flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3 stroke-[2.8]" />
                      </span>
                      <span className="font-semibold text-[#202320]">{benefit}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                {userStats.planType !== 'lifetime' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPlan('lifetime');
                      setCurrentStep('select');
                    }}
                    className="w-full p-4 rounded-[20px] bg-white border border-[#e6e9e5] flex items-center justify-between text-left hover:bg-[#f4f5f4] transition-colors cursor-pointer"
                  >
                    <div>
                      <span className="text-[14px] font-bold text-[#202320] block">영구 이용권으로 바꾸기</span>
                      <span className="text-[12px] text-[#8c948a] mt-0.5 block">58,000원 · 한 번 결제로 평생 이용</span>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#8c948a] shrink-0" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onShowToast('구매 내역을 확인하고 복원했습니다.')}
                  className="w-full p-4 rounded-[20px] bg-white border border-[#e6e9e5] text-left text-[13px] font-bold text-[#202320] hover:bg-[#f4f5f4] transition-colors cursor-pointer flex items-center justify-between"
                >
                  <span>구매 복원</span>
                  <RotateCcw className="w-4 h-4 text-[#8c948a]" />
                </button>

                {userStats.planType !== 'lifetime' && (
                  <button
                    type="button"
                    onClick={() => setIsCancelModalOpen(true)}
                    className="w-full py-3 text-center text-[12px] text-[#8c948a] hover:text-[#ff5100] font-semibold transition-colors cursor-pointer"
                  >
                    구독 해지
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ==============================================================
            PRO UPSELL PAYWALL (Bright Light-Mode Collector Showcase)
            ============================================================== */}
        {(currentStep === 'select' || currentStep === 'compare') && (
          <div className="flex-1 flex flex-col justify-between overflow-hidden">
            {/* Top Bar */}
            <div className="px-4 pt-3 pb-2 flex items-center justify-between shrink-0 bg-[#fbfbfb]">
              <button
                type="button"
                onClick={onClose}
                className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer shadow-2xs hover:bg-[#f4f5f4] transition-colors"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
              <span className="text-[15px] font-bold text-[#202320]">모아로그 PRO</span>
              <div className="px-2.5 py-1 rounded-full bg-[#f4fbdd] border border-[#c4eb43]/80 text-[11px] font-bold text-[#526b07] tabular-nums whitespace-nowrap">
                {collectedFreeCount} / {slotSummary.totalFreeSlots}칸
              </div>
            </div>

            <div className="px-4 pt-1 pb-5 space-y-4 flex-1 overflow-y-auto scrollbar-none">
              {/* Light-Mode Interactive Collector Showcase Card */}
              <div className="rounded-[24px] p-4 bg-gradient-to-br from-[#f6fde8] via-white to-[#eef7f1] border border-[#dce9c6] shadow-[0_8px_24px_rgba(32,35,32,0.04)] space-y-3.5">
                {/* Headline block */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#526b07] tracking-tight">
                      <Sparkles className="w-3.5 h-3.5 text-[#7eb30d]" />
                      <span>{headlineContent.kicker}</span>
                    </span>
                  </div>

                  <h2 className="text-[25px] font-bold text-[#202320] leading-[1.28] tracking-tight text-balance">
                    {headlineContent.line1}
                    <br />
                    <span className="relative inline-block px-1.5 py-0.5 rounded-lg bg-[#c4eb43]/65 text-[#202320]">
                      {headlineContent.highlight}
                    </span>
                    {headlineContent.line2}
                  </h2>

                  <p className="text-[12.5px] text-[#555c54] leading-snug break-keep">
                    {headlineContent.sub}
                  </p>
                </div>

                {/* Context Preview Switcher */}
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#eef2ea]">
                  {PILLAR_TABS.map((tab) => {
                    const active = activePillar === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActivePillar(tab.id)}
                        className={`min-h-[34px] rounded-lg text-[12px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-white text-[#202320] shadow-xs'
                            : 'text-[#626961] hover:text-[#202320]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                {/* Light Visual Preview Stage (100% Bright / Clean) */}
                <div className="rounded-[18px] bg-white/95 border border-[#e6ece1] p-3.5 overflow-hidden">
                  <AnimatePresence mode="wait">
                    {activePillar === 'slot' && (
                      <motion.div
                        key="pillar-slot"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.18 }}
                        className="space-y-3"
                      >
                        <div className="flex items-center justify-between text-[11px] font-semibold text-[#626961]">
                          <span>무료 기본 {slotSummary.totalFreeSlots}칸</span>
                          <span className="text-[#526b07] font-bold flex items-center gap-1">
                            <LockOpen className="w-3 h-3" />
                            <span>PRO · 제한 없이 계속</span>
                          </span>
                        </div>

                        {/* Specimen Fan / Next Slot Light Preview */}
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="flex items-center -space-x-2.5 shrink-0">
                            {(previewCards.length > 0 ? previewCards : [null, null]).slice(0, 3).map((item, idx) => {
                              const thumb =
                                item?.observations?.[0]?.photoUrl || item?.stickerImage || '';
                              return (
                                <div
                                  key={item?.id || idx}
                                  style={{ transform: `rotate(${idx === 0 ? -5 : idx === 1 ? 0 : 5}deg)` }}
                                  className="w-12 h-14 rounded-xl bg-[#f7faf4] border border-[#dce6d2] shadow-xs overflow-hidden flex flex-col items-center justify-center p-1"
                                >
                                  {thumb ? (
                                    <img
                                      src={thumb}
                                      alt={item?.koreanName || '도감 카드'}
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover rounded-lg"
                                    />
                                  ) : (
                                    <Layers className="w-4 h-4 text-[#7ea310]" />
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          <div className="flex-1 min-w-0 bg-[#f6fce6] border border-[#c4eb43] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-[10px] font-bold text-[#5c7608] tabular-nums block">
                                NO.{String(Math.max(slotSummary.totalFreeSlots + 1, collectedFreeCount + 1)).padStart(3, '0')}
                              </span>
                              <span className="text-[13px] font-bold text-[#202320] truncate block">
                                {pendingSpecimen
                                  ? `${pendingSpecimen.koreanName} 바로 담기`
                                  : '새 생물 계속 수집'}
                              </span>
                            </div>
                            <HexGradeBadge grade="S" size={26} />
                          </div>
                        </div>
                      </motion.div>
                    )}

                    {activePillar === 'live' && (
                      <motion.div
                        key="pillar-live"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.18 }}
                        className="flex items-center gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => setIsLivePreviewPlaying((p) => !p)}
                          className="relative w-20 h-20 rounded-2xl bg-[#f4f7f2] border border-[#e1e8db] overflow-hidden shrink-0 cursor-pointer group"
                          aria-label="Live 모션 미리보기 재생 전환"
                        >
                          {heroPhotoUrl ? (
                            <motion.img
                              src={heroPhotoUrl}
                              alt={heroSpecimen?.koreanName || 'Live 미리보기'}
                              referrerPolicy="no-referrer"
                              animate={
                                isLivePreviewPlaying
                                  ? { scale: [1, 1.09, 1.03, 1] }
                                  : { scale: 1 }
                              }
                              transition={
                                isLivePreviewPlaying
                                  ? { duration: 2.2, repeat: Infinity, ease: 'easeInOut' }
                                  : { duration: 0.2 }
                              }
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#f2fad9] to-[#e4f3ea]">
                              <Sparkles className="w-6 h-6 text-[#6d8911]" />
                            </div>
                          )}
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-white/95 text-[#202320] text-[9px] font-bold flex items-center gap-1 shadow-2xs">
                            <span>Live</span>
                            {isLivePreviewPlaying ? (
                              <span className="w-2 h-2 rounded-full border border-[#8fa548] animate-pulse" />
                            ) : (
                              <Play className="w-2 h-2 fill-[#6d8911] text-[#6d8911]" />
                            )}
                          </span>
                        </button>

                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="inline-block text-[11px] font-bold text-[#526b07] bg-[#f4fbdd] px-2 py-0.5 rounded-md">
                            셔터 앞뒤 1.5초 모션
                          </span>
                          <p className="text-[13px] font-bold text-[#202320] break-keep">
                            날갯짓·꽃잎 흔들림까지 그대로
                          </p>
                          <p className="text-[11.5px] text-[#626961] leading-snug break-keep">
                            원본 고화질 사진과 함께 언제든 다시 재생할 수 있어요.
                          </p>
                        </div>
                      </motion.div>
                    )}

                    {activePillar === 'chat' && (
                      <motion.div
                        key="pillar-chat"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.18 }}
                        className="flex items-center gap-3"
                      >
                        <div className="w-12 h-12 rounded-2xl bg-[#f5f9f0] border border-[#dce8cd] flex items-center justify-center shrink-0 relative">
                          <GraduationCap className="w-6 h-6 text-[#202320]" />
                          <span className="w-2 h-2 rounded-full bg-[#a7e026] absolute top-2.5 right-2" />
                        </div>
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                            <span className="text-[#626961]">무료 하루 5회</span>
                            <span className="text-[#526b07] tabular-nums">PRO 하루 30회</span>
                          </div>
                          <div className="h-2 rounded-full bg-[#eef1ec] overflow-hidden flex">
                            <div className="w-[17%] bg-[#cfd6cc]" />
                            <div className="flex-1 bg-[#c4eb43]" />
                          </div>
                          <p className="text-[12px] text-[#202320] font-semibold break-keep">
                            비슷한 종 구분·서식 습성을 6배 더 물어보세요
                          </p>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* 3 Clean Light Plan Cards with Clear Visual Hierarchy */}
              <div className="space-y-2.5">
                {/* 1. Yearly (Recommended Light Lime-Mint Card) */}
                <button
                  type="button"
                  onClick={() => setSelectedPlan('yearly')}
                  className={`w-full p-4 rounded-[20px] text-left flex items-center justify-between gap-3 transition-all cursor-pointer relative ${
                    selectedPlan === 'yearly'
                      ? 'bg-gradient-to-br from-[#f8fded] via-white to-[#f4fbdd] border-2 border-[#202320] shadow-sm'
                      : 'bg-white border border-[#dfe6d8] hover:border-[#b7cb9c]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-5 h-5 rounded-full shrink-0 ${
                        selectedPlan === 'yearly'
                          ? 'border-[6px] border-[#202320] bg-white'
                          : 'border-2 border-[#d2d7d1] bg-white'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[15px] font-bold text-[#202320] whitespace-nowrap">
                          연간 구독
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#c4eb43] text-[#202320] text-[11px] font-bold whitespace-nowrap">
                          27% 할인 · 인기
                        </span>
                      </div>
                      <p className="text-[12px] text-[#555c54] mt-0.5 tabular-nums">
                        월 2,417원꼴 · 모든 PRO 혜택
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[15px] font-bold text-[#202320] whitespace-nowrap tabular-nums block">
                      29,000원 / 년
                    </span>
                    <span className="text-[11px] text-[#8c948a] line-through tabular-nums block">
                      39,600원
                    </span>
                  </div>
                </button>

                {/* 2. Lifetime (Collector Edition) */}
                <button
                  type="button"
                  onClick={() => setSelectedPlan('lifetime')}
                  className={`w-full p-4 rounded-[20px] text-left flex items-center justify-between gap-3 transition-all cursor-pointer bg-white ${
                    selectedPlan === 'lifetime'
                      ? 'border-2 border-[#202320] shadow-sm'
                      : 'border border-[#e6e9e5] hover:border-[#d2d7d1]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-5 h-5 rounded-full shrink-0 ${
                        selectedPlan === 'lifetime'
                          ? 'border-[6px] border-[#202320] bg-white'
                          : 'border-2 border-[#d2d7d1] bg-white'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[15px] font-bold text-[#202320] whitespace-nowrap">
                          영구 이용권
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#f4fbdd] border border-[#c4eb43] text-[#526b07] text-[11px] font-bold whitespace-nowrap">
                          출시 한정
                        </span>
                      </div>
                      <p className="text-[12px] text-[#8c948a] mt-0.5 break-keep">
                        한 번 결제로 평생 무제한 소장
                      </p>
                    </div>
                  </div>
                  <span className="text-[15px] font-bold text-[#202320] whitespace-nowrap tabular-nums shrink-0">
                    58,000원
                  </span>
                </button>

                {/* 3. Monthly */}
                <button
                  type="button"
                  onClick={() => setSelectedPlan('monthly')}
                  className={`w-full p-4 rounded-[20px] text-left flex items-center justify-between gap-3 transition-all cursor-pointer bg-white ${
                    selectedPlan === 'monthly'
                      ? 'border-2 border-[#202320] shadow-sm'
                      : 'border border-[#e6e9e5] hover:border-[#d2d7d1]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-5 h-5 rounded-full shrink-0 ${
                        selectedPlan === 'monthly'
                          ? 'border-[6px] border-[#202320] bg-white'
                          : 'border-2 border-[#d2d7d1] bg-white'
                      }`}
                    />
                    <div className="min-w-0">
                      <span className="text-[15px] font-bold text-[#202320] block whitespace-nowrap">
                        월 구독
                      </span>
                      <p className="text-[12px] text-[#8c948a] mt-0.5 break-keep">
                        부담 없이 시작 · 언제든 해지 가능
                      </p>
                    </div>
                  </div>
                  <span className="text-[15px] font-bold text-[#202320] whitespace-nowrap tabular-nums shrink-0">
                    3,300원 / 월
                  </span>
                </button>
              </div>

              {/* Friend Invite Alternative Card */}
              {!isSubscribed && !isUnder14 && slotSummary.canEarnMoreInvites && onOpenInviteEvent && (
                <button
                  type="button"
                  onClick={onOpenInviteEvent}
                  className="w-full p-3.5 rounded-[18px] bg-[#f4fbdd] hover:bg-[#eaf6c3] border border-[#c4eb43] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-white border border-[#c4eb43] text-[#6d8911] flex items-center justify-center shrink-0">
                      <Gift className="w-4.5 h-4.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-[13px] font-bold text-[#202320] break-keep">
                          친구 초대하고 무료 +1칸 받기
                        </p>
                        {!friendInviteActive && (
                          <span className="px-2 py-0.5 rounded-full bg-white border border-[#c4eb43] text-[#526b07] text-[10px] font-bold whitespace-nowrap">
                            곧 열려요
                          </span>
                        )}
                      </div>
                      <p className="text-[11.5px] text-[#555c54] mt-0.5 tabular-nums break-keep">
                        {friendInviteActive
                          ? `나도 친구도 +1칸 · 남은 초대 ${slotSummary.remainingInvites}명`
                          : '2단계 업데이트에서 친구 초대 혜택이 열려요'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#6d8911] shrink-0" />
                </button>
              )}
            </div>

            {/* Bottom Fixed White CTA + Trust Caption */}
            <div className="px-4 pt-3 pb-5 bg-white border-t border-[#e6e9e5] space-y-2.5 shrink-0">
              <button
                type="button"
                id="btn-sub-checkout"
                disabled={isProcessing}
                onClick={handleCheckout}
                className="w-full h-14 bg-black hover:bg-[#202320] active:scale-[0.99] disabled:bg-[#e8e8e8] disabled:text-[#a5aca4] text-white rounded-2xl text-[15px] font-bold transition-all cursor-pointer flex items-center justify-center shadow-sm"
              >
                {ctaLabel}
              </button>

              <p className="text-[11px] text-[#8c948a] leading-relaxed text-center">
                {isUnder14 ? '보호자 승인 후 결제돼요 · ' : ''}언제든 해지 가능 · 모은 도감은 해지 후에도 안전 보관 ·{' '}
                <button
                  type="button"
                  onClick={() => onShowToast('구매 내역을 확인했습니다.')}
                  className="underline hover:text-[#202320] cursor-pointer"
                >
                  구매 복원
                </button>
              </p>
            </div>
          </div>
        )}

        {/* ==============================================================
            결제 완료 (PAYMENT COMPLETE)
            ============================================================== */}
        {currentStep === 'success' && (
          <div className="flex-1 flex flex-col justify-between p-5 text-center overflow-y-auto bg-white">
            <div className="pt-2 shrink-0" />

            <div className="my-auto py-4 space-y-5">
              <div className="w-16 h-16 rounded-full bg-[#f4fbdd] border border-[#c4eb43] text-[#6d8911] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <div className="space-y-1.5 px-2">
                <h3 className="text-[22px] font-bold text-[#202320] tracking-tight">
                  무제한 도감이 열렸어요!
                </h3>
                <p className="text-[13px] text-[#555c54] leading-relaxed">
                  원본과 Live 포토가 자동 저장되며, 모은 도감은 평생 보관돼요.
                </p>
                <div className="pt-3">
                  <span className="inline-block px-3.5 py-1.5 bg-[#f4fbdd] border border-[#c4eb43] text-[#526b07] rounded-full text-[12px] font-bold">
                    {selectedPlan === 'lifetime'
                      ? '영구 이용권 적용됨'
                      : selectedPlan === 'monthly'
                      ? '월간 구독 활성화됨'
                      : '연간 구독 활성화됨'}
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-3 pb-2 shrink-0">
              <button
                type="button"
                id="btn-sub-done-close"
                onClick={onClose}
                className="w-full h-14 bg-black hover:bg-[#202320] text-white rounded-2xl text-[15px] font-bold transition-colors cursor-pointer"
              >
                도감 보러 가기
              </button>
            </div>
          </div>
        )}

        {/* Cancel Confirmation Modal */}
        {isCancelModalOpen && (
          <div className="absolute inset-0 z-70 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-[24px] p-6 max-w-xs w-full text-center space-y-4 border border-[#e6e9e5] shadow-2xl">
              <h4 className="text-[16px] font-bold text-[#202320]">구독을 해지하시겠어요?</h4>
              <p className="text-[13px] text-[#555c54] leading-relaxed tabular-nums">
                무료({slotSummary.totalFreeSlots}칸)로 전환되며, 이미 모은 도감은 평생 안전하게 보관돼요.
              </p>
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsCancelModalOpen(false);
                    onSubscribe('free');
                    onClose();
                    onShowToast('구독이 해지되었습니다. 무료 플랜으로 전환되었습니다.');
                  }}
                  className="w-full h-12 bg-[#ff5100] text-white font-bold text-[14px] rounded-xl cursor-pointer"
                >
                  구독 해지하기
                </button>
                <button
                  type="button"
                  onClick={() => setIsCancelModalOpen(false)}
                  className="w-full h-12 bg-[#f4f5f4] text-[#202320] font-bold text-[14px] rounded-xl cursor-pointer"
                >
                  계속 이용하기
                </button>
              </div>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
};

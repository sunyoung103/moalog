import React, { useMemo, useState } from 'react';
import { UserStats, Specimen, UserAccount, NaturalistPersona } from '../types';
import { NATURALIST_PERSONAS } from '../data/hotspots';
import {
  X,
  ChevronRight,
  ArrowLeft,
  Check,
  LogOut,
  UserX,
  Trash2,
  RefreshCw,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { SUPPORTED_LANGUAGES, formatSpeciesDisplayName } from '../utils/speciesNameHelper';
import { getTitleAdjectiveForLevel } from '../utils/levelPolicy';
import { getAppFeatureFlags } from '../utils/launchPolicy';
import { getFreeSlotSummary } from '../utils/referralEvent';
import { getExplorerTitleInfo } from '../utils/explorerTitles';
import { PersonaBadgeIcon } from './PersonaBadgeIcon';
import { DataSourcesModal } from './DataSourcesModal';
import { syncHapticsStorage, syncSilentCameraStorage } from '../utils/cutoutHelper';

interface MyPageModalProps {
  userStats: UserStats;
  onUpdateStats: (newStats: Partial<UserStats>) => void;
  onClose: () => void;
  collectedCount: number;
  totalCount: number;
  onShowToast: (msg: string) => void;
  specimens: Specimen[];
  onRestoreSpecimen: (id: string) => void;
  onPermanentDeleteSpecimen: (id: string) => void;
  onEmptyTrash: () => void;
  userAccount: UserAccount;
  onUpdateAccount?: (updated: Partial<UserAccount>) => void;
  onOpenLoginModal: () => void;
  onOpenSubscriptionModal: () => void;
  onOpenInviteEvent?: () => void;
  onOpenMapSettings?: () => void;
  onLogout?: () => void;
  onDeleteAccount?: () => void;
  initialSubPage?: 'main' | 'notifications' | 'privacy';
}

export const MyPageModal: React.FC<MyPageModalProps> = ({
  userStats,
  onUpdateStats,
  onClose,
  collectedCount,
  onShowToast,
  specimens,
  onRestoreSpecimen,
  onPermanentDeleteSpecimen,
  onEmptyTrash,
  userAccount,
  onUpdateAccount,
  onOpenLoginModal,
  onOpenSubscriptionModal,
  onOpenInviteEvent,
  onOpenMapSettings,
  onLogout,
  onDeleteAccount,
  initialSubPage = 'main',
}) => {
  const [isTitleSubPageOpen, setIsTitleSubPageOpen] = useState(false);
  const [pendingPersona, setPendingPersona] = useState<NaturalistPersona>(userStats.persona || 'general');
  const [isLanguageSubPageOpen, setIsLanguageSubPageOpen] = useState(false);
  const [isNotificationSubPageOpen, setIsNotificationSubPageOpen] = useState(
    initialSubPage === 'notifications'
  );
  const [isPrivacySubPageOpen, setIsPrivacySubPageOpen] = useState(
    initialSubPage === 'privacy'
  );
  const [isUnitSubPageOpen, setIsUnitSubPageOpen] = useState(false);
  const [deviceNotifPermission, setDeviceNotifPermission] = useState<'granted' | 'denied' | 'default' | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return window.Notification.permission;
  });
  const [isDataSourcesOpen, setIsDataSourcesOpen] = useState(false);
  const [isConfirmAdultTransitionOpen, setIsConfirmAdultTransitionOpen] = useState(false);
  const [adultTransitionStep, setAdultTransitionStep] = useState<'confirm' | 'reconsent'>('confirm');
  const [reconsentTerms, setReconsentTerms] = useState(false);
  const [reconsentPrivacy, setReconsentPrivacy] = useState(false);
  const [reconsentCommunity, setReconsentCommunity] = useState(false);
  const [isTrashSubPageOpen, setIsTrashSubPageOpen] = useState(false);
  const [isSubManagementSubPageOpen, setIsSubManagementSubPageOpen] = useState(false);
  const [isAccountSubPageOpen, setIsAccountSubPageOpen] = useState(false);
  const [legalDocType, setLegalDocType] = useState<'terms' | 'privacy' | null>(null);

  const [isConfirmLogoutOpen, setIsConfirmLogoutOpen] = useState(false);
  const [isConfirmDeleteAccountOpen, setIsConfirmDeleteAccountOpen] = useState(false);
  const [isConfirmEmptyTrashOpen, setIsConfirmEmptyTrashOpen] = useState(false);
  const [permanentDeleteSpecimenId, setPermanentDeleteSpecimenId] = useState<string | null>(null);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);

  const currentPersonaKey = userStats.persona || 'general';
  const currentPersona = NATURALIST_PERSONAS[currentPersonaKey];
  const titleInfo = getExplorerTitleInfo(specimens, userStats, userAccount);
  const nextTierLevel =
    titleInfo.currentLevel < 5 ? 5 : titleInfo.currentLevel < 10 ? 10 : titleInfo.currentLevel < 20 ? 20 : titleInfo.currentLevel < 30 ? 30 : null;
  const nextTierAdj = nextTierLevel ? getTitleAdjectiveForLevel(nextTierLevel) : null;
  const { under14: isUnder14, communityActive, friendInviteActive } = getAppFeatureFlags(userAccount);
  const slotSummary = getFreeSlotSummary(userStats, collectedCount);

  const masterAlertsOn = userStats.masterAlertsEnabled !== false;
  const marketingAlertsOn = Boolean(userStats.marketingAlertsEnabled);
  const marketingDateLabel = userStats.marketingConsentUpdatedAt || '2026.12.06.';
  const questAlertOn = userStats.questAlertsEnabled !== false;
  const captureBadgeAlertOn = userStats.captureBadgeAlertsEnabled !== false;
  const badgePromoteAlertOn = userStats.mapSettings?.notifyBadge !== false;
  const liveActivityAlertOn = userStats.liveActivityAlertsEnabled !== false;
  const mapNearbyAlertOn = userStats.pushDiscoveryAlerts !== false;
  const mapCommentAlertOn = userStats.mapSettings?.notifyComment !== false;
  const mapLikeAlertOn = userStats.mapSettings?.notifyLike !== false;
  const mapReplyAlertOn = Boolean(userStats.mapSettings?.notifyReply);

  const captureRecordsPublicOn = userStats.captureRecordsPublic !== false;
  const badgeHistoryPublicOn = userStats.badgeHistoryPublic !== false;
  const rankingPublicOn = !isUnder14 && !userStats.hideFromRanking;
  const hideExactLocationOn = userStats.mapSettings?.hideExactLocation !== false;

  const soundOn = userStats.soundEnabled !== false;
  const hapticsOn = userStats.hapticsEnabled !== false;
  const unitSystem = userStats.unitSystem || 'metric';

  const notifFlags = [
    captureBadgeAlertOn,
    badgePromoteAlertOn,
    questAlertOn,
    liveActivityAlertOn,
    mapNearbyAlertOn,
    ...(communityActive ? [mapCommentAlertOn, mapLikeAlertOn, mapReplyAlertOn] : []),
  ];
  const notifSummary = !masterAlertsOn
    ? '꺼짐'
    : notifFlags.every(Boolean)
    ? '켜짐'
    : notifFlags.some(Boolean)
    ? '일부 켜짐'
    : '꺼짐';

  const privacyFlags = [captureRecordsPublicOn, badgeHistoryPublicOn, rankingPublicOn];
  const privacySummary = privacyFlags.every(Boolean)
    ? '전체 공개'
    : privacyFlags.some(Boolean)
    ? '일부 비공개'
    : '모두 비공개';

  const mapSettingsSummary = hideExactLocationOn ? '위치 보호 켜짐' : '위치 보호 꺼짐';

  React.useEffect(() => {
    setIsNotificationSubPageOpen(initialSubPage === 'notifications');
    setIsPrivacySubPageOpen(initialSubPage === 'privacy');
  }, [initialSubPage]);

  const updateMapSettingsPatch = (patch: NonNullable<UserStats['mapSettings']>) => {
    onUpdateStats({
      mapSettings: {
        defaultVisibility: 'public',
        hideExactLocation: true,
        ...(userStats.mapSettings || {}),
        ...patch,
      },
    });
  };

  const refreshDeviceNotificationPermission = () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setDeviceNotifPermission('unsupported');
      onShowToast('이 기기·브라우저에서는 앱 내 알림으로 안내됩니다.');
      return;
    }
    const perm = window.Notification.permission;
    setDeviceNotifPermission(perm);
    if (perm === 'granted') {
      onUpdateStats({ masterAlertsEnabled: true });
      onShowToast('기기 알림이 허용되어 있습니다.');
    } else if (perm === 'denied') {
      onShowToast('브라우저 알림이 차단되어 있어 앱 내 알림으로 설정할 수 있어요.');
    } else {
      onShowToast('알림 권한 상태를 새로고침했습니다.');
    }
  };

  const handleRequestDeviceNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setDeviceNotifPermission('unsupported');
      onShowToast('현재 환경에서는 앱 내 알림 배너로 받아볼 수 있어요.');
      return;
    }
    try {
      const result = await window.Notification.requestPermission();
      setDeviceNotifPermission(result);
      if (result === 'granted') {
        onUpdateStats({ masterAlertsEnabled: true });
        onShowToast('기기 알림이 허용되어 전체 알림이 켜졌습니다.');
      } else {
        onShowToast('기기 알림 권한이 거부되어 알림이 꺼진 상태로 유지됩니다.');
      }
    } catch {
      setDeviceNotifPermission('denied');
      onShowToast('알림 권한 요청 중 오류가 발생했습니다.');
    }
  };

  const deletedSpecimens = useMemo(() => (specimens || []).filter((s) => s.isDeleted), [specimens]);

  const handleConfirmCancellation = () => {
    onUpdateStats({ isProUser: false, planType: 'free' });
    setIsCancelModalOpen(false);
    onShowToast('구독이 해지되었습니다. 무료 플랜으로 전환되었습니다.');
  };

  const renderToggle = (isOn: boolean, onClick: () => void, ariaLabel: string) => (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={isOn}
      className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center shrink-0 cursor-pointer ${
        isOn ? 'bg-black justify-end' : 'bg-[#e6e9e5] justify-start'
      }`}
    >
      <div className="w-5 h-5 rounded-full bg-white shadow-xs" />
    </button>
  );

  return (
    <div
      id="mypage-modal-backdrop"
      className="fixed inset-0 z-50 bg-[#fbfbfb] sm:bg-black/45 sm:backdrop-blur-xs flex items-stretch sm:items-center justify-center sm:p-4 overflow-hidden select-none text-[#202320]"
    >
      <div className="max-w-xl w-full h-full sm:h-[88vh] bg-[#fbfbfb] sm:rounded-[28px] sm:border sm:border-[#e6e9e5] sm:shadow-2xl flex flex-col overflow-hidden">
        <AnimatePresence mode="wait">
          {/* ================= [SUB-PAGE] 내 칭호 · 탐험가 유형 ================= */}
          {isTitleSubPageOpen ? (
            <motion.div
              key="title-subpage"
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col h-full flex-1 overflow-hidden px-4 pt-3 pb-6"
            >
              <div className="flex items-center justify-between pb-3 shrink-0 border-b border-[#efefef]">
                <button
                  type="button"
                  onClick={() => setIsTitleSubPageOpen(false)}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-[16px] font-bold text-[#202320]">내 칭호 · 유형</span>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="py-3 space-y-5 flex-1 overflow-y-auto scrollbar-none">
                <div className="w-full bg-white rounded-2xl border border-[#e6e9e5] p-4 flex items-center justify-between text-left">
                  <div className="min-w-0 pr-2">
                    <div className="flex items-center gap-2 text-[15px] font-bold text-[#202320]">
                      <span className="truncate">{titleInfo.activeTitle}</span>
                      <span aria-hidden="true" className="text-[#8c948a]">·</span>
                      <span className="text-[#6d8911] tabular-nums shrink-0">Lv.{titleInfo.currentLevel}</span>
                    </div>
                    <p className="text-[12px] text-[#626961] mt-1">
                      {nextTierAdj && nextTierLevel
                        ? `다음 등급 · ${nextTierAdj} ${currentPersona.title} (Lv.${nextTierLevel})`
                        : '최고 등급 칭호 구간에 도달했어요'}
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="px-1">
                    <h3 className="text-xs font-semibold text-[#8c948a]">탐험가 유형</h3>
                    <p className="text-[11px] text-[#8c948a] mt-0.5">
                      칭호 수식어는 레벨에 따라 자동으로 정해지며, 유형은 언제든 바꿀 수 있어요
                    </p>
                  </div>
                  <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4] overflow-hidden">
                    {(Object.entries(NATURALIST_PERSONAS) as Array<[NaturalistPersona, typeof NATURALIST_PERSONAS[NaturalistPersona]]>).map(([key, p]) => {
                      const isSelected = pendingPersona === key;
                      const previewTitle = `${getTitleAdjectiveForLevel(titleInfo.currentLevel)} ${p.title}`;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setPendingPersona(key)}
                          className="w-full min-h-[60px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0 pr-3">
                            <PersonaBadgeIcon persona={key} size="sm" />
                            <div className="min-w-0">
                              <span className="text-[15px] font-bold text-[#202320] block truncate">
                                {previewTitle}
                              </span>
                              <span className="text-[12px] text-[#626961] mt-0.5 block truncate">
                                {p.description}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-full shrink-0 ${
                              isSelected ? 'border-[6px] border-black bg-white' : 'border-2 border-[#d2d7d1]'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="pt-3 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateStats({ persona: pendingPersona, selectedTitleId: 'default' });
                    onShowToast('탐험가 유형과 칭호가 변경되었어요');
                    setIsTitleSubPageOpen(false);
                  }}
                  className="w-full h-13 bg-black hover:bg-[#202320] text-white font-bold text-[15px] rounded-2xl transition-colors cursor-pointer"
                >
                  {getTitleAdjectiveForLevel(titleInfo.currentLevel)} {NATURALIST_PERSONAS[pendingPersona]?.title}로 적용
                </button>
              </div>
            </motion.div>
          ) : isLanguageSubPageOpen ? (
            /* ================= [SUB-PAGE] Language Selection ================= */
            <motion.div
              key="language-subpage"
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col h-full flex-1 overflow-hidden px-4 pt-3 pb-6"
            >
              <div className="flex items-center justify-between pb-3 shrink-0 border-b border-[#efefef]">
                <button
                  type="button"
                  onClick={() => setIsLanguageSubPageOpen(false)}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-[16px] font-bold text-[#202320]">언어 설정</span>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="py-3 space-y-4 flex-1 overflow-y-auto scrollbar-none">
                {/* System language auto-detect & Preview card */}
                <div className="p-4 rounded-2xl bg-[#f4fbdd] border border-[#dce8b0] space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[13px] font-bold text-[#202320]">앱 전체 · 생물 정보 자동 번역</p>
                      <p className="text-[11px] text-[#626961] mt-0.5 leading-relaxed">
                        메뉴, 생물 이름, AI 설명에 적용돼요 · 현지 서식종과 보호종 기준은 관찰 위치를 따릅니다
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const browserLang = (navigator.language || 'ko').slice(0, 2);
                        const matched = SUPPORTED_LANGUAGES.find((l) => l.code === browserLang) ? browserLang : 'ko';
                        onUpdateStats({ language: matched as any });
                        onShowToast(`시스템 언어(${SUPPORTED_LANGUAGES.find(l => l.code === matched)?.label})가 적용되었습니다.`);
                      }}
                      className="h-8 px-3 rounded-xl bg-[#202320] text-white text-[11px] font-bold shrink-0 cursor-pointer"
                    >
                      시스템 언어 감지
                    </button>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-[#dce8b0] flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-[#626961] block">표기 미리보기</span>
                      <span className="text-[11px] italic text-[#8c948a]">기준 학명 · Taraxacum officinale</span>
                    </div>
                    <span className="font-bold text-[#202320] text-right truncate">
                      {(() => {
                        const curLang = userStats.language || 'ko';
                        const sample = { koreanName: '서양민들레', scientificName: 'Taraxacum officinale', englishName: 'Common Dandelion' };
                        return formatSpeciesDisplayName(sample, {
                          language: curLang,
                          showEnglishNameWithLocal: userStats.showEnglishNameWithLocal !== false,
                          taxonomyDisplayMode: userStats.taxonomyDisplayMode,
                        });
                      })()}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {SUPPORTED_LANGUAGES.map((lang) => {
                    const isSelected = (userStats.language || 'ko') === lang.code;
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        onClick={() => {
                          onUpdateStats({ language: lang.code });
                          onShowToast(`언어가 ${lang.label}(으)로 변경되었습니다`);
                        }}
                        className={`min-h-[56px] p-3 rounded-2xl text-left transition-colors flex items-center justify-between cursor-pointer ${
                          isSelected
                            ? 'bg-black text-white border-2 border-black'
                            : 'bg-white text-[#202320] border border-[#e6e9e5] hover:bg-[#fbfbfb]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-lg shrink-0">{lang.flag}</span>
                          <div className="min-w-0">
                            <p translate="no" className="notranslate text-[13px] font-bold truncate leading-tight">{lang.nativeLabel}</p>
                            <p className={`text-[11px] truncate ${isSelected ? 'text-white/70' : 'text-[#626961]'}`}>
                              {lang.label}
                            </p>
                          </div>
                        </div>
                        {isSelected && <Check className="w-4 h-4 text-[#c4eb43] shrink-0 ml-1" />}
                      </button>
                    );
                  })}
                </div>

                <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                  {(userStats.language || 'ko') !== 'en' && (
                    <div className="p-4 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-[15px] font-semibold text-[#202320]">영문명 함께 보기</p>
                        <p className="text-[12px] text-[#626961] mt-0.5">
                          종명 옆에 영문 통칭을 함께 표시해요
                        </p>
                      </div>
                      {renderToggle(
                        userStats.showEnglishNameWithLocal !== false,
                        () => {
                          const currentVal = userStats.showEnglishNameWithLocal !== false;
                          onUpdateStats({ showEnglishNameWithLocal: !currentVal });
                          onShowToast(!currentVal ? '영문명 함께 보기가 켜졌습니다' : '영문명 함께 보기가 꺼졌습니다');
                        },
                        '영문명 함께 보기'
                      )}
                    </div>
                  )}

                  <div className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[15px] font-semibold text-[#202320]">학명 우선 표시</p>
                      <p className="text-[12px] text-[#626961] mt-0.5">
                        전 세계 공통 라틴 학명을 도감 제목으로 먼저 보여줘요
                      </p>
                    </div>
                    {renderToggle(
                      userStats.taxonomyDisplayMode === 'scientific_first',
                      () => {
                        const nextMode = userStats.taxonomyDisplayMode === 'scientific_first' ? 'common_first' : 'scientific_first';
                        onUpdateStats({ taxonomyDisplayMode: nextMode });
                        onShowToast(nextMode === 'scientific_first' ? '학명 우선 표시로 전환되었어요' : '통칭명 우선 표시로 전환되었어요');
                      },
                      '학명 우선 표시'
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          ) : isAccountSubPageOpen ? (
            /* ================= [SUB-PAGE] Connected Account Info ================= */
            <motion.div
              key="account-info-subpage"
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col h-full flex-1 overflow-hidden px-4 pt-3 pb-6"
            >
              <div className="flex items-center justify-between pb-3 shrink-0 border-b border-[#efefef]">
                <button
                  type="button"
                  onClick={() => setIsAccountSubPageOpen(false)}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-[16px] font-bold text-[#202320]">연동된 계정</span>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="py-4 space-y-4 flex-1 overflow-y-auto scrollbar-none">
                <div className="bg-white rounded-2xl p-5 border border-[#e6e9e5] space-y-3 text-center">
                  <div className="w-16 h-16 rounded-full bg-[#f4fbdd] border border-[#c4eb43] text-[#6d8911] text-2xl font-bold flex items-center justify-center mx-auto">
                    {userAccount.name ? userAccount.name[0] : '👤'}
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-[18px] font-bold text-[#202320]">{userAccount.name || '탐험가'}</h3>
                    <p className="text-[13px] text-[#626961]">{userAccount.email || '연동된 이메일 없음'}</p>
                  </div>
                  <p className="text-[12px] font-semibold text-[#626961]">
                    {userAccount.provider === 'apple' ? 'Apple 계정 연동' : 'Google 계정 연동'}
                  </p>
                </div>

                <div className="bg-white rounded-2xl p-4 border border-[#e6e9e5] space-y-3 text-[13px]">
                  <div className="flex justify-between pb-2.5 border-b border-[#f4f5f4]">
                    <span className="text-[#626961]">연동일</span>
                    <span className="font-semibold text-[#202320] tabular-nums">{userAccount.connectedAt || '최근'}</span>
                  </div>
                  <div className="flex justify-between pb-2.5 border-b border-[#f4f5f4]">
                    <span className="text-[#626961]">계정 유형</span>
                    <span className="font-semibold text-[#202320]">
                      {userAccount.isUnder14 ? '만 14세 미만 (보호자 동의)' : '일반 계정'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#626961]">상태</span>
                    <span className="font-bold text-[#6d8911] flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> 정상 연동 중
                    </span>
                  </div>
                </div>                <div className="space-y-3 pt-2">
                  {onLogout && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsAccountSubPageOpen(false);
                        setIsConfirmLogoutOpen(true);
                      }}
                      className="w-full h-12 rounded-xl bg-white border border-[#e6e9e5] hover:bg-[#fbfbfb] text-[#202320] font-bold text-[14px] cursor-pointer"
                    >
                      로그아웃
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsAccountSubPageOpen(false);
                      setIsConfirmDeleteAccountOpen(true);
                    }}
                    className="w-full h-12 rounded-xl bg-white border border-[#fee2e2] hover:bg-[#fff5f2] text-[#ff5100] font-bold text-[14px] cursor-pointer"
                  >
                    계정 삭제
                  </button>
                </div>
              </div>
            </motion.div>
          ) : isSubManagementSubPageOpen ? (
            /* ================= [SUB-PAGE] Subscription Contract Management ================= */
            <motion.div
              key="sub-management-subpage"
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col h-full flex-1 overflow-hidden px-4 pt-3 pb-6"
            >
              <div className="flex items-center justify-between pb-3 shrink-0 border-b border-[#efefef]">
                <button
                  type="button"
                  onClick={() => setIsSubManagementSubPageOpen(false)}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-[16px] font-bold text-[#202320]">이용권 관리</span>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="py-4 space-y-4 flex-1 overflow-y-auto scrollbar-none">
                <div className="bg-white rounded-2xl p-4 border border-[#e6e9e5] space-y-3">
                  <div className="flex items-center justify-between pb-3 border-b border-[#f4f5f4]">
                    <span className="text-[13px] font-semibold text-[#626961]">이용 중인 플랜</span>
                    <span className="text-[13px] font-bold text-[#6d8911]">
                      {userStats.planType === 'yearly'
                        ? 'MOALOG PRO 연간'
                        : userStats.planType === 'lifetime'
                        ? '평생 이용권'
                        : 'MOALOG PRO 월간'}
                    </span>
                  </div>

                  <div className="space-y-2.5 text-[13px]">
                    <div className="flex justify-between">
                      <span className="text-[#626961]">결제 수단</span>
                      <span className="font-semibold text-[#202320]">App Store / Google Play</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#626961]">이용 금액</span>
                      <span className="font-bold text-[#202320] tabular-nums">
                        {userStats.planType === 'yearly'
                          ? '연 29,000원'
                          : userStats.planType === 'lifetime'
                          ? '58,000원'
                          : '월 3,300원'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#626961]">적용 혜택</span>
                      <span className="font-bold text-[#6d8911] flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> 무제한 도감 · AI 분석
                      </span>
                    </div>
                  </div>
                </div>

                {userStats.isProUser && (
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={() => setIsCancelModalOpen(true)}
                      className="min-h-[44px] text-[12px] font-semibold text-[#8c948a] hover:text-[#ff5100] underline py-2 px-4 cursor-pointer"
                    >
                      구독 서비스 해지 신청
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          ) : isTrashSubPageOpen ? (
            /* ================= [SUB-PAGE] Trash Bin ================= */
            <motion.div
              key="trash-subpage"
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col h-full flex-1 overflow-hidden px-4 pt-3 pb-6"
            >
              <div className="flex items-center justify-between pb-3 shrink-0 border-b border-[#efefef]">
                <button
                  type="button"
                  onClick={() => setIsTrashSubPageOpen(false)}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-[16px] font-bold text-[#202320]">휴지통</span>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="py-3 space-y-3 flex-1 overflow-y-auto scrollbar-none">
                <div className="flex items-center justify-between px-1">
                  <p className="text-[12px] text-[#626961]">삭제된 기록은 30일 후 영구 삭제돼요</p>
                  {deletedSpecimens.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setIsConfirmEmptyTrashOpen(true)}
                      className="min-h-[36px] px-2 text-[12px] font-bold text-[#ff5100] cursor-pointer whitespace-nowrap"
                    >
                      모두 비우기
                    </button>
                  )}
                </div>

                {deletedSpecimens.length === 0 ? (
                  <div className="py-16 text-center text-[#8c948a] text-[13px]">
                    휴지통이 비어 있습니다.
                  </div>
                ) : (
                  deletedSpecimens.map((sp) => {
                    const daysLeft = sp.deletedAt
                      ? Math.max(0, 30 - Math.floor((Date.now() - sp.deletedAt) / 86400000))
                      : 30;

                    return (
                      <div
                        key={sp.id}
                        className="p-3.5 rounded-2xl bg-white border border-[#e6e9e5] flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-xl bg-[#f4f5f4] overflow-hidden shrink-0">
                            {sp.stickerImage || sp.originalImage ? (
                              <img src={sp.stickerImage || sp.originalImage} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#8c948a]">?</div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <h4 className="text-[14px] font-bold text-[#202320] truncate">{sp.koreanName}</h4>
                            <p className="text-[11px] text-[#626961] truncate tabular-nums">
                              {sp.observations?.[0]?.date || '날짜 미상'} · {daysLeft}일 남음
                            </p>
                          </div>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onRestoreSpecimen(sp.id)}
                            className="w-11 h-11 rounded-full bg-[#f4f5f4] hover:bg-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                            title="복구"
                            aria-label={`${sp.koreanName} 복구`}
                          >
                            <RefreshCw className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPermanentDeleteSpecimenId(sp.id)}
                            className="w-11 h-11 rounded-full bg-[#f4f5f4] hover:bg-[#fee2e2] text-[#ff5100] flex items-center justify-center cursor-pointer"
                            title="영구 삭제"
                            aria-label={`${sp.koreanName} 영구 삭제`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </motion.div>
          ) : isNotificationSubPageOpen ? (
            /* ================= [SUB-PAGE] 통합 알림 설정 ================= */
            <motion.div
              key="notifications-subpage"
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col h-full flex-1 overflow-hidden px-4 pt-3 pb-6"
            >
              <div className="flex items-center justify-between pb-3 shrink-0 border-b border-[#efefef]">
                <button
                  type="button"
                  onClick={() => setIsNotificationSubPageOpen(false)}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-[16px] font-bold text-[#202320]">알림</span>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="py-4 space-y-6 flex-1 overflow-y-auto scrollbar-none">
                {/* 기기 알림 권한 안내 배너 (허용되지 않았을 때만 표시) */}
                {deviceNotifPermission !== 'granted' && (
                  <div className="p-4 rounded-2xl bg-white border border-[#e6e9e5] text-center space-y-3">
                    <div className="space-y-1">
                      <p className="text-[15px] font-bold text-[#202320]">
                        기기 알림을 켜고 빠르게 소식을 받아보세요!
                      </p>
                      <p className="text-[12px] text-[#626961] leading-relaxed">
                        {deviceNotifPermission === 'denied'
                          ? "브라우저 설정에서 알림이 차단되어 있어요. 허용 후 아래 '설정 새로고침'을 눌러주세요."
                          : "기기에서 설정이 불가한 경우, 아래의 '설정 새로고침'을 눌러 앱 내 알림으로 이용할 수 있어요."}
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2 max-w-[280px] mx-auto">
                      <button
                        type="button"
                        onClick={handleRequestDeviceNotifications}
                        className="flex-1 h-11 px-4 rounded-xl bg-black hover:bg-[#202320] text-white text-[13px] font-bold cursor-pointer whitespace-nowrap"
                      >
                        기기 알림 켜기
                      </button>
                      <button
                        type="button"
                        onClick={refreshDeviceNotificationPermission}
                        className="flex-1 h-11 px-4 rounded-xl bg-[#f4f5f4] hover:bg-[#eaede9] text-[#202320] text-[13px] font-bold cursor-pointer whitespace-nowrap"
                      >
                        설정 새로고침
                      </button>
                    </div>
                  </div>
                )}

                {/* 최상단 마스터 알림 블록 */}
                <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                  <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[15px] font-semibold text-[#202320] block">이벤트 · 새 소식 푸시</span>
                      <span className="text-[11.5px] text-[#8c948a] mt-0.5 block tabular-nums">
                        {marketingAlertsOn
                          ? '생태 캠페인 · 시즌 업데이트 안내 수신 중'
                          : `혜택 소식 수신 해제 ${marketingDateLabel}`}
                      </span>
                    </div>
                    {renderToggle(
                      marketingAlertsOn,
                      () => {
                        const next = !marketingAlertsOn;
                        const today = new Date();
                        const formatted = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(
                          2,
                          '0'
                        )}.${String(today.getDate()).padStart(2, '0')}.`;
                        onUpdateStats({
                          marketingAlertsEnabled: next,
                          marketingConsentUpdatedAt: formatted,
                        });
                        onShowToast(next ? '이벤트 · 새 소식 알림이 켜졌습니다' : '이벤트 · 새 소식 알림이 해제되었습니다');
                      },
                      '이벤트 · 새 소식 푸시'
                    )}
                  </div>

                  <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[15px] font-bold text-[#202320] block">알림 받기</span>
                      <span className="text-[12px] text-[#626961] mt-0.5 block">
                        끄면 아래 모든 세부 알림이 일시 중단돼요
                      </span>
                    </div>
                    {renderToggle(
                      masterAlertsOn,
                      () => {
                        const next = !masterAlertsOn;
                        onUpdateStats({ masterAlertsEnabled: next });
                        onShowToast(next ? '전체 알림이 켜졌습니다' : '전체 알림이 꺼졌습니다');
                      },
                      '전체 알림 받기'
                    )}
                  </div>
                </div>

                {!masterAlertsOn && (
                  <div className="px-4 py-3 rounded-2xl bg-[#f4f5f4] flex items-center justify-between gap-3">
                    <span className="text-[12.5px] font-medium text-[#626961]">
                      전체 알림이 꺼져 있어 세부 알림이 일시 중단됐어요.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateStats({ masterAlertsEnabled: true });
                        onShowToast('전체 알림이 켜졌습니다');
                      }}
                      className="text-[12.5px] font-bold text-[#202320] hover:underline shrink-0 cursor-pointer"
                    >
                      다시 켜기
                    </button>
                  </div>
                )}

                {/* 세부 알림 카테고리 (전체 알림 OFF 시 일괄 비활성 시각 피드백) */}
                <div
                  className={`space-y-5 transition-opacity ${
                    masterAlertsOn ? 'opacity-100' : 'opacity-45 pointer-events-none'
                  }`}
                >
                  {/* 카테고리 1: 도감 · 포착 */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[#8c948a] px-1">도감 · 포착</h3>
                    <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-[15px] font-semibold text-[#202320] block">새 생물 포착 · 도감 등록</span>
                          <span className="text-xs text-[#626961] mt-0.5 block">도감 신규 수집 및 관찰 기록 완료 안내</span>
                        </div>
                        {renderToggle(
                          captureBadgeAlertOn,
                          () => {
                            onUpdateStats({ captureBadgeAlertsEnabled: !captureBadgeAlertOn });
                            onShowToast('알림 설정이 저장되었습니다');
                          },
                          '새 생물 포착 · 도감 등록'
                        )}
                      </div>

                      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-[15px] font-semibold text-[#202320] block">뱃지 획득 · 칭호 승급</span>
                          <span className="text-xs text-[#626961] mt-0.5 block">새 뱃지 달성 및 탐험가 레벨업 안내</span>
                        </div>
                        {renderToggle(
                          badgePromoteAlertOn,
                          () => {
                            updateMapSettingsPatch({ notifyBadge: !badgePromoteAlertOn });
                            onShowToast('알림 설정이 저장되었습니다');
                          },
                          '뱃지 획득 · 칭호 승급'
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 카테고리 2: 출석 · 퀘스트 */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[#8c948a] px-1">출석 · 탐사 리마인드</h3>
                    <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-[15px] font-semibold text-[#202320] block">연속 출석 · 퀘스트 알림</span>
                          <span className="text-xs text-[#626961] mt-0.5 block">연속 탐사 기록 유지 및 오늘의 퀘스트 안내</span>
                        </div>
                        {renderToggle(
                          questAlertOn,
                          () => {
                            onUpdateStats({ questAlertsEnabled: !questAlertOn });
                            onShowToast('알림 설정이 저장되었습니다');
                          },
                          '연속 출석 · 퀘스트 알림'
                        )}
                      </div>

                      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-[15px] font-semibold text-[#202320] block">실시간 탐사 배너</span>
                          <span className="text-xs text-[#626961] mt-0.5 block">잠금화면·상단 배너로 탐사 진행 현황 표시</span>
                        </div>
                        {renderToggle(
                          liveActivityAlertOn,
                          () => {
                            onUpdateStats({ liveActivityAlertsEnabled: !liveActivityAlertOn });
                            onShowToast('알림 설정이 저장되었습니다');
                          },
                          '실시간 탐사 배너'
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 카테고리 3: 탐험맵 · 커뮤니티 */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[#8c948a] px-1">탐험맵 · 커뮤니티</h3>
                    <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-[15px] font-semibold text-[#202320] block">주변 새 생태 기록</span>
                          <span className="text-xs text-[#626961] mt-0.5 block">현재 활동 지역 인근의 새로운 관찰 소식</span>
                        </div>
                        {renderToggle(
                          mapNearbyAlertOn,
                          () => {
                            const next = !mapNearbyAlertOn;
                            onUpdateStats({
                              pushDiscoveryAlerts: next,
                              mapSettings: { ...userStats.mapSettings, notifyNearby: next },
                            });
                            onShowToast('알림 설정이 저장되었습니다');
                          },
                          '주변 새 생태 기록'
                        )}
                      </div>

                      <div className={`px-4 py-3.5 flex items-center justify-between gap-3 ${!communityActive ? 'opacity-55' : ''}`}>
                        <div className="min-w-0">
                          <span className="text-[15px] font-semibold text-[#202320] block">
                            내 메모에 댓글{!communityActive ? ' · 준비 중' : ''}
                          </span>
                          <span className="text-xs text-[#626961] mt-0.5 block">내 관찰 메모에 달린 새 댓글 알림</span>
                        </div>
                        {renderToggle(
                          mapCommentAlertOn,
                          () => {
                            updateMapSettingsPatch({ notifyComment: !mapCommentAlertOn });
                            onShowToast('알림 설정이 저장되었습니다');
                          },
                          '내 메모에 댓글'
                        )}
                      </div>

                      <div className={`px-4 py-3.5 flex items-center justify-between gap-3 ${!communityActive ? 'opacity-55' : ''}`}>
                        <div className="min-w-0">
                          <span className="text-[15px] font-semibold text-[#202320] block">
                            내 메모에 하트{!communityActive ? ' · 준비 중' : ''}
                          </span>
                          <span className="text-xs text-[#626961] mt-0.5 block">다른 탐험가가 남긴 응원 하트 알림</span>
                        </div>
                        {renderToggle(
                          mapLikeAlertOn,
                          () => {
                            updateMapSettingsPatch({ notifyLike: !mapLikeAlertOn });
                            onShowToast('알림 설정이 저장되었습니다');
                          },
                          '내 메모에 하트'
                        )}
                      </div>

                      <div className={`px-4 py-3.5 flex items-center justify-between gap-3 ${!communityActive ? 'opacity-55' : ''}`}>
                        <div className="min-w-0">
                          <span className="text-[15px] font-semibold text-[#202320] block">
                            내 댓글에 답글{!communityActive ? ' · 준비 중' : ''}
                          </span>
                          <span className="text-xs text-[#626961] mt-0.5 block">내가 작성한 댓글에 달린 답글 알림</span>
                        </div>
                        {renderToggle(
                          mapReplyAlertOn,
                          () => {
                            updateMapSettingsPatch({ notifyReply: !mapReplyAlertOn });
                            onShowToast('알림 설정이 저장되었습니다');
                          },
                          '내 댓글에 답글'
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          ) : isPrivacySubPageOpen ? (
            /* ================= [SUB-PAGE] 공개 설정 ================= */
            <motion.div
              key="privacy-subpage"
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col h-full flex-1 overflow-hidden px-4 pt-3 pb-6"
            >
              <div className="flex items-center justify-between pb-3 shrink-0 border-b border-[#efefef]">
                <button
                  type="button"
                  onClick={() => setIsPrivacySubPageOpen(false)}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-[16px] font-bold text-[#202320]">공개 설정</span>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="py-4 space-y-5 flex-1 overflow-y-auto scrollbar-none">
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-[#8c948a] px-1">프로필 공개 범위</h3>
                  <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                    <div className="px-4 py-4 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-[15px] font-bold text-[#202320] block">포착 기록</span>
                        <span className="text-[12px] text-[#626961] mt-1 block leading-relaxed">
                          끄면 다른 사람에게 내 포착 기록과 수집 종 수가 보이지 않고 나만 볼 수 있어요.
                        </span>
                      </div>
                      {renderToggle(
                        captureRecordsPublicOn,
                        () => {
                          const next = !captureRecordsPublicOn;
                          onUpdateStats({ captureRecordsPublic: next });
                          onShowToast(next ? '포착 기록이 공개되었습니다' : '포착 기록이 비공개로 전환되었습니다');
                        },
                        '포착 기록 공개'
                      )}
                    </div>

                    <div className="px-4 py-4 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-[15px] font-bold text-[#202320] block">획득 뱃지</span>
                        <span className="text-[12px] text-[#626961] mt-1 block leading-relaxed">
                          끄면 내 프로필의 획득 뱃지 목록이 다른 탐험가에게 보이지 않아요.
                        </span>
                      </div>
                      {renderToggle(
                        badgeHistoryPublicOn,
                        () => {
                          const next = !badgeHistoryPublicOn;
                          onUpdateStats({ badgeHistoryPublic: next });
                          onShowToast(next ? '획득 뱃지가 공개되었습니다' : '획득 뱃지가 비공개로 전환되었습니다');
                        },
                        '획득 뱃지 공개'
                      )}
                    </div>

                    <div className="px-4 py-4 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-[15px] font-bold text-[#202320] block">탐험 랭킹</span>
                        <span className="text-[12px] text-[#626961] mt-1 block leading-relaxed">
                          {isUnder14
                            ? '만 14세 미만 계정은 안전 정책상 랭킹에 노출되지 않아요.'
                            : '끄면 전체 탐험 랭킹 목록에 내 이름과 순위가 표시되지 않아요.'}
                        </span>
                      </div>
                      {renderToggle(
                        rankingPublicOn,
                        () => {
                          if (isUnder14) {
                            onShowToast('만 14세 미만 보호 정책상 랭킹은 항상 비공개입니다.');
                            return;
                          }
                          const nextHide = rankingPublicOn;
                          onUpdateStats({ hideFromRanking: nextHide });
                          onShowToast(nextHide ? '탐험 랭킹에서 내 이름을 숨겼어요' : '탐험 랭킹에 다시 참여합니다');
                        },
                        '탐험 랭킹 공개'
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-[#8c948a] px-1">지도 위치 보호</h3>
                  <div className="bg-white rounded-2xl border border-[#e6e9e5] px-4 py-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[15px] font-bold text-[#202320] block">정확한 발견 위치 숨기기</span>
                      <span className="text-[12px] text-[#626961] mt-1 block leading-relaxed">
                        켜면 지도에 메모를 올릴 때 정확한 위치 대신 약 2km 주변 권역으로 표시해요.
                      </span>
                    </div>
                    {renderToggle(
                      hideExactLocationOn,
                      () => {
                        const next = !hideExactLocationOn;
                        updateMapSettingsPatch({ hideExactLocation: next });
                        onShowToast(next ? '정확한 위치 보호가 켜졌습니다' : '정확한 위치 보호가 꺼졌습니다');
                      },
                      '정확한 발견 위치 숨기기'
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          ) : isUnitSubPageOpen ? (
            /* ================= [SUB-PAGE] 단위 설정 ================= */
            <motion.div
              key="unit-subpage"
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col h-full flex-1 overflow-hidden px-4 pt-3 pb-6"
            >
              <div className="flex items-center justify-between pb-3 shrink-0 border-b border-[#efefef]">
                <button
                  type="button"
                  onClick={() => setIsUnitSubPageOpen(false)}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-[16px] font-bold text-[#202320]">단위 설정</span>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="py-4 space-y-3 flex-1 overflow-y-auto scrollbar-none">
                <p className="text-[13px] text-[#626961] px-1">
                  탐험맵 거리와 기상 표시에 적용할 단위를 선택하세요
                </p>
                <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4] overflow-hidden">
                  {[
                    {
                      id: 'metric' as const,
                      title: '미터법 (km, m, °C)',
                      desc: '대한민국·유럽·아시아 등 대부분의 국가 기준',
                    },
                    {
                      id: 'imperial' as const,
                      title: '야드파운드법 (mi, ft, °F)',
                      desc: '미국 등 마일·화씨 단위 사용 국가 기준',
                    },
                  ].map((opt) => {
                    const selected = unitSystem === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          onUpdateStats({ unitSystem: opt.id });
                          onShowToast(`${opt.title}이 적용되었습니다`);
                        }}
                        className="w-full min-h-[64px] px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#fbfbfb] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <span className="text-[15px] font-bold text-[#202320] block">{opt.title}</span>
                          <span className="text-[12px] text-[#626961] mt-0.5 block">{opt.desc}</span>
                        </div>
                        <span
                          className={`w-5 h-5 rounded-full shrink-0 ${
                            selected ? 'border-[6px] border-black bg-white' : 'border-2 border-[#d2d7d1]'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          ) : (
            /* ================= [MAIN PAGE] 설정 ================= */
            <motion.div
              key="main-settings"
              initial={{ x: -24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 24, opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col h-full flex-1 overflow-hidden"
            >
              {/* Top Bar */}
              <div className="px-4 pt-3 pb-3 border-b border-[#efefef] flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center cursor-pointer"
                  aria-label="뒤로"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <h2 className="text-[16px] font-bold text-[#202320]">설정</h2>
                <div className="w-11" />
              </div>

              <div className="px-4 pt-4 pb-10 space-y-5 flex-1 overflow-y-auto scrollbar-none">
                {/* 1. 탐험가 프로필 · 이용권 */}
                <div className="space-y-2.5">
                  <div className="bg-white rounded-2xl border border-[#e6e9e5] p-4 space-y-3.5">
                    <div className="flex items-center gap-3">
                      <PersonaBadgeIcon persona={currentPersonaKey} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[16px] font-bold text-[#202320] truncate">
                          <span className="truncate">{titleInfo.activeTitle}</span>
                          <span aria-hidden="true" className="text-[#8c948a]">·</span>
                          <span className="text-[#6d8911] tabular-nums shrink-0">Lv.{titleInfo.currentLevel}</span>
                        </div>
                        <p className="text-xs text-[#626961] mt-0.5 tabular-nums truncate">
                          {currentPersona.title} · 수집 {collectedCount}종
                        </p>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[#f4f5f4]">
                      <button
                        type="button"
                        onClick={() => {
                          setPendingPersona(currentPersonaKey);
                          setIsTitleSubPageOpen(true);
                        }}
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#f4f5f4] hover:bg-[#eaede9] text-[13px] font-semibold text-[#202320] flex items-center justify-between transition-colors cursor-pointer"
                      >
                        <span className="truncate">내 칭호 · 유형</span>
                        <ChevronRight className="w-4 h-4 text-[#8c948a] shrink-0" />
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    id="btn-mypage-open-checkout"
                    onClick={() =>
                      userStats.isProUser ? setIsSubManagementSubPageOpen(true) : onOpenSubscriptionModal()
                    }
                    className={`w-full min-h-[62px] rounded-2xl border px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      userStats.isProUser
                        ? 'bg-gradient-to-r from-[#f7fde8] via-white to-white border-[#c4eb43] hover:bg-[#f4fbdd]/60'
                        : 'bg-gradient-to-r from-[#f9fded] via-white to-white border-[#d6e7b3] hover:border-[#c4eb43]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <span className="text-[14px] font-bold text-[#202320] tabular-nums block truncate">
                        {userStats.isProUser
                          ? 'MOALOG PRO · 무제한 도감'
                          : `무료 도감 · ${slotSummary.usedSlots} / ${slotSummary.totalFreeSlots}칸`}
                      </span>
                      {!userStats.isProUser && (
                        <div className="w-full max-w-[200px] h-1.5 rounded-full bg-[#edf1ea] overflow-hidden">
                          <div
                            className="h-full bg-[#a7e026] rounded-full transition-all"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round((slotSummary.usedSlots / Math.max(1, slotSummary.totalFreeSlots)) * 100)
                              )}%`,
                            }}
                          />
                        </div>
                      )}
                    </div>
                    <span
                      className={`text-[12px] font-bold flex items-center gap-0.5 shrink-0 whitespace-nowrap ${
                        userStats.isProUser
                          ? 'text-[#526b07]'
                          : 'px-2.5 py-1 rounded-full bg-[#c4eb43] text-[#202320]'
                      }`}
                    >
                      {userStats.isProUser ? '이용권 관리' : 'PRO 열기'}{' '}
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </button>
                </div>

                {/* 2. 앱 설정 (통합 알림 · 공개 설정 · 언어 · 단위 · 촬영) */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-[#8c948a] px-1">앱 설정</h3>
                  <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                    <button
                      type="button"
                      onClick={() => setIsNotificationSubPageOpen(true)}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#202320]">알림</span>
                      <span className="text-[13px] text-[#626961] flex items-center gap-1 whitespace-nowrap">
                        {deviceNotifPermission === 'denied' && masterAlertsOn ? '기기 권한 꺼짐' : notifSummary}
                        <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsPrivacySubPageOpen(true)}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#202320]">공개 설정</span>
                      <span className="text-[13px] text-[#626961] flex items-center gap-1 whitespace-nowrap">
                        {privacySummary}
                        <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsLanguageSubPageOpen(true)}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#202320]">언어</span>
                      <span className="text-[13px] text-[#626961] flex items-center gap-1 whitespace-nowrap">
                        {SUPPORTED_LANGUAGES.find((l) => l.code === (userStats.language || 'ko'))?.nativeLabel || '한국어'}
                        {userStats.taxonomyDisplayMode === 'scientific_first' ? ' · 학명 우선' : ''}
                        <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsUnitSubPageOpen(true)}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#202320]">단위</span>
                      <span className="text-[13px] text-[#626961] flex items-center gap-1 whitespace-nowrap tabular-nums">
                        {unitSystem === 'imperial' ? 'mi, ft, °F' : 'km, m, °C'}
                        <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                      </span>
                    </button>

                    <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                      <div>
                        <span className="text-[15px] font-semibold text-[#202320] block">카메라 셔터 · 효과음</span>
                        <span className="text-xs text-[#626961] mt-0.5 block">
                          끄면 무음으로 조용히 촬영해요
                        </span>
                      </div>
                      {renderToggle(
                        soundOn,
                        () => {
                          const next = !soundOn;
                          syncSilentCameraStorage(next);
                          onUpdateStats({ soundEnabled: next });
                          onShowToast(next ? '카메라 효과음이 켜졌습니다' : '무음 모드로 전환되었습니다');
                        },
                        '카메라 셔터 · 효과음'
                      )}
                    </div>

                    <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                      <div>
                        <span className="text-[15px] font-semibold text-[#202320] block">진동 피드백</span>
                        <span className="text-xs text-[#626961] mt-0.5 block">
                          촬영·스티커 등록 시 가벼운 진동
                        </span>
                      </div>
                      {renderToggle(
                        hapticsOn,
                        () => {
                          const next = !hapticsOn;
                          syncHapticsStorage(next);
                          onUpdateStats({ hapticsEnabled: next });
                          onShowToast(next ? '진동 피드백이 켜졌습니다' : '진동 피드백이 꺼졌습니다');
                        },
                        '진동 피드백'
                      )}
                    </div>



                    {!isUnder14 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (onOpenInviteEvent) {
                            onOpenInviteEvent();
                          } else {
                            onShowToast('친구 초대 이벤트가 곧 열려요.');
                          }
                        }}
                        className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <span className="text-[15px] font-semibold text-[#202320] block">
                            친구 초대{!friendInviteActive ? ' · 준비 중' : ''}
                          </span>
                          <span className="text-xs text-[#6d8911] font-medium mt-0.5 block tabular-nums">
                            {friendInviteActive
                              ? `초대 ${slotSummary.completedInvitesCount}/${slotSummary.maxInvites}명 · 도감 +1칸`
                              : '출시 이후 곧 만나보실 수 있어요'}
                          </span>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#8c948a] shrink-0" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 3. 탐험맵 */}
                {onOpenMapSettings && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[#8c948a] px-1">탐험맵</h3>
                    <div className="bg-white rounded-2xl border border-[#e6e9e5] overflow-hidden">
                      <button
                        type="button"
                        onClick={onOpenMapSettings}
                        className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 pr-3">
                          <span className="text-[15px] font-semibold text-[#202320] block">탐험맵 설정</span>
                          <span className="text-xs text-[#626961] mt-0.5 block truncate">
                            {isUnder14 ? '위치 권한 · 위치 보호' : '위치 권한 · 차단한 탐험가 관리'}
                          </span>
                        </div>
                        <span className="text-[13px] text-[#626961] flex items-center gap-1 whitespace-nowrap shrink-0">
                          {mapSettingsSummary}
                          <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Under-14 Age Policy Section */}
                {isUnder14 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[#8c948a] px-1">연령 보호</h3>
                    <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                      <div className="px-4 py-3.5 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[15px] font-semibold text-[#202320]">현재 계정 연령</span>
                          <span className="text-xs font-bold text-[#6d8911]">만 14세 미만</span>
                        </div>
                        <p className="text-xs text-[#626961] leading-relaxed">
                          외부 공유 · 탐험맵 댓글/하트 · 친구 초대 · 랭킹 공개는 보호 정책상 제한됩니다.
                        </p>
                      </div>
                      {userAccount.isLoggedIn && onUpdateAccount && (
                        <button
                          type="button"
                          onClick={() => {
                            setAdultTransitionStep('confirm');
                            setReconsentTerms(false);
                            setReconsentPrivacy(false);
                            setReconsentCommunity(false);
                            setIsConfirmAdultTransitionOpen(true);
                          }}
                          className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                        >
                          <span className="text-[15px] font-semibold text-[#6d8911]">만 14세가 되었어요 · 제한 해제</span>
                          <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* 5. 정보 · 계정 */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-[#8c948a] px-1">정보 · 계정</h3>
                  <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                    <button
                      type="button"
                      onClick={() => {
                        if (userAccount.isLoggedIn) {
                          setIsAccountSubPageOpen(true);
                        } else {
                          onOpenLoginModal();
                        }
                      }}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#202320]">연동된 계정</span>
                      <span className="text-[13px] text-[#626961] flex items-center gap-1 whitespace-nowrap">
                        {userAccount.isLoggedIn ? userAccount.name : '로그인 필요'}
                        <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsTrashSubPageOpen(true)}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#202320]">휴지통</span>
                      <span className="text-[13px] text-[#626961] flex items-center gap-1 tabular-nums whitespace-nowrap">
                        {deletedSpecimens.length > 0 ? `${deletedSpecimens.length}개` : '비어 있음'}
                        <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setLegalDocType('terms')}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#202320]">서비스 이용약관</span>
                      <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setLegalDocType('privacy')}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#202320]">개인정보 처리방침</span>
                      <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsDataSourcesOpen(true)}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#202320]">데이터 출처 · 라이선스</span>
                      <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                    </button>

                    <div className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between">
                      <span className="text-[15px] font-semibold text-[#202320]">앱 버전</span>
                      <span className="text-[13px] text-[#626961] tabular-nums">1.0.0</span>
                    </div>

                    {userAccount.isLoggedIn && (
                      <button
                        type="button"
                        id="btn-mypage-logout"
                        onClick={() => setIsConfirmLogoutOpen(true)}
                        className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                      >
                        <span className="text-[15px] font-semibold text-[#202320]">로그아웃</span>
                      </button>
                    )}

                    <button
                      type="button"
                      id="btn-mypage-delete-account"
                      onClick={() => setIsConfirmDeleteAccountOpen(true)}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fff1eb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#ff5100]">
                        {userAccount.isLoggedIn ? '계정 삭제' : '기기 기록 초기화'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ================= Confirmation & Legal Modals ================= */}
      {isCancelModalOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] max-w-sm w-full p-6 border border-[#e6e9e5] shadow-2xl space-y-4">
            <h3 className="text-[17px] font-bold text-[#202320]">정말 구독을 해지하시겠어요?</h3>
            <p className="text-[13px] text-[#555c54] leading-relaxed tabular-nums">
              해지하셔도 이미 모은 도감은 그대로 보존되며, 새 생물 등록만 무료 {slotSummary.totalFreeSlots}칸 기준으로 전환됩니다.
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsCancelModalOpen(false)}
                className="flex-1 h-12 bg-black text-white rounded-xl text-[14px] font-bold cursor-pointer"
              >
                혜택 유지하기
              </button>
              <button
                type="button"
                onClick={handleConfirmCancellation}
                className="flex-1 h-12 bg-[#f4f5f4] text-[#555c54] rounded-xl text-[14px] font-bold cursor-pointer"
              >
                해지하기
              </button>
            </div>
          </div>
        </div>
      )}

      {isConfirmEmptyTrashOpen && (
        <div className="fixed inset-0 z-70 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] max-w-xs w-full p-6 border border-[#e6e9e5] shadow-2xl space-y-4 text-center">
            <h3 className="text-[16px] font-bold text-[#202320]">휴지통을 비우시겠습니까?</h3>
            <p className="text-[13px] text-[#555c54] leading-relaxed">
              모든 항목이 영구 삭제되며 복구할 수 없습니다.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsConfirmEmptyTrashOpen(false)}
                className="flex-1 h-12 bg-[#f4f5f4] text-[#202320] rounded-xl text-[14px] font-bold cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  onEmptyTrash();
                  setIsConfirmEmptyTrashOpen(false);
                }}
                className="flex-1 h-12 bg-[#ff5100] text-white rounded-xl text-[14px] font-bold cursor-pointer"
              >
                비우기
              </button>
            </div>
          </div>
        </div>
      )}

      {permanentDeleteSpecimenId && (
        <div className="fixed inset-0 z-70 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] max-w-xs w-full p-6 border border-[#e6e9e5] shadow-2xl space-y-4 text-center">
            <h3 className="text-[16px] font-bold text-[#202320]">영구적으로 삭제할까요?</h3>
            <p className="text-[13px] text-[#555c54]">선택한 기록이 완전히 삭제되며 복구할 수 없습니다.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPermanentDeleteSpecimenId(null)}
                className="flex-1 h-12 bg-[#f4f5f4] text-[#202320] rounded-xl text-[14px] font-bold cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  if (permanentDeleteSpecimenId) onPermanentDeleteSpecimen(permanentDeleteSpecimenId);
                  setPermanentDeleteSpecimenId(null);
                }}
                className="flex-1 h-12 bg-[#ff5100] text-white rounded-xl text-[14px] font-bold cursor-pointer"
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      )}

      {isConfirmLogoutOpen && (
        <div className="fixed inset-0 z-70 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] max-w-xs w-full p-6 border border-[#e6e9e5] shadow-2xl space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-[#f4f5f4] text-[#202320] flex items-center justify-center mx-auto">
              <LogOut className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[16px] font-bold text-[#202320]">로그아웃 하시겠습니까?</h3>
              <p className="text-[12px] text-[#555c54] mt-1.5 leading-relaxed">
                기존 관찰 기록은 기기에 안전하게 보존됩니다.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsConfirmLogoutOpen(false)}
                className="flex-1 h-12 bg-[#f4f5f4] text-[#202320] rounded-xl text-[14px] font-bold cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsConfirmLogoutOpen(false);
                  if (onLogout) onLogout();
                }}
                className="flex-1 h-12 bg-black text-white rounded-xl text-[14px] font-bold cursor-pointer"
              >
                로그아웃
              </button>
            </div>
          </div>
        </div>
      )}

      {isConfirmDeleteAccountOpen && (
        <div className="fixed inset-0 z-70 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] max-w-xs w-full p-6 border border-[#e6e9e5] shadow-2xl space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-[#fff1eb] text-[#ff5100] flex items-center justify-center mx-auto">
              <UserX className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[16px] font-bold text-[#202320]">
                {userAccount.isLoggedIn ? '정말 회원 탈퇴하시겠습니까?' : '기기 기록을 초기화하시겠습니까?'}
              </h3>
              <p className="text-[12px] text-[#555c54] mt-1.5 leading-relaxed">
                {userAccount.isLoggedIn
                  ? '모든 도감 및 계정 정보가 영구 삭제되며 복구할 수 없습니다.'
                  : '이 기기에 저장된 도감 기록과 설정이 처음 상태로 초기화됩니다.'}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsConfirmDeleteAccountOpen(false)}
                className="flex-1 h-12 bg-[#f4f5f4] text-[#202320] rounded-xl text-[14px] font-bold cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsConfirmDeleteAccountOpen(false);
                  if (onDeleteAccount) onDeleteAccount();
                }}
                className="flex-1 h-12 bg-[#ff5100] text-white rounded-xl text-[14px] font-bold cursor-pointer"
              >
                {userAccount.isLoggedIn ? '탈퇴하기' : '초기화하기'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isConfirmAdultTransitionOpen && (
        <div className="fixed inset-0 z-70 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-[28px] sm:rounded-[24px] max-w-sm w-full p-6 border border-[#e6e9e5] shadow-2xl space-y-4">
            {adultTransitionStep === 'confirm' ? (
              <>
                <div className="w-12 h-12 rounded-full bg-[#f4fbdd] border border-[#c4eb43] text-[#6d8911] flex items-center justify-center mx-auto">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="text-center space-y-1.5">
                  <h3 className="text-[17px] font-bold text-[#202320]">만 14세가 되었나요?</h3>
                  <p className="text-[13px] text-[#555c54] leading-relaxed">
                    약관에 다시 동의하면 외부 공유, 탐험맵 메모·댓글·하트, 친구 초대, 랭킹 공개 기능이 열려요.
                  </p>
                </div>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsConfirmAdultTransitionOpen(false)}
                    className="flex-1 h-12 bg-[#f4f5f4] text-[#202320] rounded-xl text-[14px] font-bold cursor-pointer"
                  >
                    나중에
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdultTransitionStep('reconsent')}
                    className="flex-1 h-12 bg-black text-white rounded-xl text-[14px] font-bold cursor-pointer"
                  >
                    약관 동의하기
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-1">
                  <h3 className="text-[17px] font-bold text-[#202320]">만 14세 이상 약관 재동의</h3>
                  <p className="text-[12px] text-[#8c948a]">
                    일반 계정 전환을 위해 아래 필수 약관에 동의해 주세요.
                  </p>
                </div>

                <div className="bg-[#fbfbfb] rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                  {[
                    {
                      checked: reconsentTerms,
                      onChange: () => setReconsentTerms((v) => !v),
                      label: '[필수] 서비스 이용약관 동의',
                    },
                    {
                      checked: reconsentPrivacy,
                      onChange: () => setReconsentPrivacy((v) => !v),
                      label: '[필수] 개인정보 처리방침 동의',
                    },
                    {
                      checked: reconsentCommunity,
                      onChange: () => setReconsentCommunity((v) => !v),
                      label: '[필수] 커뮤니티 · 공유 이용 기준 동의',
                    },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={item.onChange}
                      className="w-full min-h-[48px] px-3.5 py-3 flex items-center gap-3 text-left cursor-pointer"
                    >
                      <span
                        className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                          item.checked ? 'bg-black text-white' : 'border border-[#d2d7d1] bg-white'
                        }`}
                      >
                        {item.checked && <Check className="w-3.5 h-3.5" />}
                      </span>
                      <span className="text-[13px] font-semibold text-[#202320]">{item.label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setAdultTransitionStep('confirm')}
                    className="flex-1 h-12 bg-[#f4f5f4] text-[#202320] rounded-xl text-[14px] font-bold cursor-pointer"
                  >
                    이전
                  </button>
                  <button
                    type="button"
                    disabled={!(reconsentTerms && reconsentPrivacy && reconsentCommunity)}
                    onClick={() => {
                      if (onUpdateAccount) {
                        onUpdateAccount({
                          isUnder14: false,
                          ageGroup: 'adult_or_teen14',
                          guardianConsentPending: false,
                        });
                      }
                      setIsConfirmAdultTransitionOpen(false);
                      onShowToast('일반 계정(만 14세 이상)으로 전환되었습니다.');
                    }}
                    className="flex-1 h-12 bg-black disabled:bg-[#d2d7d1] text-white rounded-xl text-[14px] font-bold cursor-pointer transition-colors"
                  >
                    동의하고 제한 해제
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {legalDocType && (
        <div className="fixed inset-0 z-70 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-[28px] sm:rounded-[24px] max-w-md w-full p-6 border border-[#e6e9e5] shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[17px] font-bold text-[#202320]">
                {legalDocType === 'terms' ? '서비스 이용약관' : '개인정보 처리방침'}
              </h3>
              <button
                type="button"
                onClick={() => setLegalDocType(null)}
                className="w-10 h-10 rounded-full bg-[#f4f5f4] hover:bg-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-[13px] text-[#555c54] leading-relaxed max-h-[55vh] overflow-y-auto pr-1">
              {legalDocType === 'terms' ? (
                <>
                  <div>
                    <p className="font-bold text-[#202320] mb-0.5">1. 생태 탐험 및 기록 원칙</p>
                    <p>모아로그는 자연 관찰과 야생 생물 기록을 위한 도감 서비스입니다. 훼손·포획·서식지 교란 없이 안전거리를 지켜 관찰해 주세요.</p>
                  </div>
                  <div>
                    <p className="font-bold text-[#202320] mb-0.5">2. 법정 보호종 위치 보호</p>
                    <p>천연기념물 및 멸종위기종으로 판별된 기록은 서식지 보호를 위해 공유 시 약 2km 단위의 광역 권역으로 자동 비식별 처리됩니다.</p>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <p className="font-bold text-[#202320] mb-0.5">1. 사진 EXIF 메타데이터 자동 제거</p>
                    <p>업로드되는 현장 사진의 상세 GPS 좌표와 기기 식별 메타데이터는 저장 및 분석 전 자동 제거됩니다.</p>
                  </div>
                  <div>
                    <p className="font-bold text-[#202320] mb-0.5">2. 위치 비식별 및 만 14세 미만 보호</p>
                    <p>공유 좌표는 안전 반경으로 완화 처리되며, 만 14세 미만 계정은 외부 공유 및 커뮤니티 기능이 제한됩니다.</p>
                  </div>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setLegalDocType(null)}
              className="w-full h-12 bg-black text-white rounded-xl text-[14px] font-bold cursor-pointer"
            >
              확인
            </button>
          </div>
        </div>
      )}

      <DataSourcesModal
        isOpen={isDataSourcesOpen}
        onClose={() => setIsDataSourcesOpen(false)}
      />
    </div>
  );
};

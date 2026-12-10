import React, { useState, useMemo, useEffect } from 'react';
import {
  CommunityMemo,
  ExplorerProfile,
  MapNotification,
  MemoReportReason,
  MemoVisibility,
  PublicSpecimenEntry,
  Specimen,
  UserAccount,
  UserStats,
} from '../types';
import {
  BIOBLITZ_HOTSPOTS,
  BioBlitzCenter,
  EXPLORER_LEVEL_RANKING_SEED,
  INITIAL_EXPLORER_PROFILES,
  REPORT_REASONS,
  detectProtectedSpecies,
  isSpecimenProtected,
} from '../data/communityMapData';
import {
  evaluateExplorerBadges,
  EvaluatedBadge,
} from '../data/badges';
import { obfuscateCoordinates, getProtectedRegionLabel } from '../utils/imagePrivacy';
import {
  getLevelFromXp,
  getRequiredXpForLevel,
  getTitleAdjectiveForLevel,
  NEW_SPECIES_XP_REWARD,
} from '../utils/levelPolicy';
import { getAppFeatureFlags, SoonOpenFeatureKey, isStage2PreviewMode, setStage2PreviewMode } from '../utils/launchPolicy';
import { getExplorerTitleInfo } from '../utils/explorerTitles';
import { getSpeciesTaxonomyCategoryLabel } from '../utils/speciesNameHelper';
import {
  X,
  Search,
  MapPin,
  Bookmark,
  Heart,
  MessageCircle,
  ShieldAlert,
  ShieldCheck,
  Flag,
  Ban,
  Send,
  Camera,
  Check,
  Bell,
  Settings,
  Trash2,
  ChevronRight,
  ChevronLeft,
  Sparkles,
  LogIn,
  Trophy,
  Share2,
  MoreHorizontal,
  Layers,
  Plus,
  Menu,
  Flame,
  Wifi,
  RotateCcw,
  AlertCircle,
  FileText,
  Clock,
  Download,
  Copy,
  BookOpen,
  Loader2,
  Lock,
  Info,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { HorizontalScrollStrip } from './HorizontalScrollStrip';
import {
  classifySearchIntent,
  detectRegionContext,
  formatDistanceForUser,
  getMemoScore,
  getSpecimenBestScore,
  isExplicitOverseasQuery,
  isKoreaCoord,
  isMemoInKorea,
  isPlaceInKorea,
  matchesRegionOrText,
  rankMajorPlacesForRegion,
  searchGlobalPlacesNominatim,
} from '../utils/mapSearchSmart';

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistanceLabel(km: number, unitSystem: 'metric' | 'imperial' = 'metric'): string {
  return formatDistanceForUser(km, unitSystem);
}

export function resolveMemoPlace(memo: CommunityMemo, allMemos: CommunityMemo[] = []): BioBlitzCenter {
  const byHotspot = BIOBLITZ_HOTSPOTS.find((h) => h.name === memo.placeName);
  if (byHotspot) return byHotspot;
  const firstMatchingMemo = allMemos.find((m) => m.placeName === memo.placeName) || memo;
  return {
    id: `memo-place-${firstMatchingMemo.id}`,
    name: memo.placeName || memo.regionLabel,
    habitatType: '탐사 관찰지',
    lat: firstMatchingMemo.lat,
    lng: firstMatchingMemo.lng,
    description: '탐험가들이 함께 방문하여 생태 관찰 기록을 남기는 공개 탐사 장소입니다.',
  };
}

function getTierBadgeLabel(tier: EvaluatedBadge['tier']): string {
  switch (tier) {
    case 'bronze':
      return '동 뱃지';
    case 'silver':
      return '은 뱃지';
    case 'gold':
      return '금 뱃지';
    case 'legend':
      return '마스터 뱃지';
  }
}

/* ============================================================================
   H-10 장소 상세 모달
   ============================================================================ */
interface PlaceDetailModalProps {
  place: BioBlitzCenter | null;
  onClose: () => void;
  memos: CommunityMemo[];
  isBookmarked: boolean;
  onToggleBookmarkPlace: (placeId: string) => void;
  userCenter: { lat: number; lng: number };
  onSelectMemo: (memo: CommunityMemo) => void;
  onMoveMapToPlace?: (place: BioBlitzCenter) => void;
}

export const PlaceDetailModal: React.FC<PlaceDetailModalProps> = ({
  place,
  onClose,
  memos,
  isBookmarked,
  onToggleBookmarkPlace,
  userCenter,
  onSelectMemo,
  onMoveMapToPlace,
}) => {
  const placeMemos = useMemo(() => {
    if (!place) return [];
    const matched = memos.filter(
      (m) =>
        !m.isProtectedSpecies &&
        (m.placeName.includes(place.name.split(' ')[0]) ||
          haversineKm(place.lat, place.lng, m.lat, m.lng) <= 2.5)
    );
    return matched;
  }, [memos, place]);

  const uniqueExplorers = useMemo(() => {
    const ids = new Set(placeMemos.map((m) => m.authorId));
    return ids.size;
  }, [placeMemos]);

  if (!place) return null;

  const latestRecord = placeMemos[0]?.createdAt || '기록 없음';

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/45 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[88vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Header */}
          <div className="px-4 pt-3 pb-2 flex items-center justify-between shrink-0 bg-[#fbfbfb]">
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs shrink-0"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h3 className="text-[17px] font-bold text-[#202320] truncate px-2">{place.name}</h3>
            <button
              type="button"
              onClick={() => onToggleBookmarkPlace(place.id)}
              className={`h-11 px-3.5 rounded-full border flex items-center gap-1.5 text-xs font-bold cursor-pointer shadow-2xs shrink-0 ${
                isBookmarked
                  ? 'bg-[#f4fbdd] border-[#c4eb43] text-[#6d8911]'
                  : 'bg-white border-[#e6e9e5] text-[#202320] hover:bg-[#f4f5f4]'
              }`}
              aria-label={isBookmarked ? '탐사지 찜 해제' : '탐사지 찜하기'}
            >
              <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
              <span>{isBookmarked ? '찜한 탐사지' : '탐사지 찜'}</span>
            </button>
          </div>

          <div className="px-4 pt-2 pb-8 overflow-y-auto overscroll-contain flex-1 space-y-5 scrollbar-none">
            {/* Location Mini-Card */}
            <div className="bg-white rounded-[20px] border border-[#e6e9e5] p-3 flex items-center gap-3.5">
              <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-[#eef5df] via-[#e2edcf] to-[#d6e6bc] border border-[#dce8c7] flex items-center justify-center relative shrink-0 overflow-hidden">
                <div className="w-10 h-10 rounded-full bg-[#3b82f6]/20 flex items-center justify-center">
                  <div className="w-3.5 h-3.5 rounded-full bg-[#2563eb] border-2 border-white shadow" />
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <h4 className="text-[16px] font-bold text-[#202320] truncate">{place.name}</h4>
                <p className="text-xs text-[#626961] mt-1 leading-snug">{place.description}</p>
                <div className="flex items-center justify-between gap-2 mt-1.5">
                  <p className="text-[11px] text-[#8c948a] tabular-nums truncate">
                    {place.habitatType} · 약 {formatDistanceLabel(haversineKm(userCenter.lat, userCenter.lng, place.lat, place.lng))}
                  </p>
                  {onMoveMapToPlace && (
                    <button
                      type="button"
                      onClick={() => {
                        onMoveMapToPlace(place);
                        onClose();
                      }}
                      className="text-[11px] font-bold text-[#202320] hover:text-[#6d8911] flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <MapPin className="w-3 h-3" />
                      <span>지도에서 보기</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* 3-Stat Bar */}
            <div className="bg-[#f4f5f4] rounded-[20px] grid grid-cols-3 divide-x divide-[#e6e9e5] py-4 text-center">
              <div>
                <span className="text-[18px] font-bold text-[#202320] tabular-nums block">
                  {placeMemos.length}개
                </span>
                <span className="text-[11px] font-medium text-[#8c948a]">기록</span>
              </div>
              <div>
                <span className="text-[18px] font-bold text-[#202320] tabular-nums block">
                  {uniqueExplorers}명
                </span>
                <span className="text-[11px] font-medium text-[#8c948a]">탐험가</span>
              </div>
              <div>
                <span className="text-[16px] font-bold text-[#202320] truncate block px-1">
                  {latestRecord}
                </span>
                <span className="text-[11px] font-medium text-[#8c948a]">마지막 기록</span>
              </div>
            </div>

            {/* Records List */}
            <div className="space-y-3">
              <div className="flex items-baseline gap-2">
                <h4 className="text-[18px] font-bold text-[#202320]">이 장소의 기록</h4>
                <span className="text-xs font-medium text-[#8c948a]">최신순</span>
              </div>

              {placeMemos.length === 0 ? (
                <div className="bg-white rounded-[20px] border border-[#e6e9e5] p-8 text-center text-xs text-[#8c948a]">
                  이 장소에 아직 등록된 메모가 없어요.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {placeMemos.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onSelectMemo(m);
                      }}
                      className="w-full bg-white rounded-[20px] border border-[#e6e9e5] p-3 flex items-center justify-between gap-3 text-left hover:border-[#d2d7d1] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-12 h-12 rounded-2xl bg-[#f4f5f4] overflow-hidden shrink-0">
                          {m.photoUrl ? (
                            <img
                              src={m.photoUrl}
                              alt={m.speciesKoreanName}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <Camera className="w-4 h-4 text-[#8c948a]" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <h5 className="text-[15px] font-bold text-[#202320] truncate">
                            {m.speciesKoreanName}
                          </h5>
                          <p className="text-xs text-[#8c948a] mt-0.5 truncate">
                            {getSpeciesTaxonomyCategoryLabel(m.category)} · {m.authorName}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-medium text-[#8c948a] shrink-0 tabular-nums">
                        {m.createdAt}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   구역(클러스터) 기록 모아보기 팝오버 — 핀 위에 작게 펼쳐지는 간결한 목록
   ============================================================================ */
export interface ClusterAreaGroup {
  id: string;
  centerLat: number;
  centerLng: number;
  memos: CommunityMemo[];
  specimens: Specimen[];
  publicEntries?: PublicSpecimenEntry[];
}

interface ClusterRecordsModalProps {
  cluster: ClusterAreaGroup | null;
  anchorPoint?: { x: number; y: number; width: number; height: number } | null;
  userCenter?: { lat: number; lng: number } | null;
  unitSystem?: 'metric' | 'imperial';
  under14?: boolean;
  onClose: () => void;
  onSelectMemo: (memo: CommunityMemo) => void;
  onSelectSpecimen: (specimen: Specimen) => void;
  onSelectPublicEntry?: (entry: PublicSpecimenEntry) => void;
}

function calcClusterDistKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const ClusterRecordsModal: React.FC<ClusterRecordsModalProps> = ({
  cluster,
  anchorPoint,
  userCenter,
  unitSystem = 'metric',
  under14 = false,
  onClose,
  onSelectMemo,
  onSelectSpecimen,
}) => {
  if (!cluster) return null;

  const popoverWidth = 268;
  const hasAnchor = Boolean(anchorPoint && anchorPoint.width > 0 && anchorPoint.height > 0);
  const placeBelow = hasAnchor ? anchorPoint!.y < 280 : false;
  const boxLeft = hasAnchor
    ? Math.min(
        Math.max(14, anchorPoint!.x - popoverWidth / 2),
        Math.max(14, anchorPoint!.width - popoverWidth - 14)
      )
    : undefined;

  const positionStyle: React.CSSProperties = hasAnchor
    ? {
        width: popoverWidth,
        left: boxLeft,
        ...(placeBelow
          ? { top: Math.min(anchorPoint!.y + 24, Math.max(112, anchorPoint!.height - 230)) }
          : { bottom: Math.max(120, anchorPoint!.height - anchorPoint!.y + 24) }),
      }
    : {
        width: popoverWidth,
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -56%)',
      };

  const formatItemDistance = (lat: number, lng: number, protectedFlag: boolean, regionOrPlace: string) => {
    if (protectedFlag) return regionOrPlace || '대략적인 위치';
    if (userCenter) {
      return formatDistanceForUser(
        calcClusterDistKm(userCenter.lat, userCenter.lng, lat, lng),
        unitSystem === 'imperial' ? 'imperial' : 'metric'
      );
    }
    return regionOrPlace;
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-30 pointer-events-auto" onClick={onClose}>
        <motion.div
          key={cluster.id}
          initial={{ opacity: 0, y: placeBelow ? -6 : 6, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: placeBelow ? -6 : 6, scale: 0.96 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          style={positionStyle}
          onClick={(e) => e.stopPropagation()}
          className="absolute pointer-events-auto"
        >
          <div className="bg-white rounded-[20px] shadow-[0_12px_32px_rgba(0,0,0,0.16)] border border-black/[0.06] overflow-hidden">
            <div className="max-h-[296px] overflow-y-auto overscroll-contain divide-y divide-[#f2f3f2] scrollbar-thin">
              {cluster.specimens.map((sp) => {
                const obsPhotos = Array.from(
                  new Set(
                    [
                      sp.originalImage,
                      sp.stickerImage,
                      ...(sp.observations?.map((o) => o.photoUrl).filter(Boolean) || []),
                    ].filter(Boolean) as string[]
                  )
                );
                const thumb = obsPhotos[0] || '';
                const hasMultiPhotos = obsPhotos.length > 1;
                const catLabel = getSpeciesTaxonomyCategoryLabel(sp.category);
                const protectedSp = isSpecimenProtected(sp);
                const locLabel =
                  typeof sp.locationCoord?.lat === 'number' && typeof sp.locationCoord?.lng === 'number'
                    ? formatItemDistance(
                        sp.locationCoord.lat,
                        sp.locationCoord.lng,
                        protectedSp,
                        sp.locationCoord?.city || sp.locationCoord?.name || '대략적인 위치'
                      )
                    : sp.locationCoord?.city || sp.locationCoord?.name || '';

                return (
                  <button
                    key={`cluster-sp-${sp.id}`}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectSpecimen(sp);
                    }}
                    className="w-full min-h-[56px] px-3.5 py-2.5 hover:bg-[#fafbfa] flex items-center gap-3 text-left cursor-pointer transition-colors"
                  >
                    <div className="relative w-11 h-11 rounded-[10px] bg-[#f4f5f4] overflow-hidden shrink-0 flex items-center justify-center">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={sp.koreanName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Camera className="w-4 h-4 text-[#8c948a]" />
                      )}
                      {hasMultiPhotos && (
                        <span className="absolute bottom-1 right-1 w-4 h-4 rounded-full bg-black/65 text-white flex items-center justify-center">
                          <Copy className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="block text-[14.5px] font-bold text-[#202320] truncate leading-tight">
                        {sp.koreanName}
                      </span>
                      <p className="text-[12px] text-[#8c948a] truncate mt-0.5 tabular-nums">
                        {catLabel} · 내 도감{locLabel ? ` · ${locLabel}` : ''}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#b5bab3] shrink-0" />
                  </button>
                );
              })}

              {cluster.memos.map((memo) => {
                const catLabel = memo.category ? getSpeciesTaxonomyCategoryLabel(memo.category) : '생물';
                const isPrivate = memo.visibility === 'private';
                const distOrLoc = formatItemDistance(
                  memo.lat,
                  memo.lng,
                  memo.isProtectedSpecies,
                  memo.isProtectedSpecies ? '대략적인 위치' : memo.placeName
                );
                const subtitle = isPrivate
                  ? `${catLabel}${distOrLoc ? ` · ${distOrLoc}` : ''}`
                  : under14
                  ? `${catLabel} · ${memo.authorId === 'me' ? '내 메모' : '탐험 메모'}${distOrLoc ? ` · ${distOrLoc}` : ''}`
                  : `${catLabel} · ${memo.authorName}${distOrLoc ? ` · ${distOrLoc}` : ''}`;

                return (
                  <button
                    key={`cluster-m-${memo.id}`}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectMemo(memo);
                    }}
                    className="w-full min-h-[56px] px-3.5 py-2.5 hover:bg-[#fafbfa] flex items-center gap-3 text-left cursor-pointer transition-colors"
                  >
                    <div className="relative w-11 h-11 rounded-[10px] bg-[#f4f5f4] overflow-hidden shrink-0 flex items-center justify-center">
                      {memo.photoUrl ? (
                        <img
                          src={memo.photoUrl}
                          alt={memo.speciesKoreanName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Camera className="w-4 h-4 text-[#8c948a]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="block text-[14.5px] font-bold text-[#202320] truncate leading-tight">
                        {memo.speciesKoreanName}
                      </span>
                      <p className="text-[12px] text-[#8c948a] truncate mt-0.5 flex items-center gap-1 tabular-nums">
                        {isPrivate && (
                          <>
                            <Lock className="w-3 h-3 text-[#626961] shrink-0" />
                            <span className="text-[#626961] font-medium shrink-0">나만 보기 ·</span>
                          </>
                        )}
                        <span className="truncate">{subtitle}</span>
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#b5bab3] shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   61 / Ⓘ-2 검색 · 장소 모달 (최근 검색어 · 최근 본 생물 · 분할 탭 & 더보기)
   ============================================================================ */
export interface RecentViewedSpeciesItem {
  id: string;
  kind: 'memo' | 'specimen';
  name: string;
  scientificName: string;
  subtitle: string;
  photoUrl: string;
  viewedAt: number;
}

const RECENT_SEARCHES_KEY = 'moalog_map_recent_searches_v1';
const RECENT_SPECIES_KEY = 'moalog_map_recent_species_v1';

export function recordRecentViewedSpecies(item: Omit<RecentViewedSpeciesItem, 'viewedAt'>) {
  try {
    const raw = localStorage.getItem(RECENT_SPECIES_KEY);
    const list: RecentViewedSpeciesItem[] = raw ? JSON.parse(raw) : [];
    const next: RecentViewedSpeciesItem[] = [
      { ...item, viewedAt: Date.now() },
      ...list.filter((entry) => !(entry.id === item.id && entry.kind === item.kind)),
    ].slice(0, 10);
    localStorage.setItem(RECENT_SPECIES_KEY, JSON.stringify(next));
  } catch {}
}

/* ============================================================================
   스마트 검색 로직은 ../utils/mapSearchSmart.ts 공용 유틸 사용
   ============================================================================ */

interface MapSearchPlacesModalProps {
  isOpen: boolean;
  onClose: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onApplySearchToMap?: (q: string) => void;
  memos: CommunityMemo[];
  specimens: Specimen[];
  userCenter: { lat: number; lng: number };
  userStats?: UserStats;
  bookmarkedPlaceIds: string[];
  onToggleBookmarkPlace: (placeId: string) => void;
  onSelectHotspot: (hotspot: BioBlitzCenter) => void;
  onLocatePlaceOnMap?: (hotspot: BioBlitzCenter) => void;
  onOpenPlaceDetail: (hotspot: BioBlitzCenter) => void;
  onSelectMemo: (memo: CommunityMemo) => void;
  onSelectSpecimen: (specimen: Specimen) => void;
}

export const MapSearchPlacesModal: React.FC<MapSearchPlacesModalProps> = ({
  isOpen,
  onClose,
  searchQuery,
  onSearchChange,
  onApplySearchToMap,
  memos,
  specimens,
  userCenter,
  userStats,
  bookmarkedPlaceIds,
  onToggleBookmarkPlace,
  onSelectHotspot,
  onLocatePlaceOnMap,
  onOpenPlaceDetail,
  onSelectMemo,
  onSelectSpecimen,
}) => {
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [recentSpecies, setRecentSpecies] = useState<RecentViewedSpeciesItem[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_SPECIES_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [includeOverseas, setIncludeOverseas] = useState(false);
  const [globalPlaceHits, setGlobalPlaceHits] = useState<BioBlitzCenter[]>([]);
  const [isSearchingGlobal, setIsSearchingGlobal] = useState(false);
  const [majorRegionFilter, setMajorRegionFilter] = useState<'local' | 'all' | 'KR' | 'JP' | 'EU' | 'US' | 'OTHER'>('local');

  const unitSystem = userStats?.unitSystem || 'metric';
  const regionContext = useMemo(
    () => detectRegionContext(userCenter.lat, userCenter.lng),
    [userCenter.lat, userCenter.lng]
  );

  useEffect(() => {
    if (!isOpen) return;
    setIncludeOverseas(false);
    setMajorRegionFilter('local');
    try {
      const rawS = localStorage.getItem(RECENT_SEARCHES_KEY);
      if (rawS) setRecentSearches(JSON.parse(rawS));
      const rawV = localStorage.getItem(RECENT_SPECIES_KEY);
      if (rawV) setRecentSpecies(JSON.parse(rawV));
    } catch {}
  }, [isOpen]);

  const q = searchQuery.trim().toLowerCase();

  useEffect(() => {
    setIncludeOverseas(false);
  }, [q]);

  const explicitOverseas = useMemo(() => isExplicitOverseasQuery(q), [q]);
  const allowOverseas = includeOverseas || explicitOverseas || !regionContext.isKorea;

  const saveRecentSearch = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((t) => t !== clean)].slice(0, 8);
      try {
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const removeRecentSearch = (term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((t) => t !== term);
      try {
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const clearAllRecentSearches = () => {
    setRecentSearches([]);
    try {
      localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch {}
  };

  const clearAllRecentSpecies = () => {
    setRecentSpecies([]);
    try {
      localStorage.removeItem(RECENT_SPECIES_KEY);
    } catch {}
  };

  const allPlaces = useMemo(() => {
    const map = new Map<string, BioBlitzCenter>();
    BIOBLITZ_HOTSPOTS.forEach((h) => {
      map.set(h.name, h);
    });
    memos.forEach((m) => {
      if (!m.placeName || m.isProtectedSpecies) return;
      if (!map.has(m.placeName)) {
        const reg = detectRegionContext(m.lat, m.lng);
        map.set(m.placeName, {
          id: `memo-place-${m.id}`,
          name: m.placeName,
          habitatType: '탐사 관찰지',
          lat: m.lat,
          lng: m.lng,
          country: reg.isKorea ? 'KR' : 'INTL',
          countryCode: reg.countryCode,
          countryLabel: reg.countryLabel,
          description: '탐험가들이 함께 방문하여 생태 관찰 기록을 남기는 공개 탐사 장소입니다.',
        });
      }
    });
    return Array.from(map.values());
  }, [memos]);

  const searchIntent = useMemo(() => classifySearchIntent(q, allPlaces), [q, allPlaces]);

  // Global Nominatim geocoding search fallback for any city/park worldwide
  useEffect(() => {
    if (!isOpen || q.length < 2) {
      setGlobalPlaceHits([]);
      setIsSearchingGlobal(false);
      return;
    }
    let cancelled = false;
    setIsSearchingGlobal(true);
    const timer = window.setTimeout(async () => {
      const hits = await searchGlobalPlacesNominatim(searchQuery.trim(), userStats?.language || 'ko');
      if (!cancelled) {
        setGlobalPlaceHits(hits);
        setIsSearchingGlobal(false);
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, q, searchQuery, userStats?.language]);

  const rankedMajorPlaces = useMemo(
    () => rankMajorPlacesForRegion(allPlaces, memos, specimens, userCenter.lat, userCenter.lng),
    [allPlaces, memos, specimens, userCenter.lat, userCenter.lng]
  );

  const displayedMajorPlaces = useMemo(() => {
    if (majorRegionFilter === 'local') {
      const localHits = rankedMajorPlaces.filter((item) => item.isSameRegion);
      return localHits.length > 0 ? localHits : rankedMajorPlaces;
    }
    if (majorRegionFilter === 'all') {
      return rankedMajorPlaces;
    }
    return rankedMajorPlaces.filter(({ place }) => {
      const cc = place.countryCode || detectRegionContext(place.lat, place.lng).countryCode;
      if (majorRegionFilter === 'KR') return cc === 'KR';
      if (majorRegionFilter === 'JP') return cc === 'JP';
      if (majorRegionFilter === 'EU') return cc === 'GB' || cc === 'FR' || cc === 'EU';
      if (majorRegionFilter === 'US') return cc === 'US';
      return cc !== 'KR' && cc !== 'JP' && cc !== 'GB' && cc !== 'FR' && cc !== 'EU' && cc !== 'US';
    });
  }, [rankedMajorPlaces, majorRegionFilter]);

  const localMatchingPlaces = useMemo(() => {
    if (!q || searchIntent !== 'place') return [];
    const list = allPlaces
      .filter((h) => allowOverseas || isPlaceInKorea(h))
      .filter((h) => matchesRegionOrText(`${h.name} ${h.description} ${h.habitatType} ${h.countryLabel || ''}`, q));
    return list
      .map((place) => {
        const count = memos.filter(
          (m) =>
            !m.isProtectedSpecies &&
            (m.placeName === place.name ||
              m.placeName.includes(place.name.split(' ')[0]) ||
              haversineKm(place.lat, place.lng, m.lat, m.lng) <= 2.5)
        ).length;
        const distKm = haversineKm(userCenter.lat, userCenter.lng, place.lat, place.lng);
        return { place, count, distKm };
      })
      .sort((a, b) => a.distKm - b.distKm);
  }, [q, searchIntent, allPlaces, allowOverseas, memos, userCenter]);

  const collectedSpecimens = useMemo(
    () => specimens.filter((s) => s.isCollected && !s.isPending && !s.isDeleted),
    [specimens]
  );

  const rawMatchedMemos = useMemo(() => {
    if (!q) return [];
    return memos.filter((m) =>
      matchesRegionOrText(
        `${m.speciesKoreanName} ${m.speciesScientificName} ${getSpeciesTaxonomyCategoryLabel(m.category)} ${m.regionLabel} ${
          m.isProtectedSpecies ? '' : m.placeName
        } ${m.memoText} ${m.authorName}`,
        q
      )
    );
  }, [memos, q]);

  const rawMatchedSpecimens = useMemo(() => {
    if (!q) return [];
    return collectedSpecimens.filter((s) =>
      matchesRegionOrText(
        `${s.koreanName} ${s.scientificName} ${getSpeciesTaxonomyCategoryLabel(s.category)} ${s.habitatType || ''} ${s.wikiSummary || ''} ${s.locationCoord?.city || ''} ${
          s.locationCoord?.district || ''
        } ${s.locationCoord?.name || ''}`,
        q
      )
    );
  }, [collectedSpecimens, q]);

  const isSpecimenDomestic = (sp: Specimen): boolean => {
    const locTxt = `${sp.locationCoord?.country || ''} ${sp.locationCoord?.city || ''} ${sp.locationCoord?.name || ''}`.toLowerCase();
    if (
      locTxt.includes('일본') ||
      locTxt.includes('영국') ||
      locTxt.includes('프랑스') ||
      locTxt.includes('미국') ||
      locTxt.includes('호주') ||
      locTxt.includes('케냐') ||
      locTxt.includes('코스타리카')
    ) {
      return false;
    }
    if (typeof sp.locationCoord?.lat === 'number' && typeof sp.locationCoord?.lng === 'number') {
      return isKoreaCoord(sp.locationCoord.lat, sp.locationCoord.lng);
    }
    return true;
  };

  const hiddenOverseasCount = useMemo(() => {
    if (!q || allowOverseas) return 0;
    const overseasPlaces =
      searchIntent === 'place'
        ? allPlaces.filter(
            (h) => !isPlaceInKorea(h) && matchesRegionOrText(`${h.name} ${h.description} ${h.habitatType}`, q)
          ).length
        : 0;
    const overseasMemos = rawMatchedMemos.filter((m) => !isMemoInKorea(m)).length;
    const overseasSpecimens = rawMatchedSpecimens.filter((s) => !isSpecimenDomestic(s)).length;
    return overseasPlaces + overseasMemos + overseasSpecimens;
  }, [q, allowOverseas, searchIntent, allPlaces, rawMatchedMemos, rawMatchedSpecimens]);

  type CreatureResult =
    | { kind: 'memo'; key: string; memo: CommunityMemo; score: number; nameHit: boolean }
    | { kind: 'specimen'; key: string; specimen: Specimen; score: number; nameHit: boolean };

  const combinedCreatureResults: CreatureResult[] = useMemo(() => {
    const filteredMemos = allowOverseas
      ? rawMatchedMemos
      : rawMatchedMemos.filter((m) => isMemoInKorea(m));
    const filteredSpecimens = allowOverseas
      ? rawMatchedSpecimens
      : rawMatchedSpecimens.filter((s) => isSpecimenDomestic(s));

    const list: CreatureResult[] = [];
    filteredSpecimens.forEach((specimen) => {
      const nameHit = specimen.koreanName.toLowerCase().includes(q);
      list.push({
        kind: 'specimen',
        key: `s-${specimen.id}`,
        specimen,
        score: getSpecimenBestScore(specimen),
        nameHit,
      });
    });
    filteredMemos.forEach((memo) => {
      const nameHit = memo.speciesKoreanName.toLowerCase().includes(q);
      list.push({
        kind: 'memo',
        key: `m-${memo.id}`,
        memo,
        score: getMemoScore(memo, collectedSpecimens),
        nameHit,
      });
    });

    list.sort((a, b) => {
      if (searchIntent === 'species' && a.nameHit !== b.nameHit) {
        return a.nameHit ? -1 : 1;
      }
      if (b.score !== a.score) return b.score - a.score;
      return a.kind === 'specimen' ? -1 : 1;
    });
    return list;
  }, [allowOverseas, rawMatchedMemos, rawMatchedSpecimens, collectedSpecimens, q, searchIntent]);

  // Merge Nominatim global results when place intent OR no local creature/place hits found
  const matchingPlaces = useMemo(() => {
    if (!q) return [];
    const showGlobal = searchIntent === 'place' || (localMatchingPlaces.length === 0 && combinedCreatureResults.length === 0);
    if (!showGlobal) return localMatchingPlaces;

    const merged = [...localMatchingPlaces];
    globalPlaceHits.forEach((hit) => {
      const alreadyClose = merged.some(
        (m) =>
          m.place.name.toLowerCase() === hit.name.toLowerCase() ||
          haversineKm(m.place.lat, m.place.lng, hit.lat, hit.lng) <= 2.0
      );
      if (!alreadyClose) {
        const distKm = haversineKm(userCenter.lat, userCenter.lng, hit.lat, hit.lng);
        const count = memos.filter(
          (m) => !m.isProtectedSpecies && haversineKm(hit.lat, hit.lng, m.lat, m.lng) <= 3.0
        ).length;
        merged.push({ place: hit, count, distKm });
      }
    });
    return merged;
  }, [q, searchIntent, localMatchingPlaces, combinedCreatureResults.length, globalPlaceHits, userCenter, memos]);

  if (!isOpen) return null;

  const totalResultsCount = matchingPlaces.length + combinedCreatureResults.length;

  const handleApplyTermToMap = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    saveRecentSearch(clean);
    onSearchChange(clean);
    if (combinedCreatureResults.length === 0 && matchingPlaces.length > 0 && localMatchingPlaces.length === 0) {
      handleJumpToPlace(matchingPlaces[0].place);
      return;
    }
    onApplySearchToMap?.(clean);
    onClose();
  };

  const handleOpenMemoResult = (memo: CommunityMemo) => {
    if (searchQuery.trim()) saveRecentSearch(searchQuery);
    const viewed: Omit<RecentViewedSpeciesItem, 'viewedAt'> = {
      id: memo.id,
      kind: 'memo',
      name: memo.speciesKoreanName,
      scientificName: memo.speciesScientificName,
      subtitle: `${memo.isProtectedSpecies ? memo.regionLabel : memo.placeName} · ${memo.authorName}`,
      photoUrl: memo.photoUrl,
    };
    recordRecentViewedSpecies(viewed);
    onSelectMemo(memo);
    onClose();
  };

  const handleOpenSpecimenResult = (sp: Specimen) => {
    if (searchQuery.trim()) saveRecentSearch(searchQuery);
    const thumb = sp.originalImage || sp.stickerImage || sp.observations?.[0]?.photoUrl || '';
    recordRecentViewedSpecies({
      id: sp.id,
      kind: 'specimen',
      name: sp.koreanName,
      scientificName: sp.scientificName,
      subtitle: `${sp.locationCoord?.name || sp.habitatType} · 내 기록`,
      photoUrl: thumb,
    });
    onSelectSpecimen(sp);
    onClose();
  };

  const handleOpenRecentViewed = (item: RecentViewedSpeciesItem) => {
    if (item.kind === 'memo') {
      const matchedMemo = memos.find((m) => m.id === item.id);
      if (matchedMemo) {
        handleOpenMemoResult(matchedMemo);
        return;
      }
    } else {
      const matchedSpecimen = specimens.find((s) => s.id === item.id);
      if (matchedSpecimen) {
        handleOpenSpecimenResult(matchedSpecimen);
        return;
      }
    }
    handleApplyTermToMap(item.name);
  };

  const handleJumpToPlace = (place: BioBlitzCenter) => {
    if (searchQuery.trim()) saveRecentSearch(searchQuery);
    if (onLocatePlaceOnMap) {
      onLocatePlaceOnMap(place);
    } else {
      onSelectHotspot(place);
      onOpenPlaceDetail(place);
    }
    onClose();
  };

  const renderCreatureRow = (entry: CreatureResult) => {
    if (entry.kind === 'memo') {
      const memo = entry.memo;
      return (
        <button
          key={entry.key}
          type="button"
          onClick={() => handleOpenMemoResult(memo)}
          className="w-full px-3.5 py-3 bg-white hover:bg-[#fafbfa] flex items-center gap-3 text-left cursor-pointer min-h-[64px] transition-colors"
        >
          {memo.photoUrl ? (
            <img
              src={memo.photoUrl}
              alt={memo.speciesKoreanName}
              referrerPolicy="no-referrer"
              className="w-12 aspect-square rounded-xl object-cover shrink-0 bg-[#f4f5f4]"
            />
          ) : (
            <div className="w-12 aspect-square rounded-xl bg-[#f4f5f4] flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4 text-[#8c948a]" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[15px] font-bold text-[#202320] truncate">
                {memo.speciesKoreanName}
              </span>
              {memo.isProtectedSpecies && (
                <span className="text-[11px] font-semibold text-[#6d8911] shrink-0">🛡️ 보호종</span>
              )}
            </div>
            <p className="text-xs text-[#626961] truncate mt-0.5">{memo.memoText}</p>
            <div className="text-[11px] text-[#8c948a] mt-0.5 truncate">
              탐험 메모 · {memo.authorName} · {memo.isProtectedSpecies ? memo.regionLabel : memo.placeName}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[11px] font-bold text-[#527012] tabular-nums">{entry.score}점</span>
            <ChevronRight className="w-4 h-4 text-[#b8beb6]" />
          </div>
        </button>
      );
    }

    const sp = entry.specimen;
    const thumb = sp.originalImage || sp.stickerImage || sp.observations?.[0]?.photoUrl;
    const spProtected = isSpecimenProtected(sp);
    const spPlaceLabel = spProtected
      ? getProtectedRegionLabel(sp.locationCoord?.name, sp.locationCoord?.city, sp.locationCoord?.district)
      : sp.locationCoord?.name || sp.habitatType;
    return (
      <button
        key={entry.key}
        type="button"
        onClick={() => handleOpenSpecimenResult(sp)}
        className="w-full px-3.5 py-3 bg-white hover:bg-[#fafbfa] flex items-center gap-3 text-left cursor-pointer min-h-[64px] transition-colors"
      >
        {thumb ? (
          <img
            src={thumb}
            alt={sp.koreanName}
            referrerPolicy="no-referrer"
            className="w-12 aspect-square rounded-xl object-cover shrink-0 bg-[#f4f5f4]"
          />
        ) : (
          <div className="w-12 aspect-square rounded-xl bg-[#f4f5f4] flex items-center justify-center shrink-0">
            <Camera className="w-4 h-4 text-[#8c948a]" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[15px] font-bold text-[#202320] truncate">{sp.koreanName}</span>
            {spProtected && (
              <span className="text-[11px] font-semibold text-[#6d8911] shrink-0">🛡️ 보호종</span>
            )}
          </div>
          <p className="text-xs text-[#626961] truncate mt-0.5">
            {sp.observations?.[0]?.memo || sp.wikiSummary || sp.habitatType}
          </p>
          <div className="text-[11px] text-[#8c948a] truncate mt-0.5">
            내 도감 · {spPlaceLabel}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[11px] font-bold text-[#202320] tabular-nums">{entry.score}점</span>
          <ChevronRight className="w-4 h-4 text-[#b8beb6]" />
        </div>
      </button>
    );
  };

  const defaultQuickTerms = regionContext.isKorea
    ? ['서울', '대전', '제주', '물총새', '원앙']
    : ['교토', '런던', '파리', '뉴욕', '물총새'];

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/45 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          className="w-full h-full sm:h-auto sm:max-h-[86vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* 61 Search Top Bar */}
          <div className="px-4 pt-3 pb-3 space-y-3 bg-[#fbfbfb] border-b border-[#e6e9e5]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] shrink-0 cursor-pointer shadow-2xs"
                aria-label="뒤로"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (searchQuery.trim()) {
                    handleApplyTermToMap(searchQuery);
                  }
                }}
                className="flex-1 relative flex items-center"
              >
                <Search className="w-4 h-4 text-[#8c948a] absolute left-3.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="전 세계 지역·공원이나 생물 이름 검색"
                  className="w-full h-11 pl-10 pr-9 rounded-2xl bg-[#f4f5f4] text-[14px] text-[#202320] placeholder:text-[#8c948a] focus:outline-none focus:ring-2 focus:ring-black/15"
                  autoFocus
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    className="absolute right-1.5 w-9 h-9 rounded-full flex items-center justify-center text-[#8c948a] hover:text-[#202320] hover:bg-[#f4f5f4] cursor-pointer"
                    aria-label="검색어 지우기"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </form>
            </div>

            {q && onApplySearchToMap && (
              <button
                type="button"
                onClick={() => handleApplyTermToMap(searchQuery)}
                className="w-full h-10 px-3.5 rounded-xl bg-[#202320] hover:bg-black text-white text-[13px] font-bold flex items-center justify-between cursor-pointer active:scale-[0.99] transition-all"
              >
                <span className="flex items-center gap-2 truncate">
                  <MapPin className="w-4 h-4 text-[#c4eb43] shrink-0" />
                  <span className="truncate">‘{searchQuery.trim()}’ 지도로 바로 보기</span>
                </span>
                <span className="text-[11px] text-white/75 shrink-0 tabular-nums">
                  {totalResultsCount}건
                </span>
              </button>
            )}
          </div>

          {/* Body */}
          <div className="p-4 overflow-y-auto space-y-5 flex-1 scrollbar-none">
            {!q ? (
              <>
                {/* 1. 최근 검색어 */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-[13px] font-bold text-[#202320] flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#8c948a]" />
                      <span>최근 검색어</span>
                    </h4>
                    {recentSearches.length > 0 && (
                      <button
                        type="button"
                        onClick={clearAllRecentSearches}
                        className="text-[11px] font-semibold text-[#8c948a] hover:text-[#202320] cursor-pointer"
                      >
                        전체 삭제
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {(recentSearches.length > 0 ? recentSearches : defaultQuickTerms).map(
                      (term) => {
                        const isSaved = recentSearches.includes(term);
                        return (
                          <div
                            key={term}
                            className="inline-flex items-center gap-1 pl-3 pr-2.5 py-1.5 rounded-full bg-white border border-[#e6e9e5] text-xs font-medium text-[#202320]"
                          >
                            <button
                              type="button"
                              onClick={() => handleApplyTermToMap(term)}
                              className="cursor-pointer hover:text-[#6d8911]"
                            >
                              {term}
                            </button>
                            {isSaved && (
                              <button
                                type="button"
                                onClick={() => removeRecentSearch(term)}
                                aria-label={`${term} 삭제`}
                                className="text-[#8c948a] hover:text-[#202320] cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      }
                    )}
                  </div>
                </div>

                {/* 2. 최근 본 생물 (1:1 비율) */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-[13px] font-bold text-[#202320]">최근 본 생물</h4>
                    {recentSpecies.length > 0 && (
                      <button
                        type="button"
                        onClick={clearAllRecentSpecies}
                        className="text-[11px] font-semibold text-[#8c948a] hover:text-[#202320] cursor-pointer"
                      >
                        전체 삭제
                      </button>
                    )}
                  </div>

                  {recentSpecies.length === 0 ? (
                    <p className="text-xs text-[#8c948a] py-1">
                      탐험맵에서 핀을 누르면 여기에 최근 본 생물이 모여요.
                    </p>
                  ) : (
                    <HorizontalScrollStrip className="flex items-center gap-2.5 pb-1">
                      {recentSpecies.map((item) => (
                        <button
                          key={`${item.kind}-${item.id}`}
                          type="button"
                          onClick={() => handleOpenRecentViewed(item)}
                          className="w-[118px] shrink-0 text-left space-y-1.5 cursor-pointer group"
                        >
                          <div className="w-full aspect-square rounded-2xl overflow-hidden bg-[#f4f5f4] flex items-center justify-center">
                            {item.photoUrl ? (
                              <img
                                src={item.photoUrl}
                                alt={item.name}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
                              />
                            ) : (
                              <Camera className="w-5 h-5 text-[#8c948a]" />
                            )}
                          </div>
                          <div className="px-0.5">
                            <div className="text-[12.5px] font-bold text-[#202320] truncate">
                              {item.name}
                            </div>
                            <div className="text-[10.5px] text-[#8c948a] truncate">
                              {item.subtitle}
                            </div>
                          </div>
                        </button>
                      ))}
                    </HorizontalScrollStrip>
                  )}
                </div>

                {/* 3. 지역별 주요 장소 · 기록 밀집·생태 거점 */}
                <div className="space-y-2.5 pt-2 border-t border-[#efefef]">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-[13px] font-bold text-[#202320] truncate">
                      {majorRegionFilter === 'local'
                        ? `주요 장소 · ${regionContext.countryLabel}`
                        : majorRegionFilter === 'all'
                        ? '전 세계 주요 장소'
                        : `주요 장소`}
                    </h4>
                    <span className="text-[11px] text-[#8c948a] shrink-0">기록 밀집 · 거리순</span>
                  </div>

                  <HorizontalScrollStrip className="flex items-center gap-1.5 pb-0.5">
                    {(
                      [
                        { id: 'local' as const, label: `현재 (${regionContext.countryLabel})` },
                        { id: 'all' as const, label: '전 세계' },
                        { id: 'KR' as const, label: '대한민국' },
                        { id: 'JP' as const, label: '일본' },
                        { id: 'EU' as const, label: '유럽' },
                        { id: 'US' as const, label: '북미' },
                        { id: 'OTHER' as const, label: '기타 지역' },
                      ]
                    ).map((tab) => {
                      const active = majorRegionFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setMajorRegionFilter(tab.id)}
                          className={`h-8 px-3 rounded-full text-[11.5px] font-semibold shrink-0 transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-[#202320] text-white'
                              : 'bg-[#f4f5f4] text-[#626961] hover:text-[#202320]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </HorizontalScrollStrip>

                  <HorizontalScrollStrip className="flex items-center gap-2 pb-1">
                    {displayedMajorPlaces.slice(0, 12).map(({ place, distKm, reasonLabel }) => {
                      const isBookmarked = bookmarkedPlaceIds.includes(place.id);
                      return (
                        <div
                          key={place.id}
                          className="shrink-0 max-w-[232px] rounded-2xl bg-white border border-[#e6e9e5] hover:border-[#202320] flex items-center overflow-hidden transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => handleJumpToPlace(place)}
                            className="min-h-[44px] min-w-0 flex-1 pl-3 pr-2.5 py-2 flex items-center gap-2 text-left cursor-pointer"
                          >
                            <MapPin className="w-3.5 h-3.5 text-[#6d8911] shrink-0" />
                            <div className="min-w-0 flex-1">
                              <span className="text-[13px] font-bold text-[#202320] block truncate">
                                {place.name}
                              </span>
                              <span className="text-[10.5px] text-[#8c948a] block truncate tabular-nums">
                                {reasonLabel} · {formatDistanceLabel(distKm, unitSystem)}
                              </span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleBookmarkPlace(place.id)}
                            aria-label={isBookmarked ? '장소 즐겨찾기 해제' : '장소 즐겨찾기 추가'}
                            className={`w-9 h-11 shrink-0 flex items-center justify-center border-l border-[#f0f2ef] cursor-pointer ${
                              isBookmarked ? 'text-[#6d8911]' : 'text-[#b8beb6] hover:text-[#202320]'
                            }`}
                          >
                            <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      );
                    })}
                  </HorizontalScrollStrip>
                </div>
              </>
            ) : totalResultsCount === 0 ? (
              <div className="text-center py-12 space-y-3">
                <div className="flex items-center justify-center gap-2 text-[13px] font-medium text-[#626961]">
                  {isSearchingGlobal && <Loader2 className="w-4 h-4 animate-spin text-[#6d8911]" />}
                  <span>
                    {isSearchingGlobal
                      ? '전 세계 지역과 생태 기록을 찾고 있어요...'
                      : `‘${searchQuery.trim()}’에 해당하는 장소나 생물 기록이 없어요.`}
                  </span>
                </div>
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  {hiddenOverseasCount > 0 && !allowOverseas && (
                    <button
                      type="button"
                      onClick={() => setIncludeOverseas(true)}
                      className="h-9 px-3.5 rounded-xl bg-[#202320] text-xs font-bold text-white cursor-pointer"
                    >
                      해외 기록 {hiddenOverseasCount}건 보기
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    className="h-9 px-3.5 rounded-xl bg-white border border-[#e6e9e5] text-xs font-bold text-[#202320] cursor-pointer"
                  >
                    검색어 지우기
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                {matchingPlaces.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-[#626961] tabular-nums">
                        장소 {matchingPlaces.length}곳
                      </h4>
                      {isSearchingGlobal && (
                        <span className="text-[11px] text-[#8c948a] inline-flex items-center gap-1">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          글로벌 검색 중
                        </span>
                      )}
                    </div>
                    <HorizontalScrollStrip className="flex items-center gap-2 pb-0.5">
                      {matchingPlaces.slice(0, 10).map(({ place, count, distKm }) => (
                        <button
                          key={place.id}
                          type="button"
                          onClick={() => handleJumpToPlace(place)}
                          className="shrink-0 min-h-[48px] px-3.5 py-2 rounded-2xl bg-white border border-[#e6e9e5] hover:border-[#202320] text-left flex items-center gap-2.5 cursor-pointer transition-colors max-w-[248px]"
                        >
                          <MapPin className="w-4 h-4 text-[#6d8911] shrink-0" />
                          <div className="min-w-0">
                            <span className="text-[13.5px] font-bold text-[#202320] block truncate">
                              {place.name}
                            </span>
                            <span className="text-[11px] text-[#8c948a] block truncate tabular-nums">
                              {place.countryLabel ? `${place.countryLabel} · ` : ''}
                              {place.habitatType}
                              {count > 0 ? ` · 기록 ${count}` : ''} · {formatDistanceLabel(distKm, unitSystem)}
                            </span>
                          </div>
                        </button>
                      ))}
                    </HorizontalScrollStrip>
                  </div>
                )}

                {combinedCreatureResults.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-[#626961] tabular-nums">
                        생물·기록 {combinedCreatureResults.length}개
                      </h4>
                      <span className="text-[11px] font-medium text-[#8c948a]">도감 점수 높은 순</span>
                    </div>
                    <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f0f1f0] overflow-hidden">
                      {combinedCreatureResults.map(renderCreatureRow)}
                    </div>
                  </div>
                )}

                {hiddenOverseasCount > 0 && !allowOverseas && (
                  <div className="pt-1 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setIncludeOverseas(true)}
                      className="text-[12px] font-semibold text-[#626961] hover:text-[#202320] px-3 py-1.5 rounded-full bg-[#f4f5f4] cursor-pointer"
                    >
                      해외 기록 {hiddenOverseasCount}건도 함께 보기
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   62 / Ⓘ-3 메모 상세 · 댓글 · 신고/차단 모달
   ============================================================================ */
interface MemoDetailModalProps {
  memo: CommunityMemo | null;
  allMemos?: CommunityMemo[];
  onClose: () => void;
  userAccount?: UserAccount;
  onOpenLoginModal?: () => void;
  isBookmarked: boolean;
  bookmarkedPlaceIds?: string[];
  hideProtectedLocations: boolean;
  onToggleLike: (memoId: string) => void;
  onToggleBookmark: (memoId: string) => void;
  onToggleBookmarkPlace?: (placeId: string) => void;
  onOpenPlaceDetail?: (place: BioBlitzCenter) => void;
  onAddComment: (memoId: string, content: string) => void;
  onOpenAuthorProfile: (authorId: string) => void;
  onReportMemo: (memoId: string, reason: MemoReportReason) => void;
  onBlockUser: (authorId: string, authorName: string) => void;
  onDeleteOwnMemo?: (memoId: string) => void;
  hasOwnCollectedSpecimen?: boolean;
  onOpenSpecimenBySpecies?: (speciesName: string, specimenId?: string) => void;
  onRequireStage2Community?: () => void;
  onShowToast?: (msg: string) => void;
}

export const MemoDetailModal: React.FC<MemoDetailModalProps> = ({
  memo,
  allMemos = [],
  onClose,
  userAccount,
  onOpenLoginModal,
  isBookmarked,
  bookmarkedPlaceIds = [],
  hideProtectedLocations,
  onToggleLike,
  onToggleBookmark,
  onToggleBookmarkPlace,
  onOpenPlaceDetail,
  onAddComment,
  onOpenAuthorProfile,
  onReportMemo,
  onBlockUser,
  onDeleteOwnMemo,
  hasOwnCollectedSpecimen = false,
  onOpenSpecimenBySpecies,
  onRequireStage2Community,
  onShowToast,
}) => {
  const [commentText, setCommentText] = useState('');
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isReportPanelOpen, setIsReportPanelOpen] = useState(false);
  const [selectedReason, setSelectedReason] = useState<MemoReportReason>('스팸 · 광고');
  const [isShareSheetOpen, setIsShareSheetOpen] = useState(false);
  const [isExportingShareCard, setIsExportingShareCard] = useState(false);
  const [sharePhotoIndex, setSharePhotoIndex] = useState(0);
  const [includePhotoLogoAndName, setIncludePhotoLogoAndName] = useState(true);
  const [isCreatingShareLink, setIsCreatingShareLink] = useState(false);

  const memoPhotos = useMemo(() => {
    if (!memo) return [];
    const list: string[] = [];
    if (Array.isArray(memo.photoUrls)) {
      for (const u of memo.photoUrls) {
        if (u && !list.includes(u)) list.push(u);
        if (list.length >= 5) break;
      }
    }
    if (memo.photoUrl && !list.includes(memo.photoUrl) && list.length < 5) {
      list.unshift(memo.photoUrl);
    }
    return list.slice(0, 5);
  }, [memo]);

  useEffect(() => {
    setIsShareSheetOpen(false);
    setSharePhotoIndex(0);
    setIncludePhotoLogoAndName(true);
  }, [memo?.id]);

  const extractedHashtags = useMemo(() => {
    if (!memo) return [];
    const hashMatches = memo.memoText.match(/#[가-힣a-zA-Z0-9_]+/g) || [];
    const baseTags = [
      `#${getSpeciesTaxonomyCategoryLabel(memo.category)}`,
      memo.isProtectedSpecies ? '#보호종서식지보호' : `#${memo.placeName.split(' ')[0]}`,
      memo.isProtectedSpecies ? '#보호종안전기록' : '#야외관찰',
    ];
    return Array.from(new Set([...hashMatches, ...baseTags])).slice(0, 5);
  }, [memo]);

  if (!memo) return null;

  const { under14, communityActive, showShare } = getAppFeatureFlags(userAccount);
  const isOwnMemo = memo.authorId === 'me';
  const isLoggedIn = !!userAccount?.isLoggedIn;
  const safeShareAreaLabel = memo.isProtectedSpecies
    ? memo.regionLabel
    : memo.regionLabel || `${memo.placeName.split(' ').slice(0, 2).join(' ')} 일대`;

  const visibilityText =
    memo.visibility === 'private'
      ? '나만 보기'
      : memo.visibility === 'nearby'
      ? '주변 탐험가'
      : '전체';

  const handleSubmitComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (under14) return;
    if (!communityActive) {
      onRequireStage2Community?.();
      return;
    }
    if (!isLoggedIn) {
      onOpenLoginModal?.();
      return;
    }
    const trimmed = commentText.trim();
    if (!trimmed) return;
    onAddComment(memo.id, trimmed);
    setCommentText('');
  };

  const activeSharePhotoUrl = memoPhotos[sharePhotoIndex] || memoPhotos[0] || memo.photoUrl || '';

  const handleShareMemoLink = async () => {
    if (under14 || !showShare) {
      onShowToast?.('만 14세 미만 회원은 기기에 사진 저장만 이용할 수 있어요.');
      return;
    }
    setIsCreatingShareLink(true);
    let shareUrl = typeof window !== 'undefined' ? window.location.origin : 'https://moalog.app';
    try {
      const res = await fetch('/api/memos/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          speciesKoreanName: memo.speciesKoreanName,
          speciesScientificName: memo.speciesScientificName,
          category: memo.category,
          memoText: memo.memoText,
          photoUrls: memoPhotos.slice(0, 5),
          regionLabel: safeShareAreaLabel,
          isProtectedSpecies: memo.isProtectedSpecies,
          authorName: memo.authorName,
          authorTitle: memo.authorTitle,
          authorEmoji: memo.authorEmoji,
          createdAt: memo.createdAt,
          isUnder14: under14,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.success && json.data?.path && typeof window !== 'undefined') {
          shareUrl = `${window.location.origin}${json.data.path}`;
        }
      }
    } catch {
      // Fallback to origin if network share creation fails
    } finally {
      setIsCreatingShareLink(false);
    }

    const title = `Moalog · ${memo.speciesKoreanName}`;
    const body = `[모아로그 탐험 메모] ${safeShareAreaLabel}에서 만난 ${memo.speciesKoreanName}\n"${memo.memoText}"\n\n${shareUrl}`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text: body, url: shareUrl });
        return;
      } catch {
        // User cancelled or share unsupported, fall through to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(body);
      onShowToast?.('익명 공유 링크와 문구를 복사했어요.');
    } catch {
      onShowToast?.('공유할 준비가 완료되었어요.');
    }
  };

  const handleDownloadSharePhoto = async () => {
    setIsExportingShareCard(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1080;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#f4f5f4';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      if (activeSharePhotoUrl) {
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            const scale = Math.max(canvas.width / img.width, canvas.height / img.height);
            const w = img.width * scale;
            const h = img.height * scale;
            const x = (canvas.width - w) / 2;
            const y = (canvas.height - h) / 2;
            ctx.drawImage(img, x, y, w, h);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = activeSharePhotoUrl;
        });
      }

      if (includePhotoLogoAndName) {
        const grad = ctx.createLinearGradient(0, canvas.height - 260, 0, canvas.height);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(0.45, 'rgba(0,0,0,0.45)');
        grad.addColorStop(1, 'rgba(0,0,0,0.82)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, canvas.height - 260, canvas.width, 260);

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 44px sans-serif';
        ctx.fillText(memo.speciesKoreanName, 48, canvas.height - 102);

        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.font = 'italic 26px sans-serif';
        ctx.fillText(memo.speciesScientificName || '', 48, canvas.height - 56);

        ctx.fillStyle = '#c4eb43';
        ctx.font = 'bold 34px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('Moalog', canvas.width - 48, canvas.height - 56);
        ctx.textAlign = 'left';
      }

      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `moalog-${memo.speciesKoreanName}-photo.png`;
      a.click();
      onShowToast?.('이미지를 기기에 저장했어요.');
    } catch {
      onShowToast?.('사진을 저장하는 중 문제가 발생했어요.');
    } finally {
      setIsExportingShareCard(false);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-white sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-lg bg-white sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col relative"
        >
          {/* 15 / 62 Header */}
          <div className="px-4 pt-3 pb-2.5 flex items-center justify-between gap-2 shrink-0 bg-white relative">
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 rounded-full bg-white border border-[#efefef] shadow-2xs hover:bg-[#f4f5f4] flex items-center justify-center text-[#202320] cursor-pointer shrink-0"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <h3 className="text-[16px] font-bold text-[#202320]">기록</h3>

            <div className="flex items-center gap-1.5 relative">
              {showShare && (
                <button
                  type="button"
                  onClick={() => setIsShareSheetOpen(true)}
                  className="w-11 h-11 rounded-full bg-white border border-[#efefef] shadow-2xs hover:bg-[#f4f5f4] flex items-center justify-center text-[#202320] cursor-pointer"
                  aria-label="탐험 메모 공유"
                >
                  <Share2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                className="w-11 h-11 rounded-full bg-white border border-[#efefef] shadow-2xs hover:bg-[#f4f5f4] flex items-center justify-center text-[#202320] cursor-pointer"
                aria-label="더보기"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {isMenuOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setIsMenuOpen(false)} />
                  <div className="absolute right-0 top-11 z-20 w-44 bg-white rounded-2xl border border-[#e6e9e5] shadow-xl py-1.5 text-xs">
                    {showShare && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsMenuOpen(false);
                          setIsShareSheetOpen(true);
                        }}
                        className="w-full px-3.5 py-2.5 text-left font-semibold text-[#202320] hover:bg-[#f4f5f4] flex items-center gap-2 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5 text-[#202320]" />
                        <span>공유하기</span>
                      </button>
                    )}
                    {!isOwnMemo ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setIsMenuOpen(false);
                            setIsReportPanelOpen(true);
                          }}
                          className="w-full px-3.5 py-2.5 text-left font-semibold text-[#202320] hover:bg-[#f4f5f4] flex items-center gap-2 cursor-pointer"
                        >
                          <Flag className="w-3.5 h-3.5 text-[#ff5100]" />
                          <span>메모 신고하기</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsMenuOpen(false);
                            onBlockUser(memo.authorId, memo.authorName);
                            onClose();
                          }}
                          className="w-full px-3.5 py-2.5 text-left font-semibold text-[#ff5100] hover:bg-[#fff1eb] flex items-center gap-2 cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>작성자 차단</span>
                        </button>
                      </>
                    ) : (
                      onDeleteOwnMemo && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsMenuOpen(false);
                            onDeleteOwnMemo(memo.id);
                            onClose();
                          }}
                          className="w-full px-3.5 py-2.5 text-left font-semibold text-[#ff5100] hover:bg-[#fff1eb] flex items-center gap-2 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>내 메모 삭제</span>
                        </button>
                      )
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="overflow-y-auto flex-1 scrollbar-none">
            {/* Report Drawer */}
            {isReportPanelOpen && !isOwnMemo && (
              <div className="m-4 p-4 rounded-2xl bg-[#fff4ef] border border-[#ff5100]/25 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#202320] flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-[#ff5100]" />
                    안전 신고 및 사용자 차단
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsReportPanelOpen(false)}
                    className="text-xs text-[#626961] hover:underline cursor-pointer"
                  >
                    닫기
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {REPORT_REASONS.map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setSelectedReason(reason)}
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border text-left cursor-pointer ${
                        selectedReason === reason
                          ? 'bg-black text-white border-black'
                          : 'bg-white text-[#202320] border-[#e6e9e5]'
                      }`}
                    >
                      {reason}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onReportMemo(memo.id, selectedReason);
                      setIsReportPanelOpen(false);
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-[#ff5100] text-white text-xs font-bold cursor-pointer"
                  >
                    이 메모 신고하기
                  </button>
                </div>
              </div>
            )}

            {/* 1:1 Square Photo */}
            <div className="relative bg-[#f4f5f4] aspect-square w-full overflow-hidden">
              {memo.photoUrl ? (
                <img
                  src={memo.photoUrl}
                  alt={memo.speciesKoreanName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <Camera className="w-10 h-10 text-[#8c948a]" />
                </div>
              )}
              <div className="absolute bottom-3 left-3">
                <span className="px-2.5 py-1 rounded-lg bg-black/65 backdrop-blur-xs text-white text-[11px] font-medium flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#c4eb43]" />
                  {memo.isProtectedSpecies
                    ? '보호종 위치 보호 · 반경 2km 일대 표시'
                    : '안전 반경 표시 · EXIF 제거됨'}
                </span>
              </div>
            </div>

            <div className="p-4 space-y-5">
              {/* Species Title + Clean Typographic Kicker + Direct Encyclopedia CTA */}
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 flex-wrap text-[11.5px] leading-none">
                  <span className="font-bold text-[#202320]">
                    {getSpeciesTaxonomyCategoryLabel(memo.category)}
                  </span>
                  {isOwnMemo && (
                    <>
                      <span className="text-[#c8cdc6]" aria-hidden="true">·</span>
                      <span className="font-bold text-[#527012]">내 글</span>
                    </>
                  )}
                  {memo.visibility === 'private' && (
                    <>
                      <span className="text-[#c8cdc6]" aria-hidden="true">·</span>
                      <span className="font-semibold text-[#626961]">🔒 나만 보기</span>
                    </>
                  )}
                  {memo.isProtectedSpecies && (
                    <>
                      <span className="text-[#c8cdc6]" aria-hidden="true">·</span>
                      <span className="font-semibold text-[#527012]">🛡️ 보호종</span>
                    </>
                  )}
                </div>

                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-2">
                      <h4 className="text-[21px] font-extrabold text-[#202320] leading-snug break-keep min-w-0 flex-1">
                        {memo.speciesKoreanName}
                      </h4>
                      <span className="w-6 h-6 rounded-md bg-gradient-to-br from-[#52b8ff] to-[#2563eb] text-white text-[11px] font-black flex items-center justify-center shadow-2xs shrink-0 mt-0.5">
                        S
                      </span>
                    </div>
                    <p className="text-xs text-[#8c948a] mt-1 italic">{memo.speciesScientificName}</p>
                  </div>

                  {onOpenSpecimenBySpecies && hasOwnCollectedSpecimen && (
                    <button
                      type="button"
                      onClick={() => onOpenSpecimenBySpecies(memo.speciesKoreanName, memo.specimenId)}
                      className="h-9 px-3 rounded-xl bg-[#202320] hover:bg-black text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[#c4eb43]" />
                      <span>내 도감</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Author Card (62) */}
              <button
                type="button"
                onClick={() => onOpenAuthorProfile(memo.authorId)}
                className="w-full p-3.5 rounded-[20px] bg-[#fbfbfb] border border-[#e6e9e5] flex items-center justify-between text-left hover:bg-[#f4f5f4]/60 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-[#e6e9e5] flex items-center justify-center text-lg shrink-0">
                    {memo.authorEmoji}
                  </div>
                  <div className="min-w-0">
                    <span className="text-[14px] font-bold text-[#202320] block truncate">
                      {memo.authorName}
                    </span>
                    <span className="text-xs text-[#8c948a] block truncate">
                      공개 범위 {visibilityText} · {memo.createdAt}
                    </span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#8c948a] shrink-0" />
              </button>

              {/* Memo Body */}
              <p className="text-[15px] leading-relaxed text-[#202320] whitespace-pre-line">
                {memo.memoText}
              </p>

              {/* Hashtag Chips */}
              <div className="flex flex-wrap gap-1.5">
                {extractedHashtags.map((tag) => (
                  <span
                    key={tag}
                    className="px-3 py-1.5 rounded-full bg-[#fbfbfb] border border-[#e6e9e5] text-xs font-semibold text-[#626961]"
                  >
                    {tag}
                  </span>
                ))}
              </div>

              {/* Approximate Location / Place Card with direct Place Favorite */}
              {(() => {
                const isProtectedHidden = memo.isProtectedSpecies;
                const resolvedPlace = resolveMemoPlace(memo, allMemos);
                const isPlaceBookmarked = bookmarkedPlaceIds.includes(resolvedPlace.id);
                return (
                  <div className="bg-[#fbfbfb] rounded-[20px] border border-[#e6e9e5] p-3 flex items-center gap-3">
                    <button
                      type="button"
                      disabled={isProtectedHidden || !onOpenPlaceDetail}
                      onClick={() => {
                        if (!isProtectedHidden && onOpenPlaceDetail) {
                          onClose();
                          onOpenPlaceDetail(resolvedPlace);
                        }
                      }}
                      className={`flex items-center gap-3 min-w-0 flex-1 text-left ${
                        !isProtectedHidden && onOpenPlaceDetail ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#eef5df] via-[#e2edcf] to-[#d6e6bc] border border-[#dce8c7] flex items-center justify-center shrink-0">
                        <div className="w-9 h-9 rounded-full bg-[#3b82f6]/20 border border-[#3b82f6] flex items-center justify-center">
                          <div className="w-2.5 h-2.5 rounded-full bg-[#2563eb]" />
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <h5 className="text-[14px] font-bold text-[#202320] truncate">
                            {isProtectedHidden ? `🛡️ ${memo.regionLabel}` : memo.placeName}
                          </h5>
                          {!isProtectedHidden && onOpenPlaceDetail && (
                            <ChevronRight className="w-3.5 h-3.5 text-[#8c948a] shrink-0" />
                          )}
                        </div>
                        <p className="text-xs text-[#8c948a] mt-0.5 truncate">
                          {isProtectedHidden
                            ? '보호종 서식지 보호 · 반경 약 2km 일대만 표시돼요'
                            : `${memo.regionLabel} · 지도에서 보기`}
                        </p>
                      </div>
                    </button>
                    {!isProtectedHidden && onToggleBookmarkPlace && (
                      <button
                        type="button"
                        onClick={() => onToggleBookmarkPlace(resolvedPlace.id)}
                        className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                          isPlaceBookmarked
                            ? 'bg-[#f4fbdd] border-[#c4eb43] text-[#6d8911]'
                            : 'bg-white border-[#e6e9e5] text-[#202320] hover:bg-[#f4f5f4]'
                        }`}
                      >
                        <Bookmark className={`w-3.5 h-3.5 ${isPlaceBookmarked ? 'fill-current' : ''}`} />
                        <span>{isPlaceBookmarked ? '찜됨' : '탐사지 찜'}</span>
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Comments Thread */}
              <div className="space-y-3 pt-2 border-t border-[#f4f5f4]">
                <h5 className="text-xs font-bold text-[#8c948a]">탐험가 댓글 {memo.comments.length}</h5>
                {memo.comments.length === 0 ? (
                  <p className="text-xs text-[#8c948a] py-1">
                    {!under14
                      ? communityActive
                        ? '첫 번째 관찰 응원 댓글을 남겨보세요.'
                        : '탐험가 댓글 기능이 곧 열려요.'
                      : '아직 등록된 댓글이 없습니다.'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {memo.comments.map((cmt) => (
                      <div
                        key={cmt.id}
                        className="p-3 rounded-2xl bg-[#fbfbfb] border border-[#e6e9e5] flex items-start gap-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenAuthorProfile(cmt.authorId)}
                          className="w-7 h-7 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-sm shrink-0 cursor-pointer"
                        >
                          {cmt.authorEmoji}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenAuthorProfile(cmt.authorId)}
                              className="text-xs font-bold text-[#202320] hover:underline cursor-pointer"
                            >
                              {cmt.authorName}
                            </button>
                            <span className="text-[10px] text-[#8c948a]">{cmt.createdAt}</span>
                          </div>
                          <p className="text-xs text-[#555c54] mt-0.5 leading-relaxed">{cmt.content}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Sticky Footer: Comment Composer + Bottom Reaction Bar (62) */}
          <div className="border-t border-[#e6e9e5] bg-white shrink-0">
            {!under14 && (
              communityActive ? (
                <form onSubmit={handleSubmitComment} className="px-4 pt-2.5 pb-1.5">
                  {isLoggedIn ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                        placeholder="관찰 응원 댓글 남기기 (개인정보 입력 금지)"
                        maxLength={180}
                        className="flex-1 h-11 px-4 rounded-full bg-[#f4f5f4] text-xs text-[#202320] placeholder:text-[#8c948a] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!commentText.trim()}
                        aria-label="댓글 등록"
                        className="w-11 h-11 rounded-full bg-black disabled:bg-[#d2d7d1] text-white flex items-center justify-center cursor-pointer shrink-0"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 py-0.5">
                      <span className="text-xs text-[#8c948a]">로그인하면 댓글을 쓸 수 있어요.</span>
                      <button
                        type="button"
                        onClick={onOpenLoginModal}
                        className="px-3.5 py-2 rounded-full bg-black text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <LogIn className="w-3 h-3" />
                        <span>로그인</span>
                      </button>
                    </div>
                  )}
                </form>
              ) : (
                <div className="px-4 pt-2.5 pb-1">
                  <button
                    type="button"
                    onClick={() => onRequireStage2Community?.()}
                    className="w-full h-11 px-3.5 rounded-full bg-[#f4f5f4] hover:bg-[#eaede9] text-xs text-[#626961] flex items-center justify-between cursor-pointer"
                  >
                    <span>탐험가 댓글을 남기며 소통해보세요</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#f4fbdd] text-[#6d8911] border border-[#c4eb43]">
                      곧 열려요
                    </span>
                  </button>
                </div>
              )
            )}

            <div className="px-4 py-2 pb-4 sm:pb-2.5 flex items-center gap-5 text-xs font-semibold text-[#626961]">
              {!under14 && (
                <button
                  type="button"
                  onClick={() => {
                    if (!communityActive) {
                      onRequireStage2Community?.();
                      return;
                    }
                    if (!isLoggedIn) {
                      onOpenLoginModal?.();
                      return;
                    }
                    onToggleLike(memo.id);
                  }}
                  className={`min-h-[44px] flex items-center gap-1.5 cursor-pointer tabular-nums ${
                    memo.likedByMe ? 'text-[#ff5100] font-bold' : 'text-[#626961] hover:text-[#202320]'
                  }`}
                >
                  <Heart className={`w-4 h-4 ${memo.likedByMe ? 'fill-[#ff5100] text-[#ff5100]' : ''}`} />
                  <span>{memo.likesCount}</span>
                </button>
              )}

              <span className="min-h-[44px] flex items-center gap-1.5 tabular-nums">
                <MessageCircle className="w-4 h-4" />
                <span>{memo.comments.length}</span>
              </span>

              <button
                type="button"
                onClick={() => onToggleBookmark(memo.id)}
                className={`min-h-[44px] flex items-center gap-1.5 cursor-pointer ${
                  isBookmarked ? 'text-[#6d8911] font-bold' : 'text-[#626961] hover:text-[#202320]'
                }`}
              >
                <Bookmark className={`w-4 h-4 ${isBookmarked ? 'fill-current' : ''}`} />
                <span>{isBookmarked ? '메모 저장됨' : '메모 저장'}</span>
              </button>

              {showShare && (
                <button
                  type="button"
                  onClick={() => setIsShareSheetOpen(true)}
                  className="ml-auto min-h-[44px] flex items-center gap-1.5 text-[#202320] hover:text-[#6d8911] cursor-pointer font-bold"
                >
                  <Share2 className="w-4 h-4" />
                  <span>메모 공유</span>
                </button>
              )}
            </div>
          </div>

          {/* F-05 통합 사진 공유 바텀시트 (18 제거 후 F-05로 통합) */}
          {isShareSheetOpen && (
            <div
              className="absolute inset-0 z-30 bg-black/50 backdrop-blur-xs flex items-end justify-center p-0 sm:p-4"
              onClick={() => setIsShareSheetOpen(false)}
            >
              <motion.div
                initial={{ y: '100%', opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: '100%', opacity: 0 }}
                transition={{ type: 'spring', damping: 28, stiffness: 320 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md bg-white rounded-t-[30px] sm:rounded-[30px] max-h-[90vh] flex flex-col shadow-2xl overflow-hidden border border-[#e6e9e5]"
              >
                {/* Drag Handle */}
                <div className="w-10 h-1 bg-[#d2d7d1] rounded-full mx-auto mt-3 mb-2 shrink-0" />

                {/* Header */}
                <div className="px-5 pb-3 flex items-center justify-between shrink-0">
                  <h4 className="text-[20px] font-bold tracking-tight text-[#202320]">
                    {showShare ? '공유하기' : '기기에 저장'}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setIsShareSheetOpen(false)}
                    className="w-11 h-11 -mr-1.5 rounded-full bg-[#f4f5f4] hover:bg-[#e6e9e5] flex items-center justify-center text-[#626961] transition-colors cursor-pointer"
                    aria-label="닫기"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Body */}
                <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-5 space-y-4 scrollbar-none">
                  {/* 사진 선택 줄 (사진 2장 이상일 때만 표시, 1장이면 숨김) */}
                  {memoPhotos.length > 1 && (
                    <HorizontalScrollStrip className="flex items-center gap-2 py-0.5">
                      {memoPhotos.map((src, idx) => (
                        <button
                          key={`${src}-${idx}`}
                          type="button"
                          onClick={() => setSharePhotoIndex(idx)}
                          className={`w-12 h-12 rounded-[12px] overflow-hidden shrink-0 border-2 transition-all cursor-pointer ${
                            idx === sharePhotoIndex
                              ? 'border-[#202320] opacity-100'
                              : 'border-transparent opacity-55 hover:opacity-85'
                          }`}
                        >
                          <img
                            src={src}
                            alt={`${memo.speciesKoreanName} 사진 ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ))}
                    </HorizontalScrollStrip>
                  )}

                  {/* F-05 Preview Stage (1:1 Square) */}
                  <div className="bg-[#f4f5f4] rounded-[24px] p-5 flex items-center justify-center">
                    <div className="relative w-full max-w-[260px] aspect-square rounded-[18px] overflow-hidden bg-white shadow-sm">
                      {activeSharePhotoUrl ? (
                        <img
                          src={activeSharePhotoUrl}
                          alt={memo.speciesKoreanName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-[#f4f5f4]">
                          <Camera className="w-8 h-8 text-[#8c948a]" />
                        </div>
                      )}
                      {includePhotoLogoAndName && (
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent p-3.5 text-white flex items-end justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[14px] font-bold truncate">{memo.speciesKoreanName}</p>
                            <p className="text-[10px] text-white/80 italic truncate">
                              {memo.speciesScientificName}
                            </p>
                          </div>
                          <span className="text-[11px] font-bold tracking-tight text-[#c4eb43] shrink-0">
                            Moalog
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Toggle: 이름 · 로고 넣기 */}
                  <div className="flex items-center justify-between gap-3 py-1">
                    <div>
                      <p className="text-[14px] font-bold text-[#202320]">이름 · 로고 넣기</p>
                      <p className="text-[12px] text-[#8c948a] mt-0.5">
                        {includePhotoLogoAndName
                          ? '사진 아래 생물 이름과 로고가 함께 들어가요'
                          : '사진만 그대로 저장돼요'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIncludePhotoLogoAndName((prev) => !prev)}
                      aria-label="이름 · 로고 넣기"
                      aria-pressed={includePhotoLogoAndName}
                      className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center shrink-0 cursor-pointer ${
                        includePhotoLogoAndName ? 'bg-black justify-end' : 'bg-[#e6e9e5] justify-start'
                      }`}
                    >
                      <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                    </button>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleDownloadSharePhoto}
                      disabled={isExportingShareCard}
                      className={`h-12 rounded-[14px] text-[14px] font-bold transition-colors cursor-pointer disabled:opacity-60 ${
                        showShare
                          ? 'flex-1 bg-white border border-[#e6e9e5] hover:bg-[#f4f5f4] text-[#202320]'
                          : 'w-full bg-black hover:bg-[#202320] text-white'
                      }`}
                    >
                      {isExportingShareCard ? '저장 중...' : showShare ? '저장' : '기기에 저장'}
                    </button>
                    {showShare && (
                      <button
                        type="button"
                        onClick={handleShareMemoLink}
                        disabled={isCreatingShareLink}
                        className="flex-1 h-12 rounded-[14px] bg-black hover:bg-[#202320] text-white text-[14px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                      >
                        {isCreatingShareLink ? '링크 생성 중...' : '공유하기'}
                      </button>
                    )}
                  </div>

                  <p className="text-center text-[11px] text-[#8c948a]">
                    {showShare
                      ? `공유 링크에는 ${safeShareAreaLabel}만 표시되며 정확한 좌표는 제외돼요`
                      : '만 14세 미만 회원은 기기 저장만 가능하며 닉네임·위치·링크가 제외돼요'}
                  </p>
                </div>
              </motion.div>
            </div>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   15 / Ⓘ-4 메모 쓰기 모달
   ============================================================================ */
interface WriteMemoModalProps {
  isOpen: boolean;
  onClose: () => void;
  specimens: Specimen[];
  initialSpecimenId?: string | null;
  currentCenter: BioBlitzCenter;
  userAccount?: UserAccount;
  userStats?: UserStats;
  onOpenLoginModal?: () => void;
  onSubmitMemo: (newMemo: CommunityMemo) => void;
}

export const WriteMemoModal: React.FC<WriteMemoModalProps> = ({
  isOpen,
  onClose,
  specimens,
  initialSpecimenId,
  currentCenter,
  userAccount,
  userStats,
  onOpenLoginModal,
  onSubmitMemo,
}) => {
  const collectedSpecimens = useMemo(
    () => specimens.filter((s) => s.isCollected && !s.isPending && !s.isDeleted),
    [specimens]
  );

  const [selectedSpecimenId, setSelectedSpecimenId] = useState<string>(
    initialSpecimenId || collectedSpecimens[0]?.id || ''
  );
  const [memoText, setMemoText] = useState('');
  const [selectedPhotoUrls, setSelectedPhotoUrls] = useState<string[]>([]);
  const [isProtected, setIsProtected] = useState(
    userStats?.mapSettings?.hideExactLocation ?? true
  );
  const [visibility, setVisibility] = useState<MemoVisibility>(
    userStats?.mapSettings?.defaultVisibility || 'public'
  );
  const [isEditingVisibility, setIsEditingVisibility] = useState(false);

  const chosenSpecimen = useMemo(
    () => collectedSpecimens.find((s) => s.id === selectedSpecimenId) || collectedSpecimens[0],
    [collectedSpecimens, selectedSpecimenId]
  );

  const recordPhotosForChosen = useMemo(() => {
    if (!chosenSpecimen) return [];
    const urls: string[] = [];
    chosenSpecimen.observations?.forEach((obs) => {
      if (obs.photoUrl && !urls.includes(obs.photoUrl)) urls.push(obs.photoUrl);
    });
    if (chosenSpecimen.originalImage && !urls.includes(chosenSpecimen.originalImage)) {
      urls.push(chosenSpecimen.originalImage);
    }
    if (chosenSpecimen.stickerImage && !urls.includes(chosenSpecimen.stickerImage)) {
      urls.push(chosenSpecimen.stickerImage);
    }
    return urls.slice(0, 5);
  }, [chosenSpecimen]);

  useEffect(() => {
    if (!isOpen) return;
    if (initialSpecimenId && collectedSpecimens.some((s) => s.id === initialSpecimenId)) {
      setSelectedSpecimenId(initialSpecimenId);
    } else if (!selectedSpecimenId && collectedSpecimens[0]?.id) {
      setSelectedSpecimenId(collectedSpecimens[0].id);
    }
  }, [isOpen, initialSpecimenId, selectedSpecimenId, collectedSpecimens]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedPhotoUrls(recordPhotosForChosen);
  }, [isOpen, chosenSpecimen?.id, recordPhotosForChosen]);

  const activeHotspot = useMemo(() => {
    if (chosenSpecimen?.locationCoord) {
      const coord = chosenSpecimen.locationCoord;
      const matched = BIOBLITZ_HOTSPOTS.find(
        (h) => coord.name && (h.name === coord.name || h.name.includes(coord.name))
      );
      if (typeof coord.lat === 'number' && typeof coord.lng === 'number') {
        return {
          id: matched?.id || `specimen-loc-${chosenSpecimen.id}`,
          name: coord.name || matched?.name || '내 관찰 기록 장소',
          habitatType: chosenSpecimen.habitatType || matched?.habitatType || '자연 관찰지',
          lat: coord.lat,
          lng: coord.lng,
          description: `${chosenSpecimen.koreanName}을(를) 발견한 기록 장소입니다.`,
        };
      }
      if (matched) return matched;
      return {
        id: `specimen-loc-${chosenSpecimen.id}`,
        name: coord.name || '내 관찰 기록 장소',
        habitatType: chosenSpecimen.habitatType || '자연 관찰지',
        lat: currentCenter.lat,
        lng: currentCenter.lng,
        description: `${chosenSpecimen.koreanName}을(를) 발견한 기록 장소입니다.`,
      };
    }
    return {
      id: 'my-record-loc',
      name: chosenSpecimen?.habitatType || currentCenter.name,
      habitatType: chosenSpecimen?.habitatType || '자연 관찰지',
      lat: currentCenter.lat,
      lng: currentCenter.lng,
      description: '내 도감 관찰 기록 위치',
    };
  }, [chosenSpecimen, currentCenter]);

  const { communityActive } = getAppFeatureFlags(userAccount);
  const effectiveSpeciesName = chosenSpecimen?.koreanName || '내 도감 생물';
  const effectiveSciName = chosenSpecimen?.scientificName || 'Species observata';

  if (!isOpen) return null;

  const hasCollectedSpecimen = !!chosenSpecimen;
  const autoProtected = isSpecimenProtected(chosenSpecimen) || detectProtectedSpecies(effectiveSpeciesName);
  const finalProtected = isProtected || autoProtected;
  const maskedRegionLabel = getProtectedRegionLabel(
    activeHotspot.name,
    chosenSpecimen?.locationCoord?.city,
    chosenSpecimen?.locationCoord?.district
  );

  const visibilityLabel =
    visibility === 'public' ? '전체 공개' : visibility === 'nearby' ? '주변 탐험가만' : '나만 보기';

  const handleToggleRecordPhoto = (src: string) => {
    setSelectedPhotoUrls((prev) =>
      prev.includes(src) ? prev.filter((item) => item !== src) : [...prev, src].slice(0, 5)
    );
  };

  const handlePublish = (e: React.FormEvent) => {
    e.preventDefault();
    if (!communityActive || !chosenSpecimen) return;
    if (!userAccount?.isLoggedIn) {
      onOpenLoginModal?.();
      return;
    }
    if (!memoText.trim()) return;

    const masked = obfuscateCoordinates(activeHotspot.lat, activeHotspot.lng, finalProtected);
    const primaryPhoto = selectedPhotoUrls[0] || recordPhotosForChosen[0] || '';

    const newMemo: CommunityMemo = {
      id: `memo-user-${Date.now()}`,
      authorId: 'me',
      authorName: userAccount.name || '내 탐험 기록',
      authorTitle: userStats?.persona === 'birder' ? '조류 탐험가' : '생태 탐험가',
      authorEmoji: '🧭',
      speciesKoreanName: chosenSpecimen.koreanName,
      speciesScientificName: chosenSpecimen.scientificName,
      category: chosenSpecimen.category || 'others',
      specimenId: chosenSpecimen.id,
      photoUrl: primaryPhoto,
      photoUrls: selectedPhotoUrls.slice(0, 5),
      memoText: memoText.trim(),
      placeName: activeHotspot.name,
      regionLabel: finalProtected ? maskedRegionLabel : activeHotspot.name,
      lat: masked.lat,
      lng: masked.lng,
      isProtectedSpecies: finalProtected,
      exifStripped: true,
      visibility,
      createdAt: '방금 전',
      likesCount: 0,
      likedByMe: false,
      comments: [],
    };

    onSubmitMemo(newMemo);
    setMemoText('');
    onClose();
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[92vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* 15 Header */}
          <div className="px-4 pt-3 pb-2.5 flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h3 className="text-[16px] font-bold text-[#202320]">메모 쓰기</h3>
            <div className="w-11" />
          </div>

          <form onSubmit={handlePublish} className="flex-1 flex flex-col overflow-hidden">
            <div className="px-4 pt-1 pb-6 overflow-y-auto overscroll-contain space-y-4 flex-1 scrollbar-none">
              {!userAccount?.isLoggedIn && (
                <div className="p-3.5 rounded-2xl bg-[#fff8e6] border border-[#f5d57a] flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-[#202320]">
                    로그인하면 내 탐험 이름으로 메모를 등록할 수 있어요.
                  </span>
                  <button
                    type="button"
                    onClick={onOpenLoginModal}
                    className="px-3 py-1.5 rounded-xl bg-black text-white text-xs font-bold shrink-0 cursor-pointer"
                  >
                    로그인
                  </button>
                </div>
              )}

              {/* Breadcrumb */}
              <div className="text-xs text-[#8c948a] flex items-center gap-1">
                <span>내 도감 기록</span>
                <span>›</span>
                <span className="font-bold text-[#202320]">{activeHotspot.name}</span>
              </div>

              {/* 내 도감에 수집한 생물 선택 (도감 기준) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-bold text-[#202320] truncate">
                    {hasCollectedSpecimen
                      ? `선택한 도감 · ${effectiveSpeciesName}`
                      : '내 도감 기록 선택'}
                  </span>
                  <span className="text-[11px] font-medium text-[#8c948a] shrink-0">
                    {collectedSpecimens.length}종 보유
                  </span>
                </div>

                {collectedSpecimens.length > 0 ? (
                  <HorizontalScrollStrip className="flex items-center gap-2 pb-1">
                    {collectedSpecimens.map((sp) => {
                      const isSelected = chosenSpecimen?.id === sp.id;
                      const thumb =
                        sp.observations?.[0]?.photoUrl || sp.originalImage || sp.stickerImage;
                      return (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() => setSelectedSpecimenId(sp.id)}
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-2xl border shrink-0 transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-[#202320] text-white border-[#202320] shadow-xs'
                              : 'bg-white text-[#202320] border-[#e6e9e5] hover:bg-[#f4f5f4]'
                          }`}
                        >
                          <div className="w-7 h-7 rounded-xl overflow-hidden bg-[#f4f5f4] shrink-0 flex items-center justify-center">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={sp.koreanName}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Camera className="w-3.5 h-3.5 text-[#8c948a]" />
                            )}
                          </div>
                          <div className="text-left pr-1">
                            <div className="text-xs font-bold leading-tight">{sp.koreanName}</div>
                            <div
                              className={`text-[10px] leading-tight ${
                                isSelected ? 'text-white/70' : 'text-[#8c948a]'
                              }`}
                            >
                              {sp.locationCoord?.name || sp.observations?.[0]?.date || '수집 완료'}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </HorizontalScrollStrip>
                ) : (
                  <div className="p-4 rounded-2xl bg-[#f4f5f4] text-xs text-[#626961] leading-relaxed">
                    아직 내 도감에 수집한 생물이 없어요. 하단 카메라로 생물을 먼저 포착해 도감을 채우면 그 기록과 위치를 바탕으로 탐험 메모를 남길 수 있어요.
                  </div>
                )}
              </div>

              {/* 선택한 도감 기록 사진 목록 */}
              {hasCollectedSpecimen && recordPhotosForChosen.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#8c948a]">
                    <span>내 도감 사진에서 첨부 ({selectedPhotoUrls.length}/{recordPhotosForChosen.length})</span>
                    <span>터치해 포함/제외</span>
                  </div>
                  <HorizontalScrollStrip className="flex items-center gap-2 pb-1">
                    {recordPhotosForChosen.map((src, idx) => {
                      const isIncluded = selectedPhotoUrls.includes(src);
                      return (
                        <button
                          key={`${src}-${idx}`}
                          type="button"
                          onClick={() => handleToggleRecordPhoto(src)}
                          className={`w-18 h-18 rounded-2xl overflow-hidden bg-[#f4f5f4] border-2 relative shrink-0 cursor-pointer transition-all ${
                            isIncluded
                              ? 'border-[#202320] opacity-100'
                              : 'border-[#e6e9e5] opacity-45 grayscale'
                          }`}
                        >
                          <img
                            src={src}
                            alt={`내 도감 기록 사진 ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          <div
                            className={`absolute top-1 right-1 w-5 h-5 rounded-full flex items-center justify-center ${
                              isIncluded ? 'bg-[#202320] text-white' : 'bg-white/90 text-[#8c948a]'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                          </div>
                        </button>
                      );
                    })}
                  </HorizontalScrollStrip>
                </div>
              )}

              {/* Textarea + Counter */}
              <div className="bg-white rounded-[20px] border border-[#e6e9e5] p-3.5 space-y-2">
                <textarea
                  value={memoText}
                  onChange={(e) => setMemoText(e.target.value)}
                  rows={4}
                  maxLength={500}
                  disabled={!hasCollectedSpecimen}
                  placeholder={
                    hasCollectedSpecimen
                      ? `${effectiveSpeciesName}을(를) 만났을 때의 날씨나 행동, 관찰 팁을 나눠주세요.`
                      : '도감에 생물을 먼저 포착한 뒤 메모를 작성할 수 있어요.'
                  }
                  className="w-full text-[14px] text-[#202320] placeholder:text-[#8c948a] leading-relaxed focus:outline-none resize-none bg-transparent disabled:opacity-50"
                  required
                />
                <div className="text-right text-[11px] text-[#8c948a] tabular-nums">
                  {memoText.length} / 500
                </div>
              </div>

              {/* Clean Rows: 기록 위치 고정, 공개 범위, 정확한 위치 숨기기 */}
              <div className="divide-y divide-[#f4f5f4] bg-white rounded-[20px] border border-[#e6e9e5] px-4">
                <div className="py-4 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[14px] font-bold text-[#202320] block">관찰 위치</span>
                    <span className="text-[11px] text-[#8c948a] mt-0.5 block">
                      {finalProtected
                        ? '보호종·위치 숨김 적용 시 광역 권역으로만 공개돼요'
                        : '선택한 도감 기록의 발견 위치로 자동 고정돼요'}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-[#202320] shrink-0">
                    {finalProtected ? maskedRegionLabel : activeHotspot.name}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setIsEditingVisibility(!isEditingVisibility)}
                  className="w-full py-4 flex items-center justify-between text-left cursor-pointer"
                >
                  <span className="text-[14px] font-bold text-[#202320]">공개 범위</span>
                  <span className="text-xs font-medium text-[#8c948a] flex items-center gap-1">
                    {visibilityLabel}
                    <ChevronRight className="w-4 h-4" />
                  </span>
                </button>

                {isEditingVisibility && (
                  <div className="py-3 grid grid-cols-3 gap-1.5">
                    {[
                      { id: 'public' as const, label: '전체 공개' },
                      { id: 'nearby' as const, label: '주변 탐험가만' },
                      { id: 'private' as const, label: '나만 보기' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setVisibility(opt.id);
                          setIsEditingVisibility(false);
                        }}
                        className={`py-2 rounded-xl text-xs font-bold cursor-pointer ${
                          visibility === opt.id
                            ? 'bg-black text-white'
                            : 'bg-[#f4f5f4] text-[#626961]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="py-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[14px] font-bold text-[#202320] block">정확한 위치 숨기기</span>
                      {autoProtected && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#f4fbdd] text-[#6d8911] border border-[#c4eb43]">
                          필수 보호
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-[#8c948a] mt-0.5 block">
                      {autoProtected
                        ? '보호종으로 감지되어 약 2km 광역 권역으로 자동 보호되며 해제할 수 없어요'
                        : '지도에는 반경 300m 범위로만 표시돼요'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={autoProtected}
                    onClick={() => setIsProtected(!isProtected)}
                    aria-label="정확한 위치 숨기기"
                    className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center shrink-0 ${
                      autoProtected ? 'cursor-not-allowed opacity-85' : 'cursor-pointer'
                    } ${finalProtected ? 'bg-black justify-end' : 'bg-[#e6e9e5] justify-start'}`}
                  >
                    <div className="w-5 h-5 rounded-full bg-white shadow-xs" />
                  </button>
                </div>
              </div>

              <p className="text-xs text-[#8c948a] leading-relaxed px-1">
                둥지·번식지처럼 생물에게 위험할 수 있는 곳은 정확한 위치를 숨겨 주세요. 사진의 위치 메타데이터(EXIF)는 저장 시 자동 제거됩니다.
              </p>
            </div>

            <div className="p-4 pb-6 sm:pb-4 bg-[#fbfbfb] border-t border-[#e6e9e5] shrink-0">
              <button
                type="submit"
                disabled={!hasCollectedSpecimen}
                className="w-full h-14 bg-black hover:bg-[#202320] disabled:bg-[#d2d7d1] disabled:cursor-not-allowed text-white text-[15px] font-bold rounded-2xl transition-colors cursor-pointer"
              >
                {!hasCollectedSpecimen
                  ? '도감에 생물 등록 후 작성 가능'
                  : userAccount?.isLoggedIn
                  ? `${effectiveSpeciesName} 메모 등록`
                  : '로그인하고 등록'}
              </button>
            </div>
          </form>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   46 / 42 프로필 모달 (내 프로필 + 다른 탐험가 프로필)
   ============================================================================ */
interface ExplorerProfileModalProps {
  profile: ExplorerProfile | null;
  isOwnAccount: boolean;
  initialTab?: 'memos' | 'encyclopedia' | 'badges';
  onClose: () => void;
  userAccount?: UserAccount;
  userStats?: UserStats;
  specimens?: Specimen[];
  memos: CommunityMemo[];
  isFollowing: boolean;
  onToggleFollow: (profileId: string) => void;
  onBlockUser: (profileId: string, name: string) => void;
  onSelectMemo: (memo: CommunityMemo) => void;
  onSelectPublicEntry?: (entry: PublicSpecimenEntry) => void;
  onOpenLoginModal?: () => void;
  onOpenMyPage?: () => void;
  onUpdateStats?: (patch: Partial<UserStats>) => void;
  onUpdateAccount?: (patch: Partial<UserAccount>) => void;
  onOpenPrivacySettings?: () => void;
  onShowToast?: (msg: string) => void;
}

export const ExplorerProfileModal: React.FC<ExplorerProfileModalProps> = ({
  profile,
  isOwnAccount,
  initialTab = 'memos',
  onClose,
  userAccount,
  userStats,
  specimens = [],
  memos,
  onBlockUser,
  onSelectMemo,
  onOpenLoginModal,
  onOpenMyPage,
  onUpdateStats,
  onUpdateAccount,
  onOpenPrivacySettings,
  onShowToast,
}) => {
  const [activeTab, setActiveTab] = useState<'memos' | 'badges'>(
    initialTab === 'badges' ? 'badges' : 'memos'
  );
  const [badgeFilter, setBadgeFilter] = useState<'all' | 'unlocked' | 'locked'>('all');
  const [dismissNotice, setDismissNotice] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [selectedBadgeDetail, setSelectedBadgeDetail] = useState<EvaluatedBadge | null>(null);
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editName, setEditName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editRecordsPublic, setEditRecordsPublic] = useState(true);
  const [editBadgesPublic, setEditBadgesPublic] = useState(true);
  const [editRankingPublic, setEditRankingPublic] = useState(true);

  useEffect(() => {
    setActiveTab(initialTab === 'badges' ? 'badges' : 'memos');
    setSelectedBadgeDetail(null);
    setIsEditingProfile(false);
  }, [profile?.id, initialTab, isOwnAccount]);

  const safeStats: UserStats = useMemo(
    () =>
      userStats || {
        freeScans: 10,
        isProUser: false,
        planType: 'free',
        streakDays: 0,
        exploredHabitats: [],
        totalScans: 0,
        soundEnabled: true,
        hapticsEnabled: true,
        highResCloudSync: true,
        pushDiscoveryAlerts: true,
        homeCity: '서울',
        taxonomyDisplayMode: 'common_first',
        photoQuality: 'original',
        unitSystem: 'metric',
        viewJournalMode: true,
        exp: 0,
        badges: [],
      },
    [userStats]
  );

  const badges = useMemo(() => {
    if (!profile) return [];
    if (isOwnAccount) {
      return evaluateExplorerBadges(specimens, safeStats, userAccount);
    }
    const otherStats: UserStats = {
      ...safeStats,
      streakDays: Math.min(30, Math.max(1, Math.floor(profile.memoCount / 2))),
      totalScans: profile.speciesCount,
      exploredHabitats: [profile.favoriteRegion || '도심 공원'],
      exp: profile.speciesCount * 30,
    };
    return evaluateExplorerBadges([], otherStats, undefined);
  }, [isOwnAccount, specimens, safeStats, userAccount, profile]);

  if (!profile) return null;

  const userMemos = memos.filter((m) => m.authorId === profile.id);
  const totalHeartsReceived = userMemos.reduce((sum, m) => sum + (m.likesCount || 0), 0);
  const isLoggedIn = !!userAccount?.isLoggedIn;
  const { totalBadgesCount: totalPolicyBadges, under14 } = getAppFeatureFlags(userAccount);

  const unlockedBadges = badges.filter((b) => b.isUnlocked);
  const sortedBadges = [...badges].sort((a, b) => Number(b.isUnlocked) - Number(a.isUnlocked));
  const filteredBadges = !isOwnAccount
    ? unlockedBadges
    : sortedBadges.filter((b) => {
        if (badgeFilter === 'unlocked') return b.isUnlocked;
        if (badgeFilter === 'locked') return !b.isUnlocked;
        return true;
      });

  const ownRecordsHidden = isOwnAccount && userStats?.captureRecordsPublic === false;
  const ownBadgesHidden = isOwnAccount && userStats?.badgeHistoryPublic === false;

  const titleInfo = getExplorerTitleInfo(specimens, safeStats, userAccount);
  const nextTierLevel =
    titleInfo.currentLevel < 5 ? 5 : titleInfo.currentLevel < 10 ? 10 : titleInfo.currentLevel < 20 ? 20 : titleInfo.currentLevel < 30 ? 30 : null;
  const currentTierBaseXp = getRequiredXpForLevel(
    titleInfo.currentLevel >= 30 ? 30 : titleInfo.currentLevel >= 20 ? 20 : titleInfo.currentLevel >= 10 ? 10 : titleInfo.currentLevel >= 5 ? 5 : 1
  );
  const nextTierXp = nextTierLevel ? getRequiredXpForLevel(nextTierLevel) : titleInfo.exp;
  const xpLeft = nextTierLevel ? Math.max(0, nextTierXp - titleInfo.exp) : 0;
  const xpPct = nextTierLevel
    ? Math.min(100, Math.max(6, ((titleInfo.exp - currentTierBaseXp) / Math.max(1, nextTierXp - currentTierBaseXp)) * 100))
    : 100;

  const otherLevel = EXPLORER_LEVEL_RANKING_SEED[profile.id] || Math.max(3, Math.floor(profile.speciesCount / 3));

  const openInlineEdit = () => {
    setEditName((userAccount?.name || profile.name || '').slice(0, 20));
    setEditBio((userStats?.profileBio ?? profile.bio ?? '').slice(0, 40));
    setEditRecordsPublic(userStats?.captureRecordsPublic !== false);
    setEditBadgesPublic(userStats?.badgeHistoryPublic !== false);
    setEditRankingPublic(!under14 && !userStats?.hideFromRanking);
    setIsEditingProfile(true);
  };

  const handleSaveInlineProfile = () => {
    const cleanName = editName.trim() || profile.name;
    onUpdateAccount?.({ name: cleanName });
    onUpdateStats?.({
      profileBio: editBio.trim(),
      captureRecordsPublic: editRecordsPublic,
      badgeHistoryPublic: editBadgesPublic,
      hideFromRanking: under14 ? true : !editRankingPublic,
    });
    setIsEditingProfile(false);
    onShowToast?.('프로필과 공개 설정이 저장되었어요.');
  };

  const renderPrivacySwitch = (isOn: boolean, onClick: () => void, ariaLabel: string, disabled?: boolean) => (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      aria-label={ariaLabel}
      aria-pressed={isOn}
      disabled={disabled}
      className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center shrink-0 ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
      } ${isOn ? 'bg-[#10b981] justify-end' : 'bg-[#e6e9e5] justify-start'}`}
    >
      <div className="w-5 h-5 rounded-full bg-white shadow-xs" />
    </button>
  );

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Header */}
          <div className="px-4 pt-3 pb-2 flex items-center justify-between shrink-0 relative">
            <button
              type="button"
              onClick={() => (isEditingProfile ? setIsEditingProfile(false) : onClose())}
              className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h3 className="text-[16px] font-bold text-[#202320]">
              {isEditingProfile ? '프로필 편집' : isOwnAccount ? '내 프로필' : '탐험가 프로필'}
            </h3>
            {isEditingProfile ? (
              <button
                type="button"
                onClick={handleSaveInlineProfile}
                className="min-h-[36px] px-3 rounded-full text-[14px] font-bold text-[#202320] hover:bg-[#f4f5f4] cursor-pointer"
              >
                저장
              </button>
            ) : isOwnAccount ? (
              <div className="w-10" />
            ) : (
              <div className="flex items-center gap-1.5 relative">
                <button
                  type="button"
                  onClick={() => setIsMenuOpen(!isMenuOpen)}
                  className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
                  aria-label="메뉴"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </div>
            )}

            {isMenuOpen && !isOwnAccount && !isEditingProfile && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setIsMenuOpen(false)} />
                <div className="absolute right-4 top-14 z-20 w-44 bg-white rounded-2xl border border-[#e6e9e5] shadow-xl py-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onBlockUser(profile.id, profile.name);
                      onClose();
                    }}
                    className="w-full px-3.5 py-2.5 text-left font-semibold text-[#ff5100] hover:bg-[#fff1eb] flex items-center gap-2 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>탐험가 차단</span>
                  </button>
                </div>
              </>
            )}
          </div>

          {isEditingProfile ? (
            /* 프로필 편집 인라인 화면 (이름 · 소개 · 포착 기록/뱃지/랭킹 공개 설정) */
            <div className="px-4 pt-3 pb-8 overflow-y-auto space-y-5 flex-1 scrollbar-none">
              <div className="flex flex-col items-center pt-1">
                <div className="w-20 h-20 rounded-full bg-[#fdf6dc] border border-[#f0e6c2] flex items-center justify-center text-4xl">
                  {profile.avatarEmoji}
                </div>
              </div>

              <div className="bg-white rounded-[20px] border border-[#e6e9e5] divide-y divide-[#f2f3f2] overflow-hidden">
                <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <span className="text-[14px] font-semibold text-[#626961] w-14 shrink-0">이름</span>
                  <input
                    type="text"
                    value={editName}
                    maxLength={20}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="탐험가 이름"
                    className="flex-1 min-w-0 text-[15px] font-bold text-[#202320] bg-transparent focus:outline-none text-right"
                  />
                </div>
                <div className="px-4 py-3.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[14px] font-semibold text-[#626961]">소개</span>
                    <span className="text-[11px] text-[#8c948a] tabular-nums">{editBio.length}/40</span>
                  </div>
                  <input
                    type="text"
                    value={editBio}
                    maxLength={40}
                    onChange={(e) => setEditBio(e.target.value)}
                    placeholder="소개글 작성 (40자 이내)"
                    className="w-full text-[14px] text-[#202320] placeholder:text-[#b8beb6] bg-transparent focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-bold text-[#8c948a] px-1">공개 설정</h4>
                <div className="bg-white rounded-[20px] border border-[#e6e9e5] divide-y divide-[#f2f3f2] overflow-hidden">
                  <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <span className="text-[15px] font-semibold text-[#202320] block">포착 기록 공개</span>
                      <span className="text-xs text-[#8c948a] block mt-0.5">
                        내 프로필에서 내 탐험 메모·포착 기록을 다른 탐험가에게 보여줘요
                      </span>
                    </div>
                    {renderPrivacySwitch(
                      editRecordsPublic,
                      () => setEditRecordsPublic((v) => !v),
                      '포착 기록 공개'
                    )}
                  </div>

                  <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <span className="text-[15px] font-semibold text-[#202320] block">획득 뱃지 공개</span>
                      <span className="text-xs text-[#8c948a] block mt-0.5">
                        다른 탐험가에게 내 획득 뱃지 목록을 보여줘요
                      </span>
                    </div>
                    {renderPrivacySwitch(
                      editBadgesPublic,
                      () => setEditBadgesPublic((v) => !v),
                      '획득 뱃지 공개'
                    )}
                  </div>

                  <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <span className="text-[15px] font-semibold text-[#202320] block">탐험 랭킹 참여</span>
                      <span className="text-xs text-[#8c948a] block mt-0.5">
                        {under14
                          ? '만 14세 미만 보호 모드로 랭킹에서 자동 숨겨져요'
                          : '탐험 랭킹에 내 이름과 점수를 표시해요'}
                      </span>
                    </div>
                    {renderPrivacySwitch(
                      editRankingPublic,
                      () => setEditRankingPublic((v) => !v),
                      '탐험 랭킹 참여',
                      under14
                    )}
                  </div>

                  {onOpenPrivacySettings && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenPrivacySettings();
                      }}
                      className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <span className="text-[13.5px] font-semibold text-[#626961]">전체 공개 · 위치 보호 설정</span>
                      <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
          <div className="px-4 pt-2 pb-6 overflow-y-auto space-y-5 flex-1 scrollbar-none">
            {/* Centered Profile Hero */}
            <div className="flex flex-col items-center text-center space-y-2 pt-1">
              <div className="w-16 h-16 rounded-full bg-[#fdf6dc] border border-[#f0e6c2] flex items-center justify-center text-3xl">
                {profile.avatarEmoji}
              </div>
              <div className="px-4">
                <h4 className="text-[20px] font-bold text-[#202320]">{profile.name}</h4>
                <p className="text-xs text-[#8c948a] mt-0.5">
                  {isOwnAccount
                    ? `${profile.joinedAt}부터 탐험 중`
                    : `${profile.titleBadge} · Lv.${otherLevel}`}
                </p>
                {(isOwnAccount ? userStats?.profileBio : profile.bio) && (
                  <p className="text-[13px] text-[#626961] mt-1.5 leading-snug">
                    {isOwnAccount ? userStats?.profileBio : profile.bio}
                  </p>
                )}
              </div>

              {isOwnAccount && (
                <div className="w-full flex items-center gap-2 mt-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isLoggedIn) {
                        onClose();
                        onOpenLoginModal?.();
                        return;
                      }
                      if (onUpdateStats || onUpdateAccount) {
                        openInlineEdit();
                      } else {
                        onClose();
                        onOpenMyPage?.();
                      }
                    }}
                    className="flex-1 h-11 rounded-2xl bg-[#f4f5f4] hover:bg-[#e6e9e5] text-[14px] font-bold text-[#202320] transition-colors cursor-pointer"
                  >
                    {isLoggedIn ? '프로필 편집' : '로그인 / 프로필 시작하기'}
                  </button>
                  {onOpenPrivacySettings && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenPrivacySettings();
                      }}
                      className="h-11 px-4 rounded-2xl bg-white border border-[#e6e9e5] hover:bg-[#f4f5f4] text-[13px] font-bold text-[#626961] transition-colors cursor-pointer shrink-0"
                    >
                      공개 설정
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Other Profile Notice */}
            {!isOwnAccount && !dismissNotice && (
              <div className="bg-[#f4f5f4] rounded-2xl px-4 py-3 flex items-center justify-between text-xs text-[#626961]">
                <span>탐험가가 지도에 공개한 탐험 메모와 획득 뱃지를 볼 수 있어요.</span>
                <button
                  type="button"
                  onClick={() => setDismissNotice(true)}
                  className="font-semibold text-[#8c948a] hover:text-[#202320] cursor-pointer shrink-0 ml-2"
                >
                  닫기
                </button>
              </div>
            )}

            {/* Own Profile Level Progress Card */}
            {isOwnAccount && (
              <div className="bg-white rounded-[20px] border border-[#e6e9e5] p-4 space-y-2.5">
                <div className="text-[16px] font-bold text-[#202320]">
                  Lv.{titleInfo.currentLevel} {titleInfo.activeTitle}
                </div>
                <div className="w-full h-2.5 rounded-full bg-[#f4f5f4] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#527012] to-[#c4eb43]"
                    style={{ width: `${xpPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#202320] tabular-nums">
                    {titleInfo.exp} <span className="text-[#8c948a] font-medium">/ {nextTierXp} XP</span>
                  </span>
                  <span className="font-semibold text-[#202320] tabular-nums">
                    {nextTierLevel ? `다음 레벨까지 ${xpLeft} XP` : '최고 등급 구간'}
                  </span>
                </div>
              </div>
            )}

            {/* 3-Stat Bar */}
            <div className="bg-[#f4f5f4] rounded-[20px] grid grid-cols-3 divide-x divide-[#e6e9e5] py-4 text-center">
              <div>
                <span className="text-[18px] font-bold text-[#202320] tabular-nums block">
                  {ownRecordsHidden
                    ? '비공개'
                    : `${isOwnAccount ? userMemos.length : Math.max(profile.memoCount, userMemos.length)}개`}
                </span>
                <span className="text-[11px] font-medium text-[#8c948a]">탐험 메모</span>
              </div>
              <div>
                <span className="text-[18px] font-bold text-[#202320] tabular-nums block">
                  {totalHeartsReceived}개
                </span>
                <span className="text-[11px] font-medium text-[#8c948a]">받은 하트</span>
              </div>
              <div>
                <span className="text-[18px] font-bold text-[#202320] tabular-nums block">
                  {ownBadgesHidden
                    ? '비공개'
                    : isOwnAccount
                    ? `${unlockedBadges.length} / ${totalPolicyBadges}개`
                    : `${profile.speciesCount}종`}
                </span>
                <span className="text-[11px] font-medium text-[#8c948a]">
                  {isOwnAccount ? '획득 뱃지' : '관찰 생물'}
                </span>
              </div>
            </div>

            {/* Underline Tabs: 탐험 메모 | 획득 뱃지 (타인의 세부 도감은 비공개) */}
            <div className="flex border-b border-[#e6e9e5]">
              <button
                type="button"
                onClick={() => setActiveTab('memos')}
                className={`flex-1 py-3 text-[15px] relative cursor-pointer ${
                  activeTab === 'memos' ? 'font-bold text-[#202320]' : 'font-semibold text-[#8c948a]'
                }`}
              >
                <span>탐험 메모</span>
                {activeTab === 'memos' && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#202320]" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('badges')}
                className={`flex-1 py-3 text-[15px] relative cursor-pointer ${
                  activeTab === 'badges' ? 'font-bold text-[#202320]' : 'font-semibold text-[#8c948a]'
                }`}
              >
                <span>획득 뱃지</span>
                {activeTab === 'badges' && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#202320]" />
                )}
              </button>
            </div>

            {/* TAB: 탐험 메모 */}
            {activeTab === 'memos' && (
              <div className="space-y-2.5">
                {ownRecordsHidden && (
                  <div className="px-3.5 py-2.5 rounded-2xl bg-[#f4f5f4] flex items-center justify-between gap-2 text-xs text-[#626961]">
                    <span>현재 내 포착 기록이 다른 탐험가에게 비공개로 설정되어 있어요.</span>
                    <button
                      type="button"
                      onClick={openInlineEdit}
                      className="font-bold text-[#202320] shrink-0 cursor-pointer hover:underline"
                    >
                      변경
                    </button>
                  </div>
                )}
                {userMemos.length === 0 ? (
                  <div className="p-8 rounded-[20px] bg-white border border-[#e6e9e5] text-center text-xs text-[#8c948a]">
                    아직 지도에 공유한 메모가 없어요.
                  </div>
                ) : (
                  userMemos.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onSelectMemo(m);
                      }}
                      className="w-full p-3 rounded-[20px] bg-white border border-[#e6e9e5] hover:border-[#d2d7d1] flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {m.photoUrl ? (
                          <img
                            src={m.photoUrl}
                            alt={m.speciesKoreanName}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-2xl object-cover shrink-0 bg-[#f4f5f4]"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-2xl bg-[#f4f5f4] flex items-center justify-center shrink-0">
                            <Camera className="w-4 h-4 text-[#8c948a]" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[15px] font-bold text-[#202320] truncate">
                              {m.speciesKoreanName}
                            </span>
                            {m.isProtectedSpecies && (
                              <span className="text-[11px] font-semibold text-[#6d8911] shrink-0">
                                🛡️ 보호종
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[#8c948a] truncate mt-0.5">
                            {getSpeciesTaxonomyCategoryLabel(m.category)} · {m.isProtectedSpecies ? m.regionLabel : m.placeName} · {m.createdAt}
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] text-[#8c948a] shrink-0">{m.createdAt}</span>
                    </button>
                  ))
                )}
              </div>
            )}

            {/* TAB: 획득 뱃지 (46 / 56) */}
            {activeTab === 'badges' && (
              <div className="space-y-4">
                {ownBadgesHidden && (
                  <div className="px-3.5 py-2.5 rounded-2xl bg-[#f4f5f4] flex items-center justify-between gap-2 text-xs text-[#626961]">
                    <span>현재 획득 뱃지가 다른 탐험가에게 비공개로 설정되어 있어요.</span>
                    <button
                      type="button"
                      onClick={openInlineEdit}
                      className="font-bold text-[#202320] shrink-0 cursor-pointer hover:underline"
                    >
                      변경
                    </button>
                  </div>
                )}
                {isOwnAccount && (
                  <div className="flex items-center gap-2">
                    {[
                      { id: 'all' as const, label: `전체 ${badges.length}` },
                      { id: 'unlocked' as const, label: `획득 ${unlockedBadges.length}` },
                      { id: 'locked' as const, label: `미획득 ${badges.length - unlockedBadges.length}` },
                    ].map((pill) => (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => setBadgeFilter(pill.id)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                          badgeFilter === pill.id
                            ? 'bg-black text-white'
                            : 'bg-white border border-[#e6e9e5] text-[#626961]'
                        }`}
                      >
                        {pill.label}
                      </button>
                    ))}
                  </div>
                )}

                {filteredBadges.length === 0 ? (
                  <div className="p-8 rounded-[20px] bg-white border border-[#e6e9e5] text-center text-xs text-[#8c948a]">
                    아직 획득한 뱃지가 없어요.
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-x-3 gap-y-4">
                    {filteredBadges.map((b) => {
                      const tierRim = !b.isUnlocked
                        ? 'border-[#e6e9e5] bg-[#f4f5f4]'
                        : b.tier === 'legend'
                        ? 'border-[#7c3aed] bg-[#f5f3ff]'
                        : b.tier === 'gold'
                        ? 'border-[#e0a800] bg-[#fffbeb]'
                        : b.tier === 'silver'
                        ? 'border-[#94a3b8] bg-[#f8fafc]'
                        : 'border-[#b46a34] bg-[#fdf4ec]';
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setSelectedBadgeDetail(b)}
                          className="flex flex-col items-center text-center gap-1.5 cursor-pointer group"
                        >
                          <div className="relative pt-1 pb-1">
                            <div
                              className={`w-18 h-18 rounded-[22px] rounded-b-[32px] flex items-center justify-center text-3xl border-[3px] shadow-2xs transition-transform group-active:scale-95 ${tierRim}`}
                            >
                              <span className={!b.isUnlocked ? 'grayscale opacity-40' : ''}>{b.icon}</span>
                            </div>
                          </div>
                          <span className="text-xs font-bold text-[#202320] truncate w-full">{b.title}</span>
                          {b.isUnlocked ? (
                            <span className="text-[10px] font-semibold text-[#6d8911] tabular-nums">
                              {getTierBadgeLabel(b.tier)}
                            </span>
                          ) : (
                            <span className="text-[10px] font-medium text-[#8c948a]">
                              미획득
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
          )}

          {/* Inline Badge Detail Modal (47 / 48) - 이진 획득 상태만 표시 */}
          {selectedBadgeDetail && (
            <div
              className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-5 bg-black/50 backdrop-blur-xs"
              onClick={() => setSelectedBadgeDetail(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-[360px] bg-white rounded-t-[28px] sm:rounded-[28px] px-5 pt-3 pb-6 shadow-2xl border border-[#e6e9e5] space-y-4"
              >
                <div className="w-9 h-1 bg-[#d2d7d1] rounded-full mx-auto sm:hidden" />
                <div>
                  <h4 className="text-[20px] font-bold text-[#202320]">{selectedBadgeDetail.title}</h4>
                  <p className="text-xs text-[#626961] mt-0.5 tabular-nums">
                    {getTierBadgeLabel(selectedBadgeDetail.tier)} · {selectedBadgeDetail.category} · +
                    {selectedBadgeDetail.xpReward} XP
                  </p>
                </div>

                <div className="flex items-start gap-4">
                  <div className="w-20 h-20 rounded-[22px] bg-[#f4f5f4] border border-[#e6e9e5] flex items-center justify-center text-4xl shrink-0">
                    <span className={!selectedBadgeDetail.isUnlocked ? 'grayscale opacity-40' : ''}>
                      {selectedBadgeDetail.icon}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0 space-y-2">
                    <p className="text-xs text-[#202320] leading-snug">{selectedBadgeDetail.desc}</p>
                    {isOwnAccount && (
                      <div className="pt-0.5">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold ${
                            selectedBadgeDetail.isUnlocked
                              ? 'bg-[#f4fbdd] text-[#6d8911] border border-[#c4eb43]'
                              : 'bg-[#f4f5f4] text-[#8c948a]'
                          }`}
                        >
                          {selectedBadgeDetail.isUnlocked ? '획득 완료' : '미획득'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-[#f4f5f4] rounded-2xl p-3 space-y-1">
                  <span className="text-[11px] font-bold text-[#8c948a] block">TIP</span>
                  <p className="text-xs text-[#202320]">{selectedBadgeDetail.tip}</p>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedBadgeDetail(null)}
                  className="w-full h-13 bg-black text-white rounded-2xl text-[15px] font-bold cursor-pointer"
                >
                  닫기
                </button>
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   신고 내역 시드 데이터 & 68c 신고 처리 상세 모달
   ============================================================================ */
export interface ReportHistoryItem {
  id: string;
  targetTitle: string;
  reason: string;
  date: string;
  status: 'pending' | 'resolved_hidden' | 'resolved_kept';
  statusLabel: '검토 중' | '조치 완료' | '문제 없음으로 판단';
  detail: string;
}

export const INITIAL_REPORT_HISTORY_ITEMS: ReportHistoryItem[] = [
  {
    id: 'rep-1',
    targetTitle: '‘물총새’ 메모 신고',
    reason: '스팸·홍보성 내용',
    date: '10.29',
    status: 'pending',
    statusLabel: '검토 중',
    detail: '신고해 주신 메모를 운영팀에서 검토하고 있어요. 검토가 완료되면 알림으로 결과를 알려 드릴게요.',
  },
  {
    id: 'rep-2',
    targetTitle: '‘왜가리’ 메모 신고',
    reason: '개인정보나 집 위치 노출',
    date: '10.21',
    status: 'resolved_hidden',
    statusLabel: '조치 완료',
    detail: '운영 정책에 따라 숨김 처리했어요. 위치 및 개인정보가 노출된 게시물은 즉시 비공개 조치되었습니다.',
  },
  {
    id: 'rep-3',
    targetTitle: '댓글 신고',
    reason: '욕설·비하·혐오 표현',
    date: '10.12',
    status: 'resolved_hidden',
    statusLabel: '조치 완료',
    detail: '커뮤니티 운영 가이드라인 위반으로 확인되어 해당 댓글이 영구 삭제되었으며 작성자에게 주의 조치되었습니다.',
  },
  {
    id: 'rep-4',
    targetTitle: '‘제주왕나비’ 메모 신고',
    reason: '사진 도용',
    date: '09.30',
    status: 'resolved_kept',
    statusLabel: '문제 없음으로 판단',
    detail: '정책에 어긋나지 않아 그대로 유지돼요. 원본 촬영 메타데이터 및 도감 대조 결과 정상 관찰 기록으로 확인되었습니다.',
  },
];

/* ============================================================================
   68c 신고 처리 결과 알림 상세 팝업
   ============================================================================ */
export const ReportOutcomeDetailModal: React.FC<{
  report: ReportHistoryItem | null;
  onClose: () => void;
}> = ({ report, onClose }) => {
  if (!report) return null;

  const isHidden = report.status === 'resolved_hidden';
  const isKept = report.status === 'resolved_kept';

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="w-full max-w-sm bg-white rounded-[28px] shadow-2xl border border-[#e6e9e5] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-full bg-[#f4f5f4] flex items-center justify-center text-[#202320]">
                <Flag className="w-4 h-4" />
              </div>
              <h3 className="text-[16px] font-bold text-[#202320]">신고 처리 결과</h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-[#f4f5f4] flex items-center justify-center text-[#202320] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 rounded-2xl bg-[#fafbfa] border border-[#eff1ee] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#202320]">{report.targetTitle}</span>
              {isHidden ? (
                <span className="px-2.5 py-0.5 rounded-full bg-[#ebebeb] text-[#202320] text-[11px] font-bold">
                  숨김 처리
                </span>
              ) : isKept ? (
                <span className="px-2.5 py-0.5 rounded-full bg-[#d2f347] text-[#202320] text-[11px] font-bold">
                  유지
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full bg-[#f4fbdd] text-[#6d8911] text-[11px] font-bold">
                  검토 중
                </span>
              )}
            </div>
            <p className="text-[13px] text-[#202320] font-semibold">{report.detail}</p>
            <div className="text-[11px] text-[#8c948a] pt-1">
              신고 사유: {report.reason} · 접수일 {report.date}
            </div>
          </div>

          <p className="text-xs text-[#8c948a] leading-relaxed">
            모아로그는 생물과 모든 탐험가가 안전하게 자연을 관찰할 수 있도록 24시간 커뮤니티 가이드라인을 운영하고 있습니다.
          </p>

          <button
            type="button"
            onClick={onClose}
            className="w-full h-12 rounded-xl bg-black text-white text-[14px] font-bold active:scale-[0.99] cursor-pointer"
          >
            확인
          </button>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   39 / 63 즐겨찾기 모달 (39 메모 / 63 장소 / 40 & 63b 빈 상태 / 39c & 63c 재시도)
   ============================================================================ */
export interface FavoritesModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'memo' | 'place';
  memos: CommunityMemo[];
  bookmarkedMemoIds: string[];
  bookmarkedPlaceIds: string[];
  onSelectMemo: (memo: CommunityMemo) => void;
  onSelectPlace: (place: BioBlitzCenter) => void;
  onRemoveBookmarkMemo: (memoId: string) => void;
  onRemoveBookmarkPlace: (placeId: string) => void;
  onExploreMap: () => void;
}

export const FavoritesModal: React.FC<FavoritesModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'memo',
  memos,
  bookmarkedMemoIds,
  bookmarkedPlaceIds,
  onSelectMemo,
  onSelectPlace,
  onRemoveBookmarkMemo,
  onRemoveBookmarkPlace,
  onExploreMap,
}) => {
  const [activeTab, setActiveTab] = useState<'memo' | 'place'>(initialTab);
  const [isSimulatedError, setIsSimulatedError] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setIsSimulatedError(false);
    }
  }, [isOpen, initialTab]);

  const allKnownPlaces = useMemo(() => {
    const map = new Map<string, BioBlitzCenter>();
    BIOBLITZ_HOTSPOTS.forEach((h) => map.set(h.id, h));
    memos.forEach((m) => {
      if (!m.placeName) return;
      const placeId = `memo-place-${m.id}`;
      if (!Array.from(map.values()).some((p) => p.name === m.placeName)) {
        map.set(placeId, {
          id: placeId,
          name: m.placeName,
          habitatType: '탐사 관찰지',
          lat: m.lat,
          lng: m.lng,
          description: '탐험가들이 함께 방문하여 생태 관찰 기록을 남기는 공개 탐사 장소입니다.',
        });
      }
    });
    return Array.from(map.values());
  }, [memos]);

  if (!isOpen) return null;

  const savedMemos = memos.filter((m) => bookmarkedMemoIds.includes(m.id));
  const savedPlaces = allKnownPlaces.filter((h) => bookmarkedPlaceIds.includes(h.id));

  const handleRetry = () => {
    setIsLoading(true);
    setTimeout(() => {
      setIsLoading(false);
      setIsSimulatedError(false);
    }, 600);
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Header (39 / 63) */}
          <div className="px-4 pt-3 pb-0 bg-[#fbfbfb] shrink-0 border-b border-[#efefef]">
            <div className="flex items-center justify-between mb-3">
              <button
                type="button"
                onClick={onClose}
                className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
                aria-label="뒤로"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <h3 className="text-[17px] font-bold text-[#202320]">즐겨찾기</h3>
              <div className="w-10" />
            </div>

            {/* Tabs: 저장한 메모 (39) vs 찜한 탐사지 (63) */}
            <div className="flex border-b border-[#e6e9e5] relative">
              <button
                type="button"
                onClick={() => setActiveTab('memo')}
                className={`flex-1 py-3 text-center text-[15px] font-bold transition-colors cursor-pointer relative ${
                  activeTab === 'memo' ? 'text-[#202320]' : 'text-[#8c948a]'
                }`}
              >
                저장한 메모
                {activeTab === 'memo' && (
                  <motion.div
                    layoutId="fav-tab-indicator"
                    className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#202320]"
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('place')}
                className={`flex-1 py-3 text-center text-[15px] font-bold transition-colors cursor-pointer relative ${
                  activeTab === 'place' ? 'text-[#202320]' : 'text-[#8c948a]'
                }`}
              >
                찜한 탐사지
                {activeTab === 'place' && (
                  <motion.div
                    layoutId="fav-tab-indicator"
                    className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#202320]"
                  />
                )}
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-4 scrollbar-none">
            {isLoading ? (
              /* 39d / 63d Skeleton Loading */
              <div className="space-y-4 pt-2">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div key={i} className="flex items-center gap-3 animate-pulse">
                    <div className="w-12 h-12 rounded-2xl bg-[#eaede9] shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 bg-[#eaede9] rounded w-1/3" />
                      <div className="h-3 bg-[#eaede9] rounded w-2/3" />
                    </div>
                  </div>
                ))}
              </div>
            ) : isSimulatedError ? (
              /* 39c / 63c Error State */
              <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center px-4 space-y-4">
                <Wifi className="w-12 h-12 text-[#8c948a] stroke-[1.5]" />
                <div>
                  <h4 className="text-[17px] font-bold text-[#202320]">즐겨찾기를 불러오지 못했어요</h4>
                  <p className="text-xs text-[#8c948a] mt-1 whitespace-pre-line leading-relaxed">
                    네트워크 연결을 확인한 뒤{'\n'}다시 시도해 주세요.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRetry}
                  className="px-6 py-3 rounded-xl bg-black text-white text-[14px] font-bold cursor-pointer active:scale-95"
                >
                  다시 시도
                </button>
              </div>
            ) : activeTab === 'memo' ? (
              savedMemos.length === 0 ? (
                /* 40 Empty State */
                <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center px-4 space-y-4">
                  <Bookmark className="w-12 h-12 text-[#8c948a] stroke-[1.5] fill-transparent" />
                  <div>
                    <h4 className="text-[17px] font-bold text-[#202320]">아직 즐겨찾기한 메모가 없어요</h4>
                    <p className="text-xs text-[#8c948a] mt-1 whitespace-pre-line leading-relaxed">
                      마음에 드는 메모의 북마크를 눌러{'\n'}여기에 모아 보세요.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onExploreMap();
                    }}
                    className="px-6 py-3.5 rounded-xl bg-black text-white text-[14px] font-bold cursor-pointer active:scale-95"
                  >
                    탐험맵 둘러보기
                  </button>
                </div>
              ) : (
                /* 39 Memo List */
                <div className="divide-y divide-[#f4f5f4]">
                  {savedMemos.map((memo) => (
                    <div
                      key={memo.id}
                      className="py-3 flex items-center justify-between gap-3 hover:bg-[#f4f5f4]/50 rounded-2xl px-2 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onSelectMemo(memo);
                        }}
                        className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
                      >
                        {memo.photoUrl ? (
                          <img
                            src={memo.photoUrl}
                            alt={memo.speciesKoreanName}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-2xl object-cover shrink-0 bg-[#f4f5f4]"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-2xl bg-[#f4f5f4] border border-[#e6e9e5] flex items-center justify-center shrink-0">
                            <Camera className="w-5 h-5 text-[#8c948a]" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <h4 className="text-[15px] font-bold text-[#202320] truncate">
                            {memo.speciesKoreanName}
                          </h4>
                          <p className="text-xs text-[#8c948a] truncate mt-0.5">
                            {memo.category ? getSpeciesTaxonomyCategoryLabel(memo.category) : '생물'} · {memo.authorName} ·{' '}
                            {memo.isProtectedSpecies ? memo.regionLabel : memo.placeName}
                          </p>
                        </div>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs text-[#8c948a] tabular-nums">{memo.createdAt}</span>
                        <button
                          type="button"
                          onClick={() => onRemoveBookmarkMemo(memo.id)}
                          className="p-1.5 text-[#8c948a] hover:text-[#ff5100] cursor-pointer"
                          aria-label="즐겨찾기 해제"
                        >
                          <Bookmark className="w-4 h-4 fill-current text-[#202320]" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : savedPlaces.length === 0 ? (
              /* 63b Empty State */
              <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center px-4 space-y-4">
                <MapPin className="w-12 h-12 text-[#8c948a] stroke-[1.5]" />
                <div>
                  <h4 className="text-[17px] font-bold text-[#202320]">아직 찜한 탐사지가 없어요</h4>
                  <p className="text-xs text-[#8c948a] mt-1 whitespace-pre-line leading-relaxed">
                    가보고 싶은 다른 탐험가의 관찰지나{'\n'}탐사 스팟을 북마크해 모아 보세요.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onExploreMap();
                  }}
                  className="px-6 py-3.5 rounded-xl bg-black text-white text-[14px] font-bold cursor-pointer active:scale-95"
                >
                  탐험맵 둘러보기
                </button>
              </div>
            ) : (
              /* 63 Place List */
              <div className="space-y-2.5">
                {savedPlaces.map((place) => {
                  const placeMemosCount = memos.filter(
                    (m) =>
                      !m.isProtectedSpecies &&
                      (m.placeName === place.name ||
                        m.placeName.includes(place.name.split(' ')[0]) ||
                        haversineKm(place.lat, place.lng, m.lat, m.lng) <= 1.5)
                  ).length;
                  return (
                    <div
                      key={place.id}
                      className="p-4 rounded-2xl bg-[#fafbfa] border border-[#eff1ee] flex items-center justify-between gap-3 hover:bg-[#f4f5f4] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onSelectPlace(place);
                        }}
                        className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <MapPin className="w-5 h-5 text-[#202320] shrink-0" />
                        <div className="min-w-0">
                          <h4 className="text-[15px] font-bold text-[#202320] truncate">{place.name}</h4>
                          <p className="text-xs text-[#8c948a] truncate mt-0.5">
                            기록 {placeMemosCount}개 · {place.habitatType}
                          </p>
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onRemoveBookmarkPlace(place.id)}
                          className="p-1 text-[#8c948a] hover:text-[#ff5100] cursor-pointer"
                          aria-label="장소 즐겨찾기 해제"
                        >
                          <Bookmark className="w-4 h-4 fill-current text-[#202320]" />
                        </button>
                        <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   39b / 40b 좋아요한 메모 모달 (즐겨찾기와 별도 · 내가 하트 누른 메모 목록)
   ============================================================================ */
export interface LikedMemosModalProps {
  isOpen: boolean;
  onClose: () => void;
  memos: CommunityMemo[];
  onSelectMemo: (memo: CommunityMemo) => void;
  onUnlikeMemo: (memoId: string) => void;
  onExploreMap: () => void;
}

export const LikedMemosModal: React.FC<LikedMemosModalProps> = ({
  isOpen,
  onClose,
  memos,
  onSelectMemo,
  onUnlikeMemo,
  onExploreMap,
}) => {
  if (!isOpen) return null;

  const likedMemos = memos.filter((m) => Boolean(m.likedByMe));

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Header */}
          <div className="px-4 pt-3 pb-3 bg-[#fbfbfb] shrink-0 border-b border-[#efefef] flex items-center justify-between">
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h3 className="text-[17px] font-bold text-[#202320]">좋아요한 메모</h3>
            <div className="w-10" />
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-4 scrollbar-none">
            {likedMemos.length === 0 ? (
              /* 40b Empty State */
              <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center px-4 space-y-4">
                <Heart className="w-12 h-12 text-[#8c948a] stroke-[1.5]" />
                <div>
                  <h4 className="text-[17px] font-bold text-[#202320]">아직 좋아요한 메모가 없어요</h4>
                  <p className="text-xs text-[#8c948a] mt-1 whitespace-pre-line leading-relaxed">
                    마음에 드는 탐험 메모에 하트를 눌러{'\n'}여기에 모아 보세요.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onExploreMap();
                  }}
                  className="px-6 py-3.5 rounded-xl bg-black text-white text-[14px] font-bold cursor-pointer active:scale-95"
                >
                  탐험맵 둘러보기
                </button>
              </div>
            ) : (
              /* 39b Liked Memo List */
              <div className="divide-y divide-[#f4f5f4]">
                {likedMemos.map((memo) => (
                  <div
                    key={memo.id}
                    className="py-3 flex items-center justify-between gap-3 hover:bg-[#f4f5f4]/50 rounded-2xl px-2 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSelectMemo(memo);
                      }}
                      className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
                    >
                      {memo.photoUrl ? (
                        <img
                          src={memo.photoUrl}
                          alt={memo.speciesKoreanName}
                          referrerPolicy="no-referrer"
                          className="w-12 h-12 rounded-2xl object-cover shrink-0 bg-[#f4f5f4]"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-2xl bg-[#f4f5f4] border border-[#e6e9e5] flex items-center justify-center shrink-0">
                          <Camera className="w-5 h-5 text-[#8c948a]" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <h4 className="text-[15px] font-bold text-[#202320] truncate">
                          {memo.speciesKoreanName}
                        </h4>
                        <p className="text-xs text-[#8c948a] truncate mt-0.5">
                          {memo.category ? getSpeciesTaxonomyCategoryLabel(memo.category) : '생물'} · {memo.authorName} ·{' '}
                          {memo.isProtectedSpecies ? memo.regionLabel : memo.placeName}
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs text-[#8c948a] tabular-nums">{memo.createdAt}</span>
                      <button
                        type="button"
                        onClick={() => onUnlikeMemo(memo.id)}
                        className="p-1.5 text-[#ff5100] hover:opacity-80 cursor-pointer"
                        aria-label="좋아요 취소"
                      >
                        <Heart className="w-4 h-4 fill-current" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   41 내 메모 관리 모달 (선택 삭제 · 체크박스 · 하단 "N개 삭제하기" 블랙 버튼)
   ============================================================================ */
export interface ManageMemosModalProps {
  isOpen: boolean;
  onClose: () => void;
  memos: CommunityMemo[];
  onDeleteMemos: (memoIds: string[]) => void;
  onSelectMemo?: (memo: CommunityMemo) => void;
}

export const ManageMemosModal: React.FC<ManageMemosModalProps> = ({
  isOpen,
  onClose,
  memos,
  onDeleteMemos,
  onSelectMemo,
}) => {
  const ownMemos = useMemo(() => memos.filter((m) => m.authorId === 'me'), [memos]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (isOpen) setSelectedIds(new Set());
  }, [isOpen]);

  if (!isOpen) return null;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDeleteSelected = () => {
    if (selectedIds.size === 0) return;
    onDeleteMemos(Array.from(selectedIds));
    setSelectedIds(new Set());
    onClose();
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Header (41) */}
          <div className="px-4 pt-3 pb-3 border-b border-[#efefef] bg-[#fbfbfb] flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h3 className="text-[17px] font-bold text-[#202320]">내 메모 관리</h3>
            <div className="w-10" />
          </div>

          {/* List */}
          <div className="flex-1 overflow-y-auto p-4 scrollbar-none divide-y divide-[#f4f5f4]">
            {ownMemos.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-center text-[#8c948a] text-xs">
                아직 작성한 탐사 메모가 없어요.
              </div>
            ) : (
              ownMemos.map((memo) => {
                const isSelected = selectedIds.has(memo.id);
                return (
                  <div
                    key={memo.id}
                    onClick={() => toggleSelect(memo.id)}
                    className="py-3.5 flex items-center gap-3.5 cursor-pointer select-none"
                  >
                    {/* Checkbox (41) */}
                    <div
                      className={`w-5 h-5 rounded-md flex items-center justify-center transition-colors shrink-0 ${
                        isSelected
                          ? 'bg-black text-white'
                          : 'border border-[#c4c7c3] bg-white'
                      }`}
                    >
                      {isSelected ? (
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      ) : (
                        <Check className="w-3.5 h-3.5 text-transparent stroke-[2]" />
                      )}
                    </div>

                    {/* Thumbnail */}
                    {memo.photoUrl ? (
                      <img
                        src={memo.photoUrl}
                        alt={memo.speciesKoreanName}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-2xl object-cover shrink-0 bg-[#f4f5f4]"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-2xl bg-[#f4f5f4] border border-[#e6e9e5] flex items-center justify-center shrink-0">
                        <Camera className="w-5 h-5 text-[#8c948a]" />
                      </div>
                    )}

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h4 className="text-[15px] font-bold text-[#202320] truncate">
                          {memo.speciesKoreanName}
                        </h4>
                        {memo.isProtectedSpecies && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#f4fbdd] text-[#6d8911] shrink-0">
                            🛡️ 위치 보호
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#8c948a] truncate mt-0.5">
                        {memo.category ? getSpeciesTaxonomyCategoryLabel(memo.category) : '생물'} ·{' '}
                        {memo.isProtectedSpecies ? memo.regionLabel : memo.placeName} · {memo.createdAt}
                      </p>
                    </div>

                    <span className="text-xs text-[#8c948a] shrink-0 tabular-nums">
                      {memo.createdAt}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {/* Bottom Fixed Action Button (41) */}
          <div className="p-4 bg-[#fbfbfb] border-t border-[#efefef] shrink-0">
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={handleDeleteSelected}
              className={`w-full h-13 rounded-2xl font-bold text-[15px] flex items-center justify-center transition-all cursor-pointer ${
                selectedIds.size > 0
                  ? 'bg-black text-white active:scale-[0.99]'
                  : 'bg-[#e6e9e5] text-[#8c948a] cursor-not-allowed'
              }`}
            >
              {selectedIds.size > 0 ? `${selectedIds.size}개 삭제하기` : '삭제할 메모를 선택해 주세요'}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   67 / 68c 알림 모달 (새 알림 · 이전 알림 · 모두 읽음 · 신고 처리 결과 68c 배지)
   ============================================================================ */
export interface NotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  notifications: MapNotification[];
  onMarkNotificationRead: (id: string) => void;
  onMarkAllNotificationsRead: () => void;
  onSelectMemoById: (memoId: string) => void;
  onOpenAttendanceModal?: () => void;
  onOpenReportHistory?: () => void;
  onOpenNotificationSettings?: () => void;
  showCommunity: boolean;
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  isOpen,
  onClose,
  notifications,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onSelectMemoById,
  onOpenAttendanceModal,
  onOpenNotificationSettings,
}) => {
  const [selectedReportOutcome, setSelectedReportOutcome] = useState<ReportHistoryItem | null>(null);

  if (!isOpen) return null;

  const unreadNotifs = notifications.filter((n) => !n.isRead);
  const readNotifs = notifications.filter((n) => n.isRead);

  const getNotifIcon = (type: MapNotification['type']) => {
    switch (type) {
      case 'comment':
        return MessageCircle;
      case 'like':
        return Heart;
      case 'nearby':
        return MapPin;
      case 'safety':
        return Flag;
      default:
        return Sparkles;
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Header (67) */}
          <div className="px-4 pt-3 pb-3 border-b border-[#efefef] bg-[#fbfbfb] flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h3 className="text-[17px] font-bold text-[#202320]">알림</h3>
            {onOpenNotificationSettings ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenNotificationSettings();
                }}
                className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
                aria-label="알림 설정"
              >
                <Settings className="w-4.5 h-4.5" />
              </button>
            ) : (
              <div className="w-10" />
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-6 scrollbar-none">
            {/* 새 알림 (67) */}
            {unreadNotifs.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-[17px] font-bold text-[#202320]">새 알림</h4>
                  <button
                    type="button"
                    onClick={onMarkAllNotificationsRead}
                    className="text-xs font-semibold text-[#8c948a] hover:text-[#202320] cursor-pointer"
                  >
                    모두 읽음
                  </button>
                </div>

                <div className="divide-y divide-[#f4f5f4]">
                  {unreadNotifs.map((notif) => {
                    const Icon = getNotifIcon(notif.type);
                    const isReportOutcome = notif.title.includes('신고');
                    const isHidden = notif.body.includes('숨김');

                    return (
                      <button
                        key={notif.id}
                        type="button"
                        onClick={() => {
                          onMarkNotificationRead(notif.id);
                          if (isReportOutcome) {
                            setSelectedReportOutcome({
                              id: notif.id,
                              targetTitle: notif.title,
                              reason: '가이드라인 검토',
                              date: notif.createdAt,
                              status: isHidden ? 'resolved_hidden' : 'resolved_kept',
                              statusLabel: isHidden ? '조치 완료' : '문제 없음으로 판단',
                              detail: notif.body,
                            });
                            return;
                          }
                          if (notif.targetMemoId) {
                            onClose();
                            onSelectMemoById(notif.targetMemoId);
                            return;
                          }
                          if (notif.title.includes('출석')) {
                            onClose();
                            onOpenAttendanceModal?.();
                          }
                        }}
                        className="w-full py-3.5 px-1 flex items-start justify-between gap-3 text-left cursor-pointer hover:bg-[#f4f5f4]/50 rounded-2xl transition-colors"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-full bg-[#f4f5f4] text-[#202320] flex items-center justify-center shrink-0">
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[14px] font-bold text-[#202320]">{notif.title}</span>
                              {isReportOutcome && (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    isHidden
                                      ? 'bg-[#ebebeb] text-[#202320]'
                                      : 'bg-[#d2f347] text-[#202320]'
                                  }`}
                                >
                                  {isHidden ? '숨김 처리' : '유지'}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[#626961] mt-0.5 leading-relaxed">{notif.body}</p>
                            <span className="text-[11px] font-semibold text-[#8c948a] mt-1 block">
                              {notif.createdAt}
                            </span>
                          </div>
                        </div>
                        <span className="w-2 h-2 rounded-full bg-[#ff5100] shrink-0 mt-2" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 이전 알림 (67) */}
            <div className="space-y-3">
              <h4 className="text-[17px] font-bold text-[#202320]">이전 알림</h4>
              {readNotifs.length === 0 ? (
                <p className="text-xs text-[#8c948a] py-4">이전 알림이 없어요.</p>
              ) : (
                <div className="divide-y divide-[#f4f5f4]">
                  {readNotifs.map((notif) => {
                    const Icon = getNotifIcon(notif.type);
                    return (
                      <button
                        key={notif.id}
                        type="button"
                        onClick={() => {
                          if (notif.targetMemoId) {
                            onClose();
                            onSelectMemoById(notif.targetMemoId);
                          }
                        }}
                        className="w-full py-3.5 px-1 flex items-start justify-between gap-3 text-left cursor-pointer hover:bg-[#f4f5f4]/50 rounded-2xl transition-colors"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-full bg-[#f4f5f4] text-[#202320] flex items-center justify-center shrink-0">
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-[14px] font-bold text-[#202320] block">{notif.title}</span>
                            <p className="text-xs text-[#626961] mt-0.5 leading-relaxed">{notif.body}</p>
                            <span className="text-[11px] font-semibold text-[#8c948a] mt-1 block">
                              {notif.createdAt}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </motion.div>
      </div>

      {/* 68c 신고 결과 팝업 */}
      <ReportOutcomeDetailModal
        report={selectedReportOutcome}
        onClose={() => setSelectedReportOutcome(null)}
      />
    </AnimatePresence>
  );
};

/* ============================================================================
   68 신고 내역 모달 (상태 배지 · 검토 중 / 조치 완료 / 문제 없음 판단)
   ============================================================================ */
export interface ReportHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ReportHistoryModal: React.FC<ReportHistoryModalProps> = ({ isOpen, onClose }) => {
  const [selectedOutcome, setSelectedOutcome] = useState<ReportHistoryItem | null>(null);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Header (68) */}
          <div className="px-4 pt-3 pb-3 border-b border-[#efefef] bg-[#fbfbfb] flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h3 className="text-[17px] font-bold text-[#202320]">신고 내역</h3>
            <div className="w-10" />
          </div>

          {/* List of reports (68) */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3 scrollbar-none">
            {INITIAL_REPORT_HISTORY_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedOutcome(item)}
                className="w-full p-4 rounded-2xl bg-[#fafbfa] border border-[#eff1ee] flex items-center justify-between gap-3 text-left hover:bg-[#f4f5f4] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <Flag className="w-5 h-5 text-[#202320] shrink-0" />
                  <div className="min-w-0">
                    <h4 className="text-[15px] font-bold text-[#202320] truncate">{item.targetTitle}</h4>
                    <p className="text-xs text-[#8c948a] truncate mt-0.5">
                      {item.reason} · {item.date} · {item.statusLabel}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#8c948a] shrink-0" />
              </button>
            ))}
          </div>
        </motion.div>
      </div>

      <ReportOutcomeDetailModal
        report={selectedOutcome}
        onClose={() => setSelectedOutcome(null)}
      />
    </AnimatePresence>
  );
};

/* ============================================================================
   69 탐험 수칙 모달 (생물에게도, 다른 탐험가에게도 안전한 기록)
   ============================================================================ */
export const ExplorerRulesModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({
  isOpen,
  onClose,
}) => {
  if (!isOpen) return null;

  const rules = [
    {
      num: 1,
      title: '가까이 가지 말고 멀리서 관찰해요',
      desc: '생물이 놀라지 않도록 거리를 두고 촬영해요.',
    },
    {
      num: 2,
      title: '둥지·번식지는 정확한 위치를 숨겨요',
      desc: '보호가 필요한 곳은 대략적 위치만 공개해요.',
    },
    {
      num: 3,
      title: '채집하거나 옮기지 않아요',
      desc: '식물과 곤충은 있던 자리에 그대로 둬요.',
    },
    {
      num: 4,
      title: '개인정보가 보이지 않게 올려요',
      desc: '얼굴, 집 주소, 차량 번호가 나온 사진은 피해요.',
    },
    {
      num: 5,
      title: '다른 사람의 기록을 존중해요',
      desc: '욕설·비하·홍보 댓글은 신고 대상이에요.',
    },
  ];

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Header (69) */}
          <div className="px-4 pt-3 pb-3 border-b border-[#efefef] bg-[#fbfbfb] flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h3 className="text-[17px] font-bold text-[#202320]">탐험 수칙</h3>
            <div className="w-10" />
          </div>

          <div className="p-5 overflow-y-auto space-y-5 scrollbar-none flex-1">
            <div>
              <h2 className="text-[20px] font-bold text-[#202320] leading-tight">
                생물에게도, 다른 탐험가에게도 안전한 기록
              </h2>
              <p className="text-xs text-[#8c948a] mt-1.5">
                아래 수칙을 지키면 모두가 오래 즐길 수 있어요.
              </p>
            </div>

            <div className="space-y-3">
              {rules.map((rule) => (
                <div
                  key={rule.num}
                  className="p-4 rounded-2xl bg-[#fafbfa] border border-[#eff1ee] flex items-start gap-3.5"
                >
                  <div className="w-7 h-7 rounded-full bg-[#dcf348] text-[#202320] font-bold text-xs flex items-center justify-center shrink-0">
                    {rule.num}
                  </div>
                  <div>
                    <h4 className="text-[15px] font-bold text-[#202320]">{rule.title}</h4>
                    <p className="text-xs text-[#8c948a] mt-0.5 leading-relaxed">{rule.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   58 탐험맵 설정 모달 (공개·프라이버시 / 위치 / 탐험맵 알림 통합)
   ============================================================================ */
export interface MapSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  userStats?: UserStats;
  onUpdateStats?: (patch: Partial<UserStats>) => void;
  onUpdateMapSettings?: (patch: NonNullable<UserStats['mapSettings']>) => void;
  onTogglePushDiscoveryAlerts?: () => void;
  hideProtectedLocations?: boolean;
  onToggleHideProtected?: () => void;
  blockedUserIds?: string[];
  onUnblockUser?: (userId: string) => void;
  locationPermissionDenied?: boolean;
  onRequestLocationPermission?: () => void;
  onOpenNotificationSettings?: () => void;
  onOpenPrivacySettings?: () => void;
  showCommunity: boolean;
  onRequireSoonOpen?: (key: SoonOpenFeatureKey) => void;
  onShowToast?: (msg: string) => void;
}

export const MapSettingsModal: React.FC<MapSettingsModalProps> = ({
  isOpen,
  onClose,
  userStats,
  onUpdateStats,
  onTogglePushDiscoveryAlerts,
  hideProtectedLocations = true,
  onToggleHideProtected,
  blockedUserIds = [],
  onUnblockUser,
  locationPermissionDenied = false,
  onRequestLocationPermission,
  onOpenNotificationSettings,
  onOpenPrivacySettings,
  showCommunity,
  onRequireSoonOpen,
  onShowToast,
}) => {
  const [isBlockedSubView, setIsBlockedSubView] = useState(false);
  const [stage2Preview, setStage2Preview] = useState(isStage2PreviewMode());

  useEffect(() => {
    if (!isOpen) setIsBlockedSubView(false);
  }, [isOpen]);

  useEffect(() => {
    const handleToggleEvent = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setStage2Preview(Boolean(detail));
    };
    window.addEventListener('moalog:stage2-toggled', handleToggleEvent);
    return () => window.removeEventListener('moalog:stage2-toggled', handleToggleEvent);
  }, []);

  if (!isOpen) return null;

  const hideFromRankingOn = Boolean(userStats?.hideFromRanking);
  const masterNotifSummary =
    userStats?.masterAlertsEnabled === false
      ? '전체 꺼짐'
      : userStats?.pushDiscoveryAlerts === false
      ? '탐험맵 알림 꺼짐'
      : '켜짐';
  const privacySummary =
    userStats?.captureRecordsPublic === false || userStats?.badgeHistoryPublic === false
      ? '일부 비공개'
      : '전체 공개';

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
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/45 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[85vh] sm:max-w-xl bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Header */}
          <div className="px-4 pt-3 pb-3 border-b border-[#efefef] bg-[#fbfbfb] flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={() => (isBlockedSubView ? setIsBlockedSubView(false) : onClose())}
              className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h3 className="text-[17px] font-bold text-[#202320]">
              {isBlockedSubView ? '차단한 탐험가' : '탐험맵 설정'}
            </h3>
            <div className="w-11" />
          </div>

          {isBlockedSubView ? (
            <div className="p-4 overflow-y-auto space-y-2.5 flex-1 scrollbar-none">
              {blockedUserIds.length === 0 ? (
                <div className="py-16 text-center text-[13px] text-[#8c948a]">
                  차단한 탐험가가 없어요.
                </div>
              ) : (
                blockedUserIds.map((uid) => (
                  <div
                    key={uid}
                    className="p-4 rounded-2xl bg-white border border-[#e6e9e5] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-9 h-9 rounded-full bg-[#f4f5f4] flex items-center justify-center text-sm shrink-0">
                        {INITIAL_EXPLORER_PROFILES[uid]?.avatarEmoji || '🧭'}
                      </span>
                      <span className="text-[14px] font-bold text-[#202320] truncate">
                        {INITIAL_EXPLORER_PROFILES[uid]?.name || uid}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onUnblockUser?.(uid)}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#f4f5f4] hover:bg-[#eaede9] text-[12px] font-bold text-[#202320] cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      해제
                    </button>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="p-4 overflow-y-auto space-y-5 flex-1 scrollbar-none">
              {/* 2단계 기능 미리 체험하기 */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-[#8c948a] px-1">🚀 출시 단계 · 개발자 설정</h4>
                <div className="bg-white rounded-2xl border border-[#e6e9e5] p-4 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[15px] font-semibold text-[#202320] block">2단계 기능 전체 켜기 (미리 체험)</span>
                    <span className="text-xs text-[#626961] mt-0.5 block">
                      커뮤니티(메모·댓글·하트), 탐험 랭킹, 친구 초대 기능을 즉시 활성화해요
                    </span>
                  </div>
                  {renderToggle(
                    stage2Preview,
                    () => {
                      const next = !stage2Preview;
                      setStage2PreviewMode(next);
                      setStage2Preview(next);
                      onShowToast?.(next ? '2단계 기능 미리 체험 모드가 켜졌습니다!' : '1단계 출시 모드로 돌아왔습니다.');
                    },
                    '2단계 기능 미리 체험'
                  )}
                </div>
              </div>

              {/* 위치 · 통합 알림 */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-[#8c948a] px-1">위치 · 알림</h4>
                <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                  <button
                    type="button"
                    onClick={() => onRequestLocationPermission?.()}
                    className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                  >
                    <div>
                      <span className="text-[15px] font-semibold text-[#202320] block">위치 권한</span>
                      <span className="text-xs text-[#626961] mt-0.5 block">
                        내 주변 탐험 구역 확인
                      </span>
                    </div>
                    <span className={`text-[13px] font-semibold flex items-center gap-1 whitespace-nowrap ${locationPermissionDenied ? 'text-[#ff5100]' : 'text-[#6d8911]'}`}>
                      {locationPermissionDenied ? '권한 요청' : '허용됨'}
                      <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenNotificationSettings) {
                        onClose();
                        onOpenNotificationSettings();
                      } else {
                        onTogglePushDiscoveryAlerts?.();
                      }
                    }}
                    className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                  >
                    <div>
                      <span className="text-[15px] font-semibold text-[#202320] block">알림 설정</span>
                      <span className="text-xs text-[#626961] mt-0.5 block">
                        기기 권한 · 도감 · 탐험맵 세부 알림 관리
                      </span>
                    </div>
                    <span className="text-[13px] font-semibold text-[#626961] flex items-center gap-1 whitespace-nowrap">
                      {masterNotifSummary}
                      <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                    </span>
                  </button>
                </div>
              </div>

              {/* 공개 · 위치 보호 · 안전 */}
              <div className="space-y-2 pb-2">
                <h4 className="text-xs font-semibold text-[#8c948a] px-1">공개 · 안전</h4>
                <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f4f5f4]">
                  <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div>
                      <span className="text-[15px] font-semibold text-[#202320] block">정확한 발견 위치 숨기기</span>
                      <span className="text-xs text-[#626961] mt-0.5 block">
                        지도에 내 발견 좌표를 약 2km 반경으로 보호해 표시해요
                      </span>
                    </div>
                    {renderToggle(
                      hideProtectedLocations,
                      () => {
                        onToggleHideProtected?.();
                        onShowToast?.(hideProtectedLocations ? '위치 보호가 해제되었습니다' : '정확한 위치가 보호됩니다');
                      },
                      '정확한 발견 위치 숨기기'
                    )}
                  </div>

                  {onOpenPrivacySettings && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenPrivacySettings();
                      }}
                      className="w-full min-h-[54px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <div>
                        <span className="text-[15px] font-semibold text-[#202320] block">포착 기록 · 뱃지 공개 설정</span>
                        <span className="text-xs text-[#626961] mt-0.5 block">
                          내 기록과 획득 뱃지의 다른 탐험가 공개 범위
                        </span>
                      </div>
                      <span className="text-[13px] font-semibold text-[#626961] flex items-center gap-1 whitespace-nowrap">
                        {privacySummary}
                        <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                      </span>
                    </button>
                  )}

                  <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[15px] font-semibold text-[#202320] block">
                        랭킹에서 숨기기{!showCommunity ? ' · 준비 중' : ''}
                      </span>
                      <span className="text-xs text-[#626961] mt-0.5 block">
                        탐험 랭킹에 내 이름을 노출하지 않아요
                      </span>
                    </div>
                    {showCommunity ? (
                      renderToggle(
                        hideFromRankingOn,
                        () => {
                          onUpdateStats?.({ hideFromRanking: !hideFromRankingOn });
                          onShowToast?.('설정이 저장되었습니다');
                        },
                        '랭킹에서 숨기기'
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => onRequireSoonOpen?.('ranking')}
                        className="px-3 py-1.5 rounded-xl bg-[#f4f5f4] text-[12px] font-bold text-[#626961] shrink-0 cursor-pointer"
                      >
                        안내
                      </button>
                    )}
                  </div>

                  {showCommunity && (
                    <button
                      type="button"
                      onClick={() => setIsBlockedSubView(true)}
                      className="w-full min-h-[52px] px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fbfbfb] transition-colors cursor-pointer"
                    >
                      <span className="text-[15px] font-semibold text-[#202320]">차단한 탐험가</span>
                      <span className="text-[13px] text-[#626961] flex items-center gap-1 tabular-nums whitespace-nowrap">
                        {blockedUserIds.length}명
                        <ChevronRight className="w-4 h-4 text-[#8c948a]" />
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   H-11 탐험 랭킹 모달
   ============================================================================ */
export interface ExplorerRankingModalProps {
  isOpen: boolean;
  onClose: () => void;
  userAccount?: UserAccount;
  userStats?: UserStats;
  collectedCount?: number;
  ownMemosCount: number;
  explorerProfiles: Record<string, ExplorerProfile>;
  onSelectExplorer?: (explorerId: string) => void;
}

export const ExplorerRankingModal: React.FC<ExplorerRankingModalProps> = ({
  isOpen,
  onClose,
  userAccount,
  userStats,
  collectedCount = 0,
  ownMemosCount,
  explorerProfiles,
  onSelectExplorer,
}) => {
  if (!isOpen) return null;

  const { under14, communityActive } = getAppFeatureFlags(userAccount);
  const myExp = Math.max(userStats?.exp || 0, collectedCount * NEW_SPECIES_XP_REWARD);
  const myLevel = getLevelFromXp(myExp);
  const myTitle = getTitleAdjectiveForLevel(myLevel);

  const rankingList = [
    ...(Object.values(explorerProfiles) as ExplorerProfile[]).map((p) => ({
      id: p.id,
      name: p.name,
      avatarEmoji: p.avatarEmoji,
      titleBadge: p.titleBadge,
      speciesCount: p.speciesCount,
      memoCount: p.memoCount,
      level: EXPLORER_LEVEL_RANKING_SEED[p.id] || Math.max(3, Math.floor(p.speciesCount / 3)),
      isMe: false,
    })),
    ...(communityActive && !userStats?.hideFromRanking && userAccount?.isLoggedIn
      ? [
          {
            id: 'me',
            name: userAccount.name,
            avatarEmoji: '🧭',
            titleBadge: `${myTitle} 탐험가`,
            speciesCount: collectedCount,
            memoCount: ownMemosCount,
            level: myLevel,
            isMe: true,
          },
        ]
      : []),
  ].sort((a, b) => b.speciesCount - a.speciesCount || b.level - a.level);

  const myRankIndex = rankingList.findIndex((r) => r.isMe);

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Header */}
          <div className="px-4 pt-3 pb-3 border-b border-[#efefef] bg-[#fbfbfb] flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer shadow-2xs"
              aria-label="뒤로"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h3 className="text-[17px] font-bold text-[#202320]">탐험 랭킹</h3>
            <div className="w-10" />
          </div>

          <div className="p-4 overflow-y-auto space-y-3.5 flex-1 scrollbar-none">
            {under14 ? (
              <div className="p-4 rounded-2xl bg-[#f4fbdd] border border-[#c4eb43] text-xs text-[#202320] space-y-1">
                <div className="font-bold text-[#6d8911] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  <span>만 14세 미만 랭킹 읽기 전용 모드</span>
                </div>
                <p className="text-[11px] text-[#555c54] leading-relaxed">
                  다른 탐험가들의 순위를 구경할 수 있으며, 내 순위는 공개 랭킹에 노출되지 않아요.
                </p>
              </div>
            ) : myRankIndex >= 0 ? (
              <div className="p-4 rounded-2xl bg-black text-white flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-white/60 font-medium">내 탐험 랭킹</div>
                  <div className="text-[15px] font-bold mt-0.5 tabular-nums">
                    전체 {myRankIndex + 1}위 · Lv.{myLevel} {myTitle} 탐험가
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[16px] font-bold text-[#c4eb43] tabular-nums">{collectedCount}종</div>
                  <div className="text-[10px] text-white/60">도감 등록</div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-white border border-[#e6e9e5] text-xs text-[#626961]">
                로그인하면 내 도감 순위도 함께 집계돼요. 탐험가를 누르면 공개 메모와 뱃지를 구경할 수 있어요.
              </div>
            )}

            <div className="space-y-2">
              {rankingList.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectExplorer?.(item.id);
                  }}
                  className={`w-full p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    item.isMe
                      ? 'bg-[#f4fbdd] border-[#c4eb43] hover:border-[#a8d82a]'
                      : 'bg-white border-[#e6e9e5] hover:border-[#cfd4ce]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-6 text-center text-xs font-bold tabular-nums shrink-0 ${
                        idx < 3 ? 'text-[#202320]' : 'text-[#8c948a]'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="w-9 h-9 rounded-full bg-[#f4f5f4] flex items-center justify-center text-base shrink-0">
                      {item.avatarEmoji}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-bold text-[#202320] truncate">
                          {item.name}
                          {item.isMe ? ' (나)' : ''}
                        </span>
                        <span className="text-[10px] font-semibold text-[#626961] tabular-nums shrink-0">
                          Lv.{item.level}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8c948a] truncate">{item.titleBadge}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                      <div className="text-xs font-bold text-[#202320] tabular-nums">{item.speciesCount}종</div>
                      <div className="text-[10px] text-[#8c948a] tabular-nums">
                        메모 {item.memoCount}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#b8beb6]" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

/* ============================================================================
   MapMenuDrawerModal (상단 햄버거 ☰ 버튼 클릭 시 나타나는 메인 네비게이션 드로어)
   ============================================================================ */
export interface MapMenuDrawerModalProps {
  isOpen: boolean;
  onClose: () => void;
  userAccount?: UserAccount;
  userStats?: UserStats;
  collectedCount?: number;
  unreadNotificationsCount?: number;
  ownMemosCount?: number;
  savedItemsCount?: number;
  likedMemosCount?: number;
  onNavigate: (
    target: 'profile' | 'favorites' | 'liked_memos' | 'ranking' | 'manage_memos' | 'notifications' | 'reports' | 'rules' | 'settings'
  ) => void;
}

export const MapMenuDrawerModal: React.FC<MapMenuDrawerModalProps> = ({
  isOpen,
  onClose,
  userAccount,
  userStats,
  collectedCount = 0,
  unreadNotificationsCount = 0,
  ownMemosCount = 0,
  savedItemsCount = 0,
  likedMemosCount = 0,
  onNavigate,
}) => {
  if (!isOpen) return null;

  const { under14, communityActive, rankingActive } = getAppFeatureFlags(userAccount);
  const myExp = Math.max(userStats?.exp || 0, collectedCount * NEW_SPECIES_XP_REWARD);
  const myLevel = getLevelFromXp(myExp);
  const myTitle = getTitleAdjectiveForLevel(myLevel);

  const personaCategoryIcon =
    userStats?.persona === 'birder'
      ? '🐦'
      : userStats?.persona === 'botanist'
      ? '🌿'
      : userStats?.persona === 'entomologist'
      ? '🐝'
      : '🧭';

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs">
        <div className="fixed inset-0" onClick={onClose} />
        <motion.div
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={{ type: 'spring', damping: 28, stiffness: 280 }}
          className="relative w-full max-w-[328px] h-full bg-[#f7f8f7] shadow-2xl flex flex-col z-10 border-l border-[#e6e9e5]"
        >
          {/* Header */}
          <div className="px-4 pt-5 pb-3 flex items-center justify-between bg-[#f7f8f7]">
            <h3 className="text-[18px] font-bold text-[#202320] tracking-tight">탐험 메뉴</h3>
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-full bg-white hover:bg-[#eff1ee] border border-black/[0.05] shadow-2xs flex items-center justify-center text-[#202320] cursor-pointer"
              aria-label="탐험 메뉴 닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-6 pt-1 space-y-5 scrollbar-none">
            {/* Clickable User Profile Card (I-01c / Under-14) */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('profile');
              }}
              className="w-full p-4 rounded-[20px] bg-white border border-black/[0.04] shadow-[0_1px_6px_rgba(0,0,0,0.03)] hover:bg-[#fcfdfc] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative w-12 h-12 rounded-full bg-[#fdf6dc] border border-[#e6e9e5] flex items-center justify-center text-lg font-bold text-[#202320] shrink-0">
                  {userAccount?.isLoggedIn && userAccount.name ? userAccount.name.slice(0, 1) : '🧭'}
                  <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[#eef0ec] border-2 border-white flex items-center justify-center text-[10px]">
                    {personaCategoryIcon}
                  </span>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[15.5px] font-bold text-[#202320] truncate">
                      {userAccount?.name || '탐험가'}
                    </span>
                    <span className="text-[12px] font-semibold text-[#8c948a] tabular-nums shrink-0">
                      Lv.{myLevel}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#8c948a] truncate mt-0.5">{myTitle} 탐험가</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#b5bab3] shrink-0" />
            </button>

            {under14 ? (
              <>
                {/* Under-14 Group 1: 소식 · 안내 */}
                <div className="space-y-2">
                  <span className="text-[12px] font-bold text-[#202320] px-0.5 block">소식 · 안내</span>
                  <div className="bg-white rounded-[20px] border border-black/[0.04] shadow-[0_1px_6px_rgba(0,0,0,0.03)] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('notifications');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <Bell className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">알림 내역</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {unreadNotificationsCount > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-[#ff5100] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                            {unreadNotificationsCount}
                          </span>
                        )}
                        <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                      </div>
                    </button>
                  </div>
                </div>

                {/* Under-14 Group 2: 안내 · 설정 */}
                <div className="space-y-2 pb-4">
                  <span className="text-[12px] font-bold text-[#202320] px-0.5 block">안내 · 설정</span>
                  <div className="bg-white rounded-[20px] border border-black/[0.04] shadow-[0_1px_6px_rgba(0,0,0,0.03)] divide-y divide-[#f4f5f4] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('rules');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <Info className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">탐험 수칙</span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('settings');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <Settings className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">탐험맵 설정</span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                {/* Group 1: 탐험 둘러보기 */}
                <div className="space-y-2">
                  <span className="text-[12px] font-bold text-[#202320] px-0.5 block">탐험 둘러보기</span>
                  <div className="bg-white rounded-[20px] border border-black/[0.04] shadow-[0_1px_6px_rgba(0,0,0,0.03)] divide-y divide-[#f4f5f4] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('favorites');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <Bookmark className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">즐겨찾기</span>
                      </div>
                      <span className="text-xs text-[#8c948a] flex items-center gap-1 tabular-nums">
                        {savedItemsCount > 0 ? `${savedItemsCount}개` : ''}
                        <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('liked_memos');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <Heart className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">좋아요한 메모</span>
                      </div>
                      {communityActive ? (
                        <span className="text-xs text-[#8c948a] flex items-center gap-1 tabular-nums">
                          {likedMemosCount > 0 ? `${likedMemosCount}개` : ''}
                          <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#f4fbdd] text-[#6d8911] border border-[#c4eb43]">
                            곧 열려요
                          </span>
                          <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('ranking');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <Trophy className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">탐험 랭킹</span>
                      </div>
                      {rankingActive ? (
                        <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                      ) : (
                        <span className="flex items-center gap-1.5">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#f4fbdd] text-[#6d8911] border border-[#c4eb43]">
                            곧 열려요
                          </span>
                          <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('manage_memos');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <FileText className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">내 메모 관리</span>
                      </div>
                      <span className="text-xs text-[#8c948a] flex items-center gap-1 tabular-nums">
                        {ownMemosCount > 0 ? `${ownMemosCount}개` : ''}
                        <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                      </span>
                    </button>
                  </div>
                </div>

                {/* Group 2: 소식 · 안내 */}
                <div className="space-y-2">
                  <span className="text-[12px] font-bold text-[#202320] px-0.5 block">소식 · 안내</span>
                  <div className="bg-white rounded-[20px] border border-black/[0.04] shadow-[0_1px_6px_rgba(0,0,0,0.03)] divide-y divide-[#f4f5f4] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('notifications');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <Bell className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">알림 내역</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {unreadNotificationsCount > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-[#ff5100] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                            {unreadNotificationsCount}
                          </span>
                        )}
                        <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('reports');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <Flag className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">신고 내역</span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                    </button>
                  </div>
                </div>

                {/* Group 3: 안내 · 설정 */}
                <div className="space-y-2 pb-4">
                  <span className="text-[12px] font-bold text-[#202320] px-0.5 block">안내 · 설정</span>
                  <div className="bg-white rounded-[20px] border border-black/[0.04] shadow-[0_1px_6px_rgba(0,0,0,0.03)] divide-y divide-[#f4f5f4] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('rules');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <Info className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">탐험 수칙</span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('settings');
                      }}
                      className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#fafbfa] cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <Settings className="w-4 h-4 text-[#202320]" />
                        <span className="text-[14px] font-semibold text-[#202320]">탐험맵 설정</span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#b5bab3]" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

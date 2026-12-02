import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  Specimen,
  UserStats,
  NaturalistPersona,
  UserAccount,
  CommunityMemo,
  ExplorerProfile,
  MapNotification,
  MemoReportReason,
  PublicSpecimenEntry,
} from '../types';
import {
  Camera,
  Crosshair,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  X,
  Search,
  User,
  Bookmark,
  Heart,
  PenSquare,
  Layers,
  AlertTriangle,
  Menu,
  Plus,
  Minus,
  RotateCcw,
  MapPin,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import L from 'leaflet';
import { NATURALIST_PERSONAS } from '../data/hotspots';
import {
  BIOBLITZ_HOTSPOTS,
  BioBlitzCenter,
  EXPLORER_PUBLIC_SPECIMENS,
  INITIAL_COMMUNITY_MEMOS,
  INITIAL_EXPLORER_PROFILES,
  INITIAL_MAP_NOTIFICATIONS,
  MAP_COMMUNITY_STORAGE_KEYS,
  detectProtectedSpecies,
  isSpecimenProtected,
} from '../data/communityMapData';
import { obfuscateCoordinates, getProtectedRegionLabel } from '../utils/imagePrivacy';
import {
  PlaceDetailModal,
  MapSearchPlacesModal,
  MemoDetailModal,
  WriteMemoModal,
  ExplorerProfileModal,
  FavoritesModal,
  LikedMemosModal,
  ManageMemosModal,
  NotificationsModal,
  ReportHistoryModal,
  ExplorerRulesModal,
  MapSettingsModal,
  ExplorerRankingModal,
  MapMenuDrawerModal,
  ClusterRecordsModal,
  ClusterAreaGroup,
  recordRecentViewedSpecies,
} from './MapCommunityModals';
import { getUnder14DesignFlags } from '../utils/levelPolicy';
import { getExplorerTitleInfo } from '../utils/explorerTitles';
import { getSpeciesTaxonomyCategoryLabel } from '../utils/speciesNameHelper';
import { computePhotoGrade, PhotoGrade } from '../utils/artScore';

interface FieldMapViewProps {
  specimens: Specimen[];
  userStats?: UserStats;
  userAccount?: UserAccount;
  onUpdatePersona?: (persona: NaturalistPersona) => void;
  onUpdateStats?: (patch: Partial<UserStats>) => void;
  onUpdateMapSettings?: (patch: NonNullable<UserStats['mapSettings']>) => void;
  onTogglePushDiscoveryAlerts?: () => void;
  onOpenAttendanceModal?: () => void;
  onSelectSpecimen: (specimen: Specimen) => void;
  onOpenLens?: () => void;
  onOpenExportCard?: (specimen?: Specimen, mode?: 'specimen' | 'summary') => void;
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  isProUser?: boolean;
  onOpenPaywall?: () => void;
  onOpenLoginModal?: () => void;
  onOpenMyPage?: () => void;
  openMapSettingsNonce?: number;
  onConsumeOpenMapSettings?: () => void;
  onShowToast?: (msg: string) => void;
}

type MapLayerType = 'eco' | 'satellite' | 'terrain';
type MapCategoryFilter =
  | 'all'
  | 'plants'
  | 'insects'
  | 'birds'
  | 'mammals'
  | 'herptiles'
  | 'fishes'
  | 'fungi';

const MAP_CATEGORY_FILTERS: {
  id: MapCategoryFilter;
  label: string;
  emoji: string;
  color: string;
}[] = [
  { id: 'all', label: '전체', emoji: '', color: '#202320' },
  { id: 'plants', label: '식물', emoji: '🌿', color: '#4d9a2a' },
  { id: 'insects', label: '곤충', emoji: '🐝', color: '#e0a800' },
  { id: 'birds', label: '조류', emoji: '🐦', color: '#5b8cc8' },
  { id: 'mammals', label: '포유류', emoji: '🐿️', color: '#b8682b' },
  { id: 'herptiles', label: '양서·파충류', emoji: '🦎', color: '#1b9e77' },
  { id: 'fishes', label: '어류', emoji: '🐟', color: '#2b5cc8' },
  { id: 'fungi', label: '균류', emoji: '🍄', color: '#8b4c39' },
];

const TILE_SERVERS: Record<MapLayerType, { url: string; maxZoom: number; label: string }> = {
  eco: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxZoom: 19,
    label: '일반',
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 18,
    label: '위성',
  },
  terrain: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 18,
    label: '지형',
  },
};

function matchesMapCategory(category: Specimen['category'] | undefined, filter: MapCategoryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'herptiles') return category === 'reptiles' || category === 'amphibians';
  return category === filter;
}

function getCategoryPinStyle(category: Specimen['category'] | undefined): { emoji: string; border: string } {
  switch (category) {
    case 'plants':
      return { emoji: '🌿', border: '#4d9a2a' };
    case 'insects':
      return { emoji: '🐝', border: '#e0a800' };
    case 'birds':
      return { emoji: '🐦', border: '#5b8cc8' };
    case 'mammals':
      return { emoji: '🐿️', border: '#b8682b' };
    case 'reptiles':
    case 'amphibians':
      return { emoji: '🦎', border: '#1b9e77' };
    case 'fishes':
      return { emoji: '🐟', border: '#2b5cc8' };
    case 'fungi':
      return { emoji: '🍄', border: '#8b4c39' };
    default:
      return { emoji: '🧭', border: '#6d8911' };
  }
}

function getHaversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function formatDistLabel(km: number): string {
  if (km < 1) return `${Math.max(50, Math.round(km * 1000))}m`;
  return `${km.toFixed(1)}km`;
}

function getScoreGradeBadge(score?: number): { grade: PhotoGrade; bg: string } {
  const val = typeof score === 'number' ? score : 88;
  const grade = computePhotoGrade(val);
  if (grade === 'S') return { grade, bg: 'bg-gradient-to-br from-[#52b8ff] to-[#2563eb] text-white' };
  if (grade === 'A') return { grade, bg: 'bg-gradient-to-br from-[#f6d365] to-[#d97706] text-white' };
  if (grade === 'B') return { grade, bg: 'bg-[#8c948a] text-white' };
  if (grade === 'C') return { grade, bg: 'bg-stone-600 text-white' };
  if (grade === 'D') return { grade, bg: 'bg-orange-600 text-white' };
  return { grade, bg: 'bg-red-700 text-white' };
}

function getSpecimenGpsCoord(sp: Specimen, index: number): { lat: number; lng: number; regionTag: string } {
  if (typeof sp.locationCoord?.lat === 'number' && typeof sp.locationCoord?.lng === 'number') {
    return {
      lat: sp.locationCoord.lat,
      lng: sp.locationCoord.lng,
      regionTag: sp.locationCoord.city || '지정 위치',
    };
  }

  const fullText = `${sp.locationCoord?.city || ''} ${sp.locationCoord?.name || ''} ${sp.observations?.[0]?.location || ''} ${sp.koreanName}`;
  let baseLat = 37.5445;
  let baseLng = 127.0374;
  let regionTag = '서울숲';

  if (fullText.includes('제주') || fullText.includes('토끼섬') || fullText.includes('곶자왈') || fullText.includes('문섬')) {
    baseLat = 33.2858;
    baseLng = 126.2753;
    regionTag = '제주';
  } else if (fullText.includes('남산') || fullText.includes('한남')) {
    baseLat = 37.5492;
    baseLng = 126.993;
    regionTag = '남산';
  } else if (fullText.includes('올림픽공원') || fullText.includes('몽촌') || fullText.includes('잠실')) {
    baseLat = 37.5209;
    baseLng = 127.1214;
    regionTag = '올림픽공원';
  } else if (fullText.includes('샛강') || fullText.includes('여의도')) {
    baseLat = 37.5186;
    baseLng = 126.9242;
    regionTag = '여의도';
  } else if (fullText.includes('북한산') || fullText.includes('우이령')) {
    baseLat = 37.6625;
    baseLng = 127.005;
    regionTag = '북한산';
  }

  const hash = (sp.id.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) + index * 19) % 100;
  const angle = (hash / 100) * 2 * Math.PI;
  const radius = 0.003 + ((hash % 11) / 11) * 0.007;

  return {
    lat: baseLat + Math.cos(angle) * radius,
    lng: baseLng + Math.sin(angle) * radius,
    regionTag,
  };
}

function readStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const REGION_ALIAS_GROUPS: Array<{ triggers: string[]; tokens: string[] }> = [
  {
    triggers: ['서울', '서울시', '서울특별시'],
    tokens: [
      '서울',
      '성동',
      '용산',
      '송파',
      '영등포',
      '강북',
      '남산',
      '여의도',
      '샛강',
      '올림픽',
      '몽촌',
      '북한산',
      '우이',
    ],
  },
  {
    triggers: ['제주', '제주도'],
    tokens: ['제주', '서귀포', '곶자왈', '한라산'],
  },
  {
    triggers: ['일본', '도쿄'],
    tokens: ['일본', '도쿄', '요요기', '시부야', 'tokyo'],
  },
  {
    triggers: ['영국', '런던'],
    tokens: ['영국', '런던', '큐 왕립', '리치먼드', 'london', 'kew'],
  },
  {
    triggers: ['프랑스', '파리', '알프스'],
    tokens: ['프랑스', '파리', '뱅센', '샤모니', '알프스', 'paris', 'alps'],
  },
  {
    triggers: ['미국', '뉴욕', '캘리포니아'],
    tokens: ['미국', '뉴욕', '맨해튼', '센트럴', '캘리포니아', '뮤어', '워싱턴', 'new york'],
  },
  {
    triggers: ['코스타리카', '몬테베르데'],
    tokens: ['코스타리카', '몬테베르데', '푼타레나스', 'costa rica'],
  },
  {
    triggers: ['호주', '시드니'],
    tokens: ['호주', '시드니', '뉴사우스웨일스', 'sydney'],
  },
  {
    triggers: ['케냐', '나이로비'],
    tokens: ['케냐', '나이로비', 'kenya'],
  },
  {
    triggers: ['전세계', '해외', '글로벌'],
    tokens: ['일본', '영국', '프랑스', '미국', '코스타리카', '호주', '케냐', '서울', '제주', '충북'],
  },
];

function matchesRegionOrText(text: string | undefined, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const target = (text || '').toLowerCase();
  if (!target) return false;
  if (target.includes(q)) return true;
  return REGION_ALIAS_GROUPS.some(
    (group) =>
      group.triggers.some((t) => q === t || q.includes(t)) &&
      group.tokens.some((tok) => target.includes(tok))
  );
}

function loadMergedCommunityMemos(): CommunityMemo[] {
  const stored = readStoredJson<CommunityMemo[]>(MAP_COMMUNITY_STORAGE_KEYS.MEMOS, []);
  if (!Array.isArray(stored) || stored.length === 0) {
    return INITIAL_COMMUNITY_MEMOS;
  }
  const seedById = new Map(INITIAL_COMMUNITY_MEMOS.map((m) => [m.id, m]));
  const merged = stored.map((memo) => {
    const seed = seedById.get(memo.id);
    if (!seed) return memo;
    const hasStaleRegion = !memo.regionLabel || memo.regionLabel.includes('권역');
    return {
      ...memo,
      regionLabel: hasStaleRegion ? seed.regionLabel : memo.regionLabel,
      placeName: memo.placeName || seed.placeName,
    };
  });
  const existingIds = new Set(merged.map((m) => m.id));
  const missingSeeds = INITIAL_COMMUNITY_MEMOS.filter((m) => !existingIds.has(m.id));
  return [...merged, ...missingSeeds];
}

export const FieldMapView: React.FC<FieldMapViewProps> = ({
  specimens,
  userStats,
  userAccount,
  onUpdateStats,
  onUpdateMapSettings,
  onTogglePushDiscoveryAlerts,
  onOpenAttendanceModal,
  onSelectSpecimen,
  onOpenLens,
  searchQuery = '',
  onSearchChange,
  onOpenLoginModal,
  onOpenMyPage,
  openMapSettingsNonce = 0,
  onConsumeOpenMapSettings,
  onShowToast,
}) => {
  const collectedSpecimens = useMemo(() => {
    return specimens.filter((s) => s.isCollected && !s.isPending);
  }, [specimens]);

  // Leaflet map references
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersGroupRef = useRef<L.LayerGroup | null>(null);
  const communityGroupRef = useRef<L.LayerGroup | null>(null);
  const publicGroupRef = useRef<L.LayerGroup | null>(null);
  const radarGroupRef = useRef<L.LayerGroup | null>(null);

  // Map UI states
  const [mapLayer, setMapLayer] = useState<MapLayerType>('eco');
  const [isLayerSheetOpen, setIsLayerSheetOpen] = useState(false);
  const [mapZoom, setMapZoom] = useState<number>(14);
  const [selectedMapCategory, setSelectedMapCategory] = useState<MapCategoryFilter>('all');
  const [radarCenter, setRadarCenter] = useState<BioBlitzCenter>(BIOBLITZ_HOTSPOTS[0]);
  const [viewportCenter, setViewportCenter] = useState<{ lat: number; lng: number }>({
    lat: BIOBLITZ_HOTSPOTS[0].lat,
    lng: BIOBLITZ_HOTSPOTS[0].lng,
  });
  const [isLocatingUser, setIsLocatingUser] = useState(false);
  const [locationPermissionDenied, setLocationPermissionDenied] = useState(false);
  const [localSearchQuery, setLocalSearchQuery] = useState(searchQuery);

  // Selected Map Pin Inspector States (H-02)
  const [selectedPinSpecimen, setSelectedPinSpecimen] = useState<Specimen | null>(null);
  const [selectedPinMemo, setSelectedPinMemo] = useState<CommunityMemo | null>(null);
  const [selectedPinPublicEntry, setSelectedPinPublicEntry] = useState<PublicSpecimenEntry | null>(null);

  // Bottom Drawer State ('collapsed': peek bar, 'expanded': full list)
  const [sheetMode, setSheetMode] = useState<'collapsed' | 'expanded'>('collapsed');
  const [sheetSortMode, setSheetSortMode] = useState<'distance' | 'latest'>('distance');
  const previousSheetModeRef = useRef<'collapsed' | 'expanded'>('collapsed');
  const sheetDragStartYRef = useRef<number | null>(null);
  const [showMySpecimenPins, setShowMySpecimenPins] = useState(true);
  const [showOtherExplorerPins, setShowOtherExplorerPins] = useState(true);
  const [showCommunityMemos, setShowCommunityMemos] = useState(true);

  // Community Modals States
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const [activePlaceDetail, setActivePlaceDetail] = useState<BioBlitzCenter | null>(null);
  const [activeClusterArea, setActiveClusterArea] = useState<ClusterAreaGroup | null>(null);
  const [clusterAnchorPoint, setClusterAnchorPoint] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [activeMemoDetailId, setActiveMemoDetailId] = useState<string | null>(null);
  const [isWriteMemoOpen, setIsWriteMemoOpen] = useState(false);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [activeProfileInitialTab, setActiveProfileInitialTab] = useState<
    'memos' | 'encyclopedia' | 'badges'
  >('memos');
  const [activeModal, setActiveModal] = useState<
    | 'none'
    | 'menu'
    | 'favorites'
    | 'liked_memos'
    | 'ranking'
    | 'manage_memos'
    | 'notifications'
    | 'reports'
    | 'rules'
    | 'settings'
  >('none');
  const [favoritesInitialTab, setFavoritesInitialTab] = useState<'memo' | 'place'>('memo');

  const { under14, showCommunity } = getUnder14DesignFlags(userAccount);

  // Community Persistent States
  const [communityMemos, setCommunityMemos] = useState<CommunityMemo[]>(loadMergedCommunityMemos);
  const [bookmarkedMemoIds, setBookmarkedMemoIds] = useState<string[]>(() =>
    readStoredJson(MAP_COMMUNITY_STORAGE_KEYS.BOOKMARKS, ['memo-comm-1'])
  );
  const [bookmarkedPlaceIds, setBookmarkedPlaceIds] = useState<string[]>(() =>
    readStoredJson(MAP_COMMUNITY_STORAGE_KEYS.BOOKMARKED_PLACES, ['seoul-forest'])
  );
  const [blockedUserIds, setBlockedUserIds] = useState<string[]>(() =>
    readStoredJson(MAP_COMMUNITY_STORAGE_KEYS.BLOCKED_USERS, [])
  );
  const [followedUserIds, setFollowedUserIds] = useState<string[]>(() =>
    readStoredJson(MAP_COMMUNITY_STORAGE_KEYS.FOLLOWED_USERS, ['explorer-sol'])
  );
  const [hideProtectedLocations, setHideProtectedLocations] = useState<boolean>(() =>
    userStats?.mapSettings?.hideExactLocation ??
    readStoredJson(MAP_COMMUNITY_STORAGE_KEYS.HIDE_PROTECTED, true)
  );
  const [notifications, setNotifications] = useState<MapNotification[]>(() =>
    readStoredJson(MAP_COMMUNITY_STORAGE_KEYS.NOTIFICATIONS, INITIAL_MAP_NOTIFICATIONS)
  );

  // Open 탐험맵 설정 when bridged from global 설정
  useEffect(() => {
    if (openMapSettingsNonce > 0) {
      setActiveModal('settings');
      onConsumeOpenMapSettings?.();
    }
  }, [openMapSettingsNonce, onConsumeOpenMapSettings]);

  // Check geolocation permission on mount (for 03 location permission banner)
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((res) => {
          setLocationPermissionDenied(res.state === 'denied');
          res.onchange = () => setLocationPermissionDenied(res.state === 'denied');
        })
        .catch(() => {});
    }
  }, []);

  // Sync persistent state
  useEffect(() => {
    try {
      localStorage.setItem(MAP_COMMUNITY_STORAGE_KEYS.MEMOS, JSON.stringify(communityMemos));
      window.dispatchEvent(new CustomEvent('moalog:check-badges'));
    } catch {}
  }, [communityMemos]);

  // Keep own community memos aligned when linked specimen location/species changes
  useEffect(() => {
    setCommunityMemos((prev) => {
      let anyChanged = false;
      const next = prev.map((m) => {
        if (m.authorId !== 'me' || !m.specimenId) return m;
        const sp = specimens.find((s) => s.id === m.specimenId);
        if (!sp) return m;
        const targetPlace = sp.locationCoord?.name || m.placeName;
        const isProtected = m.isProtectedSpecies || isSpecimenProtected(sp);
        const safeRegionLabel = isProtected
          ? getProtectedRegionLabel(targetPlace, sp.locationCoord?.city, sp.locationCoord?.district)
          : targetPlace;
        const hasCoord = typeof sp.locationCoord?.lat === 'number' && typeof sp.locationCoord?.lng === 'number';
        const movedFar =
          hasCoord &&
          getHaversineDistanceKm(m.lat, m.lng, sp.locationCoord!.lat!, sp.locationCoord!.lng!) > 0.35;
        const metaChanged =
          m.placeName !== targetPlace ||
          m.regionLabel !== safeRegionLabel ||
          m.speciesKoreanName !== sp.koreanName ||
          m.speciesScientificName !== sp.scientificName ||
          m.isProtectedSpecies !== isProtected;
        if (!movedFar && !metaChanged) return m;

        anyChanged = true;
        let nextLat = m.lat;
        let nextLng = m.lng;
        if (movedFar || m.placeName !== targetPlace || (!m.isProtectedSpecies && isProtected)) {
          if (hasCoord) {
            const masked = obfuscateCoordinates(sp.locationCoord!.lat!, sp.locationCoord!.lng!, isProtected);
            nextLat = masked.lat;
            nextLng = masked.lng;
          } else if (isProtected) {
            const masked = obfuscateCoordinates(m.lat, m.lng, true);
            nextLat = masked.lat;
            nextLng = masked.lng;
          }
        }
        return {
          ...m,
          speciesKoreanName: sp.koreanName,
          speciesScientificName: sp.scientificName,
          category: sp.category || m.category,
          placeName: targetPlace,
          regionLabel: safeRegionLabel,
          lat: nextLat,
          lng: nextLng,
          isProtectedSpecies: isProtected,
        };
      });
      return anyChanged ? next : prev;
    });
  }, [specimens]);

  useEffect(() => {
    try {
      localStorage.setItem(MAP_COMMUNITY_STORAGE_KEYS.BOOKMARKS, JSON.stringify(bookmarkedMemoIds));
    } catch {}
  }, [bookmarkedMemoIds]);

  useEffect(() => {
    try {
      localStorage.setItem(MAP_COMMUNITY_STORAGE_KEYS.BOOKMARKED_PLACES, JSON.stringify(bookmarkedPlaceIds));
    } catch {}
  }, [bookmarkedPlaceIds]);

  useEffect(() => {
    try {
      localStorage.setItem(MAP_COMMUNITY_STORAGE_KEYS.BLOCKED_USERS, JSON.stringify(blockedUserIds));
    } catch {}
  }, [blockedUserIds]);

  useEffect(() => {
    try {
      localStorage.setItem(MAP_COMMUNITY_STORAGE_KEYS.FOLLOWED_USERS, JSON.stringify(followedUserIds));
    } catch {}
  }, [followedUserIds]);

  useEffect(() => {
    if (typeof userStats?.mapSettings?.hideExactLocation === 'boolean') {
      setHideProtectedLocations(userStats.mapSettings.hideExactLocation);
    }
  }, [userStats?.mapSettings?.hideExactLocation]);

  useEffect(() => {
    try {
      localStorage.setItem(MAP_COMMUNITY_STORAGE_KEYS.HIDE_PROTECTED, JSON.stringify(hideProtectedLocations));
    } catch {}
  }, [hideProtectedLocations]);

  useEffect(() => {
    try {
      localStorage.setItem(MAP_COMMUNITY_STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(notifications));
    } catch {}
  }, [notifications]);

  const effectiveQuery = onSearchChange ? searchQuery : localSearchQuery;
  const handleQueryChange = (q: string) => {
    setLocalSearchQuery(q);
    onSearchChange?.(q);
  };

  // Persona & Real Title
  const activePersonaKey = userStats?.persona || 'general';
  const currentPersona = NATURALIST_PERSONAS[activePersonaKey] || NATURALIST_PERSONAS.general;
  const titleInfo = useMemo(
    () => getExplorerTitleInfo(specimens, userStats, userAccount),
    [specimens, userStats, userAccount]
  );

  // Unblocked & filtered Community Memos
  const visibleMemos = useMemo(() => {
    if (!showCommunityMemos) return [];
    const q = effectiveQuery.trim();
    return communityMemos
      .filter((m) => !blockedUserIds.includes(m.authorId))
      .filter((m) => m.visibility !== 'private' || m.authorId === 'me')
      .filter((m) => matchesMapCategory(m.category, selectedMapCategory))
      .filter((m) => {
        if (!q) return true;
        return matchesRegionOrText(
          `${m.speciesKoreanName} ${m.speciesScientificName} ${m.placeName} ${m.regionLabel} ${m.memoText} ${m.authorName}`,
          q
        );
      })
      .map((m) => ({
        ...m,
        comments: m.comments.filter((c) => !blockedUserIds.includes(c.authorId)),
      }));
  }, [communityMemos, blockedUserIds, showCommunityMemos, selectedMapCategory, effectiveQuery]);

  const allUnblockedMemos = useMemo(
    () =>
      communityMemos
        .filter((m) => !blockedUserIds.includes(m.authorId))
        .filter((m) => m.visibility !== 'private' || m.authorId === 'me'),
    [communityMemos, blockedUserIds]
  );

  const activeMemoDetail = useMemo(
    () => allUnblockedMemos.find((m) => m.id === activeMemoDetailId) || null,
    [allUnblockedMemos, activeMemoDetailId]
  );

  useEffect(() => {
    if (!activeMemoDetail) return;
    recordRecentViewedSpecies({
      id: activeMemoDetail.id,
      kind: 'memo',
      name: activeMemoDetail.speciesKoreanName,
      scientificName: activeMemoDetail.speciesScientificName,
      subtitle: `${activeMemoDetail.isProtectedSpecies ? activeMemoDetail.regionLabel : activeMemoDetail.placeName} · ${activeMemoDetail.authorName}`,
      photoUrl: activeMemoDetail.photoUrl,
    });
  }, [activeMemoDetail]);

  useEffect(() => {
    if (!selectedPinSpecimen) return;
    const thumb =
      selectedPinSpecimen.originalImage ||
      selectedPinSpecimen.stickerImage ||
      selectedPinSpecimen.observations?.[0]?.photoUrl ||
      '';
    const protectedSp = isSpecimenProtected(selectedPinSpecimen);
    const safeSubLoc = protectedSp
      ? getProtectedRegionLabel(
          selectedPinSpecimen.locationCoord?.name,
          selectedPinSpecimen.locationCoord?.city,
          selectedPinSpecimen.locationCoord?.district
        )
      : selectedPinSpecimen.locationCoord?.name || selectedPinSpecimen.habitatType;
    recordRecentViewedSpecies({
      id: selectedPinSpecimen.id,
      kind: 'specimen',
      name: selectedPinSpecimen.koreanName,
      scientificName: selectedPinSpecimen.scientificName,
      subtitle: `${safeSubLoc} · 내 도감`,
      photoUrl: thumb,
    });
  }, [selectedPinSpecimen]);

  // Own explorer profile
  const ownProfile: ExplorerProfile = useMemo(
    () => ({
      id: 'me',
      name: userAccount?.isLoggedIn ? userAccount.name : '둘러보기 탐험가',
      handle: userAccount?.isLoggedIn ? `@${(userAccount.email || 'explorer').split('@')[0]}` : '@guest_explorer',
      titleBadge: titleInfo.activeTitle || currentPersona.title || '생태 탐험가',
      bio: under14
        ? '만 14세 미만 안전 보호 모드가 적용된 탐험가입니다. 도감 기록과 뱃지를 안전하게 모아보세요.'
        : userAccount?.isLoggedIn
        ? '내 주변 자연을 기록하고 보호종 서식지를 함께 지키는 탐험가입니다.'
        : '현재 로그아웃(둘러보기) 상태입니다. 로그인하면 나만의 탐사 기록을 공유할 수 있어요.',
      avatarColor: '#fdf6dc',
      avatarEmoji: under14 ? '🌱' : '🧭',
      memoCount: communityMemos.filter((m) => m.authorId === 'me').length,
      followersCount: 0,
      speciesCount: collectedSpecimens.length,
      favoriteRegion: radarCenter.name,
      joinedAt: '2026년',
    }),
    [userAccount, under14, titleInfo.activeTitle, currentPersona, communityMemos, collectedSpecimens.length, radarCenter.name]
  );

  const activeProfile: ExplorerProfile | null = useMemo(() => {
    if (!activeProfileId) return null;
    if (activeProfileId === 'me') return ownProfile;
    return INITIAL_EXPLORER_PROFILES[activeProfileId] || null;
  }, [activeProfileId, ownProfile]);

  const openExplorerProfile = (
    explorerId: string,
    tab: 'memos' | 'encyclopedia' | 'badges' = 'memos'
  ) => {
    setActiveProfileInitialTab(explorerId === 'me' && tab === 'encyclopedia' ? 'memos' : tab);
    setActiveProfileId(explorerId);
  };

  const resolvePublicEntryRegionCenter = (entry: PublicSpecimenEntry): BioBlitzCenter => {
    const matchingMemo = allUnblockedMemos.find(
      (m) => m.authorId === entry.authorId && m.speciesKoreanName === entry.speciesKoreanName
    );
    if (matchingMemo) {
      return {
        id: `public-entry-loc-${entry.id}`,
        name: entry.regionLabel || matchingMemo.regionLabel,
        description: `${entry.authorName}님의 ${entry.speciesKoreanName} 관찰 권역`,
        lat: matchingMemo.lat,
        lng: matchingMemo.lng,
        habitatType: entry.habitatType || '자연 관찰 권역',
      };
    }

    const hint = `${entry.regionLabel} ${INITIAL_EXPLORER_PROFILES[entry.authorId]?.favoriteRegion || ''}`;
    if (hint.includes('성동구') || hint.includes('서울숲')) return BIOBLITZ_HOTSPOTS[0];
    if (hint.includes('용산구') || hint.includes('남산')) return BIOBLITZ_HOTSPOTS[1];
    if (hint.includes('송파구') || hint.includes('올림픽') || hint.includes('몽촌')) {
      return BIOBLITZ_HOTSPOTS[2];
    }
    if (hint.includes('영등포구') || hint.includes('여의도') || hint.includes('샛강')) {
      return BIOBLITZ_HOTSPOTS[3];
    }
    if (hint.includes('강북구') || hint.includes('북한산')) return BIOBLITZ_HOTSPOTS[4];
    if (hint.includes('제주') || hint.includes('서귀포') || hint.includes('곶자왈')) {
      return BIOBLITZ_HOTSPOTS[5];
    }
    return radarCenter;
  };

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  // Specimen GPS points (protected species always obfuscated to ~2km zone)
  const specimenGpsPoints = useMemo(() => {
    return collectedSpecimens.map((sp, idx) => {
      const rawCoord = getSpecimenGpsCoord(sp, idx);
      const isProtected = isSpecimenProtected(sp);
      const maskedCoord = isProtected
        ? obfuscateCoordinates(rawCoord.lat, rawCoord.lng, true)
        : null;
      const lat = maskedCoord ? maskedCoord.lat : rawCoord.lat;
      const lng = maskedCoord ? maskedCoord.lng : rawCoord.lng;
      const regionTag = isProtected
        ? getProtectedRegionLabel(
            sp.locationCoord?.name,
            sp.locationCoord?.city,
            sp.locationCoord?.district
          )
        : rawCoord.regionTag;
      const distFromRadar = getHaversineDistanceKm(radarCenter.lat, radarCenter.lng, lat, lng);
      return {
        specimen: sp,
        lat,
        lng,
        regionTag,
        isProtected,
        distanceKm: distFromRadar,
        isInsideRadar: distFromRadar <= 1.0,
      };
    });
  }, [collectedSpecimens, radarCenter]);

  const filteredPoints = useMemo(() => {
    const q = effectiveQuery.trim();
    return specimenGpsPoints
      .filter((pt) => matchesMapCategory(pt.specimen.category, selectedMapCategory))
      .filter((pt) => {
        if (!q) return true;
        const sp = pt.specimen;
        return matchesRegionOrText(
          `${sp.koreanName || ''} ${sp.scientificName || ''} ${pt.regionTag || ''} ${sp.locationCoord?.city || ''} ${sp.locationCoord?.district || ''} ${sp.locationCoord?.name || ''}`,
          q
        );
      });
  }, [specimenGpsPoints, selectedMapCategory, effectiveQuery]);

  // Other explorers' encyclopedia GPS points (protected species always obfuscated to ~2km zone)
  const publicSpecimenGpsPoints = useMemo(() => {
    return EXPLORER_PUBLIC_SPECIMENS
      .filter((entry) => !blockedUserIds.includes(entry.authorId))
      .map((entry, idx) => {
        const baseCenter = resolvePublicEntryRegionCenter(entry);
        const hash =
          entry.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) + idx * 29;
        const angle = ((hash % 360) * Math.PI) / 180;
        const radius = 0.0018 + ((hash % 9) / 9) * 0.0024;
        const rawLat = baseCenter.lat + Math.cos(angle) * radius;
        const rawLng = baseCenter.lng + Math.sin(angle) * radius;
        const masked = entry.isProtectedSpecies
          ? obfuscateCoordinates(rawLat, rawLng, true)
          : null;
        const lat = masked ? masked.lat : rawLat;
        const lng = masked ? masked.lng : rawLng;
        const distanceKm = getHaversineDistanceKm(radarCenter.lat, radarCenter.lng, lat, lng);
        return {
          entry,
          lat,
          lng,
          distanceKm,
        };
      });
  }, [blockedUserIds, allUnblockedMemos, radarCenter]);

  const filteredPublicPoints = useMemo(() => {
    if (!showOtherExplorerPins) return [];
    const q = effectiveQuery.trim();
    return publicSpecimenGpsPoints
      .filter((pt) => matchesMapCategory(pt.entry.category, selectedMapCategory))
      .filter((pt) => {
        if (!q) return true;
        const e = pt.entry;
        return matchesRegionOrText(
          `${e.speciesKoreanName} ${e.speciesScientificName} ${e.regionLabel} ${e.habitatType} ${e.fieldNote} ${e.authorName} ${e.traitChips.join(' ')}`,
          q
        );
      });
  }, [publicSpecimenGpsPoints, showOtherExplorerPins, selectedMapCategory, effectiveQuery]);

  const matchingHotspotsForQuery = useMemo(() => {
    const q = effectiveQuery.trim();
    if (!q) return [];
    return BIOBLITZ_HOTSPOTS.filter((h) =>
      matchesRegionOrText(`${h.name} ${h.description} ${h.habitatType}`, q)
    );
  }, [effectiveQuery]);

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [radarCenter.lat, radarCenter.lng],
      zoom: 14,
      minZoom: 2,
      worldCopyJump: true,
      zoomControl: false,
      attributionControl: false,
    });

    const tileServer = TILE_SERVERS[mapLayer];
    const tileLayer = L.tileLayer(tileServer.url, {
      maxZoom: tileServer.maxZoom,
    }).addTo(map);

    const radarGroup = L.layerGroup().addTo(map);
    const communityGroup = L.layerGroup().addTo(map);
    const publicGroup = L.layerGroup().addTo(map);
    const markersGroup = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;
    tileLayerRef.current = tileLayer;
    radarGroupRef.current = radarGroup;
    communityGroupRef.current = communityGroup;
    publicGroupRef.current = publicGroup;
    markersGroupRef.current = markersGroup;

    map.on('zoomend', () => {
      setMapZoom(map.getZoom());
    });

    map.on('moveend', () => {
      const center = map.getCenter();
      setViewportCenter({ lat: center.lat, lng: center.lng });
    });

    map.on('click', () => {
      setSelectedPinSpecimen(null);
      setSelectedPinMemo(null);
      setSelectedPinPublicEntry(null);
      setActiveClusterArea(null);
    });

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && mapContainerRef.current
        ? new ResizeObserver(() => {
            map.invalidateSize({ pan: false });
          })
        : null;
    if (resizeObserver && mapContainerRef.current) {
      resizeObserver.observe(mapContainerRef.current);
    }

    return () => {
      resizeObserver?.disconnect();
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Keep cluster popover anchored above its map pin while panning/zooming
  useEffect(() => {
    const map = mapInstanceRef.current;
    const container = mapContainerRef.current;
    if (!map || !container || !activeClusterArea) {
      setClusterAnchorPoint(null);
      return;
    }

    const syncAnchor = () => {
      if (map.getZoom() >= 14) {
        setActiveClusterArea(null);
        return;
      }
      const pt = map.latLngToContainerPoint([
        activeClusterArea.centerLat,
        activeClusterArea.centerLng,
      ]);
      setClusterAnchorPoint({
        x: pt.x,
        y: pt.y,
        width: container.clientWidth,
        height: container.clientHeight,
      });
    };

    syncAnchor();
    map.on('move', syncAnchor);
    map.on('zoom', syncAnchor);
    return () => {
      map.off('move', syncAnchor);
      map.off('zoom', syncAnchor);
    };
  }, [activeClusterArea]);

  // Update Tile Layer
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    if (tileLayerRef.current) {
      mapInstanceRef.current.removeLayer(tileLayerRef.current);
    }
    const tileServer = TILE_SERVERS[mapLayer];
    const newTileLayer = L.tileLayer(tileServer.url, {
      maxZoom: tileServer.maxZoom,
    });
    newTileLayer.addTo(mapInstanceRef.current);
    tileLayerRef.current = newTileLayer;
  }, [mapLayer]);

  // Render Center Blue GPS Dot & Soft Ring
  useEffect(() => {
    if (!mapInstanceRef.current || !radarGroupRef.current) return;
    const radarGroup = radarGroupRef.current;
    radarGroup.clearLayers();

    const outerCircle = L.circle([radarCenter.lat, radarCenter.lng], {
      radius: 1000,
      color: '#6d8911',
      weight: 1.5,
      dashArray: '4, 4',
      fillColor: '#c4eb43',
      fillOpacity: 0.06,
    });
    radarGroup.addLayer(outerCircle);

    const radarCenterIcon = L.divIcon({
      html: `
        <div class="relative flex items-center justify-center">
          <div class="w-4 h-4 rounded-full bg-[#3b82f6] border-[2.5px] border-white shadow-md z-10"></div>
        </div>
      `,
      className: 'custom-radar-center-icon',
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });

    const centerMarker = L.marker([radarCenter.lat, radarCenter.lng], {
      icon: radarCenterIcon,
    });
    radarGroup.addLayer(centerMarker);
  }, [radarCenter]);

  // Render Community Memo Pins + Zoom-out Clusters (07 / H-01 / 04)
  useEffect(() => {
    if (!mapInstanceRef.current || !communityGroupRef.current) return;
    const communityGroup = communityGroupRef.current;
    communityGroup.clearLayers();

    if (mapZoom < 14) {
      const gridSizeDeg =
        mapZoom <= 3
          ? 8
          : mapZoom <= 5
          ? 3
          : mapZoom <= 8
          ? 0.8
          : mapZoom <= 11
          ? 0.1
          : mapZoom <= 12
          ? 0.025
          : 0.012;
      const clusterBuckets = new Map<
        string,
        {
          latSum: number;
          lngSum: number;
          count: number;
          memos: CommunityMemo[];
          specimens: Specimen[];
          publicEntries: PublicSpecimenEntry[];
        }
      >();

      visibleMemos.forEach((memo) => {
        const key = `${Math.round(memo.lat / gridSizeDeg)}_${Math.round(memo.lng / gridSizeDeg)}`;
        const existing = clusterBuckets.get(key);
        if (existing) {
          existing.latSum += memo.lat;
          existing.lngSum += memo.lng;
          existing.count += 1;
          existing.memos.push(memo);
        } else {
          clusterBuckets.set(key, {
            latSum: memo.lat,
            lngSum: memo.lng,
            count: 1,
            memos: [memo],
            specimens: [],
            publicEntries: [],
          });
        }
      });

      if (showMySpecimenPins) {
        filteredPoints.forEach((pt) => {
          const key = `${Math.round(pt.lat / gridSizeDeg)}_${Math.round(pt.lng / gridSizeDeg)}`;
          const existing = clusterBuckets.get(key);
          if (existing) {
            existing.latSum += pt.lat;
            existing.lngSum += pt.lng;
            existing.count += 1;
            existing.specimens.push(pt.specimen);
          } else {
            clusterBuckets.set(key, {
              latSum: pt.lat,
              lngSum: pt.lng,
              count: 1,
              memos: [],
              specimens: [pt.specimen],
              publicEntries: [],
            });
          }
        });
      }

      filteredPublicPoints.forEach((pt) => {
        const key = `${Math.round(pt.lat / gridSizeDeg)}_${Math.round(pt.lng / gridSizeDeg)}`;
        const existing = clusterBuckets.get(key);
        if (existing) {
          existing.latSum += pt.lat;
          existing.lngSum += pt.lng;
          existing.count += 1;
          existing.publicEntries.push(pt.entry);
        } else {
          clusterBuckets.set(key, {
            latSum: pt.lat,
            lngSum: pt.lng,
            count: 1,
            memos: [],
            specimens: [],
            publicEntries: [pt.entry],
          });
        }
      });

      clusterBuckets.forEach((bucket, bucketKey) => {
        const centerLat = bucket.latSum / bucket.count;
        const centerLng = bucket.lngSum / bucket.count;

        const clusterIcon = L.divIcon({
          html: `
            <div class="w-10 h-10 rounded-full bg-[#202320] text-white border-2 border-white shadow-lg flex items-center justify-center text-[13px] font-bold cursor-pointer hover:scale-110 transition-transform tabular-nums">
              ${bucket.count}
            </div>
          `,
          className: 'custom-cluster-pin',
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        });

        const marker = L.marker([centerLat, centerLng], { icon: clusterIcon });
        marker.on('click', () => {
          const clusterId = `cluster-${bucketKey}`;
          setSelectedPinSpecimen(null);
          setSelectedPinMemo(null);
          setSelectedPinPublicEntry(null);

          const map = mapInstanceRef.current;
          const container = mapContainerRef.current;
          if (map && container) {
            const pt = map.latLngToContainerPoint([centerLat, centerLng]);
            if (pt.y < 270) {
              map.panBy([0, -(270 - pt.y)], { animate: true });
            }
            setClusterAnchorPoint({
              x: pt.x,
              y: pt.y,
              width: container.clientWidth,
              height: container.clientHeight,
            });
          }

          setActiveClusterArea({
            id: clusterId,
            centerLat,
            centerLng,
            memos: bucket.memos,
            specimens: bucket.specimens,
            publicEntries: bucket.publicEntries,
          });
        });
        communityGroup.addLayer(marker);
      });
      return;
    }

    visibleMemos.forEach((memo) => {
      const isSelected = selectedPinMemo?.id === memo.id;

      // Protected species ALWAYS hide exact locations with a ~1.5km protection zone
      if (memo.isProtectedSpecies) {
        const protectionZone = L.circle([memo.lat, memo.lng], {
          radius: 1500,
          color: '#6d8911',
          weight: 1.5,
          dashArray: '5, 5',
          fillColor: '#c4eb43',
          fillOpacity: isSelected ? 0.22 : 0.12,
        });
        protectionZone.on('click', () => {
          setSelectedPinSpecimen(null);
          setSelectedPinPublicEntry(null);
          setSelectedPinMemo(memo);
          mapInstanceRef.current?.flyTo([memo.lat, memo.lng], 14, { duration: 0.6 });
        });
        communityGroup.addLayer(protectionZone);

        const zoneBadgeIcon = L.divIcon({
          html: `
            <div class="-translate-x-1/2 -translate-y-1/2 inline-flex px-2.5 py-1 rounded-full bg-[#202320] text-white text-[10px] font-bold shadow-md border border-[#c4eb43] items-center gap-1 whitespace-nowrap cursor-pointer ${
              isSelected ? 'ring-4 ring-[#c4eb43] scale-110' : ''
            }">
              <span>🛡️</span>
              <span>${memo.speciesKoreanName} · 위치 보호</span>
            </div>
          `,
          className: 'custom-protected-zone-badge',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const badgeMarker = L.marker([memo.lat, memo.lng], { icon: zoneBadgeIcon });
        badgeMarker.on('click', () => {
          setSelectedPinSpecimen(null);
          setSelectedPinPublicEntry(null);
          setSelectedPinMemo(memo);
          mapInstanceRef.current?.flyTo([memo.lat, memo.lng], 14, { duration: 0.6 });
        });
        communityGroup.addLayer(badgeMarker);
        return;
      }

      const pinStyle = getCategoryPinStyle(memo.category);
      const iconHtml = `
        <div class="relative flex flex-col items-center cursor-pointer transition-transform duration-200 ${
          isSelected ? 'scale-120 z-50' : 'hover:scale-110 z-20'
        }">
          <div style="border-color: ${isSelected ? '#202320' : pinStyle.border};" class="w-10 h-10 rounded-full shadow-md flex items-center justify-center bg-white border-2">
            <span class="text-[18px] leading-none">${pinStyle.emoji}</span>
          </div>
          <div style="border-top-color: ${isSelected ? '#202320' : pinStyle.border};" class="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[6px] -mt-[1px]"></div>
        </div>
      `;

      const customIcon = L.divIcon({
        html: iconHtml,
        className: 'custom-community-memo-pin',
        iconSize: [40, 46],
        iconAnchor: [20, 46],
      });

      const marker = L.marker([memo.lat, memo.lng], { icon: customIcon });
      marker.on('click', () => {
        setSelectedPinSpecimen(null);
        setSelectedPinPublicEntry(null);
        setSelectedPinMemo(memo);
        mapInstanceRef.current?.flyTo([memo.lat, memo.lng], Math.max(15, mapZoom), { duration: 0.6 });
      });
      communityGroup.addLayer(marker);
    });
  }, [
    visibleMemos,
    filteredPoints,
    filteredPublicPoints,
    showMySpecimenPins,
    selectedPinMemo,
    hideProtectedLocations,
    mapZoom,
  ]);

  // Render Other Explorer Public Encyclopedia Pins on Map
  useEffect(() => {
    if (!mapInstanceRef.current || !publicGroupRef.current) return;
    const publicGroup = publicGroupRef.current;
    publicGroup.clearLayers();

    if (!showOtherExplorerPins || mapZoom < 14 || filteredPublicPoints.length === 0) return;

    filteredPublicPoints.forEach((pt) => {
      const entry = pt.entry;
      const isSelected = selectedPinPublicEntry?.id === entry.id;
      const pinStyle = getCategoryPinStyle(entry.category);

      if (entry.isProtectedSpecies) {
        const protectionZone = L.circle([pt.lat, pt.lng], {
          radius: 1500,
          color: '#6d8911',
          weight: 1.5,
          dashArray: '5, 5',
          fillColor: '#c4eb43',
          fillOpacity: isSelected ? 0.22 : 0.1,
        });
        protectionZone.on('click', () => {
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(null);
          setSelectedPinPublicEntry(entry);
          mapInstanceRef.current?.flyTo([pt.lat, pt.lng], 14, { duration: 0.6 });
        });
        publicGroup.addLayer(protectionZone);

        const zoneBadgeIcon = L.divIcon({
          html: `
            <div class="-translate-x-1/2 -translate-y-1/2 inline-flex px-2.5 py-1 rounded-full bg-[#3f5306] text-white text-[10px] font-bold shadow-md border border-[#c4eb43] items-center gap-1 whitespace-nowrap cursor-pointer ${
              isSelected ? 'ring-4 ring-[#c4eb43] scale-110' : ''
            }">
              <span>🛡️</span>
              <span>${entry.speciesKoreanName} · ${entry.authorName}</span>
            </div>
          `,
          className: 'custom-protected-public-badge',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const marker = L.marker([pt.lat, pt.lng], { icon: zoneBadgeIcon });
        marker.on('click', () => {
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(null);
          setSelectedPinPublicEntry(entry);
          mapInstanceRef.current?.flyTo([pt.lat, pt.lng], 14, { duration: 0.6 });
        });
        publicGroup.addLayer(marker);
        return;
      }

      const borderCol = isSelected ? '#202320' : '#6d8911';
      const iconHtml = `
        <div class="relative flex flex-col items-center cursor-pointer transition-transform duration-200 ${
          isSelected ? 'scale-120 z-50' : 'hover:scale-110 z-15'
        }">
          <div style="border-color: ${borderCol};" class="w-10 h-10 rounded-full shadow-md flex items-center justify-center bg-[#f4fbdd] border-2 relative">
            <span class="text-[17px] leading-none">${pinStyle.emoji}</span>
            <span class="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#202320] text-white text-[9px] flex items-center justify-center border border-white shadow-2xs">${entry.authorEmoji}</span>
          </div>
          <div style="border-top-color: ${borderCol};" class="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[6px] -mt-[1px]"></div>
        </div>
      `;

      const customIcon = L.divIcon({
        html: iconHtml,
        className: 'custom-public-specimen-pin',
        iconSize: [40, 46],
        iconAnchor: [20, 46],
      });

      const marker = L.marker([pt.lat, pt.lng], { icon: customIcon });
      marker.on('click', () => {
        setSelectedPinMemo(null);
        setSelectedPinSpecimen(null);
        setSelectedPinPublicEntry(entry);
        mapInstanceRef.current?.flyTo([pt.lat, pt.lng], Math.max(15, mapZoom), { duration: 0.6 });
      });

      publicGroup.addLayer(marker);
    });
  }, [filteredPublicPoints, selectedPinPublicEntry, mapZoom, showOtherExplorerPins]);

  // Render My Specimen Pins on Map
  useEffect(() => {
    if (!mapInstanceRef.current || !markersGroupRef.current) return;
    const markersGroup = markersGroupRef.current;
    markersGroup.clearLayers();

    if (!showMySpecimenPins || mapZoom < 14 || filteredPoints.length === 0) return;

    filteredPoints.forEach((pt) => {
      const sp = pt.specimen;
      const isSelected = selectedPinSpecimen?.id === sp.id;
      const pinStyle = getCategoryPinStyle(sp.category);

      if (pt.isProtected) {
        const protectionZone = L.circle([pt.lat, pt.lng], {
          radius: 1500,
          color: '#6d8911',
          weight: 1.5,
          dashArray: '5, 5',
          fillColor: '#c4eb43',
          fillOpacity: isSelected ? 0.22 : 0.1,
        });
        protectionZone.on('click', () => {
          setSelectedPinMemo(null);
          setSelectedPinPublicEntry(null);
          setSelectedPinSpecimen(sp);
          mapInstanceRef.current?.flyTo([pt.lat, pt.lng], 14, { duration: 0.6 });
        });
        markersGroup.addLayer(protectionZone);

        const zoneBadgeIcon = L.divIcon({
          html: `
            <div class="-translate-x-1/2 -translate-y-1/2 inline-flex px-2.5 py-1 rounded-full bg-[#202320] text-white text-[10px] font-bold shadow-md border border-[#c4eb43] items-center gap-1 whitespace-nowrap cursor-pointer ${
              isSelected ? 'ring-4 ring-[#c4eb43] scale-110' : ''
            }">
              <span>🛡️</span>
              <span>${sp.koreanName} · 위치 보호</span>
            </div>
          `,
          className: 'custom-protected-specimen-badge',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const marker = L.marker([pt.lat, pt.lng], { icon: zoneBadgeIcon });
        marker.on('click', () => {
          setSelectedPinMemo(null);
          setSelectedPinPublicEntry(null);
          setSelectedPinSpecimen(sp);
          mapInstanceRef.current?.flyTo([pt.lat, pt.lng], 14, { duration: 0.6 });
        });
        markersGroup.addLayer(marker);
        return;
      }

      const iconHtml = `
        <div class="relative flex flex-col items-center cursor-pointer transition-transform duration-200 ${
          isSelected ? 'scale-120 z-50' : 'hover:scale-110 z-10'
        }">
          <div style="border-color: ${isSelected ? '#202320' : pinStyle.border};" class="w-10 h-10 rounded-full shadow-md flex items-center justify-center bg-white border-2">
            <span class="text-[18px] leading-none">${pinStyle.emoji}</span>
          </div>
          <div style="border-top-color: ${isSelected ? '#202320' : pinStyle.border};" class="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[6px] -mt-[1px]"></div>
        </div>
      `;

      const customIcon = L.divIcon({
        html: iconHtml,
        className: 'custom-specimen-pin',
        iconSize: [40, 46],
        iconAnchor: [20, 46],
      });

      const marker = L.marker([pt.lat, pt.lng], { icon: customIcon });
      marker.on('click', () => {
        setSelectedPinMemo(null);
        setSelectedPinPublicEntry(null);
        setSelectedPinSpecimen(sp);
        mapInstanceRef.current?.flyTo([pt.lat, pt.lng], Math.max(15, mapZoom), { duration: 0.6 });
      });

      markersGroup.addLayer(marker);
    });
  }, [filteredPoints, selectedPinSpecimen, mapZoom, showMySpecimenPins]);

  const handleSelectHotspot = (hotspot: BioBlitzCenter) => {
    setRadarCenter(hotspot);
    setViewportCenter({ lat: hotspot.lat, lng: hotspot.lng });
    if (mapInstanceRef.current) {
      mapInstanceRef.current.flyTo([hotspot.lat, hotspot.lng], Math.max(14, mapZoom), { duration: 0.9 });
    }
  };

  const handleApplySearchToMap = (rawQuery: string) => {
    const q = rawQuery.trim();
    handleQueryChange(q);
    setSelectedPinMemo(null);
    setSelectedPinSpecimen(null);
    setSelectedPinPublicEntry(null);
    setActiveClusterArea(null);
    if (!q) {
      setSheetMode('collapsed');
      return;
    }

    const matchedHotspots = BIOBLITZ_HOTSPOTS.filter((h) =>
      matchesRegionOrText(`${h.name} ${h.description} ${h.habitatType}`, q)
    );
    const matchedMemos = showCommunityMemos
      ? allUnblockedMemos
          .filter((m) => matchesMapCategory(m.category, selectedMapCategory))
          .filter((m) =>
            matchesRegionOrText(
              `${m.speciesKoreanName} ${m.speciesScientificName} ${m.placeName} ${m.regionLabel} ${m.memoText} ${m.authorName}`,
              q
            )
          )
      : [];
    const matchedSpecimens = showMySpecimenPins
      ? specimenGpsPoints
          .filter((pt) => matchesMapCategory(pt.specimen.category, selectedMapCategory))
          .filter((pt) => {
            const sp = pt.specimen;
            return matchesRegionOrText(
              `${sp.koreanName || ''} ${sp.scientificName || ''} ${pt.regionTag || ''} ${sp.locationCoord?.city || ''} ${sp.locationCoord?.district || ''} ${sp.locationCoord?.name || ''}`,
              q
            );
          })
      : [];
    const matchedPublic = showOtherExplorerPins
      ? publicSpecimenGpsPoints
          .filter((pt) => matchesMapCategory(pt.entry.category, selectedMapCategory))
          .filter((pt) => {
            const e = pt.entry;
            return matchesRegionOrText(
              `${e.speciesKoreanName} ${e.speciesScientificName} ${e.regionLabel} ${e.habitatType} ${e.fieldNote} ${e.authorName} ${e.traitChips.join(' ')}`,
              q
            );
          })
      : [];

    const coords: [number, number][] = [
      ...matchedHotspots.map((h): [number, number] => [h.lat, h.lng]),
      ...matchedMemos.map((m): [number, number] => [m.lat, m.lng]),
      ...matchedSpecimens.map((pt): [number, number] => [pt.lat, pt.lng]),
      ...matchedPublic.map((pt): [number, number] => [pt.lat, pt.lng]),
    ];

    if (coords.length > 0 && mapInstanceRef.current) {
      const bounds = L.latLngBounds(coords);
      const center = bounds.getCenter();
      const primaryHotspot = matchedHotspots[0] || {
        id: `search-${q}`,
        name: q,
        description: `${q} 검색 결과`,
        lat: center.lat,
        lng: center.lng,
        habitatType: '검색 권역',
      };
      setRadarCenter(primaryHotspot);
      setViewportCenter({ lat: center.lat, lng: center.lng });
      const isTightCluster =
        coords.length === 1 ||
        (Math.abs(bounds.getNorth() - bounds.getSouth()) < 0.01 &&
          Math.abs(bounds.getEast() - bounds.getWest()) < 0.01);
      if (isTightCluster) {
        mapInstanceRef.current.flyTo([center.lat, center.lng], 14, { duration: 0.75 });
      } else {
        mapInstanceRef.current.fitBounds(bounds, { padding: [56, 56], maxZoom: 13, animate: true });
      }
    }
    setSheetMode('expanded');
  };

  const handleSearchCurrentViewport = () => {
    const map = mapInstanceRef.current;
    const center = map ? map.getCenter() : viewportCenter;
    let closestHotspot: BioBlitzCenter | null = null;
    let minKm = Infinity;
    BIOBLITZ_HOTSPOTS.forEach((h) => {
      const d = getHaversineDistanceKm(center.lat, center.lng, h.lat, h.lng);
      if (d < minKm) {
        minKm = d;
        closestHotspot = h;
      }
    });
    const nextCenter: BioBlitzCenter =
      closestHotspot && minKm <= 1.2
        ? closestHotspot
        : {
            id: 'map-viewport-center',
            name: '현재 지도 중심',
            description: `${center.lat.toFixed(4)}°, ${center.lng.toFixed(4)}°`,
            lat: center.lat,
            lng: center.lng,
            habitatType: '지도 탐색 구역',
          };
    setRadarCenter(nextCenter);
    setViewportCenter({ lat: nextCenter.lat, lng: nextCenter.lng });
    if (nextCenter.id !== 'map-viewport-center' && map) {
      map.panTo([nextCenter.lat, nextCenter.lng], { animate: true });
    }
    onShowToast?.(`${nextCenter.name} 기준으로 주변 기록을 다시 불러왔어요.`);
  };

  const handleLocateUser = () => {
    if (!navigator.geolocation) {
      setLocationPermissionDenied(true);
      onShowToast?.('이 브라우저에서는 위치 정보를 사용할 수 없어요.');
      return;
    }
    setIsLocatingUser(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocatingUser(false);
        setLocationPermissionDenied(false);
        const userLoc: BioBlitzCenter = {
          id: 'user-current-gps',
          name: '내 현재 위치',
          description: `${pos.coords.latitude.toFixed(4)}°, ${pos.coords.longitude.toFixed(4)}°`,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          habitatType: '실시간 탐사 위치',
        };
        setRadarCenter(userLoc);
        setViewportCenter({ lat: userLoc.lat, lng: userLoc.lng });
        if (mapInstanceRef.current) {
          mapInstanceRef.current.flyTo([userLoc.lat, userLoc.lng], 15, { duration: 1.0 });
        }
      },
      () => {
        setIsLocatingUser(false);
        setLocationPermissionDenied(true);
        handleSelectHotspot(BIOBLITZ_HOTSPOTS[0]);
      },
      { timeout: 7000, enableHighAccuracy: true }
    );
  };

  // Community Actions
  const handleToggleLike = (memoId: string) => {
    setCommunityMemos((prev) =>
      prev.map((m) =>
        m.id === memoId
          ? {
              ...m,
              likedByMe: !m.likedByMe,
              likesCount: m.likedByMe ? Math.max(0, m.likesCount - 1) : m.likesCount + 1,
            }
          : m
      )
    );
    if (selectedPinMemo?.id === memoId) {
      setSelectedPinMemo((prev) =>
        prev
          ? {
              ...prev,
              likedByMe: !prev.likedByMe,
              likesCount: prev.likedByMe ? Math.max(0, prev.likesCount - 1) : prev.likesCount + 1,
            }
          : null
      );
    }
  };

  const handleToggleBookmarkMemo = (memoId: string) => {
    const exists = bookmarkedMemoIds.includes(memoId);
    setBookmarkedMemoIds((prev) =>
      prev.includes(memoId) ? prev.filter((id) => id !== memoId) : [memoId, ...prev]
    );
    onShowToast?.(exists ? '메모 즐겨찾기를 해제했어요.' : '탐사 메모를 즐겨찾기에 저장했어요.');
  };

  const handleToggleBookmarkPlace = (placeId: string) => {
    const exists = bookmarkedPlaceIds.includes(placeId);
    setBookmarkedPlaceIds((prev) =>
      prev.includes(placeId) ? prev.filter((id) => id !== placeId) : [placeId, ...prev]
    );
    onShowToast?.(exists ? '장소 즐겨찾기를 해제했어요.' : '장소를 즐겨찾기에 추가했어요.');
  };

  const handleAddComment = (memoId: string, content: string) => {
    const newComment = {
      id: `cmt-${Date.now()}`,
      memoId,
      authorId: 'me',
      authorName: userAccount?.name || '나',
      authorEmoji: '🧭',
      content,
      createdAt: '방금 전',
    };
    setCommunityMemos((prev) =>
      prev.map((m) => (m.id === memoId ? { ...m, comments: [...m.comments, newComment] } : m))
    );
    onShowToast?.('댓글을 등록했어요.');
  };

  const handleAddMemo = (newMemo: CommunityMemo) => {
    setCommunityMemos((prev) => [newMemo, ...prev]);
    setSelectedPinMemo(newMemo);
    mapInstanceRef.current?.flyTo([newMemo.lat, newMemo.lng], 15, { duration: 0.8 });
    onShowToast?.('안전하게 EXIF를 제거하고 탐사 메모를 지도에 공유했어요.');
  };

  const handleDeleteOwnMemo = (memoId: string) => {
    setCommunityMemos((prev) => prev.filter((m) => m.id !== memoId));
    if (selectedPinMemo?.id === memoId) setSelectedPinMemo(null);
    onShowToast?.('작성한 탐사 메모를 삭제했어요.');
  };

  const handleReportMemo = (_memoId: string, reason: MemoReportReason) => {
    onShowToast?.(`"${reason}" 사유로 신고가 접수되었어요. 검토 후 안전하게 처리됩니다.`);
  };

  const handleBlockUser = (authorId: string, authorName: string) => {
    if (authorId === 'me') return;
    setBlockedUserIds((prev) => (prev.includes(authorId) ? prev : [...prev, authorId]));
    if (selectedPinMemo?.authorId === authorId) setSelectedPinMemo(null);
    onShowToast?.(`${authorName}님을 차단했어요. 해당 탐험가의 기록은 더 이상 표시되지 않습니다.`);
  };

  const handleUnblockUser = (authorId: string) => {
    setBlockedUserIds((prev) => prev.filter((id) => id !== authorId));
    onShowToast?.('차단을 해제했어요.');
  };

  const handleToggleFollow = (profileId: string) => {
    setFollowedUserIds((prev) =>
      prev.includes(profileId) ? prev.filter((id) => id !== profileId) : [...prev, profileId]
    );
  };

  const handleOpenSpecimenBySpecies = (speciesName: string, specimenId?: string) => {
    const matched = collectedSpecimens.find(
      (s) => (specimenId && s.id === specimenId) || s.koreanName === speciesName
    );
    if (matched) {
      setActiveMemoDetailId(null);
      onSelectSpecimen(matched);
    }
  };

  const handleOpenMemoFromPublicEntry = (entry: PublicSpecimenEntry) => {
    const existing = communityMemos.find(
      (m) => m.authorId === entry.authorId && m.speciesKoreanName === entry.speciesKoreanName
    );
    if (existing) {
      setSelectedPinPublicEntry(null);
      setActiveMemoDetailId(existing.id);
      return;
    }

    const pt = publicSpecimenGpsPoints.find((p) => p.entry.id === entry.id);
    const center = resolvePublicEntryRegionCenter(entry);
    const createdMemo: CommunityMemo = {
      id: `memo-pub-${entry.id}`,
      authorId: entry.authorId,
      authorName: entry.authorName,
      authorTitle: entry.authorTitle,
      authorEmoji: entry.authorEmoji,
      speciesKoreanName: entry.speciesKoreanName,
      speciesScientificName: entry.speciesScientificName,
      category: entry.category,
      photoUrl: entry.photoUrl,
      memoText: entry.fieldNote,
      placeName: entry.isProtectedSpecies ? entry.regionLabel : entry.habitatType || entry.regionLabel,
      regionLabel: entry.regionLabel,
      lat: pt ? pt.lat : center.lat,
      lng: pt ? pt.lng : center.lng,
      isProtectedSpecies: Boolean(entry.isProtectedSpecies),
      exifStripped: true,
      visibility: 'public',
      createdAt: entry.observedDate,
      likesCount: 0,
      likedByMe: false,
      comments: [],
    };
    setCommunityMemos((prev) =>
      prev.some((m) => m.id === createdMemo.id) ? prev : [createdMemo, ...prev]
    );
    setSelectedPinPublicEntry(null);
    setActiveMemoDetailId(createdMemo.id);
  };

  const getSpecimenGradeForMemo = (memo: CommunityMemo) => {
    const matched = specimens.find(
      (s) => (memo.specimenId && s.id === memo.specimenId) || s.koreanName === memo.speciesKoreanName
    );
    return getScoreGradeBadge(matched?.observations?.[0]?.photoScore);
  };

  const sortedMemos = useMemo(() => {
    const withDist = visibleMemos.map((memo) => ({
      memo,
      distanceKm: getHaversineDistanceKm(radarCenter.lat, radarCenter.lng, memo.lat, memo.lng),
    }));
    if (sheetSortMode === 'distance') {
      withDist.sort((a, b) => a.distanceKm - b.distanceKm);
    }
    return withDist;
  }, [visibleMemos, radarCenter, sheetSortMode]);

  const sortedPoints = useMemo(() => {
    if (!showMySpecimenPins) return [];
    const list = [...filteredPoints];
    if (sheetSortMode === 'distance') {
      list.sort((a, b) => a.distanceKm - b.distanceKm);
    } else {
      list.sort((a, b) => {
        const da = a.specimen.observations?.[0]?.date || '';
        const db = b.specimen.observations?.[0]?.date || '';
        return db.localeCompare(da);
      });
    }
    return list;
  }, [filteredPoints, showMySpecimenPins, sheetSortMode]);

  const sortedPublicPoints = useMemo(() => {
    if (!showOtherExplorerPins) return [];
    const list = [...filteredPublicPoints];
    if (sheetSortMode === 'distance') {
      list.sort((a, b) => a.distanceKm - b.distanceKm);
    } else {
      list.sort((a, b) => b.entry.observedDate.localeCompare(a.entry.observedDate));
    }
    return list;
  }, [filteredPublicPoints, showOtherExplorerPins, sheetSortMode]);

  type PinDeckItem =
    | { kind: 'memo'; key: string; memo: CommunityMemo; lat: number; lng: number }
    | { kind: 'specimen'; key: string; specimen: Specimen; lat: number; lng: number }
    | { kind: 'public_specimen'; key: string; entry: PublicSpecimenEntry; lat: number; lng: number };

  const pinDeck: PinDeckItem[] = useMemo(() => {
    const items: PinDeckItem[] = [];
    sortedMemos.forEach(({ memo }) => {
      items.push({ kind: 'memo', key: `memo-${memo.id}`, memo, lat: memo.lat, lng: memo.lng });
    });
    sortedPublicPoints.forEach((pt) => {
      items.push({
        kind: 'public_specimen',
        key: `pub-${pt.entry.id}`,
        entry: pt.entry,
        lat: pt.lat,
        lng: pt.lng,
      });
    });
    sortedPoints.forEach((pt) => {
      items.push({
        kind: 'specimen',
        key: `sp-${pt.specimen.id}`,
        specimen: pt.specimen,
        lat: pt.lat,
        lng: pt.lng,
      });
    });
    return items;
  }, [sortedMemos, sortedPublicPoints, sortedPoints]);

  const activePinDeckIndex = useMemo(() => {
    if (selectedPinMemo) {
      return pinDeck.findIndex((item) => item.kind === 'memo' && item.memo.id === selectedPinMemo.id);
    }
    if (selectedPinPublicEntry) {
      return pinDeck.findIndex(
        (item) => item.kind === 'public_specimen' && item.entry.id === selectedPinPublicEntry.id
      );
    }
    if (selectedPinSpecimen) {
      return pinDeck.findIndex(
        (item) => item.kind === 'specimen' && item.specimen.id === selectedPinSpecimen.id
      );
    }
    return -1;
  }, [pinDeck, selectedPinMemo, selectedPinPublicEntry, selectedPinSpecimen]);

  const handleStepPin = (delta: number) => {
    if (pinDeck.length <= 1 || activePinDeckIndex < 0) return;
    const nextIdx = (activePinDeckIndex + delta + pinDeck.length) % pinDeck.length;
    const nextItem = pinDeck[nextIdx];
    if (nextItem.kind === 'memo') {
      setSelectedPinSpecimen(null);
      setSelectedPinPublicEntry(null);
      setSelectedPinMemo(nextItem.memo);
    } else if (nextItem.kind === 'public_specimen') {
      setSelectedPinMemo(null);
      setSelectedPinSpecimen(null);
      setSelectedPinPublicEntry(nextItem.entry);
    } else {
      setSelectedPinMemo(null);
      setSelectedPinPublicEntry(null);
      setSelectedPinSpecimen(nextItem.specimen);
    }
    mapInstanceRef.current?.flyTo([nextItem.lat, nextItem.lng], Math.max(14, mapZoom), {
      duration: 0.55,
    });
  };

  const handleSelectPinFromDrawer = (
    target:
      | { kind: 'memo'; memo: CommunityMemo }
      | { kind: 'specimen'; specimen: Specimen; lat: number; lng: number }
      | { kind: 'public_specimen'; entry: PublicSpecimenEntry; lat: number; lng: number }
  ) => {
    previousSheetModeRef.current = sheetMode;
    if (target.kind === 'memo') {
      setSelectedPinSpecimen(null);
      setSelectedPinPublicEntry(null);
      setSelectedPinMemo(target.memo);
      mapInstanceRef.current?.flyTo([target.memo.lat, target.memo.lng], Math.max(15, mapZoom), {
        duration: 0.6,
      });
    } else if (target.kind === 'public_specimen') {
      setSelectedPinMemo(null);
      setSelectedPinSpecimen(null);
      setSelectedPinPublicEntry(target.entry);
      mapInstanceRef.current?.flyTo([target.lat, target.lng], Math.max(15, mapZoom), {
        duration: 0.6,
      });
    } else {
      setSelectedPinMemo(null);
      setSelectedPinPublicEntry(null);
      setSelectedPinSpecimen(target.specimen);
      mapInstanceRef.current?.flyTo([target.lat, target.lng], Math.max(15, mapZoom), {
        duration: 0.6,
      });
    }
  };

  const handleClosePinPreview = () => {
    setSelectedPinMemo(null);
    setSelectedPinSpecimen(null);
    setSelectedPinPublicEntry(null);
    setSheetMode(previousSheetModeRef.current);
  };

  const handleResetMapFilters = () => {
    setSelectedMapCategory('all');
    setShowMySpecimenPins(true);
    setShowOtherExplorerPins(true);
    setShowCommunityMemos(true);
    handleQueryChange('');
  };

  const selectedCategoryObj = MAP_CATEGORY_FILTERS.find((c) => c.id === selectedMapCategory) || MAP_CATEGORY_FILTERS[0];
  const isClusterMode = mapZoom < 14;
  const totalVisibleRecordsCount = sortedMemos.length + sortedPublicPoints.length + sortedPoints.length;
  const nearbyRecordsCount =
    sortedMemos.filter((item) => item.distanceKm <= 2.0).length +
    sortedPublicPoints.filter((pt) => pt.distanceKm <= 2.0).length +
    sortedPoints.filter((pt) => pt.distanceKm <= 2.0).length;
  const mapMovedDistKm = getHaversineDistanceKm(
    radarCenter.lat,
    radarCenter.lng,
    viewportCenter.lat,
    viewportCenter.lng
  );
  const showSearchHereButton =
    mapMovedDistKm > 0.45 &&
    !isLayerSheetOpen &&
    !isSearchModalOpen &&
    activeModal === 'none' &&
    !activeClusterArea &&
    !selectedPinMemo &&
    !selectedPinSpecimen &&
    !selectedPinPublicEntry;
  const hasActiveLayerCustomization =
    mapLayer !== 'eco' || !showMySpecimenPins || !showOtherExplorerPins || !showCommunityMemos;
  const hasActiveFilter = selectedMapCategory !== 'all' || effectiveQuery.trim().length > 0;

  const handleSheetDragStart = (clientY: number) => {
    sheetDragStartYRef.current = clientY;
  };

  const handleSheetDragEnd = (clientY: number) => {
    if (sheetDragStartYRef.current === null) return;
    const deltaY = clientY - sheetDragStartYRef.current;
    sheetDragStartYRef.current = null;
    if (Math.abs(deltaY) < 28) return;
    setSheetMode(deltaY < 0 ? 'expanded' : 'collapsed');
  };

  return (
    <div className="relative w-full h-[calc(100dvh-76px)] bg-[#f4f5f4] overflow-hidden flex flex-col select-none">
      {/* Real Map Canvas */}
      <div ref={mapContainerRef} className="absolute inset-0 w-full h-full z-0" />

      {/* ========================================================
          TOP FLOATING BAR (Airy Overlay over Full-Bleed Map)
          ======================================================== */}
      <div className="absolute top-0 left-0 right-0 z-20 pointer-events-none bg-gradient-to-b from-black/15 via-black/5 to-transparent">
        <div className="pt-3 pb-1 px-3 space-y-2">
          {/* Row 1: Floating Search Pill (with inline clear) + Avatar + Menu with unread count */}
          <div className="flex items-center gap-2 pointer-events-auto">
            <div className="flex-1 min-w-0 h-11 rounded-full bg-white/95 backdrop-blur-md text-[#626961] border border-[#e6e9e5] shadow-md flex items-center overflow-hidden">
              <button
                type="button"
                onClick={() => setIsSearchModalOpen(true)}
                className="flex-1 min-w-0 h-full pl-3.5 pr-2 text-[13px] font-medium flex items-center gap-2 cursor-pointer text-left"
              >
                <Search className="w-4 h-4 text-[#202320] shrink-0" />
                <span className={`truncate ${effectiveQuery ? 'text-[#202320] font-semibold' : 'text-[#626961]'}`}>
                  {effectiveQuery ? effectiveQuery : '장소나 생물 이름으로 찾아보기'}
                </span>
              </button>
              {effectiveQuery.trim() && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleQueryChange('');
                  }}
                  aria-label="검색어 지우기"
                  className="w-9 h-9 mr-1 rounded-full flex items-center justify-center text-[#626961] hover:text-[#202320] hover:bg-[#f4f5f4] shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* 내 프로필 */}
            <button
              type="button"
              onClick={() => openExplorerProfile('me', 'memos')}
              className="relative w-11 h-11 rounded-full bg-[#fdf6dc] hover:ring-2 hover:ring-[#c4eb43] border border-[#e6e9e5] shadow-md flex items-center justify-center shrink-0 cursor-pointer text-[14px] font-bold text-[#202320] active:scale-95 transition-all overflow-hidden"
              aria-label="내 탐험 프로필"
              title="내 프로필"
            >
              {userAccount?.isLoggedIn && userAccount.name ? (
                userAccount.name.slice(0, 1)
              ) : (
                <User className="w-5 h-5 text-[#202320]" />
              )}
            </button>

            {/* 햄버거 메뉴 (☰) with solid unread count */}
            <button
              type="button"
              onClick={() => setActiveModal('menu')}
              className="relative w-11 h-11 rounded-full bg-white/95 backdrop-blur-md hover:bg-[#f4f5f4] border border-[#e6e9e5] shadow-md flex items-center justify-center shrink-0 cursor-pointer text-[#202320] active:scale-95 transition-all"
              aria-label="탐험 메뉴"
              title="탐험 메뉴"
            >
              <Menu className="w-5 h-5 text-[#202320]" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#ff5100] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs border border-white">
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </span>
              )}
            </button>
          </div>

          {/* Row 2: Horizontal Category Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5 pointer-events-auto">
            {MAP_CATEGORY_FILTERS.map((cat) => {
              const isActive = selectedMapCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setSelectedMapCategory(cat.id);
                    setSelectedPinMemo(null);
                    setSelectedPinSpecimen(null);
                    setSelectedPinPublicEntry(null);
                    setSheetMode(cat.id === 'all' ? 'collapsed' : 'expanded');
                  }}
                  className={`h-9 px-3.5 rounded-full text-[13px] font-bold flex items-center gap-1.5 shrink-0 border shadow-sm transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#202320] text-white border-[#202320]'
                      : 'bg-white/95 backdrop-blur-md text-[#202320] border-[#e6e9e5] hover:bg-white'
                  }`}
                >
                  {cat.emoji && <span>{cat.emoji}</span>}
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 03 Location Permission Off Floating Banner */}
        {locationPermissionDenied && (
          <div className="mx-3 mt-1 rounded-2xl bg-white/95 backdrop-blur-md border border-[#e6e9e5] shadow-md px-3.5 py-2.5 flex items-center justify-between pointer-events-auto">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#202320]">
              <AlertTriangle className="w-4 h-4 text-[#202320] fill-[#202320]/10 shrink-0" />
              <span>위치 권한이 꺼져 있어요</span>
            </div>
            <button
              type="button"
              onClick={() => setActiveModal('settings')}
              className="text-[13px] font-bold text-[#202320] hover:underline shrink-0 cursor-pointer"
            >
              설정 열기
            </button>
          </div>
        )}

        {/* Row 3: Centered "현 지도에서 다시 탐색" + Right Floating Controls (non-overlapping) */}
        <div className="relative px-3 mt-2 flex items-start justify-center pointer-events-none">
          <AnimatePresence>
            {showSearchHereButton && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.16 }}
                className="pointer-events-auto"
              >
                <button
                  type="button"
                  onClick={handleSearchCurrentViewport}
                  className="h-10 px-4 rounded-full bg-[#202320] hover:bg-black text-white text-[12px] font-bold shadow-lg flex items-center gap-1.5 cursor-pointer active:scale-95 transition-transform whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>현 지도에서 다시 탐색</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Right Floating Controls (Layers, GPS Locate) */}
          <div className="absolute right-3 top-0 flex flex-col gap-2 pointer-events-auto">
            <button
              type="button"
              onClick={() => setIsLayerSheetOpen(true)}
              className={`relative w-11 h-11 rounded-full bg-white/95 backdrop-blur-md shadow-md flex items-center justify-center text-[#202320] hover:bg-[#f4f5f4] cursor-pointer ${
                hasActiveLayerCustomization
                  ? 'border-2 border-[#202320]'
                  : 'border border-[#e6e9e5]'
              }`}
              title="지도 레이어"
              aria-label="지도 레이어"
            >
              <Layers className="w-5 h-5" />
              {hasActiveLayerCustomization && (
                <span className="absolute -bottom-1 px-1.5 py-[1px] rounded-full bg-[#202320] text-white text-[9px] font-bold leading-tight">
                  {mapLayer !== 'eco' ? TILE_SERVERS[mapLayer].label : '필터'}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleLocateUser}
              disabled={isLocatingUser}
              className={`w-11 h-11 rounded-full bg-white/95 backdrop-blur-md shadow-md flex items-center justify-center hover:bg-[#f4f5f4] cursor-pointer ${
                radarCenter.id === 'user-current-gps'
                  ? 'border-2 border-[#6d8911] text-[#6d8911]'
                  : 'border border-[#e6e9e5] text-[#202320]'
              }`}
              title="내 위치"
              aria-label="내 위치"
            >
              <Crosshair className={`w-5 h-5 ${isLocatingUser ? 'animate-spin text-[#6d8911]' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom-Left Thumb-Zone Zoom +/- Control */}
      {!selectedPinMemo && !selectedPinSpecimen && !selectedPinPublicEntry && !activeClusterArea && sheetMode !== 'expanded' && (
        <div className="absolute left-3 bottom-[98px] z-20 w-11 rounded-2xl bg-white/95 backdrop-blur-md border border-[#e6e9e5] shadow-md overflow-hidden flex flex-col divide-y divide-[#efefef] transition-all">
          <button
            type="button"
            onClick={() => mapInstanceRef.current?.zoomIn()}
            disabled={mapZoom >= TILE_SERVERS[mapLayer].maxZoom}
            className="w-11 h-10 flex items-center justify-center text-[#202320] hover:bg-[#f4f5f4] disabled:opacity-35 cursor-pointer"
            title="지도 확대"
            aria-label="지도 확대"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => mapInstanceRef.current?.zoomOut()}
            disabled={mapZoom <= 5}
            className="w-11 h-10 flex items-center justify-center text-[#202320] hover:bg-[#f4f5f4] disabled:opacity-35 cursor-pointer"
            title="지도 축소"
            aria-label="지도 축소"
          >
            <Minus className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Write Memo Floating Black Circular FAB */}
      {showCommunity && !selectedPinMemo && !selectedPinSpecimen && !selectedPinPublicEntry && !activeClusterArea && sheetMode !== 'expanded' && (
        <button
          type="button"
          onClick={() => {
            setIsWriteMemoOpen(true);
          }}
          className="absolute right-3 bottom-[98px] z-20 w-13 h-13 rounded-full bg-[#202320] hover:bg-black text-white shadow-xl flex items-center justify-center cursor-pointer active:scale-95 transition-all"
          title="메모 쓰기"
          aria-label="메모 쓰기"
        >
          <PenSquare className="w-5 h-5 text-white" />
        </button>
      )}

      {/* ========================================================
          H-02 FLOATING PIN PREVIEW CARD (Community Memo Pin)
          ======================================================== */}
      <AnimatePresence>
        {selectedPinMemo && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
            className="absolute bottom-4 left-3 right-3 sm:left-auto sm:right-4 sm:w-[392px] z-30 p-4 rounded-[24px] bg-white border border-[#e6e9e5] shadow-xl"
          >
            {(() => {
              const gradeInfo = getSpecimenGradeForMemo(selectedPinMemo);
              const distLabel = formatDistLabel(
                getHaversineDistanceKm(radarCenter.lat, radarCenter.lng, selectedPinMemo.lat, selectedPinMemo.lng)
              );
              const isMemoBookmarked = bookmarkedMemoIds.includes(selectedPinMemo.id);

              return (
                <>
                  <div className="flex items-start gap-3.5">
                    <div className="w-[78px] h-[78px] rounded-[16px] bg-[#f4f5f4] overflow-hidden shrink-0 border border-[#e6e9e5]">
                      {selectedPinMemo.photoUrl ? (
                        <img
                          src={selectedPinMemo.photoUrl}
                          alt={selectedPinMemo.speciesKoreanName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Camera className="w-6 h-6 text-[#8c948a]" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h4 className="text-[17px] font-bold text-[#202320] leading-snug">
                              {selectedPinMemo.speciesKoreanName}
                            </h4>
                            <span
                              className={`inline-flex items-center justify-center w-5 h-5 rounded-md text-[10px] font-extrabold shrink-0 ${gradeInfo.bg}`}
                            >
                              {gradeInfo.grade}
                            </span>
                          </div>
                          <div className="text-[12px] text-[#626961] mt-0.5 flex items-center gap-1 flex-wrap">
                            <span>{getSpeciesTaxonomyCategoryLabel(selectedPinMemo.category)}</span>
                            <span>·</span>
                            {selectedPinMemo.authorId !== 'me' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openExplorerProfile(selectedPinMemo.authorId, 'encyclopedia')
                                }
                                className="font-semibold text-[#202320] hover:text-[#6d8911] underline decoration-[#d2d7d1] underline-offset-2 cursor-pointer"
                              >
                                {selectedPinMemo.authorName}
                              </button>
                            ) : (
                              <span>{selectedPinMemo.authorName}</span>
                            )}
                            <span>·</span>
                            <span className="truncate">
                              {selectedPinMemo.isProtectedSpecies
                                ? `🛡️ 위치 보호 · ${selectedPinMemo.regionLabel}`
                                : `${selectedPinMemo.placeName} · ${distLabel}`}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={handleClosePinPreview}
                          aria-label="미리보기 닫기"
                          className="w-10 h-10 -mt-1.5 -mr-1.5 rounded-full text-[#8c948a] hover:text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <p className="text-[13px] text-[#202320] line-clamp-2 mt-1.5 leading-relaxed">
                        {selectedPinMemo.memoText}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3.5 pt-3 border-t border-[#f0f1f0] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 text-[13px] font-medium text-[#626961]">
                      {showCommunity && (
                        <button
                          type="button"
                          onClick={() => handleToggleLike(selectedPinMemo.id)}
                          className={`min-h-[36px] flex items-center gap-1 cursor-pointer ${
                            selectedPinMemo.likedByMe ? 'text-[#ff5100] font-bold' : 'hover:text-[#202320]'
                          }`}
                        >
                          <Heart className={`w-4 h-4 ${selectedPinMemo.likedByMe ? 'fill-current' : ''}`} />
                          <span className="tabular-nums">{selectedPinMemo.likesCount}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleBookmarkMemo(selectedPinMemo.id)}
                        aria-label={isMemoBookmarked ? '저장됨' : '저장'}
                        className={`min-h-[36px] flex items-center gap-1 cursor-pointer ${
                          isMemoBookmarked ? 'text-[#6d8911] font-bold' : 'hover:text-[#202320]'
                        }`}
                      >
                        <Bookmark className={`w-4 h-4 ${isMemoBookmarked ? 'fill-current' : ''}`} />
                        {selectedPinMemo.authorId === 'me' && (
                          <span>{isMemoBookmarked ? '저장됨' : '저장'}</span>
                        )}
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                      {pinDeck.length > 1 && activePinDeckIndex >= 0 && (
                        <div className="flex items-center bg-[#f4f5f4] rounded-xl h-10 px-0.5">
                          <button
                            type="button"
                            onClick={() => handleStepPin(-1)}
                            aria-label="이전 기록"
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#202320] hover:bg-white cursor-pointer"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <span className="text-[11px] font-semibold text-[#626961] px-1 tabular-nums">
                            {activePinDeckIndex + 1}/{pinDeck.length}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleStepPin(1)}
                            aria-label="다음 기록"
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#202320] hover:bg-white cursor-pointer"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setActiveMemoDetailId(selectedPinMemo.id);
                          setSelectedPinMemo(null);
                        }}
                        className="h-10 px-3.5 rounded-xl bg-[#202320] text-white text-[12px] font-bold hover:bg-black transition-colors cursor-pointer whitespace-nowrap"
                      >
                        자세히 보기
                      </button>
                    </div>
                  </div>
                </>
              );
            })()}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================
          H-02 FLOATING PIN PREVIEW CARD (My Specimen Pin)
          ======================================================== */}
      <AnimatePresence>
        {selectedPinSpecimen && !selectedPinMemo && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
            className="absolute bottom-4 left-3 right-3 sm:left-auto sm:right-4 sm:w-[392px] z-30 p-4 rounded-[24px] bg-white border border-[#e6e9e5] shadow-xl"
          >
            {(() => {
              const photo =
                selectedPinSpecimen.originalImage ||
                selectedPinSpecimen.stickerImage ||
                selectedPinSpecimen.observations?.[0]?.photoUrl ||
                '';
              const gradeInfo = getScoreGradeBadge(selectedPinSpecimen.observations?.[0]?.photoScore);
              const protectedSp = isSpecimenProtected(selectedPinSpecimen);
              return (
                <>
                  <div className="flex items-start gap-3.5">
                    <div className="w-[78px] h-[78px] rounded-[16px] bg-[#f4f5f4] overflow-hidden shrink-0 border border-[#e6e9e5]">
                      {photo ? (
                        <img
                          src={photo}
                          alt={selectedPinSpecimen.koreanName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Camera className="w-6 h-6 text-[#8c948a]" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h4 className="text-[17px] font-bold text-[#202320] leading-snug">
                              {selectedPinSpecimen.koreanName}
                            </h4>
                            <span
                              className={`inline-flex items-center justify-center w-5 h-5 rounded-md text-[10px] font-extrabold shrink-0 ${gradeInfo.bg}`}
                            >
                              {gradeInfo.grade}
                            </span>
                          </div>
                          <p className="text-[12px] text-[#626961] mt-0.5 truncate">
                            {getSpeciesTaxonomyCategoryLabel(selectedPinSpecimen.category)} · 내 도감 ·{' '}
                            {protectedSp
                              ? `🛡️ 위치 보호 · ${getProtectedRegionLabel(
                                  selectedPinSpecimen.locationCoord?.name,
                                  selectedPinSpecimen.locationCoord?.city,
                                  selectedPinSpecimen.locationCoord?.district
                                )}`
                              : selectedPinSpecimen.observations?.[0]?.date || '기록됨'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleClosePinPreview}
                          aria-label="미리보기 닫기"
                          className="w-10 h-10 -mt-1.5 -mr-1.5 rounded-full text-[#8c948a] hover:text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <p className="text-[13px] text-[#202320] line-clamp-2 mt-1.5 leading-relaxed">
                        {selectedPinSpecimen.observations?.[0]?.memo || selectedPinSpecimen.keyIdentification}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3.5 pt-3 border-t border-[#f0f1f0] flex items-center justify-between gap-2">
                    <span className="text-[12px] text-[#8c948a] font-medium truncate">
                      {selectedPinSpecimen.scientificName}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {pinDeck.length > 1 && activePinDeckIndex >= 0 && (
                        <div className="flex items-center bg-[#f4f5f4] rounded-xl h-10 px-0.5">
                          <button
                            type="button"
                            onClick={() => handleStepPin(-1)}
                            aria-label="이전 기록"
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#202320] hover:bg-white cursor-pointer"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <span className="text-[11px] font-semibold text-[#626961] px-1 tabular-nums">
                            {activePinDeckIndex + 1}/{pinDeck.length}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleStepPin(1)}
                            aria-label="다음 기록"
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#202320] hover:bg-white cursor-pointer"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectSpecimen(selectedPinSpecimen)}
                        className="h-10 px-3.5 rounded-xl bg-[#202320] text-white text-[13px] font-bold hover:bg-black transition-colors cursor-pointer whitespace-nowrap"
                      >
                        자세히 보기
                      </button>
                    </div>
                  </div>
                </>
              );
            })()}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================
          H-02 FLOATING PIN PREVIEW CARD (Other Explorer Encyclopedia Pin)
          ======================================================== */}
      <AnimatePresence>
        {selectedPinPublicEntry && !selectedPinMemo && !selectedPinSpecimen && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
            className="absolute bottom-4 left-3 right-3 sm:left-auto sm:right-4 sm:w-[392px] z-30 p-4 rounded-[24px] bg-white border border-[#e6e9e5] shadow-xl"
          >
            {(() => {
              const pt = publicSpecimenGpsPoints.find((p) => p.entry.id === selectedPinPublicEntry.id);
              const distLabel = pt ? formatDistLabel(pt.distanceKm) : '';
              return (
                <>
                  <div className="flex items-start gap-3.5">
                    <div className="w-[78px] h-[78px] rounded-[16px] bg-[#f4fbdd] overflow-hidden shrink-0 border border-[#dce8b0]">
                      {selectedPinPublicEntry.photoUrl ? (
                        <img
                          src={selectedPinPublicEntry.photoUrl}
                          alt={selectedPinPublicEntry.speciesKoreanName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Camera className="w-6 h-6 text-[#6d8911]" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="text-[17px] font-bold text-[#202320] leading-snug truncate">
                            {selectedPinPublicEntry.speciesKoreanName}
                          </h4>
                          <div className="text-[12px] text-[#626961] mt-0.5 flex items-center gap-1 flex-wrap">
                            <span>{getSpeciesTaxonomyCategoryLabel(selectedPinPublicEntry.category)}</span>
                            <span>·</span>
                            <button
                              type="button"
                              onClick={() =>
                                openExplorerProfile(selectedPinPublicEntry.authorId, 'encyclopedia')
                              }
                              className="font-semibold text-[#202320] hover:text-[#6d8911] underline decoration-[#d2d7d1] underline-offset-2 cursor-pointer"
                            >
                              {selectedPinPublicEntry.authorName}
                            </button>
                            <span>·</span>
                            <span className="truncate tabular-nums">
                              {selectedPinPublicEntry.isProtectedSpecies
                                ? `🛡️ ${selectedPinPublicEntry.regionLabel}`
                                : `${selectedPinPublicEntry.regionLabel}${distLabel ? ` · ${distLabel}` : ''}`}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={handleClosePinPreview}
                          aria-label="미리보기 닫기"
                          className="w-10 h-10 -mt-1.5 -mr-1.5 rounded-full text-[#8c948a] hover:text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <p className="text-[13px] text-[#202320] line-clamp-3 mt-1.5 leading-relaxed">
                        {selectedPinPublicEntry.fieldNote}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3.5 pt-3 border-t border-[#f0f1f0] flex items-center justify-between gap-2">
                    <span className="text-[12px] text-[#8c948a] font-medium truncate">
                      {selectedPinPublicEntry.speciesScientificName}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {pinDeck.length > 1 && activePinDeckIndex >= 0 && (
                        <div className="flex items-center bg-[#f4f5f4] rounded-xl h-10 px-0.5">
                          <button
                            type="button"
                            onClick={() => handleStepPin(-1)}
                            aria-label="이전 기록"
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#202320] hover:bg-white cursor-pointer"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <span className="text-[11px] font-semibold text-[#626961] px-1 tabular-nums">
                            {activePinDeckIndex + 1}/{pinDeck.length}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleStepPin(1)}
                            aria-label="다음 기록"
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#202320] hover:bg-white cursor-pointer"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenMemoFromPublicEntry(selectedPinPublicEntry)}
                        className="h-10 px-3.5 rounded-xl bg-[#202320] text-white text-[12px] font-bold hover:bg-black transition-colors cursor-pointer whitespace-nowrap"
                      >
                        메모 보기
                      </button>
                    </div>
                  </div>
                </>
              );
            })()}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================
          BOTTOM SHEET (Swipeable 2-State Sheet)
          ======================================================== */}
      {!selectedPinMemo && !selectedPinSpecimen && !selectedPinPublicEntry && !activeClusterArea && (
        <div className="absolute bottom-0 left-0 right-0 z-20">
          <div className="rounded-t-[26px] bg-white border-t border-[#e6e9e5] shadow-[0_-6px_28px_rgba(0,0,0,0.08)] overflow-hidden">
            {/* Swipeable Drag Handle */}
            <div
              className="pt-2.5 px-4 touch-none"
              onTouchStart={(e) => handleSheetDragStart(e.touches[0]?.clientY ?? 0)}
              onTouchEnd={(e) => handleSheetDragEnd(e.changedTouches[0]?.clientY ?? 0)}
              onPointerDown={(e) => handleSheetDragStart(e.clientY)}
              onPointerUp={(e) => handleSheetDragEnd(e.clientY)}
            >
              <button
                type="button"
                aria-label="시트 크기 전환"
                onClick={() => setSheetMode((prev) => (prev === 'expanded' ? 'collapsed' : 'expanded'))}
                className="w-full py-1 flex justify-center cursor-pointer"
              >
                <span className="w-9 h-1 rounded-full bg-[#d9ddd8] block mb-1.5" />
              </button>
            </div>

            {sheetMode === 'collapsed' ? (
              <div
                className="px-4 pb-4 flex items-center justify-between gap-2 touch-none"
                onTouchStart={(e) => handleSheetDragStart(e.touches[0]?.clientY ?? 0)}
                onTouchEnd={(e) => handleSheetDragEnd(e.changedTouches[0]?.clientY ?? 0)}
                onPointerDown={(e) => handleSheetDragStart(e.clientY)}
                onPointerUp={(e) => handleSheetDragEnd(e.clientY)}
              >
                <button
                  type="button"
                  onClick={() => setSheetMode('expanded')}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <h3 className="text-[18px] font-bold text-[#202320] leading-tight truncate tabular-nums">
                    {effectiveQuery.trim()
                      ? `'${effectiveQuery.trim()}' 결과 ${totalVisibleRecordsCount}개`
                      : isClusterMode
                      ? `이 지역 탐험 기록 ${totalVisibleRecordsCount}개`
                      : selectedMapCategory === 'all'
                      ? `탐험 기록 ${totalVisibleRecordsCount}개`
                      : `${selectedCategoryObj.label} 기록 ${totalVisibleRecordsCount}개`}
                  </h3>
                  <p className="text-[12px] text-[#8c948a] mt-0.5 truncate tabular-nums">
                    {effectiveQuery.trim()
                      ? matchingHotspotsForQuery.length > 0
                        ? `장소 ${matchingHotspotsForQuery.length}곳 · ${matchingHotspotsForQuery
                            .map((h) => h.name)
                            .slice(0, 2)
                            .join(', ')}`
                        : '지도에 표시된 검색 결과 · 위로 쓸어올려 보기'
                      : isClusterMode
                      ? `${radarCenter.name} 일대 · 위로 쓸어올려 전체 보기`
                      : `${radarCenter.name} · 2km 내 ${nearbyRecordsCount}개 · ${
                          sheetSortMode === 'distance' ? '가까운 순' : '최신순'
                        }`}
                  </p>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  {totalVisibleRecordsCount === 0 && (hasActiveFilter || !showMySpecimenPins || !showOtherExplorerPins || !showCommunityMemos) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleResetMapFilters();
                      }}
                      className="h-9 px-3 rounded-full bg-[#f4f5f4] hover:bg-[#e6e9e5] text-[12px] font-bold text-[#202320] cursor-pointer whitespace-nowrap"
                    >
                      필터 초기화
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSheetMode('expanded')}
                    aria-label="기록 목록 펼치기"
                    className="w-11 h-11 rounded-full text-[#8c948a] hover:text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <ChevronUp className="w-5 h-5" />
                  </button>
                </div>
              </div>
            ) : (
              /* Expanded List Sheet */
              <div className="flex flex-col">
                <div
                  className="px-4 pb-3 border-b border-[#f0f1f0] touch-none"
                  onTouchStart={(e) => handleSheetDragStart(e.touches[0]?.clientY ?? 0)}
                  onTouchEnd={(e) => handleSheetDragEnd(e.changedTouches[0]?.clientY ?? 0)}
                  onPointerDown={(e) => handleSheetDragStart(e.clientY)}
                  onPointerUp={(e) => handleSheetDragEnd(e.clientY)}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[18px] sm:text-[19px] font-bold text-[#202320] leading-tight truncate tabular-nums min-w-0 flex-1">
                        {effectiveQuery.trim()
                          ? `'${effectiveQuery.trim()}' 결과 ${totalVisibleRecordsCount}개`
                          : selectedMapCategory === 'all'
                          ? `탐험 기록 ${totalVisibleRecordsCount}개`
                          : `${selectedCategoryObj.label} 기록 ${totalVisibleRecordsCount}개`}
                      </h3>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {effectiveQuery.trim() && (
                          <button
                            type="button"
                            onClick={() => {
                              handleQueryChange('');
                              setSheetMode('collapsed');
                            }}
                            className="h-9 px-2.5 rounded-lg bg-[#f4f5f4] hover:bg-[#e6e9e5] text-[11px] font-semibold text-[#626961] hover:text-[#202320] cursor-pointer whitespace-nowrap"
                          >
                            초기화
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSheetMode('collapsed')}
                          aria-label="목록 접기"
                          className="w-10 h-10 -mr-1 rounded-full text-[#8c948a] hover:text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <ChevronDown className="w-5 h-5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      {effectiveQuery.trim() ? (
                        <p className="text-[12px] text-[#8c948a] tabular-nums truncate min-w-0 flex-1">
                          {matchingHotspotsForQuery.length > 0
                            ? `장소 ${matchingHotspotsForQuery.length}곳 · 지도 기록 ${totalVisibleRecordsCount}개`
                            : `지도 기록 ${totalVisibleRecordsCount}개`}
                        </p>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setActivePlaceDetail(radarCenter)}
                          className="text-[12px] text-[#8c948a] flex items-center gap-1 hover:text-[#202320] cursor-pointer tabular-nums truncate min-w-0 flex-1 text-left"
                        >
                          <span className="truncate">
                            {radarCenter.name} · 2km 내 {nearbyRecordsCount}개
                          </span>
                        </button>
                      )}
                      <div className="flex items-center bg-[#f4f5f4] rounded-lg p-0.5 text-[11px] font-semibold shrink-0 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSheetSortMode('distance')}
                          className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            sheetSortMode === 'distance' ? 'bg-white text-[#202320] shadow-2xs' : 'text-[#626961]'
                          }`}
                        >
                          가까운 순
                        </button>
                        <button
                          type="button"
                          onClick={() => setSheetSortMode('latest')}
                          className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            sheetSortMode === 'latest' ? 'bg-white text-[#202320] shadow-2xs' : 'text-[#626961]'
                          }`}
                        >
                          최신순
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="max-h-[50vh] overflow-y-auto scrollbar-thin">
                  {matchingHotspotsForQuery.length > 0 && (
                    <div className="px-4 py-3 border-b border-[#f0f1f0]">
                      <p className="text-[11px] font-bold text-[#626961] mb-2 tabular-nums">
                        장소 {matchingHotspotsForQuery.length}곳 · 눌러서 바로 이동
                      </p>
                      <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-0.5">
                        {matchingHotspotsForQuery.map((spot) => (
                          <button
                            key={spot.id}
                            type="button"
                            onClick={() => {
                              handleSelectHotspot(spot);
                              setSheetMode('collapsed');
                            }}
                            className="shrink-0 min-h-[44px] px-3 py-2 rounded-2xl bg-white border border-[#e6e9e5] hover:border-[#202320] text-left flex items-center gap-2 cursor-pointer transition-colors"
                          >
                            <MapPin className="w-3.5 h-3.5 text-[#6d8911] shrink-0" />
                            <div className="min-w-0">
                              <span className="text-[13px] font-bold text-[#202320] block whitespace-nowrap">
                                {spot.name}
                              </span>
                              <span className="text-[11px] text-[#8c948a] block whitespace-nowrap">
                                {spot.habitatType}
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {totalVisibleRecordsCount === 0 ? (
                    <div className="text-center py-10 px-4 space-y-3">
                      <p className="text-[13px] font-medium text-[#626961]">
                        {showCommunity
                          ? '조건에 맞는 탐험 기록이 없어요.'
                          : '표시할 탐험 기록이 없어요.'}
                      </p>
                      <div className="flex items-center justify-center gap-2">
                        {hasActiveFilter && (
                          <button
                            type="button"
                            onClick={handleResetMapFilters}
                            className="h-9 px-3.5 rounded-xl bg-[#f4f5f4] text-[12px] font-bold text-[#202320] cursor-pointer"
                          >
                            필터 초기화
                          </button>
                        )}
                        {onOpenLens && (
                          <button
                            type="button"
                            onClick={onOpenLens}
                            className="h-9 px-3.5 rounded-xl bg-[#202320] text-[12px] font-bold text-white cursor-pointer"
                          >
                            생태 렌즈 촬영
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#f0f1f0]">
                      {sortedMemos.map(({ memo, distanceKm }) => {
                        const distLabel = formatDistLabel(distanceKm);
                        return (
                          <button
                            key={memo.id}
                            type="button"
                            onClick={() => handleSelectPinFromDrawer({ kind: 'memo', memo })}
                            className="w-full px-4 py-3.5 hover:bg-[#fafbfa] cursor-pointer flex items-center justify-between gap-3 text-left transition-colors"
                          >
                            <div className="flex items-center gap-3.5 min-w-0">
                              <div className="w-14 h-14 rounded-2xl bg-[#f4f5f4] overflow-hidden shrink-0 flex items-center justify-center">
                                {memo.photoUrl ? (
                                  <img
                                    src={memo.photoUrl}
                                    alt={memo.speciesKoreanName}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Camera className="w-5 h-5 text-[#8c948a]" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <span className="text-[15px] font-bold text-[#202320] truncate block">
                                  {memo.speciesKoreanName}
                                </span>
                                <p className="text-[12px] text-[#8c948a] truncate mt-0.5 tabular-nums">
                                  {getSpeciesTaxonomyCategoryLabel(memo.category)} · {memo.authorName} ·{' '}
                                  {memo.isProtectedSpecies ? memo.regionLabel : distLabel}
                                </p>
                              </div>
                            </div>
                            <span className="text-[12px] text-[#8c948a] shrink-0 tabular-nums">
                              {memo.createdAt}
                            </span>
                          </button>
                        );
                      })}

                      {sortedPublicPoints.map((pt) => {
                        const entry = pt.entry;
                        return (
                          <button
                            key={`pub-list-${entry.id}`}
                            type="button"
                            onClick={() =>
                              handleSelectPinFromDrawer({
                                kind: 'public_specimen',
                                entry,
                                lat: pt.lat,
                                lng: pt.lng,
                              })
                            }
                            className="w-full px-4 py-3.5 hover:bg-[#fafbfa] cursor-pointer flex items-center justify-between gap-3 text-left transition-colors"
                          >
                            <div className="flex items-center gap-3.5 min-w-0">
                              <div className="w-14 h-14 rounded-2xl bg-[#f4fbdd] border border-[#dce8b0] overflow-hidden shrink-0 flex items-center justify-center">
                                {entry.photoUrl ? (
                                  <img
                                    src={entry.photoUrl}
                                    alt={entry.speciesKoreanName}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Camera className="w-5 h-5 text-[#6d8911]" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <span className="text-[15px] font-bold text-[#202320] truncate block">
                                  {entry.speciesKoreanName}
                                </span>
                                <p className="text-[12px] text-[#8c948a] truncate mt-0.5 tabular-nums">
                                  {getSpeciesTaxonomyCategoryLabel(entry.category)} · {entry.authorName} ·{' '}
                                  {entry.isProtectedSpecies ? entry.regionLabel : formatDistLabel(pt.distanceKm)}
                                </p>
                              </div>
                            </div>
                            <span className="text-[12px] text-[#8c948a] shrink-0 tabular-nums">
                              {entry.observedDate}
                            </span>
                          </button>
                        );
                      })}

                      {sortedPoints.map((pt, idx) => {
                        const sp = pt.specimen;
                        const photo = sp.stickerImage || sp.originalImage || sp.observations?.[0]?.photoUrl || '';
                        const dateLabel = sp.observations?.[0]?.date || '기록됨';
                        return (
                          <button
                            key={`sp-list-${sp.id}-${idx}`}
                            type="button"
                            onClick={() =>
                              handleSelectPinFromDrawer({
                                kind: 'specimen',
                                specimen: sp,
                                lat: pt.lat,
                                lng: pt.lng,
                              })
                            }
                            className="w-full px-4 py-3.5 hover:bg-[#fafbfa] cursor-pointer flex items-center justify-between gap-3 text-left transition-colors"
                          >
                            <div className="flex items-center gap-3.5 min-w-0">
                              <div className="w-14 h-14 rounded-2xl bg-[#f4f5f4] overflow-hidden shrink-0 flex items-center justify-center">
                                {photo ? (
                                  <img
                                    src={photo}
                                    alt={sp.koreanName}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Camera className="w-5 h-5 text-[#8c948a]" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <span className="text-[15px] font-bold text-[#202320] truncate block">
                                  {sp.koreanName}
                                </span>
                                <p className="text-[12px] text-[#8c948a] truncate mt-0.5 tabular-nums">
                                  {getSpeciesTaxonomyCategoryLabel(sp.category)} · 내 도감 ·{' '}
                                  {pt.isProtected ? pt.regionTag : formatDistLabel(pt.distanceKm)}
                                </p>
                              </div>
                            </div>
                            <span className="text-[12px] text-[#8c948a] shrink-0 tabular-nums">
                              {dateLabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================
          59 지도 레이어 BOTTOM SHEET
          ======================================================== */}
      <AnimatePresence>
        {isLayerSheetOpen && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[1px]"
            onClick={() => setIsLayerSheetOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 36 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg bg-white rounded-t-[28px] px-5 pt-3 pb-7 shadow-2xl space-y-6"
            >
              <div className="w-10 h-1 rounded-full bg-[#d9ddd8] mx-auto" />

              <div>
                <h3 className="text-[22px] font-bold text-[#202320] tracking-tight">지도 레이어</h3>
                <p className="text-[13px] text-[#8c948a] mt-1">지도에 보이는 정보를 골라요.</p>
              </div>

              {/* 지도 종류 */}
              <div className="space-y-2.5">
                <h4 className="text-[13px] font-semibold text-[#626961]">지도 종류</h4>
                <div className="grid grid-cols-3 gap-3">
                  {(
                    [
                      { id: 'eco' as const, label: '일반', previewBg: 'bg-white' },
                      { id: 'satellite' as const, label: '위성', previewBg: 'bg-[#e3e5e2]' },
                      { id: 'terrain' as const, label: '지형', previewBg: 'bg-[#ebeae4]' },
                    ]
                  ).map((layerOpt) => {
                    const isSelected = mapLayer === layerOpt.id;
                    return (
                      <button
                        key={layerOpt.id}
                        type="button"
                        onClick={() => {
                          setMapLayer(layerOpt.id);
                          onShowToast?.(`${layerOpt.label} 지도로 바꿨어요.`);
                        }}
                        className="flex flex-col items-center gap-2 cursor-pointer"
                      >
                        <div
                          className={`w-full h-[68px] rounded-[18px] ${layerOpt.previewBg} transition-all flex items-center justify-center overflow-hidden ${
                            isSelected
                              ? 'border-2 border-[#202320] shadow-xs'
                              : 'border border-transparent bg-[#eeeeee]'
                          }`}
                        >
                          {layerOpt.id === 'eco' && (
                            <div className="w-full h-full opacity-35 relative">
                              <div className="absolute inset-x-0 top-5 h-1.5 bg-[#d9ddd8]" />
                              <div className="absolute inset-y-0 left-7 w-1.5 bg-[#d9ddd8]" />
                            </div>
                          )}
                          {layerOpt.id === 'satellite' && (
                            <div className="w-full h-full bg-gradient-to-br from-[#c9d3c4] via-[#d7ded3] to-[#b8c4b4] opacity-75" />
                          )}
                          {layerOpt.id === 'terrain' && (
                            <div className="w-full h-full bg-gradient-to-tr from-[#e2e7d8] via-[#edf0e4] to-[#d6dfc6]" />
                          )}
                        </div>
                        <span
                          className={`text-[13px] ${
                            isSelected ? 'font-bold text-[#202320]' : 'font-medium text-[#626961]'
                          }`}
                        >
                          {layerOpt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 표시 옵션 (즉석 지도 핀 레이어 필터) */}
              <div className="space-y-3">
                <h4 className="text-[13px] font-semibold text-[#626961]">지도 표시 레이어</h4>
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <span className="text-[15px] font-bold text-[#202320] block">내 도감 핀</span>
                      <span className="text-[12px] text-[#8c948a] mt-0.5 block">
                        내가 수집한 생물 핀을 지도에 표시해요
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowMySpecimenPins((prev) => !prev)}
                      aria-label="내 도감 핀"
                      className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center shrink-0 cursor-pointer ${
                        showMySpecimenPins ? 'bg-black justify-end' : 'bg-[#e6e9e5] justify-start'
                      }`}
                    >
                      <div className="w-5 h-5 rounded-full bg-white shadow-xs" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <span className="text-[15px] font-bold text-[#202320] block">다른 탐험가 기록 핀</span>
                      <span className="text-[12px] text-[#8c948a] mt-0.5 block">
                        전세계 탐험가가 공개한 관찰 기록을 지도에 표시해요
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowOtherExplorerPins((prev) => !prev)}
                      aria-label="다른 탐험가 기록 핀"
                      className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center shrink-0 cursor-pointer ${
                        showOtherExplorerPins ? 'bg-black justify-end' : 'bg-[#e6e9e5] justify-start'
                      }`}
                    >
                      <div className="w-5 h-5 rounded-full bg-white shadow-xs" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <span className="text-[15px] font-bold text-[#202320] block">탐험 메모 핀</span>
                      <span className="text-[12px] text-[#8c948a] mt-0.5 block">
                        현장에 남긴 관찰 메모 핀을 지도에 표시해요
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowCommunityMemos((prev) => !prev)}
                      aria-label="탐험 메모 핀"
                      className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center shrink-0 cursor-pointer ${
                        showCommunityMemos ? 'bg-black justify-end' : 'bg-[#e6e9e5] justify-start'
                      }`}
                    >
                      <div className="w-5 h-5 rounded-full bg-white shadow-xs" />
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================
          MODALS (H-10, Cluster, 61, 15/62, Write, 46/42, 58/68c/H-11)
          ======================================================== */}
      {/* 클러스터 핀 위 간결한 목록 팝오버 */}
      <ClusterRecordsModal
        cluster={activeClusterArea}
        anchorPoint={clusterAnchorPoint}
        onClose={() => setActiveClusterArea(null)}
        onSelectMemo={(memo) => {
          setActiveClusterArea(null);
          setShowCommunityMemos(true);
          handleSelectPinFromDrawer({ kind: 'memo', memo });
        }}
        onSelectSpecimen={(sp) => {
          setActiveClusterArea(null);
          const pt = specimenGpsPoints.find((p) => p.specimen.id === sp.id);
          if (pt) {
            setShowMySpecimenPins(true);
            handleSelectPinFromDrawer({ kind: 'specimen', specimen: sp, lat: pt.lat, lng: pt.lng });
          } else {
            onSelectSpecimen(sp);
          }
        }}
        onSelectPublicEntry={(entry) => {
          setActiveClusterArea(null);
          const pt = publicSpecimenGpsPoints.find((p) => p.entry.id === entry.id);
          const center = pt || resolvePublicEntryRegionCenter(entry);
          setShowOtherExplorerPins(true);
          handleSelectPinFromDrawer({
            kind: 'public_specimen',
            entry,
            lat: center.lat,
            lng: center.lng,
          });
        }}
      />

      {/* H-10 장소 상세 */}
      <PlaceDetailModal
        place={activePlaceDetail}
        onClose={() => setActivePlaceDetail(null)}
        memos={allUnblockedMemos}
        isBookmarked={activePlaceDetail ? bookmarkedPlaceIds.includes(activePlaceDetail.id) : false}
        onToggleBookmarkPlace={handleToggleBookmarkPlace}
        userCenter={{ lat: radarCenter.lat, lng: radarCenter.lng }}
        onSelectMemo={(memo) => setActiveMemoDetailId(memo.id)}
        onMoveMapToPlace={(place) => handleSelectHotspot(place)}
      />

      {/* 61 검색 · 장소 */}
      <MapSearchPlacesModal
        isOpen={isSearchModalOpen}
        onClose={() => setIsSearchModalOpen(false)}
        searchQuery={effectiveQuery}
        onSearchChange={handleQueryChange}
        onApplySearchToMap={handleApplySearchToMap}
        memos={allUnblockedMemos}
        specimens={specimens}
        publicSpecimens={EXPLORER_PUBLIC_SPECIMENS}
        blockedUserIds={blockedUserIds}
        userCenter={{ lat: radarCenter.lat, lng: radarCenter.lng }}
        bookmarkedPlaceIds={bookmarkedPlaceIds}
        onToggleBookmarkPlace={handleToggleBookmarkPlace}
        onSelectHotspot={handleSelectHotspot}
        onLocatePlaceOnMap={(place) => {
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(null);
          setSelectedPinPublicEntry(null);
          setActiveClusterArea(null);
          handleSelectHotspot(place);
          setSheetMode('collapsed');
        }}
        onOpenPlaceDetail={(place) => setActivePlaceDetail(place)}
        onSelectMemo={(memo) => {
          const targetZoom = memo.isProtectedSpecies ? 14 : 15;
          setActiveClusterArea(null);
          setShowCommunityMemos(true);
          setSelectedPinSpecimen(null);
          setSelectedPinPublicEntry(null);
          setSelectedPinMemo(memo);
          setViewportCenter({ lat: memo.lat, lng: memo.lng });
          const matchedPlace = BIOBLITZ_HOTSPOTS.find(
            (h) =>
              (!memo.isProtectedSpecies && memo.placeName.includes(h.name.split(' ')[0])) ||
              getHaversineDistanceKm(memo.lat, memo.lng, h.lat, h.lng) <= 1.5
          );
          if (matchedPlace) {
            setRadarCenter(matchedPlace);
          }
          mapInstanceRef.current?.flyTo([memo.lat, memo.lng], targetZoom, { duration: 0.75 });
        }}
        onSelectSpecimen={(sp) => {
          setActiveClusterArea(null);
          const pt = specimenGpsPoints.find((p) => p.specimen.id === sp.id);
          if (pt) {
            const targetZoom = pt.isProtected ? 14 : 15;
            setShowMySpecimenPins(true);
            setSelectedPinMemo(null);
            setSelectedPinPublicEntry(null);
            setSelectedPinSpecimen(sp);
            setViewportCenter({ lat: pt.lat, lng: pt.lng });
            mapInstanceRef.current?.flyTo([pt.lat, pt.lng], targetZoom, { duration: 0.75 });
          } else {
            onSelectSpecimen(sp);
          }
        }}
        onSelectPublicSpecimen={(entry) => {
          const pt = publicSpecimenGpsPoints.find((p) => p.entry.id === entry.id);
          const center = resolvePublicEntryRegionCenter(entry);
          const targetLat = pt ? pt.lat : center.lat;
          const targetLng = pt ? pt.lng : center.lng;
          const targetZoom = entry.isProtectedSpecies ? 14 : 15;
          setActiveClusterArea(null);
          setShowOtherExplorerPins(true);
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(null);
          setSelectedPinPublicEntry(entry);
          setRadarCenter(center);
          setViewportCenter({ lat: targetLat, lng: targetLng });
          mapInstanceRef.current?.flyTo([targetLat, targetLng], targetZoom, { duration: 0.75 });
        }}
      />

      {/* 15 / 62 기록(메모) 상세 · 댓글 · 신고/차단 */}
      <MemoDetailModal
        memo={activeMemoDetail}
        onClose={() => setActiveMemoDetailId(null)}
        userAccount={userAccount}
        onOpenLoginModal={onOpenLoginModal}
        isBookmarked={activeMemoDetail ? bookmarkedMemoIds.includes(activeMemoDetail.id) : false}
        hideProtectedLocations={hideProtectedLocations}
        hasOwnCollectedSpecimen={
          activeMemoDetail
            ? collectedSpecimens.some(
                (s) =>
                  (activeMemoDetail.specimenId && s.id === activeMemoDetail.specimenId) ||
                  s.koreanName === activeMemoDetail.speciesKoreanName
              )
            : false
        }
        onToggleLike={handleToggleLike}
        onToggleBookmark={handleToggleBookmarkMemo}
        onAddComment={handleAddComment}
        onOpenAuthorProfile={(authorId) => {
          setActiveMemoDetailId(null);
          openExplorerProfile(authorId, 'memos');
        }}
        onReportMemo={handleReportMemo}
        onBlockUser={handleBlockUser}
        onDeleteOwnMemo={handleDeleteOwnMemo}
        onOpenSpecimenBySpecies={handleOpenSpecimenBySpecies}
        allMemos={allUnblockedMemos}
        bookmarkedPlaceIds={bookmarkedPlaceIds}
        onToggleBookmarkPlace={handleToggleBookmarkPlace}
        onOpenPlaceDetail={(place) => setActivePlaceDetail(place)}
        onShowToast={onShowToast}
      />

      {/* 메모 쓰기 */}
      <WriteMemoModal
        isOpen={isWriteMemoOpen}
        onClose={() => {
          setIsWriteMemoOpen(false);
        }}
        specimens={specimens}
        currentCenter={radarCenter}
        userAccount={userAccount}
        userStats={userStats}
        onOpenLoginModal={onOpenLoginModal}
        onSubmitMemo={handleAddMemo}
      />

      {/* 46 / 42 프로필 */}
      <ExplorerProfileModal
        profile={activeProfile}
        isOwnAccount={activeProfileId === 'me'}
        initialTab={activeProfileInitialTab}
        onClose={() => setActiveProfileId(null)}
        userAccount={userAccount}
        userStats={userStats}
        specimens={specimens}
        memos={allUnblockedMemos}
        isFollowing={activeProfile ? followedUserIds.includes(activeProfile.id) : false}
        onToggleFollow={handleToggleFollow}
        onBlockUser={handleBlockUser}
        onSelectMemo={(memo) => setActiveMemoDetailId(memo.id)}
        onSelectPublicEntry={(entry) => {
          const pt = publicSpecimenGpsPoints.find((p) => p.entry.id === entry.id);
          const center = resolvePublicEntryRegionCenter(entry);
          const targetLat = pt ? pt.lat : center.lat;
          const targetLng = pt ? pt.lng : center.lng;
          const targetZoom = entry.isProtectedSpecies ? 14 : 15;
          setActiveClusterArea(null);
          setShowOtherExplorerPins(true);
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(null);
          setSelectedPinPublicEntry(entry);
          setRadarCenter(center);
          setViewportCenter({ lat: targetLat, lng: targetLng });
          mapInstanceRef.current?.flyTo([targetLat, targetLng], targetZoom, { duration: 0.75 });
        }}
        onOpenLoginModal={onOpenLoginModal}
        onOpenMyPage={onOpenMyPage}
      />

      {/* ☰ 햄버거 메인 탐험 네비게이션 드로어 */}
      <MapMenuDrawerModal
        isOpen={activeModal === 'menu'}
        onClose={() => setActiveModal('none')}
        userAccount={userAccount}
        userStats={userStats}
        collectedCount={collectedSpecimens.length}
        unreadNotificationsCount={unreadNotificationsCount}
        ownMemosCount={communityMemos.filter((m) => m.authorId === 'me').length}
        savedItemsCount={bookmarkedMemoIds.length + bookmarkedPlaceIds.length}
        likedMemosCount={allUnblockedMemos.filter((m) => Boolean(m.likedByMe)).length}
        onNavigate={(target) => {
          if (target === 'profile') openExplorerProfile('me', 'memos');
          else if (target === 'favorites') {
            setFavoritesInitialTab('memo');
            setActiveModal('favorites');
          } else if (target === 'liked_memos') setActiveModal('liked_memos');
          else if (target === 'ranking') setActiveModal('ranking');
          else if (target === 'manage_memos') setActiveModal('manage_memos');
          else if (target === 'notifications') setActiveModal('notifications');
          else if (target === 'reports') setActiveModal('reports');
          else if (target === 'rules') setActiveModal('rules');
          else if (target === 'settings') setActiveModal('settings');
        }}
      />

      {/* 39 / 63 즐겨찾기 (메모 / 장소) */}
      <FavoritesModal
        isOpen={activeModal === 'favorites'}
        onClose={() => setActiveModal('none')}
        initialTab={favoritesInitialTab}
        memos={allUnblockedMemos}
        bookmarkedMemoIds={bookmarkedMemoIds}
        bookmarkedPlaceIds={bookmarkedPlaceIds}
        onSelectMemo={(memo) => setActiveMemoDetailId(memo.id)}
        onSelectPlace={(place) => {
          setActiveModal('none');
          mapInstanceRef.current?.flyTo([place.lat, place.lng], 15, { duration: 0.8 });
          setActivePlaceDetail(place);
        }}
        onRemoveBookmarkMemo={handleToggleBookmarkMemo}
        onRemoveBookmarkPlace={handleToggleBookmarkPlace}
        onExploreMap={() => setActiveModal('none')}
      />

      {/* 39b / 40b 좋아요한 메모 목록 (즐겨찾기와 별도) */}
      <LikedMemosModal
        isOpen={activeModal === 'liked_memos'}
        onClose={() => setActiveModal('none')}
        memos={allUnblockedMemos}
        onSelectMemo={(memo) => setActiveMemoDetailId(memo.id)}
        onUnlikeMemo={handleToggleLike}
        onExploreMap={() => setActiveModal('none')}
      />

      {/* H-11 탐험 랭킹 */}
      <ExplorerRankingModal
        isOpen={activeModal === 'ranking'}
        onClose={() => setActiveModal('none')}
        userAccount={userAccount}
        userStats={userStats}
        collectedCount={collectedSpecimens.length}
        ownMemosCount={communityMemos.filter((m) => m.authorId === 'me').length}
        explorerProfiles={INITIAL_EXPLORER_PROFILES}
        onSelectExplorer={(id) => openExplorerProfile(id, id === 'me' ? 'memos' : 'encyclopedia')}
      />

      {/* 41 내 메모 관리 (다중 선택 삭제) */}
      <ManageMemosModal
        isOpen={activeModal === 'manage_memos'}
        onClose={() => setActiveModal('none')}
        memos={communityMemos}
        onDeleteMemos={(ids) => {
          setCommunityMemos((prev) => prev.filter((m) => !ids.includes(m.id)));
          if (selectedPinMemo && ids.includes(selectedPinMemo.id)) {
            setSelectedPinMemo(null);
          }
          onShowToast?.(`${ids.length}개의 메모를 삭제했어요.`);
        }}
        onSelectMemo={(memo) => setActiveMemoDetailId(memo.id)}
      />

      {/* 67 / 68c 알림 내역 */}
      <NotificationsModal
        isOpen={activeModal === 'notifications'}
        onClose={() => setActiveModal('none')}
        notifications={notifications}
        onMarkNotificationRead={(notifId) =>
          setNotifications((prev) =>
            prev.map((n) => (n.id === notifId ? { ...n, isRead: true } : n))
          )
        }
        onMarkAllNotificationsRead={() =>
          setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })))
        }
        onSelectMemoById={(memoId) => {
          const matched = communityMemos.find((m) => m.id === memoId);
          if (matched) {
            setActiveModal('none');
            setActiveMemoDetailId(matched.id);
          } else {
            onShowToast?.('삭제된 항목이에요');
          }
        }}
        onOpenAttendanceModal={onOpenAttendanceModal}
        onOpenReportHistory={() => setActiveModal('reports')}
        showCommunity={showCommunity}
      />

      {/* 68 신고 내역 */}
      <ReportHistoryModal
        isOpen={activeModal === 'reports'}
        onClose={() => setActiveModal('none')}
      />

      {/* 69 탐험 수칙 */}
      <ExplorerRulesModal
        isOpen={activeModal === 'rules'}
        onClose={() => setActiveModal('none')}
      />

      {/* 58 탐험맵 설정 */}
      <MapSettingsModal
        isOpen={activeModal === 'settings'}
        onClose={() => setActiveModal('none')}
        userStats={userStats}
        onUpdateStats={onUpdateStats}
        onUpdateMapSettings={onUpdateMapSettings}
        onTogglePushDiscoveryAlerts={onTogglePushDiscoveryAlerts}
        hideProtectedLocations={hideProtectedLocations}
        onToggleHideProtected={() => {
          const next = !hideProtectedLocations;
          setHideProtectedLocations(next);
          onUpdateMapSettings?.({ hideExactLocation: next });
        }}
        blockedUserIds={blockedUserIds}
        onUnblockUser={(uid) => {
          setBlockedUserIds((prev) => prev.filter((id) => id !== uid));
          onShowToast?.('차단을 해제했어요.');
        }}
        locationPermissionDenied={locationPermissionDenied}
        onRequestLocationPermission={handleLocateUser}
        showCommunity={showCommunity}
        onShowToast={onShowToast}
      />
    </div>
  );
};

import React, { useState, useRef, useMemo, useEffect, useLayoutEffect } from 'react';
import {
  Specimen,
  UserStats,
  NaturalistPersona,
  UserAccount,
  CommunityMemo,
  ExplorerProfile,
  MapNotification,
  MemoReportReason,
} from '../types';
import {
  Camera,
  Crosshair,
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
  SlidersHorizontal,
  Lock,
  BookOpen,
  LayoutGrid,
  List,
  ArrowUpDown,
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
  isMemoInKorea,
  isPlaceInKorea,
  isSpecimenInKorea,
  matchesRegionOrText,
} from '../utils/mapSearchSmart';
import L from 'leaflet';
import { NATURALIST_PERSONAS } from '../data/hotspots';
import {
  BIOBLITZ_HOTSPOTS,
  BioBlitzCenter,
  INITIAL_COMMUNITY_MEMOS,
  INITIAL_EXPLORER_PROFILES,
  INITIAL_MAP_NOTIFICATIONS,
  MAP_COMMUNITY_STORAGE_KEYS,
  isSpecimenProtected,
} from '../data/communityMapData';
import { obfuscateCoordinates, getProtectedRegionLabel } from '../utils/imagePrivacy';
import {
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
import { getAppFeatureFlags, SOON_OPEN_CONTENT, SoonOpenFeatureKey } from '../utils/launchPolicy';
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
  onUpdateAccount?: (patch: Partial<UserAccount>) => void;
  onOpenNotificationSettings?: () => void;
  onOpenPrivacySettings?: () => void;
  openMapSettingsNonce?: number;
  onConsumeOpenMapSettings?: () => void;
  onShowToast?: (msg: string) => void;
}

interface ViewportBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

function isCoordInBounds(lat: number, lng: number, bounds: ViewportBounds | null): boolean {
  if (!bounds) return true;
  if (lat < bounds.south || lat > bounds.north) return false;
  if (bounds.west <= bounds.east) {
    return lng >= bounds.west && lng <= bounds.east;
  }
  return lng >= bounds.west || lng <= bounds.east;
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

const personaToMapCat: Record<string, MapCategoryFilter> = {
  botanist: 'plants',
  plants: 'plants',
  birder: 'birds',
  birds: 'birds',
  entomologist: 'insects',
  insects: 'insects',
  mammalogist: 'mammals',
  mammals: 'mammals',
  herpetologist: 'herptiles',
  reptiles: 'herptiles',
  amphibians: 'herptiles',
  ichthyologist: 'fishes',
  fishes: 'fishes',
  mycologist: 'fungi',
  fungi: 'fungi',
};

const BASE_MAP_CATEGORY_FILTERS: Array<{
  id: MapCategoryFilter;
  label: string;
  emoji: string;
  color: string;
}> = [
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

function getCategoryBadgeMeta(category: Specimen['category'] | undefined): {
  emoji: string;
  label: string;
  className: string;
} {
  const label = getSpeciesTaxonomyCategoryLabel(category);
  switch (category) {
    case 'plants':
      return { emoji: '🌿', label, className: 'bg-[#eef7e6] text-[#286314] border-[#c5e3ae]' };
    case 'insects':
      return { emoji: '🐝', label, className: 'bg-[#fff7dc] text-[#8a5d00] border-[#f4d87c]' };
    case 'birds':
      return { emoji: '🐦', label, className: 'bg-[#eaf2fc] text-[#1c5696] border-[#b8d4f4]' };
    case 'mammals':
      return { emoji: '🐿️', label, className: 'bg-[#fbf0e8] text-[#8c4112] border-[#ecc7ae]' };
    case 'reptiles':
    case 'amphibians':
      return { emoji: '🦎', label, className: 'bg-[#e7f8f1] text-[#10664e] border-[#ace3ce]' };
    case 'fishes':
      return { emoji: '🐟', label, className: 'bg-[#ebf0fc] text-[#204599] border-[#c0cdf6]' };
    case 'fungi':
      return { emoji: '🍄', label, className: 'bg-[#f6edea] text-[#6b3524] border-[#e0c2b8]' };
    default:
      return { emoji: '🧭', label, className: 'bg-[#f4f5f4] text-[#454a44] border-[#dfe2de]' };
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

function formatDistLabel(km: number, unitSystem: 'metric' | 'imperial' = 'metric'): string {
  return formatDistanceForUser(km, unitSystem);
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

/* Search matching & region aliases live in ../utils/mapSearchSmart.ts */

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
  onUpdateAccount,
  onOpenNotificationSettings,
  onOpenPrivacySettings,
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
  const radarGroupRef = useRef<L.LayerGroup | null>(null);

  // Map UI states
  const [mapLayer, setMapLayer] = useState<MapLayerType>('eco');
  const [isLayerSheetOpen, setIsLayerSheetOpen] = useState(false);
  const [mapZoom, setMapZoom] = useState<number>(14);
  const [lastSearchedZoom, setLastSearchedZoom] = useState<number>(14);
  const [scopedBounds, setScopedBounds] = useState<ViewportBounds | null>(null);
  const pendingBoundsSyncRef = useRef<boolean>(false);
  const hasInitializedBoundsRef = useRef<boolean>(false);
  const boundsFallbackTimerRef = useRef<number | null>(null);
  const [selectedMapCategory, setSelectedMapCategory] = useState<MapCategoryFilter>('all');
  const [radarCenter, setRadarCenter] = useState<BioBlitzCenter>(BIOBLITZ_HOTSPOTS[0]);
  const [viewportCenter, setViewportCenter] = useState<{ lat: number; lng: number }>({
    lat: BIOBLITZ_HOTSPOTS[0].lat,
    lng: BIOBLITZ_HOTSPOTS[0].lng,
  });
  const [isLocatingUser, setIsLocatingUser] = useState(false);
  const [locationPermissionDenied, setLocationPermissionDenied] = useState(false);
  const [localSearchQuery, setLocalSearchQuery] = useState(searchQuery);

  const captureBoundsFromMap = (map: L.Map | null): ViewportBounds | null => {
    if (!map) return null;
    const b = map.getBounds().pad(0.04);
    return {
      south: b.getSouth(),
      west: b.getWest(),
      north: b.getNorth(),
      east: b.getEast(),
    };
  };

  const syncScopedBoundsFromMap = (map: L.Map | null) => {
    const nextBounds = captureBoundsFromMap(map);
    if (!map || !nextBounds) return null;
    setScopedBounds(nextBounds);
    setLastSearchedZoom(map.getZoom());
    return nextBounds;
  };

  const scheduleBoundsSyncAfterFlight = (map: L.Map | null) => {
    if (!map) return;
    pendingBoundsSyncRef.current = true;
    if (boundsFallbackTimerRef.current) {
      window.clearTimeout(boundsFallbackTimerRef.current);
    }
    boundsFallbackTimerRef.current = window.setTimeout(() => {
      boundsFallbackTimerRef.current = null;
      if (pendingBoundsSyncRef.current) {
        pendingBoundsSyncRef.current = false;
        syncScopedBoundsFromMap(map);
      }
    }, 1150);
  };

  // Selected Map Pin Inspector States (H-02)
  const [selectedPinSpecimen, setSelectedPinSpecimen] = useState<Specimen | null>(null);
  const [selectedPinMemo, setSelectedPinMemo] = useState<CommunityMemo | null>(null);
  const pinCarouselRef = useRef<HTMLDivElement | null>(null);
  const pinCarouselScrollTimerRef = useRef<number | null>(null);
  const isProgrammaticCarouselScrollRef = useRef(false);
  const shouldSmoothScrollCarouselRef = useRef(false);
  const isScrollDrivenSelectionRef = useRef(false);

  // Bottom Drawer State ('collapsed': peek bar, 'half': 1:1 photo strip, 'full': field list & photo grid)
  const [sheetMode, setSheetMode] = useState<'collapsed' | 'half' | 'full'>('collapsed');
  const [fullSheetLayout, setFullSheetLayout] = useState<'list' | 'grid'>('list');
  const [sheetSortMode, setSheetSortMode] = useState<'distance' | 'latest' | 'score'>('distance');
  const [sheetDragOffset, setSheetDragOffset] = useState(0);
  const [isSheetDragging, setIsSheetDragging] = useState(false);
  const [mapViewportHeight, setMapViewportHeight] = useState<number>(680);
  const previousSheetModeRef = useRef<'collapsed' | 'half' | 'full'>('collapsed');
  const sheetListScrollRef = useRef<HTMLDivElement | null>(null);
  const sheetDragStateRef = useRef<{
    active: boolean;
    startY: number;
    currentY: number;
    startTime: number;
    moved: boolean;
  }>({ active: false, startY: 0, currentY: 0, startTime: 0, moved: false });
  const suppressSheetClickRef = useRef(false);
  const [showMySpecimenPins, setShowMySpecimenPins] = useState(true);
  const [showCommunityMemos, setShowCommunityMemos] = useState(true);
  const [recordViewFilter, setRecordViewFilter] = useState<'all' | 'mine' | 'others'>('all');
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);

  // Community Modals States
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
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
  const [activeProfileInitialTab, setActiveProfileInitialTab] = useState<'memos' | 'badges'>('memos');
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
  const [soonOpenFeature, setSoonOpenFeature] = useState<SoonOpenFeatureKey | null>(null);

  const [stage2Tick, setStage2Tick] = useState(0);
  useEffect(() => {
    const handleToggle = () => setStage2Tick((n) => n + 1);
    window.addEventListener('moalog:stage2-toggled', handleToggle);
    return () => window.removeEventListener('moalog:stage2-toggled', handleToggle);
  }, []);

  const { under14, communityActive, rankingActive } = useMemo(
    () => getAppFeatureFlags(userAccount),
    [userAccount, stage2Tick]
  );

  useEffect(() => {
    if (!communityActive && recordViewFilter === 'others') {
      setRecordViewFilter('all');
      setShowMySpecimenPins(true);
      setShowCommunityMemos(true);
    }
  }, [communityActive, recordViewFilter]);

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
  const primaryMapCatId = personaToMapCat[activePersonaKey] || null;

  const orderedMapCategories = useMemo(() => {
    const nonAll = BASE_MAP_CATEGORY_FILTERS.filter((c) => c.id !== 'all');
    let sorted = [...nonAll];
    if (primaryMapCatId) {
      const idx = sorted.findIndex((c) => c.id === primaryMapCatId);
      if (idx > -1) {
        const [matched] = sorted.splice(idx, 1);
        sorted.unshift(matched);
      }
    }
    return [
      BASE_MAP_CATEGORY_FILTERS[0], // 'all' (전체)
      ...sorted,
    ];
  }, [primaryMapCatId]);

  const titleInfo = useMemo(
    () => getExplorerTitleInfo(specimens, userStats, userAccount),
    [specimens, userStats, userAccount]
  );

  const unitSystem = userStats?.unitSystem || 'metric';
  const activeRegion = useMemo(
    () => detectRegionContext(viewportCenter.lat, viewportCenter.lng),
    [viewportCenter.lat, viewportCenter.lng]
  );

  // Unblocked & filtered Community Memos (Stage 1: show only user's own memos while keeping Stage 2 logic intact)
  const visibleMemos = useMemo(() => {
    if (!showCommunityMemos) return [];
    const q = effectiveQuery.trim();
    const allowOverseas = isExplicitOverseasQuery(q) || !activeRegion.isKorea;
    return communityMemos
      .filter((m) => !blockedUserIds.includes(m.authorId))
      .filter((m) => communityActive || m.authorId === 'me')
      .filter((m) => {
        if (recordViewFilter === 'mine') return m.authorId === 'me';
        if (recordViewFilter === 'others') return m.authorId !== 'me';
        return true;
      })
      .filter((m) => m.visibility !== 'private' || m.authorId === 'me')
      .filter((m) => matchesMapCategory(m.category, selectedMapCategory))
      .filter((m) => {
        if (!q) return true;
        if (!allowOverseas && !isMemoInKorea(m)) return false;
        return matchesRegionOrText(
          `${m.speciesKoreanName} ${m.speciesScientificName} ${getSpeciesTaxonomyCategoryLabel(m.category)} ${m.placeName} ${m.regionLabel} ${m.memoText} ${m.authorName}`,
          q
        );
      })
      .map((m) => ({
        ...m,
        comments: m.comments.filter((c) => !blockedUserIds.includes(c.authorId)),
      }));
  }, [
    communityMemos,
    blockedUserIds,
    showCommunityMemos,
    communityActive,
    recordViewFilter,
    selectedMapCategory,
    effectiveQuery,
    activeRegion.isKorea,
  ]);

  const allUnblockedMemos = useMemo(
    () =>
      communityMemos
        .filter((m) => !blockedUserIds.includes(m.authorId))
        .filter((m) => communityActive || m.authorId === 'me')
        .filter((m) => m.visibility !== 'private' || m.authorId === 'me'),
    [communityMemos, blockedUserIds, communityActive]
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
      bio: userStats?.profileBio?.trim()
        ? userStats.profileBio.trim()
        : under14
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
    [userAccount, userStats?.profileBio, under14, titleInfo.activeTitle, currentPersona, communityMemos, collectedSpecimens.length, radarCenter.name]
  );

  const activeProfile: ExplorerProfile | null = useMemo(() => {
    if (!activeProfileId) return null;
    if (activeProfileId === 'me') return ownProfile;
    return INITIAL_EXPLORER_PROFILES[activeProfileId] || null;
  }, [activeProfileId, ownProfile]);

  const openExplorerProfile = (explorerId: string, tab: 'memos' | 'badges' = 'memos') => {
    setActiveProfileInitialTab(tab);
    setActiveProfileId(explorerId);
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
    if (recordViewFilter === 'others') return [];
    const q = effectiveQuery.trim();
    const allowOverseas = isExplicitOverseasQuery(q) || !activeRegion.isKorea;
    return specimenGpsPoints
      .filter((pt) => matchesMapCategory(pt.specimen.category, selectedMapCategory))
      .filter((pt) => {
        if (!q) return true;
        const sp = pt.specimen;
        if (!allowOverseas && !isSpecimenInKorea(sp, pt.lat, pt.lng)) return false;
        return matchesRegionOrText(
          `${sp.koreanName || ''} ${sp.scientificName || ''} ${getSpeciesTaxonomyCategoryLabel(sp.category)} ${sp.habitatType || ''} ${pt.regionTag || ''} ${sp.locationCoord?.city || ''} ${sp.locationCoord?.district || ''} ${sp.locationCoord?.name || ''}`,
          q
        );
      });
  }, [specimenGpsPoints, recordViewFilter, selectedMapCategory, effectiveQuery, activeRegion.isKorea]);

  const matchingHotspotsForQuery = useMemo(() => {
    const q = effectiveQuery.trim();
    if (!q) return [];
    if (classifySearchIntent(q, BIOBLITZ_HOTSPOTS) !== 'place') return [];
    const allowOverseas = isExplicitOverseasQuery(q) || !activeRegion.isKorea;
    return BIOBLITZ_HOTSPOTS.filter((h) => allowOverseas || isPlaceInKorea(h)).filter((h) =>
      matchesRegionOrText(`${h.name} ${h.description} ${h.habitatType}`, q)
    );
  }, [effectiveQuery, activeRegion.isKorea]);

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
      tapTolerance: 16,
      bounceAtZoomLimits: false,
      zoomSnap: 0.5,
    });

    const tileServer = TILE_SERVERS[mapLayer];
    const tileLayer = L.tileLayer(tileServer.url, {
      maxZoom: tileServer.maxZoom,
    }).addTo(map);

    const radarGroup = L.layerGroup().addTo(map);
    const communityGroup = L.layerGroup().addTo(map);
    const markersGroup = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;
    tileLayerRef.current = tileLayer;
    radarGroupRef.current = radarGroup;
    communityGroupRef.current = communityGroup;
    markersGroupRef.current = markersGroup;

    map.on('zoomend', () => {
      setMapZoom(map.getZoom());
    });

    map.on('moveend', () => {
      const center = map.getCenter();
      setViewportCenter({ lat: center.lat, lng: center.lng });
      if (pendingBoundsSyncRef.current) {
        pendingBoundsSyncRef.current = false;
        if (boundsFallbackTimerRef.current) {
          window.clearTimeout(boundsFallbackTimerRef.current);
          boundsFallbackTimerRef.current = null;
        }
        syncScopedBoundsFromMap(map);
      }
    });

    map.on('click', () => {
      setSelectedPinSpecimen(null);
      setSelectedPinMemo(null);
      setActiveClusterArea(null);
    });

    const syncViewportHeight = () => {
      if (mapContainerRef.current && mapContainerRef.current.clientHeight > 0) {
        setMapViewportHeight(mapContainerRef.current.clientHeight);
      }
    };
    syncViewportHeight();

    if (mapContainerRef.current.clientWidth > 0 && mapContainerRef.current.clientHeight > 0) {
      hasInitializedBoundsRef.current = true;
      syncScopedBoundsFromMap(map);
    }

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && mapContainerRef.current
        ? new ResizeObserver(() => {
            syncViewportHeight();
            map.invalidateSize({ pan: false });
            if (
              !hasInitializedBoundsRef.current &&
              mapContainerRef.current &&
              mapContainerRef.current.clientWidth > 0 &&
              mapContainerRef.current.clientHeight > 0
            ) {
              hasInitializedBoundsRef.current = true;
              syncScopedBoundsFromMap(map);
            }
          })
        : null;
    if (resizeObserver && mapContainerRef.current) {
      resizeObserver.observe(mapContainerRef.current);
    }

    return () => {
      if (boundsFallbackTimerRef.current) {
        window.clearTimeout(boundsFallbackTimerRef.current);
        boundsFallbackTimerRef.current = null;
      }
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

    const showZoomPinLabels = mapZoom >= 15;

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
            });
          }
        });
      }

      clusterBuckets.forEach((bucket, bucketKey) => {
        const centerLat = bucket.latSum / bucket.count;
        const centerLng = bucket.lngSum / bucket.count;

        // Render clean minimal pins without text labels or loud badges when zoomed out
        if (bucket.count === 1) {
          if (bucket.memos.length === 1) {
            const memo = bucket.memos[0];
            const isSelected = selectedPinMemo?.id === memo.id;
            const pinStyle = getCategoryPinStyle(memo.category);
            const isOwnMemo = memo.authorId === 'me';
            const isPrivateMemo = memo.visibility === 'private';
            const iconHtml = memo.isProtectedSpecies
              ? `
                <div class="min-w-[44px] min-h-[44px] -translate-x-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer">
                  <div class="w-8 h-8 rounded-full bg-[#202320] text-white text-[13px] shadow-md border border-[#c4eb43]/80 flex items-center justify-center ${
                    isSelected ? 'ring-3 ring-[#c4eb43] scale-110' : ''
                  }">
                    <span>🛡️</span>
                  </div>
                </div>
              `
              : `
                <div class="relative flex flex-col items-center cursor-pointer transition-transform duration-200 ${
                  isSelected ? 'scale-115 z-50' : 'hover:scale-110 z-20'
                }">
                  <div style="border-color: ${isSelected ? '#202320' : isOwnMemo ? '#6d8911' : pinStyle.border};" class="w-8 h-8 rounded-full shadow-[0_3px_10px_rgba(0,0,0,0.16)] flex items-center justify-center bg-white border-2 relative ${
                    isOwnMemo ? 'ring-2 ring-[#c4eb43]/70' : ''
                  }">
                    <span class="text-[15px] leading-none">${pinStyle.emoji}</span>
                    ${
                      isPrivateMemo
                        ? '<span class="absolute -top-1 -left-1 w-3.5 h-3.5 rounded-full bg-[#202320] text-[#fde68a] text-[8px] flex items-center justify-center border border-white">🔒</span>'
                        : ''
                    }
                  </div>
                  <div style="border-top-color: ${isSelected ? '#202320' : isOwnMemo ? '#6d8911' : pinStyle.border};" class="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-t-[5px] -mt-[1px]"></div>
                </div>
              `;
            const icon = L.divIcon({
              html: iconHtml,
              className: memo.isProtectedSpecies ? 'custom-protected-zone-badge' : 'custom-community-memo-pin',
              iconSize: memo.isProtectedSpecies ? [0, 0] : [36, 40],
              iconAnchor: memo.isProtectedSpecies ? [0, 0] : [18, 40],
            });
            const marker = L.marker([memo.lat, memo.lng], { icon });
            marker.on('click', () => {
              setActiveClusterArea(null);
              setSelectedPinSpecimen(null);
              setSelectedPinMemo(memo);
              mapInstanceRef.current?.flyTo([memo.lat, memo.lng], Math.max(15, mapZoom), { duration: 0.55 });
            });
            communityGroup.addLayer(marker);
            return;
          }

          if (bucket.specimens.length === 1) {
            const sp = bucket.specimens[0];
            const isSelected = selectedPinSpecimen?.id === sp.id;
            const pinStyle = getCategoryPinStyle(sp.category);
            const icon = L.divIcon({
              html: `
                <div class="relative flex flex-col items-center cursor-pointer transition-transform duration-200 ${
                  isSelected ? 'scale-115 z-50' : 'hover:scale-110 z-20'
                }">
                  <div style="border-color: ${isSelected ? '#202320' : '#6d8911'};" class="w-8 h-8 rounded-full shadow-[0_3px_10px_rgba(0,0,0,0.16)] flex items-center justify-center bg-white border-2 ring-2 ring-[#c4eb43]/75 relative">
                    <span class="text-[15px] leading-none">${pinStyle.emoji}</span>
                  </div>
                  <div style="border-top-color: ${isSelected ? '#202320' : '#6d8911'};" class="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-t-[5px] -mt-[1px]"></div>
                </div>
              `,
              className: 'custom-specimen-pin',
              iconSize: [36, 40],
              iconAnchor: [18, 40],
            });
            const marker = L.marker([centerLat, centerLng], { icon });
            marker.on('click', () => {
              setActiveClusterArea(null);
              setSelectedPinMemo(null);
              setSelectedPinSpecimen(sp);
              mapInstanceRef.current?.flyTo([centerLat, centerLng], Math.max(15, mapZoom), { duration: 0.55 });
            });
            communityGroup.addLayer(marker);
            return;
          }
        }

        const clusterIcon = L.divIcon({
          html: `
            <div class="w-10 h-10 rounded-full bg-[#202320] text-white border-2 border-white shadow-[0_4px_14px_rgba(0,0,0,0.22)] flex items-center justify-center text-[12px] font-bold cursor-pointer hover:scale-110 transition-transform tabular-nums">
              ${bucket.count}
            </div>
          `,
          className: 'custom-cluster-pin',
          iconSize: [44, 44],
          iconAnchor: [22, 22],
        });

        const marker = L.marker([centerLat, centerLng], { icon: clusterIcon });
        marker.on('click', () => {
          const clusterId = `cluster-${bucketKey}`;
          setSelectedPinSpecimen(null);
          setSelectedPinMemo(null);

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
          });
        });
        communityGroup.addLayer(marker);
      });
      return;
    }

    // Spread overlapping non-protected memo pins into a micro-ring when zoomed in (>= 14)
    const memoBuckets = new Map<string, number>();
    const memoBucketTotals = new Map<string, number>();
    visibleMemos.forEach((m) => {
      if (m.isProtectedSpecies) return;
      const cell = `${m.lat.toFixed(4)}_${m.lng.toFixed(4)}`;
      memoBucketTotals.set(cell, (memoBucketTotals.get(cell) || 0) + 1);
    });

    visibleMemos.forEach((memo) => {
      const isSelected = selectedPinMemo?.id === memo.id;

      // Protected species ALWAYS hide exact locations with a ~1.5km protection zone
      const isOwnMemo = memo.authorId === 'me';
      const isPrivateMemo = memo.visibility === 'private';
      if (memo.isProtectedSpecies) {
        // Count overlapping protected records at this approximate coordinate cell for micro-spreading
        const pCell = `${memo.lat.toFixed(3)}_${memo.lng.toFixed(3)}`;
        // We calculate spread index for protected memos as well
        const pCellTotal = visibleMemos.filter(
          (m) => m.isProtectedSpecies && `${m.lat.toFixed(3)}_${m.lng.toFixed(3)}` === pCell
        ).length;
        const pCellIdx = visibleMemos
          .filter((m) => m.isProtectedSpecies && `${m.lat.toFixed(3)}_${m.lng.toFixed(3)}` === pCell)
          .findIndex((m) => m.id === memo.id);

        let pLat = memo.lat;
        let pLng = memo.lng;
        if (pCellTotal > 1 && pCellIdx >= 0) {
          const pAngle = (pCellIdx / pCellTotal) * Math.PI * 2;
          const pSpread = 0.0035; // ~350m offset ring
          pLat += Math.cos(pAngle) * pSpread;
          pLng += Math.sin(pAngle) * pSpread;
        }

        const protectionZone = L.circle([pLat, pLng], {
          radius: 1200,
          color: '#6d8911',
          weight: 1.5,
          dashArray: '5, 5',
          fillColor: '#c4eb43',
          fillOpacity: isSelected ? 0.25 : 0.08,
        });
        protectionZone.on('click', () => {
          setSelectedPinSpecimen(null);
          setSelectedPinMemo(memo);
          mapInstanceRef.current?.flyTo([pLat, pLng], Math.max(15, mapZoom), { duration: 0.55 });
        });
        communityGroup.addLayer(protectionZone);

        const zoneBadgeIcon = L.divIcon({
          html: `
            <div class="min-w-[44px] min-h-[44px] -translate-x-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer">
              <div class="inline-flex px-2.5 py-1 rounded-full bg-[#202320] text-white text-[10px] font-bold shadow-md border border-[#c4eb43]/80 items-center gap-1 whitespace-nowrap ${
                isSelected ? 'ring-3 ring-[#c4eb43] scale-110' : ''
              }">
                <span>🛡️</span>
                ${isPrivateMemo ? '<span>🔒</span>' : ''}
                <span class="max-w-[132px] truncate">${
                  showZoomPinLabels || isSelected
                    ? `${memo.speciesKoreanName} · 보호`
                    : '보호구역'
                }</span>
              </div>
            </div>
          `,
          className: 'custom-protected-zone-badge',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const badgeMarker = L.marker([pLat, pLng], { icon: zoneBadgeIcon });
        badgeMarker.on('click', () => {
          setSelectedPinSpecimen(null);
          setSelectedPinMemo(memo);
          mapInstanceRef.current?.flyTo([pLat, pLng], Math.max(15, mapZoom), { duration: 0.55 });
        });
        communityGroup.addLayer(badgeMarker);
        return;
      }

      const cell = `${memo.lat.toFixed(4)}_${memo.lng.toFixed(4)}`;
      const cellTotal = memoBucketTotals.get(cell) || 1;
      const cellIdx = memoBuckets.get(cell) || 0;
      memoBuckets.set(cell, cellIdx + 1);
      let renderLat = memo.lat;
      let renderLng = memo.lng;
      if (cellTotal > 1) {
        const angle = (cellIdx / cellTotal) * Math.PI * 2;
        const spreadRadius = 0.00024;
        renderLat += Math.cos(angle) * spreadRadius;
        renderLng += Math.sin(angle) * spreadRadius;
      }

      const pinStyle = getCategoryPinStyle(memo.category);
      const pinBorder = isSelected ? '#202320' : isOwnMemo ? '#6d8911' : pinStyle.border;
      const iconHtml = `
        <div class="relative flex flex-col items-center cursor-pointer transition-transform duration-200 ${
          isSelected ? 'scale-115 z-50' : 'hover:scale-108 z-20'
        }">
          <div style="border-color: ${pinBorder};" class="w-9 h-9 rounded-full shadow-[0_3px_10px_rgba(0,0,0,0.16)] flex items-center justify-center bg-white border-2 relative ${
            isOwnMemo ? 'ring-2 ring-[#c4eb43]/80' : ''
          }">
            <span class="text-[17px] leading-none">${pinStyle.emoji}</span>
            ${
              isPrivateMemo
                ? '<span class="absolute -top-1 -left-1 w-3.5 h-3.5 rounded-full bg-[#202320] text-[#fde68a] text-[8px] flex items-center justify-center border border-white shadow-2xs">🔒</span>'
                : ''
            }
          </div>
          <div style="border-top-color: ${pinBorder};" class="w-0 h-0 border-l-[4.5px] border-l-transparent border-r-[4.5px] border-r-transparent border-t-[5.5px] -mt-[1px]"></div>
          ${
            isSelected
              ? `<span class="mt-1 px-2 py-0.5 rounded-md bg-[#202320] text-white text-[10.5px] font-bold shadow-md whitespace-nowrap max-w-[140px] truncate">${isPrivateMemo ? '🔒 ' : ''}${memo.speciesKoreanName}</span>`
              : showZoomPinLabels
              ? `<span class="mt-0.5 px-1.5 py-[1px] rounded-md bg-white/92 backdrop-blur-[2px] text-[#202320] border border-black/10 text-[10.5px] font-bold shadow-xs whitespace-nowrap max-w-[104px] truncate">${memo.speciesKoreanName}</span>`
              : ''
          }
        </div>
      `;

      const customIcon = L.divIcon({
        html: iconHtml,
        className: 'custom-community-memo-pin',
        iconSize: [40, 44],
        iconAnchor: [20, 44],
      });

      const marker = L.marker([renderLat, renderLng], { icon: customIcon, zIndexOffset: isSelected ? 500 : 100 });
      marker.on('click', () => {
        setSelectedPinSpecimen(null);
        setSelectedPinMemo(memo);
        mapInstanceRef.current?.flyTo([renderLat, renderLng], Math.max(15, mapZoom), { duration: 0.55 });
      });
      communityGroup.addLayer(marker);
    });
  }, [
    visibleMemos,
    filteredPoints,
    showMySpecimenPins,
    selectedPinMemo,
    selectedPinSpecimen,
    hideProtectedLocations,
    mapZoom,
  ]);

  // Render My Specimen Pins on Map
  useEffect(() => {
    if (!mapInstanceRef.current || !markersGroupRef.current) return;
    const markersGroup = markersGroupRef.current;
    markersGroup.clearLayers();

    if (!showMySpecimenPins || mapZoom < 14 || filteredPoints.length === 0) return;

    const showZoomPinLabels = mapZoom >= 15;
    const spBuckets = new Map<string, number>();
    const spTotals = new Map<string, number>();
    filteredPoints.forEach((pt) => {
      if (pt.isProtected) return;
      const cell = `${pt.lat.toFixed(4)}_${pt.lng.toFixed(4)}`;
      spTotals.set(cell, (spTotals.get(cell) || 0) + 1);
    });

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
          setSelectedPinSpecimen(sp);
          mapInstanceRef.current?.flyTo([pt.lat, pt.lng], Math.max(15, mapZoom), { duration: 0.55 });
        });
        markersGroup.addLayer(protectionZone);

        const zoneBadgeIcon = L.divIcon({
          html: `
            <div class="min-w-[44px] min-h-[44px] -translate-x-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer">
              <div class="inline-flex px-2.5 py-1 rounded-full bg-[#202320] text-white text-[10px] font-bold shadow-md border border-[#c4eb43]/80 items-center gap-1 whitespace-nowrap ${
                isSelected ? 'ring-3 ring-[#c4eb43] scale-110' : ''
              }">
                <span>🛡️</span>
                <span class="max-w-[132px] truncate">${
                  showZoomPinLabels || isSelected
                    ? `${sp.koreanName} · 보호`
                    : '보호구역'
                }</span>
              </div>
            </div>
          `,
          className: 'custom-protected-specimen-badge',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const marker = L.marker([pt.lat, pt.lng], { icon: zoneBadgeIcon });
        marker.on('click', () => {
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(sp);
          mapInstanceRef.current?.flyTo([pt.lat, pt.lng], Math.max(15, mapZoom), { duration: 0.55 });
        });
        markersGroup.addLayer(marker);
        return;
      }

      const cell = `${pt.lat.toFixed(4)}_${pt.lng.toFixed(4)}`;
      const cellTotal = spTotals.get(cell) || 1;
      const cellIdx = spBuckets.get(cell) || 0;
      spBuckets.set(cell, cellIdx + 1);
      let renderLat = pt.lat;
      let renderLng = pt.lng;
      if (cellTotal > 1) {
        const angle = (cellIdx / cellTotal) * Math.PI * 2 + 1.0;
        const spreadRadius = 0.00022;
        renderLat += Math.cos(angle) * spreadRadius;
        renderLng += Math.sin(angle) * spreadRadius;
      }

      const pinBorder = isSelected ? '#202320' : '#6d8911';
      const iconHtml = `
        <div class="relative flex flex-col items-center cursor-pointer transition-transform duration-200 ${
          isSelected ? 'scale-115 z-50' : 'hover:scale-108 z-10'
        }">
          <div style="border-color: ${pinBorder};" class="w-9 h-9 rounded-full shadow-[0_3px_10px_rgba(0,0,0,0.16)] flex items-center justify-center bg-white border-2 ring-2 ring-[#c4eb43]/80 relative">
            <span class="text-[17px] leading-none">${pinStyle.emoji}</span>
          </div>
          <div style="border-top-color: ${pinBorder};" class="w-0 h-0 border-l-[4.5px] border-l-transparent border-r-[4.5px] border-r-transparent border-t-[5.5px] -mt-[1px]"></div>
          ${
            isSelected
              ? `<span class="mt-1 px-2 py-0.5 rounded-md bg-[#202320] text-white text-[10.5px] font-bold shadow-md whitespace-nowrap max-w-[140px] truncate">${sp.koreanName}</span>`
              : showZoomPinLabels
              ? `<span class="mt-0.5 px-1.5 py-[1px] rounded-md bg-white/92 backdrop-blur-[2px] text-[#202320] border border-black/10 text-[10.5px] font-bold shadow-xs whitespace-nowrap max-w-[104px] truncate">${sp.koreanName}</span>`
              : ''
          }
        </div>
      `;

      const customIcon = L.divIcon({
        html: iconHtml,
        className: 'custom-specimen-pin',
        iconSize: [40, 44],
        iconAnchor: [20, 44],
      });

      const marker = L.marker([renderLat, renderLng], { icon: customIcon, zIndexOffset: isSelected ? 500 : 120 });
      marker.on('click', () => {
        setSelectedPinMemo(null);
        setSelectedPinSpecimen(sp);
        mapInstanceRef.current?.flyTo([renderLat, renderLng], Math.max(15, mapZoom), { duration: 0.55 });
      });

      markersGroup.addLayer(marker);
    });
  }, [filteredPoints, selectedPinSpecimen, mapZoom, showMySpecimenPins]);

  const handleSelectHotspot = (hotspot: BioBlitzCenter) => {
    setRadarCenter(hotspot);
    setViewportCenter({ lat: hotspot.lat, lng: hotspot.lng });
    if (mapInstanceRef.current) {
      scheduleBoundsSyncAfterFlight(mapInstanceRef.current);
      mapInstanceRef.current.flyTo([hotspot.lat, hotspot.lng], Math.max(14, mapZoom), { duration: 0.9 });
    }
  };

  const handleApplySearchToMap = (rawQuery: string) => {
    const q = rawQuery.trim();
    handleQueryChange(q);
    setSelectedPinMemo(null);
    setSelectedPinSpecimen(null);
    setActiveClusterArea(null);
    if (!q) {
      setSheetMode('collapsed');
      return;
    }

    const allowOverseas = isExplicitOverseasQuery(q) || !activeRegion.isKorea;
    const isPlaceQuery = classifySearchIntent(q, BIOBLITZ_HOTSPOTS) === 'place';
    const matchedHotspots = isPlaceQuery
      ? BIOBLITZ_HOTSPOTS.filter((h) => allowOverseas || isPlaceInKorea(h)).filter((h) =>
          matchesRegionOrText(`${h.name} ${h.description} ${h.habitatType}`, q)
        )
      : [];
    const matchedMemos = showCommunityMemos
      ? allUnblockedMemos
          .filter((m) => matchesMapCategory(m.category, selectedMapCategory))
          .filter((m) => allowOverseas || isMemoInKorea(m))
          .filter((m) =>
            matchesRegionOrText(
              `${m.speciesKoreanName} ${m.speciesScientificName} ${getSpeciesTaxonomyCategoryLabel(m.category)} ${m.placeName} ${m.regionLabel} ${m.memoText} ${m.authorName}`,
              q
            )
          )
      : [];
    const matchedSpecimens =
      showMySpecimenPins && recordViewFilter !== 'others'
        ? specimenGpsPoints
            .filter((pt) => matchesMapCategory(pt.specimen.category, selectedMapCategory))
            .filter((pt) => allowOverseas || isSpecimenInKorea(pt.specimen, pt.lat, pt.lng))
            .filter((pt) => {
              const sp = pt.specimen;
              return matchesRegionOrText(
                `${sp.koreanName || ''} ${sp.scientificName || ''} ${getSpeciesTaxonomyCategoryLabel(sp.category)} ${sp.habitatType || ''} ${pt.regionTag || ''} ${sp.locationCoord?.city || ''} ${sp.locationCoord?.district || ''} ${sp.locationCoord?.name || ''}`,
                q
              );
            })
        : [];

    const coords: [number, number][] = [
      ...matchedHotspots.map((h): [number, number] => [h.lat, h.lng]),
      ...matchedMemos.map((m): [number, number] => [m.lat, m.lng]),
      ...matchedSpecimens.map((pt): [number, number] => [pt.lat, pt.lng]),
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
      scheduleBoundsSyncAfterFlight(mapInstanceRef.current);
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
    setSheetSortMode('score');
    setSheetMode('half');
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
    const region = detectRegionContext(center.lat, center.lng);
    const nearbyLabel =
      closestHotspot && minKm <= 2.5
        ? `${closestHotspot.name} 주변`
        : `${region.countryLabel} · 현재 영역`;
    const nextCenter: BioBlitzCenter = {
      id: closestHotspot && minKm <= 2.5 ? closestHotspot.id : 'map-viewport-center',
      name: nearbyLabel,
      description: `${center.lat.toFixed(4)}°, ${center.lng.toFixed(4)}°`,
      lat: center.lat,
      lng: center.lng,
      habitatType: `${region.countryLabel} · 현재 지도 영역`,
    };
    setRadarCenter(nextCenter);
    setViewportCenter({ lat: center.lat, lng: center.lng });

    const nextBounds = syncScopedBoundsFromMap(map);
    const memoCountInArea = visibleMemos.filter((m) => isCoordInBounds(m.lat, m.lng, nextBounds)).length;
    const specimenCountInArea =
      showMySpecimenPins && recordViewFilter !== 'others'
        ? filteredPoints.filter((pt) => isCoordInBounds(pt.lat, pt.lng, nextBounds)).length
        : 0;
    const nextCount = memoCountInArea + specimenCountInArea;

    if (nextCount > 0) {
      onShowToast?.(`${nearbyLabel}에서 탐험 기록 ${nextCount}건을 불러왔어요.`);
    } else {
      onShowToast?.('이 지도 영역에는 아직 기록이 없어요. 지도를 넓혀보세요.');
    }
  };

  const handleWidenMapArea = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const nextZoom = Math.max(2, map.getZoom() - 2);
    scheduleBoundsSyncAfterFlight(map);
    map.setZoom(nextZoom, { animate: true });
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
          scheduleBoundsSyncAfterFlight(mapInstanceRef.current);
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
    if (!communityActive) {
      setSoonOpenFeature('community');
      return;
    }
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

  const handleOpenOwnSpecimenBySpecies = (speciesName: string, specimenId?: string) => {
    const matched = collectedSpecimens.find(
      (s) => (specimenId && s.id === specimenId) || s.koreanName === speciesName
    );
    if (!matched) {
      onShowToast?.('내 도감에 수집된 생물만 상세 도감을 볼 수 있어요.');
      return;
    }
    setActiveMemoDetailId(null);
    onSelectSpecimen(matched);
  };

  const getSpecimenGradeForMemo = (memo: CommunityMemo) => {
    const matched = specimens.find(
      (s) => (memo.specimenId && s.id === memo.specimenId) || s.koreanName === memo.speciesKoreanName
    );
    return getScoreGradeBadge(matched?.observations?.[0]?.photoScore);
  };

  const sortedMemos = useMemo(() => {
    const withDist = visibleMemos
      .filter((memo) => isCoordInBounds(memo.lat, memo.lng, scopedBounds))
      .map((memo) => ({
        memo,
        distanceKm: getHaversineDistanceKm(radarCenter.lat, radarCenter.lng, memo.lat, memo.lng),
      }));
    if (sheetSortMode === 'distance') {
      withDist.sort((a, b) => a.distanceKm - b.distanceKm);
    }
    return withDist;
  }, [visibleMemos, scopedBounds, radarCenter, sheetSortMode]);

  const sortedPoints = useMemo(() => {
    if (!showMySpecimenPins || recordViewFilter === 'others') return [];
    const list = filteredPoints.filter((pt) => isCoordInBounds(pt.lat, pt.lng, scopedBounds));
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
  }, [filteredPoints, scopedBounds, showMySpecimenPins, recordViewFilter, sheetSortMode]);

  type PinDeckItem =
    | { kind: 'memo'; key: string; memo: CommunityMemo; lat: number; lng: number; distanceKm: number; sortDateKey: string; score: number }
    | { kind: 'specimen'; key: string; specimen: Specimen; lat: number; lng: number; distanceKm: number; sortDateKey: string; score: number };

  const pinDeck: PinDeckItem[] = useMemo(() => {
    const items: PinDeckItem[] = [];
    sortedMemos.forEach(({ memo, distanceKm }) => {
      items.push({
        kind: 'memo',
        key: `memo-${memo.id}`,
        memo,
        lat: memo.lat,
        lng: memo.lng,
        distanceKm,
        sortDateKey: memo.createdAt || '',
        score: getMemoScore(memo, collectedSpecimens),
      });
    });
    sortedPoints.forEach((pt) => {
      items.push({
        kind: 'specimen',
        key: `sp-${pt.specimen.id}`,
        specimen: pt.specimen,
        lat: pt.lat,
        lng: pt.lng,
        distanceKm: pt.distanceKm,
        sortDateKey: pt.specimen.observations?.[0]?.date || '',
        score: getSpecimenBestScore(pt.specimen),
      });
    });
    if (sheetSortMode === 'distance') {
      items.sort((a, b) => a.distanceKm - b.distanceKm);
    } else if (sheetSortMode === 'score') {
      items.sort((a, b) => b.score - a.score || a.distanceKm - b.distanceKm);
    } else {
      items.sort((a, b) => b.sortDateKey.localeCompare(a.sortDateKey));
    }
    return items;
  }, [sortedMemos, sortedPoints, sheetSortMode, collectedSpecimens]);

  const activePinDeckIndex = useMemo(() => {
    if (selectedPinMemo) {
      return pinDeck.findIndex((item) => item.kind === 'memo' && item.memo.id === selectedPinMemo.id);
    }
    if (selectedPinSpecimen) {
      return pinDeck.findIndex(
        (item) => item.kind === 'specimen' && item.specimen.id === selectedPinSpecimen.id
      );
    }
    return -1;
  }, [pinDeck, selectedPinMemo, selectedPinSpecimen]);

  const activatePinDeckItem = (targetItem: PinDeckItem, options?: { flyTo?: boolean }) => {
    if (targetItem.kind === 'memo') {
      setSelectedPinSpecimen(null);
      setSelectedPinMemo(targetItem.memo);
    } else {
      setSelectedPinMemo(null);
      setSelectedPinSpecimen(targetItem.specimen);
    }
    if (options?.flyTo !== false) {
      mapInstanceRef.current?.flyTo([targetItem.lat, targetItem.lng], Math.max(15, mapZoom), {
        duration: 0.55,
      });
    }
  };

  const handleOpenPinDeckItemDetail = (item: PinDeckItem) => {
    if (item.kind === 'specimen') {
      onSelectSpecimen(item.specimen);
      return;
    }
    setActiveMemoDetailId(item.memo.id);
    setSelectedPinMemo(null);
  };

  // Position horizontal carousel immediately on open/pin-click; animate smoothly ONLY when tapping an adjacent card
  useLayoutEffect(() => {
    if (activePinDeckIndex < 0 || !pinCarouselRef.current) return;
    if (isScrollDrivenSelectionRef.current) {
      isScrollDrivenSelectionRef.current = false;
      return;
    }
    const container = pinCarouselRef.current;
    const cardEl = container.children[activePinDeckIndex] as HTMLElement | undefined;
    if (!cardEl) return;
    const targetLeft = Math.max(0, cardEl.offsetLeft - (container.clientWidth - cardEl.clientWidth) / 2);
    const useSmooth = shouldSmoothScrollCarouselRef.current;
    shouldSmoothScrollCarouselRef.current = false;

    if (Math.abs(container.scrollLeft - targetLeft) < 4) return;

    isProgrammaticCarouselScrollRef.current = true;
    container.scrollTo({
      left: targetLeft,
      behavior: useSmooth ? 'smooth' : 'auto',
    });
    const timer = window.setTimeout(
      () => {
        isProgrammaticCarouselScrollRef.current = false;
      },
      useSmooth ? 320 : 60
    );
    return () => window.clearTimeout(timer);
  }, [activePinDeckIndex]);

  const handlePinCarouselScroll = () => {
    if (isProgrammaticCarouselScrollRef.current || !pinCarouselRef.current || pinDeck.length <= 1) {
      return;
    }
    if (pinCarouselScrollTimerRef.current) {
      window.clearTimeout(pinCarouselScrollTimerRef.current);
    }
    pinCarouselScrollTimerRef.current = window.setTimeout(() => {
      const container = pinCarouselRef.current;
      if (!container) return;
      const viewportMid = container.scrollLeft + container.clientWidth / 2;
      let closestIdx = activePinDeckIndex;
      let minDist = Infinity;
      Array.from(container.children).forEach((child, idx) => {
        const el = child as HTMLElement;
        const elMid = el.offsetLeft + el.clientWidth / 2;
        const d = Math.abs(elMid - viewportMid);
        if (d < minDist) {
          minDist = d;
          closestIdx = idx;
        }
      });
      if (closestIdx >= 0 && closestIdx < pinDeck.length && closestIdx !== activePinDeckIndex) {
        isScrollDrivenSelectionRef.current = true;
        activatePinDeckItem(pinDeck[closestIdx], { flyTo: true });
      }
    }, 95);
  };

  const handleSelectPinFromDrawer = (
    target:
      | { kind: 'memo'; memo: CommunityMemo }
      | { kind: 'specimen'; specimen: Specimen; lat: number; lng: number }
  ) => {
    previousSheetModeRef.current = sheetMode === 'full' ? 'half' : sheetMode;
    if (target.kind === 'memo') {
      setSelectedPinSpecimen(null);
      setSelectedPinMemo(target.memo);
      mapInstanceRef.current?.flyTo([target.memo.lat, target.memo.lng], Math.max(15, mapZoom), {
        duration: 0.6,
      });
    } else {
      setSelectedPinMemo(null);
      setSelectedPinSpecimen(target.specimen);
      mapInstanceRef.current?.flyTo([target.lat, target.lng], Math.max(15, mapZoom), {
        duration: 0.6,
      });
    }
  };

  const handleClosePinPreview = () => {
    setSelectedPinMemo(null);
    setSelectedPinSpecimen(null);
    setSheetMode(previousSheetModeRef.current);
  };

  const handleResetMapFilters = () => {
    setSelectedMapCategory('all');
    setRecordViewFilter('all');
    setShowMySpecimenPins(true);
    setShowCommunityMemos(true);
    handleQueryChange('');
  };

  const hasScopeOrTypeFilter =
    recordViewFilter !== 'all' || !showMySpecimenPins || !showCommunityMemos;

  const handleSelectRecordAuthorScope = (scope: 'all' | 'mine' | 'others') => {
    setRecordViewFilter(scope);
    if (scope !== 'others' && !showMySpecimenPins && !showCommunityMemos) {
      setShowMySpecimenPins(true);
      setShowCommunityMemos(true);
    }
  };

  const selectedCategoryObj = orderedMapCategories.find((c) => c.id === selectedMapCategory) || orderedMapCategories[0];
  const totalVisibleRecordsCount = sortedMemos.length + sortedPoints.length;
  const unscopedRecordsCount =
    visibleMemos.length +
    (showMySpecimenPins && recordViewFilter !== 'others' ? filteredPoints.length : 0);
  const mapMovedDistKm = getHaversineDistanceKm(
    radarCenter.lat,
    radarCenter.lng,
    viewportCenter.lat,
    viewportCenter.lng
  );
  const zoomChangedFromSearch = Math.abs(mapZoom - lastSearchedZoom) >= 0.5;
  const showSearchHereButton =
    (mapMovedDistKm > 0.35 || zoomChangedFromSearch) &&
    !isLayerSheetOpen &&
    !isSearchModalOpen &&
    activeModal === 'none' &&
    !activeClusterArea &&
    !selectedPinMemo &&
    !selectedPinSpecimen;
  const hasActiveLayerCustomization = mapLayer !== 'eco';
  const hasActiveFilter =
    selectedMapCategory !== 'all' ||
    effectiveQuery.trim().length > 0 ||
    recordViewFilter !== 'all' ||
    !showMySpecimenPins ||
    !showCommunityMemos;

  const collapsedSheetHeight = 82;
  const halfSheetHeight = Math.round(
    Math.max(256, Math.min(mapViewportHeight - 150, mapViewportHeight * 0.4))
  );
  const fullSheetHeight = Math.max(460, mapViewportHeight);
  const currentDetentHeight =
    sheetMode === 'collapsed'
      ? collapsedSheetHeight
      : sheetMode === 'half'
      ? halfSheetHeight
      : fullSheetHeight;
  const animatedSheetHeight = Math.round(
    Math.max(collapsedSheetHeight - 10, Math.min(fullSheetHeight, currentDetentHeight - sheetDragOffset))
  );
  const isSheetCoveringTop = animatedSheetHeight >= fullSheetHeight - 30;

  const beginSheetPointerDrag = (clientY: number) => {
    sheetDragStateRef.current = {
      active: true,
      startY: clientY,
      currentY: clientY,
      startTime: Date.now(),
      moved: false,
    };
    setIsSheetDragging(true);
  };

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = sheetDragStateRef.current;
      if (!drag.active) return;
      drag.currentY = e.clientY;
      const dy = drag.currentY - drag.startY;
      if (Math.abs(dy) > 6) {
        drag.moved = true;
      }
      if (sheetMode === 'collapsed') {
        setSheetDragOffset(dy < 0 ? Math.max(-(fullSheetHeight - collapsedSheetHeight), dy) : Math.min(18, dy * 0.2));
      } else if (sheetMode === 'half') {
        setSheetDragOffset(
          Math.max(-(fullSheetHeight - halfSheetHeight), Math.min(halfSheetHeight - collapsedSheetHeight + 14, dy))
        );
      } else {
        setSheetDragOffset(dy > 0 ? Math.min(fullSheetHeight - collapsedSheetHeight + 14, dy) : 0);
      }
    };

    const finishDrag = () => {
      const drag = sheetDragStateRef.current;
      if (!drag.active) return;
      const dy = drag.currentY - drag.startY;
      const elapsedMs = Math.max(16, Date.now() - drag.startTime);
      const velocityY = dy / elapsedMs;
      const wasMoved = drag.moved;
      drag.active = false;
      setIsSheetDragging(false);
      setSheetDragOffset(0);

      if (wasMoved) {
        suppressSheetClickRef.current = true;
        window.setTimeout(() => {
          suppressSheetClickRef.current = false;
        }, 90);

        const baseH =
          sheetMode === 'collapsed'
            ? collapsedSheetHeight
            : sheetMode === 'half'
            ? halfSheetHeight
            : fullSheetHeight;
        const projectedH = baseH - dy - velocityY * 145;

        if (velocityY < -0.5) {
          if (sheetMode === 'collapsed' && projectedH > (halfSheetHeight + fullSheetHeight) * 0.55) {
            setSheetMode('full');
          } else {
            setSheetMode(sheetMode === 'collapsed' ? 'half' : 'full');
          }
          return;
        }
        if (velocityY > 0.5) {
          if (sheetMode === 'full' && projectedH < (collapsedSheetHeight + halfSheetHeight) * 0.55) {
            setSheetMode('collapsed');
          } else {
            setSheetMode(sheetMode === 'full' ? 'half' : 'collapsed');
          }
          return;
        }

        const midLow = (collapsedSheetHeight + halfSheetHeight) / 2;
        const midHigh = (halfSheetHeight + fullSheetHeight) / 2;
        if (projectedH < midLow) {
          setSheetMode('collapsed');
        } else if (projectedH < midHigh) {
          setSheetMode('half');
        } else {
          setSheetMode('full');
        }
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }, [sheetMode, collapsedSheetHeight, halfSheetHeight, fullSheetHeight]);

  return (
    <div className="relative w-full h-[calc(100dvh-76px)] bg-[#f4f5f4] overflow-hidden flex flex-col select-none">
      {/* Real Map Canvas */}
      <div ref={mapContainerRef} className="absolute inset-0 w-full h-full z-0" />

      {/* ========================================================
          TOP FLOATING BAR (Airy Overlay over Full-Bleed Map)
          ======================================================== */}
      <div className="absolute top-0 left-0 right-0 z-20 pointer-events-none bg-gradient-to-b from-black/12 via-black/4 to-transparent">
        <div className="pt-3 pb-1 px-3 space-y-2">
          {/* Row 1: Unified Search + Filter Pill + Profile + Menu */}
          <div className="flex items-center gap-2 pointer-events-auto">
            <div className="flex-1 min-w-0 h-11 rounded-full bg-white/95 backdrop-blur-md text-[#626961] border border-black/8 shadow-[0_4px_16px_rgba(0,0,0,0.08)] flex items-center overflow-hidden">
              <button
                type="button"
                onClick={() => setIsSearchModalOpen(true)}
                className="flex-1 min-w-0 h-full pl-3.5 pr-1.5 text-[13px] font-medium flex items-center gap-2 cursor-pointer text-left"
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
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#626961] hover:text-[#202320] hover:bg-[#f4f5f4] shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <div className="w-[1px] h-5 bg-black/10 shrink-0" />
              <button
                type="button"
                onClick={() => setIsFilterSheetOpen(true)}
                aria-label="탐험 기록 필터 설정"
                className={`relative w-11 h-11 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  hasScopeOrTypeFilter ? 'text-[#527012]' : 'text-[#202320] hover:bg-black/4'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
                {hasScopeOrTypeFilter && (
                  <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#6d8911] ring-2 ring-white" />
                )}
              </button>
            </div>

            {/* 내 프로필 */}
            <button
              type="button"
              onClick={() => openExplorerProfile('me', 'memos')}
              className="relative w-11 h-11 rounded-full bg-[#fdf6dc] hover:ring-2 hover:ring-[#a3d629] border border-black/8 shadow-[0_4px_16px_rgba(0,0,0,0.08)] flex items-center justify-center shrink-0 cursor-pointer text-[14px] font-bold text-[#202320] active:scale-95 transition-all overflow-hidden"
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
              className="relative w-11 h-11 rounded-full bg-white/95 backdrop-blur-md hover:bg-white border border-black/8 shadow-[0_4px_16px_rgba(0,0,0,0.08)] flex items-center justify-center shrink-0 cursor-pointer text-[#202320] active:scale-95 transition-all"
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

          {/* Row 2: Pure Horizontal Category Strip */}
          <HorizontalScrollStrip className="flex items-center gap-1.5 pb-0.5 pointer-events-auto">
            {orderedMapCategories.map((cat) => {
              const isActive = selectedMapCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setSelectedMapCategory(cat.id);
                    setSelectedPinMemo(null);
                    setSelectedPinSpecimen(null);
                    setSheetMode(cat.id === 'all' ? 'collapsed' : 'half');
                  }}
                  className={`h-9 px-3.5 rounded-full text-[12.5px] font-semibold flex items-center gap-1.5 shrink-0 border shadow-[0_2px_10px_rgba(0,0,0,0.06)] transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-[#202320] text-white border-[#202320]'
                      : 'bg-white/92 backdrop-blur-md text-[#202320] border-black/8 hover:bg-white'
                  }`}
                >
                  {cat.emoji && <span>{cat.emoji}</span>}
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </HorizontalScrollStrip>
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
              className={`relative w-11 h-11 rounded-full bg-white/92 backdrop-blur-md shadow-[0_4px_16px_rgba(0,0,0,0.09)] flex items-center justify-center text-[#202320] hover:bg-white cursor-pointer transition-colors ${
                hasActiveLayerCustomization
                  ? 'border-2 border-[#202320]'
                  : 'border border-black/8'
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
              className={`w-11 h-11 rounded-full bg-white/92 backdrop-blur-md shadow-[0_4px_16px_rgba(0,0,0,0.09)] flex items-center justify-center hover:bg-white cursor-pointer transition-colors ${
                radarCenter.id === 'user-current-gps'
                  ? 'border-2 border-[#6d8911] text-[#6d8911]'
                  : 'border border-black/8 text-[#202320]'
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
      {!selectedPinMemo && !selectedPinSpecimen && !activeClusterArea && sheetMode === 'collapsed' && (
        <div className="absolute left-3 bottom-[104px] z-20 w-11 rounded-2xl bg-white/92 backdrop-blur-md border border-black/8 shadow-[0_4px_16px_rgba(0,0,0,0.09)] overflow-hidden flex flex-col divide-y divide-black/6 transition-all">
          <button
            type="button"
            onClick={() => mapInstanceRef.current?.zoomIn()}
            disabled={mapZoom >= TILE_SERVERS[mapLayer].maxZoom}
            className="w-11 h-11 flex items-center justify-center text-[#202320] hover:bg-black/4 disabled:opacity-35 cursor-pointer"
            title="지도 확대"
            aria-label="지도 확대"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => mapInstanceRef.current?.zoomOut()}
            disabled={mapZoom <= 5}
            className="w-11 h-11 flex items-center justify-center text-[#202320] hover:bg-black/4 disabled:opacity-35 cursor-pointer"
            title="지도 축소"
            aria-label="지도 축소"
          >
            <Minus className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Write Memo Floating Black Circular FAB (Stage 1: shows 곧 열려요) */}
      {!under14 && !selectedPinMemo && !selectedPinSpecimen && !activeClusterArea && sheetMode === 'collapsed' && (
        <button
          type="button"
          onClick={() => {
            if (!communityActive) {
              setSoonOpenFeature('community');
              return;
            }
            setIsWriteMemoOpen(true);
          }}
          className="absolute right-3 bottom-[104px] z-20 w-13 h-13 rounded-full bg-[#202320] hover:bg-black text-white shadow-[0_8px_24px_rgba(0,0,0,0.22)] flex items-center justify-center cursor-pointer active:scale-95 transition-all"
          title="메모 쓰기"
          aria-label="메모 쓰기"
        >
          <PenSquare className="w-5 h-5 text-white" />
        </button>
      )}

      {/* ========================================================
          H-02 HORIZONTAL PEEKABLE PIN CAROUSEL (1:1 Photos + Memo Preview)
          ======================================================== */}
      <AnimatePresence>
        {(selectedPinMemo || selectedPinSpecimen) && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: 'spring', stiffness: 400, damping: 32 }}
            className="absolute bottom-5 left-0 right-0 z-30 pointer-events-none"
          >
            {(() => {
              const fallbackSingleDeck: PinDeckItem[] = selectedPinMemo
                ? [
                    {
                      kind: 'memo',
                      key: `memo-${selectedPinMemo.id}`,
                      memo: selectedPinMemo,
                      lat: selectedPinMemo.lat,
                      lng: selectedPinMemo.lng,
                      distanceKm: getHaversineDistanceKm(
                        radarCenter.lat,
                        radarCenter.lng,
                        selectedPinMemo.lat,
                        selectedPinMemo.lng
                      ),
                      sortDateKey: selectedPinMemo.createdAt || '',
                      score: getMemoScore(selectedPinMemo, collectedSpecimens),
                    },
                  ]
                : selectedPinSpecimen
                ? (() => {
                    const fallbackPt = filteredPoints.find(
                      (p) => p.specimen.id === selectedPinSpecimen.id
                    );
                    return [
                      {
                        kind: 'specimen' as const,
                        key: `sp-${selectedPinSpecimen.id}`,
                        specimen: selectedPinSpecimen,
                        lat: fallbackPt?.lat ?? radarCenter.lat,
                        lng: fallbackPt?.lng ?? radarCenter.lng,
                        distanceKm: fallbackPt?.distanceKm ?? 0,
                        sortDateKey: selectedPinSpecimen.observations?.[0]?.date || '',
                        score: getSpecimenBestScore(selectedPinSpecimen),
                      },
                    ];
                  })()
                : [];

              const carouselItems = activePinDeckIndex >= 0 ? pinDeck : fallbackSingleDeck;
              const activeIdx = activePinDeckIndex >= 0 ? activePinDeckIndex : 0;

              return (
                <HorizontalScrollStrip
                  ref={pinCarouselRef}
                  onScroll={handlePinCarouselScroll}
                  className="pointer-events-auto flex items-end gap-2.5 snap-x snap-mandatory px-[28px] sm:px-[calc(50%-184px)] pt-3 pb-1"
                >
                  {carouselItems.map((item, idx) => {
                    const isActive = idx === activeIdx;

                    const category =
                      item.kind === 'memo' ? item.memo.category : item.specimen.category;
                    const catBadge = getCategoryBadgeMeta(category);

                    const title =
                      item.kind === 'memo'
                        ? item.memo.speciesKoreanName
                        : item.specimen.koreanName;
                    const scientificName =
                      item.kind === 'memo'
                        ? item.memo.speciesScientificName
                        : item.specimen.scientificName;
                    const photo =
                      item.kind === 'memo'
                        ? item.memo.photoUrl
                        : item.specimen.originalImage ||
                          item.specimen.stickerImage ||
                          item.specimen.observations?.[0]?.photoUrl ||
                          '';
                    const isOwnRecord =
                      item.kind === 'specimen' || (item.kind === 'memo' && item.memo.authorId === 'me');
                    const isPrivateRecord = item.kind === 'memo' && item.memo.visibility === 'private';
                    const isProtectedRecord =
                      item.kind === 'memo'
                        ? item.memo.isProtectedSpecies
                        : isSpecimenProtected(item.specimen);

                    const ownCollectedMatch = collectedSpecimens.some(
                      (s) =>
                        (item.kind === 'memo' && item.memo.specimenId && s.id === item.memo.specimenId) ||
                        s.koreanName === title
                    );

                    const gradeInfo =
                      item.kind === 'specimen'
                        ? getScoreGradeBadge(item.specimen.observations?.[0]?.photoScore)
                        : isOwnRecord && item.kind === 'memo'
                        ? getSpecimenGradeForMemo(item.memo)
                        : null;

                    const distLabel = formatDistLabel(
                      getHaversineDistanceKm(radarCenter.lat, radarCenter.lng, item.lat, item.lng),
                      unitSystem
                    );
                    const placeOrRegion =
                      item.kind === 'memo'
                        ? isProtectedRecord
                          ? item.memo.regionLabel
                          : `${item.memo.placeName} · ${distLabel}`
                        : isProtectedRecord
                        ? getProtectedRegionLabel(
                            item.specimen.locationCoord?.name,
                            item.specimen.locationCoord?.city,
                            item.specimen.locationCoord?.district
                          )
                        : `${item.specimen.locationCoord?.name || item.specimen.locationCoord?.city || '관찰 위치'} · ${distLabel}`;

                    const memoBody =
                      item.kind === 'memo'
                        ? item.memo.memoText
                        : item.specimen.observations?.[0]?.memo || item.specimen.wikiSummary || '';

                    const isMemoBookmarked =
                      item.kind === 'memo' && bookmarkedMemoIds.includes(item.memo.id);

                    const handleCardBodyClick = () => {
                      if (!isActive) {
                        shouldSmoothScrollCarouselRef.current = true;
                        activatePinDeckItem(item, { flyTo: true });
                        return;
                      }
                      handleOpenPinDeckItemDetail(item);
                    };

                    return (
                      <div
                        key={item.key}
                        onClick={handleCardBodyClick}
                        className={`w-[calc(100vw-56px)] max-w-[368px] shrink-0 snap-center rounded-[24px] bg-white border transition-all duration-200 cursor-pointer select-none ${
                          isActive
                            ? 'p-4 border-black/8 shadow-[0_12px_34px_rgba(0,0,0,0.13)] opacity-100 scale-100'
                            : 'p-3.5 border-black/6 shadow-[0_4px_14px_rgba(0,0,0,0.06)] opacity-80 scale-[0.95]'
                        }`}
                      >
                        {/* Clean Editorial Kicker */}
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <div className="flex items-center gap-1.5 text-[11.5px] leading-none min-w-0 flex-wrap">
                            <span className="font-bold text-[#202320] inline-flex items-center gap-1 shrink-0">
                              <span>{catBadge.emoji}</span>
                              <span>{catBadge.label}</span>
                            </span>
                            <span className="text-[#c8cdc6]" aria-hidden="true">·</span>
                            <span className={`font-bold shrink-0 ${isOwnRecord ? 'text-[#527012]' : 'text-[#626961]'}`}>
                              {item.kind === 'specimen'
                                ? '내 도감'
                                : isOwnRecord
                                ? '내 메모'
                                : '탐험 메모'}
                            </span>
                            {isPrivateRecord && (
                              <>
                                <span className="text-[#c8cdc6]" aria-hidden="true">·</span>
                                <span className="font-semibold text-[#626961] inline-flex items-center gap-0.5 shrink-0">
                                  <Lock className="w-3 h-3" />
                                  <span>나만 보기</span>
                                </span>
                              </>
                            )}
                            {isProtectedRecord && (
                              <>
                                <span className="text-[#c8cdc6]" aria-hidden="true">·</span>
                                <span className="font-semibold text-[#527012] shrink-0">🛡️ 위치 보호</span>
                              </>
                            )}
                          </div>

                          {isActive && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleClosePinPreview();
                              }}
                              aria-label="미리보기 닫기"
                              className="w-9 h-9 -mt-1.5 -mr-1.5 rounded-full text-[#8c948a] hover:text-[#202320] hover:bg-[#f4f5f4] active:scale-95 flex items-center justify-center shrink-0 cursor-pointer transition-transform"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          )}
                        </div>

                        {/* 1:1 Photo + Title + Memo Preview */}
                        <div className="flex items-start gap-3.5">
                          <div className="w-[84px] aspect-square rounded-[16px] overflow-hidden shrink-0 border border-[#e6e9e5] bg-[#f4f5f4]">
                            {photo ? (
                              <img
                                src={photo}
                                alt={title}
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
                              <h4 className="text-[16px] sm:text-[17px] font-extrabold text-[#202320] leading-[1.3] min-w-0 flex-1 break-keep line-clamp-2">
                                {title}
                              </h4>
                              {gradeInfo && (
                                <span
                                  className={`inline-flex items-center justify-center w-5.5 h-5.5 rounded-md text-[10px] font-extrabold shrink-0 mt-0.5 ${gradeInfo.bg}`}
                                >
                                  {gradeInfo.grade}
                                </span>
                              )}
                            </div>

                            <div className="text-[12px] text-[#626961] mt-1 flex items-center gap-1 flex-wrap">
                              {item.kind === 'memo' ? (
                                item.memo.authorId !== 'me' ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openExplorerProfile(item.memo.authorId, 'memos');
                                    }}
                                    className="font-semibold text-[#202320] hover:text-[#6d8911] underline decoration-[#d2d7d1] underline-offset-2 cursor-pointer"
                                  >
                                    {item.memo.authorName}
                                  </button>
                                ) : (
                                  <span className="font-medium text-[#202320]">{item.memo.authorName}</span>
                                )
                              ) : (
                                <span className="font-medium text-[#626961]">내 관찰 기록</span>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{placeOrRegion}</span>
                            </div>

                            {memoBody && (
                              <p className="text-[12px] text-[#4b514a] line-clamp-2 mt-1.5 leading-snug">
                                {memoBody}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Minimal Action Footer (No redundant entry button label) */}
                        <div className="mt-3 pt-2 border-t border-[#f2f4f1] flex items-center justify-between gap-2 text-[11.5px] text-[#626961]">
                          <div className="flex items-center gap-3 min-w-0">
                            {item.kind === 'memo' ? (
                              <>
                                {!under14 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleToggleLike(item.memo.id);
                                    }}
                                    className={`min-h-[38px] px-1 flex items-center gap-1 cursor-pointer active:scale-95 transition-transform ${
                                      item.memo.likedByMe ? 'text-[#ff5100] font-bold' : 'hover:text-[#202320]'
                                    }`}
                                  >
                                    <Heart className={`w-3.5 h-3.5 ${item.memo.likedByMe ? 'fill-current' : ''}`} />
                                    <span className="tabular-nums">{item.memo.likesCount}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggleBookmarkMemo(item.memo.id);
                                  }}
                                  aria-label={isMemoBookmarked ? '저장됨' : '저장'}
                                  className={`min-h-[38px] px-1 flex items-center gap-1 cursor-pointer active:scale-95 transition-transform ${
                                    isMemoBookmarked ? 'text-[#6d8911] font-bold' : 'hover:text-[#202320]'
                                  }`}
                                >
                                  <Bookmark className={`w-3.5 h-3.5 ${isMemoBookmarked ? 'fill-current' : ''}`} />
                                  <span>{isMemoBookmarked ? '저장됨' : '저장'}</span>
                                </button>
                                {ownCollectedMatch && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenOwnSpecimenBySpecies(
                                        item.memo.speciesKoreanName,
                                        item.memo.specimenId
                                      );
                                    }}
                                    className="min-h-[38px] px-1 flex items-center gap-1 font-semibold text-[#527012] hover:text-[#202320] cursor-pointer active:scale-95 transition-transform"
                                  >
                                    <BookOpen className="w-3.5 h-3.5" />
                                    <span>내 도감</span>
                                  </button>
                                )}
                              </>
                            ) : (
                              <span className="italic truncate text-[#8c948a]">{scientificName}</span>
                            )}
                          </div>

                          {carouselItems.length > 1 && (
                            <span className="text-[11px] font-semibold text-[#8c948a] tabular-nums shrink-0">
                              {idx + 1}/{carouselItems.length}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </HorizontalScrollStrip>
              );
            })()}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================
          UNIFIED 3-DETENT BOTTOM SHEET (Gesture-First, 1:1 Visual Gallery)
          ======================================================== */}
      {!selectedPinMemo && !selectedPinSpecimen && !activeClusterArea && (
        <>
          {/* Dimmed backdrop when sheet expands into half / full */}
          <motion.div
            initial={false}
            animate={{
              opacity: sheetMode === 'full' ? 0.34 : sheetMode === 'half' ? 0.14 : 0,
            }}
            transition={{ duration: isSheetDragging ? 0 : 0.24 }}
            onClick={() => {
              if (sheetMode === 'full') setSheetMode('half');
              else if (sheetMode === 'half') setSheetMode('collapsed');
            }}
            className={`absolute inset-0 bg-black ${
              sheetMode === 'collapsed' ? 'pointer-events-none' : 'pointer-events-auto'
            } ${isSheetCoveringTop ? 'z-25' : 'z-15'}`}
          />

          <motion.div
            initial={false}
            animate={{
              height: animatedSheetHeight,
              borderTopLeftRadius: isSheetCoveringTop ? 0 : 26,
              borderTopRightRadius: isSheetCoveringTop ? 0 : 26,
            }}
            transition={
              isSheetDragging
                ? { duration: 0 }
                : { type: 'spring', stiffness: 360, damping: 34, mass: 0.85 }
            }
            className={`absolute bottom-0 left-0 right-0 bg-white border-t border-[#e6e9e5] shadow-[0_-10px_36px_rgba(0,0,0,0.12)] overflow-hidden flex flex-col ${
              isSheetCoveringTop ? 'z-30' : 'z-20'
            }`}
          >
            {/* ================================================
                COHESIVE ADAPTIVE HEADER (Collapsed / Half / Full)
                ================================================ */}
            <div
              className={`px-4 shrink-0 touch-none bg-white ${
                sheetMode === 'collapsed'
                  ? 'pb-4'
                  : sheetMode === 'half'
                  ? 'pb-2 border-b border-[#f0f1f0]'
                  : 'pb-2.5 border-b border-[#ecefed]'
              }`}
              onPointerDown={(e) => beginSheetPointerDrag(e.clientY)}
            >
              {/* Tactile Grab Handle (hidden when locked full-screen) */}
              {sheetMode !== 'full' ? (
                <button
                  type="button"
                  aria-label="시트 높이 조절"
                  onClick={() => {
                    if (suppressSheetClickRef.current) return;
                    setSheetMode((prev) => (prev === 'collapsed' ? 'half' : 'full'));
                  }}
                  className="w-full pt-2.5 pb-1.5 flex justify-center cursor-pointer"
                >
                  <span className="w-9 h-1 rounded-full bg-[#d4d8d3] block" />
                </button>
              ) : (
                <div className="pt-2.5" />
              )}

              {sheetMode === 'collapsed' ? (
                /* AN-PYEOL-CHIM (Collapsed): Crisp 1-line summary, tap or drag up to inspect */
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (suppressSheetClickRef.current) return;
                      setSheetMode('half');
                    }}
                    className="min-w-0 flex-1 text-left flex items-baseline gap-1.5 cursor-pointer py-1"
                  >
                    <h3 className="text-[16.5px] font-extrabold text-[#202320] leading-none truncate tabular-nums">
                      {effectiveQuery.trim()
                        ? `'${effectiveQuery.trim()}' ${totalVisibleRecordsCount}`
                        : selectedMapCategory === 'all'
                        ? `탐험 기록 ${totalVisibleRecordsCount}`
                        : `${selectedCategoryObj.label} ${totalVisibleRecordsCount}`}
                    </h3>
                    {recordViewFilter !== 'all' && (
                      <span className="text-[12px] font-bold text-[#527012] shrink-0 whitespace-nowrap">
                        · {recordViewFilter === 'mine' ? '내 기록만' : '다른 탐험가'}
                      </span>
                    )}
                  </button>

                  {totalVisibleRecordsCount === 0 && hasActiveFilter ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleResetMapFilters();
                      }}
                      className="text-[12px] font-bold text-[#527012] hover:underline cursor-pointer shrink-0 py-1"
                    >
                      초기화
                    </button>
                  ) : totalVisibleRecordsCount === 0 && unscopedRecordsCount > 0 ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleWidenMapArea();
                      }}
                      className="text-[12px] font-bold text-[#527012] hover:underline cursor-pointer shrink-0 py-1"
                    >
                      지도 넓혀 보기
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (suppressSheetClickRef.current) return;
                        setSheetMode('half');
                      }}
                      className="text-[12px] font-medium text-[#8c948a] truncate tabular-nums shrink-0 max-w-[48%] cursor-pointer py-1"
                    >
                      {radarCenter.name.includes('현재')
                        ? radarCenter.name
                        : `${radarCenter.name} · 이 영역`}
                    </button>
                  )}
                </div>
              ) : sheetMode === 'half' ? (
                /* JUNG-GAN-PYEOL-CHIM (Half): Unified header + single cycle sort chip */
                <div className="flex items-center justify-between gap-2 pb-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (suppressSheetClickRef.current) return;
                      setSheetMode('full');
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="flex items-baseline gap-1.5">
                      <h3 className="text-[17px] font-extrabold text-[#202320] leading-tight truncate tabular-nums">
                        {effectiveQuery.trim()
                          ? `'${effectiveQuery.trim()}' ${totalVisibleRecordsCount}`
                          : selectedMapCategory === 'all'
                          ? `탐험 기록 ${totalVisibleRecordsCount}`
                          : `${selectedCategoryObj.label} ${totalVisibleRecordsCount}`}
                      </h3>
                      {recordViewFilter !== 'all' && (
                        <span className="text-[12px] font-bold text-[#527012] shrink-0 whitespace-nowrap">
                          · {recordViewFilter === 'mine' ? '내 기록만' : '다른 탐험가'}
                        </span>
                      )}
                    </div>
                    <p className="text-[11.5px] text-[#8c948a] truncate tabular-nums mt-0.5">
                      {radarCenter.name.includes('현재')
                        ? `${radarCenter.name} 기록 ${totalVisibleRecordsCount}건`
                        : `${radarCenter.name} · 현재 지도 영역`}
                    </p>
                  </button>

                  <div
                    className="flex items-center gap-1.5 shrink-0"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {effectiveQuery.trim() && (
                      <button
                        type="button"
                        onClick={() => handleQueryChange('')}
                        className="h-9 px-2.5 rounded-full text-[12px] font-semibold text-[#527012] hover:bg-[#f2f6eb] active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                      >
                        검색 해제
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setSheetSortMode((prev) =>
                          prev === 'distance' ? 'score' : prev === 'score' ? 'latest' : 'distance'
                        )
                      }
                      className="h-9 px-3 rounded-full bg-[#f4f5f4] hover:bg-[#eaede9] active:scale-95 text-[12px] font-semibold text-[#202320] flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap transition-transform"
                    >
                      <ArrowUpDown className="w-3.5 h-3.5 text-[#626961]" />
                      <span>
                        {sheetSortMode === 'distance'
                          ? '가까운 순'
                          : sheetSortMode === 'score'
                          ? '점수 높은 순'
                          : '최신순'}
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                /* DA-PYEOL-CHIM (Full): Calm 2-Row Header (Title+Compact Controls, Category Strip) */
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => setSheetMode('half')}
                        aria-label="지도로 돌아가기"
                        className="w-10 h-10 -ml-2 rounded-full text-[#202320] hover:bg-[#f4f5f4] active:scale-95 flex items-center justify-center shrink-0 cursor-pointer transition-transform"
                      >
                        <ChevronDown className="w-5 h-5" />
                      </button>
                      <div className="min-w-0 flex items-baseline gap-1.5">
                        <h3 className="text-[17px] font-extrabold text-[#202320] leading-tight truncate tabular-nums">
                          {effectiveQuery.trim()
                            ? `'${effectiveQuery.trim()}' ${totalVisibleRecordsCount}`
                            : `탐험 기록 ${totalVisibleRecordsCount}`}
                        </h3>
                        {recordViewFilter !== 'all' && (
                          <span className="text-[12px] font-bold text-[#527012] shrink-0 whitespace-nowrap">
                            · {recordViewFilter === 'mine' ? '내 기록' : '다른 탐험가'}
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      {effectiveQuery.trim() && (
                        <button
                          type="button"
                          onClick={() => handleQueryChange('')}
                          className="h-9 px-2 rounded-full text-[12px] font-semibold text-[#527012] hover:bg-[#f2f6eb] active:scale-95 cursor-pointer whitespace-nowrap transition-all"
                        >
                          검색 해제
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setSheetSortMode((prev) =>
                            prev === 'distance' ? 'score' : prev === 'score' ? 'latest' : 'distance'
                          )
                        }
                        className="h-9 px-3 rounded-full bg-[#f4f5f4] hover:bg-[#e8ebe7] active:scale-95 text-[12px] font-semibold text-[#202320] flex items-center gap-1 cursor-pointer whitespace-nowrap transition-transform"
                      >
                        <ArrowUpDown className="w-3.5 h-3.5 text-[#626961]" />
                        <span>
                          {sheetSortMode === 'distance'
                            ? '가까운 순'
                            : sheetSortMode === 'score'
                            ? '점수순'
                            : '최신순'}
                        </span>
                      </button>

                      <div className="flex items-center bg-[#f4f5f4] rounded-full p-0.5">
                        <button
                          type="button"
                          onClick={() => setFullSheetLayout('list')}
                          aria-label="리스트 보기"
                          className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                            fullSheetLayout === 'list'
                              ? 'bg-white text-[#202320] shadow-2xs'
                              : 'text-[#626961] hover:text-[#202320]'
                          }`}
                        >
                          <List className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setFullSheetLayout('grid')}
                          aria-label="사진 보기"
                          className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                            fullSheetLayout === 'grid'
                              ? 'bg-white text-[#202320] shadow-2xs'
                              : 'text-[#626961] hover:text-[#202320]'
                          }`}
                        >
                          <LayoutGrid className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => setIsFilterSheetOpen(true)}
                        aria-label="필터 설정"
                        className={`relative w-9 h-9 rounded-full flex items-center justify-center border transition-colors cursor-pointer ${
                          hasScopeOrTypeFilter
                            ? 'bg-[#202320] text-white border-[#202320]'
                            : 'bg-[#f4f5f4] text-[#202320] border-transparent hover:bg-[#e8ebe7]'
                        }`}
                      >
                        <SlidersHorizontal className="w-4 h-4" />
                        {hasScopeOrTypeFilter && (
                          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#c4eb43] border border-white" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Clean Category Strip inside Full Mode */}
                  <HorizontalScrollStrip
                    stopPropagationOnPointerDown
                    className="flex items-center gap-1.5 pb-0.5"
                  >
                    {orderedMapCategories.map((cat) => {
                      const isActive = selectedMapCategory === cat.id;
                      return (
                        <button
                          key={`full-cat-${cat.id}`}
                          type="button"
                          onClick={() => setSelectedMapCategory(cat.id)}
                          className={`h-9 px-3.5 rounded-full text-[12.5px] font-semibold flex items-center gap-1 shrink-0 border transition-colors cursor-pointer whitespace-nowrap ${
                            isActive
                              ? 'bg-[#202320] text-white border-[#202320]'
                              : 'bg-[#f6f7f5] text-[#454a44] border-transparent hover:bg-[#ecefed]'
                          }`}
                        >
                          {cat.emoji && <span>{cat.emoji}</span>}
                          <span>{cat.label}</span>
                        </button>
                      );
                    })}
                  </HorizontalScrollStrip>
                </div>
              )}
            </div>

            {/* ================================================
                SHEET BODY (1:1 Lookbook Strip in Half, Clean List/Photo in Full)
                ================================================ */}
            {sheetMode !== 'collapsed' && (
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <AnimatePresence mode="wait" initial={false}>
                  {sheetMode === 'half' ? (
                    <motion.div
                      key="body-half"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.16 }}
                      className="flex-1 min-h-0 flex flex-col justify-center bg-white"
                    >
                      {totalVisibleRecordsCount === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center px-4 py-4 space-y-2.5 text-center">
                          <p className="text-[13px] font-medium text-[#626961]">
                            {unscopedRecordsCount > 0 && !hasActiveFilter
                              ? '현재 보고 있는 지도 영역에는 기록이 없어요.'
                              : '조건에 맞는 탐험 기록이 없어요.'}
                          </p>
                          <div className="flex items-center gap-2">
                            {unscopedRecordsCount > 0 && (
                              <button
                                type="button"
                                onClick={handleWidenMapArea}
                                className="h-9 px-3.5 rounded-xl bg-[#f4f5f4] text-[12px] font-bold text-[#202320] cursor-pointer"
                              >
                                지도 넓혀 보기
                              </button>
                            )}
                            {hasActiveFilter && (
                              <button
                                type="button"
                                onClick={handleResetMapFilters}
                                className="h-9 px-3.5 rounded-xl bg-[#f4f5f4] text-[12px] font-bold text-[#202320] cursor-pointer"
                              >
                                필터 초기화
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        /* Light Borderless 1:1 Photo Strip (zero boxed card chrome, smooth horizontal drag/wheel/swipe) */
                        <HorizontalScrollStrip
                          stopPropagationOnPointerDown
                          className="flex-1 min-h-0 flex items-center gap-3 px-4 py-2.5"
                        >
                          {pinDeck.slice(0, 18).map((item) => {
                            const cat = item.kind === 'memo' ? item.memo.category : item.specimen.category;
                            const catBadge = getCategoryBadgeMeta(cat);
                            const title =
                              item.kind === 'memo' ? item.memo.speciesKoreanName : item.specimen.koreanName;
                            const photo =
                              item.kind === 'memo'
                                ? item.memo.photoUrl
                                : item.specimen.originalImage ||
                                  item.specimen.stickerImage ||
                                  item.specimen.observations?.[0]?.photoUrl ||
                                  '';
                            const isOwnRecord =
                              item.kind === 'specimen' || (item.kind === 'memo' && item.memo.authorId === 'me');
                            const isPrivateRecord = item.kind === 'memo' && item.memo.visibility === 'private';
                            const isProtectedRecord =
                              item.kind === 'memo'
                                ? item.memo.isProtectedSpecies
                                : isSpecimenProtected(item.specimen);
                            const distLabel = formatDistLabel(
                              getHaversineDistanceKm(radarCenter.lat, radarCenter.lng, item.lat, item.lng),
                              unitSystem
                            );
                            const authorLabel =
                              item.kind === 'memo'
                                ? isOwnRecord
                                  ? '내 메모'
                                  : item.memo.authorName
                                : '내 도감';

                            return (
                              <button
                                key={`half-${item.key}`}
                                type="button"
                                onClick={() => {
                                  if (item.kind === 'memo') {
                                    handleSelectPinFromDrawer({ kind: 'memo', memo: item.memo });
                                  } else {
                                    handleSelectPinFromDrawer({
                                      kind: 'specimen',
                                      specimen: item.specimen,
                                      lat: item.lat,
                                      lng: item.lng,
                                    });
                                  }
                                }}
                                className="group w-[132px] sm:w-[144px] shrink-0 text-left cursor-pointer"
                              >
                                <div className="relative w-full aspect-square rounded-[16px] bg-[#eef0ec] overflow-hidden">
                                  {photo ? (
                                    <img
                                      src={photo}
                                      alt={title}
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center">
                                      <Camera className="w-6 h-6 text-[#8c948a]" />
                                    </div>
                                  )}
                                  {isPrivateRecord && (
                                    <span className="absolute top-2 right-2 w-5 h-5 rounded-full bg-black/55 text-[#fde68a] text-[9px] flex items-center justify-center">
                                      🔒
                                    </span>
                                  )}
                                </div>

                                <div className="mt-1.5 px-0.5">
                                  <h4 className="text-[13px] font-bold text-[#202320] truncate leading-tight">
                                    {title}
                                  </h4>
                                  <p className="text-[11px] text-[#8c948a] truncate mt-0.5 tabular-nums">
                                    {catBadge.emoji} {authorLabel} · {isProtectedRecord ? '🛡️' : distLabel}
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </HorizontalScrollStrip>
                      )}
                    </motion.div>
                  ) : (
                    <motion.div
                      key="body-full"
                      ref={sheetListScrollRef}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.16 }}
                      onPointerDown={(e) => {
                        if ((sheetListScrollRef.current?.scrollTop ?? 0) <= 2) {
                          beginSheetPointerDrag(e.clientY);
                        }
                      }}
                      className="flex-1 min-h-0 pb-12 overflow-y-auto overscroll-contain scrollbar-thin bg-white"
                    >
                      {matchingHotspotsForQuery.length > 0 && (
                        <div className="px-4 py-3 bg-[#fafbfa] border-b border-[#ecefed]">
                          <p className="text-[11px] font-bold text-[#626961] mb-2 tabular-nums">
                            장소 {matchingHotspotsForQuery.length}곳 · 눌러서 바로 이동
                          </p>
                          <HorizontalScrollStrip
                            stopPropagationOnPointerDown
                            className="flex items-center gap-2 pb-0.5"
                          >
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
                          </HorizontalScrollStrip>
                        </div>
                      )}

                      {pinDeck.length === 0 ? (
                        <div className="text-center py-14 px-4 space-y-3">
                          <p className="text-[13.5px] font-medium text-[#626961]">
                            {unscopedRecordsCount > 0 && !hasActiveFilter
                              ? '현재 지도 영역에 표시할 탐험 기록이 없어요.'
                              : communityActive
                              ? '조건에 맞는 탐험 기록이 없어요.'
                              : '표시할 탐험 기록이 없어요.'}
                          </p>
                          <div className="flex items-center justify-center gap-2 flex-wrap">
                            {unscopedRecordsCount > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  handleWidenMapArea();
                                  setSheetMode('half');
                                }}
                                className="h-10 px-4 rounded-xl bg-white border border-[#e6e9e5] text-[12.5px] font-bold text-[#202320] cursor-pointer"
                              >
                                지도 넓혀 보기
                              </button>
                            )}
                            {hasActiveFilter && (
                              <button
                                type="button"
                                onClick={handleResetMapFilters}
                                className="h-10 px-4 rounded-xl bg-white border border-[#e6e9e5] text-[12.5px] font-bold text-[#202320] cursor-pointer"
                              >
                                필터 초기화
                              </button>
                            )}
                          </div>
                        </div>
                      ) : fullSheetLayout === 'grid' ? (
                        /* Light 3-Column 1:1 Photo Grid (no cards, minimal label) */
                        <div className="p-3 grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-1.5 bg-white">
                          {pinDeck.map((item) => {
                            const title =
                              item.kind === 'memo' ? item.memo.speciesKoreanName : item.specimen.koreanName;
                            const photo =
                              item.kind === 'memo'
                                ? item.memo.photoUrl
                                : item.specimen.originalImage ||
                                  item.specimen.stickerImage ||
                                  item.specimen.observations?.[0]?.photoUrl ||
                                  '';
                            const isPrivateRecord = item.kind === 'memo' && item.memo.visibility === 'private';

                            return (
                              <button
                                key={`grid-${item.key}`}
                                type="button"
                                onClick={() => handleOpenPinDeckItemDetail(item)}
                                className="group relative aspect-square rounded-[12px] bg-[#eef0ec] overflow-hidden cursor-pointer text-left"
                              >
                                {photo ? (
                                  <img
                                    src={photo}
                                    alt={title}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center">
                                    <Camera className="w-5 h-5 text-[#8c948a]" />
                                  </div>
                                )}

                                {isPrivateRecord && (
                                  <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-black/55 text-[#fde68a] text-[9px] flex items-center justify-center">
                                    🔒
                                  </span>
                                )}

                                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/62 via-black/15 to-transparent px-2 pt-6 pb-1.5">
                                  <span className="block text-[11px] font-bold text-white truncate">
                                    {title}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        /* Default: Light Hairline-Divided Field List (Zero cards, 1:1 photo + memo preview + pin jump) */
                        <div className="divide-y divide-[#f0f2ef] bg-white">
                          {pinDeck.map((item) => {
                            const cat = item.kind === 'memo' ? item.memo.category : item.specimen.category;
                            const catBadge = getCategoryBadgeMeta(cat);
                            const title =
                              item.kind === 'memo' ? item.memo.speciesKoreanName : item.specimen.koreanName;
                            const photo =
                              item.kind === 'memo'
                                ? item.memo.photoUrl
                                : item.specimen.originalImage ||
                                  item.specimen.stickerImage ||
                                  item.specimen.observations?.[0]?.photoUrl ||
                                  '';
                            const isOwnRecord =
                              item.kind === 'specimen' || (item.kind === 'memo' && item.memo.authorId === 'me');
                            const isPrivateRecord = item.kind === 'memo' && item.memo.visibility === 'private';
                            const isProtectedRecord =
                              item.kind === 'memo'
                                ? item.memo.isProtectedSpecies
                                : isSpecimenProtected(item.specimen);
                            const gradeInfo =
                              item.kind === 'specimen'
                                ? getScoreGradeBadge(item.specimen.observations?.[0]?.photoScore)
                                : isOwnRecord && item.kind === 'memo'
                                ? getSpecimenGradeForMemo(item.memo)
                                : null;
                            const teaser =
                              item.kind === 'memo'
                                ? item.memo.memoText
                                : item.specimen.observations?.[0]?.memo || item.specimen.wikiSummary || '';
                            const authorLabel =
                              item.kind === 'memo' ? item.memo.authorName : '내 도감';
                            const placeOrRegion =
                              item.kind === 'memo'
                                ? isProtectedRecord
                                  ? item.memo.regionLabel
                                  : `${item.memo.placeName} · ${formatDistLabel(item.distanceKm, unitSystem)}`
                                : isProtectedRecord
                                ? getProtectedRegionLabel(
                                    item.specimen.locationCoord?.name,
                                    item.specimen.locationCoord?.city,
                                    item.specimen.locationCoord?.district
                                  )
                                : `${item.specimen.locationCoord?.name || item.specimen.locationCoord?.city || '관찰 위치'} · ${formatDistLabel(item.distanceKm, unitSystem)}`;

                            return (
                              <div
                                key={`list-${item.key}`}
                                onClick={() => handleOpenPinDeckItemDetail(item)}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    handleOpenPinDeckItemDetail(item);
                                  }
                                }}
                                className="px-4 py-3 flex items-center gap-3.5 hover:bg-[#fafbfa] transition-colors cursor-pointer text-left"
                              >
                                <div className="relative w-[80px] aspect-square rounded-[14px] bg-[#eef0ec] overflow-hidden shrink-0">
                                  {photo ? (
                                    <img
                                      src={photo}
                                      alt={title}
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center">
                                      <Camera className="w-5 h-5 text-[#8c948a]" />
                                    </div>
                                  )}
                                  {isPrivateRecord && (
                                    <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-black/60 text-[#fde68a] text-[9px] flex items-center justify-center">
                                      🔒
                                    </span>
                                  )}
                                </div>

                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1 text-[11px] leading-none text-[#626961] mb-1 truncate">
                                    <span className="font-bold text-[#202320]">
                                      {catBadge.emoji} {catBadge.label}
                                    </span>
                                    <span className="text-[#c8cdc6]" aria-hidden="true">·</span>
                                    <span className={`font-bold ${isOwnRecord ? 'text-[#527012]' : 'text-[#626961]'}`}>
                                      {item.kind === 'specimen' ? '내 도감' : isOwnRecord ? '내 메모' : '탐험 메모'}
                                    </span>
                                    {isProtectedRecord && (
                                      <>
                                        <span className="text-[#c8cdc6]" aria-hidden="true">·</span>
                                        <span className="font-semibold text-[#527012]">🛡️</span>
                                      </>
                                    )}
                                  </div>

                                  <div className="flex items-start justify-between gap-2">
                                    <h4 className="text-[15px] font-bold text-[#202320] leading-[1.3] break-keep line-clamp-2 min-w-0 flex-1">
                                      {title}
                                    </h4>
                                    {gradeInfo && (
                                      <span
                                        className={`inline-flex items-center justify-center w-4.5 h-4.5 rounded text-[9.5px] font-extrabold shrink-0 mt-0.5 ${gradeInfo.bg}`}
                                      >
                                        {gradeInfo.grade}
                                      </span>
                                    )}
                                  </div>

                                  {teaser && (
                                    <p className="text-[12px] text-[#555b54] line-clamp-2 mt-0.5 leading-snug">
                                      {teaser}
                                    </p>
                                  )}

                                  <div className="mt-1 text-[11px] text-[#8c948a] truncate tabular-nums">
                                    <span className="font-medium text-[#626961]">{authorLabel}</span>
                                    <span className="mx-1.5" aria-hidden="true">·</span>
                                    <span>{placeOrRegion}</span>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (item.kind === 'memo') {
                                      handleSelectPinFromDrawer({ kind: 'memo', memo: item.memo });
                                    } else {
                                      handleSelectPinFromDrawer({
                                        kind: 'specimen',
                                        specimen: item.specimen,
                                        lat: item.lat,
                                        lng: item.lng,
                                      });
                                    }
                                  }}
                                  aria-label="지도에서 위치 보기"
                                  className="w-11 h-11 -mr-1 rounded-full text-[#8c948a] hover:bg-[#eef0ec] hover:text-[#202320] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                                >
                                  <MapPin className="w-4 h-4" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </motion.div>
        </>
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
        userCenter={{ lat: radarCenter.lat, lng: radarCenter.lng }}
        userStats={userStats}
        bookmarkedPlaceIds={bookmarkedPlaceIds}
        onToggleBookmarkPlace={handleToggleBookmarkPlace}
        onSelectHotspot={handleSelectHotspot}
        onLocatePlaceOnMap={(place) => {
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(null);
          setActiveClusterArea(null);
          handleSelectHotspot(place);
          setSheetMode('collapsed');
        }}
        onOpenPlaceDetail={(place) => {
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(null);
          setActiveClusterArea(null);
          handleSelectHotspot(place);
          setSheetMode('collapsed');
        }}
        onSelectMemo={(memo) => {
          const targetZoom = memo.isProtectedSpecies ? 14 : 15;
          setActiveClusterArea(null);
          setShowCommunityMemos(true);
          setSelectedPinSpecimen(null);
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
            setSelectedPinSpecimen(sp);
            setViewportCenter({ lat: pt.lat, lng: pt.lng });
            mapInstanceRef.current?.flyTo([pt.lat, pt.lng], targetZoom, { duration: 0.75 });
          } else {
            onSelectSpecimen(sp);
          }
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
        onOpenSpecimenBySpecies={handleOpenOwnSpecimenBySpecies}
        allMemos={allUnblockedMemos}
        bookmarkedPlaceIds={bookmarkedPlaceIds}
        onToggleBookmarkPlace={handleToggleBookmarkPlace}
        onOpenPlaceDetail={(place) => {
          setActiveMemoDetailId(null);
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(null);
          handleSelectHotspot(place);
          setSheetMode('collapsed');
        }}
        onRequireStage2Community={() => setSoonOpenFeature('community')}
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
        onOpenLoginModal={onOpenLoginModal}
        onOpenMyPage={onOpenMyPage}
        onUpdateStats={onUpdateStats}
        onUpdateAccount={onUpdateAccount}
        onOpenPrivacySettings={onOpenPrivacySettings}
        onShowToast={onShowToast}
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
          } else if (target === 'liked_memos') {
            if (!communityActive) setSoonOpenFeature('community');
            else setActiveModal('liked_memos');
          } else if (target === 'ranking') {
            if (!rankingActive) setSoonOpenFeature('ranking');
            else setActiveModal('ranking');
          } else if (target === 'manage_memos') setActiveModal('manage_memos');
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
          handleSelectHotspot(place);
          setSheetMode('half');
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
        onSelectExplorer={(id) => openExplorerProfile(id, 'memos')}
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
        onOpenNotificationSettings={onOpenNotificationSettings}
        showCommunity={communityActive}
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
        onOpenNotificationSettings={onOpenNotificationSettings}
        onOpenPrivacySettings={onOpenPrivacySettings}
        showCommunity={communityActive}
        onRequireSoonOpen={(key) => setSoonOpenFeature(key)}
        onShowToast={onShowToast}
      />

      {/* 1단계 출시 미오픈 기능 안내 모달 ('곧 열려요') */}
      <AnimatePresence>
        {soonOpenFeature && (
          <div
            className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-5 bg-black/50 backdrop-blur-xs"
            onClick={() => setSoonOpenFeature(null)}
          >
            <motion.div
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 340 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[380px] bg-white rounded-t-[28px] sm:rounded-[28px] px-5 pt-4 pb-6 shadow-2xl border border-[#e6e9e5] space-y-4"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#f4fbdd] border border-[#c4eb43] text-[#527012] text-[11px] font-bold">
                  {SOON_OPEN_CONTENT[soonOpenFeature].badgeLabel}
                </span>
                <button
                  type="button"
                  onClick={() => setSoonOpenFeature(null)}
                  aria-label="닫기"
                  className="w-11 h-11 -mt-2 -mr-2 rounded-full text-[#8c948a] hover:text-[#202320] hover:bg-[#f4f5f4] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="space-y-1.5">
                <h4 className="text-[20px] font-bold text-[#202320] tracking-tight">
                  {SOON_OPEN_CONTENT[soonOpenFeature].title}
                </h4>
                <p className="text-[14px] text-[#626961] leading-relaxed">
                  {SOON_OPEN_CONTENT[soonOpenFeature].description}
                </p>
                <p className="text-[12px] text-[#8c948a] leading-relaxed pt-1">
                  {SOON_OPEN_CONTENT[soonOpenFeature].subNote}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSoonOpenFeature(null)}
                className="w-full h-12 rounded-2xl bg-[#202320] hover:bg-black text-white text-[15px] font-bold cursor-pointer"
              >
                확인
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 심플 탐험 기록 필터 바텀시트 */}
      <AnimatePresence>
        {isFilterSheetOpen && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4"
            onClick={() => setIsFilterSheetOpen(false)}
          >
            <motion.div
              initial={{ y: '100%', opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: '100%', opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-t-[28px] sm:rounded-[28px] p-5 pb-7 shadow-2xl space-y-5 border border-[#e6e9e5]"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-[17px] font-bold text-[#202320]">기록 필터</h3>
                <div className="flex items-center gap-2">
                  {hasScopeOrTypeFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setRecordViewFilter('all');
                        setShowMySpecimenPins(true);
                        setShowCommunityMemos(true);
                      }}
                      className="text-[12.5px] font-bold text-[#527012] hover:underline cursor-pointer px-2 py-1"
                    >
                      초기화
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsFilterSheetOpen(false)}
                    className="w-10 h-10 -mr-1.5 rounded-full bg-[#f4f5f4] hover:bg-[#e6e9e5] flex items-center justify-center text-[#202320] cursor-pointer"
                    aria-label="닫기"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* 1. 누구 기록 (Segmented) */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-[#8c948a] block">누구 기록</span>
                <div className="grid grid-cols-3 gap-1 p-1 bg-[#f4f5f4] rounded-2xl">
                  {[
                    { id: 'all' as const, label: '전체' },
                    { id: 'mine' as const, label: '내 기록만' },
                    { id: 'others' as const, label: '다른 탐험가' },
                  ].map((vf) => {
                    const lockedOthers = vf.id === 'others' && !communityActive;
                    const active = recordViewFilter === vf.id;
                    return (
                      <button
                        key={vf.id}
                        type="button"
                        onClick={() => {
                          if (lockedOthers) {
                            setIsFilterSheetOpen(false);
                            setSoonOpenFeature('community');
                            return;
                          }
                          handleSelectRecordAuthorScope(vf.id);
                        }}
                        className={`min-h-[40px] px-2 rounded-xl text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-white text-[#202320] shadow-xs'
                            : lockedOthers
                            ? 'text-[#b8beb6]'
                            : 'text-[#626961] hover:text-[#202320]'
                        }`}
                      >
                        {vf.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. 기록 종류 (내 기록 / 전체일 때만 단순 3선택) */}
              {recordViewFilter !== 'others' && (
                <div className="space-y-2">
                  <span className="text-xs font-bold text-[#8c948a] block">기록 종류</span>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-[#f4f5f4] rounded-2xl">
                    {[
                      {
                        id: 'both',
                        label: '모두',
                        active: showMySpecimenPins && showCommunityMemos,
                        onSelect: () => {
                          setShowMySpecimenPins(true);
                          setShowCommunityMemos(true);
                        },
                      },
                      {
                        id: 'specimens',
                        label: '내 도감만',
                        active: showMySpecimenPins && !showCommunityMemos,
                        onSelect: () => {
                          setShowMySpecimenPins(true);
                          setShowCommunityMemos(false);
                        },
                      },
                      {
                        id: 'memos',
                        label: '메모만',
                        active: !showMySpecimenPins && showCommunityMemos,
                        onSelect: () => {
                          setShowMySpecimenPins(false);
                          setShowCommunityMemos(true);
                        },
                      },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={opt.onSelect}
                        className={`min-h-[40px] px-2 rounded-xl text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          opt.active
                            ? 'bg-white text-[#202320] shadow-xs'
                            : 'text-[#626961] hover:text-[#202320]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setIsFilterSheetOpen(false)}
                className="w-full h-11 bg-[#202320] hover:bg-black text-white rounded-2xl text-[14.5px] font-bold cursor-pointer"
              >
                확인
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

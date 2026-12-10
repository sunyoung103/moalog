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
} from '../types';
import {
  Camera,
  Crosshair,
  ChevronDown,
  X,
  Search,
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
  ArrowUpDown,
  Lock,
  LayoutGrid,
  List,
  WifiOff,
  Copy,
  Map as MapIcon,
  ChevronLeft,
  ChevronRight,
  Compass,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { HorizontalScrollStrip } from './HorizontalScrollStrip';
import {
  classifySearchIntent,
  detectRegionContext,
  formatDistanceForUser,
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
  onOpenExportCard?: (specimen?: Specimen) => void;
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
  pendingHotspotToFocus?: BioBlitzCenter | null;
  onConsumePendingHotspot?: () => void;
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
type SourceTabType = 'all' | 'specimens' | 'my_memos' | 'others' | 'favorites';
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

function parseRelativeDays(dateStr?: string): number | null {
  if (!dateStr) return null;
  const s = dateStr.trim();
  if (!s) return null;
  if (s.includes('방금') || s.includes('분 전') || s.includes('시간 전') || s === '오늘') return 0;
  if (s === '어제') return 1;
  const dayMatch = s.match(/(\d+)\s*일\s*전/);
  if (dayMatch) return parseInt(dayMatch[1], 10);
  const weekMatch = s.match(/(\d+)\s*주\s*전/);
  if (weekMatch) return parseInt(weekMatch[1], 10) * 7;
  const monthMatch = s.match(/(\d+)\s*개?월\s*전/);
  if (monthMatch) return parseInt(monthMatch[1], 10) * 30;
  const isoMatch = s.match(/(\d{4})[.\-/년]\s*(\d{1,2})[.\-/월]\s*(\d{1,2})/);
  if (isoMatch) {
    const parsed = new Date(
      parseInt(isoMatch[1], 10),
      parseInt(isoMatch[2], 10) - 1,
      parseInt(isoMatch[3], 10)
    );
    if (!Number.isNaN(parsed.getTime())) {
      const diffMs = Date.now() - parsed.getTime();
      return Math.max(0, Math.floor(diffMs / 86400000));
    }
  }
  const mdMatch = s.match(/(\d{1,2})월\s*(\d{1,2})일/);
  if (mdMatch) {
    const now = new Date();
    const parsed = new Date(now.getFullYear(), parseInt(mdMatch[1], 10) - 1, parseInt(mdMatch[2], 10));
    if (parsed > now) parsed.setFullYear(now.getFullYear() - 1);
    return Math.max(0, Math.floor((now.getTime() - parsed.getTime()) / 86400000));
  }
  return null;
}

function buildThumbnailPinHtml(opts: {
  photoUrl: string;
  fallbackEmoji: string;
  isSelected: boolean;
  isProtected: boolean;
  isOtherExplorer: boolean;
  isBookmarkedMode: boolean;
  isPrivate: boolean;
}): string {
  const { photoUrl, fallbackEmoji, isSelected, isProtected, isOtherExplorer, isBookmarkedMode, isPrivate } = opts;
  const frameBorder = isSelected ? 'border-[2.5px] border-[#181a18]' : 'border-2 border-white';
  const imgContent = photoUrl
    ? `<img src="${photoUrl}" alt="" referrerpolicy="no-referrer" class="w-full h-full object-cover" />`
    : `<div class="w-full h-full bg-[#eef0ec] flex items-center justify-center text-[18px]">${fallbackEmoji}</div>`;
  const bottomBadge = isProtected
    ? `<span class="absolute -bottom-1 -right-1 w-[19px] h-[19px] rounded-full bg-white shadow-sm border border-black/10 flex items-center justify-center text-[10px]">🛡️</span>`
    : `<span class="absolute -bottom-1 -right-1 w-[19px] h-[19px] rounded-full bg-white shadow-sm border border-black/10 flex items-center justify-center text-[10.5px] leading-none">${fallbackEmoji}</span>`;
  const topLeftBadge = isOtherExplorer
    ? `<span class="absolute -top-1.5 -left-1.5 w-[18px] h-[18px] rounded-full bg-[#181a18] text-white border-[1.5px] border-white shadow-xs flex items-center justify-center text-[9px]">👤</span>`
    : isPrivate
    ? `<span class="absolute -top-1.5 -left-1.5 w-[18px] h-[18px] rounded-full bg-[#181a18] text-white border-[1.5px] border-white shadow-xs flex items-center justify-center text-[9px]">🔒</span>`
    : '';
  const topRightBadge = isBookmarkedMode
    ? `<span class="absolute -top-1.5 -right-1.5 w-[18px] h-[18px] rounded-full bg-[#181a18] text-white border-[1.5px] border-white shadow-xs flex items-center justify-center text-[9px]">🔖</span>`
    : '';

  return `
    <div class="relative flex flex-col items-center cursor-pointer transition-transform duration-150 ${
      isSelected ? 'scale-110 z-50' : 'hover:scale-105 z-20'
    }">
      <div class="relative w-[44px] h-[44px]">
        <div class="w-full h-full rounded-[12px] overflow-hidden bg-white shadow-[0_3px_12px_rgba(0,0,0,0.22)] ${frameBorder}">
          ${imgContent}
        </div>
        ${topLeftBadge}
        ${topRightBadge}
        ${bottomBadge}
      </div>
      ${
        isSelected
          ? '<div class="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[6px] border-t-[#181a18] -mt-[1px]"></div>'
          : ''
      }
    </div>
  `;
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
  pendingHotspotToFocus = null,
  onConsumePendingHotspot,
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
  const [radarCenter, setRadarCenter] = useState<BioBlitzCenter>(
    pendingHotspotToFocus || BIOBLITZ_HOTSPOTS[0]
  );
  const [viewportCenter, setViewportCenter] = useState<{ lat: number; lng: number }>({
    lat: (pendingHotspotToFocus || BIOBLITZ_HOTSPOTS[0]).lat,
    lng: (pendingHotspotToFocus || BIOBLITZ_HOTSPOTS[0]).lng,
  });
  const [isLocatingUser, setIsLocatingUser] = useState(false);
  const [locationPermissionDenied, setLocationPermissionDenied] = useState(false);
  const [isLocationPromptOpen, setIsLocationPromptOpen] = useState(false);
  const [localSearchQuery, setLocalSearchQuery] = useState(searchQuery);
  const [mapTileError, setMapTileError] = useState(false);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const hasTileLoadedRef = useRef<boolean>(false);
  const tileErrorCountRef = useRef<number>(0);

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

  // Selected Map Pin Inspector States (I-02)
  const [selectedPinSpecimen, setSelectedPinSpecimen] = useState<Specimen | null>(null);
  const [selectedPinMemo, setSelectedPinMemo] = useState<CommunityMemo | null>(null);
  const [overlappingGroup, setOverlappingGroup] = useState<ClusterAreaGroup | null>(null);

  // Bottom Drawer State ('collapsed': category bar only, 'half': half list/grid, 'full': seamless expanded list/grid)
  const [sheetMode, setSheetMode] = useState<'collapsed' | 'half' | 'full'>('half');
  const [fullSheetLayout, setFullSheetLayout] = useState<'list' | 'grid'>('list');
  const [sheetSortMode, setSheetSortMode] = useState<'distance' | 'latest'>('distance');
  const [fullSheetScrollTop, setFullSheetScrollTop] = useState(0);
  const [sheetDragOffset, setSheetDragOffset] = useState(0);
  const [isSheetDragging, setIsSheetDragging] = useState(false);
  const [mapViewportHeight, setMapViewportHeight] = useState<number>(680);
  const previousSheetModeRef = useRef<'collapsed' | 'half' | 'full'>('half');
  const sheetListScrollRef = useRef<HTMLDivElement | null>(null);
  const sheetDragStateRef = useRef<{
    active: boolean;
    startY: number;
    currentY: number;
    startTime: number;
    moved: boolean;
  }>({ active: false, startY: 0, currentY: 0, startTime: 0, moved: false });
  const suppressSheetClickRef = useRef(false);
  const [sourceTab, setSourceTab] = useState<SourceTabType>('all');
  const showMySpecimenPins = sourceTab === 'all' || sourceTab === 'specimens';
  const showCommunityMemos = sourceTab !== 'specimens';
  const recordViewFilter: 'all' | 'mine' | 'others' =
    sourceTab === 'my_memos' ? 'mine' : sourceTab === 'others' ? 'others' : 'all';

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
    if (!communityActive && sourceTab === 'others') {
      setSourceTab('all');
    }
    if (under14 && sourceTab !== 'all' && sourceTab !== 'specimens' && sourceTab !== 'my_memos') {
      setSourceTab('all');
    }
  }, [communityActive, under14, sourceTab]);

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

  // Unblocked & filtered Community Memos
  const visibleMemos = useMemo(() => {
    if (!showCommunityMemos) return [];
    const q = effectiveQuery.trim();
    const allowOverseas = isExplicitOverseasQuery(q) || !activeRegion.isKorea;
    return communityMemos
      .filter((m) => !blockedUserIds.includes(m.authorId))
      .filter((m) => communityActive || m.authorId === 'me')
      .filter((m) => {
        if (sourceTab === 'favorites') return bookmarkedMemoIds.includes(m.id);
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
    sourceTab,
    bookmarkedMemoIds,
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
    if (!showMySpecimenPins || recordViewFilter === 'others') return [];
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
  }, [
    specimenGpsPoints,
    showMySpecimenPins,
    recordViewFilter,
    selectedMapCategory,
    effectiveQuery,
    activeRegion.isKorea,
  ]);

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
    tileLayer.on('tileload', () => {
      hasTileLoadedRef.current = true;
      tileErrorCountRef.current = 0;
      setMapTileError(false);
    });
    tileLayer.on('tileerror', () => {
      tileErrorCountRef.current += 1;
      if (!hasTileLoadedRef.current && (tileErrorCountRef.current >= 4 || !navigator.onLine)) {
        setMapTileError(true);
      }
    });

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
      setOverlappingGroup(null);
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

    const handleOnline = () => {
      setIsOffline(false);
      setMapTileError(false);
      tileErrorCountRef.current = 0;
      tileLayerRef.current?.redraw();
    };
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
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
    hasTileLoadedRef.current = false;
    tileErrorCountRef.current = 0;
    setMapTileError(false);
    const tileServer = TILE_SERVERS[mapLayer];
    const newTileLayer = L.tileLayer(tileServer.url, {
      maxZoom: tileServer.maxZoom,
    });
    newTileLayer.on('tileload', () => {
      hasTileLoadedRef.current = true;
      tileErrorCountRef.current = 0;
      setMapTileError(false);
    });
    newTileLayer.on('tileerror', () => {
      tileErrorCountRef.current += 1;
      if (!hasTileLoadedRef.current && (tileErrorCountRef.current >= 4 || !navigator.onLine)) {
        setMapTileError(true);
      }
    });
    newTileLayer.addTo(mapInstanceRef.current);
    tileLayerRef.current = newTileLayer;
  }, [mapLayer]);

  const handleRetryMapTiles = () => {
    setMapTileError(false);
    setIsOffline(typeof navigator !== 'undefined' ? !navigator.onLine : false);
    tileErrorCountRef.current = 0;
    if (tileLayerRef.current) {
      tileLayerRef.current.redraw();
    }
    mapInstanceRef.current?.invalidateSize({ pan: false });
  };

  // Render Center Blue GPS Dot & Soft Ring (I-01t)
  useEffect(() => {
    if (!mapInstanceRef.current || !radarGroupRef.current) return;
    const radarGroup = radarGroupRef.current;
    radarGroup.clearLayers();

    const isGpsActive = radarCenter.id === 'user-current-gps';
    if (isGpsActive) {
      const gpsHaloCircle = L.circle([radarCenter.lat, radarCenter.lng], {
        radius: 900,
        stroke: false,
        fillColor: '#3b82f6',
        fillOpacity: 0.16,
      });
      radarGroup.addLayer(gpsHaloCircle);
    }

    const radarCenterIcon = L.divIcon({
      html: `
        <div class="relative flex items-center justify-center">
          <div class="w-4 h-4 rounded-full bg-[#2563eb] border-[2.5px] border-white shadow-md z-10"></div>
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

  // Render Photo-Thumbnail Pins & Zoom Clusters (I-01, I-01j, I-01p, I-01q, I-02b)
  useEffect(() => {
    if (!mapInstanceRef.current || !communityGroupRef.current || !markersGroupRef.current) return;
    const communityGroup = communityGroupRef.current;
    const markersGroup = markersGroupRef.current;
    communityGroup.clearLayers();
    markersGroup.clearLayers();

    const isFavoriteView = sourceTab === 'favorites';

    // 1. Protected species subtle habitat circles when zoomed in
    if (mapZoom >= 14) {
      visibleMemos.forEach((memo) => {
        if (!memo.isProtectedSpecies) return;
        const isSelected = selectedPinMemo?.id === memo.id;
        const circle = L.circle([memo.lat, memo.lng], {
          radius: 1000,
          color: '#6d8911',
          weight: isSelected ? 2 : 1,
          dashArray: '4, 4',
          fillColor: '#84cc16',
          fillOpacity: isSelected ? 0.18 : 0.08,
        });
        circle.on('click', () => {
          setOverlappingGroup(null);
          setActiveClusterArea(null);
          setSelectedPinSpecimen(null);
          setSelectedPinMemo(memo);
          mapInstanceRef.current?.flyTo([memo.lat, memo.lng], Math.max(15, mapZoom), { duration: 0.5 });
        });
        communityGroup.addLayer(circle);
      });

      filteredPoints.forEach((pt) => {
        if (!pt.isProtected) return;
        const isSelected = selectedPinSpecimen?.id === pt.specimen.id;
        const circle = L.circle([pt.lat, pt.lng], {
          radius: 1000,
          color: '#6d8911',
          weight: isSelected ? 2 : 1,
          dashArray: '4, 4',
          fillColor: '#84cc16',
          fillOpacity: isSelected ? 0.18 : 0.08,
        });
        circle.on('click', () => {
          setOverlappingGroup(null);
          setActiveClusterArea(null);
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(pt.specimen);
          mapInstanceRef.current?.flyTo([pt.lat, pt.lng], Math.max(15, mapZoom), { duration: 0.5 });
        });
        markersGroup.addLayer(circle);
      });
    }

    // 2. Grid clustering (wide radius when zoomed out <14 -> black circular counts; tight cell when zoomed in >=14 -> overlapping stack or single thumbnail pin)
    const gridSizeDeg =
      mapZoom < 14
        ? mapZoom <= 3
          ? 8
          : mapZoom <= 5
          ? 3
          : mapZoom <= 8
          ? 0.8
          : mapZoom <= 11
          ? 0.1
          : mapZoom <= 12
          ? 0.025
          : 0.012
        : 0.00018;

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

    clusterBuckets.forEach((bucket, bucketKey) => {
      const centerLat = bucket.latSum / bucket.count;
      const centerLng = bucket.lngSum / bucket.count;

      if (bucket.count === 1) {
        if (bucket.memos.length === 1) {
          const memo = bucket.memos[0];
          const isSelected = selectedPinMemo?.id === memo.id;
          const pinStyle = getCategoryPinStyle(memo.category);
          const iconHtml = buildThumbnailPinHtml({
            photoUrl: memo.photoUrl || '',
            fallbackEmoji: pinStyle.emoji,
            isSelected,
            isProtected: memo.isProtectedSpecies,
            isOtherExplorer: !under14 && memo.authorId !== 'me',
            isBookmarkedMode: isFavoriteView,
            isPrivate: memo.visibility === 'private',
          });
          const icon = L.divIcon({
            html: iconHtml,
            className: 'custom-community-memo-pin',
            iconSize: [48, isSelected ? 54 : 48],
            iconAnchor: [24, isSelected ? 52 : 24],
          });
          const marker = L.marker([memo.lat, memo.lng], {
            icon,
            zIndexOffset: isSelected ? 600 : 120,
          });
          marker.on('click', () => {
            setActiveClusterArea(null);
            setOverlappingGroup(null);
            setSelectedPinSpecimen(null);
            setSelectedPinMemo(memo);
            mapInstanceRef.current?.flyTo([memo.lat, memo.lng], Math.max(15, mapZoom), {
              duration: 0.5,
            });
          });
          communityGroup.addLayer(marker);
          return;
        }

        if (bucket.specimens.length === 1) {
          const sp = bucket.specimens[0];
          const isSelected = selectedPinSpecimen?.id === sp.id;
          const pinStyle = getCategoryPinStyle(sp.category);
          const photo =
            sp.originalImage || sp.stickerImage || sp.observations?.[0]?.photoUrl || '';
          const iconHtml = buildThumbnailPinHtml({
            photoUrl: photo,
            fallbackEmoji: pinStyle.emoji,
            isSelected,
            isProtected: isSpecimenProtected(sp),
            isOtherExplorer: false,
            isBookmarkedMode: false,
            isPrivate: false,
          });
          const icon = L.divIcon({
            html: iconHtml,
            className: 'custom-specimen-pin',
            iconSize: [48, isSelected ? 54 : 48],
            iconAnchor: [24, isSelected ? 52 : 24],
          });
          const marker = L.marker([centerLat, centerLng], {
            icon,
            zIndexOffset: isSelected ? 600 : 120,
          });
          marker.on('click', () => {
            setActiveClusterArea(null);
            setOverlappingGroup(null);
            setSelectedPinMemo(null);
            setSelectedPinSpecimen(sp);
            mapInstanceRef.current?.flyTo([centerLat, centerLng], Math.max(15, mapZoom), {
              duration: 0.5,
            });
          });
          markersGroup.addLayer(marker);
          return;
        }
      }

      // Multiple records in zoomed-out cluster (I-01j): solid black circle with real count -> zooms in on click
      if (mapZoom < 14) {
        const clusterIcon = L.divIcon({
          html: `
            <div class="w-10 h-10 rounded-full bg-[#181a18] text-white border-[2.5px] border-white shadow-[0_4px_14px_rgba(0,0,0,0.28)] flex items-center justify-center text-[13px] font-bold cursor-pointer hover:scale-110 transition-transform tabular-nums">
              ${bucket.count}
            </div>
          `,
          className: 'custom-cluster-pin',
          iconSize: [42, 42],
          iconAnchor: [21, 21],
        });
        const marker = L.marker([centerLat, centerLng], { icon: clusterIcon, zIndexOffset: 240 });
        marker.on('click', () => {
          setActiveClusterArea(null);
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(null);
          setOverlappingGroup(null);
          const nextZoom = Math.min(15, mapZoom + 2);
          scheduleBoundsSyncAfterFlight(mapInstanceRef.current);
          mapInstanceRef.current?.flyTo([centerLat, centerLng], nextZoom, { duration: 0.6 });
        });
        communityGroup.addLayer(marker);
        return;
      }

      // Zoomed-in (>= 14) overlapping records at exact spot (I-02b): stacked thumbnail pin + black badge -> opens ClusterRecordsModal
      const primaryMemo = bucket.memos[0];
      const primarySp = bucket.specimens[0];
      const primaryPhoto = primaryMemo
        ? primaryMemo.photoUrl || ''
        : primarySp?.originalImage ||
          primarySp?.stickerImage ||
          primarySp?.observations?.[0]?.photoUrl ||
          '';
      const primaryEmoji = getCategoryPinStyle(
        primaryMemo ? primaryMemo.category : primarySp?.category
      ).emoji;
      const isAnySelected =
        (selectedPinMemo && bucket.memos.some((m) => m.id === selectedPinMemo.id)) ||
        (selectedPinSpecimen && bucket.specimens.some((s) => s.id === selectedPinSpecimen.id));

      const overlapIcon = L.divIcon({
        html: `
          <div class="relative flex flex-col items-center cursor-pointer transition-transform duration-150 ${
            isAnySelected ? 'scale-110 z-50' : 'hover:scale-105 z-30'
          }">
            <div class="relative w-[46px] h-[46px]">
              <div class="absolute top-1 left-1 w-[42px] h-[42px] rounded-[12px] bg-[#dfe2de] border border-white shadow-xs"></div>
              <div class="relative w-[44px] h-[44px] rounded-[12px] overflow-hidden bg-white shadow-[0_3px_12px_rgba(0,0,0,0.24)] ${
                isAnySelected ? 'border-[2.5px] border-[#181a18]' : 'border-2 border-white'
              }">
                ${
                  primaryPhoto
                    ? `<img src="${primaryPhoto}" alt="" referrerpolicy="no-referrer" class="w-full h-full object-cover" />`
                    : `<div class="w-full h-full bg-[#eef0ec] flex items-center justify-center text-[18px]">${primaryEmoji}</div>`
                }
              </div>
              <span class="absolute -top-1.5 -right-1.5 min-w-[20px] h-[20px] px-1 rounded-full bg-[#181a18] text-white border-[1.5px] border-white shadow-sm flex items-center justify-center text-[10px] font-bold tabular-nums">${bucket.count}</span>
            </div>
          </div>
        `,
        className: 'custom-overlap-pin',
        iconSize: [50, 50],
        iconAnchor: [25, 25],
      });

      const marker = L.marker([centerLat, centerLng], { icon: overlapIcon, zIndexOffset: 260 });
      marker.on('click', () => {
        setSelectedPinSpecimen(null);
        setSelectedPinMemo(null);
        const map = mapInstanceRef.current;
        const container = mapContainerRef.current;
        if (map && container) {
          const pt = map.latLngToContainerPoint([centerLat, centerLng]);
          setClusterAnchorPoint({
            x: pt.x,
            y: pt.y,
            width: container.clientWidth,
            height: container.clientHeight,
          });
        }
        setActiveClusterArea({
          id: `overlap-${bucketKey}`,
          centerLat,
          centerLng,
          memos: bucket.memos,
          specimens: bucket.specimens,
        });
      });
      communityGroup.addLayer(marker);
    });
  }, [
    visibleMemos,
    filteredPoints,
    selectedPinMemo,
    selectedPinSpecimen,
    sourceTab,
    under14,
    mapZoom,
  ]);

  const handleSelectHotspot = (hotspot: BioBlitzCenter) => {
    setRadarCenter(hotspot);
    setViewportCenter({ lat: hotspot.lat, lng: hotspot.lng });
    if (mapInstanceRef.current) {
      scheduleBoundsSyncAfterFlight(mapInstanceRef.current);
      mapInstanceRef.current.flyTo([hotspot.lat, hotspot.lng], Math.max(14, mapZoom), { duration: 0.9 });
    }
  };

  useEffect(() => {
    if (!pendingHotspotToFocus) return;
    setRadarCenter(pendingHotspotToFocus);
    setViewportCenter({ lat: pendingHotspotToFocus.lat, lng: pendingHotspotToFocus.lng });
    if (mapInstanceRef.current) {
      scheduleBoundsSyncAfterFlight(mapInstanceRef.current);
      mapInstanceRef.current.flyTo(
        [pendingHotspotToFocus.lat, pendingHotspotToFocus.lng],
        14,
        { duration: 0.8 }
      );
    }
    onConsumePendingHotspot?.();
  }, [pendingHotspotToFocus]);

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

  const handleExpandTo3Km = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const nextZoom = Math.min(12.5, Math.max(10, map.getZoom() - 2));
    scheduleBoundsSyncAfterFlight(map);
    map.setZoom(nextZoom, { animate: true });
    window.setTimeout(() => {
      syncScopedBoundsFromMap(map);
    }, 320);
  };

  const handleLocateUser = (forceRetry = false) => {
    if (!forceRetry && locationPermissionDenied) {
      setIsLocationPromptOpen(true);
      return;
    }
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
        setIsLocationPromptOpen(false);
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

  const sortedMemos = useMemo(() => {
    const withDist = visibleMemos
      .filter((memo) => sourceTab === 'favorites' || isCoordInBounds(memo.lat, memo.lng, scopedBounds))
      .map((memo) => ({
        memo,
        distanceKm: getHaversineDistanceKm(radarCenter.lat, radarCenter.lng, memo.lat, memo.lng),
      }));
    if (sheetSortMode === 'distance') {
      withDist.sort((a, b) => a.distanceKm - b.distanceKm);
    }
    return withDist;
  }, [visibleMemos, sourceTab, scopedBounds, radarCenter, sheetSortMode]);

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
    | {
        kind: 'memo';
        key: string;
        memo: CommunityMemo;
        lat: number;
        lng: number;
        distanceKm: number;
        sortDateDays: number;
      }
    | {
        kind: 'specimen';
        key: string;
        specimen: Specimen;
        lat: number;
        lng: number;
        distanceKm: number;
        sortDateDays: number;
      };

  const pinDeck: PinDeckItem[] = useMemo(() => {
    const items: PinDeckItem[] = [];
    sortedMemos.forEach(({ memo, distanceKm }) => {
      const parsedDays = parseRelativeDays(memo.createdAt);
      items.push({
        kind: 'memo',
        key: `memo-${memo.id}`,
        memo,
        lat: memo.lat,
        lng: memo.lng,
        distanceKm,
        sortDateDays: parsedDays ?? 9999,
      });
    });
    sortedPoints.forEach((pt) => {
      const parsedDays = parseRelativeDays(pt.specimen.observations?.[0]?.date);
      items.push({
        kind: 'specimen',
        key: `sp-${pt.specimen.id}`,
        specimen: pt.specimen,
        lat: pt.lat,
        lng: pt.lng,
        distanceKm: pt.distanceKm,
        sortDateDays: parsedDays ?? 9999,
      });
    });
    if (sheetSortMode === 'distance') {
      items.sort((a, b) => a.distanceKm - b.distanceKm);
    } else {
      items.sort((a, b) => a.sortDateDays - b.sortDateDays || a.distanceKm - b.distanceKm);
    }
    return items;
  }, [sortedMemos, sortedPoints, sheetSortMode]);

  const handleOpenPinDeckItemDetail = (item: PinDeckItem) => {
    if (item.kind === 'specimen') {
      onSelectSpecimen(item.specimen);
      return;
    }
    setActiveMemoDetailId(item.memo.id);
    setSelectedPinMemo(null);
  };

  const handleSelectPinFromDrawer = (
    target:
      | { kind: 'memo'; memo: CommunityMemo }
      | { kind: 'specimen'; specimen: Specimen; lat: number; lng: number }
  ) => {
    previousSheetModeRef.current = sheetMode === 'full' ? 'half' : sheetMode;
    setOverlappingGroup(null);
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
    setOverlappingGroup(null);
    setSheetMode(previousSheetModeRef.current);
  };

  const handleResetMapFilters = () => {
    setSelectedMapCategory('all');
    setSourceTab('all');
    handleQueryChange('');
  };

  const handleSourceTabClick = (nextTab: Exclude<SourceTabType, 'all'>) => {
    if (nextTab === 'others' && !communityActive) {
      setSoonOpenFeature('community');
      return;
    }
    setSelectedPinMemo(null);
    setSelectedPinSpecimen(null);
    setActiveClusterArea(null);
    setOverlappingGroup(null);
    setSourceTab((prev) => (prev === nextTab ? 'all' : nextTab));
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
    !isLocationPromptOpen &&
    activeModal === 'none' &&
    !activeClusterArea &&
    !selectedPinMemo &&
    !selectedPinSpecimen;
  const hasActiveFilter =
    selectedMapCategory !== 'all' ||
    effectiveQuery.trim().length > 0 ||
    sourceTab !== 'all';

  const sortLabel =
    sourceTab === 'favorites' && sheetSortMode === 'latest'
      ? '최근 저장'
      : sheetSortMode === 'distance'
      ? '가까운 순'
      : '최신순';

  const collapsedSheetHeight = 56;
  const halfSheetHeight = Math.round(
    Math.max(264, Math.min(mapViewportHeight - 170, mapViewportHeight * 0.43))
  );
  const topChromeAllowance = under14 ? 66 : 112;
  const fullSheetHeight = Math.max(420, mapViewportHeight - topChromeAllowance);
  const currentDetentHeight =
    sheetMode === 'collapsed'
      ? collapsedSheetHeight
      : sheetMode === 'half'
      ? halfSheetHeight
      : fullSheetHeight;
  const animatedSheetHeight = Math.round(
    Math.max(collapsedSheetHeight - 6, Math.min(fullSheetHeight, currentDetentHeight - sheetDragOffset))
  );
  const expandRatio = Math.max(
    0,
    Math.min(1, (animatedSheetHeight - halfSheetHeight) / Math.max(1, fullSheetHeight - halfSheetHeight))
  );
  const isSheetExpandedVisual = expandRatio > 0.65;
  const isSheetCoveringTop = sheetMode === 'full' && expandRatio > 0.88;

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

      {/* Offline / Tile Load Error Overlay (I-01l) */}
      {(mapTileError || (isOffline && !hasTileLoadedRef.current)) && (
        <div className="absolute inset-0 z-10 bg-[#eef0ec] flex flex-col items-center justify-center px-6 text-center pb-24">
          <div className="w-12 h-12 rounded-2xl bg-white/85 flex items-center justify-center text-[#626961] shadow-xs mb-4">
            <WifiOff className="w-6 h-6" />
          </div>
          <h3 className="text-[17px] font-bold text-[#202320] tracking-tight">
            지도를 불러오지 못했어요
          </h3>
          <p className="text-[13px] text-[#8c948a] mt-1.5 leading-relaxed">
            네트워크 연결을 확인한 뒤 다시 시도해 주세요.
          </p>
          <button
            type="button"
            onClick={handleRetryMapTiles}
            className="mt-5 h-10 px-5 rounded-full bg-white border border-[#dfe2de] text-[13.5px] font-bold text-[#202320] hover:bg-[#f4f5f4] active:scale-95 transition-all cursor-pointer shadow-2xs"
          >
            다시 시도
          </button>
        </div>
      )}

      {/* ========================================================
          TOP FLOATING BAR (Smoothly docks to crisp white in I-03 full mode)
          ======================================================== */}
      <div
        style={{
          backgroundColor: `rgba(255, 255, 255, ${expandRatio})`,
        }}
        className={`absolute top-0 left-0 right-0 z-20 pointer-events-none ${
          isSheetDragging ? '' : 'transition-colors duration-250 ease-out'
        }`}
      >
        <div
          className={`pt-3 px-3 ${under14 ? 'pb-2.5' : 'pb-2.5 space-y-2.5'} ${
            isSheetCoveringTop ? 'border-b border-[#f0f1ef]' : ''
          }`}
        >
          {/* Row 1: Search Pill + Circular Menu Button */}
          <div className="flex items-center gap-2 pointer-events-auto">
            <div
              className={`flex-1 min-w-0 h-11 rounded-full text-[#626961] border flex items-center overflow-hidden transition-all duration-250 ease-out ${
                isSheetExpandedVisual
                  ? 'bg-[#f4f5f4] border-transparent shadow-none'
                  : 'bg-white/96 backdrop-blur-md border-black/[0.06] shadow-[0_2px_12px_rgba(0,0,0,0.06)]'
              }`}
            >
              <button
                type="button"
                onClick={() => setIsSearchModalOpen(true)}
                className="flex-1 min-w-0 h-full pl-3.5 pr-2 text-[13.5px] font-medium flex items-center gap-2.5 cursor-pointer text-left"
              >
                <Search className="w-4 h-4 text-[#202320] shrink-0" />
                <span className={`truncate ${effectiveQuery ? 'text-[#202320] font-semibold' : 'text-[#7c827b]'}`}>
                  {effectiveQuery
                    ? effectiveQuery
                    : under14
                    ? '내 기록 찾기'
                    : '지역이나 생물 이름으로 찾아보기'}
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
                  className="w-9 h-9 mr-1 rounded-full flex items-center justify-center text-[#626961] hover:text-[#202320] hover:bg-[#e9ece8] shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setActiveModal('menu')}
              className={`relative w-11 h-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer text-[#202320] active:scale-95 transition-all duration-250 ease-out border ${
                isSheetExpandedVisual
                  ? 'bg-[#f4f5f4] hover:bg-[#eaede9] border-transparent shadow-none'
                  : 'bg-white/96 backdrop-blur-md hover:bg-white border-black/[0.06] shadow-[0_2px_12px_rgba(0,0,0,0.06)]'
              }`}
              aria-label="탐험 메뉴"
              title="탐험 메뉴"
            >
              <Menu className="w-5 h-5 text-[#202320]" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#ff5100] ring-2 ring-white" />
              )}
            </button>
          </div>

          {/* Row 2: Map Scope Source Pills ONLY (Hidden in Under-14 mode) */}
          {!under14 && (
            <HorizontalScrollStrip className="flex items-center gap-1.5 pointer-events-auto">
              {(
                [
                  { id: 'specimens' as const, label: '내 도감' },
                  { id: 'my_memos' as const, label: '내 메모' },
                  { id: 'others' as const, label: '다른 탐험가' },
                  { id: 'favorites' as const, label: '즐겨찾기' },
                ]
              ).map((tab) => {
                const isActive = sourceTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleSourceTabClick(tab.id)}
                    className={`h-9 px-3.5 rounded-full text-[13px] font-semibold shrink-0 border transition-all duration-200 cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-[#181a18] text-white border-[#181a18] shadow-none'
                        : isSheetExpandedVisual
                        ? 'bg-white text-[#202320] border-[#e6e8e5] hover:bg-[#f7f8f7] shadow-none'
                        : 'bg-white/96 backdrop-blur-md text-[#202320] border-black/[0.06] shadow-[0_2px_8px_rgba(0,0,0,0.05)] hover:bg-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </HorizontalScrollStrip>
          )}
        </div>

        {/* I-01f Location Permission Off Translucent Banner */}
        {locationPermissionDenied && (
          <div
            style={{
              opacity: Math.max(0, 1 - expandRatio * 2.2),
              transform: `translateY(${Math.round(-expandRatio * 8)}px)`,
              pointerEvents: expandRatio > 0.25 ? 'none' : 'auto',
            }}
            className="mx-3 mt-0.5 rounded-2xl bg-[#e6e8e5]/92 backdrop-blur-md px-4 py-2.5 flex items-center justify-between shadow-sm transition-opacity duration-200"
          >
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#202320]">
              <AlertTriangle className="w-4 h-4 text-[#202320] shrink-0" />
              <span>위치 권한이 꺼져 있어요</span>
            </div>
            <button
              type="button"
              onClick={() => setIsLocationPromptOpen(true)}
              className="text-[13px] font-bold text-[#202320] hover:underline shrink-0 cursor-pointer"
            >
              설정 열기
            </button>
          </div>
        )}

        {/* Row 3: Centered "이 지역에서 다시 보기" + Right Floating Controls (Layers / GPS) */}
        <div
          style={{
            opacity: Math.max(0, 1 - expandRatio * 2.2),
            transform: `translateY(${Math.round(expandRatio * 10)}px)`,
            pointerEvents: 'none',
          }}
          className="relative px-3 mt-2 flex items-start justify-center"
        >
          <AnimatePresence>
            {showSearchHereButton && expandRatio <= 0.35 && (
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
                  className="h-9 px-4 rounded-full bg-white hover:bg-[#fafbfa] border border-black/[0.08] text-[#202320] text-[13px] font-bold shadow-[0_4px_14px_rgba(0,0,0,0.1)] flex items-center gap-1.5 cursor-pointer active:scale-95 transition-transform whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#202320]" />
                  <span>이 지역에서 다시 보기</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Right Floating Controls (Layers when !under14, GPS Locate) */}
          <div
            className={`absolute right-3 top-0 flex flex-col gap-2 ${
              expandRatio > 0.25 ? 'pointer-events-none' : 'pointer-events-auto'
            }`}
          >
            {!under14 && (
              <button
                type="button"
                onClick={() => setIsLayerSheetOpen(true)}
                className={`relative w-11 h-11 rounded-full bg-white/96 backdrop-blur-md shadow-[0_4px_14px_rgba(0,0,0,0.1)] flex items-center justify-center text-[#202320] hover:bg-white cursor-pointer transition-colors ${
                  mapLayer !== 'eco' ? 'border-2 border-[#181a18]' : 'border border-black/[0.06]'
                }`}
                title="지도 종류"
                aria-label="지도 종류"
              >
                <Layers className="w-5 h-5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => handleLocateUser(false)}
              disabled={isLocatingUser}
              className={`w-11 h-11 rounded-full shadow-[0_4px_14px_rgba(0,0,0,0.12)] flex items-center justify-center cursor-pointer transition-colors ${
                radarCenter.id === 'user-current-gps'
                  ? 'bg-[#2563eb] text-white border border-[#2563eb]'
                  : 'bg-white/96 backdrop-blur-md border border-black/[0.06] text-[#202320] hover:bg-white'
              }`}
              title="내 위치"
              aria-label="내 위치"
            >
              <Crosshair className={`w-5 h-5 ${isLocatingUser ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom-Left Zoom +/- Pill & Right Write Memo FAB (smoothly recede as sheet expands) */}
      {!selectedPinMemo && !selectedPinSpecimen && !activeClusterArea && (
        <>
          <div
            style={{
              bottom: animatedSheetHeight + 14,
              opacity: Math.max(0, 1 - expandRatio * 2.4),
              transform: `translateY(${Math.round(expandRatio * 12)}px)`,
              pointerEvents: expandRatio > 0.25 ? 'none' : 'auto',
            }}
            className="absolute left-3 z-20 w-10 rounded-full bg-white/96 backdrop-blur-md border border-black/[0.06] shadow-[0_4px_14px_rgba(0,0,0,0.1)] overflow-hidden flex flex-col divide-y divide-black/[0.06]"
          >
            <button
              type="button"
              onClick={() => mapInstanceRef.current?.zoomIn()}
              disabled={mapZoom >= TILE_SERVERS[mapLayer].maxZoom}
              className="w-10 h-10 flex items-center justify-center text-[#202320] hover:bg-black/4 disabled:opacity-35 cursor-pointer"
              title="지도 확대"
              aria-label="지도 확대"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => mapInstanceRef.current?.zoomOut()}
              disabled={mapZoom <= 3}
              className="w-10 h-10 flex items-center justify-center text-[#202320] hover:bg-black/4 disabled:opacity-35 cursor-pointer"
              title="지도 축소"
              aria-label="지도 축소"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>

          {!under14 && (
            <button
              type="button"
              style={{
                bottom: animatedSheetHeight + 14,
                opacity: Math.max(0, 1 - expandRatio * 2.4),
                transform: `scale(${1 - expandRatio * 0.08})`,
                pointerEvents: expandRatio > 0.25 ? 'none' : 'auto',
              }}
              onClick={() => {
                if (!communityActive) {
                  setSoonOpenFeature('community');
                  return;
                }
                setIsWriteMemoOpen(true);
              }}
              className="absolute right-3 z-20 w-12 h-12 rounded-full bg-[#181a18] hover:bg-black text-white shadow-[0_8px_22px_rgba(0,0,0,0.22)] flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
              title="메모 쓰기"
              aria-label="메모 쓰기"
            >
              <PenSquare className="w-5 h-5 text-white" />
            </button>
          )}
        </>
      )}

      {/* ========================================================
          I-02 SINGLE PIN PREVIEW SHEET (Matching I-02 ~ I-02g)
          ======================================================== */}
      <AnimatePresence>
        {(selectedPinMemo || selectedPinSpecimen) && (() => {
          const isMemo = Boolean(selectedPinMemo);
          const memo = selectedPinMemo;
          const sp = selectedPinSpecimen;

          const title = isMemo ? memo!.speciesKoreanName : sp!.koreanName;
          const category = isMemo ? memo!.category : sp!.category;
          const catBadge = getCategoryBadgeMeta(category);
          const isOwnRecord = !isMemo || memo!.authorId === 'me';
          const isPrivateRecord = Boolean(isMemo && memo!.visibility === 'private');
          const isProtectedRecord = isMemo ? memo!.isProtectedSpecies : isSpecimenProtected(sp!);

          const lat = isMemo
            ? memo!.lat
            : filteredPoints.find((p) => p.specimen.id === sp!.id)?.lat ?? radarCenter.lat;
          const lng = isMemo
            ? memo!.lng
            : filteredPoints.find((p) => p.specimen.id === sp!.id)?.lng ?? radarCenter.lng;
          const distLabel = formatDistLabel(
            getHaversineDistanceKm(radarCenter.lat, radarCenter.lng, lat, lng),
            unitSystem
          );
          const locationText = isMemo
            ? isProtectedRecord
              ? '대략적인 위치'
              : `${memo!.createdAt} · ${distLabel}`
            : isProtectedRecord
            ? '대략적인 위치'
            : `${sp!.locationCoord?.name || sp!.locationCoord?.city || '관찰 위치'} · ${distLabel}`;

          const rawPhotos: string[] = isMemo
            ? [memo!.photoUrl].filter(Boolean)
            : Array.from(
                new Set(
                  [
                    sp!.originalImage,
                    sp!.stickerImage,
                    ...(sp!.observations?.map((o) => o.photoUrl).filter(Boolean) || []),
                  ].filter(Boolean) as string[]
                )
              );

          const memoBody = isMemo
            ? memo!.memoText
            : sp!.observations?.[0]?.memo || sp!.wikiSummary || '';
          const isBookmarked = Boolean(isMemo && bookmarkedMemoIds.includes(memo!.id));
          const overlapTotal = overlappingGroup
            ? overlappingGroup.memos.length + overlappingGroup.specimens.length
            : 0;

          const handleOpenDetail = () => {
            if (isMemo) {
              setActiveMemoDetailId(memo!.id);
              setSelectedPinMemo(null);
            } else if (sp) {
              onSelectSpecimen(sp);
            }
          };

          return (
            <motion.div
              key={isMemo ? `preview-m-${memo!.id}` : `preview-sp-${sp!.id}`}
              initial={{ opacity: 0, y: 28 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 28 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32 }}
              className="absolute bottom-3 left-3 right-3 z-30 pointer-events-none flex flex-col items-start gap-2.5"
            >
              {/* I-02c Back to Overlapping Group Pill */}
              {overlappingGroup && overlapTotal > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const savedGroup = overlappingGroup;
                    setSelectedPinMemo(null);
                    setSelectedPinSpecimen(null);
                    setActiveClusterArea(savedGroup);
                  }}
                  className="pointer-events-auto h-9 px-3.5 rounded-full bg-white border border-black/[0.06] shadow-[0_4px_14px_rgba(0,0,0,0.12)] text-[13px] font-bold text-[#202320] flex items-center gap-1 cursor-pointer hover:bg-[#fafbfa]"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>겹친 기록 {overlapTotal}개</span>
                </button>
              )}

              <div className="pointer-events-auto w-full rounded-[24px] bg-white border border-black/[0.06] shadow-[0_12px_36px_rgba(0,0,0,0.16)] px-4 pt-2.5 pb-4">
                <div className="w-9 h-1 rounded-full bg-[#d9ddd8] mx-auto mb-2.5" />

                {/* Header row: Title + Category + Close X */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <h4 className="text-[19px] font-extrabold text-[#202320] leading-tight tracking-tight">
                        {title}
                      </h4>
                      <span className="text-[13px] font-medium text-[#8c948a] shrink-0">
                        {catBadge.label}
                      </span>
                    </div>
                    <p className="text-[12px] text-[#8c948a] mt-1 flex items-center gap-1 tabular-nums">
                      {isPrivateRecord && (
                        <>
                          <Lock className="w-3 h-3 text-[#626961] shrink-0" />
                          <span className="font-semibold text-[#626961]">나만 보기 ·</span>
                        </>
                      )}
                      {!isPrivateRecord && isOwnRecord && (
                        <span className="font-semibold text-[#626961]">
                          {isMemo ? '내 메모 ·' : '내 도감 ·'}
                        </span>
                      )}
                      <span className="truncate">{locationText}</span>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleClosePinPreview}
                    aria-label="미리보기 닫기"
                    className="w-8 h-8 rounded-full bg-[#f4f5f4] hover:bg-[#e8ebe7] flex items-center justify-center text-[#626961] shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Photo area (single hero image or horizontal multi-photo row I-02f) */}
                {rawPhotos.length > 1 ? (
                  <div
                    onClick={handleOpenDetail}
                    className="mt-3 flex items-center gap-2 overflow-x-auto scrollbar-none cursor-pointer"
                  >
                    {rawPhotos.slice(0, 3).map((src, idx) => {
                      const extraCount = rawPhotos.length - 3;
                      const showMoreBadge = idx === 2 && extraCount > 0;
                      return (
                        <div
                          key={`${src}-${idx}`}
                          className="relative w-[132px] h-[132px] rounded-[14px] overflow-hidden bg-[#f4f5f4] shrink-0"
                        >
                          <img
                            src={src}
                            alt={title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          {showMoreBadge && (
                            <div className="absolute inset-0 bg-black/40 flex items-center justify-center text-white text-[14px] font-bold">
                              +{extraCount}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : rawPhotos.length === 1 ? (
                  <button
                    type="button"
                    onClick={handleOpenDetail}
                    className="mt-3 w-full h-[176px] rounded-[14px] overflow-hidden bg-[#f4f5f4] block cursor-pointer"
                  >
                    <img
                      src={rawPhotos[0]}
                      alt={title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                ) : null}

                {memoBody && (
                  <p
                    onClick={handleOpenDetail}
                    className="mt-3 text-[13.5px] text-[#353a35] leading-relaxed line-clamp-2 cursor-pointer"
                  >
                    {memoBody}
                  </p>
                )}

                {/* Footer Pills */}
                <div className="mt-3.5 flex items-center justify-between gap-2">
                  {isMemo && !under14 ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (memo!.authorId !== 'me') {
                          openExplorerProfile(memo!.authorId, 'memos');
                        } else {
                          handleOpenDetail();
                        }
                      }}
                      className="h-9 px-3 rounded-full bg-[#f4f5f4] hover:bg-[#eaede9] flex items-center gap-1.5 text-[13px] font-semibold text-[#202320] cursor-pointer"
                    >
                      <span className="w-5 h-5 rounded-full bg-[#fdf6dc] flex items-center justify-center text-[11px]">
                        {memo!.authorId === 'me' ? '🧭' : memo!.authorEmoji || '🧭'}
                      </span>
                      <span className="truncate max-w-[120px]">{memo!.authorName}</span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#8c948a]" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleOpenDetail}
                      className="h-9 px-3.5 rounded-full bg-[#f4f5f4] hover:bg-[#eaede9] flex items-center gap-1 text-[13px] font-semibold text-[#202320] cursor-pointer"
                    >
                      <span>{isMemo ? '메모 보기' : '내 도감 보기'}</span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#8c948a]" />
                    </button>
                  )}

                  {isMemo && !under14 && (
                    <div className="flex items-center gap-2 shrink-0">
                      {!isPrivateRecord && (
                        <button
                          type="button"
                          onClick={() => handleToggleLike(memo!.id)}
                          className={`h-9 px-3.5 rounded-full border flex items-center gap-1.5 text-[13px] font-bold cursor-pointer transition-colors ${
                            memo!.likedByMe
                              ? 'bg-[#fff2eb] border-[#ffd3bf] text-[#ff5100]'
                              : 'bg-white border-[#e6e9e5] text-[#202320] hover:bg-[#f7f8f7]'
                          }`}
                        >
                          <Heart className={`w-3.5 h-3.5 ${memo!.likedByMe ? 'fill-current' : ''}`} />
                          <span className="tabular-nums">{memo!.likesCount}</span>
                        </button>
                      )}

                      {memo!.authorId !== 'me' && (
                        <button
                          type="button"
                          onClick={() => handleToggleBookmarkMemo(memo!.id)}
                          className={`h-9 px-3.5 rounded-full border flex items-center gap-1.5 text-[13px] font-bold cursor-pointer transition-colors ${
                            isBookmarked
                              ? 'bg-[#181a18] border-[#181a18] text-white'
                              : 'bg-white border-[#e6e9e5] text-[#202320] hover:bg-[#f7f8f7]'
                          }`}
                        >
                          <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                          <span>즐겨찾기</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* ========================================================
          UNIFIED 3-DETENT BOTTOM SHEET (Smooth I-01 -> I-03 transition)
          ======================================================== */}
      {!selectedPinMemo && !selectedPinSpecimen && !activeClusterArea && (
        <motion.div
          initial={false}
          animate={{
            height: animatedSheetHeight,
            borderTopLeftRadius: Math.round(24 * (1 - expandRatio)),
            borderTopRightRadius: Math.round(24 * (1 - expandRatio)),
          }}
          transition={
            isSheetDragging
              ? { duration: 0 }
              : { type: 'spring', stiffness: 320, damping: 32, mass: 0.85 }
          }
          style={{
            boxShadow:
              expandRatio >= 0.9
                ? 'none'
                : `0 -8px 32px rgba(0, 0, 0, ${(0.09 * (1 - expandRatio)).toFixed(3)})`,
          }}
          className={`absolute bottom-0 left-0 right-0 z-20 bg-white overflow-hidden flex flex-col ${
            isSheetCoveringTop ? '' : 'border-t border-black/[0.06]'
          }`}
        >
          {/* Sheet Drag Handle (smoothly tucks away in full mode) + Full-Width Category Tabs + Quiet Meta/View Bar */}
          <div
            className="shrink-0 touch-none bg-white border-b border-[#efefef]"
            onPointerDown={(e) => beginSheetPointerDrag(e.clientY)}
          >
            <div
              style={{
                height: Math.round(18 * (1 - expandRatio)),
                opacity: Math.max(0, 1 - expandRatio * 1.45),
              }}
              className="overflow-hidden flex items-center justify-center"
            >
              <button
                type="button"
                aria-label="시트 높이 조절"
                onClick={() => {
                  if (suppressSheetClickRef.current) return;
                  setSheetMode((prev) =>
                    prev === 'collapsed' ? 'half' : prev === 'half' ? 'full' : 'half'
                  );
                }}
                className="w-full h-full flex items-center justify-center cursor-pointer"
              >
                <span className="w-9 h-1 rounded-full bg-[#d9ddd8] block" />
              </button>
            </div>

            {/* Full-Width Category Underline Tabs (Distinct from Top Map Source Pills) */}
            <div className="px-4 h-10" onPointerDown={(e) => e.stopPropagation()}>
              <HorizontalScrollStrip
                stopPropagationOnPointerDown
                className="w-full flex items-center gap-5 h-full overflow-x-auto scrollbar-none"
              >
                {orderedMapCategories.map((cat) => {
                  const isActive = selectedMapCategory === cat.id;
                  return (
                    <button
                      key={`sheet-cat-${cat.id}`}
                      type="button"
                      onClick={() => {
                        setSelectedMapCategory(cat.id);
                        setSelectedPinMemo(null);
                        setSelectedPinSpecimen(null);
                      }}
                      className={`relative h-full flex items-center gap-1.5 text-[13.5px] shrink-0 cursor-pointer whitespace-nowrap transition-colors ${
                        isActive
                          ? 'font-bold text-[#181a18]'
                          : 'font-medium text-[#8c948a] hover:text-[#202320]'
                      }`}
                    >
                      {cat.emoji && <span className="text-[13px]">{cat.emoji}</span>}
                      <span>{cat.label}</span>
                      {isActive && (
                        <motion.span
                          layoutId="fieldMapSheetCatUnderline"
                          transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                          className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#181a18] rounded-full"
                        />
                      )}
                    </button>
                  );
                })}
              </HorizontalScrollStrip>
            </div>

            {/* Quiet Meta + 1-Tap Sort + Segmented List/Grid Controls (visible when expanded) */}
            {sheetMode !== 'collapsed' && (
              <div
                className="px-4 h-9 bg-[#fafbfa] border-t border-[#f2f3f2] flex items-center justify-between gap-2"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span className="text-[12px] font-medium text-[#7c827b] truncate tabular-nums">
                  {sourceTab === 'favorites'
                    ? `저장한 메모 ${totalVisibleRecordsCount}개 · ${
                        activeRegion.isKorea ? radarCenter.name : '전체 지역'
                      }`
                    : mapZoom < 14
                    ? `${radarCenter.name} 일대 ${totalVisibleRecordsCount}개 · 핀 선택 시 확대`
                    : `주변 기록 ${totalVisibleRecordsCount}개`}
                </span>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setSheetSortMode((prev) => (prev === 'distance' ? 'latest' : 'distance'))
                    }
                    className="h-7 px-2 rounded-lg text-[12px] font-semibold text-[#353a35] hover:bg-[#eef0ec] flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                    title="정렬 전환"
                  >
                    <ArrowUpDown className="w-3 h-3 text-[#626961]" />
                    <span>{sortLabel}</span>
                  </button>

                  <div className="flex items-center bg-[#eceeed] p-0.5 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setFullSheetLayout('list')}
                      aria-label="목록 보기"
                      className={`w-6 h-6 rounded-md flex items-center justify-center transition-all cursor-pointer ${
                        fullSheetLayout === 'list'
                          ? 'bg-white text-[#181a18] shadow-2xs'
                          : 'text-[#7c827b] hover:text-[#202320]'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setFullSheetLayout('grid')}
                      aria-label="격자 보기"
                      className={`w-6 h-6 rounded-md flex items-center justify-center transition-all cursor-pointer ${
                        fullSheetLayout === 'grid'
                          ? 'bg-white text-[#181a18] shadow-2xs'
                          : 'text-[#7c827b] hover:text-[#202320]'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Sheet Scrollable Body (Hidden when collapsed) */}
          {sheetMode !== 'collapsed' && (
            <div className="relative flex-1 min-h-0 flex flex-col bg-white overflow-hidden">
              <div
                ref={sheetListScrollRef}
                onScroll={(e) => setFullSheetScrollTop(e.currentTarget.scrollTop)}
                onPointerDown={(e) => {
                  if ((sheetListScrollRef.current?.scrollTop ?? 0) <= 2) {
                    beginSheetPointerDrag(e.clientY);
                  }
                }}
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain scrollbar-thin pb-14 bg-white"
              >
                {/* Matching Place Strip if searching a region */}
                {matchingHotspotsForQuery.length > 0 && (
                  <div className="px-4 py-3 bg-[#fafbfa] border-b border-[#ecefed]">
                    <p className="text-[11px] font-bold text-[#626961] mb-2 tabular-nums">
                      장소 {matchingHotspotsForQuery.length}곳 · 눌러서 바로 이동
                    </p>
                    <HorizontalScrollStrip stopPropagationOnPointerDown className="flex items-center gap-2 pb-0.5">
                      {matchingHotspotsForQuery.map((spot) => (
                        <button
                          key={spot.id}
                          type="button"
                          onClick={() => {
                            handleSelectHotspot(spot);
                            setSheetMode('half');
                          }}
                          className="shrink-0 min-h-[44px] px-3 py-2 rounded-2xl bg-white border border-[#e6e9e5] hover:border-[#202320] text-left flex items-center gap-2 cursor-pointer"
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

                {isLocatingUser ? (
                  /* I-03d / I-03gd Loading Skeletons */
                  fullSheetLayout === 'grid' ? (
                    <div className="p-4 grid grid-cols-3 gap-2.5 animate-pulse">
                      {[1, 2, 3, 4, 5, 6].map((n) => (
                        <div key={`skel-g-${n}`} className="space-y-1.5">
                          <div className="aspect-square rounded-[14px] bg-[#eceeed]" />
                          <div className="h-3 w-3/4 rounded bg-[#eceeed]" />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-4 space-y-4 animate-pulse">
                      {[1, 2, 3, 4].map((n) => (
                        <div key={`skel-l-${n}`} className="flex items-center gap-3.5">
                          <div className="w-16 h-16 rounded-[14px] bg-[#eceeed] shrink-0" />
                          <div className="flex-1 space-y-2">
                            <div className="h-4 w-28 rounded bg-[#eceeed]" />
                            <div className="h-3 w-40 rounded bg-[#eceeed]" />
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : pinDeck.length === 0 ? (
                  sourceTab === 'favorites' ? (
                    /* I-01r Empty Favorites State */
                    <div className="p-4">
                      <div className="p-4 rounded-[20px] bg-[#f7f8f7] flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-full bg-[#e6e8e5] flex items-center justify-center shrink-0 text-[#626961]">
                            <Bookmark className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <h4 className="text-[14px] font-bold text-[#202320]">
                              저장한 메모가 없어요
                            </h4>
                            <p className="text-[12px] text-[#8c948a] mt-0.5 leading-snug">
                              마음에 드는 메모에서 즐겨찾기를 눌러 보세요
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSourceTab('all')}
                          className="h-9 px-3.5 rounded-xl bg-white border border-[#dfe2de] text-[12.5px] font-bold text-[#202320] shrink-0 cursor-pointer"
                        >
                          지도 둘러보기
                        </button>
                      </div>
                    </div>
                  ) : selectedMapCategory !== 'all' || sourceTab !== 'all' ? (
                    /* I-01h Category / Source Filter Empty State */
                    <div className="p-4">
                      <div className="p-4 rounded-[20px] bg-[#f7f8f7] flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-full bg-[#e6e8e5] flex items-center justify-center shrink-0 text-[#626961]">
                            <Compass className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <h4 className="text-[14px] font-bold text-[#202320] leading-snug">
                              이 근처엔 아직 {selectedCategoryObj.id === 'all' ? '' : `${selectedCategoryObj.label} `}기록이 없어요
                            </h4>
                            <p className="text-[12px] text-[#8c948a] mt-0.5 leading-snug">
                              범위를 넓히면 더 많은 기록을 볼 수 있어요
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (unscopedRecordsCount > 0 && mapZoom > 12.5) {
                              handleExpandTo3Km();
                            } else {
                              handleResetMapFilters();
                            }
                          }}
                          className="h-9 px-3.5 rounded-xl bg-white border border-[#dfe2de] text-[12.5px] font-bold text-[#202320] shrink-0 cursor-pointer whitespace-nowrap"
                        >
                          {unscopedRecordsCount > 0 && mapZoom > 12.5 ? '3km로 넓히기' : '전체 보기'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* I-01k No Nearby Records Empty State */
                    <div className="px-6 py-10 flex flex-col items-center text-center">
                      <div className="w-12 h-12 rounded-2xl bg-[#f4f5f4] flex items-center justify-center text-[#626961] mb-3.5">
                        <MapPin className="w-6 h-6" />
                      </div>
                      <h4 className="text-[16px] font-bold text-[#202320]">
                        아직 이 근처엔 탐험 기록이 없어요
                      </h4>
                      <p className="text-[13px] text-[#8c948a] mt-1">
                        {radarCenter.name}에서 처음 발견한 탐험가가 되어 보세요!
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          if (under14) {
                            onOpenLens?.();
                          } else if (!communityActive) {
                            setSoonOpenFeature('community');
                          } else {
                            setIsWriteMemoOpen(true);
                          }
                        }}
                        className="mt-5 w-full h-12 rounded-2xl bg-[#181a18] hover:bg-black text-white text-[14.5px] font-bold cursor-pointer"
                      >
                        {under14 ? '도감 기록 추가하기' : '첫 메모 남기기'}
                      </button>
                    </div>
                  )
                ) : fullSheetLayout === 'grid' ? (
                  /* I-03g 3-Column Photo Grid */
                  <div className="p-4 pt-3 grid grid-cols-3 gap-2.5 bg-white">
                    {pinDeck.map((item) => {
                      const cat = item.kind === 'memo' ? item.memo.category : item.specimen.category;
                      const catBadge = getCategoryBadgeMeta(cat);
                      const title =
                        item.kind === 'memo' ? item.memo.speciesKoreanName : item.specimen.koreanName;
                      const photos =
                        item.kind === 'memo'
                          ? [item.memo.photoUrl].filter(Boolean)
                          : Array.from(
                              new Set(
                                [
                                  item.specimen.originalImage,
                                  item.specimen.stickerImage,
                                  ...(item.specimen.observations?.map((o) => o.photoUrl).filter(Boolean) || []),
                                ].filter(Boolean) as string[]
                              )
                            );
                      const photo = photos[0] || '';
                      const isPrivateRecord = item.kind === 'memo' && item.memo.visibility === 'private';

                      return (
                        <button
                          key={`grid-${item.key}`}
                          type="button"
                          onClick={() => handleOpenPinDeckItemDetail(item)}
                          className="group text-left cursor-pointer"
                        >
                          <div className="relative aspect-square rounded-[14px] bg-[#eef0ec] overflow-hidden">
                            {photo ? (
                              <img
                                src={photo}
                                alt={title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center">
                                <Camera className="w-5 h-5 text-[#8c948a]" />
                              </div>
                            )}
                            {isPrivateRecord && (
                              <span className="absolute top-1.5 left-1.5 w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center">
                                <Lock className="w-3 h-3" />
                              </span>
                            )}
                            {photos.length > 1 && (
                              <span className="absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center">
                                <Copy className="w-3 h-3" />
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-[12px] font-semibold text-[#202320] truncate flex items-center gap-1">
                            <span>{catBadge.emoji}</span>
                            <span className="truncate">{title}</span>
                          </p>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  /* I-01 / I-03 / 14세 미만 Clean Vertical List */
                  <div className="divide-y divide-[#f4f5f4] bg-white">
                    {pinDeck.map((item) => {
                      const cat = item.kind === 'memo' ? item.memo.category : item.specimen.category;
                      const catBadge = getCategoryBadgeMeta(cat);
                      const title =
                        item.kind === 'memo' ? item.memo.speciesKoreanName : item.specimen.koreanName;
                      const photos =
                        item.kind === 'memo'
                          ? [item.memo.photoUrl].filter(Boolean)
                          : Array.from(
                              new Set(
                                [
                                  item.specimen.originalImage,
                                  item.specimen.stickerImage,
                                  ...(item.specimen.observations?.map((o) => o.photoUrl).filter(Boolean) || []),
                                ].filter(Boolean) as string[]
                              )
                            );
                      const photo = photos[0] || '';
                      const isOwnRecord =
                        item.kind === 'specimen' || (item.kind === 'memo' && item.memo.authorId === 'me');
                      const isPrivateRecord = item.kind === 'memo' && item.memo.visibility === 'private';
                      const isProtectedRecord =
                        item.kind === 'memo'
                          ? item.memo.isProtectedSpecies
                          : isSpecimenProtected(item.specimen);
                      const dateText =
                        item.kind === 'memo'
                          ? item.memo.createdAt
                          : item.specimen.observations?.[0]?.date || '';
                      const locText =
                        item.kind === 'memo'
                          ? isProtectedRecord
                            ? item.memo.regionLabel
                            : item.memo.placeName
                          : isProtectedRecord
                          ? getProtectedRegionLabel(
                              item.specimen.locationCoord?.name,
                              item.specimen.locationCoord?.city,
                              item.specimen.locationCoord?.district
                            )
                          : item.specimen.locationCoord?.name || item.specimen.locationCoord?.city || '';
                      const distText = isProtectedRecord
                        ? locText
                        : radarCenter.id === 'user-current-gps'
                        ? formatDistLabel(item.distanceKm, unitSystem)
                        : locText || formatDistLabel(item.distanceKm, unitSystem);

                      return (
                        <button
                          key={`list-${item.key}`}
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
                          className="w-full px-4 py-3 flex items-center gap-3.5 hover:bg-[#fafbfa] transition-colors cursor-pointer text-left"
                        >
                          <div className="relative w-16 h-16 rounded-[14px] bg-[#eef0ec] overflow-hidden shrink-0">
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
                            {photos.length > 1 && (
                              <span className="absolute bottom-1 right-1 w-5 h-5 rounded-full bg-black/65 text-white flex items-center justify-center">
                                <Copy className="w-2.5 h-2.5" />
                              </span>
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <h4 className="text-[15.5px] font-bold text-[#202320] truncate leading-snug">
                              {title}
                            </h4>
                            <p className="text-[12.5px] text-[#8c948a] mt-0.5 flex items-center gap-1 truncate tabular-nums">
                              {isPrivateRecord && (
                                <>
                                  <Lock className="w-3 h-3 text-[#626961] shrink-0" />
                                  <span className="font-medium text-[#626961] shrink-0">나만 보기 ·</span>
                                </>
                              )}
                              {!isPrivateRecord && isOwnRecord && !under14 && (
                                <span className="font-medium text-[#626961] shrink-0">
                                  {item.kind === 'specimen' ? '내 도감 ·' : '내 메모 ·'}
                                </span>
                              )}
                              <span>{catBadge.emoji}</span>
                              <span>{catBadge.label}</span>
                              {!under14 && !isOwnRecord && item.kind === 'memo' && (
                                <>
                                  <span>·</span>
                                  <span className="truncate">{item.memo.authorName}</span>
                                </>
                              )}
                              {under14 && dateText && (
                                <>
                                  <span>·</span>
                                  <span>{dateText}</span>
                                </>
                              )}
                              {distText && (
                                <>
                                  <span>·</span>
                                  <span className="truncate">{distText}</span>
                                </>
                              )}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* I-03s / Under-14 Floating Centered Black "지도 보기" Pill when Scrolled */}
              <AnimatePresence>
                {sheetMode === 'full' && fullSheetScrollTop > 40 && (
                  <motion.button
                    type="button"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 12 }}
                    transition={{ duration: 0.16 }}
                    onClick={() => {
                      setFullSheetScrollTop(0);
                      setSheetMode('half');
                    }}
                    className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 h-10 px-4 rounded-full bg-[#181a18] hover:bg-black text-white text-[13.5px] font-bold shadow-[0_6px_20px_rgba(0,0,0,0.22)] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <MapIcon className="w-4 h-4" />
                    <span>지도 보기</span>
                  </motion.button>
                )}
              </AnimatePresence>
            </div>
          )}
        </motion.div>
      )}

      {/* ========================================================
          I-01m 지도 종류 BOTTOM SHEET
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
              className="w-full max-w-lg bg-white rounded-t-[28px] px-5 pt-3 pb-7 shadow-2xl space-y-5"
            >
              <div className="w-10 h-1 rounded-full bg-[#d9ddd8] mx-auto" />

              <div>
                <h3 className="text-[20px] font-bold text-[#202320] tracking-tight">지도 종류</h3>
                <p className="text-[13px] text-[#8c948a] mt-1">
                  지도 배경만 바뀌고 보이는 기록은 그대로예요
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3">
                {(
                  [
                    { id: 'eco' as const, label: '일반', previewBg: 'bg-white' },
                    { id: 'satellite' as const, label: '위성', previewBg: 'bg-[#d8ded4]' },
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
                        setIsLayerSheetOpen(false);
                        onShowToast?.(`${layerOpt.label} 지도로 바꿨어요.`);
                      }}
                      className="flex flex-col items-center gap-2 cursor-pointer"
                    >
                      <div
                        className={`w-full h-[76px] rounded-[18px] ${layerOpt.previewBg} transition-all flex items-center justify-center overflow-hidden ${
                          isSelected
                            ? 'border-2 border-[#181a18] shadow-xs'
                            : 'border border-[#e6e9e5]'
                        }`}
                      >
                        {layerOpt.id === 'eco' && (
                          <div className="w-full h-full opacity-40 relative">
                            <div className="absolute inset-x-0 top-6 h-1.5 bg-[#d9ddd8]" />
                            <div className="absolute inset-y-0 left-8 w-1.5 bg-[#d9ddd8]" />
                          </div>
                        )}
                        {layerOpt.id === 'satellite' && (
                          <div className="w-full h-full bg-gradient-to-br from-[#c9d3c4] via-[#d7ded3] to-[#b8c4b4] opacity-80" />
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
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================
          MODALS (H-10, Cluster, 61, 15/62, Write, 46/42, 58/68c/H-11)
          ======================================================== */}
      {/* 클러스터 / 겹친 기록 목록 팝오버 (I-02b) */}
      <ClusterRecordsModal
        cluster={activeClusterArea}
        anchorPoint={clusterAnchorPoint}
        userCenter={{ lat: radarCenter.lat, lng: radarCenter.lng }}
        unitSystem={unitSystem}
        under14={under14}
        onClose={() => setActiveClusterArea(null)}
        onSelectMemo={(memo) => {
          const groupSnapshot = activeClusterArea;
          setActiveClusterArea(null);
          previousSheetModeRef.current = sheetMode === 'full' ? 'half' : sheetMode;
          setOverlappingGroup(groupSnapshot);
          setSelectedPinSpecimen(null);
          setSelectedPinMemo(memo);
          mapInstanceRef.current?.flyTo([memo.lat, memo.lng], Math.max(15, mapZoom), { duration: 0.55 });
        }}
        onSelectSpecimen={(sp) => {
          const groupSnapshot = activeClusterArea;
          setActiveClusterArea(null);
          const pt = specimenGpsPoints.find((p) => p.specimen.id === sp.id);
          if (pt) {
            previousSheetModeRef.current = sheetMode === 'full' ? 'half' : sheetMode;
            setOverlappingGroup(groupSnapshot);
            setSelectedPinMemo(null);
            setSelectedPinSpecimen(sp);
            mapInstanceRef.current?.flyTo([pt.lat, pt.lng], Math.max(15, mapZoom), { duration: 0.55 });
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
          setOverlappingGroup(null);
          handleSelectHotspot(place);
          setSheetMode('half');
        }}
        onOpenPlaceDetail={(place) => {
          setSelectedPinMemo(null);
          setSelectedPinSpecimen(null);
          setActiveClusterArea(null);
          setOverlappingGroup(null);
          handleSelectHotspot(place);
          setSheetMode('half');
        }}
        onSelectMemo={(memo) => {
          const targetZoom = memo.isProtectedSpecies ? 14 : 15;
          setActiveClusterArea(null);
          setOverlappingGroup(null);
          if (sourceTab === 'specimens') setSourceTab('all');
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
          setOverlappingGroup(null);
          const pt = specimenGpsPoints.find((p) => p.specimen.id === sp.id);
          if (pt) {
            const targetZoom = pt.isProtected ? 14 : 15;
            if (sourceTab === 'my_memos' || sourceTab === 'others' || sourceTab === 'favorites') {
              setSourceTab('all');
            }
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

      {/* I-01e 위치 권한 안내 BOTTOM SHEET */}
      <AnimatePresence>
        {isLocationPromptOpen && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-xs"
            onClick={() => setIsLocationPromptOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 360 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg bg-white rounded-t-[28px] px-6 pt-3 pb-8 shadow-2xl flex flex-col items-center text-center"
            >
              <div className="w-10 h-1 rounded-full bg-[#d9ddd8] mb-6" />
              <div className="w-14 h-14 rounded-full bg-[#eef4ff] flex items-center justify-center text-[#2563eb] mb-4">
                <Crosshair className="w-6 h-6" />
              </div>
              <h3 className="text-[19px] font-bold text-[#202320] leading-snug">
                주변 기록을 보려면 위치 권한이 필요해요
              </h3>
              <p className="text-[13.5px] text-[#8c948a] mt-2 leading-relaxed">
                현재 위치 주변의 생물 기록을 지도에 보여드릴게요.
                <br />
                위치 정보는 기기에서만 사용돼요.
              </p>

              <button
                type="button"
                onClick={() => handleLocateUser(true)}
                className="mt-6 w-full h-12 rounded-2xl bg-[#181a18] hover:bg-black text-white text-[14.5px] font-bold cursor-pointer"
              >
                위치 권한 허용하기
              </button>
              <button
                type="button"
                onClick={() => setIsLocationPromptOpen(false)}
                className="mt-2 h-10 px-4 text-[13.5px] font-semibold text-[#8c948a] hover:text-[#202320] cursor-pointer"
              >
                나중에 할게요
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

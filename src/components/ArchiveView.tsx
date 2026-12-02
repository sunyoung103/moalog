import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowUpDown,
  ChevronDown,
  Check,
  Sticker,
  ImageIcon,
  ChevronRight,
  HelpCircle,
  Camera,
  Flame,
  MapPin,
  Volume2,
  X,
  Download,
  ChevronLeft,
  Clock,
  Share2,
  Trash2,
  Compass,
  Feather,
  Leaf,
  Cat,
  Bug,
  BarChart3,
  Sun,
  Droplets,
  Fish,
  Sparkles,
  Search,
  Lock,
  Settings,
  Gift,
} from 'lucide-react';
import { Specimen, UserStats, SpecimenCategory, NaturalistPersona, UserAccount } from '../types';
import { SPECIES_ECOLOGY_ENCYCLOPEDIA, NATURALIST_PERSONAS, HOTSPOT_DATA } from '../data/hotspots';
import { ReportView } from './ReportView';
import { ExportCardModal } from './ExportCardModal';
import {
  GestureArchiveCollection,
  getCategoryDisplayLabel,
  resolveSpecimenOrder,
} from './GestureArchiveCollection';
import { formatSpeciesDisplayName, getSpeciesEnglishName, getSpeciesPrimaryName } from '../utils/speciesNameHelper';
import { getFreeSlotSummary } from '../utils/referralEvent';
import { getUnder14DesignFlags } from '../utils/levelPolicy';

const personaToCategory: Record<string, string> = {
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
  invertebrates: 'invertebrates',
};

function matchesArchiveCategory(
  category: string | undefined,
  targetCat: SpecimenCategory | 'invertebrates' | 'herptiles',
): boolean {
  if (targetCat === 'all') return true;
  if (targetCat === 'invertebrates') {
    return category === 'arachnids' || category === 'mollusks' || category === 'crustaceans';
  }
  if (targetCat === 'herptiles') {
    return category === 'amphibians' || category === 'reptiles';
  }
  return category === targetCat;
}

function parseObsDateTime(dateStr?: string, timeStr?: string): number {
  if (!dateStr) return 0;
  const dateMatch = dateStr.replace(/-/g, '.').match(/(\d{4})\.(\d{1,2})\.(\d{1,2})/);
  if (!dateMatch) {
    const fallback = Date.parse(dateStr);
    return Number.isFinite(fallback) ? fallback : 0;
  }
  const year = parseInt(dateMatch[1], 10);
  const month = parseInt(dateMatch[2], 10) - 1;
  const day = parseInt(dateMatch[3], 10);
  let hour = 0;
  let minute = 0;
  if (timeStr) {
    const isPm = timeStr.includes('오후');
    const isAm = timeStr.includes('오전');
    const timeMatch = timeStr.match(/(\d{1,2}):(\d{1,2})/);
    if (timeMatch) {
      hour = parseInt(timeMatch[1], 10);
      minute = parseInt(timeMatch[2], 10);
      if (isPm && hour < 12) hour += 12;
      if (isAm && hour === 12) hour = 0;
    }
  }
  return new Date(year, month, day, hour, minute).getTime();
}

function getSpecimenLatestTimestamp(sp: Specimen): number {
  const obsList = sp.observations || [];
  if (obsList.length === 0) return 0;
  return obsList.reduce((max, obs) => Math.max(max, parseObsDateTime(obs.date, obs.time)), 0);
}

interface ArchiveViewProps {
  specimens: Specimen[];
  pendingSpecimens: Specimen[];
  searchQuery: string;
  onSearchChange?: (q: string) => void;
  onSelectSpecimen: (sp: Specimen) => void;
  onDeleteMultipleSpecimens?: (ids: string[]) => void;
  onOpenLens: () => void;
  filterTaxonomy: string | null;
  onClearTaxonomyFilter: () => void;
  onOpenHotspots: () => void;
  userStats: UserStats;
  onOpenMyPage: () => void;
  onUpdatePersona?: (persona: NaturalistPersona) => void;
  onOpenQuestModal: () => void;
  onOpenSubscriptionModal?: () => void;
  onOpenInviteEvent?: () => void;
  userAccount?: UserAccount;
  onOpenLoginModal?: () => void;
  onDetailCategoryChange?: (isOpen: boolean) => void;
}

export function ArchiveView({
  specimens,
  pendingSpecimens,
  searchQuery,
  onSearchChange,
  onSelectSpecimen,
  onDeleteMultipleSpecimens,
  onOpenLens,
  filterTaxonomy,
  onClearTaxonomyFilter,
  onOpenHotspots,
  userStats,
  onOpenMyPage,
  onUpdatePersona,
  onOpenQuestModal,
  onOpenSubscriptionModal,
  onOpenInviteEvent,
  userAccount,
  onOpenLoginModal,
  onDetailCategoryChange,
}: ArchiveViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<'collection' | 'report'>('collection');
  const [selectedCategory, setSelectedCategory] = useState<SpecimenCategory>(() => {
    const currentPersonaId = userStats?.persona || 'general';
    const primary = personaToCategory[currentPersonaId] as SpecimenCategory | undefined;
    if (!primary) return 'all';
    const collected = (specimens || []).filter((s) => s.isCollected && !s.isPending);
    if (collected.length > 0 && !collected.some((s) => matchesArchiveCategory(s.category, primary))) {
      return 'all';
    }
    return primary;
  });

  useEffect(() => {
    const currentPersonaId = userStats?.persona || 'general';
    const primary = personaToCategory[currentPersonaId] as SpecimenCategory | undefined;
    if (!primary) {
      setSelectedCategory('all');
      return;
    }
    const collected = (specimens || []).filter((s) => s.isCollected && !s.isPending);
    if (collected.length > 0 && !collected.some((s) => matchesArchiveCategory(s.category, primary))) {
      setSelectedCategory('all');
    } else {
      setSelectedCategory(primary);
    }
  }, [userStats?.persona]);
  const [sortMode, setSortMode] = useState<'dex_number' | 'latest' | 'most_observed' | 'korean_alpha'>('dex_number');
  const [isSortMenuOpen, setIsSortMenuOpen] = useState(false);
  const [displayMode, setDisplayMode] = useState<'gallery' | 'sticker'>('gallery');
  const [detailCategory, setDetailCategory] = useState<SpecimenCategory | null>(null);
  const [detailOrderTab, setDetailOrderTab] = useState<string>('all');
  const [isDetailSearchOpen, setIsDetailSearchOpen] = useState(false);
  const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isMultiDeleteConfirmOpen, setIsMultiDeleteConfirmOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isExportCardModalOpen, setIsExportCardModalOpen] = useState(false);
  const [exportTargetSpecimen, setExportTargetSpecimen] = useState<Specimen | null>(null);
  const [exportCardInitialMode, setExportCardInitialMode] = useState<'specimen' | 'summary'>('specimen');
  const [currentShareCardIndex, setCurrentShareCardIndex] = useState(0);
  const [shareCopyToast, setShareCopyToast] = useState<string | null>(null);
  const [expandedSpeciesId, setExpandedSpeciesId] = useState<string | null>(null);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);

  useEffect(() => {
    onDetailCategoryChange?.(detailCategory !== null);
  }, [detailCategory, onDetailCategoryChange]);

  useEffect(() => {
    if (activeSubTab !== 'collection' && detailCategory !== null) {
      setDetailCategory(null);
    }
  }, [activeSubTab, detailCategory]);

  const longPressTimeout = useRef<any>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const oscillatorRef = useRef<OscillatorNode | null>(null);

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'plants':
        return '🌿';
      case 'insects':
        return '🐞';
      case 'birds':
        return '🕊️';
      case 'invertebrates':
      case 'arachnids':
        return '🕷️';
      case 'mollusks':
        return '🐚';
      case 'crustaceans':
        return '🦀';
      case 'mammals':
        return '🐿️';
      case 'herptiles':
      case 'amphibians':
        return '🐸';
      case 'reptiles':
        return '🦎';
      case 'fishes':
        return '🐟';
      case 'fungi':
        return '🍄';
      default:
        return '🌿';
    }
  };



  const currentPersonaId = userStats?.persona || 'general';
  const primaryCatId = personaToCategory[currentPersonaId] || null;

  const baseCategories = [
    { id: 'plants', label: '식물', icon: Leaf },
    { id: 'insects', label: '곤충', icon: Bug },
    { id: 'birds', label: '조류', icon: Feather },
    { id: 'invertebrates', label: '거미&연체', icon: Sparkles },
    { id: 'mammals', label: '포유류', icon: Cat },
    { id: 'herptiles', label: '양서&파충류', icon: Droplets },
    { id: 'fishes', label: '어류', icon: Fish },
    { id: 'fungi', label: '균류', icon: Sparkles },
  ];

  let orderedCats = [...baseCategories];
  if (primaryCatId) {
    const idx = orderedCats.findIndex(c => c.id === primaryCatId);
    if (idx > -1) {
      const [matched] = orderedCats.splice(idx, 1);
      orderedCats.unshift(matched);
    }
  }

  const safeSpecimens = specimens || [];
  const safePendingSpecimens = pendingSpecimens || [];
  const userCollectedList = safeSpecimens.filter((s) => s.isCollected && !s.isPending);
  const slotSummary = getFreeSlotSummary(userStats, userCollectedList.length);
  const { under14: isUnder14 } = getUnder14DesignFlags(userAccount);

  const capturedCategories = orderedCats.filter((cat) =>
    userCollectedList.some((sp) => matchesArchiveCategory(sp.category, cat.id as SpecimenCategory))
  );

  useEffect(() => {
    if (
      selectedCategory !== 'all' &&
      !capturedCategories.some((cat) => cat.id === selectedCategory)
    ) {
      setSelectedCategory('all');
    }
  }, [selectedCategory, capturedCategories]);

  const availableCategories = [
    { id: 'all', label: '전체', icon: Compass },
    ...capturedCategories,
  ];

  const tabsRef = useRef<HTMLDivElement>(null);
  const isMouseDownTabs = useRef(false);
  const startX = useRef(0);
  const scrollLeftPos = useRef(0);
  const hasDraggedTabs = useRef(false);

  const handleTabsMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    isMouseDownTabs.current = true;
    hasDraggedTabs.current = false;
    startX.current = e.pageX - (tabsRef.current?.offsetLeft || 0);
    scrollLeftPos.current = tabsRef.current?.scrollLeft || 0;
  };

  const handleTabsMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isMouseDownTabs.current || !tabsRef.current) return;
    const x = e.pageX - (tabsRef.current.offsetLeft || 0);
    const walk = (x - startX.current) * 1.5;
    if (Math.abs(walk) > 5) {
      hasDraggedTabs.current = true;
    }
    tabsRef.current.scrollLeft = scrollLeftPos.current - walk;
  };

  const handleTabsMouseUpOrLeave = () => {
    isMouseDownTabs.current = false;
  };

  const handlePointerDown = (id: string) => {
    longPressTimeout.current = setTimeout(() => {
      setIsMultiSelectMode(true);
      setSelectedIds([id]);
    }, 700);
  };

  const handlePointerUp = () => {
    if (longPressTimeout.current) {
      clearTimeout(longPressTimeout.current);
    }
  };

  const handleSpecimenClick = (sp: Specimen) => {
    if (isMultiSelectMode) {
      setSelectedIds((prev) =>
        prev.includes(sp.id) ? prev.filter((id) => id !== sp.id) : [...prev, sp.id]
      );
    } else {
      onSelectSpecimen(sp);
    }
  };

  const handleSimulateBirdAudio = (id: string, description: string) => {
    if (playingAudioId === id) {
      if (oscillatorRef.current) {
        try {
          oscillatorRef.current.stop();
        } catch {}
        oscillatorRef.current = null;
      }
      setPlayingAudioId(null);
      return;
    }

    if (oscillatorRef.current) {
      try {
        oscillatorRef.current.stop();
      } catch {}
    }

    setPlayingAudioId(id);

    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) throw new Error('Web Audio not supported');
      const ctx = new AudioCtx();
      audioContextRef.current = ctx;

      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);

      oscillatorRef.current = osc;

      if ((description || '').includes('짹')) {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(2500, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(3200, ctx.currentTime + 0.15);
        gainNode.gain.setValueAtTime(0.1, ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
        
        osc.start();
        setTimeout(() => {
          setPlayingAudioId(null);
        }, 1200);
      } else {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1200, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(1800, ctx.currentTime + 0.3);
        gainNode.gain.setValueAtTime(0.08, ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
        
        osc.start();
        setTimeout(() => {
          setPlayingAudioId(null);
        }, 1500);
      }
    } catch {
      if (typeof window !== 'undefined' && 'SpeechSynthesisUtterance' in window && window.speechSynthesis) {
        try {
          const UtteranceClass = (window as any).SpeechSynthesisUtterance;
          if (UtteranceClass) {
            const utterance = new UtteranceClass(description);
            utterance.lang = 'ko-KR';
            utterance.rate = 1.2;
            utterance.onend = () => setPlayingAudioId(null);
            window.speechSynthesis.speak(utterance);
          }
        } catch {
          setPlayingAudioId(null);
        }
      } else {
        setPlayingAudioId(null);
      }
    }
  };

  useEffect(() => {
    return () => {
      if (oscillatorRef.current) {
        try {
          oscillatorRef.current.stop();
        } catch {}
      }
    };
  }, []);

  const activeCategoryScope = detailCategory ?? selectedCategory;

  const matchesSearchTerm = (sp: Specimen, rawQuery: string): boolean => {
    const q = rawQuery.toLowerCase().trim();
    if (!q) return true;
    const eng = getSpeciesEnglishName(sp).toLowerCase();
    const localized = getSpeciesPrimaryName(sp, userStats?.language).toLowerCase();
    return (
      (sp.koreanName || '').toLowerCase().includes(q) ||
      localized.includes(q) ||
      eng.includes(q) ||
      (sp.scientificName || '').toLowerCase().includes(q) ||
      (sp.family || '').toLowerCase().includes(q) ||
      (sp.habitatType || '').toLowerCase().includes(q) ||
      Boolean(sp.traitChips && sp.traitChips.some((t) => (t || '').toLowerCase().includes(q)))
    );
  };

  const filteredCollectedList = safeSpecimens.filter((sp) => {
    if (!sp.isCollected || sp.isPending) return false;

    if (filterTaxonomy && !sp.taxonomyPath?.includes(filterTaxonomy) && sp.family !== filterTaxonomy) {
      return false;
    }

    if (!matchesArchiveCategory(sp.category, activeCategoryScope)) {
      return false;
    }

    return matchesSearchTerm(sp, searchQuery);
  });

  const allCategorySearchMatchCount =
    searchQuery.trim() && activeCategoryScope !== 'all'
      ? userCollectedList.filter((sp) => matchesSearchTerm(sp, searchQuery)).length
      : 0;

  const detailOrderTabs = detailCategory
    ? Array.from(
        new Set(
          filteredCollectedList.map((sp) => resolveSpecimenOrder(sp).orderName)
        )
      )
    : [];

  const currentPersona = NATURALIST_PERSONAS[userStats?.persona || 'general'] || NATURALIST_PERSONAS.general;
  const personaRecommendedCats = currentPersona?.recommendedCategories || [];

  const sortedList = [...filteredCollectedList];
  if (sortMode === 'dex_number') {
    sortedList.sort((a, b) => {
      const numA = parseInt((a.number || '').replace(/\D/g, ''), 10) || 0;
      const numB = parseInt((b.number || '').replace(/\D/g, ''), 10) || 0;
      if (numA !== numB) return numA - numB;
      return a.koreanName.localeCompare(b.koreanName, 'ko-KR');
    });
  } else if (sortMode === 'latest') {
    sortedList.sort((a, b) => {
      const timeDiff = getSpecimenLatestTimestamp(b) - getSpecimenLatestTimestamp(a);
      if (timeDiff !== 0) return timeDiff;
      const numA = parseInt((a.number || '').replace(/\D/g, ''), 10) || 0;
      const numB = parseInt((b.number || '').replace(/\D/g, ''), 10) || 0;
      return numB - numA;
    });
  } else if (sortMode === 'most_observed') {
    sortedList.sort((a, b) => {
      const countDiff = (b.observations?.length || 1) - (a.observations?.length || 1);
      if (countDiff !== 0) return countDiff;
      return getSpecimenLatestTimestamp(b) - getSpecimenLatestTimestamp(a);
    });
  } else if (sortMode === 'korean_alpha') {
    sortedList.sort((a, b) => a.koreanName.localeCompare(b.koreanName, 'ko-KR'));
  }

  const filteredHotspots = HOTSPOT_DATA.filter((spot) => {
    const recommended = personaRecommendedCats;

    const hasMatchingSpecies = spot.targetSpecies?.some((target) => {
      const item = SPECIES_ECOLOGY_ENCYCLOPEDIA.find((e) => e.koreanName === target.koreanName);
      if (!item) return false;

      const categoryMatch = (item.category && recommended.includes(item.category as any)) || recommended.includes('all' as any);
      if (!categoryMatch) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        return (
          (item.koreanName || '').toLowerCase().includes(q) ||
          (item.scientificName || '').toLowerCase().includes(q) ||
          (item.keyIdentification || '').toLowerCase().includes(q) ||
          (item.tags && item.tags.some((t) => (t || '').toLowerCase().includes(q)))
        );
      }
      return true;
    });

    return hasMatchingSpecies;
  });

  const selectedForShareSpecimens = safeSpecimens.filter((s) => (selectedIds || []).includes(s.id));
  const showCategoryTabs =
    activeSubTab === 'collection' && !filterTaxonomy && capturedCategories.length > 0;

  return (
    <div className="bg-[#fbfbfb] pb-24" id="archive-view-container">
      {detailCategory ? (
        /* ================= [DETAIL SUB-VIEW] 자세히 > 카테고리 세부 분류 화면 ================= */
        <div className="max-w-4xl mx-auto">
          {/* Top Header: <  |  카테고리명  |  Search + Settings */}
          <header className="sticky top-0 z-30 bg-[#fbfbfb]/95 backdrop-blur-xs px-4 pt-3 pb-2">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setDetailCategory(null);
                  setDetailOrderTab('all');
                  setIsDetailSearchOpen(false);
                }}
                className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center hover:bg-[#f4f5f4] transition-colors cursor-pointer shrink-0 shadow-2xs"
                aria-label="뒤로"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              <h2 className="text-[17px] font-bold text-[#202320] truncate">
                {getCategoryDisplayLabel(detailCategory)}
              </h2>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (isDetailSearchOpen && searchQuery) onSearchChange?.('');
                    setIsDetailSearchOpen((v) => !v);
                  }}
                  className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                    isDetailSearchOpen || searchQuery
                      ? 'bg-black text-white border-black'
                      : 'bg-white text-[#202320] border-[#e6e9e5] hover:bg-[#f4f5f4]'
                  }`}
                  aria-label="카테고리 내 검색"
                >
                  {isDetailSearchOpen ? <X className="w-4 h-4" /> : <Search className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={onOpenMyPage}
                  className="w-10 h-10 rounded-full bg-white border border-[#e6e9e5] text-[#202320] flex items-center justify-center hover:bg-[#f4f5f4] transition-colors cursor-pointer"
                  aria-label="설정"
                >
                  <Settings className="w-4 h-4" />
                </button>
              </div>
            </div>

            {isDetailSearchOpen && (
              <div className="mt-2.5">
                <div className="relative">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#8c948a]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => onSearchChange?.(e.target.value)}
                    placeholder={`${getCategoryDisplayLabel(detailCategory)} 내 생물 검색...`}
                    className="w-full h-11 pl-10 pr-11 text-[13px] bg-white rounded-xl focus:outline-none text-[#202320] placeholder:text-[#8c948a] border border-[#e6e9e5] focus:border-black transition-colors"
                    autoFocus
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => onSearchChange?.('')}
                      className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg flex items-center justify-center text-[#8c948a] hover:text-[#202320] hover:bg-[#f4f5f4] transition-colors cursor-pointer"
                      aria-label="검색어 지우기"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </header>

          {/* Sub-Order Text Tabs: 전체 | 우제목 | 식육목 | 설치목 ... */}
          <div className="px-4 pt-2 pb-1 flex items-center gap-5 overflow-x-auto scrollbar-none">
            <button
              type="button"
              onClick={() => setDetailOrderTab('all')}
              className={`text-[15px] whitespace-nowrap transition-colors cursor-pointer min-h-[40px] py-2 flex items-center ${
                detailOrderTab === 'all'
                  ? 'text-[#202320] font-bold'
                  : 'text-[#8c948a] font-semibold hover:text-[#555c54]'
              }`}
            >
              전체
            </button>
            {detailOrderTabs.map((orderName) => {
              const isActive = detailOrderTab === orderName;
              return (
                <button
                  key={orderName}
                  type="button"
                  onClick={() => setDetailOrderTab(orderName)}
                  className={`text-[15px] whitespace-nowrap transition-colors cursor-pointer min-h-[40px] py-2 flex items-center ${
                    isActive
                      ? 'text-[#202320] font-bold'
                      : 'text-[#8c948a] font-semibold hover:text-[#555c54]'
                  }`}
                >
                  {orderName}
                </button>
              );
            })}
          </div>

          <div className="px-4 pt-2.5 space-y-4">
            {/* Sort Dropdown Left + 카드 | 스티커 Toggle Right */}
            <div className="flex items-center justify-between relative">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsSortMenuOpen(!isSortMenuOpen)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#f4f5f4] hover:bg-[#e6e9e5] text-[13px] font-semibold text-[#202320] transition-colors cursor-pointer"
                >
                  <span>
                    {sortMode === 'dex_number' && '번호순'}
                    {sortMode === 'latest' && '최근 관찰순'}
                    {sortMode === 'most_observed' && '포착 많은 순'}
                    {sortMode === 'korean_alpha' && '가나다순'}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[#626961] transition-transform ${
                      isSortMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isSortMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setIsSortMenuOpen(false)} />
                    <div className="absolute left-0 top-full mt-1.5 w-52 bg-white rounded-2xl shadow-lg py-1.5 z-40 border border-[#e6e9e5]">
                      <div className="px-3 py-1.5 border-b border-[#e6e9e5] text-[11px] text-[#8c948a] font-semibold">
                        도감 정렬 순서
                      </div>
                      {[
                        { id: 'dex_number', label: '번호순', desc: '고유 도감 번호순' },
                        { id: 'latest', label: '최근 관찰순', desc: '가장 최근에 기록한 순서' },
                        { id: 'most_observed', label: '포착 많은 순', desc: '누적 관찰 횟수순' },
                        { id: 'korean_alpha', label: '가나다순', desc: '국문명 오름차순' },
                      ].map((item) => {
                        const isSelected = sortMode === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setSortMode(item.id as any);
                              setIsSortMenuOpen(false);
                            }}
                            className={`w-full px-3 py-2 text-left flex items-center justify-between text-xs hover:bg-[#f4f5f4] cursor-pointer ${
                              isSelected ? 'text-[#202320] font-bold' : 'text-[#626961]'
                            }`}
                          >
                            <div>
                              <p className="leading-tight">{item.label}</p>
                              <p className="text-[10px] text-[#8c948a] mt-0.5">{item.desc}</p>
                            </div>
                            {isSelected && <Check className="w-3.5 h-3.5 text-[#202320] shrink-0 ml-1" />}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              <div className="inline-flex bg-[#f4f5f4] p-1 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => setDisplayMode('gallery')}
                  className={`px-3 py-1.5 min-h-[32px] rounded-lg text-[13px] transition-all cursor-pointer whitespace-nowrap ${
                    displayMode === 'gallery'
                      ? 'bg-white text-[#202320] font-bold shadow-2xs'
                      : 'text-[#8c948a] font-semibold'
                  }`}
                >
                  카드
                </button>
                <button
                  type="button"
                  onClick={() => setDisplayMode('sticker')}
                  className={`px-3 py-1.5 min-h-[32px] rounded-lg text-[13px] transition-all cursor-pointer whitespace-nowrap ${
                    displayMode === 'sticker'
                      ? 'bg-white text-[#202320] font-bold shadow-2xs'
                      : 'text-[#8c948a] font-semibold'
                  }`}
                >
                  스티커
                </button>
              </div>
            </div>

            <GestureArchiveCollection
              specimens={sortedList}
              onSelectSpecimen={onSelectSpecimen}
              userStats={userStats}
              selectedCategory={detailCategory}
              onOpenSubscriptionModal={onOpenSubscriptionModal}
              viewMode={displayMode}
              onViewModeChange={setDisplayMode}
              groupingMode="order"
              selectedOrderFilter={detailOrderTab}
            />
          </div>
        </div>
      ) : (
        <>
          {/* C-01 Underline Sub-tabs: 나의 도감 | 리포트 */}
          <div className="border-b border-[#e6e9e5] bg-white">
            <div className="max-w-4xl mx-auto flex px-4">
              <button
                type="button"
                onClick={() => setActiveSubTab('collection')}
                className={`flex-1 py-3 text-[15px] transition-colors relative cursor-pointer whitespace-nowrap ${
                  activeSubTab === 'collection'
                    ? 'text-[#202320] font-bold'
                    : 'text-[#8c948a] font-semibold hover:text-[#626961]'
                }`}
              >
                <span>나의 도감</span>
                {activeSubTab === 'collection' && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#202320] rounded-full" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('report')}
                className={`flex-1 py-3 text-[15px] transition-colors relative cursor-pointer whitespace-nowrap ${
                  activeSubTab === 'report'
                    ? 'text-[#202320] font-bold'
                    : 'text-[#8c948a] font-semibold hover:text-[#626961]'
                }`}
              >
                <span>리포트</span>
                {activeSubTab === 'report' && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#202320] rounded-full" />
                )}
              </button>
            </div>
          </div>

          <div className="max-w-4xl mx-auto px-4 pt-3.5">
        {activeSubTab === 'collection' ? (
          <div className="space-y-4">
            {/* Free Tier Slot Progress & Launch Referral Banner (Always visible for free users from 0 upward) */}
            {!userStats.isProUser && slotSummary.isOverLimit ? (
              <div className="bg-[#fff4ef] rounded-[20px] p-4 border border-[#ff5100]/25 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <h4 className="text-[14px] font-bold text-[#202320] tabular-nums break-keep min-w-0 flex-1">
                    구독 종료 · 모은 {slotSummary.usedSlots}종 영구 보관
                  </h4>
                  {onOpenSubscriptionModal && (
                    <button
                      type="button"
                      onClick={onOpenSubscriptionModal}
                      className="min-h-[34px] px-3.5 bg-[#c4eb43] hover:bg-[#b5df32] text-[#202320] font-bold text-[12px] rounded-full transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      이용권 보기
                    </button>
                  )}
                </div>
                <p className="text-[12px] text-[#626961] leading-relaxed tabular-nums break-keep">
                  새 종 등록만 잠겨 있어요. 이미 모은 종 재관찰은 계속 가능해요.
                </p>
              </div>
            ) : !userStats.isProUser ? (
              <div className="bg-white rounded-[20px] p-4 border border-[#e6e9e5] space-y-3">
                {/* Row 1: Clean Title + Bonus tag on left, Exact tabular ratio on right */}
                <div className="flex items-baseline justify-between gap-3">
                  <div className="flex items-baseline gap-1.5 min-w-0 flex-wrap">
                    <span className="text-[14px] font-bold text-[#202320] whitespace-nowrap shrink-0">
                      무료 도감
                    </span>
                    {slotSummary.totalBonusSlots > 0 && (
                      <span className="text-[11px] font-semibold text-[#6d8911] tabular-nums whitespace-nowrap">
                        · 이벤트 +{slotSummary.totalBonusSlots}칸
                      </span>
                    )}
                  </div>
                  <span className="text-[14px] font-bold text-[#6d8911] tabular-nums whitespace-nowrap shrink-0">
                    {slotSummary.usedSlots} / {slotSummary.totalFreeSlots}칸
                  </span>
                </div>

                {/* Row 2: Segmented Slot Progress Bar */}
                <div
                  role="progressbar"
                  aria-label="무료 도감 사용 현황"
                  aria-valuenow={slotSummary.usedSlots}
                  aria-valuemin={0}
                  aria-valuemax={slotSummary.totalFreeSlots}
                  className="grid gap-1"
                  style={{
                    gridTemplateColumns: `repeat(${slotSummary.totalFreeSlots}, minmax(0, 1fr))`,
                  }}
                >
                  {Array.from({ length: slotSummary.totalFreeSlots }).map((_, i) => (
                    <div
                      key={i}
                      className={`h-2 rounded-full transition-all ${
                        i < slotSummary.usedSlots ? 'bg-[#c4eb43]' : 'bg-[#f4f5f4]'
                      }`}
                    />
                  ))}
                </div>

                {/* Row 3: Remaining slots / Lock status */}
                <div className="flex items-center justify-between gap-2 text-[12px] text-[#8c948a] font-medium tabular-nums">
                  <span className="break-keep min-w-0">
                    {slotSummary.isFull
                      ? '모든 무료 칸을 채웠어요'
                      : `${slotSummary.remainingSlots}칸 남음`}
                    {slotSummary.inviteeBonusPending
                      ? ' · 첫 기록 시 +1칸 추가'
                      : ''}
                  </span>
                  {slotSummary.isFull && (
                    <span className="text-[#ff5100] font-bold whitespace-nowrap shrink-0">
                      새 종 등록 잠김
                    </span>
                  )}
                </div>

                {/* Row 4: Dedicated Action Buttons Row (never collides with header text) */}
                {((!isUnder14 && slotSummary.canEarnMoreInvites && onOpenInviteEvent) || onOpenSubscriptionModal) && (
                  <div className="flex items-center gap-2 pt-0.5">
                    {!isUnder14 && slotSummary.canEarnMoreInvites && onOpenInviteEvent && (
                      <button
                        type="button"
                        onClick={onOpenInviteEvent}
                        className="flex-1 min-w-0 min-h-[38px] px-3 py-2 bg-[#f4fbdd] hover:bg-[#eaf6c3] border border-[#c4eb43] text-[#202320] font-bold text-[12px] rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <Gift className="w-3.5 h-3.5 text-[#6d8911] shrink-0" />
                        <span>친구 초대 +1칸</span>
                      </button>
                    )}
                    {onOpenSubscriptionModal && (
                      <button
                        type="button"
                        id="btn-archive-banner-upgrade"
                        onClick={onOpenSubscriptionModal}
                        className="flex-1 min-w-0 min-h-[38px] px-3.5 py-2 bg-[#c4eb43] hover:bg-[#b5df32] text-[#202320] font-bold text-[12px] rounded-xl transition-colors cursor-pointer flex items-center justify-center whitespace-nowrap"
                      >
                        이용권 보기
                      </button>
                    )}
                  </div>
                )}

                {!isUnder14 &&
                  slotSummary.canEarnMoreInvites &&
                  onOpenInviteEvent &&
                  slotSummary.usedSlots >= Math.max(8, slotSummary.totalFreeSlots - 2) && (
                    <button
                      type="button"
                      onClick={onOpenInviteEvent}
                      className="w-full pt-2.5 border-t border-[#f4f5f4] flex items-center justify-between gap-2 text-left cursor-pointer group"
                    >
                      <span className="text-[12px] font-semibold text-[#202320] break-keep min-w-0 flex-1">
                        친구 초대 이벤트 · 첫 기록 시 나도 친구도 +1칸
                      </span>
                      <span className="text-[12px] font-bold text-[#6d8911] shrink-0 whitespace-nowrap group-hover:underline tabular-nums">
                        {slotSummary.completedInvitesCount}/{slotSummary.maxInvites}명 · 받기
                      </span>
                    </button>
                  )}
              </div>
            ) : null}

            {userCollectedList.length === 0 && (!pendingSpecimens || pendingSpecimens.length === 0) ? (
              <div className="py-16 flex flex-col items-center justify-center text-center px-6 bg-white rounded-[20px] border border-[#e6e9e5]">
                <div className="w-14 h-14 rounded-2xl bg-[#f4fbdd] border border-[#c4eb43] text-[#6d8911] flex items-center justify-center mb-4 text-xl font-bold">
                  ✦
                </div>
                <h3 className="text-[17px] font-bold text-[#202320] mb-1.5">아직 도감이 비어 있어요</h3>
                <p className="text-[13px] text-[#626961] mb-6 leading-relaxed max-w-[240px]">
                  {!userAccount?.isLoggedIn
                    ? '로그인하면 무료 도감 10칸이 바로 열려요'
                    : '첫 생물을 포착하고 나만의 자연 도감을 채워 보세요'}
                </p>
                {!userAccount?.isLoggedIn ? (
                  <button
                    onClick={onOpenLoginModal}
                    className="h-12 px-6 bg-black hover:bg-[#202320] text-white text-sm font-bold rounded-xl transition-all inline-flex items-center gap-2 cursor-pointer"
                  >
                    <span>로그인하고 10칸 받기</span>
                  </button>
                ) : (
                  <button
                    onClick={onOpenLens}
                    className="h-12 px-6 bg-black hover:bg-[#202320] text-white text-sm font-bold rounded-xl transition-all inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Camera className="w-4 h-4 text-[#c4eb43]" />
                    <span>렌즈로 첫 생물 포착하기</span>
                  </button>
                )}
              </div>
            ) : null}

            {filterTaxonomy ? (
              <div className="bg-white p-3.5 rounded-2xl flex items-center justify-between border border-[#e6e9e5]">
                <div className="flex items-center gap-1.5 text-xs text-[#626961]">
                  <span className="font-bold text-[#202320]">{filterTaxonomy}</span>
                  <span>필터링 중</span>
                </div>
                <button
                  onClick={onClearTaxonomyFilter}
                  className="text-xs text-[#202320] font-bold bg-[#f4f5f4] hover:bg-[#e6e9e5] px-2.5 py-1 rounded-lg cursor-pointer"
                >
                  필터 해제
                </button>
              </div>
            ) : null}

            {/* C-01 Top Controls Row: Sort Dropdown Left + 카드|스티커 Toggle Right */}
            {isMultiSelectMode ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-black text-white rounded-2xl">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsMultiSelectMode(false);
                      setSelectedIds([]);
                    }}
                    className="min-h-[36px] px-3 text-xs font-bold text-[#a5aca4] hover:text-white bg-white/10 rounded-xl cursor-pointer whitespace-nowrap shrink-0"
                  >
                    취소
                  </button>
                  <span className="text-xs font-bold tabular-nums whitespace-nowrap">{selectedIds.length}개 선택됨</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedIds.length === filteredCollectedList.length) {
                        setSelectedIds([]);
                      } else {
                        setSelectedIds(filteredCollectedList.map((s) => s.id));
                      }
                    }}
                    className="min-h-[36px] px-3 text-xs font-bold text-white bg-white/10 rounded-xl cursor-pointer whitespace-nowrap"
                  >
                    {selectedIds.length === filteredCollectedList.length && filteredCollectedList.length > 0
                      ? '해제'
                      : '전체'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedIds.length > 0) setIsMultiDeleteConfirmOpen(true);
                    }}
                    disabled={selectedIds.length === 0}
                    className="w-10 h-10 rounded-xl text-white bg-[#ff5100] disabled:opacity-40 cursor-pointer flex items-center justify-center transition-opacity"
                    title="선택 기록 삭제"
                    aria-label="선택 기록 삭제"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between relative">
                {/* Left: Sort Dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setIsSortMenuOpen(!isSortMenuOpen)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#f4f5f4] hover:bg-[#e6e9e5] text-[13px] font-semibold text-[#202320] transition-colors cursor-pointer"
                  >
                    <span>
                      {sortMode === 'dex_number' && '번호순'}
                      {sortMode === 'latest' && '최근 관찰순'}
                      {sortMode === 'most_observed' && '포착 많은 순'}
                      {sortMode === 'korean_alpha' && '가나다순'}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-[#626961] transition-transform ${
                        isSortMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {isSortMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => setIsSortMenuOpen(false)} />
                      <div className="absolute left-0 top-full mt-1.5 w-52 bg-white rounded-2xl shadow-lg py-1.5 z-40 border border-[#e6e9e5]">
                        <div className="px-3 py-1.5 border-b border-[#e6e9e5] text-[11px] text-[#8c948a] font-semibold">
                          도감 정렬 순서
                        </div>
                        {[
                          { id: 'dex_number', label: '번호순', desc: '고유 도감 번호순' },
                          { id: 'latest', label: '최근 관찰순', desc: '가장 최근에 기록한 순서' },
                          { id: 'most_observed', label: '포착 많은 순', desc: '누적 관찰 횟수순' },
                          { id: 'korean_alpha', label: '가나다순', desc: '국문명 오름차순' },
                        ].map((item) => {
                          const isSelected = sortMode === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setSortMode(item.id as any);
                                setIsSortMenuOpen(false);
                              }}
                              className={`w-full px-3 py-2 text-left flex items-center justify-between text-xs hover:bg-[#f4f5f4] cursor-pointer ${
                                isSelected ? 'text-[#202320] font-bold' : 'text-[#626961]'
                              }`}
                            >
                              <div>
                                <p className="leading-tight">{item.label}</p>
                                <p className="text-[10px] text-[#8c948a] mt-0.5">{item.desc}</p>
                              </div>
                              {isSelected && <Check className="w-3.5 h-3.5 text-[#202320] shrink-0 ml-1" />}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>

                {/* Right: 카드 | 스티커 Segmented Toggle */}
                <div className="inline-flex bg-[#f4f5f4] p-1 rounded-xl shrink-0">
                  <button
                    type="button"
                    onClick={() => setDisplayMode('gallery')}
                    className={`px-3 py-1.5 min-h-[32px] rounded-lg text-[13px] transition-all cursor-pointer whitespace-nowrap ${
                      displayMode === 'gallery'
                        ? 'bg-white text-[#202320] font-bold shadow-2xs'
                        : 'text-[#8c948a] font-semibold'
                    }`}
                  >
                    카드
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayMode('sticker')}
                    className={`px-3 py-1.5 min-h-[32px] rounded-lg text-[13px] transition-all cursor-pointer whitespace-nowrap ${
                      displayMode === 'sticker'
                        ? 'bg-white text-[#202320] font-bold shadow-2xs'
                        : 'text-[#8c948a] font-semibold'
                    }`}
                  >
                    스티커
                  </button>
                </div>
              </div>
            )}

            {/* C-01 Category Filter Pills */}
            {showCategoryTabs && (
              <div
                ref={tabsRef}
                onWheel={(e) => {
                  if (tabsRef.current && e.deltaY !== 0) {
                    tabsRef.current.scrollLeft += e.deltaY;
                  }
                }}
                onMouseDown={handleTabsMouseDown}
                onMouseMove={handleTabsMouseMove}
                onMouseUp={handleTabsMouseUpOrLeave}
                onMouseLeave={handleTabsMouseUpOrLeave}
                className="flex gap-2 overflow-x-auto scrollbar-none items-center touch-pan-x py-0.5 select-none -mx-4 px-4"
              >
                {availableCategories.map((cat) => {
                  const isActive = selectedCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={(e) => {
                        if (hasDraggedTabs.current) {
                          e.preventDefault();
                          e.stopPropagation();
                          return;
                        }
                        setSelectedCategory(cat.id as SpecimenCategory);
                      }}
                      className={`flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[13px] whitespace-nowrap transition-all shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-black text-white font-bold'
                          : 'bg-white text-[#202320] font-semibold border border-[#e6e9e5] hover:border-[#d2d7d1]'
                      }`}
                    >
                      {cat.id !== 'all' && <span>{getCategoryIcon(cat.id)}</span>}
                      <span>{cat.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {pendingSpecimens && pendingSpecimens.length > 0 && (
              <div className="mb-3 bg-amber-50 rounded-2xl p-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-600 animate-pulse" />
                    <span className="text-xs font-bold text-amber-950">
                      분류 확정 대기 {pendingSpecimens.length}건
                    </span>
                  </div>
                  <span className="text-[10px] text-amber-800 font-medium">탭하여 도감에 등록</span>
                </div>

                <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                  {pendingSpecimens.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => onSelectSpecimen(sp)}
                      className="shrink-0 flex items-center gap-2 bg-white p-1.5 pr-3 rounded-xl text-left transition-all hover:scale-102"
                    >
                      <div className="w-8 h-8 rounded-lg bg-stone-100 overflow-hidden shrink-0 p-0.5">
                        <img
                          src={sp.stickerImage || sp.originalImage}
                          alt={sp.koreanName}
                          className="w-full h-full object-contain"
                        />
                      </div>
                      <div className="min-w-0">
                        <span className="block text-xs font-bold text-stone-900 truncate max-w-[90px]">
                          {sp.koreanName}
                        </span>
                        <span className="block text-[10px] text-amber-700 font-semibold">후보 선택 ›</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Specimen Grid / Gesture Collection (Always category-level grouping in dex_number mode; flat global sort for latest/most_observed/korean_alpha on All) */}
            {sortedList && sortedList.length > 0 ? (
              <GestureArchiveCollection
                specimens={sortedList}
                onSelectSpecimen={onSelectSpecimen}
                userStats={userStats}
                selectedCategory={selectedCategory}
                onOpenSubscriptionModal={onOpenSubscriptionModal}
                viewMode={displayMode}
                onViewModeChange={setDisplayMode}
                onSelectCategory={setSelectedCategory}
                groupingMode="category"
                flatSort={selectedCategory === 'all' && sortMode !== 'dex_number'}
                onOpenCategoryDetail={(cat) => {
                  setDetailOrderTab('all');
                  setDetailCategory(cat);
                }}
              />
            ) : (
              <div className="rounded-[20px] p-6 mt-4 text-center border border-[#e6e9e5] bg-white">
                <div className="w-12 h-12 rounded-2xl bg-[#f4f5f4] flex items-center justify-center mx-auto mb-3 text-[#626961]">
                  <Search className="w-5 h-5" />
                </div>
                <h4 className="text-[15px] font-bold text-[#202320] mb-1">
                  {searchQuery.trim()
                    ? `'${searchQuery.trim()}' 검색 결과가 없어요`
                    : '이 분류에 아직 등록된 생물이 없어요'}
                </h4>
                <p className="text-xs text-[#626961] mb-4 max-w-xs mx-auto leading-relaxed">
                  {allCategorySearchMatchCount > 0
                    ? `다른 분류의 내 도감에서 일치하는 기록 ${allCategorySearchMatchCount}건을 찾았어요.`
                    : searchQuery.trim()
                    ? '도감에 수집된 생물 이름이나 학명, 서식지로 다시 찾아보세요.'
                    : '다양한 생물을 탐사하고 렌즈로 포착해 도감을 채워 보세요.'}
                </p>

                {userCollectedList.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5 mb-5 max-w-md mx-auto">
                    {userCollectedList.slice(0, 6).map((sp) => (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => onSelectSpecimen(sp)}
                        className="text-xs font-semibold px-3 py-1 rounded-full bg-[#f4f5f4] hover:bg-[#e6e9e5] text-[#202320] transition-colors cursor-pointer"
                      >
                        {sp.koreanName}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-center gap-2 flex-wrap">
                  {allCategorySearchMatchCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => setSelectedCategory('all')}
                      className="h-11 px-4 rounded-xl text-xs font-bold bg-black text-white hover:bg-[#202320] transition-colors cursor-pointer"
                    >
                      전체 도감에서 {allCategorySearchMatchCount}건 보기
                    </button>
                  ) : searchQuery.trim() && onSearchChange ? (
                    <button
                      type="button"
                      onClick={() => onSearchChange('')}
                      className="h-11 px-4 rounded-xl text-xs font-bold bg-black text-white hover:bg-[#202320] transition-colors cursor-pointer"
                    >
                      검색어 지우기
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSelectedCategory('all')}
                      className="h-11 px-4 rounded-xl text-xs font-bold bg-black text-white hover:bg-[#202320] transition-colors cursor-pointer"
                    >
                      전체 도감 보기
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenLens}
                    className="h-11 px-4 rounded-xl text-xs font-bold bg-white text-[#202320] border border-[#e6e9e5] hover:bg-[#f4f5f4] transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#626961]" />
                    <span>생태 렌즈 촬영</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* ================= [TAB 2] REPORT VIEW ================= */
          <ReportView
            specimens={specimens}
            userStats={userStats}
            userAccount={userAccount}
            searchQuery={searchQuery}
            onClearSearch={() => onSearchChange?.('')}
            onSwitchToCollection={() => setActiveSubTab('collection')}
            onUpdatePersona={onUpdatePersona || (() => {})}
            onSelectSpecimen={onSelectSpecimen}
            onOpenLens={onOpenLens}
            onOpenHotspots={onOpenHotspots}
            onOpenQuestModal={onOpenQuestModal}
            onOpenReportShare={() => {
              setExportCardInitialMode('summary');
              setExportTargetSpecimen(null);
              setIsExportCardModalOpen(true);
            }}
          />
        )}
          </div>
        </>
      )}

      {/* Custom Multi-Delete Confirmation Modal */}
      <AnimatePresence>
        {isMultiDeleteConfirmOpen && (
          <div className="fixed inset-0 z-[110] bg-stone-950/70 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl max-w-xs w-full p-6 shadow-2xl space-y-5 text-center"
            >
              <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-stone-900">{selectedIds.length}개의 기록을 삭제할까요?</h3>
                <p className="text-xs text-stone-500 mt-1.5 leading-relaxed">
                  삭제된 관찰 기록은 설정의<br/>
                  <span className="font-semibold text-stone-700">휴지통</span>으로 이동되며 30일 후 영구 삭제됩니다.
                </p>
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsMultiDeleteConfirmOpen(false)}
                  className="flex-1 py-3 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-2xl text-xs font-bold transition-colors"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onDeleteMultipleSpecimens) {
                      onDeleteMultipleSpecimens(selectedIds);
                    }
                    setIsMultiDeleteConfirmOpen(false);
                    setIsMultiSelectMode(false);
                    setSelectedIds([]);
                  }}
                  className="flex-1 py-3 bg-red-600 hover:bg-red-500 text-white rounded-2xl text-xs font-bold transition-colors shadow-md"
                >
                  삭제하기
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Clean Bio Photocard Share Modal */}
      <AnimatePresence>
        {isShareModalOpen && (
          <div className="fixed inset-0 z-[120] bg-stone-950 text-stone-100 flex flex-col p-4 sm:p-6 select-none overflow-hidden">
            {/* Top Header Bar with Close Button Only */}
            <div className="max-w-md w-full mx-auto flex items-center justify-end py-2 px-1 border-b border-stone-800/80 shrink-0 mb-3">
              <button
                type="button"
                onClick={() => setIsShareModalOpen(false)}
                className="p-2.5 rounded-full bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-300 hover:text-white transition-colors"
                title="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Toast alert */}
            {shareCopyToast && (
              <div className="fixed top-16 left-1/2 -translate-x-1/2 z-30 bg-emerald-500 text-white text-xs font-bold px-4 py-2 rounded-full shadow-2xl animate-bounce">
                {shareCopyToast}
              </div>
            )}

            {/* Main Photocard View Container */}
            <div className="max-w-md w-full mx-auto flex-1 flex flex-col items-center justify-center overflow-y-auto scrollbar-none py-2">
              {selectedForShareSpecimens.length > 0 ? (
                (() => {
                  const sp = selectedForShareSpecimens[currentShareCardIndex] || selectedForShareSpecimens[0];
                  const stickerImg = sp.stickerImage || sp.originalImage;
                  
                  const extractedPalette = sp.colorPalette && sp.colorPalette.length >= 2
                    ? {
                        primary: sp.colorPalette[0],
                        secondary: sp.colorPalette[1],
                        gradientBorder: `linear-gradient(135deg, ${sp.colorPalette[0]}, ${sp.colorPalette[1]}, #27272a)`,
                      }
                    : null;

                  const typeTheme = sp.category === 'plants'
                    ? { bg: 'from-emerald-950/90 via-stone-950 to-stone-900', borderStyle: 'from-emerald-400 via-stone-700 to-teal-500', badge: '식물', badgeBg: 'bg-emerald-950/90 text-emerald-300 border-emerald-500/40' }
                    : sp.category === 'birds'
                    ? { bg: 'from-slate-950/90 via-stone-950 to-indigo-950/80', borderStyle: 'from-sky-400 via-stone-700 to-indigo-500', badge: '조류', badgeBg: 'bg-sky-950/90 text-sky-300 border-sky-500/40' }
                    : sp.category === 'insects'
                    ? { bg: 'from-amber-950/90 via-stone-950 to-stone-900', borderStyle: 'from-amber-400 via-stone-700 to-yellow-600', badge: '곤충', badgeBg: 'bg-amber-950/90 text-amber-300 border-amber-500/40' }
                    : { bg: 'from-purple-950/90 via-stone-950 to-stone-900', borderStyle: 'from-purple-400 via-stone-700 to-rose-500', badge: '야생 생물', badgeBg: 'bg-purple-950/90 text-purple-300 border-purple-500/40' };

                  return (
                    <div className="w-full flex flex-col items-center space-y-5">
                      {/* Dark Premium Photocard Container with White Sticker Window */}
                      <div className="relative w-[280px] sm:w-[310px]">
                        {/* Gradient Line Border using extracted colors or category gradient */}
                        <div
                          style={extractedPalette ? { background: extractedPalette.gradientBorder } : undefined}
                          className={`p-[2px] rounded-[26px] ${extractedPalette ? '' : `bg-gradient-to-br ${typeTheme.borderStyle}`} shadow-[0_16px_40px_rgba(0,0,0,0.9)] relative overflow-hidden`}
                        >
                          {/* Card Inner Body (Black background) */}
                          <div className={`bg-gradient-to-b ${typeTheme.bg} rounded-[24px] p-4 flex flex-col justify-between text-stone-100 relative shadow-2xl min-h-[410px]`}>
                            
                            {/* Top Header: Category Tag & Specimen Number */}
                            <div className="flex items-center justify-between pb-2 border-b border-white/10">
                              <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${typeTheme.badgeBg}`}>
                                {typeTheme.badge}
                              </span>
                              <span className="text-[10px] font-mono font-bold text-stone-400 tracking-wider">
                                {sp.number || 'SPECIMEN #01'}
                              </span>
                            </div>

                            {/* Center Image Foil Window - CLEAN WHITE BACKGROUND */}
                            <div className="relative my-3 rounded-2xl bg-white border border-stone-200 p-3 h-52 flex items-center justify-center overflow-hidden shadow-md">
                              {/* Specimen Cutout Sticker */}
                              {stickerImg ? (
                                <img
                                  src={stickerImg}
                                  alt={sp.koreanName}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-contain filter drop-shadow-[0_4px_12px_rgba(0,0,0,0.25)]"
                                />
                              ) : (
                                <span className="text-5xl">🌿</span>
                              )}
                            </div>

                            {/* Specimen Info */}
                            <div className="space-y-1 text-center my-1">
                              <h4 className="text-base font-black text-white tracking-tight">
                                {formatSpeciesDisplayName(sp, { language: userStats?.language, showEnglishNameWithLocal: userStats?.showEnglishNameWithLocal })}
                              </h4>
                              <p className="text-[11px] text-amber-200/90 font-serif italic tracking-wide">
                                {sp.scientificName}
                              </p>
                            </div>

                            {/* Location & Date Footer */}
                            <div className="mt-3 pt-2 border-t border-white/10 flex items-center justify-between text-[10px] text-stone-400 font-mono">
                              <span className="truncate max-w-[150px]">{sp.locationCoord?.name || '자연 생태구역'}</span>
                              <span>
                                {sp.observations?.[0]?.date
                                  ? new Date(sp.observations[0].date).toLocaleDateString('ko-KR')
                                  : '2026.08.18'}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Pagination Carousel Controls (If multiple selected) */}
                      {selectedForShareSpecimens.length > 1 && (
                        <div className="flex items-center justify-center gap-4 py-1">
                          <button
                            type="button"
                            onClick={() => setCurrentShareCardIndex((prev) => (prev > 0 ? prev - 1 : selectedForShareSpecimens.length - 1))}
                            className="p-2 rounded-full bg-stone-900 hover:bg-stone-800 border border-stone-700 text-white transition-colors"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <span className="text-xs font-mono font-bold text-amber-300">
                            {currentShareCardIndex + 1} / {selectedForShareSpecimens.length}
                          </span>
                          <button
                            type="button"
                            onClick={() => setCurrentShareCardIndex((prev) => (prev < selectedForShareSpecimens.length - 1 ? prev + 1 : 0))}
                            className="p-2 rounded-full bg-stone-900 hover:bg-stone-800 border border-stone-700 text-white transition-colors"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      )}

                      {/* Single Save Action Button */}
                      <div className="w-[280px] sm:w-[310px] pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setShareCopyToast('🎴 포토카드 이미지가 저장되었습니다!');
                            setTimeout(() => setShareCopyToast(null), 2500);
                          }}
                          className="w-full py-3 bg-gradient-to-r from-amber-400 to-emerald-400 hover:from-amber-300 hover:to-emerald-300 text-stone-950 rounded-2xl text-xs font-black transition-all shadow-xl flex items-center justify-center gap-2"
                        >
                          <Download className="w-4 h-4" />
                          <span>포토카드 저장하기</span>
                        </button>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="text-center py-12 text-stone-400 text-xs">
                  선택된 포토카드가 없습니다.
                </div>
              )}
            </div>
          </div>
        )}
      </AnimatePresence>

      {/* Samsung Health Style Glassmorphism Eco Card Modal */}
      <ExportCardModal
        isOpen={isExportCardModalOpen}
        onClose={() => setIsExportCardModalOpen(false)}
        specimen={exportTargetSpecimen}
        specimens={specimens}
        userStats={userStats}
        userAccount={userAccount}
        initialMode={exportCardInitialMode}
      />

      {/* FLOW P-3 STEP 3: Fixed lock bar when free slot limit is reached */}
      {!userStats.isProUser && slotSummary.isFull && (
        <div
          className={`fixed bottom-20 left-4 right-4 z-40 max-w-md mx-auto bg-black text-white rounded-[20px] p-3.5 shadow-lg flex gap-2.5 ${
            !isUnder14 && slotSummary.canEarnMoreInvites && onOpenInviteEvent
              ? 'flex-col sm:flex-row sm:items-center sm:justify-between'
              : 'flex-row items-center justify-between'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center text-[#c4eb43] shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-bold text-white flex items-center gap-1.5 flex-wrap">
                <span className="whitespace-nowrap">새 생물 등록 잠김</span>
                <span className="text-[11px] text-[#a5aca4] tabular-nums whitespace-nowrap">
                  · {slotSummary.usedSlots} / {slotSummary.totalFreeSlots}칸
                </span>
              </div>
              <p className="text-[11px] text-[#a5aca4] break-keep leading-snug mt-0.5">
                {!isUnder14 && slotSummary.canEarnMoreInvites
                  ? '친구 초대로 +1칸 받거나 이용권으로 제한을 풀 수 있어요'
                  : '이용권을 시작하면 제한 없이 등록할 수 있어요'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!isUnder14 && slotSummary.canEarnMoreInvites && onOpenInviteEvent && (
              <button
                type="button"
                onClick={onOpenInviteEvent}
                className="flex-1 sm:flex-initial h-9 px-3 bg-white/15 hover:bg-white/25 text-white font-bold text-xs rounded-xl transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                친구 초대 +1칸
              </button>
            )}
            {onOpenSubscriptionModal && (
              <button
                type="button"
                onClick={onOpenSubscriptionModal}
                className="flex-1 sm:flex-initial h-9 px-3.5 bg-[#c4eb43] hover:bg-[#b5df32] text-[#202320] font-bold text-xs rounded-xl transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                이용권 보기
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

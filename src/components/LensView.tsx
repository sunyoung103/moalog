import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Zap,
  ZapOff,
  Upload,
  Check,
  X,
  Sparkles,
  Camera,
  RotateCcw,
  Search,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Share2,
  Pencil,
  Lock,
  Play,
  Disc,
  Crosshair,
  Plus,
  Layers,
  ImagePlus,
  RefreshCw,
} from 'lucide-react';
import { Specimen, Observation, UserStats, UserAccount } from '../types';
import { sounds, getFormattedNow, saveDataUrlToDevice } from '../utils/cutoutHelper';
import confetti from 'canvas-confetti';
import { motion, AnimatePresence } from 'motion/react';
import { SPECIES_ECOLOGY_ENCYCLOPEDIA } from '../data/hotspots';
import { stripExifFromImageFile } from '../utils/imagePrivacy';
import { getSpeciesTaxonomyCategoryLabel } from '../utils/speciesNameHelper';
import {
  getLevelProgress,
  getLevelFromXp,
  getUnder14DesignFlags,
  NEW_SPECIES_XP_REWARD,
  DAILY_NEW_SPECIES_XP_CAP,
} from '../utils/levelPolicy';
import { getFreeSlotSummary } from '../utils/referralEvent';
import { getExplorerTitleInfo } from '../utils/explorerTitles';
import {
  assessImageQuality,
  cropImageAtFocus,
  imageUrlToBase64,
  ImageQualityReport,
} from '../utils/imageQuality';
import { computePhotoGrade } from '../utils/artScore';
import { EvaluatedBadge } from '../data/badges';

const HexGradeBadge: React.FC<{ grade: string; size?: 'md' | 'sm' }> = ({ grade, size = 'md' }) => {
  const g = (grade || 'B').toUpperCase();
  const gradient =
    g === 'S'
      ? 'from-[#6ad2ff] via-[#38bdf8] to-[#2563eb]'
      : g === 'A'
      ? 'from-[#fde68a] via-[#f59e0b] to-[#b45309]'
      : g === 'B'
      ? 'from-[#f1f5f9] via-[#cbd5e1] to-[#64748b]'
      : g === 'C'
      ? 'from-[#a1a1aa] via-[#71717a] to-[#3f3f46]'
      : g === 'D'
      ? 'from-[#fdba74] via-[#f97316] to-[#c2410c]'
      : 'from-[#fca5a5] via-[#ef4444] to-[#b91c1c]';

  const dim = size === 'sm' ? 'w-5 h-5 text-[9px]' : 'w-7 h-7 text-[13px]';
  return (
    <span
      className={`${dim} relative inline-flex items-center justify-center font-extrabold text-white bg-gradient-to-br ${gradient} shadow-sm shrink-0`}
      style={{
        clipPath: 'polygon(50% 0%, 94% 25%, 94% 75%, 50% 100%, 6% 75%, 6% 25%)',
      }}
    >
      <span className="drop-shadow-[0_1px_1px_rgba(0,0,0,0.35)]">{g}</span>
    </span>
  );
};

interface LensViewProps {
  onCollectSpecimen: (
    newSpecimen: Specimen,
    observation: Observation,
    options?: { suppressAttendanceModal?: boolean }
  ) => void;
  existingSpecimens: Specimen[];
  freeScansRemaining: number;
  isProUser: boolean;
  currentPersona: string;
  userStats?: UserStats;
  userAccount?: UserAccount;
  onSelectSpecimen?: (specimen: Specimen) => void;
  onNavigateToArchive: () => void;
  onOpenPaywall: () => void;
  onOpenInviteEvent?: () => void;
  recentCaptureBadges?: EvaluatedBadge[];
  onInspectCaptureBadges?: () => void;
  onDismissCaptureDone?: () => void;
  isOnboarding?: boolean;
  onOnboardingComplete?: (specimen: Specimen, capturedImage: string) => void;
  onOnboardingBack?: () => void;
}

const ALBUM_STORAGE_KEY = 'moalog_camera_album';

export interface IdentifiedSpeciesData {
  name: string;
  scientific: string;
  category: Specimen['category'];
  family: string;
  genus: string;
  confidence: number;
  colorPalette: string[];
  taxonomyPath: string[];
  traitChips: string[];
  habitatType: string;
  wikiSummary: string;
  wikiUrl: string;
  seasonalTip: string;
}

function createEmptySpeciesData(partial?: Partial<IdentifiedSpeciesData>): IdentifiedSpeciesData {
  return {
    name: '',
    scientific: '',
    category: 'plants',
    family: '',
    genus: '',
    confidence: 0,
    colorPalette: ['#4D7C0F', '#EAB308', '#14532D'],
    taxonomyPath: [],
    traitChips: [],
    habitatType: '',
    wikiSummary: '',
    wikiUrl: '',
    seasonalTip: '',
    ...partial,
  };
}

interface CaptureShot {
  id: string;
  imageUrl: string;
  createdAt: number; // epoch ms
  species: IdentifiedSpeciesData;
  isAlbum: boolean;
  isLive: boolean;
  zoomScale: number;
  focusPoint: { x: number; y: number };
  cropOffset?: { x: number; y: number };
  cropZoom?: number;
  focusAfMode: 'Auto Multi-AF' | 'Spot Tap-AF';
  confidence: number;
  identificationMeta?: {
    stage1Engine: string;
    stage2Engine?: string;
    escalatedToGemini: boolean;
    escalationReasons?: string[];
    imageQualityScore?: number;
  };
  isRegistered?: boolean;
  registeredSpecimenId?: string;
}

interface StoredAlbumItem {
  id: string;
  imageUrl: string;
  createdAt: number;
  speciesName: string;
  scientificName: string;
  category: Specimen['category'];
  family: string;
  genus: string;
  confidence: number;
  isLive: boolean;
  isRegistered: boolean;
  registeredSpecimenId?: string;
}

type CaptureFlowScreen =
  | null
  | 'candidates' // B-10e
  | 'low_confidence' // B-08
  | 'not_found' // B-08b
  | 'offline' // B-09
  | 'reanalysis_failed' // B-10e1
  | 'result'; // B-10 ('ready' | 'analyzing' | 'done')

interface CandidateOption {
  koreanName: string;
  scientificName: string;
  category: Specimen['category'];
  family: string;
  genus?: string;
  keyIdentification?: string;
  tags?: string[];
  percent: number;
}

function loadStoredAlbum(): StoredAlbumItem[] {
  try {
    const raw = localStorage.getItem(ALBUM_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredAlbumItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getDateGroupLabel(ts: number): string {
  const now = new Date();
  const target = new Date(ts);
  if (
    now.getFullYear() === target.getFullYear() &&
    now.getMonth() === target.getMonth() &&
    now.getDate() === target.getDate()
  ) {
    return '오늘';
  }
  return `${target.getMonth() + 1}월 ${target.getDate()}일`;
}

function getDaysRemainingIn30Days(ts: number): number {
  const elapsedDays = Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24));
  return Math.max(1, 30 - elapsedDays);
}

function parseObsDateTimestamp(dateStr?: string): number {
  if (!dateStr) return Date.now() - 1000 * 60 * 60 * 24 * 3;
  const cleaned = dateStr.replace(/\./g, '-');
  const parsed = Date.parse(cleaned);
  return Number.isNaN(parsed) ? Date.now() - 1000 * 60 * 60 * 24 * 3 : parsed;
}

export const LensView: React.FC<LensViewProps> = ({
  onCollectSpecimen,
  existingSpecimens,
  isProUser,
  currentPersona,
  userStats,
  userAccount,
  onSelectSpecimen,
  onNavigateToArchive,
  onOpenPaywall,
  onOpenInviteEvent,
  recentCaptureBadges = [],
  onInspectCaptureBadges,
  onDismissCaptureDone,
  isOnboarding = false,
  onOnboardingComplete,
  onOnboardingBack,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const longPressTimerRef = useRef<number | null>(null);

  const [hasCameraStream, setHasCameraStream] = useState(false);
  const [cameraRetryTick, setCameraRetryTick] = useState(0);
  const [captureMode, setCaptureMode] = useState<'instant' | 'batch'>('instant');

  // Zoom & gesture
  const [zoomScale, setZoomScale] = useState(1.0);
  const touchStartDistanceRef = useRef<number | null>(null);
  const startZoomScaleRef = useRef<number>(1.0);

  // Camera controls (reflects Settings soundEnabled + moalog_silent_camera immediately)
  const isSilentMode = (() => {
    if (userStats?.soundEnabled === false) return true;
    try {
      return localStorage.getItem('moalog_silent_camera') === 'true';
    } catch {
      return false;
    }
  })();

  const [flashSetting, setFlashSetting] = useState<'off' | 'auto' | 'on'>(() => {
    try {
      const saved = localStorage.getItem('moalog_flash_setting');
      if (saved === 'auto' || saved === 'on' || saved === 'off') return saved;
    } catch {}
    return 'auto';
  });

  const [isLiveMotionEnabled, setIsLiveMotionEnabled] = useState(false);
  const [isShutterFired, setIsShutterFired] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false); // B-07a
  const [analysisStageText, setAnalysisStageText] = useState<'scanning' | 'deep_scan'>('scanning');
  const [scanningPreviewUrl, setScanningPreviewUrl] = useState<string | null>(null);
  const [customPhotoUrl, setCustomPhotoUrl] = useState<string | null>(null);

  // Tap focus
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number } | null>(null);
  const lastFocusPercentRef = useRef<{ x: number; y: number; isTap: boolean }>({ x: 50, y: 46, isTap: false });

  // Local 촬영 앨범 persistence
  const [storedAlbum, setStoredAlbum] = useState<StoredAlbumItem[]>(() => loadStoredAlbum());
  const [isAlbumOpen, setIsAlbumOpen] = useState(false);
  const [albumFilter, setAlbumFilter] = useState<'all' | 'unregistered' | 'registered'>('all');
  const [isAlbumSelectMode, setIsAlbumSelectMode] = useState(false);
  const [selectedAlbumIds, setSelectedAlbumIds] = useState<string[]>([]);

  // Active flow state (B-08 / B-08b / B-09 / B-10e / B-10)
  const [captureFlow, setCaptureFlow] = useState<CaptureFlowScreen>(null);
  const [activeShot, setActiveShot] = useState<CaptureShot | null>(null);
  const [candidateList, setCandidateList] = useState<CandidateOption[]>([]);
  const [selectedCandidateIndex, setSelectedCandidateIndex] = useState(0);
  const [isTipsExpanded, setIsTipsExpanded] = useState(true);
  const [isDirectEditSheetOpen, setIsDirectEditSheetOpen] = useState(false);
  const [directEditTarget, setDirectEditTarget] = useState<{ x: number; y: number }>({ x: 50, y: 50 });

  // B-10 3-step stages
  const [resultStage, setResultStage] = useState<'ready' | 'analyzing' | 'done'>('ready');
  const [registeredSpecimen, setRegisteredSpecimen] = useState<Specimen | null>(null);
  const [captureResultMeta, setCaptureResultMeta] = useState<{
    wasNewDiscovery: boolean;
    gainedXp: number;
    obsCount: number;
    leveledUp: boolean;
  } | null>(null);
  const [xpAnimationState, setXpAnimationState] = useState<{
    beforeExp: number;
    afterExp: number;
    animateToAfter: boolean;
  }>({ beforeExp: 0, afterExp: 0, animateToAfter: false });

  const closeCaptureResultSheet = (resetPhoto = false) => {
    const wasDone = captureFlow === 'result' && resultStage === 'done';
    setCaptureFlow(null);
    if (resetPhoto) setCustomPhotoUrl(null);
    if (wasDone) {
      onDismissCaptureDone?.();
    }
  };

  // Manual species picker
  const [isManualSpeciesPickerOpen, setIsManualSpeciesPickerOpen] = useState(false);
  const [manualSearchQuery, setManualSearchQuery] = useState('');
  const [manualCategory, setManualCategory] = useState('all');

  // Quota / Paywall / Reanalysis / P15 states
  const [isFlow16LimitModalOpen, setIsFlow16LimitModalOpen] = useState(false);
  const [flow16SelectedPlan, setFlow16SelectedPlan] = useState<'yearly' | 'monthly' | 'lifetime'>('yearly');
  const [isLivePaywallOpen, setIsLivePaywallOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [reanalysisStatus, setReanalysisStatus] = useState<'idle' | 'reanalyzing' | 'done' | 'failed'>('idle');
  const [lastReanalysisArgs, setLastReanalysisArgs] = useState<{
    croppedUrl: string;
    isAlbum: boolean;
    existingAlbumId?: string;
    focusCropNote: string;
  } | null>(null);
  const [isTenSlotsCelebrationOpen, setIsTenSlotsCelebrationOpen] = useState(false);

  // Environment data
  const [liveCoords, setLiveCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [liveEnv, setLiveEnv] = useState<{
    name: string;
    city: string;
    district: string;
    temperature: string;
    weather: string;
  }>({
    name: '서울숲 생태공원',
    city: '서울',
    district: '성동구 성수동',
    temperature: '24°C',
    weather: '☀️ 맑음',
  });

  // Upload photo metadata
  const [uploadDate, setUploadDate] = useState(() => getFormattedNow().date);
  const [uploadTime, setUploadTime] = useState(() => getFormattedNow().time);

  const collectedSpecimens = useMemo(
    () => (existingSpecimens || []).filter((s) => s.isCollected && !s.isPending && !s.isDeleted),
    [existingSpecimens]
  );
  const collectedCount = collectedSpecimens.length;
  const slotSummary = getFreeSlotSummary(userStats, collectedCount);
  const { under14: isUnder14 } = getUnder14DesignFlags(userAccount);
  const { showShare } = getUnder14DesignFlags(userAccount);

  // Sync album to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(ALBUM_STORAGE_KEY, JSON.stringify(storedAlbum));
    } catch {}
  }, [storedAlbum]);

  // Toast auto-dismiss
  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 2800);
    return () => clearTimeout(t);
  }, [toastMessage]);

  // Real geolocation + weather on mount
  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setLiveCoords({ lat, lng });
        let liveTemp = '24°C';
        let liveWeather = '☀️ 맑음';
        let locName = '서울숲 생태원';
        let district = '성동구 성수동';

        try {
          const res = await fetch(
            `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code`
          );
          if (res.ok) {
            const data = await res.json();
            if (data?.current?.temperature_2m !== undefined) {
              const t = Math.round(data.current.temperature_2m);
              liveTemp = `${t}°C`;
              const code = data.current.weather_code;
              if (code >= 1 && code <= 3) liveWeather = '⛅ 구름 조금';
              else if (code >= 45 && code <= 48) liveWeather = '🌫️ 안개';
              else if (code >= 51 && code <= 67) liveWeather = '🌧️ 비';
              else if (code >= 71 && code <= 77) liveWeather = '❄️ 눈';
              else if (code >= 80 && code <= 99) liveWeather = '⛈️ 소나기';
            }
          }
        } catch {}

        try {
          const geoRes = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=14&addressdetails=1`
          );
          if (geoRes.ok) {
            const geoData = await geoRes.json();
            const addr = geoData.address || {};
            locName = addr.park || addr.leisure || addr.suburb || addr.neighbourhood || addr.quarter || '도심 생태구역';
            const city = addr.city || addr.province || addr.state || '서울';
            district = `${city} ${addr.suburb || addr.borough || ''}`.trim();
          }
        } catch {}

        setLiveEnv({
          name: locName,
          city: '서울',
          district,
          temperature: liveTemp,
          weather: liveWeather,
        });
      },
      () => {},
      { timeout: 5000, maximumAge: 60000 }
    );
  }, []);

  // Camera WebRTC stream
  useEffect(() => {
    let stream: MediaStream | null = null;
    async function startCamera() {
      try {
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          });
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            setHasCameraStream(true);
          }
        }
      } catch {
        setHasCameraStream(false);
      }
    }
    startCamera();
    return () => {
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [cameraRetryTick]);

  // Combined album items (stored captures + existing collected/pending specimens)
  const combinedAlbumItems = useMemo(() => {
    const map = new Map<string, StoredAlbumItem & { linkedSpecimen?: Specimen }>();

    storedAlbum.forEach((item) => {
      const matchedSpecimen = existingSpecimens.find(
        (s) =>
          (item.registeredSpecimenId && s.id === item.registeredSpecimenId) ||
          (s.isCollected && !s.isPending && s.koreanName === item.speciesName)
      );
      map.set(item.id, {
        ...item,
        isRegistered: Boolean(item.isRegistered || (matchedSpecimen && !matchedSpecimen.isPending)),
        linkedSpecimen: matchedSpecimen,
      });
    });

    existingSpecimens
      .filter((sp) => !sp.isDeleted && (sp.isCollected || sp.isPending))
      .forEach((sp) => {
        const photo = sp.originalImage || sp.stickerImage || sp.observations?.[0]?.photoUrl || '';
        if (!photo) return;
        const alreadyInAlbum = Array.from(map.values()).some(
          (v) => v.registeredSpecimenId === sp.id || (v.speciesName === sp.koreanName && v.isRegistered)
        );
        if (alreadyInAlbum) return;
        const ts = parseObsDateTimestamp(sp.observations?.[0]?.date);
        map.set(`sp-album-${sp.id}`, {
          id: `sp-album-${sp.id}`,
          imageUrl: photo,
          createdAt: ts,
          speciesName: sp.koreanName,
          scientificName: sp.scientificName,
          category: sp.category,
          family: sp.family || '자연생물과',
          genus: sp.genus || sp.scientificName.split(' ')[0] || '',
          confidence: sp.confidence || 96,
          isLive: Boolean(sp.isLive),
          isRegistered: !sp.isPending,
          registeredSpecimenId: sp.id,
          linkedSpecimen: sp,
        });
      });

    return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
  }, [storedAlbum, existingSpecimens]);

  const filteredAlbumItems = useMemo(() => {
    if (albumFilter === 'unregistered') return combinedAlbumItems.filter((i) => !i.isRegistered);
    if (albumFilter === 'registered') return combinedAlbumItems.filter((i) => i.isRegistered);
    return combinedAlbumItems;
  }, [combinedAlbumItems, albumFilter]);

  const groupedAlbumSections = useMemo(() => {
    const groups: { label: string; items: (StoredAlbumItem & { linkedSpecimen?: Specimen })[] }[] = [];
    filteredAlbumItems.forEach((item) => {
      const label = getDateGroupLabel(item.createdAt);
      const found = groups.find((g) => g.label === label);
      if (found) found.items.push(item);
      else groups.push({ label, items: [item] });
    });
    return groups;
  }, [filteredAlbumItems]);

  const unregisteredAlbumCount = useMemo(
    () => combinedAlbumItems.filter((i) => !i.isRegistered).length,
    [combinedAlbumItems]
  );
  const registeredAlbumCount = useMemo(
    () => combinedAlbumItems.filter((i) => i.isRegistered).length,
    [combinedAlbumItems]
  );

  // Appraisal score helper (4대 지표: 배율 · 시선 · 배경 · 선명도, 각 25점 만점 총 100점)
  const getArtScore = (name: string, confidence: number) => {
    let seed = 0;
    for (let i = 0; i < name.length; i++) seed += name.charCodeAt(i);
    const scale = 20 + (seed % 6);
    const gaze = 20 + ((seed * 3) % 6);
    const background = 20 + ((seed * 7) % 6);
    const sharpness = 20 + ((seed * 11) % 6);
    const rawTotal = scale + gaze + background + sharpness;
    const total = Math.min(99, Math.max(confidence >= 85 ? 86 : 72, rawTotal));
    const grade = computePhotoGrade(total);
    let feedbackTip = '배율과 초점이 안정적으로 맞춰져 생물의 특징이 잘 담겼어요.';
    if (total >= 90) {
      feedbackTip = `${name}의 배율과 시선, 선명도가 조화를 이뤄 도감 대표 표본으로 손색없어요.`;
    } else if (total >= 80) {
      feedbackTip = `자연광 아래에서 ${name}의 색감과 배경 분리가 깔끔하게 기록되었어요.`;
    } else if (total >= 68) {
      feedbackTip = '한 걸음 더 다가가 배율을 높이고 눈·꽃술에 초점을 맞추면 더 높은 점수를 받을 수 있어요.';
    } else if (total >= 52) {
      feedbackTip = '배경이 덜 복잡한 각도에서 초점을 고정해 촬영해 보세요.';
    } else {
      feedbackTip = '배율·구도나 선명도가 낮습니다. 피사체에 다가가 다시 촬영해 보세요.';
    }
    return { scale, gaze, background, sharpness, total, grade, feedbackTip };
  };

  // Pinch zoom handlers
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      touchStartDistanceRef.current = dist;
      startZoomScaleRef.current = zoomScale;
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && touchStartDistanceRef.current !== null) {
      const currentDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const factor = currentDist / touchStartDistanceRef.current;
      const next = Math.min(5.0, Math.max(0.7, startZoomScaleRef.current * factor));
      setZoomScale(Math.round(next * 10) / 10);
    }
  };

  const handleTouchEnd = () => {
    touchStartDistanceRef.current = null;
  };

  // Viewfinder tap focus
  const handleViewfinderClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isAnalyzing || captureFlow || isAlbumOpen) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setFocusPoint({ x, y });
    lastFocusPercentRef.current = {
      x: Math.round(Math.max(5, Math.min(95, (x / rect.width) * 100))),
      y: Math.round(Math.max(5, Math.min(95, (y / rect.height) * 100))),
      isTap: true,
    };
    if (!isSilentMode) sounds.playTone(880, 0.05);
    setTimeout(() => setFocusPoint(null), 1300);
  };

  // Capture active WebRTC camera frame when live video stream is running
  const captureLiveVideoFrame = (): string | null => {
    const video = videoRef.current;
    if (!video || !hasCameraStream || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return null;
    }
    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const effectiveZoom = Math.max(1, zoomScale);
      const cropW = Math.round(vw / effectiveZoom);
      const cropH = Math.round(vh / effectiveZoom);
      const sx = Math.max(0, Math.round((vw - cropW) / 2));
      const sy = Math.max(0, Math.round((vh - cropH) / 2));

      const maxOut = 960;
      const scale = Math.min(1, maxOut / Math.max(cropW, cropH));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(cropW * scale));
      canvas.height = Math.max(1, Math.round(cropH * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.88);
    } catch {
      return null;
    }
  };

  const upsertAlbumItem = (newItem: StoredAlbumItem) => {
    setStoredAlbum((prev) => {
      const exists = prev.some((item) => item.id === newItem.id);
      if (exists) {
        return prev.map((item) => (item.id === newItem.id ? { ...item, ...newItem } : item));
      }
      return [newItem, ...prev.slice(0, 39)];
    });
  };

  // Core Vision identification pipeline (BioCLIP taxonomic classification via Gemini Vision)
  const runIdentificationPipeline = async (
    targetImageUrl: string,
    options?: {
      fromAlbum?: boolean;
      existingAlbumId?: string;
      isReanalysis?: boolean;
      focusCropNote?: string;
    }
  ) => {
    const focusInfo = lastFocusPercentRef.current;
    const nowMs = Date.now();
    const shotId = options?.existingAlbumId || `alb-${nowMs}`;
    const fromAlbum = Boolean(options?.fromAlbum);
    const isReanalysis = Boolean(options?.isReanalysis);

    if (isReanalysis) {
      setReanalysisStatus('reanalyzing');
    } else {
      setReanalysisStatus('idle');
    }

    setScanningPreviewUrl(targetImageUrl);
    setAnalysisStageText(isReanalysis ? 'deep_scan' : 'scanning');
    setIsAnalyzing(true);
    setCandidateList([]);
    setSelectedCandidateIndex(0);

    const saveAsOfflineShot = () => {
      const offlineAlbumItem: StoredAlbumItem = {
        id: shotId,
        imageUrl: targetImageUrl,
        createdAt: nowMs,
        speciesName: '미확인',
        scientificName: '',
        category: 'plants',
        family: '',
        genus: '',
        confidence: 0,
        isLive: isLiveMotionEnabled && isProUser,
        isRegistered: false,
      };
      upsertAlbumItem(offlineAlbumItem);
      setActiveShot({
        id: shotId,
        imageUrl: targetImageUrl,
        createdAt: nowMs,
        species: createEmptySpeciesData(),
        isAlbum: fromAlbum,
        isLive: offlineAlbumItem.isLive,
        zoomScale,
        focusPoint: { x: focusInfo.x, y: focusInfo.y },
        focusAfMode: focusInfo.isTap ? 'Spot Tap-AF' : 'Auto Multi-AF',
        confidence: 0,
        isRegistered: false,
      });
      setIsAnalyzing(false);
      setCaptureFlow('offline');
    };

    // Offline check (B-09)
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setTimeout(saveAsOfflineShot, 550);
      return;
    }

    let qualityReport: ImageQualityReport = {
      qualityScore: 85,
      isLowQuality: false,
      issues: [],
      width: 800,
      height: 800,
      meanLuminance: 128,
      sharpnessVariance: 24,
    };

    try {
      const [assessed, encoded] = await Promise.all([
        assessImageQuality(targetImageUrl),
        imageUrlToBase64(targetImageUrl),
      ]);
      qualityReport = assessed;

      let finalResult: any = null;
      const stage1Engine = 'bioclip';
      let stage2Engine = 'bioclip';
      const escalationReasons: string[] = [];
      if (qualityReport.isLowQuality) escalationReasons.push(...qualityReport.issues);

      setAnalysisStageText('deep_scan');
      try {
        const s2Res = await fetch('/api/identify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: encoded?.base64,
            photoUrl: encoded?.base64 ? undefined : targetImageUrl,
            mimeType: encoded?.mimeType || 'image/jpeg',
            imageQualityIssues: qualityReport.issues,
            focusCropNote: options?.focusCropNote || '',
            lat: liveCoords?.lat,
            lng: liveCoords?.lng,
            timestamp: new Date().toISOString(),
            persona: currentPersona || 'general',
          }),
        });

        if (s2Res.ok) {
          const s2Json = await s2Res.json();
          if (s2Json.success && s2Json.data) {
            finalResult = s2Json.data;
            stage2Engine = s2Json.engine || 'bioclip';
          }
        } else {
          if (isReanalysis) {
            setIsAnalyzing(false);
            setReanalysisStatus('failed');
            setCaptureFlow('reanalysis_failed');
            return;
          }
          saveAsOfflineShot();
          return;
        }
      } catch {
        if (isReanalysis) {
          setIsAnalyzing(false);
          setReanalysisStatus('failed');
          setCaptureFlow('reanalysis_failed');
          return;
        }
        saveAsOfflineShot();
        return;
      }

      setIsAnalyzing(false);

      if (!finalResult) {
        if (isReanalysis) {
          setReanalysisStatus('failed');
          setCaptureFlow('reanalysis_failed');
          return;
        }
        saveAsOfflineShot();
        return;
      }

      if (isReanalysis) {
        setReanalysisStatus('done');
      }

      if (finalResult.isHuman) {
        setToastMessage('인물 사진은 도감에 등록할 수 없어요.');
        return;
      }

      const finalConf = typeof finalResult.confidence === 'number' ? Math.round(finalResult.confidence) : 0;
      const hasOrganism = finalResult.hasOrganism !== false;

      // B-08b: Empty space or recognition failed
      if (!hasOrganism || !finalResult.koreanName || finalConf < 35) {
        upsertAlbumItem({
          id: shotId,
          imageUrl: targetImageUrl,
          createdAt: nowMs,
          speciesName: '미확인',
          scientificName: '',
          category: 'plants',
          family: '',
          genus: '',
          confidence: finalConf,
          isLive: isLiveMotionEnabled && isProUser,
          isRegistered: false,
        });
        setActiveShot({
          id: shotId,
          imageUrl: targetImageUrl,
          createdAt: nowMs,
          species: createEmptySpeciesData({ confidence: finalConf }),
          isAlbum: fromAlbum,
          isLive: isLiveMotionEnabled && isProUser,
          zoomScale,
          focusPoint: { x: focusInfo.x, y: focusInfo.y },
          focusAfMode: focusInfo.isTap ? 'Spot Tap-AF' : 'Auto Multi-AF',
          confidence: finalConf,
          identificationMeta: {
            stage1Engine,
            stage2Engine,
            escalatedToGemini: true,
            escalationReasons,
            imageQualityScore: qualityReport.qualityScore,
          },
          isRegistered: false,
        });
        setCaptureFlow('not_found');
        return;
      }

      const finalName = finalResult.koreanName;
      const finalSci = finalResult.scientificName || '';
      const finalCat = (finalResult.category || 'plants') as Specimen['category'];
      const finalFamily = finalResult.family || '';
      const finalGenus = finalResult.genus || (finalSci ? finalSci.split(' ')[0] : '');

      const identifiedSpecies = createEmptySpeciesData({
        name: finalName,
        scientific: finalSci,
        category: finalCat,
        family: finalFamily,
        genus: finalGenus,
        confidence: finalConf,
        taxonomyPath: Array.isArray(finalResult.taxonomyPath) ? finalResult.taxonomyPath : [],
        traitChips: Array.isArray(finalResult.traitChips) ? finalResult.traitChips : [],
        habitatType: finalResult.habitatType || '',
        wikiSummary: finalResult.wikiSummary || '',
        wikiUrl: finalResult.wikiUrl || '',
        seasonalTip: finalResult.seasonalTip || '',
      });

      const shotObj: CaptureShot = {
        id: shotId,
        imageUrl: targetImageUrl,
        createdAt: nowMs,
        species: identifiedSpecies,
        isAlbum: fromAlbum,
        isLive: isLiveMotionEnabled && isProUser,
        zoomScale,
        focusPoint: { x: focusInfo.x, y: focusInfo.y },
        focusAfMode: focusInfo.isTap ? 'Spot Tap-AF' : 'Auto Multi-AF',
        confidence: finalConf,
        identificationMeta: {
          stage1Engine,
          stage2Engine,
          escalatedToGemini: true,
          escalationReasons,
          imageQualityScore: qualityReport.qualityScore,
        },
        isRegistered: false,
      };

      upsertAlbumItem({
        id: shotId,
        imageUrl: targetImageUrl,
        createdAt: nowMs,
        speciesName: finalName,
        scientificName: finalSci,
        category: finalCat,
        family: finalFamily,
        genus: finalGenus,
        confidence: finalConf,
        isLive: shotObj.isLive,
        isRegistered: false,
      });

      const apiCandidates = Array.isArray(finalResult.candidates) ? finalResult.candidates : [];
      const parsedCandidates: CandidateOption[] = apiCandidates
        .filter((c: any) => c && c.koreanName)
        .slice(0, 3)
        .map((c: any, idx: number) => ({
          koreanName: c.koreanName,
          scientificName: c.scientificName || '',
          category: (c.category || finalCat) as Specimen['category'],
          family: c.family || finalFamily || '',
          genus: c.genus || '',
          keyIdentification: c.keyIdentification || '',
          tags: Array.isArray(c.tags) ? c.tags : [],
          percent:
            typeof c.confidence === 'number' && c.confidence > 0
              ? Math.round(c.confidence)
              : idx === 0
              ? Math.max(finalConf, 55)
              : Math.max(10, Math.round((100 - finalConf) / Math.max(1, apiCandidates.length - 1))),
        }));
      setCandidateList(parsedCandidates);
      setSelectedCandidateIndex(0);

      setActiveShot(shotObj);

      // B-08: Very low confidence (< 60%) -> Confirm or re-crop
      if (finalConf < 60) {
        setCaptureFlow('low_confidence');
        return;
      }

      // B-10e: Medium confidence (60..79%) with multiple candidates -> Compare candidates
      if (finalConf < 80 && parsedCandidates.length >= 2) {
        setCaptureFlow('candidates');
        return;
      }

      // B-10: Verification & ready-to-register sheet
      setResultStage('ready');
      setRegisteredSpecimen(null);
      setCaptureResultMeta(null);
      setCaptureFlow('result');
    } catch {
      if (isReanalysis) {
        setIsAnalyzing(false);
        setReanalysisStatus('failed');
        setCaptureFlow('reanalysis_failed');
        return;
      }
      saveAsOfflineShot();
    }
  };

  // Shutter trigger (B-01 -> immediate verify OR quick batch save)
  const handleShutterClick = () => {
    const liveFrame = !customPhotoUrl ? captureLiveVideoFrame() : null;
    const imgUrl = customPhotoUrl || liveFrame;

    // If no live camera stream and no selected photo yet, open photo picker cleanly
    if (!imgUrl) {
      fileInputRef.current?.click();
      return;
    }

    const shouldFlash = flashSetting === 'on' || flashSetting === 'auto';
    if (!isSilentMode) sounds.playShutter();
    else sounds.triggerHaptic(40);
    setIsShutterFired(true);
    setTimeout(() => setIsShutterFired(false), shouldFlash ? 240 : 120);

    // If live camera capture and user enabled saving to device album
    if (!customPhotoUrl && userStats?.saveCapturedPhotosToDevice) {
      saveDataUrlToDevice(imgUrl, `moalog-capture-${Date.now()}.jpg`);
    }

    if (captureMode === 'batch') {
      const nowMs = Date.now();
      const newItem: StoredAlbumItem = {
        id: `alb-${nowMs}`,
        imageUrl: imgUrl,
        createdAt: nowMs,
        speciesName: '미확인',
        scientificName: '',
        category: 'plants',
        family: '',
        genus: '',
        confidence: 0,
        isLive: isLiveMotionEnabled && isProUser,
        isRegistered: false,
      };
      upsertAlbumItem(newItem);
      setCustomPhotoUrl(null);
      setToastMessage(`촬영 앨범에 담았어요 · 등록 전 ${unregisteredAlbumCount + 1}장`);
      return;
    }

    runIdentificationPipeline(imgUrl, { fromAlbum: Boolean(customPhotoUrl) });
  };

  // File upload handler (supports single or multi-select batch upload + EXIF strip)
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;

    const firstFile = files[0];
    if (firstFile.lastModified) {
      const d = new Date(firstFile.lastModified);
      setUploadDate(`${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`);
      setUploadTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
    }

    try {
      const isOptimizedQuality = userStats?.photoQuality === 'optimized';
      const maxDim = isOptimizedQuality ? 1024 : 1600;
      const jpegQ = isOptimizedQuality ? 0.78 : 0.9;
      const cleanUrls = await Promise.all(files.map((file) => stripExifFromImageFile(file, maxDim, jpegQ)));

      // Multi-file upload or batch mode: store all photos cleanly to album so user can review one-by-one
      if (cleanUrls.length > 1 || captureMode === 'batch') {
        const baseTs = Date.now();
        cleanUrls.forEach((url, idx) => {
          upsertAlbumItem({
            id: `alb-${baseTs + idx}`,
            imageUrl: url,
            createdAt: baseTs + idx,
            speciesName: '미확인',
            scientificName: '',
            category: 'plants',
            family: '',
            genus: '',
            confidence: 0,
            isLive: isLiveMotionEnabled && isProUser,
            isRegistered: false,
          });
        });
        setToastMessage(`${cleanUrls.length}장을 앨범에 담았어요 · 눌러서 바로 등록하세요`);
        if (cleanUrls.length > 1) {
          setAlbumFilter('unregistered');
          setIsAlbumOpen(true);
        }
        return;
      }

      const cleanUrl = cleanUrls[0];
      setCustomPhotoUrl(cleanUrl);
      setIsAlbumOpen(false);
      setCaptureFlow(null);
      runIdentificationPipeline(cleanUrl, { fromAlbum: true });
    } catch {
      setToastMessage('사진을 불러오지 못했어요.');
    }
  };

  // Complete registration from B-10 ('ready' -> 'analyzing' -> 'done')
  const handleRegisterSpecimenFromResult = async () => {
    if (!activeShot) return;

    const aiData = activeShot.species;
    const displayName = aiData.name || '자연 생물';
    const displayScientific = aiData.scientific || '';
    const displayCategory = aiData.category || 'plants';
    const displayFamily = aiData.family || '자연생물과';
    const displayGenus = aiData.genus || (displayScientific ? displayScientific.split(' ')[0] : '');

    const existingMatch = existingSpecimens.find(
      (s) => s.koreanName && (s.koreanName === displayName || s.koreanName.includes(displayName))
    );
    const isNewDiscovery = !existingMatch || !existingMatch.isCollected || existingMatch.isPending;

    // Dynamic free-slot limit check before registration (10 base + referral bonus slots)
    if (!isProUser && collectedCount >= slotSummary.totalFreeSlots && (!existingMatch || !existingMatch.isCollected)) {
      const tempScore = getArtScore(displayName, activeShot.confidence);
      const tempObs: Observation = {
        id: `obs-${Date.now()}`,
        date: activeShot.isAlbum ? uploadDate : getFormattedNow().date,
        time: activeShot.isAlbum ? uploadTime : getFormattedNow().time,
        location: `${liveEnv.name} (${liveEnv.district})`,
        weather: liveEnv.weather,
        temperature: liveEnv.temperature,
        photoUrl: activeShot.imageUrl,
        seasonLabel: activeShot.isAlbum ? '앨범 기록' : '실시간 포착',
        isCapturedWithLens: !activeShot.isAlbum,
        focusPoint: activeShot.focusPoint,
        focusAfMode: activeShot.focusAfMode,
        photoScore: tempScore.total,
        photoGrade: tempScore.grade,
        aiOneLineReview: tempScore.feedbackTip,
        identificationMeta: activeShot.identificationMeta,
        memo: `${displayName} 관찰 기록`,
      };
      const maxPendingNo = existingSpecimens.reduce((max, s) => {
        const n = parseInt((s.number || '').replace(/\D/g, ''), 10);
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 0);
      const pendingSp: Specimen = {
        id: `sp-${Date.now()}`,
        number: `No.${String(maxPendingNo + 1).padStart(3, '0')}`,
        koreanName: displayName,
        scientificName: displayScientific,
        category: displayCategory,
        family: displayFamily,
        genus: displayGenus,
        isCollected: false,
        isPending: true,
        isLive: activeShot.isLive,
        confidence: activeShot.confidence || 96,
        stickerImage: activeShot.imageUrl,
        originalImage: activeShot.imageUrl,
        colorPalette: aiData.colorPalette || ['#4D7C0F', '#EAB308', '#14532D'],
        taxonomyPath: aiData.taxonomyPath || [displayName],
        traitChips: aiData.traitChips || ['야생 생물'],
        habitatType: aiData.habitatType || liveEnv.name,
        wikiSummary: aiData.wikiSummary || '',
        wikiUrl: aiData.wikiUrl || '',
        seasonalTip: aiData.seasonalTip || '',
        observations: [tempObs],
        locationCoord: {
          name: liveEnv.name,
          city: liveEnv.city,
          district: liveEnv.district,
          country: '대한민국',
          environmentType: 'urban_park',
          x: 52,
          y: 56,
        },
      };
      setRegisteredSpecimen(pendingSp);
      setIsFlow16LimitModalOpen(true);
      return;
    }

    // Enter B-10 'analyzing' stage
    setResultStage('analyzing');
    sounds.playSwoosh();

    const prevExp = userStats?.exp ?? collectedCount * NEW_SPECIES_XP_REWARD;
    let gainedXp = 0;
    if (isNewDiscovery) {
      try {
        const todayKey = new Date().toISOString().slice(0, 10);
        const stored = JSON.parse(localStorage.getItem('moalog_daily_new_xp') || '{}');
        const dailyCount = stored.date === todayKey && typeof stored.count === 'number' ? stored.count : 0;
        if (dailyCount < DAILY_NEW_SPECIES_XP_CAP) {
          gainedXp = NEW_SPECIES_XP_REWARD;
        }
      } catch {
        gainedXp = NEW_SPECIES_XP_REWARD;
      }
    }
    const nextExp = prevExp + gainedXp;

    // Request real Gemini photo art appraisal (/api/analyze-photo-art) while analyzing spinner shows
    const localFallbackScore = getArtScore(displayName, activeShot.confidence);
    let finalScore = localFallbackScore.total;
    let finalGrade: 'S' | 'A' | 'B' | 'C' | 'D' | 'F' = localFallbackScore.grade;
    let finalReview = localFallbackScore.feedbackTip;

    try {
      const encoded = await imageUrlToBase64(activeShot.imageUrl);
      const artRes = await fetch('/api/analyze-photo-art', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: encoded?.base64,
          photoUrl: encoded?.base64 ? undefined : activeShot.imageUrl,
          mimeType: encoded?.mimeType || 'image/jpeg',
          koreanName: displayName,
          scientificName: displayScientific,
          category: displayCategory,
          location: `${liveEnv.name} (${liveEnv.district})`,
          habitatType: aiData.habitatType || liveEnv.name,
          weather: liveEnv.weather,
          date: activeShot.isAlbum ? uploadDate : getFormattedNow().date,
        }),
      });
      if (artRes.ok) {
        const artJson = await artRes.json();
        const art = artJson?.data;
        if (art && typeof art.total === 'number') {
          finalScore = art.total;
          finalGrade = (art.grade || localFallbackScore.grade) as 'S' | 'A' | 'B' | 'C' | 'D' | 'F';
          finalReview = art.oneLineReview || art.feedbackTip || localFallbackScore.feedbackTip;
        }
      }
    } catch {
      // Offline / unreachable: keep localFallbackScore cleanly
    }

    const newObs: Observation = {
      id: `obs-${Date.now()}`,
      date: activeShot.isAlbum ? uploadDate : getFormattedNow().date,
      time: activeShot.isAlbum ? uploadTime : getFormattedNow().time,
      location: `${liveEnv.name} (${liveEnv.district})`,
      weather: activeShot.isAlbum ? '' : liveEnv.weather,
      temperature: activeShot.isAlbum ? '' : liveEnv.temperature,
      photoUrl: activeShot.imageUrl,
      isRepresentative: true,
      seasonLabel: activeShot.isAlbum ? '앨범 기록' : '실시간 포착',
      isCapturedWithLens: !activeShot.isAlbum,
      focusPoint: activeShot.focusPoint,
      focusAfMode: activeShot.focusAfMode,
      photoScore: finalScore,
      photoGrade: finalGrade,
      aiOneLineReview: finalReview,
      identificationMeta: activeShot.identificationMeta,
      memo: finalReview,
    };

    const isAnimal = ['birds', 'mammals', 'insects', 'amphibians', 'reptiles', 'fishes'].includes(displayCategory);
    const defaultTax = [isAnimal ? '동물계' : '식물계', displayFamily, displayName];

    const prevObservations = (existingMatch?.observations || []).map((obs) => ({
      ...obs,
      isRepresentative: false,
    }));
    if (existingMatch?.isCollected && existingMatch?.originalImage && prevObservations.length === 0) {
      prevObservations.push({
        id: `obs-origin-${existingMatch.id}`,
        date: getFormattedNow().date,
        time: getFormattedNow().time,
        location: existingMatch.locationCoord?.name || existingMatch.habitatType || '야생 생태 관찰지',
        weather: '☀️ 맑음',
        temperature: '24°C',
        photoUrl: existingMatch.originalImage,
        isRepresentative: false,
        memo: '기존 관찰 사진',
      });
    }

    const maxExistingNo = existingSpecimens.reduce((max, s) => {
      const n = parseInt((s.number || '').replace(/\D/g, ''), 10);
      return Number.isFinite(n) ? Math.max(max, n) : max;
    }, 0);
    const specimenToSave: Specimen = {
      id: existingMatch ? existingMatch.id : `sp-${Date.now()}`,
      number: existingMatch ? existingMatch.number : `No.${String(maxExistingNo + 1).padStart(3, '0')}`,
      koreanName: displayName,
      scientificName: displayScientific,
      category: displayCategory,
      family: displayFamily,
      genus: displayGenus,
      isCollected: true,
      isPending: false,
      isLive: activeShot.isLive,
      confidence: activeShot.confidence || 96,
      stickerImage: activeShot.imageUrl,
      originalImage: activeShot.imageUrl,
      colorPalette: aiData.colorPalette || ['#4D7C0F', '#EAB308', '#14532D'],
      taxonomyPath: aiData.taxonomyPath || defaultTax,
      traitChips: aiData.traitChips || ['야생 생물'],
      habitatType: aiData.habitatType || liveEnv.name,
      wikiSummary: aiData.wikiSummary || `${displayName} 관찰 기록입니다.`,
      wikiUrl: aiData.wikiUrl || '',
      seasonalTip: aiData.seasonalTip || '',
      observations: existingMatch ? [newObs, ...prevObservations] : [newObs],
      locationCoord: {
        name: liveEnv.name,
        city: liveEnv.city,
        district: liveEnv.district,
        country: '대한민국',
        environmentType: 'urban_park',
        x: 52,
        y: 58,
      },
    };

    setStoredAlbum((prev) =>
      prev.map((a) =>
        a.id === activeShot.id
          ? {
              ...a,
              speciesName: displayName,
              scientificName: displayScientific,
              category: displayCategory,
              family: displayFamily,
              isRegistered: true,
              registeredSpecimenId: specimenToSave.id,
            }
          : a
      )
    );

    if (isOnboarding && onOnboardingComplete) {
      onOnboardingComplete(specimenToSave, activeShot.imageUrl);
      setCaptureFlow(null);
      return;
    }

    onCollectSpecimen(specimenToSave, newObs, { suppressAttendanceModal: true });
    const beforeLvl = getLevelFromXp(prevExp);
    const afterLvl = getLevelFromXp(nextExp);
    setCaptureResultMeta({
      wasNewDiscovery: isNewDiscovery,
      gainedXp,
      obsCount: specimenToSave.observations?.length || 1,
      leveledUp: afterLvl > beforeLvl,
    });
    setRegisteredSpecimen(specimenToSave);
    setXpAnimationState({ beforeExp: prevExp, afterExp: nextExp, animateToAfter: false });
    setResultStage('done');
    sounds.playChime();
    if (finalGrade === 'S' || finalGrade === 'A' || isNewDiscovery) {
      try {
        confetti({
          particleCount: finalGrade === 'S' ? 48 : 30,
          spread: finalGrade === 'S' ? 68 : 54,
          origin: { y: 0.68 },
        });
      } catch {}
    }

    // P15: Show slot completion celebration (no paywall on completion species!)
    if (!isProUser && isNewDiscovery && collectedCount + 1 === slotSummary.totalFreeSlots) {
      setTimeout(() => {
        try {
          confetti({ particleCount: 55, spread: 70, origin: { y: 0.65 } });
        } catch {}
        setIsTenSlotsCelebrationOpen(true);
      }, 450);
    }

    setTimeout(() => {
      setXpAnimationState((prev) => ({ ...prev, animateToAfter: true }));
    }, 320);
  };

  // Share capture card
  const handleShareResult = async () => {
    const targetSp = registeredSpecimen;
    const name = targetSp?.koreanName || activeShot?.species.name || '자연 생물';
    const text = `[모아로그] '${name}' 생물을 도감에 기록했어요!`;
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: name, text, url });
        return;
      } catch {}
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      setToastMessage('공유 내용을 클립보드에 복사했어요.');
    } catch {
      setToastMessage('공유 준비가 완료되었어요.');
    }
  };

  // Apply candidate choice (B-10e -> B-10 'ready')
  const handleConfirmCandidate = (candidateIdx?: number) => {
    if (!activeShot || candidateList.length === 0) return;
    const idx = typeof candidateIdx === 'number' ? candidateIdx : selectedCandidateIndex;
    const chosen = candidateList[idx] || candidateList[0];
    setSelectedCandidateIndex(idx);
    setActiveShot({
      ...activeShot,
      confidence: chosen.percent || activeShot.confidence,
      species: {
        ...activeShot.species,
        name: chosen.koreanName,
        scientific: chosen.scientificName,
        category: chosen.category,
        family: chosen.family,
        genus: chosen.genus || activeShot.species.genus,
        wikiSummary: chosen.keyIdentification || activeShot.species.wikiSummary,
        traitChips: chosen.tags && chosen.tags.length > 0 ? chosen.tags : activeShot.species.traitChips,
      },
    });
    setStoredAlbum((prev) =>
      prev.map((a) =>
        a.id === activeShot.id
          ? {
              ...a,
              speciesName: chosen.koreanName,
              scientificName: chosen.scientificName,
              category: chosen.category,
              family: chosen.family,
              genus: chosen.genus || a.genus,
              confidence: chosen.percent || a.confidence,
            }
          : a
      )
    );
    setResultStage('ready');
    setRegisteredSpecimen(null);
    setCaptureFlow('result');
  };

  // Open album item click handler
  const handleAlbumItemClick = (item: StoredAlbumItem & { linkedSpecimen?: Specimen }) => {
    if (isAlbumSelectMode) {
      setSelectedAlbumIds((prev) =>
        prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id]
      );
      return;
    }

    if (item.isRegistered && item.linkedSpecimen && onSelectSpecimen) {
      setIsAlbumOpen(false);
      onSelectSpecimen(item.linkedSpecimen);
      return;
    }

    // Unregistered photo -> identify if unknown, otherwise open verification sheet
    const matchedSpecies = createEmptySpeciesData({
      name: item.speciesName && item.speciesName !== '미확인' ? item.speciesName : '',
      scientific: item.scientificName || '',
      category: item.category || 'plants',
      family: item.family || '',
      genus: item.genus || '',
      confidence: item.confidence || 0,
    });
    setActiveShot({
      id: item.id,
      imageUrl: item.imageUrl,
      createdAt: item.createdAt,
      species: matchedSpecies,
      isAlbum: true,
      isLive: item.isLive,
      zoomScale: 1.0,
      focusPoint: { x: 50, y: 50 },
      focusAfMode: 'Auto Multi-AF',
      confidence: item.confidence || 0,
      isRegistered: false,
    });
    setCandidateList([]);
    setIsAlbumOpen(false);

    if (!item.speciesName || item.speciesName === '미확인') {
      runIdentificationPipeline(item.imageUrl, { fromAlbum: true, existingAlbumId: item.id });
    } else {
      setResultStage('ready');
      setRegisteredSpecimen(null);
      setCaptureFlow('result');
    }
  };

  // Batch delete selected album items (B-06c)
  const handleDeleteSelectedAlbumItems = () => {
    if (selectedAlbumIds.length === 0) return;
    setStoredAlbum((prev) => prev.filter((item) => !selectedAlbumIds.includes(item.id)));
    setToastMessage(`${selectedAlbumIds.length}장의 사진을 앨범에서 삭제했어요.`);
    setSelectedAlbumIds([]);
    setIsAlbumSelectMode(false);
  };

  const latestThumbUrl = combinedAlbumItems[0]?.imageUrl || '';

  return (
    <div
      ref={containerRef}
      id="lens-view-fullscreen"
      onClick={handleViewfinderClick}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className={`relative w-full ${isOnboarding ? 'h-full' : 'h-[100dvh]'} bg-black text-white overflow-hidden select-none`}
    >
      {/* Hidden file picker (supports single or batch upload) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleFileUpload}
      />

      {/* Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            className="fixed top-14 left-1/2 -translate-x-1/2 z-[120] bg-[#202320] text-white px-4 py-2.5 rounded-full shadow-lg text-xs font-bold flex items-center gap-2 max-w-[90vw] pointer-events-none"
          >
            <Check className="w-3.5 h-3.5 text-[#c4eb43] shrink-0" />
            <span className="truncate">{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================
          B-01 LIVE VIEWFINDER BACKGROUND
          ======================================================== */}
      <div className="absolute inset-0 z-0 overflow-hidden bg-[#121512]">
        {hasCameraStream ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover transition-transform duration-100 ease-out origin-center"
            style={{ transform: `scale(${zoomScale})` }}
          />
        ) : customPhotoUrl ? (
          <img
            src={customPhotoUrl}
            alt="선택된 생물 사진"
            className="w-full h-full object-cover transition-transform duration-100 ease-out origin-center"
            style={{ transform: `scale(${zoomScale})` }}
          />
        ) : (
          <div className="w-full h-full relative flex flex-col items-center justify-center px-6 text-center bg-[radial-gradient(circle_at_50%_42%,#242c22_0%,#141814_58%,#0b0d0b_100%)]">
            <div
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="relative z-20 max-w-[272px] w-full rounded-[28px] bg-white/[0.06] border border-white/15 backdrop-blur-md p-6 space-y-4 cursor-pointer hover:bg-white/[0.09] transition-colors"
            >
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#c4eb43]/15 border border-[#c4eb43]/40 flex items-center justify-center">
                <ImagePlus className="w-7 h-7 text-[#c4eb43]" />
              </div>
              <div className="space-y-1.5">
                <p className="text-[16px] font-bold text-white tracking-tight">
                  자연 사진을 올려 보세요
                </p>
                <p className="text-[12px] text-white/65 leading-relaxed">
                  사진 한 장이면 이름부터 도감 카드까지 바로 완성돼요
                </p>
              </div>
              <div className="pt-1 space-y-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    fileInputRef.current?.click();
                  }}
                  className="w-full h-11 rounded-xl bg-[#c4eb43] hover:bg-[#b8e22e] text-[#141814] font-bold text-[13px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>사진 올리기</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCameraRetryTick((n) => n + 1);
                  }}
                  className="w-full h-9 rounded-xl bg-white/10 hover:bg-white/15 text-white/80 font-semibold text-[12px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>카메라 재연결</span>
                </button>
              </div>
            </div>
          </div>
        )}
        <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/75 via-black/30 to-transparent pointer-events-none" />
        <div className="absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-black/90 via-black/50 to-transparent pointer-events-none" />
      </div>

      {/* Subtle Corner Viewfinder Brackets (shown when live camera or selected photo is active) */}
      {!isAnalyzing && (hasCameraStream || customPhotoUrl) && (
        <div className="absolute inset-0 z-10 pointer-events-none flex items-center justify-center">
          <div className="relative w-[76vw] max-w-[300px] aspect-[4/4.3]">
            <div className="absolute top-0 left-0 w-4 h-4 border-t-2 border-l-2 border-white/40 rounded-tl-xs" />
            <div className="absolute top-0 right-0 w-4 h-4 border-t-2 border-r-2 border-white/40 rounded-tr-xs" />
            <div className="absolute bottom-0 left-0 w-4 h-4 border-b-2 border-l-2 border-white/40 rounded-bl-xs" />
            <div className="absolute bottom-0 right-0 w-4 h-4 border-b-2 border-r-2 border-white/40 rounded-br-xs" />
          </div>
        </div>
      )}

      {/* Shutter Flash */}
      {isShutterFired && <div className="absolute inset-0 z-40 bg-white/85 pointer-events-none" />}

      {/* Tap Focus Indicator */}
      {focusPoint && (
        <div
          className="absolute z-20 pointer-events-none -translate-x-1/2 -translate-y-1/2"
          style={{ left: focusPoint.x, top: focusPoint.y }}
        >
          <div className="w-12 h-12 border-2 border-[#c4eb43] rounded-xl flex items-center justify-center">
            <span className="w-1.5 h-1.5 bg-[#c4eb43] rounded-full" />
          </div>
        </div>
      )}

      {/* ========================================================
          B-01 TOP CONTROLS (X left, status pill, Live + Flash right)
          ======================================================== */}
      {!isAnalyzing && (
        <div className="absolute top-0 left-0 right-0 z-30 px-4 pt-3.5 pointer-events-none">
          <div className="flex items-center justify-between pointer-events-auto">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (isOnboarding && onOnboardingBack) onOnboardingBack();
                  else onNavigateToArchive();
                }}
                className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md flex items-center justify-center cursor-pointer active:scale-95"
                aria-label="닫기"
              >
                <X className="w-5 h-5 text-white" />
              </button>

              {customPhotoUrl && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCustomPhotoUrl(null);
                  }}
                  className="h-8 px-3 rounded-full bg-black/55 hover:bg-black/75 text-white/90 text-[11px] font-semibold flex items-center gap-1 backdrop-blur-md cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>사진 비우기</span>
                </button>
              )}
            </div>

            {/* Right: Live Motion & Flash circles */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (!isProUser) {
                    setIsLivePaywallOpen(true);
                    return;
                  }
                  setIsLiveMotionEnabled((prev) => !prev);
                  if (!isSilentMode) sounds.playTone(800, 0.05);
                }}
                className={`w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-md transition-colors cursor-pointer ${
                  isLiveMotionEnabled && isProUser
                    ? 'bg-white text-black'
                    : 'bg-white/10 hover:bg-white/20 text-white'
                }`}
                aria-label="Live 모션 전환"
              >
                <Disc className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const next = flashSetting === 'off' ? 'auto' : flashSetting === 'auto' ? 'on' : 'off';
                  setFlashSetting(next);
                  try {
                    localStorage.setItem('moalog_flash_setting', next);
                  } catch {}
                  if (!isSilentMode) sounds.playTone(660, 0.05);
                }}
                className={`w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-md transition-colors cursor-pointer ${
                  flashSetting === 'on'
                    ? 'bg-[#c4eb43] text-[#202320]'
                    : 'bg-white/10 hover:bg-white/20 text-white'
                }`}
                aria-label="플래시 전환"
              >
                {flashSetting === 'off' ? <ZapOff className="w-5 h-5" /> : <Zap className="w-5 h-5" />}
              </button>
            </div>
          </div>

          {/* Live ● centered white pill (B-01) */}
          {isLiveMotionEnabled && isProUser && (
            <div className="flex justify-center mt-3">
              <div className="px-3.5 py-1 rounded-full bg-white text-[#202320] text-[12px] font-bold border border-[#c4eb43] shadow-sm flex items-center gap-1.5">
                <span>Live</span>
                <span className="w-2.5 h-2.5 rounded-full border-2 border-[#d2d7d1]" />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================
          B-01 BOTTOM CONTROLS (Mode toggle + Zoom pills + Upload / Shutter / Album)
          ======================================================== */}
      {!isAnalyzing && (
        <div className="absolute bottom-7 left-0 right-0 z-20 px-4 flex flex-col items-center pointer-events-none">
          {/* Capture Flow Mode Switch: 바로 확인 vs 연속 촬영 */}
          <div className="flex items-center gap-1 bg-black/55 backdrop-blur-md p-1 rounded-full border border-white/10 mb-3 pointer-events-auto">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setCaptureMode('instant');
              }}
              className={`px-3.5 h-7 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                captureMode === 'instant'
                  ? 'bg-[#c4eb43] text-[#141814]'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              바로 확인
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setCaptureMode('batch');
              }}
              className={`px-3.5 h-7 rounded-full text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer ${
                captureMode === 'batch'
                  ? 'bg-[#c4eb43] text-[#141814]'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>연속 촬영</span>
            </button>
          </div>

          {/* Zoom Strip: 0.5x 1x 3x 5x (shown when live stream or photo active) */}
          {(hasCameraStream || customPhotoUrl) && (
            <div className="flex items-center gap-2 bg-black/45 backdrop-blur-md px-2 py-1 rounded-full mb-4 pointer-events-auto">
              {[
                { label: '0.5x', val: 0.7 },
                { label: '1x', val: 1.0 },
                { label: '3x', val: 3.0 },
                { label: '5x', val: 5.0 },
              ].map((z) => {
                const isActive = Math.abs(zoomScale - z.val) < 0.25;
                return (
                  <button
                    key={z.label}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setZoomScale(z.val);
                    }}
                    className={`px-3 h-7 rounded-full text-[12px] font-bold tabular-nums transition-all cursor-pointer ${
                      isActive ? 'bg-white text-black' : 'text-white/80 hover:text-white'
                    }`}
                  >
                    {z.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Action Row */}
          <div className="w-full max-w-sm flex items-center justify-between px-4 pointer-events-auto">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="w-11 h-11 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center cursor-pointer active:scale-95"
              aria-label="앨범에서 사진 올리기"
            >
              <Upload className="w-5 h-5 text-white" />
            </button>

            <motion.button
              id="btn-shutter-trigger"
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={(e) => {
                e.stopPropagation();
                handleShutterClick();
              }}
              className={`w-[74px] h-[74px] rounded-full border-[3px] p-1 flex items-center justify-center cursor-pointer ${
                captureMode === 'batch' ? 'border-[#c4eb43]' : 'border-white'
              }`}
              aria-label={captureMode === 'batch' ? '연속 촬영하여 앨범에 담기' : '생물 촬영 및 식별'}
            >
              <div
                className={`w-full h-full rounded-full flex items-center justify-center ${
                  captureMode === 'batch' ? 'bg-[#c4eb43]' : 'bg-white'
                }`}
              >
                {captureMode === 'batch' && (
                  <Plus className="w-6 h-6 text-[#141814] stroke-[2.75]" />
                )}
              </div>
            </motion.button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsAlbumSelectMode(false);
                setSelectedAlbumIds([]);
                if (unregisteredAlbumCount > 0) setAlbumFilter('unregistered');
                setIsAlbumOpen(true);
              }}
              className="relative w-11 h-11 rounded-xl bg-[#f4f5f4] border border-white/25 overflow-visible active:scale-95 transition-transform cursor-pointer flex items-center justify-center"
              aria-label="모아로그 촬영 앨범 열기"
            >
              <div className="w-full h-full rounded-xl overflow-hidden flex items-center justify-center">
                {latestThumbUrl ? (
                  <img src={latestThumbUrl} alt="최근 촬영" className="w-full h-full object-cover" />
                ) : (
                  <Camera className="w-5 h-5 text-[#8c948a]" />
                )}
              </div>
              {unregisteredAlbumCount > 0 && (
                <span className="absolute -top-2 -right-2 px-1.5 h-5 min-w-[20px] rounded-full bg-[#c4eb43] text-[#141814] border border-black/20 text-[10px] font-extrabold flex items-center justify-center shadow-md tabular-nums whitespace-nowrap">
                  {unregisteredAlbumCount}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ========================================================
          B-07a SCANNING OVERLAY ("생물을 찾고 있어요")
          ======================================================== */}
      <AnimatePresence>
        {isAnalyzing && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black flex flex-col justify-between select-none"
          >
            <div className="p-4 pt-5">
              <button
                type="button"
                onClick={() => setIsAnalyzing(false)}
                className="w-10 h-10 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                aria-label="분석 취소"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative flex-1 flex items-center justify-center overflow-hidden">
              {(scanningPreviewUrl || customPhotoUrl) && (
                <img
                  src={scanningPreviewUrl || customPhotoUrl || ''}
                  alt="스캔 대상"
                  className="w-full h-[68vh] object-cover"
                />
              )}
              {/* 4 Corner White Brackets */}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="relative w-[72vw] max-w-[270px] aspect-square">
                  <div className="absolute top-0 left-0 w-4 h-4 border-t-[3px] border-l-[3px] border-white" />
                  <div className="absolute top-0 right-0 w-4 h-4 border-t-[3px] border-r-[3px] border-white" />
                  <div className="absolute bottom-0 left-0 w-4 h-4 border-b-[3px] border-l-[3px] border-white" />
                  <div className="absolute bottom-0 right-0 w-4 h-4 border-b-[3px] border-r-[3px] border-white" />
                </div>
              </div>
              <p className="absolute bottom-6 left-0 right-0 text-center text-[17px] font-bold text-white drop-shadow-md px-4">
                {reanalysisStatus === 'reanalyzing'
                  ? '선택한 영역을 다시 분석하고 있어요'
                  : analysisStageText === 'deep_scan'
                  ? '특징을 정밀 분석 중이에요'
                  : '생물을 찾고 있어요'}
              </p>
            </div>

            <div className="h-24 bg-black" />
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================
          B-06 / B-06c / B-06d / B-06e 모아로그 촬영 앨범
          ======================================================== */}
      <AnimatePresence>
        {isAlbumOpen && (
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 320 }}
            onClick={(e) => e.stopPropagation()}
            className="fixed inset-0 z-50 bg-[#fbfbfb] text-[#202320] flex flex-col select-none"
          >
            {/* Header */}
            <div className="px-4 pt-4 pb-2 flex items-center justify-between shrink-0">
              <h2 className="text-[19px] font-bold text-[#202320] tracking-tight">
                {isAlbumSelectMode ? `${selectedAlbumIds.length}장 선택됨` : '모아로그 촬영 앨범'}
              </h2>
              <div className="flex items-center gap-2">
                {!isAlbumSelectMode && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-full bg-[#202320] text-white text-[12px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>사진 추가</span>
                  </button>
                )}
                {filteredAlbumItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsAlbumSelectMode((prev) => !prev);
                      setSelectedAlbumIds([]);
                    }}
                    className="px-3 py-1.5 rounded-full bg-white border border-[#e6e9e5] text-[12px] font-semibold text-[#202320] cursor-pointer"
                  >
                    {isAlbumSelectMode ? '취소' : '선택'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsAlbumOpen(false);
                    setIsAlbumSelectMode(false);
                    setSelectedAlbumIds([]);
                  }}
                  className="w-10 h-10 rounded-full bg-white shadow-sm border border-[#e6e9e5] flex items-center justify-center cursor-pointer"
                  aria-label="앨범 닫기"
                >
                  <X className="w-5 h-5 text-[#202320]" />
                </button>
              </div>
            </div>

            {/* Helper Subtitle + Filter Pills + Pending Banner */}
            <div className="px-4 pb-3 space-y-3 shrink-0">
              <p className="text-[13px] text-[#8c948a] leading-relaxed">
                {isAlbumSelectMode
                  ? '삭제할 사진을 선택하세요. 등록된 도감은 유지돼요.'
                  : albumFilter === 'unregistered'
                  ? '눌러서 바로 도감에 등록하세요.'
                  : albumFilter === 'registered'
                  ? '눌러서 도감 상세로 이동해요.'
                  : '미등록 사진은 30일간 안전하게 보관돼요.'}
              </p>

              <div className="flex items-center gap-2">
                {[
                  { id: 'all' as const, label: `전체 ${combinedAlbumItems.length}` },
                  { id: 'unregistered' as const, label: `등록 전 ${unregisteredAlbumCount}` },
                  { id: 'registered' as const, label: `등록됨 ${registeredAlbumCount}` },
                ].map((tab) => {
                  const active = albumFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setAlbumFilter(tab.id)}
                      className={`h-9 px-3.5 rounded-full text-[13px] font-bold transition-colors cursor-pointer ${
                        active
                          ? 'bg-black text-white'
                          : 'bg-white text-[#202320] shadow-2xs border border-[#efefef]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {!isAlbumSelectMode && unregisteredAlbumCount > 0 && albumFilter !== 'registered' && (
                <div className="rounded-2xl bg-[#f4fbdd] border border-[#c4eb43] px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[12px] font-bold text-[#202320] tabular-nums">
                      등록 대기 사진 {unregisteredAlbumCount}장
                    </p>
                    <p className="text-[11px] text-[#55614a]">
                      지금 바로 도감에 추가해 보세요
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const firstPending = combinedAlbumItems.find((i) => !i.isRegistered);
                      if (firstPending) handleAlbumItemClick(firstPending);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[#202320] text-white text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    바로 등록
                  </button>
                </div>
              )}
            </div>

            {/* Photo Grid grouped by Date */}
            <div className="flex-1 overflow-y-auto px-4 pb-6 space-y-5 scrollbar-thin">
              {groupedAlbumSections.length === 0 ? (
                <div className="py-20 text-center space-y-3">
                  <Camera className="w-9 h-9 text-[#b5bcb4] mx-auto" />
                  <p className="text-[14px] font-semibold text-[#626961]">보관된 사진이 아직 없어요</p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-4 py-2.5 rounded-xl bg-[#c4eb43] text-[#141814] text-xs font-bold cursor-pointer"
                    >
                      사진 올리기
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsAlbumOpen(false)}
                      className="px-4 py-2.5 rounded-xl bg-black text-white text-xs font-bold cursor-pointer"
                    >
                      카메라로 돌아가기
                    </button>
                  </div>
                </div>
              ) : (
                groupedAlbumSections.map((group) => (
                  <div key={group.label} className="space-y-2">
                    <h3 className="text-[14px] font-bold text-[#626961]">
                      {group.label} · {group.items.length}장
                    </h3>
                    <div className="grid grid-cols-3 gap-0.5">
                      {group.items.map((item) => {
                        const isSelected = selectedAlbumIds.includes(item.id);
                        const daysLeft = getDaysRemainingIn30Days(item.createdAt);
                        const isUnknown = !item.speciesName || item.speciesName === '미확인';
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onPointerDown={() => {
                              if (isAlbumSelectMode) return;
                              longPressTimerRef.current = window.setTimeout(() => {
                                setIsAlbumSelectMode(true);
                                setSelectedAlbumIds([item.id]);
                              }, 450);
                            }}
                            onPointerUp={() => {
                              if (longPressTimerRef.current) {
                                clearTimeout(longPressTimerRef.current);
                                longPressTimerRef.current = null;
                              }
                            }}
                            onPointerLeave={() => {
                              if (longPressTimerRef.current) {
                                clearTimeout(longPressTimerRef.current);
                                longPressTimerRef.current = null;
                              }
                            }}
                            onClick={() => handleAlbumItemClick(item)}
                            className={`aspect-square relative bg-[#f4f5f4] overflow-hidden cursor-pointer text-left ${
                              isSelected ? 'ring-2 ring-black z-10' : ''
                            }`}
                          >
                            <img
                              src={item.imageUrl}
                              alt={item.speciesName || '미확인 사진'}
                              className="w-full h-full object-cover"
                            />

                            {/* Live ▶ badge */}
                            {item.isLive && (
                              <div className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full bg-white text-[#202320] text-[10px] font-bold flex items-center gap-0.5 shadow-xs">
                                <span>Live</span>
                                <Play className="w-2.5 h-2.5 fill-[#91bf18] text-[#91bf18]" />
                              </div>
                            )}

                            {/* Selection check or status/D-N badge */}
                            {isAlbumSelectMode ? (
                              <div
                                className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center ${
                                  isSelected
                                    ? 'bg-[#202320] text-white'
                                    : 'bg-black/30 border border-white/60 text-transparent'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                              </div>
                            ) : !item.isRegistered ? (
                              <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-[#c4eb43] text-[#141814] text-[9px] font-extrabold shadow-xs tabular-nums">
                                {daysLeft <= 10 ? `D-${daysLeft}` : '미등록'}
                              </span>
                            ) : null}

                            {/* Bottom-left species label */}
                            <div className="absolute bottom-1.5 left-1.5 right-1.5 flex">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold truncate max-w-full ${
                                  item.isRegistered
                                    ? 'bg-black/75 text-white'
                                    : isUnknown
                                    ? 'bg-[#202320]/90 text-[#c4eb43]'
                                    : 'bg-[#202320]/90 text-white'
                                }`}
                              >
                                {isUnknown
                                  ? '미확인 · 확인하기'
                                  : item.isRegistered
                                  ? item.speciesName
                                  : `${item.speciesName} · 등록 전`}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Bottom Delete Bar + Quota Footer */}
            <div className="px-4 pt-2 pb-5 bg-[#fbfbfb] shrink-0 space-y-3">
              {isAlbumSelectMode && (
                <button
                  type="button"
                  onClick={handleDeleteSelectedAlbumItems}
                  disabled={selectedAlbumIds.length === 0}
                  className="w-full h-14 rounded-2xl bg-black disabled:bg-[#e6e9e5] text-white disabled:text-[#a0a79e] font-bold text-[15px] cursor-pointer"
                >
                  {selectedAlbumIds.length}장 삭제
                </button>
              )}
              <p className="text-center text-[13px] text-[#8c948a] tabular-nums">
                {isProUser ? `Pro 도감 ${collectedCount}종` : `무료 도감 ${collectedCount} / ${slotSummary.totalFreeSlots}칸`}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================
          B-08 / B-08b / B-09 FULLSCREEN VERIFICATION & ERROR STATES
          ======================================================== */}
      <AnimatePresence>
        {(captureFlow === 'low_confidence' || captureFlow === 'not_found' || captureFlow === 'offline') && activeShot && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="fixed inset-0 z-[55] bg-[#fbfbfb] text-[#202320] flex flex-col justify-between p-4 pb-6 select-none"
          >
            {/* Top Bar: < left, 이름 변경하기 tooltip + Pencil button right */}
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => setCaptureFlow(null)}
                className="w-10 h-10 rounded-full bg-white shadow-sm border border-[#efefef] flex items-center justify-center cursor-pointer"
                aria-label="뒤로"
              >
                <ChevronLeft className="w-5 h-5 text-[#202320]" />
              </button>

              <div className="flex items-center gap-2">
                <div className="relative px-3 py-1.5 rounded-lg bg-[#626961] text-white text-[12px] font-semibold">
                  <span>이름 변경하기</span>
                  <span className="w-2 h-2 bg-[#626961] rotate-45 absolute -right-1 top-1/2 -translate-y-1/2" />
                </div>
                <button
                  type="button"
                  onClick={() => setIsManualSpeciesPickerOpen(true)}
                  className="w-10 h-10 rounded-full bg-white shadow-sm border border-[#efefef] flex items-center justify-center cursor-pointer"
                  aria-label="종 이름 직접 변경"
                >
                  <Pencil className="w-4 h-4 text-[#202320]" />
                </button>
              </div>
            </div>

            {/* Center Content */}
            {captureFlow === 'low_confidence' && (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-2 space-y-5">
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-[22px] font-bold text-[#202320] tracking-tight">
                      {activeShot.species.name || '미확인 생물'}
                    </h2>
                    {activeShot.species.scientific && (
                      <p className="text-[12px] text-[#8c948a] italic">
                        {activeShot.species.scientific}
                      </p>
                    )}
                  </div>
                  <div className="w-36 h-36 mx-auto flex items-center justify-center">
                    <img
                      src={activeShot.imageUrl}
                      alt={activeShot.species.name || '촬영된 사진'}
                      className="max-w-full max-h-full object-contain rounded-2xl shadow-md border-4 border-white"
                    />
                  </div>
                  <div className="flex items-center justify-center gap-1.5">
                    <span className="w-5 h-5 rounded-full bg-[#c92a2a] text-white text-[12px] font-extrabold flex items-center justify-center">
                      !
                    </span>
                    <span className="text-[14px] font-semibold text-[#202320] tabular-nums">
                      일치도 낮음 ({activeShot.confidence}%)
                    </span>
                  </div>
                </div>

                {/* Tips Card */}
                <div className="w-full max-w-sm bg-[#f4f5f4] rounded-[20px] p-4 text-left space-y-3">
                  <button
                    type="button"
                    onClick={() => setIsTipsExpanded((prev) => !prev)}
                    className="w-full flex items-center justify-between cursor-pointer"
                  >
                    <span className="text-[15px] font-bold text-[#202320]">이렇게 찍어 보세요</span>
                    {isTipsExpanded ? (
                      <ChevronUp className="w-4 h-4 text-[#626961]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#626961]" />
                    )}
                  </button>
                  {isTipsExpanded && (
                    <div className="space-y-2.5 text-[13px] text-[#454a44]">
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-full bg-white flex items-center justify-center text-sm shrink-0">🎯</span>
                        <span>생물이 화면 가운데에 크게 오도록</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-full bg-white flex items-center justify-center text-sm shrink-0">⏱️</span>
                        <span>초점이 맞을 때까지 잠깐 멈추기</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-full bg-white flex items-center justify-center text-sm shrink-0">⛅</span>
                        <span>해를 등지고 밝은 곳에서 찍기</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {captureFlow === 'not_found' && (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-2 space-y-5">
                <div className="w-48 h-48 rounded-3xl overflow-hidden bg-[#f4f5f4] border border-[#e6e9e5]">
                  <img
                    src={activeShot.imageUrl}
                    alt="감지된 사진"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-[21px] font-bold text-[#202320]">생물을 찾지 못했어요</h2>
                  <p className="text-[13px] text-[#8c948a]">
                    영역을 확대해 다시 찾거나 이름을 직접 골라 주세요
                  </p>
                </div>

                <div className="w-full max-w-sm bg-[#f4f5f4] rounded-[20px] p-4 text-left space-y-3">
                  <button
                    type="button"
                    onClick={() => setIsTipsExpanded((prev) => !prev)}
                    className="w-full flex items-center justify-between cursor-pointer"
                  >
                    <span className="text-[15px] font-bold text-[#202320]">이렇게 찍어 보세요</span>
                    {isTipsExpanded ? (
                      <ChevronUp className="w-4 h-4 text-[#626961]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#626961]" />
                    )}
                  </button>
                  {isTipsExpanded && (
                    <div className="space-y-2.5 text-[13px] text-[#454a44]">
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-full bg-white flex items-center justify-center text-sm shrink-0">🎯</span>
                        <span>생물이 화면 가운데에 크게 담기</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-full bg-white flex items-center justify-center text-sm shrink-0">⏱️</span>
                        <span>초점이 맞을 때까지 잠깐 멈추기</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-full bg-white flex items-center justify-center text-sm shrink-0">⛅</span>
                        <span>해를 등지고 밝은 곳에서 찍기</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {captureFlow === 'offline' && (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-4 space-y-6">
                <div className="w-52 h-52 rounded-3xl overflow-hidden bg-[#f4f5f4] border border-[#e6e9e5]">
                  <img
                    src={activeShot.imageUrl}
                    alt="보관된 사진"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="space-y-2">
                  <h2 className="text-[21px] font-bold text-[#202320]">연결이 불안정해요</h2>
                  <p className="text-[13px] text-[#8c948a] leading-relaxed max-w-xs mx-auto">
                    사진은 앨범에 보관했어요. 잠시 후 다시 확인해 주세요.
                  </p>
                </div>
              </div>
            )}

            {/* Bottom Actions */}
            <div className="max-w-md w-full mx-auto space-y-2.5">
              {captureFlow === 'low_confidence' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setResultStage('ready');
                      setRegisteredSpecimen(null);
                      setCaptureFlow('result');
                    }}
                    className="w-full h-14 rounded-2xl bg-black hover:bg-[#202320] text-white font-bold text-[15px] cursor-pointer"
                  >
                    이 생물이 맞아요
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDirectEditTarget({ x: 50, y: 50 });
                      setIsDirectEditSheetOpen(true);
                    }}
                    className="w-full h-14 rounded-2xl bg-white border border-[#e6e9e5] text-[#202320] font-bold text-[15px] cursor-pointer"
                  >
                    영역 확대해서 다시 판별하기
                  </button>
                </>
              )}

              {captureFlow === 'not_found' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setDirectEditTarget({ x: 50, y: 50 });
                      setIsDirectEditSheetOpen(true);
                    }}
                    className="w-full h-14 rounded-2xl bg-black hover:bg-[#202320] text-white font-bold text-[15px] cursor-pointer"
                  >
                    영역 확대해서 다시 찾기
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setIsManualSpeciesPickerOpen(true)}
                      className="h-12 rounded-2xl bg-white border border-[#e6e9e5] text-[#202320] font-bold text-[13px] cursor-pointer"
                    >
                      직접 종 선택하기
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCaptureFlow(null);
                        setCustomPhotoUrl(null);
                      }}
                      className="h-12 rounded-2xl bg-white border border-[#e6e9e5] text-[#202320] font-bold text-[13px] cursor-pointer"
                    >
                      다시 촬영하기
                    </button>
                  </div>
                </>
              )}

              {captureFlow === 'offline' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCaptureFlow(null);
                      runIdentificationPipeline(activeShot.imageUrl, {
                        fromAlbum: activeShot.isAlbum,
                        existingAlbumId: activeShot.id,
                      });
                    }}
                    className="w-full h-14 rounded-2xl bg-black hover:bg-[#202320] text-white font-bold text-[15px] cursor-pointer"
                  >
                    다시 확인하기
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCaptureFlow(null);
                      setAlbumFilter('unregistered');
                      setIsAlbumOpen(true);
                    }}
                    className="w-full h-14 rounded-2xl bg-white border border-[#e6e9e5] text-[#202320] font-bold text-[15px] cursor-pointer"
                  >
                    촬영 앨범에서 나중에 확인하기
                  </button>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================
          DIRECT EDIT CROP TARGET BOTTOM SHEET ("직접 수정")
          ======================================================== */}
      <AnimatePresence>
        {isDirectEditSheetOpen && activeShot && (
          <div
            className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-xs flex items-end justify-center select-none"
            onClick={() => setIsDirectEditSheetOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 32, stiffness: 340 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-t-[28px] overflow-hidden text-[#202320] shadow-2xl"
            >
              <div className="pt-2.5 pb-3 px-4">
                <div className="w-9 h-1 rounded-full bg-[#d2d7d1] mx-auto mb-3" />
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setIsDirectEditSheetOpen(false)}
                    className="w-9 h-9 rounded-full bg-[#f4f5f4] flex items-center justify-center cursor-pointer"
                    aria-label="닫기"
                  >
                    <X className="w-4 h-4 text-[#626961]" />
                  </button>
                  <h3 className="text-[16px] font-bold text-[#202320]">직접 수정</h3>
                  <div className="w-9" />
                </div>
              </div>

              {/* Tap-to-pick subject area */}
              <div
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
                  const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
                  setDirectEditTarget({
                    x: Math.max(10, Math.min(90, x)),
                    y: Math.max(10, Math.min(90, y)),
                  });
                }}
                className="relative w-full h-64 bg-[#f4f5f4] overflow-hidden cursor-crosshair"
              >
                <img
                  src={activeShot.imageUrl}
                  alt="대상 직접 고르기"
                  className="w-full h-full object-cover"
                />
                <div
                  className="absolute w-24 h-24 -translate-x-1/2 -translate-y-1/2 border-2 border-[#c4eb43] rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.3)] flex items-center justify-center pointer-events-none transition-all duration-150"
                  style={{ left: `${directEditTarget.x}%`, top: `${directEditTarget.y}%` }}
                >
                  <Crosshair className="w-5 h-5 text-[#c4eb43]" />
                </div>
              </div>

              <div className="py-2.5 bg-white text-center text-[13px] font-medium text-[#626961] border-y border-[#f0f1f0] flex items-center justify-center gap-1">
                <span>탭해서 대상을 골라 주세요</span>
                <ChevronUp className="w-3.5 h-3.5" />
              </div>

              {/* Zoomed subject preview strip */}
              <div className="px-4 pt-3 pb-1 flex items-center gap-3 bg-[#fbfbfb] border-b border-[#f0f1f0]">
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-[#eaede9] border border-[#e6e9e5] shrink-0">
                  <img
                    src={activeShot.imageUrl}
                    alt="선택 영역"
                    className="w-full h-full object-cover"
                    style={{
                      transform: 'scale(1.85)',
                      transformOrigin: `${directEditTarget.x}% ${directEditTarget.y}%`,
                    }}
                  />
                </div>
                <div className="min-w-0 flex-1 text-left">
                  <p className="text-[12px] font-bold text-[#202320]">선택 영역 정밀 재분석</p>
                  <p className="text-[11px] text-[#8c948a] truncate">
                    지정한 대상을 중심으로 다시 판별해요
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsDirectEditSheetOpen(false);
                    setIsManualSpeciesPickerOpen(true);
                  }}
                  className="text-[11px] font-bold text-[#626961] underline shrink-0 cursor-pointer"
                >
                  이름 선택
                </button>
              </div>

              <div className="p-4 pb-7 space-y-2.5 bg-white">
                <button
                  type="button"
                  onClick={async () => {
                    setIsDirectEditSheetOpen(false);
                    const focusCropNote = `사용자가 이미지 내 (${directEditTarget.x}%, ${directEditTarget.y}%) 영역을 직접 지정하여 확대했습니다.`;
                    const croppedUrl = await cropImageAtFocus(activeShot.imageUrl, directEditTarget, 0.55);
                    setLastReanalysisArgs({
                      croppedUrl,
                      isAlbum: activeShot.isAlbum,
                      existingAlbumId: activeShot.id,
                      focusCropNote,
                    });
                    runIdentificationPipeline(croppedUrl, {
                      fromAlbum: activeShot.isAlbum,
                      existingAlbumId: activeShot.id,
                      isReanalysis: true,
                      focusCropNote,
                    });
                  }}
                  className="w-full h-14 rounded-2xl bg-black hover:bg-[#202320] text-white font-bold text-[15px] cursor-pointer"
                >
                  이 대상으로 다시 식별
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsDirectEditSheetOpen(false);
                    setCaptureFlow(null);
                  }}
                  className="w-full h-14 rounded-2xl bg-[#f4f5f4] hover:bg-[#eaede9] text-[#202320] font-bold text-[15px] cursor-pointer"
                >
                  다시 찍기
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================
          B-10e CANDIDATE SHEET ("이 생물이 맞나요?")
          ======================================================== */}
      <AnimatePresence>
        {captureFlow === 'candidates' && activeShot && (
          <div
            className="fixed inset-0 z-[65] bg-black/50 backdrop-blur-xs flex items-end justify-center select-none"
            onClick={() => setCaptureFlow(null)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 32, stiffness: 340 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-t-[28px] px-5 pt-3 pb-6 text-[#202320] shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto"
            >
              <div className="w-9 h-1 rounded-full bg-[#d2d7d1] mx-auto" />
              <div className="relative flex items-center justify-between min-h-[36px]">
                <button
                  type="button"
                  onClick={() => setCaptureFlow(null)}
                  className="w-9 h-9 rounded-full bg-[#f4f5f4] flex items-center justify-center cursor-pointer shrink-0"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4 text-[#626961]" />
                </button>
                <h3 className="text-[16px] font-bold text-[#202320] absolute left-1/2 -translate-x-1/2 pointer-events-none whitespace-nowrap">
                  생물 확인
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setDirectEditTarget({ x: 50, y: 50 });
                    setIsDirectEditSheetOpen(true);
                  }}
                  className="px-2.5 min-h-[36px] rounded-full bg-[#f4f5f4] text-[11px] font-semibold text-[#454a44] flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Crosshair className="w-3.5 h-3.5 shrink-0" />
                  <span>영역 다시 잡기</span>
                </button>
              </div>

              {/* 3-Step Collection Stepper */}
              <div className="flex items-center justify-center gap-1.5 sm:gap-2 text-[11px] font-bold">
                <span className="px-2.5 py-1 rounded-full bg-[#f4f5f4] text-[#626961] whitespace-nowrap">1. 포착</span>
                <span className="text-[#c5cbc3] shrink-0">→</span>
                <span className="px-2.5 py-1 rounded-full bg-[#202320] text-[#c4eb43] whitespace-nowrap">2. 생물 확인</span>
                <span className="text-[#c5cbc3] shrink-0">→</span>
                <span className="px-2.5 py-1 rounded-full bg-[#f4f5f4] text-[#8c948a] whitespace-nowrap">3. 도감 등록</span>
              </div>

              <div className="w-28 h-28 mx-auto flex items-center justify-center">
                <img
                  src={activeShot.imageUrl}
                  alt="후보 대상"
                  className="max-w-full max-h-full object-contain rounded-2xl"
                />
              </div>

              <div className="text-center space-y-1">
                <h2 className="text-[22px] font-bold text-[#202320]">이 생물이 맞나요?</h2>
                <p className="text-[13px] text-[#8c948a]">가장 닮은 생물을 골라 주세요</p>
              </div>

              <div className="space-y-2.5">
                {candidateList.map((cand, idx) => {
                  const selected = selectedCandidateIndex === idx;
                  return (
                    <button
                      key={`${cand.koreanName}-${idx}`}
                      type="button"
                      onClick={() => setSelectedCandidateIndex(idx)}
                      className={`w-full p-4 rounded-2xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-2 border-[#c4eb43] bg-white shadow-xs'
                          : 'border border-[#e6e9e5] bg-white hover:bg-[#fbfbfb]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                            selected ? 'border-2 border-black' : 'border-2 border-[#b5bcb4]'
                          }`}
                        >
                          {selected && <div className="w-2.5 h-2.5 rounded-full bg-black" />}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[15px] font-bold text-[#202320] truncate">{cand.koreanName}</p>
                          <p className="text-[12px] text-[#8c948a] truncate">
                            {cand.scientificName}
                            {cand.family ? ` · ${cand.family}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="text-[14px] font-bold text-[#202320] tabular-nums shrink-0">
                        {cand.percent}%
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Dynamic Selected Candidate Info Preview Box */}
              {candidateList[selectedCandidateIndex] && (
                <div className="rounded-2xl bg-[#f4f5f4] p-3.5 space-y-1.5 text-left border border-[#e6e9e5]">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-bold text-[#626961]">
                      선택된 후보 종 특징
                    </span>
                    <span className="text-[11px] font-bold text-black bg-white px-2 py-0.5 rounded-full shadow-2xs tabular-nums">
                      {candidateList[selectedCandidateIndex].percent}% 일치
                    </span>
                  </div>
                  <p className="text-[13px] text-[#202320] leading-relaxed">
                    {candidateList[selectedCandidateIndex].keyIdentification ||
                      `${candidateList[selectedCandidateIndex].koreanName}의 외형 특징을 사진과 대조해 보세요.`}
                  </p>
                  {Array.isArray(candidateList[selectedCandidateIndex].tags) &&
                    candidateList[selectedCandidateIndex].tags.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {candidateList[selectedCandidateIndex].tags.map((tag, tIdx) => (
                          <span
                            key={tIdx}
                            className="px-2 py-0.5 rounded-md bg-white text-[#454a44] text-[11px] font-medium border border-[#e6e9e5]"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                </div>
              )}

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleConfirmCandidate()}
                  className="w-full h-14 rounded-2xl bg-black hover:bg-[#202320] text-white font-bold text-[15px] cursor-pointer"
                >
                  이 생물로 등록하기
                </button>
                <div className="flex items-center justify-center gap-4 pt-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setCaptureFlow(null);
                      setCustomPhotoUrl(null);
                      setToastMessage('촬영 앨범에 담아두었어요.');
                    }}
                    className="text-[13px] font-semibold text-[#454a44] hover:text-[#202320] cursor-pointer py-1"
                  >
                    나중에 등록
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsManualSpeciesPickerOpen(true)}
                    className="text-[13px] font-semibold text-[#8c948a] hover:text-[#202320] cursor-pointer py-1"
                  >
                    직접 이름 검색
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================
          B-10 RESULT SHEET ('ready' -> 'analyzing' -> 'done')
          ======================================================== */}
      <AnimatePresence>
        {captureFlow === 'result' && activeShot && (
          <div
            className="fixed inset-0 z-[65] bg-black/55 backdrop-blur-xs flex items-end justify-center select-none"
            onClick={() => {
              if (resultStage !== 'analyzing') closeCaptureResultSheet();
            }}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 32, stiffness: 340 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-t-[28px] px-5 pt-3 pb-7 text-[#202320] shadow-2xl max-h-[93vh] overflow-y-auto flex flex-col"
            >
              <div className="w-9 h-1 rounded-full bg-[#d2d7d1] mx-auto mb-3 shrink-0" />

              {/* Sheet Top Bar */}
              <div className="relative flex items-center justify-between min-h-[36px] mb-3 shrink-0">
                <button
                  type="button"
                  disabled={resultStage === 'analyzing'}
                  onClick={() => closeCaptureResultSheet()}
                  className="w-9 h-9 rounded-full bg-[#f4f5f4] flex items-center justify-center cursor-pointer disabled:opacity-40 shrink-0"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4 text-[#626961]" />
                </button>
                <h3 className="text-[16px] font-bold text-[#202320] absolute left-1/2 -translate-x-1/2 pointer-events-none whitespace-nowrap">
                  {resultStage === 'done'
                    ? '도감 등록 완료'
                    : resultStage === 'analyzing'
                    ? '포착 감정 중'
                    : '생물 확인'}
                </h3>
                {resultStage === 'ready' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDirectEditTarget({ x: 50, y: 50 });
                      setIsDirectEditSheetOpen(true);
                    }}
                    className="px-2.5 min-h-[36px] rounded-full bg-[#f4f5f4] text-[11px] font-semibold text-[#454a44] flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Crosshair className="w-3.5 h-3.5 shrink-0" />
                    <span>영역 다시 잡기</span>
                  </button>
                ) : (
                  <div className="w-9 shrink-0" />
                )}
              </div>

              {/* 3-Step Collection Stepper */}
              <div className="flex items-center justify-center gap-1.5 sm:gap-2 text-[11px] font-bold mb-4 shrink-0">
                <span className="px-2.5 py-1 rounded-full bg-[#f4f5f4] text-[#626961] whitespace-nowrap">1. 포착</span>
                <span className="text-[#c5cbc3] shrink-0">→</span>
                <span
                  className={`px-2.5 py-1 rounded-full whitespace-nowrap ${
                    resultStage === 'done'
                      ? 'bg-[#f4f5f4] text-[#626961]'
                      : 'bg-[#202320] text-[#c4eb43]'
                  }`}
                >
                  2. 생물 확인
                </span>
                <span className="text-[#c5cbc3] shrink-0">→</span>
                <span
                  className={`px-2.5 py-1 rounded-full whitespace-nowrap ${
                    resultStage === 'done'
                      ? 'bg-[#c4eb43] text-[#141814]'
                      : 'bg-[#f4f5f4] text-[#8c948a]'
                  }`}
                >
                  3. 도감 등록
                </span>
              </div>

              {/* STAGE 1 & 2: Ready or Analyzing */}
              {resultStage !== 'done' && (() => {
                const isNewDiscovery = !existingSpecimens.some(
                  (s) => s.isCollected && !s.isPending && s.koreanName === activeShot.species.name
                );
                const categoryLabel = getSpeciesTaxonomyCategoryLabel(activeShot.species.category);
                return (
                  <div className="flex-1 flex flex-col justify-between space-y-5">
                    {resultStage === 'analyzing' ? (
                      <div className="py-4 flex flex-col items-center text-center space-y-5">
                        <div className="relative w-48 h-48 rounded-[24px] overflow-hidden bg-[#141814] border-2 border-[#c4eb43] shadow-lg">
                          <img
                            src={activeShot.imageUrl}
                            alt={activeShot.species.name || '포착 생물'}
                            className="w-full h-full object-cover opacity-90"
                          />
                          <motion.div
                            aria-hidden="true"
                            initial={{ y: -20 }}
                            animate={{ y: 196 }}
                            transition={{ duration: 1.25, repeat: Infinity, ease: 'easeInOut' }}
                            className="absolute inset-x-0 h-10 bg-gradient-to-b from-transparent via-[#c4eb43]/60 to-transparent pointer-events-none"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <p className="text-[18px] font-bold text-[#202320] tracking-tight">
                            포착 등급 · 한줄평 분석 중
                          </p>
                          <p className="text-[12px] text-[#8c948a]">
                            {activeShot.species.name || '자연 생물'}의 최고의 순간을 담고 있어요
                          </p>
                        </div>

                        <div className="grid grid-cols-4 gap-1.5 w-full max-w-[280px]">
                          {['구도', '시선', '배경', '선명도'].map((axis) => (
                            <div
                              key={axis}
                              className="py-1.5 rounded-xl bg-[#f4f5f4] border border-[#e6e9e5] text-[11px] font-bold text-[#626961]"
                            >
                              {axis}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-4 text-center pt-1">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          {isNewDiscovery ? (
                            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-black text-white text-[11px] font-bold whitespace-nowrap">
                              <span>✦ NEW 첫 발견</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#f4fbdd] border border-[#c4eb43] text-[#4e660c] text-[11px] font-bold whitespace-nowrap">
                              <span>재관찰 · 기록 추가</span>
                            </span>
                          )}
                          {activeShot.confidence > 0 && (
                            <span className="px-2.5 py-1 rounded-full bg-[#f4f5f4] text-[#454a44] text-[11px] font-bold tabular-nums whitespace-nowrap shrink-0">
                              일치도 {activeShot.confidence}%
                            </span>
                          )}
                        </div>

                        <div className="h-44 flex items-center justify-center">
                          <img
                            src={activeShot.imageUrl}
                            alt={activeShot.species.name || '포착 생물'}
                            className="max-h-full max-w-[220px] object-contain rounded-2xl shadow-xs"
                          />
                        </div>

                        <div className="space-y-1">
                          <h2 className="text-[26px] font-bold text-[#202320] tracking-tight">
                            {activeShot.species.name || '자연 생물'}
                          </h2>
                          <p className="text-[13px] text-[#8c948a]">
                            {categoryLabel}
                            {activeShot.species.family ? ` · ${activeShot.species.family}` : ''}
                            {activeShot.species.scientific ? ` · ${activeShot.species.scientific}` : ''}
                          </p>
                        </div>

                        {candidateList.length > 1 && (
                          <div className="text-left space-y-1.5 pt-1">
                            <p className="text-[11px] font-bold text-[#626961] px-0.5">
                              비슷한 생물 후보
                            </p>
                            <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                              {candidateList.map((cand, idx) => {
                                const isCurrent = cand.koreanName === activeShot.species.name;
                                return (
                                  <button
                                    key={`${cand.koreanName}-${idx}`}
                                    type="button"
                                    onClick={() => handleConfirmCandidate(idx)}
                                    className={`px-3 py-1.5 rounded-xl text-[12px] font-bold whitespace-nowrap cursor-pointer border transition-colors ${
                                      isCurrent
                                        ? 'bg-[#202320] text-[#c4eb43] border-[#202320]'
                                        : 'bg-[#f4f5f4] text-[#454a44] border-[#e6e9e5] hover:border-[#202320]'
                                    }`}
                                  >
                                    {cand.koreanName} {cand.percent}%
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div className="space-y-2 pt-1">
                          <p className="text-[13px] text-[#626961]">
                            포착 등급과 AI 한줄평이 함께 저장돼요
                          </p>
                          <button
                            type="button"
                            onClick={() => setIsManualSpeciesPickerOpen(true)}
                            className="text-[12px] text-[#626961] font-semibold underline hover:text-[#202320] cursor-pointer"
                          >
                            다른 생물인가요? 직접 선택
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2 pt-2">
                      {resultStage === 'ready' ? (
                        <>
                          <button
                            type="button"
                            onClick={handleRegisterSpecimenFromResult}
                            className="w-full h-14 rounded-2xl bg-black hover:bg-[#202320] text-white font-bold text-[15px] cursor-pointer"
                          >
                            도감에 등록하기
                          </button>
                          <div className="flex items-center justify-center gap-4 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setCaptureFlow(null);
                                setCustomPhotoUrl(null);
                                setToastMessage('촬영 앨범에 담아두었어요.');
                              }}
                              className="py-2 text-[13px] font-semibold text-[#454a44] hover:text-[#202320] cursor-pointer"
                            >
                              나중에 등록
                            </button>
                            <span className="text-[#d2d7d1]">·</span>
                            <button
                              type="button"
                              onClick={() => {
                                setCaptureFlow(null);
                                setCustomPhotoUrl(null);
                              }}
                              className="py-2 text-[13px] font-semibold text-[#8c948a] hover:text-[#202320] cursor-pointer"
                            >
                              다시 찍기
                            </button>
                          </div>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="w-full h-14 rounded-2xl bg-[#eaede9] text-[#a0a79e] font-bold text-[15px]"
                        >
                          감정 결과를 불러오는 중...
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* STAGE 3: Done (Collectible card showcase, color swatches, XP gain, badge unlock highlight) */}
              {resultStage === 'done' && (() => {
                const sp = registeredSpecimen;
                const name = sp?.koreanName || activeShot.species.name;
                const sci = sp?.scientificName || activeShot.species.scientific;
                const fam = sp?.family || activeShot.species.family || '자연생물과';
                const catLabel = getSpeciesTaxonomyCategoryLabel(sp?.category || activeShot.species.category);
                const latestObs = sp?.observations?.[0];
                const fallbackScore = getArtScore(name, activeShot.confidence);
                const obsScore = latestObs?.photoScore ?? fallbackScore.total;
                const obsGrade =
                  latestObs?.photoGrade || computePhotoGrade(obsScore);
                const reviewText = latestObs?.aiOneLineReview || fallbackScore.feedbackTip;
                const gradeLabelMap: Record<string, string> = {
                  S: 'S등급 명작 포착',
                  A: 'A등급 베스트 컷',
                  B: 'B등급 현장 기록',
                  C: 'C등급 기본 기록',
                  D: '재촬영 추천',
                  F: '재촬영 추천',
                };
                const gradeHeadline = gradeLabelMap[obsGrade] || '현장 포착 완료';
                const paletteColors = (sp?.colorPalette && sp.colorPalette.length > 0
                  ? sp.colorPalette
                  : activeShot.species.colorPalette || ['#4D7C0F', '#EAB308', '#14532D']
                ).slice(0, 3);

                const displayedExp = xpAnimationState.animateToAfter
                  ? xpAnimationState.afterExp
                  : xpAnimationState.beforeExp;
                const levelProg = getLevelProgress(displayedExp);
                const titleInfo = getExplorerTitleInfo(
                  existingSpecimens,
                  { ...(userStats || { freeScans: 10, isProUser, streakDays: 0, exploredHabitats: [], totalScans: 1 }), exp: displayedExp },
                  userAccount
                );
                const remainingXp = Math.max(0, levelProg.requiredXp - levelProg.currentXp);
                const userHandle = userAccount?.isLoggedIn
                  ? `@${(userAccount.email || 'explorer').split('@')[0]}`
                  : '@moa_explorer';
                const shortDistrict = (liveEnv.district || liveEnv.name || '').split(' ').slice(-1)[0] || liveEnv.name;
                const gainedXp = captureResultMeta?.gainedXp ?? 0;
                const wasNew = captureResultMeta?.wasNewDiscovery ?? true;
                const obsCount = captureResultMeta?.obsCount ?? (sp?.observations?.length || 1);

                return (
                  <div className="space-y-4">
                    {/* Discovery Kicker + Title + Grade */}
                    <div className="text-center space-y-1.5">
                      <div className="flex items-center justify-center gap-1.5 flex-wrap">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                            wasNew
                              ? 'bg-[#202320] text-[#c4eb43]'
                              : 'bg-[#f4fbdd] border border-[#c4eb43] text-[#4e660c]'
                          }`}
                        >
                          {wasNew ? '✦ NEW 첫 발견' : `재관찰 · 누적 ${obsCount}회`}
                        </span>
                        {gainedXp > 0 && (
                          <span className="px-2.5 py-1 rounded-full bg-[#f4fbdd] text-[#4e660c] text-[11px] font-extrabold tabular-nums">
                            +{gainedXp} XP
                          </span>
                        )}
                      </div>

                      <h2 className="text-[24px] font-bold text-[#202320] tracking-tight pt-0.5">{name}</h2>
                      <p className="text-[12px] text-[#8c948a]">
                        {catLabel}
                        {fam ? ` · ${fam}` : ''}
                        {sci ? ` · ${sci}` : ''}
                      </p>

                      <div className="flex items-center justify-center gap-2 pt-1">
                        <HexGradeBadge grade={obsGrade} size="md" />
                        <span className="text-[17px] font-extrabold text-[#202320] tabular-nums">{obsScore}점</span>
                        <span className="text-[12px] font-bold text-[#626961]">· {gradeHeadline}</span>
                      </div>
                    </div>

                    {/* Collectible Card Showcase + Share button */}
                    <div className="bg-[#f4f5f4] rounded-[22px] p-4 relative flex justify-center">
                      {showShare && (
                        <button
                          type="button"
                          onClick={handleShareResult}
                          className="absolute top-3 right-3 w-9 h-9 rounded-full bg-white border border-[#e6e9e5] shadow-2xs flex items-center justify-center cursor-pointer"
                          aria-label="포착 카드 공유"
                        >
                          <Share2 className="w-4 h-4 text-[#202320]" />
                        </button>
                      )}

                      <motion.div
                        initial={{ scale: 0.92, y: 12, opacity: 0 }}
                        animate={{ scale: 1, y: 0, opacity: 1 }}
                        transition={{ type: 'spring', damping: 20, stiffness: 280 }}
                        className="w-[176px] rounded-xl bg-[#65b200] p-2.5 text-white shadow-lg flex flex-col items-center"
                      >
                        <div className="w-full flex items-center justify-between px-0.5 mb-1.5">
                          <span className="text-[9px] font-extrabold text-[#111906] tracking-tight">
                            Moalog
                          </span>
                          <div className="flex items-center gap-0.5">
                            {paletteColors.map((hex, cIdx) => (
                              <span
                                key={cIdx}
                                className="w-2 h-2 rounded-full border border-black/15"
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                          </div>
                        </div>

                        <div className="relative w-full rounded-xl bg-gradient-to-b from-[#2f322f] to-[#171917] p-2.5 space-y-2 border border-white/10 overflow-hidden">
                          <motion.div
                            aria-hidden="true"
                            initial={{ x: -160 }}
                            animate={{ x: 220 }}
                            transition={{ duration: 1.4, delay: 0.2, ease: 'easeInOut' }}
                            className="pointer-events-none absolute -top-6 -left-10 w-36 h-48 -rotate-25 bg-gradient-to-r from-transparent via-white/20 to-transparent"
                          />
                          <div className="flex justify-center">
                            <span className="px-2 py-0.5 rounded-full bg-white/10 text-[8px] font-semibold text-white/85">
                              {catLabel} · {sp?.number || 'No.001'}
                            </span>
                          </div>
                          <div className="h-24 flex items-center justify-center overflow-hidden rounded-lg">
                            <img
                              src={activeShot.imageUrl}
                              alt={name}
                              className="max-h-full max-w-full object-contain"
                            />
                          </div>
                          <div className="flex items-end justify-between gap-1 pt-1">
                            <div className="min-w-0 text-left">
                              <p className="text-[11px] font-bold text-white truncate">{name}</p>
                              <p className="text-[7px] text-white/60 italic truncate">{sci}</p>
                              <p className="text-[7px] text-white/60 truncate mt-0.5">
                                {shortDistrict} · {getFormattedNow().date}
                              </p>
                            </div>
                            <HexGradeBadge grade={obsGrade} size="sm" />
                          </div>
                        </div>
                        <span className="text-[8px] font-bold text-[#111906] mt-1.5">{userHandle}</span>
                      </motion.div>
                    </div>

                    {/* Inline Badge Unlock Highlight Banner */}
                    {recentCaptureBadges && recentCaptureBadges.length > 0 && (
                      <motion.button
                        type="button"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.25 }}
                        onClick={() => onInspectCaptureBadges?.()}
                        className="w-full p-3.5 rounded-[18px] bg-[#f4fbdd] hover:bg-[#ebf6c6] border-2 border-[#c4eb43] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-white border border-[#c4eb43] flex items-center justify-center text-xl shrink-0 shadow-2xs">
                            {recentCaptureBadges[0].icon}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[10px] font-extrabold text-[#6d8911] tracking-wide">
                              NEW BADGE{recentCaptureBadges.length > 1 ? ` · ${recentCaptureBadges.length}개 해금` : ' 해금'}
                            </p>
                            <p className="text-[13px] font-bold text-[#202320] truncate">
                              {recentCaptureBadges[0].title}
                            </p>
                          </div>
                        </div>
                        <span className="px-2.5 py-1.5 rounded-xl bg-[#202320] text-[#c4eb43] text-[11px] font-bold shrink-0 whitespace-nowrap">
                          받기 ›
                        </span>
                      </motion.button>
                    )}

                    {/* Explorer Level & Animated XP Progress */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[15px] font-bold text-[#202320] truncate">
                          Lv.{levelProg.level} {titleInfo.activeTitle}
                        </p>
                        {captureResultMeta?.leveledUp && (
                          <span className="px-2 py-0.5 rounded-full bg-[#202320] text-[#c4eb43] text-[10px] font-extrabold shrink-0">
                            LEVEL UP!
                          </span>
                        )}
                      </div>
                      <div className="w-full h-2.5 rounded-full bg-[#eaede9] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#c4eb43] transition-all duration-700 ease-out"
                          style={{ width: `${Math.max(4, levelProg.percentage)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[12px] tabular-nums">
                        <span>
                          <strong className="text-[#202320] font-bold">{levelProg.currentXp}</strong>{' '}
                          <span className="text-[#8c948a]">/ {levelProg.requiredXp} XP</span>
                        </span>
                        <span className="font-bold text-[#202320]">
                          다음 레벨까지 {remainingXp} XP
                        </span>
                      </div>
                    </div>

                    {/* AI One-line Review */}
                    <div className="rounded-[18px] bg-white border border-[#c4eb43] p-3.5 space-y-1">
                      <div className="flex items-center gap-1.5 text-[12px] font-bold text-[#626961]">
                        <Sparkles className="w-3.5 h-3.5 text-[#06b6d4]" />
                        <span>AI 포착 코멘트</span>
                      </div>
                      <p className="text-[13px] text-[#202320] leading-relaxed">{reviewText}</p>
                    </div>

                    {/* Bottom CTA: 도감에서 보기 + 계속 촬영하기 */}
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          closeCaptureResultSheet();
                          if (registeredSpecimen && onSelectSpecimen) {
                            onSelectSpecimen(registeredSpecimen);
                          } else {
                            onNavigateToArchive();
                          }
                        }}
                        className="w-full h-14 rounded-2xl bg-black hover:bg-[#202320] text-white font-bold text-[15px] cursor-pointer"
                      >
                        도감에서 보기
                      </button>
                      <button
                        type="button"
                        onClick={() => closeCaptureResultSheet(true)}
                        className="w-full h-12 rounded-2xl bg-[#f4f5f4] hover:bg-[#eaede9] text-[#202320] font-bold text-[14px] cursor-pointer"
                      >
                        계속 촬영하기
                      </button>
                    </div>
                  </div>
                );
              })()}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================
          MANUAL SPECIES PICKER MODAL (이름 직접 고르기)
          ======================================================== */}
      <AnimatePresence>
        {isManualSpeciesPickerOpen && (
          <div
            className="fixed inset-0 z-[80] bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 select-none"
            onClick={() => setIsManualSpeciesPickerOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white text-[#202320] rounded-t-[28px] sm:rounded-[24px] max-w-lg w-full max-h-[85vh] flex flex-col overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-[#efefef] flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-base font-bold text-[#202320]">직접 종 선택하기</h3>
                  <p className="text-xs text-[#8c948a] mt-0.5">목록에서 고르거나 원하는 생물 이름을 직접 입력할 수 있어요</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsManualSpeciesPickerOpen(false)}
                  className="w-9 h-9 rounded-full bg-[#f4f5f4] flex items-center justify-center cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4 text-[#626961]" />
                </button>
              </div>

              <div className="p-4 space-y-3 flex-1 min-h-0 flex flex-col overflow-hidden bg-[#fbfbfb]">
                <div className="relative shrink-0">
                  <input
                    type="text"
                    value={manualSearchQuery}
                    onChange={(e) => setManualSearchQuery(e.target.value)}
                    placeholder="생물 이름 검색 또는 직접 입력 (예: 민들레, 참새, 배추흰나비)..."
                    className="w-full bg-white border border-[#e6e9e5] rounded-xl pl-9 pr-3 py-2.5 text-xs text-[#202320] placeholder:text-[#8c948a] focus:outline-none focus:border-black"
                  />
                  <Search className="w-4 h-4 text-[#8c948a] absolute left-3 top-1/2 -translate-y-1/2" />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0 pb-0.5">
                  {[
                    { key: 'all', label: '전체' },
                    { key: 'plants', label: '식물' },
                    { key: 'insects', label: '곤충' },
                    { key: 'birds', label: '조류' },
                    { key: 'mammals', label: '포유류' },
                    { key: 'fishes', label: '어류' },
                    { key: 'fungi', label: '균류' },
                  ].map((cat) => (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setManualCategory(cat.key)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap cursor-pointer ${
                        manualCategory === cat.key
                          ? 'bg-black text-white'
                          : 'bg-white border border-[#e6e9e5] text-[#626961]'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>

                <div className="flex-1 min-h-[200px] overflow-y-auto space-y-2 pr-0.5">
                  {manualSearchQuery.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const customName = manualSearchQuery.trim();
                        const baseImg = activeShot?.imageUrl || customPhotoUrl || '';
                        const chosenCat = (manualCategory === 'all' ? 'plants' : manualCategory) as Specimen['category'];
                        const updatedSpecies = createEmptySpeciesData({
                          name: customName,
                          category: chosenCat,
                          confidence: 100,
                        });
                        const shotId = activeShot?.id || `alb-${Date.now()}`;
                        setActiveShot({
                          id: shotId,
                          imageUrl: baseImg,
                          createdAt: activeShot?.createdAt || Date.now(),
                          species: updatedSpecies,
                          isAlbum: Boolean(activeShot?.isAlbum),
                          isLive: Boolean(activeShot?.isLive),
                          zoomScale: 1.0,
                          focusPoint: { x: 50, y: 50 },
                          focusAfMode: 'Auto Multi-AF',
                          confidence: 100,
                        });
                        setStoredAlbum((prev) =>
                          prev.map((a) =>
                            a.id === shotId
                              ? { ...a, speciesName: customName, category: chosenCat, confidence: 100 }
                              : a
                          )
                        );
                        setIsManualSpeciesPickerOpen(false);
                        setManualSearchQuery('');
                        setResultStage('ready');
                        setRegisteredSpecimen(null);
                        setCaptureFlow('result');
                        sounds.playChime();
                      }}
                      className="w-full text-left p-3 rounded-2xl bg-[#f4fbdd] border border-[#c4eb43] hover:border-black flex items-center justify-between cursor-pointer"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="text-[13px] font-bold text-[#202320] truncate">
                          ‘{manualSearchQuery.trim()}’(으)로 직접 이름 정하기
                        </p>
                        <p className="text-[11px] text-[#55614a]">
                          목록에 없다면 입력한 이름으로 바로 도감에 등록해요
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#202320] shrink-0" />
                    </button>
                  )}

                  {SPECIES_ECOLOGY_ENCYCLOPEDIA.filter((item) => {
                    if (manualCategory !== 'all' && item.category !== manualCategory) return false;
                    const q = manualSearchQuery.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      item.koreanName.toLowerCase().includes(q) ||
                      item.scientificName.toLowerCase().includes(q) ||
                      (item.family || '').toLowerCase().includes(q)
                    );
                  }).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        const baseImg = activeShot?.imageUrl || customPhotoUrl || '';
                        const updatedSpecies = createEmptySpeciesData({
                          name: item.koreanName,
                          scientific: item.scientificName,
                          category: item.category as Specimen['category'],
                          family: item.family,
                          genus: item.order || item.family,
                          confidence: 98,
                          wikiSummary: item.keyIdentification,
                          traitChips: item.tags || [],
                        });
                        const shotId = activeShot?.id || `alb-${Date.now()}`;
                        setActiveShot({
                          id: shotId,
                          imageUrl: baseImg,
                          createdAt: activeShot?.createdAt || Date.now(),
                          species: updatedSpecies,
                          isAlbum: Boolean(activeShot?.isAlbum),
                          isLive: Boolean(activeShot?.isLive),
                          zoomScale: 1.0,
                          focusPoint: { x: 50, y: 50 },
                          focusAfMode: 'Auto Multi-AF',
                          confidence: 98,
                        });
                        setStoredAlbum((prev) =>
                          prev.map((a) =>
                            a.id === shotId
                              ? {
                                  ...a,
                                  speciesName: item.koreanName,
                                  scientificName: item.scientificName,
                                  category: item.category as Specimen['category'],
                                  family: item.family,
                                  confidence: 98,
                                }
                              : a
                          )
                        );
                        setIsManualSpeciesPickerOpen(false);
                        setManualSearchQuery('');
                        setResultStage('ready');
                        setRegisteredSpecimen(null);
                        setCaptureFlow('result');
                        sounds.playChime();
                      }}
                      className="w-full text-left p-3 rounded-2xl bg-white border border-[#e6e9e5] hover:border-black flex items-center justify-between cursor-pointer"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="text-[13px] font-bold text-[#202320] truncate">{item.koreanName}</p>
                        <p className="text-[11px] text-[#8c948a] italic truncate">{item.scientificName}</p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#8c948a] shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================
          10-SLOT LIMIT PAYWALL SHEET
          ======================================================== */}
      <AnimatePresence>
        {isFlow16LimitModalOpen && registeredSpecimen && (
          <div
            className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-xs flex items-end justify-center select-none"
            onClick={() => setIsFlow16LimitModalOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 350 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[28px] max-h-[90vh] overflow-y-auto p-5 pb-7 text-[#202320] shadow-2xl max-w-md w-full space-y-4"
            >
              <div className="w-9 h-1 rounded-full bg-[#d2d7d1] mx-auto" />
              <div>
                <h3 className="text-lg font-bold text-[#202320] tabular-nums">
                  도감 {slotSummary.totalFreeSlots}칸이 가득 찼어요
                </h3>
                <p className="text-xs text-[#626961] mt-1 tabular-nums">
                  {registeredSpecimen.koreanName}을(를) {slotSummary.totalFreeSlots + 1}번째 칸에 넣으려면{' '}
                  {!isUnder14 && slotSummary.canEarnMoreInvites
                    ? '친구를 초대해 +1칸을 받거나 이용권이 필요해요'
                    : '이용권이 필요해요'}
                </p>
              </div>

              <div className="space-y-2">
                {[
                  { id: 'yearly' as const, title: '연간 구독', sub: '1년 · 월 2,417원 꼴', price: '29,000원' },
                  { id: 'monthly' as const, title: '월 구독', sub: '언제든 해지 가능', price: '3,300원' },
                  { id: 'lifetime' as const, title: '영구 이용권', sub: '평생 칸 제한 없이 소장', price: '58,000원' },
                ].map((plan) => (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => setFlow16SelectedPlan(plan.id)}
                    className={`w-full p-4 rounded-2xl flex items-center justify-between cursor-pointer ${
                      flow16SelectedPlan === plan.id
                        ? 'border-2 border-black bg-[#fbfbfb]'
                        : 'border border-[#e6e9e5] bg-white'
                    }`}
                  >
                    <div className="text-left">
                      <p className="text-sm font-bold text-[#202320]">{plan.title}</p>
                      <p className="text-[11px] text-[#8c948a]">{plan.sub}</p>
                    </div>
                    <span className="text-base font-bold text-[#202320] tabular-nums">{plan.price}</span>
                  </button>
                ))}
              </div>

              <div className="space-y-2">
                {!isUnder14 && slotSummary.canEarnMoreInvites && onOpenInviteEvent && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsFlow16LimitModalOpen(false);
                      onOpenInviteEvent();
                    }}
                    className="w-full min-h-[50px] py-2.5 px-4 bg-[#f4fbdd] hover:bg-[#eaf6c3] border border-[#c4eb43] text-[#202320] font-bold text-sm rounded-2xl cursor-pointer tabular-nums break-keep"
                  >
                    친구 초대하고 무료 +1칸 받기 ({slotSummary.remainingInvites}명 남음)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsFlow16LimitModalOpen(false);
                    onOpenPaywall();
                  }}
                  className="w-full h-14 bg-black text-white font-bold text-sm rounded-2xl cursor-pointer"
                >
                  칸 제한 풀고 등록하기
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (registeredSpecimen.observations?.[0]) {
                      onCollectSpecimen(registeredSpecimen, registeredSpecimen.observations[0], {
                        suppressAttendanceModal: true,
                      });
                    }
                    setIsFlow16LimitModalOpen(false);
                    setCaptureFlow(null);
                  }}
                  className="w-full py-2 text-[#8c948a] font-semibold text-xs text-center cursor-pointer"
                >
                  나중에 · 최근 촬영에 보관해요
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================
          LIVE PAYWALL SHEET
          ======================================================== */}
      <AnimatePresence>
        {isLivePaywallOpen && (
          <div
            className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-xs flex items-end justify-center select-none"
            onClick={() => setIsLivePaywallOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 32, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[28px] p-6 pb-8 text-[#202320] shadow-2xl max-w-md w-full space-y-5 text-center"
            >
              <div className="w-9 h-1 rounded-full bg-[#d2d7d1] mx-auto" />
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#f4fbdd] border border-[#c4eb43] text-[#6d8911] text-xs font-bold">
                <Lock className="w-3.5 h-3.5" />
                <span>Live 포토</span>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-xl font-bold text-[#202320]">
                  Live 포토는 이용권에서 저장돼요
                </h3>
                <p className="text-[13px] text-[#626961]">
                  날갯짓, 고개 돌리는 순간까지 셔터 앞뒤 1.5초를 함께 남겨요
                </p>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsLivePaywallOpen(false);
                    onOpenPaywall();
                  }}
                  className="w-full h-14 bg-black text-white font-bold text-sm rounded-2xl cursor-pointer"
                >
                  이용권 보기
                </button>
                <button
                  type="button"
                  onClick={() => setIsLivePaywallOpen(false)}
                  className="w-full py-2 text-[#8c948a] font-semibold text-xs cursor-pointer"
                >
                  사진만 찍을게요
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      {/* ========================================================
          B-10e1 REANALYSIS FAILED SHEET (사진 보관 · 다시 분석하기 / 직접 종 고르기)
          ======================================================== */}
      <AnimatePresence>
        {captureFlow === 'reanalysis_failed' && activeShot && (
          <div
            className="fixed inset-0 z-[85] bg-black/50 backdrop-blur-xs flex items-end justify-center select-none"
            onClick={() => setCaptureFlow(null)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 32, stiffness: 340 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-t-[28px] px-5 pt-3 pb-7 text-[#202320] shadow-2xl space-y-5 text-center"
            >
              <div className="w-9 h-1 rounded-full bg-[#d2d7d1] mx-auto" />
              <div className="w-28 h-28 mx-auto rounded-2xl overflow-hidden bg-[#f4f5f4] border border-[#e6e9e5]">
                <img
                  src={activeShot.imageUrl}
                  alt="보관된 촬영 사진"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-[20px] font-bold text-[#202320]">다시 분석하지 못했어요</h3>
                <p className="text-[13px] text-[#626961] leading-relaxed">
                  사진은 안전하게 보관 중이에요. 재시도하거나 직접 종을 골라 주세요.
                </p>
              </div>
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const args = lastReanalysisArgs;
                    runIdentificationPipeline(args?.croppedUrl || activeShot.imageUrl, {
                      fromAlbum: args?.isAlbum ?? activeShot.isAlbum,
                      existingAlbumId: args?.existingAlbumId || activeShot.id,
                      isReanalysis: true,
                      focusCropNote: args?.focusCropNote,
                    });
                  }}
                  className="w-full h-14 rounded-2xl bg-black hover:bg-[#202320] text-white font-bold text-[15px] cursor-pointer"
                >
                  다시 분석하기
                </button>
                <button
                  type="button"
                  onClick={() => setIsManualSpeciesPickerOpen(true)}
                  className="w-full h-13 rounded-2xl bg-[#f4f5f4] hover:bg-[#eaede9] text-[#202320] font-bold text-[14px] cursor-pointer"
                >
                  직접 종 고르기
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReanalysisStatus('idle');
                    setCaptureFlow(null);
                  }}
                  className="w-full py-2 text-[12px] font-semibold text-[#8c948a] cursor-pointer"
                >
                  닫기
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================
          P15 10-SLOT COMPLETION CELEBRATION MODAL (구독 유도 없음 · 확인 1버튼)
          ======================================================== */}
      <AnimatePresence>
        {isTenSlotsCelebrationOpen && (
          <div
            className="fixed inset-0 z-[95] bg-black/55 backdrop-blur-xs flex items-center justify-center p-5 select-none"
            onClick={() => setIsTenSlotsCelebrationOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              transition={{ type: 'spring', damping: 24, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white rounded-[28px] p-6 text-center text-[#202320] shadow-2xl space-y-5"
            >
              <div className="grid grid-cols-5 gap-2 p-3 rounded-2xl bg-[#f4fbdd] border border-[#c4eb43]">
                {Array.from({ length: 10 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="aspect-square rounded-xl bg-white border border-[#c4eb43] flex items-center justify-center text-sm font-extrabold text-[#6d8911] shadow-2xs"
                  >
                    <Check className="w-4 h-4 stroke-[2.75]" />
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <h3 className="text-[21px] font-bold text-[#202320] tracking-tight tabular-nums">
                  무료 도감 {slotSummary.totalFreeSlots}칸 완주!
                </h3>
                <p className="text-[13px] text-[#626961] leading-relaxed tabular-nums">
                  내 도감의 소중한 자연 기록은 언제든 다시 꺼내볼 수 있어요.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIsTenSlotsCelebrationOpen(false)}
                className="w-full h-13 rounded-2xl bg-black hover:bg-[#202320] text-white font-bold text-[15px] cursor-pointer"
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

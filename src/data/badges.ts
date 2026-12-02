import { Badge, Specimen, UserStats, UserAccount } from '../types';
import { getUnder14DesignFlags } from '../utils/levelPolicy';

export interface ExplorerBadgeDefinition {
  id: string;
  title: string;
  icon: string;
  desc: string;
  category: string;
  targetProgress: number;
  progressUnit: string;
  tip: string;
  tier: 'bronze' | 'silver' | 'gold' | 'legend';
  xpReward: number;
  isCommunityOnly?: boolean;
}

export const EXPLORER_BADGES_MASTER: ExplorerBadgeDefinition[] = [
  {
    id: 'badge-01',
    title: '첫 도감 오픈',
    icon: '🌟',
    desc: '첫 야생 생물 등록 달성',
    category: '입문',
    targetProgress: 1,
    progressUnit: '종',
    tip: '주변 꽃이나 새를 찍어 첫 카드를 열어 보세요.',
    tier: 'bronze',
    xpReward: 10,
  },
  {
    id: 'badge-att-7',
    title: '7일 탐험 루틴',
    icon: '📅',
    desc: '누적 7일 출석 기록',
    category: '출석',
    targetProgress: 7,
    progressUnit: '일',
    tip: '하루 쉬어도 누적돼요. 가볍게 일주일만 채워 보세요.',
    tier: 'bronze',
    xpReward: 10,
  },
  {
    id: 'badge-att-14',
    title: '2주 자연 러너',
    icon: '🔥',
    desc: '누적 14일 출석 기록',
    category: '출석',
    targetProgress: 14,
    progressUnit: '일',
    tip: '2주 루틴 완성 시 실버 등급과 +30 XP 보상!',
    tier: 'silver',
    xpReward: 30,
  },
  {
    id: 'badge-att-30',
    title: '한 달 네이처 메이트',
    icon: '🏅',
    desc: '누적 30일 출석 기록',
    category: '출석',
    targetProgress: 30,
    progressUnit: '일',
    tip: '한 달 출석 달성 시 골드 뱃지와 +50 XP 지급!',
    tier: 'gold',
    xpReward: 50,
  },
  {
    id: 'badge-03',
    title: '플랜트 컬렉터',
    icon: '🌿',
    desc: '식물 3종 도감 완성',
    category: '식물',
    targetProgress: 3,
    progressUnit: '종',
    tip: '길가 야생화나 나뭇잎 3가지를 렌즈에 담아 보세요.',
    tier: 'bronze',
    xpReward: 10,
  },
  {
    id: 'badge-04',
    title: '하늘 스카우터',
    icon: '🪶',
    desc: '야생 조류 2종 포착',
    category: '조류',
    targetProgress: 2,
    progressUnit: '종',
    tip: '참새·까치·물새 등 주변의 새를 포착해 보세요.',
    tier: 'bronze',
    xpReward: 10,
  },
  {
    id: 'badge-05',
    title: '마이크로 헌터',
    icon: '🐞',
    desc: '곤충 2종 포착',
    category: '곤충',
    targetProgress: 2,
    progressUnit: '종',
    tip: '꽃 위 나비·벌·무당벌레를 가까이 찍어 보세요.',
    tier: 'bronze',
    xpReward: 10,
  },
  {
    id: 'badge-06',
    title: '도감 개척자',
    icon: '🛡️',
    desc: '야생 생물 5종 수집',
    category: '도감',
    targetProgress: 5,
    progressUnit: '종',
    tip: '서로 다른 5종을 모아 실버 등급을 여세요.',
    tier: 'silver',
    xpReward: 30,
  },
  {
    id: 'badge-07',
    title: '필드 파이어니어',
    icon: '🗺️',
    desc: '새로운 서식지 3곳 탐사',
    category: '탐사',
    targetProgress: 3,
    progressUnit: '곳',
    tip: '공원·하천·숲길 등 서로 다른 3곳을 기록해 보세요.',
    tier: 'silver',
    xpReward: 30,
  },
  {
    id: 'badge-08',
    title: '사계절 기록가',
    icon: '🍂',
    desc: '누적 관찰 12회 달성',
    category: '기록',
    targetProgress: 12,
    progressUnit: '회',
    tip: '같은 생물도 계절·장소별로 다시 찍으면 누적돼요.',
    tier: 'silver',
    xpReward: 30,
  },
  {
    id: 'badge-09',
    title: '올라운드 마스터',
    icon: '🌍',
    desc: '도감 10종 컴플릿',
    category: '도감',
    targetProgress: 10,
    progressUnit: '종',
    tip: '무료 도감 10칸을 꽉 채우면 골드 마스터 달성!',
    tier: 'gold',
    xpReward: 50,
  },
  {
    id: 'badge-10',
    title: '발자국 트래커',
    icon: '🐾',
    desc: '포유류 2종 포착',
    category: '포유류',
    targetProgress: 2,
    progressUnit: '종',
    tip: '다람쥐·청설모 등 반가운 야생 포유류를 찾아보세요.',
    tier: 'bronze',
    xpReward: 10,
  },
  {
    id: 'badge-13',
    title: '워터사이드 에이스',
    icon: '💧',
    desc: '어류·수생 생물 2종 포착',
    category: '수변',
    targetProgress: 2,
    progressUnit: '종',
    tip: '하천·호수 주변의 물고기와 수생 생물을 기록하세요.',
    tier: 'silver',
    xpReward: 30,
  },
  {
    id: 'badge-comm-memo',
    title: '첫 필드 리포터',
    icon: '📝',
    desc: '탐험맵 첫 현장 메모 공유',
    category: '커뮤니티',
    targetProgress: 1,
    progressUnit: '회',
    tip: '탐험맵에 오늘 발견한 생물 소식을 한 줄 남겨보세요.',
    tier: 'bronze',
    xpReward: 10,
    isCommunityOnly: true,
  },
  {
    id: 'badge-comm-heart',
    title: '첫 공감 시그널',
    icon: '❤️',
    desc: '탐험맵 첫 하트 남기기',
    category: '커뮤니티',
    targetProgress: 1,
    progressUnit: '회',
    tip: '이웃 탐험가의 발견 카드에 따뜻한 하트를 눌러보세요.',
    tier: 'bronze',
    xpReward: 10,
    isCommunityOnly: true,
  },
  {
    id: 'badge-14',
    title: '레전드 에코마스터',
    icon: '👑',
    desc: '모든 핵심 뱃지 올클리어',
    category: '명예',
    targetProgress: 14,
    progressUnit: '개',
    tip: '전 뱃지 달성 시 최고 명예와 +100 XP 보상!',
    tier: 'legend',
    xpReward: 100,
  },
];

export const TOTAL_POLICY_BADGES_ADULT = EXPLORER_BADGES_MASTER.length;
export const TOTAL_POLICY_BADGES_UNDER14 = EXPLORER_BADGES_MASTER.filter((b) => !b.isCommunityOnly).length;

export interface EvaluatedBadge extends ExplorerBadgeDefinition {
  isUnlocked: boolean;
  currentProgress: number;
  progressPct: number;
  unlockedAt?: string;
}

function getLatestCollectedDate(list: Specimen[]): string | undefined {
  const dates = list
    .flatMap((s) => (s.observations || []).map((o) => o.date || ''))
    .filter((d) => /^\d{4}[.-]\d{1,2}[.-]\d{1,2}/.test(d))
    .map((d) => d.replace(/-/g, '.'))
    .sort((a, b) => b.localeCompare(a));
  return dates[0];
}

export function evaluateExplorerBadges(
  specimens: Specimen[] = [],
  userStats: UserStats,
  userAccount?: UserAccount
): EvaluatedBadge[] {
  const { under14 } = getUnder14DesignFlags(userAccount);
  const safeSpecimens = specimens || [];
  const collectedList = safeSpecimens.filter((s) => s.isCollected && !s.isPending);
  const plantList = collectedList.filter((s) => s.category === 'plants');
  const insectList = collectedList.filter((s) => s.category === 'insects');
  const birdList = collectedList.filter((s) => s.category === 'birds');
  const mammalList = collectedList.filter((s) => s.category === 'mammals');
  const aquaticList = collectedList.filter(
    (s) => s.category === 'fishes' || s.category === 'crustaceans' || s.category === 'mollusks'
  );
  const streakDays = userStats?.streakDays || 0;
  const userUnlockedIds = new Set(userStats?.badges || []);
  const totalObsCount = collectedList.reduce(
    (acc, s) => acc + (s.observations ? s.observations.length : 0),
    0
  );

  let ownMemoCount = 0;
  let likedMemoCount = 0;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const rawMemos = window.localStorage.getItem('ecodex_map_community_memos_v1');
      if (rawMemos) {
        const parsed = JSON.parse(rawMemos) as Array<{ authorId?: string; likedByMe?: boolean }>;
        if (Array.isArray(parsed)) {
          ownMemoCount = parsed.filter((m) => m.authorId === 'me').length;
          likedMemoCount = parsed.filter((m) => Boolean(m.likedByMe)).length;
        }
      }
    }
  } catch {
    // ignore storage read error
  }

  // 14세 미만은 커뮤니티 뱃지 2개(첫 탐험 메모 · 첫 하트)를 숨긴다 (6장)
  const visibleMaster = under14
    ? EXPLORER_BADGES_MASTER.filter((b) => !b.isCommunityOnly)
    : EXPLORER_BADGES_MASTER;

  const nonLegendBadges = visibleMaster.filter((b) => b.id !== 'badge-14');
  const evaluatedNonLegend = nonLegendBadges.map((def) => {
    let rawCurrent = 0;
    let sourceList: Specimen[] = collectedList;
    switch (def.id) {
      case 'badge-01':
        rawCurrent = collectedList.length;
        break;
      case 'badge-att-7':
      case 'badge-att-14':
      case 'badge-att-30':
        rawCurrent = streakDays;
        break;
      case 'badge-03':
        rawCurrent = plantList.length;
        sourceList = plantList;
        break;
      case 'badge-04':
        rawCurrent = birdList.length;
        sourceList = birdList;
        break;
      case 'badge-05':
        rawCurrent = insectList.length;
        sourceList = insectList;
        break;
      case 'badge-06':
        rawCurrent = collectedList.length;
        break;
      case 'badge-07':
        rawCurrent = userStats?.exploredHabitats?.length || 0;
        break;
      case 'badge-08':
        rawCurrent = totalObsCount;
        break;
      case 'badge-09':
        rawCurrent = collectedList.length;
        break;
      case 'badge-10':
        rawCurrent = mammalList.length;
        sourceList = mammalList;
        break;
      case 'badge-13':
        rawCurrent = aquaticList.length;
        sourceList = aquaticList;
        break;
      case 'badge-comm-memo':
        rawCurrent = ownMemoCount;
        break;
      case 'badge-comm-heart':
        rawCurrent = likedMemoCount;
        break;
      default:
        rawCurrent = 0;
    }

    const isUnlocked =
      userUnlockedIds.has(def.id) || (def.targetProgress > 0 && rawCurrent >= def.targetProgress);
    const currentProgress = isUnlocked
      ? def.targetProgress
      : Math.min(def.targetProgress, Math.max(0, rawCurrent));
    const progressPct =
      def.targetProgress > 0 ? Math.min(100, Math.round((currentProgress / def.targetProgress) * 100)) : 0;

    return {
      ...def,
      isUnlocked,
      currentProgress,
      progressPct,
      unlockedAt: isUnlocked ? getLatestCollectedDate(sourceList) : undefined,
    };
  });

  const unlockedOtherCount = evaluatedNonLegend.filter((b) => b.isUnlocked).length;

  return visibleMaster.map((def) => {
    if (def.id !== 'badge-14') {
      return evaluatedNonLegend.find((b) => b.id === def.id)!;
    }
    const legendTarget = nonLegendBadges.length;
    const isUnlocked = userUnlockedIds.has(def.id) || unlockedOtherCount >= legendTarget;
    const currentProgress = isUnlocked ? legendTarget : unlockedOtherCount;
    const progressPct = legendTarget > 0 ? Math.min(100, Math.round((currentProgress / legendTarget) * 100)) : 0;
    return {
      ...def,
      targetProgress: legendTarget,
      isUnlocked,
      currentProgress,
      progressPct,
      unlockedAt: isUnlocked ? getLatestCollectedDate(collectedList) : undefined,
    };
  });
}

// Backward compatibility export for legacy imports
export const INITIAL_BADGES: Badge[] = EXPLORER_BADGES_MASTER.map((b) => ({
  id: b.id,
  title: b.title,
  description: b.desc,
  icon: b.icon,
  category: 'discover',
  isUnlocked: false,
  progress: 0,
  maxProgress: b.targetProgress,
}));

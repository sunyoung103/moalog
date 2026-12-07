import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  ChevronLeft,
  X,
  Camera,
  Clock,
  Sparkles,
  ChevronRight,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Specimen, SpecimenCategory } from '../types';
import { getSpeciesTaxonomyCategoryLabel } from '../utils/speciesNameHelper';
import { computePhotoGrade } from '../utils/artScore';

function getScoreGradeBadge(score?: number) {
  if (typeof score !== 'number') return null;
  const grade = computePhotoGrade(score);
  if (grade === 'S') return { grade, bg: 'bg-gradient-to-br from-[#52b8ff] to-[#2563eb] text-white' };
  if (grade === 'A') return { grade, bg: 'bg-gradient-to-br from-[#f6d365] to-[#d97706] text-white' };
  if (grade === 'B') return { grade, bg: 'bg-[#8c948a] text-white' };
  if (grade === 'C') return { grade, bg: 'bg-stone-600 text-white' };
  if (grade === 'D') return { grade, bg: 'bg-orange-600 text-white' };
  return { grade, bg: 'bg-red-700 text-white' };
}

const RECENT_ARCHIVE_SEARCHES_KEY = 'moalog_archive_recent_searches_v1';

interface ArchiveSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  specimens: Specimen[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectSpecimen: (specimen: Specimen) => void;
}



export const ArchiveSearchModal: React.FC<ArchiveSearchModalProps> = ({
  isOpen,
  onClose,
  specimens,
  searchQuery,
  onSearchChange,
  onSelectSpecimen,
}) => {
  const [localQuery, setLocalQuery] = useState(searchQuery);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_ARCHIVE_SEARCHES_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (isOpen) {
      setLocalQuery(searchQuery);
      try {
        const raw = localStorage.getItem(RECENT_ARCHIVE_SEARCHES_KEY);
        if (raw) setRecentSearches(JSON.parse(raw));
      } catch {}
    }
  }, [isOpen, searchQuery]);

  const saveRecentSearch = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((t) => t !== clean)].slice(0, 8);
      try {
        localStorage.setItem(RECENT_ARCHIVE_SEARCHES_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const removeRecentSearch = (term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((t) => t !== term);
      try {
        localStorage.setItem(RECENT_ARCHIVE_SEARCHES_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const clearAllRecent = () => {
    setRecentSearches([]);
    try {
      localStorage.removeItem(RECENT_ARCHIVE_SEARCHES_KEY);
    } catch {}
  };

  const collectedSpecimens = useMemo(() => {
    return specimens.filter((s) => s.isCollected && !s.isPending);
  }, [specimens]);

  const q = localQuery.trim().toLowerCase();

  const matchingSpecimens = useMemo(() => {
    if (!q) return [];
    return collectedSpecimens.filter((sp) => {
      const combined = `${sp.koreanName || ''} ${sp.scientificName || ''} ${
        sp.englishName || ''
      } ${sp.category || ''} ${getSpeciesTaxonomyCategoryLabel(sp.category)} ${
        sp.locationCoord?.name || ''
      } ${sp.locationCoord?.city || ''} ${sp.locationCoord?.district || ''} ${
        sp.habitatType || ''
      } ${sp.wikiSummary || ''}`.toLowerCase();
      return combined.includes(q);
    });
  }, [collectedSpecimens, q]);

  if (!isOpen) return null;

  const handleApplyTerm = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    saveRecentSearch(clean);
    setLocalQuery(clean);
    onSearchChange(clean);
  };

  const handleSelectResult = (sp: Specimen) => {
    if (localQuery.trim()) {
      saveRecentSearch(localQuery.trim());
      onSearchChange(localQuery.trim());
    }
    onSelectSpecimen(sp);
    onClose();
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#fbfbfb] sm:bg-black/50 sm:backdrop-blur-xs p-0 sm:p-4">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          className="w-full h-full sm:h-auto sm:max-h-[88vh] sm:max-w-lg bg-[#fbfbfb] sm:rounded-[28px] shadow-2xl sm:border sm:border-[#e6e9e5] overflow-hidden flex flex-col"
        >
          {/* Search Header Bar */}
          <div className="px-4 pt-3 pb-3 space-y-2.5 bg-[#fbfbfb] border-b border-[#e6e9e5]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="w-11 h-11 rounded-full bg-white border border-[#e6e9e5] flex items-center justify-center text-[#202320] shrink-0 cursor-pointer shadow-2xs hover:bg-[#f4f5f4]"
                aria-label="뒤로"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (localQuery.trim()) {
                    handleApplyTerm(localQuery);
                  }
                }}
                className="flex-1 relative flex items-center"
              >
                <Search className="w-4 h-4 text-[#8c948a] absolute left-3.5 pointer-events-none" />
                <input
                  type="text"
                  value={localQuery}
                  onChange={(e) => {
                    setLocalQuery(e.target.value);
                    onSearchChange(e.target.value);
                  }}
                  placeholder="생물 이름, 학명, 서식지 검색"
                  className="w-full h-11 pl-10 pr-9 rounded-2xl bg-[#f4f5f4] text-[14px] text-[#202320] placeholder:text-[#8c948a] focus:outline-none focus:ring-2 focus:ring-black/15 transition-all"
                  autoFocus
                />
                {localQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setLocalQuery('');
                      onSearchChange('');
                    }}
                    className="absolute right-1.5 w-9 h-9 rounded-full flex items-center justify-center text-[#8c948a] hover:text-[#202320] hover:bg-[#eaece8] cursor-pointer"
                    aria-label="검색어 지우기"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </form>
            </div>
          </div>

          {/* Search Body */}
          <div className="p-4 overflow-y-auto space-y-5 flex-1 scrollbar-none">
            {!q ? (
              <>
                {/* 1. 최근 검색어 */}
                {recentSearches.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h4 className="text-[13px] font-bold text-[#202320] flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#8c948a]" />
                        <span>최근 검색어</span>
                      </h4>
                      <button
                        type="button"
                        onClick={clearAllRecent}
                        className="text-[11.5px] font-semibold text-[#8c948a] hover:text-[#202320] cursor-pointer"
                      >
                        전체 삭제
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {recentSearches.map((term) => (
                        <div
                          key={term}
                          className="inline-flex items-center gap-1 pl-3 pr-2 py-1.5 rounded-full bg-white border border-[#e6e9e5] text-xs font-medium text-[#202320]"
                        >
                          <button
                            type="button"
                            onClick={() => handleApplyTerm(term)}
                            className="cursor-pointer hover:text-[#6d8911]"
                          >
                            {term}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeRecentSearch(term)}
                            aria-label={`${term} 삭제`}
                            className="text-[#8c948a] hover:text-[#202320] cursor-pointer p-0.5"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 2. 내가 수집·관찰한 생물 전체 목록 */}
                <div className={`space-y-2.5 ${recentSearches.length > 0 ? 'pt-3 border-t border-[#f0f1f0]' : ''}`}>
                  <div className="flex items-center justify-between px-1">
                    <h4 className="text-[13px] font-bold text-[#202320] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#6d8911]" />
                      <span>내가 본 생물 기록</span>
                    </h4>
                    <span className="text-[11.5px] text-[#8c948a] tabular-nums font-semibold">
                      총 {collectedSpecimens.length}종
                    </span>
                  </div>

                  {collectedSpecimens.length === 0 ? (
                    <div className="text-center py-12 space-y-2 bg-white rounded-2xl border border-[#e6e9e5] p-6">
                      <p className="text-[14px] font-bold text-[#202320]">
                        아직 수집된 생물이 없어요
                      </p>
                      <p className="text-xs text-[#8c948a] leading-relaxed">
                        카메라 렌즈로 첫 야생 생물을 포착하면 내 도감 검색 목록에 기록돼요.
                      </p>
                    </div>
                  ) : (
                    <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f0f1f0] overflow-hidden">
                      {collectedSpecimens.map((sp) => {
                        const thumb =
                          sp.originalImage ||
                          sp.stickerImage ||
                          sp.observations?.[0]?.photoUrl ||
                          '';
                        const gradeInfo = getScoreGradeBadge(sp.observations?.[0]?.photoScore);
                        const place =
                          sp.locationCoord?.name ||
                          sp.locationCoord?.city ||
                          sp.habitatType ||
                          '관찰 기록';
                        const obsDate = sp.observations?.[0]?.date || sp.firstDiscoveredDate || '';
                        return (
                          <button
                            key={sp.id}
                            type="button"
                            onClick={() => handleSelectResult(sp)}
                            className="w-full px-3.5 py-3 bg-white hover:bg-[#fafbfa] flex items-center gap-3 text-left cursor-pointer min-h-[64px] transition-colors"
                          >
                            <div className="w-12 aspect-square rounded-xl bg-[#f4f5f4] border border-[#e6e9e5] overflow-hidden shrink-0 flex items-center justify-center">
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
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[15px] font-bold text-[#202320] truncate">
                                  {sp.koreanName}
                                </span>
                                {gradeInfo && (
                                  <span
                                    className={`inline-flex items-center justify-center w-5 h-5 rounded text-[10px] font-extrabold shrink-0 ${gradeInfo.bg}`}
                                  >
                                    {gradeInfo.grade}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[#8c948a] italic truncate mt-0.5">
                                {sp.scientificName}
                              </p>
                              <div className="text-[11px] text-[#8c948a] truncate mt-0.5">
                                {getSpeciesTaxonomyCategoryLabel(sp.category)} · {place} {obsDate ? `· ${obsDate}` : ''}
                              </div>
                            </div>

                            <ChevronRight className="w-4 h-4 text-[#b8beb6] shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            ) : matchingSpecimens.length === 0 ? (
              <div className="text-center py-14 space-y-3">
                <p className="text-[14px] font-medium text-[#626961]">
                  ‘{localQuery}’에 해당하는 수집 기록이 없어요.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setLocalQuery('');
                    onSearchChange('');
                  }}
                  className="h-10 px-4 rounded-xl bg-white border border-[#e6e9e5] text-xs font-bold text-[#202320] hover:bg-[#f4f5f4] cursor-pointer"
                >
                  검색어 지우기
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <h4 className="text-xs font-bold text-[#626961] tabular-nums">
                    수집 생물 {matchingSpecimens.length}종
                  </h4>
                  <span className="text-[11px] text-[#8c948a]">도감에서 바로 보기</span>
                </div>

                <div className="bg-white rounded-2xl border border-[#e6e9e5] divide-y divide-[#f0f1f0] overflow-hidden">
                  {matchingSpecimens.map((sp) => {
                    const thumb =
                      sp.originalImage ||
                      sp.stickerImage ||
                      sp.observations?.[0]?.photoUrl ||
                      '';
                    const gradeInfo = getScoreGradeBadge(sp.observations?.[0]?.photoScore);
                    const place =
                      sp.locationCoord?.name ||
                      sp.locationCoord?.city ||
                      sp.habitatType ||
                      '관찰 기록';
                    return (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => handleSelectResult(sp)}
                        className="w-full px-3.5 py-3 bg-white hover:bg-[#fafbfa] flex items-center gap-3 text-left cursor-pointer min-h-[64px] transition-colors"
                      >
                        <div className="w-12 aspect-square rounded-xl bg-[#f4f5f4] border border-[#e6e9e5] overflow-hidden shrink-0 flex items-center justify-center">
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
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[15px] font-bold text-[#202320] truncate">
                              {sp.koreanName}
                            </span>
                            {gradeInfo && (
                              <span
                                className={`inline-flex items-center justify-center w-5 h-5 rounded text-[10px] font-extrabold shrink-0 ${gradeInfo.bg}`}
                              >
                                {gradeInfo.grade}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#8c948a] italic truncate mt-0.5">
                            {sp.scientificName}
                          </p>
                          <div className="text-[11px] text-[#8c948a] truncate mt-0.5">
                            {getSpeciesTaxonomyCategoryLabel(sp.category)} · {place}
                          </div>
                        </div>

                        <ChevronRight className="w-4 h-4 text-[#b8beb6] shrink-0" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

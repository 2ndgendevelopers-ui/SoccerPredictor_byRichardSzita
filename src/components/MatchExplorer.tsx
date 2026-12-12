import React, { useState, useMemo, useEffect, useRef, lazy, Suspense } from 'react';
import { Search, SlidersHorizontal, ChevronLeft, ChevronRight, Star, X } from 'lucide-react';
import type { Match, PosterFixture, SlipLeg, StarredPickInput, Team } from '../types/predictor';
import { formatLeagueDisplayName } from '../utils/teamMedia';
import { LeagueEmblem } from './SportsVisuals';
import { EventMatchCard } from './EventMatchCard';
import { PreMatchPosterHero, resolveMatchFromPosterFixture } from './PreMatchPosterHero';
import { MatchCardsSkeleton } from './SkeletonLoaders';
import { getForwardDateWindow, getTodayIsoDate } from '../utils/trackerEngine';
import { computeMatchMarkets } from '../utils/predictionEngine';

const MatchMarketsModal = lazy(() =>
  import('./MatchMarketsModal').then(m => ({ default: m.MatchMarketsModal }))
);

interface MatchExplorerProps {
  matches: Match[];
  allMatches?: Match[];
  teams?: Team[];
  leagues: { name: string; matchesCount: number }[];
  posterFixtures?: PosterFixture[];
  slipLegs: SlipLeg[];
  onToggleLeg: (leg: SlipLeg) => void;
  isSyncing?: boolean;
  starredPickIds?: Set<string>;
  starredCount?: number;
  onToggleStarPick?: (input: StarredPickInput) => void;
  onOpenStarredTracker?: () => void;
  searchTriggerNonce?: number;
  targetOddsFilter?: { odds: number; nonce: number } | null;
  onClearTargetOddsFilter?: () => void;
}

function getClosestOddsDiff(m: Match, targetOdds: number): number {
  const mkts = computeMatchMarkets(m);
  const candidateOdds = [
    m.odds?.home,
    m.odds?.draw,
    m.odds?.away,
    ...Object.values(mkts.odds),
  ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 1);
  if (candidateOdds.length === 0) return Number.POSITIVE_INFINITY;
  let best = Number.POSITIVE_INFINITY;
  for (const o of candidateOdds) {
    const diff = Math.abs(o - targetOdds);
    if (diff < best) best = diff;
  }
  return best;
}

function formatDayPill(isoDate: string): { dayName: string; dayNum: string } {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3) return { dayName: 'Day', dayNum: isoDate.slice(-2) };
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    dayName: dayNames[d.getUTCDay()] || 'Day',
    dayNum: String(parts[2]).padStart(2, '0'),
  };
}

export const MatchExplorer: React.FC<MatchExplorerProps> = ({
  matches,
  allMatches = [],
  teams = [],
  leagues,
  posterFixtures,
  slipLegs,
  onToggleLeg,
  isSyncing = false,
  starredPickIds,
  starredCount = 0,
  onToggleStarPick,
  onOpenStarredTracker,
  searchTriggerNonce = 0,
  targetOddsFilter = null,
  onClearTargetOddsFilter,
}) => {
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [selectedDate, setSelectedDate] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | 'UPCOMING' | 'VALUE'>('ALL');
  const [showFilters, setShowFilters] = useState<boolean>(true);
  const [visibleCount, setVisibleCount] = useState<number>(24);
  const [spotlightId, setSpotlightId] = useState<string | null>(null);
  const [expandedMatch, setExpandedMatch] = useState<Match | null>(null);

  const predictionsSectionRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchTriggerNonce > 0) {
      predictionsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => searchInputRef.current?.focus(), 200);
    }
  }, [searchTriggerNonce]);

  useEffect(() => {
    if (targetOddsFilter?.nonce) {
      setSelectedLeague('ALL');
      setSelectedDate('ALL');
      setOutcomeFilter('UPCOMING');
      setTimeout(() => {
        predictionsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    }
  }, [targetOddsFilter?.nonce]);

  const upcomingCount = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').length,
    [matches]
  );

  const todayKey = getTodayIsoDate();
  const availableDates = useMemo(() => getForwardDateWindow(7), [todayKey]);

  const filteredMatches = useMemo(() => {
    const base = matches.filter(m => {
      if (selectedLeague !== 'ALL' && m.league !== selectedLeague) return false;
      if (selectedDate !== 'ALL' && m.date !== selectedDate) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchText = `${m.homeTeam} ${m.awayTeam} ${m.league}`.toLowerCase();
        if (!matchText.includes(q)) return false;
      }

      if (outcomeFilter === 'UPCOMING' || targetOddsFilter) {
        if (m.status !== 'UPCOMING') return false;
      }

      if (outcomeFilter === 'VALUE') {
        const homeEV = (m.probabilities.homeWin / 100) * m.odds.home - 1;
        const awayEV = (m.probabilities.awayWin / 100) * m.odds.away - 1;
        const drawEV = (m.probabilities.draw / 100) * m.odds.draw - 1;
        if (homeEV <= 0.08 && awayEV <= 0.08 && drawEV <= 0.08) return false;
      }

      return true;
    });

    const sortedBase = [...base].sort((a, b) => {
      const probA = Math.max(a.probabilities?.homeWin ?? 0, a.probabilities?.draw ?? 0, a.probabilities?.awayWin ?? 0);
      const probB = Math.max(b.probabilities?.homeWin ?? 0, b.probabilities?.draw ?? 0, b.probabilities?.awayWin ?? 0);
      if (probB !== probA) return probB - probA;
      return (a.date || '').localeCompare(b.date || '');
    });

    if (!targetOddsFilter) return sortedBase;

    const scored = sortedBase
      .map(m => ({ match: m, diff: getClosestOddsDiff(m, targetOddsFilter.odds) }))
      .sort((a, b) => a.diff - b.diff);
    const closeOnes = scored.filter(item => item.diff <= 0.35).map(item => item.match);
    return closeOnes.length > 0 ? closeOnes : scored.slice(0, 12).map(item => item.match);
  }, [matches, selectedLeague, selectedDate, searchQuery, outcomeFilter, targetOddsFilter]);

  useEffect(() => {
    if (!spotlightId && filteredMatches.length > 0) {
      setSpotlightId(filteredMatches[0].id);
    }
  }, [filteredMatches, spotlightId]);

  const spotlightIndex = useMemo(() => {
    const idx = filteredMatches.findIndex(m => m.id === spotlightId);
    return idx >= 0 ? idx : 0;
  }, [filteredMatches, spotlightId]);

  const spotlightMatch = filteredMatches[spotlightIndex] || matches[0] || null;
  const featuredPrimary = spotlightMatch || matches[0] || null;
  const featuredSecondary = useMemo(() => {
    const pool = filteredMatches.length > 1 ? filteredMatches : matches;
    if (!featuredPrimary) return null;
    const idx = pool.findIndex(m => m.id === featuredPrimary.id);
    if (idx >= 0 && pool.length > 1) {
      return pool[(idx + 1) % pool.length];
    }
    return pool.find(m => m.id !== featuredPrimary.id) || null;
  }, [filteredMatches, matches, featuredPrimary]);

  const cycleSpotlight = (delta: number) => {
    const pool = filteredMatches.length > 0 ? filteredMatches : matches;
    if (pool.length <= 1) return;
    const currentIdx = pool.findIndex(m => m.id === featuredPrimary?.id);
    const baseIdx = currentIdx >= 0 ? currentIdx : 0;
    const nextIdx = (baseIdx + delta + pool.length) % pool.length;
    setSpotlightId(pool[nextIdx].id);
  };

  return (
    <div className="space-y-6 animate-flat-reveal">
      {/* League Selector Circle Strip */}
      <section>
        <div className="flex items-center gap-2.5 overflow-x-auto scrollbar-none pb-1 scroll-snap-x">
          <button
            type="button"
            onClick={() => setSelectedLeague('ALL')}
            className={`flat-press scroll-snap-item flex items-center gap-2.5 pl-1.5 pr-4 py-1.5 rounded-full border text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
              selectedLeague === 'ALL'
                ? 'bg-[#111214] text-white border-[#111214] shadow-sm'
                : 'bg-white text-[#7A7F87] border-[#ECEEF2] hover:text-[#111214]'
            }`}
          >
            <span
              className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-[10px] ${
                selectedLeague === 'ALL'
                  ? 'bg-[#D6FA3B] text-[#111214]'
                  : 'bg-[#F6F7F9] text-[#111214]'
              }`}
            >
              ALL
            </span>
            <span>All Football ({matches.length})</span>
          </button>

          {leagues.map(l => {
            const active = selectedLeague === l.name;
            return (
              <button
                key={l.name}
                type="button"
                onClick={() => setSelectedLeague(l.name)}
                title={formatLeagueDisplayName(l.name)}
                className={`flat-press scroll-snap-item p-1.5 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition-all ${
                  active
                    ? 'bg-[#111214] border-[#111214] ring-2 ring-[#D6FA3B] shadow-sm'
                    : 'bg-white border-[#ECEEF2] hover:border-[#D0D5DD]'
                }`}
              >
                <LeagueEmblem league={l.name} size="md" />
              </button>
            );
          })}
        </div>
      </section>

      {/* Featured Row: Trending Dark Spotlight + Football Top Match Cards */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-6 space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="font-sport text-2xl font-extrabold text-[#111214] tracking-tight inline-flex items-center gap-1.5">
              <span>Trending</span>
              <span aria-hidden="true" className="text-xl leading-none">🔥</span>
            </h2>
            <button
              type="button"
              onClick={() => {
                setSelectedLeague('ALL');
                setSelectedDate('ALL');
                setOutcomeFilter('ALL');
                predictionsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="text-xs font-semibold text-[#9CA3AF] hover:text-[#111214] cursor-pointer transition-colors"
            >
              View all
            </button>
          </div>

          <PreMatchPosterHero
            initialFixtures={posterFixtures}
            onOpenFixture={fixture => {
              const pool = allMatches.length > 0 ? allMatches : matches;
              setExpandedMatch(resolveMatchFromPosterFixture(fixture, pool));
            }}
          />
        </div>

        {/* Football Spotlight Cards */}
        <section className="xl:col-span-6 space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="font-sport text-2xl font-extrabold text-[#111214] tracking-tight">
              Football
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => cycleSpotlight(-1)}
                aria-label="Previous featured match"
                className="w-7 h-7 rounded-full bg-white border border-[#ECEEF2] text-[#111214] hover:border-[#111214] flex items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => cycleSpotlight(1)}
                aria-label="Next featured match"
                className="w-7 h-7 rounded-full bg-white border border-[#ECEEF2] text-[#111214] hover:border-[#111214] flex items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-1 gap-3.5">
            {featuredPrimary && (
              <EventMatchCard
                key={`top-primary-${featuredPrimary.id}`}
                match={featuredPrimary}
                variant="featured"
                showExtendedMarkets={true}
                onOpenMatch={setExpandedMatch}
                starredPickIds={starredPickIds}
                onToggleStarPick={onToggleStarPick}
              />
            )}
            {featuredSecondary && (
              <EventMatchCard
                key={`top-secondary-${featuredSecondary.id}`}
                match={featuredSecondary}
                variant="grid"
                showExtendedMarkets={true}
                onOpenMatch={setExpandedMatch}
                starredPickIds={starredPickIds}
                onToggleStarPick={onToggleStarPick}
              />
            )}
          </div>
        </section>
      </div>

      {/* Match Predictions Grid */}
      <section ref={predictionsSectionRef} className="space-y-4 pt-1">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-sport text-2xl font-extrabold text-[#111214]">
              Match Predictions
            </h2>
            {targetOddsFilter && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#111214] text-[#D6FA3B] text-xs font-mono font-bold">
                <span>Target Odds ~@{targetOddsFilter.odds.toFixed(2)}</span>
                {onClearTargetOddsFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearTargetOddsFilter();
                      setOutcomeFilter('ALL');
                    }}
                    aria-label="Clear target odds filter"
                    className="ml-0.5 text-white/80 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 flex-1 sm:max-w-md">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-4 top-3 text-[#7A7F87]" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search team or league..."
                className="w-full pl-11 pr-4 py-2.5 text-xs bg-white border border-[#ECEEF2] rounded-full text-[#111214] placeholder-[#9CA3AF] focus:outline-none focus:border-[#111214] transition-colors"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowFilters(v => !v)}
              title="Toggle filters"
              className={`w-10 h-10 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                showFilters
                  ? 'bg-[#111214] text-[#D6FA3B] border-[#111214]'
                  : 'bg-white text-[#111214] border-[#ECEEF2]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>

        {showFilters && (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white border border-[#ECEEF2] rounded-[24px] p-4 shadow-[0_6px_20px_rgba(17,18,20,0.03)]">
            {/* 7-Day Date Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none p-1 bg-[#F6F7F9] rounded-2xl scroll-snap-x">
              <button
                type="button"
                onClick={() => setSelectedDate('ALL')}
                className={`flat-press scroll-snap-item px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-all ${
                  selectedDate === 'ALL'
                    ? 'bg-[#111214] text-[#D6FA3B] shadow-xs'
                    : 'bg-transparent text-[#7A7F87] hover:text-[#111214]'
                }`}
              >
                All Days
              </button>
              {availableDates.map(d => {
                const { dayName, dayNum } = formatDayPill(d);
                const active = selectedDate === d;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setSelectedDate(d)}
                    className={`flat-press scroll-snap-item min-w-[50px] py-1.5 px-2.5 rounded-xl flex flex-col items-center justify-center cursor-pointer transition-all ${
                      active
                        ? 'bg-[#111214] text-white shadow-xs font-bold'
                        : 'bg-transparent text-[#7A7F87] hover:text-[#111214]'
                    }`}
                  >
                    <span className={`text-[10px] uppercase font-bold tracking-wider leading-none ${active ? 'text-[#D6FA3B]' : ''}`}>
                      {dayName}
                    </span>
                    <span className="font-mono text-xs font-extrabold mt-1 leading-none tabular-nums">
                      {dayNum}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Prediction Mode Filter Buttons */}
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
              {(
                [
                  { id: 'ALL', label: 'All Fixtures' },
                  { id: 'UPCOMING', label: `Upcoming (${upcomingCount})` },
                  { id: 'VALUE', label: '+EV Value' },
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setOutcomeFilter(tab.id)}
                  className={`flat-press px-3.5 py-2 font-sport text-xs font-bold rounded-full whitespace-nowrap cursor-pointer border ${
                    outcomeFilter === tab.id
                      ? 'bg-[#111214] text-white border-[#111214]'
                      : 'bg-[#F6F7F9] text-[#7A7F87] hover:text-[#111214] border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              ))}

              {onOpenStarredTracker && (
                <button
                  type="button"
                  onClick={onOpenStarredTracker}
                  className={`flat-press px-3.5 py-2 font-sport text-xs font-bold rounded-full whitespace-nowrap cursor-pointer border inline-flex items-center gap-1.5 ${
                    starredCount > 0
                      ? 'bg-[#D6FA3B] text-[#111214] border-[#C5EB2B]'
                      : 'bg-[#F6F7F9] text-[#7A7F87] hover:text-[#111214] border-transparent'
                  }`}
                >
                  <Star className={`w-3.5 h-3.5 ${starredCount > 0 ? 'fill-[#111214] text-[#111214]' : ''}`} />
                  <span className="tabular-nums">Starred ({starredCount})</span>
                </button>
              )}
            </div>
          </div>
        )}

        {isSyncing && matches.length > 0 && (
          <div className="h-1.5 w-full rounded-full overflow-hidden bg-[#EAECEF]">
            <div className="h-full w-full skeleton-shimmer" />
          </div>
        )}

        {matches.length === 0 || (isSyncing && filteredMatches.length === 0) ? (
          <MatchCardsSkeleton count={6} />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredMatches.slice(0, visibleCount).map(m => (
              <EventMatchCard
                key={`${m.id}-${selectedLeague}-${selectedDate}-${outcomeFilter}`}
                match={m}
                variant="grid"
                showExtendedMarkets={true}
                onOpenMatch={setExpandedMatch}
                starredPickIds={starredPickIds}
                onToggleStarPick={onToggleStarPick}
              />
            ))}
          </div>
        )}

        {visibleCount < filteredMatches.length && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setVisibleCount(prev => prev + 24)}
              className="flat-press px-6 py-2.5 text-xs font-bold bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] rounded-full cursor-pointer transition-colors"
            >
              Load More Fixtures ({filteredMatches.length - visibleCount} remaining)
            </button>
          </div>
        )}
      </section>

      {expandedMatch && (
        <Suspense fallback={null}>
          <MatchMarketsModal
            match={expandedMatch}
            allMatches={allMatches.length > 0 ? allMatches : matches}
            teams={teams}
            slipLegs={slipLegs}
            onToggleLeg={onToggleLeg}
            onClose={() => setExpandedMatch(null)}
            starredPickIds={starredPickIds}
            onToggleStarPick={onToggleStarPick}
          />
        </Suspense>
      )}
    </div>
  );
};

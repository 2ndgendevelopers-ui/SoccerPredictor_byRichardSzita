import React, { useState, useMemo, useRef, useEffect, lazy, Suspense } from 'react';
import {
  Search,
  SlidersHorizontal,
  Calendar,
  X,
} from 'lucide-react';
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

interface MobileMatchDashboardProps {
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

export const MobileMatchDashboard: React.FC<MobileMatchDashboardProps> = ({
  matches,
  allMatches = [],
  teams = [],
  leagues,
  posterFixtures,
  slipLegs,
  onToggleLeg,
  isSyncing = false,
  starredPickIds,
  onToggleStarPick,
  searchTriggerNonce = 0,
  targetOddsFilter = null,
  onClearTargetOddsFilter,
}) => {
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [selectedDate, setSelectedDate] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | 'UPCOMING' | 'VALUE'>('ALL');
  const [showFilters, setShowFilters] = useState<boolean>(true);
  const [visibleCount, setVisibleCount] = useState<number>(20);
  const [expandedMatch, setExpandedMatch] = useState<Match | null>(null);

  const liveScoreRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchTriggerNonce > 0) {
      liveScoreRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => searchInputRef.current?.focus(), 200);
    }
  }, [searchTriggerNonce]);

  useEffect(() => {
    if (targetOddsFilter?.nonce) {
      setSelectedLeague('ALL');
      setSelectedDate('ALL');
      setOutcomeFilter('UPCOMING');
      setTimeout(() => {
        liveScoreRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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

  const topPool = filteredMatches.length > 0 ? filteredMatches : matches;
  const featuredPrimary = topPool.length > 0 ? topPool[0] : null;
  const restMatches = useMemo(() => {
    if (!featuredPrimary) return filteredMatches;
    return filteredMatches.filter(m => m.id !== featuredPrimary.id);
  }, [filteredMatches, featuredPrimary]);

  return (
    <div className="space-y-5 pb-4 animate-flat-reveal">
      {/* ==================== TRENDING HERO (EXACT SCREEN 1) ==================== */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="font-sport text-xl font-extrabold text-[#111214] tracking-tight inline-flex items-center gap-1.5">
            <span>Trending</span>
            <span aria-hidden="true" className="text-lg leading-none">🔥</span>
          </h2>
          <button
            type="button"
            onClick={() => liveScoreRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="text-xs font-semibold text-[#9CA3AF] hover:text-[#111214] cursor-pointer"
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
      </section>

      {/* ==================== FOOTBALL CIRCLES + FEATURED MATCH (EXACT SCREEN 1) ==================== */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="font-sport text-xl font-extrabold text-[#111214] tracking-tight">
            Football
          </h2>
          <button
            type="button"
            onClick={() => {
              setSelectedLeague('ALL');
              setSelectedDate('ALL');
              setOutcomeFilter('ALL');
            }}
            className="text-xs font-semibold text-[#9CA3AF] hover:text-[#111214] cursor-pointer"
          >
            View all
          </button>
        </div>

        {/* Circular League Selector Strip (Black Active Circle, White Inactive Circles) */}
        <div className="flex items-center gap-2.5 overflow-x-auto scrollbar-none pb-1 scroll-snap-x">
          <button
            type="button"
            onClick={() => setSelectedLeague('ALL')}
            title="All Football"
            className={`flat-press scroll-snap-item w-11 h-11 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition-all ${
              selectedLeague === 'ALL'
                ? 'bg-[#111214] text-[#D6FA3B] border-[#111214] shadow-sm'
                : 'bg-white text-[#111214] border-[#ECEEF2]'
            }`}
          >
            <span className="text-xs font-extrabold">ALL</span>
          </button>

          {leagues.map(l => {
            const active = selectedLeague === l.name;
            return (
              <button
                key={l.name}
                type="button"
                onClick={() => setSelectedLeague(l.name)}
                title={formatLeagueDisplayName(l.name)}
                className={`flat-press scroll-snap-item w-11 h-11 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition-all ${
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

        {/* Featured Match Card */}
        {featuredPrimary && (
          <EventMatchCard
            key={`mob-featured-${featuredPrimary.id}`}
            match={featuredPrimary}
            variant="featured"
            showExtendedMarkets={true}
            onOpenMatch={setExpandedMatch}
            starredPickIds={starredPickIds}
            onToggleStarPick={onToggleStarPick}
          />
        )}
      </section>

      {/* ==================== SEARCH, DATE PILLS & ALL PREDICTIONS ==================== */}
      <div ref={liveScoreRef} className="space-y-3 pt-1">
        {targetOddsFilter && (
          <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-[#111214] text-[#D6FA3B] text-xs font-mono font-bold">
            <span>Target Odds ~@{targetOddsFilter.odds.toFixed(2)}</span>
            {onClearTargetOddsFilter && (
              <button
                type="button"
                onClick={() => {
                  onClearTargetOddsFilter();
                  setOutcomeFilter('ALL');
                }}
                aria-label="Clear target odds filter"
                className="inline-flex items-center gap-1 text-white/80 hover:text-white cursor-pointer font-sans"
              >
                <span>Clear</span>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-4 top-3 text-[#7A7F87]" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search team or league..."
              className="w-full pl-11 pr-4 py-2.5 text-xs bg-white border border-[#ECEEF2] rounded-full text-[#111214] placeholder-[#9CA3AF] focus:outline-none focus:border-[#111214]"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowFilters(v => !v)}
            aria-label="Toggle prediction filters"
            className={`flat-press w-9 h-9 bg-transparent border-0 flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
              showFilters
                ? 'text-[#111214]'
                : 'text-[#6B7280] hover:text-[#111214]'
            }`}
          >
            <SlidersHorizontal className="w-[18px] h-[18px]" />
          </button>
        </div>

        {showFilters && (
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
            {(
              [
                { id: 'ALL', label: `All (${matches.length})` },
                { id: 'UPCOMING', label: `Upcoming (${upcomingCount})` },
                { id: 'VALUE', label: '+EV Value' },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setOutcomeFilter(tab.id)}
                className={`flat-press px-3.5 py-1.5 font-sport text-xs font-bold rounded-full whitespace-nowrap cursor-pointer border ${
                  outcomeFilter === tab.id
                    ? 'bg-[#111214] text-white border-[#111214]'
                    : 'bg-white text-[#7A7F87] border-[#ECEEF2]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {/* 7-Day Date Scroller */}
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none p-1.5 bg-white rounded-2xl border border-[#ECEEF2] scroll-snap-x">
          <button
            type="button"
            onClick={() => setSelectedDate('ALL')}
            className={`flat-press scroll-snap-item min-w-[46px] py-2 px-2.5 rounded-xl flex flex-col items-center justify-center cursor-pointer shrink-0 transition-all ${
              selectedDate === 'ALL'
                ? 'bg-[#111214] text-[#D6FA3B] font-bold shadow-xs'
                : 'bg-transparent text-[#7A7F87] hover:text-[#111214]'
            }`}
          >
            <Calendar className="w-3.5 h-3.5 mb-0.5" />
            <span className="text-[10px] font-bold">ALL</span>
          </button>

          {availableDates.map(d => {
            const { dayName, dayNum } = formatDayPill(d);
            const active = selectedDate === d;
            return (
              <button
                key={d}
                type="button"
                onClick={() => setSelectedDate(d)}
                className={`flat-press scroll-snap-item min-w-[46px] py-1.5 px-2.5 rounded-xl flex flex-col items-center justify-center cursor-pointer shrink-0 transition-all ${
                  active
                    ? 'bg-[#111214] text-white font-bold shadow-xs'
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

        {/* Match Cards List */}
        {isSyncing && matches.length > 0 && (
          <div className="h-1.5 w-full rounded-full overflow-hidden bg-[#EAECEF]">
            <div className="h-full w-full skeleton-shimmer" />
          </div>
        )}

        {matches.length === 0 || (isSyncing && filteredMatches.length === 0) ? (
          <MatchCardsSkeleton count={4} compact />
        ) : (
          <div className="flex flex-col gap-3.5">
            {restMatches.slice(0, visibleCount).map(m => (
              <EventMatchCard
                key={`mob-${m.id}-${selectedLeague}-${selectedDate}-${outcomeFilter}`}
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

        {visibleCount < restMatches.length && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={() => setVisibleCount(prev => prev + 20)}
              className="flat-press px-6 py-3 text-xs font-bold bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] rounded-full cursor-pointer transition-colors"
            >
              Load More Fixtures ({restMatches.length - visibleCount} remaining)
            </button>
          </div>
        )}
      </div>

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

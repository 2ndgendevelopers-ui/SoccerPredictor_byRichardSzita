import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Search, SlidersHorizontal, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Match, SlipLeg, Team } from '../types/predictor';
import { formatLeagueDisplayName } from '../utils/teamMedia';
import { LeagueEmblem } from './SportsVisuals';
import { EventMatchCard } from './EventMatchCard';
import { MatchMarketsModal } from './MatchMarketsModal';
import { PreMatchPosterHero, resolveMatchFromPosterFixture } from './PreMatchPosterHero';
import { MatchCardsSkeleton } from './SkeletonLoaders';

interface MatchExplorerProps {
  matches: Match[];
  allMatches?: Match[];
  teams?: Team[];
  leagues: { name: string; matchesCount: number }[];
  slipLegs: SlipLeg[];
  onToggleLeg: (leg: SlipLeg) => void;
  isSyncing?: boolean;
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
  slipLegs,
  onToggleLeg,
  isSyncing = false,
}) => {
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [selectedDate, setSelectedDate] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | 'UPCOMING' | 'VALUE'>('ALL');
  const [showFilters, setShowFilters] = useState<boolean>(true);
  const [visibleCount, setVisibleCount] = useState<number>(24);
  const [spotlightId, setSpotlightId] = useState<string | null>(null);
  const [expandedMatch, setExpandedMatch] = useState<Match | null>(null);

  const upcomingCount = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').length,
    [matches]
  );

  // Build 7-day horizontal date scroller for active upcoming matchdays
  const availableDates = useMemo(() => {
    return Array.from(new Set(matches.map(m => m.date).filter(Boolean)))
      .sort()
      .slice(0, 7);
  }, [matches]);

  const filteredMatches = useMemo(() => {
    return matches.filter(m => {
      if (selectedLeague !== 'ALL' && m.league !== selectedLeague) return false;
      if (selectedDate !== 'ALL' && m.date !== selectedDate) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchText = `${m.homeTeam} ${m.awayTeam} ${m.league}`.toLowerCase();
        if (!matchText.includes(q)) return false;
      }

      if (outcomeFilter === 'UPCOMING') {
        return m.status === 'UPCOMING';
      }

      if (outcomeFilter === 'VALUE') {
        const homeEV = (m.probabilities.homeWin / 100) * m.odds.home - 1;
        const awayEV = (m.probabilities.awayWin / 100) * m.odds.away - 1;
        const drawEV = (m.probabilities.draw / 100) * m.odds.draw - 1;
        if (homeEV <= 0.08 && awayEV <= 0.08 && drawEV <= 0.08) return false;
      }

      return true;
    });
  }, [matches, selectedLeague, selectedDate, searchQuery, outcomeFilter]);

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

  const predictionsSectionRef = useRef<HTMLElement | null>(null);

  const cycleSpotlight = (delta: number) => {
    const pool = filteredMatches.length > 0 ? filteredMatches : matches;
    if (pool.length <= 1) return;
    const currentIdx = pool.findIndex(m => m.id === featuredPrimary?.id);
    const baseIdx = currentIdx >= 0 ? currentIdx : 0;
    const nextIdx = (baseIdx + delta + pool.length) % pool.length;
    setSpotlightId(pool[nextIdx].id);
  };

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

  return (
    <div className="space-y-8 animate-flat-reveal">
      {/* Screen 1 Hero Header + Sport/League Pill Strip */}
      <section className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="font-sport text-3xl sm:text-5xl text-white leading-[1.08] tracking-tight">
              <span className="font-light text-[#C8CEC0] block">Choose your</span>
              <span className="font-bold italic">Favorite game</span>
            </h1>
          </div>

          {/* Compact Metric Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="bg-[#151812] border border-[#262B20] rounded-2xl px-4 py-2.5">
              <div className="text-[#8E9587]">Fixtures</div>
              <div className="font-sport text-xl font-bold text-white tabular-nums">
                {matches.length.toLocaleString()}
                <span className="text-[11px] font-mono text-[#AEFF00] ml-1.5">
                  {upcomingCount} next
                </span>
              </div>
            </div>
            <div className="bg-[#151812] border border-[#262B20] rounded-2xl px-4 py-2.5">
              <div className="text-[#8E9587]">Active Leagues</div>
              <div className="font-sport text-xl font-bold text-[#AEFF00] tabular-nums">
                {leagues.length}
                <span className="text-[11px] font-mono text-[#8E9587] ml-1.5">
                  Competitions
                </span>
              </div>
            </div>
            <div className="bg-[#151812] border border-[#262B20] rounded-2xl px-4 py-2.5">
              <div className="text-[#8E9587]">Full Markets</div>
              <div className="font-sport text-xl font-bold text-[#AEFF00]">31 Groups</div>
            </div>
          </div>
        </div>

        {/* League Selector Pills */}
        <div className="flex items-center gap-2.5 overflow-x-auto scrollbar-none pb-1">
          <button
            type="button"
            onClick={() => setSelectedLeague('ALL')}
            className={`flat-press flex items-center gap-2.5 pl-1.5 pr-4 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              selectedLeague === 'ALL'
                ? 'bg-[#1C2117] text-white border-[#AEFF00]'
                : 'bg-[#151812] text-[#8E9587] border-[#262B20] hover:text-white'
            }`}
          >
            <span className="w-7 h-7 rounded-full bg-[#AEFF00] text-[#0A0C08] flex items-center justify-center font-bold text-[10px]">
              ALL
            </span>
            <span>All Leagues ({matches.length})</span>
          </button>

          {leagues.map(l => {
            const active = selectedLeague === l.name;
            return (
              <button
                key={l.name}
                type="button"
                onClick={() => setSelectedLeague(l.name)}
                title={formatLeagueDisplayName(l.name)}
                className={`flat-press p-1.5 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition-all ${
                  active
                    ? 'bg-gradient-to-b from-[#1E2616] to-[#12180E] border-[#AEFF00] shadow-[0_0_14px_rgba(174,255,0,0.25)]'
                    : 'bg-[#151912]/85 backdrop-blur-md border-white/10 hover:border-white/20'
                }`}
              >
                <LeagueEmblem league={l.name} size="lg" />
              </button>
            );
          })}
        </div>
      </section>

      {/* Featured Row: Pre-Match Poster + Top Events Stacked Falling Deck */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7">
          <PreMatchPosterHero
            onOpenFixture={fixture => {
              const pool = allMatches.length > 0 ? allMatches : matches;
              setExpandedMatch(resolveMatchFromPosterFixture(fixture, pool));
            }}
          />
        </div>

        {/* Main Above-the-Fold: Top Events (Stacked Falling Cards) */}
        <section className="xl:col-span-5 space-y-3.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="font-sport text-2xl font-bold text-white tracking-tight">Top Events</h2>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => cycleSpotlight(-1)}
                  aria-label="Previous top event"
                  className="w-8 h-8 rounded-full bg-[#151812] border border-[#262B20] text-[#C8CEC0] hover:text-[#AEFF00] hover:border-[#AEFF00]/50 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => cycleSpotlight(1)}
                  aria-label="Next top event"
                  className="w-8 h-8 rounded-full bg-[#151812] border border-[#262B20] text-[#C8CEC0] hover:text-[#AEFF00] hover:border-[#AEFF00]/50 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedLeague('ALL');
                  setSelectedDate('ALL');
                  setOutcomeFilter('ALL');
                  predictionsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="text-xs font-semibold text-[#C8CEC0] hover:text-[#AEFF00] cursor-pointer transition-colors whitespace-nowrap"
              >
                View All
              </button>
            </div>
          </div>

          <div className="relative isolate flex flex-col">
            {featuredPrimary && (
              <EventMatchCard
                key={`top-primary-${featuredPrimary.id}`}
                match={featuredPrimary}
                variant="featured"
                showBottomDip={Boolean(featuredSecondary)}
                zIndex={20}
                animationDelayMs={0}
                onOpenMatch={setExpandedMatch}
              />
            )}
            {featuredSecondary && (
              <EventMatchCard
                key={`top-secondary-${featuredSecondary.id}`}
                match={featuredSecondary}
                variant="stacked-dark"
                isUnderOverlap={Boolean(featuredPrimary)}
                zIndex={10}
                animationDelayMs={75}
                onOpenMatch={setExpandedMatch}
              />
            )}
          </div>
        </section>
      </div>

      {/* Live Score, Search Pill, 7-Day Date Scroller & Match Cards */}
      <section ref={predictionsSectionRef} className="space-y-5 pt-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <h2 className="font-sport text-2xl font-bold text-white">Match Predictions</h2>

          <div className="flex items-center gap-2.5 flex-1 sm:max-w-md">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-4 top-3 text-[#8E9587]" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search team..."
                className="w-full pl-11 pr-4 py-2.5 text-xs bg-[#151812] border border-[#262B20] rounded-full text-white placeholder-[#6D7466] focus:outline-none focus:border-[#AEFF00] transition-colors"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowFilters(v => !v)}
              title="Toggle filters"
              className={`w-10 h-10 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                showFilters
                  ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00]'
                  : 'bg-[#151812] text-white border-[#262B20]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>

        {showFilters && (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#151812] border border-[#262B20] rounded-3xl p-4">
            {/* 7-Day Date Pills in Smoked Glass Container */}
            <div className="flex items-center gap-2 overflow-x-auto scrollbar-none p-1 bg-[#10140D]/70 rounded-2xl border border-white/5">
              <button
                type="button"
                onClick={() => setSelectedDate('ALL')}
                className={`flat-press px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-all ${
                  selectedDate === 'ALL'
                    ? 'bg-gradient-to-b from-[#1E2616] to-[#12180E] text-white border border-[#AEFF00] shadow-[0_0_14px_rgba(174,255,0,0.25)]'
                    : 'bg-[#151912]/80 backdrop-blur-md text-[#9AA293] hover:text-white border border-white/8 hover:border-white/20'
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
                    className={`flat-press min-w-[50px] py-1.5 px-2.5 rounded-xl flex flex-col items-center justify-center cursor-pointer transition-all ${
                      active
                        ? 'bg-gradient-to-b from-[#1E2616] to-[#12180E] text-white border border-[#AEFF00] shadow-[0_0_14px_rgba(174,255,0,0.25)] font-bold'
                        : 'bg-[#151912]/80 backdrop-blur-md text-[#9AA293] hover:text-white border border-white/8 hover:border-white/20'
                    }`}
                  >
                    <span className="text-[10px] uppercase font-bold tracking-wider leading-none">{dayName}</span>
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
                  className={`flat-press px-3.5 py-2 font-sport text-xs font-extrabold uppercase tracking-wider rounded-full whitespace-nowrap cursor-pointer border ${
                    outcomeFilter === tab.id
                      ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] shadow-[0_0_12px_rgba(174,255,0,0.3)]'
                      : 'bg-[#1D2218] text-[#8E9587] hover:text-white border-[#262B20]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Match Cards Grid (1X2, Double Chance, O/U with % before clicking; click card for all 31 markets) */}
        {isSyncing && matches.length > 0 && (
          <div className="h-1.5 w-full rounded-full overflow-hidden bg-[#151812] border border-[#262B20]">
            <div className="h-full w-full skeleton-shimmer" />
          </div>
        )}

        {matches.length === 0 || (isSyncing && filteredMatches.length === 0) ? (
          <MatchCardsSkeleton count={6} />
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredMatches.slice(0, visibleCount).map((m, idx) => (
            <EventMatchCard
              key={`${m.id}-${selectedLeague}-${selectedDate}-${outcomeFilter}`}
              match={m}
              variant="grid"
              showExtendedMarkets={true}
              animationDelayMs={Math.min(idx * 35, 245)}
              onOpenMatch={setExpandedMatch}
            />
          ))}
        </div>
        )}

        {visibleCount < filteredMatches.length && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setVisibleCount(prev => prev + 24)}
              className="flat-press px-6 py-2.5 text-xs font-bold bg-[#151812] hover:bg-[#AEFF00] hover:text-[#0A0C08] text-white rounded-full border border-[#262B20] cursor-pointer"
            >
              Load More Fixtures ({filteredMatches.length - visibleCount} remaining)
            </button>
          </div>
        )}
      </section>

      <MatchMarketsModal
        match={expandedMatch}
        allMatches={allMatches.length > 0 ? allMatches : matches}
        teams={teams}
        slipLegs={slipLegs}
        onToggleLeg={onToggleLeg}
        onClose={() => setExpandedMatch(null)}
      />
    </div>
  );
};

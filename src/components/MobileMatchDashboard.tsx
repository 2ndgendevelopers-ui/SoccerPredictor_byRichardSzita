import React, { useState, useMemo, useRef } from 'react';
import {
  Search,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Calendar,
} from 'lucide-react';
import type { Match, SlipLeg, Team } from '../types/predictor';
import { formatLeagueDisplayName } from '../utils/teamMedia';
import { LeagueEmblem } from './SportsVisuals';
import { EventMatchCard } from './EventMatchCard';
import { PreMatchPosterHero, resolveMatchFromPosterFixture } from './PreMatchPosterHero';
import { MatchMarketsModal } from './MatchMarketsModal';
import { MatchCardsSkeleton } from './SkeletonLoaders';

interface MobileMatchDashboardProps {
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

export const MobileMatchDashboard: React.FC<MobileMatchDashboardProps> = ({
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
  const [showFilters, setShowFilters] = useState<boolean>(false);
  const [visibleCount, setVisibleCount] = useState<number>(20);
  const [spotlightIdx, setSpotlightIdx] = useState<number>(0);
  const [expandedMatch, setExpandedMatch] = useState<Match | null>(null);

  const liveScoreRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const upcomingCount = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').length,
    [matches]
  );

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

  const topPool = filteredMatches.length > 0 ? filteredMatches : matches;
  const featuredPrimary = topPool.length > 0 ? topPool[spotlightIdx % topPool.length] : null;
  const featuredSecondary = topPool.length > 1 ? topPool[(spotlightIdx + 1) % topPool.length] : null;

  const cycleSpotlight = (delta: number) => {
    if (topPool.length <= 1) return;
    setSpotlightIdx(prev => (prev + delta + topPool.length) % topPool.length);
  };

  return (
    <div className="space-y-7 pb-8 animate-flat-reveal">
      {/* ==================== SLIDE 1: GREETING, HERO HEADLINE & AUTOMATED PRE-MATCH POSTER ==================== */}
      <section className="space-y-4">

        {/* Slide 1 Display Headline */}
        <h1 className="font-sport text-3xl text-white leading-[1.08] tracking-tight pt-1">
          <span className="font-light text-[#C8CEC0] block">Choose your</span>
          <span className="font-bold italic">Favorite game</span>
        </h1>

        {/* Slide 1 Horizontal Sport / League Selector Pills */}
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-1">
          <button
            type="button"
            onClick={() => setSelectedLeague('ALL')}
            className={`flat-press flex items-center gap-2 pl-2 pr-4 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer min-h-[38px] transition-all ${
              selectedLeague === 'ALL'
                ? 'bg-gradient-to-b from-[#1E2616] to-[#12180E] text-white border-[#AEFF00] shadow-[0_0_14px_rgba(174,255,0,0.22)]'
                : 'bg-[#151912]/85 backdrop-blur-md text-[#9AA293] border-white/10 hover:border-white/20'
            }`}
          >
            <span className="w-6 h-6 rounded-full bg-white text-[#0A0C08] flex items-center justify-center text-xs font-bold">
              ⚽
            </span>
            <span>All Football</span>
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

        {/* Automated Pre-Match Poster Engine (same live auto-switching poster as PC version) */}
        <div className="pt-1">
          <PreMatchPosterHero
            onOpenFixture={fixture => {
              const pool = allMatches.length > 0 ? allMatches : matches;
              setExpandedMatch(resolveMatchFromPosterFixture(fixture, pool));
            }}
          />
        </div>
      </section>

      {/* ==================== TOP EVENTS: STACKED FALLING CARDS ==================== */}
      {featuredPrimary && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="font-sport text-2xl font-bold text-white tracking-tight">Top Events</h2>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => cycleSpotlight(-1)}
                  aria-label="Previous top event"
                  className="w-8 h-8 rounded-full bg-[#151812] border border-[#262B20] text-[#C8CEC0] active:text-[#AEFF00] flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => cycleSpotlight(1)}
                  aria-label="Next top event"
                  className="w-8 h-8 rounded-full bg-[#151812] border border-[#262B20] text-[#C8CEC0] active:text-[#AEFF00] flex items-center justify-center cursor-pointer"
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
                  liveScoreRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="text-xs font-semibold text-[#C8CEC0] hover:text-[#AEFF00] cursor-pointer whitespace-nowrap"
              >
                View All
              </button>
            </div>
          </div>

          <div className="relative isolate flex flex-col">
            <EventMatchCard
              key={`mob-top-primary-${featuredPrimary.id}`}
              match={featuredPrimary}
              variant="featured"
              showBottomDip={Boolean(featuredSecondary)}
              zIndex={20}
              animationDelayMs={0}
              onOpenMatch={setExpandedMatch}
            />
            {featuredSecondary && (
              <EventMatchCard
                key={`mob-top-secondary-${featuredSecondary.id}`}
                match={featuredSecondary}
                variant="stacked-dark"
                isUnderOverlap={true}
                zIndex={10}
                animationDelayMs={75}
                onOpenMatch={setExpandedMatch}
              />
            )}
          </div>
        </section>
      )}

      {/* ==================== SLIDE 2: SEARCH, 7-DAY SCROLLER & STACKED MATCH CARDS ==================== */}
        {/* Slide 2 Search Team Bar + Filter Toggle */}
        <div ref={liveScoreRef} className="flex items-center gap-2.5 pt-1">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-4 top-3.5 text-[#8E9587]" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search team"
              className="w-full pl-11 pr-4 py-3 text-xs bg-[#151812] border border-[#262B20] rounded-full text-white placeholder-[#6D7466] focus:outline-none focus:border-[#AEFF00]"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowFilters(v => !v)}
            aria-label="Toggle prediction filters"
            className={`w-11 h-11 rounded-full border flex items-center justify-center shrink-0 cursor-pointer ${
              showFilters
                ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00]'
                : 'bg-[#151812] text-white border-[#262B20]'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>

        {/* Optional Filter Pills */}
        {showFilters && (
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1">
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
                    : 'bg-[#151812] text-[#8E9587] border-[#262B20]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {/* Slide 2 Vertical 7-Day Date Scroller (Smoked-Glass Bar) */}
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none py-1 p-1 bg-[#10140D]/70 rounded-2xl border border-white/5">
          <button
            type="button"
            onClick={() => setSelectedDate('ALL')}
            className={`flat-press min-w-[48px] py-2 px-2.5 rounded-xl flex flex-col items-center justify-center cursor-pointer shrink-0 transition-all ${
              selectedDate === 'ALL'
                ? 'bg-gradient-to-b from-[#1E2616] to-[#12180E] text-white border border-[#AEFF00] shadow-[0_0_14px_rgba(174,255,0,0.25)] font-bold'
                : 'bg-[#151912]/80 backdrop-blur-md text-[#9AA293] hover:text-white border border-white/8'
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
                className={`flat-press min-w-[48px] py-1.5 px-2.5 rounded-xl flex flex-col items-center justify-center cursor-pointer shrink-0 transition-all ${
                  active
                    ? 'bg-gradient-to-b from-[#1E2616] to-[#12180E] text-white border border-[#AEFF00] shadow-[0_0_14px_rgba(174,255,0,0.25)] font-bold'
                    : 'bg-[#151912]/80 backdrop-blur-md text-[#9AA293] hover:text-white border border-white/8'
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

        {/* Slide 2 League Switcher Capsules */}
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-1">
          {leagues.map(l => {
            const active = selectedLeague === l.name;
            return (
              <button
                key={l.name}
                type="button"
                onClick={() => setSelectedLeague(active ? 'ALL' : l.name)}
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

        {/* Slide 2 Match Cards List */}
        {isSyncing && matches.length > 0 && (
          <div className="h-1.5 w-full rounded-full overflow-hidden bg-[#151812] border border-[#262B20]">
            <div className="h-full w-full skeleton-shimmer" />
          </div>
        )}

        {matches.length === 0 || (isSyncing && filteredMatches.length === 0) ? (
          <MatchCardsSkeleton count={4} compact />
        ) : (
        <div className="relative isolate flex flex-col">
          {(() => {
            const visibleSlice = filteredMatches.slice(0, visibleCount);
            return visibleSlice.map((m, idx) => (
              <EventMatchCard
                key={`mob-${m.id}-${selectedLeague}-${selectedDate}-${outcomeFilter}`}
                match={m}
                variant="grid"
                showExtendedMarkets={true}
                showBottomDip={idx < visibleSlice.length - 1}
                isUnderOverlap={idx > 0}
                zIndex={visibleSlice.length - idx + 1}
                animationDelayMs={Math.min(idx * 40, 240)}
                onOpenMatch={setExpandedMatch}
              />
            ));
          })()}
        </div>
        )}

        {visibleCount < filteredMatches.length && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={() => setVisibleCount(prev => prev + 20)}
              className="flat-press px-6 py-3 text-xs font-bold bg-[#151812] hover:bg-[#AEFF00] hover:text-[#0A0C08] text-white rounded-full border border-[#262B20] cursor-pointer"
            >
              Load More Fixtures ({filteredMatches.length - visibleCount} remaining)
            </button>
          </div>
        )}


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

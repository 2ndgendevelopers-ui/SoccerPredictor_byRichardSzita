import React, { useState, useMemo, useEffect } from 'react';
import { Search, SlidersHorizontal, ChevronRight } from 'lucide-react';
import type { Match, SlipLeg, SlipMarket, Team } from '../types/predictor';
import { computeMatchMarkets, buildLegFromMatch } from '../utils/predictionEngine';
import { getTeamShortCode } from '../utils/teamMedia';
import { ClubCrest, LeagueEmblem, LiveDuelShowcase } from './SportsVisuals';
import { MatchMarketsModal } from './MatchMarketsModal';
import { PreMatchPosterHero } from './PreMatchPosterHero';
import { MatchCardsSkeleton } from './SkeletonLoaders';

interface MatchExplorerProps {
  matches: Match[];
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
  teams = [],
  leagues,
  slipLegs,
  onToggleLeg,
  isSyncing = false,
}) => {
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [selectedDate, setSelectedDate] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [outcomeFilter, setOutcomeFilter] = useState<
    'ALL' | 'UPCOMING' | 'CORRECT' | 'VALUE'
  >('ALL');
  const [showFilters, setShowFilters] = useState<boolean>(true);
  const [visibleCount, setVisibleCount] = useState<number>(24);
  const [spotlightId, setSpotlightId] = useState<string | null>(null);
  const [expandedMatch, setExpandedMatch] = useState<Match | null>(null);

  const upcomingCount = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').length,
    [matches]
  );

  // Build 7-day horizontal date scroller matching Screen 2
  const availableDates = useMemo(() => {
    const unique = Array.from(new Set(matches.map(m => m.date).filter(Boolean)));
    const upcomingDates = Array.from(
      new Set(matches.filter(m => m.status === 'UPCOMING').map(m => m.date))
    ).sort();
    const recentFinished = unique
      .filter(d => !upcomingDates.includes(d))
      .sort()
      .reverse()
      .slice(0, 7);

    const combined = [...upcomingDates.slice(0, 5), ...recentFinished]
      .filter((v, i, a) => a.indexOf(v) === i)
      .sort()
      .slice(-7);
    return combined;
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

      if (outcomeFilter !== 'ALL') {
        if (outcomeFilter === 'VALUE') {
          const homeEV = (m.probabilities.homeWin / 100) * m.odds.home - 1;
          const awayEV = (m.probabilities.awayWin / 100) * m.odds.away - 1;
          const drawEV = (m.probabilities.draw / 100) * m.odds.draw - 1;
          if (homeEV <= 0.08 && awayEV <= 0.08 && drawEV <= 0.08) return false;
        } else {
          if (m.realHomeGoals === null || m.realAwayGoals === null) return false;
          const realOutcome =
            m.realHomeGoals > m.realAwayGoals ? 1 : m.realHomeGoals === m.realAwayGoals ? 2 : 3;
          if (outcomeFilter === 'CORRECT' && m.outcomePred !== realOutcome) return false;
        }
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

  // Featured Top Events (Screen 1: Lime card + Charcoal card)
  const featuredPrimary = spotlightMatch || matches[0] || null;
  const featuredSecondary =
    filteredMatches.find(m => m.id !== featuredPrimary?.id) ||
    matches.find(m => m.id !== featuredPrimary?.id) ||
    null;

  const finished = useMemo(
    () => matches.filter(m => m.realHomeGoals !== null && m.realAwayGoals !== null),
    [matches]
  );
  const correctOutcomes = useMemo(() => {
    return finished.filter(m => {
      const real =
        m.realHomeGoals! > m.realAwayGoals! ? 1 : m.realHomeGoals! === m.realAwayGoals! ? 2 : 3;
      return m.outcomePred === real;
    }).length;
  }, [finished]);

  const accuracyPct = finished.length
    ? Math.round((correctOutcomes / finished.length) * 1000) / 10
    : 0;

  const renderTopEventCard = (match: Match | null, isLime: boolean) => {
    if (!match) return null;
    const mkts = computeMatchMarkets(match);
    const activeLeg = slipLegs.find(l => l.matchId === match.id);

    const topQuickRow: { market: SlipMarket; short: string; prob: number }[] = [
      { market: 'HOME_WIN', short: '1', prob: mkts.homeWin },
      { market: 'DRAW', short: 'X', prob: mkts.draw },
      { market: 'AWAY_WIN', short: '2', prob: mkts.awayWin },
      { market: 'DC_1X', short: '1X', prob: mkts.dc1X },
      { market: 'DC_X2', short: 'X2', prob: mkts.dcX2 },
      { market: 'DC_12', short: '12', prob: mkts.dc12 },
    ];

    const ouQuickRow: { market: SlipMarket; short: string; prob: number }[] = [
      { market: 'OVER_05', short: 'O0.5', prob: mkts.over05 },
      { market: 'OVER_15', short: 'O1.5', prob: mkts.over15 },
      { market: 'OVER_25', short: 'O2.5', prob: mkts.over25 },
      { market: 'UNDER_25', short: 'U2.5', prob: mkts.under25 },
      { market: 'UNDER_35', short: 'U3.5', prob: mkts.under35 },
    ];

    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => setExpandedMatch(match)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpandedMatch(match);
          }
        }}
        className={`relative rounded-[28px] p-5 sm:p-6 transition-all cursor-pointer ${
          isLime
            ? 'bg-[#AEFF00] text-[#0A0C08] shadow-[0_12px_40px_rgba(174,255,0,0.14)]'
            : 'bg-[#151812] text-white border border-[#262B20] hover:border-[#AEFF00]/50'
        }`}
      >
        {/* Top Row: League & Status Pill */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <LeagueEmblem league={match.league} size="sm" />
            <span className="font-sport text-base font-bold truncate">{match.league}</span>
          </div>
          <span
            className={`px-3.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${
              isLime
                ? 'bg-[#0A0C08] text-white'
                : 'bg-[#22271D] text-[#C8CEC0] border border-white/10'
            }`}
          >
            {match.status === 'UPCOMING' ? 'Upcoming' : 'Settled'}
          </span>
        </div>

        {/* Center Matchup: Home Crest — Match Info (no correct score) — Away Crest */}
        <div className="grid grid-cols-3 items-center gap-3 my-5">
          <div className="flex flex-col items-center text-center gap-2">
            <ClubCrest name={match.homeTeam} size="xl" variant="home" onLight={isLime} />
            <span className="font-sport text-sm sm:text-base font-bold tracking-tight line-clamp-1">
              {getTeamShortCode(match.homeTeam)}
            </span>
            <span
              className={`text-[11px] truncate max-w-full ${
                isLime ? 'text-[#2C3612]' : 'text-[#8E9587]'
              }`}
            >
              {match.homeTeam}
            </span>
          </div>

          <div className="flex flex-col items-center justify-center text-center gap-1">
            <span
              className={`text-[11px] font-medium ${
                isLime ? 'text-[#2C3612]' : 'text-[#8E9587]'
              }`}
            >
              {match.date}
            </span>
            <span
              className={`font-sport text-lg font-extrabold tracking-wide ${
                isLime ? 'text-[#0A0C08]' : 'text-white'
              }`}
            >
              VS
            </span>
          </div>

          <div className="flex flex-col items-center text-center gap-2">
            <ClubCrest name={match.awayTeam} size="xl" variant="away" onLight={isLime} />
            <span className="font-sport text-sm sm:text-base font-bold tracking-tight line-clamp-1">
              {getTeamShortCode(match.awayTeam)}
            </span>
            <span
              className={`text-[11px] truncate max-w-full ${
                isLime ? 'text-[#2C3612]' : 'text-[#8E9587]'
              }`}
            >
              {match.awayTeam}
            </span>
          </div>
        </div>

        {/* 1X2 & Double Chance Quick-Add Strip */}
        <div className="space-y-1.5 pt-1">
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
            {topQuickRow.map(qm => {
              const selected = activeLeg?.market === qm.market;
              return (
                <button
                  key={qm.market}
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    onToggleLeg(buildLegFromMatch(match, qm.market));
                  }}
                  className={`flat-press py-1.5 px-1.5 rounded-full text-center font-mono text-[11px] font-bold tabular-nums cursor-pointer transition-colors ${
                    isLime
                      ? selected
                        ? 'bg-[#0A0C08] text-[#AEFF00]'
                        : 'bg-black/10 hover:bg-[#0A0C08] hover:text-white text-[#0A0C08]'
                      : selected
                      ? 'bg-[#AEFF00] text-[#0A0C08]'
                      : 'bg-[#22271D] hover:bg-[#AEFF00] hover:text-[#0A0C08] text-white'
                  }`}
                >
                  {qm.short} {qm.prob}%
                </button>
              );
            })}
          </div>

          {/* Over/Under Quick-Add Strip */}
          <div className="grid grid-cols-5 gap-1.5">
            {ouQuickRow.map(qm => {
              const selected = activeLeg?.market === qm.market;
              return (
                <button
                  key={qm.market}
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    onToggleLeg(buildLegFromMatch(match, qm.market));
                  }}
                  className={`flat-press py-1.5 px-1 rounded-full text-center font-mono text-[11px] font-bold tabular-nums cursor-pointer transition-colors ${
                    isLime
                      ? selected
                        ? 'bg-[#0A0C08] text-[#AEFF00]'
                        : 'bg-black/10 hover:bg-[#0A0C08] hover:text-white text-[#0A0C08]'
                      : selected
                      ? 'bg-[#AEFF00] text-[#0A0C08]'
                      : 'bg-[#22271D] hover:bg-[#AEFF00] hover:text-[#0A0C08] text-white'
                  }`}
                >
                  {qm.short} {qm.prob}%
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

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
              <div className="text-[#8E9587]">1X2 Accuracy</div>
              <div className="font-sport text-xl font-bold text-[#AEFF00] tabular-nums">
                {accuracyPct}%
                <span className="text-[11px] font-mono text-[#8E9587] ml-1.5">
                  {correctOutcomes}/{finished.length}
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
                className={`flat-press flex items-center gap-2 pl-1.5 pr-4 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#1C2117] text-white border-[#AEFF00]'
                    : 'bg-[#151812] text-[#8E9587] border-[#262B20] hover:text-white'
                }`}
              >
                <LeagueEmblem league={l.name} size="md" />
                <span>{l.name}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Automated Pre-Match Poster Engine (Football-Data.org + Localized Timezone + Canvas PNG Export) */}
      <PreMatchPosterHero />

      {/* Main Above-the-Fold Split: Top Events + Live Matchday Duel */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between px-1">
            <h2 className="font-sport text-xl font-bold text-white">Top Events</h2>
            <button
              type="button"
              onClick={() => {
                setSelectedLeague('ALL');
                setSelectedDate('ALL');
                setOutcomeFilter('ALL');
              }}
              className="text-xs font-medium text-[#8E9587] hover:text-[#AEFF00] cursor-pointer transition-colors"
            >
              View All
            </button>
          </div>

          <div className="space-y-4 flex-1 flex flex-col justify-between">
            {renderTopEventCard(featuredPrimary, true)}
            {renderTopEventCard(featuredSecondary, false)}
          </div>
        </div>

        <div className="lg:col-span-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between px-1">
            <h2 className="font-sport text-xl font-bold text-white">Live Matchday Duel</h2>
            <span className="text-xs font-mono text-[#AEFF00]">Interactive Spotlight</span>
          </div>

          <LiveDuelShowcase
            match={spotlightMatch}
            variant="desktop"
            onOpenMatch={m => setExpandedMatch(m)}
            onQuickPick={m => {
              const mkts = computeMatchMarkets(m);
              const bestMkt: SlipMarket =
                mkts.over15 >= mkts.dc1X && mkts.over15 >= mkts.dcX2
                  ? 'OVER_15'
                  : mkts.dc1X >= mkts.dcX2
                  ? 'DC_1X'
                  : 'DC_X2';
              onToggleLeg(buildLegFromMatch(m, bestMkt));
            }}
          />
        </div>
      </section>

      {/* Live Score, Search Pill, 7-Day Date Scroller & Match Cards */}
      <section className="space-y-5 pt-2">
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
            {/* 7-Day Date Pills */}
            <div className="flex items-center gap-2 overflow-x-auto scrollbar-none">
              <button
                type="button"
                onClick={() => setSelectedDate('ALL')}
                className={`flat-press px-3.5 py-2.5 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer ${
                  selectedDate === 'ALL'
                    ? 'bg-[#AEFF00] text-[#0A0C08]'
                    : 'bg-[#1D2218] text-[#8E9587] hover:text-white'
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
                    className={`flat-press min-w-[48px] py-2 px-2.5 rounded-full flex flex-col items-center justify-center cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#AEFF00] text-[#0A0C08] font-bold'
                        : 'bg-[#1D2218] text-[#8E9587] hover:text-white'
                    }`}
                  >
                    <span className="text-[10px] leading-none">{dayName}</span>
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
                  { id: 'CORRECT', label: '1X2 Won' },
                  { id: 'VALUE', label: '+EV Value' },
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setOutcomeFilter(tab.id)}
                  className={`flat-press px-3.5 py-2 text-xs font-semibold rounded-full whitespace-nowrap cursor-pointer border ${
                    outcomeFilter === tab.id
                      ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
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
          {filteredMatches.slice(0, visibleCount).map(m => {
            const mkts = computeMatchMarkets(m);
            const activeLeg = slipLegs.find(l => l.matchId === m.id);
            const isSpotlit = spotlightMatch?.id === m.id;
            const bestProb = Math.max(mkts.over05, mkts.over15, mkts.under35, mkts.dc1X, mkts.dcX2);

            return (
              <article
                key={m.id}
                onClick={() => setExpandedMatch(m)}
                className={`flat-hover-lift bg-[#151812] border rounded-[26px] p-5 flex flex-col justify-between gap-3.5 cursor-pointer transition-colors ${
                  activeLeg
                    ? 'border-[#AEFF00]'
                    : isSpotlit
                    ? 'border-white/30 hover:border-[#AEFF00]/60'
                    : 'border-[#262B20] hover:border-[#AEFF00]/60'
                }`}
              >
                {/* Top Metadata (League emblem + League name) */}
                <div className="flex items-center justify-between text-[11px] text-[#8E9587]">
                  <div className="flex items-center gap-1.5 truncate">
                    <LeagueEmblem league={m.league} size="sm" />
                    <span className="font-semibold text-white truncate">{m.league}</span>
                  </div>
                  <span className="text-[10px] font-mono font-medium text-[#6D7466] uppercase tracking-wider">
                    {m.status === 'UPCOMING' ? 'Upcoming' : 'Settled'}
                  </span>
                </div>

                {/* Teams Row (center score block removed per user selection) */}
                <div className="flex items-center justify-between gap-3 py-1">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <ClubCrest name={m.homeTeam} size="md" variant="home" />
                    <div className="min-w-0">
                      <div className="font-sport text-xs font-bold text-white truncate">
                        {getTeamShortCode(m.homeTeam)}
                      </div>
                      <div className="text-[11px] text-[#8E9587] truncate">{m.homeTeam}</div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 min-w-0 flex-1 text-right">
                    <div className="min-w-0">
                      <div className="font-sport text-xs font-bold text-white truncate">
                        {getTeamShortCode(m.awayTeam)}
                      </div>
                      <div className="text-[11px] text-[#8E9587] truncate">{m.awayTeam}</div>
                    </div>
                    <ClubCrest name={m.awayTeam} size="md" variant="away" />
                  </div>
                </div>

                {/* 1X2 Quick Row with % */}
                <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono tabular-nums">
                  {(
                    [
                      { mkt: 'HOME_WIN', label: '1 · Home', prob: mkts.homeWin },
                      { mkt: 'DRAW', label: 'X · Draw', prob: mkts.draw },
                      { mkt: 'AWAY_WIN', label: '2 · Away', prob: mkts.awayWin },
                    ] as const
                  ).map(btn => {
                    const sel = activeLeg?.market === btn.mkt;
                    return (
                      <button
                        key={btn.mkt}
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          onToggleLeg(buildLegFromMatch(m, btn.mkt));
                        }}
                        className={`flat-press py-1.5 px-2 rounded-xl border flex items-center justify-between cursor-pointer ${
                          sel
                            ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                            : 'bg-[#0E110B] text-[#C8CEC0] border-[#262B20] hover:border-[#AEFF00]'
                        }`}
                      >
                        <span className="font-bold">{btn.label}</span>
                        <span className={sel ? 'text-[#0A0C08]' : 'text-[#AEFF00] font-bold'}>
                          {btn.prob}%
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Double Chance Row (1X, X2, 12) with % */}
                <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono tabular-nums">
                  {(
                    [
                      { mkt: 'DC_1X', label: 'DC 1X', prob: mkts.dc1X },
                      { mkt: 'DC_X2', label: 'DC X2', prob: mkts.dcX2 },
                      { mkt: 'DC_12', label: 'DC 12', prob: mkts.dc12 },
                    ] as const
                  ).map(btn => {
                    const sel = activeLeg?.market === btn.mkt;
                    return (
                      <button
                        key={btn.mkt}
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          onToggleLeg(buildLegFromMatch(m, btn.mkt));
                        }}
                        className={`flat-press py-1.5 px-2 rounded-xl border flex items-center justify-between cursor-pointer ${
                          sel
                            ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                            : 'bg-[#0E110B] text-[#C8CEC0] border-[#262B20] hover:border-[#AEFF00]'
                        }`}
                      >
                        <span className="font-bold">{btn.label}</span>
                        <span className={sel ? 'text-[#0A0C08]' : 'text-white font-bold'}>
                          {btn.prob}%
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Bottom Strip (Model vs Market EV + Rest + 31 Markets / 3-Pillar Breakdown cue) */}
                <div className="pt-2 border-t border-[#262B20] flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="flex -space-x-2 shrink-0">
                      <ClubCrest name={m.homeTeam} size="xs" variant="home" />
                      <ClubCrest name={m.awayTeam} size="xs" variant="away" />
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-[#AEFF00] text-[#0A0C08] font-mono text-[11px] font-extrabold tabular-nums shrink-0">
                      {bestProb}%
                    </span>
                    <span className="text-[11px] text-[#8E9587] truncate font-mono tabular-nums">
                      {(() => {
                        const maxEdge = Math.round(
                          Math.max(
                            mkts.homeWin - 100 / Math.max(1.05, m.odds.home || 2.2),
                            mkts.draw - 100 / Math.max(1.05, m.odds.draw || 3.4),
                            mkts.awayWin - 100 / Math.max(1.05, m.odds.away || 3.4)
                          ) * 10
                        ) / 10;
                        if (maxEdge >= 3) return `+${maxEdge}% EV`;
                        if (m.pillarContext?.homeRestDays) {
                          return `${m.pillarContext.homeRestDays}d vs ${m.pillarContext.awayRestDays ?? 7}d`;
                        }
                        return `λ ${m.homeGoalsPred}–${m.awayGoalsPred}`;
                      })()}
                    </span>
                  </div>

                  <span className="font-mono text-[11px] font-semibold text-[#AEFF00] shrink-0 flex items-center gap-0.5">
                    Analyst &amp; 31 Mkts
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </article>
            );
          })}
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
        allMatches={matches}
        teams={teams}
        slipLegs={slipLegs}
        onToggleLeg={onToggleLeg}
        onClose={() => setExpandedMatch(null)}
      />
    </div>
  );
};

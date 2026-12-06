import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Search,
  SlidersHorizontal,
  ChevronLeft,
  Calendar,
} from 'lucide-react';
import type { Match, SlipLeg, SlipMarket, Team } from '../types/predictor';
import { computeMatchMarkets, buildLegFromMatch } from '../utils/predictionEngine';
import { getTeamShortCode, formatLeagueDisplayName } from '../utils/teamMedia';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';
import { PreMatchPosterHero } from './PreMatchPosterHero';
import { MatchMarketsModal } from './MatchMarketsModal';
import { MatchCardsSkeleton } from './SkeletonLoaders';

interface MobileMatchDashboardProps {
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

export const MobileMatchDashboard: React.FC<MobileMatchDashboardProps> = ({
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
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | 'UPCOMING' | 'VALUE'>('ALL');
  const [showFilters, setShowFilters] = useState<boolean>(false);
  const [visibleCount, setVisibleCount] = useState<number>(20);
  const [expandedMatch, setExpandedMatch] = useState<Match | null>(null);

  const liveScoreRef = useRef<HTMLElement | null>(null);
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
            const displayName = formatLeagueDisplayName(l.name);
            return (
              <button
                key={l.name}
                type="button"
                onClick={() => setSelectedLeague(l.name)}
                className={`flat-press flex items-center gap-2 pl-2 pr-4 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer min-h-[38px] transition-all ${
                  active
                    ? 'bg-gradient-to-b from-[#1E2616] to-[#12180E] text-white border-[#AEFF00] shadow-[0_0_14px_rgba(174,255,0,0.22)]'
                    : 'bg-[#151912]/85 backdrop-blur-md text-[#9AA293] border-white/10 hover:border-white/20'
                }`}
              >
                <LeagueEmblem league={l.name} size="md" />
                <span>{displayName}</span>
              </button>
            );
          })}
        </div>

        {/* Automated Pre-Match Poster Engine (same live auto-switching poster as PC version) */}
        <div className="pt-1">
          <PreMatchPosterHero />
        </div>
      </section>

      {/* ==================== SLIDE 2: LIVE SCORE, SEARCH, 7-DAY SCROLLER & CARDS ==================== */}
      <section ref={liveScoreRef} className="space-y-4 pt-1">
        {/* Slide 2 Header Row */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setSelectedDate('ALL');
              setSelectedLeague('ALL');
              setSearchQuery('');
              setOutcomeFilter('ALL');
            }}
            aria-label="Reset matchday filters"
            className="w-10 h-10 rounded-full bg-[#151812] border border-[#262B20] text-white flex items-center justify-center cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <h2 className="font-sport text-lg font-bold text-white tracking-tight">Live Score</h2>
        </div>

        {/* Slide 2 Search Team Bar + Filter Toggle */}
        <div className="flex items-center gap-2.5">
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
            const displayName = formatLeagueDisplayName(l.name);
            return (
              <button
                key={l.name}
                type="button"
                onClick={() => setSelectedLeague(active ? 'ALL' : l.name)}
                className={`flat-press flex items-center gap-2 pl-2 pr-4 py-1.5 rounded-full border text-xs font-bold uppercase tracking-wide whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                  active
                    ? 'bg-gradient-to-b from-[#1E2616] to-[#12180E] text-white border-[#AEFF00] shadow-[0_0_14px_rgba(174,255,0,0.22)]'
                    : 'bg-[#151912]/85 backdrop-blur-md text-[#9AA293] border-white/10 hover:border-white/20 hover:text-white'
                }`}
              >
                <LeagueEmblem league={l.name} size="md" />
                <span>{displayName}</span>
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
        <div className="space-y-3.5">
          {filteredMatches.slice(0, visibleCount).map(m => {
            const mkts = computeMatchMarkets(m);
            const activeLeg = slipLegs.find(l => l.matchId === m.id);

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
              <article
                key={m.id}
                onClick={() => setExpandedMatch(m)}
                className={`bg-[#151812] border rounded-[26px] p-4 space-y-3 cursor-pointer transition-colors ${
                  activeLeg ? 'border-[#AEFF00]' : 'border-[#262B20] active:border-[#AEFF00]'
                }`}
              >
                {/* Top Row: League & Status Pill */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <LeagueEmblem league={m.league} size="sm" />
                    <span className="font-sport text-sm font-bold truncate text-white">
                      {formatLeagueDisplayName(m.league)}
                    </span>
                  </div>
                  <span className="px-3 py-1 rounded-full text-[11px] font-bold shrink-0 bg-[#AEFF00]/12 text-[#AEFF00] border border-[#AEFF00]/30 tabular-nums">
                    Upcoming
                  </span>
                </div>

                {/* Center Matchup: Home Crest — Match Info — Away Crest */}
                <div className="grid grid-cols-3 items-center gap-3 my-3">
                  <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
                    <ClubCrest name={m.homeTeam} size="lg" variant="home" />
                    <span className="font-sport text-xs font-bold tracking-tight line-clamp-1 text-white">
                      {getTeamShortCode(m.homeTeam)}
                    </span>
                    <span className="text-[10px] text-[#8E9587] truncate max-w-full">
                      {m.homeTeam}
                    </span>
                  </div>

                  <div className="flex flex-col items-center justify-center text-center gap-0.5">
                    <span className="text-[10px] font-mono font-medium text-[#8E9587] tabular-nums">
                      {m.date}
                    </span>
                    <span className="font-sport text-lg font-extrabold tracking-wide text-white">
                      VS
                    </span>
                  </div>

                  <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
                    <ClubCrest name={m.awayTeam} size="lg" variant="away" />
                    <span className="font-sport text-xs font-bold tracking-tight line-clamp-1 text-white">
                      {getTeamShortCode(m.awayTeam)}
                    </span>
                    <span className="text-[10px] text-[#8E9587] truncate max-w-full">
                      {m.awayTeam}
                    </span>
                  </div>
                </div>

                {/* 1X2 & Double Chance Quick-Add Strip (Smooth Scroll with Fade Edge - No Clipping) */}
                <div className="space-y-1.5 pt-1">
                  <div className="relative">
                    <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none py-0.5 px-0.5">
                      {topQuickRow.map(qm => {
                        const selected = activeLeg?.market === qm.market;
                        return (
                          <button
                            key={qm.market}
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              onToggleLeg(buildLegFromMatch(m, qm.market));
                            }}
                            className={`flat-press shrink-0 px-2.5 py-1.5 rounded-full text-center font-mono text-[11px] font-bold tabular-nums whitespace-nowrap cursor-pointer transition-colors ${
                              selected
                                ? 'bg-[#AEFF00] text-[#0A0C08]'
                                : 'bg-[#22271D] hover:bg-[#AEFF00] hover:text-[#0A0C08] text-white border border-white/5'
                            }`}
                          >
                            {qm.short} {qm.prob}%
                          </button>
                        );
                      })}
                    </div>
                    <div className="pointer-events-none absolute right-0 inset-y-0 w-6 bg-gradient-to-l from-[#151812] to-transparent" />
                  </div>

                  {/* Over/Under Quick-Add Strip (Smooth Scroll with Fade Edge - No Clipping) */}
                  <div className="relative">
                    <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none py-0.5 px-0.5">
                      {ouQuickRow.map(qm => {
                        const selected = activeLeg?.market === qm.market;
                        return (
                          <button
                            key={qm.market}
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              onToggleLeg(buildLegFromMatch(m, qm.market));
                            }}
                            className={`flat-press shrink-0 px-2.5 py-1.5 rounded-full text-center font-mono text-[11px] font-bold tabular-nums whitespace-nowrap cursor-pointer transition-colors ${
                              selected
                                ? 'bg-[#AEFF00] text-[#0A0C08]'
                                : 'bg-[#22271D] hover:bg-[#AEFF00] hover:text-[#0A0C08] text-white border border-white/5'
                            }`}
                          >
                            {qm.short} {qm.prob}%
                          </button>
                        );
                      })}
                    </div>
                    <div className="pointer-events-none absolute right-0 inset-y-0 w-6 bg-gradient-to-l from-[#151812] to-transparent" />
                  </div>
                </div>
              </article>
            );
          })}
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

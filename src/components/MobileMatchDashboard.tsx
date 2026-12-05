import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Search,
  SlidersHorizontal,
  ChevronRight,
  ChevronLeft,
  Calendar,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from '../services/firebase';
import type { Match, SlipLeg, SlipMarket, Team } from '../types/predictor';
import { computeMatchMarkets, buildLegFromMatch } from '../utils/predictionEngine';
import { getTeamShortCode } from '../utils/teamMedia';
import { ClubCrest, LeagueEmblem, LiveDuelShowcase, MascotIcon } from './SportsVisuals';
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

function getTimeGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good Morning!';
  if (hr < 18) return 'Good Afternoon!';
  return 'Good Evening!';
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

interface TopEventNotchBackdropProps {
  variant: 'tongue-bottom' | 'cradle-top';
  width: number;
  height: number;
}

const NOTCH_DEPTH = 22;

const TopEventNotchBackdrop: React.FC<TopEventNotchBackdropProps> = ({
  variant,
  width,
  height,
}) => {
  const w = Math.max(240, Math.round(width));
  const h = Math.max(160, Math.round(height));
  const r = 28;
  const cx = w / 2;

  if (variant === 'tongue-bottom') {
    const baseY = h - NOTCH_DEPTH;
    const halfSpan = Math.min(64, w * 0.185);
    const sx1 = cx + halfSpan;
    const sx2 = cx - halfSpan;
    const d = [
      `M ${r} 0`,
      `L ${w - r} 0`,
      `A ${r} ${r} 0 0 1 ${w} ${r}`,
      `L ${w} ${baseY - r}`,
      `A ${r} ${r} 0 0 1 ${w - r} ${baseY}`,
      `L ${sx1} ${baseY}`,
      `C ${cx + halfSpan * 0.52} ${baseY}, ${cx + halfSpan * 0.4} ${h}, ${cx} ${h}`,
      `C ${cx - halfSpan * 0.4} ${h}, ${cx - halfSpan * 0.52} ${baseY}, ${sx2} ${baseY}`,
      `L ${r} ${baseY}`,
      `A ${r} ${r} 0 0 1 0 ${baseY - r}`,
      `L 0 ${r}`,
      `A ${r} ${r} 0 0 1 ${r} 0`,
      'Z',
    ].join(' ');

    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="absolute inset-0 w-full h-full pointer-events-none drop-shadow-[0_14px_24px_rgba(0,0,0,0.45)]"
        aria-hidden="true"
      >
        <path d={d} fill="#AEFF00" />
      </svg>
    );
  }

  // Concave cradle-top path matching the lime card's bottom tongue with a uniform ~11px gap
  const halfSpan = Math.min(75, w * 0.215);
  const sx1 = cx - halfSpan;
  const sx2 = cx + halfSpan;
  const s = 0.5;
  const d = [
    `M ${r} ${s}`,
    `L ${sx1} ${s}`,
    `C ${cx - halfSpan * 0.54} ${s}, ${cx - halfSpan * 0.42} ${NOTCH_DEPTH + s}, ${cx} ${NOTCH_DEPTH + s}`,
    `C ${cx + halfSpan * 0.42} ${NOTCH_DEPTH + s}, ${cx + halfSpan * 0.54} ${s}, ${sx2} ${s}`,
    `L ${w - r} ${s}`,
    `A ${r - s} ${r - s} 0 0 1 ${w - s} ${r}`,
    `L ${w - s} ${h - r}`,
    `A ${r - s} ${r - s} 0 0 1 ${w - r} ${h - s}`,
    `L ${r} ${h - s}`,
    `A ${r - s} ${r - s} 0 0 1 ${s} ${h - r}`,
    `L ${s} ${r}`,
    `A ${r - s} ${r - s} 0 0 1 ${r} ${s}`,
    'Z',
  ].join(' ');

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="absolute inset-0 w-full h-full pointer-events-none drop-shadow-[0_14px_24px_rgba(0,0,0,0.45)]"
      aria-hidden="true"
    >
      <path d={d} fill="#161913" stroke="#262B20" strokeWidth={1.25} />
    </svg>
  );
};

interface NotchedTopEventCardProps {
  variant: 'tongue-bottom' | 'cradle-top' | 'plain';
  isLime: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

const NotchedTopEventCard: React.FC<NotchedTopEventCardProps> = ({
  variant,
  isLime,
  onClick,
  children,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [dims, setDims] = useState<{ width: number; height: number }>({
    width: 360,
    height: 230,
  });

  useEffect(() => {
    const el = cardRef.current;
    if (!el || variant === 'plain') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setDims({ width: rect.width, height: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [variant]);

  if (variant === 'plain') {
    return (
      <div
        onClick={onClick}
        className={`relative rounded-[28px] p-5 cursor-pointer transition-transform active:scale-[0.99] shadow-xl ${
          isLime
            ? 'bg-[#AEFF00] text-[#0A0C08]'
            : 'bg-[#161913] text-white border border-[#262B20]'
        }`}
      >
        {children}
      </div>
    );
  }

  return (
    <div
      ref={cardRef}
      onClick={onClick}
      className={`relative cursor-pointer transition-transform active:scale-[0.99] ${
        variant === 'tongue-bottom'
          ? 'px-5 pt-5 pb-[42px] text-[#0A0C08] z-10'
          : 'px-5 pt-5 pb-5 text-white -mt-[11px]'
      }`}
    >
      <TopEventNotchBackdrop variant={variant} width={dims.width} height={dims.height} />
      <div className="relative z-10">{children}</div>
    </div>
  );
};

export const MobileMatchDashboard: React.FC<MobileMatchDashboardProps> = ({
  matches,
  teams = [],
  leagues,
  slipLegs,
  onToggleLeg,
  isSyncing = false,
}) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [selectedDate, setSelectedDate] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | 'UPCOMING' | 'CORRECT' | 'VALUE'>(
    'ALL'
  );
  const [showFilters, setShowFilters] = useState<boolean>(false);
  const [visibleCount, setVisibleCount] = useState<number>(20);
  const [spotlightId, setSpotlightId] = useState<string | null>(null);
  const [expandedMatch, setExpandedMatch] = useState<Match | null>(null);

  const liveScoreRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, u => setCurrentUser(u));
    return () => unsub();
  }, []);

  const upcomingCount = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').length,
    [matches]
  );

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

    return [...upcomingDates.slice(0, 5), ...recentFinished]
      .filter((v, i, a) => a.indexOf(v) === i)
      .sort()
      .slice(-7);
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

  const spotlightMatch =
    filteredMatches.find(m => m.id === spotlightId) || filteredMatches[0] || matches[0] || null;

  const featuredPrimary = spotlightMatch || matches[0] || null;
  const featuredSecondary =
    filteredMatches.find(m => m.id !== featuredPrimary?.id) ||
    matches.find(m => m.id !== featuredPrimary?.id) ||
    null;

  const scrollToSearch = () => {
    liveScoreRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 350);
  };

  // Render Slide 1 Featured Card (Electric Lime or Charcoal)
  const renderSlide1TopEvent = (
    match: Match | null,
    isLime: boolean,
    notchVariant: 'tongue-bottom' | 'cradle-top' | 'plain' = 'plain'
  ) => {
    if (!match) return null;
    const mkts = computeMatchMarkets(match);
    const activeLeg = slipLegs.find(l => l.matchId === match.id);

    const quickChips: { market: SlipMarket; short: string; prob: number }[] = [
      { market: 'HOME_WIN', short: '1', prob: mkts.homeWin },
      { market: 'DRAW', short: 'X', prob: mkts.draw },
      { market: 'AWAY_WIN', short: '2', prob: mkts.awayWin },
      { market: 'DC_1X', short: '1X', prob: mkts.dc1X },
      { market: 'DC_X2', short: 'X2', prob: mkts.dcX2 },
      { market: 'OVER_15', short: 'O1.5', prob: mkts.over15 },
      { market: 'OVER_25', short: 'O2.5', prob: mkts.over25 },
    ];

    const hasRealScore = match.realHomeGoals !== null && match.realAwayGoals !== null;

    return (
      <NotchedTopEventCard
        variant={notchVariant}
        isLime={isLime}
        onClick={() => setExpandedMatch(match)}
      >
        {/* Top Row: League + Status Badge */}
        <div className="flex items-center justify-between gap-2">
          <span
            className={`font-sport text-sm font-bold tracking-tight truncate ${
              isLime ? 'text-[#0A0C08]' : 'text-white'
            }`}
          >
            {match.league}
          </span>
          <span
            className={`px-3 py-1 rounded-full text-[11px] font-bold shrink-0 ${
              isLime
                ? 'bg-[#0A0C08] text-white'
                : 'bg-[#22271D] text-[#C8CEC0] border border-white/10'
            }`}
          >
            {match.status === 'UPCOMING' ? 'Up Coming' : 'Settled'}
          </span>
        </div>

        {/* Center 3-Column Crest Matchup matching Slide 1 */}
        <div
          className={`grid grid-cols-3 items-center gap-2 ${
            notchVariant === 'cradle-top' ? 'pt-6 pb-4' : 'py-4'
          }`}
        >
          <div className="flex flex-col items-center text-center gap-1.5">
            <ClubCrest name={match.homeTeam} size="xl" variant="home" onLight={isLime} />
            <span className="font-sport text-sm font-extrabold tracking-tight line-clamp-1">
              {getTeamShortCode(match.homeTeam)}
            </span>
          </div>

          <div className="flex flex-col items-center justify-center text-center">
            <span
              className={`text-[11px] font-medium ${
                isLime ? 'text-[#2C3612]' : 'text-[#8E9587]'
              }`}
            >
              {match.date}
            </span>
            <span className="font-sport text-2xl sm:text-3xl font-black tracking-tight tabular-nums leading-tight my-0.5">
              {hasRealScore ? `${match.realHomeGoals} : ${match.realAwayGoals}` : 'VS'}
            </span>
          </div>

          <div className="flex flex-col items-center text-center gap-1.5">
            <ClubCrest name={match.awayTeam} size="xl" variant="away" onLight={isLime} />
            <span className="font-sport text-sm font-extrabold tracking-tight line-clamp-1">
              {getTeamShortCode(match.awayTeam)}
            </span>
          </div>
        </div>

        {/* Quick 1X2 / DC / O/U Pills with % */}
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
          {quickChips.map(qc => {
            const sel = activeLeg?.market === qc.market;
            return (
              <button
                key={qc.market}
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  onToggleLeg(buildLegFromMatch(match, qc.market));
                }}
                className={`flat-press px-2.5 py-1.5 rounded-full font-mono text-[10px] font-bold whitespace-nowrap shrink-0 tabular-nums cursor-pointer ${
                  isLime
                    ? sel
                      ? 'bg-[#0A0C08] text-[#AEFF00]'
                      : 'bg-black/10 text-[#0A0C08] hover:bg-[#0A0C08] hover:text-white'
                    : sel
                    ? 'bg-[#AEFF00] text-[#0A0C08]'
                    : 'bg-[#22271D] text-white hover:bg-[#AEFF00] hover:text-[#0A0C08]'
                }`}
              >
                {qc.short} {qc.prob}%
              </button>
            );
          })}
        </div>
      </NotchedTopEventCard>
    );
  };

  return (
    <div className="space-y-7 pb-8 animate-flat-reveal">
      {/* ==================== SLIDE 1: GREETING, HERO HEADLINE & TOP EVENTS ==================== */}
      <section className="space-y-4">
        {/* Slide 1 Top Profile Greeting Row */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {currentUser?.photoURL ? (
              <img
                src={currentUser.photoURL}
                alt={currentUser.displayName || 'User'}
                className="w-11 h-11 rounded-full object-cover border border-[#262B20] shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <MascotIcon size="md" className="rounded-full" />
            )}
            <div className="min-w-0 leading-tight">
              <span className="text-[11px] text-[#8E9587] block">{getTimeGreeting()}</span>
              <span className="font-sport text-sm font-bold text-white truncate block">
                {currentUser?.displayName || 'Matchday Pro'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={scrollToSearch}
            aria-label="Jump to search and live scores"
            className="w-11 h-11 rounded-full bg-[#151812] border border-[#262B20] text-white flex items-center justify-center hover:border-[#AEFF00] cursor-pointer shrink-0"
          >
            <Search className="w-4 h-4 text-[#C8CEC0]" />
          </button>
        </div>

        {/* Slide 1 Display Headline */}
        <h1 className="font-sport text-3xl text-white leading-[1.08] tracking-tight pt-1">
          <span className="font-light text-[#C8CEC0] block">Choose your</span>
          <span className="font-bold italic">Favorite game</span>
        </h1>

        {/* Slide 1 Horizontal Sport / League Selector Pills */}
        <div className="flex items-center gap-2.5 overflow-x-auto scrollbar-none pb-1">
          <button
            type="button"
            onClick={() => setSelectedLeague('ALL')}
            className={`flat-press flex items-center gap-2 pl-1.5 pr-4 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${
              selectedLeague === 'ALL'
                ? 'bg-[#1C2117] text-white border-[#AEFF00]'
                : 'bg-[#151812] text-[#8E9587] border-[#262B20]'
            }`}
          >
            <span className="w-7 h-7 rounded-full bg-white text-[#0A0C08] flex items-center justify-center text-sm">
              ⚽
            </span>
            <span>Football</span>
          </button>

          {leagues.map(l => {
            const active = selectedLeague === l.name;
            return (
              <button
                key={l.name}
                type="button"
                onClick={() => setSelectedLeague(l.name)}
                className={`flat-press flex items-center gap-2 pl-1.5 pr-4 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${
                  active
                    ? 'bg-[#1C2117] text-white border-[#AEFF00]'
                    : 'bg-[#151812] text-[#8E9587] border-[#262B20]'
                }`}
              >
                <LeagueEmblem league={l.name} size="md" />
                <span>{l.name}</span>
              </button>
            );
          })}
        </div>

        {/* Top Events Header + Stacked Lime & Dark Cards */}
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="font-sport text-lg font-bold text-white">Top Events</h2>
            <button
              type="button"
              onClick={() => {
                setSelectedLeague('ALL');
                setSelectedDate('ALL');
                setOutcomeFilter('ALL');
                liveScoreRef.current?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="text-xs font-medium text-[#8E9587] hover:text-[#AEFF00] cursor-pointer"
            >
              View All
            </button>
          </div>

          <div className="flex flex-col">
            {renderSlide1TopEvent(
              featuredPrimary,
              true,
              featuredSecondary ? 'tongue-bottom' : 'plain'
            )}
            {renderSlide1TopEvent(featuredSecondary, false, 'cradle-top')}
          </div>
        </div>
      </section>

      {/* ==================== SLIDE 3: REPOSITIONED SWITCHING ACTION PHOTOGRAPHY ==================== */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="font-sport text-lg font-bold text-white">Live Action Spotlight</h2>
        </div>

        <LiveDuelShowcase
          match={spotlightMatch}
          variant="mobile"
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
                    : 'bg-[#151812] text-[#8E9587] border-[#262B20]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {/* Slide 2 Vertical 7-Day Date Scroller */}
        <div className="flex items-center justify-between gap-2 overflow-x-auto scrollbar-none py-1">
          <button
            type="button"
            onClick={() => setSelectedDate('ALL')}
            className={`flat-press min-w-[46px] py-2.5 px-2.5 rounded-full flex flex-col items-center justify-center cursor-pointer shrink-0 ${
              selectedDate === 'ALL'
                ? 'bg-[#AEFF00] text-[#0A0C08] font-bold'
                : 'bg-[#151812] text-[#8E9587] border border-[#262B20]'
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
                className={`flat-press min-w-[46px] py-2.5 px-2.5 rounded-full flex flex-col items-center justify-center cursor-pointer shrink-0 ${
                  active
                    ? 'bg-[#AEFF00] text-[#0A0C08] font-bold shadow-[0_0_16px_rgba(174,255,0,0.3)]'
                    : 'bg-[#151812] text-[#8E9587] border border-[#262B20]'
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

        {/* Slide 2 League Switcher Capsules */}
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-1">
          {leagues.map(l => {
            const active = selectedLeague === l.name;
            return (
              <button
                key={l.name}
                type="button"
                onClick={() => setSelectedLeague(active ? 'ALL' : l.name)}
                className={`flat-press flex items-center gap-2 pl-1.5 pr-4 py-1.5 rounded-full border text-xs font-bold uppercase tracking-wide whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#1C2117] text-white border-[#AEFF00]'
                    : 'bg-[#151812] text-[#C8CEC0] border-[#262B20]'
                }`}
              >
                <LeagueEmblem league={l.name} size="md" />
                <span>{l.name}</span>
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
            const bestProb = Math.max(mkts.over15, mkts.under35, mkts.dc1X, mkts.dcX2);
            const hasScore = m.realHomeGoals !== null && m.realAwayGoals !== null;

            return (
              <article
                key={m.id}
                onClick={() => setExpandedMatch(m)}
                className={`bg-[#151812] border rounded-[26px] p-4 space-y-3 cursor-pointer transition-colors ${
                  activeLeg ? 'border-[#AEFF00]' : 'border-[#262B20] active:border-[#AEFF00]'
                }`}
              >
                {/* Top Team Codes + Live/Upcoming Pill */}
                <div className="flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1.5 font-sport font-bold text-white">
                    <span>{getTeamShortCode(m.homeTeam)}</span>
                    <span className="text-[#6D7466]">·</span>
                    <span className="text-[#8E9587] font-medium truncate max-w-[140px]">
                      {m.league}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {m.status === 'UPCOMING' ? (
                      <span className="text-[10px] font-mono font-bold text-[#AEFF00]">
                        {m.date}
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono font-bold text-[#8E9587]">
                        FT {m.date}
                      </span>
                    )}
                  </div>
                </div>

                {/* Slide 2 Center Score / Probability Trio */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 flex-1 min-w-0">
                    <ClubCrest name={m.homeTeam} size="md" variant="home" />
                    <div className="min-w-0">
                      <div className="font-sport text-xl font-black text-white tabular-nums leading-none">
                        {hasScore ? m.realHomeGoals : `${mkts.homeWin}%`}
                      </div>
                      <div className="text-[11px] text-[#8E9587] truncate mt-0.5">{m.homeTeam}</div>
                    </div>
                  </div>

                  <div className="flex flex-col items-center justify-center px-2.5 py-1.5 rounded-2xl bg-[#0E110B] border border-[#262B20] shrink-0 text-center">
                    <span className="text-[10px] font-mono font-bold text-[#AEFF00] leading-none">
                      {hasScore ? 'FT' : 'VS'}
                    </span>
                  </div>

                  <div className="flex items-center justify-end gap-2.5 flex-1 min-w-0 text-right">
                    <div className="min-w-0">
                      <div className="font-sport text-xl font-black text-white tabular-nums leading-none">
                        {hasScore ? m.realAwayGoals : `${mkts.awayWin}%`}
                      </div>
                      <div className="text-[11px] text-[#8E9587] truncate mt-0.5">{m.awayTeam}</div>
                    </div>
                    <ClubCrest name={m.awayTeam} size="md" variant="away" />
                  </div>
                </div>

                {/* Dashboard Preview Markets: 1X2, Double Chance & O/U with % */}
                <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono tabular-nums">
                  {(
                    [
                      { mkt: 'HOME_WIN', label: `1 · ${mkts.homeWin}%` },
                      { mkt: 'DRAW', label: `X · ${mkts.draw}%` },
                      { mkt: 'AWAY_WIN', label: `2 · ${mkts.awayWin}%` },
                      { mkt: 'DC_1X', label: `1X · ${mkts.dc1X}%` },
                      { mkt: 'DC_X2', label: `X2 · ${mkts.dcX2}%` },
                      { mkt: 'OVER_15', label: `O1.5 · ${mkts.over15}%` },
                    ] as { mkt: SlipMarket; label: string }[]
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
                        className={`flat-press py-2 px-1.5 rounded-xl border font-bold cursor-pointer truncate ${
                          sel
                            ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00]'
                            : 'bg-[#0E110B] text-[#C8CEC0] border-[#262B20]'
                        }`}
                      >
                        {btn.label}
                      </button>
                    );
                  })}
                </div>

                {/* Bottom Row matching Slide 2 Avatar Stack + Lime Pill */}
                <div className="pt-2 border-t border-[#23281D] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="flex -space-x-2 shrink-0">
                      <ClubCrest name={m.homeTeam} size="xs" variant="home" />
                      <ClubCrest name={m.awayTeam} size="xs" variant="away" />
                      <LeagueEmblem league={m.league} size="sm" />
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#AEFF00] text-[#0A0C08] font-mono text-[11px] font-extrabold tabular-nums">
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
                        return maxEdge >= 3 ? `+${maxEdge}% EV Edge` : 'Top lock confidence';
                      })()}
                    </span>
                  </div>

                  <span className="font-mono text-[11px] font-semibold text-[#AEFF00] shrink-0 flex items-center gap-0.5">
                    3-Pillar &amp; Mkts
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>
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

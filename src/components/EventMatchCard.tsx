import React from 'react';
import type { Match } from '../types/predictor';
import { computeMatchMarkets } from '../utils/predictionEngine';
import { getTeamShortCode, formatLeagueDisplayName } from '../utils/teamMedia';
import { ClubCrest } from './SportsVisuals';
import { useScrollAnimation } from '../hooks/useScrollAnimation';

export function getCardStatusLabel(match: Match): 'Ongoing' | 'Finished' | 'Upcoming' {
  if (match.matchState === 'in') return 'Ongoing';
  if (match.status === 'FINISHED') return 'Finished';
  return 'Upcoming';
}

export function getCardMatchdayLabel(match: Match): string {
  if (!match.date) return 'Matchday';
  const parts = match.date.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return `Matchday · ${match.date}`;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[d.getUTCMonth()] || '';
  const day = parts[2];
  return `Match day · ${month} ${day}`;
}

export function getCardScoreline(match: Match): string {
  if (match.realHomeGoals !== null && match.realAwayGoals !== null) {
    return `${match.realHomeGoals} : ${match.realAwayGoals}`;
  }
  if (match.scorePred1 && match.scorePred1.includes('-')) {
    const [h, a] = match.scorePred1.split('-').map(s => s.trim());
    if (h !== undefined && a !== undefined && h !== '' && a !== '') {
      return `${h} : ${a}`;
    }
  }
  const h = Number.isFinite(match.homeGoalsPredRounded) ? match.homeGoalsPredRounded : 0;
  const a = Number.isFinite(match.awayGoalsPredRounded) ? match.awayGoalsPredRounded : 0;
  return `${h} : ${a}`;
}

interface EventMatchCardProps {
  match: Match;
  variant?: 'featured' | 'stacked-dark' | 'grid';
  animationDelayMs?: number;
  onOpenMatch: (match: Match) => void;
  showExtendedMarkets?: boolean;
}

export const EventMatchCard: React.FC<EventMatchCardProps> = ({
  match,
  variant = 'grid',
  animationDelayMs = 0,
  onOpenMatch,
  showExtendedMarkets = false,
}) => {
  const { ref: cardRef, isVisible } = useScrollAnimation<HTMLElement>({
    threshold: 0.05,
    rootMargin: '0px 0px -25px 0px',
  });

  const mkts = computeMatchMarkets(match);
  const statusLabel = getCardStatusLabel(match);
  const matchdayLabel = getCardMatchdayLabel(match);
  const leagueTitle = formatLeagueDisplayName(match.league);

  const isFeatured = variant === 'featured';
  const isStackedDark = variant === 'stacked-dark';
  const isStackCard = isFeatured || isStackedDark;

  const quickMarketStats = [
    { id: 'HOME_WIN', short: '1', prob: mkts.homeWin },
    { id: 'DRAW', short: 'X', prob: mkts.draw },
    { id: 'AWAY_WIN', short: '2', prob: mkts.awayWin },
    { id: 'DC_1X', short: '1X', prob: mkts.dc1X },
    { id: 'DC_X2', short: 'X2', prob: mkts.dcX2 },
    { id: 'OVER_25', short: 'O2.5', prob: mkts.over25 },
  ];

  return (
    <article
      ref={cardRef}
      role="button"
      tabIndex={0}
      onClick={() => onOpenMatch(match)}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenMatch(match);
        }
      }}
      style={{
        animationDelay: `${animationDelayMs}ms`,
      }}
      className={`scroll-animate-item ${
        isVisible ? 'is-visible' : ''
      } animate-card-fall relative rounded-[28px] p-5 sm:p-6 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] cursor-pointer select-none flat-hover-lift ${
        isFeatured
          ? 'bg-gradient-to-b from-[#171E12] to-[#11150E] text-white border border-[#AEFF00]/45 shadow-[0_14px_34px_rgba(0,0,0,0.45),0_0_24px_rgba(174,255,0,0.08)] hover:border-[#AEFF00]/75'
          : 'bg-[#151812] text-white border border-[#262B20] hover:border-[#AEFF00]/50'
      }`}
    >
      {/* Subtle Top Accent Bar on Featured Card */}
      {isFeatured && (
        <div
          className="pointer-events-none absolute top-0 left-8 right-8 h-[2px] rounded-full bg-gradient-to-r from-transparent via-[#AEFF00]/80 to-transparent"
          aria-hidden="true"
        />
      )}

      {/* Top Row: League/Competition Title on Left + Compact Status Pill on Right */}
      <div className="flex items-center justify-between gap-3">
        <h3
          className="font-sport text-base sm:text-lg font-bold tracking-tight truncate text-white"
          title={leagueTitle}
        >
          {leagueTitle}
        </h3>

        <span
          className={`px-3 py-1 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 tracking-wide ${
            statusLabel === 'Ongoing'
              ? 'bg-[#AEFF00]/15 text-[#AEFF00] border border-[#AEFF00]/45'
              : isFeatured
              ? 'bg-[#1D2615] text-[#AEFF00] border border-[#AEFF00]/35'
              : 'bg-[#22271D] text-[#C8CEC0] border border-white/10'
          }`}
        >
          {statusLabel}
        </span>
      </div>

      {/* Main 3-Column Row: Large Home Crest — Matchday — Large Away Crest */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4 my-4 sm:my-5">
        {/* Left: Home Crest + Team Code Centered Underneath */}
        <div className="flex flex-col items-center text-center gap-2 min-w-0">
          <ClubCrest
            name={match.homeTeam}
            size={isStackCard ? '2xl' : 'xl'}
            variant="home"
          />
          <span
            title={match.homeTeam}
            className="font-sport text-sm sm:text-base font-extrabold tracking-wide uppercase truncate max-w-full text-white"
          >
            {getTeamShortCode(match.homeTeam)}
          </span>
        </div>

        {/* Center: Matchday/Round Label & Projected Scoreline */}
        <div className="flex flex-col items-center justify-center text-center px-1 sm:px-2 gap-1">
          <span className="text-[11px] sm:text-xs font-medium whitespace-nowrap text-[#9AA293]">
            {matchdayLabel}
          </span>
          <span className="font-sport text-sm sm:text-base font-bold text-[#AEFF00] tabular-nums tracking-wider">
            {getCardScoreline(match)}
          </span>
        </div>

        {/* Right: Away Crest + Team Code Centered Underneath */}
        <div className="flex flex-col items-center text-center gap-2 min-w-0">
          <ClubCrest
            name={match.awayTeam}
            size={isStackCard ? '2xl' : 'xl'}
            variant="away"
          />
          <span
            title={match.awayTeam}
            className="font-sport text-sm sm:text-base font-extrabold tracking-wide uppercase truncate max-w-full text-white"
          >
            {getTeamShortCode(match.awayTeam)}
          </span>
        </div>
      </div>

      {/* Read-Only Market Probabilities Strip (Whole Card Opens Details) */}
      {showExtendedMarkets ? (
        <div className="space-y-2 pt-1 pointer-events-none">
          <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono tabular-nums">
            {(
              [
                { id: 'HOME_WIN', label: '1 · Home', prob: mkts.homeWin },
                { id: 'DRAW', label: 'X · Draw', prob: mkts.draw },
                { id: 'AWAY_WIN', label: '2 · Away', prob: mkts.awayWin },
              ] as const
            ).map(item => (
              <div
                key={item.id}
                className="min-h-[36px] py-1.5 px-2 rounded-xl border bg-[#0E110B] text-[#C8CEC0] border-[#262B20] flex items-center justify-between"
              >
                <span className="font-bold whitespace-nowrap">{item.label}</span>
                <span className="text-[#AEFF00] font-bold">{item.prob}%</span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono tabular-nums">
            {(
              [
                { id: 'DC_1X', label: 'DC 1X', prob: mkts.dc1X },
                { id: 'DC_X2', label: 'DC X2', prob: mkts.dcX2 },
                { id: 'DC_12', label: 'DC 12', prob: mkts.dc12 },
              ] as const
            ).map(item => (
              <div
                key={item.id}
                className="min-h-[36px] py-1.5 px-2 rounded-xl border bg-[#0E110B] text-[#C8CEC0] border-[#262B20] flex items-center justify-between"
              >
                <span className="font-bold whitespace-nowrap">{item.label}</span>
                <span className="text-white font-bold">{item.prob}%</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pt-1 pointer-events-none">
          {quickMarketStats.map(qm => (
            <div
              key={qm.id}
              className={`min-h-[34px] py-1.5 px-2 rounded-full text-center font-mono text-[11px] font-bold tabular-nums whitespace-nowrap flex items-center justify-center gap-1 ${
                isFeatured
                  ? 'bg-[#0E120A] text-white border border-[#2C3621]'
                  : 'bg-[#1D2218] text-white border border-white/8'
              }`}
            >
              <span className="text-[#9AA293]">{qm.short}</span>
              <span className="text-[#AEFF00]">{qm.prob}%</span>
            </div>
          ))}
        </div>
      )}
    </article>
  );
};

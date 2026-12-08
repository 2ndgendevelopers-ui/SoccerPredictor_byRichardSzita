import React from 'react';
import { Star } from 'lucide-react';
import type { Match, StarredPickInput } from '../types/predictor';
import { computeMatchMarkets } from '../utils/predictionEngine';
import { buildPrimaryStarInputFromMatch, getStarredPickId } from '../utils/trackerEngine';
import { getTeamShortCode, formatLeagueDisplayName } from '../utils/teamMedia';
import { ClubCrest } from './SportsVisuals';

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

export function getCardKickoffTime(match: Match): string {
  if (match.kickoffIso) {
    const d = new Date(match.kickoffIso);
    if (!Number.isNaN(d.getTime())) {
      return new Intl.DateTimeFormat(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(d);
    }
  }
  return match.status === 'FINISHED' ? 'FT' : 'TBD';
}

interface EventMatchCardProps {
  match: Match;
  variant?: 'featured' | 'stacked-dark' | 'grid';
  animationDelayMs?: number;
  onOpenMatch: (match: Match) => void;
  showExtendedMarkets?: boolean;
  starredPickIds?: Set<string>;
  onToggleStarPick?: (input: StarredPickInput) => void;
}

export const EventMatchCard: React.FC<EventMatchCardProps> = ({
  match,
  variant = 'grid',
  onOpenMatch,
  showExtendedMarkets = false,
  starredPickIds,
  onToggleStarPick,
}) => {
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

  const strongest1X2Id =
    mkts.homeWin >= mkts.draw && mkts.homeWin >= mkts.awayWin
      ? 'HOME_WIN'
      : mkts.awayWin >= mkts.draw
      ? 'AWAY_WIN'
      : 'DRAW';

  const primaryStarId = getStarredPickId(match.id, strongest1X2Id);
  const isPrimaryStarred = Boolean(starredPickIds?.has(primaryStarId));
  let matchStarCount = 0;
  if (starredPickIds && starredPickIds.size > 0) {
    const prefix = `${match.id}__`;
    starredPickIds.forEach(id => {
      if (id.startsWith(prefix)) matchStarCount += 1;
    });
  }
  const hasAnyStar = isPrimaryStarred || matchStarCount > 0;

  const handleStarClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleStarPick?.(buildPrimaryStarInputFromMatch(match));
  };

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={() => onOpenMatch(match)}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenMatch(match);
        }
      }}
      className={`relative rounded-[28px] p-5 sm:p-6 transition-transform duration-150 ease-out cursor-pointer select-none flat-hover-lift ${
        isFeatured
          ? 'bg-gradient-to-b from-[#1D2E6E] via-[#172456] to-[#111A3D] text-white border border-[#3B5BDB]/55 shadow-[0_14px_34px_rgba(0,0,0,0.45),0_0_24px_rgba(59,91,219,0.16)] hover:border-[#F7B02E]/70'
          : 'bg-[#181714] text-white border border-[#2B2822] hover:border-[#F7B02E]/50'
      }`}
    >
      {/* Subtle Top Accent Bar on Featured Card */}
      {isFeatured && (
        <div
          className="pointer-events-none absolute top-0 left-8 right-8 h-[2px] rounded-full bg-gradient-to-r from-transparent via-[#5B7CFA]/80 to-transparent"
          aria-hidden="true"
        />
      )}

      {/* Top Row: League/Competition Title on Left + Star Button & Status Pill on Right */}
      <div className="flex items-center justify-between gap-2.5">
        <h3
          className="font-sport text-base sm:text-lg font-bold tracking-tight truncate text-white"
          title={leagueTitle}
        >
          {leagueTitle}
        </h3>

        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleStarPick && (
            <button
              type="button"
              onClick={handleStarClick}
              onKeyDown={e => e.stopPropagation()}
              aria-pressed={isPrimaryStarred}
              aria-label={
                isPrimaryStarred
                  ? `Unstar primary prediction for ${match.homeTeam} vs ${match.awayTeam}`
                  : `Star primary prediction for ${match.homeTeam} vs ${match.awayTeam}`
              }
              title={
                isPrimaryStarred
                  ? 'Starred for follow-up — click to unstar'
                  : 'Star top prediction for next-day follow-up'
              }
              className={`flat-press h-7 px-2 rounded-full border flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                hasAnyStar
                  ? 'bg-[#241D12] border-[#F7B02E]/70 text-[#F7B02E] shadow-[0_0_10px_rgba(247,176,46,0.2)]'
                  : isFeatured
                  ? 'bg-[#0F1634]/75 border-[#3B5BDB]/40 text-[#B9C6EA] hover:border-[#F7B02E] hover:text-[#F7B02E]'
                  : 'bg-[#211F1B] border-white/10 text-[#918C82] hover:border-[#F7B02E]/60 hover:text-[#F7B02E]'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${hasAnyStar ? 'fill-[#F7B02E] text-[#F7B02E]' : ''}`} />
              {matchStarCount > 1 && (
                <span className="font-mono text-[10px] font-extrabold tabular-nums">
                  {matchStarCount}
                </span>
              )}
            </button>
          )}

          <span
            className={`px-3 py-1 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 tracking-wide ${
              statusLabel === 'Ongoing'
                ? 'bg-[#F7B02E] text-[#0D0C0A] shadow-[0_4px_14px_rgba(247,176,46,0.35)]'
                : isFeatured
                ? 'bg-[#F7B02E] text-[#0D0C0A] shadow-[0_4px_14px_rgba(247,176,46,0.3)]'
                : 'bg-[#26241F] text-[#CEC9BE] border border-white/10'
            }`}
          >
            {statusLabel}
          </span>
        </div>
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

        {/* Center: Matchday/Round Label & Specific Match Kickoff Time */}
        <div className="flex flex-col items-center justify-center text-center px-1 sm:px-2 gap-1">
          <span
            className={`text-[11px] sm:text-xs font-medium whitespace-nowrap ${
              isFeatured ? 'text-[#B9C6EA]' : 'text-[#918C82]'
            }`}
          >
            {matchdayLabel}
          </span>
          <span
            className="font-sport text-sm sm:text-base font-bold tabular-nums tracking-wider text-[#F7B02E]"
          >
            {getCardKickoffTime(match)}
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
            ).map(item => {
              const isStrongest = item.id === strongest1X2Id;
              const isStarred = starredPickIds?.has(getStarredPickId(match.id, item.id));
              return (
                <div
                  key={item.id}
                  className={`min-h-[36px] py-1.5 px-2 rounded-xl border flex items-center justify-between transition-colors ${
                    isStrongest
                      ? 'bg-[#241D12] text-white border-[#F7B02E]/65 shadow-[0_0_12px_rgba(247,176,46,0.12)]'
                      : isStarred
                      ? 'bg-[#1D1810] text-white border-[#F7B02E]/45'
                      : 'bg-[#11100E]/75 text-[#7E7970] border-[#24211B]'
                  }`}
                >
                  <span className={`whitespace-nowrap flex items-center gap-1 ${isStrongest ? 'font-bold text-white' : 'font-medium'}`}>
                    {isStarred && <Star className="w-2.5 h-2.5 fill-[#F7B02E] text-[#F7B02E] shrink-0" />}
                    <span>{item.label}</span>
                  </span>
                  <span className={isStrongest ? 'text-[#F7B02E] font-extrabold' : 'text-[#A39E93] font-semibold'}>
                    {item.prob}%
                  </span>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono tabular-nums">
            {(
              [
                { id: 'DC_1X', label: 'DC 1X', prob: mkts.dc1X },
                { id: 'DC_X2', label: 'DC X2', prob: mkts.dcX2 },
                { id: 'DC_12', label: 'DC 12', prob: mkts.dc12 },
              ] as const
            ).map(item => {
              const isStarred = starredPickIds?.has(getStarredPickId(match.id, item.id));
              return (
                <div
                  key={item.id}
                  className={`min-h-[36px] py-1.5 px-2 rounded-xl border flex items-center justify-between ${
                    isStarred
                      ? 'bg-[#1D1810] text-white border-[#F7B02E]/45'
                      : 'bg-[#11100E]/75 text-[#7E7970] border-[#24211B]'
                  }`}
                >
                  <span className="font-medium whitespace-nowrap flex items-center gap-1">
                    {isStarred && <Star className="w-2.5 h-2.5 fill-[#F7B02E] text-[#F7B02E] shrink-0" />}
                    <span>{item.label}</span>
                  </span>
                  <span className="text-[#B8B2A6] font-semibold">{item.prob}%</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pt-1 pointer-events-none">
          {quickMarketStats.map(qm => {
            const isStrongest = qm.id === strongest1X2Id;
            return (
              <div
                key={qm.id}
                className={`min-h-[34px] py-1.5 px-2 rounded-full text-center font-mono text-[11px] tabular-nums whitespace-nowrap flex items-center justify-center gap-1 border ${
                  isStrongest
                    ? isFeatured
                      ? 'bg-[#223270] text-white border-[#F7B02E]/75 font-bold shadow-[0_0_10px_rgba(247,176,46,0.16)]'
                      : 'bg-[#241D12] text-white border-[#F7B02E]/65 font-bold'
                    : isFeatured
                    ? 'bg-[#0F1634]/65 text-[#8F9ED1] border-[#3B5BDB]/25 font-semibold'
                    : 'bg-[#161512] text-[#7E7970] border-white/5 font-semibold'
                }`}
              >
                <span
                  className={
                    isStrongest
                      ? 'text-white'
                      : isFeatured
                      ? 'text-[#8F9ED1]'
                      : 'text-[#7E7970]'
                  }
                >
                  {qm.short}
                </span>
                <span
                  className={
                    isStrongest
                      ? 'text-[#F7B02E] font-extrabold'
                      : isFeatured
                      ? 'text-[#C5D0F0]'
                      : 'text-[#B8B2A6]'
                  }
                >
                  {qm.prob}%
                </span>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
};

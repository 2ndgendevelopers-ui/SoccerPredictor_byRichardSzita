import React from 'react';
import { Star, History } from 'lucide-react';
import type { Match, StarredPickInput } from '../types/predictor';
import { computeMatchMarkets } from '../utils/predictionEngine';
import { buildPrimaryStarInputFromMatch, getStarredPickId } from '../utils/trackerEngine';
import { formatLeagueDisplayName } from '../utils/teamMedia';
import { formatShortMatchDate } from '../utils/h2hUtils';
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
  return `${month} ${day}`;
}

export function getCardKickoffTime(match: Match): string {
  if (match.realScore && (match.status === 'FINISHED' || match.matchState === 'in')) {
    return match.realScore.replace('-', ' : ');
  }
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
      className={`relative rounded-[24px] p-4 sm:p-5 transition-transform duration-150 ease-out cursor-pointer select-none flat-hover-lift bg-white text-[#111214] shadow-[0_8px_24px_rgba(17,18,20,0.035)] border ${
        isFeatured
          ? 'border-[#ECEEF2] hover:border-[#111214]/30'
          : 'border-[#ECEEF2] hover:border-[#D0D5DD]'
      }`}
    >
      {/* Subtle Top Row: League Title on Left + Star & Status on Right */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[#9CA3AF] truncate" title={leagueTitle}>
          {leagueTitle}
        </span>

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
                  ? 'Starred — click to remove'
                  : 'Star top prediction for follow-up'
              }
              className={`flat-press h-6 px-2 rounded-full border flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                hasAnyStar
                  ? 'bg-[#111214] border-[#111214] text-[#D6FA3B]'
                  : 'bg-[#F6F7F9] border-[#ECEEF2] text-[#7A7F87] hover:text-[#111214]'
              }`}
            >
              <Star className={`w-3 h-3 ${hasAnyStar ? 'fill-[#D6FA3B] text-[#D6FA3B]' : ''}`} />
              {matchStarCount > 1 && (
                <span className="font-mono text-[10px] font-extrabold tabular-nums">
                  {matchStarCount}
                </span>
              )}
            </button>
          )}

          {statusLabel === 'Ongoing' && (
            <span className="px-2 py-0.5 rounded-full bg-[#EF4444] text-white text-[10px] font-bold">
              Live
            </span>
          )}
        </div>
      </div>

      {/* Exact Screen 1 3-Column Matchup: Home Crest & Name — Matchday / Time / Status — Away Crest & Name */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3 my-3.5">
        <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
          <ClubCrest
            name={match.homeTeam}
            size={isStackCard ? 'xl' : 'lg'}
            variant="home"
          />
          <span
            title={match.homeTeam}
            className="font-sport text-xs sm:text-sm font-bold tracking-tight truncate max-w-full text-[#111214]"
          >
            {match.homeTeam}
          </span>
        </div>

        <div className="flex flex-col items-center justify-center text-center px-1 gap-0.5">
          <span className="text-[11px] font-medium whitespace-nowrap text-[#9CA3AF]">
            {matchdayLabel}
          </span>
          <span className="font-sport text-xl sm:text-2xl font-extrabold tabular-nums tracking-tight text-[#111214]">
            {getCardKickoffTime(match)}
          </span>
          <span className="text-[10px] font-semibold text-[#9CA3AF]">
            {statusLabel === 'Finished' ? 'FT' : statusLabel}
          </span>
        </div>

        <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
          <ClubCrest
            name={match.awayTeam}
            size={isStackCard ? 'xl' : 'lg'}
            variant="away"
          />
          <span
            title={match.awayTeam}
            className="font-sport text-xs sm:text-sm font-bold tracking-tight truncate max-w-full text-[#111214]"
          >
            {match.awayTeam}
          </span>
        </div>
      </div>

      {/* Screen 1 Clean 3-Pill 1 / X / 2 Row (Odds & Model Probability) */}
      <div className="space-y-2 pt-1 pointer-events-none">
        <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
          {(
            [
              { id: 'HOME_WIN', short: '1', prob: mkts.homeWin, odds: match.odds.home },
              { id: 'DRAW', short: 'X', prob: mkts.draw, odds: match.odds.draw },
              { id: 'AWAY_WIN', short: '2', prob: mkts.awayWin, odds: match.odds.away },
            ] as const
          ).map(item => {
            const isStrongest = item.id === strongest1X2Id;
            const isStarred = starredPickIds?.has(getStarredPickId(match.id, item.id));
            return (
              <div
                key={item.id}
                className={`min-h-[38px] py-1.5 px-2.5 rounded-xl border flex items-center justify-between transition-colors ${
                  isStrongest
                    ? 'bg-[#D6FA3B] text-[#111214] border-[#C5EB2B] font-extrabold'
                    : isStarred
                    ? 'bg-[#111214] text-white border-[#111214]'
                    : 'bg-[#F6F7F9] text-[#7A7F87] border-[#ECEEF2]'
                }`}
              >
                <span className={`flex items-center gap-1 text-[11px] ${isStrongest ? 'font-extrabold text-[#111214]' : isStarred ? 'text-white/80' : 'text-[#9CA3AF]'}`}>
                  {isStarred && <Star className="w-2.5 h-2.5 fill-[#D6FA3B] text-[#D6FA3B] shrink-0" />}
                  <span>{item.short}</span>
                </span>
                <span className={`text-xs font-extrabold ${isStrongest ? 'text-[#111214]' : isStarred ? 'text-[#D6FA3B]' : 'text-[#111214]'}`}>
                  {item.prob}%
                </span>
              </div>
            );
          })}
        </div>

        {/* Unboxed Secondary Metrics Strip (All Key Predictions Visible Without Box Clutter) */}
        {showExtendedMarkets && (
          <div className="flex items-center justify-between px-1 text-[11px] font-mono text-[#7A7F87] tabular-nums">
            <span>
              1X <strong className="text-[#111214]">{mkts.dc1X}%</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              X2 <strong className="text-[#111214]">{mkts.dcX2}%</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              O2.5 <strong className="text-[#111214]">{mkts.over25}%</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              GG <strong className="text-[#111214]">{mkts.btts}%</strong>
            </span>
          </div>
        )}

        {/* Last Time They Met Score Line */}
        {match.previousMeetings && match.previousMeetings.length > 0 && (() => {
          const last = match.previousMeetings[0];
          return (
            <div className="pt-2 mt-1 border-t border-[#F0F1F4] flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-[#7A7F87]">
              <span className="inline-flex items-center gap-1 font-semibold text-[#7A7F87] shrink-0">
                <History className="w-3 h-3 text-[#111214]" />
                <span>Last time</span>
              </span>
              <span className="inline-flex flex-wrap items-center gap-1.5 font-medium text-[#111214]">
                <span>{last.homeTeam}</span>
                <span className="px-1.5 py-0.5 rounded-md bg-[#F6F7F9] border border-[#ECEEF2] font-mono font-extrabold tabular-nums text-[#111214]">
                  {last.homeGoals} - {last.awayGoals}
                </span>
                <span>{last.awayTeam}</span>
                <span className="text-[10px] font-mono text-[#9CA3AF]">
                  · {formatShortMatchDate(last.date)}
                </span>
              </span>
            </div>
          );
        })()}
      </div>
    </article>
  );
};

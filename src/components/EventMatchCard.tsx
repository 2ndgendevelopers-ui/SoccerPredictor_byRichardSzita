import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { Match, SlipLeg, SlipMarket } from '../types/predictor';
import { computeMatchMarkets, buildLegFromMatch } from '../utils/predictionEngine';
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

interface CurvedCardDipProps {
  fillColor: string;
  strokeColor?: string;
}

export const CurvedCardDip: React.FC<CurvedCardDipProps> = ({ fillColor, strokeColor }) => (
  <div
    className="pointer-events-none absolute -bottom-[14px] left-1/2 -translate-x-1/2 z-30 flex items-start justify-center drop-shadow-[0_6px_10px_rgba(0,0,0,0.35)]"
    aria-hidden="true"
  >
    <svg
      width="116"
      height="15"
      viewBox="0 0 116 15"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="block"
    >
      <path
        d="M0 0C26 0 34 14 58 14C82 14 90 0 116 0H0Z"
        fill={fillColor}
      />
      {strokeColor && (
        <path
          d="M1 0.5C26.5 0.5 34.5 14 58 14C81.5 14 89.5 0.5 115 0.5"
          stroke={strokeColor}
          strokeWidth="1"
        />
      )}
    </svg>
  </div>
);

interface EventMatchCardProps {
  match: Match;
  variant?: 'featured' | 'stacked-dark' | 'grid';
  showBottomDip?: boolean;
  isUnderOverlap?: boolean;
  zIndex?: number;
  animationDelayMs?: number;
  slipLegs: SlipLeg[];
  onToggleLeg: (leg: SlipLeg) => void;
  onOpenMatch: (match: Match) => void;
  showExtendedMarkets?: boolean;
}

export const EventMatchCard: React.FC<EventMatchCardProps> = ({
  match,
  variant = 'grid',
  showBottomDip = false,
  isUnderOverlap = false,
  zIndex = 10,
  animationDelayMs = 0,
  slipLegs,
  onToggleLeg,
  onOpenMatch,
  showExtendedMarkets = false,
}) => {
  const mkts = computeMatchMarkets(match);
  const activeLeg = slipLegs.find(l => l.matchId === match.id);
  const statusLabel = getCardStatusLabel(match);
  const matchdayLabel = getCardMatchdayLabel(match);
  const scoreline = getCardScoreline(match);
  const leagueTitle = formatLeagueDisplayName(match.league);

  const isFeaturedLime = variant === 'featured';
  const isStackedDark = variant === 'stacked-dark';
  const isStackCard = isFeaturedLime || isStackedDark;

  const quickMarketButtons: { market: SlipMarket; short: string; prob: number }[] = [
    { market: 'HOME_WIN', short: '1', prob: mkts.homeWin },
    { market: 'DRAW', short: 'X', prob: mkts.draw },
    { market: 'AWAY_WIN', short: '2', prob: mkts.awayWin },
    { market: 'DC_1X', short: '1X', prob: mkts.dc1X },
    { market: 'DC_X2', short: 'X2', prob: mkts.dcX2 },
    { market: 'OVER_25', short: 'O2.5', prob: mkts.over25 },
  ];

  const bestProb = Math.max(mkts.over15, mkts.under35, mkts.dc1X, mkts.dcX2);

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
      style={{
        zIndex,
        animationDelay: `${animationDelayMs}ms`,
      }}
      className={`animate-card-fall relative rounded-[28px] transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] cursor-pointer select-none ${
        isUnderOverlap ? '-mt-[14px] pt-8 pb-5 px-5 sm:px-6' : 'p-5 sm:p-6'
      } ${
        isFeaturedLime
          ? 'bg-[#AEFF00] text-[#0A0C08] shadow-[0_14px_34px_rgba(0,0,0,0.48)] hover:-translate-y-0.5'
          : isStackedDark
          ? 'bg-[#151812] text-white border border-[#262B20] shadow-[inset_0_10px_22px_rgba(0,0,0,0.45),0_12px_28px_rgba(0,0,0,0.4)] hover:border-[#AEFF00]/50'
          : activeLeg
          ? 'bg-[#151812] text-white border border-[#AEFF00] shadow-[0_10px_28px_rgba(174,255,0,0.08)] flat-hover-lift'
          : 'bg-[#151812] text-white border border-[#262B20] hover:border-[#AEFF00]/50 flat-hover-lift'
      }`}
    >
      {/* Top Row: League/Competition Title on Left + Compact Status Pill on Right */}
      <div className="flex items-center justify-between gap-3">
        <h3
          className={`font-sport text-base sm:text-lg font-bold tracking-tight truncate ${
            isFeaturedLime ? 'text-[#0A0C08]' : 'text-white'
          }`}
          title={leagueTitle}
        >
          {leagueTitle}
        </h3>

        <span
          className={`px-3 py-1 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 tracking-wide ${
            isFeaturedLime
              ? statusLabel === 'Ongoing'
                ? 'bg-[#0B0E08] text-[#AEFF00]'
                : 'bg-[#0B0E08] text-white'
              : statusLabel === 'Ongoing'
              ? 'bg-[#AEFF00]/15 text-[#AEFF00] border border-[#AEFF00]/35'
              : 'bg-[#22271D] text-[#C8CEC0] border border-white/10'
          }`}
        >
          {statusLabel}
        </span>
      </div>

      {/* Main 3-Column Row: Large Home Crest — Matchday + Scoreline — Large Away Crest */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4 my-4 sm:my-5">
        {/* Left: Home Crest + Team Code Centered Underneath */}
        <div className="flex flex-col items-center text-center gap-2 min-w-0">
          <ClubCrest
            name={match.homeTeam}
            size={isStackCard ? '2xl' : 'xl'}
            variant="home"
            onLight={isFeaturedLime}
          />
          <span
            title={match.homeTeam}
            className={`font-sport text-sm sm:text-base font-extrabold tracking-wide uppercase truncate max-w-full ${
              isFeaturedLime ? 'text-[#0A0C08]' : 'text-white'
            }`}
          >
            {getTeamShortCode(match.homeTeam)}
          </span>
        </div>

        {/* Center: Matchday/Round Label Above + Prominent Scoreline */}
        <div className="flex flex-col items-center justify-center text-center px-1 sm:px-2">
          <span
            className={`text-[11px] sm:text-xs font-medium whitespace-nowrap ${
              isFeaturedLime ? 'text-[#1E2A0B]' : 'text-[#9AA293]'
            }`}
          >
            {matchdayLabel}
          </span>
          <div
            className={`font-mono text-2xl sm:text-[32px] font-extrabold tracking-wider tabular-nums leading-none mt-1.5 whitespace-nowrap ${
              isFeaturedLime ? 'text-[#0A0C08]' : 'text-white'
            }`}
          >
            {scoreline}
          </div>
        </div>

        {/* Right: Away Crest + Team Code Centered Underneath */}
        <div className="flex flex-col items-center text-center gap-2 min-w-0">
          <ClubCrest
            name={match.awayTeam}
            size={isStackCard ? '2xl' : 'xl'}
            variant="away"
            onLight={isFeaturedLime}
          />
          <span
            title={match.awayTeam}
            className={`font-sport text-sm sm:text-base font-extrabold tracking-wide uppercase truncate max-w-full ${
              isFeaturedLime ? 'text-[#0A0C08]' : 'text-white'
            }`}
          >
            {getTeamShortCode(match.awayTeam)}
          </span>
        </div>
      </div>

      {/* Interactive Market Quick-Add Strip */}
      {showExtendedMarkets ? (
        <div className="space-y-2 pt-1">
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
                    onToggleLeg(buildLegFromMatch(match, btn.mkt));
                  }}
                  className={`flat-press min-h-[36px] py-1.5 px-2 rounded-xl border flex items-center justify-between cursor-pointer ${
                    sel
                      ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                      : 'bg-[#0E110B] text-[#C8CEC0] border-[#262B20] hover:border-[#AEFF00]'
                  }`}
                >
                  <span className="font-bold whitespace-nowrap">{btn.label}</span>
                  <span className={sel ? 'text-[#0A0C08]' : 'text-[#AEFF00] font-bold'}>
                    {btn.prob}%
                  </span>
                </button>
              );
            })}
          </div>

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
                    onToggleLeg(buildLegFromMatch(match, btn.mkt));
                  }}
                  className={`flat-press min-h-[36px] py-1.5 px-2 rounded-xl border flex items-center justify-between cursor-pointer ${
                    sel
                      ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                      : 'bg-[#0E110B] text-[#C8CEC0] border-[#262B20] hover:border-[#AEFF00]'
                  }`}
                >
                  <span className="font-bold whitespace-nowrap">{btn.label}</span>
                  <span className={sel ? 'text-[#0A0C08]' : 'text-white font-bold'}>
                    {btn.prob}%
                  </span>
                </button>
              );
            })}
          </div>

          {/* Bottom Model Edge + Analyst Trigger */}
          <div className="pt-2 border-t border-[#262B20] flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0 font-mono tabular-nums">
              <span className="text-[#AEFF00] font-extrabold">{bestProb}%</span>
              <span className="text-[11px] text-[#8E9587] truncate">
                {(() => {
                  const maxEdge =
                    Math.round(
                      Math.max(
                        mkts.homeWin - 100 / Math.max(1.05, match.odds.home || 2.2),
                        mkts.draw - 100 / Math.max(1.05, match.odds.draw || 3.4),
                        mkts.awayWin - 100 / Math.max(1.05, match.odds.away || 3.4)
                      ) * 10
                    ) / 10;
                  if (maxEdge >= 3) return `+${maxEdge}% EV`;
                  if (match.pillarContext?.homeRestDays) {
                    return `${match.pillarContext.homeRestDays}d vs ${match.pillarContext.awayRestDays ?? 7}d`;
                  }
                  return `λ ${match.homeGoalsPred}–${match.awayGoalsPred}`;
                })()}
              </span>
            </div>

            <span className="font-mono text-[11px] font-semibold text-[#AEFF00] shrink-0 flex items-center gap-0.5 whitespace-nowrap">
              Analyst &amp; 31 Mkts
              <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pt-1">
          {quickMarketButtons.map(qm => {
            const selected = activeLeg?.market === qm.market;
            return (
              <button
                key={qm.market}
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  onToggleLeg(buildLegFromMatch(match, qm.market));
                }}
                className={`flat-press min-h-[34px] py-1.5 px-1.5 rounded-full text-center font-mono text-[11px] font-bold tabular-nums cursor-pointer transition-colors whitespace-nowrap ${
                  isFeaturedLime
                    ? selected
                      ? 'bg-[#0B0E08] text-[#AEFF00]'
                      : 'bg-[#0B0E08]/10 hover:bg-[#0B0E08] hover:text-[#AEFF00] text-[#0A0C08] border border-[#0A0C08]/15'
                    : selected
                    ? 'bg-[#AEFF00] text-[#0A0C08]'
                    : 'bg-[#22271D] hover:bg-[#AEFF00] hover:text-[#0A0C08] text-white border border-white/8'
                }`}
              >
                {qm.short} {qm.prob}%
              </button>
            );
          })}
        </div>
      )}

      {/* Signature Curved Center Dip "Falling Into the Next Card" */}
      {showBottomDip && (
        <CurvedCardDip
          fillColor={isFeaturedLime ? '#AEFF00' : '#151812'}
          strokeColor={isFeaturedLime ? undefined : activeLeg ? '#AEFF00' : '#262B20'}
        />
      )}
    </article>
  );
};

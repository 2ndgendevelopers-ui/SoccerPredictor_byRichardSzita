import React, { useState } from 'react';
import { Crosshair, Flame, Shield, Zap } from 'lucide-react';
import type { Match, SlipLeg, SlipMarket } from '../types/predictor';
import { computeMatchMarkets, buildLegFromMatch } from '../utils/predictionEngine';

function getTeamCode(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(w => !['FC', 'CF', 'SC', 'AC', 'AS', 'RC', 'CD', 'UD', 'SV', 'TSG', 'RB', 'AFC'].includes(w.toUpperCase()));
  if (words.length === 0) return name.slice(0, 3).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return (words[0][0] + words[1][0] + (words[2]?.[0] ?? '')).slice(0, 3).toUpperCase();
}

function getTeamAccent(name: string, isAway?: boolean): string {
  if (isAway) return '#FFFFFF';
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  const palette = ['#00B4F0', '#38BDF8', '#22D3EE', '#FFFFFF'];
  return palette[Math.abs(hash) % palette.length];
}

interface ClubCrestProps {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'home' | 'away';
}

export const ClubCrest: React.FC<ClubCrestProps> = ({
  name,
  size = 'md',
  variant = 'home',
}) => {
  const code = getTeamCode(name);
  const accent = getTeamAccent(name, variant === 'away');
  const dims =
    size === 'lg'
      ? 'w-12 h-12 text-sm'
      : size === 'sm'
      ? 'w-7 h-7 text-[10px]'
      : 'w-9 h-9 text-xs';

  return (
    <div
      className={`${dims} relative shrink-0 inline-flex items-center justify-center select-none`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 40 44" className="w-full h-full">
        <path
          d="M4 4 H36 V22 C36 31 28 38 20 41 C12 38 4 31 4 22 Z"
          fill={variant === 'home' ? '#05080B' : '#0E1A24'}
          stroke={accent}
          strokeWidth="2.2"
        />
        <path
          d="M8 8 H32 V13 H8 Z"
          fill={accent}
          opacity={variant === 'home' ? '0.95' : '0.85'}
        />
      </svg>
      <span
        className="font-sport font-extrabold tracking-wider absolute pt-2 text-white"
        style={{ letterSpacing: '0.04em' }}
      >
        {code}
      </span>
    </div>
  );
};

interface InteractiveTacticalPitchProps {
  match: Match | null;
  slipLegs: SlipLeg[];
  onToggleLeg: (leg: SlipLeg) => void;
}

export const InteractiveTacticalPitch: React.FC<InteractiveTacticalPitchProps> = ({
  match,
  slipLegs,
  onToggleLeg,
}) => {
  const [activeZone, setActiveZone] = useState<'HOME_BOX' | 'MIDFIELD' | 'AWAY_BOX'>('MIDFIELD');

  if (!match) return null;

  const mkts = computeMatchMarkets(match);
  const activeLeg = slipLegs.find(l => l.matchId === match.id);
  const homeShare = Math.round((match.homeGoalsPred / Math.max(0.2, mkts.totalLambda)) * 100);
  const awayShare = 100 - homeShare;

  const zones = [
    {
      id: 'HOME_BOX' as const,
      tag: `HOME λ ${match.homeGoalsPred}`,
      title: `${match.homeTeam} Attack Zone`,
      metric: `λ ${match.homeGoalsPred} Expected Goals`,
      note: `${mkts.homeWin}% win probability · ${mkts.dc1X}% 1X unbeaten safety`,
    },
    {
      id: 'MIDFIELD' as const,
      tag: `TOTAL xG ${mkts.totalLambda.toFixed(2)}`,
      title: 'Match Tempo & Goal-Line Engine',
      metric: `${mkts.totalLambda.toFixed(2)} Combined λ xG`,
      note: `Over 0.5: ${mkts.over05}% · Over 1.5: ${mkts.over15}% · Under 3.5: ${mkts.under35}%`,
    },
    {
      id: 'AWAY_BOX' as const,
      tag: `AWAY λ ${match.awayGoalsPred}`,
      title: `${match.awayTeam} Attack Zone`,
      metric: `λ ${match.awayGoalsPred} Expected Goals`,
      note: `${mkts.awayWin}% win probability · ${mkts.dcX2}% X2 unbeaten safety`,
    },
  ];

  const zoneInsight = zones.find(z => z.id === activeZone) ?? zones[1];

  const quickPicks: { market: SlipMarket; label: string; prob: number; odds: number }[] = [
    { market: 'OVER_05', label: 'Over 0.5', prob: mkts.over05, odds: mkts.odds.OVER_05 },
    { market: 'OVER_15', label: 'Over 1.5', prob: mkts.over15, odds: mkts.odds.OVER_15 },
    { market: 'UNDER_35', label: 'Under 3.5', prob: mkts.under35, odds: mkts.odds.UNDER_35 },
    { market: 'DC_1X', label: '1X', prob: mkts.dc1X, odds: mkts.odds.DC_1X },
    { market: 'DC_X2', label: 'X2', prob: mkts.dcX2, odds: mkts.odds.DC_X2 },
  ];

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 border border-[#1A2B3A] bg-[#0E1A24] rounded-lg overflow-hidden animate-flat-reveal">
      {/* Left: Tactical Breakdown (7 cols) */}
      <div className="lg:col-span-7 p-5 sm:p-6 flex flex-col justify-between gap-4 border-b lg:border-b-0 lg:border-r border-[#1A2B3A]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
            <Crosshair className="w-4 h-4 text-[#00B4F0]" />
            <span className="font-sport text-sm uppercase tracking-wider text-white">
              Matchday Tactical Breakdown
            </span>
            <span aria-hidden="true">·</span>
            <span>{match.league}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{match.date}</span>
          </div>

          <span className="text-xs font-mono font-bold text-[#00B4F0] tabular-nums">
            {match.status === 'FINISHED' && match.realScore
              ? `FT ${match.realScore}`
              : `Proj ${match.scorePred1}`}
          </span>
        </div>

        {/* Tactical Zones & Pressure Strip */}
        <div className="relative bg-[#05080B] border border-[#1A2B3A] rounded-md p-4 flex-1 flex flex-col justify-between gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {zones.map(zone => {
              const isSelected = activeZone === zone.id;
              return (
                <button
                  key={zone.id}
                  type="button"
                  onClick={() => setActiveZone(zone.id)}
                  onMouseEnter={() => setActiveZone(zone.id)}
                  className={`flat-press text-left p-3 rounded-md border cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#0E1A24] border-[#00B4F0]'
                      : 'bg-[#08121B] border-[#1A2B3A] hover:border-[#2C455A]'
                  }`}
                >
                  <div className="font-mono text-[11px] font-bold text-[#00B4F0] tabular-nums">
                    {zone.tag}
                  </div>
                  <div className="mt-1 text-xs font-semibold text-white truncate">
                    {zone.title}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#94A3B8] font-mono tabular-nums">
                    {zone.metric}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Tactical Pressure Strip */}
          <div className="pt-3 border-t border-[#1A2B3A] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <Zap className="w-3.5 h-3.5 text-[#00B4F0] shrink-0" />
              <span className="font-semibold text-white">{zoneInsight.title}:</span>
              <span className="text-[#00B4F0] font-mono tabular-nums">{zoneInsight.metric}</span>
            </div>
            <span className="text-[11px] text-[#94A3B8]">{zoneInsight.note}</span>
          </div>
        </div>
      </div>

      {/* Right: Crisp White Flat Scoreboard Contrast Panel (5 cols) */}
      <div className="lg:col-span-5 bg-white text-[#05080B] p-5 sm:p-6 flex flex-col justify-between gap-4">
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <span className="font-sport text-base font-extrabold uppercase tracking-wide text-[#05080B] flex items-center gap-1.5">
              <Flame className="w-4 h-4 text-[#00B4F0]" />
              Matchday Spotlight
            </span>
            <span className="text-xs font-mono font-bold text-[#0E1A24] tabular-nums">
              {match.scorePred1} ({match.scorePred2})
            </span>
          </div>

          {/* Teams Matchup Header */}
          <div className="grid grid-cols-3 items-center gap-2 py-1">
            <div className="flex flex-col items-center text-center gap-1.5">
              <ClubCrest name={match.homeTeam} size="lg" variant="home" />
              <span className="font-sport text-lg font-bold leading-tight text-[#05080B]">
                {match.homeTeam}
              </span>
            </div>

            <div className="flex flex-col items-center justify-center text-center">
              <span className="font-sport text-2xl font-extrabold text-[#00B4F0] tracking-wider">
                VS
              </span>
              <span className="text-[11px] font-mono font-semibold text-[#475569] tabular-nums">
                {homeShare}% · {awayShare}% xG
              </span>
            </div>

            <div className="flex flex-col items-center text-center gap-1.5">
              <ClubCrest name={match.awayTeam} size="lg" variant="away" />
              <span className="font-sport text-lg font-bold leading-tight text-[#05080B]">
                {match.awayTeam}
              </span>
            </div>
          </div>

          {/* Attacking Share Bar */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px] font-semibold text-[#475569] tabular-nums">
              <span>Home Threat {homeShare}%</span>
              <span>Away Threat {awayShare}%</span>
            </div>
            <div className="h-2 w-full bg-[#E2E8F0] rounded-sm overflow-hidden flex">
              <div style={{ width: `${homeShare}%` }} className="bg-[#00B4F0] h-full" />
              <div style={{ width: `${awayShare}%` }} className="bg-[#0E1A24] h-full" />
            </div>
          </div>
        </div>

        {/* Quick-Add High Certainty Picks */}
        <div className="space-y-2 pt-2 border-t border-[#E2E8F0]">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#475569]">
            <span className="flex items-center gap-1">
              <Shield className="w-3.5 h-3.5 text-[#00B4F0]" />
              Quick Add to Slip
            </span>
            <span className="font-mono">Click line</span>
          </div>

          <div className="grid grid-cols-5 gap-1.5">
            {quickPicks.map(q => {
              const selected = activeLeg?.market === q.market;
              return (
                <button
                  key={q.market}
                  onClick={() => onToggleLeg(buildLegFromMatch(match, q.market))}
                  className={`flat-press p-2 rounded-md border text-center cursor-pointer ${
                    selected
                      ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0]'
                      : 'bg-[#F8FAFC] text-[#05080B] border-[#CBD5E1] hover:border-[#00B4F0]'
                  }`}
                >
                  <div className="font-sport text-xs font-bold leading-none">{q.label}</div>
                  <div className="font-mono text-xs font-extrabold mt-1 tabular-nums">
                    {q.prob}%
                  </div>
                  <div className="font-mono text-[10px] text-[#475569] tabular-nums">
                    @{q.odds.toFixed(2)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};

import React, { useState, useMemo, useEffect } from 'react';
import { Search, Crosshair } from 'lucide-react';
import type { Match, SlipLeg, SlipMarket } from '../types/predictor';
import { computeMatchMarkets, buildLegFromMatch } from '../utils/predictionEngine';
import { ClubCrest, InteractiveTacticalPitch } from './SportsVisuals';

interface MatchExplorerProps {
  matches: Match[];
  leagues: { name: string; matchesCount: number }[];
  slipLegs: SlipLeg[];
  onToggleLeg: (leg: SlipLeg) => void;
}

export const MatchExplorer: React.FC<MatchExplorerProps> = ({
  matches,
  leagues,
  slipLegs,
  onToggleLeg,
}) => {
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [outcomeFilter, setOutcomeFilter] = useState<
    'ALL' | 'UPCOMING' | 'CORRECT' | 'EXACT' | 'VALUE'
  >('ALL');
  const [visibleCount, setVisibleCount] = useState<number>(30);
  const [spotlightId, setSpotlightId] = useState<string | null>(null);

  const upcomingCount = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').length,
    [matches]
  );

  const filteredMatches = useMemo(() => {
    return matches.filter(m => {
      if (selectedLeague !== 'ALL' && m.league !== selectedLeague) return false;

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
          if (!m.realScore || m.realHomeGoals === null || m.realAwayGoals === null) return false;
          const realOutcome =
            m.realHomeGoals > m.realAwayGoals ? 1 : m.realHomeGoals === m.realAwayGoals ? 2 : 3;

          if (outcomeFilter === 'CORRECT' && m.outcomePred !== realOutcome) return false;
          if (
            outcomeFilter === 'EXACT' &&
            m.realScore !== m.scorePred1 &&
            m.realScore !== m.scorePred2
          ) {
            return false;
          }
        }
      }

      return true;
    });
  }, [matches, selectedLeague, searchQuery, outcomeFilter]);

  useEffect(() => {
    if (!spotlightId && filteredMatches.length > 0) {
      setSpotlightId(filteredMatches[0].id);
    }
  }, [filteredMatches, spotlightId]);

  const spotlightMatch = useMemo(() => {
    return (
      filteredMatches.find(m => m.id === spotlightId) ||
      filteredMatches[0] ||
      matches[0] ||
      null
    );
  }, [filteredMatches, matches, spotlightId]);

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

  const exactScores = useMemo(() => {
    return finished.filter(m => m.realScore === m.scorePred1 || m.realScore === m.scorePred2)
      .length;
  }, [finished]);

  const accuracyPct = finished.length
    ? Math.round((correctOutcomes / finished.length) * 1000) / 10
    : 0;
  const exactScorePct = finished.length
    ? Math.round((exactScores / finished.length) * 1000) / 10
    : 0;

  return (
    <div className="space-y-6 animate-flat-reveal">
      {/* Interactive Matchday Tactical Pitch + Crisp White Spotlight */}
      <InteractiveTacticalPitch
        match={spotlightMatch}
        slipLegs={slipLegs}
        onToggleLeg={onToggleLeg}
      />

      {/* Flat Mixed KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4">
          <div className="text-xs font-medium text-[#94A3B8]">Total Fixtures</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-white tabular-nums">
              {matches.length.toLocaleString()}
            </span>
            <span className="text-xs text-[#00B4F0] font-mono tabular-nums">
              {upcomingCount} upcoming
            </span>
          </div>
        </div>

        <div className="bg-white text-[#05080B] border border-[#E2E8F0] rounded-lg p-4">
          <div className="text-xs font-semibold text-[#475569]">Outcome Accuracy</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-[#05080B] tabular-nums">
              {accuracyPct}%
            </span>
            <span className="text-xs text-[#00B4F0] font-mono font-bold tabular-nums">
              {correctOutcomes}/{finished.length}
            </span>
          </div>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4">
          <div className="text-xs font-medium text-[#94A3B8]">Dual Scoreline Hit</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-[#00B4F0] tabular-nums">
              {exactScorePct}%
            </span>
            <span className="text-xs text-[#94A3B8]">top 2 lines</span>
          </div>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4">
          <div className="text-xs font-medium text-[#94A3B8]">Poisson Goal Engine</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-white">O/U 0.5–3.5</span>
            <span className="text-xs text-[#00B4F0] font-mono">λ xG</span>
          </div>
        </div>
      </div>

      {/* Filter and Search Toolbar */}
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-3 text-[#94A3B8]" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search teams or leagues (e.g. Chelsea, Arsenal, Real Madrid)..."
              className="w-full pl-10 pr-4 py-2 text-xs bg-[#05080B] border border-[#1A2B3A] rounded-md text-white placeholder-[#64748B] focus:outline-none focus:border-[#00B4F0] transition-colors"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            {(
              [
                { id: 'ALL', label: 'All Results' },
                { id: 'UPCOMING', label: `Upcoming (${upcomingCount})` },
                { id: 'CORRECT', label: 'Outcome Won' },
                { id: 'EXACT', label: 'Exact Hit' },
                { id: 'VALUE', label: '+EV Value' },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                onClick={() => setOutcomeFilter(tab.id)}
                className={`flat-press px-3 py-2 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer border ${
                  outcomeFilter === tab.id
                    ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0]'
                    : 'bg-[#05080B] text-[#94A3B8] hover:text-white border-[#1A2B3A]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* League Selector */}
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-1">
          <button
            onClick={() => setSelectedLeague('ALL')}
            className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer border ${
              selectedLeague === 'ALL'
                ? 'bg-white text-[#05080B] border-white'
                : 'bg-[#05080B] text-[#94A3B8] hover:text-white border-[#1A2B3A]'
            }`}
          >
            All Leagues ({matches.length})
          </button>
          {leagues.map(l => (
            <button
              key={l.name}
              onClick={() => setSelectedLeague(l.name)}
              className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer border ${
                selectedLeague === l.name
                  ? 'bg-white text-[#05080B] border-white'
                  : 'bg-[#05080B] text-[#94A3B8] hover:text-white border-[#1A2B3A]'
              }`}
            >
              {l.name} ({l.matchesCount})
            </button>
          ))}
        </div>
      </div>

      {/* Match Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredMatches.slice(0, visibleCount).map(m => {
          const rh = m.realHomeGoals;
          const ra = m.realAwayGoals;
          const hasReal = rh !== null && ra !== null;
          const realOutcome = hasReal ? (rh! > ra! ? 1 : rh! === ra! ? 2 : 3) : null;
          const isCorrectOutcome = hasReal && m.outcomePred === realOutcome;
          const isExactScore =
            hasReal && (m.realScore === m.scorePred1 || m.realScore === m.scorePred2);

          const mkts = computeMatchMarkets(m);
          const activeLeg = slipLegs.find(l => l.matchId === m.id);
          const isSpotlit = spotlightMatch?.id === m.id;

          const homeEV = (mkts.homeWin / 100) * m.odds.home - 1;
          const drawEV = (mkts.draw / 100) * m.odds.draw - 1;
          const awayEV = (mkts.awayWin / 100) * m.odds.away - 1;

          const goalLines: {
            line: string;
            overMarket: SlipMarket;
            overProb: number;
            underMarket: SlipMarket;
            underProb: number;
          }[] = [
            {
              line: '0.5',
              overMarket: 'OVER_05',
              overProb: mkts.over05,
              underMarket: 'UNDER_05',
              underProb: mkts.under05,
            },
            {
              line: '1.5',
              overMarket: 'OVER_15',
              overProb: mkts.over15,
              underMarket: 'UNDER_15',
              underProb: mkts.under15,
            },
            {
              line: '2.5',
              overMarket: 'OVER_25',
              overProb: mkts.over25,
              underMarket: 'UNDER_25',
              underProb: mkts.under25,
            },
            {
              line: '3.5',
              overMarket: 'OVER_35',
              overProb: mkts.over35,
              underMarket: 'UNDER_35',
              underProb: mkts.under35,
            },
          ];

          return (
            <article
              key={m.id}
              className={`flat-hover-lift bg-[#0E1A24] border rounded-lg p-4 flex flex-col justify-between gap-3 ${
                activeLeg
                  ? 'border-[#00B4F0]'
                  : isSpotlit
                  ? 'border-white/40'
                  : 'border-[#1A2B3A]'
              }`}
            >
              <div className="space-y-3">
                {/* Quiet Metadata Header (Zero Pills) */}
                <div className="flex items-center justify-between text-xs pb-2.5 border-b border-[#1A2B3A]">
                  <div className="flex items-center gap-1.5 text-[#94A3B8] truncate">
                    <span className="font-semibold text-[#00B4F0] truncate">{m.league}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums shrink-0">{m.date}</span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => setSpotlightId(m.id)}
                      title="Inspect match on Tactical Pitch"
                      className={`text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                        isSpotlit ? 'text-[#00B4F0]' : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      <Crosshair className="w-3 h-3" />
                      Pitch
                    </button>
                    <span
                      className={`text-[11px] font-mono font-bold ${
                        hasReal
                          ? isExactScore || isCorrectOutcome
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                          : 'text-[#00B4F0]'
                      }`}
                    >
                      {hasReal
                        ? isExactScore
                          ? 'Exact Hit'
                          : isCorrectOutcome
                          ? 'Won'
                          : 'Miss'
                        : 'Upcoming'}
                    </span>
                  </div>
                </div>

                {/* Teams with Club Crests */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ClubCrest name={m.homeTeam} size="sm" variant="home" />
                      <span className="font-sport text-lg font-bold text-white truncate">
                        {m.homeTeam}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-mono text-[#94A3B8] tabular-nums">
                        λ {m.homeGoalsPred}
                      </span>
                      {hasReal && (
                        <span className="font-sport text-2xl font-extrabold text-white w-5 text-right tabular-nums">
                          {rh}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ClubCrest name={m.awayTeam} size="sm" variant="away" />
                      <span className="font-sport text-lg font-bold text-white truncate">
                        {m.awayTeam}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-mono text-[#94A3B8] tabular-nums">
                        λ {m.awayGoalsPred}
                      </span>
                      {hasReal && (
                        <span className="font-sport text-2xl font-extrabold text-white w-5 text-right tabular-nums">
                          {ra}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Model Forecast Line (Clean Divider, No Nested Card) */}
                <div className="pt-2 border-t border-[#1A2B3A] flex items-center justify-between text-xs">
                  <span className="text-[#94A3B8]">
                    Forecast:{' '}
                    <strong className="text-white">
                      {m.outcomePred === 1 ? 'Home' : m.outcomePred === 2 ? 'Draw' : 'Away'}
                    </strong>
                  </span>
                  <span className="font-mono font-bold text-[#00B4F0] tabular-nums">
                    {m.scorePred1} <span className="text-[#64748B] font-normal">({m.scorePred2})</span>
                  </span>
                </div>

                {/* Flat 1X2 Probability Bar */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#94A3B8]">
                    <span className="text-[#00B4F0]">1: {mkts.homeWin}%</span>
                    <span>X: {mkts.draw}%</span>
                    <span className="text-white">2: {mkts.awayWin}%</span>
                  </div>
                  <div className="h-1.5 w-full bg-[#05080B] overflow-hidden flex">
                    <div style={{ width: `${mkts.homeWin}%` }} className="bg-[#00B4F0] h-full" />
                    <div style={{ width: `${mkts.draw}%` }} className="bg-[#475569] h-full" />
                    <div style={{ width: `${mkts.awayWin}%` }} className="bg-white h-full" />
                  </div>
                </div>

                {/* Over / Under Goal Lines 0.5 -> 3.5 */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
                    <span>Over / Under (0.5 – 3.5)</span>
                    <span className="font-mono tabular-nums">Σλ {mkts.totalLambda.toFixed(2)}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    {goalLines.map(gl => {
                      const overSelected = activeLeg?.market === gl.overMarket;
                      const underSelected = activeLeg?.market === gl.underMarket;
                      return (
                        <div
                          key={gl.line}
                          className="grid grid-cols-2 gap-1 bg-[#05080B] p-1 rounded-md border border-[#1A2B3A]"
                        >
                          <button
                            onClick={() => onToggleLeg(buildLegFromMatch(m, gl.overMarket))}
                            title={`Over ${gl.line} Goals @${mkts.odds[gl.overMarket].toFixed(2)}`}
                            className={`flat-press px-1.5 py-1 rounded text-left cursor-pointer ${
                              overSelected
                                ? 'bg-[#00B4F0] text-[#05080B] font-bold'
                                : gl.overProb >= 85
                                ? 'text-[#00B4F0] hover:bg-[#0E1A24]'
                                : 'text-[#CBD5E1] hover:bg-[#0E1A24]'
                            }`}
                          >
                            <div className="flex items-center justify-between font-mono tabular-nums">
                              <span className="font-bold">O{gl.line}</span>
                              <span>{gl.overProb}%</span>
                            </div>
                          </button>

                          <button
                            onClick={() => onToggleLeg(buildLegFromMatch(m, gl.underMarket))}
                            title={`Under ${gl.line} Goals @${mkts.odds[gl.underMarket].toFixed(2)}`}
                            className={`flat-press px-1.5 py-1 rounded text-left cursor-pointer ${
                              underSelected
                                ? 'bg-[#00B4F0] text-[#05080B] font-bold'
                                : gl.underProb >= 85
                                ? 'text-white hover:bg-[#0E1A24]'
                                : 'text-[#94A3B8] hover:bg-[#0E1A24] hover:text-white'
                            }`}
                          >
                            <div className="flex items-center justify-between font-mono tabular-nums">
                              <span className="font-bold">U{gl.line}</span>
                              <span>{gl.underProb}%</span>
                            </div>
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Double Chance & BTTS */}
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    {(
                      [
                        { mkt: 'DC_1X', label: '1X', prob: mkts.dc1X },
                        { mkt: 'DC_X2', label: 'X2', prob: mkts.dcX2 },
                        { mkt: 'BTTS', label: 'BTTS', prob: mkts.btts },
                      ] as const
                    ).map(item => {
                      const sel = activeLeg?.market === item.mkt;
                      return (
                        <button
                          key={item.mkt}
                          onClick={() => onToggleLeg(buildLegFromMatch(m, item.mkt))}
                          className={`flat-press px-2 py-1 rounded-md border flex items-center justify-between font-mono tabular-nums cursor-pointer ${
                            sel
                              ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0] font-bold'
                              : 'bg-[#05080B] border-[#1A2B3A] text-[#CBD5E1] hover:border-[#00B4F0]'
                          }`}
                        >
                          <span className="font-bold">{item.label}</span>
                          <span>{item.prob}%</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live SoccerData xG / Shots line when available */}
                {(m.realXG || m.matchStats?.homeShots !== undefined || m.venue) && (
                  <div className="pt-2 border-t border-[#1A2B3A] text-[11px] text-[#94A3B8] flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                    {m.realXG && m.realXG.home !== null && m.realXG.away !== null && (
                      <span>
                        xG <strong className="text-[#00B4F0]">{m.realXG.home}-{m.realXG.away}</strong>
                      </span>
                    )}
                    {m.matchStats?.homeShots !== undefined &&
                      m.matchStats?.awayShots !== undefined && (
                        <span>
                          Shots{' '}
                          <strong className="text-white">
                            {m.matchStats.homeShots}-{m.matchStats.awayShots}
                          </strong>
                        </span>
                      )}
                    {m.venue && <span className="font-sans truncate">{m.venue}</span>}
                  </div>
                )}
              </div>

              {/* Bottom 1X2 Odds Bar */}
              <div className="pt-2.5 border-t border-[#1A2B3A] flex items-center justify-between text-xs">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => onToggleLeg(buildLegFromMatch(m, 'HOME_WIN'))}
                    className={`flat-press px-2 py-1 rounded font-mono tabular-nums cursor-pointer border ${
                      activeLeg?.market === 'HOME_WIN'
                        ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0] font-bold'
                        : homeEV > 0.08
                        ? 'bg-white text-[#05080B] border-white font-bold'
                        : 'bg-[#05080B] text-[#CBD5E1] border-[#1A2B3A] hover:border-[#00B4F0]'
                    }`}
                  >
                    1 · {m.odds.home.toFixed(2)}
                  </button>
                  <button
                    onClick={() => onToggleLeg(buildLegFromMatch(m, 'DRAW'))}
                    className={`flat-press px-2 py-1 rounded font-mono tabular-nums cursor-pointer border ${
                      activeLeg?.market === 'DRAW'
                        ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0] font-bold'
                        : drawEV > 0.08
                        ? 'bg-white text-[#05080B] border-white font-bold'
                        : 'bg-[#05080B] text-[#CBD5E1] border-[#1A2B3A] hover:border-[#00B4F0]'
                    }`}
                  >
                    X · {m.odds.draw.toFixed(2)}
                  </button>
                  <button
                    onClick={() => onToggleLeg(buildLegFromMatch(m, 'AWAY_WIN'))}
                    className={`flat-press px-2 py-1 rounded font-mono tabular-nums cursor-pointer border ${
                      activeLeg?.market === 'AWAY_WIN'
                        ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0] font-bold'
                        : awayEV > 0.08
                        ? 'bg-white text-[#05080B] border-white font-bold'
                        : 'bg-[#05080B] text-[#CBD5E1] border-[#1A2B3A] hover:border-[#00B4F0]'
                    }`}
                  >
                    2 · {m.odds.away.toFixed(2)}
                  </button>
                </div>

                {(homeEV > 0.08 || awayEV > 0.08 || drawEV > 0.08) && (
                  <span className="font-mono text-[11px] font-bold text-[#00B4F0]">+EV Edge</span>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {visibleCount < filteredMatches.length && (
        <div className="flex justify-center pt-2">
          <button
            onClick={() => setVisibleCount(prev => prev + 30)}
            className="flat-press px-6 py-2.5 text-xs font-bold bg-[#0E1A24] hover:bg-white hover:text-[#05080B] text-white rounded-md border border-[#1A2B3A] cursor-pointer"
          >
            Load More Matches ({filteredMatches.length - visibleCount} remaining)
          </button>
        </div>
      )}
    </div>
  );
};

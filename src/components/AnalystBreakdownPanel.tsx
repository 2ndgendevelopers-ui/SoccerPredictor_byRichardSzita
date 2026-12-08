import React, { useState, useEffect, useMemo } from 'react';
import {
  Activity,
  Sparkles,
  Save,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  TrendingUp,
  Sliders,
  Globe,
  ExternalLink,
} from 'lucide-react';
import type {
  AnalystContextOverride,
  GeminiAnalystBrief,
  Match,
  MatchStakes,
  Team,
  ThreePillarMatchAnalysis,
} from '../types/predictor';
import {
  analyzeMatchThreePillars,
  createDefaultContextOverride,
} from '../utils/threePillarEngine';
import {
  loadAnalystContextOverride,
  saveAnalystContextOverride,
} from '../services/firebase';
import { SkeletonBlock } from './SkeletonLoaders';

interface AnalystBreakdownPanelProps {
  match: Match;
  allMatches: Match[];
  teams: Team[];
}

const STAKES_OPTIONS: { value: MatchStakes; label: string }[] = [
  { value: 'STANDARD', label: 'Standard League Fixture' },
  { value: 'TITLE_RACE', label: 'Title Race Decider' },
  { value: 'UCL_SPOT', label: 'European / UCL Push' },
  { value: 'RELEGATION', label: 'Relegation Six-Pointer' },
  { value: 'DERBY', label: 'Local / Rivalry Derby' },
  { value: 'DEAD_RUBBER', label: 'Dead Rubber / Rotation Risk' },
];

export const AnalystBreakdownPanel: React.FC<AnalystBreakdownPanelProps> = ({
  match,
  allMatches,
  teams,
}) => {
  const [override, setOverride] = useState<AnalystContextOverride>(() =>
    createDefaultContextOverride(match)
  );
  const [analysis, setAnalysis] = useState<ThreePillarMatchAnalysis>(() =>
    analyzeMatchThreePillars(match, allMatches, teams)
  );
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [hasLocalEdits, setHasLocalEdits] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const [brief, setBrief] = useState<GeminiAnalystBrief | null>(null);
  const [isGeneratingBrief, setIsGeneratingBrief] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);

  const updateOverride = (
    updater: (prev: AnalystContextOverride) => AnalystContextOverride
  ) => {
    setHasLocalEdits(true);
    setOverride(updater);
  };

  useEffect(() => {
    let cancelled = false;
    const baseOverride = createDefaultContextOverride(match);
    setOverride(baseOverride);
    setHasLocalEdits(false);
    setBrief(null);
    setBriefError(null);
    setSaveNotice(null);

    const hydrate = async () => {
      const saved = await loadAnalystContextOverride(match.id).catch(() => null);
      if (cancelled) return;
      const effective = saved || baseOverride;
      setOverride(effective);

      // Instant local calculation while querying server/FastAPI gateway
      setAnalysis(analyzeMatchThreePillars(match, allMatches, teams, effective));

      try {
        const res = await fetch('/api/analyst/analyze-match', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ matchId: match.id, match, override: effective }),
        });
        if (!cancelled && res.ok) {
          const data = (await res.json()) as ThreePillarMatchAnalysis;
          if (data && data.pillarC) setAnalysis(data);
        }
      } catch {
        // Keep local TS parity result cleanly
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [match.id]);

  const livePreviewAnalysis = useMemo(
    () => analyzeMatchThreePillars(match, allMatches, teams, override),
    [match, allMatches, teams, override]
  );

  const displayed =
    !isRecalculating && hasLocalEdits && livePreviewAnalysis.matchId === match.id
      ? livePreviewAnalysis
      : analysis;

  const handleRecalculateAndSave = async () => {
    setIsRecalculating(true);
    setSaveNotice(null);
    try {
      const [persistRes, apiRes] = await Promise.all([
        saveAnalystContextOverride(override),
        fetch('/api/analyst/analyze-match', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ matchId: match.id, match, override }),
        }).catch(() => null),
      ]);

      if (apiRes && apiRes.ok) {
        const data = (await apiRes.json()) as ThreePillarMatchAnalysis;
        if (data && data.pillarC) setAnalysis(data);
      } else {
        setAnalysis(analyzeMatchThreePillars(match, allMatches, teams, override));
      }
      setHasLocalEdits(false);

      setSaveNotice(
        persistRes.persistedTo === 'firestore'
          ? 'Saved context to Firestore & recalculated'
          : 'Saved context to local cache & recalculated'
      );
    } finally {
      setIsRecalculating(false);
    }
  };

  const handleResetContext = () => {
    const fresh = createDefaultContextOverride(match);
    setHasLocalEdits(true);
    setOverride(fresh);
    setSaveNotice(null);
  };

  const handleGenerateBrief = async () => {
    setIsGeneratingBrief(true);
    setBriefError(null);
    try {
      const res = await fetch('/api/analyst/brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          match: {
            id: match.id,
            homeTeam: match.homeTeam,
            awayTeam: match.awayTeam,
            league: match.league,
            date: match.date,
            odds: match.odds,
          },
          analysis: displayed,
          override,
        }),
      });
      const raw = await res.text();
      let payload: unknown = null;
      try {
        payload = raw ? JSON.parse(raw) : null;
      } catch {
        payload = null;
      }
      if (!res.ok) {
        const err = payload as { error?: string } | null;
        throw new Error(err?.error || `Unable to generate brief (HTTP ${res.status}).`);
      }
      setBrief(payload as GeminiAnalystBrief);
    } catch (err: unknown) {
      setBriefError(
        err instanceof Error ? err.message : 'Unable to reach Gemini analyst service.'
      );
    } finally {
      setIsGeneratingBrief(false);
    }
  };

  const pA = displayed.pillarA;
  const pB = displayed.pillarB;
  const pC = displayed.pillarC;

  return (
    <div className="space-y-5">
      {/* Top Engine & Value Summary Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="bg-[#181714] border border-[#2B2822] rounded-2xl p-3.5">
          <span className="text-[#918C82] block">Dixon-Coles xG</span>
          <span className="font-sport text-lg font-extrabold text-white tabular-nums">
            {pC.expectedHomeGoals} – {pC.expectedAwayGoals}
          </span>
          <span className="text-[11px] font-mono text-[#757067] block tabular-nums">
            ρ = {displayed.rho}
          </span>
        </div>

        <div className="bg-[#181714] border border-[#2B2822] rounded-2xl p-3.5">
          <span className="text-[#918C82] block">Best Market Edge</span>
          <span
            className={`font-sport text-lg font-extrabold tabular-nums ${
              pB.bestValueEdgePct >= 3
                ? 'text-[#F7B02E]'
                : pB.bestValueEdgePct >= 0
                ? 'text-white'
                : 'text-rose-400'
            }`}
          >
            {pB.bestValueEdgePct > 0 ? `+${pB.bestValueEdgePct}%` : `${pB.bestValueEdgePct}%`}
          </span>
          <span className="text-[11px] font-mono text-[#918C82] block">
            {pB.bestValueMarket.replace('_', ' ')}
          </span>
        </div>

        <div className="bg-[#181714] border border-[#2B2822] rounded-2xl p-3.5">
          <span className="text-[#918C82] block">Confidence Tier</span>
          <span className="font-sport text-sm font-extrabold text-[#F7B02E] block mt-0.5">
            {displayed.confidenceTier.replace('_', ' ')}
          </span>
          <span className="text-[11px] font-mono text-[#918C82] block">
            {analysis.engineSource === 'python-fastapi' ? 'FastAPI ML' : 'TS Parity Engine'}
          </span>
        </div>

        <div className="bg-[#181714] border border-[#2B2822] rounded-2xl p-3.5">
          <span className="text-[#918C82] block">Rest Differential</span>
          <span className="font-sport text-lg font-extrabold text-white tabular-nums">
            {pB.homeRestDays}d vs {pB.awayRestDays}d
          </span>
          <span className="text-[11px] font-mono text-[#918C82] block">
            {pB.stakes.replace('_', ' ')}
          </span>
        </div>
      </div>

      {/* PILLAR A: Historical Underlying Quality & xG Regression */}
      <section className="bg-[#181714] border border-[#2B2822] rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B2822] pb-2.5">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#F7B02E]" />
            <h3 className="font-sport text-sm font-bold text-white">
              Pillar A · Underlying Quality, Home/Away Splits &amp; xG Regression
            </h3>
          </div>
          <span className="text-[11px] font-mono text-[#918C82] tabular-nums">
            {pA.matchesSampled} prior matches sampled
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {/* Home Team Split */}
          <div className="bg-[#12110E] border border-[#2B2822] rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-sport font-bold text-white">{match.homeTeam} (Home)</span>
              <span className="font-mono text-[#F7B02E] font-bold tabular-nums">
                Elo {pA.homeElo}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
              <div>
                <span className="text-[#757067] block">Home Att/Def</span>
                <span className="text-white font-bold">
                  {pA.homeAttack} / {pA.homeDefense}
                </span>
              </div>
              <div>
                <span className="text-[#757067] block">Rolling 5 xG</span>
                <span className="text-white font-bold">
                  {pA.homeRollingXG5} / {pA.homeRollingXGA5}
                </span>
              </div>
              <div>
                <span className="text-[#757067] block">G - xG (5gm)</span>
                <span
                  className={`font-bold ${
                    pA.homeGoalsDelta5 >= 0.35
                      ? 'text-amber-300'
                      : pA.homeGoalsDelta5 <= -0.35
                      ? 'text-[#F7B02E]'
                      : 'text-white'
                  }`}
                >
                  {pA.homeGoalsDelta5 > 0 ? `+${pA.homeGoalsDelta5}` : pA.homeGoalsDelta5}
                </span>
              </div>
            </div>
          </div>

          {/* Away Team Split */}
          <div className="bg-[#12110E] border border-[#2B2822] rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-sport font-bold text-white">{match.awayTeam} (Away)</span>
              <span className="font-mono text-[#F7B02E] font-bold tabular-nums">
                Elo {pA.awayElo}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
              <div>
                <span className="text-[#757067] block">Away Att/Def</span>
                <span className="text-white font-bold">
                  {pA.awayAttack} / {pA.awayDefense}
                </span>
              </div>
              <div>
                <span className="text-[#757067] block">Rolling 5 xG</span>
                <span className="text-white font-bold">
                  {pA.awayRollingXG5} / {pA.awayRollingXGA5}
                </span>
              </div>
              <div>
                <span className="text-[#757067] block">G - xG (5gm)</span>
                <span
                  className={`font-bold ${
                    pA.awayGoalsDelta5 >= 0.35
                      ? 'text-amber-300'
                      : pA.awayGoalsDelta5 <= -0.35
                      ? 'text-[#F7B02E]'
                      : 'text-white'
                  }`}
                >
                  {pA.awayGoalsDelta5 > 0 ? `+${pA.awayGoalsDelta5}` : pA.awayGoalsDelta5}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* PILLAR B: Pre-Match Context Editor & Market Value Edge */}
      <section className="bg-[#181714] border border-[#2B2822] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B2822] pb-2.5">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#F7B02E]" />
            <h3 className="font-sport text-sm font-bold text-white">
              Pillar B · Pre-Match Context Overrides &amp; Market Value Edge
            </h3>
          </div>
          <button
            type="button"
            onClick={handleResetContext}
            className="text-[11px] font-semibold text-[#918C82] hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset Defaults</span>
          </button>
        </div>

        {/* Model vs Market Implied Odds Comparison */}
        <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
          {[
            {
              label: 'Home (1)',
              model: pC.homeWinProb,
              implied: pB.impliedHome,
              edge: pB.valueEdgeHome,
              odds: match.odds?.home ?? 2.1,
            },
            {
              label: 'Draw (X)',
              model: pC.drawProb,
              implied: pB.impliedDraw,
              edge: pB.valueEdgeDraw,
              odds: match.odds?.draw ?? 3.4,
            },
            {
              label: 'Away (2)',
              model: pC.awayWinProb,
              implied: pB.impliedAway,
              edge: pB.valueEdgeAway,
              odds: match.odds?.away ?? 3.5,
            },
          ].map(row => (
            <div
              key={row.label}
              className="bg-[#12110E] border border-[#2B2822] rounded-xl p-3 space-y-1"
            >
              <div className="flex items-center justify-between text-[#918C82] text-[11px]">
                <span>{row.label}</span>
                <span>@{(Number.isFinite(row.odds) ? row.odds : 1.9).toFixed(2)}</span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-white font-bold">{row.model}%</span>
                <span
                  className={`text-[11px] font-extrabold ${
                    row.edge >= 3
                      ? 'text-[#F7B02E]'
                      : row.edge <= -3
                      ? 'text-rose-400'
                      : 'text-[#918C82]'
                  }`}
                >
                  {row.edge > 0 ? `+${row.edge}%` : `${row.edge}%`} EV
                </span>
              </div>
              <div className="text-[10px] text-[#757067]">Market implied {row.implied}%</div>
            </div>
          ))}
        </div>

        {/* Interactive Rest, Travel, Stakes & Opening Line Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="space-y-1">
            <label className="text-[11px] text-[#918C82] font-semibold block">
              Home Rest Days
            </label>
            <input
              type="number"
              min="1"
              max="30"
              value={override.homeRestDays ?? pB.homeRestDays}
              onChange={e =>
                updateOverride(prev => ({
                  ...prev,
                  homeRestDays: e.target.value ? parseInt(e.target.value, 10) : null,
                }))
              }
              className="w-full px-3 py-2 rounded-xl bg-[#12110E] border border-[#2B2822] text-white font-mono text-xs focus:outline-none focus:border-[#F7B02E]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#918C82] font-semibold block">
              Away Rest Days
            </label>
            <input
              type="number"
              min="1"
              max="30"
              value={override.awayRestDays ?? pB.awayRestDays}
              onChange={e =>
                updateOverride(prev => ({
                  ...prev,
                  awayRestDays: e.target.value ? parseInt(e.target.value, 10) : null,
                }))
              }
              className="w-full px-3 py-2 rounded-xl bg-[#12110E] border border-[#2B2822] text-white font-mono text-xs focus:outline-none focus:border-[#F7B02E]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#918C82] font-semibold block">
              Match Stakes
            </label>
            <select
              value={override.stakes}
              onChange={e =>
                updateOverride(prev => ({
                  ...prev,
                  stakes: e.target.value as MatchStakes,
                }))
              }
              className="w-full px-3 py-2 rounded-xl bg-[#12110E] border border-[#2B2822] text-white text-xs focus:outline-none focus:border-[#F7B02E]"
            >
              {STAKES_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Positional Key Lineup / Injury Toggles */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="bg-[#12110E] border border-[#2B2822] rounded-xl p-3 space-y-2">
            <span className="text-[11px] font-bold text-white block">
              {match.homeTeam} Key Absences
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { key: 'homeMissingStriker', label: 'Striker (-13%)' },
                  { key: 'homeMissingMidfield', label: 'Midfield Anchor' },
                  { key: 'homeMissingDefense', label: 'CB / Backline' },
                  { key: 'homeMissingGk', label: 'Starting GK' },
                ] as const
              ).map(item => {
                const active = override[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() =>
                      updateOverride(prev => ({ ...prev, [item.key]: !prev[item.key] }))
                    }
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold text-left cursor-pointer transition-colors ${
                      active
                        ? 'bg-amber-400/20 border-amber-400 text-amber-200'
                        : 'bg-[#181714] border-[#2B2822] text-[#918C82] hover:text-white'
                    }`}
                  >
                    {active ? 'OUT · ' : ''}
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-[#12110E] border border-[#2B2822] rounded-xl p-3 space-y-2">
            <span className="text-[11px] font-bold text-white block">
              {match.awayTeam} Key Absences
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { key: 'awayMissingStriker', label: 'Striker (-13%)' },
                  { key: 'awayMissingMidfield', label: 'Midfield Anchor' },
                  { key: 'awayMissingDefense', label: 'CB / Backline' },
                  { key: 'awayMissingGk', label: 'Starting GK' },
                ] as const
              ).map(item => {
                const active = override[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() =>
                      updateOverride(prev => ({ ...prev, [item.key]: !prev[item.key] }))
                    }
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold text-left cursor-pointer transition-colors ${
                      active
                        ? 'bg-amber-400/20 border-amber-400 text-amber-200'
                        : 'bg-[#181714] border-[#2B2822] text-[#918C82] hover:text-white'
                    }`}
                  >
                    {active ? 'OUT · ' : ''}
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Travel Fatigue & Opening Line Movement */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-[#918C82]">
              <span>Away Travel Fatigue</span>
              <span className="font-mono text-[#F7B02E] font-bold tabular-nums">
                {Math.round(override.awayTravelFatigue * 100)}%
              </span>
            </div>
            <input
              type="range"
              min="0"
              max="1"
              step="0.1"
              value={override.awayTravelFatigue}
              onChange={e =>
                updateOverride(prev => ({
                  ...prev,
                  awayTravelFatigue: parseFloat(e.target.value),
                }))
              }
              className="w-full accent-[#F7B02E] cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#918C82] font-semibold block">
              Opening Home Odds (Line Move)
            </label>
            <input
              type="number"
              step="0.01"
              min="1.01"
              value={override.openingOddsHome ?? ''}
              onChange={e =>
                updateOverride(prev => ({
                  ...prev,
                  openingOddsHome: e.target.value ? parseFloat(e.target.value) : null,
                }))
              }
              placeholder={`Current @${(Number.isFinite(match.odds?.home) ? match.odds.home : 2.1).toFixed(2)}`}
              className="w-full px-3 py-1.5 rounded-xl bg-[#12110E] border border-[#2B2822] text-white font-mono text-xs focus:outline-none focus:border-[#F7B02E]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#918C82] font-semibold block">
              Analyst Note
            </label>
            <input
              type="text"
              maxLength={500}
              value={override.analystNote ?? ''}
              onChange={e =>
                updateOverride(prev => ({ ...prev, analystNote: e.target.value }))
              }
              placeholder="e.g. Heavy rain or confirmed rotation..."
              className="w-full px-3 py-1.5 rounded-xl bg-[#12110E] border border-[#2B2822] text-white text-xs focus:outline-none focus:border-[#F7B02E]"
            />
          </div>
        </div>

        {/* Active Context Signals + Save Action */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#2B2822]">
          <div className="text-[11px] text-[#CEC9BE] flex-1 min-w-[200px]">
            {pB.keyFactors.length > 0
              ? pB.keyFactors.join(' · ')
              : 'Standard baseline context active.'}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {saveNotice && (
              <span className="text-[11px] text-[#F7B02E] font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {saveNotice}
              </span>
            )}
            <button
              type="button"
              disabled={isRecalculating}
              onClick={handleRecalculateAndSave}
              className="flat-press px-4 py-2 rounded-full bg-[#F7B02E] hover:bg-[#FFC857] text-[#0D0C0A] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isRecalculating ? 'Saving...' : 'Recalculate & Save Context'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* PILLAR C: Dixon-Coles Scorelines + Server-Side Gemini Analyst Brief */}
      <section className="bg-[#181714] border border-[#2B2822] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2B2822] pb-2.5">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#F7B02E]" />
            <h3 className="font-sport text-sm font-bold text-white">
              Pillar C · Dixon-Coles Scorelines &amp; Gemini Analyst Brief
            </h3>
          </div>

          <button
            type="button"
            disabled={isGeneratingBrief}
            onClick={handleGenerateBrief}
            className="flat-press px-4 py-2 rounded-full bg-[#12110E] hover:bg-[#F7B02E] hover:text-[#0D0C0A] text-[#F7B02E] border border-[#F7B02E]/50 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {isGeneratingBrief ? 'Synthesizing 3 Pillars...' : 'Generate Gemini Analyst Brief'}
            </span>
          </button>
        </div>

        {/* Top Dixon-Coles Exact Scorelines & Goal Lines */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono tabular-nums">
          {pC.topScores.map((sc, idx) => (
            <div
              key={sc.score}
              className={`rounded-xl p-2.5 border text-center ${
                idx === 0
                  ? 'bg-[#F7B02E]/15 border-[#F7B02E] text-white'
                  : 'bg-[#12110E] border-[#2B2822] text-[#CEC9BE]'
              }`}
            >
              <span className="font-sport text-base font-extrabold block">{sc.score}</span>
              <span className="text-[11px] text-[#F7B02E] font-bold">{sc.prob}%</span>
            </div>
          ))}
        </div>

        {isGeneratingBrief && (
          <div className="bg-[#12110E] border border-[#2B2822] rounded-xl p-4 space-y-2.5">
            <SkeletonBlock className="w-64 h-4 rounded-full" />
            <SkeletonBlock className="w-full h-3.5 rounded-full" />
            <SkeletonBlock className="w-5/6 h-3.5 rounded-full" />
          </div>
        )}

        {briefError && (
          <div className="bg-rose-950/40 border border-rose-500/40 rounded-xl p-3 text-xs text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{briefError}</span>
          </div>
        )}

        {brief && !isGeneratingBrief && (
          <div className="bg-[#12110E] border border-[#2B2822] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-sport text-base font-bold text-white">{brief.headline}</h4>
              <span className="px-3 py-1 rounded-full bg-[#F7B02E] text-[#0D0C0A] font-mono text-[11px] font-extrabold">
                {brief.verdict.replace('_', ' ')} · {brief.recommendedMarket}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-[#F7B02E] block">Key Drivers</span>
                <ul className="space-y-1 text-[#CEC9BE]">
                  {brief.keyDrivers.map((d, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#F7B02E] shrink-0 mt-0.5" />
                      <span>{d}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-amber-300 block">Risk Warnings</span>
                <ul className="space-y-1 text-[#CEC9BE]">
                  {brief.riskWarnings.map((w, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {brief.groundingSummary && (
              <div className="pt-2.5 border-t border-[#2B2822] space-y-1.5 text-xs">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#F7B02E]">
                  <Globe className="w-3.5 h-3.5" />
                  <span>Live Search Grounding</span>
                </div>
                <p className="text-[#CEC9BE] leading-relaxed">{brief.groundingSummary}</p>
                {brief.sources && brief.sources.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[10px]">
                    <span className="text-[#757067] font-mono uppercase">Sources:</span>
                    {brief.sources.slice(0, 4).map((src, idx) => (
                      <a
                        key={idx}
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#F7B02E] hover:underline truncate max-w-[200px]"
                      >
                        <span className="truncate">{src.title}</span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};

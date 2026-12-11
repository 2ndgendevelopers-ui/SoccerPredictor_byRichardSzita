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
  sectionFocus?: 'MATCH' | 'ODDS' | 'H2H';
}

const STAKES_OPTIONS: { value: MatchStakes; label: string }[] = [
  { value: 'STANDARD', label: 'Standard League Fixture' },
  { value: 'TITLE_RACE', label: 'Title Race Decider' },
  { value: 'UCL_SPOT', label: 'European / UCL Push' },
  { value: 'RELEGATION', label: 'Relegation Six-Pointer' },
  { value: 'DERBY', label: 'Local / Rivalry Derby' },
  { value: 'DEAD_RUBBER', label: 'Dead Rubber / Rotation Risk' },
];

// Screen 2 Style Split Horizontal Comparison Stat Row (#111214 black left vs #D6FA3B lime right)
const ComparisonBarRow: React.FC<{
  label: string;
  leftDisplay: string | number;
  rightDisplay: string | number;
  leftNumeric: number;
  rightNumeric: number;
}> = ({ label, leftDisplay, rightDisplay, leftNumeric, rightNumeric }) => {
  const total = Math.max(0.01, Math.abs(leftNumeric) + Math.abs(rightNumeric));
  const leftSharePct = Math.max(8, Math.min(92, Math.round((Math.abs(leftNumeric) / total) * 100)));
  const rightSharePct = Math.max(8, 100 - leftSharePct);

  return (
    <div className="grid grid-cols-[minmax(88px,1.1fr)_auto_minmax(80px,1.6fr)_auto] items-center gap-2.5 text-xs">
      <span className="text-[11px] font-medium text-[#7A7F87] truncate">{label}</span>

      <span className="font-mono text-xs font-extrabold text-[#111214] tabular-nums text-right min-w-[36px]">
        {leftDisplay}
      </span>

      <div className="h-1.5 rounded-full bg-[#ECEEF2] overflow-hidden flex items-center gap-0.5">
        <div
          className="h-full rounded-l-full bg-[#111214] transition-all duration-300"
          style={{ width: `${leftSharePct}%` }}
        />
        <div
          className="h-full rounded-r-full bg-[#D6FA3B] transition-all duration-300"
          style={{ width: `${rightSharePct}%` }}
        />
      </div>

      <span className="font-mono text-xs font-extrabold text-[#111214] tabular-nums text-left min-w-[36px]">
        {rightDisplay}
      </span>
    </div>
  );
};

export const AnalystBreakdownPanel: React.FC<AnalystBreakdownPanelProps> = ({
  match,
  allMatches,
  teams,
  sectionFocus = 'MATCH',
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
    <div className="flex flex-col gap-4">
      {/* Screen 2 Comparison Statistics Card (Shown immediately at top in Match view) */}
      <section className={`bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3.5 shadow-[0_6px_20px_rgba(17,18,20,0.03)] ${sectionFocus === 'ODDS' ? 'order-3' : 'order-1'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#111214]" />
            <h3 className="font-sport text-base font-extrabold text-[#111214]">
              Statistics
            </h3>
          </div>
          <span className="text-[11px] font-mono text-[#9CA3AF] tabular-nums">
            {pA.matchesSampled} prior matches
          </span>
        </div>

        <div className="space-y-3">
          <ComparisonBarRow
            label="Win Share"
            leftDisplay={`${pC.homeWinProb}%`}
            rightDisplay={`${pC.awayWinProb}%`}
            leftNumeric={pC.homeWinProb}
            rightNumeric={pC.awayWinProb}
          />
          <ComparisonBarRow
            label="ELO Rating"
            leftDisplay={pA.homeElo}
            rightDisplay={pA.awayElo}
            leftNumeric={pA.homeElo}
            rightNumeric={pA.awayElo}
          />
          <ComparisonBarRow
            label="Attack Strength"
            leftDisplay={pA.homeAttack}
            rightDisplay={pA.awayAttack}
            leftNumeric={pA.homeAttack}
            rightNumeric={pA.awayAttack}
          />
          <ComparisonBarRow
            label="Defense Rating"
            leftDisplay={pA.homeDefense}
            rightDisplay={pA.awayDefense}
            leftNumeric={pA.homeDefense}
            rightNumeric={pA.awayDefense}
          />
          <ComparisonBarRow
            label="Rolling 5 xG"
            leftDisplay={pA.homeRollingXG5}
            rightDisplay={pA.awayRollingXG5}
            leftNumeric={pA.homeRollingXG5}
            rightNumeric={pA.awayRollingXG5}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2">
          <div className="bg-[#F6F7F9] border border-[#ECEEF2] rounded-xl p-3 flex items-center justify-between">
            <span className="font-semibold text-[#111214]">{match.homeTeam} G - xG (5gm)</span>
            <span
              className={`font-mono font-bold tabular-nums ${
                pA.homeGoalsDelta5 >= 0.35
                  ? 'text-[#D97706]'
                  : pA.homeGoalsDelta5 <= -0.35
                  ? 'text-[#16A34A]'
                  : 'text-[#111214]'
              }`}
            >
              {pA.homeGoalsDelta5 > 0 ? `+${pA.homeGoalsDelta5}` : pA.homeGoalsDelta5}
            </span>
          </div>

          <div className="bg-[#F6F7F9] border border-[#ECEEF2] rounded-xl p-3 flex items-center justify-between">
            <span className="font-semibold text-[#111214]">{match.awayTeam} G - xG (5gm)</span>
            <span
              className={`font-mono font-bold tabular-nums ${
                pA.awayGoalsDelta5 >= 0.35
                  ? 'text-[#D97706]'
                  : pA.awayGoalsDelta5 <= -0.35
                  ? 'text-[#16A34A]'
                  : 'text-[#111214]'
              }`}
            >
              {pA.awayGoalsDelta5 > 0 ? `+${pA.awayGoalsDelta5}` : pA.awayGoalsDelta5}
            </span>
          </div>
        </div>
      </section>

      {/* Engine & Value Summary Strip */}
      <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs ${sectionFocus === 'ODDS' ? 'order-2' : 'order-2'}`}>
        <div className="bg-white border border-[#ECEEF2] rounded-2xl p-3.5 shadow-xs">
          <span className="text-[#7A7F87] block">Dixon-Coles xG</span>
          <span className="font-sport text-lg font-extrabold text-[#111214] tabular-nums">
            {pC.expectedHomeGoals} – {pC.expectedAwayGoals}
          </span>
          <span className="text-[11px] font-mono text-[#9CA3AF] block tabular-nums">
            ρ = {displayed.rho}
          </span>
        </div>

        <div className="bg-white border border-[#ECEEF2] rounded-2xl p-3.5 shadow-xs">
          <span className="text-[#7A7F87] block">Best Market Edge</span>
          <span
            className={`font-sport text-lg font-extrabold tabular-nums ${
              pB.bestValueEdgePct >= 3
                ? 'text-[#16A34A]'
                : pB.bestValueEdgePct >= 0
                ? 'text-[#111214]'
                : 'text-[#EF4444]'
            }`}
          >
            {pB.bestValueEdgePct > 0 ? `+${pB.bestValueEdgePct}%` : `${pB.bestValueEdgePct}%`}
          </span>
          <span className="text-[11px] font-mono text-[#9CA3AF] block">
            {pB.bestValueMarket.replace('_', ' ')}
          </span>
        </div>

        <div className="bg-white border border-[#ECEEF2] rounded-2xl p-3.5 shadow-xs">
          <span className="text-[#7A7F87] block">Confidence Tier</span>
          <span className="font-sport text-xs font-extrabold text-[#111214] bg-[#D6FA3B] inline-block px-2.5 py-0.5 rounded-full mt-1">
            {displayed.confidenceTier.replace('_', ' ')}
          </span>
          <span className="text-[11px] font-mono text-[#9CA3AF] block mt-0.5">
            {analysis.engineSource === 'python-fastapi' ? 'FastAPI ML' : 'TS Parity Engine'}
          </span>
        </div>

        <div className="bg-white border border-[#ECEEF2] rounded-2xl p-3.5 shadow-xs">
          <span className="text-[#7A7F87] block">Rest Differential</span>
          <span className="font-sport text-lg font-extrabold text-[#111214] tabular-nums">
            {pB.homeRestDays}d vs {pB.awayRestDays}d
          </span>
          <span className="text-[11px] font-mono text-[#9CA3AF] block">
            {pB.stakes.replace('_', ' ')}
          </span>
        </div>
      </div>

      {/* PILLAR B: Pre-Match Context Editor & Market Value Edge */}
      <section className={`bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-4 shadow-[0_6px_20px_rgba(17,18,20,0.03)] ${sectionFocus === 'ODDS' ? 'order-1' : 'order-3'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F4] pb-2.5">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#111214]" />
            <h3 className="font-sport text-base font-extrabold text-[#111214]">
              Pillar B · Pre-Match Context Overrides &amp; Market Value Edge
            </h3>
          </div>
          <button
            type="button"
            onClick={handleResetContext}
            className="text-[11px] font-semibold text-[#7A7F87] hover:text-[#111214] flex items-center gap-1 cursor-pointer"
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
              className="bg-[#F7F8FA] border border-[#EAECEF] rounded-xl p-3 space-y-1"
            >
              <div className="flex items-center justify-between text-[#7A7F87] text-[11px]">
                <span>{row.label}</span>
                <span>@{(Number.isFinite(row.odds) ? row.odds : 1.9).toFixed(2)}</span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-[#111214] font-extrabold">{row.model}%</span>
                <span
                  className={`text-[11px] font-extrabold ${
                    row.edge >= 3
                      ? 'text-[#16A34A]'
                      : row.edge <= -3
                      ? 'text-[#EF4444]'
                      : 'text-[#7A7F87]'
                  }`}
                >
                  {row.edge > 0 ? `+${row.edge}%` : `${row.edge}%`} EV
                </span>
              </div>
              <div className="text-[10px] text-[#9CA3AF]">Market implied {row.implied}%</div>
            </div>
          ))}
        </div>

        {/* Interactive Rest, Travel, Stakes & Opening Line Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="space-y-1">
            <label className="text-[11px] text-[#7A7F87] font-semibold block">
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
              className="w-full px-3 py-2 rounded-xl bg-[#F4F5F7] border border-[#EAECEF] text-[#111214] font-mono text-xs focus:outline-none focus:border-[#111214]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#7A7F87] font-semibold block">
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
              className="w-full px-3 py-2 rounded-xl bg-[#F4F5F7] border border-[#EAECEF] text-[#111214] font-mono text-xs focus:outline-none focus:border-[#111214]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#7A7F87] font-semibold block">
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
              className="w-full px-3 py-2 rounded-xl bg-[#F4F5F7] border border-[#EAECEF] text-[#111214] text-xs focus:outline-none focus:border-[#111214]"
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
          <div className="bg-[#F7F8FA] border border-[#EAECEF] rounded-xl p-3 space-y-2">
            <span className="text-[11px] font-bold text-[#111214] block">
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
                        ? 'bg-[#EF4444] border-[#EF4444] text-white'
                        : 'bg-white border-[#EAECEF] text-[#7A7F87] hover:text-[#111214]'
                    }`}
                  >
                    {active ? 'OUT · ' : ''}
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-[#F7F8FA] border border-[#EAECEF] rounded-xl p-3 space-y-2">
            <span className="text-[11px] font-bold text-[#111214] block">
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
                        ? 'bg-[#EF4444] border-[#EF4444] text-white'
                        : 'bg-white border-[#EAECEF] text-[#7A7F87] hover:text-[#111214]'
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
            <div className="flex justify-between text-[11px] text-[#7A7F87]">
              <span>Away Travel Fatigue</span>
              <span className="font-mono text-[#111214] font-bold tabular-nums">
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
              className="w-full accent-[#111214] cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#7A7F87] font-semibold block">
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
              className="w-full px-3 py-1.5 rounded-xl bg-[#F4F5F7] border border-[#EAECEF] text-[#111214] font-mono text-xs focus:outline-none focus:border-[#111214]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#7A7F87] font-semibold block">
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
              className="w-full px-3 py-1.5 rounded-xl bg-[#F4F5F7] border border-[#EAECEF] text-[#111214] text-xs focus:outline-none focus:border-[#111214]"
            />
          </div>
        </div>

        {/* Active Context Signals + Save Action */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F0F1F4]">
          <div className="text-[11px] text-[#7A7F87] flex-1 min-w-[200px]">
            {pB.keyFactors.length > 0
              ? pB.keyFactors.join(' · ')
              : 'Standard baseline context active.'}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {saveNotice && (
              <span className="text-[11px] text-[#16A34A] font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {saveNotice}
              </span>
            )}
            <button
              type="button"
              disabled={isRecalculating}
              onClick={handleRecalculateAndSave}
              className="flat-press px-4 py-2 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isRecalculating ? 'Saving...' : 'Recalculate & Save Context'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* PILLAR C: Likely Scorelines + Simple Gemini Match Summary */}
      <section className="bg-white border border-[#EAECEF] rounded-[24px] p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0F1F4] pb-2.5">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#111214]" />
            <h3 className="font-sport text-base font-extrabold text-[#111214]">
              Likely Scorelines &amp; Gemini Summary
            </h3>
          </div>

          <button
            type="button"
            disabled={isGeneratingBrief}
            onClick={handleGenerateBrief}
            className="flat-press px-4 py-2 rounded-full bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {isGeneratingBrief ? 'Writing summary...' : 'Get Gemini Summary'}
            </span>
          </button>
        </div>

        {/* Top Likely Scorelines */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono tabular-nums">
          {pC.topScores.map((sc, idx) => (
            <div
              key={sc.score}
              className={`rounded-xl p-2.5 border text-center ${
                idx === 0
                  ? 'bg-[#D6FA3B] border-[#111214] text-[#111214]'
                  : 'bg-[#F7F8FA] border-[#EAECEF] text-[#111214]'
              }`}
            >
              <span className="font-sport text-base font-extrabold block">{sc.score}</span>
              <span className={`text-[11px] font-bold ${idx === 0 ? 'text-[#111214]' : 'text-[#7A7F87]'}`}>
                {sc.prob}%
              </span>
            </div>
          ))}
        </div>

        {isGeneratingBrief && (
          <div className="bg-[#F7F8FA] border border-[#EAECEF] rounded-xl p-4 space-y-2.5">
            <SkeletonBlock className="w-64 h-4 rounded-full" />
            <SkeletonBlock className="w-full h-3.5 rounded-full" />
            <SkeletonBlock className="w-5/6 h-3.5 rounded-full" />
          </div>
        )}

        {briefError && (
          <div className="bg-rose-50 border border-[#EF4444]/30 rounded-xl p-3 text-xs text-[#EF4444] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{briefError}</span>
            </div>
            <button
              type="button"
              onClick={handleGenerateBrief}
              disabled={isGeneratingBrief}
              className="flat-press shrink-0 px-3 py-1 rounded-full bg-[#111214] text-white text-[11px] font-bold hover:bg-[#D6FA3B] hover:text-[#111214] cursor-pointer transition-colors disabled:opacity-60"
            >
              Retry
            </button>
          </div>
        )}

        {brief && !isGeneratingBrief && (
          <div className="bg-[#F7F8FA] border border-[#EAECEF] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-sport text-base font-extrabold text-[#111214]">{brief.headline}</h4>
              <span className="px-3 py-1 rounded-full bg-[#D6FA3B] text-[#111214] font-mono text-[11px] font-extrabold">
                {brief.verdict === 'STRONG_VALUE'
                  ? 'Strong Value'
                  : brief.verdict === 'PLAYABLE_EDGE'
                  ? 'Good Pick'
                  : brief.verdict === 'PASS_RISK'
                  ? 'Risky Match'
                  : 'Fair Odds'}{' '}
                · {brief.recommendedMarket}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-[#16A34A] block">Why This Makes Sense</span>
                <ul className="space-y-1 text-[#111214]">
                  {brief.keyDrivers.map((d, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5" />
                      <span>{d}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-[#D97706] block">Watch Out For</span>
                <ul className="space-y-1 text-[#111214]">
                  {brief.riskWarnings.map((w, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {brief.groundingSummary && (
              <div className="pt-2.5 border-t border-[#EAECEF] space-y-1.5 text-xs">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#111214]">
                  <Globe className="w-3.5 h-3.5" />
                  <span>Latest Team News</span>
                </div>
                <p className="text-[#4B5563] leading-relaxed">{brief.groundingSummary}</p>
                {brief.sources && brief.sources.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[10px]">
                    <span className="text-[#7A7F87] font-mono uppercase">Sources:</span>
                    {brief.sources.slice(0, 4).map((src, idx) => (
                      <a
                        key={idx}
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#111214] font-semibold hover:underline truncate max-w-[200px]"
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

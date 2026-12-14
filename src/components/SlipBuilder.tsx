import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Search,
  Sparkles,
  Trash2,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  Lock,
  Layers,
  SlidersHorizontal,
  Calendar,
  Star,
  Copy,
  Check,
  BookmarkPlus,
  ScanSearch,
  Wand2,
  Lightbulb,
  History,
  AlertCircle,
  Loader2,
  Plus,
} from 'lucide-react';
import type {
  Match,
  SlipLeg,
  SlipMarket,
  SavedSlip,
  StarredPickInput,
  SlipAdvisorResponse,
  SlipAdvisorRiskStyle,
} from '../types/predictor';
import {
  computeMatchMarkets,
  buildLegFromMatch,
  evaluateLegResult,
  generateBestLockSlip,
} from '../utils/predictionEngine';
import {
  buildPrimaryStarInputFromMatch,
  getStarredPickId,
  getForwardDateWindow,
  getTodayIsoDate,
} from '../utils/trackerEngine';
import { evaluateSlipLegsCorrelated } from '../utils/correlatedSlip';
import { formatShortMatchDate } from '../utils/h2hUtils';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';

interface SlipBuilderProps {
  matches: Match[];
  leagues: { name: string; matchesCount: number }[];
  slipLegs: SlipLeg[];
  onToggleLeg: (leg: SlipLeg) => void;
  onRemoveLeg: (matchId: string, market?: string) => void;
  onClearSlip: () => void;
  onReplaceSlip: (legs: SlipLeg[]) => void;
  onTrackSlip?: (slip: {
    mode: 'PARLAY' | 'SINGLES' | 'DOUBLES';
    stake: number;
    totalOdds: number;
    potentialPayout: number;
    legs: SlipLeg[];
  }) => Promise<{ added: boolean; error?: string; skippedPastCount?: number }>;
  onOpenAnalyzer?: () => void;
  starredPickIds?: Set<string>;
  onToggleStarPick?: (input: StarredPickInput) => void;
}

const SAVED_SLIPS_KEY = 'soccer_predictor_saved_slips_v1';

interface MarketGroupOption {
  id: string;
  label: string;
  markets: SlipMarket[];
}

const MARKET_GROUPS: MarketGroupOption[] = [
  { id: 'OU_05', label: 'O/U 0.5', markets: ['OVER_05', 'UNDER_05'] },
  { id: 'OU_15', label: 'O/U 1.5', markets: ['OVER_15', 'UNDER_15'] },
  { id: 'OU_25', label: 'O/U 2.5', markets: ['OVER_25', 'UNDER_25'] },
  { id: 'OU_35', label: 'O/U 3.5', markets: ['OVER_35', 'UNDER_35'] },
  { id: 'DC', label: 'Double Chance', markets: ['DC_1X', 'DC_X2', 'DC_12'] },
  { id: '1X2', label: '1X2 Result', markets: ['HOME_WIN', 'DRAW', 'AWAY_WIN'] },
  { id: 'BTTS', label: 'BTTS', markets: ['BTTS'] },
];

export const SlipBuilder: React.FC<SlipBuilderProps> = ({
  matches,
  leagues,
  slipLegs,
  onToggleLeg,
  onRemoveLeg,
  onClearSlip,
  onReplaceSlip,
  onTrackSlip,
  onOpenAnalyzer,
  starredPickIds,
  onToggleStarPick,
}) => {
  const [tier, setTier] = useState<'ULTRA_SAFE' | 'BANKER' | 'BALANCED'>('ULTRA_SAFE');
  const [legCount, setLegCount] = useState<number>(4);
  const [manualLegInput, setManualLegInput] = useState<string>('4');
  const [scope, setScope] = useState<'AUTO' | 'UPCOMING' | 'ALL'>('AUTO');
  const [generatorLeague, setGeneratorLeague] = useState<string>('ALL');
  const [enabledGroups, setEnabledGroups] = useState<string[]>([
    'OU_05',
    'OU_15',
    'OU_35',
    'DC',
  ]);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);

  const todayKey = getTodayIsoDate();
  const availableDates = useMemo(() => getForwardDateWindow(10), [todayKey]);

  const [leftTab, setLeftTab] = useState<'LOCKS' | 'FIXTURES'>('LOCKS');
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UPCOMING' | 'SAFE_ONLY'>('ALL');
  const [visibleCount, setVisibleCount] = useState<number>(24);

  const [copiedList, setCopiedList] = useState<boolean>(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // Gemini Slip Suggestions & Team Advisor state
  const [advisorPrompt, setAdvisorPrompt] = useState<string>('');
  const [selectedAdvisorTeams, setSelectedAdvisorTeams] = useState<string[]>([]);
  const [advisorRiskStyle, setAdvisorRiskStyle] = useState<SlipAdvisorRiskStyle>('SAFE');
  const [isSuggesting, setIsSuggesting] = useState<boolean>(false);
  const [advisorError, setAdvisorError] = useState<string | null>(null);
  const [advisorResult, setAdvisorResult] = useState<SlipAdvisorResponse | null>(null);

  const [savedSlips, setSavedSlips] = useState<SavedSlip[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_SLIPS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const hasAutoPopulated = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_SLIPS_KEY, JSON.stringify(savedSlips));
    } catch {
      // Ignore storage errors
    }
  }, [savedSlips]);

  const allowedMarkets = useMemo<SlipMarket[]>(() => {
    const selected = MARKET_GROUPS.filter(g => enabledGroups.includes(g.id)).flatMap(
      g => g.markets
    );
    return selected.length > 0
      ? selected
      : ['OVER_15', 'UNDER_35', 'DC_1X', 'DC_X2'];
  }, [enabledGroups]);

  const toggleDate = (dateStr: string) => {
    setSelectedDates(prev =>
      prev.includes(dateStr) ? prev.filter(d => d !== dateStr) : [...prev, dateStr]
    );
  };

  const handleSelectPresetLegs = (n: number) => {
    setLegCount(n);
    setManualLegInput(String(n));
  };

  const handleManualLegChange = (val: string) => {
    setManualLegInput(val);
    const parsed = parseInt(val, 10);
    if (!Number.isNaN(parsed) && parsed >= 1) {
      setLegCount(Math.min(30, parsed));
    }
  };

  const handleManualLegBlur = () => {
    const parsed = parseInt(manualLegInput, 10);
    const safe = Number.isNaN(parsed) ? legCount : Math.max(1, Math.min(30, parsed));
    setLegCount(safe);
    setManualLegInput(String(safe));
  };

  const filteredGeneratorMatches = useMemo(() => {
    return matches.filter(m => {
      if (selectedDates.length > 0 && !selectedDates.includes(m.date)) return false;
      return true;
    });
  }, [matches, selectedDates]);

  const lockGeneration = useMemo(() => {
    return generateBestLockSlip(filteredGeneratorMatches, {
      tier,
      legCount,
      allowedMarkets,
      scope,
      league: generatorLeague,
    });
  }, [filteredGeneratorMatches, tier, legCount, allowedMarkets, scope, generatorLeague]);

  useEffect(() => {
    if (!hasAutoPopulated.current && matches.length > 0) {
      hasAutoPopulated.current = true;
      if (slipLegs.length === 0 && lockGeneration.slipLegs.length > 0) {
        onReplaceSlip(lockGeneration.slipLegs);
      }
    }
  }, [matches.length, slipLegs.length, lockGeneration.slipLegs, onReplaceSlip]);

  const handleGenerateLockSlip = () => {
    const res = generateBestLockSlip(filteredGeneratorMatches, {
      tier,
      legCount,
      allowedMarkets,
      scope,
      league: generatorLeague,
    });
    onReplaceSlip(res.slipLegs);
  };

  const toggleMarketGroup = (groupId: string) => {
    setEnabledGroups(prev => {
      if (prev.includes(groupId)) {
        if (prev.length === 1) return prev;
        return prev.filter(id => id !== groupId);
      }
      return [...prev, groupId];
    });
  };

  const totalOdds = useMemo(() => {
    if (slipLegs.length === 0) return 1.0;
    return (
      Math.round(slipLegs.reduce((acc, l) => acc * Math.max(1.01, l.odds), 1.0) * 100) / 100
    );
  }, [slipLegs]);

  const correlatedSlipEval = useMemo(
    () => evaluateSlipLegsCorrelated(slipLegs, matches),
    [slipLegs, matches]
  );

  const combinedProb = correlatedSlipEval.combinedWinProbPct ?? 0;

  const unstarredSelectedCount = useMemo(() => {
    if (!starredPickIds) return slipLegs.length;
    return slipLegs.filter(
      l => !starredPickIds.has(getStarredPickId(l.matchId, l.market))
    ).length;
  }, [slipLegs, starredPickIds]);

  const handleStarAllSelected = () => {
    if (!onToggleStarPick || slipLegs.length === 0) return;
    let addedCount = 0;
    for (const leg of slipLegs) {
      const id = getStarredPickId(leg.matchId, leg.market);
      if (!starredPickIds?.has(id)) {
        const matchedFix = matches.find(m => m.id === leg.matchId);
        onToggleStarPick({
          ...leg,
          kickoffIso: matchedFix?.kickoffIso,
        });
        addedCount += 1;
      }
    }
    setSaveNotice(
      addedCount > 0
        ? `Starred ${addedCount} ${addedCount === 1 ? 'prediction' : 'predictions'} for reference!`
        : 'All selected predictions are already starred.'
    );
    setTimeout(() => setSaveNotice(null), 3000);
  };

  const handleCopyPredictions = async () => {
    if (slipLegs.length === 0) return;
    const lines = [
      `kickedge Predictions (${slipLegs.length} picks · ${totalOdds.toFixed(2)}x combined)`,
      ...slipLegs.map(
        (l, idx) =>
          `${idx + 1}. ${l.homeTeam} vs ${l.awayTeam} — ${l.label} (${l.modelProb}% · @${l.odds.toFixed(2)})`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedList(true);
      setTimeout(() => setCopiedList(false), 2500);
    } catch {
      // Clipboard blocked
    }
  };

  const handleSaveCurrentSlip = () => {
    if (slipLegs.length === 0) return;
    const expectedValuePct =
      Math.round(((combinedProb / 100) * totalOdds - 1) * 1000) / 10;
    const newSaved: SavedSlip = {
      id: `slip_${Date.now()}`,
      createdAt: new Date().toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      mode: slipLegs.length > 1 ? 'PARLAY' : 'SINGLES',
      stake: 0,
      totalOdds,
      potentialPayout: 0,
      expectedValuePct,
      legs: [...slipLegs],
    };
    setSavedSlips(prev => [newSaved, ...prev.slice(0, 19)]);
    setSaveNotice('Saved to reference list!');
    setTimeout(() => setSaveNotice(null), 3000);
  };

  const upcomingCount = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').length,
    [matches]
  );

  const quickPickTeams = useMemo(() => {
    const upcoming = matches.filter(m => m.status === 'UPCOMING');
    const pool = upcoming.length > 0 ? upcoming : matches;
    const seen = new Set<string>();
    const list: string[] = [];
    for (const m of pool) {
      for (const team of [m.homeTeam, m.awayTeam]) {
        if (!seen.has(team)) {
          seen.add(team);
          list.push(team);
          if (list.length >= 16) return list;
        }
      }
    }
    return list;
  }, [matches]);

  const toggleAdvisorTeam = (team: string) => {
    setSelectedAdvisorTeams(prev =>
      prev.includes(team) ? prev.filter(t => t !== team) : [...prev, team].slice(0, 6)
    );
  };

  const handleRequestSuggestions = async (overrideGoal?: string) => {
    const goalText = (overrideGoal ?? advisorPrompt).trim() ||
      (selectedAdvisorTeams.length > 0
        ? `Advise which legs to play for ${selectedAdvisorTeams.join(', ')} and what safe teams pair well on a single slip.`
        : 'Suggest the best teams and safest market legs to combine on a single bet slip.');

    setIsSuggesting(true);
    setAdvisorError(null);
    try {
      const res = await fetch('/api/bet-slip/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal: goalText,
          preferredTeams: selectedAdvisorTeams,
          riskStyle: advisorRiskStyle,
          desiredCount: Math.max(3, Math.min(6, legCount)),
          currentLegMatchIds: slipLegs.map(l => l.matchId),
          currentLegsSummary: slipLegs.map(l => ({
            matchId: l.matchId,
            homeTeam: l.homeTeam,
            awayTeam: l.awayTeam,
            market: l.market,
            label: l.label,
            odds: l.odds,
            modelProb: l.modelProb,
          })),
        }),
      });
      const raw = await res.text();
      let data: unknown = null;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        data = null;
      }
      if (!res.ok || !data || typeof data !== 'object') {
        const errMsg = (data as { error?: string } | null)?.error || `Unable to get suggestions (HTTP ${res.status}).`;
        throw new Error(errMsg);
      }
      setAdvisorResult(data as SlipAdvisorResponse);
    } catch (err: unknown) {
      setAdvisorError(
        err instanceof Error ? err.message : 'Unable to reach AI suggestion advisor.'
      );
    } finally {
      setIsSuggesting(false);
    }
  };

  const handleAddAllSuggestions = () => {
    if (!advisorResult || advisorResult.suggestions.length === 0) return;
    const byMatch = new Map<string, SlipLeg>();
    slipLegs.forEach(l => byMatch.set(l.matchId, l));
    advisorResult.suggestions.forEach(s => byMatch.set(s.matchId, s.leg));
    onReplaceSlip(Array.from(byMatch.values()));
    setSaveNotice(`Added ${advisorResult.suggestions.length} suggested picks to your list!`);
    setTimeout(() => setSaveNotice(null), 3000);
  };

  const filteredMatches = useMemo(() => {
    return matches.filter(m => {
      if (selectedLeague !== 'ALL' && m.league !== selectedLeague) return false;
      if (selectedDates.length > 0 && !selectedDates.includes(m.date)) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!`${m.homeTeam} ${m.awayTeam} ${m.league}`.toLowerCase().includes(q)) return false;
      }

      if (statusFilter === 'UPCOMING') return m.status === 'UPCOMING';
      if (statusFilter === 'SAFE_ONLY') {
        const mkts = computeMatchMarkets(m);
        return (
          mkts.over05 >= 88 ||
          mkts.over15 >= 78 ||
          mkts.under35 >= 82 ||
          mkts.dc1X >= 82 ||
          mkts.dcX2 >= 82
        );
      }
      return true;
    });
  }, [matches, selectedLeague, selectedDates, searchQuery, statusFilter]);

  const candidatesHitSummary = useMemo(() => {
    const finished = lockGeneration.topCandidates.filter(c => c.status === 'FINISHED');
    if (finished.length === 0) return null;
    const won = finished.filter(c => evaluateLegResult(c) === 'WON').length;
    return {
      won,
      total: finished.length,
      pct: Math.round((won / finished.length) * 1000) / 10,
    };
  }, [lockGeneration.topCandidates]);

  const renderSafetyLabel = (safetyTier?: 'ULTRA_LOCK' | 'BANKER' | 'SOLID') => {
    if (safetyTier === 'ULTRA_LOCK') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#111214] bg-[#D6FA3B] px-2 py-0.5 rounded-full">
          <Lock className="w-3 h-3" />
          Ultra Lock
        </span>
      );
    }
    if (safetyTier === 'BANKER') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
          <ShieldCheck className="w-3 h-3 text-emerald-600" />
          Banker
        </span>
      );
    }
    return <span className="text-[11px] font-semibold text-[#7A7F87]">Solid</span>;
  };

  const hasSideColumn = slipLegs.length > 0 || savedSlips.length > 0;

  return (
    <div className="space-y-6 animate-flat-reveal">
      {/* Gemini AI Slip Suggestions & Team Advisor */}
      <section className="rounded-[24px] bg-white text-[#111214] border border-[#EAECEF] p-4 sm:p-5 space-y-4 shadow-[0_6px_20px_rgba(17,18,20,0.03)]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F6F7F9] text-[#111214] border border-[#ECEEF2] text-[11px] font-extrabold uppercase tracking-wider">
              <Wand2 className="w-3.5 h-3.5 text-[#111214]" />
              AI Slip Suggestions &amp; Team Advisor
            </div>
            <h2 className="font-sport text-lg sm:text-xl font-extrabold tracking-tight text-[#111214]">
              Ask Which Teams &amp; Legs Fit One Bet Slip
            </h2>
            <p className="text-xs text-[#7A7F87] max-w-2xl">
              Pick teams you want to include or describe your goal — Gemini advises which markets (1X, Over 1.5, BTTS, or Win) pair safely together on a single slip.
            </p>
          </div>

          <div className="bg-[#F6F7F9] p-1 rounded-full inline-flex items-center gap-1 self-start lg:self-auto shrink-0 border border-[#ECEEF2]">
            {(
              [
                { id: 'SAFE', label: 'Safe Locks' },
                { id: 'BALANCED', label: 'Balanced' },
                { id: 'VALUE', label: 'Value Boost' },
              ] as const
            ).map(mode => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setAdvisorRiskStyle(mode.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer transition-all ${
                  advisorRiskStyle === mode.id
                    ? 'bg-[#E5E7EB] text-[#111214] shadow-xs'
                    : 'text-[#7A7F87] hover:text-[#111214]'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        {/* Prompt Input + Suggest Button */}
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={advisorPrompt}
            onChange={e => setAdvisorPrompt(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !isSuggesting) {
                void handleRequestSuggestions();
              }
            }}
            placeholder="e.g. I want Arsenal and Liverpool on one slip — what legs are safest to add?"
            className="flex-1 bg-[#F6F7F9] border border-[#ECEEF2] focus:border-[#111214] rounded-2xl px-4 py-3 text-xs sm:text-sm text-[#111214] placeholder-[#9CA3AF] focus:outline-none"
          />
          <button
            type="button"
            disabled={isSuggesting}
            onClick={() => void handleRequestSuggestions()}
            className="flat-press min-h-[44px] px-5 py-3 rounded-2xl bg-[#1F2937] hover:bg-[#374151] disabled:opacity-60 text-white font-sport text-xs sm:text-sm font-black uppercase tracking-wider inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 shadow-xs"
          >
            {isSuggesting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-[#9CA3AF]" />
                <span>Advising...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 text-[#9CA3AF]" />
                <span>Suggest Slip Legs</span>
              </>
            )}
          </button>
        </div>

        {/* Quick Preset Goals + Tap-to-Select Upcoming Teams */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { label: 'Safe 4-Leg Slip', goal: 'Build me a safe 4-leg slip with the highest floor.' },
              { label: 'Best Goal Picks', goal: 'Suggest the best Over 1.5 and Over 2.5 goal legs to combine.' },
              {
                label: slipLegs.length > 0 ? 'Add To My Current Slip' : 'Home Banker Pairs',
                goal:
                  slipLegs.length > 0
                    ? 'Review my current slip legs and suggest complementary safe legs to add next.'
                    : 'Advise which strong home teams make reliable Double Chance 1X or Home Win legs together.',
              },
              { label: 'Teams to Avoid Today', goal: 'Warn me which upcoming favorites look risky and suggest safer alternatives instead.' },
            ].map(preset => (
              <button
                key={preset.label}
                type="button"
                disabled={isSuggesting}
                onClick={() => {
                  setAdvisorPrompt(preset.goal);
                  void handleRequestSuggestions(preset.goal);
                }}
                className="px-3 py-1.5 rounded-full bg-[#F6F7F9] hover:bg-[#ECEEF2] text-xs font-semibold text-[#111214] border border-[#ECEEF2] cursor-pointer transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {quickPickTeams.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-1">
              <span className="text-[11px] font-bold text-[#7A7F87] shrink-0 mr-1">
                Include teams:
              </span>
              {quickPickTeams.map(team => {
                const picked = selectedAdvisorTeams.includes(team);
                return (
                  <button
                    key={team}
                    type="button"
                    onClick={() => toggleAdvisorTeam(team)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                      picked
                        ? 'bg-[#111214] text-white border-[#111214]'
                        : 'bg-[#F6F7F9] text-[#111214] border-[#ECEEF2] hover:border-[#D0D5DD]'
                    }`}
                  >
                    {picked ? '✓ ' : '+ '}
                    {team}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {advisorError && (
          <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
            <span>{advisorError}</span>
          </div>
        )}

        {advisorResult && (
          <div className="bg-[#F9FAFB] border border-[#ECEEF2] rounded-[22px] p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="text-sm sm:text-base font-sport font-extrabold text-[#111214]">
                  {advisorResult.headline}
                </div>
                <div className="flex items-start gap-2 text-xs text-[#374151] leading-relaxed bg-white border border-[#ECEEF2] rounded-xl p-3 shadow-xs">
                  <Lightbulb className="w-4 h-4 text-[#111214] shrink-0 mt-0.5" />
                  <span>{advisorResult.teamTypesTip}</span>
                </div>
              </div>

              {advisorResult.suggestions.length > 0 && (
                <button
                  type="button"
                  onClick={handleAddAllSuggestions}
                  className="flat-press px-4 py-2 rounded-full bg-[#111214] hover:bg-[#2B2D31] text-white text-xs font-extrabold whitespace-nowrap cursor-pointer shrink-0 inline-flex items-center gap-1.5 shadow-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add All ({advisorResult.suggestions.length})</span>
                </button>
              )}
            </div>

            {advisorResult.advisorNotes.length > 0 && (
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-[#4B5563]">
                {advisorResult.advisorNotes.map((note, idx) => (
                  <li key={idx} className="flex items-start gap-2 bg-white rounded-xl px-3 py-2 border border-[#ECEEF2]">
                    <span className="text-[#111214] font-mono font-bold">•</span>
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
            )}

            {advisorResult.suggestions.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {advisorResult.suggestions.map(item => {
                  const isInSlip = slipLegs.some(
                    l => l.matchId === item.leg.matchId && l.market === item.leg.market
                  );
                  const isStarred = Boolean(
                    starredPickIds?.has(getStarredPickId(item.leg.matchId, item.leg.market))
                  );
                  const matchedFix = matches.find(m => m.id === item.leg.matchId);
                  const h2h = item.lastMeeting || matchedFix?.previousMeetings?.[0];

                  return (
                    <div
                      key={`${item.matchId}_${item.market}`}
                      className={`rounded-2xl p-3.5 border space-y-2.5 transition-all ${
                        isInSlip
                          ? 'bg-[#D6FA3B]/15 border-[#111214]'
                          : 'bg-white border-[#ECEEF2] shadow-xs'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-[#F6F7F9] text-[#111214] border border-[#ECEEF2] text-[10px] font-bold uppercase tracking-wider">
                          {item.role}
                        </span>
                        <span className="text-[11px] font-mono text-[#7A7F87]">
                          {item.leg.league} · {item.leg.date}
                        </span>
                      </div>

                      <div className="space-y-1">
                        <div className="font-sport text-sm font-extrabold text-[#111214]">
                          {item.leg.homeTeam} vs {item.leg.awayTeam}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                          <span className="px-2.5 py-0.5 rounded-full bg-[#111214] text-white font-extrabold">
                            {item.leg.label}
                          </span>
                          <span className="text-[#16a34a] font-bold tabular-nums">
                            {item.leg.modelProb}% · @{item.leg.odds.toFixed(2)}
                          </span>
                          {h2h && (
                            <span className="text-[11px] text-[#7A7F87] inline-flex items-center gap-1">
                              <History className="w-3 h-3" />
                              Last: {h2h.homeTeam} {h2h.homeGoals}-{h2h.awayGoals} {h2h.awayTeam}
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="text-xs text-[#374151] leading-relaxed">{item.why}</p>
                      {item.caution && (
                        <p className="text-[11px] text-amber-700 leading-snug bg-amber-50 border border-amber-200 p-2 rounded-xl">
                          Note: {item.caution}
                        </p>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-1">
                        {onToggleStarPick && (
                          <button
                            type="button"
                            onClick={() =>
                              onToggleStarPick({
                                ...item.leg,
                                kickoffIso: matchedFix?.kickoffIso,
                              })
                            }
                            aria-pressed={isStarred}
                            title={isStarred ? 'Unstar prediction' : 'Star prediction'}
                            className={`p-2 rounded-xl border cursor-pointer transition-colors ${
                              isStarred
                                ? 'bg-[#111214] border-[#111214] text-white'
                                : 'bg-[#F6F7F9] border-[#ECEEF2] text-[#7A7F87] hover:text-[#111214]'
                            }`}
                          >
                            <Star className={`w-3.5 h-3.5 ${isStarred ? 'fill-[#D6FA3B] text-[#D6FA3B]' : ''}`} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onToggleLeg(item.leg)}
                          className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold cursor-pointer transition-colors inline-flex items-center gap-1 ${
                            isInSlip
                              ? 'bg-[#111214] text-white'
                              : 'bg-[#F6F7F9] text-[#111214] border border-[#ECEEF2] hover:bg-[#111214] hover:text-white'
                          }`}
                        >
                          {isInSlip ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#D6FA3B]" />
                              <span>In Slip</span>
                            </>
                          ) : (
                            <span>+ Add Leg</span>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Lock Slip Engine Control Panel */}
      <div className="bg-white border border-[#EAECEF] rounded-[28px] p-5 sm:p-6 space-y-4 shadow-[0_6px_24px_rgba(17,18,20,0.04)]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-sport text-2xl font-extrabold text-[#111214] tracking-tight">
              Lock Slip Builder
            </h2>
            <p className="text-xs text-[#7A7F87] mt-0.5">
              Scans Poisson λ xG, ELO ratings, and Double Chance / O/U markets to surface the highest-certainty predictions to star for your betting app.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 shrink-0">
            {onOpenAnalyzer && (
              <button
                type="button"
                onClick={onOpenAnalyzer}
                className="min-h-[44px] px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-[#EAECEF] border border-[#EAECEF] text-[#111214] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <ScanSearch className="w-4 h-4" />
                <span>Scan Screenshot</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleGenerateLockSlip}
              className="flat-press min-h-[44px] px-5 py-2.5 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-sport text-sm font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>Generate Picks ({legCount} Legs)</span>
            </button>
          </div>
        </div>

        {/* Configuration Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 pt-4 border-t border-[#F0F1F4]">
          {/* Certainty Threshold: Unified 3-Segment Selector */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-[#7A7F87] block uppercase tracking-wider">
              Certainty Threshold
            </label>
            <div className="bg-[#ECEEF2] rounded-2xl p-1 grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'ULTRA_SAFE', title: 'Ultra', pct: '88%+' },
                  { id: 'BANKER', title: 'Banker', pct: '76%+' },
                  { id: 'BALANCED', title: 'Balanced', pct: '64%+' },
                ] as const
              ).map(item => {
                const active = tier === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTier(item.id)}
                    className={`py-2 px-2 rounded-xl text-center transition-all duration-150 cursor-pointer ${
                      active
                        ? 'bg-[#111214] text-white font-bold shadow-xs'
                        : 'bg-transparent text-[#7A7F87] hover:text-[#111214]'
                    }`}
                  >
                    <span className="block text-[11px] font-bold leading-tight whitespace-nowrap">
                      {item.title}
                    </span>
                    <span
                      className={`block text-[10px] font-mono tabular-nums mt-0.5 leading-tight ${
                        active ? 'text-[#D6FA3B]' : 'text-[#9CA3AF]'
                      }`}
                    >
                      {item.pct}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Target Legs: Cohesive Stepped Segmented Control + Compact Numeric Input */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-[#7A7F87] flex items-center justify-between gap-1.5 uppercase tracking-wider">
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#111214]" />
                Target Legs
              </span>
              <span className="text-[10px] font-mono text-[#9CA3AF] normal-case">1–30 games</span>
            </label>
            <div className="flex items-stretch gap-2">
              <div className="bg-[#ECEEF2] rounded-2xl p-1 grid grid-cols-6 gap-0.5 flex-1">
                {[2, 3, 4, 5, 6, 8].map(n => {
                  const active = legCount === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectPresetLegs(n)}
                      className={`py-2 text-xs font-mono font-bold rounded-xl cursor-pointer tabular-nums transition-all ${
                        active
                          ? 'bg-[#111214] text-[#D6FA3B] shadow-xs'
                          : 'bg-transparent text-[#7A7F87] hover:text-[#111214]'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
              <div className="relative w-16 shrink-0 flex">
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={manualLegInput}
                  onChange={e => handleManualLegChange(e.target.value)}
                  onBlur={handleManualLegBlur}
                  aria-label="Custom number of games to predict"
                  title="Enter custom number of games (1-30)"
                  placeholder="Custom"
                  className="w-full py-2 px-2 text-center text-xs font-mono font-bold bg-[#F4F5F7] border border-[#EAECEF] focus:border-[#111214] rounded-2xl text-[#111214] placeholder-[#9CA3AF] focus:outline-none tabular-nums"
                />
              </div>
            </div>
          </div>

          {/* Fixture Pool & League */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-[#7A7F87] uppercase tracking-wider block">
              Fixture Pool &amp; League
            </label>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={scope}
                onChange={e => setScope(e.target.value as 'AUTO' | 'UPCOMING' | 'ALL')}
                className="px-3 py-2.5 text-xs font-semibold bg-[#F4F5F7] border border-[#EAECEF] rounded-2xl text-[#111214] focus:outline-none focus:border-[#111214]"
              >
                <option value="AUTO">Auto (Upcoming)</option>
                <option value="UPCOMING">Upcoming ({upcomingCount})</option>
                <option value="ALL">All History</option>
              </select>

              <select
                value={generatorLeague}
                onChange={e => setGeneratorLeague(e.target.value)}
                className="px-3 py-2.5 text-xs font-semibold bg-[#F4F5F7] border border-[#EAECEF] rounded-2xl text-[#111214] focus:outline-none focus:border-[#111214]"
              >
                <option value="ALL">All Leagues</option>
                {leagues.map(l => (
                  <option key={l.name} value={l.name}>
                    {l.name} ({l.matchesCount})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Multi-Date Picker */}
        <div className="pt-3 border-t border-[#F0F1F4] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-bold text-[#7A7F87] flex items-center gap-1.5 uppercase tracking-wider shrink-0">
              <Calendar className="w-3.5 h-3.5 text-[#111214]" />
              Fixture Day Picker
            </label>
            <span className="text-[11px] font-mono font-bold text-[#111214] whitespace-nowrap">
              {selectedDates.length === 0
                ? 'All dates · multi-select'
                : `${selectedDates.length} ${selectedDates.length === 1 ? 'date' : 'dates'} selected`}
            </span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto scrollbar-none py-1">
            <button
              type="button"
              onClick={() => setSelectedDates([])}
              className={`flat-press min-w-[56px] py-2 px-2.5 rounded-2xl flex flex-col items-center justify-center cursor-pointer shrink-0 border transition-all ${
                selectedDates.length === 0
                  ? 'bg-[#111214] text-[#D6FA3B] border-[#111214] font-bold'
                  : 'bg-[#F4F5F7] text-[#7A7F87] border-[#EAECEF] hover:text-[#111214]'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 mb-0.5" />
              <span className="text-[10px] font-bold">ALL</span>
            </button>

            {availableDates.map(d => {
              const parts = d.split('-').map(Number);
              const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
              const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
              const dayName = dayNames[dt.getUTCDay()] || 'Day';
              const dayNum = String(parts[2]).padStart(2, '0');
              const active = selectedDates.includes(d);

              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => toggleDate(d)}
                  aria-pressed={active}
                  className={`flat-press min-w-[56px] py-2 px-2.5 rounded-2xl flex flex-col items-center justify-center cursor-pointer shrink-0 border transition-all ${
                    active
                      ? 'bg-[#111214] text-white border-[#111214] font-bold'
                      : 'bg-[#F4F5F7] text-[#7A7F87] border-[#EAECEF] hover:text-[#111214]'
                  }`}
                >
                  <span className={`text-[10px] leading-none uppercase ${active ? 'text-[#D6FA3B]' : ''}`}>
                    {dayName}
                  </span>
                  <span className="font-mono text-xs font-extrabold mt-1 leading-none tabular-nums">
                    {dayNum}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Markets Filter Group */}
        <div className="pt-3 border-t border-[#F0F1F4] space-y-2">
          <span className="text-xs font-bold text-[#7A7F87] block uppercase tracking-wider">
            Markets Included
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {MARKET_GROUPS.map(g => {
              const active = enabledGroups.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleMarketGroup(g.id)}
                  className={`px-3.5 py-2 text-xs font-bold rounded-full border transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#111214] text-[#D6FA3B] border-[#111214]'
                      : 'bg-[#F4F5F7] text-[#7A7F87] border-[#EAECEF] hover:text-[#111214]'
                  }`}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className={`${hasSideColumn ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-4`}>
          {/* Tab Switcher */}
          <div className="glass-tabs">
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'LOCKS'}
              onClick={() => setLeftTab('LOCKS')}
              className={`glass-tab font-sport text-sm font-extrabold uppercase tracking-wider ${
                leftTab === 'LOCKS' ? 'is-active' : ''
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Top Lock Legs ({lockGeneration.topCandidates.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'FIXTURES'}
              onClick={() => setLeftTab('FIXTURES')}
              className={`glass-tab font-sport text-sm font-extrabold uppercase tracking-wider ${
                leftTab === 'FIXTURES' ? 'is-active' : ''
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>All Fixtures (O/U 0.5–3.5)</span>
            </button>
          </div>

          {leftTab === 'LOCKS' ? (
            <div className="space-y-3">
              {candidatesHitSummary && (
                <div className="bg-white border border-[#EAECEF] rounded-2xl px-4 py-3 flex items-center justify-between text-xs shadow-[0_2px_10px_rgba(17,18,20,0.03)]">
                  <span className="text-[#7A7F87] font-medium">Settled candidate hit rate:</span>
                  <span className="font-mono font-bold text-emerald-600 tabular-nums">
                    {candidatesHitSummary.won}/{candidatesHitSummary.total} Won ({candidatesHitSummary.pct}%)
                  </span>
                </div>
              )}

              {lockGeneration.topCandidates.length === 0 ? (
                <div className="bg-white border border-[#EAECEF] rounded-3xl p-8 text-center text-xs text-[#7A7F87]">
                  No matches found for this filter. Try switching Fixture Pool to &ldquo;Auto&rdquo; or &ldquo;All Leagues&rdquo;.
                </div>
              ) : (
                lockGeneration.topCandidates.map((leg, idx) => {
                  const isSelected = slipLegs.some(
                    s => s.matchId === leg.matchId && s.market === leg.market
                  );
                  const res = evaluateLegResult(leg);

                  return (
                    <div
                      key={`${leg.matchId}_${leg.market}`}
                      className={`flat-hover-lift bg-white border rounded-[24px] p-5 transition-all shadow-[0_4px_18px_rgba(17,18,20,0.03)] ${
                        isSelected
                          ? 'border-[#111214] ring-2 ring-[#D6FA3B]/60'
                          : 'border-[#EAECEF]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="space-y-2 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#7A7F87]">
                            <span className="font-mono font-extrabold text-[#111214] tabular-nums">
                              #{idx + 1}
                            </span>
                            <span aria-hidden="true">·</span>
                            {renderSafetyLabel(leg.safetyTier)}
                            <span aria-hidden="true">·</span>
                            <LeagueEmblem league={leg.league} size="sm" />
                            <span className="font-bold text-[#111214]">{leg.league}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{leg.date}</span>
                            {res === 'WON' && (
                              <span className="px-2 py-0.5 rounded-full bg-[#22C55E] text-white font-bold flex items-center gap-1 tabular-nums text-[11px]">
                                <CheckCircle2 className="w-3 h-3" /> Won ({leg.realScore})
                              </span>
                            )}
                            {res === 'LOST' && (
                              <span className="px-2 py-0.5 rounded-full bg-[#EF4444] text-white font-bold flex items-center gap-1 tabular-nums text-[11px]">
                                <XCircle className="w-3 h-3" /> Lost ({leg.realScore})
                              </span>
                            )}
                          </div>

                          {/* Stacked Teams Clean Layout - Never Collides with Right Column */}
                          <div className="space-y-1.5 my-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <ClubCrest name={leg.homeTeam} size="sm" variant="home" />
                              <span className="font-sport text-base sm:text-lg font-extrabold text-[#111214] tracking-tight truncate">
                                {leg.homeTeam}
                              </span>
                              <span className="text-[10px] font-mono font-semibold text-[#9CA3AF] ml-auto shrink-0 uppercase tracking-wider">
                                Home
                              </span>
                            </div>
                            <div className="flex items-center gap-2 min-w-0">
                              <ClubCrest name={leg.awayTeam} size="sm" variant="away" />
                              <span className="font-sport text-base sm:text-lg font-extrabold text-[#374151] tracking-tight truncate">
                                {leg.awayTeam}
                              </span>
                              <span className="text-[10px] font-mono font-semibold text-[#9CA3AF] ml-auto shrink-0 uppercase tracking-wider">
                                Away
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F4F5F7] border border-[#EAECEF] text-xs font-bold text-[#111214] font-mono">
                              <span>Pick: {leg.label}</span>
                            </div>
                            {(() => {
                              const matchedFix = matches.find(m => m.id === leg.matchId);
                              const lastH2H = matchedFix?.previousMeetings?.[0];
                              if (!lastH2H) return null;
                              return (
                                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-[#EAECEF] text-[11px] font-mono text-[#7A7F87]">
                                  <History className="w-3 h-3 text-[#111214]" />
                                  <span>
                                    Last: {lastH2H.homeTeam} <strong className="text-[#111214]">{lastH2H.homeGoals}-{lastH2H.awayGoals}</strong> {lastH2H.awayTeam} ({formatShortMatchDate(lastH2H.date)})
                                  </span>
                                </div>
                              );
                            })()}
                          </div>

                          {leg.reason && (
                            <p className="text-xs text-[#7A7F87] leading-relaxed pt-0.5">{leg.reason}</p>
                          )}
                        </div>

                        {/* Dedicated Right Column with Rock-Steady Tabular Numbers */}
                        <div className="flex flex-col items-end justify-between self-stretch gap-2 shrink-0 pl-3 sm:pl-4 border-l border-[#F0F1F4] min-w-[84px] sm:min-w-[100px]">
                          <div className="text-right">
                            <div className="font-sport text-2xl sm:text-3xl font-black text-[#111214] tabular-nums leading-none tracking-tight">
                              {leg.modelProb}%
                            </div>
                            <div className="text-xs font-mono font-bold text-emerald-600 tabular-nums mt-1">
                              @{leg.odds.toFixed(2)}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {onToggleStarPick && (() => {
                              const isLegStarred = Boolean(
                                starredPickIds?.has(getStarredPickId(leg.matchId, leg.market))
                              );
                              const matchedFix = matches.find(m => m.id === leg.matchId);
                              return (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onToggleStarPick({
                                      ...leg,
                                      kickoffIso: matchedFix?.kickoffIso,
                                    })
                                  }
                                  aria-pressed={isLegStarred}
                                  title={
                                    isLegStarred
                                      ? 'Starred — click to remove star'
                                      : 'Star this prediction to follow up tomorrow'
                                  }
                                  className={`p-2 rounded-xl border cursor-pointer transition-colors ${
                                    isLegStarred
                                      ? 'bg-[#111214] border-[#111214] text-[#D6FA3B]'
                                      : 'bg-[#F4F5F7] border-[#EAECEF] text-[#7A7F87] hover:text-[#111214]'
                                  }`}
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      isLegStarred ? 'fill-[#D6FA3B] text-[#D6FA3B]' : ''
                                    }`}
                                  />
                                </button>
                              );
                            })()}

                            {/* Action Button */}
                            <button
                              onClick={() => onToggleLeg(leg)}
                              className={`px-3 sm:px-3.5 py-2 text-xs font-black tracking-wider uppercase rounded-full cursor-pointer border transition-all duration-150 active:scale-95 flex items-center gap-1.5 shrink-0 ${
                                isSelected
                                  ? 'bg-[#D6FA3B] text-[#111214] border-[#111214]'
                                  : 'bg-[#111214] hover:bg-[#D6FA3B] hover:text-[#111214] text-white border-[#111214]'
                              }`}
                            >
                              {isSelected ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>IN SLIP</span>
                                </>
                              ) : (
                                <span>+ ADD LEG</span>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <>
              <div className="bg-white border border-[#EAECEF] rounded-3xl p-4 space-y-3 shadow-[0_4px_16px_rgba(17,18,20,0.03)]">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-[#9CA3AF]" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      placeholder="Search fixtures or teams..."
                      className="w-full pl-10 pr-3 py-2 text-xs bg-[#F4F5F7] border border-[#EAECEF] rounded-xl text-[#111214] placeholder-[#9CA3AF] focus:outline-none focus:border-[#111214]"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'ALL', label: 'All' },
                        { id: 'UPCOMING', label: `Upcoming (${upcomingCount})` },
                        { id: 'SAFE_ONLY', label: 'High-Safety' },
                      ] as const
                    ).map(f => (
                      <button
                        key={f.id}
                        onClick={() => setStatusFilter(f.id)}
                        className={`px-3.5 py-2 text-xs font-bold rounded-full border cursor-pointer transition-all ${
                          statusFilter === f.id
                            ? 'bg-[#111214] text-[#D6FA3B] border-[#111214]'
                            : 'bg-[#F4F5F7] text-[#7A7F87] border-[#EAECEF] hover:text-[#111214]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                  <button
                    onClick={() => setSelectedLeague('ALL')}
                    className={`px-3.5 py-1.5 text-xs font-bold rounded-full whitespace-nowrap border cursor-pointer transition-all ${
                      selectedLeague === 'ALL'
                        ? 'bg-[#111214] text-[#D6FA3B] border-[#111214]'
                        : 'bg-[#F4F5F7] text-[#7A7F87] border-[#EAECEF] hover:text-[#111214]'
                    }`}
                  >
                    All Leagues
                  </button>
                  {leagues.map(l => (
                    <button
                      key={l.name}
                      onClick={() => setSelectedLeague(l.name)}
                      className={`px-3.5 py-1.5 text-xs font-bold rounded-full whitespace-nowrap border cursor-pointer transition-all ${
                        selectedLeague === l.name
                          ? 'bg-[#111214] text-[#D6FA3B] border-[#111214]'
                          : 'bg-[#F4F5F7] text-[#7A7F87] border-[#EAECEF] hover:text-[#111214]'
                      }`}
                    >
                      {l.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                {filteredMatches.slice(0, visibleCount).map(m => {
                  const activeLeg = slipLegs.find(l => l.matchId === m.id);
                  const mkts = computeMatchMarkets(m);

                  const goalButtons: {
                    market: SlipMarket;
                    short: string;
                    prob: number;
                    odds: number;
                  }[] = [
                    { market: 'OVER_05', short: 'O0.5', prob: mkts.over05, odds: mkts.odds.OVER_05 },
                    { market: 'UNDER_05', short: 'U0.5', prob: mkts.under05, odds: mkts.odds.UNDER_05 },
                    { market: 'OVER_15', short: 'O1.5', prob: mkts.over15, odds: mkts.odds.OVER_15 },
                    { market: 'UNDER_15', short: 'U1.5', prob: mkts.under15, odds: mkts.odds.UNDER_15 },
                    { market: 'OVER_25', short: 'O2.5', prob: mkts.over25, odds: mkts.odds.OVER_25 },
                    { market: 'UNDER_25', short: 'U2.5', prob: mkts.under25, odds: mkts.odds.UNDER_25 },
                    { market: 'OVER_35', short: 'O3.5', prob: mkts.over35, odds: mkts.odds.OVER_35 },
                    { market: 'UNDER_35', short: 'U3.5', prob: mkts.under35, odds: mkts.odds.UNDER_35 },
                  ];

                  const outcomeButtons: {
                    market: SlipMarket;
                    short: string;
                    prob: number;
                    odds: number;
                  }[] = [
                    { market: 'DC_1X', short: '1X', prob: mkts.dc1X, odds: mkts.odds.DC_1X },
                    { market: 'DC_X2', short: 'X2', prob: mkts.dcX2, odds: mkts.odds.DC_X2 },
                    { market: 'DC_12', short: '12', prob: mkts.dc12, odds: mkts.odds.DC_12 },
                    { market: 'HOME_WIN', short: '1', prob: mkts.homeWin, odds: mkts.odds.HOME_WIN },
                    { market: 'DRAW', short: 'X', prob: mkts.draw, odds: mkts.odds.DRAW },
                    { market: 'AWAY_WIN', short: '2', prob: mkts.awayWin, odds: mkts.odds.AWAY_WIN },
                    { market: 'BTTS', short: 'BTTS', prob: mkts.btts, odds: mkts.odds.BTTS },
                  ];

                  return (
                    <div
                      key={m.id}
                      className={`bg-white border rounded-[24px] p-4 space-y-3 transition-all shadow-[0_4px_16px_rgba(17,18,20,0.03)] ${
                        activeLeg ? 'border-[#111214] ring-2 ring-[#D6FA3B]/60' : 'border-[#EAECEF]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#F0F1F4] text-xs text-[#7A7F87]">
                        <div className="flex items-center gap-1.5">
                          <LeagueEmblem league={m.league} size="sm" />
                          <span className="font-bold text-[#111214]">{m.league}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{m.date}</span>
                        </div>
                        <div className="flex items-center gap-2 font-mono tabular-nums">
                          <span>
                            λ {m.homeGoalsPred}-{m.awayGoalsPred}
                          </span>
                          <span className="text-[#111214] font-bold">
                            {m.status === 'UPCOMING' ? 'Upcoming' : `FT ${m.realScore}`}
                          </span>
                          {onToggleStarPick && (() => {
                            const targetInput = activeLeg
                              ? { ...activeLeg, kickoffIso: m.kickoffIso }
                              : buildPrimaryStarInputFromMatch(m);
                            const isFixStarred = Boolean(
                              starredPickIds?.has(
                                getStarredPickId(targetInput.matchId, targetInput.market)
                              )
                            );
                            return (
                              <button
                                type="button"
                                onClick={() => onToggleStarPick(targetInput)}
                                aria-pressed={isFixStarred}
                                title={
                                  isFixStarred
                                    ? `Starred (${targetInput.label}) — click to unstar`
                                    : `Star ${targetInput.label} for tomorrow's follow-up`
                                }
                                className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
                                  isFixStarred
                                    ? 'bg-[#111214] border-[#111214] text-[#D6FA3B]'
                                    : 'bg-[#F4F5F7] border-[#EAECEF] text-[#7A7F87] hover:text-[#111214]'
                                }`}
                              >
                                <Star
                                  className={`w-3.5 h-3.5 ${
                                    isFixStarred ? 'fill-[#D6FA3B] text-[#D6FA3B]' : ''
                                  }`}
                                />
                              </button>
                            );
                          })()}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 py-1">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <ClubCrest name={m.homeTeam} size="sm" variant="home" />
                          <span className="font-sport text-base font-extrabold text-[#111214] truncate">
                            {m.homeTeam}
                          </span>
                        </div>
                        <span className="font-sport text-xs text-[#9CA3AF] font-bold px-2 shrink-0">VS</span>
                        <div className="flex items-center justify-end gap-2 min-w-0 flex-1 text-right">
                          <span className="font-sport text-base font-extrabold text-[#111214] truncate">
                            {m.awayTeam}
                          </span>
                          <ClubCrest name={m.awayTeam} size="sm" variant="away" />
                        </div>
                      </div>

                      <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                        {goalButtons.map(btn => {
                          const isSelected = activeLeg?.market === btn.market;
                          return (
                            <button
                              key={btn.market}
                              onClick={() => onToggleLeg(buildLegFromMatch(m, btn.market))}
                              className={`p-1.5 rounded-xl border text-center cursor-pointer transition-all ${
                                isSelected
                                  ? 'bg-[#D6FA3B] text-[#111214] border-[#111214] font-black'
                                  : btn.prob >= 85
                                  ? 'bg-emerald-50 border-emerald-200 text-[#111214] hover:border-[#111214]'
                                  : 'bg-[#F4F5F7] border-[#EAECEF] text-[#111214] hover:border-[#111214]/40'
                              }`}
                            >
                              <div className="text-[10px] font-bold">{btn.short}</div>
                              <div className="font-mono text-[11px] font-extrabold tabular-nums">
                                {btn.prob}%
                              </div>
                              <div className="text-[9px] font-mono opacity-70 tabular-nums">
                                @{btn.odds.toFixed(2)}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                        {outcomeButtons.map(btn => {
                          const isSelected = activeLeg?.market === btn.market;
                          return (
                            <button
                              key={btn.market}
                              onClick={() => onToggleLeg(buildLegFromMatch(m, btn.market))}
                              className={`p-1.5 rounded-xl border text-center cursor-pointer transition-all ${
                                isSelected
                                  ? 'bg-[#D6FA3B] text-[#111214] border-[#111214] font-black'
                                  : 'bg-[#F4F5F7] border-[#EAECEF] text-[#111214] hover:border-[#111214]/40'
                              }`}
                            >
                              <div className="text-[10px] font-bold">{btn.short}</div>
                              <div className="font-mono text-[11px] font-extrabold tabular-nums">
                                {btn.prob}%
                              </div>
                              <div className="text-[9px] font-mono opacity-70 tabular-nums">
                                @{btn.odds.toFixed(2)}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {visibleCount < filteredMatches.length && (
                  <div className="flex justify-center pt-2">
                    <button
                      onClick={() => setVisibleCount(prev => prev + 24)}
                      className="px-6 py-2.5 text-xs font-bold bg-[#111214] hover:bg-[#D6FA3B] hover:text-[#111214] text-white rounded-full cursor-pointer transition-all"
                    >
                      Load More Fixtures ({filteredMatches.length - visibleCount} remaining)
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Right Column: Selected Predictions & Saved Reference Lists (No Stake / No Checkout) */}
        {hasSideColumn && (
          <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-20">
            {slipLegs.length > 0 && (
              <div className="bg-white border border-[#EAECEF] rounded-[28px] p-5 space-y-4 shadow-[0_6px_24px_rgba(17,18,20,0.04)]">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#F0F1F4]">
                  <div>
                    <h3 className="font-sport text-lg font-extrabold text-[#111214]">
                      Selected Predictions ({slipLegs.length})
                    </h3>
                    <p className="text-[11px] text-[#7A7F87] font-mono tabular-nums mt-0.5">
                      Combined Odds {totalOdds.toFixed(2)}x · Hit Chance {combinedProb}%
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onClearSlip}
                    className="text-xs font-bold text-[#7A7F87] hover:text-rose-600 cursor-pointer transition-colors px-2.5 py-1 rounded-full hover:bg-rose-50"
                  >
                    Clear All
                  </button>
                </div>

                <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
                  {slipLegs.map(leg => {
                    const isStarred = Boolean(
                      starredPickIds?.has(getStarredPickId(leg.matchId, leg.market))
                    );
                    const matchedFix = matches.find(m => m.id === leg.matchId);

                    return (
                      <div
                        key={`${leg.matchId}_${leg.market}`}
                        className="bg-[#F4F5F7] border border-[#EAECEF] rounded-2xl p-3 flex items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="font-sport text-sm font-extrabold text-[#111214] truncate">
                            {leg.homeTeam} vs {leg.awayTeam}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono tabular-nums">
                            <span className="px-2 py-0.5 rounded-full bg-white border border-[#EAECEF] font-bold text-[#111214]">
                              {leg.label}
                            </span>
                            <span className="text-[#4B5563] font-bold">{leg.modelProb}%</span>
                            <span className="text-emerald-600 font-bold">
                              @{leg.odds.toFixed(2)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {onToggleStarPick && (
                            <button
                              type="button"
                              onClick={() =>
                                onToggleStarPick({
                                  ...leg,
                                  kickoffIso: matchedFix?.kickoffIso,
                                })
                              }
                              aria-pressed={isStarred}
                              title={isStarred ? 'Remove star' : 'Star prediction for reference'}
                              className={`p-1.5 rounded-xl border cursor-pointer transition-colors ${
                                isStarred
                                  ? 'bg-[#111214] border-[#111214] text-[#D6FA3B]'
                                  : 'bg-white border-[#EAECEF] text-[#7A7F87] hover:text-[#111214]'
                              }`}
                            >
                              <Star
                                className={`w-3.5 h-3.5 ${
                                  isStarred ? 'fill-[#D6FA3B] text-[#D6FA3B]' : ''
                                }`}
                              />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemoveLeg(leg.matchId, leg.market)}
                            aria-label={`Remove ${leg.homeTeam} vs ${leg.awayTeam} ${leg.label}`}
                            title="Remove pick"
                            className="p-1.5 rounded-xl bg-white border border-[#EAECEF] text-[#9CA3AF] hover:text-rose-600 hover:border-rose-200 cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {(correlatedSlipEval.hasContradiction ||
                  correlatedSlipEval.hasDuplicate ||
                  correlatedSlipEval.sameMatchGroupsCount > 0) && (
                  <div
                    className={`rounded-xl border px-3 py-2 text-[11px] font-medium ${
                      correlatedSlipEval.hasContradiction || correlatedSlipEval.hasDuplicate
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : 'bg-[#F4F5F7] border-[#EAECEF] text-[#4B5563]'
                    }`}
                  >
                    {correlatedSlipEval.hasContradiction
                      ? 'Contradictory same-match selections detected (0% joint chance on the 15×15 grid).'
                      : correlatedSlipEval.hasDuplicate
                      ? 'Duplicate selection detected on the same fixture.'
                      : `Same-match legs integrated jointly across the 15×15 score matrix (${correlatedSlipEval.combinedWinProbPct}% joint${
                          correlatedSlipEval.naiveIndependentProbPct !== null
                            ? ` vs ${correlatedSlipEval.naiveIndependentProbPct}% naive`
                            : ''
                        }).`}
                  </div>
                )}

                {saveNotice && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-800">
                    {saveNotice}
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  {onToggleStarPick && (
                    <button
                      type="button"
                      onClick={handleStarAllSelected}
                      className="w-full flat-press min-h-[44px] px-4 py-2.5 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-sport text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Star className="w-4 h-4 fill-[#111214] text-[#111214]" />
                      <span>
                        {unstarredSelectedCount > 0
                          ? `Star All (${unstarredSelectedCount}) for Reference`
                          : 'All Picks Starred'}
                      </span>
                    </button>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleCopyPredictions}
                      className="min-h-[40px] px-3.5 py-2 rounded-full bg-[#111214] hover:bg-[#232529] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      {copiedList ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#D6FA3B]" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy Picks</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleSaveCurrentSlip}
                      className="min-h-[40px] px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-[#EAECEF] border border-[#EAECEF] text-[#111214] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      <span>Save List</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Saved Reference Lists */}
            {savedSlips.length > 0 && (
              <div className="bg-white border border-[#EAECEF] rounded-3xl p-4 space-y-3 shadow-[0_4px_16px_rgba(17,18,20,0.03)]">
                <div className="flex items-center justify-between border-b border-[#F0F1F4] pb-2">
                  <span className="font-sport text-sm font-extrabold uppercase tracking-wider text-[#111214]">
                    Saved Lists ({savedSlips.length})
                  </span>
                  <button
                    onClick={() => setSavedSlips([])}
                    className="text-xs font-semibold text-[#7A7F87] hover:text-rose-600 cursor-pointer transition-colors"
                  >
                    Clear All
                  </button>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {savedSlips.map(s => (
                    <div
                      key={s.id}
                      className="bg-[#F4F5F7] border border-[#EAECEF] rounded-2xl p-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-bold text-[#111214]">
                          <span>{s.legs.length} picks</span>
                          <span className="text-emerald-600 font-mono tabular-nums">
                            {s.totalOdds.toFixed(2)}x
                          </span>
                          <span className="text-[11px] text-[#9CA3AF] font-mono">{s.createdAt}</span>
                        </div>
                        <div className="text-[11px] text-[#7A7F87] truncate">
                          {s.legs
                            .slice(0, 2)
                            .map(l => `${l.homeTeam} vs ${l.awayTeam}`)
                            .join(' · ')}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => onReplaceSlip(s.legs)}
                          className="px-3.5 py-1 text-xs font-bold bg-[#111214] hover:bg-[#D6FA3B] hover:text-[#111214] text-white rounded-full cursor-pointer transition-all"
                        >
                          Load
                        </button>
                        <button
                          onClick={() => setSavedSlips(prev => prev.filter(item => item.id !== s.id))}
                          className="p-1 text-[#9CA3AF] hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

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
  RefreshCw,
  Send,
  BookmarkPlus,
  DollarSign,
  TrendingUp,
  ScanLine,
  Calendar,
  Star,
} from 'lucide-react';
import type { Match, SlipLeg, SlipMarket, SavedSlip, StarredPickInput } from '../types/predictor';
import {
  computeMatchMarkets,
  buildLegFromMatch,
  evaluateLegResult,
  generateBestLockSlip,
} from '../utils/predictionEngine';
import { buildPrimaryStarInputFromMatch, getStarredPickId } from '../utils/trackerEngine';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';

interface SlipBuilderProps {
  matches: Match[];
  leagues: { name: string; matchesCount: number }[];
  slipLegs: SlipLeg[];
  onToggleLeg: (leg: SlipLeg) => void;
  onRemoveLeg: (matchId: string) => void;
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

  const availableDates = useMemo(() => {
    const unique = Array.from(new Set(matches.map(m => m.date).filter(Boolean)));
    const upcomingDates = Array.from(
      new Set(matches.filter(m => m.status === 'UPCOMING').map(m => m.date))
    ).sort();
    if (upcomingDates.length >= 5) {
      return upcomingDates.slice(0, 10);
    }
    const recentFinished = unique
      .filter(d => !upcomingDates.includes(d))
      .sort()
      .reverse()
      .slice(0, 7);

    return [...upcomingDates, ...recentFinished]
      .filter((v, i, a) => a.indexOf(v) === i)
      .sort()
      .slice(-10);
  }, [matches]);

  const [leftTab, setLeftTab] = useState<'LOCKS' | 'FIXTURES'>('LOCKS');
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UPCOMING' | 'SAFE_ONLY'>('ALL');
  const [visibleCount, setVisibleCount] = useState<number>(24);

  const [stake, setStake] = useState<number>(50);
  const [trackStatus, setTrackStatus] = useState<string | null>(null);
  const [isSubmittingTrack, setIsSubmittingTrack] = useState<boolean>(false);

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

  const potentialPayout = useMemo(() => {
    return Math.round(stake * totalOdds * 100) / 100;
  }, [stake, totalOdds]);

  const combinedProb = useMemo(() => {
    if (slipLegs.length === 0) return 0;
    const p = slipLegs.reduce((acc, l) => acc * (l.modelProb / 100), 1.0);
    return Math.round(p * 1000) / 10;
  }, [slipLegs]);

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
      stake,
      totalOdds,
      potentialPayout,
      expectedValuePct,
      legs: [...slipLegs],
    };
    setSavedSlips(prev => [newSaved, ...prev.slice(0, 19)]);
    setTrackStatus('Slip saved successfully!');
    setTimeout(() => setTrackStatus(null), 3000);
  };

  const handleTrackCurrentSlip = async () => {
    if (!onTrackSlip || slipLegs.length === 0) return;
    setIsSubmittingTrack(true);
    try {
      const res = await onTrackSlip({
        mode: slipLegs.length > 1 ? 'PARLAY' : 'SINGLES',
        stake,
        totalOdds,
        potentialPayout,
        legs: slipLegs,
      });
      if (res.added) {
        setTrackStatus('Successfully synced to Won & Lost Platform!');
      } else {
        setTrackStatus(res.error || 'Failed to track slip.');
      }
    } finally {
      setIsSubmittingTrack(false);
      setTimeout(() => setTrackStatus(null), 4000);
    }
  };

  const upcomingCount = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').length,
    [matches]
  );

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
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#F7B02E]">
          <Lock className="w-3 h-3" />
          Ultra Lock
        </span>
      );
    }
    if (safetyTier === 'BANKER') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-white">
          <ShieldCheck className="w-3 h-3 text-[#F7B02E]" />
          Banker
        </span>
      );
    }
    return <span className="text-[11px] font-semibold text-[#918C82]">Solid</span>;
  };

  const hasSideColumn = slipLegs.length > 0 || savedSlips.length > 0;

  return (
    <div className="space-y-6 animate-flat-reveal">
      {/* Lock Slip Engine Control Panel */}
      <div className="bg-[#141310] border border-[#2B2822] rounded-[28px] p-5 sm:p-6 space-y-4 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-sport text-2xl font-black text-white tracking-tight">
              Lock Slip Builder
            </h2>
            <p className="text-xs text-[#918C82] mt-0.5">
              Scans Poisson λ xG, ELO ratings, and Double Chance / O/U markets to construct the highest-certainty parlays.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 shrink-0">
            {onOpenAnalyzer && (
              <button
                type="button"
                onClick={onOpenAnalyzer}
                className="flat-press min-h-[44px] px-4 py-2.5 rounded-2xl font-sport text-xs font-bold uppercase tracking-wider text-white bg-[#181714] hover:bg-[#241D12] hover:text-[#F7B02E] border border-[#2B2822] hover:border-[#F7B02E]/50 cursor-pointer flex items-center justify-center gap-2"
              >
                <ScanLine className="w-4 h-4 text-[#F7B02E]" />
                <span>Analyze Slip Photo</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleGenerateLockSlip}
              className="flat-press min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#F7B02E] hover:bg-[#FFC857] text-[#0D0C0A] font-sport text-sm font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow-[0_0_22px_rgba(247,176,46,0.24)]"
            >
              <Sparkles className="w-4 h-4" />
              <span>Generate Slip ({legCount} Legs)</span>
            </button>
          </div>
        </div>

        {/* Configuration Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 pt-4 border-t border-[#2B2822]">
          {/* Certainty Threshold: Unified 3-Segment Selector */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-[#918C82] block uppercase tracking-wider">
              Certainty Threshold
            </label>
            <div className="bg-[#0F0E0C] border border-[#2B2822] rounded-2xl p-1 grid grid-cols-3 gap-1">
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
                    className={`py-2 px-2 rounded-xl border text-center transition-all duration-150 cursor-pointer ${
                      active
                        ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75 font-bold shadow-[inset_0_1px_0_rgba(247,176,46,0.2)]'
                        : 'bg-transparent text-[#918C82] border-transparent hover:text-white hover:bg-white/[0.03]'
                    }`}
                  >
                    <span className="block text-[11px] font-bold leading-tight whitespace-nowrap">
                      {item.title}
                    </span>
                    <span
                      className={`block text-[10px] font-mono tabular-nums mt-0.5 leading-tight ${
                        active ? 'text-[#FFC857]' : 'text-[#757067]'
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
            <label className="text-xs font-bold text-[#918C82] flex items-center justify-between gap-1.5 uppercase tracking-wider">
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#F7B02E]" />
                Target Legs
              </span>
              <span className="text-[10px] font-mono text-[#757067] normal-case">1–30 games</span>
            </label>
            <div className="flex items-stretch gap-2">
              <div className="bg-[#0F0E0C] border border-[#2B2822] rounded-2xl p-1 grid grid-cols-6 gap-0.5 flex-1">
                {[2, 3, 4, 5, 6, 8].map(n => {
                  const active = legCount === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectPresetLegs(n)}
                      className={`py-2 text-xs font-mono font-bold rounded-xl border cursor-pointer tabular-nums transition-all ${
                        active
                          ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75 shadow-[inset_0_1px_0_rgba(247,176,46,0.22)]'
                          : 'bg-transparent text-[#918C82] border-transparent hover:text-white hover:bg-white/[0.03]'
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
                  className="w-full py-2 px-2 text-center text-xs font-mono font-bold bg-[#0F0E0C] border border-[#2B2822] focus:border-[#F7B02E] rounded-2xl text-white placeholder-[#757067] focus:outline-none tabular-nums"
                />
              </div>
            </div>
          </div>

          {/* Fixture Pool & League */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-[#918C82] uppercase tracking-wider block">
              Fixture Pool &amp; League
            </label>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={scope}
                onChange={e => setScope(e.target.value as 'AUTO' | 'UPCOMING' | 'ALL')}
                className="px-3 py-2.5 text-xs bg-[#0F0E0C] border border-[#2B2822] rounded-2xl text-white focus:outline-none focus:border-[#F7B02E]"
              >
                <option value="AUTO">Auto (Upcoming)</option>
                <option value="UPCOMING">Upcoming ({upcomingCount})</option>
                <option value="ALL">All History</option>
              </select>

              <select
                value={generatorLeague}
                onChange={e => setGeneratorLeague(e.target.value)}
                className="px-3 py-2.5 text-xs bg-[#0F0E0C] border border-[#2B2822] rounded-2xl text-white focus:outline-none focus:border-[#F7B02E]"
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
        <div className="pt-3 border-t border-[#2B2822] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-bold text-[#918C82] flex items-center gap-1.5 uppercase tracking-wider shrink-0">
              <Calendar className="w-3.5 h-3.5 text-[#F7B02E]" />
              Fixture Day Picker
            </label>
            <span className="text-[11px] font-mono text-[#F7B02E] whitespace-nowrap">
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
                  ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/80 font-bold'
                  : 'bg-[#0F0E0C] text-[#918C82] border-[#2B2822] hover:text-white hover:border-white/20'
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
                      ? 'bg-[#241D12] text-white border-[#F7B02E]/80 font-bold'
                      : 'bg-[#0F0E0C] text-[#918C82] border-[#2B2822] hover:text-white hover:border-white/20'
                  }`}
                >
                  <span className={`text-[10px] leading-none uppercase ${active ? 'text-[#F7B02E]' : ''}`}>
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
        <div className="pt-3 border-t border-[#2B2822] space-y-2">
          <span className="text-xs font-bold text-[#918C82] block uppercase tracking-wider">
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
                  className={`px-3.5 py-2 text-xs font-bold rounded-xl border transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75'
                      : 'bg-[#0F0E0C] text-[#918C82] border-[#2B2822] hover:text-white hover:border-white/20'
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
              <Sparkles className="w-3.5 h-3.5 text-[#F7B02E]" />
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
              <Layers className="w-3.5 h-3.5 text-[#F7B02E]" />
              <span>All Fixtures (O/U 0.5–3.5)</span>
            </button>
          </div>

          {leftTab === 'LOCKS' ? (
            <div className="space-y-3">
              {candidatesHitSummary && (
                <div className="bg-[#181714] border border-[#2B2822] rounded-2xl px-4 py-3 flex items-center justify-between text-xs">
                  <span className="text-[#918C82]">Settled candidate hit rate:</span>
                  <span className="font-mono font-bold text-[#F7B02E] tabular-nums">
                    {candidatesHitSummary.won}/{candidatesHitSummary.total} Won ({candidatesHitSummary.pct}%)
                  </span>
                </div>
              )}

              {lockGeneration.topCandidates.length === 0 ? (
                <div className="bg-[#181714] border border-[#2B2822] rounded-3xl p-8 text-center text-xs text-[#918C82]">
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
                      className={`flat-hover-lift bg-[#181714] border rounded-3xl p-5 transition-all ${
                        isSelected
                          ? 'border-[#F7B02E] shadow-[0_0_20px_rgba(247,176,46,0.14)]'
                          : 'border-[#2B2822]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="space-y-2 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#918C82]">
                            <span className="font-mono font-bold text-[#F7B02E] tabular-nums">
                              #{idx + 1}
                            </span>
                            <span aria-hidden="true">·</span>
                            {renderSafetyLabel(leg.safetyTier)}
                            <span aria-hidden="true">·</span>
                            <LeagueEmblem league={leg.league} size="sm" />
                            <span className="font-semibold text-white">{leg.league}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{leg.date}</span>
                            {res === 'WON' && (
                              <span className="text-[#F7B02E] font-bold flex items-center gap-1 tabular-nums">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Won ({leg.realScore})
                              </span>
                            )}
                            {res === 'LOST' && (
                              <span className="text-rose-400 font-bold flex items-center gap-1 tabular-nums">
                                <XCircle className="w-3.5 h-3.5" /> Lost ({leg.realScore})
                              </span>
                            )}
                          </div>

                          {/* Stacked Teams Clean Layout - Never Collides with Right Column */}
                          <div className="space-y-1.5 my-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <ClubCrest name={leg.homeTeam} size="sm" variant="home" />
                              <span className="font-sport text-base sm:text-lg font-bold text-white tracking-tight truncate">
                                {leg.homeTeam}
                              </span>
                              <span className="text-[10px] font-mono font-medium text-[#918C82] ml-auto shrink-0 uppercase tracking-wider">
                                Home
                              </span>
                            </div>
                            <div className="flex items-center gap-2 min-w-0">
                              <ClubCrest name={leg.awayTeam} size="sm" variant="away" />
                              <span className="font-sport text-base sm:text-lg font-bold text-[#D6D0C4] tracking-tight truncate">
                                {leg.awayTeam}
                              </span>
                              <span className="text-[10px] font-mono font-medium text-[#918C82] ml-auto shrink-0 uppercase tracking-wider">
                                Away
                              </span>
                            </div>
                          </div>

                          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#F7B02E]/12 border border-[#F7B02E]/35 text-xs font-bold text-[#F7B02E] font-mono">
                            <span>Pick: {leg.label}</span>
                          </div>

                          {leg.reason && (
                            <p className="text-xs text-[#918C82] leading-relaxed pt-0.5">{leg.reason}</p>
                          )}
                        </div>

                        {/* Dedicated Right Column with Rock-Steady Tabular Numbers */}
                        <div className="flex flex-col items-end justify-between self-stretch gap-2 shrink-0 pl-3 sm:pl-4 border-l border-white/5 min-w-[84px] sm:min-w-[100px]">
                          <div className="text-right">
                            <div className="font-sport text-2xl sm:text-3xl font-black text-white tabular-nums leading-none tracking-tight">
                              {leg.modelProb}%
                            </div>
                            <div className="text-xs font-mono font-bold text-[#F7B02E] tabular-nums mt-1">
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
                                      ? 'bg-[#241D12] border-[#F7B02E]/75 text-[#F7B02E]'
                                      : 'bg-[#211F1B] border-[#2B2822] text-[#918C82] hover:text-[#F7B02E] hover:border-[#F7B02E]/50'
                                  }`}
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      isLegStarred ? 'fill-[#F7B02E] text-[#F7B02E]' : ''
                                    }`}
                                  />
                                </button>
                              );
                            })()}

                            {/* Action Button */}
                            <button
                              onClick={() => onToggleLeg(leg)}
                              className={`px-3 sm:px-3.5 py-2 text-xs font-black tracking-wider uppercase rounded-xl cursor-pointer border transition-all duration-150 active:scale-95 flex items-center gap-1.5 shrink-0 ${
                                isSelected
                                  ? 'bg-[#F7B02E] text-[#0D0C0A] border-[#F7B02E] shadow-[0_0_15px_rgba(247,176,46,0.3)]'
                                  : 'bg-[#211F1B] hover:bg-white hover:text-[#0D0C0A] text-white border-[#2B2822] hover:border-white shadow-sm'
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
              <div className="bg-[#181714] border border-[#2B2822] rounded-3xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-[#918C82]" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      placeholder="Search fixtures or teams..."
                      className="w-full pl-10 pr-3 py-2 text-xs bg-[#12110E] border border-[#2B2822] rounded-xl text-white placeholder-[#757067] focus:outline-none focus:border-[#F7B02E]"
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
                        className={`px-3.5 py-2 text-xs font-bold rounded-xl border cursor-pointer transition-all ${
                          statusFilter === f.id
                            ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75'
                            : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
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
                    className={`px-3.5 py-1.5 text-xs font-bold rounded-xl whitespace-nowrap border cursor-pointer transition-all ${
                      selectedLeague === 'ALL'
                        ? 'bg-white text-[#0D0C0A] border-white'
                        : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
                    }`}
                  >
                    All Leagues
                  </button>
                  {leagues.map(l => (
                    <button
                      key={l.name}
                      onClick={() => setSelectedLeague(l.name)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl whitespace-nowrap border cursor-pointer transition-all ${
                        selectedLeague === l.name
                          ? 'bg-white text-[#0D0C0A] border-white font-bold'
                          : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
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
                      className={`bg-[#181714] border rounded-3xl p-4 space-y-3 transition-all ${
                        activeLeg ? 'border-[#F7B02E] shadow-[0_0_15px_rgba(247,176,46,0.14)]' : 'border-[#2B2822]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#2B2822] text-xs text-[#918C82]">
                        <div className="flex items-center gap-1.5">
                          <LeagueEmblem league={m.league} size="sm" />
                          <span className="font-semibold text-[#F7B02E]">{m.league}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{m.date}</span>
                        </div>
                        <div className="flex items-center gap-2 font-mono tabular-nums">
                          <span>
                            λ {m.homeGoalsPred}-{m.awayGoalsPred}
                          </span>
                          <span className="text-white font-bold">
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
                                    ? 'bg-[#241D12] border-[#F7B02E]/70 text-[#F7B02E]'
                                    : 'bg-[#12110E] border-[#2B2822] text-[#918C82] hover:text-[#F7B02E]'
                                }`}
                              >
                                <Star
                                  className={`w-3.5 h-3.5 ${
                                    isFixStarred ? 'fill-[#F7B02E] text-[#F7B02E]' : ''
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
                          <span className="font-sport text-base font-bold text-white truncate">
                            {m.homeTeam}
                          </span>
                        </div>
                        <span className="font-sport text-xs text-[#F7B02E] font-bold px-2 shrink-0">VS</span>
                        <div className="flex items-center justify-end gap-2 min-w-0 flex-1 text-right">
                          <span className="font-sport text-base font-bold text-white truncate">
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
                                  ? 'bg-[#F7B02E] text-[#0D0C0A] border-[#F7B02E] font-black shadow-[0_0_10px_rgba(247,176,46,0.3)]'
                                  : btn.prob >= 85
                                  ? 'bg-[#12110E] border-[#F7B02E]/40 text-white hover:border-[#F7B02E]'
                                  : 'bg-[#12110E] border-[#2B2822] text-[#CEC9BE] hover:border-[#F7B02E]/50'
                              }`}
                            >
                              <div className="text-[10px] font-bold">{btn.short}</div>
                              <div className="font-mono text-[11px] font-bold tabular-nums">
                                {btn.prob}%
                              </div>
                              <div className="text-[9px] font-mono opacity-75 tabular-nums">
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
                                  ? 'bg-[#F7B02E] text-[#0D0C0A] border-[#F7B02E] font-black shadow-[0_0_10px_rgba(247,176,46,0.3)]'
                                  : 'bg-[#12110E] border-[#2B2822] text-[#CEC9BE] hover:border-[#F7B02E]/50'
                              }`}
                            >
                              <div className="text-[10px] font-bold">{btn.short}</div>
                              <div className="font-mono text-[11px] font-bold tabular-nums">
                                {btn.prob}%
                              </div>
                              <div className="text-[9px] font-mono opacity-75 tabular-nums">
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
                      className="px-6 py-2.5 text-xs font-bold bg-[#181714] hover:bg-[#F7B02E] hover:text-[#0D0C0A] text-white rounded-xl border border-[#2B2822] cursor-pointer transition-all"
                    >
                      Load More Fixtures ({filteredMatches.length - visibleCount} remaining)
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Right Column: Active Betslip & Saved Slips Panel */}
        {hasSideColumn && (
          <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-20">
            {/* Active Betslip Drawer */}
            {slipLegs.length > 0 && (
              <div className="bg-[#181714] border-2 border-[#F7B02E]/50 rounded-[28px] p-5 space-y-4 shadow-2xl backdrop-blur-md">
                <div className="flex items-center justify-between border-b border-[#2B2822] pb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-2.5 h-2.5 rounded-full bg-[#F7B02E] animate-pulse" />
                    <span className="font-sport text-base font-black uppercase tracking-wider text-white">
                      Active Betslip ({slipLegs.length} Legs)
                    </span>
                  </div>

                  <button
                    onClick={onClearSlip}
                    className="text-xs text-[#918C82] hover:text-rose-400 cursor-pointer transition-colors"
                  >
                    Clear Slip
                  </button>
                </div>

                {/* Selected Legs List */}
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {slipLegs.map(leg => (
                    <div
                      key={`${leg.matchId}_${leg.market}`}
                      className="bg-[#11100D] border border-[#2B2822] rounded-2xl p-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-sport font-bold text-white truncate">
                          {leg.homeTeam} vs {leg.awayTeam}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-[#F7B02E] font-mono mt-0.5">
                          <span className="font-bold">{leg.label}</span>
                          <span className="text-[#918C82]">·</span>
                          <span>{leg.modelProb}%</span>
                          <span className="text-[#918C82]">·</span>
                          <span className="text-white font-bold">@{leg.odds.toFixed(2)}</span>
                        </div>
                      </div>

                      <button
                        onClick={() => onRemoveLeg(leg.matchId)}
                        title="Remove leg"
                        className="p-1.5 text-[#757067] hover:text-rose-400 hover:bg-rose-500/10 rounded-lg cursor-pointer transition-colors shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Betslip Odds & Payout Metrics */}
                <div className="bg-[#11100D] border border-[#2B2822] rounded-2xl p-4 space-y-3">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-[#918C82] block">Combined Odds</span>
                      <span className="font-sport text-2xl font-black text-[#F7B02E] tabular-nums">
                        {totalOdds.toFixed(2)}x
                      </span>
                    </div>

                    <div>
                      <span className="text-[#918C82] block">Win Probability</span>
                      <span className="font-sport text-2xl font-black text-white tabular-nums">
                        {combinedProb}%
                      </span>
                    </div>
                  </div>

                  {/* Stake Input with Quick Chips */}
                  <div className="pt-2 border-t border-[#2B2822] space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#918C82]">Wager Stake ($)</span>
                      <span className="text-white font-bold font-mono">${stake}</span>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      {[10, 25, 50, 100].map(amt => (
                        <button
                          key={amt}
                          onClick={() => setStake(amt)}
                          className={`py-1.5 text-xs font-mono font-bold rounded-xl border transition-all cursor-pointer ${
                            stake === amt
                              ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75'
                              : 'bg-[#181714] text-[#918C82] border-[#2B2822] hover:text-white'
                          }`}
                        >
                          ${amt}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Potential Return */}
                  <div className="flex items-center justify-between pt-2 border-t border-[#2B2822]">
                    <span className="text-xs font-bold text-white uppercase tracking-wider">
                      Potential Payout
                    </span>
                    <span className="font-sport text-2xl font-black text-[#F7B02E] tabular-nums">
                      ${potentialPayout.toFixed(2)}
                    </span>
                  </div>
                </div>

                {/* Feedback Notice */}
                {trackStatus && (
                  <div className="p-3 rounded-xl bg-[#241D12] border border-[#F7B02E]/50 text-xs font-bold text-[#F7B02E] flex items-center gap-2 animate-fade-in">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{trackStatus}</span>
                  </div>
                )}

                {/* Modern Action Buttons */}
                <div className="space-y-2 pt-1">
                  {/* Track in Won & Lost Platform */}
                  <button
                    onClick={handleTrackCurrentSlip}
                    disabled={isSubmittingTrack}
                    className="w-full group relative py-3.5 px-4 rounded-2xl font-sport text-xs font-black uppercase tracking-wider text-[#0D0C0A] bg-gradient-to-r from-[#F7B02E] via-[#FFC857] to-[#E59A17] shadow-[0_0_25px_rgba(247,176,46,0.35)] hover:shadow-[0_0_35px_rgba(247,176,46,0.55)] active:scale-95 transition-all duration-200 cursor-pointer flex items-center justify-center gap-2 border border-[#F7B02E]/60 overflow-hidden disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                    <span>{isSubmittingTrack ? 'Tracking Slip...' : 'Track in Won & Lost Platform'}</span>
                  </button>

                  {/* Save Slip Locally */}
                  <button
                    onClick={handleSaveCurrentSlip}
                    className="w-full py-3 px-4 rounded-2xl font-sport text-xs font-bold uppercase tracking-wider text-white bg-[#141310] hover:bg-[#241D12] hover:text-[#F7B02E] border border-[#2B2822] hover:border-[#F7B02E]/50 active:scale-95 transition-all duration-200 cursor-pointer flex items-center justify-center gap-2"
                  >
                    <BookmarkPlus className="w-4 h-4" />
                    <span>Lock In &amp; Save Slip</span>
                  </button>
                </div>
              </div>
            )}

            {/* Saved Slips History */}
            {savedSlips.length > 0 && (
              <div className="bg-[#181714] border border-[#2B2822] rounded-3xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-[#2B2822] pb-2">
                  <span className="font-sport text-sm font-bold uppercase tracking-wider text-white">
                    Saved Slips ({savedSlips.length})
                  </span>
                  <button
                    onClick={() => setSavedSlips([])}
                    className="text-xs text-[#918C82] hover:text-rose-400 cursor-pointer transition-colors"
                  >
                    Clear All
                  </button>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {savedSlips.map(s => (
                    <div
                      key={s.id}
                      className="bg-[#11100D] border border-[#2B2822] rounded-2xl p-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-semibold text-white">
                          <span>{s.mode}</span>
                          <span className="text-[#F7B02E] font-mono tabular-nums">
                            {s.totalOdds.toFixed(2)}x
                          </span>
                          <span className="text-[11px] text-[#757067] font-mono">{s.createdAt}</span>
                        </div>
                        <div className="text-[11px] text-[#918C82] truncate font-mono tabular-nums">
                          {s.legs.length} legs · ${s.stake} → ${s.potentialPayout}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => onReplaceSlip(s.legs)}
                          className="px-3.5 py-1 text-xs font-bold bg-[#181714] hover:bg-[#F7B02E] hover:text-[#0D0C0A] text-white rounded-xl cursor-pointer border border-[#2B2822] transition-all"
                        >
                          Load
                        </button>
                        <button
                          onClick={() => setSavedSlips(prev => prev.filter(item => item.id !== s.id))}
                          className="p-1 text-[#757067] hover:text-rose-400 cursor-pointer"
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

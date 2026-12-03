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
} from 'lucide-react';
import type { Match, SlipLeg, SlipMarket, SavedSlip } from '../types/predictor';
import {
  computeMatchMarkets,
  buildLegFromMatch,
  evaluateLegResult,
  generateBestLockSlip,
} from '../utils/predictionEngine';
import { ClubCrest } from './SportsVisuals';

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
  onReplaceSlip,
}) => {
  const [tier, setTier] = useState<'ULTRA_SAFE' | 'BANKER' | 'BALANCED'>('ULTRA_SAFE');
  const [legCount, setLegCount] = useState<number>(4);
  const [scope, setScope] = useState<'AUTO' | 'UPCOMING' | 'ALL'>('AUTO');
  const [generatorLeague, setGeneratorLeague] = useState<string>('ALL');
  const [enabledGroups, setEnabledGroups] = useState<string[]>([
    'OU_05',
    'OU_15',
    'OU_35',
    'DC',
  ]);

  const [leftTab, setLeftTab] = useState<'LOCKS' | 'FIXTURES'>('LOCKS');
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UPCOMING' | 'SAFE_ONLY'>('ALL');
  const [visibleCount, setVisibleCount] = useState<number>(24);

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
      : ['OVER_05', 'OVER_15', 'UNDER_35', 'DC_1X', 'DC_X2'];
  }, [enabledGroups]);

  const lockGeneration = useMemo(() => {
    return generateBestLockSlip(matches, {
      tier,
      legCount,
      allowedMarkets,
      scope,
      league: generatorLeague,
    });
  }, [matches, tier, legCount, allowedMarkets, scope, generatorLeague]);

  useEffect(() => {
    if (!hasAutoPopulated.current && matches.length > 0) {
      hasAutoPopulated.current = true;
      if (slipLegs.length === 0 && lockGeneration.slipLegs.length > 0) {
        onReplaceSlip(lockGeneration.slipLegs);
      }
    }
  }, [matches.length, slipLegs.length, lockGeneration.slipLegs, onReplaceSlip]);

  const handleGenerateLockSlip = () => {
    const res = generateBestLockSlip(matches, {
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

  const upcomingCount = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').length,
    [matches]
  );

  const filteredMatches = useMemo(() => {
    return matches.filter(m => {
      if (selectedLeague !== 'ALL' && m.league !== selectedLeague) return false;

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
  }, [matches, selectedLeague, searchQuery, statusFilter]);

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
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#00B4F0]">
          <Lock className="w-3 h-3" />
          Ultra Lock
        </span>
      );
    }
    if (safetyTier === 'BANKER') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-white">
          <ShieldCheck className="w-3 h-3 text-[#00B4F0]" />
          Banker
        </span>
      );
    }
    return <span className="text-[11px] font-semibold text-[#94A3B8]">Solid</span>;
  };

  return (
    <div className="space-y-6 animate-flat-reveal">
      {/* Lock Slip Engine Control Panel */}
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-sport text-2xl font-extrabold text-white tracking-wide">
              Lock Slip Builder
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Scans Poisson λ xG, ELO ratings, and Over/Under 0.5–3.5 markets to build the highest-certainty legs.
            </p>
          </div>

          <button
            onClick={handleGenerateLockSlip}
            className="flat-press flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold bg-[#00B4F0] hover:bg-[#38BDF8] text-[#05080B] rounded-md cursor-pointer shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
            Generate Lock Slip ({legCount} Legs)
          </button>
        </div>

        {/* Configuration Controls */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-[#1A2B3A]">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#94A3B8] block">
              Certainty Threshold
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'ULTRA_SAFE', label: 'Ultra 88%+' },
                  { id: 'BANKER', label: 'Banker 76%+' },
                  { id: 'BALANCED', label: 'Balanced 64%+' },
                ] as const
              ).map(item => (
                <button
                  key={item.id}
                  onClick={() => setTier(item.id)}
                  className={`flat-press py-2 px-2 text-xs font-semibold rounded-md border cursor-pointer ${
                    tier === item.id
                      ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0] font-bold'
                      : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A] hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#94A3B8] flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#00B4F0]" />
              Target Legs
            </label>
            <div className="grid grid-cols-6 gap-1.5">
              {[2, 3, 4, 5, 6, 8].map(n => (
                <button
                  key={n}
                  onClick={() => setLegCount(n)}
                  className={`flat-press py-2 text-xs font-mono font-bold rounded-md border cursor-pointer tabular-nums ${
                    legCount === n
                      ? 'bg-white text-[#05080B] border-white'
                      : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A] hover:text-white'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#94A3B8]">Fixture Pool &amp; League</label>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={scope}
                onChange={e => setScope(e.target.value as 'AUTO' | 'UPCOMING' | 'ALL')}
                className="px-2.5 py-2 text-xs bg-[#05080B] border border-[#1A2B3A] rounded-md text-white focus:outline-none focus:border-[#00B4F0]"
              >
                <option value="AUTO">Auto (Upcoming First)</option>
                <option value="UPCOMING">Upcoming Only ({upcomingCount})</option>
                <option value="ALL">All / Verify History</option>
              </select>

              <select
                value={generatorLeague}
                onChange={e => setGeneratorLeague(e.target.value)}
                className="px-2.5 py-2 text-xs bg-[#05080B] border border-[#1A2B3A] rounded-md text-white focus:outline-none focus:border-[#00B4F0]"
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

        {/* Market Pool Buttons */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2">
          <span className="text-xs font-semibold text-[#94A3B8] mr-1">Markets:</span>
          {MARKET_GROUPS.map(g => {
            const active = enabledGroups.includes(g.id);
            return (
              <button
                key={g.id}
                onClick={() => toggleMarketGroup(g.id)}
                className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-md border cursor-pointer ${
                  active
                    ? 'bg-white text-[#05080B] border-white'
                    : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A] hover:text-white'
                }`}
              >
                {g.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className={`${savedSlips.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-4`}>
          <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-1.5 grid grid-cols-2 gap-1.5">
            <button
              onClick={() => setLeftTab('LOCKS')}
              className={`flat-press py-2 px-3 text-xs font-bold rounded-md flex items-center justify-center gap-1.5 cursor-pointer ${
                leftTab === 'LOCKS'
                  ? 'bg-[#00B4F0] text-[#05080B]'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Top Lock Legs ({lockGeneration.topCandidates.length})
            </button>
            <button
              onClick={() => setLeftTab('FIXTURES')}
              className={`flat-press py-2 px-3 text-xs font-bold rounded-md flex items-center justify-center gap-1.5 cursor-pointer ${
                leftTab === 'FIXTURES'
                  ? 'bg-[#00B4F0] text-[#05080B]'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              All Fixtures (O/U 0.5–3.5)
            </button>
          </div>

          {leftTab === 'LOCKS' ? (
            <div className="space-y-3">
              {candidatesHitSummary && (
                <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg px-4 py-2.5 flex items-center justify-between text-xs">
                  <span className="text-[#94A3B8]">Settled candidate hit rate:</span>
                  <span className="font-mono font-bold text-[#00B4F0] tabular-nums">
                    {candidatesHitSummary.won}/{candidatesHitSummary.total} Won ({candidatesHitSummary.pct}%)
                  </span>
                </div>
              )}

              {lockGeneration.topCandidates.length === 0 ? (
                <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-8 text-center text-xs text-[#94A3B8]">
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
                      className={`flat-hover-lift bg-[#0E1A24] border rounded-lg p-4 ${
                        isSelected ? 'border-[#00B4F0]' : 'border-[#1A2B3A]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
                            <span className="font-mono font-bold text-[#00B4F0] tabular-nums">
                              #{idx + 1}
                            </span>
                            <span aria-hidden="true">·</span>
                            {renderSafetyLabel(leg.safetyTier)}
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-white">{leg.league}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{leg.date}</span>
                            {res === 'WON' && (
                              <span className="text-emerald-400 font-bold flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Won ({leg.realScore})
                              </span>
                            )}
                            {res === 'LOST' && (
                              <span className="text-rose-400 font-bold flex items-center gap-1">
                                <XCircle className="w-3.5 h-3.5" /> Lost ({leg.realScore})
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2.5">
                            <ClubCrest name={leg.homeTeam} size="sm" variant="home" />
                            <span className="font-sport text-lg font-bold text-white">
                              {leg.homeTeam} vs {leg.awayTeam}
                            </span>
                            <ClubCrest name={leg.awayTeam} size="sm" variant="away" />
                          </div>

                          <div className="text-xs font-bold text-[#00B4F0]">Pick: {leg.label}</div>

                          {leg.reason && (
                            <p className="text-xs text-[#94A3B8] leading-relaxed">{leg.reason}</p>
                          )}
                        </div>

                        <div className="flex flex-col items-end gap-2 shrink-0">
                          <div className="text-right">
                            <div className="font-sport text-2xl font-extrabold text-white tabular-nums leading-none">
                              {leg.modelProb}%
                            </div>
                            <div className="text-xs font-mono text-[#00B4F0] tabular-nums mt-0.5">
                              @{leg.odds.toFixed(2)}
                            </div>
                          </div>

                          <button
                            onClick={() => onToggleLeg(leg)}
                            className={`flat-press px-3.5 py-1.5 text-xs font-bold rounded-md cursor-pointer border ${
                              isSelected
                                ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0]'
                                : 'bg-[#05080B] hover:bg-white hover:text-[#05080B] text-white border-[#1A2B3A]'
                            }`}
                          >
                            {isSelected ? 'In Slip' : 'Add Leg'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <>
              <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4 space-y-3">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 absolute left-3 top-2.5 text-[#94A3B8]" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      placeholder="Search fixtures or teams..."
                      className="w-full pl-9 pr-3 py-2 text-xs bg-[#05080B] border border-[#1A2B3A] rounded-md text-white placeholder-[#64748B] focus:outline-none focus:border-[#00B4F0]"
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
                        className={`flat-press px-3 py-2 text-xs font-semibold rounded-md border cursor-pointer ${
                          statusFilter === f.id
                            ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0]'
                            : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A] hover:text-white'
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
                    className={`flat-press px-3 py-1 text-xs font-semibold rounded-md whitespace-nowrap border cursor-pointer ${
                      selectedLeague === 'ALL'
                        ? 'bg-white text-[#05080B] border-white'
                        : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A]'
                    }`}
                  >
                    All Leagues
                  </button>
                  {leagues.map(l => (
                    <button
                      key={l.name}
                      onClick={() => setSelectedLeague(l.name)}
                      className={`flat-press px-3 py-1 text-xs font-semibold rounded-md whitespace-nowrap border cursor-pointer ${
                        selectedLeague === l.name
                          ? 'bg-white text-[#05080B] border-white'
                          : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A]'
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

                  const goalButtons: { market: SlipMarket; short: string; prob: number; odds: number }[] = [
                    { market: 'OVER_05', short: 'O0.5', prob: mkts.over05, odds: mkts.odds.OVER_05 },
                    { market: 'UNDER_05', short: 'U0.5', prob: mkts.under05, odds: mkts.odds.UNDER_05 },
                    { market: 'OVER_15', short: 'O1.5', prob: mkts.over15, odds: mkts.odds.OVER_15 },
                    { market: 'UNDER_15', short: 'U1.5', prob: mkts.under15, odds: mkts.odds.UNDER_15 },
                    { market: 'OVER_25', short: 'O2.5', prob: mkts.over25, odds: mkts.odds.OVER_25 },
                    { market: 'UNDER_25', short: 'U2.5', prob: mkts.under25, odds: mkts.odds.UNDER_25 },
                    { market: 'OVER_35', short: 'O3.5', prob: mkts.over35, odds: mkts.odds.OVER_35 },
                    { market: 'UNDER_35', short: 'U3.5', prob: mkts.under35, odds: mkts.odds.UNDER_35 },
                  ];

                  const outcomeButtons: { market: SlipMarket; short: string; prob: number; odds: number }[] = [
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
                      className={`bg-[#0E1A24] border rounded-lg p-3.5 space-y-2.5 ${
                        activeLeg ? 'border-[#00B4F0]' : 'border-[#1A2B3A]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1A2B3A] text-xs text-[#94A3B8]">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-[#00B4F0]">{m.league}</span>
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
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ClubCrest name={m.homeTeam} size="sm" variant="home" />
                          <span className="font-sport text-lg font-bold text-white">
                            {m.homeTeam}
                          </span>
                        </div>
                        <span className="font-sport text-sm text-[#00B4F0] font-bold">VS</span>
                        <div className="flex items-center gap-2">
                          <span className="font-sport text-lg font-bold text-white">
                            {m.awayTeam}
                          </span>
                          <ClubCrest name={m.awayTeam} size="sm" variant="away" />
                        </div>
                      </div>

                      <div className="grid grid-cols-4 sm:grid-cols-8 gap-1">
                        {goalButtons.map(btn => {
                          const isSelected = activeLeg?.market === btn.market;
                          return (
                            <button
                              key={btn.market}
                              onClick={() => onToggleLeg(buildLegFromMatch(m, btn.market))}
                              className={`flat-press p-1.5 rounded-md border text-center cursor-pointer ${
                                isSelected
                                  ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0]'
                                  : btn.prob >= 85
                                  ? 'bg-[#05080B] border-[#00B4F0]/40 text-white hover:border-[#00B4F0]'
                                  : 'bg-[#05080B] border-[#1A2B3A] text-[#CBD5E1] hover:border-[#00B4F0]'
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

                      <div className="grid grid-cols-4 sm:grid-cols-7 gap-1">
                        {outcomeButtons.map(btn => {
                          const isSelected = activeLeg?.market === btn.market;
                          return (
                            <button
                              key={btn.market}
                              onClick={() => onToggleLeg(buildLegFromMatch(m, btn.market))}
                              className={`flat-press p-1.5 rounded-md border text-center cursor-pointer ${
                                isSelected
                                  ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0]'
                                  : 'bg-[#05080B] border-[#1A2B3A] text-[#CBD5E1] hover:border-[#00B4F0]'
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
                      className="flat-press px-5 py-2 text-xs font-bold bg-[#0E1A24] hover:bg-white hover:text-[#05080B] text-white rounded-md border border-[#1A2B3A] cursor-pointer"
                    >
                      Load More Fixtures ({filteredMatches.length - visibleCount} remaining)
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {savedSlips.length > 0 && (
          <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-20">
            <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-[#1A2B3A] pb-2">
                <span className="font-sport text-sm font-bold uppercase tracking-wider text-white">
                  Saved Slips ({savedSlips.length})
                </span>
                <button
                  onClick={() => setSavedSlips([])}
                  className="text-xs text-[#94A3B8] hover:text-rose-400 cursor-pointer"
                >
                  Clear All
                </button>
              </div>

              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {savedSlips.map(s => (
                  <div
                    key={s.id}
                    className="bg-[#05080B] border border-[#1A2B3A] rounded-md p-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-semibold text-white">
                        <span>{s.mode}</span>
                        <span className="text-[#00B4F0] font-mono tabular-nums">
                          {s.totalOdds.toFixed(2)}x
                        </span>
                        <span className="text-[11px] text-[#64748B] font-mono">{s.createdAt}</span>
                      </div>
                      <div className="text-[11px] text-[#94A3B8] truncate font-mono tabular-nums">
                        {s.legs.length} legs · ${s.stake} → ${s.potentialPayout}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => onReplaceSlip(s.legs)}
                        className="flat-press px-2.5 py-1 text-xs font-bold bg-[#0E1A24] hover:bg-white hover:text-[#05080B] text-white rounded cursor-pointer border border-[#1A2B3A]"
                      >
                        Load
                      </button>
                      <button
                        onClick={() => setSavedSlips(prev => prev.filter(item => item.id !== s.id))}
                        className="p-1 text-[#64748B] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  History,
  RefreshCw,
  Search,
  Lock,
  ShieldCheck,
  Trash2,
  Receipt,
  Flame,
  TrendingUp,
  Target,
  RotateCcw,
  Layers,
  ChevronDown,
} from 'lucide-react';
import type { Match, SlipLeg, TrackerLedger, TrackedPick, PickCategory } from '../types/predictor';
import { evaluateLegResult } from '../utils/predictionEngine';
import { getTodayIsoDate, getCurrentWeekMondayIsoDate } from '../utils/trackerEngine';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';
import { TrackerSkeleton } from './SkeletonLoaders';

export type TrackerMarketId =
  | 'LOCK_PICK'
  | 'OUTCOME_1X2'
  | 'OVER_25'
  | 'UNDER_25'
  | 'OVER_15'
  | 'UNDER_35'
  | 'BTTS'
  | 'DOUBLE_CHANCE'
  | 'DNB'
  | 'ALL_MARKETS'
  | 'SLIPS';

export interface TrackerMarketDef {
  id: TrackerMarketId;
  label: string;
  shortLabel: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const TRACKER_MARKET_OPTIONS: TrackerMarketDef[] = [
  {
    id: 'LOCK_PICK',
    label: 'Best Locks',
    shortLabel: 'Best Locks',
    description: 'High-conviction Banker predictions curated by the platform model',
    icon: Lock,
  },
  {
    id: 'OUTCOME_1X2',
    label: '1X2 Match Winner',
    shortLabel: '1X2 Winner',
    description: 'Moneyline predictions (Home Win, Draw, Away Win)',
    icon: ShieldCheck,
  },
  {
    id: 'OVER_25',
    label: 'Over 2.5 Goals',
    shortLabel: 'Over 2.5',
    description: 'Matches where the model projects 3 or more combined goals',
    icon: TrendingUp,
  },
  {
    id: 'UNDER_25',
    label: 'Under 2.5 Goals',
    shortLabel: 'Under 2.5',
    description: 'Matches where the model projects 2 or fewer combined goals',
    icon: Target,
  },
  {
    id: 'OVER_15',
    label: 'Over 1.5 Goals',
    shortLabel: 'Over 1.5',
    description: 'High-probability goal floor forecasts (2+ total goals)',
    icon: Flame,
  },
  {
    id: 'UNDER_35',
    label: 'Under 3.5 Goals',
    shortLabel: 'Under 3.5',
    description: 'Safety margin forecasts for 3 or fewer total goals',
    icon: CheckCircle2,
  },
  {
    id: 'BTTS',
    label: 'Both Teams Score (BTTS)',
    shortLabel: 'BTTS (GG)',
    description: 'Matches where both clubs are projected to score at least once',
    icon: Flame,
  },
  {
    id: 'DOUBLE_CHANCE',
    label: 'Double Chance (1X/X2)',
    shortLabel: 'Double Chance',
    description: 'Two-way outcome coverage favoring the higher probability side',
    icon: Target,
  },
  {
    id: 'DNB',
    label: 'Draw No Bet (DNB)',
    shortLabel: 'DNB',
    description: 'Moneyline picks with stake refund protection on a draw',
    icon: RotateCcw,
  },
  {
    id: 'ALL_MARKETS',
    label: 'All Markets Combined',
    shortLabel: 'All Markets',
    description: 'Comprehensive cross-market performance across all modeled predictions',
    icon: Layers,
  },
  {
    id: 'SLIPS',
    label: 'Tracked Slips',
    shortLabel: 'My Slips',
    description: 'Multi-leg accumulators and single bets tracked from the Slip Builder',
    icon: Receipt,
  },
];

interface PlatformTrackerProps {
  ledger: TrackerLedger;
  matches?: Match[];
  isSyncing: boolean;
  onSyncLive: () => Promise<void>;
  onDeleteSlip: (id: string) => Promise<void>;
  onResetTracker?: () => Promise<void>;
  onGoToSlipBuilder: () => void;
  onOpenMatch?: (match: Match) => void;
}

export const PlatformTracker: React.FC<PlatformTrackerProps> = ({
  ledger,
  matches = [],
  isSyncing,
  onSyncLive,
  onDeleteSlip,
  onGoToSlipBuilder,
  onOpenMatch,
}) => {
  const [selectedMarket, setSelectedMarket] = useState<TrackerMarketId>('LOCK_PICK');
  const [resultFilter, setResultFilter] = useState<'SETTLED' | 'WON' | 'LOST' | 'PENDING'>('SETTLED');
  const [dateFilter, setDateFilter] = useState<'ALL' | 'THIS_WEEK' | 'TODAY' | 'LAST_30'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [visibleCount, setVisibleCount] = useState<number>(30);

  // Automatically trigger live sync & regrade as soon as the user enters the Won & Lost tab
  const hasTriggeredInitialMountSyncRef = useRef(false);
  useEffect(() => {
    if (!hasTriggeredInitialMountSyncRef.current) {
      hasTriggeredInitialMountSyncRef.current = true;
      void onSyncLive();
    }
  }, [onSyncLive]);

  useEffect(() => {
    setVisibleCount(30);
  }, [selectedMarket, resultFilter, dateFilter, selectedLeague, searchQuery]);

  const todayStr = useMemo(() => getTodayIsoDate(), []);
  const mondayStr = useMemo(() => getCurrentWeekMondayIsoDate(), []);
  const last30Str = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return new Intl.DateTimeFormat('en-CA').format(d);
  }, []);

  const allPicks = useMemo(() => ledger.picks, [ledger.picks]);

  const leagues = useMemo(() => {
    const set = new Set<string>();
    allPicks.forEach(p => set.add(p.league));
    return Array.from(set).sort();
  }, [allPicks]);

  const activeCategoryPicks = useMemo(() => {
    if (selectedMarket === 'SLIPS') return [];
    if (selectedMarket === 'ALL_MARKETS') return allPicks;
    return allPicks.filter(p => p.category === selectedMarket);
  }, [allPicks, selectedMarket]);

  // Compute live win rates and counts per market for quick navigation badges
  const marketStatsMap = useMemo(() => {
    const map = new Map<
      TrackerMarketId,
      { settled: number; won: number; lost: number; winRate: number; total: number }
    >();

    for (const opt of TRACKER_MARKET_OPTIONS) {
      if (opt.id === 'SLIPS') {
        const won = ledger.slips.filter(s => s.status === 'WON').length;
        const lost = ledger.slips.filter(s => s.status === 'LOST').length;
        const settled = won + lost;
        const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
        map.set('SLIPS', { settled, won, lost, winRate, total: ledger.slips.length });
        continue;
      }
      const picks =
        opt.id === 'ALL_MARKETS' ? allPicks : allPicks.filter(p => p.category === opt.id);
      const won = picks.filter(p => p.result === 'WON').length;
      const lost = picks.filter(p => p.result === 'LOST').length;
      const settled = won + lost;
      const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
      map.set(opt.id, { settled, won, lost, winRate, total: picks.length });
    }
    return map;
  }, [allPicks, ledger.slips]);

  // Detailed stats for currently selected market
  const stats = useMemo(() => {
    if (selectedMarket === 'SLIPS') {
      const won = ledger.slips.filter(s => s.status === 'WON').length;
      const lost = ledger.slips.filter(s => s.status === 'LOST').length;
      const pending = ledger.slips.filter(s => s.status === 'PENDING').length;
      const settled = won + lost;
      const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
      const totalStakedSettled = ledger.slips
        .filter(s => s.status !== 'PENDING')
        .reduce((acc, s) => acc + s.stake, 0);
      const totalReturnedSettled = ledger.slips
        .filter(s => s.status !== 'PENDING')
        .reduce((acc, s) => acc + s.settledReturn, 0);
      const netProfit = Math.round((totalReturnedSettled - totalStakedSettled) * 100) / 100;
      return { won, lost, pending, settled, winRate, netUnits: netProfit, isCurrency: true };
    }

    const won = activeCategoryPicks.filter(p => p.result === 'WON').length;
    const lost = activeCategoryPicks.filter(p => p.result === 'LOST').length;
    const pending = activeCategoryPicks.filter(p => p.result === 'PENDING').length;
    const settled = won + lost;
    const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;

    let netUnits = 0;
    for (const p of activeCategoryPicks) {
      if (p.result === 'WON') netUnits += p.odds - 1;
      else if (p.result === 'LOST') netUnits -= 1;
    }
    netUnits = Math.round(netUnits * 100) / 100;

    return { won, lost, pending, settled, winRate, netUnits, isCurrency: false };
  }, [selectedMarket, activeCategoryPicks, ledger.slips]);

  const filteredPicks = useMemo<TrackedPick[]>(() => {
    return activeCategoryPicks.filter(p => {
      if (resultFilter === 'SETTLED') {
        if (p.result !== 'WON' && p.result !== 'LOST') return false;
      } else if (p.result !== resultFilter) {
        return false;
      }

      if (dateFilter === 'THIS_WEEK' && p.date < mondayStr) return false;
      if (dateFilter === 'TODAY' && p.date !== todayStr) return false;
      if (dateFilter === 'LAST_30' && p.date < last30Str) return false;
      if (selectedLeague !== 'ALL' && p.league !== selectedLeague) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!`${p.homeTeam} ${p.awayTeam} ${p.league} ${p.label}`.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [activeCategoryPicks, resultFilter, dateFilter, selectedLeague, searchQuery, mondayStr, todayStr, last30Str]);

  const filteredSlips = useMemo(() => {
    return ledger.slips.filter(s => {
      if (resultFilter === 'SETTLED') {
        if (s.status !== 'WON' && s.status !== 'LOST') return false;
      } else if (s.status !== resultFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match = s.legs.some(l =>
          `${l.homeTeam} ${l.awayTeam} ${l.league} ${l.label}`.toLowerCase().includes(q)
        );
        if (!match) return false;
      }
      return true;
    });
  }, [ledger.slips, resultFilter, searchQuery]);

  const currentMarketMeta = useMemo(() => {
    return (
      TRACKER_MARKET_OPTIONS.find(m => m.id === selectedMarket) ||
      TRACKER_MARKET_OPTIONS[0]
    );
  }, [selectedMarket]);

  const formatKickoffTime = (iso?: string) => {
    if (!iso || iso.length < 16) return null;
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return null;
    }
  };

  const renderResultBadge = (result: 'WON' | 'LOST' | 'PENDING') => {
    if (result === 'WON') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F7B02E]/12 border border-[#F7B02E]/35 text-xs font-mono font-bold text-[#F7B02E]">
          <CheckCircle2 className="w-3.5 h-3.5" />
          WON
        </span>
      );
    }
    if (result === 'LOST') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/12 border border-rose-500/30 text-xs font-mono font-bold text-rose-400">
          <XCircle className="w-3.5 h-3.5" />
          LOST
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#211F1B] border border-[#2B2822] text-xs font-mono font-bold text-[#CEC9BE]">
        <Clock className="w-3.5 h-3.5 text-[#F7B02E]" />
        PENDING
      </span>
    );
  };

  const visiblePicks = useMemo(
    () => filteredPicks.slice(0, visibleCount),
    [filteredPicks, visibleCount]
  );

  const resolveMatchForEntry = (entry: {
    matchId: string;
    date: string;
    kickoffIso?: string;
    league: string;
    homeTeam: string;
    awayTeam: string;
    odds: number;
    modelProb: number;
    realHomeGoals: number | null;
    realAwayGoals: number | null;
    realScore: string | null;
    status?: 'FINISHED' | 'UPCOMING';
    result?: 'WON' | 'LOST' | 'PENDING';
  }): Match => {
    const byId = matches.find(m => m.id === entry.matchId);
    if (byId) return byId;

    const byTeams = matches.find(
      m =>
        m.date === entry.date &&
        m.homeTeam.toLowerCase() === entry.homeTeam.toLowerCase() &&
        m.awayTeam.toLowerCase() === entry.awayTeam.toLowerCase()
    );
    if (byTeams) return byTeams;

    const prob = Math.max(15, Math.min(85, entry.modelProb || 45));
    const rem = 100 - prob;
    const isFinished =
      entry.status === 'FINISHED' || entry.result === 'WON' || entry.result === 'LOST';

    return {
      id: entry.matchId,
      date: entry.date,
      league: entry.league,
      homeTeam: entry.homeTeam,
      awayTeam: entry.awayTeam,
      homeGoalsPred: 1.45,
      awayGoalsPred: 1.15,
      scorePred1: '1-1',
      scorePred2: '2-1',
      homeGoalsPredRounded: 1,
      awayGoalsPredRounded: 1,
      outcomePred: 1,
      realHomeGoals: entry.realHomeGoals,
      realAwayGoals: entry.realAwayGoals,
      realScore: entry.realScore,
      status: isFinished ? 'FINISHED' : 'UPCOMING',
      matchState: isFinished ? 'post' : 'pre',
      kickoffIso: entry.kickoffIso,
      odds: {
        home: Number.isFinite(entry.odds) ? Math.max(1.1, entry.odds) : 2.1,
        draw: 3.4,
        away: 3.5,
      },
      probabilities: {
        homeWin: Math.round(prob),
        draw: Math.round(rem * 0.45),
        awayWin: Math.max(5, 100 - Math.round(prob) - Math.round(rem * 0.45)),
        over25: 52,
        btts: 51,
      },
    };
  };

  return (
    <div className="space-y-6 animate-flat-reveal">
      {/* Header Banner with Automatic Regrade Indicator */}
      <div className="bg-[#141310] border border-[#2B2822] rounded-[28px] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
        <div>
          <h2 className="font-sport text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <History className="w-5 h-5 text-[#F7B02E]" />
            Prediction History · Won &amp; Lost
          </h2>
          <p className="text-xs text-[#918C82] mt-1">
            Automatic real-time settlement &amp; performance analysis across all soccer betting markets.
          </p>
        </div>

        {/* Automatic Live Grading Status Indicator */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="px-3.5 py-2 rounded-xl bg-[#181714] border border-[#2B2822] flex items-center gap-2.5 text-xs shadow-inner">
            <span className="relative flex h-2.5 w-2.5">
              <span
                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  isSyncing ? 'bg-amber-400' : 'bg-[#F7B02E]'
                }`}
              />
              <span
                className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                  isSyncing ? 'bg-amber-400' : 'bg-[#F7B02E]'
                }`}
              />
            </span>
            <span className="font-mono text-xs font-semibold text-[#D6D0C4] flex items-center gap-1.5">
              {isSyncing ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  <span>Auto-Syncing &amp; Re-grading...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#F7B02E]" />
                  <span>Auto-Graded · Settled Live</span>
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Skeleton Loader while initial history sync runs */}
      {isSyncing && allPicks.length === 0 ? (
        <TrackerSkeleton />
      ) : (
        <>
          {/* 4 KPI Strip dynamically updating for currently selected market */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="relative overflow-hidden bg-gradient-to-b from-[#211B11] to-[#15130E] border border-[#F7B02E]/45 rounded-3xl p-4 sm:p-5">
              <div
                className="pointer-events-none absolute top-0 left-6 right-6 h-[2px] rounded-full bg-gradient-to-r from-transparent via-[#F7B02E]/75 to-transparent"
                aria-hidden="true"
              />
              <div className="text-xs font-medium text-[#918C82]">
                {currentMarketMeta.shortLabel} · Won
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-sport text-3xl font-extrabold text-[#F7B02E] tabular-nums">
                  {stats.won}
                </span>
                <span className="text-xs text-[#CEC9BE]">won predictions</span>
              </div>
            </div>

            <div className="bg-[#181714] border border-[#2B2822] rounded-3xl p-4 sm:p-5">
              <div className="text-xs font-medium text-[#918C82]">
                {currentMarketMeta.shortLabel} · Lost
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-sport text-3xl font-extrabold text-rose-400 tabular-nums">
                  {stats.lost}
                </span>
                <span className="text-xs text-[#918C82]">lost predictions</span>
              </div>
            </div>

            <div className="bg-[#181714] border border-[#2B2822] rounded-3xl p-4 sm:p-5">
              <div className="text-xs font-medium text-[#918C82]">Settled History</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-sport text-3xl font-extrabold text-[#F7B02E] tabular-nums">
                  {stats.settled}
                </span>
                <span className="text-xs text-[#918C82]">
                  {stats.pending > 0 ? `${stats.pending} pending` : 'graded games'}
                </span>
              </div>
            </div>

            <div className="bg-[#181714] border border-[#2B2822] rounded-3xl p-4 sm:p-5">
              <div className="text-xs font-medium text-[#918C82]">
                Win Rate &amp; P/L · {currentMarketMeta.shortLabel}
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-sport text-3xl font-extrabold text-white tabular-nums">
                  {stats.settled > 0 ? `${stats.winRate}%` : '—'}
                </span>
                <span
                  className={`text-xs font-mono font-bold tabular-nums ${
                    stats.netUnits >= 0 ? 'text-[#F7B02E]' : 'text-rose-400'
                  }`}
                >
                  {stats.isCurrency
                    ? `${stats.netUnits >= 0 ? '+' : ''}$${stats.netUnits}`
                    : `${stats.netUnits >= 0 ? '+' : ''}${stats.netUnits}u`}
                </span>
              </div>
            </div>
          </div>

          {isSyncing && (
            <div className="h-1.5 w-full rounded-full overflow-hidden bg-[#181714] border border-[#2B2822]">
              <div className="h-full w-full skeleton-shimmer" />
            </div>
          )}

          {/* Market Picker & Filter Hub */}
          <div className="bg-[#181714] border border-[#2B2822] rounded-3xl p-4 sm:p-5 space-y-4">
            {/* Header label with selected market summary */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs uppercase font-extrabold tracking-wider text-[#F7B02E] font-sport">
                  Pick Betting Market:
                </span>
                <span className="text-xs text-[#918C82]">
                  Select a market below to analyze prediction hit rates and profitability
                </span>
              </div>

              {/* Mobile Quick Dropdown */}
              <div className="sm:hidden relative">
                <select
                  value={selectedMarket}
                  onChange={e => setSelectedMarket(e.target.value as TrackerMarketId)}
                  className="w-full px-3 py-2 text-xs bg-[#12110E] border border-[#2B2822] rounded-full text-white font-bold focus:outline-none focus:border-[#F7B02E]"
                >
                  {TRACKER_MARKET_OPTIONS.map(opt => {
                    const st = marketStatsMap.get(opt.id);
                    const rateStr = st && st.settled > 0 ? ` · ${st.winRate}%` : '';
                    return (
                      <option key={opt.id} value={opt.id}>
                        {opt.label} ({st?.settled || 0} settled{rateStr})
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {/* Horizontal Scrollable Market Selector Pills */}
            <div className="flex items-center gap-2 overflow-x-auto scroll-snap-x pb-2 pt-1 no-scrollbar">
              {TRACKER_MARKET_OPTIONS.map(opt => {
                const isSelected = selectedMarket === opt.id;
                const IconComponent = opt.icon;
                const mktStat = marketStatsMap.get(opt.id);
                const winRate = mktStat?.winRate ?? 0;
                const settled = mktStat?.settled ?? 0;

                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setSelectedMarket(opt.id)}
                    className={`flat-press scroll-snap-item shrink-0 px-3.5 py-2 rounded-2xl border text-xs font-sport font-extrabold uppercase tracking-wide cursor-pointer transition-all flex items-center gap-2 ${
                      isSelected
                        ? 'bg-[#241D12] text-white border-[#F7B02E]/80 shadow-[0_0_14px_rgba(247,176,46,0.16)]'
                        : 'bg-[#12110E] text-[#CEC9BE] border-[#2B2822] hover:border-[#F7B02E]/40 hover:text-white'
                    }`}
                  >
                    <IconComponent className="w-3.5 h-3.5 text-[#F7B02E]" />
                    <span>{opt.shortLabel}</span>

                    {/* Mini Hit Rate / Count Badge */}
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full font-bold tabular-nums ${
                        isSelected
                          ? 'bg-[#F7B02E] text-[#0D0C0A]'
                          : 'bg-[#1D1B16] text-[#918C82] border border-[#2B2822]'
                      }`}
                    >
                      {settled > 0 ? `${winRate}%` : settled}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Description of active market */}
            <div className="flex items-center justify-between text-xs px-3 py-2 bg-[#12110E] border border-[#2B2822] rounded-2xl text-[#918C82]">
              <span className="text-[#CEC9BE] font-medium">{currentMarketMeta.description}</span>
              <span className="font-mono text-[#F7B02E] font-bold shrink-0 tabular-nums">
                {stats.settled} settled {stats.pending > 0 ? `· ${stats.pending} pending` : ''}
              </span>
            </div>

            {/* Result Status, Date Window, League & Search Filters */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-[#2B2822]">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'SETTLED', label: 'Won & Lost' },
                    { id: 'WON', label: 'Won' },
                    { id: 'LOST', label: 'Lost' },
                    { id: 'PENDING', label: 'Pending' },
                  ] as const
                ).map(status => (
                  <button
                    key={status.id}
                    onClick={() => setResultFilter(status.id)}
                    className={`flat-press px-3.5 py-1.5 text-xs font-bold rounded-full border cursor-pointer ${
                      resultFilter === status.id
                        ? 'bg-white text-[#0D0C0A] border-white'
                        : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
                    }`}
                  >
                    {status.label}
                  </button>
                ))}
              </div>

              {selectedMarket !== 'SLIPS' && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    onClick={() => setDateFilter('ALL')}
                    className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-full border cursor-pointer ${
                      dateFilter === 'ALL'
                        ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75 font-bold'
                        : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
                    }`}
                  >
                    All Time
                  </button>
                  <button
                    onClick={() => setDateFilter('THIS_WEEK')}
                    className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-full border cursor-pointer ${
                      dateFilter === 'THIS_WEEK'
                        ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75 font-bold'
                        : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
                    }`}
                  >
                    This Week
                  </button>
                  <button
                    onClick={() => setDateFilter('TODAY')}
                    className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-full border cursor-pointer ${
                      dateFilter === 'TODAY'
                        ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75 font-bold'
                        : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
                    }`}
                  >
                    Today
                  </button>
                  <button
                    onClick={() => setDateFilter('LAST_30')}
                    className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-full border cursor-pointer ${
                      dateFilter === 'LAST_30'
                        ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75 font-bold'
                        : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
                    }`}
                  >
                    Last 30 Days
                  </button>

                  <select
                    value={selectedLeague}
                    onChange={e => setSelectedLeague(e.target.value)}
                    className="px-3 py-1.5 text-xs bg-[#12110E] border border-[#2B2822] rounded-full text-white focus:outline-none focus:border-[#F7B02E]"
                  >
                    <option value="ALL">All Leagues</option>
                    {leagues.map(l => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Search Input */}
            <div className="relative pt-1">
              <Search className="w-4 h-4 absolute left-3.5 top-3.5 text-[#918C82]" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search team, league, or market selection..."
                className="w-full pl-10 pr-3 py-2 text-xs bg-[#12110E] border border-[#2B2822] rounded-full text-white placeholder-[#757067] focus:outline-none focus:border-[#F7B02E]"
              />
            </div>
          </div>

          {/* Content List: Slips View vs Matches View */}
          {selectedMarket === 'SLIPS' ? (
            filteredSlips.length === 0 ? (
              <div className="bg-[#181714] border border-dashed border-[#2B2822] rounded-3xl p-10 text-center space-y-3">
                <Receipt className="w-8 h-8 text-[#757067] mx-auto" />
                <p className="text-sm font-bold text-white">No slip history matches this filter</p>
                <p className="text-xs text-[#918C82] max-w-md mx-auto">
                  Build a slip and tap &ldquo;Track Won &amp; Lost&rdquo; in the Slip Builder to save its settled win/loss outcome here.
                </p>
                <button
                  onClick={onGoToSlipBuilder}
                  className="flat-press px-5 py-2 text-xs font-bold bg-[#F7B02E] text-[#0D0C0A] rounded-full cursor-pointer"
                >
                  Open Slip Builder
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredSlips.map(slip => (
                  <div
                    key={slip.id}
                    className="bg-[#181714] border border-[#2B2822] rounded-3xl p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#2B2822]">
                      <div className="flex flex-wrap items-center gap-2.5 text-xs">
                        {renderResultBadge(slip.status)}
                        <span className="font-sport text-base font-bold text-white">
                          {slip.mode} Slip
                        </span>
                        <span className="font-mono text-[#F7B02E] font-bold tabular-nums">
                          {slip.totalOdds.toFixed(2)}x
                        </span>
                        <span className="text-[#918C82] font-mono tabular-nums">
                          ${slip.stake} → ${slip.potentialPayout}
                        </span>
                      </div>

                      <button
                        onClick={() => void onDeleteSlip(slip.id)}
                        className="p-1.5 text-[#757067] hover:text-rose-400 cursor-pointer"
                        title="Delete tracked slip"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {slip.legs.map((leg: SlipLeg) => {
                        const res = evaluateLegResult(leg);
                        return (
                          <div
                            key={`${slip.id}_${leg.matchId}`}
                            role={onOpenMatch ? 'button' : undefined}
                            tabIndex={onOpenMatch ? 0 : undefined}
                            onClick={() => onOpenMatch?.(resolveMatchForEntry(leg))}
                            onKeyDown={e => {
                              if (onOpenMatch && (e.key === 'Enter' || e.key === ' ')) {
                                e.preventDefault();
                                onOpenMatch(resolveMatchForEntry(leg));
                              }
                            }}
                            className={`bg-[#12110E] border border-[#2B2822] rounded-2xl p-3 flex items-center justify-between gap-2 text-xs ${
                              onOpenMatch
                                ? 'cursor-pointer hover:border-[#F7B02E]/50 transition-colors'
                                : ''
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-white truncate">{leg.label}</div>
                              <div className="text-[11px] text-[#918C82] truncate">
                                {leg.homeTeam} vs {leg.awayTeam} · {leg.date}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                              <span className="text-[#918C82]">@{leg.odds.toFixed(2)}</span>
                              {res === 'WON' && (
                                <span className="text-[#F7B02E] font-bold">
                                  WON ({leg.realScore})
                                </span>
                              )}
                              {res === 'LOST' && (
                                <span className="text-rose-400 font-bold">
                                  LOST ({leg.realScore})
                                </span>
                              )}
                              {res === 'PENDING' && (
                                <span className="text-[#F7B02E] font-bold">Pending</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : filteredPicks.length === 0 ? (
            <div className="bg-[#181714] border border-dashed border-[#2B2822] rounded-3xl p-10 text-center space-y-3">
              <History className="w-8 h-8 text-[#757067] mx-auto" />
              <p className="text-sm font-bold text-white">
                No predictions match {currentMarketMeta.label} for the selected filter
              </p>
              <p className="text-xs text-[#918C82] max-w-md mx-auto">
                {allPicks.length === 0
                  ? 'Live scores are syncing and will automatically grade into your Won & Lost history.'
                  : 'Try selecting another market, date window, or changing the status filter.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {visiblePicks.map(pick => {
                  const kickoff = formatKickoffTime(pick.kickoffIso);
                  const isToday = pick.date === todayStr;

                  return (
                    <div
                      key={pick.id}
                      role={onOpenMatch ? 'button' : undefined}
                      tabIndex={onOpenMatch ? 0 : undefined}
                      onClick={() => onOpenMatch?.(resolveMatchForEntry(pick))}
                      onKeyDown={e => {
                        if (onOpenMatch && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          onOpenMatch(resolveMatchForEntry(pick));
                        }
                      }}
                      className={`flat-hover-lift bg-[#181714] border rounded-3xl p-5 flex flex-col justify-between gap-3 ${
                        onOpenMatch ? 'cursor-pointer hover:border-[#F7B02E]/50 transition-colors' : ''
                      } ${
                        pick.result === 'WON'
                          ? 'border-[#3E3119]'
                          : pick.result === 'LOST'
                          ? 'border-rose-500/25'
                          : 'border-[#2B2822]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#918C82]">
                            <LeagueEmblem league={pick.league} size="sm" />
                            <span className="font-semibold text-[#F7B02E]">{pick.league}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {isToday ? `Today (${pick.date})` : pick.date}
                              {kickoff ? ` ${kickoff}` : ''}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <ClubCrest name={pick.homeTeam} size="sm" variant="home" />
                            <span className="font-sport text-lg font-bold text-white truncate">
                              {pick.homeTeam} vs {pick.awayTeam}
                            </span>
                            <ClubCrest name={pick.awayTeam} size="sm" variant="away" />
                          </div>
                        </div>

                        {renderResultBadge(pick.result)}
                      </div>

                      <div className="pt-2.5 border-t border-[#2B2822] flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{pick.label}</div>
                          {pick.reason && (
                            <div className="text-xs text-[#918C82] mt-0.5 line-clamp-1">
                              {pick.reason}
                            </div>
                          )}
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-sport text-2xl font-extrabold text-[#F7B02E] tabular-nums leading-none">
                            {pick.modelProb}%
                          </div>
                          <div className="text-[11px] font-mono text-[#918C82] tabular-nums">
                            @{pick.odds.toFixed(2)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs text-[#918C82] pt-2 border-t border-[#2B2822]">
                        <span className="font-medium text-[#CEC9BE] truncate">
                          {pick.category === 'LOCK_PICK'
                            ? 'Best Lock Prediction'
                            : pick.category === 'OUTCOME_1X2'
                            ? '1X2 Match Winner'
                            : pick.category === 'OVER_25'
                            ? 'Over 2.5 Goals'
                            : pick.category === 'UNDER_25'
                            ? 'Under 2.5 Goals'
                            : pick.category === 'OVER_15'
                            ? 'Over 1.5 Goals'
                            : pick.category === 'UNDER_35'
                            ? 'Under 3.5 Goals'
                            : pick.category === 'BTTS'
                            ? 'Both Teams to Score (GG)'
                            : pick.category === 'DOUBLE_CHANCE'
                            ? 'Double Chance (1X/X2)'
                            : pick.category === 'DNB'
                            ? 'Draw No Bet (DNB)'
                            : 'Model Prediction'}
                        </span>
                        {pick.realScore ? (
                          <span className="font-mono font-bold text-white tabular-nums">
                            FT {pick.realScore}
                          </span>
                        ) : (
                          <span className="text-[#F7B02E] font-semibold">Kickoff Pending</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {visibleCount < filteredPicks.length && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={() => setVisibleCount(prev => prev + 30)}
                    className="flat-press px-6 py-2.5 text-xs font-bold bg-[#181714] hover:bg-[#F7B02E] text-white hover:text-[#0D0C0A] border border-[#2B2822] hover:border-[#F7B02E] rounded-full cursor-pointer"
                  >
                    Show More History ({filteredPicks.length - visibleCount} remaining)
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};

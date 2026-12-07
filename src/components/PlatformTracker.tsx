import React, { useState, useMemo, useEffect } from 'react';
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
  RotateCcw,
  Receipt,
} from 'lucide-react';
import type { Match, SlipLeg, TrackerLedger, TrackedPick, PickCategory } from '../types/predictor';
import { evaluateLegResult } from '../utils/predictionEngine';
import { getTodayIsoDate, getCurrentWeekMondayIsoDate } from '../utils/trackerEngine';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';
import { TrackerSkeleton } from './SkeletonLoaders';

interface PlatformTrackerProps {
  ledger: TrackerLedger;
  matches?: Match[];
  isSyncing: boolean;
  onSyncLive: () => Promise<void>;
  onDeleteSlip: (id: string) => Promise<void>;
  onResetTracker: () => Promise<void>;
  onGoToSlipBuilder: () => void;
  onOpenMatch?: (match: Match) => void;
}

export const PlatformTracker: React.FC<PlatformTrackerProps> = ({
  ledger,
  matches = [],
  isSyncing,
  onSyncLive,
  onDeleteSlip,
  onResetTracker,
  onGoToSlipBuilder,
  onOpenMatch,
}) => {
  const [viewMode, setViewMode] = useState<'LOCK_PICK' | 'OUTCOME_1X2' | 'SLIPS'>('LOCK_PICK');
  const [resultFilter, setResultFilter] = useState<'SETTLED' | 'WON' | 'LOST' | 'PENDING'>('SETTLED');
  const [dateFilter, setDateFilter] = useState<'ALL' | 'THIS_WEEK' | 'TODAY' | 'LAST_30'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [visibleCount, setVisibleCount] = useState<number>(30);

  const hasAutoSyncedTrackerRef = React.useRef(false);
  useEffect(() => {
    if (!hasAutoSyncedTrackerRef.current && !isSyncing && ledger.picks.length === 0) {
      hasAutoSyncedTrackerRef.current = true;
      void onSyncLive();
    }
  }, [onSyncLive, isSyncing, ledger.picks.length]);

  useEffect(() => {
    setVisibleCount(30);
  }, [viewMode, resultFilter, dateFilter, selectedLeague, searchQuery]);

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
    if (viewMode === 'SLIPS') return [];
    const cat: PickCategory = viewMode;
    return allPicks.filter(p => p.category === cat);
  }, [allPicks, viewMode]);

  const stats = useMemo(() => {
    if (viewMode === 'SLIPS') {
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
  }, [viewMode, activeCategoryPicks, ledger.slips]);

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
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#AEFF00]/12 border border-[#AEFF00]/30 text-xs font-mono font-bold text-[#AEFF00]">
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
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1C2117] border border-[#2C3325] text-xs font-mono font-bold text-[#C8CEC0]">
        <Clock className="w-3.5 h-3.5 text-[#AEFF00]" />
        PENDING
      </span>
    );
  };

  const lockSettledCount = useMemo(
    () =>
      allPicks.filter(
        p => p.category === 'LOCK_PICK' && (p.result === 'WON' || p.result === 'LOST')
      ).length,
    [allPicks]
  );

  const outcomeSettledCount = useMemo(
    () =>
      allPicks.filter(
        p => p.category === 'OUTCOME_1X2' && (p.result === 'WON' || p.result === 'LOST')
      ).length,
    [allPicks]
  );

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
      {/* Header Banner */}
      <div className="bg-[#12160E] border border-[#242D1C] rounded-[28px] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xl">
        <div>
          <h2 className="font-sport text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <History className="w-5 h-5 text-[#AEFF00]" />
            Prediction History · Won &amp; Lost
          </h2>
          <p className="text-xs text-[#8E9587] mt-1">
            Verified historical record of settled won and lost predictions across all completed matchdays.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void onSyncLive()}
            disabled={isSyncing}
            className="px-5 py-2.5 text-xs font-black uppercase tracking-wider bg-gradient-to-r from-[#AEFF00] via-[#C5FF3D] to-[#9EEB00] hover:shadow-[0_0_20px_rgba(174,255,0,0.4)] disabled:opacity-50 text-[#0A0C08] rounded-xl cursor-pointer transition-all active:scale-95 flex items-center gap-2 border border-[#AEFF00]/50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Updating History...' : 'Sync Settled Results'}</span>
          </button>

          <button
            onClick={() => void onResetTracker()}
            className="px-4 py-2.5 text-xs font-bold bg-[#141A0E] hover:bg-white hover:text-[#0A0C08] text-white border border-[#242D1C] rounded-xl cursor-pointer transition-all active:scale-95 flex items-center gap-2"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Re-grade History</span>
          </button>
        </div>
      </div>

      {/* Skeleton Loader while initial history sync runs */}
      {isSyncing && allPicks.length === 0 ? (
        <TrackerSkeleton />
      ) : (
        <>
          {/* 4 KPI Strip with Electric Lime Primary Card */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-[#AEFF00] text-[#0A0C08] rounded-3xl p-4 sm:p-5">
              <div className="text-xs font-bold text-[#2C3612]">Won Games</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-sport text-3xl font-extrabold text-[#0A0C08] tabular-nums">
                  {stats.won}
                </span>
                <span className="text-xs font-bold text-[#0A0C08]">won predictions</span>
              </div>
            </div>

            <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 sm:p-5">
              <div className="text-xs font-medium text-[#8E9587]">Lost Games</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-sport text-3xl font-extrabold text-rose-400 tabular-nums">
                  {stats.lost}
                </span>
                <span className="text-xs text-[#8E9587]">lost predictions</span>
              </div>
            </div>

            <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 sm:p-5">
              <div className="text-xs font-medium text-[#8E9587]">Settled History</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-sport text-3xl font-extrabold text-[#AEFF00] tabular-nums">
                  {stats.settled}
                </span>
                <span className="text-xs text-[#8E9587]">
                  {stats.pending > 0 ? `${stats.pending} pending` : 'graded games'}
                </span>
              </div>
            </div>

            <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 sm:p-5">
              <div className="text-xs font-medium text-[#8E9587]">Historical Win Rate &amp; P/L</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-sport text-3xl font-extrabold text-white tabular-nums">
                  {stats.settled > 0 ? `${stats.winRate}%` : '—'}
                </span>
                <span
                  className={`text-xs font-mono font-bold tabular-nums ${
                    stats.netUnits >= 0 ? 'text-[#AEFF00]' : 'text-rose-400'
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
            <div className="h-1.5 w-full rounded-full overflow-hidden bg-[#151812] border border-[#262B20]">
              <div className="h-full w-full skeleton-shimmer" />
            </div>
          )}

          {/* Category Switcher & Filters */}
          <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="glass-tabs">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'LOCK_PICK'}
                  onClick={() => setViewMode('LOCK_PICK')}
                  className={`glass-tab font-sport text-xs font-extrabold uppercase tracking-wider ${
                    viewMode === 'LOCK_PICK' ? 'is-active' : ''
                  }`}
                >
                  <Lock className="w-3.5 h-3.5 text-[#AEFF00]" />
                  <span>Best Locks ({lockSettledCount})</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'OUTCOME_1X2'}
                  onClick={() => setViewMode('OUTCOME_1X2')}
                  className={`glass-tab font-sport text-xs font-extrabold uppercase tracking-wider ${
                    viewMode === 'OUTCOME_1X2' ? 'is-active' : ''
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#AEFF00]" />
                  <span>1X2 History ({outcomeSettledCount})</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'SLIPS'}
                  onClick={() => setViewMode('SLIPS')}
                  className={`glass-tab font-sport text-xs font-extrabold uppercase tracking-wider ${
                    viewMode === 'SLIPS' ? 'is-active' : ''
                  }`}
                >
                  <Receipt className="w-3.5 h-3.5 text-[#AEFF00]" />
                  <span>Slips ({ledger.slips.length})</span>
                </button>
              </div>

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
                        ? 'bg-white text-[#0A0C08] border-white'
                        : 'bg-[#0E110B] text-[#8E9587] border-[#262B20] hover:text-white'
                    }`}
                  >
                    {status.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-[#262B20]">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-[#8E9587]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search team, league, or prediction..."
                  className="w-full pl-10 pr-3 py-2 text-xs bg-[#0E110B] border border-[#262B20] rounded-full text-white placeholder-[#6D7466] focus:outline-none focus:border-[#AEFF00]"
                />
              </div>

              {viewMode !== 'SLIPS' && (
                <>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      onClick={() => setDateFilter('ALL')}
                      className={`flat-press px-3.5 py-2 text-xs font-semibold rounded-full border cursor-pointer ${
                        dateFilter === 'ALL'
                          ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                          : 'bg-[#0E110B] text-[#8E9587] border-[#262B20]'
                      }`}
                    >
                      All History
                    </button>
                    <button
                      onClick={() => setDateFilter('THIS_WEEK')}
                      className={`flat-press px-3.5 py-2 text-xs font-semibold rounded-full border cursor-pointer ${
                        dateFilter === 'THIS_WEEK'
                          ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                          : 'bg-[#0E110B] text-[#8E9587] border-[#262B20]'
                      }`}
                    >
                      This Week
                    </button>
                    <button
                      onClick={() => setDateFilter('TODAY')}
                      className={`flat-press px-3.5 py-2 text-xs font-semibold rounded-full border cursor-pointer ${
                        dateFilter === 'TODAY'
                          ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                          : 'bg-[#0E110B] text-[#8E9587] border-[#262B20]'
                      }`}
                    >
                      Today
                    </button>
                    <button
                      onClick={() => setDateFilter('LAST_30')}
                      className={`flat-press px-3.5 py-2 text-xs font-semibold rounded-full border cursor-pointer ${
                        dateFilter === 'LAST_30'
                          ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                          : 'bg-[#0E110B] text-[#8E9587] border-[#262B20]'
                      }`}
                    >
                      Last 30 Days
                    </button>
                  </div>

                  <select
                    value={selectedLeague}
                    onChange={e => setSelectedLeague(e.target.value)}
                    className="px-3 py-2 text-xs bg-[#0E110B] border border-[#262B20] rounded-full text-white focus:outline-none focus:border-[#AEFF00]"
                  >
                    <option value="ALL">All Leagues</option>
                    {leagues.map(l => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          </div>

          {/* Content List */}
          {viewMode === 'SLIPS' ? (
            filteredSlips.length === 0 ? (
              <div className="bg-[#151812] border border-dashed border-[#262B20] rounded-3xl p-10 text-center space-y-3">
                <Receipt className="w-8 h-8 text-[#6D7466] mx-auto" />
                <p className="text-sm font-bold text-white">No slip history matches this filter</p>
                <p className="text-xs text-[#8E9587] max-w-md mx-auto">
                  Build a slip and click &ldquo;Track Won &amp; Lost&rdquo; to save its settled win/loss outcome to your prediction history.
                </p>
                <button
                  onClick={onGoToSlipBuilder}
                  className="flat-press px-5 py-2 text-xs font-bold bg-[#AEFF00] text-[#0A0C08] rounded-full cursor-pointer"
                >
                  Open Slip Builder
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredSlips.map(slip => (
                  <div
                    key={slip.id}
                    className="bg-[#151812] border border-[#262B20] rounded-3xl p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#262B20]">
                      <div className="flex flex-wrap items-center gap-2.5 text-xs">
                        {renderResultBadge(slip.status)}
                        <span className="font-sport text-base font-bold text-white">
                          {slip.mode} Slip
                        </span>
                        <span className="font-mono text-[#AEFF00] font-bold tabular-nums">
                          {slip.totalOdds.toFixed(2)}x
                        </span>
                        <span className="text-[#8E9587] font-mono tabular-nums">
                          ${slip.stake} → ${slip.potentialPayout}
                        </span>
                      </div>

                      <button
                        onClick={() => void onDeleteSlip(slip.id)}
                        className="p-1.5 text-[#6D7466] hover:text-rose-400 cursor-pointer"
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
                            className={`bg-[#0E110B] border border-[#262B20] rounded-2xl p-3 flex items-center justify-between gap-2 text-xs ${
                              onOpenMatch
                                ? 'cursor-pointer hover:border-[#AEFF00]/50 transition-colors'
                                : ''
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-white truncate">{leg.label}</div>
                              <div className="text-[11px] text-[#8E9587] truncate">
                                {leg.homeTeam} vs {leg.awayTeam} · {leg.date}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                              <span className="text-[#8E9587]">@{leg.odds.toFixed(2)}</span>
                              {res === 'WON' && (
                                <span className="text-[#AEFF00] font-bold">
                                  WON ({leg.realScore})
                                </span>
                              )}
                              {res === 'LOST' && (
                                <span className="text-rose-400 font-bold">
                                  LOST ({leg.realScore})
                                </span>
                              )}
                              {res === 'PENDING' && (
                                <span className="text-[#AEFF00] font-bold">Pending</span>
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
            <div className="bg-[#151812] border border-dashed border-[#262B20] rounded-3xl p-10 text-center space-y-3">
              <History className="w-8 h-8 text-[#6D7466] mx-auto" />
              <p className="text-sm font-bold text-white">
                {allPicks.length === 0
                  ? 'No settled prediction history loaded yet'
                  : 'No won or lost games match the selected filter'}
              </p>
              <p className="text-xs text-[#8E9587] max-w-md mx-auto">
                {allPicks.length === 0
                  ? 'Sync live results to grade completed games into your Won & Lost prediction history.'
                  : 'Switch status, date window, or search filters to view more historical predictions.'}
              </p>
              {allPicks.length === 0 && (
                <button
                  onClick={() => void onSyncLive()}
                  disabled={isSyncing}
                  className="flat-press px-5 py-2 text-xs font-bold bg-[#AEFF00] text-[#0A0C08] rounded-full cursor-pointer"
                >
                  {isSyncing ? 'Syncing...' : 'Sync Settled History'}
                </button>
              )}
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
                      className={`flat-hover-lift bg-[#151812] border rounded-3xl p-5 flex flex-col justify-between gap-3 ${
                        onOpenMatch ? 'cursor-pointer hover:border-[#AEFF00]/50 transition-colors' : ''
                      } ${
                        pick.result === 'WON'
                          ? 'border-[#2D3B1D]'
                          : pick.result === 'LOST'
                          ? 'border-rose-500/25'
                          : 'border-[#262B20]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#8E9587]">
                            <LeagueEmblem league={pick.league} size="sm" />
                            <span className="font-semibold text-[#AEFF00]">{pick.league}</span>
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

                      <div className="pt-2.5 border-t border-[#262B20] flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{pick.label}</div>
                          {pick.reason && (
                            <div className="text-xs text-[#8E9587] mt-0.5 line-clamp-1">
                              {pick.reason}
                            </div>
                          )}
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-sport text-2xl font-extrabold text-[#AEFF00] tabular-nums leading-none">
                            {pick.modelProb}%
                          </div>
                          <div className="text-[11px] font-mono text-[#8E9587] tabular-nums">
                            @{pick.odds.toFixed(2)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs text-[#8E9587] pt-2 border-t border-[#262B20]">
                        <span>
                          {pick.category === 'LOCK_PICK'
                            ? 'Platform Lock Prediction'
                            : '1X2 Outcome Prediction'}
                        </span>
                        {pick.realScore ? (
                          <span className="font-mono font-bold text-white tabular-nums">
                            FT {pick.realScore}
                          </span>
                        ) : (
                          <span className="text-[#AEFF00] font-semibold">Kickoff Pending</span>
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
                    className="flat-press px-6 py-2.5 text-xs font-bold bg-[#151812] hover:bg-[#AEFF00] text-white hover:text-[#0A0C08] border border-[#262B20] hover:border-[#AEFF00] rounded-full cursor-pointer"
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


import React, { useState, useMemo } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Trophy,
  RefreshCw,
  Search,
  Lock,
  ShieldCheck,
  Trash2,
  RotateCcw,
  Receipt,
} from 'lucide-react';
import type { TrackerLedger, TrackedPick, PickCategory } from '../types/predictor';
import { evaluateLegResult } from '../utils/predictionEngine';
import { getTodayIsoDate, getCurrentWeekMondayIsoDate } from '../utils/trackerEngine';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';
import { ModernLoader } from './ModernLoader';

interface PlatformTrackerProps {
  ledger: TrackerLedger;
  isSyncing: boolean;
  onSyncLive: () => Promise<void>;
  onDeleteSlip: (id: string) => Promise<void>;
  onResetTracker: () => Promise<void>;
  onGoToSlipBuilder: () => void;
}

export const PlatformTracker: React.FC<PlatformTrackerProps> = ({
  ledger,
  isSyncing,
  onSyncLive,
  onDeleteSlip,
  onResetTracker,
  onGoToSlipBuilder,
}) => {
  const [viewMode, setViewMode] = useState<'LOCK_PICK' | 'OUTCOME_1X2' | 'SLIPS'>('LOCK_PICK');
  const [resultFilter, setResultFilter] = useState<'ALL' | 'WON' | 'LOST' | 'PENDING'>('ALL');
  const [dateFilter, setDateFilter] = useState<'ALL' | 'MONDAY_TO_DATE' | 'TODAY' | 'FUTURE'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');

  const hasAutoSyncedTrackerRef = React.useRef(false);
  React.useEffect(() => {
    if (!hasAutoSyncedTrackerRef.current && !isSyncing) {
      hasAutoSyncedTrackerRef.current = true;
      void onSyncLive();
    }
  }, [onSyncLive, isSyncing]);

  const todayStr = useMemo(() => getTodayIsoDate(), []);
  const mondayStr = useMemo(() => getCurrentWeekMondayIsoDate(), []);

  const eligiblePicks = useMemo(() => {
    // Shows games starting from Monday to date and into the future
    const start = ledger.startDate && ledger.startDate <= mondayStr ? ledger.startDate : mondayStr;
    return ledger.picks.filter(p => p.date >= start);
  }, [ledger.picks, ledger.startDate, mondayStr]);

  const leagues = useMemo(() => {
    const set = new Set<string>();
    eligiblePicks.forEach(p => set.add(p.league));
    return Array.from(set).sort();
  }, [eligiblePicks]);

  const activeCategoryPicks = useMemo(() => {
    if (viewMode === 'SLIPS') return [];
    const cat: PickCategory = viewMode;
    return eligiblePicks.filter(p => p.category === cat);
  }, [eligiblePicks, viewMode]);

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
      if (resultFilter !== 'ALL' && p.result !== resultFilter) return false;
      if (dateFilter === 'MONDAY_TO_DATE' && (p.date < mondayStr || p.date > todayStr)) return false;
      if (dateFilter === 'TODAY' && p.date !== todayStr) return false;
      if (dateFilter === 'FUTURE' && p.date <= todayStr) return false;
      if (selectedLeague !== 'ALL' && p.league !== selectedLeague) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!`${p.homeTeam} ${p.awayTeam} ${p.league} ${p.label}`.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [activeCategoryPicks, resultFilter, dateFilter, selectedLeague, searchQuery, mondayStr, todayStr]);

  const filteredSlips = useMemo(() => {
    return ledger.slips.filter(s => {
      if (resultFilter !== 'ALL' && s.status !== resultFilter) return false;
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
        <span className="inline-flex items-center gap-1 text-xs font-mono font-bold text-[#AEFF00]">
          <CheckCircle2 className="w-4 h-4" />
          WON
        </span>
      );
    }
    if (result === 'LOST') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-mono font-bold text-rose-400">
          <XCircle className="w-4 h-4" />
          LOST
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-mono font-bold text-[#C8CEC0]">
        <Clock className="w-4 h-4 text-[#AEFF00]" />
        PENDING
      </span>
    );
  };

  return (
    <div className="space-y-6 animate-flat-reveal">
      {/* Header Banner */}
      <div className="bg-[#12160E] border border-[#242D1C] rounded-[28px] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xl">
        <div>
          <h2 className="font-sport text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <Trophy className="w-5 h-5 text-[#AEFF00]" />
            Platform Won &amp; Lost Ledger
          </h2>
          <p className="text-xs text-[#8E9587] mt-1">
            Tracking window from <strong className="text-white font-mono">Monday ({mondayStr}) to date</strong> · Shows all settled wins, losses, and upcoming games.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void onSyncLive()}
            disabled={isSyncing}
            className="px-5 py-2.5 text-xs font-black uppercase tracking-wider bg-gradient-to-r from-[#AEFF00] via-[#C5FF3D] to-[#9EEB00] hover:shadow-[0_0_20px_rgba(174,255,0,0.4)] disabled:opacity-50 text-[#0A0C08] rounded-xl cursor-pointer transition-all active:scale-95 flex items-center gap-2 border border-[#AEFF00]/50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing Live Scores...' : 'Refresh Today & Live Scores'}</span>
          </button>

          <button
            onClick={() => void onResetTracker()}
            className="px-4 py-2.5 text-xs font-bold bg-[#141A0E] hover:bg-white hover:text-[#0A0C08] text-white border border-[#242D1C] rounded-xl cursor-pointer transition-all active:scale-95 flex items-center gap-2"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset to Monday ({mondayStr})</span>
          </button>
        </div>
      </div>

      {/* Interactive Modern Loader when Syncing */}
      {isSyncing && (
        <ModernLoader
          compact={eligiblePicks.length > 0}
          title="Syncing Won & Lost Platform"
          subtitle="Matching completed matches against settlement rules and updating your ledger in real-time..."
          messages={[
            'CHECKING OFFICIAL FT MATCHDAY SCORES...',
            'EVALUATING 1X2 & LOCK MARKET SETTLEMENT...',
            'RECONCILING ACCUMULATOR SLIP PAYOUTS...',
            'CALIBRATING NET PROFIT & WIN STRIKE RATE...',
          ]}
        />
      )}

      {/* 4 KPI Strip with Electric Lime Primary Card */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-[#AEFF00] text-[#0A0C08] rounded-3xl p-4 sm:p-5">
          <div className="text-xs font-bold text-[#2C3612]">Won</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-[#0A0C08] tabular-nums">
              {stats.won}
            </span>
            <span className="text-xs font-bold text-[#0A0C08]">settled wins</span>
          </div>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 sm:p-5">
          <div className="text-xs font-medium text-[#8E9587]">Lost</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-rose-400 tabular-nums">
              {stats.lost}
            </span>
            <span className="text-xs text-[#8E9587]">settled losses</span>
          </div>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 sm:p-5">
          <div className="text-xs font-medium text-[#8E9587]">Pending (Today &amp; Future)</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-[#AEFF00] tabular-nums">
              {stats.pending}
            </span>
            <span className="text-xs text-[#8E9587]">awaiting FT</span>
          </div>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 sm:p-5">
          <div className="text-xs font-medium text-[#8E9587]">Win Rate &amp; P/L</div>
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

      {/* Category Switcher & Filters */}
      <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="grid grid-cols-3 gap-1.5 bg-[#0E110B] p-1 rounded-full border border-[#262B20]">
            <button
              onClick={() => setViewMode('LOCK_PICK')}
              className={`flat-press px-3 py-2 text-xs font-bold rounded-full flex items-center justify-center gap-1.5 cursor-pointer ${
                viewMode === 'LOCK_PICK'
                  ? 'bg-[#AEFF00] text-[#0A0C08]'
                  : 'text-[#8E9587] hover:text-white'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              Best Locks ({eligiblePicks.filter(p => p.category === 'LOCK_PICK').length})
            </button>
            <button
              onClick={() => setViewMode('OUTCOME_1X2')}
              className={`flat-press px-3 py-2 text-xs font-bold rounded-full flex items-center justify-center gap-1.5 cursor-pointer ${
                viewMode === 'OUTCOME_1X2'
                  ? 'bg-[#AEFF00] text-[#0A0C08]'
                  : 'text-[#8E9587] hover:text-white'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              1X2 Picks ({eligiblePicks.filter(p => p.category === 'OUTCOME_1X2').length})
            </button>
            <button
              onClick={() => setViewMode('SLIPS')}
              className={`flat-press px-3 py-2 text-xs font-bold rounded-full flex items-center justify-center gap-1.5 cursor-pointer ${
                viewMode === 'SLIPS'
                  ? 'bg-[#AEFF00] text-[#0A0C08]'
                  : 'text-[#8E9587] hover:text-white'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              Slips ({ledger.slips.length})
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {(['ALL', 'WON', 'LOST', 'PENDING'] as const).map(status => (
              <button
                key={status}
                onClick={() => setResultFilter(status)}
                className={`flat-press px-3.5 py-1.5 text-xs font-bold rounded-full border cursor-pointer ${
                  resultFilter === status
                    ? 'bg-white text-[#0A0C08] border-white'
                    : 'bg-[#0E110B] text-[#8E9587] border-[#262B20] hover:text-white'
                }`}
              >
                {status === 'ALL' ? 'All' : status}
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
              placeholder="Search team, league, or pick..."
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
                  All (Mon+)
                </button>
                <button
                  onClick={() => setDateFilter('MONDAY_TO_DATE')}
                  className={`flat-press px-3.5 py-2 text-xs font-semibold rounded-full border cursor-pointer ${
                    dateFilter === 'MONDAY_TO_DATE'
                      ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                      : 'bg-[#0E110B] text-[#8E9587] border-[#262B20]'
                  }`}
                >
                  Monday to Date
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
                  onClick={() => setDateFilter('FUTURE')}
                  className={`flat-press px-3.5 py-2 text-xs font-semibold rounded-full border cursor-pointer ${
                    dateFilter === 'FUTURE'
                      ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                      : 'bg-[#0E110B] text-[#8E9587] border-[#262B20]'
                  }`}
                >
                  Upcoming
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
            <p className="text-sm font-bold text-white">No tracked bet slips yet</p>
            <p className="text-xs text-[#8E9587] max-w-md mx-auto">
              Build a slip using today&apos;s or upcoming matches and click &ldquo;Track Won &amp; Lost&rdquo; to monitor its settlement here.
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
                  {slip.legs.map(leg => {
                    const res = evaluateLegResult(leg);
                    return (
                      <div
                        key={`${slip.id}_${leg.matchId}`}
                        className="bg-[#0E110B] border border-[#262B20] rounded-2xl p-3 flex items-center justify-between gap-2 text-xs"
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
          <Clock className="w-8 h-8 text-[#6D7466] mx-auto" />
          <p className="text-sm font-bold text-white">
            {eligiblePicks.length === 0
              ? `No fixtures loaded for ${todayStr} or upcoming dates yet`
              : 'No picks match the selected filter'}
          </p>
          <p className="text-xs text-[#8E9587] max-w-md mx-auto">
            {eligiblePicks.length === 0
              ? 'Refresh live results to load today’s and upcoming matches into the Won & Lost tracker.'
              : 'Switch status or date filters to view all tracked picks.'}
          </p>
          {eligiblePicks.length === 0 && (
            <button
              onClick={() => void onSyncLive()}
              disabled={isSyncing}
              className="flat-press px-5 py-2 text-xs font-bold bg-[#AEFF00] text-[#0A0C08] rounded-full cursor-pointer"
            >
              {isSyncing ? 'Syncing...' : 'Sync Today & Future Games'}
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredPicks.map(pick => {
            const kickoff = formatKickoffTime(pick.kickoffIso);
            const isToday = pick.date === todayStr;

            return (
              <div
                key={pick.id}
                className="flat-hover-lift bg-[#151812] border border-[#262B20] rounded-3xl p-5 flex flex-col justify-between gap-3"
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
                    {pick.category === 'LOCK_PICK' ? 'Platform Lock Pick' : '1X2 Outcome Forecast'}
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
      )}
    </div>
  );
};

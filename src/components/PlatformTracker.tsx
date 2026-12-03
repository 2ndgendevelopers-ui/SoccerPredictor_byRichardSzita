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
import { getTodayIsoDate } from '../utils/trackerEngine';
import { ClubCrest } from './SportsVisuals';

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
  const [dateFilter, setDateFilter] = useState<'ALL' | 'TODAY' | 'FUTURE'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');

  const todayStr = useMemo(() => getTodayIsoDate(), []);

  const eligiblePicks = useMemo(() => {
    const start = ledger.startDate || todayStr;
    return ledger.picks.filter(p => p.date >= start);
  }, [ledger.picks, ledger.startDate, todayStr]);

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
  }, [activeCategoryPicks, resultFilter, dateFilter, selectedLeague, searchQuery, todayStr]);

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
        <span className="inline-flex items-center gap-1 text-xs font-mono font-bold text-emerald-400">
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
      <span className="inline-flex items-center gap-1 text-xs font-mono font-bold text-[#00B4F0]">
        <Clock className="w-4 h-4" />
        PENDING
      </span>
    );
  };

  return (
    <div className="space-y-6 animate-flat-reveal">
      {/* Header Banner */}
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="font-sport text-2xl font-extrabold text-white tracking-wide flex items-center gap-2">
            <Trophy className="w-5 h-5 text-[#00B4F0]" />
            Platform Won &amp; Lost Ledger
          </h2>
          <p className="text-xs text-[#94A3B8] mt-1">
            Tracking window starting <strong className="text-white font-mono">{ledger.startDate || todayStr}</strong> onward · Today&apos;s and future games only.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void onSyncLive()}
            disabled={isSyncing}
            className="flat-press flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#00B4F0] hover:bg-[#38BDF8] disabled:opacity-50 text-[#05080B] rounded-md cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            {isSyncing ? 'Syncing Live Results...' : 'Refresh Today & Live Scores'}
          </button>

          <button
            onClick={() => void onResetTracker()}
            className="flat-press flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#05080B] hover:bg-white hover:text-[#05080B] text-white border border-[#1A2B3A] rounded-md cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset to Today
          </button>
        </div>
      </div>

      {/* Flat Mixed 4 KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white text-[#05080B] border border-[#E2E8F0] rounded-lg p-4">
          <div className="text-xs font-semibold text-[#475569]">Won</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-[#05080B] tabular-nums">
              {stats.won}
            </span>
            <span className="text-xs font-bold text-emerald-600">settled wins</span>
          </div>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4">
          <div className="text-xs font-medium text-[#94A3B8]">Lost</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-rose-400 tabular-nums">
              {stats.lost}
            </span>
            <span className="text-xs text-[#94A3B8]">settled losses</span>
          </div>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4">
          <div className="text-xs font-medium text-[#94A3B8]">Pending (Today &amp; Future)</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-[#00B4F0] tabular-nums">
              {stats.pending}
            </span>
            <span className="text-xs text-[#94A3B8]">awaiting FT</span>
          </div>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4">
          <div className="text-xs font-medium text-[#94A3B8]">Win Rate &amp; P/L</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-sport text-3xl font-extrabold text-white tabular-nums">
              {stats.settled > 0 ? `${stats.winRate}%` : '—'}
            </span>
            <span
              className={`text-xs font-mono font-bold tabular-nums ${
                stats.netUnits >= 0 ? 'text-[#00B4F0]' : 'text-rose-400'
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
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="grid grid-cols-3 gap-1.5 bg-[#05080B] p-1 rounded-md border border-[#1A2B3A]">
            <button
              onClick={() => setViewMode('LOCK_PICK')}
              className={`flat-press px-3 py-2 text-xs font-bold rounded flex items-center justify-center gap-1.5 cursor-pointer ${
                viewMode === 'LOCK_PICK'
                  ? 'bg-[#00B4F0] text-[#05080B]'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              Best Locks ({eligiblePicks.filter(p => p.category === 'LOCK_PICK').length})
            </button>
            <button
              onClick={() => setViewMode('OUTCOME_1X2')}
              className={`flat-press px-3 py-2 text-xs font-bold rounded flex items-center justify-center gap-1.5 cursor-pointer ${
                viewMode === 'OUTCOME_1X2'
                  ? 'bg-[#00B4F0] text-[#05080B]'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              1X2 Picks ({eligiblePicks.filter(p => p.category === 'OUTCOME_1X2').length})
            </button>
            <button
              onClick={() => setViewMode('SLIPS')}
              className={`flat-press px-3 py-2 text-xs font-bold rounded flex items-center justify-center gap-1.5 cursor-pointer ${
                viewMode === 'SLIPS'
                  ? 'bg-[#00B4F0] text-[#05080B]'
                  : 'text-[#94A3B8] hover:text-white'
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
                className={`flat-press px-3 py-1.5 text-xs font-bold rounded-md border cursor-pointer ${
                  resultFilter === status
                    ? 'bg-white text-[#05080B] border-white'
                    : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A] hover:text-white'
                }`}
              >
                {status === 'ALL' ? 'All' : status}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-[#1A2B3A]">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-[#94A3B8]" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search team, league, or pick..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#05080B] border border-[#1A2B3A] rounded-md text-white placeholder-[#64748B] focus:outline-none focus:border-[#00B4F0]"
            />
          </div>

          {viewMode !== 'SLIPS' && (
            <>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setDateFilter('ALL')}
                  className={`flat-press px-3 py-2 text-xs font-semibold rounded-md border cursor-pointer ${
                    dateFilter === 'ALL'
                      ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0]'
                      : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A]'
                  }`}
                >
                  Today + Future
                </button>
                <button
                  onClick={() => setDateFilter('TODAY')}
                  className={`flat-press px-3 py-2 text-xs font-semibold rounded-md border cursor-pointer ${
                    dateFilter === 'TODAY'
                      ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0]'
                      : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A]'
                  }`}
                >
                  Today
                </button>
                <button
                  onClick={() => setDateFilter('FUTURE')}
                  className={`flat-press px-3 py-2 text-xs font-semibold rounded-md border cursor-pointer ${
                    dateFilter === 'FUTURE'
                      ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0]'
                      : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A]'
                  }`}
                >
                  Future
                </button>
              </div>

              <select
                value={selectedLeague}
                onChange={e => setSelectedLeague(e.target.value)}
                className="px-2.5 py-2 text-xs bg-[#05080B] border border-[#1A2B3A] rounded-md text-white focus:outline-none focus:border-[#00B4F0]"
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
          <div className="bg-[#0E1A24] border border-dashed border-[#1A2B3A] rounded-lg p-10 text-center space-y-3">
            <Receipt className="w-8 h-8 text-[#64748B] mx-auto" />
            <p className="text-sm font-bold text-white">No tracked bet slips yet</p>
            <p className="text-xs text-[#94A3B8] max-w-md mx-auto">
              Build a slip using today&apos;s or upcoming matches and click &ldquo;Track Won &amp; Lost&rdquo; to monitor its settlement here.
            </p>
            <button
              onClick={onGoToSlipBuilder}
              className="flat-press px-4 py-2 text-xs font-bold bg-[#00B4F0] text-[#05080B] rounded-md cursor-pointer"
            >
              Open Slip Builder
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredSlips.map(slip => (
              <div
                key={slip.id}
                className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#1A2B3A]">
                  <div className="flex flex-wrap items-center gap-2.5 text-xs">
                    {renderResultBadge(slip.status)}
                    <span className="font-sport text-base font-bold text-white">
                      {slip.mode} Slip
                    </span>
                    <span className="font-mono text-[#00B4F0] font-bold tabular-nums">
                      {slip.totalOdds.toFixed(2)}x
                    </span>
                    <span className="text-[#94A3B8] font-mono tabular-nums">
                      ${slip.stake} → ${slip.potentialPayout}
                    </span>
                  </div>

                  <button
                    onClick={() => void onDeleteSlip(slip.id)}
                    className="p-1.5 text-[#64748B] hover:text-rose-400 cursor-pointer"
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
                        className="bg-[#05080B] border border-[#1A2B3A] rounded-md p-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-white truncate">{leg.label}</div>
                          <div className="text-[11px] text-[#94A3B8] truncate">
                            {leg.homeTeam} vs {leg.awayTeam} · {leg.date}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                          <span className="text-[#94A3B8]">@{leg.odds.toFixed(2)}</span>
                          {res === 'WON' && (
                            <span className="text-emerald-400 font-bold">
                              WON ({leg.realScore})
                            </span>
                          )}
                          {res === 'LOST' && (
                            <span className="text-rose-400 font-bold">
                              LOST ({leg.realScore})
                            </span>
                          )}
                          {res === 'PENDING' && (
                            <span className="text-[#00B4F0] font-bold">Pending</span>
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
        <div className="bg-[#0E1A24] border border-dashed border-[#1A2B3A] rounded-lg p-10 text-center space-y-3">
          <Clock className="w-8 h-8 text-[#64748B] mx-auto" />
          <p className="text-sm font-bold text-white">
            {eligiblePicks.length === 0
              ? `No fixtures loaded for ${todayStr} or upcoming dates yet`
              : 'No picks match the selected filter'}
          </p>
          <p className="text-xs text-[#94A3B8] max-w-md mx-auto">
            {eligiblePicks.length === 0
              ? 'Refresh live results to load today’s and upcoming matches into the Won & Lost tracker.'
              : 'Switch status or date filters to view all tracked picks.'}
          </p>
          {eligiblePicks.length === 0 && (
            <button
              onClick={() => void onSyncLive()}
              disabled={isSyncing}
              className="flat-press px-4 py-2 text-xs font-bold bg-[#00B4F0] text-[#05080B] rounded-md cursor-pointer"
            >
              {isSyncing ? 'Syncing...' : 'Sync Today & Future Games'}
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredPicks.map(pick => {
            const kickoff = formatKickoffTime(pick.kickoffIso);
            const isToday = pick.date === todayStr;

            return (
              <div
                key={pick.id}
                className="flat-hover-lift bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-4 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#94A3B8]">
                      <span className="font-semibold text-[#00B4F0]">{pick.league}</span>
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

                <div className="pt-2.5 border-t border-[#1A2B3A] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">{pick.label}</div>
                    {pick.reason && (
                      <div className="text-xs text-[#94A3B8] mt-0.5 line-clamp-1">
                        {pick.reason}
                      </div>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <div className="font-sport text-2xl font-extrabold text-[#00B4F0] tabular-nums leading-none">
                      {pick.modelProb}%
                    </div>
                    <div className="text-[11px] font-mono text-[#94A3B8] tabular-nums">
                      @{pick.odds.toFixed(2)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-[#94A3B8] pt-2 border-t border-[#1A2B3A]">
                  <span>
                    {pick.category === 'LOCK_PICK' ? 'Platform Lock Pick' : '1X2 Outcome Forecast'}
                  </span>
                  {pick.realScore ? (
                    <span className="font-mono font-bold text-white tabular-nums">
                      FT {pick.realScore}
                    </span>
                  ) : (
                    <span className="text-[#00B4F0] font-semibold">Kickoff Pending</span>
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

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Calendar,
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
  Star,
} from 'lucide-react';
import type {
  Match,
  SlipLeg,
  TrackerLedger,
  TrackedPick,
  TrackedSlip,
  StarredPick,
  StarredPickInput,
} from '../types/predictor';
import { evaluateLegResult } from '../utils/predictionEngine';
import {
  getTodayIsoDate,
  getCurrentWeekMondayIsoDate,
  reconcileStarredPicks,
  getStarredPickId,
} from '../utils/trackerEngine';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';
import { TrackerSkeleton } from './SkeletonLoaders';

export type TrackerMarketId =
  | 'LOCK_PICK'
  | 'STARRED'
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
    id: 'STARRED',
    label: 'Starred Picks',
    shortLabel: 'Starred',
    description: 'Predictions you starred to follow up on the next day with final scores',
    icon: Star,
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
  starredPicks?: StarredPick[];
  starredPickIds?: Set<string>;
  onToggleStarPick?: (input: StarredPickInput) => void;
  onRemoveStarredPick?: (pickId: string) => void;
  focusMarketRequest?: { market: TrackerMarketId; nonce: number } | null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toWeekKey(isoDate?: string): string {
  if (isoDate && /^\d{4}-\d{2}-\d{2}/.test(isoDate)) {
    return getCurrentWeekMondayIsoDate(isoDate.slice(0, 10));
  }
  return getCurrentWeekMondayIsoDate();
}

function formatWeekLabel(
  mondayIso: string,
  currentMondayIso: string,
  lastMondayIso: string
): { title: string; range: string; shortPill: string } {
  const parts = mondayIso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return { title: mondayIso, range: '', shortPill: mondayIso };
  }
  const mon = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);

  const monMonth = MONTHS[mon.getUTCMonth()] || '';
  const sunMonth = MONTHS[sun.getUTCMonth()] || '';
  const monDay = mon.getUTCDate();
  const sunDay = sun.getUTCDate();

  const range =
    monMonth === sunMonth
      ? `${monMonth} ${monDay} – ${sunDay}`
      : `${monMonth} ${monDay} – ${sunMonth} ${sunDay}`;

  if (mondayIso === currentMondayIso) {
    return { title: 'This Week', range, shortPill: 'This Week' };
  }
  if (mondayIso === lastMondayIso) {
    return { title: 'Last Week', range, shortPill: 'Last Week' };
  }
  return { title: range, range: `${parts[0]}`, shortPill: range };
}

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  return `${MONTHS[parts[1] - 1] || ''} ${parts[2]}`;
}

export const PlatformTracker: React.FC<PlatformTrackerProps> = ({
  ledger,
  matches = [],
  isSyncing,
  onSyncLive,
  onDeleteSlip,
  onGoToSlipBuilder,
  onOpenMatch,
  starredPicks = [],
  starredPickIds,
  onToggleStarPick,
  onRemoveStarredPick,
  focusMarketRequest,
}) => {
  const [selectedMarket, setSelectedMarket] = useState<TrackerMarketId>(
    focusMarketRequest?.market ?? 'LOCK_PICK'
  );
  const [resultFilter, setResultFilter] = useState<'ALL' | 'SETTLED' | 'WON' | 'LOST' | 'PENDING'>(
    focusMarketRequest?.market === 'STARRED' ? 'ALL' : 'SETTLED'
  );
  const [selectedWeek, setSelectedWeek] = useState<string>('ALL');
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [collapsedWeeks, setCollapsedWeeks] = useState<Record<string, boolean>>({});
  const [visibleWeeksCount, setVisibleWeeksCount] = useState<number>(6);

  useEffect(() => {
    if (!focusMarketRequest) return;
    setSelectedMarket(focusMarketRequest.market);
    if (focusMarketRequest.market === 'STARRED') {
      setResultFilter('ALL');
    }
  }, [focusMarketRequest]);

  const handleSelectMarket = (marketId: TrackerMarketId) => {
    setSelectedMarket(marketId);
    if (marketId === 'STARRED') {
      setResultFilter('ALL');
    } else if (resultFilter === 'ALL') {
      setResultFilter('SETTLED');
    }
  };

  const hasTriggeredInitialMountSyncRef = useRef(false);
  useEffect(() => {
    if (!hasTriggeredInitialMountSyncRef.current) {
      hasTriggeredInitialMountSyncRef.current = true;
      void onSyncLive();
    }
  }, [onSyncLive]);

  useEffect(() => {
    setVisibleWeeksCount(6);
    setCollapsedWeeks({});
  }, [selectedMarket, resultFilter, selectedWeek, selectedLeague, searchQuery]);

  const todayStr = useMemo(() => getTodayIsoDate(), []);
  const yesterdayStr = useMemo(() => {
    const parts = todayStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(d);
  }, [todayStr]);
  const currentMondayStr = useMemo(() => getCurrentWeekMondayIsoDate(todayStr), [todayStr]);
  const lastMondayStr = useMemo(() => {
    const parts = currentMondayStr.split('-').map(Number);
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 7));
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(d);
  }, [currentMondayStr]);

  const reconciledStarred = useMemo(
    () => reconcileStarredPicks(starredPicks, matches),
    [starredPicks, matches]
  );

  const allPicks = useMemo(
    () => ledger.picks.filter(p => !p.date || p.date >= '2025-01-01'),
    [ledger.picks]
  );

  const leagues = useMemo(() => {
    const set = new Set<string>();
    const source = selectedMarket === 'STARRED' ? reconciledStarred : allPicks;
    source.forEach(p => set.add(p.league));
    return Array.from(set).sort();
  }, [allPicks, reconciledStarred, selectedMarket]);

  const activeCategoryPicks = useMemo<(TrackedPick | StarredPick)[]>(() => {
    if (selectedMarket === 'SLIPS') return [];
    if (selectedMarket === 'STARRED') return reconciledStarred;
    if (selectedMarket === 'ALL_MARKETS') return allPicks;
    return allPicks.filter(p => p.category === selectedMarket);
  }, [allPicks, reconciledStarred, selectedMarket]);

  // Available weeks for the week selector strip
  const availableWeeks = useMemo(() => {
    const weekSet = new Set<string>();
    if (selectedMarket === 'SLIPS') {
      ledger.slips.forEach(s => weekSet.add(toWeekKey(s.createdAt)));
    } else {
      activeCategoryPicks.forEach(p => weekSet.add(toWeekKey(p.date)));
    }
    return Array.from(weekSet).sort((a, b) => b.localeCompare(a));
  }, [selectedMarket, activeCategoryPicks, ledger.slips]);

  // Reset selectedWeek if switching markets makes it unavailable
  useEffect(() => {
    if (selectedWeek !== 'ALL' && !availableWeeks.includes(selectedWeek)) {
      setSelectedWeek('ALL');
    }
  }, [availableWeeks, selectedWeek]);

  // Live win rates per market for market tabs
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
      if (opt.id === 'STARRED') {
        const won = reconciledStarred.filter(p => p.result === 'WON').length;
        const lost = reconciledStarred.filter(p => p.result === 'LOST').length;
        const settled = won + lost;
        const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
        map.set('STARRED', { settled, won, lost, winRate, total: reconciledStarred.length });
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
  }, [allPicks, ledger.slips, reconciledStarred]);

  // Picks scoped to selected week + league + search (used for KPIs and weekly groups)
  const weekScopedPicks = useMemo(() => {
    return activeCategoryPicks.filter(p => {
      if (selectedWeek !== 'ALL' && toWeekKey(p.date) !== selectedWeek) return false;
      if (selectedLeague !== 'ALL' && p.league !== selectedLeague) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!`${p.homeTeam} ${p.awayTeam} ${p.league} ${p.label}`.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [activeCategoryPicks, selectedWeek, selectedLeague, searchQuery]);

  const weekScopedSlips = useMemo(() => {
    return ledger.slips.filter(s => {
      if (selectedWeek !== 'ALL' && toWeekKey(s.createdAt) !== selectedWeek) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match = s.legs.some(l =>
          `${l.homeTeam} ${l.awayTeam} ${l.league} ${l.label}`.toLowerCase().includes(q)
        );
        if (!match) return false;
      }
      return true;
    });
  }, [ledger.slips, selectedWeek, searchQuery]);

  // Detailed KPI stats reflecting active market + selected week
  const stats = useMemo(() => {
    if (selectedMarket === 'SLIPS') {
      const won = weekScopedSlips.filter(s => s.status === 'WON').length;
      const lost = weekScopedSlips.filter(s => s.status === 'LOST').length;
      const pending = weekScopedSlips.filter(s => s.status === 'PENDING').length;
      const settled = won + lost;
      const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
      const totalStakedSettled = weekScopedSlips
        .filter(s => s.status !== 'PENDING')
        .reduce((acc, s) => acc + s.stake, 0);
      const totalReturnedSettled = weekScopedSlips
        .filter(s => s.status !== 'PENDING')
        .reduce((acc, s) => acc + s.settledReturn, 0);
      const netProfit = Math.round((totalReturnedSettled - totalStakedSettled) * 100) / 100;
      return { won, lost, pending, settled, winRate, netUnits: netProfit, isCurrency: true };
    }

    const won = weekScopedPicks.filter(p => p.result === 'WON').length;
    const lost = weekScopedPicks.filter(p => p.result === 'LOST').length;
    const pending = weekScopedPicks.filter(p => p.result === 'PENDING').length;
    const settled = won + lost;
    const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;

    let netUnits = 0;
    for (const p of weekScopedPicks) {
      if (p.result === 'WON') netUnits += p.odds - 1;
      else if (p.result === 'LOST') netUnits -= 1;
    }
    netUnits = Math.round(netUnits * 100) / 100;

    return { won, lost, pending, settled, winRate, netUnits, isCurrency: false };
  }, [selectedMarket, weekScopedPicks, weekScopedSlips]);

  // Group filtered picks by week (Monday ISO key)
  const weeklyPickGroups = useMemo(() => {
    const filtered = weekScopedPicks.filter(p => {
      if (resultFilter === 'ALL') return true;
      if (resultFilter === 'SETTLED') return p.result === 'WON' || p.result === 'LOST';
      return p.result === resultFilter;
    });

    const groupsMap = new Map<string, (TrackedPick | StarredPick)[]>();
    for (const pick of filtered) {
      const wKey = toWeekKey(pick.date);
      const bucket = groupsMap.get(wKey);
      if (bucket) bucket.push(pick);
      else groupsMap.set(wKey, [pick]);
    }

    return Array.from(groupsMap.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([weekKey, picks]) => {
        const won = picks.filter(p => p.result === 'WON').length;
        const lost = picks.filter(p => p.result === 'LOST').length;
        const pending = picks.filter(p => p.result === 'PENDING').length;
        const settled = won + lost;
        const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
        let netUnits = 0;
        for (const p of picks) {
          if (p.result === 'WON') netUnits += p.odds - 1;
          else if (p.result === 'LOST') netUnits -= 1;
        }
        netUnits = Math.round(netUnits * 100) / 100;

        return {
          weekKey,
          label: formatWeekLabel(weekKey, currentMondayStr, lastMondayStr),
          picks,
          won,
          lost,
          pending,
          settled,
          winRate,
          netUnits,
        };
      });
  }, [weekScopedPicks, resultFilter, currentMondayStr, lastMondayStr]);

  // Group filtered slips by week
  const weeklySlipGroups = useMemo(() => {
    const filtered = weekScopedSlips.filter(s => {
      if (resultFilter === 'ALL') return true;
      if (resultFilter === 'SETTLED') return s.status === 'WON' || s.status === 'LOST';
      return s.status === resultFilter;
    });

    const groupsMap = new Map<string, TrackedSlip[]>();
    for (const slip of filtered) {
      const wKey = toWeekKey(slip.createdAt);
      const bucket = groupsMap.get(wKey);
      if (bucket) bucket.push(slip);
      else groupsMap.set(wKey, [slip]);
    }

    return Array.from(groupsMap.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([weekKey, slips]) => {
        const won = slips.filter(s => s.status === 'WON').length;
        const lost = slips.filter(s => s.status === 'LOST').length;
        const pending = slips.filter(s => s.status === 'PENDING').length;
        const settled = won + lost;
        const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
        return {
          weekKey,
          label: formatWeekLabel(weekKey, currentMondayStr, lastMondayStr),
          slips,
          won,
          lost,
          pending,
          settled,
          winRate,
        };
      });
  }, [weekScopedSlips, resultFilter, currentMondayStr, lastMondayStr]);

  const currentMarketMeta = useMemo(() => {
    return (
      TRACKER_MARKET_OPTIONS.find(m => m.id === selectedMarket) ||
      TRACKER_MARKET_OPTIONS[0]
    );
  }, [selectedMarket]);

  const toggleWeekCollapsed = (weekKey: string) => {
    setCollapsedWeeks(prev => ({ ...prev, [weekKey]: !prev[weekKey] }));
  };

  const renderResultBadge = (result: 'WON' | 'LOST' | 'PENDING', matchFinished?: boolean) => {
    if (result === 'WON') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F7B02E]/12 border border-[#F7B02E]/35 text-[11px] font-mono font-bold text-[#F7B02E] shrink-0">
          <CheckCircle2 className="w-3 h-3" />
          WON
        </span>
      );
    }
    if (result === 'LOST') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/12 border border-rose-500/30 text-[11px] font-mono font-bold text-rose-400 shrink-0">
          <XCircle className="w-3 h-3" />
          LOST
        </span>
      );
    }
    if (matchFinished) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#211F1B] border border-[#2B2822] text-[11px] font-mono font-bold text-[#CEC9BE] shrink-0">
          FT
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#211F1B] border border-[#2B2822] text-[11px] font-mono font-bold text-[#CEC9BE] shrink-0">
        <Clock className="w-3 h-3 text-[#F7B02E]" />
        PENDING
      </span>
    );
  };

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

  const activeWeekDisplayLabel =
    selectedWeek === 'ALL'
      ? 'All Weeks'
      : formatWeekLabel(selectedWeek, currentMondayStr, lastMondayStr).title;

  return (
    <div className="space-y-5 animate-flat-reveal">
      {isSyncing && allPicks.length === 0 ? (
        <TrackerSkeleton />
      ) : (
        <>
          {/* 4 KPI Strip */}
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
                <span className="text-xs text-[#CEC9BE] truncate">{activeWeekDisplayLabel}</span>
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
                <span className="text-xs text-[#918C82]">lost</span>
              </div>
            </div>

            <div className="bg-[#181714] border border-[#2B2822] rounded-3xl p-4 sm:p-5">
              <div className="text-xs font-medium text-[#918C82]">Settled</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-sport text-3xl font-extrabold text-[#F7B02E] tabular-nums">
                  {stats.settled}
                </span>
                <span className="text-xs text-[#918C82]">
                  {stats.pending > 0 ? `${stats.pending} pending` : 'graded'}
                </span>
              </div>
            </div>

            <div className="bg-[#181714] border border-[#2B2822] rounded-3xl p-4 sm:p-5">
              <div className="text-xs font-medium text-[#918C82]">Win Rate &amp; P/L</div>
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

          {/* Simple Market + Week Filter Toolbar */}
          <div className="bg-[#181714] border border-[#2B2822] rounded-3xl p-4 sm:p-5 space-y-3.5">
            {/* Market Selector Pills */}
            <div className="flex items-center gap-2 overflow-x-auto scroll-snap-x pb-1 no-scrollbar">
              {TRACKER_MARKET_OPTIONS.map(opt => {
                const isSelected = selectedMarket === opt.id;
                const IconComponent = opt.icon;
                const mktStat = marketStatsMap.get(opt.id);
                const winRate = mktStat?.winRate ?? 0;
                const settled = mktStat?.settled ?? 0;
                const total = mktStat?.total ?? 0;
                const badgeText =
                  opt.id === 'STARRED'
                    ? settled > 0
                      ? `${winRate}%`
                      : String(total)
                    : settled > 0
                    ? `${winRate}%`
                    : String(settled);

                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => handleSelectMarket(opt.id)}
                    className={`flat-press scroll-snap-item shrink-0 px-3.5 py-2 rounded-2xl border text-xs font-sport font-extrabold uppercase tracking-wide cursor-pointer transition-all flex items-center gap-2 ${
                      isSelected
                        ? 'bg-[#241D12] text-white border-[#F7B02E]/80 shadow-[0_0_14px_rgba(247,176,46,0.16)]'
                        : 'bg-[#12110E] text-[#CEC9BE] border-[#2B2822] hover:border-[#F7B02E]/40 hover:text-white'
                    }`}
                  >
                    <IconComponent
                      className={`w-3.5 h-3.5 text-[#F7B02E] ${
                        opt.id === 'STARRED' && total > 0 ? 'fill-[#F7B02E]' : ''
                      }`}
                    />
                    <span>{opt.shortLabel}</span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full font-bold tabular-nums ${
                        isSelected
                          ? 'bg-[#F7B02E] text-[#0D0C0A]'
                          : 'bg-[#1D1B16] text-[#918C82] border border-[#2B2822]'
                      }`}
                    >
                      {badgeText}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Week Selector Pills */}
            {availableWeeks.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-1 border-t border-[#2B2822]/80">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#918C82] uppercase tracking-wider shrink-0 mr-1">
                  <Calendar className="w-3.5 h-3.5 text-[#F7B02E]" />
                  Week
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedWeek('ALL')}
                  className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-full border whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedWeek === 'ALL'
                      ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75 font-bold'
                      : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
                  }`}
                >
                  All Weeks
                </button>
                {availableWeeks.map(wKey => {
                  const lbl = formatWeekLabel(wKey, currentMondayStr, lastMondayStr);
                  const active = selectedWeek === wKey;
                  return (
                    <button
                      key={wKey}
                      type="button"
                      onClick={() => setSelectedWeek(wKey)}
                      className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-full border whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75 font-bold'
                          : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
                      }`}
                    >
                      {lbl.shortPill}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Status Filter + League + Search */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-1 border-t border-[#2B2822]/80">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'ALL', label: 'All' },
                    { id: 'SETTLED', label: 'Won & Lost' },
                    { id: 'WON', label: 'Won' },
                    { id: 'LOST', label: 'Lost' },
                    { id: 'PENDING', label: 'Pending' },
                  ] as const
                ).map(status => (
                  <button
                    key={status.id}
                    type="button"
                    onClick={() => setResultFilter(status.id)}
                    className={`flat-press px-3.5 py-1.5 text-xs font-bold rounded-full border cursor-pointer ${
                      resultFilter === status.id
                        ? 'bg-[#241D12] text-[#F7B02E] border-[#F7B02E]/75'
                        : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white'
                    }`}
                  >
                    {status.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-1 lg:max-w-md">
                {selectedMarket !== 'SLIPS' && (
                  <select
                    value={selectedLeague}
                    onChange={e => setSelectedLeague(e.target.value)}
                    aria-label="Filter by league"
                    className="px-3 py-1.5 text-xs bg-[#12110E] border border-[#2B2822] rounded-full text-white focus:outline-none focus:border-[#F7B02E] shrink-0"
                  >
                    <option value="ALL">All Leagues</option>
                    {leagues.map(l => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                )}

                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-[#918C82]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Search team or pick..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#12110E] border border-[#2B2822] rounded-full text-white placeholder-[#757067] focus:outline-none focus:border-[#F7B02E]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Weekly Content Groups */}
          {selectedMarket === 'SLIPS' ? (
            weeklySlipGroups.length === 0 ? (
              <div className="bg-[#181714] border border-dashed border-[#2B2822] rounded-3xl p-10 text-center space-y-3">
                <Receipt className="w-8 h-8 text-[#757067] mx-auto" />
                <p className="text-sm font-bold text-white">No slip history matches this filter</p>
                <p className="text-xs text-[#918C82] max-w-md mx-auto">
                  Build a slip and tap &ldquo;Track Won &amp; Lost&rdquo; in the Slip Builder to save its settled win/loss outcome here.
                </p>
                <button
                  type="button"
                  onClick={onGoToSlipBuilder}
                  className="flat-press px-5 py-2 text-xs font-bold bg-[#F7B02E] text-[#0D0C0A] rounded-full cursor-pointer"
                >
                  Open Slip Builder
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {weeklySlipGroups.slice(0, visibleWeeksCount).map(group => {
                  const isCollapsed = Boolean(collapsedWeeks[group.weekKey]);
                  return (
                    <section
                      key={group.weekKey}
                      className="bg-[#181714] border border-[#2B2822] rounded-3xl overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleWeekCollapsed(group.weekKey)}
                        className="w-full px-5 py-3.5 flex items-center justify-between gap-3 bg-[#141310] border-b border-[#2B2822] cursor-pointer hover:bg-[#1A1814] transition-colors text-left"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-sport text-lg font-extrabold text-white tracking-tight">
                            {group.label.title}
                          </span>
                          {group.label.range && (
                            <span className="text-xs text-[#918C82] font-mono tabular-nums">
                              {group.label.range}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-3 shrink-0 font-mono text-xs tabular-nums">
                          <span className="font-bold text-[#F7B02E]">{group.won}W</span>
                          <span className="text-[#918C82]">·</span>
                          <span className="font-bold text-rose-400">{group.lost}L</span>
                          {group.settled > 0 && (
                            <>
                              <span className="text-[#918C82]">·</span>
                              <span className="font-bold text-white">{group.winRate}%</span>
                            </>
                          )}
                          <ChevronDown
                            className={`w-4 h-4 text-[#918C82] transition-transform ${
                              isCollapsed ? '-rotate-90' : ''
                            }`}
                          />
                        </div>
                      </button>

                      {!isCollapsed && (
                        <div className="divide-y divide-[#2B2822]">
                          {group.slips.map(slip => (
                            <div key={slip.id} className="p-4 sm:p-5 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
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
                                  type="button"
                                  onClick={() => void onDeleteSlip(slip.id)}
                                  className="p-1.5 text-[#757067] hover:text-rose-400 cursor-pointer"
                                  title="Delete tracked slip"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>

                              <div className="divide-y divide-[#2B2822]/60 border border-[#2B2822] rounded-2xl overflow-hidden bg-[#12110E]">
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
                                      className={`px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs ${
                                        onOpenMatch
                                          ? 'cursor-pointer hover:bg-[#191713] transition-colors'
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
                                          <span className="text-[#CEC9BE] font-bold">Pending</span>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )
          ) : weeklyPickGroups.length === 0 ? (
            <div className="bg-[#181714] border border-dashed border-[#2B2822] rounded-3xl p-10 text-center space-y-3">
              {selectedMarket === 'STARRED' ? (
                <>
                  <Star className="w-8 h-8 text-[#F7B02E] mx-auto" />
                  <p className="text-sm font-bold text-white">
                    {reconciledStarred.length === 0
                      ? 'No starred predictions yet'
                      : 'No starred predictions match this filter'}
                  </p>
                  <p className="text-xs text-[#918C82] max-w-md mx-auto">
                    {reconciledStarred.length === 0
                      ? 'Tap the star icon on any match card, market pick, or Lock Slip leg to save predictions you like and follow up the next day with final scores.'
                      : 'Try switching the status filter to All or Pending, or choosing All Weeks.'}
                  </p>
                </>
              ) : (
                <>
                  <Calendar className="w-8 h-8 text-[#757067] mx-auto" />
                  <p className="text-sm font-bold text-white">
                    No predictions match {currentMarketMeta.label} for this selection
                  </p>
                  <p className="text-xs text-[#918C82] max-w-md mx-auto">
                    {allPicks.length === 0
                      ? 'Live scores are syncing and will automatically grade into your weekly Won & Lost breakdown.'
                      : 'Try switching to All Weeks, another market, or changing the status filter.'}
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {weeklyPickGroups.slice(0, visibleWeeksCount).map((group, groupIdx) => {
                const isCollapsed =
                  selectedWeek === 'ALL'
                    ? collapsedWeeks[group.weekKey] ?? groupIdx >= 2
                    : Boolean(collapsedWeeks[group.weekKey]);

                return (
                  <section
                    key={group.weekKey}
                    className="bg-[#181714] border border-[#2B2822] rounded-3xl overflow-hidden"
                  >
                    {/* Weekly Header Summary */}
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedWeeks(prev => ({
                          ...prev,
                          [group.weekKey]: !isCollapsed,
                        }))
                      }
                      className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 bg-[#141310] border-b border-[#2B2822] cursor-pointer hover:bg-[#1B1915] transition-colors text-left"
                    >
                      <div className="flex items-baseline gap-2.5 min-w-0">
                        <span className="font-sport text-lg font-extrabold text-white tracking-tight">
                          {group.label.title}
                        </span>
                        {group.label.range && (
                          <span className="text-xs text-[#918C82] font-mono tabular-nums">
                            {group.label.range}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 sm:gap-3 shrink-0 font-mono text-xs tabular-nums">
                        <span className="font-bold text-[#F7B02E]">{group.won}W</span>
                        <span className="text-[#56524A]">·</span>
                        <span className="font-bold text-rose-400">{group.lost}L</span>
                        {group.pending > 0 && (
                          <>
                            <span className="text-[#56524A]">·</span>
                            <span className="text-[#CEC9BE]">{group.pending}P</span>
                          </>
                        )}
                        {group.settled > 0 && (
                          <>
                            <span className="text-[#56524A]">·</span>
                            <span className="font-bold text-white">{group.winRate}%</span>
                            <span className="text-[#56524A] hidden sm:inline">·</span>
                            <span
                              className={`font-bold hidden sm:inline ${
                                group.netUnits >= 0 ? 'text-[#F7B02E]' : 'text-rose-400'
                              }`}
                            >
                              {group.netUnits >= 0 ? '+' : ''}
                              {group.netUnits}u
                            </span>
                          </>
                        )}
                        <ChevronDown
                          className={`w-4 h-4 text-[#918C82] transition-transform ${
                            isCollapsed ? '-rotate-90' : ''
                          }`}
                        />
                      </div>
                    </button>

                    {/* Match Pick Rows for this Week */}
                    {!isCollapsed && (
                      <div className="divide-y divide-[#2B2822]/80">
                        {group.picks.map(pick => {
                          const isToday = pick.date === todayStr;
                          const isYesterday = Boolean(yesterdayStr && pick.date === yesterdayStr);
                          const dateLabel = isToday
                            ? 'Today'
                            : isYesterday
                            ? 'Yesterday'
                            : formatShortDate(pick.date);
                          const starKey = getStarredPickId(pick.matchId, pick.market);
                          const isStarred =
                            selectedMarket === 'STARRED' ||
                            Boolean(starredPickIds?.has(starKey));
                          const isFinished =
                            'matchStatus' in pick
                              ? pick.matchStatus === 'FINISHED'
                              : pick.result !== 'PENDING';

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
                              className={`px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                                onOpenMatch
                                  ? 'cursor-pointer hover:bg-[#1E1C18] transition-colors'
                                  : ''
                              }`}
                            >
                              {/* Left: Date/League + Matchup */}
                              <div className="min-w-0 space-y-1 flex-1">
                                <div className="flex items-center gap-1.5 text-[11px] text-[#918C82]">
                                  <LeagueEmblem league={pick.league} size="sm" />
                                  <span className="font-semibold text-[#CEC9BE] truncate">
                                    {pick.league}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span
                                    className={`font-mono tabular-nums shrink-0 ${
                                      isYesterday || isToday ? 'text-[#F7B02E] font-semibold' : ''
                                    }`}
                                  >
                                    {dateLabel}
                                  </span>
                                </div>

                                <div className="flex items-center gap-2 min-w-0">
                                  <ClubCrest name={pick.homeTeam} size="xs" variant="home" />
                                  <span className="font-sport text-base font-bold text-white truncate">
                                    {pick.homeTeam} vs {pick.awayTeam}
                                  </span>
                                  <ClubCrest name={pick.awayTeam} size="xs" variant="away" />
                                </div>
                              </div>

                              {/* Right: Pick + Prob/Odds + Score + Status + Star Action */}
                              <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 shrink-0 pt-1 sm:pt-0 border-t sm:border-t-0 border-[#2B2822]/60">
                                <div className="sm:text-right min-w-0">
                                  <div className="text-xs font-semibold text-white truncate">
                                    {pick.label}
                                  </div>
                                  <div className="text-[11px] font-mono text-[#918C82] tabular-nums">
                                    <span className="text-[#F7B02E] font-bold">
                                      {pick.modelProb}%
                                    </span>{' '}
                                    · @{pick.odds.toFixed(2)}
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  {pick.realScore ? (
                                    <span className="font-mono text-xs font-bold text-white tabular-nums min-w-[42px] text-right">
                                      {pick.realScore}
                                    </span>
                                  ) : (
                                    <span className="font-mono text-[11px] text-[#918C82] min-w-[42px] text-right">
                                      —
                                    </span>
                                  )}
                                  {renderResultBadge(pick.result, isFinished)}

                                  {(onToggleStarPick || onRemoveStarredPick) && (
                                    <button
                                      type="button"
                                      onClick={e => {
                                        e.stopPropagation();
                                        if (selectedMarket === 'STARRED' && onRemoveStarredPick) {
                                          onRemoveStarredPick(pick.id);
                                        } else if (onToggleStarPick) {
                                          onToggleStarPick({
                                            matchId: pick.matchId,
                                            date: pick.date,
                                            kickoffIso: pick.kickoffIso,
                                            league: pick.league,
                                            homeTeam: pick.homeTeam,
                                            awayTeam: pick.awayTeam,
                                            market: pick.market,
                                            label: pick.label,
                                            odds: pick.odds,
                                            modelProb: pick.modelProb,
                                            reason: pick.reason,
                                            safetyTier: pick.safetyTier,
                                            status: isFinished ? 'FINISHED' : 'UPCOMING',
                                            realHomeGoals: pick.realHomeGoals,
                                            realAwayGoals: pick.realAwayGoals,
                                            realScore: pick.realScore,
                                          });
                                        }
                                      }}
                                      onKeyDown={e => e.stopPropagation()}
                                      aria-pressed={isStarred}
                                      title={
                                        isStarred
                                          ? 'Remove star'
                                          : 'Star this pick for follow-up'
                                      }
                                      className={`p-1.5 rounded-full border cursor-pointer transition-colors ${
                                        isStarred
                                          ? 'bg-[#241D12] border-[#F7B02E]/65 text-[#F7B02E]'
                                          : 'bg-[#12110E] border-[#2B2822] text-[#757067] hover:text-[#F7B02E]'
                                      }`}
                                    >
                                      <Star
                                        className={`w-3.5 h-3.5 ${
                                          isStarred ? 'fill-[#F7B02E] text-[#F7B02E]' : ''
                                        }`}
                                      />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}

              {visibleWeeksCount < weeklyPickGroups.length && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setVisibleWeeksCount(prev => prev + 6)}
                    className="flat-press px-6 py-2.5 text-xs font-bold bg-[#181714] hover:bg-[#F7B02E] text-white hover:text-[#0D0C0A] border border-[#2B2822] hover:border-[#F7B02E] rounded-full cursor-pointer"
                  >
                    Show Earlier Weeks ({weeklyPickGroups.length - visibleWeeksCount} remaining)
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

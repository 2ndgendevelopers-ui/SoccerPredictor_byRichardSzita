import React, { useState, useMemo, useEffect, useRef, lazy, Suspense } from 'react';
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
  TRACKER_MIN_DATE,
  getTodayIsoDate,
  getCurrentWeekMondayIsoDate,
  reconcileStarredPicks,
  getStarredPickId,
} from '../utils/trackerEngine';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';
import { TrackerSkeleton } from './SkeletonLoaders';

const ModelDiagnosticsDashboard = lazy(() =>
  import('./ModelDiagnosticsDashboard').then(m => ({ default: m.ModelDiagnosticsDashboard }))
);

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
  strategyBadge?: 'Priority' | 'Anchor' | 'Caution';
}

export const TRACKER_MARKET_OPTIONS: TrackerMarketDef[] = [
  {
    id: 'LOCK_PICK',
    label: 'Value Locks',
    shortLabel: 'Value Locks',
    description: 'Top-5 league consensus 1X2 value favorites (62%+ prob in 1.32–1.75 odds)',
    icon: Lock,
    strategyBadge: 'Priority',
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
    strategyBadge: 'Caution',
  },
  {
    id: 'OVER_15',
    label: 'Over 1.5 Goals',
    shortLabel: 'Over 1.5',
    description: 'High-probability goal floor forecasts (2+ total goals)',
    icon: Flame,
    strategyBadge: 'Priority',
  },
  {
    id: 'UNDER_35',
    label: 'Under 3.5 Goals',
    shortLabel: 'Under 3.5',
    description: 'Safety margin forecasts for 3 or fewer total goals',
    icon: CheckCircle2,
    strategyBadge: 'Caution',
  },
  {
    id: 'BTTS',
    label: 'Both Teams Score (BTTS)',
    shortLabel: 'BTTS (GG)',
    description: 'Matches where both clubs are projected to score at least once',
    icon: Flame,
    strategyBadge: 'Priority',
  },
  {
    id: 'DOUBLE_CHANCE',
    label: 'Double Chance (1X/X2)',
    shortLabel: 'Double Chance',
    description: 'Two-way outcome coverage best used as multi-leg builder anchors',
    icon: Target,
    strategyBadge: 'Anchor',
  },
  {
    id: 'DNB',
    label: 'Draw No Bet (DNB)',
    shortLabel: 'DNB',
    description: 'Moneyline picks with stake refund protection on a draw',
    icon: RotateCcw,
    strategyBadge: 'Priority',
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
  onResetTracker?: (customStartDate?: string) => Promise<void>;
  onGoToSlipBuilder: () => void;
  onOpenMatch?: (match: Match) => void;
  starredPicks?: StarredPick[];
  starredPickIds?: Set<string>;
  onToggleStarPick?: (input: StarredPickInput) => void;
  onRemoveStarredPick?: (pickId: string) => void;
  onClearStarredPicks?: () => void;
  focusMarketRequest?: {
    market?: TrackerMarketId;
    viewTab?: 'PICKS' | 'STATS' | 'DIAGNOSTICS';
    nonce: number;
  } | null;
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
  lastMondayIso: string,
  minStartDate: string = TRACKER_MIN_DATE
): { title: string; range: string; shortPill: string } {
  const parts = mondayIso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return { title: mondayIso, range: '', shortPill: mondayIso };
  }
  let mon = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);

  // Clamp the opening week to start at minStartDate
  const minParts = minStartDate.split('-').map(Number);
  if (minParts.length === 3 && !minParts.some(Number.isNaN)) {
    const minDate = new Date(Date.UTC(minParts[0], minParts[1] - 1, minParts[2]));
    if (minDate > mon && minDate <= sun) {
      mon = minDate;
    }
  }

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

function parseScoreParts(realScore: string | null | undefined): { home: string; away: string } | null {
  if (!realScore) return null;
  const parts = realScore.split(/[-:]/).map(s => s.trim());
  if (parts.length !== 2) return null;
  return { home: parts[0], away: parts[1] };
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
  starredPicks = [],
  starredPickIds,
  onToggleStarPick,
  onRemoveStarredPick,
  onClearStarredPicks,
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
  const [confirmClearStarred, setConfirmClearStarred] = useState<boolean>(false);
  const [confirmResetTracker, setConfirmResetTracker] = useState<boolean>(false);
  const [isResettingTracker, setIsResettingTracker] = useState<boolean>(false);

  const [viewTab, setViewTab] = useState<'PICKS' | 'STATS' | 'DIAGNOSTICS'>(
    focusMarketRequest?.viewTab ?? 'PICKS'
  );
  const [isAdminUser, setIsAdminUser] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    void Promise.all([import('../services/firebase'), import('firebase/auth')])
      .then(([fbMod, authMod]) => {
        if (cancelled) return;
        const checkUser = (email?: string | null) => {
          setIsAdminUser((email || '').trim().toLowerCase() === '2ndgendevelopers@gmail.com');
        };
        checkUser(fbMod.auth.currentUser?.email);
        unsubscribe = authMod.onAuthStateChanged(fbMod.auth, u => {
          if (!cancelled) checkUser(u?.email);
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!focusMarketRequest) return;
    if (focusMarketRequest.viewTab) {
      setViewTab(focusMarketRequest.viewTab);
    }
    if (focusMarketRequest.market) {
      setSelectedMarket(focusMarketRequest.market);
      setConfirmClearStarred(false);
      if (focusMarketRequest.market === 'STARRED') {
        setResultFilter('ALL');
      }
      if (!focusMarketRequest.viewTab) {
        setViewTab('PICKS');
      }
    }
  }, [focusMarketRequest]);

  const handleSelectMarket = (marketId: TrackerMarketId) => {
    setSelectedMarket(marketId);
    setConfirmClearStarred(false);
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
  const tomorrowStr = useMemo(() => {
    const parts = todayStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return todayStr;
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + 1));
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(d);
  }, [todayStr]);
  const yesterdayStr = useMemo(() => {
    const parts = todayStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(d);
  }, [todayStr]);
  const effectiveStartDate = useMemo(
    () =>
      ledger.startDate && ledger.startDate >= TRACKER_MIN_DATE
        ? ledger.startDate
        : TRACKER_MIN_DATE,
    [ledger.startDate]
  );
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
    () => ledger.picks.filter(p => Boolean(p.date) && p.date >= effectiveStartDate),
    [ledger.picks, effectiveStartDate]
  );

  const allSlips = useMemo(
    () =>
      ledger.slips.filter(s => {
        const created = s.createdAt?.slice(0, 10) || '';
        return created >= effectiveStartDate || s.legs.some(l => l.date >= effectiveStartDate);
      }),
    [ledger.slips, effectiveStartDate]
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

  const availableWeeks = useMemo(() => {
    const weekSet = new Set<string>();
    if (selectedMarket === 'SLIPS') {
      allSlips.forEach(s => {
        const w = toWeekKey(s.createdAt);
        if (w <= currentMondayStr) weekSet.add(w);
      });
    } else {
      activeCategoryPicks.forEach(p => {
        const w = toWeekKey(p.date);
        if (w <= currentMondayStr) weekSet.add(w);
      });
    }
    return Array.from(weekSet).sort((a, b) => b.localeCompare(a));
  }, [selectedMarket, activeCategoryPicks, allSlips, currentMondayStr]);

  useEffect(() => {
    if (selectedWeek !== 'ALL' && !availableWeeks.includes(selectedWeek)) {
      setSelectedWeek('ALL');
    }
  }, [availableWeeks, selectedWeek]);

  const marketStatsMap = useMemo(() => {
    const map = new Map<
      TrackerMarketId,
      { settled: number; won: number; lost: number; winRate: number; total: number }
    >();

    for (const opt of TRACKER_MARKET_OPTIONS) {
      if (opt.id === 'SLIPS') {
        const validSlips = allSlips.filter(s => toWeekKey(s.createdAt) <= currentMondayStr);
        const won = validSlips.filter(s => s.status === 'WON').length;
        const lost = validSlips.filter(s => s.status === 'LOST').length;
        const settled = won + lost;
        const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
        map.set('SLIPS', { settled, won, lost, winRate, total: validSlips.length });
        continue;
      }
      if (opt.id === 'STARRED') {
        const validStarred = reconciledStarred.filter(p => toWeekKey(p.date) <= currentMondayStr);
        const won = validStarred.filter(p => p.result === 'WON').length;
        const lost = validStarred.filter(p => p.result === 'LOST').length;
        const settled = won + lost;
        const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
        map.set('STARRED', { settled, won, lost, winRate, total: validStarred.length });
        continue;
      }
      const rawPicks =
        opt.id === 'ALL_MARKETS' ? allPicks : allPicks.filter(p => p.category === opt.id);
      const validPicks = rawPicks.filter(p => toWeekKey(p.date) <= currentMondayStr);
      const won = validPicks.filter(p => p.result === 'WON').length;
      const lost = validPicks.filter(p => p.result === 'LOST').length;
      const settled = won + lost;
      const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
      map.set(opt.id, { settled, won, lost, winRate, total: validPicks.length });
    }
    return map;
  }, [allPicks, allSlips, reconciledStarred, currentMondayStr]);

  const weekScopedPicks = useMemo(() => {
    return activeCategoryPicks.filter(p => {
      const wKey = toWeekKey(p.date);
      if (wKey > currentMondayStr) return false; // Never show future weeks
      if (selectedWeek !== 'ALL' && wKey !== selectedWeek) return false;
      if (selectedLeague !== 'ALL' && p.league !== selectedLeague) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!`${p.homeTeam} ${p.awayTeam} ${p.league} ${p.label}`.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [activeCategoryPicks, selectedWeek, selectedLeague, searchQuery, currentMondayStr]);

  const weekScopedSlips = useMemo(() => {
    return allSlips.filter(s => {
      const wKey = toWeekKey(s.createdAt);
      if (wKey > currentMondayStr) return false; // Never show future weeks
      if (selectedWeek !== 'ALL' && wKey !== selectedWeek) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match = s.legs.some(l =>
          `${l.homeTeam} ${l.awayTeam} ${l.league} ${l.label}`.toLowerCase().includes(q)
        );
        if (!match) return false;
      }
      return true;
    });
  }, [allSlips, selectedWeek, searchQuery, currentMondayStr]);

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
      const roiPct = totalStakedSettled > 0 ? Math.round((netProfit / totalStakedSettled) * 1000) / 10 : 0;
      let oddsSum = 0;
      let count = 0;
      weekScopedSlips.forEach(s => {
        s.legs.forEach(l => {
          oddsSum += l.odds;
          count++;
        });
      });
      const avgOdds = count > 0 ? Math.round((oddsSum / count) * 100) / 100 : 0;
      return { won, lost, pending, settled, winRate, netUnits: netProfit, roiPct, avgOdds, totalBets: weekScopedSlips.length, isCurrency: true };
    }

    const won = weekScopedPicks.filter(p => p.result === 'WON').length;
    const lost = weekScopedPicks.filter(p => p.result === 'LOST').length;
    const pending = weekScopedPicks.filter(p => p.result === 'PENDING').length;
    const settled = won + lost;
    const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;

    let netUnits = 0;
    let totalRisked = 0;
    let oddsSum = 0;
    for (const p of weekScopedPicks) {
      if (p.result === 'WON') {
        netUnits += p.odds - 1;
        totalRisked += 1;
        oddsSum += p.odds;
      } else if (p.result === 'LOST') {
        netUnits -= 1;
        totalRisked += 1;
        oddsSum += p.odds;
      }
    }
    netUnits = Math.round(netUnits * 100) / 100;
    const roiPct = totalRisked > 0 ? Math.round((netUnits / totalRisked) * 1000) / 10 : 0;
    const avgOdds = settled > 0 ? Math.round((oddsSum / settled) * 100) / 100 : 0;

    return { won, lost, pending, settled, winRate, netUnits, roiPct, avgOdds, totalBets: weekScopedPicks.length, isCurrency: false };
  }, [selectedMarket, weekScopedPicks, weekScopedSlips]);

  const weeklyPickGroups = useMemo(() => {
    const filtered = weekScopedPicks.filter(p => {
      if (toWeekKey(p.date) > currentMondayStr) return false;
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
      .filter(([wKey]) => wKey <= currentMondayStr)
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
          label: formatWeekLabel(weekKey, currentMondayStr, lastMondayStr, effectiveStartDate),
          picks,
          won,
          lost,
          pending,
          settled,
          winRate,
          netUnits,
        };
      });
  }, [weekScopedPicks, resultFilter, currentMondayStr, lastMondayStr, effectiveStartDate]);

  const weeklySlipGroups = useMemo(() => {
    const filtered = weekScopedSlips.filter(s => {
      const wKey = toWeekKey(s.createdAt);
      if (wKey > currentMondayStr) return false;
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
      .filter(([wKey]) => wKey <= currentMondayStr)
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([weekKey, slips]) => {
        const won = slips.filter(s => s.status === 'WON').length;
        const lost = slips.filter(s => s.status === 'LOST').length;
        const pending = slips.filter(s => s.status === 'PENDING').length;
        const settled = won + lost;
        const winRate = settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0;
        return {
          weekKey,
          label: formatWeekLabel(weekKey, currentMondayStr, lastMondayStr, effectiveStartDate),
          slips,
          won,
          lost,
          pending,
          settled,
          winRate,
        };
      });
  }, [weekScopedSlips, resultFilter, currentMondayStr, lastMondayStr, effectiveStartDate]);

  const currentMarketMeta = useMemo(() => {
    return (
      TRACKER_MARKET_OPTIONS.find(m => m.id === selectedMarket) ||
      TRACKER_MARKET_OPTIONS[0]
    );
  }, [selectedMarket]);

  const toggleWeekCollapsed = (weekKey: string) => {
    setCollapsedWeeks(prev => ({ ...prev, [weekKey]: !prev[weekKey] }));
  };

  // Screen 3 Semantic Result Pill: Solid Green "Win" / Solid Coral-Red "Lose" / Slate "Void"
  const renderResultBadge = (result: 'WON' | 'LOST' | 'PUSH' | 'PENDING', matchFinished?: boolean) => {
    if (result === 'WON') {
      return (
        <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-[#22C55E] text-[11px] font-bold text-white shrink-0 shadow-xs">
          Win
        </span>
      );
    }
    if (result === 'LOST') {
      return (
        <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-[#EF4444] text-[11px] font-bold text-white shrink-0 shadow-xs">
          Lose
        </span>
      );
    }
    if (result === 'PUSH') {
      return (
        <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-[#64748B] text-[11px] font-bold text-white shrink-0 shadow-xs">
          Push
        </span>
      );
    }
    if (matchFinished) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#111214] text-[11px] font-mono font-bold text-white shrink-0">
          FT
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F3F4F6] border border-[#EAECEF] text-[11px] font-bold text-[#111214] shrink-0">
        <Clock className="w-3 h-3 text-[#7A7F87]" />
        Pending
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
    result?: 'WON' | 'LOST' | 'PUSH' | 'PENDING';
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

  const showDiagnosticsTab = isAdminUser || viewTab === 'DIAGNOSTICS';

  return (
    <div className="space-y-4 animate-flat-reveal">
      {isSyncing && allPicks.length === 0 && viewTab !== 'DIAGNOSTICS' ? (
        <TrackerSkeleton />
      ) : (
        <>
          {/* Screen 3 Top Title */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div>
              <h1 className="font-sport text-2xl sm:text-3xl font-extrabold text-[#111214] tracking-tight">
                {viewTab === 'DIAGNOSTICS' ? 'Model Diagnostics' : 'Performance'}
              </h1>
              <span className="text-xs font-semibold text-[#9CA3AF]">
                {viewTab === 'DIAGNOSTICS'
                  ? 'Walk-Forward Calibration · Multi-League Validation · Pinnacle Benchmark'
                  : effectiveStartDate > todayStr
                  ? `Starts ${formatShortDate(effectiveStartDate)} · ${currentMarketMeta.label}`
                  : `${formatShortDate(effectiveStartDate)} – ${formatShortDate(todayStr)} · ${currentMarketMeta.label} · ${activeWeekDisplayLabel}`}
              </span>
            </div>

            {viewTab !== 'DIAGNOSTICS' && onResetTracker && (
              <div className="flex flex-wrap items-center gap-1.5">
                {confirmResetTracker ? (
                  <>
                    <button
                      type="button"
                      disabled={isResettingTracker}
                      onClick={async () => {
                        setIsResettingTracker(true);
                        try {
                          await onResetTracker(tomorrowStr);
                          setConfirmResetTracker(false);
                        } finally {
                          setIsResettingTracker(false);
                        }
                      }}
                      className="px-3 py-1.5 text-[11px] font-extrabold rounded-full bg-[#111214] text-[#D6FA3B] cursor-pointer hover:opacity-90 disabled:opacity-50"
                    >
                      Start Fresh ({formatShortDate(tomorrowStr)})
                    </button>
                    {effectiveStartDate !== TRACKER_MIN_DATE && (
                      <button
                        type="button"
                        disabled={isResettingTracker}
                        onClick={async () => {
                          setIsResettingTracker(true);
                          try {
                            await onResetTracker(TRACKER_MIN_DATE);
                            setConfirmResetTracker(false);
                          } finally {
                            setIsResettingTracker(false);
                          }
                        }}
                        className="px-3 py-1.5 text-[11px] font-bold rounded-full bg-[#F6F7F9] text-[#111214] border border-[#ECEEF2] cursor-pointer hover:bg-[#ECEEF2] disabled:opacity-50"
                      >
                        Restore Nov 26 History
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isResettingTracker}
                      onClick={() => setConfirmResetTracker(false)}
                      className="px-2.5 py-1.5 text-[11px] font-semibold rounded-full bg-white text-[#7A7F87] border border-[#ECEEF2] cursor-pointer hover:text-[#111214]"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmResetTracker(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-full bg-white text-[#7A7F87] border border-[#ECEEF2] hover:text-[#111214] hover:border-[#111214]/25 cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{effectiveStartDate > todayStr ? `Tracking from ${formatShortDate(effectiveStartDate)}` : 'Reset / Fresh Start'}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Screen 3 Segmented Switcher (My Picks vs Statistics, plus Diagnostics for Admin / Footer link) */}
          <div className={`grid ${showDiagnosticsTab ? 'grid-cols-3' : 'grid-cols-2'} gap-1 p-1 bg-[#ECEEF2] rounded-2xl`}>
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'PICKS'}
              onClick={() => setViewTab('PICKS')}
              className={`flat-press py-2.5 px-4 rounded-xl text-xs font-bold cursor-pointer transition-all ${
                viewTab === 'PICKS'
                  ? 'bg-white text-[#111214] shadow-xs'
                  : 'bg-transparent text-[#7A7F87] hover:text-[#111214]'
              }`}
            >
              My Picks
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'STATS'}
              onClick={() => setViewTab('STATS')}
              className={`flat-press py-2.5 px-4 rounded-xl text-xs font-bold cursor-pointer transition-all ${
                viewTab === 'STATS'
                  ? 'bg-white text-[#111214] shadow-xs'
                  : 'bg-transparent text-[#7A7F87] hover:text-[#111214]'
              }`}
            >
              Statistics
            </button>
            {showDiagnosticsTab && (
              <button
                type="button"
                role="tab"
                aria-selected={viewTab === 'DIAGNOSTICS'}
                onClick={() => setViewTab('DIAGNOSTICS')}
                className={`flat-press py-2.5 px-4 rounded-xl text-xs font-bold cursor-pointer transition-all ${
                  viewTab === 'DIAGNOSTICS'
                    ? 'bg-[#111214] text-[#D6FA3B] shadow-xs'
                    : 'bg-transparent text-[#7A7F87] hover:text-[#111214]'
                }`}
              >
                Diagnostics
              </button>
            )}
          </div>

          {viewTab === 'DIAGNOSTICS' ? (
            <Suspense fallback={<TrackerSkeleton />}>
              <ModelDiagnosticsDashboard />
            </Suspense>
          ) : (
            <>
              {/* Compact Always-Visible KPI Summary Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                <div className="bg-white border border-[#ECEEF2] rounded-[20px] p-3.5 sm:p-4 shadow-[0_6px_18px_rgba(17,18,20,0.03)]">
                  <div className="text-[11px] font-semibold text-[#7A7F87]">Net Return &amp; ROI</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span
                      className={`font-sport text-2xl font-extrabold tabular-nums ${
                        stats.netUnits >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                      }`}
                    >
                      {stats.isCurrency
                        ? `${stats.netUnits >= 0 ? '+' : '-'}K${Math.abs(stats.netUnits).toFixed(2)}`
                        : `${stats.netUnits >= 0 ? '+' : ''}${stats.netUnits}u`}
                    </span>
                    <span className={`text-xs font-mono font-bold ${stats.roiPct >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                      ({stats.roiPct >= 0 ? '+' : ''}{stats.roiPct}% ROI)
                    </span>
                  </div>
                </div>

                <div className="bg-white border border-[#ECEEF2] rounded-[20px] p-3.5 sm:p-4 shadow-[0_6px_18px_rgba(17,18,20,0.03)]">
                  <div className="text-[11px] font-semibold text-[#7A7F87]">Win Rate &amp; Avg Odds</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="font-sport text-2xl font-extrabold text-[#111214] tabular-nums">
                      {stats.settled > 0 ? `${stats.winRate}%` : '—'}
                    </span>
                    <span className="text-xs font-mono font-bold text-[#7A7F87]">
                      @{stats.avgOdds > 0 ? stats.avgOdds.toFixed(2) : '—'}
                    </span>
                  </div>
                </div>

                <div className="bg-white border border-[#ECEEF2] rounded-[20px] p-3.5 sm:p-4 shadow-[0_6px_18px_rgba(17,18,20,0.03)]">
                  <div className="text-[11px] font-semibold text-[#7A7F87]">Wins &amp; Losses</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-sm font-extrabold">
                    <span className="text-[#22C55E]">{stats.won}W</span>
                    <span className="text-[#D0D5DD]">·</span>
                    <span className="text-[#EF4444]">{stats.lost}L</span>
                    <span className="text-[11px] text-[#9CA3AF] font-sans font-normal">({stats.settled} settled)</span>
                  </div>
                </div>

                <div className="bg-white border border-[#ECEEF2] rounded-[20px] p-3.5 sm:p-4 shadow-[0_6px_18px_rgba(17,18,20,0.03)]">
                  <div className="text-[11px] font-semibold text-[#7A7F87]">Total Bets</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="font-sport text-2xl font-extrabold text-[#111214] tabular-nums">
                      {stats.totalBets}
                    </span>
                    <span className="text-[11px] text-[#9CA3AF]">tracked</span>
                  </div>
                </div>
              </div>

              {isSyncing && (
                <div className="h-1.5 w-full rounded-full overflow-hidden bg-[#EAECEF]">
                  <div className="h-full w-full skeleton-shimmer" />
                </div>
              )}

              {viewTab === 'STATS' ? (
            <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3 shadow-[0_6px_20px_rgba(17,18,20,0.03)]">
              <div className="flex items-center justify-between">
                <h2 className="font-sport text-base font-extrabold text-[#111214]">
                  Accuracy Across All Markets
                </h2>
                <span className="text-[11px] text-[#9CA3AF]">Tap any row to inspect picks</span>
              </div>
              <div className="divide-y divide-[#F4F5F7]">
                {TRACKER_MARKET_OPTIONS.map(opt => {
                  const mStat = marketStatsMap.get(opt.id);
                  const Icon = opt.icon;
                  const winRate = mStat?.winRate ?? 0;
                  const settled = mStat?.settled ?? 0;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        handleSelectMarket(opt.id);
                        setViewTab('PICKS');
                      }}
                      className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F6F7F9] px-2 rounded-xl transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-full bg-[#F6F7F9] flex items-center justify-center shrink-0">
                          <Icon className="w-4 h-4 text-[#111214]" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-bold text-[#111214] truncate">{opt.label}</span>
                            {opt.strategyBadge && (
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0 uppercase tracking-wide ${
                                  opt.strategyBadge === 'Priority'
                                    ? 'bg-[#D6FA3B] text-[#111214]'
                                    : opt.strategyBadge === 'Anchor'
                                    ? 'bg-[#ECEEF2] text-[#111214]'
                                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                                }`}
                              >
                                {opt.strategyBadge}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#9CA3AF] font-mono tabular-nums">
                            {mStat?.won ?? 0}W · {mStat?.lost ?? 0}L · {mStat?.total ?? 0} total
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <div className="w-20 h-1.5 rounded-full bg-[#ECEEF2] overflow-hidden hidden sm:block">
                          <div
                            className="h-full rounded-full bg-[#111214]"
                            style={{ width: `${Math.min(100, winRate)}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs font-extrabold text-[#111214] tabular-nums min-w-[44px] text-right">
                          {settled > 0 ? `${winRate}%` : '—'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <>
              {/* Market + Status + Week Filter Toolbar */}
              <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 space-y-3 shadow-[0_6px_20px_rgba(17,18,20,0.03)]">
                {/* Market Selector Pills */}
                <div className="flex items-center gap-1.5 overflow-x-auto scroll-snap-x pb-0.5 scrollbar-none">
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
                        className={`flat-press scroll-snap-item shrink-0 px-3 py-1.5 rounded-full border text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 ${
                          isSelected
                            ? 'bg-[#111214] text-white border-[#111214] shadow-xs'
                            : 'bg-[#F6F7F9] text-[#7A7F87] border-[#ECEEF2] hover:text-[#111214]'
                        }`}
                      >
                        <IconComponent
                          className={`w-3.5 h-3.5 ${
                            isSelected ? 'text-[#D6FA3B]' : 'text-[#7A7F87]'
                          } ${opt.id === 'STARRED' && total > 0 ? 'fill-current' : ''}`}
                        />
                        <span>{opt.shortLabel}</span>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full font-bold tabular-nums ${
                            isSelected
                              ? 'bg-[#D6FA3B] text-[#111214]'
                              : 'bg-white text-[#111214] border border-[#ECEEF2]'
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
                  <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-2 border-t border-[#F4F5F7]">
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#9CA3AF] shrink-0 mr-1">
                      <Calendar className="w-3.5 h-3.5 text-[#111214]" />
                      Week
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedWeek('ALL')}
                      className={`flat-press px-3 py-1 text-xs font-semibold rounded-full border whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedWeek === 'ALL'
                          ? 'bg-[#111214] text-[#D6FA3B] border-[#111214] font-bold'
                          : 'bg-[#F6F7F9] text-[#7A7F87] border-transparent hover:text-[#111214]'
                      }`}
                    >
                      All Weeks
                    </button>
                    {availableWeeks.map(wKey => {
                      const lbl = formatWeekLabel(wKey, currentMondayStr, lastMondayStr, effectiveStartDate);
                      const active = selectedWeek === wKey;
                      return (
                        <button
                          key={wKey}
                          type="button"
                          onClick={() => setSelectedWeek(wKey)}
                          className={`flat-press px-3 py-1 text-xs font-semibold rounded-full border whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? 'bg-[#111214] text-[#D6FA3B] border-[#111214] font-bold'
                              : 'bg-[#F6F7F9] text-[#7A7F87] border-transparent hover:text-[#111214]'
                          }`}
                        >
                          {lbl.shortPill}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Status Control + League + Search */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2 border-t border-[#F4F5F7]">
                  <div className="inline-flex items-center bg-[#F4F5F7] p-1 rounded-2xl gap-1 overflow-x-auto scrollbar-none">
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
                        className={`flat-press px-3 py-1.5 text-xs font-bold rounded-xl whitespace-nowrap cursor-pointer transition-all ${
                          resultFilter === status.id
                            ? 'bg-white text-[#111214] shadow-xs'
                            : 'bg-transparent text-[#7A7F87] hover:text-[#111214]'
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
                        className="px-3 py-2 text-xs bg-[#F6F7F9] border border-[#ECEEF2] rounded-full text-[#111214] font-semibold focus:outline-none focus:border-[#111214] shrink-0"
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
                      <Search className="w-3.5 h-3.5 absolute left-3.5 top-2.5 text-[#7A7F87]" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        placeholder="Search team or pick..."
                        className="w-full pl-9 pr-3 py-2 text-xs bg-[#F6F7F9] border border-[#ECEEF2] rounded-full text-[#111214] placeholder-[#9CA3AF] focus:outline-none focus:border-[#111214]"
                      />
                    </div>

                    {selectedMarket === 'STARRED' &&
                      reconciledStarred.length > 0 &&
                      onClearStarredPicks && (
                        confirmClearStarred ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                onClearStarredPicks();
                                setConfirmClearStarred(false);
                              }}
                              className="px-3 py-2 text-xs font-extrabold rounded-full bg-[#EF4444] text-white cursor-pointer hover:bg-[#DC2626] transition-colors"
                            >
                              Yes, Clear All
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmClearStarred(false)}
                              className="px-3 py-2 text-xs font-bold rounded-full bg-[#F4F5F7] text-[#111214] border border-[#EAECEF] cursor-pointer hover:bg-[#EAECEF] transition-colors"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmClearStarred(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-full bg-rose-50 text-[#EF4444] border border-rose-200 hover:bg-rose-100 cursor-pointer shrink-0 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Clear Starred ({reconciledStarred.length})</span>
                          </button>
                        )
                      )}
                  </div>
                </div>
              </div>

              {/* Weekly Content Groups */}
              {selectedMarket === 'SLIPS' ? (
                weeklySlipGroups.length === 0 ? (
                  <div className="bg-white border border-dashed border-[#D0D5DD] rounded-[24px] p-10 text-center space-y-3">
                    <Receipt className="w-8 h-8 text-[#7A7F87] mx-auto" />
                    <p className="text-sm font-bold text-[#111214]">No saved slips match this filter</p>
                    <p className="text-xs text-[#7A7F87] max-w-md mx-auto">
                      Build a multi-leg list in the Builder and star the predictions you want to follow for next-day final score checks.
                    </p>
                    <button
                      type="button"
                      onClick={onGoToSlipBuilder}
                      className="flat-press px-5 py-2.5 text-xs font-extrabold bg-[#D6FA3B] text-[#111214] rounded-full cursor-pointer shadow-xs"
                    >
                      Open Builder
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {weeklySlipGroups.slice(0, visibleWeeksCount).map(group => {
                      const isCollapsed = Boolean(collapsedWeeks[group.weekKey]);
                      return (
                        <section
                          key={group.weekKey}
                          className="bg-white border border-[#ECEEF2] rounded-[24px] overflow-hidden shadow-[0_6px_20px_rgba(17,18,20,0.03)]"
                        >
                          <button
                            type="button"
                            onClick={() => toggleWeekCollapsed(group.weekKey)}
                            className="w-full px-5 py-3.5 flex items-center justify-between gap-3 bg-[#F9FAFB] border-b border-[#ECEEF2] cursor-pointer hover:bg-[#F3F4F6] transition-colors text-left"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="font-sport text-base font-extrabold text-[#111214] tracking-tight">
                                {group.label.title}
                              </span>
                              {group.label.range && (
                                <span className="text-xs text-[#7A7F87] font-mono tabular-nums">
                                  {group.label.range}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-3 shrink-0 font-mono text-xs tabular-nums">
                              <span className="font-bold text-[#22C55E]">{group.won}W</span>
                              <span className="text-[#D0D5DD]">·</span>
                              <span className="font-bold text-[#EF4444]">{group.lost}L</span>
                              {group.settled > 0 && (
                                <>
                                  <span className="text-[#D0D5DD]">·</span>
                                  <span className="font-bold text-[#111214]">{group.winRate}%</span>
                                </>
                              )}
                              <ChevronDown
                                className={`w-4 h-4 text-[#7A7F87] transition-transform ${
                                  isCollapsed ? '-rotate-90' : ''
                                }`}
                              />
                            </div>
                          </button>

                          {!isCollapsed && (
                            <div className="divide-y divide-[#F0F1F4]">
                              {group.slips.map(slip => (
                                <div key={slip.id} className="p-4 sm:p-5 space-y-3">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                                      {renderResultBadge(slip.status)}
                                      <span className="font-sport text-base font-extrabold text-[#111214]">
                                        {slip.mode} Slip
                                      </span>
                                      <span className="font-mono text-[#111214] bg-[#D6FA3B] px-2 py-0.5 rounded-full font-extrabold tabular-nums">
                                        {slip.totalOdds.toFixed(2)}x
                                      </span>
                                      <span className="text-[#7A7F87] font-mono tabular-nums">
                                        K{slip.stake} → K{slip.potentialPayout}
                                      </span>
                                    </div>

                                    <button
                                      type="button"
                                      onClick={() => void onDeleteSlip(slip.id)}
                                      className="p-1.5 text-[#7A7F87] hover:text-[#EF4444] cursor-pointer"
                                      title="Delete tracked slip"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>

                                  <div className="divide-y divide-[#ECEEF2] border border-[#ECEEF2] rounded-2xl overflow-hidden bg-[#F9FAFB]">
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
                                              ? 'cursor-pointer hover:bg-white transition-colors'
                                              : ''
                                          }`}
                                        >
                                          <div className="min-w-0">
                                            <div className="font-bold text-[#111214] truncate">{leg.label}</div>
                                            <div className="text-[11px] text-[#7A7F87] truncate">
                                              {leg.homeTeam} vs {leg.awayTeam} · {leg.date}
                                            </div>
                                          </div>
                                          <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                                            <span className="text-[#7A7F87]">@{leg.odds.toFixed(2)}</span>
                                            {res === 'WON' && (
                                              <span className="text-[#22C55E] font-bold">
                                                Win ({leg.realScore})
                                              </span>
                                            )}
                                            {res === 'LOST' && (
                                              <span className="text-[#EF4444] font-bold">
                                                Lose ({leg.realScore})
                                              </span>
                                            )}
                                            {res === 'PENDING' && (
                                              <span className="text-[#111214] font-bold">Pending</span>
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
                <div className="bg-white border border-dashed border-[#D0D5DD] rounded-[24px] p-10 text-center space-y-3">
                  {selectedMarket === 'STARRED' ? (
                    <>
                      <Star className="w-8 h-8 text-[#111214] fill-[#D6FA3B] mx-auto" />
                      <p className="text-sm font-bold text-[#111214]">
                        {reconciledStarred.length === 0
                          ? 'No starred predictions yet'
                          : 'No starred predictions match this filter'}
                      </p>
                      <p className="text-xs text-[#7A7F87] max-w-md mx-auto">
                        {reconciledStarred.length === 0
                          ? 'Tap the star icon on any match card, market pick, or Lock Slip leg to save predictions you like and follow up the next day with final scores.'
                          : 'Try switching the status filter to All or Pending, or choosing All Weeks.'}
                      </p>
                    </>
                  ) : (
                    <>
                      <Calendar className="w-8 h-8 text-[#7A7F87] mx-auto" />
                      <p className="text-sm font-bold text-[#111214]">
                        No predictions match {currentMarketMeta.label} for this selection
                      </p>
                      <p className="text-xs text-[#7A7F87] max-w-md mx-auto">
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
                        ? collapsedWeeks[group.weekKey] ?? groupIdx >= 4
                        : Boolean(collapsedWeeks[group.weekKey]);

                    return (
                      <section key={group.weekKey} className="space-y-2.5">
                        {/* Clean Screen 3 Group Section Header */}
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedWeeks(prev => ({
                              ...prev,
                              [group.weekKey]: !isCollapsed,
                            }))
                          }
                          className="w-full px-1 py-1.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer text-left"
                        >
                          <div className="flex items-baseline gap-2 min-w-0">
                            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#9CA3AF]">
                              {group.label.title}
                            </span>
                            {group.label.range && (
                              <span className="text-[11px] text-[#9CA3AF] font-mono tabular-nums">
                                · {group.label.range}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0 font-mono text-xs tabular-nums">
                            <span className="font-bold text-[#22C55E]">{group.won}W</span>
                            <span className="text-[#D0D5DD]">·</span>
                            <span className="font-bold text-[#EF4444]">{group.lost}L</span>
                            {group.settled > 0 && (
                              <>
                                <span className="text-[#D0D5DD]">·</span>
                                <span className="font-bold text-[#111214]">{group.winRate}%</span>
                              </>
                            )}
                            <ChevronDown
                              className={`w-4 h-4 text-[#7A7F87] transition-transform ${
                                isCollapsed ? '-rotate-90' : ''
                              }`}
                            />
                          </div>
                        </button>

                        {/* Exact Screen 3 Stacked White Cards */}
                        {!isCollapsed && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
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
                              const scoreParts = parseScoreParts(pick.realScore);
                              const unitDelta =
                                pick.result === 'WON'
                                  ? Math.round((pick.odds - 1) * 100) / 100
                                  : pick.result === 'LOST'
                                  ? -1
                                  : 0;

                              const homeNum = scoreParts ? Number(scoreParts.home) : NaN;
                              const awayNum = scoreParts ? Number(scoreParts.away) : NaN;
                              const homeLeading = !Number.isNaN(homeNum) && !Number.isNaN(awayNum) && homeNum > awayNum;
                              const awayLeading = !Number.isNaN(homeNum) && !Number.isNaN(awayNum) && awayNum > homeNum;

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
                                  className={`bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3.5 shadow-[0_8px_24px_rgba(17,18,20,0.035)] ${
                                    onOpenMatch
                                      ? 'cursor-pointer hover:border-[#111214]/25 transition-colors'
                                      : ''
                                  }`}
                                >
                                  {/* Screen 3 Top Row: League · Date on Left, Centered Solid Win/Lose Pill, Star on Right */}
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] font-medium text-[#9CA3AF] truncate">
                                      {pick.league} · {dateLabel}
                                    </span>

                                    <div className="flex items-center gap-1.5 shrink-0">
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
                                          title={isStarred ? 'Remove star' : 'Star this pick'}
                                          className={`w-7 h-7 rounded-full border flex items-center justify-center cursor-pointer transition-colors ${
                                            isStarred
                                              ? 'bg-[#111214] border-[#111214] text-[#D6FA3B]'
                                              : 'bg-[#F6F7F9] border-[#ECEEF2] text-[#7A7F87] hover:text-[#111214]'
                                          }`}
                                        >
                                          <Star
                                            className={`w-3.5 h-3.5 ${
                                              isStarred ? 'fill-[#D6FA3B] text-[#D6FA3B]' : ''
                                            }`}
                                          />
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {/* Screen 3 Stacked Teams + FT + Right Scores with Winner Dot */}
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="space-y-2 min-w-0 flex-1">
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <ClubCrest name={pick.homeTeam} size="xs" variant="home" />
                                        <span
                                          className={`font-sport text-sm font-bold truncate ${
                                            awayLeading ? 'text-[#9CA3AF]' : 'text-[#111214]'
                                          }`}
                                        >
                                          {pick.homeTeam}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <ClubCrest name={pick.awayTeam} size="xs" variant="away" />
                                        <span
                                          className={`font-sport text-sm font-bold truncate ${
                                            homeLeading ? 'text-[#9CA3AF]' : 'text-[#111214]'
                                          }`}
                                        >
                                          {pick.awayTeam}
                                        </span>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-3.5 shrink-0">
                                      <span className="text-[11px] font-mono text-[#9CA3AF]">
                                        {isFinished ? 'FT' : 'VS'}
                                      </span>
                                      <div className="flex flex-col items-end gap-1 font-mono text-base font-extrabold tabular-nums min-w-[24px]">
                                        <span
                                          className={`flex items-center gap-1 ${
                                            homeLeading ? 'text-[#111214]' : awayLeading ? 'text-[#9CA3AF]' : 'text-[#111214]'
                                          }`}
                                        >
                                          {homeLeading && <span className="text-[10px] text-[#111214]">•</span>}
                                          {scoreParts ? scoreParts.home : '—'}
                                        </span>
                                        <span
                                          className={`flex items-center gap-1 ${
                                            awayLeading ? 'text-[#111214]' : homeLeading ? 'text-[#9CA3AF]' : 'text-[#111214]'
                                          }`}
                                        >
                                          {awayLeading && <span className="text-[10px] text-[#111214]">•</span>}
                                          {scoreParts ? scoreParts.away : '—'}
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  {/* Screen 3 Hairline Divider + Odds / Pick / Colored P&L Return Footer */}
                                  <div className="pt-3 border-t border-[#F4F5F7] flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-4 min-w-0">
                                      <LeagueEmblem league={pick.league} size="sm" />
                                      <div>
                                        <span className="text-[10px] text-[#9CA3AF] block leading-none">Odds</span>
                                        <span className="font-mono text-xs font-extrabold text-[#111214] tabular-nums">
                                          {pick.odds.toFixed(2)}
                                        </span>
                                      </div>
                                      <div className="min-w-0">
                                        <span className="text-[10px] text-[#9CA3AF] block leading-none">Pick</span>
                                        <span className="text-xs font-bold text-[#111214] truncate block max-w-[140px]">
                                          {pick.label} ({pick.modelProb}%)
                                        </span>
                                      </div>
                                    </div>

                                    {pick.result === 'PUSH' ? (
                                      <span className="font-mono text-xs font-bold text-[#64748B] shrink-0">
                                        0u (Push)
                                      </span>
                                    ) : pick.result !== 'PENDING' ? (
                                      <span
                                        className={`font-mono text-sm font-extrabold tabular-nums shrink-0 ${
                                          pick.result === 'WON' ? 'text-[#22C55E]' : 'text-[#EF4444]'
                                        }`}
                                      >
                                        {unitDelta >= 0 ? `+${unitDelta}u` : `${unitDelta}u`}
                                      </span>
                                    ) : (
                                      <span className="font-mono text-xs font-bold text-[#7A7F87] shrink-0">
                                        Pending
                                      </span>
                                    )}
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
                        className="flat-press px-6 py-2.5 text-xs font-bold bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] rounded-full cursor-pointer transition-colors"
                      >
                        Show Earlier Weeks ({weeklyPickGroups.length - visibleWeeksCount} remaining)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
            </>
          )}
        </>
      )}
    </div>
  );
};


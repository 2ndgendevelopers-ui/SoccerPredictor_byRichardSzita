import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  TrendingUp,
  Shield,
  RotateCcw,
  CheckCircle2,
  XCircle,
  Clock,
  HelpCircle,
  Sliders,
  Sparkles,
  Lock,
  ChevronRight,
  Search,
  ExternalLink,
  Wallet,
  Coins,
  FileText,
  Zap,
  Award,
  Check,
  Edit3,
  LayoutList,
  LayoutGrid,
} from 'lucide-react';
import type { Match, StakingPlan, StakingDay } from '../types/predictor';
import {
  STAKING_PRESETS,
  calculateStakingProgression,
  type StakingPreset,
} from '../utils/stakingEngine';
import { useDeviceDetection } from '../hooks/useDeviceDetection';

interface StakingPlannerTabProps {
  matches: Match[];
  onFindPicksNearOdds?: (targetOdds: number) => void;
  onOpenMatchesTab?: () => void;
}

const LOCAL_STORAGE_KEY = 'soccer_predictor_staking_plans_v1';
const ACTIVE_PLAN_ID_KEY = 'soccer_predictor_active_staking_plan_id_v1';

export const StakingPlannerTab: React.FC<StakingPlannerTabProps> = ({
  matches,
  onFindPicksNearOdds,
  onOpenMatchesTab,
}) => {
  const { isMobile } = useDeviceDetection();
  const [viewMode, setViewMode] = useState<'cards' | 'table'>(isMobile ? 'cards' : 'table');

  const [plans, setPlans] = useState<StakingPlan[]>(() => {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as StakingPlan[];
        }
      }
    } catch {
      // ignore
    }
    const defaultPreset = STAKING_PRESETS[1]; // 2.00 Odds Double
    return [
      {
        id: 'plan_default_1',
        name: '2.00 Odds Double',
        startingStake: defaultPreset.startingStake,
        targetOdds: defaultPreset.targetOdds,
        durationDays: defaultPreset.durationDays,
        skimPercent: defaultPreset.skimPercent,
        skimStartDay: defaultPreset.skimStartDay,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
  });

  const [activePlanId, setActivePlanId] = useState<string>(() => {
    try {
      const savedId = localStorage.getItem(ACTIVE_PLAN_ID_KEY);
      if (savedId) return savedId;
    } catch {
      // ignore
    }
    return plans[0]?.id || 'plan_default_1';
  });

  const [dayOverridesMap, setDayOverridesMap] = useState<
    Record<string, Record<number, Partial<StakingDay>>>
  >(() => {
    try {
      const raw = localStorage.getItem('soccer_predictor_staking_overrides_v1');
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return {};
  });

  const [isEditingName, setIsEditingName] = useState(false);
  const [customPlanName, setCustomPlanName] = useState('');
  const [activeNoteDay, setActiveNoteDay] = useState<number | null>(null);
  const [noteInputText, setNoteInputText] = useState('');

  const activePlan = useMemo(() => {
    return plans.find(p => p.id === activePlanId) || plans[0] || STAKING_PRESETS[1];
  }, [plans, activePlanId]);

  useEffect(() => {
    setCustomPlanName(activePlan.name);
  }, [activePlan.name]);

  const currentDayOverrides = useMemo(() => {
    return dayOverridesMap[activePlan.id] || {};
  }, [dayOverridesMap, activePlan.id]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(plans));
      localStorage.setItem(ACTIVE_PLAN_ID_KEY, activePlan.id);
    } catch {
      // ignore quota
    }
  }, [plans, activePlan.id]);

  useEffect(() => {
    try {
      localStorage.setItem(
        'soccer_predictor_staking_overrides_v1',
        JSON.stringify(dayOverridesMap)
      );
    } catch {
      // ignore
    }
  }, [dayOverridesMap]);

  useEffect(() => {
    let cancelled = false;
    void import('../services/firebase')
      .then(async fb => {
        if (!fb.auth.currentUser || cancelled) return;
        const remote = await fb.fetchUserStakingPlans();
        if (remote.length > 0 && !cancelled) {
          setPlans(prev => {
            const map = new Map<string, StakingPlan>();
            remote.forEach(p => map.set(p.id, p));
            prev.forEach(p => {
              if (!map.has(p.id)) map.set(p.id, p);
            });
            return Array.from(map.values());
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const syncPlanToCloud = useCallback((plan: StakingPlan) => {
    void import('../services/firebase')
      .then(fb => {
        if (fb.auth.currentUser) {
          void fb.saveStakingPlanToFirestore(plan);
        }
      })
      .catch(() => {});
  }, []);

  const progression = useMemo(() => {
    return calculateStakingProgression(activePlan, currentDayOverrides);
  }, [activePlan, currentDayOverrides]);

  const updateActivePlanField = (fields: Partial<StakingPlan>) => {
    const updated: StakingPlan = {
      ...activePlan,
      ...fields,
      updatedAt: new Date().toISOString(),
    };
    setPlans(prev => prev.map(p => (p.id === activePlan.id ? updated : p)));
    syncPlanToCloud(updated);
  };

  const applyPreset = (preset: StakingPreset) => {
    const updated: StakingPlan = {
      ...activePlan,
      name: preset.name,
      startingStake: preset.startingStake,
      targetOdds: preset.targetOdds,
      durationDays: preset.durationDays,
      skimPercent: preset.skimPercent,
      skimStartDay: preset.skimStartDay,
      updatedAt: new Date().toISOString(),
    };
    setPlans(prev => prev.map(p => (p.id === activePlan.id ? updated : p)));
    setCustomPlanName(preset.name);
    syncPlanToCloud(updated);
  };

  const handleDayStatusChange = (
    dayNumber: number,
    status: 'PENDING' | 'WON' | 'LOST' | 'SKIPPED'
  ) => {
    setDayOverridesMap(prev => {
      const planOverrides = prev[activePlan.id] || {};
      const currentDay = planOverrides[dayNumber] || {};
      return {
        ...prev,
        [activePlan.id]: {
          ...planOverrides,
          [dayNumber]: {
            ...currentDay,
            status,
          },
        },
      };
    });
  };

  const handleActualOddsChange = (dayNumber: number, odds: number | null) => {
    setDayOverridesMap(prev => {
      const planOverrides = prev[activePlan.id] || {};
      const currentDay = planOverrides[dayNumber] || {};
      return {
        ...prev,
        [activePlan.id]: {
          ...planOverrides,
          [dayNumber]: {
            ...currentDay,
            actualOdds: odds,
          },
        },
      };
    });
  };

  const handleSaveNote = (dayNumber: number) => {
    setDayOverridesMap(prev => {
      const planOverrides = prev[activePlan.id] || {};
      const currentDay = planOverrides[dayNumber] || {};
      return {
        ...prev,
        [activePlan.id]: {
          ...planOverrides,
          [dayNumber]: {
            ...currentDay,
            note: noteInputText,
          },
        },
      };
    });
    setActiveNoteDay(null);
    setNoteInputText('');
  };

  const handleSimulateAllWon = () => {
    const newOverrides: Record<number, Partial<StakingDay>> = {};
    for (let i = 1; i <= activePlan.durationDays; i++) {
      newOverrides[i] = { status: 'WON' };
    }
    setDayOverridesMap(prev => ({
      ...prev,
      [activePlan.id]: newOverrides,
    }));
  };

  const handleRestartFromSafeBank = () => {
    const safeBank = progression.safeBankedCash;
    if (safeBank <= 0) return;
    const newStake = Math.max(1, Math.round(safeBank * 0.5 * 10) / 10);
    const updated: StakingPlan = {
      ...activePlan,
      startingStake: newStake,
      updatedAt: new Date().toISOString(),
    };
    setPlans(prev => prev.map(p => (p.id === activePlan.id ? updated : p)));
    setDayOverridesMap(prev => ({
      ...prev,
      [activePlan.id]: {},
    }));
    syncPlanToCloud(updated);
  };

  const handleResetCycle = () => {
    setDayOverridesMap(prev => ({
      ...prev,
      [activePlan.id]: {},
    }));
  };

  const completedDaysCount = progression.days.filter(d => d.status === 'WON').length;
  const progressPercent = Math.round((completedDaysCount / activePlan.durationDays) * 100);

  const matchingMatchesForOdds = useMemo(() => {
    return matches.filter(
      m =>
        m.status === 'UPCOMING' &&
        m.odds &&
        ((m.odds.home >= activePlan.targetOdds - 0.25 &&
          m.odds.home <= activePlan.targetOdds + 0.25) ||
          (m.odds.away >= activePlan.targetOdds - 0.25 &&
            m.odds.away <= activePlan.targetOdds + 0.25))
    );
  }, [matches, activePlan.targetOdds]);

  return (
    <div className="space-y-6 pb-12 animate-fadeIn font-sans">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#1E1C18] via-[#141310] to-[#0D0C0A] border border-[#332F26] p-5 sm:p-8 shadow-2xl">
        <div className="absolute top-0 right-0 -mt-8 -mr-8 w-64 h-64 rounded-full bg-[#F7B02E]/10 blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F7B02E]/10 border border-[#F7B02E]/30 text-[#F7B02E] text-xs font-semibold uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5" />
                Compounding Rollover Planner
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#10B981]/10 border border-[#10B981]/30 text-[#10B981] text-xs font-semibold">
                <Award className="w-3.5 h-3.5" />
                {progressPercent}% Complete
              </div>
            </div>

            {/* Plan Title & Edit */}
            <div className="flex items-center gap-3">
              {isEditingName ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={customPlanName}
                    onChange={e => setCustomPlanName(e.target.value)}
                    className="bg-[#1A1815] border border-[#F7B02E] rounded-xl px-3 py-1.5 text-white font-sport text-xl font-bold focus:outline-none"
                    autoFocus
                  />
                  <button
                    onClick={() => {
                      updateActivePlanField({ name: customPlanName || 'My Rollover Plan' });
                      setIsEditingName(false);
                    }}
                    className="p-2 rounded-xl bg-[#F7B02E] text-black font-semibold hover:bg-[#E5A025]"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h1 className="text-xl sm:text-3xl font-sport font-bold tracking-tight text-white truncate max-w-[280px] sm:max-w-none">
                    {activePlan.name}
                  </h1>
                  <button
                    onClick={() => setIsEditingName(true)}
                    title="Edit Plan Name"
                    className="p-1.5 rounded-lg bg-[#23201B] hover:bg-[#2C2822] text-[#918C82] hover:text-white transition-colors shrink-0"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <p className="text-xs text-[#A8A29E] max-w-2xl leading-relaxed">
              Grow a starting bankroll systematically across daily targets while securing protected profits into your Safe Bank so a single loss never wipes out your hard work.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={handleSimulateAllWon}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#23201B] hover:bg-[#2C2822] text-[#F7B02E] border border-[#3A352B] text-xs font-semibold transition-all shadow-md"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Simulate Win</span>
            </button>
            <button
              onClick={handleResetCycle}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#23201B] hover:bg-[#2C2822] text-[#D4D0C8] hover:text-white border border-[#3A352B] text-xs font-medium transition-all shadow-md"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#F7B02E]" />
              <span>Reset</span>
            </button>
            {progression.safeBankedCash > 0 && (
              <button
                onClick={handleRestartFromSafeBank}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#F7B02E] hover:bg-[#E5A025] text-black font-semibold text-xs transition-all shadow-lg shadow-[#F7B02E]/20"
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Restart (K{progression.safeBankedCash.toFixed(2)})</span>
              </button>
            )}
          </div>
        </div>

        {/* Visual Progress Bar */}
        <div className="mt-6 pt-6 border-t border-[#26221B] space-y-2">
          <div className="flex justify-between text-xs text-[#918C82] font-mono">
            <span>Day 1</span>
            <span className="text-[#F7B02E] font-bold">
              {completedDaysCount} of {activePlan.durationDays} Days Won
            </span>
            <span>Day {activePlan.durationDays}</span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-[#1A1815] border border-[#2B2822] overflow-hidden p-0.5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#F7B02E] to-[#10B981] transition-all duration-500 shadow-[0_0_12px_rgba(247,176,46,0.4)]"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Control Panel & Preset Strategy Pills */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Settings & Presets */}
        <div className="lg:col-span-2 rounded-[24px] bg-[#141310] border border-[#2B2822] p-5 sm:p-6 space-y-5 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#25221B] pb-4">
            <div className="flex items-center gap-2 text-white font-semibold text-sm">
              <Sliders className="w-4 h-4 text-[#F7B02E]" />
              Plan Settings & Strategy Presets
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {STAKING_PRESETS.map(preset => {
                const isActive = activePlan.name === preset.name;
                return (
                  <button
                    key={preset.id}
                    onClick={() => applyPreset(preset)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                      isActive
                        ? 'bg-[#F7B02E] text-black font-semibold shadow-md shadow-[#F7B02E]/20'
                        : 'bg-[#1E1C18] text-[#A8A29E] hover:text-white border border-[#2E2922]'
                    }`}
                  >
                    {preset.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Starting Stake */}
            <div className="space-y-1.5">
              <label className="text-xs text-[#918C82] font-medium flex items-center justify-between">
                <span>Starting Stake</span>
                <span className="text-[#F7B02E] font-mono text-[10px]">ZMW</span>
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#918C82] text-sm font-semibold">
                  K
                </span>
                <input
                  type="number"
                  step="0.5"
                  min="1"
                  max="100000"
                  value={activePlan.startingStake}
                  onChange={e =>
                    updateActivePlanField({
                      startingStake: Math.max(0.1, parseFloat(e.target.value) || 10),
                    })
                  }
                  className="w-full bg-[#1A1815] border border-[#2E2922] rounded-xl pl-8 pr-4 py-2.5 text-white font-mono text-sm focus:outline-none focus:border-[#F7B02E] transition-colors"
                />
              </div>
            </div>

            {/* Target Daily Odds */}
            <div className="space-y-1.5">
              <label className="text-xs text-[#918C82] font-medium flex items-center justify-between">
                <span>Target Daily Odds</span>
                <span className="text-[#F7B02E] font-mono text-[10px]">Decimal</span>
              </label>
              <input
                type="number"
                step="0.05"
                min="1.05"
                max="20"
                value={activePlan.targetOdds}
                onChange={e =>
                  updateActivePlanField({
                    targetOdds: Math.max(1.05, parseFloat(e.target.value) || 2.0),
                  })
                }
                className="w-full bg-[#1A1815] border border-[#2E2922] rounded-xl px-4 py-2.5 text-white font-mono text-sm focus:outline-none focus:border-[#F7B02E] transition-colors"
              />
            </div>

            {/* Duration Days */}
            <div className="space-y-1.5">
              <label className="text-xs text-[#918C82] font-medium flex items-center justify-between">
                <span>Duration (Days)</span>
                <span className="text-[#F7B02E] font-mono text-[10px]">3 - 30</span>
              </label>
              <select
                value={activePlan.durationDays}
                onChange={e =>
                  updateActivePlanField({
                    durationDays: parseInt(e.target.value, 10) || 10,
                  })
                }
                className="w-full bg-[#1A1815] border border-[#2E2922] rounded-xl px-4 py-2.5 text-white font-mono text-sm focus:outline-none focus:border-[#F7B02E] transition-colors"
              >
                {[3, 5, 7, 10, 14, 21, 30].map(d => (
                  <option key={d} value={d}>
                    {d} Days
                  </option>
                ))}
              </select>
            </div>

            {/* Profit Skim % */}
            <div className="space-y-1.5">
              <label className="text-xs text-[#918C82] font-medium flex items-center justify-between">
                <span>Profit Skim %</span>
                <span className="text-[#F7B02E] font-mono text-[10px]">
                  {activePlan.skimPercent}%
                </span>
              </label>
              <input
                type="range"
                min="0"
                max="80"
                step="5"
                value={activePlan.skimPercent}
                onChange={e =>
                  updateActivePlanField({
                    skimPercent: parseInt(e.target.value, 10) || 0,
                  })
                }
                className="w-full accent-[#F7B02E] cursor-pointer mt-2"
              />
            </div>
          </div>
        </div>

        {/* Quick Insights & Skim Start Day */}
        <div className="rounded-[24px] bg-[#141310] border border-[#2B2822] p-5 sm:p-6 space-y-4 shadow-lg flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-white font-semibold text-sm">
              <Shield className="w-4 h-4 text-[#F7B02E]" />
              Profit Skimming Policy
            </div>
            <p className="text-xs text-[#A8A29E] leading-relaxed">
              Skimming starts on <span className="text-white font-semibold">Day {activePlan.skimStartDay}</span>, banking <span className="text-[#F7B02E] font-semibold">{activePlan.skimPercent}%</span> of daily net profits into safe cash.
            </p>
            <div className="flex items-center gap-3 pt-1">
              <label className="text-xs text-[#918C82]">Skim Start Day:</label>
              <select
                value={activePlan.skimStartDay}
                onChange={e =>
                  updateActivePlanField({
                    skimStartDay: parseInt(e.target.value, 10) || 3,
                  })
                }
                className="bg-[#1A1815] border border-[#2E2922] rounded-lg px-3 py-1 text-xs text-white font-mono focus:outline-none focus:border-[#F7B02E]"
              >
                {Array.from({ length: activePlan.durationDays }, (_, i) => i + 1).map(d => (
                  <option key={d} value={d}>
                    Day {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-[#1C1A16] border border-[#2E2922] rounded-2xl p-4 space-y-1.5">
            <div className="text-[11px] text-[#918C82] uppercase tracking-wider font-semibold">
              Initial Stake Recovery
            </div>
            <div className="text-sm font-semibold text-white flex items-center justify-between">
              <span>Original K{activePlan.startingStake.toFixed(2)} Secured:</span>
              <span className="text-[#F7B02E] font-mono">
                {progression.initialRecoveryDay
                  ? `Day ${progression.initialRecoveryDay}`
                  : 'Pending Completion'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* KPI Summary Strip (3 Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* Card 1: Current Rollover Stake */}
        <div className="rounded-[24px] bg-gradient-to-br from-[#181613] to-[#11100D] border border-[#2C2820] p-5 shadow-lg relative overflow-hidden">
          <div className="absolute top-0 right-0 p-4 opacity-10">
            <Coins className="w-12 h-12 text-[#F7B02E]" />
          </div>
          <div className="space-y-1">
            <span className="text-xs text-[#918C82] font-medium uppercase tracking-wider">
              Current Rollover Stake
            </span>
            <div className="text-2xl sm:text-3xl font-sport font-bold text-white tracking-tight font-mono">
              K{progression.currentStake.toFixed(2)}
            </div>
            <p className="text-xs text-[#8C867C]">Next active bet amount to place</p>
          </div>
        </div>

        {/* Card 2: Safe Banked Cash */}
        <div className="rounded-[24px] bg-gradient-to-br from-[#181613] to-[#11100D] border border-[#2C2820] p-5 shadow-lg relative overflow-hidden">
          <div className="absolute top-0 right-0 p-4 opacity-10">
            <Lock className="w-12 h-12 text-[#10B981]" />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#918C82] font-medium uppercase tracking-wider">
                Safe Banked Cash
              </span>
              <span className="px-2 py-0.5 rounded-full bg-[#10B981]/10 text-[#10B981] text-[10px] font-semibold">
                Protected
              </span>
            </div>
            <div className="text-2xl sm:text-3xl font-sport font-bold text-[#10B981] tracking-tight font-mono">
              K{progression.safeBankedCash.toFixed(2)}
            </div>
            <p className="text-xs text-[#8C867C]">Locked profit skimmed & secured</p>
          </div>
        </div>

        {/* Card 3: Projected End Total */}
        <div className="rounded-[24px] bg-gradient-to-br from-[#181613] to-[#11100D] border border-[#2C2820] p-5 shadow-lg relative overflow-hidden">
          <div className="absolute top-0 right-0 p-4 opacity-10">
            <TrendingUp className="w-12 h-12 text-[#F7B02E]" />
          </div>
          <div className="space-y-1">
            <span className="text-xs text-[#918C82] font-medium uppercase tracking-wider">
              Projected End Total
            </span>
            <div className="text-2xl sm:text-3xl font-sport font-bold text-[#F7B02E] tracking-tight font-mono">
              K{progression.projectedEndTotal.toFixed(2)}
            </div>
            <p className="text-xs text-[#8C867C]">Rollover Balance + Safe Bank</p>
          </div>
        </div>
      </div>

      {/* Interactive Day-by-Day Ledger (Table / Cards View Mode Toggle) */}
      <div className="rounded-[28px] bg-[#141310] border border-[#2B2822] shadow-xl overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-[#25221B] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-sport font-bold text-white tracking-tight">
              Day-by-Day Staking Ledger
            </h2>
            <p className="text-xs text-[#918C82]">
              Mark each day as Won, Lost, or Skipped and record actual odds.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {/* View Mode Toggle */}
            <div className="flex items-center bg-[#1A1815] p-1 rounded-xl border border-[#2E2922]">
              <button
                onClick={() => setViewMode('cards')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  viewMode === 'cards'
                    ? 'bg-[#F7B02E] text-black font-semibold shadow'
                    : 'text-[#918C82] hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Cards</span>
              </button>
              <button
                onClick={() => setViewMode('table')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  viewMode === 'table'
                    ? 'bg-[#F7B02E] text-black font-semibold shadow'
                    : 'text-[#918C82] hover:text-white'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Table</span>
              </button>
            </div>
          </div>
        </div>

        {viewMode === 'table' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#1A1815] text-[#918C82] text-[11px] font-semibold uppercase tracking-wider border-b border-[#2B2822]">
                  <th className="py-3.5 px-4">Day</th>
                  <th className="py-3.5 px-4">Stake</th>
                  <th className="py-3.5 px-4">Odds (Target / Actual)</th>
                  <th className="py-3.5 px-4">Gross Return</th>
                  <th className="py-3.5 px-4">Profit Skimmed</th>
                  <th className="py-3.5 px-4">Safe Bank</th>
                  <th className="py-3.5 px-4">Status & Actions</th>
                  <th className="py-3.5 px-4 text-right">Match & Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#23201B] text-xs font-mono">
                {progression.days.map(day => {
                  const dayOverride = currentDayOverrides[day.dayNumber] || {};
                  const isWon = day.status === 'WON';
                  const isLost = day.status === 'LOST';
                  const isSkipped = day.status === 'SKIPPED';
                  const isPending = day.status === 'PENDING';
                  const hasNote = Boolean(dayOverride.note);

                  return (
                    <tr
                      key={day.dayNumber}
                      className={`transition-colors ${
                        isWon
                          ? 'bg-[#10B981]/5'
                          : isLost
                          ? 'bg-[#EF4444]/10'
                          : isSkipped
                          ? 'bg-white/5 opacity-70'
                          : 'hover:bg-[#1A1815]/60'
                      }`}
                    >
                      <td className="py-4 px-4 font-bold text-white flex items-center gap-2">
                        <span
                          className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-sport ${
                            isWon
                              ? 'bg-[#10B981] text-black'
                              : isLost
                              ? 'bg-[#EF4444] text-white'
                              : 'bg-[#26221B] text-[#F7B02E] border border-[#3D372E]'
                          }`}
                        >
                          D{day.dayNumber}
                        </span>
                        <span>Day {day.dayNumber}</span>
                      </td>

                      <td className="py-4 px-4 font-semibold text-white">
                        K{day.stake.toFixed(2)}
                      </td>

                      <td className="py-4 px-4">
                        <div className="flex items-center gap-2">
                          <span className="text-[#918C82]">{day.targetOdds.toFixed(2)}</span>
                          <span className="text-[#555]">-</span>
                          <input
                            type="number"
                            step="0.05"
                            placeholder="Actual"
                            value={day.actualOdds ?? ''}
                            onChange={e =>
                              handleActualOddsChange(
                                day.dayNumber,
                                e.target.value ? parseFloat(e.target.value) : null
                              )
                            }
                            className="w-20 bg-[#1E1C18] border border-[#332E26] rounded-lg px-2 py-1 text-white text-xs font-mono focus:outline-none focus:border-[#F7B02E]"
                          />
                        </div>
                      </td>

                      <td className="py-4 px-4 font-semibold text-white">
                        K{day.grossReturn.toFixed(2)}
                      </td>

                      <td className="py-4 px-4 text-[#10B981] font-semibold">
                        {day.profitSkimmed > 0 ? `+K${day.profitSkimmed.toFixed(2)}` : '-'}
                      </td>

                      <td className="py-4 px-4 text-[#F7B02E] font-semibold">
                        K{day.safeBank.toFixed(2)}
                      </td>

                      <td className="py-4 px-4">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleDayStatusChange(day.dayNumber, 'WON')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-sans font-medium transition-all ${
                              isWon
                                ? 'bg-[#10B981] text-black font-semibold shadow'
                                : 'bg-[#1E1C18] text-[#918C82] hover:text-white border border-[#2E2922]'
                            }`}
                          >
                            Won
                          </button>
                          <button
                            onClick={() => handleDayStatusChange(day.dayNumber, 'LOST')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-sans font-medium transition-all ${
                              isLost
                                ? 'bg-[#EF4444] text-white font-semibold shadow'
                                : 'bg-[#1E1C18] text-[#918C82] hover:text-white border border-[#2E2922]'
                            }`}
                          >
                            Lost
                          </button>
                          <button
                            onClick={() => handleDayStatusChange(day.dayNumber, 'SKIPPED')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-sans font-medium transition-all ${
                              isSkipped
                                ? 'bg-white/20 text-white font-semibold'
                                : 'bg-[#1E1C18] text-[#918C82] hover:text-white border border-[#2E2922]'
                            }`}
                          >
                            Skip
                          </button>
                          <button
                            onClick={() => handleDayStatusChange(day.dayNumber, 'PENDING')}
                            className={`px-2 py-1 rounded-lg text-[11px] font-sans font-medium transition-all ${
                              isPending
                                ? 'bg-[#F7B02E]/20 text-[#F7B02E] border border-[#F7B02E]/40'
                                : 'bg-[#1E1C18] text-[#918C82] hover:text-white border border-[#2E2922]'
                            }`}
                          >
                            Reset
                          </button>
                        </div>
                      </td>

                      <td className="py-4 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {activeNoteDay === day.dayNumber ? (
                            <div className="flex items-center gap-1 bg-[#1A1815] p-1 rounded-xl border border-[#F7B02E]">
                              <input
                                type="text"
                                placeholder="Note / Match..."
                                value={noteInputText}
                                onChange={e => setNoteInputText(e.target.value)}
                                className="bg-transparent text-white text-xs px-2 py-1 focus:outline-none w-28"
                                autoFocus
                              />
                              <button
                                onClick={() => handleSaveNote(day.dayNumber)}
                                className="px-2 py-1 bg-[#F7B02E] text-black text-xs font-semibold rounded-lg"
                              >
                                Save
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                setActiveNoteDay(day.dayNumber);
                                setNoteInputText(dayOverride.note || '');
                              }}
                              title="Add Note"
                              className={`p-1.5 rounded-lg border text-xs transition-colors flex items-center gap-1 ${
                                hasNote
                                  ? 'bg-[#F7B02E]/10 text-[#F7B02E] border-[#F7B02E]/40'
                                  : 'bg-[#1E1C18] text-[#918C82] border-[#2E2922] hover:text-white'
                              }`}
                            >
                              <FileText className="w-3.5 h-3.5" />
                              {hasNote && <span className="text-[10px] truncate max-w-[60px]">{dayOverride.note}</span>}
                            </button>
                          )}

                          {matchingMatchesForOdds.length > 0 ? (
                            <button
                              onClick={() => {
                                if (onFindPicksNearOdds) {
                                  onFindPicksNearOdds(day.targetOdds);
                                } else if (onOpenMatchesTab) {
                                  onOpenMatchesTab();
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#23201B] hover:bg-[#2C2822] text-[#F7B02E] border border-[#3A352B] text-xs font-sans font-medium transition-all"
                            >
                              <Search className="w-3 h-3" />
                              <span>Match</span>
                            </button>
                          ) : (
                            <button
                              onClick={onOpenMatchesTab}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#1A1815] hover:bg-[#23201B] text-[#918C82] hover:text-white border border-[#2B2822] text-xs font-sans transition-all"
                            >
                              <span>Archive</span>
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* Mobile Card View (Optimized touch stack cards) */
          <div className="p-4 sm:p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {progression.days.map(day => {
              const dayOverride = currentDayOverrides[day.dayNumber] || {};
              const isWon = day.status === 'WON';
              const isLost = day.status === 'LOST';
              const isSkipped = day.status === 'SKIPPED';
              const isPending = day.status === 'PENDING';
              const hasNote = Boolean(dayOverride.note);

              return (
                <div
                  key={day.dayNumber}
                  className={`rounded-2xl border p-4 space-y-3 transition-all ${
                    isWon
                      ? 'bg-[#10B981]/5 border-[#10B981]/30'
                      : isLost
                      ? 'bg-[#EF4444]/10 border-[#EF4444]/40'
                      : isSkipped
                      ? 'bg-white/5 border-white/10 opacity-70'
                      : 'bg-[#1A1815] border-[#2B2822]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-sport font-bold ${
                          isWon
                            ? 'bg-[#10B981] text-black'
                            : isLost
                            ? 'bg-[#EF4444] text-white'
                            : 'bg-[#26221B] text-[#F7B02E] border border-[#3D372E]'
                        }`}
                      >
                        D{day.dayNumber}
                      </span>
                      <span className="text-white font-bold font-sport text-sm">
                        Day {day.dayNumber}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-xs">
                      <span className="text-[#918C82]">Odds:</span>
                      <input
                        type="number"
                        step="0.05"
                        placeholder={day.targetOdds.toFixed(2)}
                        value={day.actualOdds ?? ''}
                        onChange={e =>
                          handleActualOddsChange(
                            day.dayNumber,
                            e.target.value ? parseFloat(e.target.value) : null
                          )
                        }
                        className="w-16 bg-[#12110F] border border-[#332E26] rounded-lg px-2 py-0.5 text-white text-xs font-mono text-center focus:outline-none focus:border-[#F7B02E]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs font-mono pt-1">
                    <div className="bg-[#12110F] rounded-xl p-2.5 border border-[#26221B] space-y-0.5">
                      <div className="text-[10px] text-[#918C82] uppercase">Stake</div>
                      <div className="text-white font-bold">K{day.stake.toFixed(2)}</div>
                    </div>
                    <div className="bg-[#12110F] rounded-xl p-2.5 border border-[#26221B] space-y-0.5">
                      <div className="text-[10px] text-[#918C82] uppercase">Gross Return</div>
                      <div className="text-[#F7B02E] font-bold">K{day.grossReturn.toFixed(2)}</div>
                    </div>
                  </div>

                  {/* Profit Skim & Safe Bank */}
                  <div className="flex items-center justify-between text-xs font-mono px-1 text-[#918C82]">
                    <span>Skim: <strong className="text-[#10B981]">{day.profitSkimmed > 0 ? `+K${day.profitSkimmed.toFixed(2)}` : 'None'}</strong></span>
                    <span>Safe Bank: <strong className="text-[#F7B02E]">K{day.safeBank.toFixed(2)}</strong></span>
                  </div>

                  {/* Note display if any */}
                  {hasNote && (
                    <div className="text-xs text-[#D4D0C8] bg-[#12110F] border border-[#2B2822] rounded-xl p-2 italic flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-[#F7B02E] shrink-0" />
                      <span className="truncate">{dayOverride.note}</span>
                    </div>
                  )}

                  {/* Status & Action Buttons */}
                  <div className="pt-2 border-t border-[#26221B] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleDayStatusChange(day.dayNumber, 'WON')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-sans font-medium transition-all ${
                          isWon
                            ? 'bg-[#10B981] text-black font-semibold shadow'
                            : 'bg-[#1E1C18] text-[#918C82] hover:text-white border border-[#2E2922]'
                        }`}
                      >
                        Won
                      </button>
                      <button
                        onClick={() => handleDayStatusChange(day.dayNumber, 'LOST')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-sans font-medium transition-all ${
                          isLost
                            ? 'bg-[#EF4444] text-white font-semibold shadow'
                            : 'bg-[#1E1C18] text-[#918C82] hover:text-white border border-[#2E2922]'
                        }`}
                      >
                        Lost
                      </button>
                      <button
                        onClick={() => handleDayStatusChange(day.dayNumber, 'SKIPPED')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-sans font-medium transition-all ${
                          isSkipped
                            ? 'bg-white/20 text-white font-semibold'
                            : 'bg-[#1E1C18] text-[#918C82] hover:text-white border border-[#2E2922]'
                        }`}
                      >
                        Skip
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => {
                          setActiveNoteDay(day.dayNumber);
                          setNoteInputText(dayOverride.note || '');
                        }}
                        title="Add Note"
                        className="p-1.5 rounded-lg bg-[#1E1C18] text-[#918C82] hover:text-white border border-[#2E2922] text-xs"
                      >
                        <FileText className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={() => {
                          if (onFindPicksNearOdds) {
                            onFindPicksNearOdds(day.targetOdds);
                          } else if (onOpenMatchesTab) {
                            onOpenMatchesTab();
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-[#23201B] hover:bg-[#2C2822] text-[#F7B02E] border border-[#3A352B] text-xs font-sans font-medium transition-all inline-flex items-center gap-1"
                      >
                        <Search className="w-3 h-3" />
                        <span>Match</span>
                      </button>
                    </div>
                  </div>

                  {activeNoteDay === day.dayNumber && (
                    <div className="pt-2 flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Add note or match ID..."
                        value={noteInputText}
                        onChange={e => setNoteInputText(e.target.value)}
                        className="w-full bg-[#12110F] border border-[#F7B02E] rounded-xl px-3 py-1.5 text-white text-xs focus:outline-none"
                        autoFocus
                      />
                      <button
                        onClick={() => handleSaveNote(day.dayNumber)}
                        className="px-3 py-1.5 bg-[#F7B02E] text-black text-xs font-semibold rounded-xl shrink-0"
                      >
                        Save
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Responsible Framing & Variance Note */}
      <div className="rounded-[24px] bg-[#141310] border border-[#2B2822] p-6 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#F7B02E] uppercase tracking-wider">
          <HelpCircle className="w-4 h-4" />
          Responsible Staking & Compounding Disclaimer
        </div>
        <p className="text-xs text-[#918C82] leading-relaxed">
          Compounding rollovers carry inherent variance and risk. While profit-skimming safeguards portions of your winnings into a safe bank, multi-day streaks can still bust on a single upset. Always wager strictly discretionary funds that you can afford to lose.
        </p>
      </div>
    </div>
  );
};

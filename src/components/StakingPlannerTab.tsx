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
  Plus,
  Trash2,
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
    let unsubscribe: (() => void) | undefined;

    void Promise.all([import('../services/firebase'), import('firebase/auth')])
      .then(([fbMod, authMod]) => {
        if (cancelled) return;
        unsubscribe = authMod.onAuthStateChanged(fbMod.auth, async user => {
          if (!user || cancelled) return;
          const remote = await fbMod.fetchUserStakingPlans();
          if (cancelled) return;

          setPlans(prev => {
            const map = new Map<string, StakingPlan>();
            remote.forEach(p => map.set(p.id, p));
            prev.forEach(p => {
              if (!map.has(p.id)) {
                map.set(p.id, p);
                void fbMod.saveStakingPlanToFirestore(p);
              }
            });
            const merged = Array.from(map.values());
            return merged.length > 0 ? merged : prev;
          });
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (unsubscribe) unsubscribe();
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

  const handleCreatePlan = () => {
    const defaultPreset = STAKING_PRESETS[1];
    const nowIso = new Date().toISOString();
    const newPlan: StakingPlan = {
      id: `plan_${Date.now()}`,
      name: `Plan ${plans.length + 1}`,
      startingStake: defaultPreset.startingStake,
      targetOdds: defaultPreset.targetOdds,
      durationDays: defaultPreset.durationDays,
      skimPercent: defaultPreset.skimPercent,
      skimStartDay: defaultPreset.skimStartDay,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    setPlans(prev => [...prev, newPlan]);
    setActivePlanId(newPlan.id);
    syncPlanToCloud(newPlan);
  };

  const handleDeletePlan = (planId: string) => {
    if (plans.length <= 1) return;
    const remaining = plans.filter(p => p.id !== planId);
    setPlans(remaining);
    if (activePlanId === planId && remaining[0]) {
      setActivePlanId(remaining[0].id);
    }
    setDayOverridesMap(prev => {
      const next = { ...prev };
      delete next[planId];
      return next;
    });
    void import('../services/firebase')
      .then(fb => {
        if (fb.auth.currentUser) {
          void fb.deleteStakingPlanFromFirestore(planId);
        }
      })
      .catch(() => {});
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
      <div className="relative overflow-hidden rounded-[28px] bg-white border border-[#EAECEF] p-5 sm:p-8 shadow-[0_6px_24px_rgba(17,18,20,0.04)]">
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#D6FA3B] text-[#111214] text-xs font-extrabold uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5" />
                Compounding Rollover Planner
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold">
                <Award className="w-3.5 h-3.5" />
                {progressPercent}% Complete
              </div>
            </div>

            {/* Saved Plans Switcher Bar */}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {plans.map(plan => {
                const isCurrent = plan.id === activePlan.id;
                return (
                  <div
                    key={plan.id}
                    className={`inline-flex items-center rounded-full border text-xs font-bold transition-all ${
                      isCurrent
                        ? 'bg-[#111214] text-white border-[#111214]'
                        : 'bg-[#F4F5F7] text-[#4B5563] border-[#EAECEF] hover:border-[#111214]/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActivePlanId(plan.id);
                        setIsEditingName(false);
                      }}
                      className="px-3 py-1 cursor-pointer truncate max-w-[150px]"
                    >
                      {plan.name}
                    </button>
                    {plans.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeletePlan(plan.id)}
                        title={`Delete ${plan.name}`}
                        aria-label={`Delete ${plan.name}`}
                        className={`pr-2 pl-0.5 py-1 cursor-pointer transition-colors ${
                          isCurrent
                            ? 'text-white/60 hover:text-rose-300'
                            : 'text-[#9CA3AF] hover:text-rose-500'
                        }`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={handleCreatePlan}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#F4F5F7] hover:bg-[#D6FA3B] text-[#111214] border border-dashed border-[#D0D5DD] text-xs font-bold transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Plan</span>
              </button>
            </div>

            {/* Plan Title & Edit */}
            <div className="flex items-center gap-3">
              {isEditingName ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={customPlanName}
                    onChange={e => setCustomPlanName(e.target.value)}
                    className="bg-[#F4F5F7] border border-[#111214] rounded-xl px-3 py-1.5 text-[#111214] font-sport text-xl font-bold focus:outline-none"
                    autoFocus
                  />
                  <button
                    onClick={() => {
                      updateActivePlanField({ name: customPlanName || 'My Rollover Plan' });
                      setIsEditingName(false);
                    }}
                    className="p-2 rounded-xl bg-[#D6FA3B] text-[#111214] font-semibold hover:bg-[#C8EE2B] cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h1 className="text-xl sm:text-3xl font-sport font-extrabold tracking-tight text-[#111214] truncate max-w-[280px] sm:max-w-none">
                    {activePlan.name}
                  </h1>
                  <button
                    onClick={() => setIsEditingName(true)}
                    title="Edit Plan Name"
                    className="p-1.5 rounded-lg bg-[#F4F5F7] hover:bg-[#EAECEF] text-[#7A7F87] hover:text-[#111214] transition-colors shrink-0 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <p className="text-xs text-[#7A7F87] max-w-2xl leading-relaxed">
              Grow a starting bankroll systematically across daily targets while securing protected profits into your Safe Bank so a single loss never wipes out your hard work.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={handleSimulateAllWon}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#111214] hover:bg-[#232529] text-[#D6FA3B] text-xs font-extrabold transition-all cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Simulate Win</span>
            </button>
            <button
              onClick={handleResetCycle}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-[#EAECEF] text-[#111214] border border-[#EAECEF] text-xs font-bold transition-all cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#7A7F87]" />
              <span>Reset</span>
            </button>
            {progression.safeBankedCash > 0 && (
              <button
                onClick={handleRestartFromSafeBank}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-extrabold text-xs transition-all cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Restart (K{progression.safeBankedCash.toFixed(2)})</span>
              </button>
            )}
          </div>
        </div>

        {/* Visual Progress Bar */}
        <div className="mt-6 pt-5 border-t border-[#F0F1F4] space-y-2">
          <div className="flex justify-between text-xs text-[#7A7F87] font-mono tabular-nums">
            <span>Day 1</span>
            <span className="text-[#111214] font-bold">
              {completedDaysCount} of {activePlan.durationDays} Days Won
            </span>
            <span>Day {activePlan.durationDays}</span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-[#ECEEF2] overflow-hidden p-0.5">
            <div
              className="h-full rounded-full bg-[#111214] transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Control Panel & Preset Strategy Pills */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Settings & Presets */}
        <div className="lg:col-span-2 rounded-[24px] bg-white border border-[#EAECEF] p-5 sm:p-6 space-y-5 shadow-[0_4px_16px_rgba(17,18,20,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0F1F4] pb-4">
            <div className="flex items-center gap-2 text-[#111214] font-bold text-sm">
              <Sliders className="w-4 h-4 text-[#111214]" />
              Plan Settings & Strategy Presets
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {STAKING_PRESETS.map(preset => {
                const isActive = activePlan.name === preset.name;
                return (
                  <button
                    key={preset.id}
                    onClick={() => applyPreset(preset)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                      isActive
                        ? 'bg-[#111214] text-[#D6FA3B]'
                        : 'bg-[#F4F5F7] text-[#7A7F87] hover:text-[#111214] border border-[#EAECEF]'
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
              <label className="text-xs text-[#7A7F87] font-semibold flex items-center justify-between">
                <span>Starting Stake</span>
                <span className="text-[#111214] font-mono text-[10px] font-bold">ZMW</span>
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#7A7F87] text-sm font-bold">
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
                  className="w-full bg-[#F4F5F7] border border-[#EAECEF] rounded-xl pl-8 pr-4 py-2.5 text-[#111214] font-mono text-sm font-bold focus:outline-none focus:border-[#111214] transition-colors"
                />
              </div>
            </div>

            {/* Target Daily Odds */}
            <div className="space-y-1.5">
              <label className="text-xs text-[#7A7F87] font-semibold flex items-center justify-between">
                <span>Target Daily Odds</span>
                <span className="text-[#111214] font-mono text-[10px] font-bold">Decimal</span>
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
                className="w-full bg-[#F4F5F7] border border-[#EAECEF] rounded-xl px-4 py-2.5 text-[#111214] font-mono text-sm font-bold focus:outline-none focus:border-[#111214] transition-colors"
              />
            </div>

            {/* Duration Days */}
            <div className="space-y-1.5">
              <label className="text-xs text-[#7A7F87] font-semibold flex items-center justify-between">
                <span>Duration (Days)</span>
                <span className="text-[#111214] font-mono text-[10px] font-bold">3 - 30</span>
              </label>
              <select
                value={activePlan.durationDays}
                onChange={e =>
                  updateActivePlanField({
                    durationDays: parseInt(e.target.value, 10) || 10,
                  })
                }
                className="w-full bg-[#F4F5F7] border border-[#EAECEF] rounded-xl px-4 py-2.5 text-[#111214] font-mono text-sm font-bold focus:outline-none focus:border-[#111214] transition-colors"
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
              <label className="text-xs text-[#7A7F87] font-semibold flex items-center justify-between">
                <span>Profit Skim %</span>
                <span className="text-[#111214] font-mono text-[10px] font-bold">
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
                className="w-full accent-[#111214] cursor-pointer mt-2"
              />
            </div>
          </div>
        </div>

        {/* Quick Insights & Skim Start Day */}
        <div className="rounded-[24px] bg-white border border-[#EAECEF] p-5 sm:p-6 space-y-4 shadow-[0_4px_16px_rgba(17,18,20,0.03)] flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[#111214] font-bold text-sm">
              <Shield className="w-4 h-4 text-[#111214]" />
              Profit Skimming Policy
            </div>
            <p className="text-xs text-[#7A7F87] leading-relaxed">
              Skimming starts on <span className="text-[#111214] font-bold">Day {activePlan.skimStartDay}</span>, banking <span className="text-emerald-600 font-bold">{activePlan.skimPercent}%</span> of daily net profits into safe cash.
            </p>
            <div className="flex items-center gap-3 pt-1">
              <label className="text-xs text-[#7A7F87] font-medium">Skim Start Day:</label>
              <select
                value={activePlan.skimStartDay}
                onChange={e =>
                  updateActivePlanField({
                    skimStartDay: parseInt(e.target.value, 10) || 3,
                  })
                }
                className="bg-[#F4F5F7] border border-[#EAECEF] rounded-lg px-3 py-1.5 text-xs text-[#111214] font-mono font-bold focus:outline-none focus:border-[#111214]"
              >
                {Array.from({ length: activePlan.durationDays }, (_, i) => i + 1).map(d => (
                  <option key={d} value={d}>
                    Day {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-[#F4F5F7] border border-[#EAECEF] rounded-2xl p-4 space-y-1.5">
            <div className="text-[11px] text-[#7A7F87] uppercase tracking-wider font-bold">
              Initial Stake Recovery
            </div>
            <div className="text-sm font-bold text-[#111214] flex items-center justify-between">
              <span>Original K{activePlan.startingStake.toFixed(2)} Secured:</span>
              <span className="text-emerald-600 font-mono">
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
        <div className="rounded-[24px] bg-white border border-[#EAECEF] p-5 shadow-[0_4px_16px_rgba(17,18,20,0.03)] relative overflow-hidden">
          <div className="absolute top-0 right-0 p-4 opacity-10">
            <Coins className="w-12 h-12 text-[#111214]" />
          </div>
          <div className="space-y-1">
            <span className="text-xs text-[#7A7F87] font-bold uppercase tracking-wider">
              Current Rollover Stake
            </span>
            <div className="text-2xl sm:text-3xl font-sport font-extrabold text-[#111214] tracking-tight font-mono tabular-nums">
              K{progression.currentStake.toFixed(2)}
            </div>
            <p className="text-xs text-[#7A7F87]">Next active bet amount to place</p>
          </div>
        </div>

        {/* Card 2: Safe Banked Cash */}
        <div className="rounded-[24px] bg-white border border-[#EAECEF] p-5 shadow-[0_4px_16px_rgba(17,18,20,0.03)] relative overflow-hidden">
          <div className="absolute top-0 right-0 p-4 opacity-15">
            <Lock className="w-12 h-12 text-emerald-500" />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#7A7F87] font-bold uppercase tracking-wider">
                Safe Banked Cash
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-[#22C55E] text-white text-[10px] font-bold">
                Protected
              </span>
            </div>
            <div className="text-2xl sm:text-3xl font-sport font-extrabold text-emerald-600 tracking-tight font-mono tabular-nums">
              K{progression.safeBankedCash.toFixed(2)}
            </div>
            <p className="text-xs text-[#7A7F87]">Locked profit skimmed &amp; secured</p>
          </div>
        </div>

        {/* Card 3: Projected End Total */}
        <div className="rounded-[24px] bg-white border border-[#EAECEF] p-5 shadow-[0_4px_16px_rgba(17,18,20,0.03)] relative overflow-hidden">
          <div className="absolute top-0 right-0 p-4 opacity-15">
            <TrendingUp className="w-12 h-12 text-[#111214]" />
          </div>
          <div className="space-y-1">
            <span className="text-xs text-[#7A7F87] font-bold uppercase tracking-wider">
              Projected End Total
            </span>
            <div className="text-2xl sm:text-3xl font-sport font-extrabold text-[#111214] tracking-tight font-mono tabular-nums">
              K{progression.projectedEndTotal.toFixed(2)}
            </div>
            <p className="text-xs text-[#7A7F87]">Rollover Balance + Safe Bank</p>
          </div>
        </div>
      </div>

      {/* Interactive Day-by-Day Ledger (Table / Cards View Mode Toggle) */}
      <div className="rounded-[28px] bg-white border border-[#EAECEF] shadow-[0_6px_24px_rgba(17,18,20,0.04)] overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-[#F0F1F4] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-sport font-extrabold text-[#111214] tracking-tight">
              Day-by-Day Staking Ledger
            </h2>
            <p className="text-xs text-[#7A7F87]">
              Mark each day as Won, Lost, or Skipped and record actual odds.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {/* View Mode Toggle */}
            <div className="flex items-center bg-[#ECEEF2] p-1 rounded-xl">
              <button
                onClick={() => setViewMode('cards')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  viewMode === 'cards'
                    ? 'bg-white text-[#111214] shadow-xs'
                    : 'text-[#7A7F87] hover:text-[#111214]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Cards</span>
              </button>
              <button
                onClick={() => setViewMode('table')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-white text-[#111214] shadow-xs'
                    : 'text-[#7A7F87] hover:text-[#111214]'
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
                <tr className="bg-[#F8F9FB] text-[#7A7F87] text-[11px] font-bold uppercase tracking-wider border-b border-[#EAECEF]">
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
              <tbody className="divide-y divide-[#F0F1F4] text-xs font-mono">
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
                          ? 'bg-emerald-50/60'
                          : isLost
                          ? 'bg-rose-50/70'
                          : isSkipped
                          ? 'bg-[#F8F9FB] opacity-70'
                          : 'hover:bg-[#F8F9FB]'
                      }`}
                    >
                      <td className="py-4 px-4 font-bold text-[#111214] flex items-center gap-2">
                        <span
                          className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-sport ${
                            isWon
                              ? 'bg-[#22C55E] text-white'
                              : isLost
                              ? 'bg-[#EF4444] text-white'
                              : 'bg-[#F4F5F7] text-[#111214] border border-[#EAECEF]'
                          }`}
                        >
                          D{day.dayNumber}
                        </span>
                        <span>Day {day.dayNumber}</span>
                      </td>

                      <td className="py-4 px-4 font-bold text-[#111214]">
                        K{day.stake.toFixed(2)}
                      </td>

                      <td className="py-4 px-4">
                        <div className="flex items-center gap-2">
                          <span className="text-[#7A7F87]">{day.targetOdds.toFixed(2)}</span>
                          <span className="text-[#CBD5E1]">-</span>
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
                            className="w-20 bg-[#F4F5F7] border border-[#EAECEF] rounded-lg px-2 py-1 text-[#111214] text-xs font-mono font-bold focus:outline-none focus:border-[#111214]"
                          />
                        </div>
                      </td>

                      <td className="py-4 px-4 font-bold text-[#111214]">
                        K{day.grossReturn.toFixed(2)}
                      </td>

                      <td className="py-4 px-4 text-emerald-600 font-bold">
                        {day.profitSkimmed > 0 ? `+K${day.profitSkimmed.toFixed(2)}` : '-'}
                      </td>

                      <td className="py-4 px-4 text-[#111214] font-bold">
                        K{day.safeBank.toFixed(2)}
                      </td>

                      <td className="py-4 px-4">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleDayStatusChange(day.dayNumber, 'WON')}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-sans font-bold transition-all cursor-pointer ${
                              isWon
                                ? 'bg-[#22C55E] text-white'
                                : 'bg-[#F4F5F7] text-[#7A7F87] hover:text-[#111214] border border-[#EAECEF]'
                            }`}
                          >
                            Won
                          </button>
                          <button
                            onClick={() => handleDayStatusChange(day.dayNumber, 'LOST')}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-sans font-bold transition-all cursor-pointer ${
                              isLost
                                ? 'bg-[#EF4444] text-white'
                                : 'bg-[#F4F5F7] text-[#7A7F87] hover:text-[#111214] border border-[#EAECEF]'
                            }`}
                          >
                            Lost
                          </button>
                          <button
                            onClick={() => handleDayStatusChange(day.dayNumber, 'SKIPPED')}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-sans font-bold transition-all cursor-pointer ${
                              isSkipped
                                ? 'bg-[#111214] text-white'
                                : 'bg-[#F4F5F7] text-[#7A7F87] hover:text-[#111214] border border-[#EAECEF]'
                            }`}
                          >
                            Skip
                          </button>
                          <button
                            onClick={() => handleDayStatusChange(day.dayNumber, 'PENDING')}
                            className={`px-2 py-1 rounded-full text-[11px] font-sans font-bold transition-all cursor-pointer ${
                              isPending
                                ? 'bg-[#D6FA3B] text-[#111214]'
                                : 'bg-[#F4F5F7] text-[#7A7F87] hover:text-[#111214] border border-[#EAECEF]'
                            }`}
                          >
                            Reset
                          </button>
                        </div>
                      </td>

                      <td className="py-4 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {activeNoteDay === day.dayNumber ? (
                            <div className="flex items-center gap-1 bg-[#F4F5F7] p-1 rounded-xl border border-[#111214]">
                              <input
                                type="text"
                                placeholder="Note / Match..."
                                value={noteInputText}
                                onChange={e => setNoteInputText(e.target.value)}
                                className="bg-transparent text-[#111214] text-xs px-2 py-1 focus:outline-none w-28"
                                autoFocus
                              />
                              <button
                                onClick={() => handleSaveNote(day.dayNumber)}
                                className="px-2 py-1 bg-[#D6FA3B] text-[#111214] text-xs font-bold rounded-lg cursor-pointer"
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
                              className={`p-1.5 rounded-lg border text-xs transition-colors flex items-center gap-1 cursor-pointer ${
                                hasNote
                                  ? 'bg-[#D6FA3B]/35 text-[#111214] border-[#111214]/30 font-bold'
                                  : 'bg-[#F4F5F7] text-[#7A7F87] border-[#EAECEF] hover:text-[#111214]'
                              }`}
                            >
                              <FileText className="w-3.5 h-3.5" />
                              {hasNote && <span className="text-[10px] truncate max-w-[60px]">{dayOverride.note}</span>}
                            </button>
                          )}

                          {onFindPicksNearOdds || matchingMatchesForOdds.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (onFindPicksNearOdds) {
                                  onFindPicksNearOdds(day.targetOdds);
                                } else if (onOpenMatchesTab) {
                                  onOpenMatchesTab();
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] text-xs font-sans font-bold transition-all cursor-pointer"
                            >
                              <Search className="w-3 h-3" />
                              <span>Match</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={onOpenMatchesTab}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-[#EAECEF] text-[#7A7F87] hover:text-[#111214] border border-[#EAECEF] text-xs font-sans font-semibold transition-all cursor-pointer"
                            >
                              <span>Matches</span>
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
              const hasNote = Boolean(dayOverride.note);

              return (
                <div
                  key={day.dayNumber}
                  className={`rounded-2xl border p-4 space-y-3 transition-all ${
                    isWon
                      ? 'bg-emerald-50/70 border-emerald-200'
                      : isLost
                      ? 'bg-rose-50/70 border-rose-200'
                      : isSkipped
                      ? 'bg-[#F8F9FB] border-[#EAECEF] opacity-70'
                      : 'bg-white border-[#EAECEF]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-sport font-bold ${
                          isWon
                            ? 'bg-[#22C55E] text-white'
                            : isLost
                            ? 'bg-[#EF4444] text-white'
                            : 'bg-[#F4F5F7] text-[#111214] border border-[#EAECEF]'
                        }`}
                      >
                        D{day.dayNumber}
                      </span>
                      <span className="text-[#111214] font-extrabold font-sport text-sm">
                        Day {day.dayNumber}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-xs">
                      <span className="text-[#7A7F87]">Odds:</span>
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
                        className="w-16 bg-[#F4F5F7] border border-[#EAECEF] rounded-lg px-2 py-0.5 text-[#111214] text-xs font-mono font-bold text-center focus:outline-none focus:border-[#111214]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs font-mono pt-1">
                    <div className="bg-[#F4F5F7] rounded-xl p-2.5 border border-[#EAECEF] space-y-0.5">
                      <div className="text-[10px] text-[#7A7F87] uppercase font-bold">Stake</div>
                      <div className="text-[#111214] font-extrabold">K{day.stake.toFixed(2)}</div>
                    </div>
                    <div className="bg-[#F4F5F7] rounded-xl p-2.5 border border-[#EAECEF] space-y-0.5">
                      <div className="text-[10px] text-[#7A7F87] uppercase font-bold">Gross Return</div>
                      <div className="text-emerald-600 font-extrabold">K{day.grossReturn.toFixed(2)}</div>
                    </div>
                  </div>

                  {/* Profit Skim & Safe Bank */}
                  <div className="flex items-center justify-between text-xs font-mono px-1 text-[#7A7F87]">
                    <span>Skim: <strong className="text-emerald-600">{day.profitSkimmed > 0 ? `+K${day.profitSkimmed.toFixed(2)}` : 'None'}</strong></span>
                    <span>Safe Bank: <strong className="text-[#111214]">K{day.safeBank.toFixed(2)}</strong></span>
                  </div>

                  {/* Note display if any */}
                  {hasNote && (
                    <div className="text-xs text-[#111214] bg-[#F4F5F7] border border-[#EAECEF] rounded-xl p-2 italic flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-[#111214] shrink-0" />
                      <span className="truncate">{dayOverride.note}</span>
                    </div>
                  )}

                  {/* Status & Action Buttons */}
                  <div className="pt-2 border-t border-[#F0F1F4] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleDayStatusChange(day.dayNumber, 'WON')}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-sans font-bold transition-all cursor-pointer ${
                          isWon
                            ? 'bg-[#22C55E] text-white'
                            : 'bg-[#F4F5F7] text-[#7A7F87] hover:text-[#111214] border border-[#EAECEF]'
                        }`}
                      >
                        Won
                      </button>
                      <button
                        onClick={() => handleDayStatusChange(day.dayNumber, 'LOST')}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-sans font-bold transition-all cursor-pointer ${
                          isLost
                            ? 'bg-[#EF4444] text-white'
                            : 'bg-[#F4F5F7] text-[#7A7F87] hover:text-[#111214] border border-[#EAECEF]'
                        }`}
                      >
                        Lost
                      </button>
                      <button
                        onClick={() => handleDayStatusChange(day.dayNumber, 'SKIPPED')}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-sans font-bold transition-all cursor-pointer ${
                          isSkipped
                            ? 'bg-[#111214] text-white'
                            : 'bg-[#F4F5F7] text-[#7A7F87] hover:text-[#111214] border border-[#EAECEF]'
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
                        className="p-1.5 rounded-lg bg-[#F4F5F7] text-[#7A7F87] hover:text-[#111214] border border-[#EAECEF] text-xs cursor-pointer"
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
                        className="px-2.5 py-1.5 rounded-full bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] text-xs font-sans font-bold transition-all inline-flex items-center gap-1 cursor-pointer"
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
                        className="w-full bg-[#F4F5F7] border border-[#111214] rounded-xl px-3 py-1.5 text-[#111214] text-xs focus:outline-none"
                        autoFocus
                      />
                      <button
                        onClick={() => handleSaveNote(day.dayNumber)}
                        className="px-3 py-1.5 bg-[#D6FA3B] text-[#111214] text-xs font-bold rounded-xl shrink-0 cursor-pointer"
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
      <div className="rounded-[24px] bg-white border border-[#EAECEF] p-6 space-y-2 shadow-[0_4px_16px_rgba(17,18,20,0.03)]">
        <div className="flex items-center gap-2 text-xs font-extrabold text-[#111214] uppercase tracking-wider">
          <HelpCircle className="w-4 h-4 text-[#7A7F87]" />
          Responsible Staking &amp; Compounding Disclaimer
        </div>
        <p className="text-xs text-[#7A7F87] leading-relaxed">
          Compounding rollovers carry inherent variance and risk. While profit-skimming safeguards portions of your winnings into a safe bank, multi-day streaks can still bust on a single upset. Always wager strictly discretionary funds that you can afford to lose.
        </p>
      </div>
    </div>
  );
};

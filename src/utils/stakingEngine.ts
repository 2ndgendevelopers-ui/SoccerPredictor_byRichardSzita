import type { StakingPlan, StakingDay } from '../types/predictor';

export interface StakingPreset {
  id: string;
  name: string;
  description: string;
  startingStake: number;
  targetOdds: number;
  durationDays: number;
  skimPercent: number;
  skimStartDay: number;
}

export const STAKING_PRESETS: StakingPreset[] = [
  {
    id: 'safe-grind',
    name: 'Safe Grind',
    description: 'Conservative 1.30 odds over 14 days with 20% skim starting Day 4.',
    startingStake: 10,
    targetOdds: 1.30,
    durationDays: 14,
    skimPercent: 20,
    skimStartDay: 4,
  },
  {
    id: 'odds-double',
    name: '2.00 Odds Double',
    description: 'Classic 2.00 odds double over 10 days with 25% skim starting Day 3.',
    startingStake: 10,
    targetOdds: 2.00,
    durationDays: 10,
    skimPercent: 25,
    skimStartDay: 3,
  },
  {
    id: 'all-in-rollover',
    name: 'All-In Rollover',
    description: 'Aggressive 7-day 2.00 rollover with 0% skim for maximum compounding.',
    startingStake: 10,
    targetOdds: 2.00,
    durationDays: 7,
    skimPercent: 0,
    skimStartDay: 1,
  },
];

export function calculateStakingProgression(
  plan: StakingPlan,
  dayOverrides?: Record<number, Partial<StakingDay>>
): {
  days: StakingDay[];
  currentStake: number;
  safeBankedCash: number;
  projectedEndTotal: number;
  initialRecoveryDay: number | null;
  activeStatus: 'ACTIVE' | 'WON' | 'LOST';
} {
  const days: StakingDay[] = [];
  let currentRolloverStake = Math.max(0.1, plan.startingStake);
  let cumulativeSafeBank = 0;
  let isBusted = false;
  let initialRecoveryDay: number | null = null;
  let activeStatus: 'ACTIVE' | 'WON' | 'LOST' = 'ACTIVE';

  for (let i = 1; i <= plan.durationDays; i++) {
    const override = dayOverrides?.[i] || {};
    const targetOdds = plan.targetOdds;
    const actualOdds = override.actualOdds !== undefined ? override.actualOdds : null;
    const effectiveOdds = actualOdds !== null && actualOdds > 1 ? actualOdds : targetOdds;
    const status = override.status || 'PENDING';
    const linkedMatchId = override.linkedMatchId;
    const note = override.note;

    let stake = currentRolloverStake;
    let grossReturn = 0;
    let profitSkimmed = 0;
    let rolloverBalance = 0;

    if (isBusted) {
      days.push({
        dayNumber: i,
        stake: 0,
        targetOdds,
        actualOdds,
        status: 'LOST',
        grossReturn: 0,
        profitSkimmed: 0,
        safeBank: cumulativeSafeBank,
        rolloverBalance: 0,
        linkedMatchId,
        note,
      });
      continue;
    }

    if (status === 'WON') {
      grossReturn = Math.round(stake * effectiveOdds * 100) / 100;
      const netProfit = Math.max(0, grossReturn - stake);
      const shouldSkim = i >= plan.skimStartDay && plan.skimPercent > 0;
      if (shouldSkim) {
        profitSkimmed = Math.round(netProfit * (plan.skimPercent / 100) * 100) / 100;
        cumulativeSafeBank = Math.round((cumulativeSafeBank + profitSkimmed) * 100) / 100;
      }
      rolloverBalance = Math.round((grossReturn - profitSkimmed) * 100) / 100;
      currentRolloverStake = rolloverBalance;

      if (cumulativeSafeBank >= plan.startingStake && initialRecoveryDay === null) {
        initialRecoveryDay = i;
      }

      if (i === plan.durationDays) {
        activeStatus = 'WON';
      } else {
        currentRolloverStake = Math.max(0.1, rolloverBalance);
      }
    } else if (status === 'LOST') {
      isBusted = true;
      activeStatus = 'LOST';
      currentRolloverStake = 0;
      rolloverBalance = 0;
    } else if (status === 'SKIPPED') {
      // Skipped preserves current stake for next day without compounding or losing
      rolloverBalance = stake;
    } else {
      // PENDING
      rolloverBalance = Math.round(stake * effectiveOdds * 100) / 100;
    }

    days.push({
      dayNumber: i,
      stake,
      targetOdds,
      actualOdds,
      status,
      grossReturn: status === 'WON' || status === 'PENDING' ? Math.round(stake * effectiveOdds * 100) / 100 : 0,
      profitSkimmed,
      safeBank: cumulativeSafeBank,
      rolloverBalance,
      linkedMatchId,
      note,
    });

    if (status === 'PENDING' && !isBusted) {
      // For subsequent pending days, assume success compounding
      currentRolloverStake = Math.round(stake * effectiveOdds * 100) / 100;
      const estProfit = currentRolloverStake - stake;
      if (i >= plan.skimStartDay && plan.skimPercent > 0) {
        const estSkim = estProfit * (plan.skimPercent / 100);
        currentRolloverStake -= estSkim;
      }
    }
  }

  // Calculate current active stake for KPI
  let nextActiveStake = plan.startingStake;
  for (const d of days) {
    if (d.status === 'PENDING') {
      nextActiveStake = d.stake;
      break;
    }
    if (d.status === 'WON') {
      nextActiveStake = d.rolloverBalance;
    }
    if (d.status === 'LOST') {
      nextActiveStake = 0;
      break;
    }
  }

  // Projected end total = remaining active rollover + safe bank
  let projectedEndTotal = cumulativeSafeBank;
  const lastActiveDay = days[days.length - 1];
  if (!isBusted && lastActiveDay) {
    if (lastActiveDay.status === 'WON') {
      projectedEndTotal += lastActiveDay.rolloverBalance;
    } else {
      let run = plan.startingStake;
      for (const d of days) {
        if (d.status === 'WON') {
          run = d.rolloverBalance;
        } else if (d.status === 'PENDING') {
          run = d.stake * (d.actualOdds || d.targetOdds);
          if (d.dayNumber >= plan.skimStartDay && plan.skimPercent > 0) {
            run -= (run - d.stake) * (plan.skimPercent / 100);
          }
        }
      }
      projectedEndTotal += Math.round(run * 100) / 100;
    }
  }

  return {
    days,
    currentStake: Math.round(nextActiveStake * 100) / 100,
    safeBankedCash: Math.round(cumulativeSafeBank * 100) / 100,
    projectedEndTotal: Math.round(projectedEndTotal * 100) / 100,
    initialRecoveryDay,
    activeStatus,
  };
}

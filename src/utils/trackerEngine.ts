import type {
  Match,
  SlipLeg,
  SlipMarket,
  TrackedPick,
  TrackedSlip,
  TrackerLedger,
} from '../types/predictor.ts';
import {
  buildLegFromMatch,
  evaluateLegResult,
  generateBestLockSlip,
} from './predictionEngine.ts';

export function getTodayIsoDate(): string {
  return new Intl.DateTimeFormat('en-CA').format(new Date());
}

/**
 * Returns the YYYY-MM-DD ISO date for Monday of the current week (UTC).
 * If today is Monday, returns today. If Tuesday-Sunday, returns the Monday that started this week.
 */
export function getCurrentWeekMondayIsoDate(refDateStr?: string): string {
  const ref = refDateStr ? new Date(refDateStr + 'T12:00:00Z') : new Date();
  const dayOfWeek = ref.getUTCDay(); // 0 is Sunday, 1 is Monday, ... 6 is Saturday
  const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const monday = new Date(ref);
  monday.setUTCDate(ref.getUTCDate() - diffToMonday);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(monday);
}

export function createEmptyLedger(startDate?: string): TrackerLedger {
  return {
    startDate: startDate || getCurrentWeekMondayIsoDate(),
    lastUpdated: new Date().toISOString(),
    picks: [],
    slips: [],
  };
}

function outcomeMarketForMatch(m: Match): SlipMarket {
  return m.outcomePred === 1 ? 'HOME_WIN' : m.outcomePred === 2 ? 'DRAW' : 'AWAY_WIN';
}

export function isMatchFinished(m: Match): boolean {
  if (m.status === 'FINISHED' || m.matchState === 'post' || (m.status as string) === 'FT') {
    if (m.realHomeGoals !== null && m.realAwayGoals !== null) return true;
    if (typeof m.realScore === 'string' && /^\d+[-:]\d+$/.test(m.realScore.trim())) {
      const [h, a] = m.realScore.trim().split(/[-:]/).map(Number);
      if (Number.isFinite(h) && Number.isFinite(a)) {
        m.realHomeGoals = h;
        m.realAwayGoals = a;
        m.status = 'FINISHED';
        return true;
      }
    }
  }
  return false;
}

function findMatchingMatch(
  matchMap: Map<string, Match>,
  ref: { matchId: string; date: string; homeTeam: string; awayTeam: string }
): Match | undefined {
  const byId = matchMap.get(ref.matchId);
  if (byId) return byId;

  const byDateAndTeams = matchMap.get(`${ref.date}|${ref.homeTeam}|${ref.awayTeam}`);
  if (byDateAndTeams) return byDateAndTeams;

  // Case-insensitive team matching with date tolerance (±2 days to catch timezone shifts)
  const normHome = ref.homeTeam.trim().toLowerCase();
  const normAway = ref.awayTeam.trim().toLowerCase();
  for (const m of matchMap.values()) {
    if (
      m.homeTeam.trim().toLowerCase() === normHome &&
      m.awayTeam.trim().toLowerCase() === normAway
    ) {
      if (ref.date && m.date) {
        const d1 = new Date(ref.date).getTime();
        const d2 = new Date(m.date).getTime();
        if (Math.abs(d1 - d2) <= 86400000 * 2) {
          return m;
        }
      } else {
        return m;
      }
    }
  }
  return undefined;
}

function settleLegAgainstMatches(leg: SlipLeg, matchMap: Map<string, Match>): SlipLeg {
  const m = findMatchingMatch(matchMap, leg);
  if (!m) return leg;

  if (isMatchFinished(m)) {
    return {
      ...leg,
      status: 'FINISHED',
      realHomeGoals: m.realHomeGoals,
      realAwayGoals: m.realAwayGoals,
      realScore: m.realScore ?? `${m.realHomeGoals}-${m.realAwayGoals}`,
    };
  }
  return leg;
}

export function evaluateSlipSettlement(slip: {
  mode: 'PARLAY' | 'SINGLES' | 'DOUBLES';
  stake: number;
  legs: SlipLeg[];
}): { status: 'WON' | 'LOST' | 'PENDING'; settledReturn: number } {
  const { mode, stake, legs } = slip;
  if (legs.length === 0) return { status: 'PENDING', settledReturn: 0 };

  const results = legs.map(evaluateLegResult);

  if (mode === 'PARLAY') {
    if (results.includes('LOST')) return { status: 'LOST', settledReturn: 0 };
    if (results.every(r => r === 'WON')) {
      const totalOdds = legs.reduce((acc, l) => acc * l.odds, 1);
      return { status: 'WON', settledReturn: Math.round(stake * totalOdds * 100) / 100 };
    }
    return { status: 'PENDING', settledReturn: 0 };
  }

  if (mode === 'SINGLES') {
    let ret = 0;
    let anyPending = false;
    legs.forEach((leg, i) => {
      if (results[i] === 'WON') ret += stake * leg.odds;
      if (results[i] === 'PENDING') anyPending = true;
    });
    return {
      status: anyPending ? 'PENDING' : ret > 0 ? 'WON' : 'LOST',
      settledReturn: Math.round(ret * 100) / 100,
    };
  }

  // DOUBLES
  let ret = 0;
  let anyPending = false;
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) {
      if (results[i] === 'WON' && results[j] === 'WON') {
        ret += stake * legs[i].odds * legs[j].odds;
      }
      if (results[i] === 'PENDING' || results[j] === 'PENDING') {
        anyPending = true;
      }
    }
  }
  return {
    status: anyPending ? 'PENDING' : ret > 0 ? 'WON' : 'LOST',
    settledReturn: Math.round(ret * 100) / 100,
  };
}

function getNaturalPickKey(
  pick: Pick<TrackedPick, 'date' | 'league' | 'homeTeam' | 'awayTeam' | 'category'>
): string {
  return `${pick.date}|${pick.league}|${pick.homeTeam}|${pick.awayTeam}__${pick.category}`;
}

export function reconcileTrackerLedger(
  inputLedger: TrackerLedger,
  matches: Match[]
): TrackerLedger {
  const currentMonday = getCurrentWeekMondayIsoDate();
  const nowIso = new Date().toISOString();

  // Index matches by id and natural key for reliable score matching across syncs
  const matchMap = new Map<string, Match>();
  for (const m of matches) {
    matchMap.set(m.id, m);
    matchMap.set(`${m.date}|${m.homeTeam}|${m.awayTeam}`, m);
  }

  // Preserve valid existing picks keyed by natural fixture identity (date|league|home|away__category)
  // Drop deprecated O/U 0.5 picks and legacy sequential index IDs (sd_hist_<season>_<digits>)
  const picksByNaturalKey = new Map<string, TrackedPick>();
  for (const existing of inputLedger.picks) {
    if (/^sd_hist_\d+_\d+$/.test(existing.matchId)) {
      continue;
    }
    const nKey = getNaturalPickKey(existing);
    if (!picksByNaturalKey.has(nKey)) {
      picksByNaturalKey.set(nKey, { ...existing });
    }
  }

  // Build / update prediction history for all settled (WON/LOST) and upcoming matches
  let earliestDate = inputLedger.startDate || currentMonday;
  for (const m of matches) {
    const isSettledMatch = isMatchFinished(m);
    if (!isSettledMatch && m.status !== 'UPCOMING' && m.date < currentMonday) {
      continue;
    }
    if (m.date && m.date < earliestDate) {
      earliestDate = m.date;
    }

    // 1. Best Lock Pick for this match
    const lockNaturalKey = `${m.date}|${m.league}|${m.homeTeam}|${m.awayTeam}__LOCK_PICK`;
    const lockId = `${m.id}__LOCK_PICK`;
    const existingLock = picksByNaturalKey.get(lockNaturalKey);
    if (!existingLock) {
      const generated = generateBestLockSlip([m], {
        tier: 'BANKER',
        legCount: 1,
        allowedMarkets: ['OVER_15', 'UNDER_35', 'DC_1X', 'DC_X2'],
        scope: 'ALL',
      });
      const leg = generated.slipLegs[0] ?? buildLegFromMatch(m, 'OVER_15');
      picksByNaturalKey.set(lockNaturalKey, {
        id: lockId,
        matchId: m.id,
        date: m.date,
        kickoffIso: m.kickoffIso,
        league: m.league,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        category: 'LOCK_PICK',
        market: leg.market,
        label: leg.label,
        odds: leg.odds,
        modelProb: leg.modelProb,
        reason: leg.reason,
        safetyTier: leg.safetyTier,
        result: 'PENDING',
        realHomeGoals: m.realHomeGoals,
        realAwayGoals: m.realAwayGoals,
        realScore: m.realScore,
        createdAt: nowIso,
      });
    } else if (existingLock.matchId !== m.id) {
      // Keep original pre-match prediction if match transitioned from ESPN ID to Football-Data ID
      picksByNaturalKey.set(lockNaturalKey, {
        ...existingLock,
        id: lockId,
        matchId: m.id,
        kickoffIso: existingLock.kickoffIso || m.kickoffIso,
      });
    }

    // 2. Primary 1X2 Outcome Forecast for this match
    const outcomeNaturalKey = `${m.date}|${m.league}|${m.homeTeam}|${m.awayTeam}__OUTCOME_1X2`;
    const outcomeId = `${m.id}__OUTCOME_1X2`;
    const existingOutcome = picksByNaturalKey.get(outcomeNaturalKey);
    if (!existingOutcome) {
      const oMarket = outcomeMarketForMatch(m);
      const leg = buildLegFromMatch(m, oMarket);
      picksByNaturalKey.set(outcomeNaturalKey, {
        id: outcomeId,
        matchId: m.id,
        date: m.date,
        kickoffIso: m.kickoffIso,
        league: m.league,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        category: 'OUTCOME_1X2',
        market: leg.market,
        label: leg.label,
        odds: leg.odds,
        modelProb: leg.modelProb,
        reason: `Model outcome forecast (${leg.modelProb}% certainty).`,
        safetyTier: leg.safetyTier,
        result: 'PENDING',
        realHomeGoals: m.realHomeGoals,
        realAwayGoals: m.realAwayGoals,
        realScore: m.realScore,
        createdAt: nowIso,
      });
    } else if (existingOutcome.matchId !== m.id) {
      picksByNaturalKey.set(outcomeNaturalKey, {
        ...existingOutcome,
        id: outcomeId,
        matchId: m.id,
        kickoffIso: existingOutcome.kickoffIso || m.kickoffIso,
      });
    }
  }

  // Reconcile results for all tracked picks against latest match scores
  const reconciledPicks: TrackedPick[] = [];
  for (const pick of picksByNaturalKey.values()) {
    const matched = findMatchingMatch(matchMap, pick);

    if (matched && isMatchFinished(matched)) {
      const syntheticLeg: SlipLeg = {
        matchId: pick.matchId,
        date: pick.date,
        league: pick.league,
        homeTeam: pick.homeTeam,
        awayTeam: pick.awayTeam,
        market: pick.market,
        label: pick.label,
        odds: pick.odds,
        modelProb: pick.modelProb,
        status: 'FINISHED',
        realHomeGoals: matched.realHomeGoals,
        realAwayGoals: matched.realAwayGoals,
        realScore: matched.realScore ?? `${matched.realHomeGoals}-${matched.realAwayGoals}`,
      };
      const result = evaluateLegResult(syntheticLeg);
      reconciledPicks.push({
        ...pick,
        kickoffIso: pick.kickoffIso || matched.kickoffIso,
        result,
        realHomeGoals: matched.realHomeGoals,
        realAwayGoals: matched.realAwayGoals,
        realScore: syntheticLeg.realScore,
        settledAt: pick.settledAt || nowIso,
      });
    } else if (
      pick.realHomeGoals !== null &&
      pick.realAwayGoals !== null &&
      pick.result !== 'PENDING'
    ) {
      reconciledPicks.push(pick);
    } else {
      reconciledPicks.push({
        ...pick,
        kickoffIso: pick.kickoffIso || matched?.kickoffIso,
      });
    }
  }

  // Sort reverse-chronological deterministically (newest settled games and latest matchdays first)
  reconciledPicks.sort(
    (a, b) =>
      (b.kickoffIso || b.date).localeCompare(a.kickoffIso || a.date) ||
      a.id.localeCompare(b.id)
  );

  // Reconcile all tracked slips (preserve full won/lost slip history)
  const reconciledSlips: TrackedSlip[] = [];
  for (const slip of inputLedger.slips) {
    const validLegs = slip.legs.map(l => settleLegAgainstMatches(l, matchMap));
    if (validLegs.length === 0) continue;

    const settled = evaluateSlipSettlement({
      mode: slip.mode,
      stake: slip.stake,
      legs: validLegs,
    });

    reconciledSlips.push({
      ...slip,
      legs: validLegs,
      status: settled.status,
      settledReturn: settled.settledReturn,
    });
  }

  return {
    startDate: earliestDate,
    lastUpdated: nowIso,
    picks: reconciledPicks,
    slips: reconciledSlips,
  };
}

export function addSlipToLedger(
  ledger: TrackerLedger,
  input: {
    mode: 'PARLAY' | 'SINGLES' | 'DOUBLES';
    stake: number;
    totalOdds: number;
    potentialPayout: number;
    legs: SlipLeg[];
  }
): { ledger: TrackerLedger; added: boolean; skippedPastCount: number } {
  const validLegs = input.legs;
  if (validLegs.length === 0) {
    return { ledger, added: false, skippedPastCount: 0 };
  }

  const settled = evaluateSlipSettlement({
    mode: input.mode,
    stake: input.stake,
    legs: validLegs,
  });

  const newSlip: TrackedSlip = {
    id: `trk_slip_${Date.now()}`,
    createdAt: new Date().toISOString(),
    mode: input.mode,
    stake: input.stake,
    totalOdds: input.totalOdds,
    potentialPayout: input.potentialPayout,
    legs: validLegs,
    status: settled.status,
    settledReturn: settled.settledReturn,
  };

  return {
    ledger: {
      ...ledger,
      lastUpdated: new Date().toISOString(),
      slips: [newSlip, ...ledger.slips],
    },
    added: true,
    skippedPastCount: 0,
  };
}

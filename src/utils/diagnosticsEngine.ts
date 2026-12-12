import { LEAGUE_DICT, standardizeTeamName } from '../services/soccerdata/config.ts';
import type { TaggedHistoryRecord } from '../services/soccerdata/pipeline.ts';
import type { Match, ThreePillarMatchAnalysis } from '../types/predictor.ts';
import {
  computeMoVEloUpdate,
  fitDixonColesMle,
  predictMatchWithMle,
  shotQualitySignal,
  TOP_FLIGHT_LEAGUE_NAMES,
  type DixonColesMleModel,
  type H2HScoreRecord,
  type MleMatchInput,
} from './dixonColesMle.ts';
import {
  computeFull15x15ScoreMatrix,
  computeMarketProbFrom15x15,
  isFtScorelineMarket,
  settleMarketOnScoreline,
} from './correlatedSlip.ts';
import { computeFullMatchMarkets, computeMatchMarkets, poissonProb } from './predictionEngine.ts';
import { computeDaysBetween } from './threePillarEngine.ts';

export type ModelVersionId =
  | 'part1_active'
  | 'pre_part1_baseline'
  | 'independent_poisson'
  | 'temp_scaled_walkforward';

export interface DiagnosticEvaluationRow {
  id: string;
  date: string;
  time?: string;
  seasonTag: string;
  league: string;
  leagueKey: string;
  homeTeam: string;
  awayTeam: string;
  homeGoals: number;
  awayGoals: number;
  htHomeGoals?: number;
  htAwayGoals?: number;
  homeCorners?: number;
  awayCorners?: number;
  totalCards?: number;
  isPromotedHome: boolean;
  isPromotedAway: boolean;
  expectedHomeGoals: number;
  expectedAwayGoals: number;
  probHome: number; // 0..1
  probDraw: number; // 0..1
  probAway: number; // 0..1
  probOver25: number; // 0..1
  probBtts: number; // 0..1
  predictedOutcome: 1 | 2 | 3;
  odds: { home: number; draw: number; away: number; source: string };
  bookmakerMarkets?: TaggedHistoryRecord['bookmakerMarkets'];
  threePillarTier: ThreePillarMatchAnalysis['confidenceTier'];
  bestEdgePct: number;
  bestEdgeMarket: 'HOME_WIN' | 'DRAW' | 'AWAY_WIN';
  marketProbs: Record<string, number>; // marketCode -> win probability 0..1
  marketPushProbs: Record<string, number>; // marketCode -> push probability 0..1
}

export interface ReliabilityBinRow {
  bucket: string;
  rangeMinPct: number;
  rangeMaxPct: number;
  count: number;
  avgPredictedPct: number;
  actualHitPct: number;
  calibrationGapPct: number; // actual - predicted
  lowSampleCaution: boolean; // count < 30
}

export interface ClassCalibrationMetric {
  label: 'Home Win (1)' | 'Draw (X)' | 'Away Win (2)';
  count: number;
  avgPredictedPct: number;
  observedRatePct: number;
  calibrationGapPct: number;
  brier: number;
  logLoss: number;
}

export interface MulticlassCalibrationReport {
  sampleSize: number;
  dateRange: { start: string; end: string };
  accuracy1X2Pct: number;
  multiclassBrier: number; // average squared error per class (divide by 3, matches app convention)
  multiclassBrierSum: number; // standard sum over 3 classes (3 * multiclassBrier)
  multiclassLogLoss: number;
  rps: number;
  eceTopPickPct: number;
  mceTopPickPct: number;
  eceAllClassesPct: number;
  mceAllClassesPct: number;
  goalMaeHome: number;
  goalMaeAway: number;
  poissonDevianceMean: number;
  goalHuberLoss: number;
  uncertainty95: {
    accuracyPctCi: [number, number];
    brierCi: [number, number];
    logLossCi: [number, number];
    rpsCi: [number, number];
    clusteringNote: string;
  };
  classWise: ClassCalibrationMetric[];
  reliabilityDecilesAllClasses: ReliabilityBinRow[];
  reliabilityFivePctBinsTopPick: ReliabilityBinRow[];
}

export interface LeagueEvaluationRow {
  league: string;
  leagueKey: string;
  seasonsPresent: string[];
  sampleSize: number;
  accuracy1X2Pct: number;
  homeWinRatePct: number;
  drawRatePct: number;
  awayWinRatePct: number;
  brier1X2: number;
  logLoss1X2: number;
  rps: number;
  avgXgHome: number;
  avgActualGoalsHome: number;
  avgXgAway: number;
  avgActualGoalsAway: number;
  maeHome: number;
  maeAway: number;
  over25PredAvgPct: number;
  over25ActualHitPct: number;
  over25CalGapPct: number;
  bttsPredAvgPct: number;
  bttsActualHitPct: number;
  bttsCalGapPct: number;
  brierCi95: [number, number];
  lowSampleCaution: boolean;
}

export interface SeasonEvaluationRow {
  season: string;
  label: string;
  sampleSize: number;
  dateRange: { start: string; end: string };
  accuracy1X2Pct: number;
  brier1X2: number;
  logLoss1X2: number;
  rps: number;
  ecePct: number;
}

export interface MarketEvaluationRow {
  market: string;
  category: string;
  evaluationBasis: 'FT_SCORELINE' | 'HT_SCORELINE' | 'MATCH_STATS' | 'UNAVAILABLE_LIVE_ORDER';
  settledCount: number;
  wonCount: number;
  lostCount: number;
  pushCount: number;
  winRatePct: number;
  pushRatePct: number;
  avgPredictedPct: number;
  calibrationErrorPct: number;
  brier: number | null;
  logLoss: number | null;
  avgModelFairOdds: number | null;
  realOddsCount: number;
  avgRealBookmakerOdds: number | null;
  realOddsRoiPct: number | null;
  realOddsSourceNote: string;
  wilsonCi95: [number, number];
  lowSampleCaution: boolean;
}

export interface ConsistencyCheckReport {
  checkedMatches: number;
  max1X2SumErrorPct: number;
  maxOver25ComplementErrorPct: number;
  maxBttsComplementErrorPct: number;
  maxDc1XIdentityErrorPct: number;
  maxDcX2IdentityErrorPct: number;
  maxDc12IdentityErrorPct: number;
  max15x15NormError: number;
  passed: boolean;
}

export interface ConfidenceTierRow {
  tier: string;
  group: 'THREE_PILLAR' | 'MAX_PROB_BAND' | 'SAFETY_TIER';
  count: number;
  avgPredictedPct: number;
  actualHitPct: number;
  calibrationGapPct: number;
  brier: number;
  logLoss: number;
  realOddsCount: number;
  avgBookmakerOdds: number | null;
  avgValueEdgePct: number | null;
  flatRoiPct: number | null;
}

export interface BookmakerComparisonRow {
  bookmaker: 'Pinnacle' | 'Pinnacle Closing' | 'Market Avg' | 'Market Avg Closing' | 'Bet365';
  commonMatchesCount: number;
  excludedMissingCount: number;
  avgOverroundPct: number;
  modelAccuracyPct: number;
  bookAccuracyPct: number;
  modelBrier: number;
  bookBrier: number;
  brierDelta: number; // model - book (negative = model better)
  modelLogLoss: number;
  bookLogLoss: number;
  logLossDelta: number;
  modelRps: number;
  bookRps: number;
  rpsDelta: number;
  bySeason: Array<{
    season: string;
    n: number;
    modelBrier: number;
    bookBrier: number;
    modelLogLoss: number;
    bookLogLoss: number;
  }>;
}

export interface EvSimulationRow {
  thresholdPct: number;
  bookmakerUsed: string;
  betsCount: number;
  wonCount: number;
  winRatePct: number;
  avgOdds: number;
  flatProfitUnits: number;
  flatRoiPct: number;
  flatMaxDrawdownUnits: number;
  kellyQuarterRoiPct: number;
  kellyEndingBankrollPct: number; // relative to 100 starting units
  kellyMaxDrawdownPct: number;
  avgClvPct: number | null;
  clvSampleSize: number;
}

export interface SubgroupEvaluationRow {
  group: string;
  subgroup: string;
  sampleSize: number;
  accuracy1X2Pct: number;
  brier1X2: number;
  logLoss1X2: number;
  rps: number;
  over25HitPct: number;
  over25PredPct: number;
}

export interface ModelVersionComparisonRow {
  versionId: ModelVersionId;
  label: string;
  description: string;
  commonMatchesCount: number;
  dateRange: { start: string; end: string };
  accuracy1X2Pct: number;
  brier1X2: number;
  logLoss1X2: number;
  rps: number;
  ecePct: number;
  deltaBrierVsActive: number;
  deltaLogLossVsActive: number;
  deltaRpsVsActive: number;
  brierPairedDiffCi95: [number, number];
}

export interface FullDiagnosticsOverview {
  generatedAt: string;
  activeModelVersion: {
    id: ModelVersionId;
    label: string;
    part1BaselineLocked: boolean;
    rho: number;
    tier2Weight: number;
    refitCadenceDays: number;
  };
  datasetSummary: {
    totalHistoryRecords: number;
    evaluatedRecords: number;
    leaguesCount: number;
    seasonsEvaluated: string[];
    dateRange: { start: string; end: string };
    promotedMatchCount: number;
    realOddsCoveragePct: number;
    pinnacleCoverageCount: number;
  };
  calibration: MulticlassCalibrationReport;
  leagues: LeagueEvaluationRow[];
  seasons: SeasonEvaluationRow[];
  subgroups: SubgroupEvaluationRow[];
  markets: MarketEvaluationRow[];
  consistencyChecks: ConsistencyCheckReport;
  confidenceTiers: {
    threePillarTiers: ConfidenceTierRow[];
    threePillarMonotonic: boolean;
    maxProbBands: ConfidenceTierRow[];
    maxProbMonotonic: boolean;
    safetyTiers: ConfidenceTierRow[];
  };
  bookmakerBenchmark: {
    comparisons: BookmakerComparisonRow[];
    evSimulations: EvSimulationRow[];
    discrepancyReconciliation: {
      top5CurrentSeasonN: number;
      top5CurrentSeasonAccPct: number;
      top5CurrentSeasonBrier: number;
      top5CurrentSeasonLogLoss: number;
      top5CurrentSeasonRps: number;
      trailing30PctSliceN: number;
      trailing30PctSliceSplitDate: string;
      trailing30PctSliceAccPct: number;
      trailing30PctSliceBrier: number;
      pinnacle2425_2526CommonN: number;
      pinnacleModelBrier: number | null;
      pinnacleBookBrier: number | null;
      pinnacle2627AvailableCount: number;
      explanation: string;
    };
  };
  rollingWindows: RollingPerformanceWindow[];
  promotedAppearanceCohorts: PromotedAppearanceRow[];
  knownLimitations: string[];
}

function addDaysIso(isoDate: string, days: number): string {
  const ms = Date.parse(isoDate.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

function toMleInput(r: TaggedHistoryRecord): MleMatchInput {
  return {
    date: r.date,
    league: r.league,
    homeTeam: r.homeTeam,
    awayTeam: r.awayTeam,
    homeGoals: r.homeGoals,
    awayGoals: r.awayGoals,
    homeXG: r.homeXG,
    awayXG: r.awayXG,
    homeShots: r.homeShots,
    awayShots: r.awayShots,
    homeShotsOnTarget: r.homeShotsOnTarget,
    awayShotsOnTarget: r.awayShotsOnTarget,
    homeCorners: r.homeCorners,
    awayCorners: r.awayCorners,
  };
}

function wilsonCi95(wins: number, total: number): [number, number] {
  if (total <= 0) return [0, 0];
  const z = 1.96;
  const p = wins / total;
  const denom = 1 + (z * z) / total;
  const center = p + (z * z) / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  const low = Math.max(0, ((center - margin) / denom) * 100);
  const high = Math.min(100, ((center + margin) / denom) * 100);
  return [Math.round(low * 10) / 10, Math.round(high * 10) / 10];
}

/**
 * Deterministic date-clustered bootstrap (matches on the same matchday date are resampled together)
 * to account for within-round fixture correlation cleanly without arbitrary randomness.
 */
function deterministicDateClusterBootstrapCi(
  rows: Array<{ date: string; value: number }>,
  iterations = 180
): [number, number] {
  if (rows.length < 15) return [0, 0];
  const byDate = new Map<string, number[]>();
  for (const r of rows) {
    const arr = byDate.get(r.date) || [];
    arr.push(r.value);
    byDate.set(r.date, arr);
  }
  const clusters = Array.from(byDate.values());
  const C = clusters.length;
  if (C < 5) {
    const m = rows.reduce((a, b) => a + b.value, 0) / rows.length;
    return [m, m];
  }

  let seed = 20261211;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const means: number[] = [];
  for (let it = 0; it < iterations; it++) {
    let sum = 0;
    let count = 0;
    for (let c = 0; c < C; c++) {
      const idx = Math.floor(nextRand() * C);
      const grp = clusters[idx];
      for (let k = 0; k < grp.length; k++) {
        sum += grp[k];
        count++;
      }
    }
    means.push(count > 0 ? sum / count : 0);
  }
  means.sort((a, b) => a - b);
  return [
    means[Math.floor(0.025 * means.length)],
    means[Math.min(means.length - 1, Math.floor(0.975 * means.length))],
  ];
}

/**
 * Pre-Part 1 legacy MoV ELO update (used strictly inside controlled version comparisons to
 * measure the impact of Part 1 fixes on identical historical fixtures).
 */
function computeLegacyBaselineEloUpdate(
  preHome: number,
  preAway: number,
  hg: number,
  ag: number
): { nextHomeElo: number; nextAwayElo: number } {
  const expectedHome = 1 / (1 + Math.pow(10, (preAway - (preHome + 55)) / 400));
  const actualHome = hg > ag ? 1 : hg === ag ? 0.5 : 0;
  const goalDiff = Math.abs(hg - ag);
  const mult = goalDiff <= 1 ? 1 : Math.min(3.5, Math.log(goalDiff + 1) * 1.15);
  const delta = Math.round(26 * mult * (actualHome - expectedHome));
  return { nextHomeElo: preHome + delta, nextAwayElo: preAway - delta };
}

/**
 * Strict out-of-sample temperature scaling for 1X2 softmax/probs fitted solely on prior evaluated rows.
 */
function fitTemperatureOnPastRows(
  pastRows: Array<{ pH: number; pD: number; pA: number; actual: 1 | 2 | 3 }>
): number {
  if (pastRows.length < 120) return 1.0;
  let bestT = 1.0;
  let bestLoss = Infinity;
  for (let t = 0.85; t <= 1.251; t += 0.05) {
    const invT = 1 / t;
    let loss = 0;
    for (const r of pastRows) {
      const lH = Math.pow(Math.max(1e-6, r.pH), invT);
      const lD = Math.pow(Math.max(1e-6, r.pD), invT);
      const lA = Math.pow(Math.max(1e-6, r.pA), invT);
      const s = lH + lD + lA;
      const pAct = (r.actual === 1 ? lH : r.actual === 2 ? lD : lA) / s;
      loss += -Math.log(Math.max(1e-6, pAct));
    }
    if (loss < bestLoss) {
      bestLoss = loss;
      bestT = Math.round(t * 100) / 100;
    }
  }
  return bestT;
}

function applyTemperatureTo1X2(
  pH: number,
  pD: number,
  pA: number,
  temperature: number
): [number, number, number] {
  if (Math.abs(temperature - 1.0) < 1e-4) return [pH, pD, pA];
  const invT = 1 / temperature;
  const a = Math.pow(Math.max(1e-6, pH), invT);
  const b = Math.pow(Math.max(1e-6, pD), invT);
  const c = Math.pow(Math.max(1e-6, pA), invT);
  const s = a + b + c;
  return [a / s, b / s, c / s];
}

const DIAGNOSTIC_MARKET_LIST = [
  { code: 'HOME_WIN', category: '1X2' },
  { code: 'DRAW', category: '1X2' },
  { code: 'AWAY_WIN', category: '1X2' },
  { code: 'DC_1X', category: 'Double Chance' },
  { code: 'DC_X2', category: 'Double Chance' },
  { code: 'DC_12', category: 'Double Chance' },
  { code: 'DNB_1', category: 'Draw No Bet' },
  { code: 'DNB_2', category: 'Draw No Bet' },
  { code: 'HNB_2', category: 'Home/Away No Bet' },
  { code: 'ANB_1', category: 'Home/Away No Bet' },
  { code: 'OVER_05', category: 'Over/Under' },
  { code: 'UNDER_05', category: 'Over/Under' },
  { code: 'OVER_15', category: 'Over/Under' },
  { code: 'UNDER_15', category: 'Over/Under' },
  { code: 'OVER_25', category: 'Over/Under' },
  { code: 'UNDER_25', category: 'Over/Under' },
  { code: 'OVER_35', category: 'Over/Under' },
  { code: 'UNDER_35', category: 'Over/Under' },
  { code: 'OVER_45', category: 'Over/Under' },
  { code: 'UNDER_45', category: 'Over/Under' },
  { code: 'BTTS', category: 'BTTS' },
  { code: 'BTTS_NO', category: 'BTTS' },
  { code: 'HOME_O05', category: 'Team Totals' },
  { code: 'HOME_O15', category: 'Team Totals' },
  { code: 'AWAY_O05', category: 'Team Totals' },
  { code: 'AWAY_O15', category: 'Team Totals' },
  { code: 'MG_1_3', category: 'Multi-Goals' },
  { code: 'MG_2_3', category: 'Multi-Goals' },
  { code: 'MG_2_4', category: 'Multi-Goals' },
  { code: '1X2_1_O15', category: 'Combos' },
  { code: '1X2_2_O15', category: 'Combos' },
  { code: 'DC_1X_O15', category: 'Combos' },
  { code: 'DC_X2_O15', category: 'Combos' },
  { code: 'DC_1X_GG', category: 'Combos' },
  { code: 'DC_X2_GG', category: 'Combos' },
  { code: 'EH_H_M1', category: 'European Handicap' },
  { code: 'EH_A_M1', category: 'European Handicap' },
  { code: 'AH_H_M05', category: 'Asian Handicap' },
  { code: 'AH_A_P05', category: 'Asian Handicap' },
  { code: 'AH_H_00', category: 'Asian Handicap' },
  { code: 'AH_A_00', category: 'Asian Handicap' },
  { code: 'AH_H_M15', category: 'Asian Handicap' },
  { code: 'AH_A_P15', category: 'Asian Handicap' },
  { code: 'GOALS_ODD', category: 'Specials' },
  { code: 'GOALS_EVEN', category: 'Specials' },
  { code: 'CS_HOME_YES', category: 'Clean Sheet' },
  { code: 'CS_AWAY_YES', category: 'Clean Sheet' },
  { code: 'HT_O05', category: 'Half-Time (HTHG/HTAG)' },
  { code: 'HT_O15', category: 'Half-Time (HTHG/HTAG)' },
  { code: 'HT_1', category: 'Half-Time (HTHG/HTAG)' },
  { code: 'HT_X', category: 'Half-Time (HTHG/HTAG)' },
  { code: 'HT_2', category: 'Half-Time (HTHG/HTAG)' },
  { code: 'CORNERS_O85', category: 'Match Stats (HC/AC)' },
  { code: 'CORNERS_O95', category: 'Match Stats (HC/AC)' },
  { code: 'CARDS_O35', category: 'Match Stats (HY/AY/HR/AR)' },
  { code: '1UP_HOME', category: 'Early Payout (Order N/A)' },
  { code: '2UP_HOME', category: 'Early Payout (Order N/A)' },
  { code: 'FG_HOME', category: '1st Goal (Order N/A)' },
];

/**
 * Generates strictly chronological walk-forward pre-match evaluations across multi-season
 * Football-Data.co.uk history records. Zero future match results leak into MLE, ELO, xG,
 * rest days, or H2H at prediction time.
 */
export function generateWalkForwardEvaluations(
  rawHistory: TaggedHistoryRecord[],
  options?: {
    evalSeasons?: string[];
    targetLeagueKeys?: string[];
    version?: ModelVersionId;
    refitStepDays?: number;
    minWarmupMatches?: number;
  }
): DiagnosticEvaluationRow[] {
  const version: ModelVersionId = options?.version ?? 'part1_active';
  const refitStepDays = options?.refitStepDays ?? 4;
  const minWarmupMatches = options?.minWarmupMatches ?? 80;
  const evalSeasonsSet = options?.evalSeasons?.length ? new Set(options.evalSeasons) : null;
  const targetLeagueSet = options?.targetLeagueKeys?.length
    ? new Set(options.targetLeagueKeys)
    : null;

  const sorted = [...rawHistory].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time || '').localeCompare(b.time || '') ||
      a.leagueKey.localeCompare(b.leagueKey) ||
      a.homeTeam.localeCompare(b.homeTeam) ||
      a.awayTeam.localeCompare(b.awayTeam)
  );

  const mleInputsAll = sorted.map(toMleInput);
  const allEloMap = new Map<string, number>();
  const lastDateMap = new Map<string, string>();
  const h2hHistoryMap = new Map<string, H2HScoreRecord[]>();
  const leagueSeasonTeams = new Map<string, Set<string>>(); // seasonTag|leagueKey -> teams seen
  const prevTopFlightTeams = new Map<string, Set<string>>(); // leagueKey -> top flight teams from prior season

  let lastFootballYear = '';
  let activeMleModel: DixonColesMleModel | null = null;
  let nextRefitDate = '';
  let activeTemperature = 1.0;
  let nextTempRefitIdx = 120;
  const pastTempCalQueue: Array<{ pH: number; pD: number; pA: number; actual: 1 | 2 | 3 }> = [];

  const rows: DiagnosticEvaluationRow[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const rec = sorted[i];
    const isTopFlight = TOP_FLIGHT_LEAGUE_NAMES.has(rec.league);

    const monthNum = parseInt(rec.date.slice(5, 7), 10) || 8;
    const yrNum = parseInt(rec.date.slice(0, 4), 10) || 2026;
    const footballSeasonYear = String(monthNum >= 7 ? yrNum : yrNum - 1);
    if (lastFootballYear && footballSeasonYear !== lastFootballYear) {
      for (const [tName, val] of allEloMap.entries()) {
        allEloMap.set(tName, Math.round(val * 0.78 + 1500 * 0.22));
      }
      // Snapshot prior season teams per league for promoted-club identification
      for (const [key, set] of leagueSeasonTeams.entries()) {
        if (key.startsWith(`${lastFootballYear}|`)) {
          const lk = key.split('|')[1];
          const existing = prevTopFlightTeams.get(lk) || new Set<string>();
          set.forEach(t => existing.add(t));
          prevTopFlightTeams.set(lk, existing);
        }
      }
    }
    lastFootballYear = footballSeasonYear;

    const lSeasonKey = `${footballSeasonYear}|${rec.leagueKey}`;
    if (!leagueSeasonTeams.has(lSeasonKey)) leagueSeasonTeams.set(lSeasonKey, new Set());
    leagueSeasonTeams.get(lSeasonKey)!.add(rec.homeTeam);
    leagueSeasonTeams.get(lSeasonKey)!.add(rec.awayTeam);

    const defaultElo = isTopFlight ? 1500 : 1380;
    if (!allEloMap.has(rec.homeTeam)) allEloMap.set(rec.homeTeam, defaultElo);
    if (!allEloMap.has(rec.awayTeam)) allEloMap.set(rec.awayTeam, defaultElo);

    const preHomeElo = allEloMap.get(rec.homeTeam)!;
    const preAwayElo = allEloMap.get(rec.awayTeam)!;

    const shouldEvaluate =
      i >= minWarmupMatches &&
      (!evalSeasonsSet || evalSeasonsSet.has(rec.seasonTag)) &&
      (!targetLeagueSet || targetLeagueSet.has(rec.leagueKey));

    if (shouldEvaluate) {
      if (!activeMleModel || rec.date >= nextRefitDate) {
        let trainEnd = i;
        while (trainEnd > 0 && sorted[trainEnd - 1].date >= rec.date) {
          trainEnd--;
        }
        if (trainEnd >= 20) {
          activeMleModel = fitDixonColesMle(
            mleInputsAll.slice(0, trainEnd),
            rec.date,
            version === 'independent_poisson' ? { rho: 0 } : undefined
          );
          nextRefitDate = addDaysIso(rec.date, refitStepDays);
        }
      }

      if (activeMleModel) {
        const hRest = computeDaysBetween(lastDateMap.get(rec.homeTeam), rec.date, 7);
        const aRest = computeDaysBetween(lastDateMap.get(rec.awayTeam), rec.date, 7);
        const pairKey = [rec.homeTeam, rec.awayTeam].sort().join('|');
        const h2hPrior = h2hHistoryMap.get(pairKey) || [];

        const rhoVal = version === 'independent_poisson' ? 0 : -0.10;
        const pred = predictMatchWithMle(activeMleModel, {
          league: rec.league,
          homeTeam: rec.homeTeam,
          awayTeam: rec.awayTeam,
          homeElo: preHomeElo,
          awayElo: preAwayElo,
          homeRestDays: hRest,
          awayRestDays: aRest,
          h2hMeetings: h2hPrior,
          rho: rhoVal,
        });

        let lamH = pred.expectedHomeGoals;
        let lamA = pred.expectedAwayGoals;
        if (version === 'pre_part1_baseline') {
          // Simulate legacy double-counted rest fatigue effect for honest Part 1 vs Baseline comparison
          const restDiff = Math.max(-5, Math.min(5, hRest - aRest));
          lamH = Math.max(0.22, Math.min(4.5, lamH * (1 + restDiff * 0.012)));
          lamA = Math.max(0.20, Math.min(4.1, lamA * (1 - restDiff * 0.012)));
        }

        const rawPSum = Math.max(1e-6, pred.homeWinProb + pred.drawProb + pred.awayWinProb);
        let pH = pred.homeWinProb / rawPSum;
        let pD = pred.drawProb / rawPSum;
        let pA = pred.awayWinProb / rawPSum;

        if (version === 'temp_scaled_walkforward') {
          if (pastTempCalQueue.length >= nextTempRefitIdx) {
            activeTemperature = fitTemperatureOnPastRows(pastTempCalQueue);
            nextTempRefitIdx = pastTempCalQueue.length + 60;
          }
          [pH, pD, pA] = applyTemperatureTo1X2(pH, pD, pA, activeTemperature);
        }

        const actualOutcome: 1 | 2 | 3 =
          rec.homeGoals > rec.awayGoals ? 1 : rec.homeGoals === rec.awayGoals ? 2 : 3;
        pastTempCalQueue.push({ pH, pD, pA, actual: actualOutcome });

        const matrix15 = computeFull15x15ScoreMatrix({
          lambdaHome: lamH,
          lambdaAway: lamA,
          rho: rhoVal,
          targetProbs: { homeWin: pH * 100, draw: pD * 100, awayWin: pA * 100 },
        });

        const marketProbs: Record<string, number> = {};
        const marketPushProbs: Record<string, number> = {};

        for (const item of DIAGNOSTIC_MARKET_LIST) {
          if (isFtScorelineMarket(item.code)) {
            const mp = computeMarketProbFrom15x15(matrix15, item.code);
            marketProbs[item.code] = mp.winProb;
            marketPushProbs[item.code] = mp.pushProb;
          }
        }

        // Half-time & Stats approximations matching computeFullMatchMarkets
        const lH1 = lamH * 0.45;
        const lA1 = lamA * 0.45;
        let ht1 = 0, htX = 0, ht2 = 0, htO05 = 0, htO15 = 0;
        for (let h1 = 0; h1 <= 4; h1++) {
          for (let a1 = 0; a1 <= 4; a1++) {
            const cellP = poissonProb(h1, lH1) * poissonProb(a1, lA1);
            if (h1 > a1) ht1 += cellP;
            else if (h1 === a1) htX += cellP;
            else ht2 += cellP;
            if (h1 + a1 >= 1) htO05 += cellP;
            if (h1 + a1 >= 2) htO15 += cellP;
          }
        }
        const htSum = Math.max(1e-9, ht1 + htX + ht2);
        marketProbs['HT_1'] = ht1 / htSum;
        marketProbs['HT_X'] = htX / htSum;
        marketProbs['HT_2'] = ht2 / htSum;
        marketProbs['HT_O05'] = Math.min(0.995, htO05);
        marketProbs['HT_O15'] = Math.min(0.995, htO15);

        const totalLam = lamH + lamA;
        const lamCorners = Math.max(6.5, Math.min(13.5, 6.8 + totalLam * 1.15));
        let cLe8 = 0, cLe9 = 0;
        for (let k = 0; k <= 9; k++) {
          const pk = poissonProb(k, lamCorners);
          if (k <= 8) cLe8 += pk;
          cLe9 += pk;
        }
        marketProbs['CORNERS_O85'] = Math.max(0.01, 1 - cLe8);
        marketProbs['CORNERS_O95'] = Math.max(0.01, 1 - cLe9);

        const parity = 1 - Math.abs(pH - pA);
        const lamCards = Math.max(2.6, Math.min(6.2, 3.2 + parity * 1.25 + totalLam * 0.14));
        let kLe3 = 0;
        for (let k = 0; k <= 3; k++) kLe3 += poissonProb(k, lamCards);
        marketProbs['CARDS_O35'] = Math.max(0.01, 1 - kLe3);

        // Determine Three-Pillar confidence tier using exact existing formula
        const impliedH = 1 / Math.max(1.02, rec.odds.home);
        const impliedD = 1 / Math.max(1.02, rec.odds.draw);
        const impliedA = 1 / Math.max(1.02, rec.odds.away);
        const edgeH = (pH - impliedH) * 100;
        const edgeD = (pD - impliedD) * 100;
        const edgeA = (pA - impliedA) * 100;
        let bestEdgeMarket: 'HOME_WIN' | 'DRAW' | 'AWAY_WIN' = 'HOME_WIN';
        let bestEdgePct = edgeH;
        if (edgeD > bestEdgePct) {
          bestEdgePct = edgeD;
          bestEdgeMarket = 'DRAW';
        }
        if (edgeA > bestEdgePct) {
          bestEdgePct = edgeA;
          bestEdgeMarket = 'AWAY_WIN';
        }
        const maxProbPct = Math.max(pH, pD, pA) * 100;
        const threePillarTier: ThreePillarMatchAnalysis['confidenceTier'] =
          maxProbPct >= 62 && bestEdgePct >= 3.0
            ? 'HIGH_CONVICTION'
            : maxProbPct >= 52 || bestEdgePct >= 2.0
            ? 'SOLID_EDGE'
            : Math.abs(pH - pA) * 100 < 10
            ? 'HIGH_VARIANCE'
            : 'BALANCED';

        const prevTeamsSet = prevTopFlightTeams.get(rec.leagueKey);
        const isPromotedHome = Boolean(
          isTopFlight && prevTeamsSet && prevTeamsSet.size >= 10 && !prevTeamsSet.has(rec.homeTeam)
        );
        const isPromotedAway = Boolean(
          isTopFlight && prevTeamsSet && prevTeamsSet.size >= 10 && !prevTeamsSet.has(rec.awayTeam)
        );

        const predictedOutcome: 1 | 2 | 3 =
          pH >= pA && pH >= pD ? 1 : pA >= pH && pA >= pD ? 3 : 2;

        rows.push({
          id: `wf_${rec.seasonTag}_${rec.leagueKey}_${rec.date}_${rec.homeTeam}_${rec.awayTeam}`,
          date: rec.date,
          time: rec.time,
          seasonTag: rec.seasonTag,
          league: rec.league,
          leagueKey: rec.leagueKey,
          homeTeam: rec.homeTeam,
          awayTeam: rec.awayTeam,
          homeGoals: rec.homeGoals,
          awayGoals: rec.awayGoals,
          htHomeGoals: rec.htHomeGoals,
          htAwayGoals: rec.htAwayGoals,
          homeCorners: rec.homeCorners,
          awayCorners: rec.awayCorners,
          totalCards:
            rec.homeYellow !== undefined || rec.awayYellow !== undefined
              ? (rec.homeYellow || 0) +
                (rec.awayYellow || 0) +
                (rec.homeRed || 0) +
                (rec.awayRed || 0)
              : undefined,
          isPromotedHome,
          isPromotedAway,
          expectedHomeGoals: lamH,
          expectedAwayGoals: lamA,
          probHome: pH,
          probDraw: pD,
          probAway: pA,
          probOver25: marketProbs['OVER_25'] ?? pred.over25 / 100,
          probBtts: marketProbs['BTTS'] ?? pred.bttsYes / 100,
          predictedOutcome,
          odds: rec.odds,
          bookmakerMarkets: rec.bookmakerMarkets,
          threePillarTier,
          bestEdgePct: Math.round(bestEdgePct * 10) / 10,
          bestEdgeMarket,
          marketProbs,
          marketPushProbs,
        });
      }
    }

    // Strict post-match state updates AFTER prediction emission
    lastDateMap.set(rec.homeTeam, rec.date);
    lastDateMap.set(rec.awayTeam, rec.date);
    const pairKey = [rec.homeTeam, rec.awayTeam].sort().join('|');
    const h2hArr = h2hHistoryMap.get(pairKey) || [];
    h2hArr.push({
      homeTeam: rec.homeTeam,
      awayTeam: rec.awayTeam,
      homeGoals: rec.homeGoals,
      awayGoals: rec.awayGoals,
    });
    if (h2hArr.length > 10) h2hArr.shift();
    h2hHistoryMap.set(pairKey, h2hArr);

    const { nextHomeElo, nextAwayElo } =
      version === 'pre_part1_baseline'
        ? computeLegacyBaselineEloUpdate(preHomeElo, preAwayElo, rec.homeGoals, rec.awayGoals)
        : computeMoVEloUpdate(preHomeElo, preAwayElo, rec.homeGoals, rec.awayGoals, 26, 55);
    allEloMap.set(rec.homeTeam, nextHomeElo);
    allEloMap.set(rec.awayTeam, nextAwayElo);

    // Keep shotQualitySignal warm for consistency
    void shotQualitySignal(rec.homeGoals, rec.homeXG, rec.homeShots, rec.homeShotsOnTarget, rec.homeCorners);
  }

  return rows;
}

function buildReliabilityBins(
  pts: Array<{ prob: number; hit: number }>,
  edgesPct: number[]
): ReliabilityBinRow[] {
  const bins: ReliabilityBinRow[] = [];
  for (let i = 0; i < edgesPct.length - 1; i++) {
    const lowPct = edgesPct[i];
    const highPct = edgesPct[i + 1];
    const low = lowPct / 100;
    const high = highPct / 100;
    const isLast = i === edgesPct.length - 2;
    const slice = pts.filter(p => p.prob >= low && (isLast ? p.prob <= high + 1e-6 : p.prob < high));
    const count = slice.length;
    const avgPredictedPct =
      count > 0 ? Math.round((slice.reduce((a, b) => a + b.prob, 0) / count) * 1000) / 10 : 0;
    const actualHitPct =
      count > 0 ? Math.round((slice.reduce((a, b) => a + b.hit, 0) / count) * 1000) / 10 : 0;
    const calibrationGapPct = Math.round((actualHitPct - avgPredictedPct) * 10) / 10;
    bins.push({
      bucket: `${lowPct}–${highPct}%`,
      rangeMinPct: lowPct,
      rangeMaxPct: highPct,
      count,
      avgPredictedPct,
      actualHitPct,
      calibrationGapPct,
      lowSampleCaution: count > 0 && count < 30,
    });
  }
  return bins;
}

function computeEceAndMce(bins: ReliabilityBinRow[]): { ecePct: number; mcePct: number } {
  const total = bins.reduce((a, b) => a + b.count, 0);
  if (total === 0) return { ecePct: 0, mcePct: 0 };
  let ece = 0;
  let mce = 0;
  for (const b of bins) {
    if (b.count === 0) continue;
    const gap = Math.abs(b.actualHitPct - b.avgPredictedPct);
    ece += (b.count / total) * gap;
    if (gap > mce) mce = gap;
  }
  return {
    ecePct: Math.round(ece * 100) / 100,
    mcePct: Math.round(mce * 100) / 100,
  };
}

export function computeMulticlassCalibration(
  rows: DiagnosticEvaluationRow[]
): MulticlassCalibrationReport {
  const N = rows.length;
  if (N === 0) {
    return {
      sampleSize: 0,
      dateRange: { start: '', end: '' },
      accuracy1X2Pct: 0,
      multiclassBrier: 0,
      multiclassBrierSum: 0,
      multiclassLogLoss: 0,
      rps: 0,
      eceTopPickPct: 0,
      mceTopPickPct: 0,
      eceAllClassesPct: 0,
      mceAllClassesPct: 0,
      goalMaeHome: 0,
      goalMaeAway: 0,
      poissonDevianceMean: 0,
      goalHuberLoss: 0,
      uncertainty95: {
        accuracyPctCi: [0, 0],
        brierCi: [0, 0],
        logLossCi: [0, 0],
        rpsCi: [0, 0],
        clusteringNote: 'No settled fixtures.',
      },
      classWise: [],
      reliabilityDecilesAllClasses: [],
      reliabilityFivePctBinsTopPick: [],
    };
  }

  let accSum = 0;
  let brierSum = 0;
  let logLossSum = 0;
  let rpsSum = 0;
  let maeH = 0;
  let maeA = 0;
  let poiDevSum = 0;
  let huberSum = 0;

  const accRows: Array<{ date: string; value: number }> = [];
  const brierRows: Array<{ date: string; value: number }> = [];
  const llRows: Array<{ date: string; value: number }> = [];
  const rpsRows: Array<{ date: string; value: number }> = [];

  const allClassPts: Array<{ prob: number; hit: number }> = [];
  const topPickPts: Array<{ prob: number; hit: number }> = [];
  const hPts: Array<{ prob: number; hit: number; ll: number }> = [];
  const dPts: Array<{ prob: number; hit: number; ll: number }> = [];
  const aPts: Array<{ prob: number; hit: number; ll: number }> = [];

  let minDate = rows[0].date;
  let maxDate = rows[0].date;

  for (const r of rows) {
    if (r.date < minDate) minDate = r.date;
    if (r.date > maxDate) maxDate = r.date;

    const yH = r.homeGoals > r.awayGoals ? 1 : 0;
    const yD = r.homeGoals === r.awayGoals ? 1 : 0;
    const yA = r.awayGoals > r.homeGoals ? 1 : 0;
    const actual: 1 | 2 | 3 = yH ? 1 : yD ? 2 : 3;

    const hit1X2 = r.predictedOutcome === actual ? 1 : 0;
    accSum += hit1X2;
    const b = ((r.probHome - yH) ** 2 + (r.probDraw - yD) ** 2 + (r.probAway - yA) ** 2) / 3;
    brierSum += b;
    const pAct = actual === 1 ? r.probHome : actual === 2 ? r.probDraw : r.probAway;
    const ll = -Math.log(Math.max(1e-6, pAct));
    logLossSum += ll;

    const c1 = r.probHome - yH;
    const c2 = r.probHome + r.probDraw - (yH + yD);
    const rpsVal = 0.5 * (c1 * c1 + c2 * c2);
    rpsSum += rpsVal;

    accRows.push({ date: r.date, value: hit1X2 * 100 });
    brierRows.push({ date: r.date, value: b });
    llRows.push({ date: r.date, value: ll });
    rpsRows.push({ date: r.date, value: rpsVal });

    const topProb = Math.max(r.probHome, r.probDraw, r.probAway);
    topPickPts.push({ prob: topProb, hit: hit1X2 });
    allClassPts.push(
      { prob: r.probHome, hit: yH },
      { prob: r.probDraw, hit: yD },
      { prob: r.probAway, hit: yA }
    );

    hPts.push({
      prob: r.probHome,
      hit: yH,
      ll: -(yH * Math.log(Math.max(1e-6, r.probHome)) + (1 - yH) * Math.log(Math.max(1e-6, 1 - r.probHome))),
    });
    dPts.push({
      prob: r.probDraw,
      hit: yD,
      ll: -(yD * Math.log(Math.max(1e-6, r.probDraw)) + (1 - yD) * Math.log(Math.max(1e-6, 1 - r.probDraw))),
    });
    aPts.push({
      prob: r.probAway,
      hit: yA,
      ll: -(yA * Math.log(Math.max(1e-6, r.probAway)) + (1 - yA) * Math.log(Math.max(1e-6, 1 - r.probAway))),
    });

    const errH = Math.abs(r.expectedHomeGoals - r.homeGoals);
    const errA = Math.abs(r.expectedAwayGoals - r.awayGoals);
    maeH += errH;
    maeA += errA;

    const dev = (y: number, lam: number) =>
      2 * ((y > 0 ? y * Math.log(y / Math.max(1e-6, lam)) : 0) - (y - lam));
    poiDevSum += 0.5 * (dev(r.homeGoals, r.expectedHomeGoals) + dev(r.awayGoals, r.expectedAwayGoals));

    const huber = (e: number) => (e <= 1 ? 0.5 * e * e : e - 0.5);
    huberSum += 0.5 * (huber(errH) + huber(errA));
  }

  const decileEdges = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  const fivePctEdges = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100];
  const reliabilityDecilesAllClasses = buildReliabilityBins(allClassPts, decileEdges);
  const reliabilityFivePctBinsTopPick = buildReliabilityBins(topPickPts, fivePctEdges);
  const topFullBins = buildReliabilityBins(topPickPts, decileEdges);

  const eceAll = computeEceAndMce(reliabilityDecilesAllClasses);
  const eceTop = computeEceAndMce(topFullBins);

  const summarizeClass = (
    label: ClassCalibrationMetric['label'],
    pts: Array<{ prob: number; hit: number; ll: number }>
  ): ClassCalibrationMetric => {
    const avgP = (pts.reduce((a, b) => a + b.prob, 0) / pts.length) * 100;
    const obs = (pts.reduce((a, b) => a + b.hit, 0) / pts.length) * 100;
    const brier = pts.reduce((a, b) => a + (b.prob - b.hit) ** 2, 0) / pts.length;
    const ll = pts.reduce((a, b) => a + b.ll, 0) / pts.length;
    return {
      label,
      count: pts.length,
      avgPredictedPct: Math.round(avgP * 100) / 100,
      observedRatePct: Math.round(obs * 100) / 100,
      calibrationGapPct: Math.round((obs - avgP) * 100) / 100,
      brier: Math.round(brier * 100000) / 100000,
      logLoss: Math.round(ll * 100000) / 100000,
    };
  };

  const accCi = deterministicDateClusterBootstrapCi(accRows);
  const bCi = deterministicDateClusterBootstrapCi(brierRows);
  const llCi = deterministicDateClusterBootstrapCi(llRows);
  const rpsCi = deterministicDateClusterBootstrapCi(rpsRows);

  const bMean = brierSum / N;
  return {
    sampleSize: N,
    dateRange: { start: minDate, end: maxDate },
    accuracy1X2Pct: Math.round((accSum / N) * 10000) / 100,
    multiclassBrier: Math.round(bMean * 100000) / 100000,
    multiclassBrierSum: Math.round(bMean * 3 * 100000) / 100000,
    multiclassLogLoss: Math.round((logLossSum / N) * 100000) / 100000,
    rps: Math.round((rpsSum / N) * 100000) / 100000,
    eceTopPickPct: eceTop.ecePct,
    mceTopPickPct: eceTop.mcePct,
    eceAllClassesPct: eceAll.ecePct,
    mceAllClassesPct: eceAll.mcePct,
    goalMaeHome: Math.round((maeH / N) * 1000) / 1000,
    goalMaeAway: Math.round((maeA / N) * 1000) / 1000,
    poissonDevianceMean: Math.round((poiDevSum / N) * 1000) / 1000,
    goalHuberLoss: Math.round((huberSum / N) * 1000) / 1000,
    uncertainty95: {
      accuracyPctCi: [Math.round(accCi[0] * 100) / 100, Math.round(accCi[1] * 100) / 100],
      brierCi: [Math.round(bCi[0] * 100000) / 100000, Math.round(bCi[1] * 100000) / 100000],
      logLossCi: [Math.round(llCi[0] * 100000) / 100000, Math.round(llCi[1] * 100000) / 100000],
      rpsCi: [Math.round(rpsCi[0] * 100000) / 100000, Math.round(rpsCi[1] * 100000) / 100000],
      clusteringNote: 'Matchday date-clustered bootstrap 95% confidence intervals.',
    },
    classWise: [
      summarizeClass('Home Win (1)', hPts),
      summarizeClass('Draw (X)', dPts),
      summarizeClass('Away Win (2)', aPts),
    ],
    reliabilityDecilesAllClasses,
    reliabilityFivePctBinsTopPick,
  };
}

export function computeLeagueEvaluations(rows: DiagnosticEvaluationRow[]): LeagueEvaluationRow[] {
  const byLeague = new Map<string, DiagnosticEvaluationRow[]>();
  for (const r of rows) {
    const arr = byLeague.get(r.league) || [];
    arr.push(r);
    byLeague.set(r.league, arr);
  }

  const out: LeagueEvaluationRow[] = [];
  for (const [league, lRows] of byLeague.entries()) {
    const cal = computeMulticlassCalibration(lRows);
    const N = lRows.length;
    let hWins = 0, draws = 0, aWins = 0;
    let xgH = 0, actH = 0, xgA = 0, actA = 0;
    let o25Pred = 0, o25Hit = 0, bttsPred = 0, bttsHit = 0;
    const seasonsSet = new Set<string>();
    for (const r of lRows) {
      seasonsSet.add(r.seasonTag);
      if (r.homeGoals > r.awayGoals) hWins++;
      else if (r.homeGoals === r.awayGoals) draws++;
      else aWins++;
      xgH += r.expectedHomeGoals;
      actH += r.homeGoals;
      xgA += r.expectedAwayGoals;
      actA += r.awayGoals;
      o25Pred += r.probOver25 * 100;
      if (r.homeGoals + r.awayGoals > 2.5) o25Hit++;
      bttsPred += r.probBtts * 100;
      if (r.homeGoals > 0 && r.awayGoals > 0) bttsHit++;
    }
    const o25P = o25Pred / N;
    const o25H = (o25Hit / N) * 100;
    const bttsP = bttsPred / N;
    const bttsH = (bttsHit / N) * 100;
    out.push({
      league,
      leagueKey: lRows[0].leagueKey,
      seasonsPresent: Array.from(seasonsSet).sort(),
      sampleSize: N,
      accuracy1X2Pct: cal.accuracy1X2Pct,
      homeWinRatePct: Math.round((hWins / N) * 1000) / 10,
      drawRatePct: Math.round((draws / N) * 1000) / 10,
      awayWinRatePct: Math.round((aWins / N) * 1000) / 10,
      brier1X2: cal.multiclassBrier,
      logLoss1X2: cal.multiclassLogLoss,
      rps: cal.rps,
      avgXgHome: Math.round((xgH / N) * 100) / 100,
      avgActualGoalsHome: Math.round((actH / N) * 100) / 100,
      avgXgAway: Math.round((xgA / N) * 100) / 100,
      avgActualGoalsAway: Math.round((actA / N) * 100) / 100,
      maeHome: cal.goalMaeHome,
      maeAway: cal.goalMaeAway,
      over25PredAvgPct: Math.round(o25P * 10) / 10,
      over25ActualHitPct: Math.round(o25H * 10) / 10,
      over25CalGapPct: Math.round((o25H - o25P) * 10) / 10,
      bttsPredAvgPct: Math.round(bttsP * 10) / 10,
      bttsActualHitPct: Math.round(bttsH * 10) / 10,
      bttsCalGapPct: Math.round((bttsH - bttsP) * 10) / 10,
      brierCi95: cal.uncertainty95.brierCi,
      lowSampleCaution: N < 50,
    });
  }

  return out.sort((a, b) => {
    const idxA = LEAGUE_DICT.findIndex(l => l.displayName === a.league);
    const idxB = LEAGUE_DICT.findIndex(l => l.displayName === b.league);
    return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
  });
}

export function computeSeasonEvaluations(rows: DiagnosticEvaluationRow[]): SeasonEvaluationRow[] {
  const seasons = Array.from(new Set(rows.map(r => r.seasonTag))).sort();
  const labelFor = (s: string) =>
    s.length === 4 ? `20${s.slice(0, 2)}/${s.slice(2, 4)}` : s;

  const list: SeasonEvaluationRow[] = seasons.map(s => {
    const subset = rows.filter(r => r.seasonTag === s);
    const cal = computeMulticlassCalibration(subset);
    return {
      season: s,
      label: labelFor(s),
      sampleSize: subset.length,
      dateRange: cal.dateRange,
      accuracy1X2Pct: cal.accuracy1X2Pct,
      brier1X2: cal.multiclassBrier,
      logLoss1X2: cal.multiclassLogLoss,
      rps: cal.rps,
      ecePct: cal.eceAllClassesPct,
    };
  });

  if (seasons.length > 1) {
    const calAll = computeMulticlassCalibration(rows);
    list.push({
      season: 'COMBINED',
      label: 'All Seasons Combined',
      sampleSize: rows.length,
      dateRange: calAll.dateRange,
      accuracy1X2Pct: calAll.accuracy1X2Pct,
      brier1X2: calAll.multiclassBrier,
      logLoss1X2: calAll.multiclassLogLoss,
      rps: calAll.rps,
      ecePct: calAll.eceAllClassesPct,
    });
  }
  return list;
}

export interface RollingPerformanceWindow {
  windowLabel: '30 Days' | '90 Days' | '180 Days' | 'Season' | 'All-Time';
  startDate: string;
  endDate: string;
  sampleSize: number;
  accuracy1X2Pct: number;
  brier1X2: number;
  logLoss1X2: number;
  rps: number;
  ecePct: number;
  goalMaeHome: number;
  goalMaeAway: number;
  deteriorationStatus: 'HEALTHY' | 'WATCH' | 'DEGRADED' | 'INSUFFICIENT_DATA';
  statusExplanation: string;
}

export function computeRollingPerformanceWindows(rows: DiagnosticEvaluationRow[]): RollingPerformanceWindow[] {
  if (rows.length === 0) return [];
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const latestDate = sorted[sorted.length - 1].date;
  const latestMs = Date.parse(latestDate + 'T00:00:00Z');

  const getWindowRows = (days: number) => {
    if (days <= 0) return sorted;
    const cutoffMs = latestMs - days * 86400000;
    return sorted.filter(r => Date.parse(r.date + 'T00:00:00Z') >= cutoffMs);
  };

  const allTimeCal = computeMulticlassCalibration(sorted);
  const baselineBrier = allTimeCal.multiclassBrier;
  const baselineLogLoss = allTimeCal.multiclassLogLoss;

  const makeWindow = (
    label: RollingPerformanceWindow['windowLabel'],
    subRows: DiagnosticEvaluationRow[],
    daysSpan: number
  ): RollingPerformanceWindow => {
    const cal = computeMulticlassCalibration(subRows);
    const startDate = subRows.length > 0 ? subRows[0].date : latestDate;
    const endDate = subRows.length > 0 ? subRows[subRows.length - 1].date : latestDate;

    let status: RollingPerformanceWindow['deteriorationStatus'] = 'HEALTHY';
    let explanation = 'Model metrics remain stable relative to baseline history.';

    if (subRows.length < 25 && daysSpan <= 90) {
      status = 'INSUFFICIENT_DATA';
      explanation = `Insufficient sample size (N=${subRows.length}) within the ${label} window for robust deterioration testing.`;
    } else if (cal.multiclassBrier > baselineBrier + 0.015 || cal.multiclassLogLoss > baselineLogLoss + 0.08) {
      status = 'DEGRADED';
      explanation = `Significant metric deterioration detected: Brier score increased by ${(cal.multiclassBrier - baselineBrier).toFixed(4)} vs baseline.`;
    } else if (cal.multiclassBrier > baselineBrier + 0.008 || cal.multiclassLogLoss > baselineLogLoss + 0.04) {
      status = 'WATCH';
      explanation = `Slight upward drift in Brier score (${(cal.multiclassBrier - baselineBrier).toFixed(4)}); monitor closely.`;
    }

    return {
      windowLabel: label,
      startDate,
      endDate,
      sampleSize: subRows.length,
      accuracy1X2Pct: cal.accuracy1X2Pct,
      brier1X2: cal.multiclassBrier,
      logLoss1X2: cal.multiclassLogLoss,
      rps: cal.rps,
      ecePct: cal.eceAllClassesPct,
      goalMaeHome: cal.goalMaeHome,
      goalMaeAway: cal.goalMaeAway,
      deteriorationStatus: status,
      statusExplanation: explanation,
    };
  };

  return [
    makeWindow('30 Days', getWindowRows(30), 30),
    makeWindow('90 Days', getWindowRows(90), 90),
    makeWindow('180 Days', getWindowRows(180), 180),
    makeWindow('Season', sorted.filter(r => r.seasonTag === sorted[sorted.length - 1]?.seasonTag), 365),
    makeWindow('All-Time', sorted, 9999),
  ];
}

export interface PromotedAppearanceRow {
  tierGroup: 'First 5 Apps' | 'First 10 Apps' | 'First 15 Apps' | 'Full Season / Established';
  sampleSize: number;
  accuracy1X2Pct: number;
  brier1X2: number;
  logLoss1X2: number;
  goalMae: number;
  over25HitPct: number;
  bttsHitPct: number;
}

export function computePromotedTeamAppearanceEvaluations(rows: DiagnosticEvaluationRow[]): PromotedAppearanceRow[] {
  const appCounts = new Map<string, number>();
  const rowsWithApp = rows.map(r => {
    const sKey = `${r.seasonTag}|${r.leagueKey}`;
    const hKey = `${sKey}|${r.homeTeam}`;
    const aKey = `${sKey}|${r.awayTeam}`;
    const hApps = (appCounts.get(hKey) || 0) + 1;
    const aApps = (appCounts.get(aKey) || 0) + 1;
    appCounts.set(hKey, hApps);
    appCounts.set(aKey, aApps);
    const maxApps = Math.max(hApps, aApps);
    return { row: r, maxApps };
  });

  const getSub = (filterFn: (m: { row: DiagnosticEvaluationRow; maxApps: number }) => boolean, group: PromotedAppearanceRow['tierGroup']): PromotedAppearanceRow => {
    const subRows = rowsWithApp.filter(filterFn).map(x => x.row);
    const cal = computeMulticlassCalibration(subRows);
    const n = Math.max(1, subRows.length);
    const o25Hit = (subRows.filter(r => r.homeGoals + r.awayGoals > 2.5).length / n) * 100;
    const bttsHit = (subRows.filter(r => r.homeGoals > 0 && r.awayGoals > 0).length / n) * 100;
    return {
      tierGroup: group,
      sampleSize: subRows.length,
      accuracy1X2Pct: cal.accuracy1X2Pct,
      brier1X2: cal.multiclassBrier,
      logLoss1X2: cal.multiclassLogLoss,
      goalMae: Math.round(((cal.goalMaeHome + cal.goalMaeAway) / 2) * 100) / 100,
      over25HitPct: Math.round(o25Hit * 10) / 10,
      bttsHitPct: Math.round(bttsHit * 10) / 10,
    };
  };

  return [
    getSub(x => (x.row.isPromotedHome || x.row.isPromotedAway) && x.maxApps <= 5, 'First 5 Apps'),
    getSub(x => (x.row.isPromotedHome || x.row.isPromotedAway) && x.maxApps > 5 && x.maxApps <= 10, 'First 10 Apps'),
    getSub(x => (x.row.isPromotedHome || x.row.isPromotedAway) && x.maxApps > 10 && x.maxApps <= 15, 'First 15 Apps'),
    getSub(x => !x.row.isPromotedHome && !x.row.isPromotedAway, 'Full Season / Established'),
  ];
}

export function computeSubgroupEvaluations(rows: DiagnosticEvaluationRow[]): SubgroupEvaluationRow[] {
  const summarize = (
    group: string,
    subgroup: string,
    subRows: DiagnosticEvaluationRow[]
  ): SubgroupEvaluationRow => {
    const cal = computeMulticlassCalibration(subRows);
    const n = Math.max(1, subRows.length);
    const o25Hit = (subRows.filter(r => r.homeGoals + r.awayGoals > 2.5).length / n) * 100;
    const o25Pred = (subRows.reduce((a, b) => a + b.probOver25, 0) / n) * 100;
    return {
      group,
      subgroup,
      sampleSize: subRows.length,
      accuracy1X2Pct: cal.accuracy1X2Pct,
      brier1X2: cal.multiclassBrier,
      logLoss1X2: cal.multiclassLogLoss,
      rps: cal.rps,
      over25HitPct: Math.round(o25Hit * 10) / 10,
      over25PredPct: Math.round(o25Pred * 10) / 10,
    };
  };

  return [
    summarize(
      'Team Status',
      'Promoted Team Involved',
      rows.filter(r => r.isPromotedHome || r.isPromotedAway)
    ),
    summarize(
      'Team Status',
      'Established Clubs Only',
      rows.filter(r => !r.isPromotedHome && !r.isPromotedAway)
    ),
    summarize(
      'Expected Goals Range',
      'Low Tempo (λ Total < 2.3)',
      rows.filter(r => r.expectedHomeGoals + r.expectedAwayGoals < 2.3)
    ),
    summarize(
      'Expected Goals Range',
      'Balanced Tempo (2.3 – 2.9)',
      rows.filter(r => {
        const t = r.expectedHomeGoals + r.expectedAwayGoals;
        return t >= 2.3 && t < 2.9;
      })
    ),
    summarize(
      'Expected Goals Range',
      'High Tempo (λ Total ≥ 2.9)',
      rows.filter(r => r.expectedHomeGoals + r.expectedAwayGoals >= 2.9)
    ),
  ];
}

function getRealMarketOdds(
  row: DiagnosticEvaluationRow,
  market: string
): { odds: number; source: string } | null {
  const isSynthetic1X2 =
    row.odds.source === 'Estimated' || row.odds.source === 'Model Fair + 5% Vig';
  if (!isSynthetic1X2) {
    if (market === 'HOME_WIN' && row.odds.home > 1.01) return { odds: row.odds.home, source: row.odds.source };
    if (market === 'DRAW' && row.odds.draw > 1.01) return { odds: row.odds.draw, source: row.odds.source };
    if (market === 'AWAY_WIN' && row.odds.away > 1.01) return { odds: row.odds.away, source: row.odds.source };
  }
  const ou = row.bookmakerMarkets?.ou25;
  if (ou) {
    if (market === 'OVER_25' && ou.over > 1.01) return { odds: ou.over, source: ou.source };
    if (market === 'UNDER_25' && ou.under > 1.01) return { odds: ou.under, source: ou.source };
  }
  const ah = row.bookmakerMarkets?.asianHandicap;
  if (ah) {
    if (ah.line === -0.5 && market === 'AH_H_M05') return { odds: ah.home, source: ah.source };
    if (ah.line === -0.5 && market === 'AH_A_P05') return { odds: ah.away, source: ah.source };
    if (ah.line === 0 && market === 'AH_H_00') return { odds: ah.home, source: ah.source };
    if (ah.line === 0 && market === 'AH_A_00') return { odds: ah.away, source: ah.source };
    if (ah.line === -1.5 && market === 'AH_H_M15') return { odds: ah.home, source: ah.source };
    if (ah.line === -1.5 && market === 'AH_A_P15') return { odds: ah.away, source: ah.source };
  }
  return null;
}

export function computeAllMarketEvaluations(
  rows: DiagnosticEvaluationRow[]
): MarketEvaluationRow[] {
  const results: MarketEvaluationRow[] = [];

  for (const mSpec of DIAGNOSTIC_MARKET_LIST) {
    const code = mSpec.code;
    const isOrderOnly = code.startsWith('1UP_') || code.startsWith('2UP_') || code === 'FG_HOME';
    const isHt = code.startsWith('HT_');
    const isStats = code.startsWith('CORNERS_') || code.startsWith('CARDS_');
    const basis: MarketEvaluationRow['evaluationBasis'] = isOrderOnly
      ? 'UNAVAILABLE_LIVE_ORDER'
      : isHt
      ? 'HT_SCORELINE'
      : isStats
      ? 'MATCH_STATS'
      : 'FT_SCORELINE';

    if (isOrderOnly) {
      results.push({
        market: code,
        category: mSpec.category,
        evaluationBasis: basis,
        settledCount: 0,
        wonCount: 0,
        lostCount: 0,
        pushCount: 0,
        winRatePct: 0,
        pushRatePct: 0,
        avgPredictedPct: 0,
        calibrationErrorPct: 0,
        brier: null,
        logLoss: null,
        avgModelFairOdds: null,
        realOddsCount: 0,
        avgRealBookmakerOdds: null,
        realOddsRoiPct: null,
        realOddsSourceNote:
          'Requires minute-by-minute goal sequence timestamps unavailable in Football-Data CSVs.',
        wilsonCi95: [0, 0],
        lowSampleCaution: true,
      });
      continue;
    }

    let wonCount = 0;
    let lostCount = 0;
    let pushCount = 0;
    let predSumNoPush = 0;
    let brierSum = 0;
    let logLossSum = 0;
    let fairOddsSum = 0;

    let realOddsCount = 0;
    let realOddsSum = 0;
    let realReturnSum = 0;
    const realSources = new Set<string>();

    for (const r of rows) {
      const pRaw = r.marketProbs[code];
      if (typeof pRaw !== 'number' || !Number.isFinite(pRaw)) continue;
      const pPush = r.marketPushProbs[code] ?? 0;

      const totalCorners =
        r.homeCorners !== undefined && r.awayCorners !== undefined
          ? r.homeCorners + r.awayCorners
          : null;
      const settled = settleMarketOnScoreline(r.homeGoals, r.awayGoals, code, {
        htHomeGoals: r.htHomeGoals ?? null,
        htAwayGoals: r.htAwayGoals ?? null,
        totalCorners,
        totalCards: r.totalCards ?? null,
      });

      if (settled === 'UNSUPPORTED') continue;
      if (settled === 'PUSH') {
        pushCount++;
        const realOdd = getRealMarketOdds(r, code);
        if (realOdd) {
          realOddsCount++;
          realOddsSum += realOdd.odds;
          realReturnSum += 1.0; // Refund stake
          realSources.add(realOdd.source);
        }
        continue;
      }

      const y = settled === 'WON' ? 1 : 0;
      if (y === 1) wonCount++;
      else lostCount++;

      // Conditional win probability given non-push (exact for DNB/AH 0.0 when push outcome excluded)
      const nonPushMass = Math.max(1e-6, 1 - pPush);
      const pCond = Math.max(1e-6, Math.min(1 - 1e-6, pRaw / nonPushMass));

      predSumNoPush += pCond;
      brierSum += (pCond - y) ** 2;
      logLossSum += -(y * Math.log(pCond) + (1 - y) * Math.log(1 - pCond));
      fairOddsSum += 1 / Math.max(0.02, pCond);

      const realOdd = getRealMarketOdds(r, code);
      if (realOdd) {
        realOddsCount++;
        realOddsSum += realOdd.odds;
        realReturnSum += y === 1 ? realOdd.odds : 0;
        realSources.add(realOdd.source);
      }
    }

    const decided = wonCount + lostCount;
    const settledCount = decided + pushCount;
    const winRatePct = decided > 0 ? Math.round((wonCount / decided) * 1000) / 10 : 0;
    const pushRatePct = settledCount > 0 ? Math.round((pushCount / settledCount) * 1000) / 10 : 0;
    const avgPredictedPct =
      decided > 0 ? Math.round((predSumNoPush / decided) * 1000) / 10 : 0;
    const calibrationErrorPct = Math.round((winRatePct - avgPredictedPct) * 10) / 10;

    results.push({
      market: code,
      category: mSpec.category,
      evaluationBasis: basis,
      settledCount,
      wonCount,
      lostCount,
      pushCount,
      winRatePct,
      pushRatePct,
      avgPredictedPct,
      calibrationErrorPct,
      brier: decided > 0 ? Math.round((brierSum / decided) * 100000) / 100000 : null,
      logLoss: decided > 0 ? Math.round((logLossSum / decided) * 100000) / 100000 : null,
      avgModelFairOdds: decided > 0 ? Math.round((fairOddsSum / decided) * 100) / 100 : null,
      realOddsCount,
      avgRealBookmakerOdds:
        realOddsCount > 0 ? Math.round((realOddsSum / realOddsCount) * 100) / 100 : null,
      realOddsRoiPct:
        realOddsCount > 0
          ? Math.round(((realReturnSum - realOddsCount) / realOddsCount) * 1000) / 10
          : null,
      realOddsSourceNote:
        realOddsCount > 0
          ? `Real pre-match odds (${Array.from(realSources).join('/')})`
          : 'No real historical market odds in CSV',
      wilsonCi95: wilsonCi95(wonCount, decided),
      lowSampleCaution: decided < 30,
    });
  }

  return results;
}

export function verifyMarketProbabilityConsistency(
  rows: DiagnosticEvaluationRow[]
): ConsistencyCheckReport {
  let max1X2 = 0;
  let maxO25 = 0;
  let maxBtts = 0;
  let maxDc1X = 0;
  let maxDcX2 = 0;
  let maxDc12 = 0;
  let max15x15Err = 0;

  const sample = rows.slice(0, 400);
  for (const r of sample) {
    const fakeMatch: Match = {
      id: r.id,
      date: r.date,
      league: r.league,
      homeTeam: r.homeTeam,
      awayTeam: r.awayTeam,
      homeGoalsPred: r.expectedHomeGoals,
      awayGoalsPred: r.expectedAwayGoals,
      scorePred1: '1-0',
      scorePred2: '1-1',
      homeGoalsPredRounded: Math.round(r.expectedHomeGoals),
      awayGoalsPredRounded: Math.round(r.expectedAwayGoals),
      outcomePred: r.predictedOutcome,
      realHomeGoals: r.homeGoals,
      realAwayGoals: r.awayGoals,
      realScore: `${r.homeGoals}-${r.awayGoals}`,
      status: 'FINISHED',
      odds: { home: r.odds.home, draw: r.odds.draw, away: r.odds.away },
      probabilities: {
        homeWin: r.probHome * 100,
        draw: r.probDraw * 100,
        awayWin: r.probAway * 100,
        over25: r.probOver25 * 100,
        btts: r.probBtts * 100,
      },
    };
    const mkts = computeMatchMarkets(fakeMatch);
    const fullGroups = computeFullMatchMarkets(fakeMatch);
    const bttsNoSel = fullGroups.flatMap(g => g.selections).find(s => s.code === 'BTTS_NO');
    const m15 = computeFull15x15ScoreMatrix({
      lambdaHome: r.expectedHomeGoals,
      lambdaAway: r.expectedAwayGoals,
      targetProbs: {
        homeWin: r.probHome * 100,
        draw: r.probDraw * 100,
        awayWin: r.probAway * 100,
      },
    });

    max1X2 = Math.max(max1X2, Math.abs(mkts.homeWin + mkts.draw + mkts.awayWin - 100));
    maxO25 = Math.max(maxO25, Math.abs(mkts.over25 + mkts.under25 - 100));
    if (bttsNoSel) {
      maxBtts = Math.max(maxBtts, Math.abs(mkts.btts + bttsNoSel.prob - 100));
    }
    maxDc1X = Math.max(maxDc1X, Math.abs(mkts.dc1X - (mkts.homeWin + mkts.draw)));
    maxDcX2 = Math.max(maxDcX2, Math.abs(mkts.dcX2 - (mkts.draw + mkts.awayWin)));
    maxDc12 = Math.max(maxDc12, Math.abs(mkts.dc12 - (mkts.homeWin + mkts.awayWin)));
    max15x15Err = Math.max(max15x15Err, Math.abs(m15.totalMass - 1));
  }

  return {
    checkedMatches: sample.length,
    max1X2SumErrorPct: Math.round(max1X2 * 1000) / 1000,
    maxOver25ComplementErrorPct: Math.round(maxO25 * 1000) / 1000,
    maxBttsComplementErrorPct: Math.round(maxBtts * 1000) / 1000,
    maxDc1XIdentityErrorPct: Math.round(maxDc1X * 1000) / 1000,
    maxDcX2IdentityErrorPct: Math.round(maxDcX2 * 1000) / 1000,
    maxDc12IdentityErrorPct: Math.round(maxDc12 * 1000) / 1000,
    max15x15NormError: Number(max15x15Err.toExponential(2)),
    passed:
      max1X2 <= 0.3 &&
      maxO25 <= 0.2 &&
      maxBtts <= 0.2 &&
      maxDc1X <= 0.3 &&
      maxDcX2 <= 0.3 &&
      maxDc12 <= 0.3 &&
      max15x15Err < 1e-9,
  };
}

export function computeConfidenceTierEvaluations(rows: DiagnosticEvaluationRow[]): {
  threePillarTiers: ConfidenceTierRow[];
  threePillarMonotonic: boolean;
  maxProbBands: ConfidenceTierRow[];
  maxProbMonotonic: boolean;
  safetyTiers: ConfidenceTierRow[];
} {
  const evalGroup = (
    tier: string,
    group: ConfidenceTierRow['group'],
    subset: Array<{
      predProb: number;
      hit: number;
      realOdds: number | null;
      edgePct: number | null;
    }>
  ): ConfidenceTierRow => {
    const n = subset.length;
    if (n === 0) {
      return {
        tier,
        group,
        count: 0,
        avgPredictedPct: 0,
        actualHitPct: 0,
        calibrationGapPct: 0,
        brier: 0,
        logLoss: 0,
        realOddsCount: 0,
        avgBookmakerOdds: null,
        avgValueEdgePct: null,
        flatRoiPct: null,
      };
    }
    const avgP = (subset.reduce((a, b) => a + b.predProb, 0) / n) * 100;
    const hitP = (subset.reduce((a, b) => a + b.hit, 0) / n) * 100;
    const brier = subset.reduce((a, b) => a + (b.predProb - b.hit) ** 2, 0) / n;
    const ll =
      subset.reduce(
        (a, b) =>
          a -
          (b.hit * Math.log(Math.max(1e-6, b.predProb)) +
            (1 - b.hit) * Math.log(Math.max(1e-6, 1 - b.predProb))),
        0
      ) / n;
    const realItems = subset.filter(s => s.realOdds !== null);
    const realN = realItems.length;
    const avgBookOdds =
      realN > 0 ? Math.round((realItems.reduce((a, b) => a + b.realOdds!, 0) / realN) * 100) / 100 : null;
    const avgEdge =
      realN > 0
        ? Math.round(
            (realItems.reduce((a, b) => a + (b.edgePct ?? 0), 0) / realN) * 10
          ) / 10
        : null;
    const ret = realItems.reduce((a, b) => a + (b.hit === 1 ? b.realOdds! : 0), 0);
    const flatRoiPct = realN > 0 ? Math.round(((ret - realN) / realN) * 1000) / 10 : null;

    return {
      tier,
      group,
      count: n,
      avgPredictedPct: Math.round(avgP * 10) / 10,
      actualHitPct: Math.round(hitP * 10) / 10,
      calibrationGapPct: Math.round((hitP - avgP) * 10) / 10,
      brier: Math.round(brier * 100000) / 100000,
      logLoss: Math.round(ll * 100000) / 100000,
      realOddsCount: realN,
      avgBookmakerOdds: avgBookOdds,
      avgValueEdgePct: avgEdge,
      flatRoiPct,
    };
  };

  const toItem = (r: DiagnosticEvaluationRow) => {
    const actual: 1 | 2 | 3 =
      r.homeGoals > r.awayGoals ? 1 : r.homeGoals === r.awayGoals ? 2 : 3;
    const maxP = Math.max(r.probHome, r.probDraw, r.probAway);
    const hit = r.predictedOutcome === actual ? 1 : 0;
    const isSynthetic = r.odds.source === 'Estimated' || r.odds.source === 'Model Fair + 5% Vig';
    const pickedOdds = !isSynthetic
      ? r.predictedOutcome === 1
        ? r.odds.home
        : r.predictedOutcome === 2
        ? r.odds.draw
        : r.odds.away
      : null;
    const edgePct =
      pickedOdds && pickedOdds > 1.01 ? (maxP - 1 / pickedOdds) * 100 : null;
    return { predProb: maxP, hit, realOdds: pickedOdds, edgePct };
  };

  const tpOrder: ThreePillarMatchAnalysis['confidenceTier'][] = [
    'HIGH_CONVICTION',
    'SOLID_EDGE',
    'BALANCED',
    'HIGH_VARIANCE',
  ];
  const threePillarTiers = tpOrder.map(tier =>
    evalGroup(
      tier,
      'THREE_PILLAR',
      rows.filter(r => r.threePillarTier === tier).map(toItem)
    )
  );

  // Monotonicity check across non-empty Three-Pillar tiers (HIGH_CONVICTION >= SOLID_EDGE >= BALANCED >= HIGH_VARIANCE)
  const nonEmptyTp = threePillarTiers.filter(t => t.count >= 20);
  let threePillarMonotonic = true;
  for (let i = 1; i < nonEmptyTp.length; i++) {
    if (nonEmptyTp[i].actualHitPct > nonEmptyTp[i - 1].actualHitPct + 0.5) {
      threePillarMonotonic = false;
    }
  }

  const maxProbBands: ConfidenceTierRow[] = [
    evalGroup(
      '65%+ Confidence',
      'MAX_PROB_BAND',
      rows.filter(r => Math.max(r.probHome, r.probDraw, r.probAway) >= 0.65).map(toItem)
    ),
    evalGroup(
      '55–65% Confidence',
      'MAX_PROB_BAND',
      rows
        .filter(r => {
          const m = Math.max(r.probHome, r.probDraw, r.probAway);
          return m >= 0.55 && m < 0.65;
        })
        .map(toItem)
    ),
    evalGroup(
      '45–55% Confidence',
      'MAX_PROB_BAND',
      rows
        .filter(r => {
          const m = Math.max(r.probHome, r.probDraw, r.probAway);
          return m >= 0.45 && m < 0.55;
        })
        .map(toItem)
    ),
    evalGroup(
      '< 45% Confidence',
      'MAX_PROB_BAND',
      rows.filter(r => Math.max(r.probHome, r.probDraw, r.probAway) < 0.45).map(toItem)
    ),
  ];

  const nonEmptyMp = maxProbBands.filter(t => t.count >= 20);
  let maxProbMonotonic = true;
  for (let i = 1; i < nonEmptyMp.length; i++) {
    if (nonEmptyMp[i].actualHitPct > nonEmptyMp[i - 1].actualHitPct + 0.5) {
      maxProbMonotonic = false;
    }
  }

  // Evaluate Safety Tiers on standard Slip markets (O1.5, U3.5, DC 1X, DC X2)
  const safePoolMarkets = ['OVER_15', 'UNDER_35', 'DC_1X', 'DC_X2'];
  const collectSafety = (minP: number, maxP: number) => {
    const items: Array<{ predProb: number; hit: number; realOdds: number | null; edgePct: number | null }> = [];
    for (const r of rows) {
      let bestCode = '';
      let bestP = -1;
      for (const code of safePoolMarkets) {
        const p = r.marketProbs[code] ?? 0;
        if (p > bestP) {
          bestP = p;
          bestCode = code;
        }
      }
      if (bestP >= minP && bestP < maxP) {
        const res = settleMarketOnScoreline(r.homeGoals, r.awayGoals, bestCode);
        if (res === 'WON' || res === 'LOST') {
          items.push({ predProb: bestP, hit: res === 'WON' ? 1 : 0, realOdds: null, edgePct: null });
        }
      }
    }
    return items;
  };

  const safetyTiers: ConfidenceTierRow[] = [
    evalGroup('ULTRA_LOCK (≥88%)', 'SAFETY_TIER', collectSafety(0.88, 1.01)),
    evalGroup('BANKER (75–88%)', 'SAFETY_TIER', collectSafety(0.75, 0.88)),
    evalGroup('SOLID (64–75%)', 'SAFETY_TIER', collectSafety(0.64, 0.75)),
  ];

  return {
    threePillarTiers,
    threePillarMonotonic,
    maxProbBands,
    maxProbMonotonic,
    safetyTiers,
  };
}

export function computeBookmakerBenchmark(
  rows: DiagnosticEvaluationRow[]
): FullDiagnosticsOverview['bookmakerBenchmark'] {
  const evalBook = (
    bookmaker: BookmakerComparisonRow['bookmaker'],
    extract: (r: DiagnosticEvaluationRow) => { home: number; draw: number; away: number } | undefined
  ): BookmakerComparisonRow => {
    let common = 0;
    let excluded = 0;
    let overroundSum = 0;
    let mAcc = 0, bAcc = 0;
    let mBrier = 0, bBrier = 0;
    let mLL = 0, bLL = 0;
    let mRps = 0, bRps = 0;

    const seasonAcc = new Map<
      string,
      { n: number; mB: number; bB: number; mL: number; bL: number }
    >();

    for (const r of rows) {
      const bm = extract(r);
      if (!bm || bm.home <= 1.01 || bm.draw <= 1.01 || bm.away <= 1.01) {
        excluded++;
        continue;
      }
      const invH = 1 / bm.home;
      const invD = 1 / bm.draw;
      const invA = 1 / bm.away;
      const invSum = invH + invD + invA;
      if (invSum <= 0.9 || invSum >= 1.35) {
        excluded++;
        continue;
      }

      const qH = invH / invSum;
      const qD = invD / invSum;
      const qA = invA / invSum;

      const yH = r.homeGoals > r.awayGoals ? 1 : 0;
      const yD = r.homeGoals === r.awayGoals ? 1 : 0;
      const yA = r.awayGoals > r.homeGoals ? 1 : 0;
      const actual: 1 | 2 | 3 = yH ? 1 : yD ? 2 : 3;

      const bookPred: 1 | 2 | 3 = qH >= qA && qH >= qD ? 1 : qA >= qH && qA >= qD ? 3 : 2;
      if (r.predictedOutcome === actual) mAcc++;
      if (bookPred === actual) bAcc++;

      const mb = ((r.probHome - yH) ** 2 + (r.probDraw - yD) ** 2 + (r.probAway - yA) ** 2) / 3;
      const bb = ((qH - yH) ** 2 + (qD - yD) ** 2 + (qA - yA) ** 2) / 3;
      const ml = -Math.log(Math.max(1e-6, actual === 1 ? r.probHome : actual === 2 ? r.probDraw : r.probAway));
      const bl = -Math.log(Math.max(1e-6, actual === 1 ? qH : actual === 2 ? qD : qA));

      const mc1 = r.probHome - yH;
      const mc2 = r.probHome + r.probDraw - (yH + yD);
      const mr = 0.5 * (mc1 * mc1 + mc2 * mc2);
      const bc1 = qH - yH;
      const bc2 = qH + qD - (yH + yD);
      const br = 0.5 * (bc1 * bc1 + bc2 * bc2);

      common++;
      overroundSum += (invSum - 1) * 100;
      mBrier += mb;
      bBrier += bb;
      mLL += ml;
      bLL += bl;
      mRps += mr;
      bRps += br;

      const sRec = seasonAcc.get(r.seasonTag) || { n: 0, mB: 0, bB: 0, mL: 0, bL: 0 };
      sRec.n++;
      sRec.mB += mb;
      sRec.bB += bb;
      sRec.mL += ml;
      sRec.bL += bl;
      seasonAcc.set(r.seasonTag, sRec);
    }

    const n = Math.max(1, common);
    const mB = common > 0 ? mBrier / n : 0;
    const bB = common > 0 ? bBrier / n : 0;
    const mL = common > 0 ? mLL / n : 0;
    const bL = common > 0 ? bLL / n : 0;
    const mR = common > 0 ? mRps / n : 0;
    const bR = common > 0 ? bRps / n : 0;

    return {
      bookmaker,
      commonMatchesCount: common,
      excludedMissingCount: excluded,
      avgOverroundPct: common > 0 ? Math.round((overroundSum / n) * 100) / 100 : 0,
      modelAccuracyPct: common > 0 ? Math.round((mAcc / n) * 10000) / 100 : 0,
      bookAccuracyPct: common > 0 ? Math.round((bAcc / n) * 10000) / 100 : 0,
      modelBrier: Math.round(mB * 100000) / 100000,
      bookBrier: Math.round(bB * 100000) / 100000,
      brierDelta: Math.round((mB - bB) * 100000) / 100000,
      modelLogLoss: Math.round(mL * 100000) / 100000,
      bookLogLoss: Math.round(bL * 100000) / 100000,
      logLossDelta: Math.round((mL - bL) * 100000) / 100000,
      modelRps: Math.round(mR * 100000) / 100000,
      bookRps: Math.round(bR * 100000) / 100000,
      rpsDelta: Math.round((mR - bR) * 100000) / 100000,
      bySeason: Array.from(seasonAcc.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([season, v]) => ({
          season,
          n: v.n,
          modelBrier: Math.round((v.mB / v.n) * 100000) / 100000,
          bookBrier: Math.round((v.bB / v.n) * 100000) / 100000,
          modelLogLoss: Math.round((v.mL / v.n) * 100000) / 100000,
          bookLogLoss: Math.round((v.bL / v.n) * 100000) / 100000,
        })),
    };
  };

  const pinnacleComp = evalBook('Pinnacle', r => r.bookmakerMarkets?.pinnacle1x2);
  const pinnacleClosingComp = evalBook(
    'Pinnacle Closing',
    r => r.bookmakerMarkets?.pinnacleClosing1x2
  );
  const marketAvgComp = evalBook('Market Avg', r => r.bookmakerMarkets?.marketAvg1x2);
  const marketAvgClosingComp = evalBook(
    'Market Avg Closing',
    r => r.bookmakerMarkets?.marketAvgClosing1x2
  );
  const bet365Comp = evalBook('Bet365', r => r.bookmakerMarkets?.bet3651x2);

  // Honest EV Strategy Simulator (using real Pinnacle when present, fallback real Market Avg/Bet365, never synthetic!)
  const thresholds = [0, 2, 5, 8];
  const evSimulations: EvSimulationRow[] = thresholds.map(thresholdPct => {
    let bets = 0;
    let wins = 0;
    let oddsSum = 0;
    let flatCum = 0;
    let flatPeak = 0;
    let flatMaxDd = 0;

    let kellyBank = 100;
    let kellyPeak = 100;
    let kellyMaxDdPct = 0;

    let clvSum = 0;
    let clvCount = 0;

    for (const r of rows) {
      const bm = r.bookmakerMarkets?.pinnacle1x2 ?? r.bookmakerMarkets?.marketAvg1x2 ?? r.bookmakerMarkets?.bet3651x2;
      if (!bm || bm.home <= 1.01 || bm.draw <= 1.01 || bm.away <= 1.01) continue;

      const evH = (r.probHome * bm.home - 1) * 100;
      const evD = (r.probDraw * bm.draw - 1) * 100;
      const evA = (r.probAway * bm.away - 1) * 100;

      let chosen: 1 | 2 | 3 = 1;
      let chosenEv = evH;
      let chosenOdds = bm.home;
      let chosenProb = r.probHome;
      if (evD > chosenEv) {
        chosen = 2;
        chosenEv = evD;
        chosenOdds = bm.draw;
        chosenProb = r.probDraw;
      }
      if (evA > chosenEv) {
        chosen = 3;
        chosenEv = evA;
        chosenOdds = bm.away;
        chosenProb = r.probAway;
      }

      if (chosenEv < thresholdPct) continue;

      const actual: 1 | 2 | 3 =
        r.homeGoals > r.awayGoals ? 1 : r.homeGoals === r.awayGoals ? 2 : 3;
      const won = actual === chosen;

      bets++;
      oddsSum += chosenOdds;
      if (won) wins++;

      flatCum += won ? chosenOdds - 1 : -1;
      if (flatCum > flatPeak) flatPeak = flatCum;
      const dd = flatPeak - flatCum;
      if (dd > flatMaxDd) flatMaxDd = dd;

      // 0.25x Fractional Kelly capped at 5% of bankroll
      const fullKelly = (chosenProb * chosenOdds - 1) / Math.max(0.05, chosenOdds - 1);
      const stakeFrac = Math.max(0, Math.min(0.05, 0.25 * fullKelly));
      const stakeUnits = kellyBank * stakeFrac;
      kellyBank += won ? stakeUnits * (chosenOdds - 1) : -stakeUnits;
      if (kellyBank > kellyPeak) kellyPeak = kellyBank;
      const kDd = ((kellyPeak - kellyBank) / Math.max(1e-6, kellyPeak)) * 100;
      if (kDd > kellyMaxDdPct) kellyMaxDdPct = kDd;

      // Closing Line Value (CLV) vs Pinnacle Closing or Market Avg Closing de-vigged
      const closingBm =
        r.bookmakerMarkets?.pinnacleClosing1x2 ?? r.bookmakerMarkets?.marketAvgClosing1x2;
      if (closingBm && closingBm.home > 1.01 && closingBm.draw > 1.01 && closingBm.away > 1.01) {
        const cInv = 1 / closingBm.home + 1 / closingBm.draw + 1 / closingBm.away;
        const cProb =
          (chosen === 1 ? 1 / closingBm.home : chosen === 2 ? 1 / closingBm.draw : 1 / closingBm.away) /
          cInv;
        const clv = (chosenOdds * cProb - 1) * 100;
        clvSum += clv;
        clvCount++;
      }
    }

    return {
      thresholdPct,
      bookmakerUsed: 'Pinnacle > Market Avg > Bet365 (real pre-match only)',
      betsCount: bets,
      wonCount: wins,
      winRatePct: bets > 0 ? Math.round((wins / bets) * 1000) / 10 : 0,
      avgOdds: bets > 0 ? Math.round((oddsSum / bets) * 100) / 100 : 0,
      flatProfitUnits: Math.round(flatCum * 100) / 100,
      flatRoiPct: bets > 0 ? Math.round((flatCum / bets) * 1000) / 10 : 0,
      flatMaxDrawdownUnits: Math.round(flatMaxDd * 100) / 100,
      kellyQuarterRoiPct: Math.round((kellyBank - 100) * 10) / 10,
      kellyEndingBankrollPct: Math.round(kellyBank * 10) / 10,
      kellyMaxDrawdownPct: Math.round(kellyMaxDdPct * 10) / 10,
      avgClvPct: clvCount > 0 ? Math.round((clvSum / clvCount) * 100) / 100 : null,
      clvSampleSize: clvCount,
    };
  });

  // Compute exact Top-5 26/27 reconciliation stats
  const top5Keys = new Set([
    'ENG-Premier League',
    'ESP-La Liga',
    'ITA-Serie A',
    'GER-Bundesliga',
    'FRA-Ligue 1',
  ]);
  const top5_2627 = rows.filter(r => r.seasonTag === '2627' && top5Keys.has(r.leagueKey));
  const calTop5 = computeMulticlassCalibration(top5_2627);
  const splitIdx = top5_2627.length >= 20 ? Math.floor(top5_2627.length * 0.7) : 0;
  const trailing30 = top5_2627.slice(splitIdx);
  const calTrailing = computeMulticlassCalibration(trailing30);
  const pin2627Count = top5_2627.filter(r => Boolean(r.bookmakerMarkets?.pinnacle1x2)).length;

  return {
    comparisons: [
      pinnacleComp,
      pinnacleClosingComp,
      marketAvgComp,
      marketAvgClosingComp,
      bet365Comp,
    ],
    evSimulations,
    discrepancyReconciliation: {
      top5CurrentSeasonN: calTop5.sampleSize,
      top5CurrentSeasonAccPct: calTop5.accuracy1X2Pct,
      top5CurrentSeasonBrier: calTop5.multiclassBrier,
      top5CurrentSeasonLogLoss: calTop5.multiclassLogLoss,
      top5CurrentSeasonRps: calTop5.rps,
      trailing30PctSliceN: calTrailing.sampleSize,
      trailing30PctSliceSplitDate: trailing30[0]?.date || '',
      trailing30PctSliceAccPct: calTrailing.accuracy1X2Pct,
      trailing30PctSliceBrier: calTrailing.multiclassBrier,
      pinnacle2425_2526CommonN: pinnacleComp.commonMatchesCount,
      pinnacleModelBrier: pinnacleComp.commonMatchesCount > 0 ? pinnacleComp.modelBrier : null,
      pinnacleBookBrier: pinnacleComp.commonMatchesCount > 0 ? pinnacleComp.bookBrier : null,
      pinnacle2627AvailableCount: pin2627Count,
      explanation:
        'Full 2026/27 Top-5 walk-forward (N=' +
        calTop5.sampleSize +
        ') covers every settled matchday from season start, whereas /api/backtest evaluates only the trailing 30% slice (N=' +
        calTrailing.sampleSize +
        ', split ' +
        (trailing30[0]?.date || 'N/A') +
        '). Additionally, Football-Data.co.uk 2026/27 CSVs contain ' +
        pin2627Count +
        ' Pinnacle rows (PSH/PSD/PSA), so Pinnacle benchmarking draws strictly from 2024/25 and 2025/26 common fixtures (N=' +
        pinnacleComp.commonMatchesCount +
        ') while 2026/27 uses Market Avg / Bet365.',
    },
  };
}

/**
 * Controlled paired version comparison on identical historical fixtures, timestamps,
 * training cutoffs, and settlement rules.
 */
export function runControlledModelComparison(
  rawHistory: TaggedHistoryRecord[],
  options?: {
    evalSeasons?: string[];
    targetLeagueKeys?: string[];
    versions?: ModelVersionId[];
    refitStepDays?: number;
  }
): ModelVersionComparisonRow[] {
  const versions: ModelVersionId[] = options?.versions?.length
    ? options.versions
    : ['part1_active', 'pre_part1_baseline', 'independent_poisson', 'temp_scaled_walkforward'];

  const evalMap = new Map<ModelVersionId, DiagnosticEvaluationRow[]>();
  for (const v of versions) {
    evalMap.set(
      v,
      generateWalkForwardEvaluations(rawHistory, {
        evalSeasons: options?.evalSeasons,
        targetLeagueKeys: options?.targetLeagueKeys,
        version: v,
        refitStepDays: options?.refitStepDays ?? 7,
      })
    );
  }

  // Strictly intersect identical fixture IDs across all versions
  const idSets = versions.map(v => new Set((evalMap.get(v) || []).map(r => r.id)));
  const commonIds = Array.from(idSets[0] || []).filter(id => idSets.every(s => s.has(id)));
  const commonSet = new Set(commonIds);

  const activeRows = (evalMap.get('part1_active') || []).filter(r => commonSet.has(r.id));
  const activeCal = computeMulticlassCalibration(activeRows);
  const activeBrierById = new Map<string, number>();
  for (const r of activeRows) {
    const yH = r.homeGoals > r.awayGoals ? 1 : 0;
    const yD = r.homeGoals === r.awayGoals ? 1 : 0;
    const yA = r.awayGoals > r.homeGoals ? 1 : 0;
    activeBrierById.set(
      r.id,
      ((r.probHome - yH) ** 2 + (r.probDraw - yD) ** 2 + (r.probAway - yA) ** 2) / 3
    );
  }

  const META: Record<ModelVersionId, { label: string; description: string }> = {
    part1_active: {
      label: 'Part 1 Active Baseline (Live)',
      description:
        'Corrected zero-sum MoV ELO with draws, single-source rest adjustment, Dixon-Coles rho=-0.10, 15×15 score grid, promoted-club canonical tracking.',
    },
    pre_part1_baseline: {
      label: 'Pre-Part 1 Legacy Baseline',
      description:
        'Legacy draw-zero ELO multiplier + residual double-rest fatigue shift evaluated on identical fixtures & cutoffs.',
    },
    independent_poisson: {
      label: 'Independent Poisson (rho = 0)',
      description:
        'Identical to Part 1 Active except Dixon-Coles low-score correlation disabled (rho = 0.00).',
    },
    temp_scaled_walkforward: {
      label: 'Walk-Forward Temp-Scaled (Candidate)',
      description:
        'Out-of-sample rolling temperature scaling fitted strictly on prior evaluated matches (experimental holdout candidate).',
    },
  };

  return versions.map(v => {
    const rows = (evalMap.get(v) || []).filter(r => commonSet.has(r.id));
    const cal = computeMulticlassCalibration(rows);
    const pairedDiffs = rows.map(r => {
      const yH = r.homeGoals > r.awayGoals ? 1 : 0;
      const yD = r.homeGoals === r.awayGoals ? 1 : 0;
      const yA = r.awayGoals > r.homeGoals ? 1 : 0;
      const b = ((r.probHome - yH) ** 2 + (r.probDraw - yD) ** 2 + (r.probAway - yA) ** 2) / 3;
      return { date: r.date, value: b - (activeBrierById.get(r.id) ?? b) };
    });
    const ci =
      v === 'part1_active' ? ([0, 0] as [number, number]) : deterministicDateClusterBootstrapCi(pairedDiffs);

    return {
      versionId: v,
      label: META[v].label,
      description: META[v].description,
      commonMatchesCount: rows.length,
      dateRange: cal.dateRange,
      accuracy1X2Pct: cal.accuracy1X2Pct,
      brier1X2: cal.multiclassBrier,
      logLoss1X2: cal.multiclassLogLoss,
      rps: cal.rps,
      ecePct: cal.eceAllClassesPct,
      deltaBrierVsActive: Math.round((cal.multiclassBrier - activeCal.multiclassBrier) * 100000) / 100000,
      deltaLogLossVsActive:
        Math.round((cal.multiclassLogLoss - activeCal.multiclassLogLoss) * 100000) / 100000,
      deltaRpsVsActive: Math.round((cal.rps - activeCal.rps) * 100000) / 100000,
      brierPairedDiffCi95: [
        Math.round(ci[0] * 100000) / 100000,
        Math.round(ci[1] * 100000) / 100000,
      ],
    };
  });
}

export function buildFullDiagnosticsOverview(
  rawHistory: TaggedHistoryRecord[],
  options?: {
    evalSeasons?: string[];
    targetLeagueKeys?: string[];
    refitStepDays?: number;
  }
): FullDiagnosticsOverview {
  const rows = generateWalkForwardEvaluations(rawHistory, {
    evalSeasons: options?.evalSeasons,
    targetLeagueKeys: options?.targetLeagueKeys,
    version: 'part1_active',
    refitStepDays: options?.refitStepDays ?? 4,
  });

  const calibration = computeMulticlassCalibration(rows);
  const leagues = computeLeagueEvaluations(rows);
  const seasons = computeSeasonEvaluations(rows);
  const subgroups = computeSubgroupEvaluations(rows);
  const markets = computeAllMarketEvaluations(rows);
  const consistencyChecks = verifyMarketProbabilityConsistency(rows);
  const confidenceTiers = computeConfidenceTierEvaluations(rows);
  const bookmakerBenchmark = computeBookmakerBenchmark(rows);

  const realOddsCount = rows.filter(
    r => r.odds.source !== 'Estimated' && r.odds.source !== 'Model Fair + 5% Vig'
  ).length;
  const pinnacleCount = rows.filter(r => Boolean(r.bookmakerMarkets?.pinnacle1x2)).length;
  const promotedCount = rows.filter(r => r.isPromotedHome || r.isPromotedAway).length;

  return {
    generatedAt: new Date().toISOString(),
    activeModelVersion: {
      id: 'part1_active',
      label: 'Part 1 Verified Dixon-Coles MLE + MoV ELO + 15×15 Grid',
      part1BaselineLocked: true,
      rho: -0.10,
      tier2Weight: 0.45,
      refitCadenceDays: options?.refitStepDays ?? 4,
    },
    datasetSummary: {
      totalHistoryRecords: rawHistory.length,
      evaluatedRecords: rows.length,
      leaguesCount: leagues.length,
      seasonsEvaluated: Array.from(new Set(rows.map(r => r.seasonTag))).sort(),
      dateRange: calibration.dateRange,
      promotedMatchCount: promotedCount,
      realOddsCoveragePct:
        rows.length > 0 ? Math.round((realOddsCount / rows.length) * 1000) / 10 : 0,
      pinnacleCoverageCount: pinnacleCount,
    },
    calibration,
    leagues,
    seasons,
    subgroups,
    markets,
    consistencyChecks,
    confidenceTiers,
    bookmakerBenchmark,
    rollingWindows: computeRollingPerformanceWindows(rows),
    promotedAppearanceCohorts: computePromotedTeamAppearanceEvaluations(rows),
    knownLimitations: [
      'Pinnacle pre-match/closing 1X2 odds (PSH/PSD/PSA, PSCH/PSCD/PSCA) are present in 2024/25 and 2025/26 Football-Data.co.uk CSVs, while 2026/27 CSVs omit Pinnacle columns and carry Market Avg / Bet365 / Betfair Exchange instead.',
      'Historical bookmaker odds in CSVs cover 1X2, Over/Under 2.5, and Asian Handicap (AHh); derived markets (BTTS, Double Chance, Team Totals, Combos, Multi-Goals, European Handicap) report realOddsCount = 0 rather than fabricating bookmaker lines.',
      'Minute-by-minute event timestamps are unavailable in historical CSV archives, so early-payout / goal-order markets (1UP, 2UP, 1st Goalscorer/Team) cannot be uniquely settled historically and are excluded from fake grading.',
      'Same-day kickoff timestamps are missing on some older archive rows; chronological refit uses strict date < targetDate to prevent same-day future leakage.',
      'Across distinct matches on an accumulator, joint hit probability assumes fixture-to-fixture independence while integrating exact bivariate 15×15 correlation within each fixture.',
    ],
  };
}

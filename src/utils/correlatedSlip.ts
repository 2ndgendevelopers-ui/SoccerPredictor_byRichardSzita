import type { Match, SlipLeg, SlipMarket } from '../types/predictor.ts';

export interface ScoreCell15x15 {
  home: number;
  away: number;
  prob: number;
}

export interface FullScoreMatrix15x15 {
  maxGoals: 14;
  cells: ScoreCell15x15[];
  totalMass: number;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
}

export type MarketSettlementOutcome =
  | 'WON'
  | 'HALF_WON'
  | 'PUSH'
  | 'HALF_LOST'
  | 'LOST'
  | 'UNSUPPORTED';

export interface ScorelineSettlementContext {
  htHomeGoals?: number | null;
  htAwayGoals?: number | null;
  totalCorners?: number | null;
  totalCards?: number | null;
}

export type SlipValidationSeverity = 'error' | 'warning' | 'info';

export type SlipValidationCode =
  | 'DUPLICATE_LEG'
  | 'CONTRADICTORY_LEGS'
  | 'SAME_MATCH_CORRELATED'
  | 'UNSUPPORTED_MARKET'
  | 'INVALID_LINE'
  | 'MISSING_OR_INVALID_ODDS'
  | 'WRONG_FIXTURE_ASSIGNMENT'
  | 'UNMATCHED_FIXTURE'
  | 'CROSS_MATCH_INDEPENDENCE';

export interface SlipValidationIssue {
  code: SlipValidationCode;
  severity: SlipValidationSeverity;
  legIndices: number[];
  fixtureLabel?: string;
  message: string;
}

export interface CorrelatedSlipLegInput {
  fixtureKey: string;
  fixtureLabel: string;
  market: string | null;
  rawMarket?: string;
  rawSelection?: string;
  homeTeam?: string;
  awayTeam?: string;
  odds?: number | null;
  /** Marginal probability in percent (0-100) when available (e.g., Gemini or live-grounded override). */
  modelProbPct?: number | null;
  match?: Match | null;
}

export interface CorrelatedSlipEvaluation {
  combinedWinProbPct: number | null;
  naiveIndependentProbPct: number | null;
  correlationDeltaPct: number | null;
  combinedPushProbPct: number;
  sameMatchGroupsCount: number;
  distinctFixturesCount: number;
  hasContradiction: boolean;
  hasDuplicate: boolean;
  issues: SlipValidationIssue[];
  independenceNote: string;
}

function factorial(n: number): number {
  if (n <= 1) return 1;
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}

function poissonProb(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
}

/**
 * Computes the complete internal 15x15 (0..14 x 0..14) Dixon-Coles scoreline matrix.
 * Tail truncation at >=15 goals is <0.004% at realistic football lambdas, and cells always normalize to 1.0.
 * Never exposed on /api/predict (which stays compact 0..7); used for marginals and same-match joint slip math.
 */
export function computeFull15x15ScoreMatrix(params: {
  lambdaHome: number;
  lambdaAway: number;
  rho?: number;
  targetProbs?: { homeWin: number; draw: number; awayWin: number };
}): FullScoreMatrix15x15 {
  const MAX_G = 14;
  const lambdaH = Math.max(0.15, Math.min(4.8, params.lambdaHome || 1.35));
  const lambdaA = Math.max(0.15, Math.min(4.8, params.lambdaAway || 1.15));
  const rho = params.rho ?? -0.10;

  const phArr = new Float64Array(MAX_G + 1);
  const paArr = new Float64Array(MAX_G + 1);
  for (let g = 0; g <= MAX_G; g++) {
    phArr[g] = poissonProb(g, lambdaH);
    paArr[g] = poissonProb(g, lambdaA);
  }

  const raw: ScoreCell15x15[] = [];
  let rawMass = 0;
  let gridH = 0;
  let gridD = 0;
  let gridA = 0;

  for (let h = 0; h <= MAX_G; h++) {
    const ph = phArr[h];
    for (let a = 0; a <= MAX_G; a++) {
      const pa = paArr[a];
      let tau = 1;
      if (h === 0 && a === 0) tau = Math.max(0.05, 1 - lambdaH * lambdaA * rho);
      else if (h === 0 && a === 1) tau = Math.max(0.05, 1 + lambdaH * rho);
      else if (h === 1 && a === 0) tau = Math.max(0.05, 1 + lambdaA * rho);
      else if (h === 1 && a === 1) tau = Math.max(0.05, 1 - rho);
      const p = Math.max(0, ph * pa * tau);
      raw.push({ home: h, away: a, prob: p });
      rawMass += p;
      if (h > a) gridH += p;
      else if (h === a) gridD += p;
      else gridA += p;
    }
  }

  let scaleH = 1 / Math.max(1e-12, rawMass);
  let scaleD = scaleH;
  let scaleA = scaleH;

  if (params.targetProbs) {
    const sumTarget = Math.max(
      1e-9,
      params.targetProbs.homeWin + params.targetProbs.draw + params.targetProbs.awayWin
    );
    const tH = Math.max(0.001, params.targetProbs.homeWin / sumTarget);
    const tD = Math.max(0.001, params.targetProbs.draw / sumTarget);
    const tA = Math.max(0.001, params.targetProbs.awayWin / sumTarget);
    const normT = tH + tD + tA;
    scaleH = (tH / normT) / Math.max(1e-9, gridH);
    scaleD = (tD / normT) / Math.max(1e-9, gridD);
    scaleA = (tA / normT) / Math.max(1e-9, gridA);
  }

  let totalMass = 0;
  const scaled = raw.map(cell => {
    const mult = cell.home > cell.away ? scaleH : cell.home === cell.away ? scaleD : scaleA;
    const p = cell.prob * mult;
    totalMass += p;
    return { home: cell.home, away: cell.away, prob: p };
  });

  const finalNorm = Math.max(1e-12, totalMass);
  let homeWinProb = 0;
  let drawProb = 0;
  let awayWinProb = 0;
  const cells = scaled.map(cell => {
    const p = cell.prob / finalNorm;
    if (cell.home > cell.away) homeWinProb += p;
    else if (cell.home === cell.away) drawProb += p;
    else awayWinProb += p;
    return { home: cell.home, away: cell.away, prob: p };
  });

  return {
    maxGoals: 14,
    cells,
    totalMass: homeWinProb + drawProb + awayWinProb,
    homeWinProb,
    drawProb,
    awayWinProb,
  };
}

export function computeMatch15x15Matrix(m: Match): FullScoreMatrix15x15 {
  const hasProbs =
    m.probabilities &&
    Number.isFinite(m.probabilities.homeWin) &&
    Number.isFinite(m.probabilities.draw) &&
    Number.isFinite(m.probabilities.awayWin) &&
    m.probabilities.homeWin + m.probabilities.draw + m.probabilities.awayWin > 0;

  return computeFull15x15ScoreMatrix({
    lambdaHome: m.homeGoalsPred,
    lambdaAway: m.awayGoalsPred,
    rho: -0.10,
    targetProbs: hasProbs
      ? {
          homeWin: m.probabilities.homeWin,
          draw: m.probabilities.draw,
          awayWin: m.probabilities.awayWin,
        }
      : undefined,
  });
}

const FT_SCORELINE_MARKETS = new Set<string>([
  'HOME_WIN',
  'DRAW',
  'AWAY_WIN',
  'DC_1X',
  'DC_X2',
  'DC_12',
  'OVER_05',
  'UNDER_05',
  'OVER_15',
  'UNDER_15',
  'OVER_25',
  'UNDER_25',
  'OVER_35',
  'UNDER_35',
  'OVER_45',
  'UNDER_45',
  'BTTS',
  'BTTS_NO',
  'DNB_1',
  'DNB_2',
  'HNB_2',
  'HNB_X',
  'ANB_1',
  'ANB_X',
  'HOME_O05',
  'HOME_U05',
  'HOME_O15',
  'HOME_U15',
  'HOME_O25',
  'HOME_U25',
  'AWAY_O05',
  'AWAY_U05',
  'AWAY_O15',
  'AWAY_U15',
  'AWAY_O25',
  'AWAY_U25',
  'MG_1_2',
  'MG_1_3',
  'MG_2_3',
  'MG_2_4',
  'MG_3_5',
  'MG_4_PLUS',
  '1X2_1_O15',
  '1X2_1_O25',
  '1X2_1_U35',
  '1X2_X_U25',
  '1X2_2_O15',
  '1X2_2_O25',
  '1X2_1_GG',
  '1X2_1_NG',
  '1X2_X_GG',
  '1X2_X_NG',
  '1X2_2_GG',
  '1X2_2_NG',
  'DC_1X_O15',
  'DC_1X_U35',
  'DC_X2_O15',
  'DC_X2_U35',
  'DC_12_O15',
  'DC_12_O25',
  'DC_1X_GG',
  'DC_1X_NG',
  'DC_X2_GG',
  'DC_X2_NG',
  'DC_12_GG',
  'DC_12_NG',
  'EH_H_M1',
  'EH_D_M1',
  'EH_A_P1',
  'EH_H_P1',
  'EH_D_P1',
  'EH_A_M1',
  'AH_H_M15',
  'AH_A_P15',
  'AH_H_M05',
  'AH_A_P05',
  'AH_H_00',
  'AH_A_00',
  'AH_H_P15',
  'AH_A_M15',
  'AH_H_P05',
  'AH_A_M05',
  'AH_H_M1',
  'AH_A_P1',
  'AH_H_P1',
  'AH_A_M1',
  'AH_H_M025',
  'AH_A_P025',
  'AH_H_P025',
  'AH_A_M025',
  'AH_H_M075',
  'AH_A_P075',
  'AH_H_P075',
  'AH_A_M075',
  'GOALS_ODD',
  'GOALS_EVEN',
  'CS_HOME_YES',
  'CS_HOME_NO',
  'CS_AWAY_YES',
  'CS_AWAY_NO',
  'FG_NONE',
]);

export function isFtScorelineMarket(market: string | null | undefined): boolean {
  return Boolean(market && FT_SCORELINE_MARKETS.has(market));
}

/**
 * Exact Asian Handicap line settlement (supports 0.0, +/-0.25, +/-0.5, +/-0.75, +/-1.0, +/-1.5, etc.).
 * Returns payout multiplier given decimal odds (1.0 = full push refund, 0 = full loss, odds = full win).
 */
export function settleAsianHandicapLine(
  hg: number,
  ag: number,
  side: 'HOME' | 'AWAY',
  line: number,
  decimalOdds: number
): {
  outcome: 'WON' | 'HALF_WON' | 'PUSH' | 'HALF_LOST' | 'LOST';
  returnMultiplier: number;
} {
  const diff = side === 'HOME' ? hg - ag + line : ag - hg + line;
  const eps = 1e-6;
  const quarterResidual = Math.abs(Math.round(line * 4) % 2);

  if (quarterResidual === 0) {
    if (diff > eps) return { outcome: 'WON', returnMultiplier: decimalOdds };
    if (Math.abs(diff) <= eps) return { outcome: 'PUSH', returnMultiplier: 1.0 };
    return { outcome: 'LOST', returnMultiplier: 0 };
  }

  // Quarter-ball handicap splits stake 50/50 on (line - 0.25) and (line + 0.25)
  if (diff > 0.25 + eps) return { outcome: 'WON', returnMultiplier: decimalOdds };
  if (Math.abs(diff - 0.25) <= eps) {
    return { outcome: 'HALF_WON', returnMultiplier: 0.5 + 0.5 * decimalOdds };
  }
  if (Math.abs(diff + 0.25) <= eps) {
    return { outcome: 'HALF_LOST', returnMultiplier: 0.5 };
  }
  return { outcome: 'LOST', returnMultiplier: 0 };
}

/**
 * Settles any supported market against a realized (or simulated score-grid) match outcome.
 * Properly returns 'PUSH' for DNB/HNB/ANB/whole-line AH pushes, and 'UNSUPPORTED' when
 * required context (such as HT goals, corners, cards, or goal-order) is absent.
 */
export function settleMarketOnScoreline(
  hg: number,
  ag: number,
  market: string,
  context?: ScorelineSettlementContext
): MarketSettlementOutcome {
  const total = hg + ag;

  switch (market) {
    case 'HOME_WIN':
    case 'AH_H_M05':
      return hg > ag ? 'WON' : 'LOST';
    case 'DRAW':
      return hg === ag ? 'WON' : 'LOST';
    case 'AWAY_WIN':
    case 'AH_A_M05':
      return ag > hg ? 'WON' : 'LOST';

    case 'DC_1X':
    case 'AH_H_P05':
      return hg >= ag ? 'WON' : 'LOST';
    case 'DC_X2':
    case 'AH_A_P05':
      return ag >= hg ? 'WON' : 'LOST';
    case 'DC_12':
      return hg !== ag ? 'WON' : 'LOST';

    case 'OVER_05':
      return total > 0.5 ? 'WON' : 'LOST';
    case 'UNDER_05':
      return total < 0.5 ? 'WON' : 'LOST';
    case 'OVER_15':
      return total > 1.5 ? 'WON' : 'LOST';
    case 'UNDER_15':
      return total < 1.5 ? 'WON' : 'LOST';
    case 'OVER_25':
      return total > 2.5 ? 'WON' : 'LOST';
    case 'UNDER_25':
      return total < 2.5 ? 'WON' : 'LOST';
    case 'OVER_35':
      return total > 3.5 ? 'WON' : 'LOST';
    case 'UNDER_35':
      return total < 3.5 ? 'WON' : 'LOST';
    case 'OVER_45':
      return total > 4.5 ? 'WON' : 'LOST';
    case 'UNDER_45':
      return total < 4.5 ? 'WON' : 'LOST';

    case 'BTTS':
      return hg > 0 && ag > 0 ? 'WON' : 'LOST';
    case 'BTTS_NO':
      return hg === 0 || ag === 0 ? 'WON' : 'LOST';

    case 'DNB_1':
    case 'AH_H_00':
      return hg > ag ? 'WON' : hg === ag ? 'PUSH' : 'LOST';
    case 'DNB_2':
    case 'AH_A_00':
      return ag > hg ? 'WON' : hg === ag ? 'PUSH' : 'LOST';

    case 'HNB_2':
      return hg > ag ? 'PUSH' : ag > hg ? 'WON' : 'LOST';
    case 'HNB_X':
      return hg > ag ? 'PUSH' : hg === ag ? 'WON' : 'LOST';
    case 'ANB_1':
      return ag > hg ? 'PUSH' : hg > ag ? 'WON' : 'LOST';
    case 'ANB_X':
      return ag > hg ? 'PUSH' : hg === ag ? 'WON' : 'LOST';

    case 'HOME_O05':
      return hg >= 1 ? 'WON' : 'LOST';
    case 'HOME_U05':
      return hg === 0 ? 'WON' : 'LOST';
    case 'HOME_O15':
      return hg >= 2 ? 'WON' : 'LOST';
    case 'HOME_U15':
      return hg <= 1 ? 'WON' : 'LOST';
    case 'HOME_O25':
      return hg >= 3 ? 'WON' : 'LOST';
    case 'HOME_U25':
      return hg <= 2 ? 'WON' : 'LOST';

    case 'AWAY_O05':
      return ag >= 1 ? 'WON' : 'LOST';
    case 'AWAY_U05':
      return ag === 0 ? 'WON' : 'LOST';
    case 'AWAY_O15':
      return ag >= 2 ? 'WON' : 'LOST';
    case 'AWAY_U15':
      return ag <= 1 ? 'WON' : 'LOST';
    case 'AWAY_O25':
      return ag >= 3 ? 'WON' : 'LOST';
    case 'AWAY_U25':
      return ag <= 2 ? 'WON' : 'LOST';

    case 'MG_1_2':
      return total >= 1 && total <= 2 ? 'WON' : 'LOST';
    case 'MG_1_3':
      return total >= 1 && total <= 3 ? 'WON' : 'LOST';
    case 'MG_2_3':
      return total >= 2 && total <= 3 ? 'WON' : 'LOST';
    case 'MG_2_4':
      return total >= 2 && total <= 4 ? 'WON' : 'LOST';
    case 'MG_3_5':
      return total >= 3 && total <= 5 ? 'WON' : 'LOST';
    case 'MG_4_PLUS':
      return total >= 4 ? 'WON' : 'LOST';

    case '1X2_1_O15':
      return hg > ag && total >= 2 ? 'WON' : 'LOST';
    case '1X2_1_O25':
      return hg > ag && total >= 3 ? 'WON' : 'LOST';
    case '1X2_1_U35':
      return hg > ag && total <= 3 ? 'WON' : 'LOST';
    case '1X2_X_U25':
      return hg === ag && total <= 2 ? 'WON' : 'LOST';
    case '1X2_2_O15':
      return ag > hg && total >= 2 ? 'WON' : 'LOST';
    case '1X2_2_O25':
      return ag > hg && total >= 3 ? 'WON' : 'LOST';

    case '1X2_1_GG':
      return hg > ag && hg > 0 && ag > 0 ? 'WON' : 'LOST';
    case '1X2_1_NG':
      return hg > ag && (hg === 0 || ag === 0) ? 'WON' : 'LOST';
    case '1X2_X_GG':
      return hg === ag && hg > 0 && ag > 0 ? 'WON' : 'LOST';
    case '1X2_X_NG':
      return hg === ag && hg === 0 ? 'WON' : 'LOST';
    case '1X2_2_GG':
      return ag > hg && hg > 0 && ag > 0 ? 'WON' : 'LOST';
    case '1X2_2_NG':
      return ag > hg && (hg === 0 || ag === 0) ? 'WON' : 'LOST';

    case 'DC_1X_O15':
      return hg >= ag && total >= 2 ? 'WON' : 'LOST';
    case 'DC_1X_U35':
      return hg >= ag && total <= 3 ? 'WON' : 'LOST';
    case 'DC_X2_O15':
      return ag >= hg && total >= 2 ? 'WON' : 'LOST';
    case 'DC_X2_U35':
      return ag >= hg && total <= 3 ? 'WON' : 'LOST';
    case 'DC_12_O15':
      return hg !== ag && total >= 2 ? 'WON' : 'LOST';
    case 'DC_12_O25':
      return hg !== ag && total >= 3 ? 'WON' : 'LOST';

    case 'DC_1X_GG':
      return hg >= ag && hg > 0 && ag > 0 ? 'WON' : 'LOST';
    case 'DC_1X_NG':
      return hg >= ag && (hg === 0 || ag === 0) ? 'WON' : 'LOST';
    case 'DC_X2_GG':
      return ag >= hg && hg > 0 && ag > 0 ? 'WON' : 'LOST';
    case 'DC_X2_NG':
      return ag >= hg && (hg === 0 || ag === 0) ? 'WON' : 'LOST';
    case 'DC_12_GG':
      return hg !== ag && hg > 0 && ag > 0 ? 'WON' : 'LOST';
    case 'DC_12_NG':
      return hg !== ag && (hg === 0 || ag === 0) ? 'WON' : 'LOST';

    case 'EH_H_M1':
      return hg - 1 > ag ? 'WON' : 'LOST';
    case 'EH_D_M1':
      return hg - 1 === ag ? 'WON' : 'LOST';
    case 'EH_A_P1':
      return ag + 1 > hg ? 'WON' : 'LOST';
    case 'EH_H_P1':
      return hg + 1 > ag ? 'WON' : 'LOST';
    case 'EH_D_P1':
      return hg + 1 === ag ? 'WON' : 'LOST';
    case 'EH_A_M1':
      return ag - 1 > hg ? 'WON' : 'LOST';

    case 'AH_H_M15':
      return hg - ag >= 2 ? 'WON' : 'LOST';
    case 'AH_A_P15':
      return ag - hg >= -1 ? 'WON' : 'LOST';
    case 'AH_H_P15':
      return hg - ag >= -1 ? 'WON' : 'LOST';
    case 'AH_A_M15':
      return ag - hg >= 2 ? 'WON' : 'LOST';
    case 'AH_H_M1':
      return hg - ag >= 2 ? 'WON' : hg - ag === 1 ? 'PUSH' : 'LOST';
    case 'AH_A_P1':
      return ag - hg >= 0 ? 'WON' : hg - ag === 1 ? 'PUSH' : 'LOST';
    case 'AH_H_P1':
      return hg - ag >= 0 ? 'WON' : ag - hg === 1 ? 'PUSH' : 'LOST';
    case 'AH_A_M1':
      return ag - hg >= 2 ? 'WON' : ag - hg === 1 ? 'PUSH' : 'LOST';
    case 'AH_H_M025':
      return settleAsianHandicapLine(hg, ag, 'HOME', -0.25, 2.0).outcome as MarketSettlementOutcome;
    case 'AH_A_P025':
      return settleAsianHandicapLine(hg, ag, 'AWAY', 0.25, 2.0).outcome as MarketSettlementOutcome;
    case 'AH_H_P025':
      return settleAsianHandicapLine(hg, ag, 'HOME', 0.25, 2.0).outcome as MarketSettlementOutcome;
    case 'AH_A_M025':
      return settleAsianHandicapLine(hg, ag, 'AWAY', -0.25, 2.0).outcome as MarketSettlementOutcome;
    case 'AH_H_M075':
      return settleAsianHandicapLine(hg, ag, 'HOME', -0.75, 2.0).outcome as MarketSettlementOutcome;
    case 'AH_A_P075':
      return settleAsianHandicapLine(hg, ag, 'AWAY', 0.75, 2.0).outcome as MarketSettlementOutcome;
    case 'AH_H_P075':
      return settleAsianHandicapLine(hg, ag, 'HOME', 0.75, 2.0).outcome as MarketSettlementOutcome;
    case 'AH_A_M075':
      return settleAsianHandicapLine(hg, ag, 'AWAY', -0.75, 2.0).outcome as MarketSettlementOutcome;

    case 'GOALS_ODD':
      return total % 2 === 1 ? 'WON' : 'LOST';
    case 'GOALS_EVEN':
      return total % 2 === 0 ? 'WON' : 'LOST';

    case 'CS_HOME_YES':
      return ag === 0 ? 'WON' : 'LOST';
    case 'CS_HOME_NO':
      return ag > 0 ? 'WON' : 'LOST';
    case 'CS_AWAY_YES':
      return hg === 0 ? 'WON' : 'LOST';
    case 'CS_AWAY_NO':
      return hg > 0 ? 'WON' : 'LOST';

    case 'FG_NONE':
      return total === 0 ? 'WON' : 'LOST';

    default:
      break;
  }

  // Half-time / 2nd-half markets (require actual half-time goals)
  if (
    context?.htHomeGoals !== null &&
    context?.htHomeGoals !== undefined &&
    context?.htAwayGoals !== null &&
    context?.htAwayGoals !== undefined
  ) {
    const h1 = context.htHomeGoals;
    const a1 = context.htAwayGoals;
    const h2 = hg - h1;
    const a2 = ag - a1;
    if (h2 >= 0 && a2 >= 0) {
      const t1 = h1 + a1;
      const t2 = h2 + a2;
      const htCode = h1 > a1 ? '1' : h1 === a1 ? 'X' : '2';
      const ftCode = hg > ag ? '1' : hg === ag ? 'X' : '2';
      switch (market) {
        case 'HT_1':
          return h1 > a1 ? 'WON' : 'LOST';
        case 'HT_X':
          return h1 === a1 ? 'WON' : 'LOST';
        case 'HT_2':
          return a1 > h1 ? 'WON' : 'LOST';
        case 'HT_O05':
          return t1 >= 1 ? 'WON' : 'LOST';
        case 'HT_U05':
          return t1 === 0 ? 'WON' : 'LOST';
        case 'HT_O15':
          return t1 >= 2 ? 'WON' : 'LOST';
        case 'HT_U15':
          return t1 <= 1 ? 'WON' : 'LOST';
        case 'HT_DC_1X':
          return h1 >= a1 ? 'WON' : 'LOST';
        case 'HT_DC_X2':
          return a1 >= h1 ? 'WON' : 'LOST';
        case 'HT_DC_12':
          return h1 !== a1 ? 'WON' : 'LOST';
        case 'HT_GG':
          return h1 > 0 && a1 > 0 ? 'WON' : 'LOST';
        case 'HT_NG':
          return h1 === 0 || a1 === 0 ? 'WON' : 'LOST';
        case 'SH_1':
          return h2 > a2 ? 'WON' : 'LOST';
        case 'SH_X':
          return h2 === a2 ? 'WON' : 'LOST';
        case 'SH_2':
          return a2 > h2 ? 'WON' : 'LOST';
        case 'SH_O05':
          return t2 >= 1 ? 'WON' : 'LOST';
        case 'SH_U05':
          return t2 === 0 ? 'WON' : 'LOST';
        case 'SH_O15':
          return t2 >= 2 ? 'WON' : 'LOST';
        case 'SH_U15':
          return t2 <= 1 ? 'WON' : 'LOST';
        case 'HSH_1':
          return t1 > t2 ? 'WON' : 'LOST';
        case 'HSH_2':
          return t2 > t1 ? 'WON' : 'LOST';
        case 'HSH_TIE':
          return t1 === t2 ? 'WON' : 'LOST';
        case 'WEH_HOME':
          return h1 > a1 || h2 > a2 ? 'WON' : 'LOST';
        case 'WEH_AWAY':
          return a1 > h1 || a2 > h2 ? 'WON' : 'LOST';
        case 'WBH_HOME':
          return h1 > a1 && h2 > a2 ? 'WON' : 'LOST';
        case 'WBH_AWAY':
          return a1 > h1 && a2 > h2 ? 'WON' : 'LOST';
        default:
          if (market.startsWith('HTFT_')) {
            return market === `HTFT_${htCode}_${ftCode}` ? 'WON' : 'LOST';
          }
      }
    }
  }

  // Corners O/U markets when match corners are available
  if (
    context?.totalCorners !== null &&
    context?.totalCorners !== undefined &&
    Number.isFinite(context.totalCorners)
  ) {
    const c = context.totalCorners;
    const m = /^CORNERS_([OU])(\d+)$/.exec(market);
    if (m) {
      const line = parseInt(m[2], 10) / 10;
      return m[1] === 'O' ? (c > line ? 'WON' : 'LOST') : c < line ? 'WON' : 'LOST';
    }
  }

  // Cards O/U markets when match cards are available
  if (
    context?.totalCards !== null &&
    context?.totalCards !== undefined &&
    Number.isFinite(context.totalCards)
  ) {
    const k = context.totalCards;
    const m = /^CARDS_([OU])(\d+)$/.exec(market);
    if (m) {
      const line = parseInt(m[2], 10) / 10;
      return m[1] === 'O' ? (k > line ? 'WON' : 'LOST') : k < line ? 'WON' : 'LOST';
    }
  }

  return 'UNSUPPORTED';
}

/**
 * Computes exact probability and push rate for a market from the 15x15 matrix.
 */
export function computeMarketProbFrom15x15(
  matrix: FullScoreMatrix15x15,
  market: string
): { winProb: number; pushProb: number; lossProb: number; supported: boolean } {
  if (!isFtScorelineMarket(market)) {
    return { winProb: 0, pushProb: 0, lossProb: 0, supported: false };
  }
  let winProb = 0;
  let pushProb = 0;
  let lossProb = 0;
  for (const cell of matrix.cells) {
    const res = settleMarketOnScoreline(cell.home, cell.away, market);
    if (res === 'WON') winProb += cell.prob;
    else if (res === 'HALF_WON') {
      winProb += 0.5 * cell.prob;
      pushProb += 0.5 * cell.prob;
    } else if (res === 'PUSH') {
      pushProb += cell.prob;
    } else if (res === 'HALF_LOST') {
      pushProb += 0.5 * cell.prob;
      lossProb += 0.5 * cell.prob;
    } else if (res === 'LOST') {
      lossProb += cell.prob;
    }
  }
  return { winProb, pushProb, lossProb, supported: true };
}

/**
 * Evaluates a multi-leg slip using exact 15x15 joint scoreline integration for any legs
 * sharing a fixture, while preserving statistical independence only across distinct fixtures.
 * Also performs duplicate, contradiction, wrong-fixture, missing-odds, and invalid-line checks.
 */
export function evaluateCorrelatedSlip(
  legs: CorrelatedSlipLegInput[]
): CorrelatedSlipEvaluation {
  const issues: SlipValidationIssue[] = [];
  let hasContradiction = false;
  let hasDuplicate = false;

  if (legs.length === 0) {
    return {
      combinedWinProbPct: null,
      naiveIndependentProbPct: null,
      correlationDeltaPct: null,
      combinedPushProbPct: 0,
      sameMatchGroupsCount: 0,
      distinctFixturesCount: 0,
      hasContradiction: false,
      hasDuplicate: false,
      issues: [],
      independenceNote:
        'Add legs to evaluate same-match correlation over the full 15×15 scoreline distribution.',
    };
  }

  // Validate individual legs first
  legs.forEach((leg, idx) => {
    const h = (leg.homeTeam || '').trim().toLowerCase();
    const a = (leg.awayTeam || '').trim().toLowerCase();
    if (h && a && h === a) {
      issues.push({
        code: 'WRONG_FIXTURE_ASSIGNMENT',
        severity: 'error',
        legIndices: [idx],
        fixtureLabel: leg.fixtureLabel,
        message: `Leg ${idx + 1} assigns the same club ("${leg.homeTeam}") as both home and away.`,
      });
    }
    if (leg.odds !== undefined && leg.odds !== null && (!Number.isFinite(leg.odds) || leg.odds <= 1.0)) {
      issues.push({
        code: 'MISSING_OR_INVALID_ODDS',
        severity: 'warning',
        legIndices: [idx],
        fixtureLabel: leg.fixtureLabel,
        message: `Leg ${idx + 1} has invalid decimal odds (${leg.odds}). Odds must exceed 1.00.`,
      });
    } else if (leg.odds === null) {
      issues.push({
        code: 'MISSING_OR_INVALID_ODDS',
        severity: 'warning',
        legIndices: [idx],
        fixtureLabel: leg.fixtureLabel,
        message: `Leg ${idx + 1} (${leg.fixtureLabel}) is missing decimal odds from the slip.`,
      });
    }

    if (!leg.market) {
      const looksLikeQuarterOrAsian =
        leg.rawMarket &&
        /\.(25|75)\b|asian|handicap|corner|card|booking|scorer/i.test(
          `${leg.rawMarket} ${leg.rawSelection || ''}`
        );
      issues.push({
        code: looksLikeQuarterOrAsian ? 'INVALID_LINE' : 'UNSUPPORTED_MARKET',
        severity: 'warning',
        legIndices: [idx],
        fixtureLabel: leg.fixtureLabel,
        message: looksLikeQuarterOrAsian
          ? `Leg ${idx + 1} (${leg.rawMarket || ''} ${leg.rawSelection || ''}) uses a specialized or quarter-line market outside standard FT matrix mapping.`
          : `Leg ${idx + 1} (${leg.rawMarket || ''} ${leg.rawSelection || ''}) could not be mapped cleanly to a Predictor FT market code.`,
      });
    }
  });

  // Group by fixture
  const groups = new Map<string, { leg: CorrelatedSlipLegInput; index: number }[]>();
  legs.forEach((leg, index) => {
    const key = leg.fixtureKey || `idx_${index}`;
    const arr = groups.get(key) || [];
    arr.push({ leg, index });
    groups.set(key, arr);
  });

  let sameMatchGroupsCount = 0;
  let combinedWinProd = 1;
  let combinedNoLoseProd = 1; // P(WIN or PUSH) across all groups
  let combinedAllPushProd = 1;
  let naiveProd = 1;
  let evaluatedGroups = 0;
  let hasAnyEvaluatedLeg = false;

  for (const [, groupItems] of groups.entries()) {
    const fixtureLabel = groupItems[0].leg.fixtureLabel;

    // Duplicate detection within the same fixture
    const seenMarkets = new Map<string, number[]>();
    for (const item of groupItems) {
      const mKey =
        item.leg.market ||
        `${(item.leg.rawMarket || '').toLowerCase()}|${(item.leg.rawSelection || '').toLowerCase()}`;
      if (!mKey) continue;
      const prev = seenMarkets.get(mKey) || [];
      prev.push(item.index);
      seenMarkets.set(mKey, prev);
    }
    for (const [mKey, indices] of seenMarkets.entries()) {
      if (indices.length > 1) {
        hasDuplicate = true;
        issues.push({
          code: 'DUPLICATE_LEG',
          severity: 'error',
          legIndices: indices,
          fixtureLabel,
          message: `Duplicate selection (${mKey}) detected on ${fixtureLabel} (legs ${indices
            .map(i => i + 1)
            .join(', ')}).`,
        });
      }
    }

    // Naive independent product for reference comparison
    for (const item of groupItems) {
      if (typeof item.leg.modelProbPct === 'number' && Number.isFinite(item.leg.modelProbPct)) {
        naiveProd *= Math.max(0.001, Math.min(1, item.leg.modelProbPct / 100));
        hasAnyEvaluatedLeg = true;
      }
    }

    if (groupItems.length === 1) {
      const item = groupItems[0];
      let winP: number | null = null;
      let pushP = 0;

      if (item.leg.match && item.leg.market && isFtScorelineMarket(item.leg.market)) {
        const matrix = computeMatch15x15Matrix(item.leg.match);
        const mp = computeMarketProbFrom15x15(matrix, item.leg.market);
        if (typeof item.leg.modelProbPct === 'number' && Number.isFinite(item.leg.modelProbPct)) {
          // Preserve live-grounding adjustment when present while carrying exact push mass for DNB/AH
          winP = Math.max(0, Math.min(1, item.leg.modelProbPct / 100));
          pushP = Math.min(1 - winP, mp.pushProb);
        } else {
          winP = mp.winProb;
          pushP = mp.pushProb;
        }
      } else if (typeof item.leg.modelProbPct === 'number' && Number.isFinite(item.leg.modelProbPct)) {
        winP = Math.max(0, Math.min(1, item.leg.modelProbPct / 100));
      }

      if (winP !== null) {
        evaluatedGroups++;
        combinedWinProd *= winP + pushP;
        combinedNoLoseProd *= winP + pushP;
        combinedAllPushProd *= pushP;
      }
      continue;
    }

    // Same-match multi-leg correlated evaluation
    sameMatchGroupsCount++;
    const matchObj = groupItems.find(it => it.leg.match)?.leg.match || null;
    const ftLegs = groupItems.filter(it => it.leg.market && isFtScorelineMarket(it.leg.market));

    if (matchObj && ftLegs.length === groupItems.length) {
      const matrix = computeMatch15x15Matrix(matchObj);
      let jointWin = 0;
      let jointPushAll = 0;

      for (const cell of matrix.cells) {
        let allPush = true;
        let anyLost = false;
        for (const it of ftLegs) {
          const outcome = settleMarketOnScoreline(cell.home, cell.away, it.leg.market!);
          if (outcome === 'LOST' || outcome === 'UNSUPPORTED') {
            anyLost = true;
            break;
          }
          if (outcome === 'WON') {
            allPush = false;
          }
        }
        if (!anyLost) {
          if (allPush) jointPushAll += cell.prob;
          else jointWin += cell.prob;
        }
      }

      const indices = groupItems.map(it => it.index);
      if (jointWin <= 0.0001 && jointPushAll <= 0.0001) {
        hasContradiction = true;
        issues.push({
          code: 'CONTRADICTORY_LEGS',
          severity: 'error',
          legIndices: indices,
          fixtureLabel,
          message: `Contradictory selections on ${fixtureLabel}: joint 15×15 probability is 0.0% (mutually exclusive markets).`,
        });
      } else if (!hasDuplicate) {
        issues.push({
          code: 'SAME_MATCH_CORRELATED',
          severity: 'info',
          legIndices: indices,
          fixtureLabel,
          message: `Same-match legs on ${fixtureLabel} evaluated jointly across the 15×15 scoreline distribution (${Math.round(
            jointWin * 1000
          ) / 10}% joint win probability).`,
        });
      }

      evaluatedGroups++;
      combinedWinProd *= jointWin + jointPushAll;
      combinedNoLoseProd *= jointWin + jointPushAll;
      combinedAllPushProd *= jointPushAll;
    } else {
      // Fallback when same-match includes non-FT or Gemini-only legs: flag clearly and bound probability
      const legProbs = groupItems
        .map(it => it.leg.modelProbPct)
        .filter((p): p is number => typeof p === 'number' && Number.isFinite(p));
      if (legProbs.length > 0) {
        const minLeg = Math.min(...legProbs) / 100;
        const prodLeg = legProbs.reduce((acc, p) => acc * (p / 100), 1);
        // Conservative blend bounded by Fréchet upper bound min(P_i)
        const approx = Math.min(minLeg, Math.max(prodLeg, minLeg * 0.78));
        evaluatedGroups++;
        combinedWinProd *= approx;
        combinedNoLoseProd *= approx;
        combinedAllPushProd = 0;
      }
      issues.push({
        code: 'SAME_MATCH_CORRELATED',
        severity: 'warning',
        legIndices: groupItems.map(it => it.index),
        fixtureLabel,
        message: `Multiple legs target ${fixtureLabel} where at least one market is off-archive or non-FT-scoreline; full 15×15 scoreline correlation cannot be verified for non-FT events.`,
      });
    }
  }

  // Strictly subtract probability where EVERY group pushed (refund, not a win)
  const exactWinRate =
    evaluatedGroups > 0
      ? Math.max(0, combinedNoLoseProd - combinedAllPushProd)
      : null;

  if (groups.size > 1 && exactWinRate !== null) {
    issues.push({
      code: 'CROSS_MATCH_INDEPENDENCE',
      severity: 'info',
      legIndices: legs.map((_, i) => i),
      message: `Joint math across ${groups.size} distinct fixtures assumes match-to-match independence.`,
    });
  }

  const combinedWinProbPct =
    exactWinRate !== null ? Math.round(exactWinRate * 1000) / 10 : null;
  const naiveIndependentProbPct =
    hasAnyEvaluatedLeg ? Math.round(naiveProd * 1000) / 10 : null;
  const correlationDeltaPct =
    combinedWinProbPct !== null && naiveIndependentProbPct !== null
      ? Math.round((combinedWinProbPct - naiveIndependentProbPct) * 10) / 10
      : null;

  return {
    combinedWinProbPct,
    naiveIndependentProbPct,
    correlationDeltaPct,
    combinedPushProbPct:
      evaluatedGroups > 0 ? Math.round(combinedAllPushProd * 1000) / 10 : 0,
    sameMatchGroupsCount,
    distinctFixturesCount: groups.size,
    hasContradiction,
    hasDuplicate,
    issues,
    independenceNote:
      groups.size > 1
        ? 'Exact 15×15 bivariate correlation within each fixture; independent across distinct fixtures.'
        : 'Evaluated directly over the full 15×15 Dixon-Coles scoreline matrix.',
  };
}

/**
 * Convenience helper for SlipBuilder & SlipLeg arrays.
 */
export function evaluateSlipLegsCorrelated(
  legs: SlipLeg[],
  matches: Match[]
): CorrelatedSlipEvaluation {
  const matchMap = new Map<string, Match>();
  for (const m of matches) {
    matchMap.set(m.id, m);
  }
  const inputs: CorrelatedSlipLegInput[] = legs.map(leg => ({
    fixtureKey: leg.matchId || `${leg.homeTeam.toLowerCase()}|${leg.awayTeam.toLowerCase()}`,
    fixtureLabel: `${leg.homeTeam} vs ${leg.awayTeam}`,
    market: leg.market,
    rawMarket: leg.market,
    rawSelection: leg.label,
    homeTeam: leg.homeTeam,
    awayTeam: leg.awayTeam,
    odds: leg.odds,
    modelProbPct: leg.modelProb,
    match: matchMap.get(leg.matchId) || null,
  }));
  return evaluateCorrelatedSlip(inputs);
}

import type {
  Match,
  SimulationParams,
  SimulationResult,
  BacktestParams,
  BacktestResult,
  Team,
  SlipLeg,
  SlipMarket,
  CoreSlipMarket,
  FullMarketGroup,
  MarketSelection,
  EloHistoryPoint,
} from '../types/predictor.ts';
import {
  settleMarketOnScoreline,
  type MarketSettlementOutcome,
} from './correlatedSlip.ts';

// Factorial helper
function factorial(n: number): number {
  if (n <= 1) return 1;
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}

// Poisson probability: P(k; lambda) = (lambda^k * e^(-lambda)) / k!
export function poissonProb(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
}

// ELO expected score
export function calculateEloExpectedScore(eloA: number, eloB: number): number {
  return 1 / (1 + Math.pow(10, (eloB - eloA) / 400));
}

// Predict match outcomes given parameters
export function simulateMatch(params: SimulationParams, teamsMap?: Map<string, Team>): SimulationResult {
  const homeTeam = params.homeTeam;
  const awayTeam = params.awayTeam;

  const homeData = teamsMap?.get(homeTeam);
  const awayData = teamsMap?.get(awayTeam);

  const homeElo = params.homeElo ?? homeData?.elo ?? 1500;
  const awayElo = params.awayElo ?? awayData?.elo ?? 1500;

  const eloDiff = homeElo - awayElo;
  const homeAdvantage = params.homeAdvantage ?? 0.22;
  const homeFormWeight = params.homeFormWeight ?? 1.0;
  const awayFormWeight = params.awayFormWeight ?? 1.0;

  // Calibrated multiplicative baseline (~1.52 home, ~1.22 away) with team attack/defense & ELO scaling
  const hAtk = params.homeAttack ?? 1.0;
  const hDef = params.homeDefense ?? 1.0;
  const aAtk = params.awayAttack ?? 1.0;
  const aDef = params.awayDefense ?? 1.0;

  const baseHome = 1.22 * Math.exp(homeAdvantage);
  const baseAway = 1.22;
  let lambdaHome = baseHome * hAtk * aDef * Math.exp(eloDiff / 1150) * homeFormWeight;
  let lambdaAway = baseAway * aAtk * hDef * Math.exp(-eloDiff / 1250) * awayFormWeight;

  // Clamp within realistic soccer bounds
  lambdaHome = Math.max(0.2, Math.min(4.5, lambdaHome));
  lambdaAway = Math.max(0.18, Math.min(4.1, lambdaAway));

  // Compute Dixon-Coles correlated bivariate Poisson score matrix over 0..14 internally
  // so tail truncation stays <0.004%, while exporting 0..7 grid for compact display.
  const rho = params.rho ?? -0.10;
  const MAX_G = 14;
  const phArr = new Float64Array(MAX_G + 1);
  const paArr = new Float64Array(MAX_G + 1);
  for (let g = 0; g <= MAX_G; g++) {
    phArr[g] = poissonProb(g, lambdaHome);
    paArr[g] = poissonProb(g, lambdaAway);
  }

  const rawMatrix: { home: number; away: number; prob: number }[] = [];
  let totalMass = 0;

  for (let h = 0; h <= MAX_G; h++) {
    const ph = phArr[h];
    for (let a = 0; a <= MAX_G; a++) {
      const pa = paArr[a];
      let tau = 1;
      if (h === 0 && a === 0) tau = Math.max(0.05, 1 - lambdaHome * lambdaAway * rho);
      else if (h === 0 && a === 1) tau = Math.max(0.05, 1 + lambdaHome * rho);
      else if (h === 1 && a === 0) tau = Math.max(0.05, 1 + lambdaAway * rho);
      else if (h === 1 && a === 1) tau = Math.max(0.05, 1 - rho);
      const p = Math.max(0, ph * pa * tau);
      totalMass += p;
      rawMatrix.push({ home: h, away: a, prob: p });
    }
  }

  const normFactor = Math.max(1e-9, totalMass);
  const fullMatrix: { home: number; away: number; prob: number }[] = [];
  const matrix: { home: number; away: number; prob: number }[] = [];
  let homeWinProb = 0;
  let drawProb = 0;
  let awayWinProb = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let bttsProb = 0;

  for (const cell of rawMatrix) {
    const p = cell.prob / normFactor;
    fullMatrix.push({ home: cell.home, away: cell.away, prob: p });
    if (cell.home <= 7 && cell.away <= 7) {
      matrix.push({ home: cell.home, away: cell.away, prob: p });
    }

    if (cell.home > cell.away) homeWinProb += p;
    else if (cell.home === cell.away) drawProb += p;
    else awayWinProb += p;

    const totalGoals = cell.home + cell.away;
    if (totalGoals > 1.5) over15 += p;
    if (totalGoals > 2.5) over25 += p;
    if (totalGoals > 3.5) over35 += p;
    if (cell.home > 0 && cell.away > 0) bttsProb += p;
  }

  // Sort score matrix descending
  const topScores = [...fullMatrix]
    .sort((a, b) => b.prob - a.prob)
    .slice(0, 5)
    .map(s => ({
      score: `${s.home}-${s.away}`,
      prob: Math.round(s.prob * 1000) / 10
    }));

  const fairHomeOdds = Math.round((1 / Math.max(0.01, homeWinProb)) * 100) / 100;
  const fairDrawOdds = Math.round((1 / Math.max(0.01, drawProb)) * 100) / 100;
  const fairAwayOdds = Math.round((1 / Math.max(0.01, awayWinProb)) * 100) / 100;

  // Determine recommendation
  let recommendedSelection: 'HOME_WIN' | 'DRAW' | 'AWAY_WIN' | 'OVER_25' | 'BTTS' = 'HOME_WIN';
  let reasoning = '';
  let confidence = Math.round(homeWinProb * 100);

  if (homeWinProb >= 0.52) {
    recommendedSelection = 'HOME_WIN';
    confidence = Math.round(homeWinProb * 100);
    reasoning = `Strong home advantage and higher ELO differential (+${Math.round(eloDiff)}) favor ${homeTeam}.`;
  } else if (awayWinProb >= 0.48) {
    recommendedSelection = 'AWAY_WIN';
    confidence = Math.round(awayWinProb * 100);
    reasoning = `Superior away form and ELO rating favor ${awayTeam} despite travelling.`;
  } else if (over25 >= 0.60) {
    recommendedSelection = 'OVER_25';
    confidence = Math.round(over25 * 100);
    reasoning = `High combined expected goals (${(lambdaHome + lambdaAway).toFixed(2)}) indicate a high-scoring encounter.`;
  } else if (drawProb >= 0.32) {
    recommendedSelection = 'DRAW';
    confidence = Math.round(drawProb * 100);
    reasoning = `Evenly matched teams with high parity indicate an elevated probability of a stalemate.`;
  } else {
    recommendedSelection = bttsProb >= 0.55 ? 'BTTS' : 'HOME_WIN';
    confidence = Math.round(Math.max(homeWinProb, bttsProb) * 100);
    reasoning = `Both teams boast consistent offensive outputs with expected goals above 1.0 each.`;
  }

  return {
    homeTeam,
    awayTeam,
    expectedHomeGoals: Math.round(lambdaHome * 100) / 100,
    expectedAwayGoals: Math.round(lambdaAway * 100) / 100,
    homeWinProb: Math.round(homeWinProb * 1000) / 10,
    drawProb: Math.round(drawProb * 1000) / 10,
    awayWinProb: Math.round(awayWinProb * 1000) / 10,
    scoreMatrix: matrix,
    topScores,
    overUnder: {
      over15: Math.round(over15 * 1000) / 10,
      over25: Math.round(over25 * 1000) / 10,
      over35: Math.round(over35 * 1000) / 10,
      under25: Math.round((1 - over25) * 1000) / 10
    },
    btts: {
      yes: Math.round(bttsProb * 1000) / 10,
      no: Math.round((1 - bttsProb) * 1000) / 10
    },
    fairOdds: {
      home: fairHomeOdds,
      draw: fairDrawOdds,
      away: fairAwayOdds
    },
    recommendedBet: {
      selection: recommendedSelection,
      confidence,
      reasoning
    }
  };
}

export interface ComputedMatchMarkets {
  totalLambda: number;
  over05: number;
  under05: number;
  over15: number;
  under15: number;
  over25: number;
  under25: number;
  over35: number;
  under35: number;
  dc1X: number;
  dcX2: number;
  dc12: number;
  homeWin: number;
  draw: number;
  awayWin: number;
  btts: number;
  odds: Record<CoreSlipMarket, number>;
}

function round1(val: number): number {
  return Math.round(Math.max(0.5, Math.min(99.5, val)) * 10) / 10;
}

function derivedOddsFromProb(probPct: number): number {
  const p = Math.max(0.04, Math.min(0.97, probPct / 100));
  return Math.max(1.03, Math.min(25, Math.round((1 / p) * 100) / 100));
}

export function computeMatchMarkets(m: Match): ComputedMatchMarkets {
  const lambdaH = Math.max(0.15, m.homeGoalsPred);
  const lambdaA = Math.max(0.15, m.awayGoalsPred);
  const totalLambda = Math.round((lambdaH + lambdaA) * 100) / 100;

  // Use Dixon-Coles 0..14 bivariate Poisson (rho = -0.10) for O/U & BTTS parity with MLE engine
  const rho = -0.10;
  const MAX_G = 14;
  const phArr = Array.from({ length: MAX_G + 1 }, (_, h) => poissonProb(h, lambdaH));
  const paArr = Array.from({ length: MAX_G + 1 }, (_, a) => poissonProb(a, lambdaA));
  let dcTotal = 0;
  let p0 = 0;
  let p1 = 0;
  let p2 = 0;
  let p3 = 0;
  let dcBtts = 0;
  for (let h = 0; h <= MAX_G; h++) {
    for (let a = 0; a <= MAX_G; a++) {
      let tau = 1;
      if (h === 0 && a === 0) tau = Math.max(0.05, 1 - lambdaH * lambdaA * rho);
      else if (h === 0 && a === 1) tau = Math.max(0.05, 1 + lambdaH * rho);
      else if (h === 1 && a === 0) tau = Math.max(0.05, 1 + lambdaA * rho);
      else if (h === 1 && a === 1) tau = Math.max(0.05, 1 - rho);
      const p = Math.max(0, phArr[h] * paArr[a] * tau);
      dcTotal += p;
      const tot = h + a;
      if (tot === 0) p0 += p;
      else if (tot === 1) p1 += p;
      else if (tot === 2) p2 += p;
      else if (tot === 3) p3 += p;
      if (h > 0 && a > 0) dcBtts += p;
    }
  }
  const normDc = Math.max(1e-9, dcTotal);
  const p0n = p0 / normDc;
  const p1n = p1 / normDc;
  const p2n = p2 / normDc;
  const p3n = p3 / normDc;

  const over05 = round1((1 - p0n) * 100);
  const under05 = round1(100 - over05);
  const over15 = round1((1 - p0n - p1n) * 100);
  const under15 = round1(100 - over15);
  const computedOver25 = round1((1 - p0n - p1n - p2n) * 100);
  const over25 = round1(
    typeof m.probabilities?.over25 === 'number' && m.probabilities.over25 > 0
      ? m.probabilities.over25
      : computedOver25
  );
  const under25 = round1(100 - over25);
  const over35 = round1((1 - p0n - p1n - p2n - p3n) * 100);
  const under35 = round1(100 - over35);

  // Normalize 1X2 probabilities
  const sum1X2 = m.probabilities.homeWin + m.probabilities.draw + m.probabilities.awayWin || 100;
  const homeWin = round1((m.probabilities.homeWin / sum1X2) * 100);
  const draw = round1((m.probabilities.draw / sum1X2) * 100);
  const awayWin = round1(100 - homeWin - draw);

  const dc1X = round1(homeWin + draw);
  const dcX2 = round1(draw + awayWin);
  const dc12 = round1(homeWin + awayWin);

  const pBothScore = (dcBtts / normDc) * 100;
  const btts = round1(
    typeof m.probabilities?.btts === 'number' && m.probabilities.btts > 0
      ? m.probabilities.btts
      : pBothScore
  );

  const hasRealBookie1x2 =
    typeof m.odds?.home === 'number' &&
    typeof m.odds?.draw === 'number' &&
    typeof m.odds?.away === 'number' &&
    m.odds.home > 1.01 &&
    m.odds.draw > 1.01 &&
    m.odds.away > 1.01 &&
    Boolean(m.oddsSource) &&
    !m.oddsSource!.startsWith('Model') &&
    !m.oddsSource!.startsWith('Estimated');

  let dc1XOdds = derivedOddsFromProb(dc1X);
  let dcX2Odds = derivedOddsFromProb(dcX2);
  let dc12Odds = derivedOddsFromProb(dc12);
  if (hasRealBookie1x2) {
    const invH = 1 / m.odds.home;
    const invD = 1 / m.odds.draw;
    const invA = 1 / m.odds.away;
    const invSum = invH + invD + invA;
    if (invSum > 0) {
      const pBk1X = Math.max(0.05, Math.min(0.97, (invH + invD) / invSum));
      const pBkX2 = Math.max(0.05, Math.min(0.97, (invD + invA) / invSum));
      const pBk12 = Math.max(0.05, Math.min(0.97, (invH + invA) / invSum));
      dc1XOdds = Math.max(1.03, Math.round((0.97 / pBk1X) * 100) / 100);
      dcX2Odds = Math.max(1.03, Math.round((0.97 / pBkX2) * 100) / 100);
      dc12Odds = Math.max(1.03, Math.round((0.97 / pBk12) * 100) / 100);
    }
  }

  const over25Odds =
    typeof m.odds?.over25 === 'number' && Number.isFinite(m.odds.over25) && m.odds.over25 > 1.01
      ? Math.round(m.odds.over25 * 100) / 100
      : derivedOddsFromProb(over25);
  const under25Odds =
    typeof m.odds?.under25 === 'number' && Number.isFinite(m.odds.under25) && m.odds.under25 > 1.01
      ? Math.round(m.odds.under25 * 100) / 100
      : derivedOddsFromProb(under25);

  return {
    totalLambda,
    over05,
    under05,
    over15,
    under15,
    over25,
    under25,
    over35,
    under35,
    dc1X,
    dcX2,
    dc12,
    homeWin,
    draw,
    awayWin,
    btts,
    odds: {
      OVER_05: derivedOddsFromProb(over05),
      UNDER_05: derivedOddsFromProb(under05),
      OVER_15: derivedOddsFromProb(over15),
      UNDER_15: derivedOddsFromProb(under15),
      OVER_25: over25Odds,
      UNDER_25: under25Odds,
      OVER_35: derivedOddsFromProb(over35),
      UNDER_35: derivedOddsFromProb(under35),
      DC_1X: dc1XOdds,
      DC_X2: dcX2Odds,
      DC_12: dc12Odds,
      HOME_WIN: m.odds.home,
      DRAW: m.odds.draw,
      AWAY_WIN: m.odds.away,
      BTTS: derivedOddsFromProb(btts),
    },
  };
}

function makeSel(
  code: string,
  shortLabel: string,
  label: string,
  rawProbPct: number,
  explicitOdds?: number
): MarketSelection {
  const prob = round1(rawProbPct);
  return {
    code,
    shortLabel,
    label,
    prob,
    odds: explicitOdds ?? derivedOddsFromProb(prob),
  };
}

export function computeFullMatchMarkets(m: Match): FullMarketGroup[] {
  const lambdaH = Math.max(0.15, m.homeGoalsPred);
  const lambdaA = Math.max(0.15, m.awayGoalsPred);
  const totalLambda = lambdaH + lambdaA;
  const mkts = computeMatchMarkets(m);

  // Full-time Dixon-Coles bivariate Poisson grid (0..14 goals each to avoid high-xG truncation)
  const MAX_G = 14;
  const rho = -0.10;
  const hProbs = Array.from({ length: MAX_G + 1 }, (_, h) => poissonProb(h, lambdaH));
  const aProbs = Array.from({ length: MAX_G + 1 }, (_, a) => poissonProb(a, lambdaA));

  const rawCell = (h: number, a: number): number => {
    let tau = 1;
    if (h === 0 && a === 0) tau = Math.max(0.05, 1 - lambdaH * lambdaA * rho);
    else if (h === 0 && a === 1) tau = Math.max(0.05, 1 + lambdaH * rho);
    else if (h === 1 && a === 0) tau = Math.max(0.05, 1 + lambdaA * rho);
    else if (h === 1 && a === 1) tau = Math.max(0.05, 1 - rho);
    return Math.max(0, hProbs[h] * aProbs[a] * tau);
  };

  // Normalize 1X2 grid sums to match calibrated 1X2 match probabilities
  let gridH = 0;
  let gridD = 0;
  let gridA = 0;
  for (let h = 0; h <= MAX_G; h++) {
    for (let a = 0; a <= MAX_G; a++) {
      const p = rawCell(h, a);
      if (h > a) gridH += p;
      else if (h === a) gridD += p;
      else gridA += p;
    }
  }
  const scaleH = (mkts.homeWin / 100) / Math.max(0.01, gridH);
  const scaleD = (mkts.draw / 100) / Math.max(0.01, gridD);
  const scaleA = (mkts.awayWin / 100) / Math.max(0.01, gridA);

  const calibratedCell = (h: number, a: number): number => {
    const base = rawCell(h, a);
    if (h > a) return base * scaleH;
    if (h === a) return base * scaleD;
    return base * scaleA;
  };

  let pTotal45Over = 0;
  let pHome05Over = 0;
  let pHome15Over = 0;
  let pHome25Over = 0;
  let pAway05Over = 0;
  let pAway15Over = 0;
  let pAway25Over = 0;
  let pMG1_2 = 0;
  let pMG1_3 = 0;
  let pMG2_3 = 0;
  let pMG2_4 = 0;
  let pMG3_5 = 0;
  let pMG4Plus = 0;
  let pOdd = 0;
  let pEven = 0;

  let p1AndO15 = 0;
  let p1AndO25 = 0;
  let p1AndU35 = 0;
  let pXAndU25 = 0;
  let p2AndO15 = 0;
  let p2AndO25 = 0;

  let p1AndGG = 0;
  let p1AndNG = 0;
  let pXAndGG = 0;
  let pXAndNG = 0;
  let p2AndGG = 0;
  let p2AndNG = 0;

  let p1XAndO15 = 0;
  let p1XAndU35 = 0;
  let pX2AndO15 = 0;
  let pX2AndU35 = 0;
  let p12AndO15 = 0;
  let p12AndO25 = 0;

  let p1XAndGG = 0;
  let p1XAndNG = 0;
  let pX2AndGG = 0;
  let pX2AndNG = 0;
  let p12AndGG = 0;
  let p12AndNG = 0;

  // European 3-Way Handicap & Asian Handicap
  let pEH_H_m1 = 0;
  let pEH_D_m1 = 0;
  let pEH_A_p1 = 0;
  let pEH_H_p1 = 0;
  let pEH_D_p1 = 0;
  let pEH_A_m1 = 0;

  let pAH_H_m15 = 0;
  let pAH_A_p15 = 0;
  let pAH_H_p15 = 0;
  let pAH_A_m15 = 0;

  let p00 = 0;

  for (let h = 0; h <= MAX_G; h++) {
    for (let a = 0; a <= MAX_G; a++) {
      const p = calibratedCell(h, a);
      const tot = h + a;
      const isHome = h > a;
      const isDraw = h === a;
      const isAway = a > h;
      const isGG = h > 0 && a > 0;

      if (h === 0 && a === 0) p00 += p;
      if (tot >= 5) pTotal45Over += p;
      if (h >= 1) pHome05Over += p;
      if (h >= 2) pHome15Over += p;
      if (h >= 3) pHome25Over += p;
      if (a >= 1) pAway05Over += p;
      if (a >= 2) pAway15Over += p;
      if (a >= 3) pAway25Over += p;

      if (tot >= 1 && tot <= 2) pMG1_2 += p;
      if (tot >= 1 && tot <= 3) pMG1_3 += p;
      if (tot >= 2 && tot <= 3) pMG2_3 += p;
      if (tot >= 2 && tot <= 4) pMG2_4 += p;
      if (tot >= 3 && tot <= 5) pMG3_5 += p;
      if (tot >= 4) pMG4Plus += p;

      if (tot % 2 === 1) pOdd += p;
      else pEven += p;

      if (isHome && tot >= 2) p1AndO15 += p;
      if (isHome && tot >= 3) p1AndO25 += p;
      if (isHome && tot <= 3) p1AndU35 += p;
      if (isDraw && tot <= 2) pXAndU25 += p;
      if (isAway && tot >= 2) p2AndO15 += p;
      if (isAway && tot >= 3) p2AndO25 += p;

      if (isHome && isGG) p1AndGG += p;
      if (isHome && !isGG) p1AndNG += p;
      if (isDraw && isGG) pXAndGG += p;
      if (isDraw && !isGG) pXAndNG += p;
      if (isAway && isGG) p2AndGG += p;
      if (isAway && !isGG) p2AndNG += p;

      if (!isAway && tot >= 2) p1XAndO15 += p;
      if (!isAway && tot <= 3) p1XAndU35 += p;
      if (!isHome && tot >= 2) pX2AndO15 += p;
      if (!isHome && tot <= 3) pX2AndU35 += p;
      if (!isDraw && tot >= 2) p12AndO15 += p;
      if (!isDraw && tot >= 3) p12AndO25 += p;

      if (!isAway && isGG) p1XAndGG += p;
      if (!isAway && !isGG) p1XAndNG += p;
      if (!isHome && isGG) pX2AndGG += p;
      if (!isHome && !isGG) pX2AndNG += p;
      if (!isDraw && isGG) p12AndGG += p;
      if (!isDraw && !isGG) p12AndNG += p;

      // EH (0:1) => h - 1 vs a
      if (h - 1 > a) pEH_H_m1 += p;
      else if (h - 1 === a) pEH_D_m1 += p;
      else pEH_A_p1 += p;

      // EH (1:0) => h + 1 vs a
      if (h + 1 > a) pEH_H_p1 += p;
      else if (h + 1 === a) pEH_D_p1 += p;
      else pEH_A_m1 += p;

      if (h - a >= 2) pAH_H_m15 += p;
      else pAH_A_p15 += p;

      if (a - h >= 2) pAH_A_m15 += p;
      else pAH_H_p15 += p;
    }
  }

  // Normalize grid totals slightly for display clarity
  const sumAll = Math.max(0.01, pOdd + pEven);
  const pct = (val: number) => (val / sumAll) * 100;

  // 1st Half (~45% of goals) & 2nd Half (~55% of goals) Poisson
  const lH1 = lambdaH * 0.45;
  const lA1 = lambdaA * 0.45;
  const lH2 = lambdaH * 0.55;
  const lA2 = lambdaA * 0.55;

  let ht1 = 0, htX = 0, ht2 = 0, htO05 = 0, htO15 = 0, htGG = 0;
  const htGrid: number[][] = [];
  for (let h1 = 0; h1 <= 4; h1++) {
    htGrid[h1] = [];
    for (let a1 = 0; a1 <= 4; a1++) {
      const p = poissonProb(h1, lH1) * poissonProb(a1, lA1);
      htGrid[h1][a1] = p;
      if (h1 > a1) ht1 += p;
      else if (h1 === a1) htX += p;
      else ht2 += p;
      if (h1 + a1 >= 1) htO05 += p;
      if (h1 + a1 >= 2) htO15 += p;
      if (h1 > 0 && a1 > 0) htGG += p;
    }
  }

  let sh1 = 0, shX = 0, sh2 = 0, shO05 = 0, shO15 = 0;
  const shGrid: number[][] = [];
  for (let h2 = 0; h2 <= 4; h2++) {
    shGrid[h2] = [];
    for (let a2 = 0; a2 <= 4; a2++) {
      const p = poissonProb(h2, lH2) * poissonProb(a2, lA2);
      shGrid[h2][a2] = p;
      if (h2 > a2) sh1 += p;
      else if (h2 === a2) shX += p;
      else sh2 += p;
      if (h2 + a2 >= 1) shO05 += p;
      if (h2 + a2 >= 2) shO15 += p;
    }
  }

  // HT/FT & Highest Scoring Half via exact 1H x 2H convolution
  const htftCounts: Record<string, number> = {
    '1/1': 0, 'X/1': 0, '2/1': 0,
    '1/X': 0, 'X/X': 0, '2/X': 0,
    '1/2': 0, 'X/2': 0, '2/2': 0,
  };
  let pHigh1H = 0, pHigh2H = 0, pHighTie = 0;
  let htftTotal = 0;

  for (let h1 = 0; h1 <= 4; h1++) {
    for (let a1 = 0; a1 <= 4; a1++) {
      const p1 = htGrid[h1][a1];
      const htRes = h1 > a1 ? '1' : h1 === a1 ? 'X' : '2';
      const t1 = h1 + a1;
      for (let h2 = 0; h2 <= 4; h2++) {
        for (let a2 = 0; a2 <= 4; a2++) {
          const p = p1 * shGrid[h2][a2];
          htftTotal += p;
          const fh = h1 + h2;
          const fa = a1 + a2;
          const ftRes = fh > fa ? '1' : fh === fa ? 'X' : '2';
          htftCounts[`${htRes}/${ftRes}`] += p;

          const t2 = h2 + a2;
          if (t1 > t2) pHigh1H += p;
          else if (t2 > t1) pHigh2H += p;
          else pHighTie += p;
        }
      }
    }
  }

  // DNB, HNB, ANB
  const dnbDenom = Math.max(1, mkts.homeWin + mkts.awayWin);
  const dnb1 = (mkts.homeWin / dnbDenom) * 100;
  const dnb2 = (mkts.awayWin / dnbDenom) * 100;

  const hnbDenom = Math.max(1, mkts.draw + mkts.awayWin);
  const hnbAway = (mkts.awayWin / hnbDenom) * 100;
  const hnbDraw = (mkts.draw / hnbDenom) * 100;

  const anbDenom = Math.max(1, mkts.homeWin + mkts.draw);
  const anbHome = (mkts.homeWin / anbDenom) * 100;
  const anbDraw = (mkts.draw / anbDenom) * 100;

  // 1UP & 2UP early-lead payout models (winning OR scoring first/taking lead at any stage)
  const shareH = lambdaH / totalLambda;
  const shareA = lambdaA / totalLambda;
  const p1UP_Home = Math.min(96, mkts.homeWin + mkts.draw * (1 - p00) * shareH * 0.85 + mkts.awayWin * shareH * 0.35);
  const p1UP_Away = Math.min(96, mkts.awayWin + mkts.draw * (1 - p00) * shareA * 0.85 + mkts.homeWin * shareA * 0.35);

  let pLead2Home = 0;
  let pLead2Away = 0;
  for (let h = 0; h <= MAX_G; h++) {
    for (let a = 0; a <= MAX_G; a++) {
      const p = calibratedCell(h, a);
      if (h - a >= 2) pLead2Home += p;
      else if (h - a === 1 && h >= 2) pLead2Home += p * 0.24;
      if (a - h >= 2) pLead2Away += p;
      else if (a - h === 1 && a >= 2) pLead2Away += p * 0.24;
    }
  }

  // 1st Goal / Next Goal
  const pNoGoal = p00 * 100;
  const pFirstHome = (1 - p00) * shareH * 100;
  const pFirstAway = (1 - p00) * shareA * 100;

  // Clean Sheet
  const pHomeCS = Math.exp(-lambdaA) * 100;
  const pAwayCS = Math.exp(-lambdaH) * 100;

  // Win Either / Both Halves
  const pHomeEitherHalf = (1 - (1 - ht1) * (1 - sh1)) * 100;
  const pAwayEitherHalf = (1 - (1 - ht2) * (1 - sh2)) * 100;
  const pHomeBothHalves = ht1 * sh1 * 100;
  const pAwayBothHalves = ht2 * sh2 * 100;

  // Corners O/U (calibrated from xG attacking tempo & real stats if available)
  const statCorners =
    m.matchStats?.homeCorners !== undefined && m.matchStats?.awayCorners !== undefined
      ? (m.matchStats.homeCorners + m.matchStats.awayCorners) * 0.35 + (6.8 + totalLambda * 1.15) * 0.65
      : 6.8 + totalLambda * 1.15;
  const lambdaCorners = Math.max(6.5, Math.min(13.5, statCorners));
  const cornersCDF = (kMax: number) => {
    let sum = 0;
    for (let k = 0; k <= kMax; k++) sum += poissonProb(k, lambdaCorners);
    return sum * 100;
  };

  // Bookings / Cards O/U (calibrated from match parity & tempo)
  const parity = 1 - Math.abs(mkts.homeWin - mkts.awayWin) / 100;
  const lambdaCards = Math.max(2.6, Math.min(6.2, 3.2 + parity * 1.25 + totalLambda * 0.14));
  const cardsCDF = (kMax: number) => {
    let sum = 0;
    for (let k = 0; k <= kMax; k++) sum += poissonProb(k, lambdaCards);
    return sum * 100;
  };

  const homeCode = m.homeTeam.split(' ')[0];
  const awayCode = m.awayTeam.split(' ')[0];

  return [
    {
      id: '1X2',
      title: '1X2 (Full Time)',
      category: 'MAIN',
      selections: [
        makeSel('HOME_WIN', `${homeCode} (1)`, `${m.homeTeam} Win (1)`, mkts.homeWin, m.odds.home),
        makeSel('DRAW', 'Draw (X)', 'Draw (X)', mkts.draw, m.odds.draw),
        makeSel('AWAY_WIN', `${awayCode} (2)`, `${m.awayTeam} Win (2)`, mkts.awayWin, m.odds.away),
      ],
    },
    {
      id: '1UP',
      title: '1UP (1-Goal Lead Early Payout)',
      category: 'MAIN',
      selections: [
        makeSel('1UP_HOME', `${homeCode} 1UP`, `${m.homeTeam} 1UP`, p1UP_Home),
        makeSel('1UP_AWAY', `${awayCode} 1UP`, `${m.awayTeam} 1UP`, p1UP_Away),
      ],
    },
    {
      id: '2UP',
      title: '2UP (2-Goal Lead Early Payout)',
      category: 'MAIN',
      selections: [
        makeSel('2UP_HOME', `${homeCode} 2UP`, `${m.homeTeam} 2UP`, pct(pLead2Home)),
        makeSel('2UP_AWAY', `${awayCode} 2UP`, `${m.awayTeam} 2UP`, pct(pLead2Away)),
      ],
    },
    {
      id: 'DOUBLE_CHANCE',
      title: 'Double Chance (1X, X2, 12)',
      category: 'MAIN',
      selections: [
        makeSel('DC_1X', '1X', `${m.homeTeam} or Draw (1X)`, mkts.dc1X, mkts.odds.DC_1X),
        makeSel('DC_X2', 'X2', `Draw or ${m.awayTeam} (X2)`, mkts.dcX2, mkts.odds.DC_X2),
        makeSel('DC_12', '12', `${m.homeTeam} or ${m.awayTeam} (12)`, mkts.dc12, mkts.odds.DC_12),
      ],
    },
    {
      id: 'DNB',
      title: 'Draw No Bet (DNB)',
      category: 'MAIN',
      selections: [
        makeSel('DNB_1', `${homeCode} DNB`, `${m.homeTeam} Draw No Bet`, dnb1),
        makeSel('DNB_2', `${awayCode} DNB`, `${m.awayTeam} Draw No Bet`, dnb2),
      ],
    },
    {
      id: 'HNB_ANB',
      title: 'Home No Bet / Away No Bet',
      category: 'MAIN',
      selections: [
        makeSel('HNB_2', `HNB · ${awayCode}`, `Home No Bet (${m.awayTeam})`, hnbAway),
        makeSel('HNB_X', 'HNB · Draw', 'Home No Bet (Draw)', hnbDraw),
        makeSel('ANB_1', `ANB · ${homeCode}`, `Away No Bet (${m.homeTeam})`, anbHome),
        makeSel('ANB_X', 'ANB · Draw', 'Away No Bet (Draw)', anbDraw),
      ],
    },
    {
      id: 'OVER_UNDER',
      title: 'Over/Under (O/U)',
      category: 'GOALS',
      selections: [
        makeSel('OVER_05', 'Over 0.5', 'Over 0.5 Goals', mkts.over05, mkts.odds.OVER_05),
        makeSel('UNDER_05', 'Under 0.5', 'Under 0.5 Goals', mkts.under05, mkts.odds.UNDER_05),
        makeSel('OVER_15', 'Over 1.5', 'Over 1.5 Goals', mkts.over15, mkts.odds.OVER_15),
        makeSel('UNDER_15', 'Under 1.5', 'Under 1.5 Goals', mkts.under15, mkts.odds.UNDER_15),
        makeSel('OVER_25', 'Over 2.5', 'Over 2.5 Goals', mkts.over25, mkts.odds.OVER_25),
        makeSel('UNDER_25', 'Under 2.5', 'Under 2.5 Goals', mkts.under25, mkts.odds.UNDER_25),
        makeSel('OVER_35', 'Over 3.5', 'Over 3.5 Goals', mkts.over35, mkts.odds.OVER_35),
        makeSel('UNDER_35', 'Under 3.5', 'Under 3.5 Goals', mkts.under35, mkts.odds.UNDER_35),
        makeSel('OVER_45', 'Over 4.5', 'Over 4.5 Goals', pct(pTotal45Over)),
        makeSel('UNDER_45', 'Under 4.5', 'Under 4.5 Goals', 100 - pct(pTotal45Over)),
      ],
    },
    {
      id: 'GG_NG',
      title: 'GG / NG (Both Teams to Score)',
      category: 'GOALS',
      selections: [
        makeSel('BTTS', 'GG (Yes)', 'Both Teams Score (GG)', mkts.btts, mkts.odds.BTTS),
        makeSel('BTTS_NO', 'NG (No)', 'Both Teams Not to Score (NG)', 100 - mkts.btts),
      ],
    },
    {
      id: 'TEAM_OU',
      title: 'Home Over/Under & Away Over/Under',
      category: 'GOALS',
      selections: [
        makeSel('HOME_O05', `${homeCode} O0.5`, `${m.homeTeam} Over 0.5 Goals`, pct(pHome05Over)),
        makeSel('HOME_U05', `${homeCode} U0.5`, `${m.homeTeam} Under 0.5 Goals`, 100 - pct(pHome05Over)),
        makeSel('HOME_O15', `${homeCode} O1.5`, `${m.homeTeam} Over 1.5 Goals`, pct(pHome15Over)),
        makeSel('HOME_U15', `${homeCode} U1.5`, `${m.homeTeam} Under 1.5 Goals`, 100 - pct(pHome15Over)),
        makeSel('HOME_O25', `${homeCode} O2.5`, `${m.homeTeam} Over 2.5 Goals`, pct(pHome25Over)),
        makeSel('AWAY_O05', `${awayCode} O0.5`, `${m.awayTeam} Over 0.5 Goals`, pct(pAway05Over)),
        makeSel('AWAY_U05', `${awayCode} U0.5`, `${m.awayTeam} Under 0.5 Goals`, 100 - pct(pAway05Over)),
        makeSel('AWAY_O15', `${awayCode} O1.5`, `${m.awayTeam} Over 1.5 Goals`, pct(pAway15Over)),
        makeSel('AWAY_U15', `${awayCode} U1.5`, `${m.awayTeam} Under 1.5 Goals`, 100 - pct(pAway15Over)),
        makeSel('AWAY_O25', `${awayCode} O2.5`, `${m.awayTeam} Over 2.5 Goals`, pct(pAway25Over)),
      ],
    },
    {
      id: 'MULTI_GOALS',
      title: 'Multi-Goals',
      category: 'GOALS',
      selections: [
        makeSel('MG_1_2', '1–2 Goals', 'Multi-Goals 1-2', pct(pMG1_2)),
        makeSel('MG_1_3', '1–3 Goals', 'Multi-Goals 1-3', pct(pMG1_3)),
        makeSel('MG_2_3', '2–3 Goals', 'Multi-Goals 2-3', pct(pMG2_3)),
        makeSel('MG_2_4', '2–4 Goals', 'Multi-Goals 2-4', pct(pMG2_4)),
        makeSel('MG_3_5', '3–5 Goals', 'Multi-Goals 3-5', pct(pMG3_5)),
        makeSel('MG_4_PLUS', '4+ Goals', 'Multi-Goals 4+', pct(pMG4Plus)),
      ],
    },
    {
      id: '1X2_OU',
      title: '1X2 & Over/Under',
      category: 'COMBOS',
      selections: [
        makeSel('1X2_1_O15', '1 & O1.5', `${m.homeTeam} Win & Over 1.5`, pct(p1AndO15)),
        makeSel('1X2_1_O25', '1 & O2.5', `${m.homeTeam} Win & Over 2.5`, pct(p1AndO25)),
        makeSel('1X2_1_U35', '1 & U3.5', `${m.homeTeam} Win & Under 3.5`, pct(p1AndU35)),
        makeSel('1X2_X_U25', 'X & U2.5', 'Draw & Under 2.5', pct(pXAndU25)),
        makeSel('1X2_2_O15', '2 & O1.5', `${m.awayTeam} Win & Over 1.5`, pct(p2AndO15)),
        makeSel('1X2_2_O25', '2 & O2.5', `${m.awayTeam} Win & Over 2.5`, pct(p2AndO25)),
      ],
    },
    {
      id: '1X2_GG_NG',
      title: '1X2 & GG/NG',
      category: 'COMBOS',
      selections: [
        makeSel('1X2_1_GG', '1 & GG', `${m.homeTeam} Win & GG`, pct(p1AndGG)),
        makeSel('1X2_1_NG', '1 & NG', `${m.homeTeam} Win & NG`, pct(p1AndNG)),
        makeSel('1X2_X_GG', 'X & GG', 'Draw & GG', pct(pXAndGG)),
        makeSel('1X2_X_NG', 'X & NG', 'Draw & NG', pct(pXAndNG)),
        makeSel('1X2_2_GG', '2 & GG', `${m.awayTeam} Win & GG`, pct(p2AndGG)),
        makeSel('1X2_2_NG', '2 & NG', `${m.awayTeam} Win & NG`, pct(p2AndNG)),
      ],
    },
    {
      id: 'DC_OU',
      title: 'Double Chance & Over/Under',
      category: 'COMBOS',
      selections: [
        makeSel('DC_1X_O15', '1X & O1.5', 'Double Chance 1X & Over 1.5', pct(p1XAndO15)),
        makeSel('DC_1X_U35', '1X & U3.5', 'Double Chance 1X & Under 3.5', pct(p1XAndU35)),
        makeSel('DC_X2_O15', 'X2 & O1.5', 'Double Chance X2 & Over 1.5', pct(pX2AndO15)),
        makeSel('DC_X2_U35', 'X2 & U3.5', 'Double Chance X2 & Under 3.5', pct(pX2AndU35)),
        makeSel('DC_12_O15', '12 & O1.5', 'Double Chance 12 & Over 1.5', pct(p12AndO15)),
        makeSel('DC_12_O25', '12 & O2.5', 'Double Chance 12 & Over 2.5', pct(p12AndO25)),
      ],
    },
    {
      id: 'DC_GG_NG',
      title: 'Double Chance & GG/NG',
      category: 'COMBOS',
      selections: [
        makeSel('DC_1X_GG', '1X & GG', 'Double Chance 1X & GG', pct(p1XAndGG)),
        makeSel('DC_1X_NG', '1X & NG', 'Double Chance 1X & NG', pct(p1XAndNG)),
        makeSel('DC_X2_GG', 'X2 & GG', 'Double Chance X2 & GG', pct(pX2AndGG)),
        makeSel('DC_X2_NG', 'X2 & NG', 'Double Chance X2 & NG', pct(pX2AndNG)),
        makeSel('DC_12_GG', '12 & GG', 'Double Chance 12 & GG', pct(p12AndGG)),
        makeSel('DC_12_NG', '12 & NG', 'Double Chance 12 & NG', pct(p12AndNG)),
      ],
    },
    {
      id: 'HT_1X2',
      title: '1st Half 1X2',
      category: 'HALVES',
      selections: [
        makeSel('HT_1', `HT ${homeCode} (1)`, `1st Half ${m.homeTeam}`, ht1 * 100),
        makeSel('HT_X', 'HT Draw (X)', '1st Half Draw', htX * 100),
        makeSel('HT_2', `HT ${awayCode} (2)`, `1st Half ${m.awayTeam}`, ht2 * 100),
      ],
    },
    {
      id: 'HT_OU',
      title: '1st Half Over/Under',
      category: 'HALVES',
      selections: [
        makeSel('HT_O05', 'HT O0.5', '1st Half Over 0.5 Goals', htO05 * 100),
        makeSel('HT_U05', 'HT U0.5', '1st Half Under 0.5 Goals', (1 - htO05) * 100),
        makeSel('HT_O15', 'HT O1.5', '1st Half Over 1.5 Goals', htO15 * 100),
        makeSel('HT_U15', 'HT U1.5', '1st Half Under 1.5 Goals', (1 - htO15) * 100),
      ],
    },
    {
      id: 'HT_DC',
      title: '1st Half Double Chance',
      category: 'HALVES',
      selections: [
        makeSel('HT_DC_1X', 'HT 1X', '1st Half Double Chance 1X', (ht1 + htX) * 100),
        makeSel('HT_DC_X2', 'HT X2', '1st Half Double Chance X2', (htX + ht2) * 100),
        makeSel('HT_DC_12', 'HT 12', '1st Half Double Chance 12', (ht1 + ht2) * 100),
      ],
    },
    {
      id: 'HT_GG_NG',
      title: '1st Half GG/NG',
      category: 'HALVES',
      selections: [
        makeSel('HT_GG', 'HT GG', '1st Half Both Teams Score', htGG * 100),
        makeSel('HT_NG', 'HT NG', '1st Half No Both Teams Score', (1 - htGG) * 100),
      ],
    },
    {
      id: '2H_1X2',
      title: '2nd Half 1X2',
      category: 'HALVES',
      selections: [
        makeSel('SH_1', `2H ${homeCode} (1)`, `2nd Half ${m.homeTeam}`, sh1 * 100),
        makeSel('SH_X', '2H Draw (X)', '2nd Half Draw', shX * 100),
        makeSel('SH_2', `2H ${awayCode} (2)`, `2nd Half ${m.awayTeam}`, sh2 * 100),
      ],
    },
    {
      id: '2H_OU',
      title: '2nd Half Over/Under',
      category: 'HALVES',
      selections: [
        makeSel('SH_O05', '2H O0.5', '2nd Half Over 0.5 Goals', shO05 * 100),
        makeSel('SH_U05', '2H U0.5', '2nd Half Under 0.5 Goals', (1 - shO05) * 100),
        makeSel('SH_O15', '2H O1.5', '2nd Half Over 1.5 Goals', shO15 * 100),
        makeSel('SH_U15', '2H U1.5', '2nd Half Under 1.5 Goals', (1 - shO15) * 100),
      ],
    },
    {
      id: 'HT_FT',
      title: 'Half-Time / Full-Time (HT/FT)',
      category: 'HALVES',
      selections: (['1/1', 'X/1', '2/1', '1/X', 'X/X', '2/X', '1/2', 'X/2', '2/2'] as const).map(
        code =>
          makeSel(
            `HTFT_${code.replace('/', '_')}`,
            code,
            `HT/FT ${code}`,
            (htftCounts[code] / Math.max(0.01, htftTotal)) * 100
          )
      ),
    },
    {
      id: 'HIGHEST_HALF',
      title: 'Highest Scoring Half',
      category: 'HALVES',
      selections: [
        makeSel('HSH_1', '1st Half', 'Highest Scoring Half: 1st Half', (pHigh1H / Math.max(0.01, htftTotal)) * 100),
        makeSel('HSH_2', '2nd Half', 'Highest Scoring Half: 2nd Half', (pHigh2H / Math.max(0.01, htftTotal)) * 100),
        makeSel('HSH_TIE', 'Tie', 'Highest Scoring Half: Tie', (pHighTie / Math.max(0.01, htftTotal)) * 100),
      ],
    },
    {
      id: 'EH_3WAY',
      title: '3-Way Handicap (European Handicap)',
      category: 'HANDICAPS',
      selections: [
        makeSel('EH_H_M1', `${homeCode} -1`, `EH ${m.homeTeam} (-1)`, pct(pEH_H_m1)),
        makeSel('EH_D_M1', 'Draw (-1)', `EH Draw (${m.homeTeam} -1)`, pct(pEH_D_m1)),
        makeSel('EH_A_P1', `${awayCode} +1`, `EH ${m.awayTeam} (+1)`, pct(pEH_A_p1)),
        makeSel('EH_H_P1', `${homeCode} +1`, `EH ${m.homeTeam} (+1)`, pct(pEH_H_p1)),
        makeSel('EH_D_P1', 'Draw (+1)', `EH Draw (${m.awayTeam} -1)`, pct(pEH_D_p1)),
        makeSel('EH_A_M1', `${awayCode} -1`, `EH ${m.awayTeam} (-1)`, pct(pEH_A_m1)),
      ],
    },
    {
      id: 'ASIAN_HANDICAP',
      title: 'Asian Handicap',
      category: 'HANDICAPS',
      selections: [
        makeSel('AH_H_M15', `${homeCode} -1.5`, `AH ${m.homeTeam} -1.5`, pct(pAH_H_m15)),
        makeSel('AH_A_P15', `${awayCode} +1.5`, `AH ${m.awayTeam} +1.5`, pct(pAH_A_p15)),
        makeSel('AH_H_M05', `${homeCode} -0.5`, `AH ${m.homeTeam} -0.5`, mkts.homeWin),
        makeSel('AH_A_P05', `${awayCode} +0.5`, `AH ${m.awayTeam} +0.5`, mkts.dcX2),
        makeSel('AH_H_00', `${homeCode} 0.0`, `AH ${m.homeTeam} 0.0`, dnb1),
        makeSel('AH_A_00', `${awayCode} 0.0`, `AH ${m.awayTeam} 0.0`, dnb2),
        makeSel('AH_H_P15', `${homeCode} +1.5`, `AH ${m.homeTeam} +1.5`, pct(pAH_H_p15)),
        makeSel('AH_A_M15', `${awayCode} -1.5`, `AH ${m.awayTeam} -1.5`, pct(pAH_A_m15)),
      ],
    },
    {
      id: 'ODD_EVEN',
      title: 'Odd/Even Total Goals',
      category: 'SPECIALS',
      selections: [
        makeSel('GOALS_ODD', 'Odd', 'Total Goals: Odd', pct(pOdd)),
        makeSel('GOALS_EVEN', 'Even', 'Total Goals: Even', pct(pEven)),
      ],
    },
    {
      id: 'FIRST_GOAL',
      title: '1st Goal / Next Goal',
      category: 'SPECIALS',
      selections: [
        makeSel('FG_HOME', `${homeCode} 1st`, `1st Goal: ${m.homeTeam}`, pFirstHome),
        makeSel('FG_NONE', 'No Goal', '1st Goal: No Goal', pNoGoal),
        makeSel('FG_AWAY', `${awayCode} 1st`, `1st Goal: ${m.awayTeam}`, pFirstAway),
      ],
    },
    {
      id: 'CLEAN_SHEET',
      title: 'Clean Sheet (Home / Away)',
      category: 'SPECIALS',
      selections: [
        makeSel('CS_HOME_YES', `${homeCode} CS Yes`, `${m.homeTeam} Clean Sheet: Yes`, pHomeCS),
        makeSel('CS_HOME_NO', `${homeCode} CS No`, `${m.homeTeam} Clean Sheet: No`, 100 - pHomeCS),
        makeSel('CS_AWAY_YES', `${awayCode} CS Yes`, `${m.awayTeam} Clean Sheet: Yes`, pAwayCS),
        makeSel('CS_AWAY_NO', `${awayCode} CS No`, `${m.awayTeam} Clean Sheet: No`, 100 - pAwayCS),
      ],
    },
    {
      id: 'WIN_EITHER_HALF',
      title: 'Win Either Half',
      category: 'HALVES',
      selections: [
        makeSel('WEH_HOME', `${homeCode} Either`, `${m.homeTeam} to Win Either Half`, pHomeEitherHalf),
        makeSel('WEH_AWAY', `${awayCode} Either`, `${m.awayTeam} to Win Either Half`, pAwayEitherHalf),
      ],
    },
    {
      id: 'WIN_BOTH_HALVES',
      title: 'Win Both Halves',
      category: 'HALVES',
      selections: [
        makeSel('WBH_HOME', `${homeCode} Both`, `${m.homeTeam} to Win Both Halves`, pHomeBothHalves),
        makeSel('WBH_AWAY', `${awayCode} Both`, `${m.awayTeam} to Win Both Halves`, pAwayBothHalves),
      ],
    },
    {
      id: 'CORNERS_OU',
      title: 'Corners Over/Under',
      category: 'SPECIALS',
      selections: [
        makeSel('CORNERS_O75', 'Corners O7.5', 'Total Corners Over 7.5', 100 - cornersCDF(7)),
        makeSel('CORNERS_U75', 'Corners U7.5', 'Total Corners Under 7.5', cornersCDF(7)),
        makeSel('CORNERS_O85', 'Corners O8.5', 'Total Corners Over 8.5', 100 - cornersCDF(8)),
        makeSel('CORNERS_U85', 'Corners U8.5', 'Total Corners Under 8.5', cornersCDF(8)),
        makeSel('CORNERS_O95', 'Corners O9.5', 'Total Corners Over 9.5', 100 - cornersCDF(9)),
        makeSel('CORNERS_U95', 'Corners U9.5', 'Total Corners Under 9.5', cornersCDF(9)),
        makeSel('CORNERS_O105', 'Corners O10.5', 'Total Corners Over 10.5', 100 - cornersCDF(10)),
        makeSel('CORNERS_U105', 'Corners U10.5', 'Total Corners Under 10.5', cornersCDF(10)),
      ],
    },
    {
      id: 'CARDS_OU',
      title: 'Bookings / Cards Over/Under',
      category: 'SPECIALS',
      selections: [
        makeSel('CARDS_O25', 'Cards O2.5', 'Total Bookings Over 2.5', 100 - cardsCDF(2)),
        makeSel('CARDS_U25', 'Cards U2.5', 'Total Bookings Under 2.5', cardsCDF(2)),
        makeSel('CARDS_O35', 'Cards O3.5', 'Total Bookings Over 3.5', 100 - cardsCDF(3)),
        makeSel('CARDS_U35', 'Cards U3.5', 'Total Bookings Under 3.5', cardsCDF(3)),
        makeSel('CARDS_O45', 'Cards O4.5', 'Total Bookings Over 4.5', 100 - cardsCDF(4)),
        makeSel('CARDS_U45', 'Cards U4.5', 'Total Bookings Under 4.5', cardsCDF(4)),
        makeSel('CARDS_O55', 'Cards O5.5', 'Total Bookings Over 5.5', 100 - cardsCDF(5)),
        makeSel('CARDS_U55', 'Cards U5.5', 'Total Bookings Under 5.5', cardsCDF(5)),
      ],
    },
  ];
}

export function buildLegFromMatch(m: Match, market: SlipMarket, reason?: string): SlipLeg {
  const mkts = computeMatchMarkets(m);
  let label = '';
  let modelProb = 0;
  let odds = 1.5;

  switch (market) {
    case 'OVER_05':
      label = 'Over 0.5 Goals';
      modelProb = mkts.over05;
      odds = mkts.odds.OVER_05;
      break;
    case 'UNDER_05':
      label = 'Under 0.5 Goals';
      modelProb = mkts.under05;
      odds = mkts.odds.UNDER_05;
      break;
    case 'OVER_15':
      label = 'Over 1.5 Goals';
      modelProb = mkts.over15;
      odds = mkts.odds.OVER_15;
      break;
    case 'UNDER_15':
      label = 'Under 1.5 Goals';
      modelProb = mkts.under15;
      odds = mkts.odds.UNDER_15;
      break;
    case 'OVER_25':
      label = 'Over 2.5 Goals';
      modelProb = mkts.over25;
      odds = mkts.odds.OVER_25;
      break;
    case 'UNDER_25':
      label = 'Under 2.5 Goals';
      modelProb = mkts.under25;
      odds = mkts.odds.UNDER_25;
      break;
    case 'OVER_35':
      label = 'Over 3.5 Goals';
      modelProb = mkts.over35;
      odds = mkts.odds.OVER_35;
      break;
    case 'UNDER_35':
      label = 'Under 3.5 Goals';
      modelProb = mkts.under35;
      odds = mkts.odds.UNDER_35;
      break;
    case 'DC_1X':
      label = `${m.homeTeam} or Draw (1X)`;
      modelProb = mkts.dc1X;
      odds = mkts.odds.DC_1X;
      break;
    case 'DC_X2':
      label = `Draw or ${m.awayTeam} (X2)`;
      modelProb = mkts.dcX2;
      odds = mkts.odds.DC_X2;
      break;
    case 'DC_12':
      label = `${m.homeTeam} or ${m.awayTeam} (12)`;
      modelProb = mkts.dc12;
      odds = mkts.odds.DC_12;
      break;
    case 'HOME_WIN':
      label = `${m.homeTeam} Win (1)`;
      modelProb = mkts.homeWin;
      odds = mkts.odds.HOME_WIN;
      break;
    case 'DRAW':
      label = 'Draw (X)';
      modelProb = mkts.draw;
      odds = mkts.odds.DRAW;
      break;
    case 'AWAY_WIN':
      label = `${m.awayTeam} Win (2)`;
      modelProb = mkts.awayWin;
      odds = mkts.odds.AWAY_WIN;
      break;
    case 'BTTS':
      label = 'Both Teams Score (BTTS)';
      modelProb = mkts.btts;
      odds = mkts.odds.BTTS;
      break;
    case 'DNB_1': {
      const denom = Math.max(1, mkts.homeWin + mkts.awayWin);
      modelProb = round1((mkts.homeWin / denom) * 100);
      label = `${m.homeTeam} Draw No Bet`;
      odds = derivedOddsFromProb(modelProb);
      if (
        typeof m.odds?.home === 'number' &&
        typeof m.odds?.away === 'number' &&
        m.odds.home > 1.01 &&
        m.odds.away > 1.01 &&
        Boolean(m.oddsSource) &&
        !m.oddsSource!.startsWith('Model') &&
        !m.oddsSource!.startsWith('Estimated')
      ) {
        const invH = 1 / m.odds.home;
        const invA = 1 / m.odds.away;
        if (invH + invA > 0) {
          odds = Math.max(1.03, Math.round((0.97 / (invH / (invH + invA))) * 100) / 100);
        }
      }
      break;
    }
    case 'DNB_2': {
      const denom = Math.max(1, mkts.homeWin + mkts.awayWin);
      modelProb = round1((mkts.awayWin / denom) * 100);
      label = `${m.awayTeam} Draw No Bet`;
      odds = derivedOddsFromProb(modelProb);
      if (
        typeof m.odds?.home === 'number' &&
        typeof m.odds?.away === 'number' &&
        m.odds.home > 1.01 &&
        m.odds.away > 1.01 &&
        Boolean(m.oddsSource) &&
        !m.oddsSource!.startsWith('Model') &&
        !m.oddsSource!.startsWith('Estimated')
      ) {
        const invH = 1 / m.odds.home;
        const invA = 1 / m.odds.away;
        if (invH + invA > 0) {
          odds = Math.max(1.03, Math.round((0.97 / (invA / (invH + invA))) * 100) / 100);
        }
      }
      break;
    }
    default: {
      const fullGroups = computeFullMatchMarkets(m);
      const found = fullGroups.flatMap(g => g.selections).find(s => s.code === market);
      if (found) {
        label = found.label;
        modelProb = found.prob;
        odds = found.odds;
      } else {
        label = String(market);
        modelProb = 50;
        odds = 1.9;
      }
      break;
    }
  }

  const safetyTier: 'ULTRA_LOCK' | 'BANKER' | 'SOLID' =
    modelProb >= 88 ? 'ULTRA_LOCK' : modelProb >= 75 ? 'BANKER' : 'SOLID';

  const autoReason =
    reason ??
    `Combined λ xG ${mkts.totalLambda.toFixed(2)} (${m.homeGoalsPred} - ${m.awayGoalsPred}) gives ${modelProb}% certainty.`;

  return {
    matchId: m.id,
    date: m.date,
    league: m.league,
    homeTeam: m.homeTeam,
    awayTeam: m.awayTeam,
    market,
    label,
    odds,
    modelProb,
    reason: autoReason,
    safetyTier,
    status: m.status,
    realHomeGoals: m.realHomeGoals,
    realAwayGoals: m.realAwayGoals,
    realScore: m.realScore,
  };
}

export function evaluateLegOutcome(
  leg: SlipLeg
): 'WON' | 'LOST' | 'PUSH' | 'PENDING' | 'HALF_WON' | 'HALF_LOST' {
  if (leg.status !== 'FINISHED' || leg.realHomeGoals === null || leg.realAwayGoals === null) {
    return 'PENDING';
  }
  const outcome: MarketSettlementOutcome = settleMarketOnScoreline(
    leg.realHomeGoals,
    leg.realAwayGoals,
    leg.market
  );
  if (outcome === 'UNSUPPORTED') return 'PENDING';
  return outcome;
}

export function evaluateLegResult(leg: SlipLeg): 'WON' | 'LOST' | 'PENDING' {
  const outcome = evaluateLegOutcome(leg);
  if (outcome === 'PUSH' || outcome === 'HALF_WON' || outcome === 'HALF_LOST') {
    return outcome === 'HALF_WON' ? 'WON' : outcome === 'HALF_LOST' ? 'LOST' : 'PENDING';
  }
  return outcome;
}

export interface LockSlipOptions {
  tier: 'ULTRA_SAFE' | 'BANKER' | 'BALANCED';
  legCount: number;
  allowedMarkets: SlipMarket[];
  scope: 'AUTO' | 'UPCOMING' | 'ALL';
  league?: string;
}

export function generateBestLockSlip(
  matches: Match[],
  options: LockSlipOptions
): { slipLegs: SlipLeg[]; topCandidates: SlipLeg[] } {
  const { tier, legCount, allowedMarkets, scope, league } = options;

  let pool = matches;
  if (league && league !== 'ALL') {
    pool = pool.filter(m => m.league === league);
  }

  const upcomingPool = pool.filter(m => m.status === 'UPCOMING');
  if (scope === 'UPCOMING') {
    pool = upcomingPool;
  } else if (scope === 'AUTO') {
    pool = upcomingPool.length >= legCount ? upcomingPool : pool;
  }

  const minProb = tier === 'ULTRA_SAFE' ? 88 : tier === 'BANKER' ? 76 : 64;
  const marketsToScan: SlipMarket[] =
    allowedMarkets.length > 0
      ? allowedMarkets
      : ['OVER_15', 'DC_1X', 'DC_X2', 'BTTS', 'DNB_1', 'DNB_2'];

  const TOP_5_LEAGUES = new Set([
    'Premier League',
    'La Liga',
    'Serie A',
    'Bundesliga',
    'Ligue 1',
  ]);

  const candidatesPerMatch: { leg: SlipLeg; score: number }[] = [];

  for (const m of pool.slice(0, 400)) {
    const mkts = computeMatchMarkets(m);
    const isTop5 = TOP_5_LEAGUES.has(m.league);
    const hasBookie1x2 =
      typeof m.odds?.home === 'number' &&
      typeof m.odds?.away === 'number' &&
      m.odds.home > 1.01 &&
      m.odds.away > 1.01 &&
      Boolean(m.oddsSource) &&
      !m.oddsSource!.startsWith('Model') &&
      !m.oddsSource!.startsWith('Estimated');
    const dnbDenom = Math.max(1, mkts.homeWin + mkts.awayWin);
    const dnb1Prob = round1((mkts.homeWin / dnbDenom) * 100);
    const dnb2Prob = round1((mkts.awayWin / dnbDenom) * 100);
    let dnb1Odds = derivedOddsFromProb(dnb1Prob);
    let dnb2Odds = derivedOddsFromProb(dnb2Prob);
    if (hasBookie1x2) {
      const invH = 1 / m.odds.home;
      const invA = 1 / m.odds.away;
      if (invH + invA > 0) {
        dnb1Odds = Math.max(1.03, Math.round((0.97 / (invH / (invH + invA))) * 100) / 100);
        dnb2Odds = Math.max(1.03, Math.round((0.97 / (invA / (invH + invA))) * 100) / 100);
      }
    }

    let bestForMatch: { leg: SlipLeg; score: number } | null = null;

    for (const market of marketsToScan) {
      let prob = 0;
      let reason = '';
      let marketOdds = mkts.odds[market as CoreSlipMarket] ?? 1.5;

      switch (market) {
        case 'OVER_05':
          prob = mkts.over05;
          reason = `Total xG projection (${mkts.totalLambda.toFixed(2)}) → ${prob}% probability of at least 1 match goal.`;
          break;
        case 'UNDER_05':
          prob = mkts.under05;
          reason = `Low-scoring standoff (${mkts.totalLambda.toFixed(2)} xG) → ${prob}% chance of 0-0.`;
          break;
        case 'OVER_15':
          prob = mkts.over15;
          reason = `High attacking xG (${mkts.totalLambda.toFixed(2)}) → ${prob}% probability of 2+ total goals.`;
          break;
        case 'UNDER_15':
          prob = mkts.under15;
          reason = `Tight defensive matchup (${mkts.totalLambda.toFixed(2)} xG) → ${prob}% chance of ≤1 goal.`;
          break;
        case 'OVER_25':
          prob = mkts.over25;
          reason = `Explosive expected goals (${mkts.totalLambda.toFixed(2)} xG) → ${prob}% chance of 3+ goals.`;
          break;
        case 'UNDER_25':
          prob = mkts.under25;
          reason = `Low-scoring projection (${mkts.totalLambda.toFixed(2)} xG) → ${prob}% chance of under 3 goals.`;
          break;
        case 'OVER_35':
          prob = mkts.over35;
          reason = `Ultra-high xG (${mkts.totalLambda.toFixed(2)}) → ${prob}% chance of 4+ goals.`;
          break;
        case 'UNDER_35':
          prob = mkts.under35;
          reason = `Controlled tempo (${mkts.totalLambda.toFixed(2)} xG) → ${prob}% safe ceiling below 4 goals.`;
          break;
        case 'DC_1X':
          prob = mkts.dc1X;
          reason = `${m.homeTeam} unbeaten probability ${prob}% (Home ${mkts.homeWin}% + Draw ${mkts.draw}%).`;
          break;
        case 'DC_X2':
          prob = mkts.dcX2;
          reason = `${m.awayTeam} unbeaten probability ${prob}% (Away ${mkts.awayWin}% + Draw ${mkts.draw}%).`;
          break;
        case 'DC_12':
          prob = mkts.dc12;
          reason = `Low draw risk (${mkts.draw}%) → ${prob}% decisive outcome probability.`;
          break;
        case 'HOME_WIN':
          prob = mkts.homeWin;
          reason = `Strong home projection (${m.homeGoalsPred} vs ${m.awayGoalsPred} xG) → ${prob}% win rate.`;
          break;
        case 'DRAW':
          prob = mkts.draw;
          reason = `Balanced parity (${m.homeGoalsPred} vs ${m.awayGoalsPred} xG) → ${prob}% draw chance.`;
          break;
        case 'AWAY_WIN':
          prob = mkts.awayWin;
          reason = `Strong away superiority (${m.awayGoalsPred} vs ${m.homeGoalsPred} xG) → ${prob}% win rate.`;
          break;
        case 'BTTS':
          prob = mkts.btts;
          reason = `Both sides project ≥1 threat (${m.homeGoalsPred} & ${m.awayGoalsPred} xG) → ${prob}% BTTS.`;
          break;
        case 'DNB_1':
          prob = dnb1Prob;
          marketOdds = dnb1Odds;
          reason = `${m.homeTeam} Draw No Bet (${prob}% non-draw win rate, draw refunds stake).`;
          break;
        case 'DNB_2':
          prob = dnb2Prob;
          marketOdds = dnb2Odds;
          reason = `${m.awayTeam} Draw No Bet (${prob}% non-draw win rate, draw refunds stake).`;
          break;
      }

      // Score favors ultra-high probability + verified winning markets/leagues + mild EV boost
      const ev = (prob / 100) * marketOdds - 1;
      const upcomingBonus = m.status === 'UPCOMING' ? 4 : 0;
      const thresholdBonus = prob >= minProb ? 10 : 0;
      const leagueBonus = isTop5 ? 2.5 : 0;
      let strategyBonus = 0;
      if (market === 'OVER_15' && prob >= 75) strategyBonus = 2.5;
      else if (market === 'BTTS' && prob >= 58) strategyBonus = 2.5;
      else if (market === 'DC_1X' || market === 'DC_X2') strategyBonus = 2.0;
      else if ((market === 'DNB_1' || market === 'DNB_2') && prob >= 66) strategyBonus = 2.0;
      else if (
        (market === 'HOME_WIN' || market === 'AWAY_WIN') &&
        isTop5 &&
        prob >= 62 &&
        marketOdds >= 1.32 &&
        marketOdds <= 1.75
      ) {
        strategyBonus = 2.5;
      } else if (market === 'UNDER_25' || market === 'UNDER_35') {
        strategyBonus = -6;
      }

      const score =
        prob + upcomingBonus + thresholdBonus + leagueBonus + strategyBonus + Math.max(-2, ev * 10);

      if (!bestForMatch || score > bestForMatch.score) {
        bestForMatch = {
          leg: buildLegFromMatch(m, market, reason),
          score,
        };
      }
    }

    if (bestForMatch) {
      candidatesPerMatch.push(bestForMatch);
    }
  }

  candidatesPerMatch.sort((a, b) => b.score - a.score);

  const safeCount = Math.max(1, Math.min(30, Math.round(legCount || 1)));
  const qualifying = candidatesPerMatch.filter(c => c.leg.modelProb >= minProb);
  const finalPool = qualifying.length >= safeCount ? qualifying : candidatesPerMatch;

  const slipLegs = finalPool.slice(0, safeCount).map(c => c.leg);
  const topCandidates = finalPool.slice(0, Math.max(24, safeCount)).map(c => c.leg);

  return { slipLegs, topCandidates };
}

// Backtesting algorithm for betting strategies
export function runBacktest(matches: Match[], params: BacktestParams): BacktestResult {
  let bankroll = params.initialBankroll;
  let totalStaked = 0;
  let totalReturned = 0;
  let wonBets = 0;
  let lostBets = 0;
  let maxBalance = bankroll;
  let maxDrawdown = 0;

  const equityCurve: { matchIndex: number; date: string; balance: number }[] = [
    { matchIndex: 0, date: matches[0]?.date || 'Start', balance: bankroll }
  ];

  // Strict chronological ordering (never random split) to prevent future leakage
  const allFinishedChronological = matches
    .filter(m => m.status === 'FINISHED' && m.realHomeGoals !== null && m.realAwayGoals !== null)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.kickoffIso || '').localeCompare(b.kickoffIso || '')
    );

  const splitPct = Math.max(0, Math.min(90, params.trainSplitPct ?? 70));
  const splitIdx =
    splitPct > 0 && allFinishedChronological.length >= 20
      ? Math.floor((allFinishedChronological.length * splitPct) / 100)
      : 0;

  const evalFinished = allFinishedChronological.slice(splitIdx);
  const splitDate =
    evalFinished[0]?.date || allFinishedChronological[0]?.date || '';

  let brierSum = 0;
  let logLossSum = 0;
  let correct1X2 = 0;
  let usedSyntheticOdds = false;
  const calPoints: { prob: number; hit: number }[] = [];

  evalFinished.forEach((m, idx) => {
    const rh = m.realHomeGoals!;
    const ra = m.realAwayGoals!;
    const actualOutcome = rh > ra ? 1 : rh === ra ? 2 : 3; // 1: H, 2: D, 3: A
    const actualOver25 = (rh + ra) > 2.5;

    // Accumulate calibration metrics on out-of-sample split
    const pSum = Math.max(1, m.probabilities.homeWin + m.probabilities.draw + m.probabilities.awayWin);
    const pH = Math.max(1e-6, m.probabilities.homeWin / pSum);
    const pD = Math.max(1e-6, m.probabilities.draw / pSum);
    const pA = Math.max(1e-6, m.probabilities.awayWin / pSum);
    const yH = rh > ra ? 1 : 0;
    const yD = rh === ra ? 1 : 0;
    const yA = ra > rh ? 1 : 0;
    brierSum += ((pH - yH) ** 2 + (pD - yD) ** 2 + (pA - yA) ** 2) / 3;
    const pActual = actualOutcome === 1 ? pH : actualOutcome === 2 ? pD : pA;
    logLossSum += -Math.log(Math.max(1e-6, pActual));
    if (m.outcomePred === actualOutcome) correct1X2++;
    calPoints.push({ prob: pH, hit: yH }, { prob: pD, hit: yD }, { prob: pA, hit: yA });

    let shouldBet = false;
    let betOutcome = 1;
    let oddsUsed = m.odds.home;
    let won = false;

    if (params.strategy === 'VALUE_BET') {
      // Find highest edge across Home, Draw, Away
      const homeImplied = 1 / Math.max(1.02, m.odds.home);
      const homeModel = pH;
      const homeEdge = (homeModel - homeImplied) * 100;

      const drawImplied = 1 / Math.max(1.02, m.odds.draw);
      const drawModel = pD;
      const drawEdge = (drawModel - drawImplied) * 100;

      const awayImplied = 1 / Math.max(1.02, m.odds.away);
      const awayModel = pA;
      const awayEdge = (awayModel - awayImplied) * 100;

      if (homeEdge >= params.minEdgePercent && homeEdge >= drawEdge && homeEdge >= awayEdge) {
        shouldBet = true;
        betOutcome = 1;
        oddsUsed = m.odds.home;
      } else if (awayEdge >= params.minEdgePercent && awayEdge >= drawEdge) {
        shouldBet = true;
        betOutcome = 3;
        oddsUsed = m.odds.away;
      } else if (drawEdge >= params.minEdgePercent) {
        shouldBet = true;
        betOutcome = 2;
        oddsUsed = m.odds.draw;
      }
      won = actualOutcome === betOutcome;
      if (shouldBet && (m.oddsSource === 'Estimated' || m.oddsSource === 'Model Fair + 5% Vig')) {
        usedSyntheticOdds = true;
      }
    } else if (params.strategy === 'HOME_FAVORITES') {
      if (m.probabilities.homeWin >= 50 && m.odds.home >= 1.40) {
        shouldBet = true;
        betOutcome = 1;
        oddsUsed = m.odds.home;
        won = actualOutcome === 1;
        if (m.oddsSource === 'Estimated' || m.oddsSource === 'Model Fair + 5% Vig') {
          usedSyntheticOdds = true;
        }
      }
    } else if (params.strategy === 'HIGH_CONFIDENCE_DRAW') {
      if (m.probabilities.draw >= 30) {
        shouldBet = true;
        betOutcome = 2;
        oddsUsed = m.odds.draw;
        won = actualOutcome === 2;
        if (m.oddsSource === 'Estimated' || m.oddsSource === 'Model Fair + 5% Vig') {
          usedSyntheticOdds = true;
        }
      }
    } else if (params.strategy === 'OVER_25') {
      if (m.probabilities.over25 >= 55) {
        shouldBet = true;
        // Over 2.5 odds are not stored on legacy Match objects; mark fallback clearly
        oddsUsed = 1.85;
        usedSyntheticOdds = true;
        won = actualOver25;
      }
    }

    if (shouldBet) {
      const stake = params.betSize;
      totalStaked += stake;
      bankroll -= stake;

      if (won) {
        wonBets++;
        const ret = stake * oddsUsed;
        totalReturned += ret;
        bankroll += ret;
      } else {
        lostBets++;
      }

      if (bankroll > maxBalance) {
        maxBalance = bankroll;
      }
      const dd = ((maxBalance - bankroll) / maxBalance) * 100;
      if (dd > maxDrawdown) {
        maxDrawdown = dd;
      }

      equityCurve.push({
        matchIndex: idx + 1,
        date: m.date,
        balance: Math.round(bankroll * 100) / 100
      });
    }
  });

  const totalBets = wonBets + lostBets;
  const netProfit = totalReturned - totalStaked;
  const roi = totalStaked > 0 ? (netProfit / totalStaked) * 100 : 0;
  const winRate = totalBets > 0 ? (wonBets / totalBets) * 100 : 0;

  const reliabilityBins = [0, 0.2, 0.4, 0.6, 0.8].map(low => {
    const high = low + 0.2;
    const pts = calPoints.filter(pt => pt.prob >= low && pt.prob < (high >= 0.99 ? 1.01 : high));
    const avgPredictedPct =
      pts.length > 0
        ? Math.round((pts.reduce((a, b) => a + b.prob, 0) / pts.length) * 1000) / 10
        : Math.round((low + 0.1) * 1000) / 10;
    const actualHitPct =
      pts.length > 0
        ? Math.round((pts.reduce((a, b) => a + b.hit, 0) / pts.length) * 1000) / 10
        : avgPredictedPct;
    return {
      bucket: `${Math.round(low * 100)}-${Math.round(high * 100)}%`,
      avgPredictedPct,
      actualHitPct,
      count: pts.length,
    };
  });

  const evalCount = Math.max(1, evalFinished.length);

  return {
    totalBets,
    wonBets,
    lostBets,
    winRate: Math.round(winRate * 10) / 10,
    totalStaked: Math.round(totalStaked),
    totalReturned: Math.round(totalReturned),
    netProfit: Math.round(netProfit * 100) / 100,
    roi: Math.round(roi * 10) / 10,
    maxDrawdown: Math.round(maxDrawdown * 10) / 10,
    equityCurve,
    brierScore: evalFinished.length > 0 ? Math.round((brierSum / evalCount) * 10000) / 10000 : undefined,
    logLoss: evalFinished.length > 0 ? Math.round((logLossSum / evalCount) * 10000) / 10000 : undefined,
    accuracy1X2Pct: evalFinished.length > 0 ? Math.round((correct1X2 / evalCount) * 1000) / 10 : undefined,
    splitDate,
    trainMatchesCount: splitIdx,
    validationMatchesCount: evalFinished.length,
    reliabilityBins,
    usedSyntheticOdds,
  };
}

// Reconstruct chronological ELO rating progression over a team's last N finished matches (K=40)
export function computeTeamEloHistory(
  teamName: string,
  matches: Match[],
  teams: Team[],
  limit = 10
): EloHistoryPoint[] {
  const teamEntry = teams.find(t => t.name === teamName);
  const currentElo = teamEntry?.elo ?? 1500;
  const oppEloLookup = new Map<string, number>();
  teams.forEach(t => oppEloLookup.set(t.name, t.elo));

  const finished = matches
    .filter(
      m =>
        m.status === 'FINISHED' &&
        m.realHomeGoals !== null &&
        m.realAwayGoals !== null &&
        (m.homeTeam === teamName || m.awayTeam === teamName)
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.kickoffIso || '').localeCompare(b.kickoffIso || '')
    );

  const recent = finished.slice(-limit);
  if (recent.length === 0) return [];

  // Walk backwards from currentElo using MoV ELO deltas (including draws) so the final point lands at currentElo
  const backwardsPoints: EloHistoryPoint[] = [];
  let runningEloAfter = currentElo;

  for (let i = recent.length - 1; i >= 0; i--) {
    const m = recent[i];
    const isHome = m.homeTeam === teamName;
    const opponent = isHome ? m.awayTeam : m.homeTeam;
    const teamGoals = isHome ? m.realHomeGoals! : m.realAwayGoals!;
    const opponentGoals = isHome ? m.realAwayGoals! : m.realHomeGoals!;
    const result: 'W' | 'D' | 'L' =
      teamGoals > opponentGoals ? 'W' : teamGoals === opponentGoals ? 'D' : 'L';
    const actualScore = result === 'W' ? 1 : result === 'D' ? 0.5 : 0;

    const oppElo = oppEloLookup.get(opponent) ?? 1500;
    const homeAdv = isHome ? 55 : -55;
    const expected = 1 / (1 + Math.pow(10, (oppElo - (runningEloAfter + homeAdv)) / 400));
    const goalDiff = Math.abs(teamGoals - opponentGoals);
    const eloDiffWinner =
      teamGoals > opponentGoals
        ? runningEloAfter - oppElo
        : teamGoals < opponentGoals
        ? oppElo - runningEloAfter
        : 0;
    const gdFactor = goalDiff === 0 ? Math.LN2 : Math.log(goalDiff + 1);
    const gapDenom = Math.max(0.5, eloDiffWinner * 0.001 + 2.2);
    const marginMult = Math.max(0, Math.min(4.0, gdFactor * (2.2 / gapDenom)));
    const delta = Math.round(26 * marginMult * (actualScore - expected));

    backwardsPoints.push({
      matchIndex: i + 1,
      matchId: m.id,
      date: m.date,
      opponent,
      isHome,
      teamGoals,
      opponentGoals,
      result,
      elo: Math.round(runningEloAfter),
      delta,
    });

    runningEloAfter -= delta;
  }

  return backwardsPoints.reverse().map((pt, idx) => ({
    ...pt,
    matchIndex: idx + 1,
  }));
}

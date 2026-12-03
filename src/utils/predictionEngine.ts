import type {
  Match,
  SimulationParams,
  SimulationResult,
  BacktestParams,
  BacktestResult,
  Team,
  SlipLeg,
  SlipMarket,
} from '../types/predictor.ts';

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
  const homeAdvantage = params.homeAdvantage ?? 0.35;
  const homeFormWeight = params.homeFormWeight ?? 1.0;
  const awayFormWeight = params.awayFormWeight ?? 1.0;

  // Base league average goals ~1.45 home, ~1.15 away
  let lambdaHome = 1.35 + (eloDiff / 450) * 0.8 + homeAdvantage;
  let lambdaAway = 1.15 - (eloDiff / 450) * 0.65;

  lambdaHome *= homeFormWeight;
  lambdaAway *= awayFormWeight;

  // Clamp within realistic soccer bounds
  lambdaHome = Math.max(0.2, Math.min(4.8, lambdaHome));
  lambdaAway = Math.max(0.15, Math.min(4.2, lambdaAway));

  // Compute 0-7 score matrix
  const matrix: { home: number; away: number; prob: number }[] = [];
  let homeWinProb = 0;
  let drawProb = 0;
  let awayWinProb = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let bttsProb = 0;

  for (let h = 0; h <= 7; h++) {
    for (let a = 0; a <= 7; a++) {
      const p = poissonProb(h, lambdaHome) * poissonProb(a, lambdaAway);
      matrix.push({ home: h, away: a, prob: p });

      if (h > a) homeWinProb += p;
      else if (h === a) drawProb += p;
      else awayWinProb += p;

      const totalGoals = h + a;
      if (totalGoals > 1.5) over15 += p;
      if (totalGoals > 2.5) over25 += p;
      if (totalGoals > 3.5) over35 += p;
      if (h > 0 && a > 0) bttsProb += p;
    }
  }

  // Sort score matrix descending
  const topScores = [...matrix]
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
  odds: Record<SlipMarket, number>;
}

function round1(val: number): number {
  return Math.round(Math.max(0.5, Math.min(99.5, val)) * 10) / 10;
}

function derivedOddsFromProb(probPct: number): number {
  const p = Math.max(0.04, Math.min(0.97, probPct / 100));
  return Math.max(1.03, Math.min(25, Math.round((0.955 / p) * 100) / 100));
}

export function computeMatchMarkets(m: Match): ComputedMatchMarkets {
  const lambdaH = Math.max(0.15, m.homeGoalsPred);
  const lambdaA = Math.max(0.15, m.awayGoalsPred);
  const totalLambda = Math.round((lambdaH + lambdaA) * 100) / 100;

  const p0 = poissonProb(0, totalLambda);
  const p1 = poissonProb(1, totalLambda);
  const p2 = poissonProb(2, totalLambda);
  const p3 = poissonProb(3, totalLambda);

  const over05 = round1((1 - p0) * 100);
  const under05 = round1(100 - over05);
  const over15 = round1((1 - p0 - p1) * 100);
  const under15 = round1(100 - over15);
  const over25 = round1((1 - p0 - p1 - p2) * 100);
  const under25 = round1(100 - over25);
  const over35 = round1((1 - p0 - p1 - p2 - p3) * 100);
  const under35 = round1(100 - over35);

  // Normalize 1X2 probabilities
  const sum1X2 = m.probabilities.homeWin + m.probabilities.draw + m.probabilities.awayWin || 100;
  const homeWin = round1((m.probabilities.homeWin / sum1X2) * 100);
  const draw = round1((m.probabilities.draw / sum1X2) * 100);
  const awayWin = round1(100 - homeWin - draw);

  const dc1X = round1(homeWin + draw);
  const dcX2 = round1(draw + awayWin);
  const dc12 = round1(homeWin + awayWin);

  const pBothScore = (1 - Math.exp(-lambdaH)) * (1 - Math.exp(-lambdaA)) * 100;
  const btts = round1(m.probabilities.btts || pBothScore);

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
      OVER_25: derivedOddsFromProb(over25),
      UNDER_25: derivedOddsFromProb(under25),
      OVER_35: derivedOddsFromProb(over35),
      UNDER_35: derivedOddsFromProb(under35),
      DC_1X: derivedOddsFromProb(dc1X),
      DC_X2: derivedOddsFromProb(dcX2),
      DC_12: derivedOddsFromProb(dc12),
      HOME_WIN: m.odds.home,
      DRAW: m.odds.draw,
      AWAY_WIN: m.odds.away,
      BTTS: derivedOddsFromProb(btts),
    },
  };
}

export function buildLegFromMatch(m: Match, market: SlipMarket, reason?: string): SlipLeg {
  const mkts = computeMatchMarkets(m);
  let label = '';
  let modelProb = 0;

  switch (market) {
    case 'OVER_05':
      label = 'Over 0.5 Goals';
      modelProb = mkts.over05;
      break;
    case 'UNDER_05':
      label = 'Under 0.5 Goals';
      modelProb = mkts.under05;
      break;
    case 'OVER_15':
      label = 'Over 1.5 Goals';
      modelProb = mkts.over15;
      break;
    case 'UNDER_15':
      label = 'Under 1.5 Goals';
      modelProb = mkts.under15;
      break;
    case 'OVER_25':
      label = 'Over 2.5 Goals';
      modelProb = mkts.over25;
      break;
    case 'UNDER_25':
      label = 'Under 2.5 Goals';
      modelProb = mkts.under25;
      break;
    case 'OVER_35':
      label = 'Over 3.5 Goals';
      modelProb = mkts.over35;
      break;
    case 'UNDER_35':
      label = 'Under 3.5 Goals';
      modelProb = mkts.under35;
      break;
    case 'DC_1X':
      label = `${m.homeTeam} or Draw (1X)`;
      modelProb = mkts.dc1X;
      break;
    case 'DC_X2':
      label = `Draw or ${m.awayTeam} (X2)`;
      modelProb = mkts.dcX2;
      break;
    case 'DC_12':
      label = `${m.homeTeam} or ${m.awayTeam} (12)`;
      modelProb = mkts.dc12;
      break;
    case 'HOME_WIN':
      label = `${m.homeTeam} Win (1)`;
      modelProb = mkts.homeWin;
      break;
    case 'DRAW':
      label = 'Draw (X)';
      modelProb = mkts.draw;
      break;
    case 'AWAY_WIN':
      label = `${m.awayTeam} Win (2)`;
      modelProb = mkts.awayWin;
      break;
    case 'BTTS':
      label = 'Both Teams Score (BTTS)';
      modelProb = mkts.btts;
      break;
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
    odds: mkts.odds[market],
    modelProb,
    reason: autoReason,
    safetyTier,
    status: m.status,
    realHomeGoals: m.realHomeGoals,
    realAwayGoals: m.realAwayGoals,
    realScore: m.realScore,
  };
}

export function evaluateLegResult(leg: SlipLeg): 'WON' | 'LOST' | 'PENDING' {
  if (leg.status !== 'FINISHED' || leg.realHomeGoals === null || leg.realAwayGoals === null) {
    return 'PENDING';
  }
  const hg = leg.realHomeGoals;
  const ag = leg.realAwayGoals;
  const total = hg + ag;

  switch (leg.market) {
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
    case 'DC_1X':
      return hg >= ag ? 'WON' : 'LOST';
    case 'DC_X2':
      return ag >= hg ? 'WON' : 'LOST';
    case 'DC_12':
      return hg !== ag ? 'WON' : 'LOST';
    case 'HOME_WIN':
      return hg > ag ? 'WON' : 'LOST';
    case 'DRAW':
      return hg === ag ? 'WON' : 'LOST';
    case 'AWAY_WIN':
      return ag > hg ? 'WON' : 'LOST';
    case 'BTTS':
      return hg > 0 && ag > 0 ? 'WON' : 'LOST';
  }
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
      : ['OVER_05', 'OVER_15', 'UNDER_35', 'DC_1X', 'DC_X2'];

  const candidatesPerMatch: { leg: SlipLeg; score: number }[] = [];

  for (const m of pool.slice(0, 400)) {
    const mkts = computeMatchMarkets(m);
    let bestForMatch: { leg: SlipLeg; score: number } | null = null;

    for (const market of marketsToScan) {
      let prob = 0;
      let reason = '';

      switch (market) {
        case 'OVER_05':
          prob = mkts.over05;
          reason = `Total xG ${mkts.totalLambda.toFixed(2)} (${m.homeGoalsPred} + ${m.awayGoalsPred}) → ${prob}% chance of ≥1 goal.`;
          break;
        case 'UNDER_05':
          prob = mkts.under05;
          reason = `Very low xG (${mkts.totalLambda.toFixed(2)}) → ${prob}% chance of 0-0 stalemate.`;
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
      }

      // Score favors ultra-high probability + upcoming priority + mild EV boost
      const odds = mkts.odds[market];
      const ev = (prob / 100) * odds - 1;
      const upcomingBonus = m.status === 'UPCOMING' ? 4 : 0;
      const thresholdBonus = prob >= minProb ? 10 : 0;
      const score = prob + upcomingBonus + thresholdBonus + Math.max(-2, ev * 10);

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

  const qualifying = candidatesPerMatch.filter(c => c.leg.modelProb >= minProb);
  const finalPool = qualifying.length >= legCount ? qualifying : candidatesPerMatch;

  const slipLegs = finalPool.slice(0, legCount).map(c => c.leg);
  const topCandidates = finalPool.slice(0, 24).map(c => c.leg);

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

  const finishedMatches = matches.filter(m => m.status === 'FINISHED' && m.realHomeGoals !== null && m.realAwayGoals !== null);

  finishedMatches.forEach((m, idx) => {
    const rh = m.realHomeGoals!;
    const ra = m.realAwayGoals!;
    const actualOutcome = rh > ra ? 1 : rh === ra ? 2 : 3; // 1: H, 2: D, 3: A
    const actualOver25 = (rh + ra) > 2.5;

    let shouldBet = false;
    let betOutcome = 1;
    let oddsUsed = m.odds.home;
    let won = false;

    if (params.strategy === 'VALUE_BET') {
      // Find highest edge across Home, Draw, Away
      const homeImplied = 1 / m.odds.home;
      const homeModel = m.probabilities.homeWin / 100;
      const homeEdge = (homeModel - homeImplied) * 100;

      const drawImplied = 1 / m.odds.draw;
      const drawModel = m.probabilities.draw / 100;
      const drawEdge = (drawModel - drawImplied) * 100;

      const awayImplied = 1 / m.odds.away;
      const awayModel = m.probabilities.awayWin / 100;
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
    } else if (params.strategy === 'HOME_FAVORITES') {
      if (m.probabilities.homeWin >= 50 && m.odds.home >= 1.40) {
        shouldBet = true;
        betOutcome = 1;
        oddsUsed = m.odds.home;
        won = actualOutcome === 1;
      }
    } else if (params.strategy === 'HIGH_CONFIDENCE_DRAW') {
      if (m.probabilities.draw >= 30) {
        shouldBet = true;
        betOutcome = 2;
        oddsUsed = m.odds.draw;
        won = actualOutcome === 2;
      }
    } else if (params.strategy === 'OVER_25') {
      if (m.probabilities.over25 >= 55) {
        shouldBet = true;
        oddsUsed = 1.85;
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
    equityCurve
  };
}

import type {
  AnalystContextOverride,
  Match,
  PillarAFeatures,
  PillarBContext,
  ReliabilityBin,
  Team,
  ThreePillarMatchAnalysis,
} from '../types/predictor.ts';
import { poissonProb } from './predictionEngine.ts';
import { computeMleRestAdjustment } from './dixonColesMle.ts';

export const DEFAULT_DIXON_COLES_RHO = -0.10;

export function createDefaultContextOverride(match: Match): AnalystContextOverride {
  return {
    matchId: match.id,
    homeRestDays: match.pillarContext?.homeRestDays ?? null,
    awayRestDays: match.pillarContext?.awayRestDays ?? null,
    homeTravelFatigue: 0,
    awayTravelFatigue: 0,
    homeMissingStriker: false,
    homeMissingMidfield: false,
    homeMissingDefense: false,
    homeMissingGk: false,
    awayMissingStriker: false,
    awayMissingMidfield: false,
    awayMissingDefense: false,
    awayMissingGk: false,
    stakes: match.pillarContext?.stakes ?? 'STANDARD',
    openingOddsHome: null,
    openingOddsDraw: null,
    openingOddsAway: null,
    analystNote: '',
  };
}

export function deriveProxyXG(
  goals: number | null,
  explicitXg: number | null | undefined,
  shots: number | undefined,
  shotsOnTarget: number | undefined,
  baseline = 1.28
): number {
  if (typeof explicitXg === 'number' && Number.isFinite(explicitXg) && explicitXg >= 0) {
    return Math.round(explicitXg * 1000) / 1000;
  }
  if (typeof shots === 'number' || typeof shotsOnTarget === 'number') {
    const s = shots ?? 0;
    const sot = shotsOnTarget ?? 0;
    const offTarget = Math.max(0, s - sot);
    let proxy = sot * 0.27 + offTarget * 0.045;
    if (goals !== null) {
      proxy = 0.72 * proxy + 0.28 * goals;
    }
    return Math.round(Math.max(0.15, Math.min(4.5, proxy)) * 1000) / 1000;
  }
  if (goals !== null) {
    return Math.round(Math.max(0.25, Math.min(3.8, 0.58 * goals + 0.42 * baseline)) * 1000) / 1000;
  }
  return baseline;
}

export function computeDaysBetween(
  prevIso: string | null | undefined,
  currentIso: string,
  defaultDays = 7
): number {
  if (!prevIso) return defaultDays;
  const p = Date.parse(prevIso.slice(0, 10) + 'T00:00:00Z');
  const c = Date.parse(currentIso.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(p) || !Number.isFinite(c)) return defaultDays;
  const diffDays = Math.round((c - p) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return defaultDays;
  return Math.min(30, diffDays);
}

export function dixonColesTau(
  h: number,
  a: number,
  lamH: number,
  lamA: number,
  rho = DEFAULT_DIXON_COLES_RHO
): number {
  if (h === 0 && a === 0) return Math.max(0.05, 1 - lamH * lamA * rho);
  if (h === 0 && a === 1) return Math.max(0.05, 1 + lamH * rho);
  if (h === 1 && a === 0) return Math.max(0.05, 1 + lamA * rho);
  if (h === 1 && a === 1) return Math.max(0.05, 1 - rho);
  return 1;
}

export function computeDixonColesMatrix(
  lambdaHome: number,
  lambdaAway: number,
  rho = DEFAULT_DIXON_COLES_RHO
) {
  const lamH = Math.max(0.18, Math.min(4.6, lambdaHome));
  const lamA = Math.max(0.15, Math.min(4.2, lambdaAway));

  const MAX_G = 14;
  const phArr = new Float64Array(MAX_G + 1);
  const paArr = new Float64Array(MAX_G + 1);
  for (let g = 0; g <= MAX_G; g++) {
    phArr[g] = poissonProb(g, lamH);
    paArr[g] = poissonProb(g, lamA);
  }

  const cells: { home: number; away: number; prob: number }[] = [];
  let totalMass = 0;

  for (let h = 0; h <= MAX_G; h++) {
    const ph = phArr[h];
    for (let a = 0; a <= MAX_G; a++) {
      const pa = paArr[a];
      const tau = dixonColesTau(h, a, lamH, lamA, rho);
      const p = Math.max(0, ph * pa * tau);
      totalMass += p;
      cells.push({ home: h, away: a, prob: p });
    }
  }

  const norm = Math.max(1e-9, totalMass);
  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let btts = 0;

  for (const c of cells) {
    c.prob /= norm;
    if (c.home > c.away) homeWin += c.prob;
    else if (c.home === c.away) draw += c.prob;
    else awayWin += c.prob;

    const tot = c.home + c.away;
    if (tot > 1.5) over15 += c.prob;
    if (tot > 2.5) over25 += c.prob;
    if (tot > 3.5) over35 += c.prob;
    if (c.home > 0 && c.away > 0) btts += c.prob;
  }

  const topScores = [...cells]
    .sort((a, b) => b.prob - a.prob)
    .slice(0, 5)
    .map(c => ({ score: `${c.home}-${c.away}`, prob: Math.round(c.prob * 1000) / 10 }));

  const round1 = (v: number) => Math.round(v * 1000) / 10;
  const homeWinProb = round1(homeWin);
  const drawProb = round1(draw);
  const awayWinProb = Math.round(Math.max(0.5, 100 - homeWinProb - drawProb) * 10) / 10;

  return {
    expectedHomeGoals: Math.round(lamH * 100) / 100,
    expectedAwayGoals: Math.round(lamA * 100) / 100,
    homeWinProb,
    drawProb,
    awayWinProb,
    dc1X: Math.round((homeWinProb + drawProb) * 10) / 10,
    dcX2: Math.round((drawProb + awayWinProb) * 10) / 10,
    dc12: Math.round((homeWinProb + awayWinProb) * 10) / 10,
    over15: round1(over15),
    over25: round1(over25),
    over35: round1(over35),
    under25: Math.round((100 - round1(over25)) * 10) / 10,
    bttsYes: round1(btts),
    fairOdds: {
      home: Math.round((100 / Math.max(1, homeWinProb)) * 100) / 100,
      draw: Math.round((100 / Math.max(1, drawProb)) * 100) / 100,
      away: Math.round((100 / Math.max(1, awayWinProb)) * 100) / 100,
    },
    topScores,
  };
}

interface TeamSplitHistory {
  elo: number;
  homeAttack: number;
  homeDefense: number;
  awayAttack: number;
  awayDefense: number;
  xgFor: number[];
  xgAgainst: number[];
  goalsFor: number[];
  goalsAgainst: number[];
  lastMatchDate: string | null;
}

function meanTail(arr: number[], n: number, fallback: number): number {
  if (arr.length === 0) return fallback;
  const slice = arr.slice(-n);
  return Math.round((slice.reduce((a, b) => a + b, 0) / slice.length) * 100) / 100;
}

/**
 * Strictly extracts Pillar A features using ONLY finished matches chronologically prior to target match.date
 * (zero future leakage).
 */
export function computePillarAForMatch(
  match: Match,
  allMatches: Match[],
  teams: Team[] = []
): {
  pillarA: PillarAFeatures;
  derivedHomeRestDays: number;
  derivedAwayRestDays: number;
} {
  const priorFinished = allMatches
    .filter(
      m =>
        m.id !== match.id &&
        m.status === 'FINISHED' &&
        m.realHomeGoals !== null &&
        m.realAwayGoals !== null &&
        m.date < match.date &&
        (m.homeTeam === match.homeTeam ||
          m.awayTeam === match.homeTeam ||
          m.homeTeam === match.awayTeam ||
          m.awayTeam === match.awayTeam)
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  const homeHist: TeamSplitHistory = {
    elo: 1500,
    homeAttack: match.pillarContext?.homeAttack ?? 1.0,
    homeDefense: match.pillarContext?.homeDefense ?? 1.0,
    awayAttack: 1.0,
    awayDefense: 1.0,
    xgFor: [],
    xgAgainst: [],
    goalsFor: [],
    goalsAgainst: [],
    lastMatchDate: null,
  };

  const awayHist: TeamSplitHistory = {
    elo: 1500,
    homeAttack: 1.0,
    homeDefense: 1.0,
    awayAttack: match.pillarContext?.awayAttack ?? 1.0,
    awayDefense: match.pillarContext?.awayDefense ?? 1.0,
    xgFor: [],
    xgAgainst: [],
    goalsFor: [],
    goalsAgainst: [],
    lastMatchDate: null,
  };

  for (const m of priorFinished) {
    const hg = m.realHomeGoals!;
    const ag = m.realAwayGoals!;
    const hXg = deriveProxyXG(
      hg,
      m.realXG?.home,
      m.matchStats?.homeShots,
      m.matchStats?.homeShotsOnTarget,
      1.38
    );
    const aXg = deriveProxyXG(
      ag,
      m.realXG?.away,
      m.matchStats?.awayShots,
      m.matchStats?.awayShotsOnTarget,
      1.14
    );

    const alpha = 0.16;
    if (m.homeTeam === match.homeTeam) {
      homeHist.xgFor.push(hXg);
      homeHist.xgAgainst.push(aXg);
      homeHist.goalsFor.push(hg);
      homeHist.goalsAgainst.push(ag);
      homeHist.homeAttack = Math.max(0.58, Math.min(1.85, (1 - alpha) * homeHist.homeAttack + alpha * (hXg / 1.38)));
      homeHist.homeDefense = Math.max(0.58, Math.min(1.85, (1 - alpha) * homeHist.homeDefense + alpha * (aXg / 1.14)));
      homeHist.lastMatchDate = m.date;
    } else if (m.awayTeam === match.homeTeam) {
      homeHist.xgFor.push(aXg);
      homeHist.xgAgainst.push(hXg);
      homeHist.goalsFor.push(ag);
      homeHist.goalsAgainst.push(hg);
      homeHist.lastMatchDate = m.date;
    }

    if (m.awayTeam === match.awayTeam) {
      awayHist.xgFor.push(aXg);
      awayHist.xgAgainst.push(hXg);
      awayHist.goalsFor.push(ag);
      awayHist.goalsAgainst.push(hg);
      awayHist.awayAttack = Math.max(0.58, Math.min(1.85, (1 - alpha) * awayHist.awayAttack + alpha * (aXg / 1.14)));
      awayHist.awayDefense = Math.max(0.58, Math.min(1.85, (1 - alpha) * awayHist.awayDefense + alpha * (hXg / 1.38)));
      awayHist.lastMatchDate = m.date;
    } else if (m.homeTeam === match.awayTeam) {
      awayHist.xgFor.push(hXg);
      awayHist.xgAgainst.push(aXg);
      awayHist.goalsFor.push(hg);
      awayHist.goalsAgainst.push(ag);
      awayHist.lastMatchDate = m.date;
    }
  }

  const teamH = teams.find(t => t.name === match.homeTeam);
  const teamA = teams.find(t => t.name === match.awayTeam);
  const homeElo = Math.round(teamH?.elo ?? 1500);
  const awayElo = Math.round(teamA?.elo ?? 1500);

  const homeRollingXG5 = meanTail(homeHist.xgFor, 5, match.pillarContext?.homeXG5 ?? Math.max(0.7, match.homeGoalsPred));
  const homeRollingXGA5 = meanTail(homeHist.xgAgainst, 5, 1.15);
  const homeRollingXG10 = meanTail(homeHist.xgFor, 10, homeRollingXG5);
  const homeRollingXGA10 = meanTail(homeHist.xgAgainst, 10, homeRollingXGA5);
  const homeGF5 = meanTail(homeHist.goalsFor, 5, homeRollingXG5);

  const awayRollingXG5 = meanTail(awayHist.xgFor, 5, match.pillarContext?.awayXG5 ?? Math.max(0.65, match.awayGoalsPred));
  const awayRollingXGA5 = meanTail(awayHist.xgAgainst, 5, 1.28);
  const awayRollingXG10 = meanTail(awayHist.xgFor, 10, awayRollingXG5);
  const awayRollingXGA10 = meanTail(awayHist.xgAgainst, 10, awayRollingXGA5);
  const awayGF5 = meanTail(awayHist.goalsFor, 5, awayRollingXG5);

  // Preserve multi-season MLE-trained attack/defense ratings when already attached by pipeline
  const trainedHomeAtk = match.pillarContext?.homeAttack;
  const trainedHomeDef = match.pillarContext?.homeDefense;
  const trainedAwayAtk = match.pillarContext?.awayAttack;
  const trainedAwayDef = match.pillarContext?.awayDefense;

  const finalHomeAtk =
    typeof trainedHomeAtk === 'number'
      ? Math.round((0.75 * trainedHomeAtk + 0.25 * homeHist.homeAttack) * 100) / 100
      : Math.round(homeHist.homeAttack * 100) / 100;
  const finalHomeDef =
    typeof trainedHomeDef === 'number'
      ? Math.round((0.75 * trainedHomeDef + 0.25 * homeHist.homeDefense) * 100) / 100
      : Math.round(homeHist.homeDefense * 100) / 100;
  const finalAwayAtk =
    typeof trainedAwayAtk === 'number'
      ? Math.round((0.75 * trainedAwayAtk + 0.25 * awayHist.awayAttack) * 100) / 100
      : Math.round(awayHist.awayAttack * 100) / 100;
  const finalAwayDef =
    typeof trainedAwayDef === 'number'
      ? Math.round((0.75 * trainedAwayDef + 0.25 * awayHist.awayDefense) * 100) / 100
      : Math.round(awayHist.awayDefense * 100) / 100;

  return {
    pillarA: {
      homeElo,
      awayElo,
      homeAttack: finalHomeAtk,
      homeDefense: finalHomeDef,
      awayAttack: finalAwayAtk,
      awayDefense: finalAwayDef,
      homeRollingXG5,
      homeRollingXGA5,
      homeRollingXG10,
      homeRollingXGA10,
      homeGoalsDelta5: Math.round((homeGF5 - homeRollingXG5) * 100) / 100,
      awayRollingXG5,
      awayRollingXGA5,
      awayRollingXG10,
      awayRollingXGA10,
      awayGoalsDelta5: Math.round((awayGF5 - awayRollingXG5) * 100) / 100,
      matchesSampled: priorFinished.length,
    },
    derivedHomeRestDays:
      match.pillarContext?.homeRestDays ??
      computeDaysBetween(homeHist.lastMatchDate, match.date, 7),
    derivedAwayRestDays:
      match.pillarContext?.awayRestDays ??
      computeDaysBetween(awayHist.lastMatchDate, match.date, 7),
  };
}

export function analyzeMatchThreePillars(
  match: Match,
  allMatches: Match[],
  teams: Team[],
  override?: AnalystContextOverride | null
): ThreePillarMatchAnalysis {
  const ctx = override ?? createDefaultContextOverride(match);
  const { pillarA, derivedHomeRestDays, derivedAwayRestDays } = computePillarAForMatch(
    match,
    allMatches,
    teams
  );

  // Pillar A structural base xG anchored on multi-season Dixon-Coles MLE prediction
  const structuralH =
    1.50 * pillarA.homeAttack * pillarA.awayDefense +
    (pillarA.homeElo - pillarA.awayElo) / 1100 +
    (pillarA.homeRollingXG5 - 1.4) * 0.14;
  const structuralA =
    1.22 * pillarA.awayAttack * pillarA.homeDefense -
    (pillarA.homeElo - pillarA.awayElo) / 1200 +
    (pillarA.awayRollingXG5 - 1.2) * 0.14;

  const hasMleContext = typeof match.pillarContext?.homeAttack === 'number';
  const baseHRest = match.pillarContext?.homeRestDays ?? 7;
  const baseARest = match.pillarContext?.awayRestDays ?? 7;
  const upstreamRest = hasMleContext
    ? computeMleRestAdjustment(baseHRest, baseARest)
    : { restAdjH: 0, restAdjA: 0, restMultH: 1, restMultA: 1 };

  // Un-rest upstream MLE prediction before combining so fatigue is never double-counted
  const mleBaseH = hasMleContext ? match.homeGoalsPred / upstreamRest.restMultH : match.homeGoalsPred;
  const mleBaseA = hasMleContext ? match.awayGoalsPred / upstreamRest.restMultA : match.awayGoalsPred;

  const mleWeight = hasMleContext ? 0.88 : 0.65;
  let lamH = Math.max(0.22, mleWeight * mleBaseH + (1 - mleWeight) * structuralH);
  let lamA = Math.max(0.20, mleWeight * mleBaseA + (1 - mleWeight) * structuralA);

  // Explicitly incorporate head-to-head previous scores / historical meetings when available
  let h2hHomeGoalsAvg = 1.35;
  let h2hAwayGoalsAvg = 1.15;
  let hasH2hHistory = false;
  const meetings = match.previousMeetings && match.previousMeetings.length > 0 ? match.previousMeetings : allMatches.filter(m => m.status === 'FINISHED' && m.date < match.date && ((m.homeTeam === match.homeTeam && m.awayTeam === match.awayTeam) || (m.homeTeam === match.awayTeam && m.awayTeam === match.homeTeam))).slice(0, 6);
  if (meetings.length > 0) {
    let hSum = 0;
    let aSum = 0;
    let count = 0;
    for (const meet of meetings) {
      const isHomeMatchHost = ('homeGoals' in meet ? meet.homeTeam : meet.homeTeam) === match.homeTeam;
      const hg = 'homeGoals' in meet ? (isHomeMatchHost ? (meet as any).homeGoals : (meet as any).awayGoals) : (meet.homeTeam === match.homeTeam ? (meet.realHomeGoals ?? 1) : (meet.realAwayGoals ?? 1));
      const ag = 'homeGoals' in meet ? (isHomeMatchHost ? (meet as any).awayGoals : (meet as any).homeGoals) : (meet.homeTeam === match.homeTeam ? (meet.realAwayGoals ?? 1) : (meet.realHomeGoals ?? 1));
      if (typeof hg === 'number' && typeof ag === 'number') {
        hSum += hg;
        aSum += ag;
        count++;
      }
    }
    if (count > 0) {
      h2hHomeGoalsAvg = hSum / count;
      h2hAwayGoalsAvg = aSum / count;
      hasH2hHistory = true;
    }
  }

  if (hasH2hHistory) {
    lamH = 0.84 * lamH + 0.16 * h2hHomeGoalsAvg;
    lamA = 0.84 * lamA + 0.16 * h2hAwayGoalsAvg;
  }

  // Pillar B context multipliers
  const hRest = ctx.homeRestDays ?? derivedHomeRestDays;
  const aRest = ctx.awayRestDays ?? derivedAwayRestDays;
  const keyFactors: string[] = [];

  if (pillarA.homeGoalsDelta5 >= 0.35) {
    keyFactors.push(`${match.homeTeam} overperforming xG (+${pillarA.homeGoalsDelta5}/gm)`);
  } else if (pillarA.homeGoalsDelta5 <= -0.35) {
    keyFactors.push(`${match.homeTeam} due positive xG bounce (${pillarA.homeGoalsDelta5}/gm)`);
  }

  if (pillarA.awayGoalsDelta5 >= 0.35) {
    keyFactors.push(`${match.awayTeam} clinical vs xG (+${pillarA.awayGoalsDelta5}/gm)`);
  }

  let hMult = 1.0;
  let aMult = 1.0;
  const restUnchangedFromMle = hasMleContext && hRest === baseHRest && aRest === baseARest;

  if (hRest <= 3) {
    keyFactors.push(`Home short turnaround (${hRest}d rest)`);
    if (!restUnchangedFromMle) hMult *= 0.93;
  } else if (hRest >= 7 && aRest <= 3) {
    keyFactors.push(`Home rest edge (${hRest}d vs ${aRest}d)`);
    if (!restUnchangedFromMle) hMult *= 1.04;
  }

  if (aRest <= 3) {
    keyFactors.push(`Away congestion (${aRest}d rest)`);
    if (!restUnchangedFromMle) aMult *= 0.92;
  }

  if (restUnchangedFromMle) {
    hMult *= upstreamRest.restMultH;
    aMult *= upstreamRest.restMultA;
  }

  if (ctx.homeTravelFatigue > 0.15) {
    hMult *= 1 - 0.06 * ctx.homeTravelFatigue;
    keyFactors.push('Home travel fatigue applied');
  }
  if (ctx.awayTravelFatigue > 0.15) {
    aMult *= 1 - 0.07 * ctx.awayTravelFatigue;
    keyFactors.push('Away travel workload penalty');
  }

  if (ctx.homeMissingStriker) {
    hMult *= 0.87;
    keyFactors.push('Home starting striker out (-13% xG)');
  }
  if (ctx.homeMissingMidfield) {
    hMult *= 0.95;
    aMult *= 1.04;
    keyFactors.push('Home defensive midfield anchor out');
  }
  if (ctx.homeMissingDefense) {
    aMult *= 1.1;
    keyFactors.push('Home backline starter out (+10% opp xG)');
  }
  if (ctx.homeMissingGk) {
    aMult *= 1.11;
    keyFactors.push('Home starting goalkeeper out');
  }

  if (ctx.awayMissingStriker) {
    aMult *= 0.87;
    keyFactors.push('Away starting striker out (-13% xG)');
  }
  if (ctx.awayMissingMidfield) {
    aMult *= 0.95;
    hMult *= 1.04;
    keyFactors.push('Away midfield controller out');
  }
  if (ctx.awayMissingDefense) {
    hMult *= 1.1;
    keyFactors.push('Away backline starter out (+10% opp xG)');
  }
  if (ctx.awayMissingGk) {
    hMult *= 1.11;
    keyFactors.push('Away starting goalkeeper out');
  }

  if (ctx.stakes === 'TITLE_RACE') {
    hMult *= 1.04;
    aMult *= 1.03;
    keyFactors.push('Title-race high-tempo motivation');
  } else if (ctx.stakes === 'UCL_SPOT') {
    hMult *= 1.03;
    aMult *= 1.02;
    keyFactors.push('European qualification stakes');
  } else if (ctx.stakes === 'RELEGATION') {
    hMult *= 0.94;
    aMult *= 0.94;
    keyFactors.push('Relegation scrap (cautious defensive setup)');
  } else if (ctx.stakes === 'DERBY') {
    hMult *= 1.03;
    aMult *= 1.03;
    keyFactors.push('High-intensity derby profile');
  } else if (ctx.stakes === 'DEAD_RUBBER') {
    hMult *= 0.92;
    aMult *= 0.96;
    keyFactors.push('Dead-rubber squad rotation risk');
  }

  lamH *= hMult;
  lamA *= aMult;

  // Pillar C: Dixon-Coles bivariate Poisson
  const dc = computeDixonColesMatrix(lamH, lamA, DEFAULT_DIXON_COLES_RHO);

  const safeOddsH = Math.max(1.04, match.odds.home || 2.1);
  const safeOddsD = Math.max(1.04, match.odds.draw || 3.4);
  const safeOddsA = Math.max(1.04, match.odds.away || 3.5);
  const impliedHome = Math.round((100 / safeOddsH) * 10) / 10;
  const impliedDraw = Math.round((100 / safeOddsD) * 10) / 10;
  const impliedAway = Math.round((100 / safeOddsA) * 10) / 10;

  const valueEdgeHome = Math.round((dc.homeWinProb - impliedHome) * 10) / 10;
  const valueEdgeDraw = Math.round((dc.drawProb - impliedDraw) * 10) / 10;
  const valueEdgeAway = Math.round((dc.awayWinProb - impliedAway) * 10) / 10;

  const edges: { mkt: 'HOME_WIN' | 'DRAW' | 'AWAY_WIN'; edge: number }[] = [
    { mkt: 'HOME_WIN', edge: valueEdgeHome },
    { mkt: 'DRAW', edge: valueEdgeDraw },
    { mkt: 'AWAY_WIN', edge: valueEdgeAway },
  ];
  edges.sort((a, b) => b.edge - a.edge);
  const bestValueMarket = edges[0].mkt;
  const bestValueEdgePct = edges[0].edge;

  const lineMovementHomePct =
    ctx.openingOddsHome && ctx.openingOddsHome > 1.02
      ? Math.round(((100 / safeOddsH - 100 / ctx.openingOddsHome) * 10)) / 10
      : null;

  if (lineMovementHomePct !== null && Math.abs(lineMovementHomePct) >= 2) {
    keyFactors.push(
      lineMovementHomePct > 0
        ? `Sharp money steaming Home (+${lineMovementHomePct}% implied move)`
        : `Market drifting away from Home (${lineMovementHomePct}%)`
    );
  }

  const maxProb = Math.max(dc.homeWinProb, dc.drawProb, dc.awayWinProb);
  const confidenceTier: ThreePillarMatchAnalysis['confidenceTier'] =
    maxProb >= 62 && bestValueEdgePct >= 4
      ? 'HIGH_CONVICTION'
      : bestValueEdgePct >= 3 || maxProb >= 55
      ? 'SOLID_EDGE'
      : bestValueEdgePct <= -3
      ? 'HIGH_VARIANCE'
      : 'BALANCED';

  const pillarB: PillarBContext = {
    homeRestDays: hRest,
    awayRestDays: aRest,
    stakes: ctx.stakes,
    keyFactors,
    impliedHome,
    impliedDraw,
    impliedAway,
    valueEdgeHome,
    valueEdgeDraw,
    valueEdgeAway,
    bestValueMarket,
    bestValueEdgePct,
    lineMovementHomePct,
  };

  return {
    matchId: match.id,
    engineSource: 'ts-parity-dixon-coles',
    rho: DEFAULT_DIXON_COLES_RHO,
    confidenceTier,
    pillarA,
    pillarB,
    pillarC: dc,
  };
}

/**
 * Strict chronological walk-forward time-split validation (never random shuffle).
 * Computes multi-class Brier Score, Log Loss, 1X2 Accuracy, and 5-bucket Reliability Curve.
 */
export function runTimeSplitCalibration(
  matches: Match[],
  trainSplitPct = 70
): {
  brierScore: number;
  logLoss: number;
  poissonDeviance: number;
  huberLoss: number;
  rps: number;
  crps: number;
  ece: number;
  avgClv: number;
  accuracy1X2Pct: number;
  splitDate: string;
  trainMatchesCount: number;
  validationMatchesCount: number;
  reliabilityBins: ReliabilityBin[];
} {
  const finished = matches
    .filter(
      m =>
        m.status === 'FINISHED' &&
        m.realHomeGoals !== null &&
        m.realAwayGoals !== null
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.kickoffIso || '').localeCompare(b.kickoffIso || '')
    );

  if (finished.length === 0) {
    return {
      brierScore: 0.2,
      logLoss: 1.0,
      poissonDeviance: 2.5,
      huberLoss: 0.8,
      rps: 0.2,
      crps: 0.3,
      ece: 0.05,
      avgClv: 0.0,
      accuracy1X2Pct: 0,
      splitDate: '',
      trainMatchesCount: 0,
      validationMatchesCount: 0,
      reliabilityBins: [],
    };
  }

  const clampedPct = Math.max(30, Math.min(90, trainSplitPct));
  const splitIdx =
    finished.length >= 10
      ? Math.max(1, Math.min(finished.length - 1, Math.floor((finished.length * clampedPct) / 100)))
      : 0;

  const teamSplitStates = new Map<
    string,
    { homeAttack: number; homeDefense: number; awayAttack: number; awayDefense: number; lastDate: string | null }
  >();
  const getTeamState = (name: string) => {
    let s = teamSplitStates.get(name);
    if (!s) {
      s = { homeAttack: 1, homeDefense: 1, awayAttack: 1, awayDefense: 1, lastDate: null };
      teamSplitStates.set(name, s);
    }
    return s;
  };

  let brierSum = 0;
  let logLossSum = 0;
  let correct1X2 = 0;
  let valCount = 0;
  const calibrationPoints: { prob: number; hit: number }[] = [];

  finished.forEach((m, idx) => {
    const hs = getTeamState(m.homeTeam);
    const as = getTeamState(m.awayTeam);
    const hg = m.realHomeGoals!;
    const ag = m.realAwayGoals!;

    const hRest = computeDaysBetween(hs.lastDate, m.date, 7);
    const aRest = computeDaysBetween(as.lastDate, m.date, 7);
    const restMultH = hRest <= 3 ? 0.94 : 1.0;
    const restMultA = aRest <= 3 ? 0.93 : 1.0;

    // Strictly pre-match expectation: MLE predictions already apply rest adjustment upstream
    const hasMleMatchPred = m.homeGoalsPred > 0 && typeof m.pillarContext?.homeAttack === 'number';
    const lamH = hasMleMatchPred ? m.homeGoalsPred : 1.50 * hs.homeAttack * as.awayDefense * restMultH;
    const lamA = hasMleMatchPred ? m.awayGoalsPred : 1.22 * as.awayAttack * hs.homeDefense * restMultA;

    if (idx >= splitIdx) {
      const dc = computeDixonColesMatrix(lamH, lamA, DEFAULT_DIXON_COLES_RHO);
      const pH = Math.max(1e-6, dc.homeWinProb / 100);
      const pD = Math.max(1e-6, dc.drawProb / 100);
      const pA = Math.max(1e-6, dc.awayWinProb / 100);
      const sum = pH + pD + pA;
      const probs = [pH / sum, pD / sum, pA / sum];
      const y = [hg > ag ? 1 : 0, hg === ag ? 1 : 0, ag > hg ? 1 : 0];
      const actualIdx = hg > ag ? 0 : hg === ag ? 1 : 2;
      const predIdx = probs[0] >= probs[1] && probs[0] >= probs[2] ? 0 : probs[1] >= probs[2] ? 1 : 2;

      const brier = ((probs[0] - y[0]) ** 2 + (probs[1] - y[1]) ** 2 + (probs[2] - y[2]) ** 2) / 3;
      brierSum += brier;
      logLossSum += -Math.log(Math.max(1e-6, probs[actualIdx]));
      if (predIdx === actualIdx) correct1X2 += 1;
      valCount += 1;

      calibrationPoints.push({ prob: probs[0], hit: y[0] });
      calibrationPoints.push({ prob: probs[1], hit: y[1] });
      calibrationPoints.push({ prob: probs[2], hit: y[2] });
    }

    // Post-match state update strictly after scoring validation fold
    const hXg = deriveProxyXG(hg, m.realXG?.home, m.matchStats?.homeShots, m.matchStats?.homeShotsOnTarget, 1.38);
    const aXg = deriveProxyXG(ag, m.realXG?.away, m.matchStats?.awayShots, m.matchStats?.awayShotsOnTarget, 1.14);
    const alpha = 0.14;
    hs.homeAttack = Math.max(0.55, Math.min(1.85, (1 - alpha) * hs.homeAttack + alpha * (hXg / 1.38)));
    hs.homeDefense = Math.max(0.55, Math.min(1.85, (1 - alpha) * hs.homeDefense + alpha * (aXg / 1.14)));
    as.awayAttack = Math.max(0.55, Math.min(1.85, (1 - alpha) * as.awayAttack + alpha * (aXg / 1.14)));
    as.awayDefense = Math.max(0.55, Math.min(1.85, (1 - alpha) * as.awayDefense + alpha * (hXg / 1.38)));
    hs.lastDate = m.date;
    as.lastDate = m.date;
  });

  const bins: ReliabilityBin[] = [0, 0.2, 0.4, 0.6, 0.8].map(low => {
    const high = low + 0.2;
    const matched = calibrationPoints.filter(
      pt => pt.prob >= low && pt.prob < (high >= 0.99 ? 1.01 : high)
    );
    const avgPred =
      matched.length > 0
        ? (matched.reduce((a, b) => a + b.prob, 0) / matched.length) * 100
        : (low + 0.1) * 100;
    const hitRate =
      matched.length > 0
        ? (matched.reduce((a, b) => a + b.hit, 0) / matched.length) * 100
        : avgPred;
    return {
      bucket: `${Math.round(low * 100)}-${Math.round(high * 100)}%`,
      avgPredictedPct: Math.round(avgPred * 10) / 10,
      actualHitPct: Math.round(hitRate * 10) / 10,
      count: matched.length,
    };
  });

  // Calculate ECE (Expected Calibration Error) across bins
  let eceSum = 0;
  let totalBinCount = 0;
  for (const b of bins) {
    if (b.count > 0) {
      eceSum += (b.count / Math.max(1, calibrationPoints.length)) * Math.abs(b.actualHitPct - b.avgPredictedPct);
      totalBinCount += b.count;
    }
  }
  const ece = totalBinCount > 0 ? Math.round((eceSum / 100) * 10000) / 10000 : 0.05;

  let poissonDevSum = 0;
  let huberSum = 0;
  let rpsSum = 0;
  let crpsSum = 0;
  let clvSum = 0;
  let clvCount = 0;

  finished.forEach((m, idx) => {
    if (idx >= splitIdx && m.realHomeGoals !== null && m.realAwayGoals !== null) {
      const rh = m.realHomeGoals;
      const ra = m.realAwayGoals;
      const lamH = m.homeGoalsPred;
      const lamA = m.awayGoalsPred;
      poissonDevSum += (poissonDevianceLoss(rh, lamH) + poissonDevianceLoss(ra, lamA)) / 2;
      huberSum += (huberLoss(rh, lamH) + huberLoss(ra, lamA)) / 2;

      const pSum = Math.max(1, m.probabilities.homeWin + m.probabilities.draw + m.probabilities.awayWin);
      const pH = m.probabilities.homeWin / pSum;
      const pD = m.probabilities.draw / pSum;
      const pA = m.probabilities.awayWin / pSum;
      rpsSum += calculateRPS(pH, pD, pA, rh > ra, rh === ra, ra > rh);
      crpsSum += calculateCRPS(lamH, lamA, rh, ra);

      // CLV estimate if market odds present
      if (m.odds && m.odds.home > 1) {
        const implied = 1 / m.odds.home;
        const clvItem = (pH / Math.max(0.01, implied)) - 1;
        clvSum += clvItem;
        clvCount++;
      }
    }
  });

  const denom = Math.max(1, valCount);
  return {
    brierScore: Math.round((brierSum / denom) * 10000) / 10000,
    logLoss: Math.round((logLossSum / denom) * 10000) / 10000,
    poissonDeviance: Math.round((poissonDevSum / denom) * 10000) / 10000,
    huberLoss: Math.round((huberSum / denom) * 10000) / 10000,
    rps: Math.round((rpsSum / denom) * 10000) / 10000,
    crps: Math.round((crpsSum / denom) * 10000) / 10000,
    ece: Math.round(ece * 10000) / 10000,
    avgClv: clvCount > 0 ? Math.round((clvSum / clvCount) * 1000) / 1000 : 0.02,
    accuracy1X2Pct: Math.round((correct1X2 / denom) * 1000) / 10,
    splitDate: finished[splitIdx]?.date || finished[finished.length - 1].date,
    trainMatchesCount: splitIdx,
    validationMatchesCount: valCount,
    reliabilityBins: bins,
  };
}

export function poissonDevianceLoss(actual: number, predictedLambda: number): number {
  const lam = Math.max(1e-6, predictedLambda);
  const act = Math.max(0, actual);
  if (act === 0) return 2 * lam;
  return 2 * (act * Math.log(act / lam) - (act - lam));
}

export function huberLoss(actual: number, predicted: number, delta = 1.5): number {
  const diff = actual - predicted;
  const absDiff = Math.abs(diff);
  if (absDiff <= delta) return 0.5 * diff * diff;
  return delta * (absDiff - 0.5 * delta);
}

export function calculateRPS(
  pH: number,
  pD: number,
  pA: number,
  actualHomeWin: boolean,
  actualDraw: boolean,
  actualAwayWin: boolean
): number {
  const sum = Math.max(1e-6, pH + pD + pA);
  const p1 = pH / sum;
  const p2 = pD / sum;
  const P1 = p1;
  const P2 = p1 + p2;
  const Y1 = actualHomeWin ? 1 : 0;
  const Y2 = actualHomeWin || actualDraw ? 1 : 0;
  return 0.5 * ((P1 - Y1) ** 2 + (P2 - Y2) ** 2);
}

export function calculateCRPS(lamH: number, lamA: number, realH: number, realA: number): number {
  let crpsH = 0;
  let crpsA = 0;
  const cdfH = Array.from({ length: 9 }, (_, k) => {
    let cum = 0;
    for (let i = 0; i <= k; i++) cum += poissonProb(i, lamH);
    return Math.min(1, cum);
  });
  const cdfA = Array.from({ length: 9 }, (_, k) => {
    let cum = 0;
    for (let i = 0; i <= k; i++) cum += poissonProb(i, lamA);
    return Math.min(1, cum);
  });
  for (let k = 0; k <= 8; k++) {
    const stepH = k >= realH ? 1 : 0;
    const stepA = k >= realA ? 1 : 0;
    crpsH += (cdfH[k] - stepH) ** 2;
    crpsA += (cdfA[k] - stepA) ** 2;
  }
  return 0.5 * (crpsH + crpsA);
}


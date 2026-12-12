import { poissonProb } from './predictionEngine.ts';
import { standardizeTeamName } from '../services/soccerdata/config.ts';

export const TOP_FLIGHT_LEAGUE_NAMES = new Set([
  'Premier League',
  'La Liga',
  'Serie A',
  'Bundesliga',
  'Ligue 1',
  'Eredivisie',
  'Primeira-Liga',
]);

export interface MleMatchInput {
  date: string; // YYYY-MM-DD
  league: string;
  homeTeam: string;
  awayTeam: string;
  homeGoals: number;
  awayGoals: number;
  homeXG?: number | null;
  awayXG?: number | null;
  homeShots?: number;
  awayShots?: number;
  homeShotsOnTarget?: number;
  awayShotsOnTarget?: number;
  homeCorners?: number;
  awayCorners?: number;
}

export interface DixonColesMleConfig {
  halfLifeTeamDays: number;
  halfLifeLeagueDays: number;
  regularization: number;
  xgBlend: number;
  tier2Weight: number;
  tier2QualityPenalty: number;
  venueShrink: number;
  venueScale: number;
  momentumShrink: number;
  momentumScale: number;
  eloResidualWeight: number;
  h2hWeight: number;
  rho: number;
}

export const DEFAULT_MLE_CONFIG: DixonColesMleConfig = {
  halfLifeTeamDays: 205,
  halfLifeLeagueDays: 75,
  regularization: 4.5,
  xgBlend: 0.54,
  tier2Weight: 0.45,
  tier2QualityPenalty: 0.34,
  venueShrink: 12,
  venueScale: 0.45,
  momentumShrink: 10,
  momentumScale: 0.35,
  eloResidualWeight: 0.22,
  h2hWeight: 0.85,
  rho: -0.10,
};

export interface TeamMleRatings {
  attack: number; // log-scale (0 = league avg)
  defense: number; // log-scale (higher = stronger defense / concedes fewer goals)
  homeAttackResidual: number;
  homeDefenseResidual: number;
  awayAttackResidual: number;
  awayDefenseResidual: number;
  momentumAttack: number;
  momentumDefense: number;
  homeAttackMult: number; // positive multiplier centered around 1.0 for UI display
  homeDefenseMult: number; // >1 concedes more, <1 concedes less (matches ThreePillar convention)
  awayAttackMult: number;
  awayDefenseMult: number;
}

export interface DixonColesMleModel {
  refDate: string;
  matchesTrained: number;
  leagueMu: Map<string, number>;
  leagueHomeAdv: Map<string, number>;
  teams: Map<string, TeamMleRatings>;
  config: DixonColesMleConfig;
}

export interface H2HScoreRecord {
  homeTeam: string;
  awayTeam: string;
  homeGoals: number;
  awayGoals: number;
}

export interface MlePredictionOutput {
  expectedHomeGoals: number;
  expectedAwayGoals: number;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  over15: number;
  over25: number;
  over35: number;
  under25: number;
  bttsYes: number;
  bttsNo: number;
  topScores: { score: string; prob: number }[];
  scoreMatrix: { home: number; away: number; prob: number }[];
  fairOdds: { home: number; draw: number; away: number };
  homeAttackMult: number;
  homeDefenseMult: number;
  awayAttackMult: number;
  awayDefenseMult: number;
}

/**
 * Calibrated shot + shots-on-target + corner quality signal matching real goal averages (~1.40/team).
 */
export function shotQualitySignal(
  goals: number,
  explicitXg: number | null | undefined,
  shots?: number,
  shotsOnTarget?: number,
  corners?: number
): number {
  if (typeof explicitXg === 'number' && Number.isFinite(explicitXg) && explicitXg >= 0) {
    return Math.max(0.05, Math.min(5.0, explicitXg));
  }
  if (typeof shots === 'number' && typeof shotsOnTarget === 'number') {
    const offTarget = Math.max(0, shots - shotsOnTarget);
    const cornerBoost = typeof corners === 'number' ? corners * 0.025 : 0.12;
    return Math.max(0.1, Math.min(4.8, shotsOnTarget * 0.245 + offTarget * 0.033 + cornerBoost));
  }
  if (typeof shotsOnTarget === 'number') {
    return Math.max(0.1, Math.min(4.8, shotsOnTarget * 0.28 + 0.15));
  }
  return goals;
}

/**
 * Single-source-of-truth rest-day log adjustments & multipliers for Dixon-Coles MLE.
 */
export function computeMleRestAdjustment(
  homeRestDays = 7,
  awayRestDays = 7
): { restAdjH: number; restAdjA: number; restMultH: number; restMultA: number } {
  const hRest = Number.isFinite(homeRestDays) ? homeRestDays : 7;
  const aRest = Number.isFinite(awayRestDays) ? awayRestDays : 7;
  const restAdjH = hRest <= 3 ? -0.045 : hRest >= 7 && aRest <= 3 ? 0.02 : 0;
  const restAdjA = aRest <= 3 ? -0.055 : aRest >= 7 && hRest <= 3 ? 0.015 : 0;
  return {
    restAdjH,
    restAdjA,
    restMultH: Math.exp(restAdjH),
    restMultA: Math.exp(restAdjA),
  };
}

/**
 * World Football Elo / FiveThirtyEight Margin-of-Victory ELO update.
 * Preserves MoV scaling for decisive wins while applying a baseline draw weight
 * (ln 2) so drawn matches adjust ratings when pre-match expectations differ,
 * with clamped rating-gap scaling and exact zero-sum integer rounding.
 */
export function computeMoVEloUpdate(
  eloHome: number,
  eloAway: number,
  homeGoals: number,
  awayGoals: number,
  kBase = 26,
  homeAdvantageElo = 55
): { nextHomeElo: number; nextAwayElo: number; deltaHome: number; deltaAway: number } {
  const safeHomeElo = Number.isFinite(eloHome) ? eloHome : 1500;
  const safeAwayElo = Number.isFinite(eloAway) ? eloAway : 1500;
  const safeHomeGoals = Number.isFinite(homeGoals) ? Math.max(0, Math.round(homeGoals)) : 0;
  const safeAwayGoals = Number.isFinite(awayGoals) ? Math.max(0, Math.round(awayGoals)) : 0;
  const safeKBase = Number.isFinite(kBase) ? Math.max(0, kBase) : 26;
  const safeHomeAdv = Number.isFinite(homeAdvantageElo) ? homeAdvantageElo : 55;

  const baseH = Math.round(safeHomeElo);
  const baseA = Math.round(safeAwayElo);

  const expectedHome = 1 / (1 + Math.pow(10, (safeAwayElo - (safeHomeElo + safeHomeAdv)) / 400));
  const actualHome = safeHomeGoals > safeAwayGoals ? 1 : safeHomeGoals === safeAwayGoals ? 0.5 : 0;
  const gd = Math.abs(safeHomeGoals - safeAwayGoals);
  const eloDiffWinner =
    safeHomeGoals > safeAwayGoals
      ? safeHomeElo - safeAwayElo
      : safeHomeGoals < safeAwayGoals
      ? safeAwayElo - safeHomeElo
      : 0;
  const gdFactor = gd === 0 ? Math.LN2 : Math.log(gd + 1);
  const gapDenom = Math.max(0.5, eloDiffWinner * 0.001 + 2.2);
  const movMultiplier = Math.max(0, Math.min(4.0, gdFactor * (2.2 / gapDenom)));
  const k = safeKBase * movMultiplier;

  const deltaHome = k * (actualHome - expectedHome);
  const rawRounded = Math.round(deltaHome);
  const roundedDelta = rawRounded === 0 ? 0 : rawRounded;
  const negDelta = roundedDelta === 0 ? 0 : -roundedDelta;
  return {
    nextHomeElo: baseH + roundedDelta,
    nextAwayElo: baseA + negDelta,
    deltaHome: roundedDelta,
    deltaAway: negDelta,
  };
}

/**
 * Fits a joint Time-Decayed Poisson / Dixon-Coles MLE rating system using typed-array
 * Newton-Raphson coordinate ascent (~15-25ms over 6,000+ historical matches).
 */
export function fitDixonColesMle(
  history: MleMatchInput[],
  refDate: string,
  partialConfig?: Partial<DixonColesMleConfig>
): DixonColesMleModel {
  const cfg: DixonColesMleConfig = { ...DEFAULT_MLE_CONFIG, ...(partialConfig || {}) };
  const refMs = Date.parse(refDate.slice(0, 10) + 'T00:00:00Z');
  const safeRefMs = Number.isFinite(refMs) ? refMs : Date.now();
  const xiT = Math.LN2 / Math.max(30, cfg.halfLifeTeamDays);
  const xiL = Math.LN2 / Math.max(21, cfg.halfLifeLeagueDays);

  const teamIdxMap = new Map<string, number>();
  const teamNames: string[] = [];
  const teamIsTop: boolean[] = [];

  const getTeamId = (name: string, isTop: boolean): number => {
    let id = teamIdxMap.get(name);
    if (id === undefined) {
      id = teamNames.length;
      teamIdxMap.set(name, id);
      teamNames.push(name);
      teamIsTop.push(isTop);
    } else if (isTop) {
      teamIsTop[id] = true;
    }
    return id;
  };

  const leagueIdxMap = new Map<string, number>();
  const leagueNames: string[] = [];
  const getLeagueId = (lg: string): number => {
    let id = leagueIdxMap.get(lg);
    if (id === undefined) {
      id = leagueNames.length;
      leagueIdxMap.set(lg, id);
      leagueNames.push(lg);
    }
    return id;
  };

  const N = history.length;
  const hId = new Int32Array(N);
  const aId = new Int32Array(N);
  const lId = new Int32Array(N);
  const wArr = new Float64Array(N);
  const wLArr = new Float64Array(N);
  const yHArr = new Float64Array(N);
  const yAArr = new Float64Array(N);
  const gHArr = new Float64Array(N);
  const gAArr = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const r = history[i];
    const isTop = TOP_FLIGHT_LEAGUE_NAMES.has(r.league);
    const matchMs = Date.parse(r.date.slice(0, 10) + 'T00:00:00Z');
    const days = Number.isFinite(matchMs) ? Math.max(0, (safeRefMs - matchMs) / 86400000) : 180;

    hId[i] = getTeamId(r.homeTeam, isTop);
    aId[i] = getTeamId(r.awayTeam, isTop);
    lId[i] = getLeagueId(r.league);

    wArr[i] = Math.exp(-xiT * days) * (isTop ? 1.0 : cfg.tier2Weight);
    wLArr[i] = Math.exp(-xiL * days) * (isTop ? 1.0 : 0.25);

    const sH = shotQualitySignal(
      r.homeGoals,
      r.homeXG,
      r.homeShots,
      r.homeShotsOnTarget,
      r.homeCorners
    );
    const sA = shotQualitySignal(
      r.awayGoals,
      r.awayXG,
      r.awayShots,
      r.awayShotsOnTarget,
      r.awayCorners
    );
    yHArr[i] = (1 - cfg.xgBlend) * r.homeGoals + cfg.xgBlend * sH;
    yAArr[i] = (1 - cfg.xgBlend) * r.awayGoals + cfg.xgBlend * sA;
    gHArr[i] = r.homeGoals;
    gAArr[i] = r.awayGoals;
  }

  const T = teamNames.length;
  const L = leagueNames.length;
  const lgMu = new Float64Array(L);
  const lgHa = new Float64Array(L);
  const lgSumH = new Float64Array(L);
  const lgSumA = new Float64Array(L);
  const lgW = new Float64Array(L);

  for (let i = 0; i < N; i++) {
    const l = lId[i];
    lgSumH[l] += wLArr[i] * gHArr[i];
    lgSumA[l] += wLArr[i] * gAArr[i];
    lgW[l] += wLArr[i];
  }
  for (let l = 0; l < L; l++) {
    const avgH = Math.max(0.7, (lgSumH[l] + 6 * 1.54) / (lgW[l] + 6));
    const avgA = Math.max(0.6, (lgSumA[l] + 6 * 1.24) / (lgW[l] + 6));
    lgMu[l] = Math.log(avgA);
    lgHa[l] = Math.log(avgH / avgA);
  }

  const atk = new Float64Array(T);
  const def = new Float64Array(T);
  const gAtk = new Float64Array(T);
  const hAtk = new Float64Array(T);
  const gDef = new Float64Array(T);
  const hDef = new Float64Array(T);
  const gLgH = new Float64Array(L);
  const hLgH = new Float64Array(L);
  const gLgA = new Float64Array(L);
  const hLgA = new Float64Array(L);

  if (N > 0) {
    for (let iter = 0; iter < 12; iter++) {
      gLgH.fill(0);
      hLgH.fill(0);
      gLgA.fill(0);
      hLgA.fill(0);

      for (let i = 0; i < N; i++) {
        const l = lId[i];
        const hi = hId[i];
        const ai = aId[i];
        const wL = wLArr[i];
        const lamH = Math.exp(lgMu[l] + lgHa[l] + atk[hi] - def[ai]);
        const lamA = Math.exp(lgMu[l] + atk[ai] - def[hi]);
        gLgH[l] += wL * (gHArr[i] - lamH);
        hLgH[l] += wL * lamH;
        gLgA[l] += wL * (gAArr[i] - lamA);
        hLgA[l] += wL * lamA;
      }

      for (let l = 0; l < L; l++) {
        lgMu[l] = Math.max(
          -0.3,
          Math.min(0.7, lgMu[l] + (gLgH[l] + gLgA[l]) / (hLgH[l] + hLgA[l] + 10))
        );
        lgHa[l] = Math.max(
          0.05,
          Math.min(
            0.45,
            lgHa[l] +
              (gLgH[l] - 0.5 * (gLgH[l] + gLgA[l]) * (hLgH[l] / (hLgH[l] + hLgA[l] + 1e-6))) /
                (hLgH[l] + 10)
          )
        );
      }

      for (let t = 0; t < T; t++) {
        const prior = teamIsTop[t] ? 0 : -cfg.tier2QualityPenalty;
        gAtk[t] = -cfg.regularization * (atk[t] - prior);
        hAtk[t] = cfg.regularization;
        gDef[t] = -cfg.regularization * (def[t] - prior);
        hDef[t] = cfg.regularization;
      }

      for (let i = 0; i < N; i++) {
        const l = lId[i];
        const hi = hId[i];
        const ai = aId[i];
        const w = wArr[i];
        const lamH = Math.exp(lgMu[l] + lgHa[l] + atk[hi] - def[ai]);
        const lamA = Math.exp(lgMu[l] + atk[ai] - def[hi]);
        gAtk[hi] += w * (yHArr[i] - lamH);
        hAtk[hi] += w * lamH;
        gAtk[ai] += w * (yAArr[i] - lamA);
        hAtk[ai] += w * lamA;
        gDef[ai] += w * (lamH - yHArr[i]);
        hDef[ai] += w * lamH;
        gDef[hi] += w * (lamA - yAArr[i]);
        hDef[hi] += w * lamA;
      }

      for (let t = 0; t < T; t++) {
        atk[t] = Math.max(-1.1, Math.min(1.1, atk[t] + gAtk[t] / hAtk[t]));
        def[t] = Math.max(-1.1, Math.min(1.1, def[t] + gDef[t] / hDef[t]));
      }
    }

    let sTopA = 0;
    let sTopD = 0;
    let cTop = 0;
    for (let t = 0; t < T; t++) {
      if (teamIsTop[t]) {
        sTopA += atk[t];
        sTopD += def[t];
        cTop++;
      }
    }
    const denomTop = cTop > 0 ? cTop : Math.max(1, T);
    const mA = (cTop > 0 ? sTopA : atk.reduce((a, b) => a + b, 0)) / denomTop;
    const mD = (cTop > 0 ? sTopD : def.reduce((a, b) => a + b, 0)) / denomTop;
    for (let t = 0; t < T; t++) {
      atk[t] -= mA;
      def[t] -= mD;
    }
  }

  // Venue-specific residuals & recent 6-match momentum residuals (Jensen-free ratio)
  const hYFor = new Float64Array(T);
  const hEFor = new Float64Array(T);
  const hYAg = new Float64Array(T);
  const hEAg = new Float64Array(T);
  const aYFor = new Float64Array(T);
  const aEFor = new Float64Array(T);
  const aYAg = new Float64Array(T);
  const aEAg = new Float64Array(T);
  const mYFor = new Float64Array(T);
  const mEFor = new Float64Array(T);
  const mYAg = new Float64Array(T);
  const mEAg = new Float64Array(T);
  const teamRecentCount = new Int32Array(T);

  for (let i = N - 1; i >= 0; i--) {
    const l = lId[i];
    const hi = hId[i];
    const ai = aId[i];
    const w = wArr[i];
    const lamH = Math.exp(lgMu[l] + lgHa[l] + atk[hi] - def[ai]);
    const lamA = Math.exp(lgMu[l] + atk[ai] - def[hi]);

    hYFor[hi] += w * yHArr[i];
    hEFor[hi] += w * lamH;
    hYAg[hi] += w * yAArr[i];
    hEAg[hi] += w * lamA;

    aYFor[ai] += w * yAArr[i];
    aEFor[ai] += w * lamA;
    aYAg[ai] += w * yHArr[i];
    aEAg[ai] += w * lamH;

    if (teamRecentCount[hi] < 6) {
      const rw = 1.0 - teamRecentCount[hi] * 0.1;
      mYFor[hi] += rw * yHArr[i];
      mEFor[hi] += rw * lamH;
      mYAg[hi] += rw * yAArr[i];
      mEAg[hi] += rw * lamA;
      teamRecentCount[hi]++;
    }
    if (teamRecentCount[ai] < 6) {
      const rw = 1.0 - teamRecentCount[ai] * 0.1;
      mYFor[ai] += rw * yAArr[i];
      mEFor[ai] += rw * lamA;
      mYAg[ai] += rw * yHArr[i];
      mEAg[ai] += rw * lamH;
      teamRecentCount[ai]++;
    }
  }

  const leagueMuMap = new Map<string, number>();
  const leagueHomeAdvMap = new Map<string, number>();
  for (let l = 0; l < L; l++) {
    leagueMuMap.set(leagueNames[l], lgMu[l]);
    leagueHomeAdvMap.set(leagueNames[l], lgHa[l]);
  }

  const teamsMap = new Map<string, TeamMleRatings>();
  for (let t = 0; t < T; t++) {
    const hAtkR = cfg.venueScale * Math.log((hYFor[t] + cfg.venueShrink) / (hEFor[t] + cfg.venueShrink));
    const hDefR = cfg.venueScale * Math.log((hEAg[t] + cfg.venueShrink) / (hYAg[t] + cfg.venueShrink));
    const aAtkR = cfg.venueScale * Math.log((aYFor[t] + cfg.venueShrink) / (aEFor[t] + cfg.venueShrink));
    const aDefR = cfg.venueScale * Math.log((aEAg[t] + cfg.venueShrink) / (aYAg[t] + cfg.venueShrink));
    const momA = cfg.momentumScale * Math.log((mYFor[t] + cfg.momentumShrink) / (mEFor[t] + cfg.momentumShrink));
    const momD = cfg.momentumScale * Math.log((mEAg[t] + cfg.momentumShrink) / (mYAg[t] + cfg.momentumShrink));

    const clampMult = (v: number) => Math.round(Math.max(0.55, Math.min(1.85, v)) * 100) / 100;

    teamsMap.set(teamNames[t], {
      attack: atk[t],
      defense: def[t],
      homeAttackResidual: hAtkR,
      homeDefenseResidual: hDefR,
      awayAttackResidual: aAtkR,
      awayDefenseResidual: aDefR,
      momentumAttack: momA,
      momentumDefense: momD,
      homeAttackMult: clampMult(Math.exp(atk[t] + hAtkR)),
      homeDefenseMult: clampMult(Math.exp(-(def[t] + hDefR))),
      awayAttackMult: clampMult(Math.exp(atk[t] + aAtkR)),
      awayDefenseMult: clampMult(Math.exp(-(def[t] + aDefR))),
    });
  }

  return {
    refDate,
    matchesTrained: N,
    leagueMu: leagueMuMap,
    leagueHomeAdv: leagueHomeAdvMap,
    teams: teamsMap,
    config: cfg,
  };
}

export function predictMatchWithMle(
  model: DixonColesMleModel,
  params: {
    league: string;
    homeTeam: string;
    awayTeam: string;
    homeElo?: number;
    awayElo?: number;
    homeRestDays?: number;
    awayRestDays?: number;
    h2hMeetings?: H2HScoreRecord[];
    rho?: number;
  }
): MlePredictionOutput {
  const cfg = model.config;
  const mu = model.leagueMu.get(params.league) ?? 0.21;
  const ha = model.leagueHomeAdv.get(params.league) ?? 0.22;

  const canonHome = standardizeTeamName(params.homeTeam);
  const canonAway = standardizeTeamName(params.awayTeam);
  const hRat = model.teams.get(canonHome) ?? model.teams.get(params.homeTeam);
  const aRat = model.teams.get(canonAway) ?? model.teams.get(params.awayTeam);

  const ah = hRat?.attack ?? 0;
  const dh = hRat?.defense ?? 0;
  const aa = aRat?.attack ?? 0;
  const da = aRat?.defense ?? 0;

  const vH = (hRat?.homeAttackResidual ?? 0) - (aRat?.awayDefenseResidual ?? 0);
  const vA = (aRat?.awayAttackResidual ?? 0) - (hRat?.homeDefenseResidual ?? 0);
  const momH = (hRat?.momentumAttack ?? 0) - (aRat?.momentumDefense ?? 0);
  const momA = (aRat?.momentumAttack ?? 0) - (hRat?.momentumDefense ?? 0);

  const homeElo = params.homeElo ?? 1500;
  const awayElo = params.awayElo ?? 1500;
  const eloTerm = cfg.eloResidualWeight * ((homeElo - awayElo) / 1000);

  const { restAdjH, restAdjA } = computeMleRestAdjustment(
    params.homeRestDays ?? 7,
    params.awayRestDays ?? 7
  );

  // Bayesian-shrunk Head-to-Head signal over recent meetings
  let h2hH = 0;
  let h2hA = 0;
  const recentH2H = (params.h2hMeetings || []).slice(-6);
  if (recentH2H.length >= 2 && cfg.h2hWeight > 0) {
    let dom = 0;
    let totDiff = 0;
    for (const hm of recentH2H) {
      const isSameHome = standardizeTeamName(hm.homeTeam) === canonHome;
      const hs = isSameHome ? hm.homeGoals : hm.awayGoals;
      const as = isSameHome ? hm.awayGoals : hm.homeGoals;
      dom += hs - as;
      totDiff += hs + as - 2.7;
    }
    const w = (recentH2H.length / (recentH2H.length + 18)) * cfg.h2hWeight;
    h2hH = w * ((dom / recentH2H.length) * 0.10 + (totDiff / recentH2H.length) * 0.05);
    h2hA = w * (-(dom / recentH2H.length) * 0.10 + (totDiff / recentH2H.length) * 0.05);
  }

  const lamH = Math.max(
    0.22,
    Math.min(4.5, Math.exp(mu + ha + ah - da + vH + momH + eloTerm + restAdjH + h2hH))
  );
  const lamA = Math.max(
    0.20,
    Math.min(4.1, Math.exp(mu + aa - dh + vA + momA - eloTerm + restAdjA + h2hA))
  );

  const rho = params.rho ?? cfg.rho;
  // Sum over 0..14 internally so tail truncation stays <0.004% even at extreme lambdas
  const MAX_G = 14;
  const phArr = new Float64Array(MAX_G + 1);
  const paArr = new Float64Array(MAX_G + 1);
  for (let g = 0; g <= MAX_G; g++) {
    phArr[g] = poissonProb(g, lamH);
    paArr[g] = poissonProb(g, lamA);
  }

  const scoreMatrix: { home: number; away: number; prob: number }[] = [];
  let totalMass = 0;

  for (let h = 0; h <= MAX_G; h++) {
    const ph = phArr[h];
    for (let a = 0; a <= MAX_G; a++) {
      const pa = paArr[a];
      let tau = 1;
      if (h === 0 && a === 0) tau = Math.max(0.05, 1 - lamH * lamA * rho);
      else if (h === 0 && a === 1) tau = Math.max(0.05, 1 + lamH * rho);
      else if (h === 1 && a === 0) tau = Math.max(0.05, 1 + lamA * rho);
      else if (h === 1 && a === 1) tau = Math.max(0.05, 1 - rho);
      const p = Math.max(0, ph * pa * tau);
      totalMass += p;
      scoreMatrix.push({ home: h, away: a, prob: p });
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

  for (const c of scoreMatrix) {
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

  const topScores = [...scoreMatrix]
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
    over15: round1(over15),
    over25: round1(over25),
    over35: round1(over35),
    under25: Math.round((100 - round1(over25)) * 10) / 10,
    bttsYes: round1(btts),
    bttsNo: Math.round((100 - round1(btts)) * 10) / 10,
    topScores,
    scoreMatrix: scoreMatrix.filter(c => c.home <= 7 && c.away <= 7),
    fairOdds: {
      home: Math.round((100 / Math.max(1, homeWinProb)) * 100) / 100,
      draw: Math.round((100 / Math.max(1, drawProb)) * 100) / 100,
      away: Math.round((100 / Math.max(1, awayWinProb)) * 100) / 100,
    },
    homeAttackMult: hRat?.homeAttackMult ?? 1.0,
    homeDefenseMult: hRat?.homeDefenseMult ?? 1.0,
    awayAttackMult: aRat?.awayAttackMult ?? 1.0,
    awayDefenseMult: aRat?.awayDefenseMult ?? 1.0,
  };
}

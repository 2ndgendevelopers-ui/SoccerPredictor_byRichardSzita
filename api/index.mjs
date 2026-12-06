// server.ts
import express from "express";
import cors from "cors";
import path2 from "path";
import fs2 from "fs";
import os from "os";
import { fileURLToPath } from "url";

// src/utils/predictionEngine.ts
function factorial(n) {
  if (n <= 1) return 1;
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}
function poissonProb(k, lambda) {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return Math.pow(lambda, k) * Math.exp(-lambda) / factorial(k);
}
function calculateEloExpectedScore(eloA, eloB) {
  return 1 / (1 + Math.pow(10, (eloB - eloA) / 400));
}
function simulateMatch(params, teamsMap2) {
  const homeTeam = params.homeTeam;
  const awayTeam = params.awayTeam;
  const homeData = teamsMap2?.get(homeTeam);
  const awayData = teamsMap2?.get(awayTeam);
  const homeElo = params.homeElo ?? homeData?.elo ?? 1500;
  const awayElo = params.awayElo ?? awayData?.elo ?? 1500;
  const eloDiff = homeElo - awayElo;
  const homeAdvantage = params.homeAdvantage ?? 0.35;
  const homeFormWeight = params.homeFormWeight ?? 1;
  const awayFormWeight = params.awayFormWeight ?? 1;
  let lambdaHome = 1.35 + eloDiff / 450 * 0.8 + homeAdvantage;
  let lambdaAway = 1.15 - eloDiff / 450 * 0.65;
  lambdaHome *= homeFormWeight;
  lambdaAway *= awayFormWeight;
  lambdaHome = Math.max(0.2, Math.min(4.8, lambdaHome));
  lambdaAway = Math.max(0.15, Math.min(4.2, lambdaAway));
  const rho = -0.075;
  const rawMatrix = [];
  let totalMass = 0;
  for (let h = 0; h <= 7; h++) {
    const ph = poissonProb(h, lambdaHome);
    for (let a = 0; a <= 7; a++) {
      const pa = poissonProb(a, lambdaAway);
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
  const matrix = [];
  let homeWinProb = 0;
  let drawProb = 0;
  let awayWinProb = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let bttsProb = 0;
  for (const cell of rawMatrix) {
    const p = cell.prob / normFactor;
    matrix.push({ home: cell.home, away: cell.away, prob: p });
    if (cell.home > cell.away) homeWinProb += p;
    else if (cell.home === cell.away) drawProb += p;
    else awayWinProb += p;
    const totalGoals = cell.home + cell.away;
    if (totalGoals > 1.5) over15 += p;
    if (totalGoals > 2.5) over25 += p;
    if (totalGoals > 3.5) over35 += p;
    if (cell.home > 0 && cell.away > 0) bttsProb += p;
  }
  const topScores = [...matrix].sort((a, b) => b.prob - a.prob).slice(0, 5).map((s) => ({
    score: `${s.home}-${s.away}`,
    prob: Math.round(s.prob * 1e3) / 10
  }));
  const fairHomeOdds = Math.round(1 / Math.max(0.01, homeWinProb) * 100) / 100;
  const fairDrawOdds = Math.round(1 / Math.max(0.01, drawProb) * 100) / 100;
  const fairAwayOdds = Math.round(1 / Math.max(0.01, awayWinProb) * 100) / 100;
  let recommendedSelection = "HOME_WIN";
  let reasoning = "";
  let confidence = Math.round(homeWinProb * 100);
  if (homeWinProb >= 0.52) {
    recommendedSelection = "HOME_WIN";
    confidence = Math.round(homeWinProb * 100);
    reasoning = `Strong home advantage and higher ELO differential (+${Math.round(eloDiff)}) favor ${homeTeam}.`;
  } else if (awayWinProb >= 0.48) {
    recommendedSelection = "AWAY_WIN";
    confidence = Math.round(awayWinProb * 100);
    reasoning = `Superior away form and ELO rating favor ${awayTeam} despite travelling.`;
  } else if (over25 >= 0.6) {
    recommendedSelection = "OVER_25";
    confidence = Math.round(over25 * 100);
    reasoning = `High combined expected goals (${(lambdaHome + lambdaAway).toFixed(2)}) indicate a high-scoring encounter.`;
  } else if (drawProb >= 0.32) {
    recommendedSelection = "DRAW";
    confidence = Math.round(drawProb * 100);
    reasoning = `Evenly matched teams with high parity indicate an elevated probability of a stalemate.`;
  } else {
    recommendedSelection = bttsProb >= 0.55 ? "BTTS" : "HOME_WIN";
    confidence = Math.round(Math.max(homeWinProb, bttsProb) * 100);
    reasoning = `Both teams boast consistent offensive outputs with expected goals above 1.0 each.`;
  }
  return {
    homeTeam,
    awayTeam,
    expectedHomeGoals: Math.round(lambdaHome * 100) / 100,
    expectedAwayGoals: Math.round(lambdaAway * 100) / 100,
    homeWinProb: Math.round(homeWinProb * 1e3) / 10,
    drawProb: Math.round(drawProb * 1e3) / 10,
    awayWinProb: Math.round(awayWinProb * 1e3) / 10,
    scoreMatrix: matrix,
    topScores,
    overUnder: {
      over15: Math.round(over15 * 1e3) / 10,
      over25: Math.round(over25 * 1e3) / 10,
      over35: Math.round(over35 * 1e3) / 10,
      under25: Math.round((1 - over25) * 1e3) / 10
    },
    btts: {
      yes: Math.round(bttsProb * 1e3) / 10,
      no: Math.round((1 - bttsProb) * 1e3) / 10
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
function round1(val) {
  return Math.round(Math.max(0.5, Math.min(99.5, val)) * 10) / 10;
}
function derivedOddsFromProb(probPct) {
  const p = Math.max(0.04, Math.min(0.97, probPct / 100));
  return Math.max(1.03, Math.min(25, Math.round(0.955 / p * 100) / 100));
}
function computeMatchMarkets(m) {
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
  const sum1X2 = m.probabilities.homeWin + m.probabilities.draw + m.probabilities.awayWin || 100;
  const homeWin = round1(m.probabilities.homeWin / sum1X2 * 100);
  const draw = round1(m.probabilities.draw / sum1X2 * 100);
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
      BTTS: derivedOddsFromProb(btts)
    }
  };
}
function makeSel(code, shortLabel, label, rawProbPct, explicitOdds) {
  const prob = round1(rawProbPct);
  return {
    code,
    shortLabel,
    label,
    prob,
    odds: explicitOdds ?? derivedOddsFromProb(prob)
  };
}
function computeFullMatchMarkets(m) {
  const lambdaH = Math.max(0.15, m.homeGoalsPred);
  const lambdaA = Math.max(0.15, m.awayGoalsPred);
  const totalLambda = lambdaH + lambdaA;
  const mkts = computeMatchMarkets(m);
  const hProbs = Array.from({ length: 8 }, (_, h) => poissonProb(h, lambdaH));
  const aProbs = Array.from({ length: 8 }, (_, a) => poissonProb(a, lambdaA));
  let gridH = 0;
  let gridD = 0;
  let gridA = 0;
  for (let h = 0; h <= 7; h++) {
    for (let a = 0; a <= 7; a++) {
      const p = hProbs[h] * aProbs[a];
      if (h > a) gridH += p;
      else if (h === a) gridD += p;
      else gridA += p;
    }
  }
  const scaleH = mkts.homeWin / 100 / Math.max(0.01, gridH);
  const scaleD = mkts.draw / 100 / Math.max(0.01, gridD);
  const scaleA = mkts.awayWin / 100 / Math.max(0.01, gridA);
  const calibratedCell = (h, a) => {
    const base = hProbs[h] * aProbs[a];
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
  for (let h = 0; h <= 7; h++) {
    for (let a = 0; a <= 7; a++) {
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
      if (h - 1 > a) pEH_H_m1 += p;
      else if (h - 1 === a) pEH_D_m1 += p;
      else pEH_A_p1 += p;
      if (h + 1 > a) pEH_H_p1 += p;
      else if (h + 1 === a) pEH_D_p1 += p;
      else pEH_A_m1 += p;
      if (h - a >= 2) pAH_H_m15 += p;
      else pAH_A_p15 += p;
      if (a - h >= 2) pAH_A_m15 += p;
      else pAH_H_p15 += p;
    }
  }
  const sumAll = Math.max(0.01, pOdd + pEven);
  const pct = (val) => val / sumAll * 100;
  const lH1 = lambdaH * 0.45;
  const lA1 = lambdaA * 0.45;
  const lH2 = lambdaH * 0.55;
  const lA2 = lambdaA * 0.55;
  let ht1 = 0, htX = 0, ht2 = 0, htO05 = 0, htO15 = 0, htGG = 0;
  const htGrid = [];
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
  const shGrid = [];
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
  const htftCounts = {
    "1/1": 0,
    "X/1": 0,
    "2/1": 0,
    "1/X": 0,
    "X/X": 0,
    "2/X": 0,
    "1/2": 0,
    "X/2": 0,
    "2/2": 0
  };
  let pHigh1H = 0, pHigh2H = 0, pHighTie = 0;
  let htftTotal = 0;
  for (let h1 = 0; h1 <= 4; h1++) {
    for (let a1 = 0; a1 <= 4; a1++) {
      const p1 = htGrid[h1][a1];
      const htRes = h1 > a1 ? "1" : h1 === a1 ? "X" : "2";
      const t1 = h1 + a1;
      for (let h2 = 0; h2 <= 4; h2++) {
        for (let a2 = 0; a2 <= 4; a2++) {
          const p = p1 * shGrid[h2][a2];
          htftTotal += p;
          const fh = h1 + h2;
          const fa = a1 + a2;
          const ftRes = fh > fa ? "1" : fh === fa ? "X" : "2";
          htftCounts[`${htRes}/${ftRes}`] += p;
          const t2 = h2 + a2;
          if (t1 > t2) pHigh1H += p;
          else if (t2 > t1) pHigh2H += p;
          else pHighTie += p;
        }
      }
    }
  }
  const dnbDenom = Math.max(1, mkts.homeWin + mkts.awayWin);
  const dnb1 = mkts.homeWin / dnbDenom * 100;
  const dnb2 = mkts.awayWin / dnbDenom * 100;
  const hnbDenom = Math.max(1, mkts.draw + mkts.awayWin);
  const hnbAway = mkts.awayWin / hnbDenom * 100;
  const hnbDraw = mkts.draw / hnbDenom * 100;
  const anbDenom = Math.max(1, mkts.homeWin + mkts.draw);
  const anbHome = mkts.homeWin / anbDenom * 100;
  const anbDraw = mkts.draw / anbDenom * 100;
  const shareH = lambdaH / totalLambda;
  const shareA = lambdaA / totalLambda;
  const p1UP_Home = Math.min(96, mkts.homeWin + mkts.draw * (1 - p00) * shareH * 0.85 + mkts.awayWin * shareH * 0.35);
  const p1UP_Away = Math.min(96, mkts.awayWin + mkts.draw * (1 - p00) * shareA * 0.85 + mkts.homeWin * shareA * 0.35);
  let pLead2Home = 0;
  let pLead2Away = 0;
  for (let h = 0; h <= 7; h++) {
    for (let a = 0; a <= 7; a++) {
      const p = calibratedCell(h, a);
      if (h - a >= 2) pLead2Home += p;
      else if (h - a === 1 && h >= 2) pLead2Home += p * 0.24;
      if (a - h >= 2) pLead2Away += p;
      else if (a - h === 1 && a >= 2) pLead2Away += p * 0.24;
    }
  }
  const pNoGoal = p00 * 100;
  const pFirstHome = (1 - p00) * shareH * 100;
  const pFirstAway = (1 - p00) * shareA * 100;
  const pHomeCS = Math.exp(-lambdaA) * 100;
  const pAwayCS = Math.exp(-lambdaH) * 100;
  const pHomeEitherHalf = (1 - (1 - ht1) * (1 - sh1)) * 100;
  const pAwayEitherHalf = (1 - (1 - ht2) * (1 - sh2)) * 100;
  const pHomeBothHalves = ht1 * sh1 * 100;
  const pAwayBothHalves = ht2 * sh2 * 100;
  const statCorners = m.matchStats?.homeCorners !== void 0 && m.matchStats?.awayCorners !== void 0 ? (m.matchStats.homeCorners + m.matchStats.awayCorners) * 0.35 + (6.8 + totalLambda * 1.15) * 0.65 : 6.8 + totalLambda * 1.15;
  const lambdaCorners = Math.max(6.5, Math.min(13.5, statCorners));
  const cornersCDF = (kMax) => {
    let sum = 0;
    for (let k = 0; k <= kMax; k++) sum += poissonProb(k, lambdaCorners);
    return sum * 100;
  };
  const parity = 1 - Math.abs(mkts.homeWin - mkts.awayWin) / 100;
  const lambdaCards = Math.max(2.6, Math.min(6.2, 3.2 + parity * 1.25 + totalLambda * 0.14));
  const cardsCDF = (kMax) => {
    let sum = 0;
    for (let k = 0; k <= kMax; k++) sum += poissonProb(k, lambdaCards);
    return sum * 100;
  };
  const homeCode = m.homeTeam.split(" ")[0];
  const awayCode = m.awayTeam.split(" ")[0];
  return [
    {
      id: "1X2",
      title: "1X2 (Full Time)",
      category: "MAIN",
      selections: [
        makeSel("HOME_WIN", `${homeCode} (1)`, `${m.homeTeam} Win (1)`, mkts.homeWin, m.odds.home),
        makeSel("DRAW", "Draw (X)", "Draw (X)", mkts.draw, m.odds.draw),
        makeSel("AWAY_WIN", `${awayCode} (2)`, `${m.awayTeam} Win (2)`, mkts.awayWin, m.odds.away)
      ]
    },
    {
      id: "1UP",
      title: "1UP (1-Goal Lead Early Payout)",
      category: "MAIN",
      selections: [
        makeSel("1UP_HOME", `${homeCode} 1UP`, `${m.homeTeam} 1UP`, p1UP_Home),
        makeSel("1UP_AWAY", `${awayCode} 1UP`, `${m.awayTeam} 1UP`, p1UP_Away)
      ]
    },
    {
      id: "2UP",
      title: "2UP (2-Goal Lead Early Payout)",
      category: "MAIN",
      selections: [
        makeSel("2UP_HOME", `${homeCode} 2UP`, `${m.homeTeam} 2UP`, pct(pLead2Home)),
        makeSel("2UP_AWAY", `${awayCode} 2UP`, `${m.awayTeam} 2UP`, pct(pLead2Away))
      ]
    },
    {
      id: "DOUBLE_CHANCE",
      title: "Double Chance (1X, X2, 12)",
      category: "MAIN",
      selections: [
        makeSel("DC_1X", "1X", `${m.homeTeam} or Draw (1X)`, mkts.dc1X, mkts.odds.DC_1X),
        makeSel("DC_X2", "X2", `Draw or ${m.awayTeam} (X2)`, mkts.dcX2, mkts.odds.DC_X2),
        makeSel("DC_12", "12", `${m.homeTeam} or ${m.awayTeam} (12)`, mkts.dc12, mkts.odds.DC_12)
      ]
    },
    {
      id: "DNB",
      title: "Draw No Bet (DNB)",
      category: "MAIN",
      selections: [
        makeSel("DNB_1", `${homeCode} DNB`, `${m.homeTeam} Draw No Bet`, dnb1),
        makeSel("DNB_2", `${awayCode} DNB`, `${m.awayTeam} Draw No Bet`, dnb2)
      ]
    },
    {
      id: "HNB_ANB",
      title: "Home No Bet / Away No Bet",
      category: "MAIN",
      selections: [
        makeSel("HNB_2", `HNB \xB7 ${awayCode}`, `Home No Bet (${m.awayTeam})`, hnbAway),
        makeSel("HNB_X", "HNB \xB7 Draw", "Home No Bet (Draw)", hnbDraw),
        makeSel("ANB_1", `ANB \xB7 ${homeCode}`, `Away No Bet (${m.homeTeam})`, anbHome),
        makeSel("ANB_X", "ANB \xB7 Draw", "Away No Bet (Draw)", anbDraw)
      ]
    },
    {
      id: "OVER_UNDER",
      title: "Over/Under (O/U)",
      category: "GOALS",
      selections: [
        makeSel("OVER_05", "Over 0.5", "Over 0.5 Goals", mkts.over05, mkts.odds.OVER_05),
        makeSel("UNDER_05", "Under 0.5", "Under 0.5 Goals", mkts.under05, mkts.odds.UNDER_05),
        makeSel("OVER_15", "Over 1.5", "Over 1.5 Goals", mkts.over15, mkts.odds.OVER_15),
        makeSel("UNDER_15", "Under 1.5", "Under 1.5 Goals", mkts.under15, mkts.odds.UNDER_15),
        makeSel("OVER_25", "Over 2.5", "Over 2.5 Goals", mkts.over25, mkts.odds.OVER_25),
        makeSel("UNDER_25", "Under 2.5", "Under 2.5 Goals", mkts.under25, mkts.odds.UNDER_25),
        makeSel("OVER_35", "Over 3.5", "Over 3.5 Goals", mkts.over35, mkts.odds.OVER_35),
        makeSel("UNDER_35", "Under 3.5", "Under 3.5 Goals", mkts.under35, mkts.odds.UNDER_35),
        makeSel("OVER_45", "Over 4.5", "Over 4.5 Goals", pct(pTotal45Over)),
        makeSel("UNDER_45", "Under 4.5", "Under 4.5 Goals", 100 - pct(pTotal45Over))
      ]
    },
    {
      id: "GG_NG",
      title: "GG / NG (Both Teams to Score)",
      category: "GOALS",
      selections: [
        makeSel("BTTS", "GG (Yes)", "Both Teams Score (GG)", mkts.btts, mkts.odds.BTTS),
        makeSel("BTTS_NO", "NG (No)", "Both Teams Not to Score (NG)", 100 - mkts.btts)
      ]
    },
    {
      id: "TEAM_OU",
      title: "Home Over/Under & Away Over/Under",
      category: "GOALS",
      selections: [
        makeSel("HOME_O05", `${homeCode} O0.5`, `${m.homeTeam} Over 0.5 Goals`, pct(pHome05Over)),
        makeSel("HOME_U05", `${homeCode} U0.5`, `${m.homeTeam} Under 0.5 Goals`, 100 - pct(pHome05Over)),
        makeSel("HOME_O15", `${homeCode} O1.5`, `${m.homeTeam} Over 1.5 Goals`, pct(pHome15Over)),
        makeSel("HOME_U15", `${homeCode} U1.5`, `${m.homeTeam} Under 1.5 Goals`, 100 - pct(pHome15Over)),
        makeSel("HOME_O25", `${homeCode} O2.5`, `${m.homeTeam} Over 2.5 Goals`, pct(pHome25Over)),
        makeSel("AWAY_O05", `${awayCode} O0.5`, `${m.awayTeam} Over 0.5 Goals`, pct(pAway05Over)),
        makeSel("AWAY_U05", `${awayCode} U0.5`, `${m.awayTeam} Under 0.5 Goals`, 100 - pct(pAway05Over)),
        makeSel("AWAY_O15", `${awayCode} O1.5`, `${m.awayTeam} Over 1.5 Goals`, pct(pAway15Over)),
        makeSel("AWAY_U15", `${awayCode} U1.5`, `${m.awayTeam} Under 1.5 Goals`, 100 - pct(pAway15Over)),
        makeSel("AWAY_O25", `${awayCode} O2.5`, `${m.awayTeam} Over 2.5 Goals`, pct(pAway25Over))
      ]
    },
    {
      id: "MULTI_GOALS",
      title: "Multi-Goals",
      category: "GOALS",
      selections: [
        makeSel("MG_1_2", "1\u20132 Goals", "Multi-Goals 1-2", pct(pMG1_2)),
        makeSel("MG_1_3", "1\u20133 Goals", "Multi-Goals 1-3", pct(pMG1_3)),
        makeSel("MG_2_3", "2\u20133 Goals", "Multi-Goals 2-3", pct(pMG2_3)),
        makeSel("MG_2_4", "2\u20134 Goals", "Multi-Goals 2-4", pct(pMG2_4)),
        makeSel("MG_3_5", "3\u20135 Goals", "Multi-Goals 3-5", pct(pMG3_5)),
        makeSel("MG_4_PLUS", "4+ Goals", "Multi-Goals 4+", pct(pMG4Plus))
      ]
    },
    {
      id: "1X2_OU",
      title: "1X2 & Over/Under",
      category: "COMBOS",
      selections: [
        makeSel("1X2_1_O15", "1 & O1.5", `${m.homeTeam} Win & Over 1.5`, pct(p1AndO15)),
        makeSel("1X2_1_O25", "1 & O2.5", `${m.homeTeam} Win & Over 2.5`, pct(p1AndO25)),
        makeSel("1X2_1_U35", "1 & U3.5", `${m.homeTeam} Win & Under 3.5`, pct(p1AndU35)),
        makeSel("1X2_X_U25", "X & U2.5", "Draw & Under 2.5", pct(pXAndU25)),
        makeSel("1X2_2_O15", "2 & O1.5", `${m.awayTeam} Win & Over 1.5`, pct(p2AndO15)),
        makeSel("1X2_2_O25", "2 & O2.5", `${m.awayTeam} Win & Over 2.5`, pct(p2AndO25))
      ]
    },
    {
      id: "1X2_GG_NG",
      title: "1X2 & GG/NG",
      category: "COMBOS",
      selections: [
        makeSel("1X2_1_GG", "1 & GG", `${m.homeTeam} Win & GG`, pct(p1AndGG)),
        makeSel("1X2_1_NG", "1 & NG", `${m.homeTeam} Win & NG`, pct(p1AndNG)),
        makeSel("1X2_X_GG", "X & GG", "Draw & GG", pct(pXAndGG)),
        makeSel("1X2_X_NG", "X & NG", "Draw & NG", pct(pXAndNG)),
        makeSel("1X2_2_GG", "2 & GG", `${m.awayTeam} Win & GG`, pct(p2AndGG)),
        makeSel("1X2_2_NG", "2 & NG", `${m.awayTeam} Win & NG`, pct(p2AndNG))
      ]
    },
    {
      id: "DC_OU",
      title: "Double Chance & Over/Under",
      category: "COMBOS",
      selections: [
        makeSel("DC_1X_O15", "1X & O1.5", "Double Chance 1X & Over 1.5", pct(p1XAndO15)),
        makeSel("DC_1X_U35", "1X & U3.5", "Double Chance 1X & Under 3.5", pct(p1XAndU35)),
        makeSel("DC_X2_O15", "X2 & O1.5", "Double Chance X2 & Over 1.5", pct(pX2AndO15)),
        makeSel("DC_X2_U35", "X2 & U3.5", "Double Chance X2 & Under 3.5", pct(pX2AndU35)),
        makeSel("DC_12_O15", "12 & O1.5", "Double Chance 12 & Over 1.5", pct(p12AndO15)),
        makeSel("DC_12_O25", "12 & O2.5", "Double Chance 12 & Over 2.5", pct(p12AndO25))
      ]
    },
    {
      id: "DC_GG_NG",
      title: "Double Chance & GG/NG",
      category: "COMBOS",
      selections: [
        makeSel("DC_1X_GG", "1X & GG", "Double Chance 1X & GG", pct(p1XAndGG)),
        makeSel("DC_1X_NG", "1X & NG", "Double Chance 1X & NG", pct(p1XAndNG)),
        makeSel("DC_X2_GG", "X2 & GG", "Double Chance X2 & GG", pct(pX2AndGG)),
        makeSel("DC_X2_NG", "X2 & NG", "Double Chance X2 & NG", pct(pX2AndNG)),
        makeSel("DC_12_GG", "12 & GG", "Double Chance 12 & GG", pct(p12AndGG)),
        makeSel("DC_12_NG", "12 & NG", "Double Chance 12 & NG", pct(p12AndNG))
      ]
    },
    {
      id: "HT_1X2",
      title: "1st Half 1X2",
      category: "HALVES",
      selections: [
        makeSel("HT_1", `HT ${homeCode} (1)`, `1st Half ${m.homeTeam}`, ht1 * 100),
        makeSel("HT_X", "HT Draw (X)", "1st Half Draw", htX * 100),
        makeSel("HT_2", `HT ${awayCode} (2)`, `1st Half ${m.awayTeam}`, ht2 * 100)
      ]
    },
    {
      id: "HT_OU",
      title: "1st Half Over/Under",
      category: "HALVES",
      selections: [
        makeSel("HT_O05", "HT O0.5", "1st Half Over 0.5 Goals", htO05 * 100),
        makeSel("HT_U05", "HT U0.5", "1st Half Under 0.5 Goals", (1 - htO05) * 100),
        makeSel("HT_O15", "HT O1.5", "1st Half Over 1.5 Goals", htO15 * 100),
        makeSel("HT_U15", "HT U1.5", "1st Half Under 1.5 Goals", (1 - htO15) * 100)
      ]
    },
    {
      id: "HT_DC",
      title: "1st Half Double Chance",
      category: "HALVES",
      selections: [
        makeSel("HT_DC_1X", "HT 1X", "1st Half Double Chance 1X", (ht1 + htX) * 100),
        makeSel("HT_DC_X2", "HT X2", "1st Half Double Chance X2", (htX + ht2) * 100),
        makeSel("HT_DC_12", "HT 12", "1st Half Double Chance 12", (ht1 + ht2) * 100)
      ]
    },
    {
      id: "HT_GG_NG",
      title: "1st Half GG/NG",
      category: "HALVES",
      selections: [
        makeSel("HT_GG", "HT GG", "1st Half Both Teams Score", htGG * 100),
        makeSel("HT_NG", "HT NG", "1st Half No Both Teams Score", (1 - htGG) * 100)
      ]
    },
    {
      id: "2H_1X2",
      title: "2nd Half 1X2",
      category: "HALVES",
      selections: [
        makeSel("SH_1", `2H ${homeCode} (1)`, `2nd Half ${m.homeTeam}`, sh1 * 100),
        makeSel("SH_X", "2H Draw (X)", "2nd Half Draw", shX * 100),
        makeSel("SH_2", `2H ${awayCode} (2)`, `2nd Half ${m.awayTeam}`, sh2 * 100)
      ]
    },
    {
      id: "2H_OU",
      title: "2nd Half Over/Under",
      category: "HALVES",
      selections: [
        makeSel("SH_O05", "2H O0.5", "2nd Half Over 0.5 Goals", shO05 * 100),
        makeSel("SH_U05", "2H U0.5", "2nd Half Under 0.5 Goals", (1 - shO05) * 100),
        makeSel("SH_O15", "2H O1.5", "2nd Half Over 1.5 Goals", shO15 * 100),
        makeSel("SH_U15", "2H U1.5", "2nd Half Under 1.5 Goals", (1 - shO15) * 100)
      ]
    },
    {
      id: "HT_FT",
      title: "Half-Time / Full-Time (HT/FT)",
      category: "HALVES",
      selections: ["1/1", "X/1", "2/1", "1/X", "X/X", "2/X", "1/2", "X/2", "2/2"].map(
        (code) => makeSel(
          `HTFT_${code.replace("/", "_")}`,
          code,
          `HT/FT ${code}`,
          htftCounts[code] / Math.max(0.01, htftTotal) * 100
        )
      )
    },
    {
      id: "HIGHEST_HALF",
      title: "Highest Scoring Half",
      category: "HALVES",
      selections: [
        makeSel("HSH_1", "1st Half", "Highest Scoring Half: 1st Half", pHigh1H / Math.max(0.01, htftTotal) * 100),
        makeSel("HSH_2", "2nd Half", "Highest Scoring Half: 2nd Half", pHigh2H / Math.max(0.01, htftTotal) * 100),
        makeSel("HSH_TIE", "Tie", "Highest Scoring Half: Tie", pHighTie / Math.max(0.01, htftTotal) * 100)
      ]
    },
    {
      id: "EH_3WAY",
      title: "3-Way Handicap (European Handicap)",
      category: "HANDICAPS",
      selections: [
        makeSel("EH_H_M1", `${homeCode} -1`, `EH ${m.homeTeam} (-1)`, pct(pEH_H_m1)),
        makeSel("EH_D_M1", "Draw (-1)", `EH Draw (${m.homeTeam} -1)`, pct(pEH_D_m1)),
        makeSel("EH_A_P1", `${awayCode} +1`, `EH ${m.awayTeam} (+1)`, pct(pEH_A_p1)),
        makeSel("EH_H_P1", `${homeCode} +1`, `EH ${m.homeTeam} (+1)`, pct(pEH_H_p1)),
        makeSel("EH_D_P1", "Draw (+1)", `EH Draw (${m.awayTeam} -1)`, pct(pEH_D_p1)),
        makeSel("EH_A_M1", `${awayCode} -1`, `EH ${m.awayTeam} (-1)`, pct(pEH_A_m1))
      ]
    },
    {
      id: "ASIAN_HANDICAP",
      title: "Asian Handicap",
      category: "HANDICAPS",
      selections: [
        makeSel("AH_H_M15", `${homeCode} -1.5`, `AH ${m.homeTeam} -1.5`, pct(pAH_H_m15)),
        makeSel("AH_A_P15", `${awayCode} +1.5`, `AH ${m.awayTeam} +1.5`, pct(pAH_A_p15)),
        makeSel("AH_H_M05", `${homeCode} -0.5`, `AH ${m.homeTeam} -0.5`, mkts.homeWin),
        makeSel("AH_A_P05", `${awayCode} +0.5`, `AH ${m.awayTeam} +0.5`, mkts.dcX2),
        makeSel("AH_H_00", `${homeCode} 0.0`, `AH ${m.homeTeam} 0.0`, dnb1),
        makeSel("AH_A_00", `${awayCode} 0.0`, `AH ${m.awayTeam} 0.0`, dnb2),
        makeSel("AH_H_P15", `${homeCode} +1.5`, `AH ${m.homeTeam} +1.5`, pct(pAH_H_p15)),
        makeSel("AH_A_M15", `${awayCode} -1.5`, `AH ${m.awayTeam} -1.5`, pct(pAH_A_m15))
      ]
    },
    {
      id: "ODD_EVEN",
      title: "Odd/Even Total Goals",
      category: "SPECIALS",
      selections: [
        makeSel("GOALS_ODD", "Odd", "Total Goals: Odd", pct(pOdd)),
        makeSel("GOALS_EVEN", "Even", "Total Goals: Even", pct(pEven))
      ]
    },
    {
      id: "FIRST_GOAL",
      title: "1st Goal / Next Goal",
      category: "SPECIALS",
      selections: [
        makeSel("FG_HOME", `${homeCode} 1st`, `1st Goal: ${m.homeTeam}`, pFirstHome),
        makeSel("FG_NONE", "No Goal", "1st Goal: No Goal", pNoGoal),
        makeSel("FG_AWAY", `${awayCode} 1st`, `1st Goal: ${m.awayTeam}`, pFirstAway)
      ]
    },
    {
      id: "CLEAN_SHEET",
      title: "Clean Sheet (Home / Away)",
      category: "SPECIALS",
      selections: [
        makeSel("CS_HOME_YES", `${homeCode} CS Yes`, `${m.homeTeam} Clean Sheet: Yes`, pHomeCS),
        makeSel("CS_HOME_NO", `${homeCode} CS No`, `${m.homeTeam} Clean Sheet: No`, 100 - pHomeCS),
        makeSel("CS_AWAY_YES", `${awayCode} CS Yes`, `${m.awayTeam} Clean Sheet: Yes`, pAwayCS),
        makeSel("CS_AWAY_NO", `${awayCode} CS No`, `${m.awayTeam} Clean Sheet: No`, 100 - pAwayCS)
      ]
    },
    {
      id: "WIN_EITHER_HALF",
      title: "Win Either Half",
      category: "HALVES",
      selections: [
        makeSel("WEH_HOME", `${homeCode} Either`, `${m.homeTeam} to Win Either Half`, pHomeEitherHalf),
        makeSel("WEH_AWAY", `${awayCode} Either`, `${m.awayTeam} to Win Either Half`, pAwayEitherHalf)
      ]
    },
    {
      id: "WIN_BOTH_HALVES",
      title: "Win Both Halves",
      category: "HALVES",
      selections: [
        makeSel("WBH_HOME", `${homeCode} Both`, `${m.homeTeam} to Win Both Halves`, pHomeBothHalves),
        makeSel("WBH_AWAY", `${awayCode} Both`, `${m.awayTeam} to Win Both Halves`, pAwayBothHalves)
      ]
    },
    {
      id: "CORNERS_OU",
      title: "Corners Over/Under",
      category: "SPECIALS",
      selections: [
        makeSel("CORNERS_O75", "Corners O7.5", "Total Corners Over 7.5", 100 - cornersCDF(7)),
        makeSel("CORNERS_U75", "Corners U7.5", "Total Corners Under 7.5", cornersCDF(7)),
        makeSel("CORNERS_O85", "Corners O8.5", "Total Corners Over 8.5", 100 - cornersCDF(8)),
        makeSel("CORNERS_U85", "Corners U8.5", "Total Corners Under 8.5", cornersCDF(8)),
        makeSel("CORNERS_O95", "Corners O9.5", "Total Corners Over 9.5", 100 - cornersCDF(9)),
        makeSel("CORNERS_U95", "Corners U9.5", "Total Corners Under 9.5", cornersCDF(9)),
        makeSel("CORNERS_O105", "Corners O10.5", "Total Corners Over 10.5", 100 - cornersCDF(10)),
        makeSel("CORNERS_U105", "Corners U10.5", "Total Corners Under 10.5", cornersCDF(10))
      ]
    },
    {
      id: "CARDS_OU",
      title: "Bookings / Cards Over/Under",
      category: "SPECIALS",
      selections: [
        makeSel("CARDS_O25", "Cards O2.5", "Total Bookings Over 2.5", 100 - cardsCDF(2)),
        makeSel("CARDS_U25", "Cards U2.5", "Total Bookings Under 2.5", cardsCDF(2)),
        makeSel("CARDS_O35", "Cards O3.5", "Total Bookings Over 3.5", 100 - cardsCDF(3)),
        makeSel("CARDS_U35", "Cards U3.5", "Total Bookings Under 3.5", cardsCDF(3)),
        makeSel("CARDS_O45", "Cards O4.5", "Total Bookings Over 4.5", 100 - cardsCDF(4)),
        makeSel("CARDS_U45", "Cards U4.5", "Total Bookings Under 4.5", cardsCDF(4)),
        makeSel("CARDS_O55", "Cards O5.5", "Total Bookings Over 5.5", 100 - cardsCDF(5)),
        makeSel("CARDS_U55", "Cards U5.5", "Total Bookings Under 5.5", cardsCDF(5))
      ]
    }
  ];
}
function buildLegFromMatch(m, market, reason) {
  const mkts = computeMatchMarkets(m);
  let label = "";
  let modelProb = 0;
  let odds = 1.5;
  switch (market) {
    case "OVER_05":
      label = "Over 0.5 Goals";
      modelProb = mkts.over05;
      odds = mkts.odds.OVER_05;
      break;
    case "UNDER_05":
      label = "Under 0.5 Goals";
      modelProb = mkts.under05;
      odds = mkts.odds.UNDER_05;
      break;
    case "OVER_15":
      label = "Over 1.5 Goals";
      modelProb = mkts.over15;
      odds = mkts.odds.OVER_15;
      break;
    case "UNDER_15":
      label = "Under 1.5 Goals";
      modelProb = mkts.under15;
      odds = mkts.odds.UNDER_15;
      break;
    case "OVER_25":
      label = "Over 2.5 Goals";
      modelProb = mkts.over25;
      odds = mkts.odds.OVER_25;
      break;
    case "UNDER_25":
      label = "Under 2.5 Goals";
      modelProb = mkts.under25;
      odds = mkts.odds.UNDER_25;
      break;
    case "OVER_35":
      label = "Over 3.5 Goals";
      modelProb = mkts.over35;
      odds = mkts.odds.OVER_35;
      break;
    case "UNDER_35":
      label = "Under 3.5 Goals";
      modelProb = mkts.under35;
      odds = mkts.odds.UNDER_35;
      break;
    case "DC_1X":
      label = `${m.homeTeam} or Draw (1X)`;
      modelProb = mkts.dc1X;
      odds = mkts.odds.DC_1X;
      break;
    case "DC_X2":
      label = `Draw or ${m.awayTeam} (X2)`;
      modelProb = mkts.dcX2;
      odds = mkts.odds.DC_X2;
      break;
    case "DC_12":
      label = `${m.homeTeam} or ${m.awayTeam} (12)`;
      modelProb = mkts.dc12;
      odds = mkts.odds.DC_12;
      break;
    case "HOME_WIN":
      label = `${m.homeTeam} Win (1)`;
      modelProb = mkts.homeWin;
      odds = mkts.odds.HOME_WIN;
      break;
    case "DRAW":
      label = "Draw (X)";
      modelProb = mkts.draw;
      odds = mkts.odds.DRAW;
      break;
    case "AWAY_WIN":
      label = `${m.awayTeam} Win (2)`;
      modelProb = mkts.awayWin;
      odds = mkts.odds.AWAY_WIN;
      break;
    case "BTTS":
      label = "Both Teams Score (BTTS)";
      modelProb = mkts.btts;
      odds = mkts.odds.BTTS;
      break;
    default: {
      const fullGroups = computeFullMatchMarkets(m);
      const found = fullGroups.flatMap((g) => g.selections).find((s) => s.code === market);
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
  const safetyTier = modelProb >= 88 ? "ULTRA_LOCK" : modelProb >= 75 ? "BANKER" : "SOLID";
  const autoReason = reason ?? `Combined \u03BB xG ${mkts.totalLambda.toFixed(2)} (${m.homeGoalsPred} - ${m.awayGoalsPred}) gives ${modelProb}% certainty.`;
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
    realScore: m.realScore
  };
}
function evaluateLegResult(leg) {
  if (leg.status !== "FINISHED" || leg.realHomeGoals === null || leg.realAwayGoals === null) {
    return "PENDING";
  }
  const hg = leg.realHomeGoals;
  const ag = leg.realAwayGoals;
  const total = hg + ag;
  switch (leg.market) {
    case "OVER_05":
      return total > 0.5 ? "WON" : "LOST";
    case "UNDER_05":
      return total < 0.5 ? "WON" : "LOST";
    case "OVER_15":
      return total > 1.5 ? "WON" : "LOST";
    case "UNDER_15":
      return total < 1.5 ? "WON" : "LOST";
    case "OVER_25":
      return total > 2.5 ? "WON" : "LOST";
    case "UNDER_25":
      return total < 2.5 ? "WON" : "LOST";
    case "OVER_35":
      return total > 3.5 ? "WON" : "LOST";
    case "UNDER_35":
      return total < 3.5 ? "WON" : "LOST";
    case "OVER_45":
      return total > 4.5 ? "WON" : "LOST";
    case "UNDER_45":
      return total < 4.5 ? "WON" : "LOST";
    case "DC_1X":
      return hg >= ag ? "WON" : "LOST";
    case "DC_X2":
      return ag >= hg ? "WON" : "LOST";
    case "DC_12":
      return hg !== ag ? "WON" : "LOST";
    case "HOME_WIN":
    case "AH_H_M05":
      return hg > ag ? "WON" : "LOST";
    case "DRAW":
      return hg === ag ? "WON" : "LOST";
    case "AWAY_WIN":
    case "AH_A_M05":
      return ag > hg ? "WON" : "LOST";
    case "BTTS":
      return hg > 0 && ag > 0 ? "WON" : "LOST";
    case "BTTS_NO":
      return hg === 0 || ag === 0 ? "WON" : "LOST";
    case "DNB_1":
    case "AH_H_00":
      return hg > ag ? "WON" : hg === ag ? "PENDING" : "LOST";
    case "DNB_2":
    case "AH_A_00":
      return ag > hg ? "WON" : hg === ag ? "PENDING" : "LOST";
    case "HOME_O05":
      return hg >= 1 ? "WON" : "LOST";
    case "HOME_U05":
      return hg === 0 ? "WON" : "LOST";
    case "HOME_O15":
      return hg >= 2 ? "WON" : "LOST";
    case "HOME_U15":
      return hg <= 1 ? "WON" : "LOST";
    case "HOME_O25":
      return hg >= 3 ? "WON" : "LOST";
    case "AWAY_O05":
      return ag >= 1 ? "WON" : "LOST";
    case "AWAY_U05":
      return ag === 0 ? "WON" : "LOST";
    case "AWAY_O15":
      return ag >= 2 ? "WON" : "LOST";
    case "AWAY_U15":
      return ag <= 1 ? "WON" : "LOST";
    case "AWAY_O25":
      return ag >= 3 ? "WON" : "LOST";
    case "MG_1_2":
      return total >= 1 && total <= 2 ? "WON" : "LOST";
    case "MG_1_3":
      return total >= 1 && total <= 3 ? "WON" : "LOST";
    case "MG_2_3":
      return total >= 2 && total <= 3 ? "WON" : "LOST";
    case "MG_2_4":
      return total >= 2 && total <= 4 ? "WON" : "LOST";
    case "MG_3_5":
      return total >= 3 && total <= 5 ? "WON" : "LOST";
    case "MG_4_PLUS":
      return total >= 4 ? "WON" : "LOST";
    case "1X2_1_O15":
      return hg > ag && total >= 2 ? "WON" : "LOST";
    case "1X2_1_O25":
      return hg > ag && total >= 3 ? "WON" : "LOST";
    case "1X2_1_U35":
      return hg > ag && total <= 3 ? "WON" : "LOST";
    case "1X2_X_U25":
      return hg === ag && total <= 2 ? "WON" : "LOST";
    case "1X2_2_O15":
      return ag > hg && total >= 2 ? "WON" : "LOST";
    case "1X2_2_O25":
      return ag > hg && total >= 3 ? "WON" : "LOST";
    case "1X2_1_GG":
      return hg > ag && hg > 0 && ag > 0 ? "WON" : "LOST";
    case "1X2_1_NG":
      return hg > ag && (hg === 0 || ag === 0) ? "WON" : "LOST";
    case "1X2_X_GG":
      return hg === ag && hg > 0 && ag > 0 ? "WON" : "LOST";
    case "1X2_X_NG":
      return hg === ag && hg === 0 ? "WON" : "LOST";
    case "1X2_2_GG":
      return ag > hg && hg > 0 && ag > 0 ? "WON" : "LOST";
    case "1X2_2_NG":
      return ag > hg && (hg === 0 || ag === 0) ? "WON" : "LOST";
    case "DC_1X_O15":
      return hg >= ag && total >= 2 ? "WON" : "LOST";
    case "DC_1X_U35":
      return hg >= ag && total <= 3 ? "WON" : "LOST";
    case "DC_X2_O15":
      return ag >= hg && total >= 2 ? "WON" : "LOST";
    case "DC_X2_U35":
      return ag >= hg && total <= 3 ? "WON" : "LOST";
    case "DC_12_O15":
      return hg !== ag && total >= 2 ? "WON" : "LOST";
    case "DC_12_O25":
      return hg !== ag && total >= 3 ? "WON" : "LOST";
    case "DC_1X_GG":
      return hg >= ag && hg > 0 && ag > 0 ? "WON" : "LOST";
    case "DC_1X_NG":
      return hg >= ag && (hg === 0 || ag === 0) ? "WON" : "LOST";
    case "DC_X2_GG":
      return ag >= hg && hg > 0 && ag > 0 ? "WON" : "LOST";
    case "DC_X2_NG":
      return ag >= hg && (hg === 0 || ag === 0) ? "WON" : "LOST";
    case "DC_12_GG":
      return hg !== ag && hg > 0 && ag > 0 ? "WON" : "LOST";
    case "DC_12_NG":
      return hg !== ag && (hg === 0 || ag === 0) ? "WON" : "LOST";
    case "EH_H_M1":
    case "AH_H_M15":
      return hg - 1 > ag ? "WON" : "LOST";
    case "EH_D_M1":
      return hg - 1 === ag ? "WON" : "LOST";
    case "EH_A_P1":
    case "AH_A_P05":
      return ag >= hg ? "WON" : "LOST";
    case "EH_H_P1":
      return hg + 1 > ag ? "WON" : "LOST";
    case "EH_D_P1":
      return hg + 1 === ag ? "WON" : "LOST";
    case "EH_A_M1":
    case "AH_A_M15":
      return ag - 1 > hg ? "WON" : "LOST";
    case "AH_A_P15":
      return ag - hg >= -1 ? "WON" : "LOST";
    case "AH_H_P15":
      return hg - ag >= -1 ? "WON" : "LOST";
    case "GOALS_ODD":
      return total % 2 === 1 ? "WON" : "LOST";
    case "GOALS_EVEN":
      return total % 2 === 0 ? "WON" : "LOST";
    case "CS_HOME_YES":
      return ag === 0 ? "WON" : "LOST";
    case "CS_HOME_NO":
      return ag > 0 ? "WON" : "LOST";
    case "CS_AWAY_YES":
      return hg === 0 ? "WON" : "LOST";
    case "CS_AWAY_NO":
      return hg > 0 ? "WON" : "LOST";
    case "FG_NONE":
      return total === 0 ? "WON" : "LOST";
    default:
      return "PENDING";
  }
}
function generateBestLockSlip(matches, options) {
  const { tier, legCount, allowedMarkets, scope, league } = options;
  let pool = matches;
  if (league && league !== "ALL") {
    pool = pool.filter((m) => m.league === league);
  }
  const upcomingPool = pool.filter((m) => m.status === "UPCOMING");
  if (scope === "UPCOMING") {
    pool = upcomingPool;
  } else if (scope === "AUTO") {
    pool = upcomingPool.length >= legCount ? upcomingPool : pool;
  }
  const minProb = tier === "ULTRA_SAFE" ? 88 : tier === "BANKER" ? 76 : 64;
  const marketsToScan = allowedMarkets.length > 0 ? allowedMarkets : ["OVER_15", "UNDER_35", "DC_1X", "DC_X2"];
  const candidatesPerMatch = [];
  for (const m of pool.slice(0, 400)) {
    const mkts = computeMatchMarkets(m);
    let bestForMatch = null;
    for (const market of marketsToScan) {
      let prob = 0;
      let reason = "";
      switch (market) {
        case "OVER_05":
          prob = mkts.over05;
          reason = `Total xG projection (${mkts.totalLambda.toFixed(2)}) \u2192 ${prob}% probability of at least 1 match goal.`;
          break;
        case "UNDER_05":
          prob = mkts.under05;
          reason = `Low-scoring standoff (${mkts.totalLambda.toFixed(2)} xG) \u2192 ${prob}% chance of 0-0.`;
          break;
        case "OVER_15":
          prob = mkts.over15;
          reason = `High attacking xG (${mkts.totalLambda.toFixed(2)}) \u2192 ${prob}% probability of 2+ total goals.`;
          break;
        case "UNDER_15":
          prob = mkts.under15;
          reason = `Tight defensive matchup (${mkts.totalLambda.toFixed(2)} xG) \u2192 ${prob}% chance of \u22641 goal.`;
          break;
        case "OVER_25":
          prob = mkts.over25;
          reason = `Explosive expected goals (${mkts.totalLambda.toFixed(2)} xG) \u2192 ${prob}% chance of 3+ goals.`;
          break;
        case "UNDER_25":
          prob = mkts.under25;
          reason = `Low-scoring projection (${mkts.totalLambda.toFixed(2)} xG) \u2192 ${prob}% chance of under 3 goals.`;
          break;
        case "OVER_35":
          prob = mkts.over35;
          reason = `Ultra-high xG (${mkts.totalLambda.toFixed(2)}) \u2192 ${prob}% chance of 4+ goals.`;
          break;
        case "UNDER_35":
          prob = mkts.under35;
          reason = `Controlled tempo (${mkts.totalLambda.toFixed(2)} xG) \u2192 ${prob}% safe ceiling below 4 goals.`;
          break;
        case "DC_1X":
          prob = mkts.dc1X;
          reason = `${m.homeTeam} unbeaten probability ${prob}% (Home ${mkts.homeWin}% + Draw ${mkts.draw}%).`;
          break;
        case "DC_X2":
          prob = mkts.dcX2;
          reason = `${m.awayTeam} unbeaten probability ${prob}% (Away ${mkts.awayWin}% + Draw ${mkts.draw}%).`;
          break;
        case "DC_12":
          prob = mkts.dc12;
          reason = `Low draw risk (${mkts.draw}%) \u2192 ${prob}% decisive outcome probability.`;
          break;
        case "HOME_WIN":
          prob = mkts.homeWin;
          reason = `Strong home projection (${m.homeGoalsPred} vs ${m.awayGoalsPred} xG) \u2192 ${prob}% win rate.`;
          break;
        case "DRAW":
          prob = mkts.draw;
          reason = `Balanced parity (${m.homeGoalsPred} vs ${m.awayGoalsPred} xG) \u2192 ${prob}% draw chance.`;
          break;
        case "AWAY_WIN":
          prob = mkts.awayWin;
          reason = `Strong away superiority (${m.awayGoalsPred} vs ${m.homeGoalsPred} xG) \u2192 ${prob}% win rate.`;
          break;
        case "BTTS":
          prob = mkts.btts;
          reason = `Both sides project \u22651 threat (${m.homeGoalsPred} & ${m.awayGoalsPred} xG) \u2192 ${prob}% BTTS.`;
          break;
      }
      const odds = mkts.odds[market] ?? 1.5;
      const ev = prob / 100 * odds - 1;
      const upcomingBonus = m.status === "UPCOMING" ? 4 : 0;
      const thresholdBonus = prob >= minProb ? 10 : 0;
      const score = prob + upcomingBonus + thresholdBonus + Math.max(-2, ev * 10);
      if (!bestForMatch || score > bestForMatch.score) {
        bestForMatch = {
          leg: buildLegFromMatch(m, market, reason),
          score
        };
      }
    }
    if (bestForMatch) {
      candidatesPerMatch.push(bestForMatch);
    }
  }
  candidatesPerMatch.sort((a, b) => b.score - a.score);
  const safeCount = Math.max(1, Math.min(30, Math.round(legCount || 1)));
  const qualifying = candidatesPerMatch.filter((c) => c.leg.modelProb >= minProb);
  const finalPool = qualifying.length >= safeCount ? qualifying : candidatesPerMatch;
  const slipLegs = finalPool.slice(0, safeCount).map((c) => c.leg);
  const topCandidates = finalPool.slice(0, Math.max(24, safeCount)).map((c) => c.leg);
  return { slipLegs, topCandidates };
}
function runBacktest(matches, params) {
  let bankroll = params.initialBankroll;
  let totalStaked = 0;
  let totalReturned = 0;
  let wonBets = 0;
  let lostBets = 0;
  let maxBalance = bankroll;
  let maxDrawdown = 0;
  const equityCurve = [
    { matchIndex: 0, date: matches[0]?.date || "Start", balance: bankroll }
  ];
  const allFinishedChronological = matches.filter((m) => m.status === "FINISHED" && m.realHomeGoals !== null && m.realAwayGoals !== null).sort((a, b) => a.date.localeCompare(b.date));
  const splitPct = Math.max(0, Math.min(90, params.trainSplitPct ?? 70));
  const splitIdx = splitPct > 0 && allFinishedChronological.length >= 20 ? Math.floor(allFinishedChronological.length * splitPct / 100) : 0;
  const evalFinished = allFinishedChronological.slice(splitIdx);
  const splitDate = evalFinished[0]?.date || allFinishedChronological[0]?.date || "";
  let brierSum = 0;
  let logLossSum = 0;
  let correct1X2 = 0;
  const calPoints = [];
  evalFinished.forEach((m, idx) => {
    const rh = m.realHomeGoals;
    const ra = m.realAwayGoals;
    const actualOutcome = rh > ra ? 1 : rh === ra ? 2 : 3;
    const actualOver25 = rh + ra > 2.5;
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
    if (params.strategy === "VALUE_BET") {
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
    } else if (params.strategy === "HOME_FAVORITES") {
      if (m.probabilities.homeWin >= 50 && m.odds.home >= 1.4) {
        shouldBet = true;
        betOutcome = 1;
        oddsUsed = m.odds.home;
        won = actualOutcome === 1;
      }
    } else if (params.strategy === "HIGH_CONFIDENCE_DRAW") {
      if (m.probabilities.draw >= 30) {
        shouldBet = true;
        betOutcome = 2;
        oddsUsed = m.odds.draw;
        won = actualOutcome === 2;
      }
    } else if (params.strategy === "OVER_25") {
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
      const dd = (maxBalance - bankroll) / maxBalance * 100;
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
  const roi = totalStaked > 0 ? netProfit / totalStaked * 100 : 0;
  const winRate = totalBets > 0 ? wonBets / totalBets * 100 : 0;
  const reliabilityBins = [0, 0.2, 0.4, 0.6, 0.8].map((low) => {
    const high = low + 0.2;
    const pts = calPoints.filter((pt) => pt.prob >= low && pt.prob < (high >= 0.99 ? 1.01 : high));
    const avgPredictedPct = pts.length > 0 ? Math.round(pts.reduce((a, b) => a + b.prob, 0) / pts.length * 1e3) / 10 : Math.round((low + 0.1) * 1e3) / 10;
    const actualHitPct = pts.length > 0 ? Math.round(pts.reduce((a, b) => a + b.hit, 0) / pts.length * 1e3) / 10 : avgPredictedPct;
    return {
      bucket: `${Math.round(low * 100)}-${Math.round(high * 100)}%`,
      avgPredictedPct,
      actualHitPct,
      count: pts.length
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
    brierScore: evalFinished.length > 0 ? Math.round(brierSum / evalCount * 1e4) / 1e4 : void 0,
    logLoss: evalFinished.length > 0 ? Math.round(logLossSum / evalCount * 1e4) / 1e4 : void 0,
    accuracy1X2Pct: evalFinished.length > 0 ? Math.round(correct1X2 / evalCount * 1e3) / 10 : void 0,
    splitDate,
    trainMatchesCount: splitIdx,
    validationMatchesCount: evalFinished.length,
    reliabilityBins
  };
}

// src/utils/threePillarEngine.ts
var DEFAULT_DIXON_COLES_RHO = -0.075;
function createDefaultContextOverride(match) {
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
    stakes: match.pillarContext?.stakes ?? "STANDARD",
    openingOddsHome: null,
    openingOddsDraw: null,
    openingOddsAway: null,
    analystNote: ""
  };
}
function deriveProxyXG(goals, explicitXg, shots, shotsOnTarget, baseline = 1.28) {
  if (typeof explicitXg === "number" && Number.isFinite(explicitXg) && explicitXg >= 0) {
    return Math.round(explicitXg * 1e3) / 1e3;
  }
  if (typeof shots === "number" || typeof shotsOnTarget === "number") {
    const s = shots ?? 0;
    const sot = shotsOnTarget ?? 0;
    const offTarget = Math.max(0, s - sot);
    let proxy = sot * 0.27 + offTarget * 0.045;
    if (goals !== null) {
      proxy = 0.72 * proxy + 0.28 * goals;
    }
    return Math.round(Math.max(0.15, Math.min(4.5, proxy)) * 1e3) / 1e3;
  }
  if (goals !== null) {
    return Math.round(Math.max(0.25, Math.min(3.8, 0.58 * goals + 0.42 * baseline)) * 1e3) / 1e3;
  }
  return baseline;
}
function computeDaysBetween(prevIso, currentIso, defaultDays = 7) {
  if (!prevIso) return defaultDays;
  const p = Date.parse(prevIso.slice(0, 10) + "T00:00:00Z");
  const c = Date.parse(currentIso.slice(0, 10) + "T00:00:00Z");
  if (!Number.isFinite(p) || !Number.isFinite(c)) return defaultDays;
  const diffDays = Math.round((c - p) / (1e3 * 60 * 60 * 24));
  if (diffDays <= 0) return defaultDays;
  return Math.min(30, diffDays);
}
function dixonColesTau(h, a, lamH, lamA, rho = DEFAULT_DIXON_COLES_RHO) {
  if (h === 0 && a === 0) return Math.max(0.05, 1 - lamH * lamA * rho);
  if (h === 0 && a === 1) return Math.max(0.05, 1 + lamH * rho);
  if (h === 1 && a === 0) return Math.max(0.05, 1 + lamA * rho);
  if (h === 1 && a === 1) return Math.max(0.05, 1 - rho);
  return 1;
}
function computeDixonColesMatrix(lambdaHome, lambdaAway, rho = DEFAULT_DIXON_COLES_RHO) {
  const lamH = Math.max(0.18, Math.min(4.6, lambdaHome));
  const lamA = Math.max(0.15, Math.min(4.2, lambdaAway));
  const cells = [];
  let totalMass = 0;
  for (let h = 0; h <= 7; h++) {
    const ph = poissonProb(h, lamH);
    for (let a = 0; a <= 7; a++) {
      const pa = poissonProb(a, lamA);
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
  const topScores = [...cells].sort((a, b) => b.prob - a.prob).slice(0, 5).map((c) => ({ score: `${c.home}-${c.away}`, prob: Math.round(c.prob * 1e3) / 10 }));
  const round12 = (v) => Math.round(v * 1e3) / 10;
  const homeWinProb = round12(homeWin);
  const drawProb = round12(draw);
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
    over15: round12(over15),
    over25: round12(over25),
    over35: round12(over35),
    under25: Math.round((100 - round12(over25)) * 10) / 10,
    bttsYes: round12(btts),
    fairOdds: {
      home: Math.round(100 / Math.max(1, homeWinProb) * 100) / 100,
      draw: Math.round(100 / Math.max(1, drawProb) * 100) / 100,
      away: Math.round(100 / Math.max(1, awayWinProb) * 100) / 100
    },
    topScores
  };
}
function meanTail(arr, n, fallback) {
  if (arr.length === 0) return fallback;
  const slice = arr.slice(-n);
  return Math.round(slice.reduce((a, b) => a + b, 0) / slice.length * 100) / 100;
}
function computePillarAForMatch(match, allMatches, teams) {
  const priorFinished = allMatches.filter(
    (m) => m.id !== match.id && m.status === "FINISHED" && m.realHomeGoals !== null && m.realAwayGoals !== null && m.date < match.date && (m.homeTeam === match.homeTeam || m.awayTeam === match.homeTeam || m.homeTeam === match.awayTeam || m.awayTeam === match.awayTeam)
  ).sort((a, b) => a.date.localeCompare(b.date));
  const homeHist = {
    elo: 1500,
    homeAttack: match.pillarContext?.homeAttack ?? 1,
    homeDefense: match.pillarContext?.homeDefense ?? 1,
    awayAttack: 1,
    awayDefense: 1,
    xgFor: [],
    xgAgainst: [],
    goalsFor: [],
    goalsAgainst: [],
    lastMatchDate: null
  };
  const awayHist = {
    elo: 1500,
    homeAttack: 1,
    homeDefense: 1,
    awayAttack: match.pillarContext?.awayAttack ?? 1,
    awayDefense: match.pillarContext?.awayDefense ?? 1,
    xgFor: [],
    xgAgainst: [],
    goalsFor: [],
    goalsAgainst: [],
    lastMatchDate: null
  };
  for (const m of priorFinished) {
    const hg = m.realHomeGoals;
    const ag = m.realAwayGoals;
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
  const teamH = teams.find((t) => t.name === match.homeTeam);
  const teamA = teams.find((t) => t.name === match.awayTeam);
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
  return {
    pillarA: {
      homeElo,
      awayElo,
      homeAttack: Math.round(homeHist.homeAttack * 100) / 100,
      homeDefense: Math.round(homeHist.homeDefense * 100) / 100,
      awayAttack: Math.round(awayHist.awayAttack * 100) / 100,
      awayDefense: Math.round(awayHist.awayDefense * 100) / 100,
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
      matchesSampled: priorFinished.length
    },
    derivedHomeRestDays: match.pillarContext?.homeRestDays ?? computeDaysBetween(homeHist.lastMatchDate, match.date, 7),
    derivedAwayRestDays: match.pillarContext?.awayRestDays ?? computeDaysBetween(awayHist.lastMatchDate, match.date, 7)
  };
}
function analyzeMatchThreePillars(match, allMatches, teams, override) {
  const ctx = override ?? createDefaultContextOverride(match);
  const { pillarA, derivedHomeRestDays, derivedAwayRestDays } = computePillarAForMatch(
    match,
    allMatches,
    teams
  );
  const structuralH = 1.36 * pillarA.homeAttack * pillarA.awayDefense + (pillarA.homeElo - pillarA.awayElo) / 560 + (pillarA.homeRollingXG5 - 1.3) * 0.22;
  const structuralA = 1.14 * pillarA.awayAttack * pillarA.homeDefense - (pillarA.homeElo - pillarA.awayElo) / 640 + (pillarA.awayRollingXG5 - 1.15) * 0.22;
  let lamH = Math.max(0.25, 0.52 * match.homeGoalsPred + 0.48 * structuralH);
  let lamA = Math.max(0.2, 0.52 * match.awayGoalsPred + 0.48 * structuralA);
  const hRest = ctx.homeRestDays ?? derivedHomeRestDays;
  const aRest = ctx.awayRestDays ?? derivedAwayRestDays;
  const keyFactors = [];
  if (pillarA.homeGoalsDelta5 >= 0.35) {
    keyFactors.push(`${match.homeTeam} overperforming xG (+${pillarA.homeGoalsDelta5}/gm)`);
  } else if (pillarA.homeGoalsDelta5 <= -0.35) {
    keyFactors.push(`${match.homeTeam} due positive xG bounce (${pillarA.homeGoalsDelta5}/gm)`);
  }
  if (pillarA.awayGoalsDelta5 >= 0.35) {
    keyFactors.push(`${match.awayTeam} clinical vs xG (+${pillarA.awayGoalsDelta5}/gm)`);
  }
  let hMult = 1;
  let aMult = 1;
  if (hRest <= 3) {
    hMult *= 0.93;
    keyFactors.push(`Home short turnaround (${hRest}d rest)`);
  } else if (hRest >= 7 && aRest <= 3) {
    hMult *= 1.04;
    keyFactors.push(`Home rest edge (${hRest}d vs ${aRest}d)`);
  }
  if (aRest <= 3) {
    aMult *= 0.92;
    keyFactors.push(`Away congestion (${aRest}d rest)`);
  }
  if (ctx.homeTravelFatigue > 0.15) {
    hMult *= 1 - 0.06 * ctx.homeTravelFatigue;
    keyFactors.push("Home travel fatigue applied");
  }
  if (ctx.awayTravelFatigue > 0.15) {
    aMult *= 1 - 0.07 * ctx.awayTravelFatigue;
    keyFactors.push("Away travel workload penalty");
  }
  if (ctx.homeMissingStriker) {
    hMult *= 0.87;
    keyFactors.push("Home starting striker out (-13% xG)");
  }
  if (ctx.homeMissingMidfield) {
    hMult *= 0.95;
    aMult *= 1.04;
    keyFactors.push("Home defensive midfield anchor out");
  }
  if (ctx.homeMissingDefense) {
    aMult *= 1.1;
    keyFactors.push("Home backline starter out (+10% opp xG)");
  }
  if (ctx.homeMissingGk) {
    aMult *= 1.11;
    keyFactors.push("Home starting goalkeeper out");
  }
  if (ctx.awayMissingStriker) {
    aMult *= 0.87;
    keyFactors.push("Away starting striker out (-13% xG)");
  }
  if (ctx.awayMissingMidfield) {
    aMult *= 0.95;
    hMult *= 1.04;
    keyFactors.push("Away midfield controller out");
  }
  if (ctx.awayMissingDefense) {
    hMult *= 1.1;
    keyFactors.push("Away backline starter out (+10% opp xG)");
  }
  if (ctx.awayMissingGk) {
    hMult *= 1.11;
    keyFactors.push("Away starting goalkeeper out");
  }
  if (ctx.stakes === "TITLE_RACE") {
    hMult *= 1.04;
    aMult *= 1.03;
    keyFactors.push("Title-race high-tempo motivation");
  } else if (ctx.stakes === "UCL_SPOT") {
    hMult *= 1.03;
    aMult *= 1.02;
    keyFactors.push("European qualification stakes");
  } else if (ctx.stakes === "RELEGATION") {
    hMult *= 0.94;
    aMult *= 0.94;
    keyFactors.push("Relegation scrap (cautious defensive setup)");
  } else if (ctx.stakes === "DERBY") {
    hMult *= 1.03;
    aMult *= 1.03;
    keyFactors.push("High-intensity derby profile");
  } else if (ctx.stakes === "DEAD_RUBBER") {
    hMult *= 0.92;
    aMult *= 0.96;
    keyFactors.push("Dead-rubber squad rotation risk");
  }
  lamH *= hMult;
  lamA *= aMult;
  const dc = computeDixonColesMatrix(lamH, lamA, DEFAULT_DIXON_COLES_RHO);
  const safeOddsH = Math.max(1.04, match.odds.home || 2.1);
  const safeOddsD = Math.max(1.04, match.odds.draw || 3.4);
  const safeOddsA = Math.max(1.04, match.odds.away || 3.5);
  const impliedHome = Math.round(100 / safeOddsH * 10) / 10;
  const impliedDraw = Math.round(100 / safeOddsD * 10) / 10;
  const impliedAway = Math.round(100 / safeOddsA * 10) / 10;
  const valueEdgeHome = Math.round((dc.homeWinProb - impliedHome) * 10) / 10;
  const valueEdgeDraw = Math.round((dc.drawProb - impliedDraw) * 10) / 10;
  const valueEdgeAway = Math.round((dc.awayWinProb - impliedAway) * 10) / 10;
  const edges = [
    { mkt: "HOME_WIN", edge: valueEdgeHome },
    { mkt: "DRAW", edge: valueEdgeDraw },
    { mkt: "AWAY_WIN", edge: valueEdgeAway }
  ];
  edges.sort((a, b) => b.edge - a.edge);
  const bestValueMarket = edges[0].mkt;
  const bestValueEdgePct = edges[0].edge;
  const lineMovementHomePct = ctx.openingOddsHome && ctx.openingOddsHome > 1.02 ? Math.round((100 / safeOddsH - 100 / ctx.openingOddsHome) * 10) / 10 : null;
  if (lineMovementHomePct !== null && Math.abs(lineMovementHomePct) >= 2) {
    keyFactors.push(
      lineMovementHomePct > 0 ? `Sharp money steaming Home (+${lineMovementHomePct}% implied move)` : `Market drifting away from Home (${lineMovementHomePct}%)`
    );
  }
  const maxProb = Math.max(dc.homeWinProb, dc.drawProb, dc.awayWinProb);
  const confidenceTier = maxProb >= 62 && bestValueEdgePct >= 4 ? "HIGH_CONVICTION" : bestValueEdgePct >= 3 || maxProb >= 55 ? "SOLID_EDGE" : bestValueEdgePct <= -3 ? "HIGH_VARIANCE" : "BALANCED";
  const pillarB = {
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
    lineMovementHomePct
  };
  return {
    matchId: match.id,
    engineSource: "ts-parity-dixon-coles",
    rho: DEFAULT_DIXON_COLES_RHO,
    confidenceTier,
    pillarA,
    pillarB,
    pillarC: dc
  };
}
function runTimeSplitCalibration(matches, trainSplitPct = 70) {
  const finished = matches.filter(
    (m) => m.status === "FINISHED" && m.realHomeGoals !== null && m.realAwayGoals !== null
  ).sort((a, b) => a.date.localeCompare(b.date));
  if (finished.length === 0) {
    return {
      brierScore: 0.2,
      logLoss: 1,
      poissonDeviance: 2.5,
      huberLoss: 0.8,
      rps: 0.2,
      crps: 0.3,
      ece: 0.05,
      avgClv: 0,
      accuracy1X2Pct: 0,
      splitDate: "",
      trainMatchesCount: 0,
      validationMatchesCount: 0,
      reliabilityBins: []
    };
  }
  const clampedPct = Math.max(30, Math.min(90, trainSplitPct));
  const splitIdx = finished.length >= 10 ? Math.max(1, Math.min(finished.length - 1, Math.floor(finished.length * clampedPct / 100))) : 0;
  const teamSplitStates = /* @__PURE__ */ new Map();
  const getTeamState = (name) => {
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
  const calibrationPoints = [];
  finished.forEach((m, idx) => {
    const hs = getTeamState(m.homeTeam);
    const as = getTeamState(m.awayTeam);
    const hg = m.realHomeGoals;
    const ag = m.realAwayGoals;
    const hRest = computeDaysBetween(hs.lastDate, m.date, 7);
    const aRest = computeDaysBetween(as.lastDate, m.date, 7);
    const restMultH = hRest <= 3 ? 0.94 : 1;
    const restMultA = aRest <= 3 ? 0.93 : 1;
    const lamH = (0.65 * m.homeGoalsPred + 0.35 * (1.36 * hs.homeAttack * as.awayDefense)) * restMultH;
    const lamA = (0.65 * m.awayGoalsPred + 0.35 * (1.14 * as.awayAttack * hs.homeDefense)) * restMultA;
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
  const bins = [0, 0.2, 0.4, 0.6, 0.8].map((low) => {
    const high = low + 0.2;
    const matched = calibrationPoints.filter(
      (pt) => pt.prob >= low && pt.prob < (high >= 0.99 ? 1.01 : high)
    );
    const avgPred = matched.length > 0 ? matched.reduce((a, b) => a + b.prob, 0) / matched.length * 100 : (low + 0.1) * 100;
    const hitRate = matched.length > 0 ? matched.reduce((a, b) => a + b.hit, 0) / matched.length * 100 : avgPred;
    return {
      bucket: `${Math.round(low * 100)}-${Math.round(high * 100)}%`,
      avgPredictedPct: Math.round(avgPred * 10) / 10,
      actualHitPct: Math.round(hitRate * 10) / 10,
      count: matched.length
    };
  });
  let eceSum = 0;
  let totalBinCount = 0;
  for (const b of bins) {
    if (b.count > 0) {
      eceSum += b.count / Math.max(1, calibrationPoints.length) * Math.abs(b.actualHitPct - b.avgPredictedPct);
      totalBinCount += b.count;
    }
  }
  const ece = totalBinCount > 0 ? Math.round(eceSum / 100 * 1e4) / 1e4 : 0.05;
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
      if (m.odds && m.odds.home > 1) {
        const implied = 1 / m.odds.home;
        const clvItem = pH / Math.max(0.01, implied) - 1;
        clvSum += clvItem;
        clvCount++;
      }
    }
  });
  const denom = Math.max(1, valCount);
  return {
    brierScore: Math.round(brierSum / denom * 1e4) / 1e4,
    logLoss: Math.round(logLossSum / denom * 1e4) / 1e4,
    poissonDeviance: Math.round(poissonDevSum / denom * 1e4) / 1e4,
    huberLoss: Math.round(huberSum / denom * 1e4) / 1e4,
    rps: Math.round(rpsSum / denom * 1e4) / 1e4,
    crps: Math.round(crpsSum / denom * 1e4) / 1e4,
    ece: Math.round(ece * 1e4) / 1e4,
    avgClv: clvCount > 0 ? Math.round(clvSum / clvCount * 1e3) / 1e3 : 0.02,
    accuracy1X2Pct: Math.round(correct1X2 / denom * 1e3) / 10,
    splitDate: finished[splitIdx]?.date || finished[finished.length - 1].date,
    trainMatchesCount: splitIdx,
    validationMatchesCount: valCount,
    reliabilityBins: bins
  };
}
function poissonDevianceLoss(actual, predictedLambda) {
  const lam = Math.max(1e-6, predictedLambda);
  const act = Math.max(0, actual);
  if (act === 0) return 2 * lam;
  return 2 * (act * Math.log(act / lam) - (act - lam));
}
function huberLoss(actual, predicted, delta = 1.5) {
  const diff = actual - predicted;
  const absDiff = Math.abs(diff);
  if (absDiff <= delta) return 0.5 * diff * diff;
  return delta * (absDiff - 0.5 * delta);
}
function calculateRPS(pH, pD, pA, actualHomeWin, actualDraw, actualAwayWin) {
  const sum = Math.max(1e-6, pH + pD + pA);
  const p1 = pH / sum;
  const p2 = pD / sum;
  const P1 = p1;
  const P2 = p1 + p2;
  const Y1 = actualHomeWin ? 1 : 0;
  const Y2 = actualHomeWin || actualDraw ? 1 : 0;
  return 0.5 * ((P1 - Y1) ** 2 + (P2 - Y2) ** 2);
}
function calculateCRPS(lamH, lamA, realH, realA) {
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

// src/services/geminiClient.ts
import { GoogleGenAI } from "@google/genai";
var roundRobinIndex = 0;
var invalidKeys = /* @__PURE__ */ new Set();
function getAvailableKeys() {
  const candidates = [
    process.env.GEMINI_API_KEY?.trim(),
    process.env.GEMINI_API_KEY_2?.trim()
  ].filter((k) => Boolean(k));
  return Array.from(new Set(candidates));
}
function getErrorStatus(err) {
  if (!err || typeof err !== "object") return void 0;
  const e = err;
  if (typeof e.status === "number") return e.status;
  if (typeof e.statusCode === "number") return e.statusCode;
  if (typeof e.code === "number") return e.code;
  return void 0;
}
function getErrorMessage(err) {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    return String(err.message);
  }
  return String(err);
}
function isInvalidApiKeyError(err) {
  const status = getErrorStatus(err);
  const msg = getErrorMessage(err).toUpperCase();
  if (msg.includes("API_KEY_INVALID") || msg.includes("API KEY NOT VALID") || msg.includes("API KEY EXPIRED") || msg.includes("PERMISSION_DENIED") || msg.includes("INVALID_ARGUMENT") && msg.includes("API KEY")) {
    return true;
  }
  return status === 401 || status === 403;
}
function isRetryableWithAlternateKey(err) {
  if (isInvalidApiKeyError(err)) return true;
  const status = getErrorStatus(err);
  if (status === 400 || status === 429 || typeof status === "number" && status >= 500) {
    return true;
  }
  const msg = getErrorMessage(err).toUpperCase();
  return msg.includes("RESOURCE_EXHAUSTED") || msg.includes("QUOTA") || msg.includes("RATE");
}
async function runWithGeminiFallback(operation) {
  const allKeys = getAvailableKeys();
  if (allKeys.length === 0) {
    const err = new Error(
      "GEMINI_API_KEY or GEMINI_API_KEY_2 is not configured on the server. Add a valid key in Settings > Secrets."
    );
    err.statusCode = 503;
    throw err;
  }
  const healthyKeys = allKeys.filter((k) => !invalidKeys.has(k));
  const candidatePool = healthyKeys.length > 0 ? healthyKeys : allKeys;
  const startIdx = roundRobinIndex % candidatePool.length;
  roundRobinIndex++;
  const orderedKeys = [
    ...candidatePool.slice(startIdx),
    ...candidatePool.slice(0, startIdx),
    ...allKeys.filter((k) => !candidatePool.includes(k))
  ];
  let lastError;
  let allInvalidKeyErrors = true;
  for (let i = 0; i < orderedKeys.length; i++) {
    const apiKey = orderedKeys[i];
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
    try {
      const result = await operation(ai);
      invalidKeys.delete(apiKey);
      return result;
    } catch (err) {
      lastError = err;
      if (isInvalidApiKeyError(err)) {
        invalidKeys.add(apiKey);
      } else {
        allInvalidKeyErrors = false;
      }
      const hasNextKey = i < orderedKeys.length - 1;
      if (hasNextKey && isRetryableWithAlternateKey(err)) {
        continue;
      }
      break;
    }
  }
  if (allInvalidKeyErrors || isInvalidApiKeyError(lastError)) {
    const err = new Error(
      "Configured Gemini API key is invalid or unauthorized. Please check GEMINI_API_KEY / GEMINI_API_KEY_2 in Settings > Secrets."
    );
    err.statusCode = 503;
    throw err;
  }
  throw lastError;
}

// src/services/betSlipAnalyzerService.ts
import { Type } from "@google/genai";
function clampProb(val, fallback = 52) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return Math.round(Math.max(5, Math.min(95, val)) * 10) / 10;
  }
  return fallback;
}
function normalizeProbToPct(val, fallbackPct) {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    const pct = val <= 1 ? val * 100 : val;
    return clampProb(pct, fallbackPct);
  }
  if (typeof val === "string") {
    const parsed = parseFloat(val.replace(/[^\d.]/g, ""));
    if (Number.isFinite(parsed) && parsed > 0) {
      const pct = parsed <= 1 ? parsed * 100 : parsed;
      return clampProb(pct, fallbackPct);
    }
  }
  return fallbackPct;
}
function parseJsonFromResponseText(rawText, fallback) {
  const trimmed = rawText.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed);
  } catch {
    const cleaned = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      const firstObj = cleaned.indexOf("{");
      const lastObj = cleaned.lastIndexOf("}");
      const firstArr = cleaned.indexOf("[");
      const lastArr = cleaned.lastIndexOf("]");
      if (firstArr !== -1 && (firstObj === -1 || firstArr < firstObj) && lastArr > firstArr) {
        try {
          return JSON.parse(cleaned.slice(firstArr, lastArr + 1));
        } catch {
        }
      }
      if (firstObj !== -1 && lastObj > firstObj) {
        try {
          return JSON.parse(cleaned.slice(firstObj, lastObj + 1));
        } catch {
          return fallback;
        }
      }
      return fallback;
    }
  }
}
function extractGroundingSources(response) {
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks) || chunks.length === 0) return [];
  const seen = /* @__PURE__ */ new Set();
  const sources = [];
  for (const chunk of chunks) {
    const web = chunk && typeof chunk === "object" ? chunk.web : void 0;
    const uri = typeof web?.uri === "string" ? web.uri.trim() : "";
    if (!uri || !uri.startsWith("https://") && !uri.startsWith("http://")) continue;
    if (seen.has(uri)) continue;
    seen.add(uri);
    const title = typeof web?.title === "string" && web.title.trim() ? web.title.trim() : new URL(uri).hostname.replace(/^www\./, "");
    sources.push({ title, uri });
    if (sources.length >= 10) break;
  }
  return sources;
}
function cleanTextOrNoInfo(val, fallback = "No live info found") {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  return trimmed;
}
function isNoInfoText(text) {
  const lower = text.trim().toLowerCase();
  return !lower || lower === "no live info found" || lower === "no live info found." || lower === "none" || lower === "n/a" || lower.startsWith("no live info found");
}
async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}
async function evaluateSingleMissingLegWithSearch(inputLeg, todayStr) {
  const fixtureLabel = inputLeg.away_team ? `${inputLeg.home_team} vs ${inputLeg.away_team}` : inputLeg.home_team;
  const prompt = `Today's date: ${todayStr}
You are collaborating with a quantitative ML football predictor to analyze an off-archive bet slip leg NOT covered in the ML database.

LEG TO ANALYZE:
${JSON.stringify(inputLeg, null, 2)}

Use Google Search to verify live context for "${fixtureLabel}" around ${todayStr} across ALL FOUR areas:
1. Team News: confirmed or projected lineups, injuries, suspensions, managerial rotation.
2. Player News: key player injuries, suspensions, and recent form/performance.
3. Match Conditions: weather forecasts, pitch conditions, travel/scheduling impact.
4. Head-to-Head Analysis: recent H2H statistics, recent match results, and motivation.

STRICT GROUNDING RULES:
- NEVER invent lineups, injuries, suspensions, weather, or stats.
- If Google Search returns no verified info for any category, set that field strictly to "No live info found" \u2014 do NOT guess.
- Adjust your probability and verdict based on verified search findings + realistic strength + implied odds.

Return ONLY raw valid JSON (no markdown fences, no commentary) matching this exact structure:
{
  "legIndex": ${inputLeg.legIndex},
  "home_team": ${JSON.stringify(inputLeg.home_team)},
  "away_team": ${JSON.stringify(inputLeg.away_team)},
  "estimated_win_prob": 62.5,
  "is_high_chance": false,
  "verdict": "PASS | RISKY | CONTRADICTS",
  "grounding_verdict": "value | risky | avoid",
  "confidence": "low | medium | high",
  "grounding_summary": "1-2 sentences summarizing verified live search findings, or 'No live info found'",
  "team_news": "Verified team news/injuries/lineups or 'No live info found'",
  "player_news": "Verified player news/injuries/form or 'No live info found'",
  "match_conditions": "Verified weather/conditions or 'No live info found'",
  "h2h_analysis": "Verified recent H2H stats/results or 'No live info found'",
  "risk_factors": ["concise verified risk factor"],
  "reasoning": "1-2 concise sentences explaining verdict referencing strength + live search context.",
  "model_top_pick": {
    "market": "1X2",
    "selection": "Most likely outcome",
    "estimated_prob": 58.0
  },
  "better_alternative": null
}
Note: If verdict is "RISKY" or "CONTRADICTS", set "better_alternative" to:
{"action": "SWAP" | "REMOVE", "market": "...", "selection": "...", "estimated_prob": 72.0, "estimated_odds": 1.35, "rationale": "..."}`;
  const response = await runWithGeminiFallback(
    (ai) => ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        systemInstruction: "You are a Bet Slip Analyser with Google Search Grounding. Always verify live team news, player news, weather, and H2H via Google Search. Never invent lineups, injuries, suspensions, or weather. Output ONLY valid JSON.",
        tools: [{ googleSearch: {} }]
      }
    })
  );
  const raw = parseJsonFromResponseText(response.text ?? "{}", {});
  const sources = extractGroundingSources(response);
  const impliedFallback = inputLeg.odds && inputLeg.odds > 1.01 ? Math.round(Math.min(88, Math.max(15, 0.94 / inputLeg.odds * 100)) * 10) / 10 : 52;
  const estProb = normalizeProbToPct(raw.estimated_win_prob, impliedFallback);
  const verdictRaw = typeof raw.verdict === "string" ? raw.verdict.toUpperCase().trim() : "";
  const verdict = verdictRaw === "PASS" || verdictRaw === "RISKY" || verdictRaw === "CONTRADICTS" ? verdictRaw : estProb >= 64 ? "PASS" : "RISKY";
  const isHighChance = typeof raw.is_high_chance === "boolean" ? raw.is_high_chance : verdict === "PASS";
  const gVerdictRaw = typeof raw.grounding_verdict === "string" ? raw.grounding_verdict.toLowerCase().trim() : "";
  const grounding_verdict = gVerdictRaw === "value" || gVerdictRaw === "risky" || gVerdictRaw === "avoid" ? gVerdictRaw : verdict === "PASS" ? "value" : verdict === "CONTRADICTS" ? "avoid" : "risky";
  const confRaw = typeof raw.confidence === "string" ? raw.confidence.toLowerCase().trim() : "";
  const confidence = confRaw === "low" || confRaw === "medium" || confRaw === "high" ? confRaw : sources.length > 0 ? "medium" : "low";
  const team_news = cleanTextOrNoInfo(raw.team_news);
  const player_news = cleanTextOrNoInfo(raw.player_news);
  const match_conditions = cleanTextOrNoInfo(raw.match_conditions);
  const h2h_analysis = cleanTextOrNoInfo(raw.h2h_analysis);
  const grounding_summary = cleanTextOrNoInfo(raw.grounding_summary);
  const hasLiveInfo = !isNoInfoText(grounding_summary) || !isNoInfoText(team_news) || !isNoInfoText(player_news) || !isNoInfoText(match_conditions) || !isNoInfoText(h2h_analysis);
  const risk_factors = Array.isArray(raw.risk_factors) ? raw.risk_factors.filter((r) => typeof r === "string" && Boolean(r.trim())).map((r) => r.trim()).slice(0, 5) : [];
  const topRaw = raw.model_top_pick && typeof raw.model_top_pick === "object" ? raw.model_top_pick : null;
  const model_top_pick = topRaw ? {
    market: typeof topRaw.market === "string" ? topRaw.market.trim() : "1X2",
    selection: typeof topRaw.selection === "string" ? topRaw.selection.trim() : "",
    estimated_prob: normalizeProbToPct(topRaw.estimated_prob, 55)
  } : null;
  const altRaw = raw.better_alternative && typeof raw.better_alternative === "object" ? raw.better_alternative : null;
  const better_alternative = altRaw && verdict !== "PASS" ? {
    action: altRaw.action === "REMOVE" ? "REMOVE" : "SWAP",
    market: typeof altRaw.market === "string" && altRaw.market.trim() ? altRaw.market.trim() : "Double Chance",
    selection: typeof altRaw.selection === "string" ? altRaw.selection.trim() : "Safer option",
    estimated_prob: normalizeProbToPct(altRaw.estimated_prob, Math.min(85, estProb + 18)),
    estimated_odds: normalizeNumberOrNull(altRaw.estimated_odds),
    rationale: typeof altRaw.rationale === "string" && altRaw.rationale.trim() ? altRaw.rationale.trim() : "Improves win probability and lowers slip variance."
  } : null;
  return {
    legIndex: inputLeg.legIndex,
    home_team: inputLeg.home_team,
    away_team: inputLeg.away_team,
    estimated_win_prob: estProb,
    is_high_chance: isHighChance,
    verdict,
    reasoning: typeof raw.reasoning === "string" && raw.reasoning.trim() ? raw.reasoning.trim() : "Evaluated from fixture context and implied market probability.",
    model_top_pick,
    better_alternative,
    grounding_verdict,
    confidence,
    grounding_summary,
    team_news,
    player_news,
    match_conditions,
    h2h_analysis,
    risk_factors,
    sources,
    hasLiveInfo
  };
}
async function evaluateMissingLegsWithGemini(rawLegs) {
  if (!Array.isArray(rawLegs) || rawLegs.length === 0 || rawLegs.length > 30) {
    const err = new Error("Between 1 and 30 unmatched legs are required for AI evaluation.");
    err.statusCode = 400;
    throw err;
  }
  const legs = rawLegs.map((item, idx) => {
    const obj = item && typeof item === "object" ? item : {};
    return {
      legIndex: typeof obj.legIndex === "number" && Number.isInteger(obj.legIndex) ? obj.legIndex : idx,
      home_team: typeof obj.home_team === "string" ? obj.home_team.trim().slice(0, 100) : "",
      away_team: typeof obj.away_team === "string" ? obj.away_team.trim().slice(0, 100) : "",
      market: typeof obj.market === "string" ? obj.market.trim().slice(0, 80) : "Match Result",
      selection: typeof obj.selection === "string" ? obj.selection.trim().slice(0, 80) : "",
      odds: normalizeNumberOrNull(obj.odds)
    };
  });
  if (legs.some((l) => !l.home_team)) {
    const err = new Error("Each unmatched leg must include a home team or fixture name.");
    err.statusCode = 400;
    throw err;
  }
  const todayStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  return mapWithConcurrency(
    legs,
    3,
    (leg) => evaluateSingleMissingLegWithSearch(leg, todayStr)
  );
}
async function evaluateSingleMlLegWithGrounding(inputLeg, todayStr) {
  const mlProbPct = clampProb(inputLeg.ml_probability, 55);
  const mlDecimal = Math.round(mlProbPct / 100 * 1e3) / 1e3;
  const fixtureLabel = inputLeg.away_team ? `${inputLeg.home_team} vs ${inputLeg.away_team}` : inputLeg.home_team;
  const xgInfo = inputLeg.expected_goals ? `Expected Goals (Dixon-Coles \u03BB): ${inputLeg.expected_goals.home} - ${inputLeg.expected_goals.away}` : "";
  const prompt = `Today's date: ${todayStr}
Analyse this bet slip leg combining our Predictor ML base prediction (70% weight) with Google Search live context (30% weight):

Bet Slip Leg:
- Fixture: ${fixtureLabel}
- League: ${inputLeg.league || "Football"}
- Match Date: ${inputLeg.match_date || todayStr}
- Market / Selection: ${inputLeg.market} \u2014 ${inputLeg.selection}
- Bookmaker Odds: ${inputLeg.odds ?? "N/A"}

Predictor ML Prediction (70% base weight):
- ml_probability: ${mlDecimal} (${mlProbPct}%)
${xgInfo ? `- ${xgInfo}` : ""}

Use Google Search to verify today's live context for ${fixtureLabel} across ALL FOUR areas:
1. Team News: confirmed/projected lineups, injuries, suspensions, managerial tactical news.
2. Player News: key player injuries, suspensions, and recent form/performance.
3. Match Conditions: weather forecasts and pitch/stadium conditions that may impact goals or outcome.
4. Head-to-Head Analysis: recent H2H statistics, recent match results, and motivation/stakes.

MANDATORY RULES:
1. Use the ML probability (${mlDecimal} / ${mlProbPct}%) as the base probability (70% weight).
2. Adjust probability up/down ONLY based on verified Google Search grounding (30% weight).
3. NEVER invent lineups, injuries, suspensions, weather, or team news.
4. If Google Search finds no live info for a field or overall, say "No live info found" \u2014 do NOT guess, and keep adjusted_probability equal to ${mlDecimal}.

Return ONLY valid raw JSON (no markdown fences, no extra prose):
{
  "verdict": "value | risky | avoid",
  "ml_probability": ${mlDecimal},
  "adjusted_probability": ${mlDecimal},
  "confidence": "low | medium | high",
  "grounding_summary": "what search found in 1-2 sentences, or 'No live info found'",
  "team_news": "confirmed injuries/suspensions/lineups, or 'No live info found'",
  "player_news": "key player injuries/suspensions/form, or 'No live info found'",
  "match_conditions": "weather/pitch conditions, or 'No live info found'",
  "h2h_analysis": "recent H2H stats/results, or 'No live info found'",
  "reason": "why verdict applies, referencing ML (70%) + grounding (30%)",
  "risk_factors": ["..."]
}`;
  const response = await runWithGeminiFallback(
    (ai) => ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        systemInstruction: "You are a Bet Slip Analyser. Never invent lineups, injuries, suspensions, weather, or team news. Always combine ML data (70% base) + verified Google Search results (30% live context). Return ONLY valid JSON.",
        tools: [{ googleSearch: {} }]
      }
    })
  );
  const raw = parseJsonFromResponseText(response.text ?? "{}", {});
  const sources = extractGroundingSources(response);
  const grounding_summary = cleanTextOrNoInfo(raw.grounding_summary);
  const team_news = cleanTextOrNoInfo(raw.team_news);
  const player_news = cleanTextOrNoInfo(raw.player_news);
  const match_conditions = cleanTextOrNoInfo(raw.match_conditions);
  const h2h_analysis = cleanTextOrNoInfo(raw.h2h_analysis);
  const hasLiveInfo = !isNoInfoText(grounding_summary) || !isNoInfoText(team_news) || !isNoInfoText(player_news) || !isNoInfoText(match_conditions) || !isNoInfoText(h2h_analysis);
  let adjustedProbPct = mlProbPct;
  if (hasLiveInfo) {
    const candidatePct = normalizeProbToPct(raw.adjusted_probability, mlProbPct);
    const maxShift = 18;
    const bounded = Math.max(mlProbPct - maxShift, Math.min(mlProbPct + maxShift, candidatePct));
    adjustedProbPct = clampProb(bounded, mlProbPct);
  }
  const rawVerdict = typeof raw.verdict === "string" ? raw.verdict.toLowerCase().trim() : "";
  const impliedPct = inputLeg.odds && inputLeg.odds > 1.01 ? 1 / inputLeg.odds * 100 : null;
  const verdict = rawVerdict === "value" || rawVerdict === "risky" || rawVerdict === "avoid" ? rawVerdict : adjustedProbPct < 48 ? "avoid" : adjustedProbPct < 60 || impliedPct !== null && adjustedProbPct < impliedPct - 2 ? "risky" : "value";
  const confRaw = typeof raw.confidence === "string" ? raw.confidence.toLowerCase().trim() : "";
  const confidence = confRaw === "low" || confRaw === "medium" || confRaw === "high" ? confRaw : hasLiveInfo && sources.length > 0 ? "high" : hasLiveInfo ? "medium" : "low";
  const risk_factors = Array.isArray(raw.risk_factors) ? raw.risk_factors.filter((r) => typeof r === "string" && Boolean(r.trim())).map((r) => r.trim()).slice(0, 6) : [];
  const reason = typeof raw.reason === "string" && raw.reason.trim() ? raw.reason.trim() : hasLiveInfo ? `Combined Predictor ML (${mlProbPct}%) with verified live context (${adjustedProbPct}%).` : `No live info found via search; verdict retains Predictor ML base (${mlProbPct}%).`;
  return {
    legIndex: inputLeg.legIndex,
    home_team: inputLeg.home_team,
    away_team: inputLeg.away_team,
    verdict,
    ml_probability: mlProbPct,
    adjusted_probability: adjustedProbPct,
    confidence,
    grounding_summary,
    team_news,
    player_news,
    match_conditions,
    h2h_analysis,
    reason,
    risk_factors,
    sources,
    hasLiveInfo
  };
}
async function evaluateLiveContextWithGrounding(rawLegs) {
  if (!Array.isArray(rawLegs) || rawLegs.length === 0 || rawLegs.length > 30) {
    const err = new Error("Between 1 and 30 bet slip legs are required for live search grounding.");
    err.statusCode = 400;
    throw err;
  }
  const legs = rawLegs.map((item, idx) => {
    const obj = item && typeof item === "object" ? item : {};
    const xgObj = obj.expected_goals && typeof obj.expected_goals === "object" ? obj.expected_goals : null;
    return {
      legIndex: typeof obj.legIndex === "number" && Number.isInteger(obj.legIndex) ? obj.legIndex : idx,
      home_team: typeof obj.home_team === "string" ? obj.home_team.trim().slice(0, 100) : "",
      away_team: typeof obj.away_team === "string" ? obj.away_team.trim().slice(0, 100) : "",
      market: typeof obj.market === "string" ? obj.market.trim().slice(0, 80) : "Match Result",
      selection: typeof obj.selection === "string" ? obj.selection.trim().slice(0, 80) : "",
      odds: normalizeNumberOrNull(obj.odds),
      ml_probability: normalizeProbToPct(obj.ml_probability, 55),
      expected_goals: xgObj && typeof xgObj.home === "number" && typeof xgObj.away === "number" ? { home: xgObj.home, away: xgObj.away } : null,
      match_date: typeof obj.match_date === "string" ? obj.match_date.trim().slice(0, 30) : null,
      league: typeof obj.league === "string" ? obj.league.trim().slice(0, 80) : null
    };
  });
  if (legs.some((l) => !l.home_team)) {
    const err = new Error("Each leg must include a home team or fixture name.");
    err.statusCode = 400;
    throw err;
  }
  const todayStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  return mapWithConcurrency(
    legs,
    3,
    (leg) => evaluateSingleMlLegWithGrounding(leg, todayStr)
  );
}
var MAX_IMAGE_BYTES = 5 * 1024 * 1024;
var ALLOWED_MIME_TYPES = /* @__PURE__ */ new Set(["image/png", "image/jpeg", "image/webp"]);
function normalizeMimeType(mime) {
  const clean = mime.trim().toLowerCase();
  if (clean === "image/jpg") return "image/jpeg";
  return clean;
}
function matchesImageMagicBytes(buf, mimeType) {
  if (buf.length < 12) return false;
  if (mimeType === "image/png") {
    return buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71 && buf[4] === 13 && buf[5] === 10 && buf[6] === 26 && buf[7] === 10;
  }
  if (mimeType === "image/jpeg") {
    return buf[0] === 255 && buf[1] === 216 && buf[2] === 255;
  }
  if (mimeType === "image/webp") {
    return buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}
function validateAndDecodeBase64Image(input) {
  if (typeof input.imageBase64 !== "string" || !input.imageBase64.trim()) {
    const err = new Error("Missing base64 image upload.");
    err.statusCode = 400;
    throw err;
  }
  let raw = input.imageBase64.trim();
  let detectedMime = typeof input.mimeType === "string" ? normalizeMimeType(input.mimeType) : "";
  const dataUriMatch = raw.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
  if (dataUriMatch) {
    detectedMime = normalizeMimeType(dataUriMatch[1]);
    raw = dataUriMatch[2].trim();
  }
  if (!ALLOWED_MIME_TYPES.has(detectedMime)) {
    const err = new Error(
      "Unsupported image format. Only PNG, JPG/JPEG, and WEBP images are allowed."
    );
    err.statusCode = 400;
    throw err;
  }
  const cleanBase64 = raw.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64) || cleanBase64.length % 4 !== 0) {
    const err = new Error("Invalid base64 image encoding.");
    err.statusCode = 400;
    throw err;
  }
  const estimatedBytes = Math.floor(cleanBase64.length * 3 / 4);
  if (estimatedBytes > MAX_IMAGE_BYTES + 4) {
    const err = new Error("Image exceeds the maximum allowed size of 5MB.");
    err.statusCode = 413;
    throw err;
  }
  const buffer = Buffer.from(cleanBase64, "base64");
  if (buffer.length === 0) {
    const err = new Error("Uploaded image is empty.");
    err.statusCode = 400;
    throw err;
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error("Image exceeds the maximum allowed size of 5MB.");
    err.statusCode = 413;
    throw err;
  }
  if (!matchesImageMagicBytes(buffer, detectedMime)) {
    const err = new Error(
      "Uploaded file bytes do not match a valid PNG, JPG, or WEBP image."
    );
    err.statusCode = 400;
    throw err;
  }
  return {
    mimeType: detectedMime,
    data: cleanBase64,
    byteLength: buffer.length
  };
}
function normalizeNumberOrNull(val) {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    return Math.round(val * 1e3) / 1e3;
  }
  if (typeof val === "string") {
    const parsed = parseFloat(val.replace(/[^\d.]/g, ""));
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.round(parsed * 1e3) / 1e3;
    }
  }
  return null;
}
function normalizeSlipResult(raw) {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const rawType = typeof obj.slip_type === "string" ? obj.slip_type.toLowerCase().trim() : "";
  const slip_type = rawType === "single" || rawType === "accumulator" || rawType === "system" ? rawType : Array.isArray(obj.legs) && obj.legs.length > 1 ? "accumulator" : "single";
  const legsInput = Array.isArray(obj.legs) ? obj.legs : [];
  const legs = legsInput.filter((item) => Boolean(item && typeof item === "object")).map((item) => {
    const conf = typeof item.confidence === "string" && item.confidence.toLowerCase().trim() === "low" ? "low" : "high";
    return {
      home_team: typeof item.home_team === "string" ? item.home_team.trim() : "Unknown Home",
      away_team: typeof item.away_team === "string" ? item.away_team.trim() : "Unknown Away",
      market: typeof item.market === "string" ? item.market.trim() : "Match Result",
      selection: typeof item.selection === "string" ? item.selection.trim() : "",
      odds: normalizeNumberOrNull(item.odds),
      confidence: conf
    };
  });
  return {
    slip_type,
    total_odds: normalizeNumberOrNull(obj.total_odds),
    legs
  };
}
var SLIP_EXTRACTION_PROMPT = `You are a precision sportsbook bet slip OCR and structured data extraction engine.
Examine the uploaded bet slip screenshot or photo carefully and extract every single bet leg visible on the ticket.

Rules:
- Return ONLY valid JSON matching the exact schema with no extra prose, markdown, or explanation.
- "slip_type": classify strictly as "single" (1 leg), "accumulator" (multiple legs combined / parlay / multi), or "system" (system / round-robin / permutation bet).
- "total_odds": decimal total odds if shown on the slip (convert fractional/American odds if needed, or null if not visible).
- "legs": array containing every bet leg on the slip in order:
  - "home_team": home / first team name exactly as written (clean club name without score noise). If an outright/non-team event, put the participant/event name.
  - "away_team": away / second team name (or empty string "" if single competitor/outright).
  - "market": betting market name (e.g. "1X2", "Match Result", "Double Chance", "Over/Under 2.5", "Both Teams To Score", "Asian Handicap", "Draw No Bet", "Total Goals").
  - "selection": exact pick chosen on the ticket (e.g. "Home", "Draw", "Away", "1X", "Over 2.5", "Yes", "Arsenal").
  - "odds": decimal odds for that leg as a number, or null if not shown/illegible.
  - "confidence": "high" if team names, market, selection, and odds are clearly legible; "low" if cropped, blurry, obscured, or uncertain.
- If the image does not contain any betting legs, return { "slip_type": "single", "total_odds": null, "legs": [] }.`;
async function analyzeBetSlipImage(input) {
  const { mimeType, data } = validateAndDecodeBase64Image(input);
  const imagePart = {
    inlineData: {
      mimeType,
      data
    }
  };
  const textPart = {
    text: SLIP_EXTRACTION_PROMPT
  };
  const response = await runWithGeminiFallback(
    (ai) => ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: { parts: [imagePart, textPart] },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            slip_type: {
              type: Type.STRING,
              description: "One of: single, accumulator, system",
              enum: ["single", "accumulator", "system"]
            },
            total_odds: {
              type: Type.NUMBER,
              description: "Total decimal odds of the bet slip, or null if unavailable",
              nullable: true
            },
            legs: {
              type: Type.ARRAY,
              description: "Every extracted bet leg on the slip",
              items: {
                type: Type.OBJECT,
                properties: {
                  home_team: { type: Type.STRING },
                  away_team: { type: Type.STRING },
                  market: { type: Type.STRING },
                  selection: { type: Type.STRING },
                  odds: { type: Type.NUMBER, nullable: true },
                  confidence: {
                    type: Type.STRING,
                    enum: ["high", "low"]
                  }
                },
                required: ["home_team", "away_team", "market", "selection", "confidence"]
              }
            }
          },
          required: ["slip_type", "legs"]
        }
      }
    })
  );
  const jsonText = (response.text ?? "").trim();
  if (!jsonText) {
    throw new Error("Vision model returned an empty response.");
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    const cleaned = jsonText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    parsed = JSON.parse(cleaned);
  }
  return normalizeSlipResult(parsed);
}

// src/services/analystBriefService.ts
async function generateAnalystBrief(input) {
  const { match, analysis, override } = input;
  const todayStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const prompt = `Today's date: ${todayStr}
You are a senior quantitative football analyst writing an institutional-grade pre-match dossier.
Synthesize ALL THREE analytical pillars below AND verify live team/player news, weather/match conditions, and recent H2H using Google Search.
NEVER invent lineups, injuries, suspensions, or weather. If Google Search finds no verified live news, set "groundingSummary" to "No live info found".

FIXTURE:
- Match: ${match.homeTeam} (Home) vs ${match.awayTeam} (Away)
- League & Date: ${match.league} on ${match.date}
- Closing/Live 1X2 Odds: Home ${match.odds?.home ?? "N/A"} | Draw ${match.odds?.draw ?? "N/A"} | Away ${match.odds?.away ?? "N/A"}

PILLAR A (Underlying Quality & Regression):
- Dynamic Elo: ${match.homeTeam} ${analysis.pillarA.homeElo} vs ${match.awayTeam} ${analysis.pillarA.awayElo}
- Home Split (Att/Def): ${analysis.pillarA.homeAttack} / ${analysis.pillarA.homeDefense}
- Away Split (Att/Def): ${analysis.pillarA.awayAttack} / ${analysis.pillarA.awayDefense}
- Rolling 5-Game xG/xGA: Home ${analysis.pillarA.homeRollingXG5} xG / ${analysis.pillarA.homeRollingXGA5} xGA (Goals - xG delta: ${analysis.pillarA.homeGoalsDelta5}) | Away ${analysis.pillarA.awayRollingXG5} xG / ${analysis.pillarA.awayRollingXGA5} xGA (Goals - xG delta: ${analysis.pillarA.awayGoalsDelta5})
- Rolling 10-Game xG: Home ${analysis.pillarA.homeRollingXG10} vs Away ${analysis.pillarA.awayRollingXG10}

PILLAR B (Pre-Match Context & Market Value Edge):
- Rest Days: Home ${analysis.pillarB.homeRestDays}d vs Away ${analysis.pillarB.awayRestDays}d
- Stakes: ${analysis.pillarB.stakes}
- Value Edge vs Implied Odds: Home ${analysis.pillarB.valueEdgeHome}% | Draw ${analysis.pillarB.valueEdgeDraw}% | Away ${analysis.pillarB.valueEdgeAway}%
- Best Value Side: ${analysis.pillarB.bestValueMarket} (${analysis.pillarB.bestValueEdgePct}%)
- Line Movement (Home): ${analysis.pillarB.lineMovementHomePct !== null ? `${analysis.pillarB.lineMovementHomePct}%` : "No opening line"}
- Active Context Flags: ${analysis.pillarB.keyFactors.join("; ") || "Standard baseline"}
- Analyst Note: ${override?.analystNote || "None"}

PILLAR C (Dixon-Coles Bivariate Poisson Output, rho=${analysis.rho}):
- Expected Goals: ${analysis.pillarC.expectedHomeGoals} \u2013 ${analysis.pillarC.expectedAwayGoals}
- 1X2 Probabilities: Home ${analysis.pillarC.homeWinProb}% | Draw ${analysis.pillarC.drawProb}% | Away ${analysis.pillarC.awayWinProb}%
- Double Chance: 1X ${analysis.pillarC.dc1X}% | X2 ${analysis.pillarC.dcX2}% | 12 ${analysis.pillarC.dc12}%
- Totals / BTTS: Over 1.5 ${analysis.pillarC.over15}% | Over 2.5 ${analysis.pillarC.over25}% | BTTS ${analysis.pillarC.bttsYes}%
- Top Dixon-Coles Scorelines: ${analysis.pillarC.topScores.map((s) => `${s.score} (${s.prob}%)`).join(", ")}

INSTRUCTIONS:
- Return ONLY raw valid JSON (no markdown fences, no extra prose) matching this exact structure:
{
  "headline": "punchy headline under 14 words",
  "verdict": "STRONG_VALUE | PLAYABLE_EDGE | FAIR_LINE | PASS_RISK",
  "confidenceLabel": "High Conviction | Solid Edge | Balanced | High Variance",
  "keyDrivers": ["driver 1 citing numbers", "driver 2", "driver 3"],
  "riskWarnings": ["concrete risk 1", "concrete risk 2"],
  "recommendedMarket": "Double Chance 1X",
  "groundingSummary": "1-2 sentences of verified live team news/injuries/weather/H2H, or 'No live info found'"
}`;
  const response = await runWithGeminiFallback(
    (ai) => ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        systemInstruction: "You are a senior quantitative football analyst. Combine the 3-pillar quantitative data with verified Google Search live news. Never invent injuries, lineups, or weather. Output ONLY valid JSON.",
        tools: [{ googleSearch: {} }]
      }
    })
  );
  const jsonText = (response.text ?? "{}").trim();
  let parsed = {};
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    const cleaned = jsonText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    const firstObj = cleaned.indexOf("{");
    const lastObj = cleaned.lastIndexOf("}");
    const candidate = firstObj !== -1 && lastObj > firstObj ? cleaned.slice(firstObj, lastObj + 1) : cleaned;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      parsed = {};
    }
  }
  const sources = extractGroundingSources(response);
  const rawVerdict = typeof parsed.verdict === "string" ? parsed.verdict.toUpperCase() : "";
  const verdict = rawVerdict === "STRONG_VALUE" || rawVerdict === "PLAYABLE_EDGE" || rawVerdict === "FAIR_LINE" || rawVerdict === "PASS_RISK" ? rawVerdict : analysis.pillarB.bestValueEdgePct >= 4 ? "PLAYABLE_EDGE" : "FAIR_LINE";
  return {
    headline: typeof parsed.headline === "string" && parsed.headline.trim() ? parsed.headline.trim() : `${match.homeTeam} vs ${match.awayTeam}: 3-Pillar Dixon-Coles Breakdown`,
    verdict,
    confidenceLabel: typeof parsed.confidenceLabel === "string" && parsed.confidenceLabel.trim() ? parsed.confidenceLabel.trim() : analysis.confidenceTier.replace("_", " "),
    keyDrivers: Array.isArray(parsed.keyDrivers) ? parsed.keyDrivers.filter((d) => typeof d === "string").slice(0, 4) : analysis.pillarB.keyFactors.slice(0, 3),
    riskWarnings: Array.isArray(parsed.riskWarnings) ? parsed.riskWarnings.filter((w) => typeof w === "string").slice(0, 3) : ["Monitor confirmed starting lineups 60 minutes before kickoff."],
    recommendedMarket: typeof parsed.recommendedMarket === "string" && parsed.recommendedMarket.trim() ? parsed.recommendedMarket.trim() : analysis.pillarB.bestValueMarket,
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    groundingSummary: typeof parsed.groundingSummary === "string" && parsed.groundingSummary.trim() ? parsed.groundingSummary.trim() : "No live info found",
    sources
  };
}

// src/services/soccerdata/config.ts
var LEAGUE_DICT = [
  {
    key: "ENG-Premier League",
    displayName: "Premier League",
    country: "England",
    MatchHistory: "E0",
    ESPN: "eng.1",
    FBref: "Premier League",
    ClubElo: "ENG_1",
    Understat: "EPL"
  },
  {
    key: "ENG-Championship",
    displayName: "Championship",
    country: "England",
    MatchHistory: "E1",
    ESPN: "eng.2",
    FBref: "EFL Championship",
    ClubElo: "ENG_2",
    Understat: "Championship"
  },
  {
    key: "ESP-La Liga",
    displayName: "La Liga",
    country: "Spain",
    MatchHistory: "SP1",
    ESPN: "esp.1",
    FBref: "La Liga",
    ClubElo: "ESP_1",
    Understat: "La liga"
  },
  {
    key: "ESP-Segunda Divisi\xF3n",
    displayName: "Segunda-Division",
    country: "Spain",
    MatchHistory: "SP2",
    ESPN: "esp.2",
    FBref: "Segunda Divisi\xF3n",
    ClubElo: "ESP_2",
    Understat: "Segunda"
  },
  {
    key: "ITA-Serie A",
    displayName: "Serie A",
    country: "Italy",
    MatchHistory: "I1",
    ESPN: "ita.1",
    FBref: "Serie A",
    ClubElo: "ITA_1",
    Understat: "Serie A"
  },
  {
    key: "ITA-Serie B",
    displayName: "Serie B",
    country: "Italy",
    MatchHistory: "I2",
    ESPN: "ita.2",
    FBref: "Serie B",
    ClubElo: "ITA_2",
    Understat: "Serie B"
  },
  {
    key: "GER-Bundesliga",
    displayName: "Bundesliga",
    country: "Germany",
    MatchHistory: "D1",
    ESPN: "ger.1",
    FBref: "Fu\xDFball-Bundesliga",
    ClubElo: "GER_1",
    Understat: "Bundesliga"
  },
  {
    key: "GER-2. Bundesliga",
    displayName: "2-Bundesliga",
    country: "Germany",
    MatchHistory: "D2",
    ESPN: "ger.2",
    FBref: "2. Fu\xDFball-Bundesliga",
    ClubElo: "GER_2",
    Understat: "2. Bundesliga"
  },
  {
    key: "FRA-Ligue 1",
    displayName: "Ligue 1",
    country: "France",
    MatchHistory: "F1",
    ESPN: "fra.1",
    FBref: "Ligue 1",
    ClubElo: "FRA_1",
    Understat: "Ligue 1"
  },
  {
    key: "FRA-Ligue 2",
    displayName: "Ligue 2",
    country: "France",
    MatchHistory: "F2",
    ESPN: "fra.2",
    FBref: "Ligue 2",
    ClubElo: "FRA_2",
    Understat: "Ligue 2"
  },
  {
    key: "NED-Eredivisie",
    displayName: "Eredivisie",
    country: "Netherlands",
    MatchHistory: "N1",
    ESPN: "ned.1",
    FBref: "Eredivisie",
    ClubElo: "NED_1",
    Understat: "Eredivisie"
  },
  {
    key: "POR-Primeira Liga",
    displayName: "Primeira-Liga",
    country: "Portugal",
    MatchHistory: "P1",
    ESPN: "por.1",
    FBref: "Primeira Liga",
    ClubElo: "POR_1",
    Understat: "Primeira Liga"
  }
];
var INITIAL_TEAMNAME_GROUPS = {
  // England
  "Arsenal": ["Arsenal FC"],
  "Aston Villa": ["Aston Villa FC"],
  "AFC Bournemouth": ["Bournemouth"],
  "Brentford": ["Brentford FC"],
  "Brighton & Hove Albion": ["Brighton", "Brighton and Hove Albion", "Brighton Hove Albion"],
  "Burnley": ["Burnley FC"],
  "Chelsea": ["Chelsea FC"],
  "Coventry City": ["Coventry"],
  "Crystal Palace": ["Crystal Palace FC"],
  "Everton": ["Everton FC"],
  "Fulham": ["Fulham FC"],
  "Hull City": ["Hull"],
  "Ipswich Town": ["Ipswich"],
  "Leeds United": ["Leeds", "Leeds Utd"],
  "Leicester City": ["Leicester"],
  "Liverpool": ["Liverpool FC"],
  "Luton Town": ["Luton"],
  "Manchester City": ["Man City"],
  "Manchester United": ["Man United", "Man Utd"],
  "Middlesbrough": ["Middlesbrough FC"],
  "Newcastle United": ["Newcastle", "Newcastle Utd"],
  "Norwich City": ["Norwich"],
  "Nottingham Forest": ["Nott'm Forest", "Nott'ham Forest"],
  "Oxford United": ["Oxford"],
  "Plymouth Argyle": ["Plymouth"],
  "Portsmouth": ["Portsmouth FC"],
  "Preston North End": ["Preston"],
  "Queens Park Rangers": ["QPR"],
  "Sheffield United": ["Sheffield Utd", "Sheff Utd"],
  "Sheffield Wednesday": ["Sheffield Weds", "Sheff Wed"],
  "Southampton": ["Southampton FC"],
  "Stoke City": ["Stoke"],
  "Sunderland": ["Sunderland AFC"],
  "Swansea City": ["Swansea"],
  "Tottenham Hotspur": ["Tottenham", "Spurs"],
  "Watford": ["Watford FC"],
  "West Bromwich Albion": ["West Brom", "WBA"],
  "West Ham United": ["West Ham"],
  "Wolverhampton Wanderers": ["Wolves", "Wolverhampton"],
  // Spain
  "Alaves": ["Alav\xE9s", "Deportivo Alaves", "Deportivo Alav\xE9s"],
  "Athletic Club": ["Ath Bilbao", "Athletic Bilbao"],
  "Atletico Madrid": ["Ath Madrid", "Atl\xE9tico Madrid"],
  "Barcelona": ["FC Barcelona"],
  "Celta Vigo": ["Celta"],
  "Espanyol": ["RCD Espanyol", "Espanol"],
  "Getafe": ["Getafe CF"],
  "Girona": ["Girona FC"],
  "Las Palmas": ["UD Las Palmas"],
  "Leganes": ["Legan\xE9s"],
  "Mallorca": ["RCD Mallorca"],
  "Osasuna": ["CA Osasuna"],
  "Rayo Vallecano": ["Vallecano"],
  "Real Betis": ["Betis"],
  "Real Madrid": ["Real Madrid CF"],
  "Real Sociedad": ["Sociedad"],
  "Real Valladolid": ["Valladolid"],
  "Sevilla": ["Sevilla FC"],
  "Valencia": ["Valencia CF"],
  "Villarreal": ["Villarreal CF"],
  // Italy
  "AC Milan": ["Milan"],
  "AS Roma": ["Roma"],
  "Atalanta": ["Atalanta BC"],
  "Bologna": ["Bologna FC"],
  "Cagliari": ["Cagliari Calcio"],
  "Como": ["Como 1907"],
  "Empoli": ["Empoli FC"],
  "Fiorentina": ["ACF Fiorentina"],
  "Genoa": ["Genoa CFC"],
  "Hellas Verona": ["Verona"],
  "Internazionale": ["Inter", "Inter Milan"],
  "Juventus": ["Juventus FC"],
  "Lazio": ["SS Lazio"],
  "Lecce": ["US Lecce"],
  "Monza": ["AC Monza"],
  "Napoli": ["SSC Napoli"],
  "Parma": ["Parma Calcio"],
  "Torino": ["Torino FC"],
  "Udinese": ["Udinese Calcio"],
  "Venezia": ["Venezia FC"],
  // Germany
  "Augsburg": ["FC Augsburg"],
  "Bayer Leverkusen": ["Leverkusen", "Bay Leverkusen"],
  "Bayern Munich": ["Bayern M\xFCnchen", "FC Bayern M\xFCnchen"],
  "Bochum": ["VfL Bochum"],
  "Borussia Dortmund": ["Dortmund", "BVB"],
  "Borussia Monchengladbach": ["M'gladbach", "Gladbach", "Borussia M\xF6nchengladbach"],
  "Eintracht Frankfurt": ["Ein Frankfurt", "Frankfurt"],
  "FC Heidenheim": ["Heidenheim", "1. FC Heidenheim"],
  "FC Koln": ["FC K\xF6ln", "Koln", "1. FC K\xF6ln"],
  "Freiburg": ["SC Freiburg"],
  "Hamburger SV": ["Hamburg"],
  "Hoffenheim": ["TSG Hoffenheim"],
  "Holstein Kiel": ["Kiel"],
  "Mainz 05": ["Mainz", "1. FSV Mainz 05"],
  "RB Leipzig": ["Leipzig"],
  "St. Pauli": ["St Pauli", "FC St. Pauli"],
  "Union Berlin": ["1. FC Union Berlin"],
  "VfB Stuttgart": ["Stuttgart"],
  "Werder Bremen": ["Bremen"],
  "Wolfsburg": ["VfL Wolfsburg"],
  // France
  "AJ Auxerre": ["Auxerre"],
  "Angers": ["Angers SCO"],
  "AS Monaco": ["Monaco"],
  "Brest": ["Stade Brestois", "Stade Brestois 29"],
  "Le Havre": ["Le Havre AC"],
  "Lens": ["RC Lens"],
  "Lille": ["LOSC Lille"],
  "Lyon": ["Olympique Lyonnais", "Olympique Lyon"],
  "Marseille": ["Olympique de Marseille", "Olympique Marseille"],
  "Montpellier": ["Montpellier HSC"],
  "Nantes": ["FC Nantes"],
  "Nice": ["OGC Nice"],
  "Paris Saint-Germain": ["Paris SG", "PSG"],
  "Reims": ["Stade de Reims"],
  "Rennes": ["Stade Rennais"],
  "Saint-Etienne": ["St Etienne", "AS Saint-\xC9tienne"],
  "Strasbourg": ["RC Strasbourg"],
  "Toulouse": ["Toulouse FC"],
  // Netherlands
  "Ajax": ["AFC Ajax"],
  "AZ Alkmaar": ["AZ"],
  "Feyenoord": ["Feyenoord Rotterdam"],
  "PSV Eindhoven": ["PSV"],
  "FC Twente": ["Twente"],
  "FC Utrecht": ["Utrecht"],
  // Portugal
  "Benfica": ["SL Benfica"],
  "FC Porto": ["Porto"],
  "Sporting CP": ["Sp Lisbon", "Sporting Lisbon"],
  "SC Braga": ["Sp Braga", "Braga"]
};
var canonicalGroups = JSON.parse(JSON.stringify(INITIAL_TEAMNAME_GROUPS));
var aliasLookup = /* @__PURE__ */ new Map();
function rebuildAliasLookup() {
  aliasLookup.clear();
  for (const [canonical, aliases] of Object.entries(canonicalGroups)) {
    aliasLookup.set(canonical.toLowerCase(), canonical);
    for (const alias of aliases) {
      aliasLookup.set(alias.toLowerCase(), canonical);
    }
  }
}
rebuildAliasLookup();
function standardizeTeamName(rawName) {
  const cleaned = rawName.trim();
  if (!cleaned) return cleaned;
  const direct = aliasLookup.get(cleaned.toLowerCase());
  if (direct) return direct;
  return cleaned;
}
function getTeamMappings() {
  return canonicalGroups;
}
function addTeamMapping(canonical, alias) {
  const cleanCanonical = canonical.trim();
  const cleanAlias = alias.trim();
  if (!cleanCanonical || !cleanAlias) return canonicalGroups;
  if (!canonicalGroups[cleanCanonical]) {
    canonicalGroups[cleanCanonical] = [];
  }
  if (!canonicalGroups[cleanCanonical].includes(cleanAlias)) {
    canonicalGroups[cleanCanonical].push(cleanAlias);
  }
  rebuildAliasLookup();
  return canonicalGroups;
}
function getLeagueEntry(keyOrDisplayName) {
  const lower = keyOrDisplayName.toLowerCase();
  return LEAGUE_DICT.find(
    (l) => l.key.toLowerCase() === lower || l.displayName.toLowerCase() === lower || l.MatchHistory.toLowerCase() === lower || l.ESPN.toLowerCase() === lower
  );
}

// src/services/soccerdata/cache.ts
var DEFAULT_TTL_MS = 15 * 60 * 1e3;
var SoccerDataCache = class {
  store = /* @__PURE__ */ new Map();
  hits = 0;
  misses = 0;
  get(key) {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.misses++;
      return null;
    }
    this.hits++;
    return entry.data;
  }
  set(key, source, data, ttlMs = DEFAULT_TTL_MS) {
    const now = Date.now();
    let sizeBytes = 0;
    try {
      sizeBytes = typeof data === "string" ? data.length : JSON.stringify(data).length;
    } catch {
      sizeBytes = 0;
    }
    this.store.set(key, {
      key,
      source,
      data,
      fetchedAt: now,
      expiresAt: now + ttlMs,
      sizeBytes
    });
  }
  clear() {
    this.store.clear();
    this.hits = 0;
    this.misses = 0;
  }
  getInfo() {
    const now = Date.now();
    const entries = [];
    let totalBytes = 0;
    for (const [k, v] of this.store.entries()) {
      if (now <= v.expiresAt) {
        entries.push({
          key: k,
          source: v.source,
          fetchedAt: new Date(v.fetchedAt).toISOString(),
          expiresAt: new Date(v.expiresAt).toISOString(),
          sizeBytes: v.sizeBytes
        });
        totalBytes += v.sizeBytes;
      } else {
        this.store.delete(k);
      }
    }
    return {
      entries,
      hits: this.hits,
      misses: this.misses,
      totalBytes
    };
  }
};
var soccerDataCache = new SoccerDataCache();

// src/services/soccerdata/matchHistory.ts
function parseCsvLine(line) {
  const result = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}
function parseUkDateToIso(dateStr) {
  const cleaned = dateStr.trim();
  const parts = cleaned.split("/");
  if (parts.length !== 3) return null;
  const day = parts[0].padStart(2, "0");
  const month = parts[1].padStart(2, "0");
  let year = parts[2];
  if (year.length === 2) {
    year = parseInt(year, 10) >= 90 ? `19${year}` : `20${year}`;
  }
  return `${year}-${month}-${day}`;
}
function toNum(val) {
  if (!val) return void 0;
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : void 0;
}
async function fetchMatchHistory(leagueKeyOrName, season = "2627", noCache = false) {
  const league = getLeagueEntry(leagueKeyOrName);
  if (!league) {
    throw new Error(`Unsupported league for MatchHistory: ${leagueKeyOrName}`);
  }
  const cacheKey = `matchHistory:${league.MatchHistory}:${season}`;
  if (!noCache) {
    const cached = soccerDataCache.get(cacheKey);
    if (cached) return cached;
  }
  const url = `https://www.football-data.co.uk/mmz4281/${encodeURIComponent(season)}/${encodeURIComponent(league.MatchHistory)}.csv`;
  let csvText = "";
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1e4);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "SoccerPredictor-SoccerData/2.5"
        }
      });
      if (!res.ok) {
        throw new Error(`Football-Data.co.uk HTTP ${res.status} for ${league.key} (${season})`);
      }
      csvText = await res.text();
      lastError = void 0;
      break;
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  if (lastError) {
    throw lastError;
  }
  const cleanedText = csvText.replace(/^\uFEFF/, "");
  const lines = cleanedText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return [];
  }
  const headers = parseCsvLine(lines[0]);
  const idxMap = /* @__PURE__ */ new Map();
  headers.forEach((h, i) => {
    if (!idxMap.has(h)) idxMap.set(h, i);
  });
  const getCol = (row, name) => {
    const idx = idxMap.get(name);
    return idx !== void 0 && idx < row.length ? row[idx] : void 0;
  };
  const records = [];
  for (let i = 1; i < lines.length; i++) {
    const row = parseCsvLine(lines[i]);
    const rawHome = getCol(row, "HomeTeam");
    const rawAway = getCol(row, "AwayTeam");
    const rawDate = getCol(row, "Date");
    const fthg = toNum(getCol(row, "FTHG"));
    const ftag = toNum(getCol(row, "FTAG"));
    if (!rawHome || !rawAway || !rawDate || fthg === void 0 || ftag === void 0) {
      continue;
    }
    const isoDate = parseUkDateToIso(rawDate);
    if (!isoDate) continue;
    let oddH = toNum(getCol(row, "PSH"));
    let oddD = toNum(getCol(row, "PSD"));
    let oddA = toNum(getCol(row, "PSA"));
    let oddsSource = "Pinnacle";
    if (!oddH || !oddD || !oddA) {
      oddH = toNum(getCol(row, "AvgH"));
      oddD = toNum(getCol(row, "AvgD"));
      oddA = toNum(getCol(row, "AvgA"));
      oddsSource = "Market Avg";
    }
    if (!oddH || !oddD || !oddA) {
      oddH = toNum(getCol(row, "B365H"));
      oddD = toNum(getCol(row, "B365D"));
      oddA = toNum(getCol(row, "B365A"));
      oddsSource = "Bet365";
    }
    if (!oddH || !oddD || !oddA) {
      oddH = toNum(getCol(row, "MaxH")) ?? 2.4;
      oddD = toNum(getCol(row, "MaxD")) ?? 3.3;
      oddA = toNum(getCol(row, "MaxA")) ?? 2.9;
      oddsSource = oddH !== 2.4 ? "Market Max" : "Estimated";
    }
    const hxg = toNum(getCol(row, "HxG")) ?? null;
    const axg = toNum(getCol(row, "AxG")) ?? null;
    records.push({
      date: isoDate,
      time: getCol(row, "Time") || void 0,
      league: league.displayName,
      leagueKey: league.key,
      homeTeam: standardizeTeamName(rawHome),
      awayTeam: standardizeTeamName(rawAway),
      rawHomeTeam: rawHome,
      rawAwayTeam: rawAway,
      homeGoals: fthg,
      awayGoals: ftag,
      homeXG: hxg,
      awayXG: axg,
      homeShots: toNum(getCol(row, "HS")),
      awayShots: toNum(getCol(row, "AS")),
      homeShotsOnTarget: toNum(getCol(row, "HST")),
      awayShotsOnTarget: toNum(getCol(row, "AST")),
      homeCorners: toNum(getCol(row, "HC")),
      awayCorners: toNum(getCol(row, "AC")),
      referee: getCol(row, "Referee") || void 0,
      odds: {
        home: Math.round(oddH * 100) / 100,
        draw: Math.round(oddD * 100) / 100,
        away: Math.round(oddA * 100) / 100,
        source: oddsSource
      }
    });
  }
  soccerDataCache.set(cacheKey, `soccerdata:MatchHistory (${url})`, records);
  return records;
}

// src/services/soccerdata/espn.ts
function parseEventsFromResponse(data, leagueDisplayName, leagueKey) {
  const fixtures = [];
  if (!Array.isArray(data.events)) return fixtures;
  for (const ev of data.events) {
    const comp = ev.competitions?.[0];
    if (!comp?.competitors || comp.competitors.length < 2) continue;
    const homeComp = comp.competitors.find((c) => c.homeAway === "home") ?? comp.competitors[0];
    const awayComp = comp.competitors.find((c) => c.homeAway === "away") ?? comp.competitors[1];
    const rawHome = homeComp.team?.displayName || homeComp.team?.shortDisplayName || "";
    const rawAway = awayComp.team?.displayName || awayComp.team?.shortDisplayName || "";
    if (!rawHome || !rawAway) continue;
    const state = ev.status?.type?.state ?? "pre";
    const isFinishedOrLive = state === "post" || state === "in";
    const hg = isFinishedOrLive && homeComp.score !== void 0 ? parseInt(homeComp.score, 10) : null;
    const ag = isFinishedOrLive && awayComp.score !== void 0 ? parseInt(awayComp.score, 10) : null;
    fixtures.push({
      espnId: ev.id,
      date: ev.date.slice(0, 10),
      kickoffIso: ev.date,
      league: leagueDisplayName,
      leagueKey,
      homeTeam: standardizeTeamName(rawHome),
      awayTeam: standardizeTeamName(rawAway),
      rawHomeTeam: rawHome,
      rawAwayTeam: rawAway,
      state,
      homeGoals: Number.isFinite(hg) ? hg : null,
      awayGoals: Number.isFinite(ag) ? ag : null,
      venue: comp.venue?.fullName
    });
  }
  return fixtures;
}
async function fetchEspnJson(url) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8e3);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "SoccerPredictor-SoccerData/2.5" }
      });
      if (!res.ok) {
        throw new Error(`ESPN API HTTP ${res.status}`);
      }
      return await res.json();
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}
async function fetchEspnUpcomingFixtures(leagueKeyOrName, noCache = false) {
  const league = getLeagueEntry(leagueKeyOrName);
  if (!league) {
    throw new Error(`Unsupported league for ESPN: ${leagueKeyOrName}`);
  }
  const cacheKey = `espn:${league.ESPN}:upcoming`;
  if (!noCache) {
    const cached = soccerDataCache.get(cacheKey);
    if (cached) return cached;
  }
  const baseUrl = `https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(league.ESPN)}/scoreboard`;
  const initialData = await fetchEspnJson(baseUrl);
  const seenIds = /* @__PURE__ */ new Set();
  const allFixtures = [];
  const collect = (items) => {
    for (const item of items) {
      if (!seenIds.has(item.espnId)) {
        seenIds.add(item.espnId);
        allFixtures.push(item);
      }
    }
  };
  collect(parseEventsFromResponse(initialData, league.displayName, league.key));
  const calendar = initialData.leagues?.[0]?.calendar ?? [];
  const todayUtc = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const localBufferDate = new Date(Date.now() - 10 * 60 * 60 * 1e3).toISOString().slice(0, 10);
  const dateSet = /* @__PURE__ */ new Set([localBufferDate, todayUtc]);
  for (const d of calendar) {
    const day = d.slice(0, 10);
    if (day >= localBufferDate) {
      dateSet.add(day);
    }
    if (dateSet.size >= 6) break;
  }
  const dateRequests = Array.from(dateSet).map(async (d) => {
    const compact = d.replace(/-/g, "");
    try {
      const dayData = await fetchEspnJson(`${baseUrl}?dates=${compact}`);
      return parseEventsFromResponse(dayData, league.displayName, league.key);
    } catch {
      return [];
    }
  });
  const extraPages = await Promise.all(dateRequests);
  for (const page of extraPages) {
    collect(page);
  }
  const fromTodayOnward = allFixtures.filter((f) => f.date >= localBufferDate || f.state === "pre").sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso));
  soccerDataCache.set(cacheKey, `soccerdata:ESPN (${baseUrl})`, fromTodayOnward, 5 * 60 * 1e3);
  return fromTodayOnward;
}

// src/services/soccerdata/pipeline.ts
var K_FACTOR = 40;
var INITIAL_ELO = 1500;
function getOrCreateTeam(map, name, league, seedMap) {
  const canonical = standardizeTeamName(name);
  let t = map.get(canonical);
  if (!t) {
    const seed = seedMap?.get(canonical);
    t = {
      name: canonical,
      league,
      elo: seed ? seed.elo : INITIAL_ELO,
      matches: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      form: []
    };
    map.set(canonical, t);
  }
  return t;
}
function getFormMultiplier(form) {
  if (form.length === 0) return 1;
  let pts = 0;
  for (const r of form) {
    if (r === "W") pts += 3;
    else if (r === "D") pts += 1;
  }
  const ppg = pts / form.length;
  return Math.round((0.88 + ppg / 3 * 0.24) * 100) / 100;
}
function slugifyIdPart(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}
async function syncSoccerData(options) {
  const { leagues, season, noCache = false, seedTeams = [] } = options;
  const targetLeagues = (leagues.length > 0 ? leagues : ["ENG-Premier League", "ESP-La Liga", "ITA-Serie A", "GER-Bundesliga", "FRA-Ligue 1"]).map((l) => getLeagueEntry(l)).filter((x) => Boolean(x));
  const hitsBefore = soccerDataCache.hits;
  const missesBefore = soccerDataCache.misses;
  const errors = [];
  const allHistory = [];
  const allUpcoming = [];
  await Promise.all(
    targetLeagues.map(async (leagueEntry) => {
      try {
        const hist = await fetchMatchHistory(leagueEntry.key, season, noCache);
        allHistory.push(...hist);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`MatchHistory [${leagueEntry.key}]: ${msg}`);
      }
      try {
        const espn = await fetchEspnUpcomingFixtures(leagueEntry.key, noCache);
        allUpcoming.push(...espn);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`ESPN [${leagueEntry.key}]: ${msg}`);
      }
    })
  );
  allHistory.sort(
    (a, b) => a.date.localeCompare(b.date) || (a.time || "").localeCompare(b.time || "") || a.leagueKey.localeCompare(b.leagueKey) || a.homeTeam.localeCompare(b.homeTeam) || a.awayTeam.localeCompare(b.awayTeam)
  );
  allUpcoming.sort(
    (a, b) => (a.kickoffIso || a.date).localeCompare(b.kickoffIso || b.date) || a.leagueKey.localeCompare(b.leagueKey) || a.homeTeam.localeCompare(b.homeTeam) || a.awayTeam.localeCompare(b.awayTeam) || a.espnId.localeCompare(b.espnId)
  );
  const seedMap = /* @__PURE__ */ new Map();
  for (const st of seedTeams) {
    seedMap.set(standardizeTeamName(st.name), st);
  }
  const liveTeamsMap = /* @__PURE__ */ new Map();
  const rollingMap = /* @__PURE__ */ new Map();
  const getRolling = (name) => {
    let r = rollingMap.get(name);
    if (!r) {
      r = {
        homeAttack: 1,
        homeDefense: 1,
        awayAttack: 1,
        awayDefense: 1,
        xgHistory: [],
        lastDate: null
      };
      rollingMap.set(name, r);
    }
    return r;
  };
  const finishedMatches = [];
  allHistory.forEach((rec) => {
    const homeTeam = getOrCreateTeam(liveTeamsMap, rec.homeTeam, rec.league, seedMap);
    const awayTeam = getOrCreateTeam(liveTeamsMap, rec.awayTeam, rec.league, seedMap);
    const hRoll = getRolling(homeTeam.name);
    const aRoll = getRolling(awayTeam.name);
    const hRestDays = computeDaysBetween(hRoll.lastDate, rec.date, 7);
    const aRestDays = computeDaysBetween(aRoll.lastDate, rec.date, 7);
    const hXG5 = hRoll.xgHistory.length > 0 ? Math.round(hRoll.xgHistory.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, hRoll.xgHistory.length) * 100) / 100 : 1.35;
    const aXG5 = aRoll.xgHistory.length > 0 ? Math.round(aRoll.xgHistory.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, aRoll.xgHistory.length) * 100) / 100 : 1.15;
    const restAdvHome = hRestDays <= 3 ? 0.94 : 1;
    const restAdvAway = aRestDays <= 3 ? 0.93 : 1;
    const sim = simulateMatch(
      {
        homeTeam: homeTeam.name,
        awayTeam: awayTeam.name,
        homeElo: homeTeam.elo,
        awayElo: awayTeam.elo,
        homeFormWeight: getFormMultiplier(homeTeam.form) * (0.7 + 0.3 * hRoll.homeAttack * aRoll.awayDefense) * restAdvHome,
        awayFormWeight: getFormMultiplier(awayTeam.form) * (0.7 + 0.3 * aRoll.awayAttack * hRoll.homeDefense) * restAdvAway,
        homeAdvantage: 0.35
      },
      liveTeamsMap
    );
    const outcomePred = sim.homeWinProb >= sim.awayWinProb && sim.homeWinProb >= sim.drawProb ? 1 : sim.awayWinProb >= sim.homeWinProb && sim.awayWinProb >= sim.drawProb ? 3 : 2;
    const top1 = sim.topScores[0]?.score ?? `${Math.round(sim.expectedHomeGoals)}-${Math.round(sim.expectedAwayGoals)}`;
    const top2 = sim.topScores[1]?.score ?? top1;
    const deterministicId = `sd_hist_${season}_${slugifyIdPart(rec.leagueKey)}_${rec.date}_${slugifyIdPart(homeTeam.name)}_vs_${slugifyIdPart(awayTeam.name)}`;
    finishedMatches.push({
      id: deterministicId,
      date: rec.date,
      league: rec.league,
      homeTeam: homeTeam.name,
      awayTeam: awayTeam.name,
      homeGoalsPred: sim.expectedHomeGoals,
      awayGoalsPred: sim.expectedAwayGoals,
      scorePred1: top1,
      scorePred2: top2,
      homeGoalsPredRounded: Math.round(sim.expectedHomeGoals),
      awayGoalsPredRounded: Math.round(sim.expectedAwayGoals),
      outcomePred,
      realHomeGoals: rec.homeGoals,
      realAwayGoals: rec.awayGoals,
      realScore: `${rec.homeGoals}-${rec.awayGoals}`,
      status: "FINISHED",
      source: "soccerdata:MatchHistory",
      oddsSource: rec.odds.source,
      realXG: rec.homeXG !== null || rec.awayXG !== null ? { home: rec.homeXG, away: rec.awayXG } : void 0,
      matchStats: {
        homeShots: rec.homeShots,
        awayShots: rec.awayShots,
        homeShotsOnTarget: rec.homeShotsOnTarget,
        awayShotsOnTarget: rec.awayShotsOnTarget,
        homeCorners: rec.homeCorners,
        awayCorners: rec.awayCorners,
        referee: rec.referee
      },
      odds: {
        home: rec.odds.home,
        draw: rec.odds.draw,
        away: rec.odds.away
      },
      probabilities: {
        homeWin: sim.homeWinProb,
        draw: sim.drawProb,
        awayWin: sim.awayWinProb,
        over25: sim.overUnder.over25,
        btts: sim.btts.yes
      },
      pillarContext: {
        homeRestDays: hRestDays,
        awayRestDays: aRestDays,
        homeXG5: hXG5,
        awayXG5: aXG5,
        homeAttack: Math.round(hRoll.homeAttack * 100) / 100,
        homeDefense: Math.round(hRoll.homeDefense * 100) / 100,
        awayAttack: Math.round(aRoll.awayAttack * 100) / 100,
        awayDefense: Math.round(aRoll.awayDefense * 100) / 100,
        stakes: "STANDARD"
      }
    });
    const matchHomeXG = deriveProxyXG(rec.homeGoals, rec.homeXG, rec.homeShots, rec.homeShotsOnTarget, 1.38);
    const matchAwayXG = deriveProxyXG(rec.awayGoals, rec.awayXG, rec.awayShots, rec.awayShotsOnTarget, 1.14);
    const alpha = 0.14;
    hRoll.homeAttack = Math.max(0.55, Math.min(1.85, (1 - alpha) * hRoll.homeAttack + alpha * (matchHomeXG / 1.38)));
    hRoll.homeDefense = Math.max(0.55, Math.min(1.85, (1 - alpha) * hRoll.homeDefense + alpha * (matchAwayXG / 1.14)));
    aRoll.awayAttack = Math.max(0.55, Math.min(1.85, (1 - alpha) * aRoll.awayAttack + alpha * (matchAwayXG / 1.14)));
    aRoll.awayDefense = Math.max(0.55, Math.min(1.85, (1 - alpha) * aRoll.awayDefense + alpha * (matchHomeXG / 1.38)));
    hRoll.xgHistory.push(matchHomeXG);
    aRoll.xgHistory.push(matchAwayXG);
    hRoll.lastDate = rec.date;
    aRoll.lastDate = rec.date;
    homeTeam.matches += 1;
    awayTeam.matches += 1;
    homeTeam.goalsFor += rec.homeGoals;
    homeTeam.goalsAgainst += rec.awayGoals;
    awayTeam.goalsFor += rec.awayGoals;
    awayTeam.goalsAgainst += rec.homeGoals;
    let homeScore = 0.5;
    let awayScore = 0.5;
    if (rec.homeGoals > rec.awayGoals) {
      homeScore = 1;
      awayScore = 0;
      homeTeam.wins += 1;
      awayTeam.losses += 1;
      homeTeam.form.push("W");
      awayTeam.form.push("L");
    } else if (rec.homeGoals < rec.awayGoals) {
      homeScore = 0;
      awayScore = 1;
      awayTeam.wins += 1;
      homeTeam.losses += 1;
      homeTeam.form.push("L");
      awayTeam.form.push("W");
    } else {
      homeTeam.draws += 1;
      awayTeam.draws += 1;
      homeTeam.form.push("D");
      awayTeam.form.push("D");
    }
    if (homeTeam.form.length > 5) homeTeam.form = homeTeam.form.slice(-5);
    if (awayTeam.form.length > 5) awayTeam.form = awayTeam.form.slice(-5);
    const expHome = calculateEloExpectedScore(homeTeam.elo, awayTeam.elo);
    const expAway = 1 - expHome;
    homeTeam.elo = Math.round(homeTeam.elo + K_FACTOR * (homeScore - expHome));
    awayTeam.elo = Math.round(awayTeam.elo + K_FACTOR * (awayScore - expAway));
  });
  const seenFinishedKeys = new Set(
    finishedMatches.map((m) => `${m.date}|${m.homeTeam}|${m.awayTeam}`)
  );
  const espnMatches = [];
  allUpcoming.forEach((fix, idx) => {
    const homeTeam = getOrCreateTeam(liveTeamsMap, fix.homeTeam, fix.league, seedMap);
    const awayTeam = getOrCreateTeam(liveTeamsMap, fix.awayTeam, fix.league, seedMap);
    const dedupKey = `${fix.date}|${homeTeam.name}|${awayTeam.name}`;
    const isFinished = fix.state === "post" && fix.homeGoals !== null && fix.awayGoals !== null;
    if (isFinished && seenFinishedKeys.has(dedupKey)) {
      return;
    }
    const hRoll = getRolling(homeTeam.name);
    const aRoll = getRolling(awayTeam.name);
    const hRestDays = computeDaysBetween(hRoll.lastDate, fix.date, 7);
    const aRestDays = computeDaysBetween(aRoll.lastDate, fix.date, 7);
    const hXG5 = hRoll.xgHistory.length > 0 ? Math.round(hRoll.xgHistory.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, hRoll.xgHistory.length) * 100) / 100 : 1.35;
    const aXG5 = aRoll.xgHistory.length > 0 ? Math.round(aRoll.xgHistory.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, aRoll.xgHistory.length) * 100) / 100 : 1.15;
    const sim = simulateMatch(
      {
        homeTeam: homeTeam.name,
        awayTeam: awayTeam.name,
        homeElo: homeTeam.elo,
        awayElo: awayTeam.elo,
        homeFormWeight: getFormMultiplier(homeTeam.form) * (0.7 + 0.3 * hRoll.homeAttack * aRoll.awayDefense) * (hRestDays <= 3 ? 0.94 : 1),
        awayFormWeight: getFormMultiplier(awayTeam.form) * (0.7 + 0.3 * aRoll.awayAttack * hRoll.homeDefense) * (aRestDays <= 3 ? 0.93 : 1),
        homeAdvantage: 0.35
      },
      liveTeamsMap
    );
    const outcomePred = sim.homeWinProb >= sim.awayWinProb && sim.homeWinProb >= sim.drawProb ? 1 : sim.awayWinProb >= sim.homeWinProb && sim.awayWinProb >= sim.drawProb ? 3 : 2;
    const top1 = sim.topScores[0]?.score ?? `${Math.round(sim.expectedHomeGoals)}-${Math.round(sim.expectedAwayGoals)}`;
    const top2 = sim.topScores[1]?.score ?? top1;
    espnMatches.push({
      id: `sd_espn_${fix.espnId || idx + 1}`,
      date: fix.date,
      kickoffIso: fix.kickoffIso,
      matchState: fix.state,
      league: fix.league,
      homeTeam: homeTeam.name,
      awayTeam: awayTeam.name,
      homeGoalsPred: sim.expectedHomeGoals,
      awayGoalsPred: sim.expectedAwayGoals,
      scorePred1: top1,
      scorePred2: top2,
      homeGoalsPredRounded: Math.round(sim.expectedHomeGoals),
      awayGoalsPredRounded: Math.round(sim.expectedAwayGoals),
      outcomePred,
      realHomeGoals: isFinished ? fix.homeGoals : null,
      realAwayGoals: isFinished ? fix.awayGoals : null,
      realScore: isFinished ? `${fix.homeGoals}-${fix.awayGoals}` : null,
      status: isFinished ? "FINISHED" : "UPCOMING",
      source: "soccerdata:ESPN",
      oddsSource: "Model Fair + 5% Vig",
      venue: fix.venue,
      odds: {
        home: Math.round(sim.fairOdds.home * 0.95 * 100) / 100,
        draw: Math.round(sim.fairOdds.draw * 0.95 * 100) / 100,
        away: Math.round(sim.fairOdds.away * 0.95 * 100) / 100
      },
      probabilities: {
        homeWin: sim.homeWinProb,
        draw: sim.drawProb,
        awayWin: sim.awayWinProb,
        over25: sim.overUnder.over25,
        btts: sim.btts.yes
      },
      pillarContext: {
        homeRestDays: hRestDays,
        awayRestDays: aRestDays,
        homeXG5: hXG5,
        awayXG5: aXG5,
        homeAttack: Math.round(hRoll.homeAttack * 100) / 100,
        homeDefense: Math.round(hRoll.homeDefense * 100) / 100,
        awayAttack: Math.round(aRoll.awayAttack * 100) / 100,
        awayDefense: Math.round(aRoll.awayDefense * 100) / 100,
        stakes: "STANDARD"
      }
    });
  });
  espnMatches.sort((a, b) => (a.kickoffIso || a.date).localeCompare(b.kickoffIso || b.date));
  finishedMatches.sort((a, b) => b.date.localeCompare(a.date));
  const upcomingMatches = espnMatches.filter((m) => m.status === "UPCOMING");
  const combinedMatches = [...espnMatches, ...finishedMatches];
  const updatedTeams = Array.from(liveTeamsMap.values()).sort((a, b) => b.elo - a.elo);
  return {
    syncedAt: (/* @__PURE__ */ new Date()).toISOString(),
    season,
    leaguesSynced: targetLeagues.map((l) => l.key),
    finishedMatchesCount: finishedMatches.length,
    upcomingFixturesCount: upcomingMatches.length,
    teamsUpdatedCount: updatedTeams.length,
    cacheHits: soccerDataCache.hits - hitsBefore,
    cacheMisses: soccerDataCache.misses - missesBefore,
    matches: combinedMatches,
    teams: updatedTeams,
    errors
  };
}

// src/utils/trackerEngine.ts
function getCurrentWeekMondayIsoDate(refDateStr) {
  const ref = refDateStr ? /* @__PURE__ */ new Date(refDateStr + "T12:00:00Z") : /* @__PURE__ */ new Date();
  const dayOfWeek = ref.getUTCDay();
  const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const monday = new Date(ref);
  monday.setUTCDate(ref.getUTCDate() - diffToMonday);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" }).format(monday);
}
function createEmptyLedger(startDate) {
  return {
    startDate: startDate || getCurrentWeekMondayIsoDate(),
    lastUpdated: (/* @__PURE__ */ new Date()).toISOString(),
    picks: [],
    slips: []
  };
}
function outcomeMarketForMatch(m) {
  return m.outcomePred === 1 ? "HOME_WIN" : m.outcomePred === 2 ? "DRAW" : "AWAY_WIN";
}
function findMatchingMatch(matchMap, ref) {
  const byId = matchMap.get(ref.matchId);
  if (byId && byId.homeTeam === ref.homeTeam && byId.awayTeam === ref.awayTeam && byId.date === ref.date) {
    return byId;
  }
  return matchMap.get(`${ref.date}|${ref.homeTeam}|${ref.awayTeam}`);
}
function settleLegAgainstMatches(leg, matchMap) {
  const m = findMatchingMatch(matchMap, leg);
  if (!m) return leg;
  if (m.status === "FINISHED" && m.realHomeGoals !== null && m.realAwayGoals !== null) {
    return {
      ...leg,
      status: "FINISHED",
      realHomeGoals: m.realHomeGoals,
      realAwayGoals: m.realAwayGoals,
      realScore: m.realScore ?? `${m.realHomeGoals}-${m.realAwayGoals}`
    };
  }
  return leg;
}
function evaluateSlipSettlement(slip) {
  const { mode, stake, legs } = slip;
  if (legs.length === 0) return { status: "PENDING", settledReturn: 0 };
  const results = legs.map(evaluateLegResult);
  if (mode === "PARLAY") {
    if (results.includes("LOST")) return { status: "LOST", settledReturn: 0 };
    if (results.every((r) => r === "WON")) {
      const totalOdds = legs.reduce((acc, l) => acc * l.odds, 1);
      return { status: "WON", settledReturn: Math.round(stake * totalOdds * 100) / 100 };
    }
    return { status: "PENDING", settledReturn: 0 };
  }
  if (mode === "SINGLES") {
    let ret2 = 0;
    let anyPending2 = false;
    legs.forEach((leg, i) => {
      if (results[i] === "WON") ret2 += stake * leg.odds;
      if (results[i] === "PENDING") anyPending2 = true;
    });
    return {
      status: anyPending2 ? "PENDING" : ret2 > 0 ? "WON" : "LOST",
      settledReturn: Math.round(ret2 * 100) / 100
    };
  }
  let ret = 0;
  let anyPending = false;
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) {
      if (results[i] === "WON" && results[j] === "WON") {
        ret += stake * legs[i].odds * legs[j].odds;
      }
      if (results[i] === "PENDING" || results[j] === "PENDING") {
        anyPending = true;
      }
    }
  }
  return {
    status: anyPending ? "PENDING" : ret > 0 ? "WON" : "LOST",
    settledReturn: Math.round(ret * 100) / 100
  };
}
function getNaturalPickKey(pick) {
  return `${pick.date}|${pick.league}|${pick.homeTeam}|${pick.awayTeam}__${pick.category}`;
}
function reconcileTrackerLedger(inputLedger, matches) {
  const currentMonday = getCurrentWeekMondayIsoDate();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const matchMap = /* @__PURE__ */ new Map();
  for (const m of matches) {
    matchMap.set(m.id, m);
    matchMap.set(`${m.date}|${m.homeTeam}|${m.awayTeam}`, m);
  }
  const picksByNaturalKey = /* @__PURE__ */ new Map();
  for (const existing of inputLedger.picks) {
    if (/^sd_hist_\d+_\d+$/.test(existing.matchId)) {
      continue;
    }
    const nKey = getNaturalPickKey(existing);
    if (!picksByNaturalKey.has(nKey)) {
      picksByNaturalKey.set(nKey, { ...existing });
    }
  }
  let earliestDate = inputLedger.startDate || currentMonday;
  for (const m of matches) {
    const isSettledMatch = m.status === "FINISHED" && m.realHomeGoals !== null && m.realAwayGoals !== null;
    if (!isSettledMatch && m.status !== "UPCOMING" && m.date < currentMonday) {
      continue;
    }
    if (m.date && m.date < earliestDate) {
      earliestDate = m.date;
    }
    const lockNaturalKey = `${m.date}|${m.league}|${m.homeTeam}|${m.awayTeam}__LOCK_PICK`;
    const lockId = `${m.id}__LOCK_PICK`;
    const existingLock = picksByNaturalKey.get(lockNaturalKey);
    if (!existingLock) {
      const generated = generateBestLockSlip([m], {
        tier: "BANKER",
        legCount: 1,
        allowedMarkets: ["OVER_15", "UNDER_35", "DC_1X", "DC_X2"],
        scope: "ALL"
      });
      const leg = generated.slipLegs[0] ?? buildLegFromMatch(m, "OVER_15");
      picksByNaturalKey.set(lockNaturalKey, {
        id: lockId,
        matchId: m.id,
        date: m.date,
        kickoffIso: m.kickoffIso,
        league: m.league,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        category: "LOCK_PICK",
        market: leg.market,
        label: leg.label,
        odds: leg.odds,
        modelProb: leg.modelProb,
        reason: leg.reason,
        safetyTier: leg.safetyTier,
        result: "PENDING",
        realHomeGoals: m.realHomeGoals,
        realAwayGoals: m.realAwayGoals,
        realScore: m.realScore,
        createdAt: nowIso
      });
    } else if (existingLock.matchId !== m.id) {
      picksByNaturalKey.set(lockNaturalKey, {
        ...existingLock,
        id: lockId,
        matchId: m.id,
        kickoffIso: existingLock.kickoffIso || m.kickoffIso
      });
    }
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
        category: "OUTCOME_1X2",
        market: leg.market,
        label: leg.label,
        odds: leg.odds,
        modelProb: leg.modelProb,
        reason: `Model outcome forecast (${leg.modelProb}% certainty).`,
        safetyTier: leg.safetyTier,
        result: "PENDING",
        realHomeGoals: m.realHomeGoals,
        realAwayGoals: m.realAwayGoals,
        realScore: m.realScore,
        createdAt: nowIso
      });
    } else if (existingOutcome.matchId !== m.id) {
      picksByNaturalKey.set(outcomeNaturalKey, {
        ...existingOutcome,
        id: outcomeId,
        matchId: m.id,
        kickoffIso: existingOutcome.kickoffIso || m.kickoffIso
      });
    }
  }
  const reconciledPicks = [];
  for (const pick of picksByNaturalKey.values()) {
    const matched = findMatchingMatch(matchMap, pick);
    if (matched && matched.status === "FINISHED" && matched.realHomeGoals !== null && matched.realAwayGoals !== null) {
      const syntheticLeg = {
        matchId: pick.matchId,
        date: pick.date,
        league: pick.league,
        homeTeam: pick.homeTeam,
        awayTeam: pick.awayTeam,
        market: pick.market,
        label: pick.label,
        odds: pick.odds,
        modelProb: pick.modelProb,
        status: "FINISHED",
        realHomeGoals: matched.realHomeGoals,
        realAwayGoals: matched.realAwayGoals,
        realScore: matched.realScore ?? `${matched.realHomeGoals}-${matched.realAwayGoals}`
      };
      const result = evaluateLegResult(syntheticLeg);
      reconciledPicks.push({
        ...pick,
        kickoffIso: pick.kickoffIso || matched.kickoffIso,
        result,
        realHomeGoals: matched.realHomeGoals,
        realAwayGoals: matched.realAwayGoals,
        realScore: syntheticLeg.realScore,
        settledAt: pick.settledAt || nowIso
      });
    } else if (pick.realHomeGoals !== null && pick.realAwayGoals !== null && pick.result !== "PENDING") {
      reconciledPicks.push(pick);
    } else {
      reconciledPicks.push({
        ...pick,
        kickoffIso: pick.kickoffIso || matched?.kickoffIso
      });
    }
  }
  reconciledPicks.sort(
    (a, b) => (b.kickoffIso || b.date).localeCompare(a.kickoffIso || a.date) || a.id.localeCompare(b.id)
  );
  const reconciledSlips = [];
  for (const slip of inputLedger.slips) {
    const validLegs = slip.legs.map((l) => settleLegAgainstMatches(l, matchMap));
    if (validLegs.length === 0) continue;
    const settled = evaluateSlipSettlement({
      mode: slip.mode,
      stake: slip.stake,
      legs: validLegs
    });
    reconciledSlips.push({
      ...slip,
      legs: validLegs,
      status: settled.status,
      settledReturn: settled.settledReturn
    });
  }
  return {
    startDate: earliestDate,
    lastUpdated: nowIso,
    picks: reconciledPicks,
    slips: reconciledSlips
  };
}
function addSlipToLedger(ledger, input) {
  const validLegs = input.legs;
  if (validLegs.length === 0) {
    return { ledger, added: false, skippedPastCount: 0 };
  }
  const settled = evaluateSlipSettlement({
    mode: input.mode,
    stake: input.stake,
    legs: validLegs
  });
  const newSlip = {
    id: `trk_slip_${Date.now()}`,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    mode: input.mode,
    stake: input.stake,
    totalOdds: input.totalOdds,
    potentialPayout: input.potentialPayout,
    legs: validLegs,
    status: settled.status,
    settledReturn: settled.settledReturn
  };
  return {
    ledger: {
      ...ledger,
      lastUpdated: (/* @__PURE__ */ new Date()).toISOString(),
      slips: [newSlip, ...ledger.slips]
    },
    added: true,
    skippedPastCount: 0
  };
}

// src/services/footballDataService.ts
import fs from "fs";
import path from "path";

// src/data/teamCrests.json
var teamCrests_default = {
  "afc bournemouth": "https://a.espncdn.com/i/teamlogos/soccer/500/349.png",
  bournemouth: "https://a.espncdn.com/i/teamlogos/soccer/500/349.png",
  bou: "https://a.espncdn.com/i/teamlogos/soccer/500/349.png",
  arsenal: "https://a.espncdn.com/i/teamlogos/soccer/500/359.png",
  ars: "https://a.espncdn.com/i/teamlogos/soccer/500/359.png",
  "aston villa": "https://a.espncdn.com/i/teamlogos/soccer/500/362.png",
  avl: "https://a.espncdn.com/i/teamlogos/soccer/500/362.png",
  brentford: "https://a.espncdn.com/i/teamlogos/soccer/500/337.png",
  bre: "https://a.espncdn.com/i/teamlogos/soccer/500/337.png",
  "brighton & hove albion": "https://a.espncdn.com/i/teamlogos/soccer/500/331.png",
  brighton: "https://a.espncdn.com/i/teamlogos/soccer/500/331.png",
  bha: "https://a.espncdn.com/i/teamlogos/soccer/500/331.png",
  chelsea: "https://a.espncdn.com/i/teamlogos/soccer/500/363.png",
  che: "https://a.espncdn.com/i/teamlogos/soccer/500/363.png",
  "coventry city": "https://a.espncdn.com/i/teamlogos/soccer/500/388.png",
  coventry: "https://a.espncdn.com/i/teamlogos/soccer/500/388.png",
  cov: "https://a.espncdn.com/i/teamlogos/soccer/500/388.png",
  "crystal palace": "https://a.espncdn.com/i/teamlogos/soccer/500/384.png",
  "c palace": "https://a.espncdn.com/i/teamlogos/soccer/500/384.png",
  cry: "https://a.espncdn.com/i/teamlogos/soccer/500/384.png",
  everton: "https://a.espncdn.com/i/teamlogos/soccer/500/368.png",
  eve: "https://a.espncdn.com/i/teamlogos/soccer/500/368.png",
  fulham: "https://a.espncdn.com/i/teamlogos/soccer/500/370.png",
  ful: "https://a.espncdn.com/i/teamlogos/soccer/500/370.png",
  "hull city": "https://a.espncdn.com/i/teamlogos/soccer/500/306.png",
  hull: "https://a.espncdn.com/i/teamlogos/soccer/500/306.png",
  hul: "https://a.espncdn.com/i/teamlogos/soccer/500/306.png",
  "ipswich town": "https://a.espncdn.com/i/teamlogos/soccer/500/373.png",
  ipswich: "https://a.espncdn.com/i/teamlogos/soccer/500/373.png",
  ips: "https://a.espncdn.com/i/teamlogos/soccer/500/373.png",
  "leeds united": "https://a.espncdn.com/i/teamlogos/soccer/500/357.png",
  leeds: "https://a.espncdn.com/i/teamlogos/soccer/500/357.png",
  lee: "https://a.espncdn.com/i/teamlogos/soccer/500/357.png",
  liverpool: "https://a.espncdn.com/i/teamlogos/soccer/500/364.png",
  liv: "https://a.espncdn.com/i/teamlogos/soccer/500/364.png",
  "manchester city": "https://a.espncdn.com/i/teamlogos/soccer/500/382.png",
  "man city": "https://a.espncdn.com/i/teamlogos/soccer/500/382.png",
  mnc: "https://a.espncdn.com/i/teamlogos/soccer/500/382.png",
  "manchester united": "https://a.espncdn.com/i/teamlogos/soccer/500/360.png",
  "man utd": "https://a.espncdn.com/i/teamlogos/soccer/500/360.png",
  man: "https://a.espncdn.com/i/teamlogos/soccer/500/360.png",
  "newcastle united": "https://a.espncdn.com/i/teamlogos/soccer/500/361.png",
  newcastle: "https://a.espncdn.com/i/teamlogos/soccer/500/361.png",
  new: "https://a.espncdn.com/i/teamlogos/soccer/500/361.png",
  "nottingham forest": "https://a.espncdn.com/i/teamlogos/soccer/500/393.png",
  "nottm forest": "https://a.espncdn.com/i/teamlogos/soccer/500/393.png",
  nfo: "https://a.espncdn.com/i/teamlogos/soccer/500/393.png",
  sunderland: "https://a.espncdn.com/i/teamlogos/soccer/500/366.png",
  sun: "https://a.espncdn.com/i/teamlogos/soccer/500/366.png",
  "tottenham hotspur": "https://a.espncdn.com/i/teamlogos/soccer/500/367.png",
  spurs: "https://a.espncdn.com/i/teamlogos/soccer/500/367.png",
  tot: "https://a.espncdn.com/i/teamlogos/soccer/500/367.png",
  "birmingham city": "https://a.espncdn.com/i/teamlogos/soccer/500/392.png",
  birmingham: "https://a.espncdn.com/i/teamlogos/soccer/500/392.png",
  bir: "https://a.espncdn.com/i/teamlogos/soccer/500/392.png",
  "blackburn rovers": "https://a.espncdn.com/i/teamlogos/soccer/500/365.png",
  blackburn: "https://a.espncdn.com/i/teamlogos/soccer/500/365.png",
  blk: "https://a.espncdn.com/i/teamlogos/soccer/500/365.png",
  "bolton wanderers": "https://a.espncdn.com/i/teamlogos/soccer/500/358.png",
  bolton: "https://a.espncdn.com/i/teamlogos/soccer/500/358.png",
  bol: "https://a.espncdn.com/i/teamlogos/soccer/500/358.png",
  "bristol city": "https://a.espncdn.com/i/teamlogos/soccer/500/333.png",
  brc: "https://a.espncdn.com/i/teamlogos/soccer/500/333.png",
  burnley: "https://a.espncdn.com/i/teamlogos/soccer/500/379.png",
  bur: "https://a.espncdn.com/i/teamlogos/soccer/500/379.png",
  "cardiff city": "https://a.espncdn.com/i/teamlogos/soccer/500/347.png",
  cardiff: "https://a.espncdn.com/i/teamlogos/soccer/500/347.png",
  car: "https://a.espncdn.com/i/teamlogos/soccer/500/347.png",
  "charlton athletic": "https://a.espncdn.com/i/teamlogos/soccer/500/372.png",
  charlton: "https://a.espncdn.com/i/teamlogos/soccer/500/372.png",
  cha: "https://a.espncdn.com/i/teamlogos/soccer/500/372.png",
  "derby county": "https://a.espncdn.com/i/teamlogos/soccer/500/374.png",
  derby: "https://a.espncdn.com/i/teamlogos/soccer/500/374.png",
  der: "https://a.espncdn.com/i/teamlogos/soccer/500/374.png",
  "lincoln city": "https://a.espncdn.com/i/teamlogos/soccer/500/314.png",
  lcn: "https://a.espncdn.com/i/teamlogos/soccer/500/314.png",
  middlesbrough: "https://a.espncdn.com/i/teamlogos/soccer/500/369.png",
  boro: "https://a.espncdn.com/i/teamlogos/soccer/500/369.png",
  mid: "https://a.espncdn.com/i/teamlogos/soccer/500/369.png",
  millwall: "https://a.espncdn.com/i/teamlogos/soccer/500/391.png",
  mil: "https://a.espncdn.com/i/teamlogos/soccer/500/391.png",
  "norwich city": "https://a.espncdn.com/i/teamlogos/soccer/500/381.png",
  nor: "https://a.espncdn.com/i/teamlogos/soccer/500/381.png",
  portsmouth: "https://a.espncdn.com/i/teamlogos/soccer/500/385.png",
  por: "https://a.espncdn.com/i/teamlogos/soccer/500/385.png",
  "preston north end": "https://a.espncdn.com/i/teamlogos/soccer/500/394.png",
  preston: "https://a.espncdn.com/i/teamlogos/soccer/500/394.png",
  pne: "https://a.espncdn.com/i/teamlogos/soccer/500/394.png",
  "queens park rangers": "https://a.espncdn.com/i/teamlogos/soccer/500/334.png",
  qpr: "https://a.espncdn.com/i/teamlogos/soccer/500/334.png",
  "sheffield united": "https://a.espncdn.com/i/teamlogos/soccer/500/398.png",
  "sheffield utd": "https://a.espncdn.com/i/teamlogos/soccer/500/398.png",
  shu: "https://a.espncdn.com/i/teamlogos/soccer/500/398.png",
  southampton: "https://a.espncdn.com/i/teamlogos/soccer/500/376.png",
  sou: "https://a.espncdn.com/i/teamlogos/soccer/500/376.png",
  "stoke city": "https://a.espncdn.com/i/teamlogos/soccer/500/336.png",
  stoke: "https://a.espncdn.com/i/teamlogos/soccer/500/336.png",
  stk: "https://a.espncdn.com/i/teamlogos/soccer/500/336.png",
  "swansea city": "https://a.espncdn.com/i/teamlogos/soccer/500/318.png",
  swansea: "https://a.espncdn.com/i/teamlogos/soccer/500/318.png",
  swa: "https://a.espncdn.com/i/teamlogos/soccer/500/318.png",
  watford: "https://a.espncdn.com/i/teamlogos/soccer/500/395.png",
  wat: "https://a.espncdn.com/i/teamlogos/soccer/500/395.png",
  "west bromwich albion": "https://a.espncdn.com/i/teamlogos/soccer/500/383.png",
  "west brom": "https://a.espncdn.com/i/teamlogos/soccer/500/383.png",
  wba: "https://a.espncdn.com/i/teamlogos/soccer/500/383.png",
  "west ham united": "https://a.espncdn.com/i/teamlogos/soccer/500/371.png",
  "west ham": "https://a.espncdn.com/i/teamlogos/soccer/500/371.png",
  whu: "https://a.espncdn.com/i/teamlogos/soccer/500/371.png",
  "wolverhampton wanderers": "https://a.espncdn.com/i/teamlogos/soccer/500/380.png",
  wolves: "https://a.espncdn.com/i/teamlogos/soccer/500/380.png",
  wol: "https://a.espncdn.com/i/teamlogos/soccer/500/380.png",
  wrexham: "https://a.espncdn.com/i/teamlogos/soccer/500/352.png",
  wxm: "https://a.espncdn.com/i/teamlogos/soccer/500/352.png",
  alav\u00E9s: "https://a.espncdn.com/i/teamlogos/soccer/500/96.png",
  ala: "https://a.espncdn.com/i/teamlogos/soccer/500/96.png",
  "athletic club": "https://a.espncdn.com/i/teamlogos/soccer/500/93.png",
  athletic: "https://a.espncdn.com/i/teamlogos/soccer/500/93.png",
  ath: "https://a.espncdn.com/i/teamlogos/soccer/500/93.png",
  "atl\xE9tico madrid": "https://a.espncdn.com/i/teamlogos/soccer/500/1068.png",
  atl\u00E9tico: "https://a.espncdn.com/i/teamlogos/soccer/500/1068.png",
  atm: "https://a.espncdn.com/i/teamlogos/soccer/500/1068.png",
  barcelona: "https://a.espncdn.com/i/teamlogos/soccer/500/83.png",
  bar: "https://a.espncdn.com/i/teamlogos/soccer/500/83.png",
  "celta vigo": "https://a.espncdn.com/i/teamlogos/soccer/500/85.png",
  cel: "https://a.espncdn.com/i/teamlogos/soccer/500/85.png",
  deportivo: "https://a.espncdn.com/i/teamlogos/soccer/500/90.png",
  dep: "https://a.espncdn.com/i/teamlogos/soccer/500/90.png",
  elche: "https://a.espncdn.com/i/teamlogos/soccer/500/3751.png",
  elc: "https://a.espncdn.com/i/teamlogos/soccer/500/3751.png",
  espanyol: "https://a.espncdn.com/i/teamlogos/soccer/500/88.png",
  esp: "https://a.espncdn.com/i/teamlogos/soccer/500/88.png",
  getafe: "https://a.espncdn.com/i/teamlogos/soccer/500/2922.png",
  get: "https://a.espncdn.com/i/teamlogos/soccer/500/2922.png",
  levante: "https://a.espncdn.com/i/teamlogos/soccer/500/1538.png",
  lev: "https://a.espncdn.com/i/teamlogos/soccer/500/1538.png",
  m\u00E1laga: "https://a.espncdn.com/i/teamlogos/soccer/500/99.png",
  mcf: "https://a.espncdn.com/i/teamlogos/soccer/500/99.png",
  osasuna: "https://a.espncdn.com/i/teamlogos/soccer/500/97.png",
  osa: "https://a.espncdn.com/i/teamlogos/soccer/500/97.png",
  "racing santander": "https://a.espncdn.com/i/teamlogos/soccer/500/87.png",
  racing: "https://a.espncdn.com/i/teamlogos/soccer/500/87.png",
  rac: "https://a.espncdn.com/i/teamlogos/soccer/500/87.png",
  "rayo vallecano": "https://a.espncdn.com/i/teamlogos/soccer/500/101.png",
  rayo: "https://a.espncdn.com/i/teamlogos/soccer/500/101.png",
  ray: "https://a.espncdn.com/i/teamlogos/soccer/500/101.png",
  "real betis": "https://a.espncdn.com/i/teamlogos/soccer/500/244.png",
  betis: "https://a.espncdn.com/i/teamlogos/soccer/500/244.png",
  bet: "https://a.espncdn.com/i/teamlogos/soccer/500/244.png",
  "real madrid": "https://a.espncdn.com/i/teamlogos/soccer/500/86.png",
  rma: "https://a.espncdn.com/i/teamlogos/soccer/500/86.png",
  "real sociedad": "https://a.espncdn.com/i/teamlogos/soccer/500/89.png",
  rso: "https://a.espncdn.com/i/teamlogos/soccer/500/89.png",
  sevilla: "https://a.espncdn.com/i/teamlogos/soccer/500/243.png",
  sev: "https://a.espncdn.com/i/teamlogos/soccer/500/243.png",
  valencia: "https://a.espncdn.com/i/teamlogos/soccer/500/94.png",
  val: "https://a.espncdn.com/i/teamlogos/soccer/500/94.png",
  villarreal: "https://a.espncdn.com/i/teamlogos/soccer/500/102.png",
  vil: "https://a.espncdn.com/i/teamlogos/soccer/500/102.png",
  albacete: "https://a.espncdn.com/i/teamlogos/soccer/500/2737.png",
  alb: "https://a.espncdn.com/i/teamlogos/soccer/500/2737.png",
  almer\u00EDa: "https://a.espncdn.com/i/teamlogos/soccer/500/6832.png",
  alm: "https://a.espncdn.com/i/teamlogos/soccer/500/6832.png",
  burgos: "https://a.espncdn.com/i/teamlogos/soccer/500/12597.png",
  "cd sabadell": "https://a.espncdn.com/i/teamlogos/soccer/500/11487.png",
  cds: "https://a.espncdn.com/i/teamlogos/soccer/500/11487.png",
  castell\u00F3n: "https://a.espncdn.com/i/teamlogos/soccer/500/4438.png",
  cas: "https://a.espncdn.com/i/teamlogos/soccer/500/4438.png",
  ceuta: "https://a.espncdn.com/i/teamlogos/soccer/500/5404.png",
  ceu: "https://a.espncdn.com/i/teamlogos/soccer/500/5404.png",
  c\u00E1diz: "https://a.espncdn.com/i/teamlogos/soccer/500/3842.png",
  cad: "https://a.espncdn.com/i/teamlogos/soccer/500/3842.png",
  c\u00F3rdoba: "https://a.espncdn.com/i/teamlogos/soccer/500/8447.png",
  cor: "https://a.espncdn.com/i/teamlogos/soccer/500/8447.png",
  eibar: "https://a.espncdn.com/i/teamlogos/soccer/500/3752.png",
  eib: "https://a.espncdn.com/i/teamlogos/soccer/500/3752.png",
  eldense: "https://a.espncdn.com/i/teamlogos/soccer/500/7320.png",
  eld: "https://a.espncdn.com/i/teamlogos/soccer/500/7320.png",
  "fc andorra": "https://a.espncdn.com/i/teamlogos/soccer/500/20179.png",
  and: "https://a.espncdn.com/i/teamlogos/soccer/500/20179.png",
  girona: "https://a.espncdn.com/i/teamlogos/soccer/500/9812.png",
  gir: "https://a.espncdn.com/i/teamlogos/soccer/500/9812.png",
  granada: "https://a.espncdn.com/i/teamlogos/soccer/500/3747.png",
  gra: "https://a.espncdn.com/i/teamlogos/soccer/500/3747.png",
  "las palmas": "https://a.espncdn.com/i/teamlogos/soccer/500/98.png",
  lpa: "https://a.espncdn.com/i/teamlogos/soccer/500/98.png",
  legan\u00E9s: "https://a.espncdn.com/i/teamlogos/soccer/500/17534.png",
  leg: "https://a.espncdn.com/i/teamlogos/soccer/500/17534.png",
  mallorca: "https://a.espncdn.com/i/teamlogos/soccer/500/84.png",
  mll: "https://a.espncdn.com/i/teamlogos/soccer/500/84.png",
  "rc celta fortuna": "https://a.espncdn.com/i/teamlogos/soccer/500/131858.png",
  "celta fortuna": "https://a.espncdn.com/i/teamlogos/soccer/500/131858.png",
  "real oviedo": "https://a.espncdn.com/i/teamlogos/soccer/500/92.png",
  ovi: "https://a.espncdn.com/i/teamlogos/soccer/500/92.png",
  "real sociedad ii": "https://a.espncdn.com/i/teamlogos/soccer/500/20983.png",
  rso2: "https://a.espncdn.com/i/teamlogos/soccer/500/20983.png",
  "real valladolid": "https://a.espncdn.com/i/teamlogos/soccer/500/95.png",
  valladolid: "https://a.espncdn.com/i/teamlogos/soccer/500/95.png",
  vll: "https://a.espncdn.com/i/teamlogos/soccer/500/95.png",
  "sporting gij\xF3n": "https://a.espncdn.com/i/teamlogos/soccer/500/3788.png",
  gij\u00F3n: "https://a.espncdn.com/i/teamlogos/soccer/500/3788.png",
  rsg: "https://a.espncdn.com/i/teamlogos/soccer/500/3788.png",
  tenerife: "https://a.espncdn.com/i/teamlogos/soccer/500/245.png",
  ten: "https://a.espncdn.com/i/teamlogos/soccer/500/245.png",
  "ac milan": "https://a.espncdn.com/i/teamlogos/soccer/500/103.png",
  milan: "https://a.espncdn.com/i/teamlogos/soccer/500/103.png",
  "as roma": "https://a.espncdn.com/i/teamlogos/soccer/500/104.png",
  roma: "https://a.espncdn.com/i/teamlogos/soccer/500/104.png",
  atalanta: "https://a.espncdn.com/i/teamlogos/soccer/500/105.png",
  ata: "https://a.espncdn.com/i/teamlogos/soccer/500/105.png",
  bologna: "https://a.espncdn.com/i/teamlogos/soccer/500/107.png",
  cagliari: "https://a.espncdn.com/i/teamlogos/soccer/500/2925.png",
  cag: "https://a.espncdn.com/i/teamlogos/soccer/500/2925.png",
  como: "https://a.espncdn.com/i/teamlogos/soccer/500/2572.png",
  fiorentina: "https://a.espncdn.com/i/teamlogos/soccer/500/109.png",
  fio: "https://a.espncdn.com/i/teamlogos/soccer/500/109.png",
  frosinone: "https://a.espncdn.com/i/teamlogos/soccer/500/4057.png",
  fro: "https://a.espncdn.com/i/teamlogos/soccer/500/4057.png",
  genoa: "https://a.espncdn.com/i/teamlogos/soccer/500/3263.png",
  gen: "https://a.espncdn.com/i/teamlogos/soccer/500/3263.png",
  internazionale: "https://a.espncdn.com/i/teamlogos/soccer/500/110.png",
  "inter milan": "https://a.espncdn.com/i/teamlogos/soccer/500/110.png",
  int: "https://a.espncdn.com/i/teamlogos/soccer/500/110.png",
  juventus: "https://a.espncdn.com/i/teamlogos/soccer/500/111.png",
  juv: "https://a.espncdn.com/i/teamlogos/soccer/500/111.png",
  lazio: "https://a.espncdn.com/i/teamlogos/soccer/500/112.png",
  laz: "https://a.espncdn.com/i/teamlogos/soccer/500/112.png",
  lecce: "https://a.espncdn.com/i/teamlogos/soccer/500/113.png",
  lec: "https://a.espncdn.com/i/teamlogos/soccer/500/113.png",
  monza: "https://a.espncdn.com/i/teamlogos/soccer/500/4007.png",
  mon: "https://a.espncdn.com/i/teamlogos/soccer/500/4007.png",
  napoli: "https://a.espncdn.com/i/teamlogos/soccer/500/114.png",
  nap: "https://a.espncdn.com/i/teamlogos/soccer/500/114.png",
  parma: "https://a.espncdn.com/i/teamlogos/soccer/500/115.png",
  par: "https://a.espncdn.com/i/teamlogos/soccer/500/115.png",
  sassuolo: "https://a.espncdn.com/i/teamlogos/soccer/500/3997.png",
  sas: "https://a.espncdn.com/i/teamlogos/soccer/500/3997.png",
  torino: "https://a.espncdn.com/i/teamlogos/soccer/500/239.png",
  tor: "https://a.espncdn.com/i/teamlogos/soccer/500/239.png",
  udinese: "https://a.espncdn.com/i/teamlogos/soccer/500/118.png",
  udi: "https://a.espncdn.com/i/teamlogos/soccer/500/118.png",
  venezia: "https://a.espncdn.com/i/teamlogos/soccer/500/17530.png",
  ven: "https://a.espncdn.com/i/teamlogos/soccer/500/17530.png",
  arezzo: "https://a.espncdn.com/i/teamlogos/soccer/500/3345.png",
  are: "https://a.espncdn.com/i/teamlogos/soccer/500/3345.png",
  ascoli: "https://a.espncdn.com/i/teamlogos/soccer/500/3346.png",
  asc: "https://a.espncdn.com/i/teamlogos/soccer/500/3346.png",
  benevento: "https://a.espncdn.com/i/teamlogos/soccer/500/4059.png",
  ben: "https://a.espncdn.com/i/teamlogos/soccer/500/4059.png",
  carrarese: "https://a.espncdn.com/i/teamlogos/soccer/500/3988.png",
  catanzaro: "https://a.espncdn.com/i/teamlogos/soccer/500/3257.png",
  cat: "https://a.espncdn.com/i/teamlogos/soccer/500/3257.png",
  cesena: "https://a.espncdn.com/i/teamlogos/soccer/500/3337.png",
  ces: "https://a.espncdn.com/i/teamlogos/soccer/500/3337.png",
  cremonese: "https://a.espncdn.com/i/teamlogos/soccer/500/4050.png",
  cre: "https://a.espncdn.com/i/teamlogos/soccer/500/4050.png",
  empoli: "https://a.espncdn.com/i/teamlogos/soccer/500/2574.png",
  emp: "https://a.espncdn.com/i/teamlogos/soccer/500/2574.png",
  "hellas verona": "https://a.espncdn.com/i/teamlogos/soccer/500/119.png",
  verona: "https://a.espncdn.com/i/teamlogos/soccer/500/119.png",
  ver: "https://a.espncdn.com/i/teamlogos/soccer/500/119.png",
  "juve stabia": "https://a.espncdn.com/i/teamlogos/soccer/500/3975.png",
  jvs: "https://a.espncdn.com/i/teamlogos/soccer/500/3975.png",
  mantova: "https://a.espncdn.com/i/teamlogos/soccer/500/3991.png",
  modena: "https://a.espncdn.com/i/teamlogos/soccer/500/2573.png",
  mod: "https://a.espncdn.com/i/teamlogos/soccer/500/2573.png",
  padova: "https://a.espncdn.com/i/teamlogos/soccer/500/3952.png",
  pad: "https://a.espncdn.com/i/teamlogos/soccer/500/3952.png",
  palermo: "https://a.espncdn.com/i/teamlogos/soccer/500/2923.png",
  pal: "https://a.espncdn.com/i/teamlogos/soccer/500/2923.png",
  pisa: "https://a.espncdn.com/i/teamlogos/soccer/500/3956.png",
  pis: "https://a.espncdn.com/i/teamlogos/soccer/500/3956.png",
  sampdoria: "https://a.espncdn.com/i/teamlogos/soccer/500/2734.png",
  sam: "https://a.espncdn.com/i/teamlogos/soccer/500/2734.png",
  sudtirol: "https://a.espncdn.com/i/teamlogos/soccer/500/11139.png",
  sud: "https://a.espncdn.com/i/teamlogos/soccer/500/11139.png",
  "us avellino": "https://a.espncdn.com/i/teamlogos/soccer/500/4055.png",
  avellino: "https://a.espncdn.com/i/teamlogos/soccer/500/4055.png",
  ave: "https://a.espncdn.com/i/teamlogos/soccer/500/4055.png",
  vicenza: "https://a.espncdn.com/i/teamlogos/soccer/500/120.png",
  vic: "https://a.espncdn.com/i/teamlogos/soccer/500/120.png",
  "virtus entella": "https://a.espncdn.com/i/teamlogos/soccer/500/11137.png",
  ent: "https://a.espncdn.com/i/teamlogos/soccer/500/11137.png",
  "1. fc union berlin": "https://a.espncdn.com/i/teamlogos/soccer/500/598.png",
  "union berlin": "https://a.espncdn.com/i/teamlogos/soccer/500/598.png",
  fcu: "https://a.espncdn.com/i/teamlogos/soccer/500/598.png",
  "bayer leverkusen": "https://a.espncdn.com/i/teamlogos/soccer/500/131.png",
  leverkusen: "https://a.espncdn.com/i/teamlogos/soccer/500/131.png",
  b04: "https://a.espncdn.com/i/teamlogos/soccer/500/131.png",
  "bayern munich": "https://a.espncdn.com/i/teamlogos/soccer/500/132.png",
  bayern: "https://a.espncdn.com/i/teamlogos/soccer/500/132.png",
  mun: "https://a.espncdn.com/i/teamlogos/soccer/500/132.png",
  "borussia dortmund": "https://a.espncdn.com/i/teamlogos/soccer/500/124.png",
  dortmund: "https://a.espncdn.com/i/teamlogos/soccer/500/124.png",
  dor: "https://a.espncdn.com/i/teamlogos/soccer/500/124.png",
  "borussia m\xF6nchengladbach": "https://a.espncdn.com/i/teamlogos/soccer/500/268.png",
  gladbach: "https://a.espncdn.com/i/teamlogos/soccer/500/268.png",
  bmg: "https://a.espncdn.com/i/teamlogos/soccer/500/268.png",
  "eintracht frankfurt": "https://a.espncdn.com/i/teamlogos/soccer/500/125.png",
  frankfurt: "https://a.espncdn.com/i/teamlogos/soccer/500/125.png",
  sge: "https://a.espncdn.com/i/teamlogos/soccer/500/125.png",
  "fc augsburg": "https://a.espncdn.com/i/teamlogos/soccer/500/3841.png",
  augsburg: "https://a.espncdn.com/i/teamlogos/soccer/500/3841.png",
  fca: "https://a.espncdn.com/i/teamlogos/soccer/500/3841.png",
  "fc cologne": "https://a.espncdn.com/i/teamlogos/soccer/500/122.png",
  cologne: "https://a.espncdn.com/i/teamlogos/soccer/500/122.png",
  koe: "https://a.espncdn.com/i/teamlogos/soccer/500/122.png",
  "hamburg sv": "https://a.espncdn.com/i/teamlogos/soccer/500/127.png",
  hamburg: "https://a.espncdn.com/i/teamlogos/soccer/500/127.png",
  hsv: "https://a.espncdn.com/i/teamlogos/soccer/500/127.png",
  mainz: "https://a.espncdn.com/i/teamlogos/soccer/500/2950.png",
  m05: "https://a.espncdn.com/i/teamlogos/soccer/500/2950.png",
  "rb leipzig": "https://a.espncdn.com/i/teamlogos/soccer/500/11420.png",
  rbl: "https://a.espncdn.com/i/teamlogos/soccer/500/11420.png",
  "sc freiburg": "https://a.espncdn.com/i/teamlogos/soccer/500/126.png",
  freiburg: "https://a.espncdn.com/i/teamlogos/soccer/500/126.png",
  scf: "https://a.espncdn.com/i/teamlogos/soccer/500/126.png",
  "sc paderborn 07": "https://a.espncdn.com/i/teamlogos/soccer/500/3307.png",
  paderborn: "https://a.espncdn.com/i/teamlogos/soccer/500/3307.png",
  scp: "https://a.espncdn.com/i/teamlogos/soccer/500/3307.png",
  "sv elversberg": "https://a.espncdn.com/i/teamlogos/soccer/500/10388.png",
  elversberg: "https://a.espncdn.com/i/teamlogos/soccer/500/10388.png",
  elv: "https://a.espncdn.com/i/teamlogos/soccer/500/10388.png",
  "schalke 04": "https://a.espncdn.com/i/teamlogos/soccer/500/133.png",
  schalke: "https://a.espncdn.com/i/teamlogos/soccer/500/133.png",
  s04: "https://a.espncdn.com/i/teamlogos/soccer/500/133.png",
  "tsg hoffenheim": "https://a.espncdn.com/i/teamlogos/soccer/500/7911.png",
  hoffenheim: "https://a.espncdn.com/i/teamlogos/soccer/500/7911.png",
  tsg: "https://a.espncdn.com/i/teamlogos/soccer/500/7911.png",
  "vfb stuttgart": "https://a.espncdn.com/i/teamlogos/soccer/500/134.png",
  stuttgart: "https://a.espncdn.com/i/teamlogos/soccer/500/134.png",
  vfb: "https://a.espncdn.com/i/teamlogos/soccer/500/134.png",
  "werder bremen": "https://a.espncdn.com/i/teamlogos/soccer/500/137.png",
  bremen: "https://a.espncdn.com/i/teamlogos/soccer/500/137.png",
  svw: "https://a.espncdn.com/i/teamlogos/soccer/500/137.png",
  "1. fc heidenheim 1846": "https://a.espncdn.com/i/teamlogos/soccer/500/6418.png",
  heidenheim: "https://a.espncdn.com/i/teamlogos/soccer/500/6418.png",
  hdh: "https://a.espncdn.com/i/teamlogos/soccer/500/6418.png",
  "1. fc magdeburg": "https://a.espncdn.com/i/teamlogos/soccer/500/10382.png",
  magdeburg: "https://a.espncdn.com/i/teamlogos/soccer/500/10382.png",
  fcm: "https://a.espncdn.com/i/teamlogos/soccer/500/10382.png",
  "1. fc n\xFCrnberg": "https://a.espncdn.com/i/teamlogos/soccer/500/269.png",
  fcn: "https://a.espncdn.com/i/teamlogos/soccer/500/269.png",
  "arminia bielefeld": "https://a.espncdn.com/i/teamlogos/soccer/500/2506.png",
  bielefeld: "https://a.espncdn.com/i/teamlogos/soccer/500/2506.png",
  dsc: "https://a.espncdn.com/i/teamlogos/soccer/500/2506.png",
  "dynamo dresden": "https://a.espncdn.com/i/teamlogos/soccer/500/7017.png",
  "d dresden": "https://a.espncdn.com/i/teamlogos/soccer/500/7017.png",
  sgd: "https://a.espncdn.com/i/teamlogos/soccer/500/7017.png",
  "energie cottbus": "https://a.espncdn.com/i/teamlogos/soccer/500/123.png",
  cottbus: "https://a.espncdn.com/i/teamlogos/soccer/500/123.png",
  cot: "https://a.espncdn.com/i/teamlogos/soccer/500/123.png",
  "hannover 96": "https://a.espncdn.com/i/teamlogos/soccer/500/2428.png",
  hannover: "https://a.espncdn.com/i/teamlogos/soccer/500/2428.png",
  h96: "https://a.espncdn.com/i/teamlogos/soccer/500/2428.png",
  "hertha berlin": "https://a.espncdn.com/i/teamlogos/soccer/500/129.png",
  hertha: "https://a.espncdn.com/i/teamlogos/soccer/500/129.png",
  bsc: "https://a.espncdn.com/i/teamlogos/soccer/500/129.png",
  "holstein kiel": "https://a.espncdn.com/i/teamlogos/soccer/500/7884.png",
  ksv: "https://a.espncdn.com/i/teamlogos/soccer/500/7884.png",
  kaiserslautern: "https://a.espncdn.com/i/teamlogos/soccer/500/130.png",
  fck: "https://a.espncdn.com/i/teamlogos/soccer/500/130.png",
  "karlsruher sc": "https://a.espncdn.com/i/teamlogos/soccer/500/4471.png",
  karlsruher: "https://a.espncdn.com/i/teamlogos/soccer/500/4471.png",
  ksc: "https://a.espncdn.com/i/teamlogos/soccer/500/4471.png",
  "sv darmstadt 98": "https://a.espncdn.com/i/teamlogos/soccer/500/3812.png",
  darmstadt: "https://a.espncdn.com/i/teamlogos/soccer/500/3812.png",
  svd: "https://a.espncdn.com/i/teamlogos/soccer/500/3812.png",
  "spvgg greuther f\xFCrth": "https://a.espncdn.com/i/teamlogos/soccer/500/3070.png",
  "greuther furth": "https://a.espncdn.com/i/teamlogos/soccer/500/3070.png",
  sgf: "https://a.espncdn.com/i/teamlogos/soccer/500/3070.png",
  "st. pauli": "https://a.espncdn.com/i/teamlogos/soccer/500/270.png",
  stp: "https://a.espncdn.com/i/teamlogos/soccer/500/270.png",
  "tsv eintracht braunschweig": "https://a.espncdn.com/i/teamlogos/soccer/500/3067.png",
  "e braunschweig": "https://a.espncdn.com/i/teamlogos/soccer/500/3067.png",
  ebs: "https://a.espncdn.com/i/teamlogos/soccer/500/3067.png",
  "vfl bochum": "https://a.espncdn.com/i/teamlogos/soccer/500/121.png",
  bochum: "https://a.espncdn.com/i/teamlogos/soccer/500/121.png",
  boc: "https://a.espncdn.com/i/teamlogos/soccer/500/121.png",
  "vfl osnabruck": "https://a.espncdn.com/i/teamlogos/soccer/500/7013.png",
  osnabruck: "https://a.espncdn.com/i/teamlogos/soccer/500/7013.png",
  osn: "https://a.espncdn.com/i/teamlogos/soccer/500/7013.png",
  "vfl wolfsburg": "https://a.espncdn.com/i/teamlogos/soccer/500/138.png",
  wolfsburg: "https://a.espncdn.com/i/teamlogos/soccer/500/138.png",
  wob: "https://a.espncdn.com/i/teamlogos/soccer/500/138.png",
  "aj auxerre": "https://a.espncdn.com/i/teamlogos/soccer/500/172.png",
  auxerre: "https://a.espncdn.com/i/teamlogos/soccer/500/172.png",
  aux: "https://a.espncdn.com/i/teamlogos/soccer/500/172.png",
  "as monaco": "https://a.espncdn.com/i/teamlogos/soccer/500/174.png",
  monaco: "https://a.espncdn.com/i/teamlogos/soccer/500/174.png",
  angers: "https://a.espncdn.com/i/teamlogos/soccer/500/7868.png",
  ang: "https://a.espncdn.com/i/teamlogos/soccer/500/7868.png",
  brest: "https://a.espncdn.com/i/teamlogos/soccer/500/6997.png",
  "le havre ac": "https://a.espncdn.com/i/teamlogos/soccer/500/3236.png",
  hac: "https://a.espncdn.com/i/teamlogos/soccer/500/3236.png",
  "le mans": "https://a.espncdn.com/i/teamlogos/soccer/500/2697.png",
  mns: "https://a.espncdn.com/i/teamlogos/soccer/500/2697.png",
  lens: "https://a.espncdn.com/i/teamlogos/soccer/500/175.png",
  rcl: "https://a.espncdn.com/i/teamlogos/soccer/500/175.png",
  lille: "https://a.espncdn.com/i/teamlogos/soccer/500/166.png",
  lill: "https://a.espncdn.com/i/teamlogos/soccer/500/166.png",
  lorient: "https://a.espncdn.com/i/teamlogos/soccer/500/273.png",
  lor: "https://a.espncdn.com/i/teamlogos/soccer/500/273.png",
  lyon: "https://a.espncdn.com/i/teamlogos/soccer/500/167.png",
  marseille: "https://a.espncdn.com/i/teamlogos/soccer/500/176.png",
  olm: "https://a.espncdn.com/i/teamlogos/soccer/500/176.png",
  nice: "https://a.espncdn.com/i/teamlogos/soccer/500/2502.png",
  "paris fc": "https://a.espncdn.com/i/teamlogos/soccer/500/6851.png",
  "paris saint-germain": "https://a.espncdn.com/i/teamlogos/soccer/500/160.png",
  psg: "https://a.espncdn.com/i/teamlogos/soccer/500/160.png",
  "stade rennais": "https://a.espncdn.com/i/teamlogos/soccer/500/169.png",
  rennes: "https://a.espncdn.com/i/teamlogos/soccer/500/169.png",
  ren: "https://a.espncdn.com/i/teamlogos/soccer/500/169.png",
  strasbourg: "https://a.espncdn.com/i/teamlogos/soccer/500/180.png",
  str: "https://a.espncdn.com/i/teamlogos/soccer/500/180.png",
  toulouse: "https://a.espncdn.com/i/teamlogos/soccer/500/179.png",
  tou: "https://a.espncdn.com/i/teamlogos/soccer/500/179.png",
  troyes: "https://a.espncdn.com/i/teamlogos/soccer/500/170.png",
  try: "https://a.espncdn.com/i/teamlogos/soccer/500/170.png",
  "as nancy lorraine": "https://a.espncdn.com/i/teamlogos/soccer/500/3267.png",
  nancy: "https://a.espncdn.com/i/teamlogos/soccer/500/3267.png",
  asnl: "https://a.espncdn.com/i/teamlogos/soccer/500/3267.png",
  annecy: "https://a.espncdn.com/i/teamlogos/soccer/500/18066.png",
  ann: "https://a.espncdn.com/i/teamlogos/soccer/500/18066.png",
  boulogne: "https://a.espncdn.com/i/teamlogos/soccer/500/7869.png",
  "clermont foot": "https://a.espncdn.com/i/teamlogos/soccer/500/3171.png",
  cle: "https://a.espncdn.com/i/teamlogos/soccer/500/3171.png",
  "dijon fco": "https://a.espncdn.com/i/teamlogos/soccer/500/3170.png",
  dijo: "https://a.espncdn.com/i/teamlogos/soccer/500/3170.png",
  dunkerque: "https://a.espncdn.com/i/teamlogos/soccer/500/7732.png",
  dun: "https://a.espncdn.com/i/teamlogos/soccer/500/7732.png",
  grenoble: "https://a.espncdn.com/i/teamlogos/soccer/500/6994.png",
  gre: "https://a.espncdn.com/i/teamlogos/soccer/500/6994.png",
  guingamp: "https://a.espncdn.com/i/teamlogos/soccer/500/171.png",
  eag: "https://a.espncdn.com/i/teamlogos/soccer/500/171.png",
  metz: "https://a.espncdn.com/i/teamlogos/soccer/500/177.png",
  montpellier: "https://a.espncdn.com/i/teamlogos/soccer/500/274.png",
  nantes: "https://a.espncdn.com/i/teamlogos/soccer/500/165.png",
  nan: "https://a.espncdn.com/i/teamlogos/soccer/500/165.png",
  pau: "https://a.espncdn.com/i/teamlogos/soccer/500/10678.png",
  "red star fc 93": "https://a.espncdn.com/i/teamlogos/soccer/500/11884.png",
  "red star fc": "https://a.espncdn.com/i/teamlogos/soccer/500/11884.png",
  rsfc: "https://a.espncdn.com/i/teamlogos/soccer/500/11884.png",
  "rodez aveyron": "https://a.espncdn.com/i/teamlogos/soccer/500/7719.png",
  "saint-\xE9tienne": "https://a.espncdn.com/i/teamlogos/soccer/500/178.png",
  "st. \xE9tienne": "https://a.espncdn.com/i/teamlogos/soccer/500/178.png",
  asse: "https://a.espncdn.com/i/teamlogos/soccer/500/178.png",
  sochaux: "https://a.espncdn.com/i/teamlogos/soccer/500/272.png",
  soc: "https://a.espncdn.com/i/teamlogos/soccer/500/272.png",
  "stade laval": "https://a.espncdn.com/i/teamlogos/soccer/500/3266.png",
  slfc: "https://a.espncdn.com/i/teamlogos/soccer/500/3266.png",
  "stade de reims": "https://a.espncdn.com/i/teamlogos/soccer/500/3243.png",
  reims: "https://a.espncdn.com/i/teamlogos/soccer/500/3243.png",
  reim: "https://a.espncdn.com/i/teamlogos/soccer/500/3243.png",
  "ado den haag": "https://a.espncdn.com/i/teamlogos/soccer/500/2726.png",
  ado: "https://a.espncdn.com/i/teamlogos/soccer/500/2726.png",
  "az alkmaar": "https://a.espncdn.com/i/teamlogos/soccer/500/140.png",
  az: "https://a.espncdn.com/i/teamlogos/soccer/500/140.png",
  "ajax amsterdam": "https://a.espncdn.com/i/teamlogos/soccer/500/139.png",
  ajax: "https://a.espncdn.com/i/teamlogos/soccer/500/139.png",
  aja: "https://a.espncdn.com/i/teamlogos/soccer/500/139.png",
  excelsior: "https://a.espncdn.com/i/teamlogos/soccer/500/2566.png",
  exc: "https://a.espncdn.com/i/teamlogos/soccer/500/2566.png",
  "fc groningen": "https://a.espncdn.com/i/teamlogos/soccer/500/145.png",
  gro: "https://a.espncdn.com/i/teamlogos/soccer/500/145.png",
  "fc twente": "https://a.espncdn.com/i/teamlogos/soccer/500/152.png",
  twe: "https://a.espncdn.com/i/teamlogos/soccer/500/152.png",
  "fc utrecht": "https://a.espncdn.com/i/teamlogos/soccer/500/153.png",
  utr: "https://a.espncdn.com/i/teamlogos/soccer/500/153.png",
  "feyenoord rotterdam": "https://a.espncdn.com/i/teamlogos/soccer/500/142.png",
  feyenoord: "https://a.espncdn.com/i/teamlogos/soccer/500/142.png",
  fey: "https://a.espncdn.com/i/teamlogos/soccer/500/142.png",
  "fortuna sittard": "https://a.espncdn.com/i/teamlogos/soccer/500/143.png",
  fortuna: "https://a.espncdn.com/i/teamlogos/soccer/500/143.png",
  for: "https://a.espncdn.com/i/teamlogos/soccer/500/143.png",
  "go ahead eagles": "https://a.espncdn.com/i/teamlogos/soccer/500/3706.png",
  gae: "https://a.espncdn.com/i/teamlogos/soccer/500/3706.png",
  heerenveen: "https://a.espncdn.com/i/teamlogos/soccer/500/146.png",
  hee: "https://a.espncdn.com/i/teamlogos/soccer/500/146.png",
  "nec nijmegen": "https://a.espncdn.com/i/teamlogos/soccer/500/147.png",
  nec: "https://a.espncdn.com/i/teamlogos/soccer/500/147.png",
  "pec zwolle": "https://a.espncdn.com/i/teamlogos/soccer/500/2565.png",
  pec: "https://a.espncdn.com/i/teamlogos/soccer/500/2565.png",
  "psv eindhoven": "https://a.espncdn.com/i/teamlogos/soccer/500/148.png",
  psv: "https://a.espncdn.com/i/teamlogos/soccer/500/148.png",
  "sc cambuur": "https://a.espncdn.com/i/teamlogos/soccer/500/3736.png",
  cambuur: "https://a.espncdn.com/i/teamlogos/soccer/500/3736.png",
  cam: "https://a.espncdn.com/i/teamlogos/soccer/500/3736.png",
  "sparta rotterdam": "https://a.espncdn.com/i/teamlogos/soccer/500/151.png",
  sparta: "https://a.espncdn.com/i/teamlogos/soccer/500/151.png",
  spa: "https://a.espncdn.com/i/teamlogos/soccer/500/151.png",
  telstar: "https://a.espncdn.com/i/teamlogos/soccer/500/3735.png",
  tel: "https://a.espncdn.com/i/teamlogos/soccer/500/3735.png",
  "willem ii": "https://a.espncdn.com/i/teamlogos/soccer/500/156.png",
  wil: "https://a.espncdn.com/i/teamlogos/soccer/500/156.png",
  "acad\xE9mico de viseu": "https://a.espncdn.com/i/teamlogos/soccer/500/21607.png",
  acad\u00E9mico: "https://a.espncdn.com/i/teamlogos/soccer/500/21607.png",
  acv: "https://a.espncdn.com/i/teamlogos/soccer/500/21607.png",
  alverca: "https://a.espncdn.com/i/teamlogos/soccer/500/21613.png",
  alv: "https://a.espncdn.com/i/teamlogos/soccer/500/21613.png",
  arouca: "https://a.espncdn.com/i/teamlogos/soccer/500/15784.png",
  benfica: "https://a.espncdn.com/i/teamlogos/soccer/500/1929.png",
  slb: "https://a.espncdn.com/i/teamlogos/soccer/500/1929.png",
  braga: "https://a.espncdn.com/i/teamlogos/soccer/500/2994.png",
  scb: "https://a.espncdn.com/i/teamlogos/soccer/500/2994.png",
  "c.d. nacional": "https://a.espncdn.com/i/teamlogos/soccer/500/3472.png",
  nacional: "https://a.espncdn.com/i/teamlogos/soccer/500/3472.png",
  cdn: "https://a.espncdn.com/i/teamlogos/soccer/500/3472.png",
  "casa pia": "https://a.espncdn.com/i/teamlogos/soccer/500/21581.png",
  cpac: "https://a.espncdn.com/i/teamlogos/soccer/500/21581.png",
  estoril: "https://a.espncdn.com/i/teamlogos/soccer/500/12216.png",
  epf: "https://a.espncdn.com/i/teamlogos/soccer/500/12216.png",
  estrela: "https://a.espncdn.com/i/teamlogos/soccer/500/21610.png",
  est: "https://a.espncdn.com/i/teamlogos/soccer/500/21610.png",
  "fc famalicao": "https://a.espncdn.com/i/teamlogos/soccer/500/12698.png",
  fcf: "https://a.espncdn.com/i/teamlogos/soccer/500/12698.png",
  "fc porto": "https://a.espncdn.com/i/teamlogos/soccer/500/437.png",
  fcp: "https://a.espncdn.com/i/teamlogos/soccer/500/437.png",
  "gil vicente": "https://a.espncdn.com/i/teamlogos/soccer/500/3699.png",
  gvfc: "https://a.espncdn.com/i/teamlogos/soccer/500/3699.png",
  maritimo: "https://a.espncdn.com/i/teamlogos/soccer/500/552.png",
  mar: "https://a.espncdn.com/i/teamlogos/soccer/500/552.png",
  moreirense: "https://a.espncdn.com/i/teamlogos/soccer/500/3696.png",
  mfc: "https://a.espncdn.com/i/teamlogos/soccer/500/3696.png",
  "rio ave": "https://a.espncdn.com/i/teamlogos/soccer/500/3822.png",
  rafc: "https://a.espncdn.com/i/teamlogos/soccer/500/3822.png",
  "santa clara": "https://a.espncdn.com/i/teamlogos/soccer/500/12215.png",
  cdsc: "https://a.espncdn.com/i/teamlogos/soccer/500/12215.png",
  "sporting cp": "https://a.espncdn.com/i/teamlogos/soccer/500/2250.png",
  sporting: "https://a.espncdn.com/i/teamlogos/soccer/500/2250.png",
  "vit\xF3ria de guimaraes": "https://a.espncdn.com/i/teamlogos/soccer/500/5309.png",
  vit\u00F3ria: "https://a.espncdn.com/i/teamlogos/soccer/500/5309.png",
  vsc: "https://a.espncdn.com/i/teamlogos/soccer/500/5309.png",
  aldosivi: "https://a.espncdn.com/i/teamlogos/soccer/500/9739.png",
  aldo: "https://a.espncdn.com/i/teamlogos/soccer/500/9739.png",
  "argentinos juniors": "https://a.espncdn.com/i/teamlogos/soccer/500/3.png",
  argentinos: "https://a.espncdn.com/i/teamlogos/soccer/500/3.png",
  argj: "https://a.espncdn.com/i/teamlogos/soccer/500/3.png",
  "atl\xE9tico tucum\xE1n": "https://a.espncdn.com/i/teamlogos/soccer/500/9785.png",
  "atl tucum\xE1n": "https://a.espncdn.com/i/teamlogos/soccer/500/9785.png",
  banfield: "https://a.espncdn.com/i/teamlogos/soccer/500/235.png",
  ban: "https://a.espncdn.com/i/teamlogos/soccer/500/235.png",
  "barracas central": "https://a.espncdn.com/i/teamlogos/soccer/500/10060.png",
  barracas: "https://a.espncdn.com/i/teamlogos/soccer/500/10060.png",
  "belgrano (c\xF3rdoba)": "https://a.espncdn.com/i/teamlogos/soccer/500/4.png",
  belgrano: "https://a.espncdn.com/i/teamlogos/soccer/500/4.png",
  bel: "https://a.espncdn.com/i/teamlogos/soccer/500/4.png",
  "boca juniors": "https://a.espncdn.com/i/teamlogos/soccer/500/5.png",
  boca: "https://a.espncdn.com/i/teamlogos/soccer/500/5.png",
  cabj: "https://a.espncdn.com/i/teamlogos/soccer/500/5.png",
  "central c\xF3rdoba (santiago del estero)": "https://a.espncdn.com/i/teamlogos/soccer/500/11989.png",
  "c. c\xF3rdoba (se)": "https://a.espncdn.com/i/teamlogos/soccer/500/11989.png",
  ctr: "https://a.espncdn.com/i/teamlogos/soccer/500/11989.png",
  "defensa y justicia": "https://a.espncdn.com/i/teamlogos/soccer/500/8950.png",
  "def. y jus.": "https://a.espncdn.com/i/teamlogos/soccer/500/8950.png",
  dyj: "https://a.espncdn.com/i/teamlogos/soccer/500/8950.png",
  "deportivo riestra": "https://a.espncdn.com/i/teamlogos/soccer/500/17702.png",
  riestra: "https://a.espncdn.com/i/teamlogos/soccer/500/17702.png",
  rie: "https://a.espncdn.com/i/teamlogos/soccer/500/17702.png",
  "estudiantes de la plata": "https://a.espncdn.com/i/teamlogos/soccer/500/8.png",
  estudiantes: "https://a.espncdn.com/i/teamlogos/soccer/500/8.png",
  "estudiantes de r\xEDo cuarto": "https://a.espncdn.com/i/teamlogos/soccer/500/19685.png",
  "estudiantes rc": "https://a.espncdn.com/i/teamlogos/soccer/500/19685.png",
  aae: "https://a.espncdn.com/i/teamlogos/soccer/500/19685.png",
  "gimnasia (mendoza)": "https://a.espncdn.com/i/teamlogos/soccer/500/11972.png",
  "gimnasia (m)": "https://a.espncdn.com/i/teamlogos/soccer/500/11972.png",
  gmz: "https://a.espncdn.com/i/teamlogos/soccer/500/11972.png",
  "gimnasia la plata": "https://a.espncdn.com/i/teamlogos/soccer/500/9.png",
  "gimnasia lp": "https://a.espncdn.com/i/teamlogos/soccer/500/9.png",
  glp: "https://a.espncdn.com/i/teamlogos/soccer/500/9.png",
  hurac\u00E1n: "https://a.espncdn.com/i/teamlogos/soccer/500/10.png",
  hur: "https://a.espncdn.com/i/teamlogos/soccer/500/10.png",
  independiente: "https://a.espncdn.com/i/teamlogos/soccer/500/11.png",
  ind: "https://a.espncdn.com/i/teamlogos/soccer/500/11.png",
  "independiente rivadavia": "https://a.espncdn.com/i/teamlogos/soccer/500/9744.png",
  "ind. rivadavia": "https://a.espncdn.com/i/teamlogos/soccer/500/9744.png",
  riv: "https://a.espncdn.com/i/teamlogos/soccer/500/9744.png",
  "instituto (c\xF3rdoba)": "https://a.espncdn.com/i/teamlogos/soccer/500/2975.png",
  instituto: "https://a.espncdn.com/i/teamlogos/soccer/500/2975.png",
  iacc: "https://a.espncdn.com/i/teamlogos/soccer/500/2975.png",
  lan\u00FAs: "https://a.espncdn.com/i/teamlogos/soccer/500/12.png",
  lan: "https://a.espncdn.com/i/teamlogos/soccer/500/12.png",
  "newell's old boys": "https://a.espncdn.com/i/teamlogos/soccer/500/14.png",
  "newell's": "https://a.espncdn.com/i/teamlogos/soccer/500/14.png",
  nob: "https://a.espncdn.com/i/teamlogos/soccer/500/14.png",
  platense: "https://a.espncdn.com/i/teamlogos/soccer/500/7764.png",
  pla: "https://a.espncdn.com/i/teamlogos/soccer/500/7764.png",
  "racing club": "https://a.espncdn.com/i/teamlogos/soccer/500/15.png",
  "river plate": "https://a.espncdn.com/i/teamlogos/soccer/500/16.png",
  "rosario central": "https://a.espncdn.com/i/teamlogos/soccer/500/17.png",
  ros: "https://a.espncdn.com/i/teamlogos/soccer/500/17.png",
  "san lorenzo": "https://a.espncdn.com/i/teamlogos/soccer/500/18.png",
  slo: "https://a.espncdn.com/i/teamlogos/soccer/500/18.png",
  "sarmiento (jun\xEDn)": "https://a.espncdn.com/i/teamlogos/soccer/500/10158.png",
  "sarmiento (j)": "https://a.espncdn.com/i/teamlogos/soccer/500/10158.png",
  sarm: "https://a.espncdn.com/i/teamlogos/soccer/500/10158.png",
  "talleres (c\xF3rdoba)": "https://a.espncdn.com/i/teamlogos/soccer/500/19.png",
  talleres: "https://a.espncdn.com/i/teamlogos/soccer/500/19.png",
  tall: "https://a.espncdn.com/i/teamlogos/soccer/500/19.png",
  tigre: "https://a.espncdn.com/i/teamlogos/soccer/500/7767.png",
  tig: "https://a.espncdn.com/i/teamlogos/soccer/500/7767.png",
  "uni\xF3n (santa fe)": "https://a.espncdn.com/i/teamlogos/soccer/500/20.png",
  "uni\xF3n (sf)": "https://a.espncdn.com/i/teamlogos/soccer/500/20.png",
  usf: "https://a.espncdn.com/i/teamlogos/soccer/500/20.png",
  "v\xE9lez sarsfield": "https://a.espncdn.com/i/teamlogos/soccer/500/21.png",
  v\u00E9lez: "https://a.espncdn.com/i/teamlogos/soccer/500/21.png",
  vel: "https://a.espncdn.com/i/teamlogos/soccer/500/21.png",
  "athletico-pr": "https://a.espncdn.com/i/teamlogos/soccer/500/3458.png",
  "athletico paranaense": "https://a.espncdn.com/i/teamlogos/soccer/500/3458.png",
  cap: "https://a.espncdn.com/i/teamlogos/soccer/500/3458.png",
  "atl\xE9tico-mg": "https://a.espncdn.com/i/teamlogos/soccer/500/7632.png",
  bahia: "https://a.espncdn.com/i/teamlogos/soccer/500/9967.png",
  bah: "https://a.espncdn.com/i/teamlogos/soccer/500/9967.png",
  botafogo: "https://a.espncdn.com/i/teamlogos/soccer/500/6086.png",
  bot: "https://a.espncdn.com/i/teamlogos/soccer/500/6086.png",
  chapecoense: "https://a.espncdn.com/i/teamlogos/soccer/500/9318.png",
  corinthians: "https://a.espncdn.com/i/teamlogos/soccer/500/874.png",
  coritiba: "https://a.espncdn.com/i/teamlogos/soccer/500/3456.png",
  cfc: "https://a.espncdn.com/i/teamlogos/soccer/500/3456.png",
  cruzeiro: "https://a.espncdn.com/i/teamlogos/soccer/500/2022.png",
  cru: "https://a.espncdn.com/i/teamlogos/soccer/500/2022.png",
  flamengo: "https://a.espncdn.com/i/teamlogos/soccer/500/819.png",
  fla: "https://a.espncdn.com/i/teamlogos/soccer/500/819.png",
  fluminense: "https://a.espncdn.com/i/teamlogos/soccer/500/3445.png",
  flu: "https://a.espncdn.com/i/teamlogos/soccer/500/3445.png",
  gr\u00EAmio: "https://a.espncdn.com/i/teamlogos/soccer/500/6273.png",
  internacional: "https://a.espncdn.com/i/teamlogos/soccer/500/1936.png",
  mirassol: "https://a.espncdn.com/i/teamlogos/soccer/500/9169.png",
  mir: "https://a.espncdn.com/i/teamlogos/soccer/500/9169.png",
  palmeiras: "https://a.espncdn.com/i/teamlogos/soccer/500/2029.png",
  "red bull bragantino": "https://a.espncdn.com/i/teamlogos/soccer/500/6079.png",
  bragantino: "https://a.espncdn.com/i/teamlogos/soccer/500/6079.png",
  bra: "https://a.espncdn.com/i/teamlogos/soccer/500/6079.png",
  remo: "https://a.espncdn.com/i/teamlogos/soccer/500/4936.png",
  santos: "https://a.espncdn.com/i/teamlogos/soccer/500/2674.png",
  san: "https://a.espncdn.com/i/teamlogos/soccer/500/2674.png",
  "s\xE3o paulo": "https://a.espncdn.com/i/teamlogos/soccer/500/2026.png",
  sao: "https://a.espncdn.com/i/teamlogos/soccer/500/2026.png",
  "vasco da gama": "https://a.espncdn.com/i/teamlogos/soccer/500/3454.png",
  vasco: "https://a.espncdn.com/i/teamlogos/soccer/500/3454.png",
  vas: "https://a.espncdn.com/i/teamlogos/soccer/500/3454.png",
  vit: "https://a.espncdn.com/i/teamlogos/soccer/500/3457.png",
  "aek athens": "https://a.espncdn.com/i/teamlogos/soccer/500/887.png",
  aek: "https://a.espncdn.com/i/teamlogos/soccer/500/887.png",
  "bodo/glimt": "https://a.espncdn.com/i/teamlogos/soccer/500/2980.png",
  bodo: "https://a.espncdn.com/i/teamlogos/soccer/500/2980.png",
  "club brugge": "https://a.espncdn.com/i/teamlogos/soccer/500/570.png",
  bru: "https://a.espncdn.com/i/teamlogos/soccer/500/570.png",
  fenerbahce: "https://a.espncdn.com/i/teamlogos/soccer/500/436.png",
  fen: "https://a.espncdn.com/i/teamlogos/soccer/500/436.png",
  galatasaray: "https://a.espncdn.com/i/teamlogos/soccer/500/432.png",
  gal: "https://a.espncdn.com/i/teamlogos/soccer/500/432.png",
  "lask linz": "https://a.espncdn.com/i/teamlogos/soccer/500/4411.png",
  las: "https://a.espncdn.com/i/teamlogos/soccer/500/4411.png",
  "sabah fk": "https://a.espncdn.com/i/teamlogos/soccer/500/21922.png",
  sabah: "https://a.espncdn.com/i/teamlogos/soccer/500/21922.png",
  sab: "https://a.espncdn.com/i/teamlogos/soccer/500/21922.png",
  "shakhtar donetsk": "https://a.espncdn.com/i/teamlogos/soccer/500/493.png",
  shakhtar: "https://a.espncdn.com/i/teamlogos/soccer/500/493.png",
  shk: "https://a.espncdn.com/i/teamlogos/soccer/500/493.png",
  "slavia prague": "https://a.espncdn.com/i/teamlogos/soccer/500/494.png",
  slp: "https://a.espncdn.com/i/teamlogos/soccer/500/494.png",
  "slovan bratislava": "https://a.espncdn.com/i/teamlogos/soccer/500/521.png",
  "s bratislava": "https://a.espncdn.com/i/teamlogos/soccer/500/521.png",
  "viking fk": "https://a.espncdn.com/i/teamlogos/soccer/500/510.png",
  vfk: "https://a.espncdn.com/i/teamlogos/soccer/500/510.png",
  anderlecht: "https://a.espncdn.com/i/teamlogos/soccer/500/441.png",
  "ararat-armenia": "https://a.espncdn.com/i/teamlogos/soccer/500/20024.png",
  ara: "https://a.espncdn.com/i/teamlogos/soccer/500/20024.png",
  besiktas: "https://a.espncdn.com/i/teamlogos/soccer/500/1895.png",
  bes: "https://a.espncdn.com/i/teamlogos/soccer/500/1895.png",
  celtic: "https://a.espncdn.com/i/teamlogos/soccer/500/256.png",
  "dinamo zagreb": "https://a.espncdn.com/i/teamlogos/soccer/500/597.png",
  dzg: "https://a.espncdn.com/i/teamlogos/soccer/500/597.png",
  ferencvaros: "https://a.espncdn.com/i/teamlogos/soccer/500/622.png",
  fer: "https://a.espncdn.com/i/teamlogos/soccer/500/622.png",
  "hapoel be'er": "https://a.espncdn.com/i/teamlogos/soccer/500/13083.png",
  hbe: "https://a.espncdn.com/i/teamlogos/soccer/500/13083.png",
  "jagiellonia bialystok": "https://a.espncdn.com/i/teamlogos/soccer/500/11505.png",
  jagiellonia: "https://a.espncdn.com/i/teamlogos/soccer/500/11505.png",
  jag: "https://a.espncdn.com/i/teamlogos/soccer/500/11505.png",
  "lech poznan": "https://a.espncdn.com/i/teamlogos/soccer/500/2990.png",
  lech: "https://a.espncdn.com/i/teamlogos/soccer/500/2990.png",
  "levski sofia": "https://a.espncdn.com/i/teamlogos/soccer/500/490.png",
  lillestrom: "https://a.espncdn.com/i/teamlogos/soccer/500/987.png",
  lsk: "https://a.espncdn.com/i/teamlogos/soccer/500/987.png",
  "nk celje": "https://a.espncdn.com/i/teamlogos/soccer/500/3362.png",
  nkc: "https://a.espncdn.com/i/teamlogos/soccer/500/3362.png",
  "ofi crete": "https://a.espncdn.com/i/teamlogos/soccer/500/1010.png",
  ofi: "https://a.espncdn.com/i/teamlogos/soccer/500/1010.png",
  olympiacos: "https://a.espncdn.com/i/teamlogos/soccer/500/435.png",
  oly: "https://a.espncdn.com/i/teamlogos/soccer/500/435.png",
  "omonia nicosia": "https://a.espncdn.com/i/teamlogos/soccer/500/617.png",
  omonia: "https://a.espncdn.com/i/teamlogos/soccer/500/617.png",
  omon: "https://a.espncdn.com/i/teamlogos/soccer/500/617.png",
  "rb salzburg": "https://a.espncdn.com/i/teamlogos/soccer/500/2790.png",
  slz: "https://a.espncdn.com/i/teamlogos/soccer/500/2790.png",
  "sk sturm graz": "https://a.espncdn.com/i/teamlogos/soccer/500/3746.png",
  "sturm graz": "https://a.espncdn.com/i/teamlogos/soccer/500/3746.png",
  stg: "https://a.espncdn.com/i/teamlogos/soccer/500/3746.png",
  "sparta prague": "https://a.espncdn.com/i/teamlogos/soccer/500/433.png",
  spp: "https://a.espncdn.com/i/teamlogos/soccer/500/433.png",
  torreense: "https://a.espncdn.com/i/teamlogos/soccer/500/21615.png",
  "union st.-gilloise": "https://a.espncdn.com/i/teamlogos/soccer/500/5807.png",
  "union sg": "https://a.espncdn.com/i/teamlogos/soccer/500/5807.png",
  usg: "https://a.espncdn.com/i/teamlogos/soccer/500/5807.png",
  "viktoria plzen": "https://a.espncdn.com/i/teamlogos/soccer/500/11706.png",
  plz: "https://a.espncdn.com/i/teamlogos/soccer/500/11706.png",
  agf: "https://a.espncdn.com/i/teamlogos/soccer/500/7853.png",
  "borac banja luka": "https://a.espncdn.com/i/teamlogos/soccer/500/20710.png",
  borac: "https://a.espncdn.com/i/teamlogos/soccer/500/20710.png",
  bbl: "https://a.espncdn.com/i/teamlogos/soccer/500/20710.png",
  "cska sofia": "https://a.espncdn.com/i/teamlogos/soccer/500/10834.png",
  cska: "https://a.espncdn.com/i/teamlogos/soccer/500/10834.png",
  egnatia: "https://a.espncdn.com/i/teamlogos/soccer/500/21943.png",
  egn: "https://a.espncdn.com/i/teamlogos/soccer/500/21943.png",
  "f.c. k\xF8benhavn": "https://a.espncdn.com/i/teamlogos/soccer/500/909.png",
  k\u00F8benhavn: "https://a.espncdn.com/i/teamlogos/soccer/500/909.png",
  kbh: "https://a.espncdn.com/i/teamlogos/soccer/500/909.png",
  "fc lugano": "https://a.espncdn.com/i/teamlogos/soccer/500/7672.png",
  lug: "https://a.espncdn.com/i/teamlogos/soccer/500/7672.png",
  "fc midtjylland": "https://a.espncdn.com/i/teamlogos/soccer/500/572.png",
  midtjylland: "https://a.espncdn.com/i/teamlogos/soccer/500/572.png",
  "fc nordsj\xE6lland": "https://a.espncdn.com/i/teamlogos/soccer/500/3101.png",
  nordsj\u00E6lland: "https://a.espncdn.com/i/teamlogos/soccer/500/3101.png",
  "fc thun": "https://a.espncdn.com/i/teamlogos/soccer/500/3024.png",
  thun: "https://a.espncdn.com/i/teamlogos/soccer/500/3024.png",
  "hajduk split": "https://a.espncdn.com/i/teamlogos/soccer/500/489.png",
  haj: "https://a.espncdn.com/i/teamlogos/soccer/500/489.png",
  "heart of midlothian": "https://a.espncdn.com/i/teamlogos/soccer/500/262.png",
  hearts: "https://a.espncdn.com/i/teamlogos/soccer/500/262.png",
  hom: "https://a.espncdn.com/i/teamlogos/soccer/500/262.png",
  "iberia 1999": "https://a.espncdn.com/i/teamlogos/soccer/500/20025.png",
  ibe: "https://a.espncdn.com/i/teamlogos/soccer/500/20025.png",
  "inter d'escaldes": "https://a.espncdn.com/i/teamlogos/soccer/500/20703.png",
  ide: "https://a.espncdn.com/i/teamlogos/soccer/500/20703.png",
  jablonec: "https://a.espncdn.com/i/teamlogos/soccer/500/7922.png",
  jabl: "https://a.espncdn.com/i/teamlogos/soccer/500/7922.png",
  "kaa gent": "https://a.espncdn.com/i/teamlogos/soccer/500/3611.png",
  gent: "https://a.espncdn.com/i/teamlogos/soccer/500/3611.png",
  "kairat almaty": "https://a.espncdn.com/i/teamlogos/soccer/500/2528.png",
  kai: "https://a.espncdn.com/i/teamlogos/soccer/500/2528.png",
  "kauno zalgiris": "https://a.espncdn.com/i/teamlogos/soccer/500/20028.png",
  zal: "https://a.espncdn.com/i/teamlogos/soccer/500/20028.png",
  "kups kuopio": "https://a.espncdn.com/i/teamlogos/soccer/500/8169.png",
  kups: "https://a.espncdn.com/i/teamlogos/soccer/500/8169.png",
  "lincoln red imps": "https://a.espncdn.com/i/teamlogos/soccer/500/17856.png",
  "red imps": "https://a.espncdn.com/i/teamlogos/soccer/500/17856.png",
  lri: "https://a.espncdn.com/i/teamlogos/soccer/500/17856.png",
  "mj\xE4llby aif": "https://a.espncdn.com/i/teamlogos/soccer/500/20301.png",
  mj\u00E4llby: "https://a.espncdn.com/i/teamlogos/soccer/500/20301.png",
  mja: "https://a.espncdn.com/i/teamlogos/soccer/500/20301.png",
  pafos: "https://a.espncdn.com/i/teamlogos/soccer/500/22281.png",
  paf: "https://a.espncdn.com/i/teamlogos/soccer/500/22281.png",
  panathinaikos: "https://a.espncdn.com/i/teamlogos/soccer/500/443.png",
  pao: "https://a.espncdn.com/i/teamlogos/soccer/500/443.png",
  "red star belgrade": "https://a.espncdn.com/i/teamlogos/soccer/500/2290.png",
  "red star": "https://a.espncdn.com/i/teamlogos/soccer/500/2290.png",
  rsb: "https://a.espncdn.com/i/teamlogos/soccer/500/2290.png",
  "riga fc": "https://a.espncdn.com/i/teamlogos/soccer/500/19246.png",
  rig: "https://a.espncdn.com/i/teamlogos/soccer/500/19246.png",
  "sk brann": "https://a.espncdn.com/i/teamlogos/soccer/500/620.png",
  skbr: "https://a.espncdn.com/i/teamlogos/soccer/500/620.png",
  "sint-truidense": "https://a.espncdn.com/i/teamlogos/soccer/500/936.png",
  stvv: "https://a.espncdn.com/i/teamlogos/soccer/500/936.png",
  trabzonspor: "https://a.espncdn.com/i/teamlogos/soccer/500/997.png",
  trab: "https://a.espncdn.com/i/teamlogos/soccer/500/997.png",
  "universitatea craiova": "https://a.espncdn.com/i/teamlogos/soccer/500/8089.png",
  craiova: "https://a.espncdn.com/i/teamlogos/soccer/500/8089.png",
  cra: "https://a.espncdn.com/i/teamlogos/soccer/500/8089.png",
  "man united": "https://a.espncdn.com/i/teamlogos/soccer/500/360.png",
  "nott'm forest": "https://a.espncdn.com/i/teamlogos/soccer/500/393.png",
  "nott'ham forest": "https://a.espncdn.com/i/teamlogos/soccer/500/393.png",
  "sheff utd": "https://a.espncdn.com/i/teamlogos/soccer/500/398.png",
  "ath bilbao": "https://a.espncdn.com/i/teamlogos/soccer/500/93.png",
  "ein frankfurt": "https://a.espncdn.com/i/teamlogos/soccer/500/125.png",
  "sp lisbon": "https://a.espncdn.com/i/teamlogos/soccer/500/2250.png",
  "paris sg": "https://a.espncdn.com/i/teamlogos/soccer/500/160.png",
  inter: "https://a.espncdn.com/i/teamlogos/soccer/500/110.png",
  "mainz 05": "https://a.espncdn.com/i/teamlogos/soccer/500/2950.png",
  tottenham: "https://a.espncdn.com/i/teamlogos/soccer/500/367.png",
  "le havre": "https://a.espncdn.com/i/teamlogos/soccer/500/3236.png",
  "bayern munchen": "https://a.espncdn.com/i/teamlogos/soccer/500/132.png",
  celta: "https://a.espncdn.com/i/teamlogos/soccer/500/85.png",
  sociedad: "https://a.espncdn.com/i/teamlogos/soccer/500/89.png",
  porto: "https://a.espncdn.com/i/teamlogos/soccer/500/437.png",
  "sporting lisbon": "https://a.espncdn.com/i/teamlogos/soccer/500/2250.png",
  bastia: "https://a.espncdn.com/i/teamlogos/soccer/500/173.png",
  "plymouth argyle": "https://a.espncdn.com/i/teamlogos/soccer/500/307.png",
  "luton town": "https://a.espncdn.com/i/teamlogos/soccer/500/301.png",
  huesca: "https://a.espncdn.com/i/teamlogos/soccer/500/5413.png",
  cuiab\u00E1: "https://a.espncdn.com/i/teamlogos/soccer/500/17313.png",
  amiens: "https://a.espncdn.com/i/teamlogos/soccer/500/3335.png",
  "sc amiens": "https://a.espncdn.com/i/teamlogos/soccer/500/3335.png",
  spezia: "https://a.espncdn.com/i/teamlogos/soccer/500/4056.png",
  "rkc waalwijk": "https://a.espncdn.com/i/teamlogos/soccer/500/155.png",
  caen: "https://a.espncdn.com/i/teamlogos/soccer/500/2927.png",
  boavista: "https://a.espncdn.com/i/teamlogos/soccer/500/2256.png",
  famalic\u00E3o: "https://a.espncdn.com/i/teamlogos/soccer/500/12698.png",
  "atletico goianiense": "https://a.espncdn.com/i/teamlogos/soccer/500/10357.png",
  "atl\xE9tico goianiense": "https://a.espncdn.com/i/teamlogos/soccer/500/10357.png",
  crici\u00FAma: "https://a.espncdn.com/i/teamlogos/soccer/500/9971.png",
  reggiana: "https://a.espncdn.com/i/teamlogos/soccer/500/3942.png",
  cosenza: "https://a.espncdn.com/i/teamlogos/soccer/500/8683.png",
  salernitana: "https://a.espncdn.com/i/teamlogos/soccer/500/3240.png",
  cittadella: "https://a.espncdn.com/i/teamlogos/soccer/500/3943.png",
  "preu\xDFen m\xFCnster": "https://a.espncdn.com/i/teamlogos/soccer/500/9867.png",
  "ssv ulm 1846": "https://a.espncdn.com/i/teamlogos/soccer/500/15710.png",
  almeria: "https://a.espncdn.com/i/teamlogos/soccer/500/6832.png",
  cartagena: "https://a.espncdn.com/i/teamlogos/soccer/500/5419.png",
  "fc cartagena": "https://a.espncdn.com/i/teamlogos/soccer/500/5419.png",
  "atl goianiense": "https://a.espncdn.com/i/teamlogos/soccer/500/10357.png",
  "racing sant": "https://a.espncdn.com/i/teamlogos/soccer/500/87.png",
  ulm: "https://a.espncdn.com/i/teamlogos/soccer/500/15710.png"
};

// src/utils/teamMedia.ts
var CREST_MAP = teamCrests_default;
var STRIP_WORDS = /* @__PURE__ */ new Set([
  "fc",
  "cf",
  "sc",
  "ac",
  "as",
  "rc",
  "cd",
  "ud",
  "sv",
  "tsg",
  "rb",
  "afc",
  "ssc",
  "ss",
  "us",
  "vfl",
  "vfb"
]);
function normalizeKey(name) {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’.]/g, "").replace(/\s+/g, " ").trim();
}
function getTeamCrestUrl(teamName) {
  if (!teamName) return null;
  const rawLower = teamName.toLowerCase().trim();
  if (CREST_MAP[rawLower]) return CREST_MAP[rawLower];
  const norm = normalizeKey(teamName);
  if (CREST_MAP[norm]) return CREST_MAP[norm];
  const tokens = norm.split(" ").filter((t) => !STRIP_WORDS.has(t));
  const stripped = tokens.join(" ");
  if (stripped && CREST_MAP[stripped]) return CREST_MAP[stripped];
  if (stripped.length >= 4) {
    for (const [k, url] of Object.entries(CREST_MAP)) {
      const kNorm = normalizeKey(k);
      if (kNorm === stripped || kNorm.startsWith(stripped + " ") || stripped.startsWith(kNorm + " ")) {
        return url;
      }
    }
  }
  return null;
}
var KNOWN_TEAM_TLAS = {
  // English Premier League & Championship
  "Arsenal": "ARS",
  "Aston Villa": "AVL",
  "AFC Bournemouth": "BOU",
  "Bournemouth": "BOU",
  "Brentford": "BRE",
  "Brighton & Hove Albion": "BHA",
  "Brighton": "BHA",
  "Chelsea": "CHE",
  "Crystal Palace": "CRY",
  "Everton": "EVE",
  "Fulham": "FUL",
  "Hull City": "HUL",
  "Ipswich Town": "IPS",
  "Ipswich": "IPS",
  "Leicester City": "LEI",
  "Leicester": "LEI",
  "Liverpool": "LIV",
  "Manchester City": "MCI",
  "Man City": "MCI",
  "Manchester United": "MUN",
  "Man United": "MUN",
  "Newcastle United": "NEW",
  "Newcastle": "NEW",
  "Nottingham Forest": "NFO",
  "Southampton": "SOU",
  "Tottenham Hotspur": "TOT",
  "Tottenham": "TOT",
  "Spurs": "TOT",
  "West Ham United": "WHU",
  "West Ham": "WHU",
  "Wolverhampton Wanderers": "WOL",
  "Wolves": "WOL",
  "Leeds United": "LEE",
  "Burnley": "BUR",
  "Sheffield United": "SHU",
  // Spanish La Liga
  "Real Madrid": "RMA",
  "Barcelona": "BAR",
  "FC Barcelona": "BAR",
  "Atletico Madrid": "ATM",
  "Atl\xE9tico Madrid": "ATM",
  "Athletic Club": "ATH",
  "Athletic Bilbao": "ATH",
  "Real Sociedad": "RSO",
  "Real Betis": "BET",
  "Villarreal": "VIL",
  "Sevilla": "SEV",
  "Valencia": "VAL",
  "Girona": "GIR",
  "Celta Vigo": "CEL",
  "Osasuna": "OSA",
  "Mallorca": "MLL",
  "Getafe": "GET",
  "Las Palmas": "LPA",
  "Rayo Vallecano": "RAY",
  "Alaves": "ALA",
  "Espanyol": "ESP",
  "Leganes": "LEG",
  "Valladolid": "VLL",
  // German Bundesliga
  "Bayern Munich": "BAY",
  "FC Bayern M\xFCnchen": "BAY",
  "Borussia Dortmund": "DOR",
  "Bayer Leverkusen": "B04",
  "RB Leipzig": "RBL",
  "Eintracht Frankfurt": "SGE",
  "VfB Stuttgart": "VFB",
  "Borussia M\xF6nchengladbach": "BMG",
  "Wolfsburg": "WOB",
  "Freiburg": "SCF",
  "Hoffenheim": "TSG",
  "Augsburg": "FCA",
  "Werder Bremen": "SVW",
  "Union Berlin": "FCU",
  "Mainz 05": "M05",
  "St. Pauli": "STP",
  "Heidenheim": "FCH",
  "Bochum": "BOC",
  "Holstein Kiel": "KSV",
  // Italian Serie A
  "Inter": "INT",
  "Inter Milan": "INT",
  "Milan": "MIL",
  "AC Milan": "MIL",
  "Juventus": "JUV",
  "Napoli": "NAP",
  "Atalanta": "ATA",
  "Roma": "ROM",
  "AS Roma": "ROM",
  "Lazio": "LAZ",
  "Fiorentina": "FIO",
  "Bologna": "BOL",
  "Torino": "TOR",
  "Monza": "MON",
  "Genoa": "GEN",
  "Udinese": "UDI",
  "Cagliari": "CAG",
  "Empoli": "EMP",
  "Parma": "PAR",
  "Verona": "VER",
  "Como": "COM",
  "Venezia": "VEN",
  "Lecce": "LEC",
  // French Ligue 1
  "Paris Saint-Germain": "PSG",
  "Paris SG": "PSG",
  "Monaco": "ASM",
  "AS Monaco": "ASM",
  "Marseille": "OM",
  "Olympique de Marseille": "OM",
  "Lille": "LOS",
  "Lyon": "OL",
  "Olympique Lyonnais": "OL",
  "Lens": "RCL",
  "Nice": "NIC",
  "Rennes": "REN",
  "Toulouse": "TOU",
  "Strasbourg": "RCS",
  "Reims": "SDR",
  "Nantes": "FCN",
  "Brest": "SB29",
  "Auxerre": "AJA",
  "Angers": "SCO",
  "Saint-Etienne": "ASSE",
  "Le Havre": "HAC",
  "Montpellier": "MHSC"
};
function getTeamShortCode(name) {
  if (!name) return "TBD";
  const trimmed = name.trim();
  if (KNOWN_TEAM_TLAS[trimmed]) {
    return KNOWN_TEAM_TLAS[trimmed];
  }
  const lower = trimmed.toLowerCase();
  for (const [k, v] of Object.entries(KNOWN_TEAM_TLAS)) {
    if (k.toLowerCase() === lower) return v;
  }
  const words = trimmed.replace(/[^a-zA-Z0-9\s]/g, " ").trim().split(/\s+/).filter((w) => !STRIP_WORDS.has(w.toLowerCase()));
  if (words.length === 0) return trimmed.slice(0, 3).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  if (words.length === 2) return (words[0].slice(0, 2) + words[1][0]).toUpperCase();
  return (words[0][0] + words[1][0] + words[2][0]).toUpperCase();
}
var LEAGUE_LOGOS = {
  "UEFA Champions League": "https://a.espncdn.com/i/leaguelogos/soccer/500/2.png",
  "Champions League": "https://a.espncdn.com/i/leaguelogos/soccer/500/2.png",
  "Premier League": "https://a.espncdn.com/i/leaguelogos/soccer/500/23.png",
  "ENG-Premier League": "https://a.espncdn.com/i/leaguelogos/soccer/500/23.png",
  "Championship": "https://a.espncdn.com/i/leaguelogos/soccer/500/24.png",
  "La Liga": "https://a.espncdn.com/i/leaguelogos/soccer/500/15.png",
  "ESP-La Liga": "https://a.espncdn.com/i/leaguelogos/soccer/500/15.png",
  "Serie A": "https://a.espncdn.com/i/leaguelogos/soccer/500/12.png",
  "ITA-Serie A": "https://a.espncdn.com/i/leaguelogos/soccer/500/12.png",
  "Bundesliga": "https://a.espncdn.com/i/leaguelogos/soccer/500/10.png",
  "GER-Bundesliga": "https://a.espncdn.com/i/leaguelogos/soccer/500/10.png",
  "Ligue 1": "https://a.espncdn.com/i/leaguelogos/soccer/500/9.png",
  "FRA-Ligue 1": "https://a.espncdn.com/i/leaguelogos/soccer/500/9.png",
  "Eredivisie": "https://a.espncdn.com/i/leaguelogos/soccer/500/11.png",
  "Primeira-Liga": "https://a.espncdn.com/i/leaguelogos/soccer/500/14.png"
};
function getLeagueLogoUrl(leagueName) {
  if (!leagueName) return null;
  if (LEAGUE_LOGOS[leagueName]) return LEAGUE_LOGOS[leagueName];
  const lower = leagueName.toLowerCase();
  for (const [k, v] of Object.entries(LEAGUE_LOGOS)) {
    if (lower.includes(k.toLowerCase())) return v;
  }
  return "https://a.espncdn.com/i/leaguelogos/soccer/500/2.png";
}
var PLAYER_DUEL_PHOTOS = [
  {
    id: "duel-1",
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a0/Marko_Divkovic_dribbling_against_Copenhagen.jpg/1280px-Marko_Divkovic_dribbling_against_Copenhagen.jpg",
    caption: "1v1 Wing Dribble Duel",
    competition: "European Clash"
  },
  {
    id: "duel-2",
    url: "https://a.espncdn.com/photo/2026/1204/r1755453_1296x729_16-9.jpg",
    caption: "Premier League Breakthrough",
    competition: "Premier League"
  },
  {
    id: "duel-3",
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/59/Gomis_and_Neust%C3%A4dter_in_a_header_duel_%28October_2017%29.jpg/1280px-Gomis_and_Neust%C3%A4dter_in_a_header_duel_%28October_2017%29.jpg",
    caption: "Aerial Midfield Duel",
    competition: "European Matchday"
  },
  {
    id: "duel-4",
    url: "https://a.espncdn.com/photo/2026/1204/r1755461_1296x729_16-9.jpg",
    caption: "Touchline Pace & Control",
    competition: "La Liga Spotlight"
  },
  {
    id: "duel-5",
    url: "https://a.espncdn.com/photo/2026/1202/r1754727_1296x729_16-9.jpg",
    caption: "Attacking Breakaway",
    competition: "La Liga"
  },
  {
    id: "duel-6",
    url: "https://a.espncdn.com/photo/2026/1125/r1751380_1296x729_16-9.jpg",
    caption: "High-Press Match Intensity",
    competition: "Premier League"
  },
  {
    id: "duel-7",
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9e/Arsenal_Ladies_Vs_Liverpool_%2818420785272%29.jpg/1280px-Arsenal_Ladies_Vs_Liverpool_%2818420785272%29.jpg",
    caption: "Box-to-Box Midfield Battle",
    competition: "English Football"
  },
  {
    id: "duel-8",
    url: "https://a.espncdn.com/photo/2026/1129/r1753016_1296x729_16-9.jpg",
    caption: "Set-Piece & Corner Threat",
    competition: "UEFA Spotlight"
  },
  {
    id: "duel-9",
    url: "https://a.espncdn.com/photo/2026/1202/r1754731_1296x729_16-9.jpg",
    caption: "Derby Tactical Clash",
    competition: "Premier League"
  },
  {
    id: "duel-10",
    url: "https://a.espncdn.com/photo/2026/1126/r1751439_1296x729_16-9.jpg",
    caption: "Champions League Build-Up",
    competition: "UEFA Champions League"
  },
  {
    id: "duel-11",
    url: "https://a.espncdn.com/photo/2026/1128/r1752386_1296x729_16-9.jpg",
    caption: "Final Third Duel",
    competition: "La Liga"
  },
  {
    id: "duel-12",
    url: "https://a.espncdn.com/photo/2026/1203/r1754793_1296x729_16-9.jpg",
    caption: "Counter-Attack Transition",
    competition: "Spanish Matchday"
  }
];

// src/services/footballDataService.ts
var CACHE_FILE = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_VERSION ? path.join("/tmp", "football_data_posters_cache.json") : path.join(process.cwd(), "src/data/football_data_posters_cache.json");
var CACHE_TTL_MS = 12 * 60 * 60 * 1e3;
var VENUE_LOOKUP = {
  Arsenal: "Emirates Stadium, London",
  "Arsenal FC": "Emirates Stadium, London",
  Chelsea: "Stamford Bridge, London",
  "Chelsea FC": "Stamford Bridge, London",
  Liverpool: "Anfield, Liverpool",
  "Liverpool FC": "Anfield, Liverpool",
  "Manchester City": "Etihad Stadium, Manchester",
  "Manchester City FC": "Etihad Stadium, Manchester",
  "Manchester United": "Old Trafford, Manchester",
  "Manchester United FC": "Old Trafford, Manchester",
  Tottenham: "Tottenham Hotspur Stadium, London",
  "Tottenham Hotspur FC": "Tottenham Hotspur Stadium, London",
  "Newcastle United": "St. James' Park, Newcastle",
  "Aston Villa": "Villa Park, Birmingham",
  "Real Madrid": "Santiago Bernab\xE9u, Madrid",
  "Real Madrid CF": "Santiago Bernab\xE9u, Madrid",
  Barcelona: "Estadi Ol\xEDmpic / Camp Nou, Barcelona",
  "FC Barcelona": "Estadi Ol\xEDmpic / Camp Nou, Barcelona",
  "Atl\xE9tico Madrid": "C\xEDvitas Metropolitano, Madrid",
  "Club Atl\xE9tico de Madrid": "C\xEDvitas Metropolitano, Madrid",
  "Bayern M\xFCnchen": "Allianz Arena, Munich",
  "FC Bayern M\xFCnchen": "Allianz Arena, Munich",
  "Borussia Dortmund": "Signal Iduna Park, Dortmund",
  "Bayer 04 Leverkusen": "BayArena, Leverkusen",
  "RB Leipzig": "Red Bull Arena, Leipzig",
  "Paris Saint-Germain": "Parc des Princes, Paris",
  "Paris Saint-Germain FC": "Parc des Princes, Paris",
  Inter: "San Siro, Milan",
  "FC Internazionale Milano": "San Siro, Milan",
  Milan: "San Siro, Milan",
  "AC Milan": "San Siro, Milan",
  Juventus: "Allianz Stadium, Turin",
  "Juventus FC": "Allianz Stadium, Turin",
  Napoli: "Stadio Diego Armando Maradona, Naples",
  "SSC Napoli": "Stadio Diego Armando Maradona, Naples"
};
var memoryCache = null;
function getKnownVenue(teamName) {
  if (VENUE_LOOKUP[teamName]) return VENUE_LOOKUP[teamName];
  for (const [key, venue] of Object.entries(VENUE_LOOKUP)) {
    if (teamName.toLowerCase().includes(key.toLowerCase())) return venue;
  }
  return `${teamName} Stadium`;
}
function normalizeTeamName(raw) {
  return raw.replace(/\b(FC|CF|SSC|AFC|SC|VfB|1\.)\b/g, "").trim().replace(/\s+/g, " ");
}
async function fetchUpcomingPosterFixtures(options) {
  const { fallbackMatches, teamsMap: teamsMap2, forceRefresh } = options;
  const now = Date.now();
  if (!forceRefresh) {
    if (memoryCache && now - memoryCache.timestamp < CACHE_TTL_MS) {
      return {
        fixtures: memoryCache.fixtures,
        fromCache: true,
        cacheAgeHours: Math.round((now - memoryCache.timestamp) / (1e3 * 60 * 60) * 10) / 10
      };
    }
    try {
      if (fs.existsSync(CACHE_FILE)) {
        const raw = fs.readFileSync(CACHE_FILE, "utf-8");
        const parsed = JSON.parse(raw);
        if (parsed && parsed.timestamp && now - parsed.timestamp < CACHE_TTL_MS && Array.isArray(parsed.fixtures) && parsed.fixtures.length > 0) {
          memoryCache = parsed;
          return {
            fixtures: parsed.fixtures,
            fromCache: true,
            cacheAgeHours: Math.round((now - parsed.timestamp) / (1e3 * 60 * 60) * 10) / 10
          };
        }
      }
    } catch (err) {
      console.warn("Failed to read poster cache file:", err);
    }
  }
  const footballDataToken = (process.env.FOOTBALL_DATA_API_KEY || "").trim();
  if (footballDataToken) {
    try {
      const today = /* @__PURE__ */ new Date();
      const dateFrom = today.toISOString().split("T")[0];
      const maxWindowAhead = new Date(today.getTime() + 9 * 24 * 60 * 60 * 1e3);
      const dateTo = maxWindowAhead.toISOString().split("T")[0];
      const apiUrl = `https://api.football-data.org/v4/matches?dateFrom=${dateFrom}&dateTo=${dateTo}&competitions=PL,PD,BL1,SA,FL1,CL`;
      const res = await fetch(apiUrl, {
        headers: {
          "X-Auth-Token": footballDataToken
        }
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.matches) && data.matches.length > 0) {
          const parsedFixtures = data.matches.map((m) => {
            const homeRaw = m.homeTeam?.name || "Home";
            const awayRaw = m.awayTeam?.name || "Away";
            const homeClean = normalizeTeamName(homeRaw);
            const awayClean = normalizeTeamName(awayRaw);
            const homeTeamData = teamsMap2.get(homeClean) || teamsMap2.get(homeRaw);
            const awayTeamData = teamsMap2.get(awayClean) || teamsMap2.get(awayRaw);
            const sim = simulateMatch(
              {
                homeTeam: homeClean,
                awayTeam: awayClean,
                homeElo: homeTeamData?.elo ?? 1580,
                awayElo: awayTeamData?.elo ?? 1550
              },
              teamsMap2
            );
            const homeCrest = m.homeTeam?.crest || getTeamCrestUrl(homeClean) || getTeamCrestUrl(homeRaw) || "";
            const awayCrest = m.awayTeam?.crest || getTeamCrestUrl(awayClean) || getTeamCrestUrl(awayRaw) || "";
            return {
              id: `fd_${m.id}`,
              utcDate: m.utcDate,
              dateStr: m.utcDate ? m.utcDate.split("T")[0] : dateFrom,
              status: m.status === "IN_PLAY" ? "IN_PLAY" : "SCHEDULED",
              competition: {
                id: m.competition?.id,
                name: m.competition?.name || "Top League",
                code: m.competition?.code || "SOC",
                emblem: m.competition?.emblem || getLeagueLogoUrl(m.competition?.name || "")
              },
              matchday: m.matchday,
              stage: m.stage,
              venue: getKnownVenue(homeClean),
              homeTeam: {
                id: m.homeTeam?.id,
                name: homeClean,
                shortName: m.homeTeam?.shortName || getTeamShortCode(homeClean),
                tla: m.homeTeam?.tla || getTeamShortCode(homeClean),
                crest: homeCrest,
                elo: homeTeamData?.elo
              },
              awayTeam: {
                id: m.awayTeam?.id,
                name: awayClean,
                shortName: m.awayTeam?.shortName || getTeamShortCode(awayClean),
                tla: m.awayTeam?.tla || getTeamShortCode(awayClean),
                crest: awayCrest,
                elo: awayTeamData?.elo
              },
              homeGoalsPred: sim.expectedHomeGoals,
              awayGoalsPred: sim.expectedAwayGoals,
              probabilities: {
                homeWin: sim.homeWinProb,
                draw: sim.drawProb,
                awayWin: sim.awayWinProb,
                over25: sim.overUnder.over25,
                btts: sim.btts.yes
              },
              odds: {
                home: sim.fairOdds.home,
                draw: sim.fairOdds.draw,
                away: sim.fairOdds.away
              },
              source: "football-data.org"
            };
          });
          parsedFixtures.sort((a, b) => a.utcDate.localeCompare(b.utcDate));
          const cacheObj = {
            timestamp: now,
            fixtures: parsedFixtures
          };
          memoryCache = cacheObj;
          try {
            fs.writeFileSync(CACHE_FILE, JSON.stringify(cacheObj, null, 2), "utf-8");
          } catch (err) {
            console.warn("Failed to persist poster cache to disk:", err);
          }
          return {
            fixtures: parsedFixtures,
            fromCache: false,
            cacheAgeHours: 0
          };
        }
      } else {
        console.warn(`Football-Data.org API responded with status ${res.status}`);
      }
    } catch (err) {
      console.warn("Football-Data.org API request failed, switching to local cache/fixtures:", err);
    }
  }
  const todayIso = (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
  const upcomingLocal = fallbackMatches.filter((m) => m.status === "UPCOMING" && m.date >= todayIso).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 16);
  if (upcomingLocal.length < 3) {
    try {
      const espnResults = await Promise.all(
        ["ENG-Premier League", "ESP-La Liga", "ITA-Serie A", "GER-Bundesliga", "FRA-Ligue 1"].map(
          (leagueKey) => fetchEspnUpcomingFixtures(leagueKey, false).catch(() => [])
        )
      );
      const espnUpcoming = espnResults.flat().filter((f) => f.state === "pre" || f.state === "in").sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso)).slice(0, 16);
      if (espnUpcoming.length > 0) {
        const espnPosters = espnUpcoming.map((f, idx) => {
          const homeName = standardizeTeamName(f.homeTeam);
          const awayName = standardizeTeamName(f.awayTeam);
          const homeTeamData = teamsMap2.get(homeName);
          const awayTeamData = teamsMap2.get(awayName);
          const sim = simulateMatch(
            {
              homeTeam: homeName,
              awayTeam: awayName,
              homeElo: homeTeamData?.elo ?? 1580,
              awayElo: awayTeamData?.elo ?? 1550
            },
            teamsMap2
          );
          return {
            id: `espn_poster_${f.espnId || idx + 1}`,
            utcDate: f.kickoffIso,
            dateStr: f.date,
            status: f.state === "in" ? "IN_PLAY" : "SCHEDULED",
            competition: {
              name: f.league,
              code: f.league.slice(0, 3).toUpperCase(),
              emblem: getLeagueLogoUrl(f.league)
            },
            venue: f.venue || getKnownVenue(homeName),
            homeTeam: {
              name: homeName,
              shortName: getTeamShortCode(homeName),
              tla: getTeamShortCode(homeName),
              crest: getTeamCrestUrl(homeName) || "",
              elo: homeTeamData?.elo
            },
            awayTeam: {
              name: awayName,
              shortName: getTeamShortCode(awayName),
              tla: getTeamShortCode(awayName),
              crest: getTeamCrestUrl(awayName) || "",
              elo: awayTeamData?.elo
            },
            homeGoalsPred: sim.expectedHomeGoals,
            awayGoalsPred: sim.expectedAwayGoals,
            probabilities: {
              homeWin: sim.homeWinProb,
              draw: sim.drawProb,
              awayWin: sim.awayWinProb,
              over25: sim.overUnder.over25,
              btts: sim.btts.yes
            },
            odds: {
              home: sim.fairOdds.home,
              draw: sim.fairOdds.draw,
              away: sim.fairOdds.away
            },
            source: "internal"
          };
        });
        memoryCache = { timestamp: now, fixtures: espnPosters };
        return {
          fixtures: espnPosters,
          fromCache: false,
          cacheAgeHours: 0
        };
      }
    } catch (err) {
      console.warn("ESPN poster fallback failed:", err);
    }
  }
  const fallbackFixtures = upcomingLocal.map((m) => {
    const defaultKickoffUtc = `${m.date}T19:00:00Z`;
    return {
      id: `local_${m.id}`,
      utcDate: m.kickoffIso || defaultKickoffUtc,
      dateStr: m.date,
      status: "SCHEDULED",
      competition: {
        name: m.league,
        code: m.league.slice(0, 3).toUpperCase(),
        emblem: getLeagueLogoUrl(m.league)
      },
      venue: getKnownVenue(m.homeTeam),
      homeTeam: {
        name: m.homeTeam,
        shortName: getTeamShortCode(m.homeTeam),
        tla: getTeamShortCode(m.homeTeam),
        crest: getTeamCrestUrl(m.homeTeam) || "",
        elo: teamsMap2.get(m.homeTeam)?.elo
      },
      awayTeam: {
        name: m.awayTeam,
        shortName: getTeamShortCode(m.awayTeam),
        tla: getTeamShortCode(m.awayTeam),
        crest: getTeamCrestUrl(m.awayTeam) || "",
        elo: teamsMap2.get(m.awayTeam)?.elo
      },
      homeGoalsPred: m.homeGoalsPred,
      awayGoalsPred: m.awayGoalsPred,
      probabilities: m.probabilities,
      odds: m.odds,
      source: "internal"
    };
  });
  return {
    fixtures: fallbackFixtures,
    fromCache: false,
    cacheAgeHours: 0
  };
}

// src/services/mediaPhotoService.ts
var PHOTO_CACHE_TTL_MS = 20 * 60 * 1e3;
var memoryPhotoCache = null;
var ESPN_LEAGUE_FEEDS = [
  { slug: "eng.1", label: "Premier League" },
  { slug: "uefa.champions", label: "UEFA Champions League" },
  { slug: "esp.1", label: "La Liga" },
  { slug: "ita.1", label: "Serie A" },
  { slug: "ger.1", label: "Bundesliga" },
  { slug: "fra.1", label: "Ligue 1" }
];
function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
async function fetchEspnNewsPhotos() {
  const results = [];
  await Promise.all(
    ESPN_LEAGUE_FEEDS.map(async (feed) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5e3);
      try {
        const res = await fetch(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/${feed.slug}/news?limit=10`,
          {
            signal: controller.signal,
            headers: { "User-Agent": "SoccerPredictor-MediaHub/2.0" }
          }
        );
        if (!res.ok) return;
        const json = await res.json();
        for (const article of json.articles || []) {
          for (const img of article.images || []) {
            if (img.url && img.url.startsWith("https://a.espncdn.com/photo/") && (img.width ?? 0) >= 900) {
              results.push({
                id: `espn_${feed.slug}_${Buffer.from(img.url).toString("base64").slice(-10)}`,
                url: img.url,
                caption: (img.caption || article.headline || `${feed.label} Matchday`).slice(0, 90),
                competition: feed.label
              });
            }
          }
        }
      } catch {
      } finally {
        clearTimeout(timeout);
      }
    })
  );
  return results;
}
async function fetchWikimediaDuelPhotos() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5e3);
  try {
    const url = "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=%22association+football%22+match+OR+duel+OR+dribbling&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1280&format=json";
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "SoccerPredictor-MediaHub/2.0" }
    });
    if (!res.ok) return [];
    const data = await res.json();
    const out = [];
    for (const page of Object.values(data.query?.pages || {})) {
      const info = page.imageinfo?.[0];
      const imgUrl = info?.thumburl || info?.url;
      if (imgUrl && info?.mime === "image/jpeg" && (info.width ?? 0) >= 900 && !String(page.title || "").toLowerCase().includes("basketball")) {
        const cleanTitle = String(page.title || "Matchday Action").replace(/^File:/i, "").replace(/\.[a-z]+$/i, "").replace(/_/g, " ").slice(0, 70);
        out.push({
          id: `wiki_${page.pageid}`,
          url: imgUrl,
          caption: cleanTitle,
          competition: "Google / Wikimedia Sports"
        });
      }
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}
async function getCombinedDuelPhotos(forceRefresh = false) {
  const now = Date.now();
  let apiPhotos = [];
  if (!forceRefresh && memoryPhotoCache && now - memoryPhotoCache.timestamp < PHOTO_CACHE_TTL_MS) {
    apiPhotos = memoryPhotoCache.photos;
  } else {
    const [espnPhotos, wikiPhotos] = await Promise.all([
      fetchEspnNewsPhotos(),
      fetchWikimediaDuelPhotos()
    ]);
    apiPhotos = [...espnPhotos, ...wikiPhotos];
    if (apiPhotos.length > 0) {
      memoryPhotoCache = { timestamp: now, photos: apiPhotos };
    }
  }
  const seenUrls = /* @__PURE__ */ new Set();
  const combined = [];
  for (const photo of [...apiPhotos, ...PLAYER_DUEL_PHOTOS]) {
    if (!seenUrls.has(photo.url)) {
      seenUrls.add(photo.url);
      combined.push(photo);
    }
  }
  return {
    photos: shuffleArray(combined),
    liveApiCount: apiPhotos.length,
    curatedCount: PLAYER_DUEL_PHOTOS.length
  };
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path2.dirname(__filename);
var app = express();
app.disable("x-powered-by");
var PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3e3;
var isProd = process.env.NODE_ENV === "production";
var allowedOrigins = process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean) : null;
app.use(
  cors(
    allowedOrigins && allowedOrigins.length > 0 ? { origin: allowedOrigins } : void 0
  )
);
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});
app.post(
  "/api/bet-slip/analyze",
  express.json({ limit: "8mb" }),
  async (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return res.status(400).json({ error: "Invalid request payload." });
      }
      const result = await analyzeBetSlipImage({
        imageBase64: body.imageBase64,
        mimeType: body.mimeType
      });
      return res.json(result);
    } catch (error) {
      const errObj = error;
      const status = typeof errObj?.statusCode === "number" ? errObj.statusCode : typeof errObj?.status === "number" ? errObj.status : 500;
      const safeStatus = status >= 400 && status < 600 ? status : 500;
      console.error("Bet slip analysis failed:", errObj?.message || error);
      if (safeStatus === 400 || safeStatus === 413 || safeStatus === 503) {
        return res.status(safeStatus).json({ error: errObj?.message || "Unable to process bet slip image." });
      }
      if (safeStatus === 429) {
        return res.status(429).json({ error: "Vision analysis rate limit reached. Please wait a moment and try again." });
      }
      return res.status(500).json({ error: "Failed to analyze bet slip image." });
    }
  }
);
app.use(express.json({ limit: "512kb" }));
app.post("/api/bet-slip/optimize-missing", async (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: "Invalid request payload." });
    }
    const assessments = await evaluateMissingLegsWithGemini(body.legs);
    return res.json({ assessments });
  } catch (error) {
    const errObj = error;
    const status = typeof errObj?.statusCode === "number" ? errObj.statusCode : typeof errObj?.status === "number" ? errObj.status : 500;
    const safeStatus = status >= 400 && status < 600 ? status : 500;
    console.error("Missing-leg Gemini evaluation failed:", errObj?.message || error);
    if (safeStatus === 400 || safeStatus === 503) {
      return res.status(safeStatus).json({ error: errObj?.message || "Unable to evaluate missing fixtures." });
    }
    if (safeStatus === 429) {
      return res.status(429).json({ error: "AI rate limit reached. Please wait a moment and try again." });
    }
    return res.status(500).json({ error: "Failed to evaluate missing fixtures with AI." });
  }
});
app.post("/api/bet-slip/ground-context", async (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: "Invalid request payload." });
    }
    const assessments = await evaluateLiveContextWithGrounding(body.legs);
    return res.json({ assessments });
  } catch (error) {
    const errObj = error;
    const status = typeof errObj?.statusCode === "number" ? errObj.statusCode : typeof errObj?.status === "number" ? errObj.status : 500;
    const safeStatus = status >= 400 && status < 600 ? status : 500;
    console.error("Bet slip Search Grounding failed:", errObj?.message || error);
    if (safeStatus === 400 || safeStatus === 503) {
      return res.status(safeStatus).json({ error: errObj?.message || "Unable to fetch live search context." });
    }
    if (safeStatus === 429) {
      return res.status(429).json({ error: "Search grounding rate limit reached. Please wait a moment and try again." });
    }
    return res.status(500).json({ error: "Failed to fetch live search context for bet slip legs." });
  }
});
function resolveDataFile(filename) {
  const candidates = [
    path2.join(__dirname, "src/data", filename),
    path2.join(__dirname, "../src/data", filename),
    path2.join(process.cwd(), "src/data", filename)
  ];
  for (const candidate of candidates) {
    if (fs2.existsSync(candidate)) return candidate;
  }
  return path2.join(process.cwd(), "src/data", filename);
}
var matchesFilePath = resolveDataFile("matches.json");
var teamsFilePath = resolveDataFile("teams.json");
var trackerDir = path2.join(os.tmpdir(), "soccer-predictor");
var trackerFilePath = path2.join(trackerDir, "tracker_ledger.json");
var archiveMatches = [];
var archiveTeams = [];
var activeMatches = [];
var activeTeams = [];
var teamsMap = /* @__PURE__ */ new Map();
var trackerLedger = createEmptyLedger();
function saveTrackerLedger(ledger) {
  try {
    fs2.mkdirSync(trackerDir, { recursive: true });
    fs2.writeFileSync(trackerFilePath, JSON.stringify(ledger, null, 2), "utf-8");
  } catch (err) {
    console.error("Failed to persist tracker ledger:", err);
  }
}
function refreshTeamsMap(list) {
  teamsMap.clear();
  for (const t of list) {
    teamsMap.set(t.name, t);
  }
}
try {
  if (fs2.existsSync(matchesFilePath)) {
    archiveMatches = JSON.parse(fs2.readFileSync(matchesFilePath, "utf-8"));
    activeMatches = [...archiveMatches];
  }
  if (fs2.existsSync(teamsFilePath)) {
    archiveTeams = JSON.parse(fs2.readFileSync(teamsFilePath, "utf-8"));
    activeTeams = [...archiveTeams];
    refreshTeamsMap(activeTeams);
  }
  if (fs2.existsSync(trackerFilePath)) {
    const rawLedger = JSON.parse(fs2.readFileSync(trackerFilePath, "utf-8"));
    trackerLedger = reconcileTrackerLedger(rawLedger, activeMatches);
    saveTrackerLedger(trackerLedger);
  } else {
    trackerLedger = reconcileTrackerLedger(createEmptyLedger(), activeMatches);
    saveTrackerLedger(trackerLedger);
  }
} catch (err) {
  console.error("Failed to load initial match data:", err);
}
async function forwardToPythonML(endpoint, payload) {
  const baseUrl = process.env.PYTHON_ML_API_URL?.trim().replace(/\/+$/, "");
  if (!baseUrl) return null;
  const headers = {
    "Content-Type": "application/json"
  };
  const secret = process.env.PYTHON_ML_SECRET?.trim();
  if (secret) {
    headers["X-ML-Secret"] = secret;
  }
  try {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6e3)
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.warn(`FastAPI ML proxy (${endpoint}) unavailable, using TS parity fallback:`, err);
    return null;
  }
}
function toPythonMatchRecord(m) {
  return {
    id: m.id,
    date: m.date,
    league: m.league,
    homeTeam: m.homeTeam,
    awayTeam: m.awayTeam,
    status: m.status,
    realHomeGoals: m.realHomeGoals,
    realAwayGoals: m.realAwayGoals,
    realXG: m.realXG,
    matchStats: m.matchStats,
    odds: m.odds
  };
}
function toPythonContext(override) {
  return {
    home_rest_days: override.homeRestDays ?? null,
    away_rest_days: override.awayRestDays ?? null,
    home_travel_fatigue: override.homeTravelFatigue ?? 0,
    away_travel_fatigue: override.awayTravelFatigue ?? 0,
    home_missing_striker: Boolean(override.homeMissingStriker),
    home_missing_midfield: Boolean(override.homeMissingMidfield),
    home_missing_defense: Boolean(override.homeMissingDefense),
    home_missing_gk: Boolean(override.homeMissingGk),
    away_missing_striker: Boolean(override.awayMissingStriker),
    away_missing_midfield: Boolean(override.awayMissingMidfield),
    away_missing_defense: Boolean(override.awayMissingDefense),
    away_missing_gk: Boolean(override.awayMissingGk),
    stakes: override.stakes || "STANDARD"
  };
}
app.get("/api/health", (_req, res) => {
  res.json({
    status: "healthy",
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    matchesCount: activeMatches.length,
    teamsCount: activeTeams.length,
    mlGateway: process.env.PYTHON_ML_API_URL?.trim() ? "python-fastapi" : "ts-parity-dixon-coles",
    cache: soccerDataCache.getInfo()
  });
});
app.get("/api/matches", (req, res) => {
  const { league, status, search, limit = "1500", offset = "0" } = req.query;
  let filtered = [...activeMatches];
  if (league && typeof league === "string" && league !== "ALL") {
    filtered = filtered.filter((m) => m.league === league);
  }
  if (status && typeof status === "string" && status !== "ALL") {
    filtered = filtered.filter((m) => m.status === status);
  }
  if (search && typeof search === "string" && search.trim()) {
    const q = search.toLowerCase().trim();
    filtered = filtered.filter(
      (m) => m.homeTeam.toLowerCase().includes(q) || m.awayTeam.toLowerCase().includes(q) || m.league.toLowerCase().includes(q)
    );
  }
  const start = parseInt(offset, 10) || 0;
  const count = parseInt(limit, 10) || 1500;
  res.json({
    total: filtered.length,
    limit: count,
    offset: start,
    matches: filtered.slice(start, start + count)
  });
});
app.get("/api/teams", (req, res) => {
  const { league } = req.query;
  let result = [...activeTeams];
  if (league && typeof league === "string" && league !== "ALL") {
    result = result.filter((t) => t.league === league);
  }
  result.sort((a, b) => b.elo - a.elo);
  res.json(result);
});
app.get("/api/posters/upcoming", async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === "true";
    const data = await fetchUpcomingPosterFixtures({
      fallbackMatches: activeMatches,
      teamsMap,
      forceRefresh
    });
    return res.json({
      status: "success",
      count: data.fixtures.length,
      fromCache: data.fromCache,
      cacheAgeHours: data.cacheAgeHours,
      fixtures: data.fixtures
    });
  } catch (error) {
    console.error("Poster fixtures fetch failed:", error);
    return res.status(500).json({ error: "Failed to fetch poster fixtures" });
  }
});
app.get("/api/media/duel-photos", async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === "true";
    const result = await getCombinedDuelPhotos(forceRefresh);
    return res.json({
      status: "success",
      ...result
    });
  } catch (error) {
    console.error("Duel photos fetch failed:", error);
    return res.status(500).json({ error: "Failed to fetch duel photos" });
  }
});
app.post("/api/predict", (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: "Invalid simulation payload." });
    }
    const params = body;
    if (typeof params.homeTeam !== "string" || typeof params.awayTeam !== "string" || !params.homeTeam.trim() || !params.awayTeam.trim()) {
      return res.status(400).json({ error: "Both homeTeam and awayTeam are required." });
    }
    const result = simulateMatch(params, teamsMap);
    return res.json(result);
  } catch (error) {
    console.error("Simulation failed:", error);
    return res.status(500).json({ error: "Simulation failed" });
  }
});
app.post("/api/analyst/analyze-match", async (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: "Invalid match analysis payload." });
    }
    const matchId = typeof body.matchId === "string" ? body.matchId : body.match?.id;
    const targetMatch = (matchId ? activeMatches.find((m) => m.id === matchId) : void 0) || (body.match && typeof body.match.homeTeam === "string" && typeof body.match.awayTeam === "string" ? body.match : void 0);
    if (!targetMatch) {
      return res.status(404).json({ error: "Match not found for 3-pillar analysis." });
    }
    const override = body.override ?? createDefaultContextOverride(targetMatch);
    const baseline = analyzeMatchThreePillars(targetMatch, activeMatches, activeTeams, override);
    const pyRes = await forwardToPythonML("/analyze-match", {
      match: toPythonMatchRecord(targetMatch),
      history: activeMatches.filter((m) => m.status === "FINISHED" && m.date < targetMatch.date).slice(-400).map(toPythonMatchRecord),
      context: toPythonContext(override),
      rho: baseline.rho
    });
    if (pyRes && pyRes.pillarC) {
      return res.json({
        ...baseline,
        engineSource: "python-fastapi",
        pillarA: { ...baseline.pillarA, ...pyRes.pillarA || {} },
        pillarB: { ...baseline.pillarB, ...pyRes.pillarB || {} },
        pillarC: { ...baseline.pillarC, ...pyRes.pillarC || {} }
      });
    }
    return res.json(baseline);
  } catch (error) {
    console.error("3-Pillar match analysis failed:", error);
    return res.status(500).json({ error: "Failed to analyze match across 3 pillars." });
  }
});
app.post("/api/analyst/brief", async (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== "object" || !body.match || typeof body.match.homeTeam !== "string" || typeof body.match.awayTeam !== "string" || !body.analysis || !body.analysis.pillarA || !body.analysis.pillarB || !body.analysis.pillarC) {
      return res.status(400).json({ error: "Valid match and 3-pillar analysis payload required." });
    }
    const brief = await generateAnalystBrief({
      match: {
        id: body.match.id,
        homeTeam: body.match.homeTeam,
        awayTeam: body.match.awayTeam,
        league: body.match.league || "League Fixture",
        date: body.match.date || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
        odds: body.match.odds
      },
      analysis: body.analysis,
      override: body.override ?? null
    });
    return res.json(brief);
  } catch (error) {
    const errObj = error;
    const status = typeof errObj?.statusCode === "number" ? errObj.statusCode : typeof errObj?.status === "number" ? errObj.status : 500;
    const safeStatus = status >= 400 && status < 600 ? status : 500;
    console.error("Gemini analyst brief failed:", errObj?.message || error);
    if (safeStatus === 400 || safeStatus === 503) {
      return res.status(safeStatus).json({ error: errObj?.message || "Unable to generate analyst brief." });
    }
    if (safeStatus === 429) {
      return res.status(429).json({ error: "AI rate limit reached. Please wait a moment and try again." });
    }
    return res.status(500).json({ error: "Failed to generate AI analyst brief." });
  }
});
app.post("/api/backtest", async (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: "Invalid backtest payload." });
    }
    const params = body;
    const result = runBacktest(activeMatches, params);
    const pyValidation = await forwardToPythonML("/backtest/time-split", {
      matches: activeMatches.filter((m) => m.status === "FINISHED").slice(-800).map(toPythonMatchRecord),
      strategy: params.strategy || "VALUE_BET",
      minEdgePercent: params.minEdgePercent ?? 5,
      betSize: params.betSize ?? 50,
      initialBankroll: params.initialBankroll ?? 2e3
    });
    if (pyValidation && typeof pyValidation.brierScore === "number") {
      return res.json({
        ...result,
        brierScore: pyValidation.brierScore,
        logLoss: pyValidation.logLoss ?? result.logLoss,
        accuracy1X2Pct: pyValidation.accuracy1X2Pct ?? result.accuracy1X2Pct,
        splitDate: pyValidation.splitDate ?? result.splitDate,
        trainMatchesCount: pyValidation.trainMatchesCount ?? result.trainMatchesCount,
        validationMatchesCount: pyValidation.validationMatchesCount ?? result.validationMatchesCount,
        reliabilityBins: Array.isArray(pyValidation.reliabilityBins) && pyValidation.reliabilityBins.length > 0 ? pyValidation.reliabilityBins : result.reliabilityBins
      });
    }
    return res.json(result);
  } catch (error) {
    console.error("Backtest failed:", error);
    return res.status(500).json({ error: "Backtest failed" });
  }
});
app.post("/api/calibrate/nightly", async (req, res) => {
  try {
    const body = req.body || {};
    const trainSplitPct = typeof body.trainSplitPct === "number" && Number.isFinite(body.trainSplitPct) ? Math.max(30, Math.min(90, body.trainSplitPct)) : 70;
    const finished = activeMatches.filter(
      (m) => m.status === "FINISHED" && m.realHomeGoals !== null && m.realAwayGoals !== null
    );
    const tsCalibration = runTimeSplitCalibration(activeMatches, trainSplitPct);
    const pyCal = await forwardToPythonML("/calibrate/nightly", finished.slice(-900).map(toPythonMatchRecord));
    if (pyCal && typeof pyCal.brierScore === "number") {
      return res.json({
        calibratedAt: (/* @__PURE__ */ new Date()).toISOString(),
        engineSource: "python-fastapi",
        rho: pyCal.tunedRho ?? -0.075,
        totalFinishedMatches: finished.length,
        brierScore: pyCal.brierScore,
        logLoss: pyCal.logLoss ?? tsCalibration.logLoss,
        accuracy1X2Pct: pyCal.accuracy1X2Pct ?? tsCalibration.accuracy1X2Pct,
        splitDate: pyCal.splitDate ?? tsCalibration.splitDate,
        trainMatchesCount: pyCal.trainMatchesCount ?? tsCalibration.trainMatchesCount,
        validationMatchesCount: pyCal.validationMatchesCount ?? tsCalibration.validationMatchesCount,
        reliabilityBins: Array.isArray(pyCal.reliabilityBins) && pyCal.reliabilityBins.length > 0 ? pyCal.reliabilityBins : tsCalibration.reliabilityBins
      });
    }
    return res.json({
      calibratedAt: (/* @__PURE__ */ new Date()).toISOString(),
      engineSource: "ts-parity-dixon-coles",
      rho: -0.075,
      totalFinishedMatches: finished.length,
      ...tsCalibration
    });
  } catch (error) {
    console.error("Nightly calibration failed:", error);
    return res.status(500).json({ error: "Nightly calibration failed." });
  }
});
app.get("/api/soccerdata/config", (_req, res) => {
  const mappings = getTeamMappings();
  const totalAliases = Object.values(mappings).reduce((acc, arr) => acc + arr.length, 0);
  res.json({
    leagues: LEAGUE_DICT,
    canonicalTeamsCount: Object.keys(mappings).length,
    totalAliasesCount: totalAliases,
    teamMappings: mappings,
    cache: soccerDataCache.getInfo()
  });
});
app.post("/api/soccerdata/team-mappings", (req, res) => {
  const body = req.body;
  const canonical = typeof body?.canonical === "string" ? body.canonical.trim() : "";
  const alias = typeof body?.alias === "string" ? body.alias.trim() : "";
  const forbiddenKeys = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
  if (!canonical || !alias || canonical.length > 100 || alias.length > 100 || forbiddenKeys.has(canonical) || forbiddenKeys.has(alias)) {
    return res.status(400).json({ error: "Valid canonical and alias team names are required." });
  }
  const updated = addTeamMapping(canonical, alias);
  return res.json({
    canonicalTeamsCount: Object.keys(updated).length,
    totalAliasesCount: Object.values(updated).reduce((acc, arr) => acc + arr.length, 0),
    teamMappings: updated
  });
});
app.post("/api/soccerdata/cache/clear", (_req, res) => {
  soccerDataCache.clear();
  res.json({ cleared: true, cache: soccerDataCache.getInfo() });
});
app.post("/api/soccerdata/reset", (_req, res) => {
  activeMatches = [...archiveMatches];
  activeTeams = [...archiveTeams];
  refreshTeamsMap(activeTeams);
  res.json({
    matchesCount: activeMatches.length,
    teamsCount: activeTeams.length,
    matches: activeMatches,
    teams: activeTeams
  });
});
var inFlightSyncs = /* @__PURE__ */ new Map();
async function executeCoalescedSync(options) {
  const dedupKey = `${[...options.leagues].sort().join(",")}|${options.season}|${options.mergeWithArchive}`;
  const existingPromise = inFlightSyncs.get(dedupKey);
  if (existingPromise) {
    return existingPromise;
  }
  const run = (async () => {
    const syncResult = await syncSoccerData({
      leagues: options.leagues,
      season: options.season,
      noCache: options.noCache,
      seedTeams: archiveTeams
    });
    if (options.mergeWithArchive) {
      const syncedLeagueNames = new Set(syncResult.matches.map((m) => m.league));
      const previousLiveRemainder = activeMatches.filter(
        (m) => !syncedLeagueNames.has(m.league) && m.source?.startsWith("soccerdata:")
      );
      const coveredLeagues = /* @__PURE__ */ new Set([
        ...syncedLeagueNames,
        ...previousLiveRemainder.map((m) => m.league)
      ]);
      const archiveRemainder = archiveMatches.filter((m) => !coveredLeagues.has(m.league));
      activeMatches = [...syncResult.matches, ...previousLiveRemainder, ...archiveRemainder];
      const liveTeamNames = new Set(syncResult.teams.map((t) => t.name));
      const previousTeamsRemainder = activeTeams.filter((t) => !liveTeamNames.has(t.name));
      const coveredTeamNames = /* @__PURE__ */ new Set([
        ...liveTeamNames,
        ...previousTeamsRemainder.map((t) => t.name)
      ]);
      const archiveTeamsRemainder = archiveTeams.filter((t) => !coveredTeamNames.has(t.name));
      activeTeams = [...syncResult.teams, ...previousTeamsRemainder, ...archiveTeamsRemainder].sort(
        (a, b) => b.elo - a.elo
      );
    } else if (syncResult.matches.length > 0) {
      activeMatches = syncResult.matches;
      activeTeams = syncResult.teams;
    }
    refreshTeamsMap(activeTeams);
    trackerLedger = reconcileTrackerLedger(trackerLedger, activeMatches);
    saveTrackerLedger(trackerLedger);
    return {
      syncResult,
      matches: activeMatches,
      teams: activeTeams,
      tracker: trackerLedger
    };
  })().finally(() => {
    inFlightSyncs.delete(dedupKey);
  });
  inFlightSyncs.set(dedupKey, run);
  return run;
}
app.post("/api/soccerdata/sync", async (req, res) => {
  try {
    const body = req.body || {};
    const leagues = Array.isArray(body.leagues) ? body.leagues : ["ENG-Premier League", "ESP-La Liga", "ITA-Serie A", "GER-Bundesliga", "FRA-Ligue 1"];
    const season = typeof body.season === "string" && /^\d{4}$/.test(body.season) ? body.season : "2627";
    const noCache = Boolean(body.noCache);
    const mergeWithArchive = body.mergeWithArchive !== false;
    const synced = await executeCoalescedSync({
      leagues,
      season,
      noCache,
      mergeWithArchive
    });
    return res.json({
      ...synced.syncResult,
      matches: synced.matches,
      teams: synced.teams,
      tracker: synced.tracker,
      cache: soccerDataCache.getInfo()
    });
  } catch (error) {
    console.error("SoccerData sync failed:", error);
    return res.status(500).json({ error: "SoccerData sync failed" });
  }
});
app.get("/api/tracker", (_req, res) => {
  trackerLedger = reconcileTrackerLedger(trackerLedger, activeMatches);
  saveTrackerLedger(trackerLedger);
  res.json(trackerLedger);
});
app.post("/api/tracker/slip", (req, res) => {
  const body = req.body || {};
  if (!Array.isArray(body.legs) || body.legs.length === 0 || body.legs.length > 30) {
    return res.status(400).json({ error: "Between 1 and 30 slip legs are required." });
  }
  const hasValidLegs = body.legs.every(
    (leg) => leg && typeof leg === "object" && typeof leg.matchId === "string" && typeof leg.odds === "number" && Number.isFinite(leg.odds) && leg.odds > 0
  );
  if (!hasValidLegs) {
    return res.status(400).json({ error: "Invalid slip leg structure." });
  }
  const mode = body.mode === "SINGLES" || body.mode === "DOUBLES" ? body.mode : "PARLAY";
  const stake = typeof body.stake === "number" && Number.isFinite(body.stake) && body.stake > 0 ? body.stake : 25;
  const totalOdds = typeof body.totalOdds === "number" && Number.isFinite(body.totalOdds) && body.totalOdds > 0 ? body.totalOdds : 1;
  const potentialPayout = typeof body.potentialPayout === "number" && Number.isFinite(body.potentialPayout) && body.potentialPayout > 0 ? body.potentialPayout : stake * totalOdds;
  const { ledger, added, skippedPastCount } = addSlipToLedger(trackerLedger, {
    mode,
    stake,
    totalOdds,
    potentialPayout,
    legs: body.legs
  });
  if (!added) {
    return res.status(400).json({
      error: "At least one valid match selection is required to record a slip."
    });
  }
  trackerLedger = reconcileTrackerLedger(ledger, activeMatches);
  saveTrackerLedger(trackerLedger);
  return res.json({
    added: true,
    skippedPastCount,
    ledger: trackerLedger
  });
});
app.delete("/api/tracker/slip/:id", (req, res) => {
  const { id } = req.params;
  trackerLedger = {
    ...trackerLedger,
    lastUpdated: (/* @__PURE__ */ new Date()).toISOString(),
    slips: trackerLedger.slips.filter((s) => s.id !== id)
  };
  saveTrackerLedger(trackerLedger);
  res.json(trackerLedger);
});
app.post("/api/tracker/reset", (req, res) => {
  const body = req.body || {};
  const clientDate = typeof body.clientDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.clientDate) ? body.clientDate : void 0;
  trackerLedger = reconcileTrackerLedger(createEmptyLedger(clientDate), activeMatches);
  saveTrackerLedger(trackerLedger);
  res.json(trackerLedger);
});
app.use("/api", (_req, res) => {
  return res.status(404).json({ error: "API endpoint not found." });
});
app.use((err, req, res, next) => {
  if (err && typeof err === "object") {
    const e = err;
    if (e.type === "entity.too.large" || e.status === 413) {
      return res.status(413).json({ error: "Upload exceeds the maximum allowed payload size (5MB image)." });
    }
    if (e.status === 400 && req.path.startsWith("/api/")) {
      return res.status(400).json({ error: "Malformed JSON payload." });
    }
  }
  return next(err);
});
async function warmupTodayFixtures() {
  try {
    const synced = await executeCoalescedSync({
      leagues: [
        "ENG-Premier League",
        "ESP-La Liga",
        "ITA-Serie A",
        "GER-Bundesliga",
        "FRA-Ligue 1"
      ],
      season: "2627",
      noCache: false,
      mergeWithArchive: true
    });
    console.log(
      `Warm-up sync complete: ${synced.syncResult.matches.filter((m) => m.date >= synced.tracker.startDate).length} matches from ${synced.tracker.startDate} onward.`
    );
  } catch (err) {
    console.warn("Background SoccerData warm-up skipped:", err);
  }
}
async function startServer() {
  if (process.env.VERCEL) {
    return;
  }
  if (!isProd) {
    const vitePkg = "vite";
    const { createServer: createViteServer } = await import(vitePkg);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path2.join(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Soccer Predictor server running at http://0.0.0.0:${PORT}`);
    void warmupTodayFixtures();
  });
}
startServer();
var server_default = app;
export {
  server_default as default
};

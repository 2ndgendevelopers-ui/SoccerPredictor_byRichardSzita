// server.ts
import express from "express";
import cors from "cors";
import path2 from "path";
import fs2 from "fs";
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
  const matrix = [];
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
  const marketsToScan = allowedMarkets.length > 0 ? allowedMarkets : ["OVER_05", "OVER_15", "UNDER_35", "DC_1X", "DC_X2"];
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
          reason = `Total xG ${mkts.totalLambda.toFixed(2)} (${m.homeGoalsPred} + ${m.awayGoalsPred}) \u2192 ${prob}% chance of \u22651 goal.`;
          break;
        case "UNDER_05":
          prob = mkts.under05;
          reason = `Very low xG (${mkts.totalLambda.toFixed(2)}) \u2192 ${prob}% chance of 0-0 stalemate.`;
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
  const qualifying = candidatesPerMatch.filter((c) => c.leg.modelProb >= minProb);
  const finalPool = qualifying.length >= legCount ? qualifying : candidatesPerMatch;
  const slipLegs = finalPool.slice(0, legCount).map((c) => c.leg);
  const topCandidates = finalPool.slice(0, 24).map((c) => c.leg);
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
  const finishedMatches = matches.filter((m) => m.status === "FINISHED" && m.realHomeGoals !== null && m.realAwayGoals !== null);
  finishedMatches.forEach((m, idx) => {
    const rh = m.realHomeGoals;
    const ra = m.realAwayGoals;
    const actualOutcome = rh > ra ? 1 : rh === ra ? 2 : 3;
    const actualOver25 = rh + ra > 2.5;
    let shouldBet = false;
    let betOutcome = 1;
    let oddsUsed = m.odds.home;
    let won = false;
    if (params.strategy === "VALUE_BET") {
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
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1e4);
  let csvText = "";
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
  } finally {
    clearTimeout(timeout);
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
  } finally {
    clearTimeout(timeout);
  }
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
  allHistory.sort((a, b) => a.date.localeCompare(b.date));
  const seedMap = /* @__PURE__ */ new Map();
  for (const st of seedTeams) {
    seedMap.set(standardizeTeamName(st.name), st);
  }
  const liveTeamsMap = /* @__PURE__ */ new Map();
  const finishedMatches = [];
  allHistory.forEach((rec, idx) => {
    const homeTeam = getOrCreateTeam(liveTeamsMap, rec.homeTeam, rec.league, seedMap);
    const awayTeam = getOrCreateTeam(liveTeamsMap, rec.awayTeam, rec.league, seedMap);
    const sim = simulateMatch(
      {
        homeTeam: homeTeam.name,
        awayTeam: awayTeam.name,
        homeElo: homeTeam.elo,
        awayElo: awayTeam.elo,
        homeFormWeight: getFormMultiplier(homeTeam.form),
        awayFormWeight: getFormMultiplier(awayTeam.form),
        homeAdvantage: 0.35
      },
      liveTeamsMap
    );
    const outcomePred = sim.homeWinProb >= sim.awayWinProb && sim.homeWinProb >= sim.drawProb ? 1 : sim.awayWinProb >= sim.homeWinProb && sim.awayWinProb >= sim.drawProb ? 3 : 2;
    const top1 = sim.topScores[0]?.score ?? `${Math.round(sim.expectedHomeGoals)}-${Math.round(sim.expectedAwayGoals)}`;
    const top2 = sim.topScores[1]?.score ?? top1;
    finishedMatches.push({
      id: `sd_hist_${season}_${idx + 1}`,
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
      }
    });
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
    const sim = simulateMatch(
      {
        homeTeam: homeTeam.name,
        awayTeam: awayTeam.name,
        homeElo: homeTeam.elo,
        awayElo: awayTeam.elo,
        homeFormWeight: getFormMultiplier(homeTeam.form),
        awayFormWeight: getFormMultiplier(awayTeam.form),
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
function settleLegAgainstMatches(leg, matchMap) {
  const m = matchMap.get(leg.matchId) || matchMap.get(`${leg.date}|${leg.homeTeam}|${leg.awayTeam}`);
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
function reconcileTrackerLedger(inputLedger, matches) {
  const currentMonday = getCurrentWeekMondayIsoDate();
  const startDate = inputLedger.startDate && inputLedger.startDate <= currentMonday ? inputLedger.startDate : currentMonday;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const matchMap = /* @__PURE__ */ new Map();
  for (const m of matches) {
    matchMap.set(m.id, m);
    matchMap.set(`${m.date}|${m.homeTeam}|${m.awayTeam}`, m);
  }
  const picksMap = /* @__PURE__ */ new Map();
  for (const existing of inputLedger.picks) {
    if (existing.date < startDate) continue;
    picksMap.set(existing.id, { ...existing });
  }
  for (const m of matches) {
    if (m.date < startDate) continue;
    const lockId = `${m.id}__LOCK_PICK`;
    if (!picksMap.has(lockId)) {
      const generated = generateBestLockSlip([m], {
        tier: "BANKER",
        legCount: 1,
        allowedMarkets: ["OVER_05", "OVER_15", "UNDER_35", "DC_1X", "DC_X2"],
        scope: "ALL"
      });
      const leg = generated.slipLegs[0] ?? buildLegFromMatch(m, "OVER_05");
      picksMap.set(lockId, {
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
    }
    const outcomeId = `${m.id}__OUTCOME_1X2`;
    if (!picksMap.has(outcomeId)) {
      const oMarket = outcomeMarketForMatch(m);
      const leg = buildLegFromMatch(m, oMarket);
      picksMap.set(outcomeId, {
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
    }
  }
  const reconciledPicks = [];
  for (const pick of picksMap.values()) {
    const matched = matchMap.get(pick.matchId) || matchMap.get(`${pick.date}|${pick.homeTeam}|${pick.awayTeam}`);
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
    } else {
      reconciledPicks.push({
        ...pick,
        kickoffIso: pick.kickoffIso || matched?.kickoffIso
      });
    }
  }
  reconciledPicks.sort(
    (a, b) => (a.kickoffIso || a.date).localeCompare(b.kickoffIso || b.date)
  );
  const reconciledSlips = [];
  for (const slip of inputLedger.slips) {
    const validLegs = slip.legs.filter((l) => l.date >= startDate).map((l) => settleLegAgainstMatches(l, matchMap));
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
    startDate,
    lastUpdated: nowIso,
    picks: reconciledPicks,
    slips: reconciledSlips
  };
}
function addSlipToLedger(ledger, input) {
  const startDate = ledger.startDate || getCurrentWeekMondayIsoDate();
  const validLegs = input.legs.filter((l) => l.date >= startDate);
  const skippedPastCount = input.legs.length - validLegs.length;
  if (validLegs.length === 0) {
    return { ledger, added: false, skippedPastCount };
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
    skippedPastCount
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
function getTeamShortCode(name) {
  const words = name.replace(/[^a-zA-Z0-9\s]/g, " ").trim().split(/\s+/).filter((w) => !STRIP_WORDS.has(w.toLowerCase()));
  if (words.length === 0) return name.slice(0, 4).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 6).toUpperCase();
  return words[0].length <= 4 ? words[0].toUpperCase() : (words[0][0] + words[1][0] + (words[2]?.[0] ?? "")).toUpperCase();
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
app.use(express.json({ limit: "512kb" }));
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
var trackerFilePath = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_VERSION ? path2.join("/tmp", "tracker_ledger.json") : path2.join(process.cwd(), "src/data/tracker_ledger.json");
var archiveMatches = [];
var archiveTeams = [];
var activeMatches = [];
var activeTeams = [];
var teamsMap = /* @__PURE__ */ new Map();
var trackerLedger = createEmptyLedger();
function saveTrackerLedger(ledger) {
  try {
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
    const currentMonday = getCurrentWeekMondayIsoDate();
    if (!rawLedger.startDate || rawLedger.startDate > currentMonday) {
      rawLedger.startDate = currentMonday;
    }
    trackerLedger = reconcileTrackerLedger(rawLedger, activeMatches);
    saveTrackerLedger(trackerLedger);
  } else {
    trackerLedger = reconcileTrackerLedger(createEmptyLedger(getCurrentWeekMondayIsoDate()), activeMatches);
    saveTrackerLedger(trackerLedger);
  }
} catch (err) {
  console.error("Failed to load initial match data:", err);
}
app.get("/api/health", (_req, res) => {
  res.json({
    status: "healthy",
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    matchesCount: activeMatches.length,
    teamsCount: activeTeams.length,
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
app.post("/api/backtest", (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: "Invalid backtest payload." });
    }
    const params = body;
    const result = runBacktest(activeMatches, params);
    return res.json(result);
  } catch (error) {
    console.error("Backtest failed:", error);
    return res.status(500).json({ error: "Backtest failed" });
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
app.post("/api/soccerdata/sync", async (req, res) => {
  try {
    const body = req.body || {};
    const leagues = Array.isArray(body.leagues) ? body.leagues : ["ENG-Premier League", "ESP-La Liga", "ITA-Serie A", "GER-Bundesliga", "FRA-Ligue 1"];
    const season = typeof body.season === "string" && /^\d{4}$/.test(body.season) ? body.season : "2627";
    const noCache = Boolean(body.noCache);
    const mergeWithArchive = body.mergeWithArchive !== false;
    const syncResult = await syncSoccerData({
      leagues,
      season,
      noCache,
      seedTeams: archiveTeams
    });
    if (mergeWithArchive) {
      const syncedLeagueNames = new Set(syncResult.matches.map((m) => m.league));
      const archiveRemainder = archiveMatches.filter((m) => !syncedLeagueNames.has(m.league));
      activeMatches = [...syncResult.matches, ...archiveRemainder];
      const liveTeamNames = new Set(syncResult.teams.map((t) => t.name));
      const archiveTeamsRemainder = archiveTeams.filter((t) => !liveTeamNames.has(t.name));
      activeTeams = [...syncResult.teams, ...archiveTeamsRemainder].sort((a, b) => b.elo - a.elo);
    } else {
      activeMatches = syncResult.matches;
      activeTeams = syncResult.teams;
    }
    refreshTeamsMap(activeTeams);
    trackerLedger = reconcileTrackerLedger(trackerLedger, activeMatches);
    saveTrackerLedger(trackerLedger);
    return res.json({
      ...syncResult,
      matches: activeMatches,
      teams: activeTeams,
      tracker: trackerLedger,
      cache: soccerDataCache.getInfo()
    });
  } catch (error) {
    console.error("SoccerData sync failed:", error);
    return res.status(500).json({ error: "SoccerData sync failed" });
  }
});
app.get("/api/tracker", (req, res) => {
  const currentMonday = getCurrentWeekMondayIsoDate();
  if (!trackerLedger.startDate || trackerLedger.startDate > currentMonday) {
    trackerLedger.startDate = currentMonday;
  }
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
      error: `Only today's (${trackerLedger.startDate}) and future games can be added to Won & Lost tracking.`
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
  const currentMonday = getCurrentWeekMondayIsoDate();
  trackerLedger = reconcileTrackerLedger(createEmptyLedger(currentMonday), activeMatches);
  saveTrackerLedger(trackerLedger);
  res.json(trackerLedger);
});
async function warmupTodayFixtures() {
  try {
    const syncResult = await syncSoccerData({
      leagues: [
        "ENG-Premier League",
        "ESP-La Liga",
        "ITA-Serie A",
        "GER-Bundesliga",
        "FRA-Ligue 1"
      ],
      season: "2627",
      noCache: false,
      seedTeams: archiveTeams
    });
    const syncedLeagueNames = new Set(syncResult.matches.map((m) => m.league));
    const archiveRemainder = archiveMatches.filter((m) => !syncedLeagueNames.has(m.league));
    activeMatches = [...syncResult.matches, ...archiveRemainder];
    const liveTeamNames = new Set(syncResult.teams.map((t) => t.name));
    const archiveTeamsRemainder = archiveTeams.filter((t) => !liveTeamNames.has(t.name));
    activeTeams = [...syncResult.teams, ...archiveTeamsRemainder].sort((a, b) => b.elo - a.elo);
    refreshTeamsMap(activeTeams);
    trackerLedger = reconcileTrackerLedger(trackerLedger, activeMatches);
    saveTrackerLedger(trackerLedger);
    console.log(
      `Warm-up sync complete: ${syncResult.matches.filter((m) => m.date >= trackerLedger.startDate).length} matches from ${trackerLedger.startDate} onward.`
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

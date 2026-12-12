import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMoVEloUpdate,
  computeMleRestAdjustment,
  fitDixonColesMle,
  predictMatchWithMle,
  type MleMatchInput,
} from '../dixonColesMle.ts';
import {
  analyzeMatchThreePillars,
  computeDixonColesMatrix,
  computePillarAForMatch,
  createDefaultContextOverride,
  runTimeSplitCalibration,
} from '../threePillarEngine.ts';
import {
  computeFullMatchMarkets,
  computeMatchMarkets,
  computeTeamEloHistory,
  poissonProb,
  simulateMatch,
} from '../predictionEngine.ts';
import { extractPreviousMeetings } from '../h2hUtils.ts';
import type { Match, Team } from '../../types/predictor.ts';

function makeDummyMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'test_m_1',
    date: '2026-11-15',
    league: 'Premier League',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    homeGoalsPred: 1.75,
    awayGoalsPred: 1.15,
    scorePred1: '2-1',
    scorePred2: '1-1',
    homeGoalsPredRounded: 2,
    awayGoalsPredRounded: 1,
    outcomePred: 1,
    realHomeGoals: null,
    realAwayGoals: null,
    realScore: null,
    status: 'UPCOMING',
    odds: { home: 1.95, draw: 3.5, away: 3.8 },
    probabilities: { homeWin: 50.8, draw: 24.4, awayWin: 24.8, over25: 53.6, btts: 52.8 },
    ...overrides,
  };
}

// ============================================================================
// PHASE 2: Margin-of-Victory ELO Draw & Numerical Stability Tests
// ============================================================================
test('Phase 2: MoV ELO updates properly on draws and maintains zero-sum', () => {
  // Equal expectation draw (home 1500 + 55 adv == away 1555 -> expectedHome = 0.5) => 0 delta
  const exactParity = computeMoVEloUpdate(1500, 1555, 1, 1);
  assert.equal(exactParity.deltaHome, 0);
  assert.equal(exactParity.deltaAway, 0);
  assert.equal(exactParity.nextHomeElo, 1500);
  assert.equal(exactParity.nextAwayElo, 1555);

  // Equal raw ratings (1500 vs 1500, homeAdvantage=55 => expectedHome ~0.5785): draw slightly penalizes home
  const equalRaw = computeMoVEloUpdate(1500, 1500, 0, 0);
  assert.equal(equalRaw.deltaHome + equalRaw.deltaAway, 0);
  assert.ok(equalRaw.deltaHome <= 0 && equalRaw.deltaHome >= -3);
  assert.equal(equalRaw.nextHomeElo + equalRaw.nextAwayElo, 3000);

  // Strong home team drawing weaker away team MUST lose ELO (away gains equally)
  const strongHomeDraw = computeMoVEloUpdate(1850, 1350, 1, 1);
  assert.ok(strongHomeDraw.deltaHome < -5, `Expected strong home drop on draw, got ${strongHomeDraw.deltaHome}`);
  assert.equal(strongHomeDraw.deltaHome + strongHomeDraw.deltaAway, 0);
  assert.equal(strongHomeDraw.nextHomeElo + strongHomeDraw.nextAwayElo, 3200);

  // Weak home team drawing stronger away team MUST gain ELO (away loses equally)
  const weakHomeDraw = computeMoVEloUpdate(1350, 1850, 2, 2);
  assert.ok(weakHomeDraw.deltaHome > 5, `Expected weak home gain on draw, got ${weakHomeDraw.deltaHome}`);
  assert.equal(weakHomeDraw.deltaHome + weakHomeDraw.deltaAway, 0);
  assert.equal(weakHomeDraw.nextHomeElo + weakHomeDraw.nextAwayElo, 3200);
});

test('Phase 2: MoV ELO scaling for decisive home/away wins, dampening, extremes, and invalid inputs', () => {
  const homeWin1 = computeMoVEloUpdate(1500, 1500, 1, 0);
  const homeWin3 = computeMoVEloUpdate(1500, 1500, 3, 0);
  assert.ok(homeWin1.deltaHome > 0 && homeWin3.deltaHome > homeWin1.deltaHome);
  assert.equal(homeWin1.deltaHome + homeWin1.deltaAway, 0);
  assert.equal(homeWin3.deltaHome + homeWin3.deltaAway, 0);

  const awayWin1 = computeMoVEloUpdate(1500, 1500, 0, 1);
  const awayWin3 = computeMoVEloUpdate(1500, 1500, 0, 3);
  assert.ok(awayWin1.deltaAway > 0 && awayWin3.deltaAway > awayWin1.deltaAway);
  assert.equal(awayWin1.deltaHome + awayWin1.deltaAway, 0);
  assert.equal(awayWin3.deltaHome + awayWin3.deltaAway, 0);

  // Heavy favorite winning comfortably retains surprise dampening (smaller delta than equal win)
  const heavyFavWin = computeMoVEloUpdate(1900, 1300, 3, 0);
  assert.ok(heavyFavWin.deltaHome > 0 && heavyFavWin.deltaHome < homeWin3.deltaHome);
  assert.equal(heavyFavWin.deltaHome + heavyFavWin.deltaAway, 0);

  // Extreme rating gap (eloDiffWinner <= -2200) stays finite, bounded, zero-sum
  const extremeUpset = computeMoVEloUpdate(300, 2600, 4, 0);
  assert.ok(Number.isFinite(extremeUpset.deltaHome) && extremeUpset.deltaHome > 0 && extremeUpset.deltaHome < 120);
  assert.equal(extremeUpset.deltaHome + extremeUpset.deltaAway, 0);
  assert.equal(extremeUpset.nextHomeElo + extremeUpset.nextAwayElo, 2900);

  // Non-finite & negative inputs degrade safely and remain zero-sum
  const invalid = computeMoVEloUpdate(Number.NaN, Number.POSITIVE_INFINITY, -2, Number.NaN);
  assert.ok(Number.isFinite(invalid.nextHomeElo) && Number.isFinite(invalid.nextAwayElo));
  assert.equal(invalid.deltaHome + invalid.deltaAway, 0);

  // Verify computeTeamEloHistory also produces non-zero deltas on upsets/draws
  const teamList: Team[] = [
    { name: 'Favorite FC', league: 'Premier League', elo: 1850, matches: 1, wins: 0, draws: 1, losses: 0, goalsFor: 1, goalsAgainst: 1, form: ['D'] },
    { name: 'Underdog FC', league: 'Premier League', elo: 1350, matches: 1, wins: 0, draws: 1, losses: 0, goalsFor: 1, goalsAgainst: 1, form: ['D'] },
  ];
  const histMatch = makeDummyMatch({
    id: 'hist_draw_1',
    homeTeam: 'Favorite FC',
    awayTeam: 'Underdog FC',
    status: 'FINISHED',
    realHomeGoals: 1,
    realAwayGoals: 1,
  });
  const eloHist = computeTeamEloHistory('Favorite FC', [histMatch], teamList, 5);
  assert.equal(eloHist.length, 1);
  assert.ok(eloHist[0].delta < 0, `Expected negative ELO delta on Favorite FC home draw, got ${eloHist[0].delta}`);
});

// ============================================================================
// PHASE 3: Fatigue & Rest Double-Counting Audit Tests
// ============================================================================
test('Phase 3: Rest/fatigue is applied once (never double-counted across MLE & Three-Pillar)', () => {
  const model = fitDixonColesMle([], '2026-11-15');
  const predNormal = predictMatchWithMle(model, {
    league: 'Premier League',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    homeRestDays: 7,
    awayRestDays: 7,
  });
  const predHomeShort = predictMatchWithMle(model, {
    league: 'Premier League',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    homeRestDays: 2,
    awayRestDays: 7,
  });
  const predAwayShort = predictMatchWithMle(model, {
    league: 'Premier League',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    homeRestDays: 7,
    awayRestDays: 2,
  });
  const predBothShort = predictMatchWithMle(model, {
    league: 'Premier League',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    homeRestDays: 2,
    awayRestDays: 3,
  });

  // Verify boundary around 3 days vs 4 days
  const predBoundary4 = predictMatchWithMle(model, {
    league: 'Premier League',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    homeRestDays: 4,
    awayRestDays: 7,
  });
  assert.equal(predBoundary4.expectedHomeGoals, predNormal.expectedHomeGoals);
  assert.ok(predHomeShort.expectedHomeGoals < predNormal.expectedHomeGoals);
  assert.ok(predAwayShort.expectedAwayGoals < predNormal.expectedAwayGoals);
  assert.ok(predBothShort.expectedHomeGoals < predNormal.expectedHomeGoals);
  assert.ok(predBothShort.expectedAwayGoals < predNormal.expectedAwayGoals);

  // Now wrap predHomeShort into a Match with pillarContext as pipeline.ts does
  const mShort = makeDummyMatch({
    homeGoalsPred: predHomeShort.expectedHomeGoals,
    awayGoalsPred: predHomeShort.expectedAwayGoals,
    pillarContext: {
      homeRestDays: 2,
      awayRestDays: 7,
      homeAttack: 1.0,
      homeDefense: 1.0,
      awayAttack: 1.0,
      awayDefense: 1.0,
      stakes: 'STANDARD',
    },
  });

  const mNormal = makeDummyMatch({
    homeGoalsPred: predNormal.expectedHomeGoals,
    awayGoalsPred: predNormal.expectedAwayGoals,
    pillarContext: {
      homeRestDays: 7,
      awayRestDays: 7,
      homeAttack: 1.0,
      homeDefense: 1.0,
      awayAttack: 1.0,
      awayDefense: 1.0,
      stakes: 'STANDARD',
    },
  });

  const tpNormal = analyzeMatchThreePillars(mNormal, [], []);
  const tpHomeShort = analyzeMatchThreePillars(mShort, [], []);

  // Ratio in Three-Pillar output must reflect ~4.5% single fatigue reduction, NOT ~11% double-counted drop!
  const ratio = tpHomeShort.pillarC.expectedHomeGoals / tpNormal.pillarC.expectedHomeGoals;
  const expectedSingleRestMult = computeMleRestAdjustment(2, 7).restMultH; // ~0.956
  assert.ok(
    ratio > 0.935 && Math.abs(ratio - expectedSingleRestMult) < 0.02,
    `Expected single-counted rest ratio near ${expectedSingleRestMult.toFixed(3)}, got ${ratio.toFixed(3)}`
  );
  assert.ok(tpHomeShort.pillarB.keyFactors.some(k => k.includes('2d rest')));

  // User override in Three-Pillar modal changing 7d -> 2d applies Pillar B fatigue ONCE
  const ov = createDefaultContextOverride(mNormal);
  ov.homeRestDays = 2;
  const tpOverride = analyzeMatchThreePillars(mNormal, [], [], ov);
  const overrideRatio = tpOverride.pillarC.expectedHomeGoals / tpNormal.pillarC.expectedHomeGoals;
  assert.ok(
    overrideRatio > 0.91 && overrideRatio < 0.955,
    `Expected interactive override ratio near 0.93, got ${overrideRatio.toFixed(3)}`
  );

  // Missing rest days defaults cleanly to 7d without error
  const mMissingRest = makeDummyMatch({
    homeGoalsPred: predNormal.expectedHomeGoals,
    awayGoalsPred: predNormal.expectedAwayGoals,
    pillarContext: {
      homeAttack: 1.0,
      homeDefense: 1.0,
      awayAttack: 1.0,
      awayDefense: 1.0,
      stakes: 'STANDARD',
    },
  });
  const tpMissing = analyzeMatchThreePillars(mMissingRest, [], []);
  assert.equal(tpMissing.pillarB.homeRestDays, 7);
  assert.equal(tpMissing.pillarB.awayRestDays, 7);
});

// ============================================================================
// PHASE 4: Promoted-Team Identity & Strength Transfer Tests
// ============================================================================
test('Phase 4: Promoted club keeps single canonical identity with Tier-2 penalty & alias consistency', () => {
  const history: MleMatchInput[] = [];
  // Build 24 Championship matches for Promoted Champions FC (strong scoring, stingy defense)
  // and 24 for Struggling Tier2 FC vs Baseline Tier2 sides
  for (let i = 0; i < 20; i++) {
    history.push({
      date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
      league: 'Championship',
      homeTeam: 'Promoted Champions FC',
      awayTeam: `Champ Opponent ${(i % 4) + 1}`,
      homeGoals: 3,
      awayGoals: 0,
    });
    history.push({
      date: `2026-02-${String((i % 28) + 1).padStart(2, '0')}`,
      league: 'Championship',
      homeTeam: `Champ Opponent ${(i % 4) + 1}`,
      awayTeam: 'Struggling Tier2 FC',
      homeGoals: 2,
      awayGoals: 0,
    });
    history.push({
      date: `2026-03-${String((i % 28) + 1).padStart(2, '0')}`,
      league: 'Premier League',
      homeTeam: `PL Midtable ${(i % 4) + 1}`,
      awayTeam: `PL Midtable ${((i + 1) % 4) + 1}`,
      homeGoals: 1,
      awayGoals: 1,
    });
  }

  const model = fitDixonColesMle(history, '2026-08-15');
  const promotedRat = model.teams.get('Promoted Champions FC');
  const strugglingRat = model.teams.get('Struggling Tier2 FC');
  assert.ok(promotedRat, 'Promoted club must exist in MLE model');
  assert.ok(strugglingRat, 'Tier-2 club must exist in MLE model');
  assert.ok(promotedRat.attack > strugglingRat.attack, 'Strong promoted side must outrank weak Tier-2 side');

  // Verify Tier-2 prior keeps unestablished Tier-2 opponents below top-flight average
  const avgChampRat = model.teams.get('Champ Opponent 1')!;
  assert.ok(avgChampRat.attack < 0 && avgChampRat.defense < 0);

  // Simulate promotion into Premier League with 0 PL matches vs 3 strong PL wins
  const vsMidtable0 = predictMatchWithMle(model, {
    league: 'Premier League',
    homeTeam: 'Promoted Champions FC',
    awayTeam: 'PL Midtable 1',
  });
  const withPlWins: MleMatchInput[] = [
    ...history,
    { date: '2026-08-16', league: 'Premier League', homeTeam: 'Promoted Champions FC', awayTeam: 'PL Midtable 1', homeGoals: 2, awayGoals: 0 },
    { date: '2026-08-23', league: 'Premier League', homeTeam: 'PL Midtable 2', awayTeam: 'Promoted Champions FC', homeGoals: 0, awayGoals: 2 },
    { date: '2026-08-30', league: 'Premier League', homeTeam: 'Promoted Champions FC', awayTeam: 'PL Midtable 3', homeGoals: 3, awayGoals: 1 },
  ];
  const modelAfter3 = fitDixonColesMle(withPlWins, '2026-09-01');
  const vsMidtable3 = predictMatchWithMle(modelAfter3, {
    league: 'Premier League',
    homeTeam: 'Promoted Champions FC',
    awayTeam: 'PL Midtable 1',
  });
  assert.ok(
    vsMidtable3.homeWinProb > vsMidtable0.homeWinProb,
    'Promoted club rating should rise smoothly as top-flight wins accumulate'
  );

  // Verify alias lookups resolve identically to canonical names in predictMatchWithMle
  const aliasHistory: MleMatchInput[] = [
    { date: '2026-04-01', league: 'Premier League', homeTeam: 'Manchester United', awayTeam: 'Tottenham Hotspur', homeGoals: 3, awayGoals: 0 },
    { date: '2026-04-10', league: 'Premier League', homeTeam: 'Tottenham Hotspur', awayTeam: 'Arsenal', homeGoals: 1, awayGoals: 2 },
  ];
  const aliasModel = fitDixonColesMle(aliasHistory, '2026-05-01');
  const pCanon = predictMatchWithMle(aliasModel, {
    league: 'Premier League',
    homeTeam: 'Manchester United',
    awayTeam: 'Tottenham Hotspur',
  });
  const pAlias = predictMatchWithMle(aliasModel, {
    league: 'Premier League',
    homeTeam: 'Man United',
    awayTeam: 'Spurs',
  });
  assert.equal(pAlias.expectedHomeGoals, pCanon.expectedHomeGoals);
  assert.equal(pAlias.expectedAwayGoals, pCanon.expectedAwayGoals);
  assert.equal(pAlias.homeWinProb, pCanon.homeWinProb);
});

// ============================================================================
// PHASE 5: Score Matrix Normalization, Missing Mass, & Market Consistency Tests
// ============================================================================
test('Phase 5: Score matrix preserves tail mass (<0.01% truncation), Dixon-Coles rho, and market consistency', () => {
  const model = fitDixonColesMle([], '2026-11-15');
  const testPairs: [number, number][] = [
    [0.5, 0.5],
    [1.5, 1.2],
    [2.8, 2.2],
    [4.1, 1.1],
    [4.5, 4.1],
  ];

  for (const [lh, la] of testPairs) {
    // Check 0..14 exact mass before normalization
    let rawMass14 = 0;
    for (let h = 0; h <= 14; h++) {
      for (let a = 0; a <= 14; a++) {
        rawMass14 += poissonProb(h, lh) * poissonProb(a, la);
      }
    }
    assert.ok(rawMass14 > 0.9999, `Expected <0.01% missing Poisson tail for (${lh}, ${la}), got ${rawMass14}`);

    const dc = computeDixonColesMatrix(lh, la, -0.10);
    const sum1x2 = dc.homeWinProb + dc.drawProb + dc.awayWinProb;
    assert.ok(Math.abs(sum1x2 - 100) <= 0.2, `Expected 1X2 sum ~100, got ${sum1x2}`);
    assert.ok(dc.over15 >= dc.over25 && dc.over25 >= dc.over35);

    const sim = simulateMatch({ homeTeam: 'A', awayTeam: 'B', homeElo: 1500, awayElo: 1500, rho: -0.10 });
    assert.ok(sim.scoreMatrix.every(c => c.prob >= 0 && Number.isFinite(c.prob)));

    // Verify computeMatchMarkets & computeFullMatchMarkets consistency
    const matchObj = makeDummyMatch({
      homeGoalsPred: dc.expectedHomeGoals,
      awayGoalsPred: dc.expectedAwayGoals,
      probabilities: {
        homeWin: dc.homeWinProb,
        draw: dc.drawProb,
        awayWin: dc.awayWinProb,
        over25: dc.over25,
        btts: dc.bttsYes,
      },
    });
    const mkts = computeMatchMarkets(matchObj);
    const full = computeFullMatchMarkets(matchObj).flatMap(g => g.selections);
    assert.equal(full.find(s => s.code === 'OVER_25')?.prob, mkts.over25);
    assert.equal(full.find(s => s.code === 'BTTS')?.prob, mkts.btts);
    assert.equal(full.find(s => s.code === 'DC_1X')?.prob, mkts.dc1X);
  }

  // Verify Dixon-Coles rho = -0.10 reduces 0-0 & 1-1? Wait: for 0-0: tau = 1 - lamH*lamA*(-0.10) > 1 (raises 0-0),
  // for 1-1: tau = 1 - (-0.10) = 1.10 (raises 1-1), for 1-0 / 0-1: tau = 1 + lam*(-0.10) < 1 (lowers 1-0/0-1)
  const dcRho = computeDixonColesMatrix(1.3, 1.1, -0.10);
  const dcIndep = computeDixonColesMatrix(1.3, 1.1, 0);
  assert.notEqual(dcRho.drawProb, dcIndep.drawProb, 'Dixon-Coles tau should adjust low-score draw probability vs independent Poisson');
  const mlePred = predictMatchWithMle(model, { league: 'Premier League', homeTeam: 'A', awayTeam: 'B' });
  assert.ok(Math.abs(mlePred.homeWinProb + mlePred.drawProb + mlePred.awayWinProb - 100) <= 0.2);
});

// ============================================================================
// PHASE 6: Chronological Integrity & Zero Future Data Leakage Tests
// ============================================================================
test('Phase 6: Adding future or same-day matches cannot change earlier pre-match features or predictions', () => {
  const pastMatch = makeDummyMatch({
    id: 'past_1',
    date: '2026-10-01',
    homeTeam: 'Arsenal',
    awayTeam: 'Everton',
    status: 'FINISHED',
    realHomeGoals: 2,
    realAwayGoals: 0,
    realScore: '2-0',
  });
  const targetMatch = makeDummyMatch({
    id: 'target_1',
    date: '2026-10-15',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    status: 'FINISHED',
    realHomeGoals: 1,
    realAwayGoals: 1,
    realScore: '1-1',
  });
  const sameDayMatch = makeDummyMatch({
    id: 'same_day_1',
    date: '2026-10-15',
    homeTeam: 'Chelsea',
    awayTeam: 'Arsenal',
    status: 'FINISHED',
    realHomeGoals: 5,
    realAwayGoals: 0,
    realScore: '5-0',
  });
  const futureMatch = makeDummyMatch({
    id: 'future_1',
    date: '2026-11-20',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    status: 'FINISHED',
    realHomeGoals: 4,
    realAwayGoals: 0,
    realScore: '4-0',
  });

  const basePillar = analyzeMatchThreePillars(targetMatch, [pastMatch, targetMatch], []);
  const pollutedPillar = analyzeMatchThreePillars(
    targetMatch,
    [pastMatch, targetMatch, sameDayMatch, futureMatch],
    []
  );
  assert.deepEqual(pollutedPillar.pillarA, basePillar.pillarA);
  assert.deepEqual(pollutedPillar.pillarC, basePillar.pillarC);

  // H2H conservative same-day & future exclusion
  const h2hBase = extractPreviousMeetings('Arsenal', 'Chelsea', [pastMatch, targetMatch], [], targetMatch.id, targetMatch.date);
  const h2hPolluted = extractPreviousMeetings(
    'Arsenal',
    'Chelsea',
    [pastMatch, targetMatch, sameDayMatch, futureMatch],
    [],
    targetMatch.id,
    targetMatch.date
  );
  assert.equal(h2hPolluted.length, h2hBase.length);
  assert.equal(h2hPolluted.length, 0);

  // Strictly causal Pillar A matchesSampled excludes targetMatch, sameDayMatch, and futureMatch
  const { pillarA } = computePillarAForMatch(
    targetMatch,
    [pastMatch, targetMatch, sameDayMatch, futureMatch],
    []
  );
  assert.equal(pillarA.matchesSampled, 1);

  // Walk-forward MLE slice strictly < target date is immune to future records
  const pastMle: MleMatchInput[] = [
    { date: '2026-09-15', league: 'Premier League', homeTeam: 'Arsenal', awayTeam: 'Everton', homeGoals: 2, awayGoals: 0 },
    { date: '2026-10-01', league: 'Premier League', homeTeam: 'Chelsea', awayTeam: 'Everton', homeGoals: 1, awayGoals: 0 },
  ];
  const futureMle: MleMatchInput[] = [
    ...pastMle,
    { date: '2026-10-15', league: 'Premier League', homeTeam: 'Arsenal', awayTeam: 'Chelsea', homeGoals: 0, awayGoals: 5 },
    { date: '2026-11-20', league: 'Premier League', homeTeam: 'Chelsea', awayTeam: 'Arsenal', homeGoals: 6, awayGoals: 0 },
  ];
  const targetDate = '2026-10-15';
  const m1 = fitDixonColesMle(pastMle.filter(r => r.date < targetDate), targetDate);
  const m2 = fitDixonColesMle(futureMle.filter(r => r.date < targetDate), targetDate);
  const p1 = predictMatchWithMle(m1, { league: 'Premier League', homeTeam: 'Arsenal', awayTeam: 'Chelsea' });
  const p2 = predictMatchWithMle(m2, { league: 'Premier League', homeTeam: 'Arsenal', awayTeam: 'Chelsea' });
  assert.deepEqual(p2, p1);

  // Calibration engine runs cleanly without errors
  const cal = runTimeSplitCalibration([pastMatch, targetMatch, futureMatch], 60);
  assert.ok(Number.isFinite(cal.brierScore) && Number.isFinite(cal.logLoss));
});

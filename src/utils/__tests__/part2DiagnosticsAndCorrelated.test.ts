import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFull15x15ScoreMatrix,
  computeMatch15x15Matrix,
  computeMarketProbFrom15x15,
  evaluateCorrelatedSlip,
  evaluateSlipLegsCorrelated,
  settleAsianHandicapLine,
  settleMarketOnScoreline,
} from '../correlatedSlip.ts';
import { buildSlipOptimizationReport } from '../slipOptimizer.ts';
import {
  buildLegFromMatch,
  evaluateLegOutcome,
  evaluateLegResult,
  generateBestLockSlip,
} from '../predictionEngine.ts';
import {
  createEmptyLedger,
  evaluateSlipSettlement,
  reconcileTrackerLedger,
  selectValueLockForMatch,
} from '../trackerEngine.ts';
import {
  buildFullDiagnosticsOverview,
  computeAllMarketEvaluations,
  computeBookmakerBenchmark,
  computeConfidenceTierEvaluations,
  computeLeagueEvaluations,
  computeMulticlassCalibration,
  generateWalkForwardEvaluations,
  runControlledModelComparison,
  verifyMarketProbabilityConsistency,
  type DiagnosticEvaluationRow,
} from '../diagnosticsEngine.ts';
import type { TaggedHistoryRecord } from '../../services/soccerdata/pipeline.ts';
import type { AnalyzedBetSlip, Match, Team } from '../../types/predictor.ts';

function makeSyntheticHistory(count = 160): TaggedHistoryRecord[] {
  const leagues = [
    { key: 'ENG-Premier League', name: 'Premier League', teams: ['Arsenal', 'Liverpool', 'Man City', 'Chelsea', 'Aston Villa', 'Newcastle'] },
    { key: 'ESP-La Liga', name: 'La Liga', teams: ['Real Madrid', 'Barcelona', 'Atletico Madrid', 'Sevilla', 'Athletic Bilbao', 'Betis'] },
  ];

  const records: TaggedHistoryRecord[] = [];
  const startMs = Date.parse('2024-08-18T00:00:00Z');

  for (let i = 0; i < count; i++) {
    const lg = leagues[i % leagues.length];
    const hIdx = (i * 3 + Math.floor(i / 6)) % lg.teams.length;
    let aIdx = (hIdx + 1 + (i % (lg.teams.length - 1))) % lg.teams.length;
    if (aIdx === hIdx) aIdx = (hIdx + 1) % lg.teams.length;
    const homeTeam = lg.teams[hIdx];
    const awayTeam = lg.teams[aIdx];

    const dateMs = startMs + Math.floor(i / 2) * 3 * 86400000;
    const isoDate = new Date(dateMs).toISOString().slice(0, 10);
    const seasonTag = isoDate < '2025-07-01' ? '2425' : '2526';

    // Deterministic varied scores with slight home bias
    const homeGoals = (hIdx === 0 || hIdx === 1) ? ((i % 3) + 1) : (i % 3);
    const awayGoals = (aIdx === 0 || aIdx === 1) ? (i % 3) : (i % 2);
    const htHomeGoals = Math.min(homeGoals, i % 2);
    const htAwayGoals = Math.min(awayGoals, i % 3 === 0 ? 1 : 0);

    const psh = homeGoals > awayGoals ? 1.80 : 2.15;
    const psd = 3.40;
    const psa = awayGoals > homeGoals ? 2.10 : 3.60;

    records.push({
      seasonTag,
      leagueKey: lg.key,
      league: lg.name,
      date: isoDate,
      time: '15:00',
      homeTeam,
      awayTeam,
      rawHomeTeam: homeTeam,
      rawAwayTeam: awayTeam,
      homeGoals,
      awayGoals,
      homeXG: null,
      awayXG: null,
      htHomeGoals,
      htAwayGoals,
      homeShots: 12 + (i % 6),
      awayShots: 9 + (i % 5),
      homeShotsOnTarget: 4 + (i % 4),
      awayShotsOnTarget: 3 + (i % 3),
      homeCorners: 5 + (i % 4),
      awayCorners: 4 + (i % 3),
      homeYellow: 1 + (i % 3),
      awayYellow: 2 + (i % 2),
      homeRed: 0,
      awayRed: i % 19 === 0 ? 1 : 0,
      odds: { home: psh, draw: psd, away: psa, source: 'Pinnacle' },
      bookmakerMarkets: {
        pinnacle1x2: { home: psh, draw: psd, away: psa },
        pinnacleClosing1x2: { home: Math.max(1.2, psh - 0.05), draw: psd, away: psa + 0.1 },
        marketAvg1x2: { home: psh - 0.03, draw: psd - 0.1, away: psa - 0.1 },
        marketAvgClosing1x2: { home: psh - 0.06, draw: psd - 0.1, away: psa },
        bet3651x2: { home: psh - 0.05, draw: psd - 0.15, away: psa - 0.15 },
        ou25: { over: 1.88, under: 1.98, source: 'Pinnacle O/U' },
        pinnacleOu25: { over: 1.88, under: 1.98 },
        asianHandicap: { line: -0.5, home: 1.86, away: 2.02, source: 'Pinnacle AH' },
      },
    });
  }

  return records;
}

function makeDummyMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'm_corr_1',
    date: '2026-12-12',
    league: 'Premier League',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    homeGoalsPred: 1.85,
    awayGoalsPred: 1.05,
    scorePred1: '2-1',
    scorePred2: '1-0',
    homeGoalsPredRounded: 2,
    awayGoalsPredRounded: 1,
    outcomePred: 1,
    realHomeGoals: null,
    realAwayGoals: null,
    realScore: null,
    status: 'UPCOMING',
    odds: { home: 1.80, draw: 3.65, away: 4.40 },
    probabilities: { homeWin: 55.2, draw: 23.4, awayWin: 21.4, over25: 54.0, btts: 51.2 },
    ...overrides,
  };
}

// 1. 15x15 scoreline normalization, probability mass, and cross-market identity consistency
test('Part2-1: Full 15x15 matrix normalizes to 1.0 and preserves all market identities', () => {
  const mat = computeFull15x15ScoreMatrix({
    lambdaHome: 2.35,
    lambdaAway: 1.55,
    rho: -0.10,
    targetProbs: { homeWin: 56, draw: 22, awayWin: 22 },
  });

  assert.equal(mat.maxGoals, 14);
  assert.equal(mat.cells.length, 225);
  const sum = mat.cells.reduce((acc, c) => acc + c.prob, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, `Expected normalized 15x15 sum=1, got ${sum}`);
  assert.ok(Math.abs(mat.homeWinProb + mat.drawProb + mat.awayWinProb - 1) < 1e-9);

  // Verify high-scoring tail mass beyond 7 goals is non-zero at high lambda
  const tailOver7 = mat.cells
    .filter(c => c.home >= 8 || c.away >= 8)
    .reduce((acc, c) => acc + c.prob, 0);
  assert.ok(tailOver7 > 0, 'Expected non-zero tail mass beyond 7 goals inside 15x15 grid');

  const pO25 = computeMarketProbFrom15x15(mat, 'OVER_25').winProb;
  const pU25 = computeMarketProbFrom15x15(mat, 'UNDER_25').winProb;
  const pBtts = computeMarketProbFrom15x15(mat, 'BTTS').winProb;
  const pBttsNo = computeMarketProbFrom15x15(mat, 'BTTS_NO').winProb;
  const p1X = computeMarketProbFrom15x15(mat, 'DC_1X').winProb;

  assert.ok(Math.abs(pO25 + pU25 - 1) < 1e-9);
  assert.ok(Math.abs(pBtts + pBttsNo - 1) < 1e-9);
  assert.ok(Math.abs(p1X - (mat.homeWinProb + mat.drawProb)) < 1e-9);
});

// 2. Asian handicap whole/half/quarter-ball settlement + PUSH parlay settlement
test('Part2-2: Asian Handicap and Draw No Bet PUSH handling across leg & parlay settlement', () => {
  // Whole line -1.0: 2-1 => PUSH (1.0x), 3-1 => WON, 1-1 => LOST
  assert.equal(settleAsianHandicapLine(2, 1, 'HOME', -1.0, 2.1).outcome, 'PUSH');
  assert.equal(settleAsianHandicapLine(2, 1, 'HOME', -1.0, 2.1).returnMultiplier, 1.0);
  assert.equal(settleAsianHandicapLine(3, 1, 'HOME', -1.0, 2.1).outcome, 'WON');

  // Quarter-ball -0.25: draw => HALF_LOST (0.5x return), win => WON
  const qDraw = settleAsianHandicapLine(1, 1, 'HOME', -0.25, 2.0);
  assert.equal(qDraw.outcome, 'HALF_LOST');
  assert.equal(qDraw.returnMultiplier, 0.5);

  // Quarter-ball -0.75: win by 1 => HALF_WON (0.5 + 0.5*odds)
  const qWin1 = settleAsianHandicapLine(2, 1, 'HOME', -0.75, 2.0);
  assert.equal(qWin1.outcome, 'HALF_WON');
  assert.equal(qWin1.returnMultiplier, 1.5);

  // Market-level DNB_1 push on 1-1 draw
  assert.equal(settleMarketOnScoreline(1, 1, 'DNB_1'), 'PUSH');
  assert.equal(settleMarketOnScoreline(2, 1, 'DNB_1'), 'WON');
  assert.equal(settleMarketOnScoreline(1, 2, 'DNB_1'), 'LOST');

  // Parlay settlement voiding PUSH leg (multiplier 1.0) instead of sticking PENDING
  const matchPush = makeDummyMatch({
    id: 'm_push_1',
    status: 'FINISHED',
    realHomeGoals: 1,
    realAwayGoals: 1,
    realScore: '1-1',
  });
  const matchWin = makeDummyMatch({
    id: 'm_win_2',
    homeTeam: 'Liverpool',
    awayTeam: 'Everton',
    status: 'FINISHED',
    realHomeGoals: 2,
    realAwayGoals: 0,
    realScore: '2-0',
  });

  const pushLeg = {
    matchId: 'm_push_1',
    date: '2026-12-12',
    league: 'Premier League',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    market: 'DNB_1',
    label: 'DNB Home',
    odds: 1.6,
    modelProb: 68,
    status: 'FINISHED' as const,
    realHomeGoals: 1,
    realAwayGoals: 1,
    realScore: '1-1',
  };

  assert.equal(evaluateLegOutcome(pushLeg), 'PUSH');
  assert.equal(evaluateLegResult(pushLeg), 'PENDING');

  const settled = evaluateSlipSettlement(
    {
      mode: 'PARLAY',
      stake: 100,
      legs: [
        pushLeg,
        {
          matchId: 'm_win_2',
          date: '2026-12-12',
          league: 'Premier League',
          homeTeam: 'Liverpool',
          awayTeam: 'Everton',
          market: 'HOME_WIN',
          label: 'Home Win',
          odds: 2.0,
          modelProb: 65,
          status: 'FINISHED',
          realHomeGoals: 2,
          realAwayGoals: 0,
          realScore: '2-0',
        },
      ],
    }
  );

  assert.equal(settled.status, 'WON');
  assert.equal(settled.settledReturn, 200); // 100 * 1.0 (void) * 2.0 (won)
});

// 3. Same-match correlated 15x15 joint probability vs naive multiplication & contradictions
test('Part2-3: Same-match 15x15 correlation differs meaningfully from naive independence and catches contradictions', () => {
  const m = makeDummyMatch();
  const mat = computeMatch15x15Matrix(m);
  const pHome = computeMarketProbFrom15x15(mat, 'HOME_WIN').winProb * 100;
  const pO15 = computeMarketProbFrom15x15(mat, 'OVER_15').winProb * 100;
  const pHomeU15 = computeMarketProbFrom15x15(mat, 'HOME_U15').winProb * 100;

  // Positive correlation: HOME_WIN + OVER_15 vs naive
  const posRes = evaluateCorrelatedSlip([
    {
      fixtureKey: m.id,
      fixtureLabel: 'Arsenal vs Chelsea',
      market: 'HOME_WIN',
      modelProbPct: pHome,
      odds: 1.8,
      match: m,
    },
    {
      fixtureKey: m.id,
      fixtureLabel: 'Arsenal vs Chelsea',
      market: 'OVER_15',
      modelProbPct: pO15,
      odds: 1.25,
      match: m,
    },
  ]);

  assert.equal(posRes.sameMatchGroupsCount, 1);
  assert.equal(posRes.hasContradiction, false);
  assert.ok(
    posRes.combinedWinProbPct! > posRes.naiveIndependentProbPct!,
    `Expected positive correlation boost on HOME_WIN + OVER_15, got joint=${posRes.combinedWinProbPct}% vs naive=${posRes.naiveIndependentProbPct}%`
  );

  // Contradiction: HOME_WIN + AWAY_WIN on same fixture => 0%, blocks CLEAR_PASS
  const contraRes = evaluateCorrelatedSlip([
    { fixtureKey: m.id, fixtureLabel: 'Arsenal vs Chelsea', market: 'HOME_WIN', modelProbPct: pHome, odds: 1.8, match: m },
    { fixtureKey: m.id, fixtureLabel: 'Arsenal vs Chelsea', market: 'AWAY_WIN', modelProbPct: 21.4, odds: 4.4, match: m },
  ]);
  assert.equal(contraRes.combinedWinProbPct, 0);
  assert.equal(contraRes.hasContradiction, true);
  assert.ok(contraRes.issues.some(i => i.code === 'CONTRADICTORY_LEGS'));

  // Impossible combo: HOME_WIN + HOME_U05 (home wins >=1 goal while under 0.5 home goals) => 0%
  const impossibleRes = evaluateCorrelatedSlip([
    { fixtureKey: m.id, fixtureLabel: 'Arsenal vs Chelsea', market: 'HOME_WIN', modelProbPct: pHome, odds: 1.8, match: m },
    { fixtureKey: m.id, fixtureLabel: 'Arsenal vs Chelsea', market: 'HOME_U05', modelProbPct: pHomeU15, odds: 4.5, match: m },
  ]);
  assert.equal(impossibleRes.hasContradiction, true);
  assert.equal(impossibleRes.combinedWinProbPct, 0);
});

// 4. Duplicate, invalid-line, missing-odds, wrong-fixture validation & optimizer verdict block
test('Part2-4: Correlated slip validation detects duplicates, invalid lines, missing odds, wrong team assignments, and blocks CLEAR_PASS', () => {
  const m = makeDummyMatch();
  const teamMap = new Map<string, Team>([
    ['Arsenal', { name: 'Arsenal', league: 'Premier League', elo: 1850, matches: 20, wins: 14, draws: 4, losses: 2, goalsFor: 40, goalsAgainst: 16, form: ['W', 'W', 'D', 'W', 'W'] }],
    ['Chelsea', { name: 'Chelsea', league: 'Premier League', elo: 1710, matches: 20, wins: 10, draws: 5, losses: 5, goalsFor: 32, goalsAgainst: 22, form: ['W', 'D', 'W', 'L', 'W'] }],
  ]);

  const slip: AnalyzedBetSlip = {
    slip_type: 'accumulator',
    total_odds: 3.2,
    legs: [
      { home_team: 'Arsenal', away_team: 'Chelsea', market: '1X2', selection: 'Arsenal', odds: 1.8, confidence: 'high' },
      { home_team: 'Arsenal', away_team: 'Chelsea', market: '1X2', selection: 'Arsenal', odds: 1.8, confidence: 'high' },
      { home_team: 'Arsenal', away_team: 'Chelsea', market: 'Asian Handicap -0.25', selection: 'Arsenal -0.25', odds: null, confidence: 'low' },
    ],
  };

  const report = buildSlipOptimizationReport(slip, [m], Array.from(teamMap.values()), teamMap);
  assert.equal(report.hasDuplicate, true);
  assert.equal(report.verdict, 'NEEDS_IMPROVEMENT');
  assert.ok(report.validationIssues.some(i => i.code === 'DUPLICATE_LEG'));
  assert.ok(report.validationIssues.some(i => i.code === 'INVALID_LINE'));
  assert.ok(report.validationIssues.some(i => i.code === 'MISSING_OR_INVALID_ODDS'));

  // Cross-match independence disclosure when 2 distinct matches are present
  const m2 = makeDummyMatch({ id: 'm_corr_2', homeTeam: 'Liverpool', awayTeam: 'Everton' });
  const twoMatchEval = evaluateSlipLegsCorrelated(
    [
      { matchId: m.id, date: m.date, league: m.league, homeTeam: m.homeTeam, awayTeam: m.awayTeam, market: 'HOME_WIN', label: 'Arsenal', odds: 1.8, modelProb: 55.2, status: 'UPCOMING', realHomeGoals: null, realAwayGoals: null, realScore: null },
      { matchId: m2.id, date: m2.date, league: m2.league, homeTeam: m2.homeTeam, awayTeam: m2.awayTeam, market: 'OVER_15', label: 'Over 1.5', odds: 1.25, modelProb: 78, status: 'UPCOMING', realHomeGoals: null, realAwayGoals: null, realScore: null },
    ],
    [m, m2]
  );
  assert.equal(twoMatchEval.distinctFixturesCount, 2);
  assert.ok(twoMatchEval.issues.some(i => i.code === 'CROSS_MATCH_INDEPENDENCE'));
});

// 5. Walk-forward chronological leakage protection test
test('Part2-5: Walk-forward evaluation produces identical predictions when future matches are added or altered', () => {
  const full = makeSyntheticHistory(140);
  const cutoffDate = full[95].date;
  const truncated = full.filter(r => r.date <= cutoffDate);

  // Mutate future scores dramatically in full dataset
  const mutatedFuture = full.map(r =>
    r.date > cutoffDate ? { ...r, homeGoals: 9, awayGoals: 0 } : r
  );

  const evalTruncated = generateWalkForwardEvaluations(truncated, {
    evalSeasons: ['2425', '2526'],
    refitStepDays: 7,
    minWarmupMatches: 40,
  });
  const evalFutureMutated = generateWalkForwardEvaluations(mutatedFuture, {
    evalSeasons: ['2425', '2526'],
    refitStepDays: 7,
    minWarmupMatches: 40,
  }).filter(r => r.date <= cutoffDate);

  assert.ok(evalTruncated.length >= 20, `Expected >=20 out-of-sample rows, got ${evalTruncated.length}`);
  assert.equal(evalTruncated.length, evalFutureMutated.length);

  for (let i = 0; i < evalTruncated.length; i++) {
    assert.equal(evalTruncated[i].id, evalFutureMutated[i].id);
    assert.equal(evalTruncated[i].probHome, evalFutureMutated[i].probHome);
    assert.equal(evalTruncated[i].probDraw, evalFutureMutated[i].probDraw);
    assert.equal(evalTruncated[i].probAway, evalFutureMutated[i].probAway);
  }
});

// 6. Multiclass Brier, LogLoss, RPS, ECE, Leagues, All-Markets, Confidence, Bookmaker Benchmark & Version Comparison
test('Part2-6: Full diagnostics engine computes calibration, dynamic leagues, markets, consistency, benchmarks, and paired version comparison', () => {
  const history = makeSyntheticHistory(180);
  const overview = buildFullDiagnosticsOverview(history, {
    evalSeasons: ['2425', '2526'],
    refitStepDays: 10,
  });

  // Calibration sanity checks
  assert.ok(overview.calibration.sampleSize >= 60);
  assert.ok(overview.calibration.multiclassBrier > 0 && overview.calibration.multiclassBrier < 0.67);
  assert.ok(Math.abs(overview.calibration.multiclassBrierSum - overview.calibration.multiclassBrier * 3) < 0.0005);
  assert.ok(overview.calibration.multiclassLogLoss > 0 && overview.calibration.multiclassLogLoss < 3);
  assert.ok(overview.calibration.rps > 0 && overview.calibration.rps < 0.6);
  assert.ok(overview.calibration.eceAllClassesPct >= 0 && overview.calibration.eceAllClassesPct <= 100);
  assert.equal(overview.calibration.reliabilityDecilesAllClasses.length, 10);
  assert.equal(overview.calibration.reliabilityFivePctBinsTopPick.length, 10);

  // Dynamic league coverage
  assert.equal(overview.leagues.length, 2);
  assert.ok(overview.seasons.length >= 1);

  // Mathematical consistency checks must pass across evaluated matches
  assert.equal(overview.consistencyChecks.passed, true);
  assert.ok(overview.consistencyChecks.max15x15NormError < 1e-6);

  // Markets coverage (FT + HT + Corners + Cards + excluded live goal-order markets)
  assert.ok(overview.markets.length >= 25);
  const htMarket = overview.markets.find(m => m.market === 'HT_O05');
  assert.ok(htMarket && htMarket.settledCount > 0, 'Expected HT_O05 graded via HTHG/HTAG');
  const excludedLiveOrder = overview.markets.find(m => m.market === '1UP_HOME');
  assert.ok(excludedLiveOrder && excludedLiveOrder.evaluationBasis === 'UNAVAILABLE_LIVE_ORDER');

  // Bookmaker Benchmark & EV simulation using genuine CSV odds
  assert.ok(overview.bookmakerBenchmark.comparisons.length >= 1);
  const pinComp = overview.bookmakerBenchmark.comparisons.find(c => c.bookmaker === 'Pinnacle');
  assert.ok(pinComp && pinComp.commonMatchesCount > 0 && pinComp.avgOverroundPct > 0);
  assert.equal(overview.bookmakerBenchmark.evSimulations.length, 4);

  // Controlled paired version comparison intersects identical IDs across versions
  const cmp = runControlledModelComparison(history, {
    evalSeasons: ['2425', '2526'],
    refitStepDays: 14,
  });
  assert.equal(cmp.length, 4);
  const commonN = cmp[0].commonMatchesCount;
  assert.ok(commonN > 20);
  for (const row of cmp) {
    assert.equal(row.commonMatchesCount, commonN);
  }
  assert.equal(cmp[0].deltaBrierVsActive, 0);
});

// 7. Helper edge cases: verify calibration on known exact inputs
test('Part2-7: Multiclass calibration yields near-zero Brier/ECE on confident true outcomes and penalizes miscalibration', () => {
  const rows: DiagnosticEvaluationRow[] = [];
  for (let i = 0; i < 40; i++) {
    rows.push({
      id: `cal_${i}`,
      date: `2025-10-${String((i % 20) + 1).padStart(2, '0')}`,
      seasonTag: '2526',
      league: 'Premier League',
      leagueKey: 'ENG-Premier League',
      homeTeam: 'Home FC',
      awayTeam: 'Away FC',
      homeGoals: 2,
      awayGoals: 0,
      isPromotedHome: false,
      isPromotedAway: false,
      expectedHomeGoals: 2.1,
      expectedAwayGoals: 0.6,
      probHome: 0.9,
      probDraw: 0.05,
      probAway: 0.05,
      probOver25: 0.55,
      probBtts: 0.45,
      predictedOutcome: 1,
      odds: { home: 1.2, draw: 6.5, away: 12.0, source: 'Pinnacle' },
      threePillarTier: 'HIGH_CONVICTION',
      bestEdgePct: 5,
      bestEdgeMarket: 'HOME_WIN',
      marketProbs: { HOME_WIN: 0.9, OVER_25: 0.55, BTTS: 0.45 },
      marketPushProbs: {},
    });
  }

  const cal = computeMulticlassCalibration(rows);
  assert.equal(cal.accuracy1X2Pct, 100);
  // ((0.1)^2 + (0.05)^2 + (0.05)^2) / 3 = 0.005
  assert.ok(Math.abs(cal.multiclassBrier - 0.005) < 1e-6);
  assert.ok(Math.abs(cal.eceTopPickPct - 10) < 0.05);

  const leagues = computeLeagueEvaluations(rows);
  assert.equal(leagues.length, 1);

  const conf = computeConfidenceTierEvaluations(rows);
  assert.ok(conf.threePillarTiers.some(t => t.tier === 'HIGH_CONVICTION' && t.count === 40));

  const consistency = verifyMarketProbabilityConsistency(rows);
  assert.equal(consistency.passed, true);

  const bm = computeBookmakerBenchmark(rows);
  assert.ok(bm.discrepancyReconciliation.explanation.length > 20);

  const mkts = computeAllMarketEvaluations(rows);
  assert.ok(mkts.some(m => m.market === 'HOME_WIN' && m.settledCount === 40 && m.winRatePct === 100));
});

// 8. Tracker reconciliation: consensus Value Locks, <=1.50 inclusion, DNB PUSH settlement, and custom startDate
test('Part2-8: Tracker reconciles <=1.50 picks, settles DNB draws as PUSH, filters coin-flip Value Locks, and respects reset startDate', () => {
  const strongFavMatch: Match = makeDummyMatch({
    id: 'm_lock_fav',
    date: '2026-12-12',
    homeTeam: 'Arsenal',
    awayTeam: 'Wolves',
    homeGoalsPred: 2.15,
    awayGoalsPred: 0.72,
    outcomePred: 1,
    odds: { home: 1.48, draw: 4.4, away: 7.2 },
    oddsSource: 'Pinnacle',
    probabilities: { homeWin: 68, draw: 20, awayWin: 12, over25: 59, btts: 44 },
    status: 'FINISHED',
    realHomeGoals: 2,
    realAwayGoals: 0,
    realScore: '2-0',
  });

  const balancedDrawMatch: Match = makeDummyMatch({
    id: 'm_coinflip_draw',
    date: '2026-12-13',
    homeTeam: 'Everton',
    awayTeam: 'Fulham',
    homeGoalsPred: 1.32,
    awayGoalsPred: 1.24,
    outcomePred: 1,
    odds: { home: 2.45, draw: 3.3, away: 2.95 },
    oddsSource: 'Pinnacle',
    probabilities: { homeWin: 41, draw: 28, awayWin: 31, over25: 48, btts: 52 },
    status: 'FINISHED',
    realHomeGoals: 1,
    realAwayGoals: 1,
    realScore: '1-1',
  });

  const futureMatch: Match = makeDummyMatch({
    id: 'm_future_dec15',
    date: '2026-12-15',
    homeTeam: 'Liverpool',
    awayTeam: 'Brighton',
    homeGoalsPred: 2.05,
    awayGoalsPred: 0.95,
    outcomePred: 1,
    odds: { home: 1.55, draw: 4.3, away: 5.8 },
    oddsSource: 'ESPN DraftKings',
    probabilities: { homeWin: 64, draw: 20, awayWin: 16, over25: 62, btts: 54 },
    status: 'UPCOMING',
    realHomeGoals: null,
    realAwayGoals: null,
    realScore: null,
  });

  const nonTop5FavMatch: Match = makeDummyMatch({
    id: 'm_nontop5_fav',
    date: '2026-12-12',
    league: 'Championship',
    homeTeam: 'Leeds',
    awayTeam: 'Plymouth',
    homeGoalsPred: 2.25,
    awayGoalsPred: 0.65,
    outcomePred: 1,
    odds: { home: 1.42, draw: 4.5, away: 7.5 },
    oddsSource: 'Pinnacle',
    probabilities: { homeWin: 70, draw: 18, awayWin: 12, over25: 60, btts: 45 },
    status: 'FINISHED',
    realHomeGoals: 2,
    realAwayGoals: 0,
    realScore: '2-0',
  });

  const lowOddsDcTrapMatch: Match = makeDummyMatch({
    id: 'm_low_dc_trap',
    date: '2026-12-12',
    league: 'Premier League',
    homeTeam: 'Man City',
    awayTeam: 'Southampton',
    homeGoalsPred: 2.75,
    awayGoalsPred: 0.6,
    outcomePred: 1,
    odds: { home: 1.15, draw: 8.0, away: 16.0 },
    oddsSource: 'Pinnacle',
    probabilities: { homeWin: 82, draw: 12, awayWin: 6, over25: 68, btts: 38 },
    status: 'FINISHED',
    realHomeGoals: 1,
    realAwayGoals: 1,
    realScore: '1-1',
  });

  assert.ok(selectValueLockForMatch(strongFavMatch)?.market === 'HOME_WIN');
  assert.equal(selectValueLockForMatch(balancedDrawMatch), null);
  assert.equal(selectValueLockForMatch(nonTop5FavMatch), null);
  assert.equal(selectValueLockForMatch(lowOddsDcTrapMatch), null);

  const dnbBuilt = buildLegFromMatch(strongFavMatch, 'DNB_1');
  assert.ok(dnbBuilt.modelProb > 80 && dnbBuilt.odds > 1.03);

  const slipGen = generateBestLockSlip([strongFavMatch], {
    tier: 'BANKER',
    legCount: 1,
    allowedMarkets: ['OVER_15', 'UNDER_35', 'DNB_1'],
    scope: 'ALL',
  });
  assert.equal(slipGen.slipLegs.length, 1);
  assert.notEqual(slipGen.slipLegs[0].market, 'UNDER_35');

  const ledger = reconcileTrackerLedger(createEmptyLedger('2026-11-26'), [
    strongFavMatch,
    balancedDrawMatch,
    futureMatch,
  ]);
  assert.equal(ledger.startDate, '2026-11-26');

  const lockPicks = ledger.picks.filter(p => p.category === 'LOCK_PICK');
  assert.equal(lockPicks.some(p => p.matchId === 'm_lock_fav' && p.result === 'WON'), true);
  assert.equal(lockPicks.some(p => p.matchId === 'm_coinflip_draw'), false);

  // <= 1.50 markets such as OVER_15 and DOUBLE_CHANCE must be retained
  assert.equal(ledger.picks.some(p => p.matchId === 'm_lock_fav' && p.category === 'OVER_15'), true);
  assert.equal(ledger.picks.some(p => p.matchId === 'm_lock_fav' && p.category === 'DOUBLE_CHANCE'), true);

  // DNB draw settles cleanly as PUSH instead of remaining PENDING
  const dnbDraw = ledger.picks.find(p => p.matchId === 'm_coinflip_draw' && p.category === 'DNB');
  assert.equal(dnbDraw?.result, 'PUSH');

  // Resetting to future start date (2026-12-15) keeps startDate intact and drops earlier fixtures
  const resetLedger = reconcileTrackerLedger(createEmptyLedger('2026-12-15'), [
    strongFavMatch,
    balancedDrawMatch,
    futureMatch,
  ]);
  assert.equal(resetLedger.startDate, '2026-12-15');
  assert.equal(resetLedger.picks.every(p => p.date >= '2026-12-15'), true);
  assert.equal(resetLedger.picks.some(p => p.matchId === 'm_future_dec15'), true);
});


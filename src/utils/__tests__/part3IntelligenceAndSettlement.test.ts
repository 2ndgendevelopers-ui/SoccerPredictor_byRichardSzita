import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  computeFull15x15ScoreMatrix,
  settleAsianHandicapLine,
  settleMarketOnScoreline,
  computeMarketProbFrom15x15,
  evaluateCorrelatedSlip,
} from '../correlatedSlip.ts';
import {
  computeRollingPerformanceWindows,
  type DiagnosticEvaluationRow,
} from '../diagnosticsEngine.ts';
import { verifyFirebaseAdminBearer } from '../../services/diagnosticsServerService.ts';

describe('Part 3 — Prediction Intelligence, Market Intelligence & Settlement Hardening', () => {
  test('Part3-1: Rolling Performance Windows & Deterioration Detection', () => {
    const mockRows: DiagnosticEvaluationRow[] = Array.from({ length: 40 }, (_, i) => ({
      id: `row_${i}`,
      date: `2026-10-${String((i % 30) + 1).padStart(2, '0')}`,
      seasonTag: '2627',
      league: 'Premier League',
      leagueKey: 'ENG-Premier League',
      homeTeam: 'Team A',
      awayTeam: 'Team B',
      homeGoals: i % 2 === 0 ? 2 : 1,
      awayGoals: i % 2 === 0 ? 1 : 1,
      isPromotedHome: false,
      isPromotedAway: false,
      expectedHomeGoals: 1.5,
      expectedAwayGoals: 1.1,
      probHome: 0.55,
      probDraw: 0.25,
      probAway: 0.20,
      probOver25: 0.50,
      probBtts: 0.52,
      predictedOutcome: 1,
      odds: { home: 1.85, draw: 3.60, away: 4.20, source: 'Pinnacle' },
      threePillarTier: 'SOLID_EDGE',
      bestEdgePct: 4.2,
      bestEdgeMarket: 'HOME_WIN',
      marketProbs: { OVER_25: 0.50, BTTS: 0.52 },
      marketPushProbs: {},
    }));

    const windows = computeRollingPerformanceWindows(mockRows);
    assert.ok(windows.length >= 4, 'Should compute rolling windows (30d, 90d, 180d, season, all-time)');
    const w30 = windows.find(w => w.windowLabel === '30 Days');
    assert.ok(w30, '30 Days window present');
    assert.ok(['HEALTHY', 'WATCH', 'DEGRADED', 'INSUFFICIENT_DATA'].includes(w30.deteriorationStatus));
    assert.ok(typeof w30.statusExplanation === 'string', 'Status explanation present');
  });

  test('Part3-2: Asian Quarter-Line Stake Splitting & Settlement', () => {
    const resDrawM025 = settleAsianHandicapLine(1, 1, 'HOME', -0.25, 2.0);
    assert.strictEqual(resDrawM025.outcome, 'HALF_LOST');
    assert.strictEqual(resDrawM025.returnMultiplier, 0.5);

    const resHomeM025 = settleAsianHandicapLine(2, 1, 'HOME', -0.25, 2.0);
    assert.strictEqual(resHomeM025.outcome, 'WON');
    assert.strictEqual(resHomeM025.returnMultiplier, 2.0);

    const resDrawP025Away = settleAsianHandicapLine(1, 1, 'AWAY', 0.25, 2.0);
    assert.strictEqual(resDrawP025Away.outcome, 'HALF_WON');
    assert.strictEqual(resDrawP025Away.returnMultiplier, 0.5 + 0.5 * 2.0);

    const quarterOutcome = settleMarketOnScoreline(1, 1, 'AH_H_M025');
    assert.strictEqual(quarterOutcome, 'HALF_LOST');
  });

  test('Part3-3: 15x15 Scoreline Matrix Normalization & Quarter-Line Probabilities', () => {
    const matrix = computeFull15x15ScoreMatrix({
      lambdaHome: 1.6,
      lambdaAway: 1.1,
      rho: -0.10,
    });
    assert.strictEqual(matrix.maxGoals, 14);
    assert.ok(Math.abs(matrix.totalMass - 1.0) < 1e-4, 'Matrix mass normalizes to 1.0');

    const quarterProb = computeMarketProbFrom15x15(matrix, 'AH_H_M025');
    assert.ok(quarterProb.supported, 'Quarter handicap market supported');
    assert.ok(quarterProb.winProb >= 0 && quarterProb.winProb <= 1, 'Valid win probability');
  });

  test('Part3-4: Correlated Multi-Leg Slip Evaluation & Duplicate/Contradiction Flags', () => {
    const slipEval = evaluateCorrelatedSlip([
      {
        fixtureKey: 'arsenal|chelsea',
        fixtureLabel: 'Arsenal vs Chelsea',
        market: 'HOME_WIN',
        homeTeam: 'Arsenal',
        awayTeam: 'Chelsea',
        odds: 1.85,
        modelProbPct: 58,
      },
      {
        fixtureKey: 'arsenal|chelsea',
        fixtureLabel: 'Arsenal vs Chelsea',
        market: 'HOME_WIN',
        homeTeam: 'Arsenal',
        awayTeam: 'Chelsea',
        odds: 1.85,
        modelProbPct: 58,
      },
    ]);
    assert.strictEqual(slipEval.hasDuplicate, true, 'Detects duplicate leg');
    assert.ok(slipEval.issues.some(i => i.code === 'DUPLICATE_LEG'), 'Includes DUPLICATE_LEG issue code');
  });

  test('Part3-5: Admin Authentication Security Audit Scenarios', async () => {
    const r1 = await verifyFirebaseAdminBearer(undefined);
    assert.strictEqual(r1.ok, false);
    if (!r1.ok) assert.strictEqual(r1.status, 401);

    const r2 = await verifyFirebaseAdminBearer('Bearer invalid.jwt.token');
    assert.strictEqual(r2.ok, false);
    if (!r2.ok) assert.strictEqual(r2.status, 401);
  });
});

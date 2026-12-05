import React, { useState, useMemo, useEffect } from 'react';
import {
  TrendingUp,
  ArrowUpRight,
  ArrowDownRight,
  Save,
  CheckCircle2,
  Activity,
} from 'lucide-react';
import type { Match, BacktestParams, BacktestResult } from '../types/predictor';
import { runBacktest } from '../utils/predictionEngine';
import {
  fetchCalibrationSnapshots,
  saveCalibrationSnapshot,
  type CalibrationSnapshotRecord,
} from '../services/firebase';

interface StrategyBacktesterProps {
  matches: Match[];
}

export const StrategyBacktester: React.FC<StrategyBacktesterProps> = ({ matches }) => {
  const [strategy, setStrategy] = useState<
    'VALUE_BET' | 'HOME_FAVORITES' | 'HIGH_CONFIDENCE_DRAW' | 'OVER_25'
  >('VALUE_BET');
  const [minEdgePercent, setMinEdgePercent] = useState<number>(5);
  const [betSize, setBetSize] = useState<number>(50);
  const [initialBankroll, setInitialBankroll] = useState<number>(2000);
  const [trainSplitPct, setTrainSplitPct] = useState<number>(70);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const [snapshots, setSnapshots] = useState<CalibrationSnapshotRecord[]>([]);
  const [isSavingSnapshot, setIsSavingSnapshot] = useState(false);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);

  useEffect(() => {
    void fetchCalibrationSnapshots().then(setSnapshots);
  }, []);

  const backtest: BacktestResult = useMemo(() => {
    const params: BacktestParams = {
      strategy,
      minEdgePercent,
      betSize,
      initialBankroll,
      trainSplitPct,
    };
    return runBacktest(matches, params);
  }, [matches, strategy, minEdgePercent, betSize, initialBankroll, trainSplitPct]);

  const handleSaveSnapshot = async () => {
    if (!backtest.splitDate) return;
    setIsSavingSnapshot(true);
    setSaveBanner(null);
    try {
      const res = await saveCalibrationSnapshot({
        splitDate: backtest.splitDate,
        trainMatchesCount: backtest.trainMatchesCount ?? 0,
        validationMatchesCount: backtest.validationMatchesCount ?? 0,
        brierScore: backtest.brierScore ?? 0.2,
        logLoss: backtest.logLoss ?? 1.0,
        accuracy1X2Pct: backtest.accuracy1X2Pct ?? 0,
        rho: -0.075,
        reliabilityBins: backtest.reliabilityBins ?? [],
      });
      setSaveBanner(
        res.persistedTo === 'firestore'
          ? 'Calibration snapshot saved to Firestore'
          : 'Calibration snapshot saved to local cache'
      );
      const refreshed = await fetchCalibrationSnapshots();
      setSnapshots(refreshed);
    } finally {
      setIsSavingSnapshot(false);
    }
  };

  const svgDimensions = { width: 800, height: 260 };
  const equityPoints = backtest.equityCurve;
  const balances = equityPoints.map(p => p.balance);
  const minBal = Math.min(...balances, initialBankroll * 0.8);
  const maxBal = Math.max(...balances, initialBankroll * 1.2);
  const range = maxBal - minBal || 1;

  const coords = useMemo(() => {
    if (equityPoints.length <= 1) return [];
    return equityPoints.map((pt, i) => {
      const x = (i / (equityPoints.length - 1)) * svgDimensions.width;
      const y =
        svgDimensions.height -
        ((pt.balance - minBal) / range) * (svgDimensions.height - 40) -
        20;
      return { x, y, pt };
    });
  }, [equityPoints, minBal, range, svgDimensions]);

  const pointsString = useMemo(
    () => coords.map(c => `${c.x},${c.y}`).join(' '),
    [coords]
  );

  const isProfitable = backtest.netProfit >= 0;
  const activeHover =
    hoverIdx !== null && coords[hoverIdx]
      ? coords[hoverIdx]
      : coords[coords.length - 1] ?? null;

  const reliabilityBins = backtest.reliabilityBins ?? [];
  const relWidth = 420;
  const relHeight = 200;
  const relPad = 26;
  const relPlotW = relWidth - relPad * 2;
  const relPlotH = relHeight - relPad * 2;

  const relPoints = reliabilityBins
    .filter(b => b.count > 0)
    .map(b => {
      const x = relPad + (Math.min(100, Math.max(0, b.avgPredictedPct)) / 100) * relPlotW;
      const y = relHeight - relPad - (Math.min(100, Math.max(0, b.actualHitPct)) / 100) * relPlotH;
      return { x, y, bin: b };
    });

  return (
    <div className="space-y-6 animate-flat-reveal">
      <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262B20] pb-4">
          <div>
            <h2 className="font-sport text-2xl font-bold text-white tracking-tight flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-[#AEFF00]" />
              Time-Split Calibration &amp; Strategy Backtester
            </h2>
            <p className="text-xs text-[#8E9587] mt-0.5">
              Strict chronological train/validation split (zero future leakage) measuring Brier Score, Log Loss, reliability calibration, and +EV ROI.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            {saveBanner && (
              <span className="text-xs font-semibold text-[#AEFF00] flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {saveBanner}
              </span>
            )}
            <button
              type="button"
              disabled={isSavingSnapshot || !backtest.splitDate}
              onClick={handleSaveSnapshot}
              className="flat-press px-4 py-2 rounded-full bg-[#AEFF00] hover:bg-[#C2FF3D] text-[#0A0C08] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSavingSnapshot ? 'Saving...' : 'Save Calibration Snapshot'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-4 pt-1">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#8E9587]">Target Strategy</label>
            <select
              value={strategy}
              onChange={e =>
                setStrategy(
                  e.target.value as
                    | 'VALUE_BET'
                    | 'HOME_FAVORITES'
                    | 'HIGH_CONFIDENCE_DRAW'
                    | 'OVER_25'
                )
              }
              className="w-full px-3.5 py-2 bg-[#0E110B] border border-[#262B20] rounded-full text-xs text-white focus:outline-none focus:border-[#AEFF00] font-medium"
            >
              <option value="VALUE_BET">Value Betting (+EV Edge)</option>
              <option value="HOME_FAVORITES">Home Favorites (&gt;50%)</option>
              <option value="HIGH_CONFIDENCE_DRAW">Tactical Draws (&gt;30%)</option>
              <option value="OVER_25">Over 2.5 Goals (&gt;55%)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#8E9587]">Chronological Split</label>
            <select
              value={trainSplitPct}
              onChange={e => setTrainSplitPct(parseInt(e.target.value, 10))}
              className="w-full px-3.5 py-2 bg-[#0E110B] border border-[#262B20] rounded-full text-xs text-white focus:outline-none focus:border-[#AEFF00] font-medium"
            >
              <option value="60">60% Train / 40% Val</option>
              <option value="70">70% Train / 30% Val</option>
              <option value="80">80% Train / 20% Val</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-[#8E9587]">
              <label className="font-semibold">Min Expected Edge</label>
              <span className="font-mono text-[#AEFF00] font-bold tabular-nums">
                +{minEdgePercent}%
              </span>
            </div>
            <input
              type="range"
              min="2"
              max="15"
              step="1"
              value={minEdgePercent}
              onChange={e => setMinEdgePercent(parseInt(e.target.value, 10))}
              className="w-full accent-[#AEFF00] cursor-pointer mt-2"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#8E9587]">Stake Size ($)</label>
            <select
              value={betSize}
              onChange={e => setBetSize(parseInt(e.target.value, 10))}
              className="w-full px-3.5 py-2 bg-[#0E110B] border border-[#262B20] rounded-full text-xs text-white focus:outline-none focus:border-[#AEFF00] font-medium"
            >
              <option value="10">$10 Flat Stake</option>
              <option value="25">$25 Flat Stake</option>
              <option value="50">$50 Flat Stake</option>
              <option value="100">$100 Flat Stake</option>
              <option value="200">$200 Flat Stake</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#8E9587]">Initial Bankroll ($)</label>
            <select
              value={initialBankroll}
              onChange={e => setInitialBankroll(parseInt(e.target.value, 10))}
              className="w-full px-3.5 py-2 bg-[#0E110B] border border-[#262B20] rounded-full text-xs text-white focus:outline-none focus:border-[#AEFF00] font-medium"
            >
              <option value="1000">$1,000</option>
              <option value="2000">$2,000</option>
              <option value="5000">$5,000</option>
              <option value="10000">$10,000</option>
            </select>
          </div>
        </div>
      </div>

      {/* Time-Split Probability Calibration Telemetry */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 text-center">
          <span className="text-xs text-[#8E9587]">Multi-Class Brier Score</span>
          <div className="font-sport text-2xl font-extrabold text-[#AEFF00] mt-0.5 tabular-nums">
            {backtest.brierScore !== undefined ? backtest.brierScore.toFixed(4) : '—'}
          </div>
          <span className="text-[11px] font-mono text-[#8E9587]">Lower is sharper (&lt;0.20)</span>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 text-center">
          <span className="text-xs text-[#8E9587]">Validation Log Loss</span>
          <div className="font-sport text-2xl font-extrabold text-white mt-0.5 tabular-nums">
            {backtest.logLoss !== undefined ? backtest.logLoss.toFixed(4) : '—'}
          </div>
          <span className="text-[11px] font-mono text-[#8E9587]">Cross-entropy loss</span>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 text-center">
          <span className="text-xs text-[#8E9587]">Out-of-Sample 1X2</span>
          <div className="font-sport text-2xl font-extrabold text-white mt-0.5 tabular-nums">
            {backtest.accuracy1X2Pct !== undefined ? `${backtest.accuracy1X2Pct}%` : '—'}
          </div>
          <span className="text-[11px] font-mono text-[#8E9587] tabular-nums">
            {backtest.validationMatchesCount ?? 0} val fixtures
          </span>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 text-center">
          <span className="text-xs text-[#8E9587]">Chronological Cutoff</span>
          <div className="font-sport text-xl font-extrabold text-white mt-1 tabular-nums">
            {backtest.splitDate || '—'}
          </div>
          <span className="text-[11px] font-mono text-[#8E9587] tabular-nums">
            {backtest.trainMatchesCount ?? 0} train → {backtest.validationMatchesCount ?? 0} val
          </span>
        </div>
      </div>

      {/* ROI KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 text-center">
          <span className="text-xs text-[#8E9587]">Total Bets</span>
          <div className="font-sport text-2xl font-extrabold text-white mt-0.5 tabular-nums">
            {backtest.totalBets}
          </div>
          <span className="text-[11px] font-mono text-[#8E9587] tabular-nums">
            {backtest.wonBets}W / {backtest.lostBets}L
          </span>
        </div>

        <div className="bg-[#AEFF00] text-[#0A0C08] rounded-3xl p-4 text-center">
          <span className="text-xs font-bold text-[#2C3612]">Win Rate</span>
          <div className="font-sport text-2xl font-extrabold text-[#0A0C08] mt-0.5 tabular-nums">
            {backtest.winRate}%
          </div>
          <span className="text-[11px] font-mono font-bold text-[#0A0C08]">Hit Rate</span>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 text-center">
          <span className="text-xs text-[#8E9587]">Turnover</span>
          <div className="font-sport text-2xl font-extrabold text-white mt-0.5 tabular-nums">
            ${backtest.totalStaked.toLocaleString()}
          </div>
          <span className="text-[11px] text-[#8E9587]">Staked</span>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 text-center">
          <span className="text-xs text-[#8E9587]">Net Profit</span>
          <div
            className={`font-sport text-2xl font-extrabold mt-0.5 flex items-center justify-center gap-0.5 tabular-nums ${
              isProfitable ? 'text-[#AEFF00]' : 'text-rose-400'
            }`}
          >
            {isProfitable ? (
              <ArrowUpRight className="w-4 h-4" />
            ) : (
              <ArrowDownRight className="w-4 h-4" />
            )}
            ${Math.abs(backtest.netProfit).toLocaleString()}
          </div>
          <span className="text-[11px] text-[#8E9587]">
            {isProfitable ? 'Net Gain' : 'Net Loss'}
          </span>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 text-center">
          <span className="text-xs text-[#8E9587]">Yield / ROI</span>
          <div
            className={`font-sport text-2xl font-extrabold mt-0.5 tabular-nums ${
              backtest.roi >= 0 ? 'text-[#AEFF00]' : 'text-rose-400'
            }`}
          >
            {backtest.roi > 0 ? `+${backtest.roi}` : backtest.roi}%
          </div>
          <span className="text-[11px] text-[#8E9587]">Return</span>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-3xl p-4 text-center">
          <span className="text-xs text-[#8E9587]">Max Drawdown</span>
          <div className="font-sport text-2xl font-extrabold text-white mt-0.5 tabular-nums">
            {backtest.maxDrawdown}%
          </div>
          <span className="text-[11px] text-[#8E9587]">Peak-to-Trough</span>
        </div>
      </div>

      {/* Equity Curve + Reliability Calibration Plot */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className="font-sport text-lg font-bold text-white tracking-tight">
                Bankroll Equity Curve
              </span>
              {activeHover && (
                <span className="font-mono text-xs font-bold text-[#AEFF00] tabular-nums">
                  Bet #{activeHover.pt.matchIndex} · ${activeHover.pt.balance.toLocaleString()}
                </span>
              )}
            </div>
            <div className="text-xs font-mono text-[#8E9587] tabular-nums">
              Start <strong className="text-white">${initialBankroll.toLocaleString()}</strong>
            </div>
          </div>

          <div className="w-full bg-[#0E110B] p-4 rounded-2xl border border-[#262B20] overflow-hidden">
            <svg
              viewBox={`0 0 ${svgDimensions.width} ${svgDimensions.height}`}
              className="w-full h-56 cursor-crosshair"
              onMouseLeave={() => setHoverIdx(null)}
              onMouseMove={e => {
                if (coords.length === 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                setHoverIdx(Math.round(ratio * (coords.length - 1)));
              }}
            >
              <defs>
                <linearGradient id="equityGradLime" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={isProfitable ? '#AEFF00' : '#f43f5e'}
                    stopOpacity="0.28"
                  />
                  <stop
                    offset="100%"
                    stopColor={isProfitable ? '#AEFF00' : '#f43f5e'}
                    stopOpacity="0.0"
                  />
                </linearGradient>
              </defs>

              <line
                x1="0"
                y1={
                  svgDimensions.height -
                  ((initialBankroll - minBal) / range) * (svgDimensions.height - 40) -
                  20
                }
                x2={svgDimensions.width}
                y2={
                  svgDimensions.height -
                  ((initialBankroll - minBal) / range) * (svgDimensions.height - 40) -
                  20
                }
                stroke="#2A3022"
                strokeDasharray="4 4"
              />

              {pointsString && (
                <polygon
                  points={`0,${svgDimensions.height} ${pointsString} ${svgDimensions.width},${svgDimensions.height}`}
                  fill="url(#equityGradLime)"
                />
              )}

              {pointsString && (
                <polyline
                  fill="none"
                  stroke={isProfitable ? '#AEFF00' : '#f43f5e'}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={pointsString}
                />
              )}

              {activeHover && (
                <>
                  <line
                    x1={activeHover.x}
                    y1={0}
                    x2={activeHover.x}
                    y2={svgDimensions.height}
                    stroke="#FFFFFF"
                    strokeOpacity="0.3"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={activeHover.x}
                    cy={activeHover.y}
                    r="5"
                    fill="#AEFF00"
                    stroke="#0A0C08"
                    strokeWidth="2"
                  />
                </>
              )}
            </svg>
            <div className="flex justify-between text-xs font-mono text-[#6D7466] pt-2 border-t border-[#262B20] tabular-nums">
              <span>Bet #1</span>
              <span>Interactive Timeline (Hover chart)</span>
              <span>Bet #{equityPoints.length}</span>
            </div>
          </div>
        </div>

        {/* 5-Bucket Calibration Reliability Chart */}
        <div className="lg:col-span-5 bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-sport text-lg font-bold text-white tracking-tight flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#AEFF00]" />
              5-Bucket Calibration Curve
            </span>
            <span className="text-[11px] font-mono text-[#8E9587]">Predicted vs Actual %</span>
          </div>

          <div className="bg-[#0E110B] p-3 rounded-2xl border border-[#262B20]">
            <svg viewBox={`0 0 ${relWidth} ${relHeight}`} className="w-full h-44">
              {/* Perfect calibration diagonal */}
              <line
                x1={relPad}
                y1={relHeight - relPad}
                x2={relWidth - relPad}
                y2={relPad}
                stroke="#3A4230"
                strokeDasharray="4 4"
                strokeWidth="1.5"
              />
              {relPoints.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#AEFF00"
                  strokeWidth="2.5"
                  points={relPoints.map(p => `${p.x},${p.y}`).join(' ')}
                />
              )}
              {relPoints.map(p => (
                <circle
                  key={p.bin.bucket}
                  cx={p.x}
                  cy={p.y}
                  r="4.5"
                  fill="#AEFF00"
                  stroke="#0A0C08"
                  strokeWidth="2"
                />
              ))}
            </svg>

            <div className="grid grid-cols-5 gap-1 pt-2 border-t border-[#262B20] text-center font-mono text-[10px] tabular-nums">
              {reliabilityBins.map(bin => (
                <div key={bin.bucket}>
                  <span className="text-[#8E9587] block">{bin.bucket}</span>
                  <span className="text-[#AEFF00] font-bold block">{bin.actualHitPct}%</span>
                  <span className="text-[#6D7466]">n={bin.count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Saved Calibration History */}
      {snapshots.length > 0 && (
        <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between border-b border-[#262B20] pb-2.5">
            <h3 className="font-sport text-base font-bold text-white">
              Saved Calibration Snapshots
            </h3>
            <span className="text-xs font-mono text-[#8E9587] tabular-nums">
              {snapshots.length} archived
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono tabular-nums">
            {snapshots.slice(0, 6).map((snap, i) => (
              <div
                key={snap.id || `${snap.createdAt}_${i}`}
                className="bg-[#0E110B] border border-[#262B20] rounded-2xl p-3.5 space-y-1"
              >
                <div className="flex items-center justify-between text-[#8E9587]">
                  <span>Cutoff {snap.splitDate}</span>
                  <span className="text-[10px] text-[#AEFF00]">
                    {snap.source === 'firestore' ? 'Firestore' : 'Local Cache'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-white font-bold pt-0.5">
                  <span>Brier {snap.brierScore.toFixed(4)}</span>
                  <span>LogLoss {snap.logLoss.toFixed(4)}</span>
                </div>
                <div className="text-[11px] text-[#8E9587]">
                  1X2 Acc {snap.accuracy1X2Pct}% · {snap.validationMatchesCount} val matches
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

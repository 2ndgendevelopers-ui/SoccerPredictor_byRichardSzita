import React, { useState, useMemo } from 'react';
import { TrendingUp, ArrowUpRight, ArrowDownRight } from 'lucide-react';
import type { Match, BacktestParams, BacktestResult } from '../types/predictor';
import { runBacktest } from '../utils/predictionEngine';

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
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const backtest: BacktestResult = useMemo(() => {
    const params: BacktestParams = {
      strategy,
      minEdgePercent,
      betSize,
      initialBankroll,
    };
    return runBacktest(matches, params);
  }, [matches, strategy, minEdgePercent, betSize, initialBankroll]);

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

  return (
    <div className="space-y-6 animate-flat-reveal">
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-4">
        <div className="border-b border-[#1A2B3A] pb-4">
          <h2 className="font-sport text-2xl font-extrabold text-white tracking-wide flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-[#00B4F0]" />
            Strategy Backtesting Simulator
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Test flat-staking rules against evaluated historical matches, bookmaker odds, and model probability edges.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-1">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#94A3B8]">Target Strategy</label>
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
              className="w-full px-3 py-2 bg-[#05080B] border border-[#1A2B3A] rounded-md text-xs text-white focus:outline-none focus:border-[#00B4F0] font-medium"
            >
              <option value="VALUE_BET">Value Betting (+EV Edge)</option>
              <option value="HOME_FAVORITES">Home Favorites (&gt;50%)</option>
              <option value="HIGH_CONFIDENCE_DRAW">Tactical Draws (&gt;30%)</option>
              <option value="OVER_25">Over 2.5 Goals (&gt;55%)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-[#94A3B8]">
              <label className="font-semibold">Min Expected Edge</label>
              <span className="font-mono text-[#00B4F0] font-bold tabular-nums">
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
              className="w-full accent-[#00B4F0] cursor-pointer mt-2"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#94A3B8]">Stake Size ($)</label>
            <select
              value={betSize}
              onChange={e => setBetSize(parseInt(e.target.value, 10))}
              className="w-full px-3 py-2 bg-[#05080B] border border-[#1A2B3A] rounded-md text-xs text-white focus:outline-none focus:border-[#00B4F0] font-medium"
            >
              <option value="10">$10 Flat Stake</option>
              <option value="25">$25 Flat Stake</option>
              <option value="50">$50 Flat Stake</option>
              <option value="100">$100 Flat Stake</option>
              <option value="200">$200 Flat Stake</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#94A3B8]">Initial Bankroll ($)</label>
            <select
              value={initialBankroll}
              onChange={e => setInitialBankroll(parseInt(e.target.value, 10))}
              className="w-full px-3 py-2 bg-[#05080B] border border-[#1A2B3A] rounded-md text-xs text-white focus:outline-none focus:border-[#00B4F0] font-medium"
            >
              <option value="1000">$1,000</option>
              <option value="2000">$2,000</option>
              <option value="5000">$5,000</option>
              <option value="10000">$10,000</option>
            </select>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-3.5 text-center">
          <span className="text-xs text-[#94A3B8]">Total Bets</span>
          <div className="font-sport text-2xl font-extrabold text-white mt-0.5 tabular-nums">
            {backtest.totalBets}
          </div>
          <span className="text-[11px] font-mono text-[#94A3B8] tabular-nums">
            {backtest.wonBets}W / {backtest.lostBets}L
          </span>
        </div>

        <div className="bg-white text-[#05080B] border border-[#E2E8F0] rounded-lg p-3.5 text-center">
          <span className="text-xs font-semibold text-[#475569]">Win Rate</span>
          <div className="font-sport text-2xl font-extrabold text-[#05080B] mt-0.5 tabular-nums">
            {backtest.winRate}%
          </div>
          <span className="text-[11px] font-mono font-bold text-[#00B4F0]">Hit Rate</span>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-3.5 text-center">
          <span className="text-xs text-[#94A3B8]">Turnover</span>
          <div className="font-sport text-2xl font-extrabold text-white mt-0.5 tabular-nums">
            ${backtest.totalStaked.toLocaleString()}
          </div>
          <span className="text-[11px] text-[#94A3B8]">Staked</span>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-3.5 text-center">
          <span className="text-xs text-[#94A3B8]">Net Profit</span>
          <div
            className={`font-sport text-2xl font-extrabold mt-0.5 flex items-center justify-center gap-0.5 tabular-nums ${
              isProfitable ? 'text-[#00B4F0]' : 'text-rose-400'
            }`}
          >
            {isProfitable ? (
              <ArrowUpRight className="w-4 h-4" />
            ) : (
              <ArrowDownRight className="w-4 h-4" />
            )}
            ${Math.abs(backtest.netProfit).toLocaleString()}
          </div>
          <span className="text-[11px] text-[#94A3B8]">
            {isProfitable ? 'Net Gain' : 'Net Loss'}
          </span>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-3.5 text-center">
          <span className="text-xs text-[#94A3B8]">Yield / ROI</span>
          <div
            className={`font-sport text-2xl font-extrabold mt-0.5 tabular-nums ${
              backtest.roi >= 0 ? 'text-[#00B4F0]' : 'text-rose-400'
            }`}
          >
            {backtest.roi > 0 ? `+${backtest.roi}` : backtest.roi}%
          </div>
          <span className="text-[11px] text-[#94A3B8]">Return</span>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-3.5 text-center">
          <span className="text-xs text-[#94A3B8]">Max Drawdown</span>
          <div className="font-sport text-2xl font-extrabold text-white mt-0.5 tabular-nums">
            {backtest.maxDrawdown}%
          </div>
          <span className="text-[11px] text-[#94A3B8]">Peak-to-Trough</span>
        </div>
      </div>

      {/* Interactive Equity Curve SVG Chart */}
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="font-sport text-lg font-extrabold text-white tracking-wide">
              Bankroll Equity Curve
            </span>
            {activeHover && (
              <span className="font-mono text-xs font-bold text-[#00B4F0] tabular-nums">
                Match #{activeHover.pt.matchIndex} · ${activeHover.pt.balance.toLocaleString()}
              </span>
            )}
          </div>
          <div className="text-xs font-mono text-[#94A3B8] tabular-nums">
            Start <strong className="text-white">${initialBankroll.toLocaleString()}</strong>
          </div>
        </div>

        <div className="w-full bg-[#05080B] p-4 rounded-md border border-[#1A2B3A] overflow-hidden">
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
              <linearGradient id="equityGradCyan" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={isProfitable ? '#00B4F0' : '#f43f5e'}
                  stopOpacity="0.28"
                />
                <stop
                  offset="100%"
                  stopColor={isProfitable ? '#00B4F0' : '#f43f5e'}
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
              stroke="#1E3548"
              strokeDasharray="4 4"
            />

            {pointsString && (
              <polygon
                points={`0,${svgDimensions.height} ${pointsString} ${svgDimensions.width},${svgDimensions.height}`}
                fill="url(#equityGradCyan)"
              />
            )}

            {pointsString && (
              <polyline
                fill="none"
                stroke={isProfitable ? '#00B4F0' : '#f43f5e'}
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
                  fill="#00B4F0"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
              </>
            )}
          </svg>
          <div className="flex justify-between text-xs font-mono text-[#64748B] pt-2 border-t border-[#1A2B3A] tabular-nums">
            <span>Match #1</span>
            <span>Interactive Timeline (Hover chart)</span>
            <span>Match #{equityPoints.length}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

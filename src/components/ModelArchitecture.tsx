import React from 'react';
import { Cpu, Layers, Database, Sparkles, CheckCircle2 } from 'lucide-react';

export const ModelArchitecture: React.FC = () => {
  return (
    <div className="space-y-6 animate-flat-reveal">
      <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6">
        <div className="flex items-center gap-2 text-[#AEFF00] text-xs font-bold">
          <Cpu className="w-4 h-4" />
          <span>Hybrid 3-Pillar Architecture</span>
        </div>
        <h2 className="font-sport text-2xl font-bold text-white tracking-tight mt-1">
          3-Pillar ML + Context + Dixon-Coles Forecasting Pipeline
        </h2>
        <p className="text-xs text-[#8E9587] mt-1 max-w-3xl leading-relaxed">
          Separates long-term team quality (Pillar A) from pre-match lineup, congestion, and odds signals (Pillar B), then computes low-score correlated probabilities via Dixon-Coles bivariate Poisson (Pillar C) with Python FastAPI parity and strict walk-forward calibration.
        </p>
      </div>

      {/* 3 Pillar Stages */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between border-b border-[#262B20] pb-2.5">
            <span className="font-mono text-xs font-bold text-[#AEFF00]">Pillar A · Past Quality</span>
            <Database className="w-4 h-4 text-[#AEFF00]" />
          </div>
          <h3 className="font-sport text-xl font-bold text-white">Splits &amp; Rolling xG</h3>
          <p className="text-xs text-[#8E9587] leading-relaxed">
            Computes chronological features strictly prior to kickoff to eliminate leakage and detect unsustainable finishing luck early.
          </p>
          <ul className="text-xs text-[#C8CEC0] space-y-1.5 pt-1">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#AEFF00] shrink-0" />
              <span>Separate Home vs. Away Attack &amp; Defense splits</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#AEFF00] shrink-0" />
              <span>Rolling 5 &amp; 10-match proxy xG / xGA + regression delta</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#AEFF00] shrink-0" />
              <span>Dynamic Elo ratings weighted by opponent strength</span>
            </li>
          </ul>
        </div>

        <div className="bg-[#141810] border border-[#AEFF00]/50 rounded-[28px] p-5 sm:p-6 space-y-3 relative overflow-hidden shadow-lg">
          <div className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-[#AEFF00] to-transparent pointer-events-none" />
          <div className="flex items-center justify-between border-b border-[#2B3521] pb-2.5">
            <span className="font-mono text-xs font-bold text-[#AEFF00]">Pillar B · Pre-Match Context</span>
            <Sparkles className="w-4 h-4 text-[#AEFF00]" />
          </div>
          <h3 className="font-sport text-xl font-bold text-white">Lineups, Rest &amp; Market Edge</h3>
          <p className="text-xs text-[#9AA293] leading-relaxed">
            Applies measurable tactical and physical context adjustments before comparing calibrated probabilities against bookmaker implied prices.
          </p>
          <ul className="text-xs text-[#C8CEC0] space-y-1.5 pt-1 font-medium">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#AEFF00] shrink-0" />
              <span>Schedule congestion &amp; rest-day differentials</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#AEFF00] shrink-0" />
              <span>Positional absences (Striker, DM, Backline, GK)</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#AEFF00] shrink-0" />
              <span>Opening vs closing line movement &amp; Value Edge %</span>
            </li>
          </ul>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between border-b border-[#262B20] pb-2.5">
            <span className="font-mono text-xs font-bold text-[#AEFF00]">Pillar C · Math Engine</span>
            <Layers className="w-4 h-4 text-[#AEFF00]" />
          </div>
          <h3 className="font-sport text-xl font-bold text-white">Dixon-Coles &amp; FastAPI ML</h3>
          <p className="text-xs text-[#8E9587] leading-relaxed">
            Derives full scoreline matrices with low-score dependency adjustment and walk-forward Brier/Log-Loss probability calibration.
          </p>
          <ul className="text-xs text-[#C8CEC0] space-y-1.5 pt-1">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#AEFF00] shrink-0" />
              <span>Bivariate Dixon-Coles τ(h, a, λH, λA, ρ=-0.075)</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#AEFF00] shrink-0" />
              <span>Python FastAPI + Ridge/XGBoost/LightGBM + TS parity fallback</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#AEFF00] shrink-0" />
              <span>Firebase Firestore persistence + Gemini Analyst dossier</span>
            </li>
          </ul>
        </div>
      </div>

      {/* Base Estimators & Engineered Features */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between border-b border-[#262B20] pb-3">
            <span className="font-sport text-lg font-bold text-white tracking-tight">
              3-Pillar Estimator Stack
            </span>
            <span className="text-xs text-[#8E9587] font-mono">Walk-Forward Time Split</span>
          </div>

          <div className="divide-y divide-[#262B20] text-xs">
            {[
              { name: 'Dixon-Coles Bivariate Poisson', desc: 'Adjusts 0-0, 1-0, 0-1, 1-1 low-score correlation via ρ', val: 'ρ = -0.075' },
              { name: 'Rolling Proxy xG Regressor', desc: 'Weights shots on target (0.27) & off-target (0.045) pre-match', val: '5 & 10 gm' },
              { name: 'Pillar B Context Multipliers', desc: 'Adjusts λH/λA for rest fatigue, key injuries, and stakes', val: 'Real-Time' },
              { name: 'Python FastAPI ML Service', desc: 'Ridge / XGBoost / LightGBM microservice with TS parity fallback', val: 'Dual-Mode' },
              { name: 'Calibration & Value Scoring', desc: 'Out-of-sample Brier Score, Log Loss, and implied +EV%', val: 'Zero-Leakage', accent: true },
            ].map(row => (
              <div key={row.name} className="py-3 flex items-center justify-between gap-3">
                <div>
                  <span className={`font-bold ${row.accent ? 'text-[#AEFF00]' : 'text-white'}`}>
                    {row.name}
                  </span>
                  <p className="text-xs text-[#8E9587]">{row.desc}</p>
                </div>
                <span className="font-mono font-bold text-[#AEFF00] tabular-nums shrink-0">
                  {row.val}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#262B20] pb-3">
            <span className="font-sport text-lg font-bold text-white tracking-tight">
              Core Feature Signals
            </span>
            <span className="text-xs text-[#8E9587] font-mono">Pre-Kickoff Strictly</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            {[
              { key: 'home_away_splits', note: 'Separate home/away attack & defense ratings' },
              { key: 'rolling_xg_delta5', note: 'Goals minus proxy xG (regression detector)' },
              { key: 'days_since_last', note: 'Congestion & short-turnaround fatigue flag' },
              { key: 'key_absence_mask', note: 'Striker, DM, CB, and GK positional impact' },
              { key: 'match_stakes_tier', note: 'Title race, UCL, relegation, derby, dead rubber' },
              { key: 'value_edge_pct', note: 'Model prob minus bookmaker implied odds %' },
              { key: 'line_movement_pct', note: 'Opening vs current market price shift' },
              { key: 'brier_log_loss', note: 'Walk-forward calibration scoring curve' },
            ].map(feat => (
              <div key={feat.key} className="p-3 bg-[#0E110B] rounded-2xl border border-[#262B20]">
                <span className="font-mono text-xs text-[#AEFF00] block font-bold">
                  {feat.key}
                </span>
                <span className="text-[11px] text-[#8E9587]">{feat.note}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

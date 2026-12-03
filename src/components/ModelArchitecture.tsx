import React from 'react';
import { Cpu, Layers, Database, Sparkles, CheckCircle2 } from 'lucide-react';

export const ModelArchitecture: React.FC = () => {
  return (
    <div className="space-y-6 animate-flat-reveal">
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5">
        <div className="flex items-center gap-2 text-[#00B4F0] text-xs font-bold">
          <Cpu className="w-4 h-4" />
          <span>Model Pipeline</span>
        </div>
        <h2 className="font-sport text-2xl font-extrabold text-white tracking-wide mt-1">
          Stacked Ensemble Machine Learning &amp; Poisson Engine
        </h2>
        <p className="text-xs text-[#94A3B8] mt-1 max-w-3xl leading-relaxed">
          Integrates gradient boosting frameworks, neural regression, dynamic ELO ratings, and bivariate Poisson expected goals modeling to forecast match scorelines, 1X2 probabilities, and Over/Under 0.5–3.5 markets.
        </p>
      </div>

      {/* 3 Pipeline Stages */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[#1A2B3A] pb-2.5">
            <span className="font-mono text-xs font-bold text-[#00B4F0]">01 · Ingestion</span>
            <Database className="w-4 h-4 text-[#00B4F0]" />
          </div>
          <h3 className="font-sport text-xl font-bold text-white">Live Harvesting &amp; Mapping</h3>
          <p className="text-xs text-[#94A3B8] leading-relaxed">
            Standardized data layer extracting match results, xG, shots, and bookmaker odds with canonical club name resolution.
          </p>
          <ul className="text-xs text-[#CBD5E1] space-y-1.5 pt-1">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00B4F0] shrink-0" />
              <span>MatchHistory (Football-Data.co.uk odds &amp; xG)</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00B4F0] shrink-0" />
              <span>ESPN live today &amp; upcoming fixtures</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00B4F0] shrink-0" />
              <span>Canonical club alias mapping &amp; TTL cache</span>
            </li>
          </ul>
        </div>

        <div className="bg-white text-[#05080B] border border-[#E2E8F0] rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2.5">
            <span className="font-mono text-xs font-bold text-[#00B4F0]">02 · Features</span>
            <Sparkles className="w-4 h-4 text-[#00B4F0]" />
          </div>
          <h3 className="font-sport text-xl font-bold text-[#05080B]">Statistical Engineering</h3>
          <p className="text-xs text-[#475569] leading-relaxed">
            Domain-specific statistical indicators converting historical club form into expected goals and goal-line distributions.
          </p>
          <ul className="text-xs text-[#05080B] space-y-1.5 pt-1 font-medium">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00B4F0] shrink-0" />
              <span>Dynamic ELO ratings (K=40 update)</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00B4F0] shrink-0" />
              <span>Poisson GLM Expected Goals (λ xG)</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00B4F0] shrink-0" />
              <span>Over/Under 0.5–3.5 &amp; Double Chance</span>
            </li>
          </ul>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[#1A2B3A] pb-2.5">
            <span className="font-mono text-xs font-bold text-[#00B4F0]">03 · Ensemble</span>
            <Layers className="w-4 h-4 text-[#00B4F0]" />
          </div>
          <h3 className="font-sport text-xl font-bold text-white">Stacked Meta-Learning</h3>
          <p className="text-xs text-[#94A3B8] leading-relaxed">
            Multi-model blending where base estimators generate out-of-fold predictions calibrated by a Ridge meta-learner.
          </p>
          <ul className="text-xs text-[#CBD5E1] space-y-1.5 pt-1">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00B4F0] shrink-0" />
              <span>LightGBM, XGBoost, CatBoost base models</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00B4F0] shrink-0" />
              <span>3-layer neural network regressor</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00B4F0] shrink-0" />
              <span>Dual-fit scorelines &amp; lock certainty ranking</span>
            </li>
          </ul>
        </div>
      </div>

      {/* Base Estimators & RFE Features */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[#1A2B3A] pb-3">
            <span className="font-sport text-lg font-extrabold text-white tracking-wide">
              Base Estimator Roster
            </span>
            <span className="text-xs text-[#94A3B8] font-mono">5-Fold Stratified CV</span>
          </div>

          <div className="divide-y divide-[#1A2B3A] text-xs">
            {[
              { name: 'LightGBM Regressor', desc: 'Fast gradient boosting with custom match objective', val: 'R² = 0.76' },
              { name: 'CatBoost Regressor', desc: 'Symmetric tree growth for categorical team features', val: 'R² = 0.77' },
              { name: 'XGBoost Regressor', desc: 'Regularized gradient boosting with L1/L2 penalties', val: 'R² = 0.74' },
              { name: 'Poisson GLM Regressor', desc: 'Bivariate log-linear count model for goals & O/U lines', val: 'p < 0.001' },
              { name: 'Stacked Ridge Meta-Learner', desc: 'Blends base models into calibrated scorelines', val: 'R² = 0.81', accent: true },
            ].map(row => (
              <div key={row.name} className="py-3 flex items-center justify-between gap-3">
                <div>
                  <span className={`font-bold ${row.accent ? 'text-[#00B4F0]' : 'text-white'}`}>
                    {row.name}
                  </span>
                  <p className="text-xs text-[#94A3B8]">{row.desc}</p>
                </div>
                <span className="font-mono font-bold text-[#00B4F0] tabular-nums shrink-0">
                  {row.val}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#1A2B3A] pb-3">
            <span className="font-sport text-lg font-extrabold text-white tracking-wide">
              Selected Features (RFE)
            </span>
            <span className="text-xs text-[#94A3B8] font-mono">Normalized</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            {[
              { key: 'home_team_elo', note: 'Dynamic ELO rating of host club' },
              { key: 'away_team_elo', note: 'Dynamic ELO rating of away club' },
              { key: 'home_poisson_xG', note: 'Expected goals projection (home)' },
              { key: 'away_poisson_xG', note: 'Expected goals projection (away)' },
              { key: 'home_goal_diff_cum', note: 'Cumulative goal difference host' },
              { key: 'away_goal_diff_cum', note: 'Cumulative goal difference visitor' },
              { key: 'home_possession_mean', note: 'Rolling possession share %' },
              { key: 'referee_foul_rate', note: 'Disciplinary referee tendency' },
            ].map(feat => (
              <div key={feat.key} className="p-2.5 bg-[#05080B] rounded-md border border-[#1A2B3A]">
                <span className="font-mono text-xs text-[#00B4F0] block font-bold">
                  {feat.key}
                </span>
                <span className="text-[11px] text-[#94A3B8]">{feat.note}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  GitCompare,
  Layers,
  Lock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  FullDiagnosticsOverview,
  ModelVersionComparisonRow,
} from '../utils/diagnosticsEngine';

interface DiagnosticsOverviewResponse {
  overview: FullDiagnosticsOverview;
  dataSource: 'live-multi-season' | 'cached-training-fallback';
  fromCache?: boolean;
}

interface DiagnosticsCompareResponse {
  generatedAt: string;
  dataSource: 'live-multi-season' | 'cached-training-fallback';
  seasons: string[];
  leaguesCount: number;
  comparisons: ModelVersionComparisonRow[];
  fromCache?: boolean;
}

const SEASON_OPTIONS = [
  { id: '2425', label: '2024/25' },
  { id: '2526', label: '2025/26' },
  { id: '2627', label: '2026/27' },
];

type SectionKey =
  | 'CALIBRATION'
  | 'LEAGUES'
  | 'MARKETS'
  | 'CONFIDENCE'
  | 'BENCHMARK'
  | 'COMPARE';

export const ModelDiagnosticsDashboard: React.FC = () => {
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [selectedSeasons, setSelectedSeasons] = useState<string[]>(['2425', '2526', '2627']);
  const [activeSection, setActiveSection] = useState<SectionKey>('CALIBRATION');

  const [overviewData, setOverviewData] = useState<DiagnosticsOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState<{ status?: number; message: string } | null>(
    null
  );

  const [compareData, setCompareData] = useState<DiagnosticsCompareResponse | null>(null);
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  const [marketSearch, setMarketSearch] = useState('');
  const [marketCategoryFilter, setMarketCategoryFilter] = useState<string>('ALL');
  const [leagueSortBy, setLeagueSortBy] = useState<'brier1X2' | 'accuracy1X2Pct' | 'sampleSize'>(
    'brier1X2'
  );
  const [reliabilityMode, setReliabilityMode] = useState<'FIVE_PCT' | 'DECILE'>('FIVE_PCT');

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    void Promise.all([import('../services/firebase'), import('firebase/auth')])
      .then(([fbMod, authMod]) => {
        if (cancelled) return;
        setCurrentUser(fbMod.auth.currentUser);
        setAuthReady(true);
        unsubscribe = authMod.onAuthStateChanged(fbMod.auth, user => {
          if (!cancelled) {
            setCurrentUser(user);
            setAuthReady(true);
            setOverviewError(null);
          }
        });
      })
      .catch(() => {
        if (!cancelled) setAuthReady(true);
      });

    return () => {
      cancelled = true;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const fb = await import('../services/firebase');
      const user = await fb.loginWithGoogle();
      setCurrentUser(user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      const fb = await import('../services/firebase');
      await fb.logoutUser();
      setOverviewData(null);
      setCompareData(null);
      setOverviewError(null);
    } finally {
      setAuthBusy(false);
    }
  };

  const fetchOverview = useCallback(
    async (refresh = false) => {
      if (!currentUser) return;
      setLoadingOverview(true);
      setOverviewError(null);
      try {
        const token = await currentUser.getIdToken(refresh);
        const seasonsQuery = selectedSeasons.join(',');
        const res = await fetch(
          `/api/diagnostics/overview?seasons=${encodeURIComponent(seasonsQuery)}${
            refresh ? '&refresh=true' : ''
          }`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setOverviewError({
            status: res.status,
            message: body?.error || `Diagnostics request failed (${res.status}).`,
          });
          setOverviewData(null);
          return;
        }
        setOverviewData(body as DiagnosticsOverviewResponse);
      } catch (err) {
        setOverviewError({
          message: err instanceof Error ? err.message : 'Failed to load model diagnostics.',
        });
      } finally {
        setLoadingOverview(false);
      }
    },
    [currentUser, selectedSeasons]
  );

  useEffect(() => {
    if (authReady && currentUser) {
      void fetchOverview(false);
    }
  }, [authReady, currentUser, fetchOverview]);

  const handleRunComparison = async (refresh = false) => {
    if (!currentUser) return;
    setLoadingCompare(true);
    setCompareError(null);
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/diagnostics/compare', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          seasons: selectedSeasons,
          refresh,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setCompareError(body?.error || `Comparison failed (${res.status}).`);
        return;
      }
      setCompareData(body as DiagnosticsCompareResponse);
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : 'Comparison request failed.');
    } finally {
      setLoadingCompare(false);
    }
  };

  const toggleSeason = (seasonId: string) => {
    setSelectedSeasons(prev => {
      if (prev.includes(seasonId)) {
        return prev.length > 1 ? prev.filter(s => s !== seasonId) : prev;
      }
      return [...prev, seasonId].sort();
    });
  };

  const overview = overviewData?.overview;

  const sortedLeagues = useMemo(() => {
    if (!overview) return [];
    const list = [...overview.leagues];
    if (leagueSortBy === 'brier1X2') return list.sort((a, b) => a.brier1X2 - b.brier1X2);
    if (leagueSortBy === 'accuracy1X2Pct')
      return list.sort((a, b) => b.accuracy1X2Pct - a.accuracy1X2Pct);
    return list.sort((a, b) => b.sampleSize - a.sampleSize);
  }, [overview, leagueSortBy]);

  const marketCategories = useMemo(() => {
    if (!overview) return ['ALL'];
    const cats = Array.from(new Set(overview.markets.map(m => m.category)));
    return ['ALL', ...cats];
  }, [overview]);

  const filteredMarkets = useMemo(() => {
    if (!overview) return [];
    return overview.markets.filter(m => {
      if (marketCategoryFilter !== 'ALL' && m.category !== marketCategoryFilter) return false;
      if (marketSearch.trim()) {
        const q = marketSearch.toLowerCase();
        if (!`${m.market} ${m.category} ${m.realOddsSourceNote}`.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [overview, marketCategoryFilter, marketSearch]);

  if (!authReady) {
    return (
      <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-8 text-center text-xs font-semibold text-[#7A7F87]">
        Checking authentication status...
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-6 sm:p-8 shadow-[0_8px_24px_rgba(17,18,20,0.035)] max-w-xl mx-auto text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-[#111214] text-[#D6FA3B] mx-auto flex items-center justify-center">
          <Lock className="w-5 h-5" />
        </div>
        <div className="space-y-1.5">
          <h2 className="font-sport text-xl font-extrabold text-[#111214]">
            Admin Model Calibration & Validation
          </h2>
          <p className="text-xs text-[#6B7280] leading-relaxed">
            Walk-forward probability calibration, multi-league validation, 31+ market reliability,
            and Pinnacle benchmarking require authorized admin authentication.
          </p>
        </div>
        {authError && (
          <div className="text-xs font-semibold text-[#EF4444] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2">
            {authError}
          </div>
        )}
        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={authBusy}
          className="flat-press inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] text-xs font-bold cursor-pointer transition-colors disabled:opacity-60"
        >
          <ShieldCheck className="w-4 h-4" />
          {authBusy ? 'Signing in...' : 'Sign in with Google Admin'}
        </button>
      </div>
    );
  }

  if (overviewError?.status === 401 || overviewError?.status === 403) {
    return (
      <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-6 sm:p-8 max-w-xl mx-auto text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-[#FEF2F2] text-[#EF4444] mx-auto flex items-center justify-center">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <div className="space-y-1.5">
          <h2 className="font-sport text-xl font-extrabold text-[#111214]">
            Diagnostics Access Restricted
          </h2>
          <p className="text-xs text-[#6B7280] leading-relaxed">{overviewError.message}</p>
          <p className="text-[11px] font-mono text-[#9CA3AF]">
            Signed in as: {currentUser.email || currentUser.uid}
          </p>
        </div>
        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleSignOut}
            disabled={authBusy}
            className="flat-press inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#F6F7F9] border border-[#ECEEF2] text-xs font-bold text-[#111214] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Switch Account
          </button>
        </div>
      </div>
    );
  }

  const calBinsForChart =
    overview && reliabilityMode === 'FIVE_PCT'
      ? overview.calibration.reliabilityFivePctBinsTopPick.filter(b => b.count > 0)
      : overview?.calibration.reliabilityDecilesAllClasses.filter(b => b.count > 0) || [];

  return (
    <div className="space-y-4">
      {/* Model Version Banner & Controls */}
      <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 shadow-[0_6px_20px_rgba(17,18,20,0.03)] space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#111214] text-[#D6FA3B] text-[10px] font-mono font-bold uppercase tracking-wider">
                <ShieldCheck className="w-3 h-3" />
                Part 1 Baseline Locked
              </span>
              {overviewData && (
                <span className="text-[11px] font-mono text-[#7A7F87]">
                  {overviewData.dataSource === 'live-multi-season'
                    ? 'Live Football-Data.co.uk Walk-Forward'
                    : 'Cached Training History'}
                  {overviewData.fromCache ? ' · Cached' : ''}
                </span>
              )}
            </div>
            <h2 className="font-sport text-lg sm:text-xl font-extrabold text-[#111214]">
              {overview?.activeModelVersion.label ||
                'Dixon-Coles MLE + MoV ELO + 15×15 Grid Validation'}
            </h2>
            {overview && (
              <p className="text-xs text-[#6B7280] font-mono tabular-nums">
                {overview.datasetSummary.evaluatedRecords.toLocaleString()} out-of-sample matches ·{' '}
                {overview.datasetSummary.leaguesCount} leagues ·{' '}
                {overview.datasetSummary.dateRange.start} to{' '}
                {overview.datasetSummary.dateRange.end} ·{' '}
                {overview.datasetSummary.pinnacleCoverageCount.toLocaleString()} Pinnacle fixtures
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-[#F6F7F9] border border-[#ECEEF2] rounded-full p-1">
              {SEASON_OPTIONS.map(s => {
                const active = selectedSeasons.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleSeason(s.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-bold cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#111214] text-white'
                        : 'text-[#7A7F87] hover:text-[#111214]'
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => void fetchOverview(true)}
              disabled={loadingOverview}
              className="flat-press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] text-xs font-bold cursor-pointer transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
              {loadingOverview ? 'Evaluating...' : 'Refresh'}
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              title={`Signed in as ${currentUser.email || ''}`}
              className="w-8 h-8 rounded-full bg-[#F6F7F9] border border-[#ECEEF2] flex items-center justify-center text-[#7A7F87] hover:text-[#111214] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Sub-section navigation */}
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-2 border-t border-[#F4F5F7]">
          {(
            [
              { id: 'CALIBRATION', label: 'Calibration & Reliability', icon: Activity },
              { id: 'LEAGUES', label: 'Leagues & Subgroups', icon: Layers },
              { id: 'MARKETS', label: '31+ Markets & Consistency', icon: BarChart3 },
              { id: 'CONFIDENCE', label: 'Confidence Tiers', icon: TrendingUp },
              { id: 'BENCHMARK', label: 'Pinnacle & EV Bench', icon: ShieldCheck },
              { id: 'COMPARE', label: 'Version Comparison', icon: GitCompare },
            ] as const
          ).map(tab => {
            const Icon = tab.icon;
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id)}
                className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-bold cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#111214] text-white border-[#111214]'
                    : 'bg-[#F6F7F9] text-[#6B7280] border-[#ECEEF2] hover:text-[#111214]'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#D6FA3B]' : ''}`} />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {overviewError && (
        <div className="bg-white border border-[#FECACA] rounded-[20px] p-4 flex items-center gap-2.5 text-xs text-[#EF4444] font-semibold">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{overviewError.message}</span>
        </div>
      )}

      {loadingOverview && !overview && (
        <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-8 text-center space-y-2">
          <RefreshCw className="w-6 h-6 text-[#111214] animate-spin mx-auto" />
          <p className="text-xs font-bold text-[#111214]">
            Running chronological walk-forward validation across all leagues & markets...
          </p>
          <p className="text-[11px] text-[#7A7F87]">
            Results are cached for 20 minutes once computed.
          </p>
        </div>
      )}

      {overview && (
        <>
          {/* Core Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="bg-white border border-[#ECEEF2] rounded-[20px] p-3.5">
              <div className="text-[11px] font-semibold text-[#7A7F87]">1X2 Accuracy</div>
              <div className="font-sport text-xl font-extrabold text-[#111214] tabular-nums mt-0.5">
                {overview.calibration.accuracy1X2Pct}%
              </div>
              <div className="text-[10px] font-mono text-[#9CA3AF] tabular-nums">
                95% CI {overview.calibration.uncertainty95.accuracyPctCi[0]}–
                {overview.calibration.uncertainty95.accuracyPctCi[1]}%
              </div>
            </div>

            <div className="bg-white border border-[#ECEEF2] rounded-[20px] p-3.5">
              <div className="text-[11px] font-semibold text-[#7A7F87]">Brier Score (Avg)</div>
              <div className="font-sport text-xl font-extrabold text-[#111214] tabular-nums mt-0.5">
                {overview.calibration.multiclassBrier.toFixed(5)}
              </div>
              <div className="text-[10px] font-mono text-[#9CA3AF] tabular-nums">
                Sum: {overview.calibration.multiclassBrierSum.toFixed(4)}
              </div>
            </div>

            <div className="bg-white border border-[#ECEEF2] rounded-[20px] p-3.5">
              <div className="text-[11px] font-semibold text-[#7A7F87]">Multiclass Log Loss</div>
              <div className="font-sport text-xl font-extrabold text-[#111214] tabular-nums mt-0.5">
                {overview.calibration.multiclassLogLoss.toFixed(5)}
              </div>
              <div className="text-[10px] font-mono text-[#9CA3AF] tabular-nums">
                95% CI {overview.calibration.uncertainty95.logLossCi[0].toFixed(3)}–
                {overview.calibration.uncertainty95.logLossCi[1].toFixed(3)}
              </div>
            </div>

            <div className="bg-white border border-[#ECEEF2] rounded-[20px] p-3.5">
              <div className="text-[11px] font-semibold text-[#7A7F87]">RPS</div>
              <div className="font-sport text-xl font-extrabold text-[#111214] tabular-nums mt-0.5">
                {overview.calibration.rps.toFixed(5)}
              </div>
              <div className="text-[10px] font-mono text-[#9CA3AF] tabular-nums">
                Goal MAE {overview.calibration.goalMaeHome.toFixed(2)} /{' '}
                {overview.calibration.goalMaeAway.toFixed(2)}
              </div>
            </div>

            <div className="bg-white border border-[#ECEEF2] rounded-[20px] p-3.5">
              <div className="text-[11px] font-semibold text-[#7A7F87]">ECE (All Classes)</div>
              <div className="font-sport text-xl font-extrabold text-[#111214] tabular-nums mt-0.5">
                {overview.calibration.eceAllClassesPct}%
              </div>
              <div className="text-[10px] font-mono text-[#9CA3AF] tabular-nums">
                Top-pick ECE {overview.calibration.eceTopPickPct}%
              </div>
            </div>

            <div className="bg-white border border-[#ECEEF2] rounded-[20px] p-3.5">
              <div className="text-[11px] font-semibold text-[#7A7F87]">Identity Checks</div>
              <div className="font-sport text-xl font-extrabold text-[#22C55E] tabular-nums mt-0.5 flex items-center gap-1">
                {overview.consistencyChecks.passed ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    PASS
                  </>
                ) : (
                  <span className="text-[#EF4444]">CHECK</span>
                )}
              </div>
              <div className="text-[10px] font-mono text-[#9CA3AF] tabular-nums">
                15×15 Err {overview.consistencyChecks.max15x15NormError.toExponential(1)}
              </div>
            </div>
          </div>

          {/* SECTION 1: CALIBRATION & RELIABILITY */}
          {activeSection === 'CALIBRATION' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* SVG Reliability Diagram */}
              <div className="lg:col-span-5 bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-sport text-base font-extrabold text-[#111214]">
                      Reliability Curve
                    </h3>
                    <p className="text-[11px] text-[#7A7F87]">
                      Dashed diagonal = perfect calibration
                    </p>
                  </div>
                  <div className="flex items-center gap-1 bg-[#F6F7F9] rounded-full p-0.5 border border-[#ECEEF2]">
                    <button
                      type="button"
                      onClick={() => setReliabilityMode('FIVE_PCT')}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold cursor-pointer ${
                        reliabilityMode === 'FIVE_PCT'
                          ? 'bg-[#111214] text-white'
                          : 'text-[#7A7F87]'
                      }`}
                    >
                      50–100% (5%)
                    </button>
                    <button
                      type="button"
                      onClick={() => setReliabilityMode('DECILE')}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold cursor-pointer ${
                        reliabilityMode === 'DECILE'
                          ? 'bg-[#111214] text-white'
                          : 'text-[#7A7F87]'
                      }`}
                    >
                      Deciles (0–100%)
                    </button>
                  </div>
                </div>

                <div className="bg-[#F8FAFC] border border-[#ECEEF2] rounded-2xl p-3">
                  <svg viewBox="0 0 320 230" className="w-full h-52 overflow-visible">
                    {[0, 25, 50, 75, 100].map(v => {
                      const y = 195 - (v / 100) * 170;
                      const x = 35 + (v / 100) * 265;
                      return (
                        <g key={v}>
                          <line x1={35} y1={y} x2={300} y2={y} stroke="#E2E8F0" strokeWidth={1} />
                          <text
                            x={28}
                            y={y + 3}
                            textAnchor="end"
                            className="fill-[#9CA3AF] text-[9px] font-mono"
                          >
                            {v}%
                          </text>
                          <text
                            x={x}
                            y={212}
                            textAnchor="middle"
                            className="fill-[#9CA3AF] text-[9px] font-mono"
                          >
                            {v}%
                          </text>
                        </g>
                      );
                    })}
                    {/* Perfect calibration diagonal */}
                    <line
                      x1={35}
                      y1={195}
                      x2={300}
                      y2={25}
                      stroke="#94A3B8"
                      strokeDasharray="4 4"
                      strokeWidth={1.5}
                    />
                    {calBinsForChart.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#111214"
                        strokeWidth={2.2}
                        points={calBinsForChart
                          .map(b => {
                            const x = 35 + (b.avgPredictedPct / 100) * 265;
                            const y = 195 - (b.actualHitPct / 100) * 170;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ')}
                      />
                    )}
                    {calBinsForChart.map(b => {
                      const x = 35 + (b.avgPredictedPct / 100) * 265;
                      const y = 195 - (b.actualHitPct / 100) * 170;
                      return (
                        <g key={b.bucket}>
                          <circle
                            cx={x}
                            cy={y}
                            r={b.lowSampleCaution ? 4 : 5.5}
                            fill={b.lowSampleCaution ? '#F59E0B' : '#22C55E'}
                            stroke="#111214"
                            strokeWidth={1.4}
                          >
                            <title>
                              {`${b.bucket}: Pred ${b.avgPredictedPct}% vs Actual ${b.actualHitPct}% (N=${b.count})`}
                            </title>
                          </circle>
                        </g>
                      );
                    })}
                  </svg>
                  <div className="flex items-center justify-between text-[10px] text-[#7A7F87] font-mono mt-1">
                    <span>Green = N ≥ 30 · Amber = N &lt; 30 caution</span>
                    <span>Poisson Dev: {overview.calibration.poissonDevianceMean.toFixed(3)}</span>
                  </div>
                </div>

                {/* Class-wise Home / Draw / Away Calibration */}
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-bold text-[#111214]">
                    Class-Wise 1X2 Calibration
                  </div>
                  <div className="divide-y divide-[#F4F5F7] text-xs font-mono tabular-nums">
                    {overview.calibration.classWise.map(cw => (
                      <div
                        key={cw.label}
                        className="py-1.5 flex items-center justify-between gap-2"
                      >
                        <span className="font-sans font-semibold text-[#111214]">{cw.label}</span>
                        <div className="flex items-center gap-3">
                          <span className="text-[#7A7F87]">Pred {cw.avgPredictedPct}%</span>
                          <span className="font-bold text-[#111214]">Obs {cw.observedRatePct}%</span>
                          <span
                            className={`font-bold ${
                              Math.abs(cw.calibrationGapPct) <= 2
                                ? 'text-[#22C55E]'
                                : 'text-[#EF4444]'
                            }`}
                          >
                            {cw.calibrationGapPct >= 0 ? '+' : ''}
                            {cw.calibrationGapPct}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Exact Reliability Table */}
              <div className="lg:col-span-7 bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-sport text-base font-extrabold text-[#111214]">
                      {reliabilityMode === 'FIVE_PCT'
                        ? 'Top-Pick Reliability (50–100%, 5% Steps)'
                        : 'All-Class 1X2 Reliability Deciles (0–100%)'}
                    </h3>
                    <p className="text-[11px] text-[#7A7F87]">
                      Strict out-of-sample pre-match probabilities vs settled outcomes
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#ECEEF2] text-[10px] font-mono uppercase text-[#9CA3AF]">
                        <th className="py-2 text-left">Bucket</th>
                        <th className="py-2 text-right">N</th>
                        <th className="py-2 text-right">Avg Pred</th>
                        <th className="py-2 text-right">Observed</th>
                        <th className="py-2 text-right">Gap (Obs - Pred)</th>
                        <th className="py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F4F5F7] font-mono tabular-nums">
                      {(reliabilityMode === 'FIVE_PCT'
                        ? overview.calibration.reliabilityFivePctBinsTopPick
                        : overview.calibration.reliabilityDecilesAllClasses
                      ).map(bin => (
                        <tr key={bin.bucket} className="hover:bg-[#F8FAFC]">
                          <td className="py-2 font-bold text-[#111214]">{bin.bucket}</td>
                          <td className="py-2 text-right text-[#6B7280]">{bin.count}</td>
                          <td className="py-2 text-right">
                            {bin.count > 0 ? `${bin.avgPredictedPct}%` : '—'}
                          </td>
                          <td className="py-2 text-right font-bold text-[#111214]">
                            {bin.count > 0 ? `${bin.actualHitPct}%` : '—'}
                          </td>
                          <td
                            className={`py-2 text-right font-bold ${
                              bin.count === 0
                                ? 'text-[#9CA3AF]'
                                : Math.abs(bin.calibrationGapPct) <= 3
                                ? 'text-[#22C55E]'
                                : 'text-[#F59E0B]'
                            }`}
                          >
                            {bin.count > 0
                              ? `${bin.calibrationGapPct >= 0 ? '+' : ''}${bin.calibrationGapPct}%`
                              : '—'}
                          </td>
                          <td className="py-2 text-right">
                            {bin.count === 0 ? (
                              <span className="text-[10px] text-[#9CA3AF]">Empty</span>
                            ) : bin.lowSampleCaution ? (
                              <span className="text-[10px] font-sans font-bold px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309]">
                                Small N
                              </span>
                            ) : (
                              <span className="text-[10px] font-sans font-bold px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D]">
                                Valid
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 2: LEAGUES, SEASONS & SUBGROUPS */}
          {activeSection === 'LEAGUES' && (
            <div className="space-y-4">
              {/* Season Breakdown + Subgroup Cards */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3">
                  <h3 className="font-sport text-base font-extrabold text-[#111214]">
                    Season-by-Season Performance
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#ECEEF2] text-[10px] font-mono uppercase text-[#9CA3AF]">
                          <th className="py-2 text-left">Season</th>
                          <th className="py-2 text-right">N</th>
                          <th className="py-2 text-right">Acc</th>
                          <th className="py-2 text-right">Brier</th>
                          <th className="py-2 text-right">LogLoss</th>
                          <th className="py-2 text-right">RPS</th>
                          <th className="py-2 text-right">ECE</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F4F5F7] font-mono tabular-nums">
                        {overview.seasons.map(s => (
                          <tr key={s.season}>
                            <td className="py-2 font-sans font-bold text-[#111214]">{s.label}</td>
                            <td className="py-2 text-right">{s.sampleSize}</td>
                            <td className="py-2 text-right font-bold">{s.accuracy1X2Pct}%</td>
                            <td className="py-2 text-right">{s.brier1X2.toFixed(5)}</td>
                            <td className="py-2 text-right">{s.logLoss1X2.toFixed(5)}</td>
                            <td className="py-2 text-right">{s.rps.toFixed(5)}</td>
                            <td className="py-2 text-right">{s.ecePct}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3">
                  <h3 className="font-sport text-base font-extrabold text-[#111214]">
                    Promoted Clubs & Goal-Tempo Subgroups
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#ECEEF2] text-[10px] font-mono uppercase text-[#9CA3AF]">
                          <th className="py-2 text-left">Cohort</th>
                          <th className="py-2 text-right">N</th>
                          <th className="py-2 text-right">Acc</th>
                          <th className="py-2 text-right">Brier</th>
                          <th className="py-2 text-right">O2.5 Pred / Hit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F4F5F7] font-mono tabular-nums">
                        {overview.subgroups.map(sg => (
                          <tr key={`${sg.group}:${sg.subgroup}`}>
                            <td className="py-2 font-sans font-bold text-[#111214]">
                              {sg.subgroup}
                            </td>
                            <td className="py-2 text-right">{sg.sampleSize}</td>
                            <td className="py-2 text-right font-bold">{sg.accuracy1X2Pct}%</td>
                            <td className="py-2 text-right">{sg.brier1X2.toFixed(5)}</td>
                            <td className="py-2 text-right">
                              {sg.over25PredPct}% / {sg.over25HitPct}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Dynamic All-Leagues Table */}
              <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-sport text-base font-extrabold text-[#111214]">
                      All-League Out-of-Sample Breakdown ({sortedLeagues.length} Leagues)
                    </h3>
                    <p className="text-[11px] text-[#7A7F87]">
                      Includes 95% matchday-clustered bootstrap CIs and goal-expectation vs reality
                    </p>
                  </div>
                  <div className="flex items-center gap-1 bg-[#F6F7F9] border border-[#ECEEF2] rounded-full p-0.5 text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setLeagueSortBy('brier1X2')}
                      className={`px-2.5 py-1 rounded-full cursor-pointer ${
                        leagueSortBy === 'brier1X2' ? 'bg-[#111214] text-white' : 'text-[#7A7F87]'
                      }`}
                    >
                      Sort: Brier
                    </button>
                    <button
                      type="button"
                      onClick={() => setLeagueSortBy('accuracy1X2Pct')}
                      className={`px-2.5 py-1 rounded-full cursor-pointer ${
                        leagueSortBy === 'accuracy1X2Pct'
                          ? 'bg-[#111214] text-white'
                          : 'text-[#7A7F87]'
                      }`}
                    >
                      Sort: Accuracy
                    </button>
                    <button
                      type="button"
                      onClick={() => setLeagueSortBy('sampleSize')}
                      className={`px-2.5 py-1 rounded-full cursor-pointer ${
                        leagueSortBy === 'sampleSize'
                          ? 'bg-[#111214] text-white'
                          : 'text-[#7A7F87]'
                      }`}
                    >
                      Sort: Sample
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#ECEEF2] text-[10px] font-mono uppercase text-[#9CA3AF]">
                        <th className="py-2 text-left">League</th>
                        <th className="py-2 text-right">N</th>
                        <th className="py-2 text-right">1X2 Acc</th>
                        <th className="py-2 text-right">Brier (95% CI)</th>
                        <th className="py-2 text-right">LogLoss</th>
                        <th className="py-2 text-right">RPS</th>
                        <th className="py-2 text-right">xG vs Goals</th>
                        <th className="py-2 text-right">O2.5 (P/A)</th>
                        <th className="py-2 text-right">BTTS (P/A)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F4F5F7] font-mono tabular-nums">
                      {sortedLeagues.map(lg => (
                        <tr key={lg.leagueKey} className="hover:bg-[#F8FAFC]">
                          <td className="py-2 font-sans font-bold text-[#111214]">
                            {lg.league}
                            {lg.lowSampleCaution && (
                              <span className="ml-1.5 text-[10px] text-[#B45309]">(N&lt;30)</span>
                            )}
                          </td>
                          <td className="py-2 text-right">{lg.sampleSize}</td>
                          <td className="py-2 text-right font-bold">{lg.accuracy1X2Pct}%</td>
                          <td className="py-2 text-right">
                            {lg.brier1X2.toFixed(4)}
                            <span className="text-[10px] text-[#9CA3AF] block">
                              [{lg.brierCi95[0].toFixed(3)}–{lg.brierCi95[1].toFixed(3)}]
                            </span>
                          </td>
                          <td className="py-2 text-right">{lg.logLoss1X2.toFixed(4)}</td>
                          <td className="py-2 text-right">{lg.rps.toFixed(4)}</td>
                          <td className="py-2 text-right">
                            {lg.avgXgHome + lg.avgXgAway > 0
                              ? `${(lg.avgXgHome + lg.avgXgAway).toFixed(2)} / ${(
                                  lg.avgActualGoalsHome + lg.avgActualGoalsAway
                                ).toFixed(2)}`
                              : '—'}
                          </td>
                          <td className="py-2 text-right">
                            {lg.over25PredAvgPct}% / {lg.over25ActualHitPct}%
                          </td>
                          <td className="py-2 text-right">
                            {lg.bttsPredAvgPct}% / {lg.bttsActualHitPct}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 3: 31+ MARKETS & CONSISTENCY */}
          {activeSection === 'MARKETS' && (
            <div className="space-y-4">
              {/* Mathematical Consistency Proof Strip */}
              <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-sport text-base font-extrabold text-[#111214]">
                    Probability Mass & Cross-Market Consistency Audit
                  </h3>
                  <span className="text-[11px] font-mono text-[#22C55E] font-bold">
                    Checked {overview.consistencyChecks.checkedMatches.toLocaleString()} matches
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
                  <div className="bg-[#F6F7F9] rounded-xl p-2.5">
                    <div className="text-[#7A7F87]">Max 1X2 Sum Error</div>
                    <div className="font-bold text-[#111214]">
                      {overview.consistencyChecks.max1X2SumErrorPct}%
                    </div>
                  </div>
                  <div className="bg-[#F6F7F9] rounded-xl p-2.5">
                    <div className="text-[#7A7F87]">O/U 2.5 Complement</div>
                    <div className="font-bold text-[#111214]">
                      {overview.consistencyChecks.maxOver25ComplementErrorPct}%
                    </div>
                  </div>
                  <div className="bg-[#F6F7F9] rounded-xl p-2.5">
                    <div className="text-[#7A7F87]">DC 1X Identity Err</div>
                    <div className="font-bold text-[#111214]">
                      {overview.consistencyChecks.maxDc1XIdentityErrorPct}%
                    </div>
                  </div>
                  <div className="bg-[#F6F7F9] rounded-xl p-2.5">
                    <div className="text-[#7A7F87]">15×15 Matrix Norm Err</div>
                    <div className="font-bold text-[#111214]">
                      {overview.consistencyChecks.max15x15NormError.toExponential(2)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Markets Filter & Table */}
              <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-sport text-base font-extrabold text-[#111214]">
                    All Markets Evaluation ({filteredMarkets.length} Markets)
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={marketSearch}
                      onChange={e => setMarketSearch(e.target.value)}
                      placeholder="Filter market code..."
                      className="px-3 py-1.5 rounded-full bg-[#F6F7F9] border border-[#ECEEF2] text-xs text-[#111214] focus:outline-none focus:border-[#111214]"
                    />
                    <select
                      value={marketCategoryFilter}
                      onChange={e => setMarketCategoryFilter(e.target.value)}
                      className="px-3 py-1.5 rounded-full bg-[#F6F7F9] border border-[#ECEEF2] text-xs font-bold text-[#111214]"
                    >
                      {marketCategories.map(c => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#ECEEF2] text-[10px] font-mono uppercase text-[#9CA3AF]">
                        <th className="py-2 text-left">Market</th>
                        <th className="py-2 text-left">Category</th>
                        <th className="py-2 text-right">Settled (Push)</th>
                        <th className="py-2 text-right">Pred Avg</th>
                        <th className="py-2 text-right">Obs Hit (95% CI)</th>
                        <th className="py-2 text-right">Cal Gap</th>
                        <th className="py-2 text-right">Brier</th>
                        <th className="py-2 text-right">Real Odds ROI</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F4F5F7] font-mono tabular-nums">
                      {filteredMarkets.map(m => (
                        <tr key={m.market} className="hover:bg-[#F8FAFC]">
                          <td className="py-2 font-bold text-[#111214]">
                            {m.market}
                            <span className="block text-[10px] font-sans font-normal text-[#9CA3AF]">
                              {m.evaluationBasis}
                            </span>
                          </td>
                          <td className="py-2 font-sans text-[#6B7280]">{m.category}</td>
                          <td className="py-2 text-right">
                            {m.settledCount}
                            {m.pushCount > 0 ? ` (${m.pushCount}P)` : ''}
                          </td>
                          <td className="py-2 text-right">
                            {m.settledCount > 0 ? `${m.avgPredictedPct}%` : '—'}
                          </td>
                          <td className="py-2 text-right font-bold">
                            {m.settledCount > 0 ? (
                              <>
                                {m.winRatePct}%
                                <span className="block text-[10px] font-normal text-[#9CA3AF]">
                                  [{m.wilsonCi95[0]}–{m.wilsonCi95[1]}%]
                                </span>
                              </>
                            ) : (
                              'Excluded'
                            )}
                          </td>
                          <td
                            className={`py-2 text-right font-bold ${
                              m.settledCount === 0
                                ? 'text-[#9CA3AF]'
                                : Math.abs(m.calibrationErrorPct) <= 3
                                ? 'text-[#22C55E]'
                                : 'text-[#F59E0B]'
                            }`}
                          >
                            {m.settledCount > 0
                              ? `${m.calibrationErrorPct >= 0 ? '+' : ''}${m.calibrationErrorPct}%`
                              : '—'}
                          </td>
                          <td className="py-2 text-right">
                            {m.brier !== null ? m.brier.toFixed(4) : '—'}
                          </td>
                          <td className="py-2 text-right">
                            {m.realOddsRoiPct !== null ? (
                              <span
                                className={`font-bold ${
                                  m.realOddsRoiPct >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                                }`}
                              >
                                {m.realOddsRoiPct >= 0 ? '+' : ''}
                                {m.realOddsRoiPct}% ({m.realOddsCount})
                              </span>
                            ) : (
                              <span className="text-[10px] font-sans text-[#9CA3AF]">
                                {m.realOddsSourceNote}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 4: CONFIDENCE TIERS */}
          {activeSection === 'CONFIDENCE' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-sport text-base font-extrabold text-[#111214]">
                      Three-Pillar Confidence Tiers
                    </h3>
                    <span
                      className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                        overview.confidenceTiers.threePillarMonotonic
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : 'bg-[#FEF3C7] text-[#B45309]'
                      }`}
                    >
                      {overview.confidenceTiers.threePillarMonotonic
                        ? 'Monotonic'
                        : 'Non-monotonic'}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#ECEEF2] text-[10px] font-mono uppercase text-[#9CA3AF]">
                          <th className="py-2 text-left">Tier</th>
                          <th className="py-2 text-right">N</th>
                          <th className="py-2 text-right">Pred</th>
                          <th className="py-2 text-right">Obs Hit</th>
                          <th className="py-2 text-right">Brier</th>
                          <th className="py-2 text-right">Flat ROI</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F4F5F7] font-mono tabular-nums">
                        {overview.confidenceTiers.threePillarTiers.map(row => (
                          <tr key={row.tier}>
                            <td className="py-2 font-sans font-bold text-[#111214]">{row.tier}</td>
                            <td className="py-2 text-right">{row.count}</td>
                            <td className="py-2 text-right">{row.avgPredictedPct}%</td>
                            <td className="py-2 text-right font-bold">{row.actualHitPct}%</td>
                            <td className="py-2 text-right">{row.brier.toFixed(4)}</td>
                            <td
                              className={`py-2 text-right font-bold ${
                                (row.flatRoiPct ?? 0) >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                              }`}
                            >
                              {row.flatRoiPct !== null
                                ? `${row.flatRoiPct >= 0 ? '+' : ''}${row.flatRoiPct}%`
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-sport text-base font-extrabold text-[#111214]">
                      Top-Pick Probability Bands & Safety Tiers
                    </h3>
                    <span
                      className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                        overview.confidenceTiers.maxProbMonotonic
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : 'bg-[#FEF3C7] text-[#B45309]'
                      }`}
                    >
                      {overview.confidenceTiers.maxProbMonotonic ? 'Monotonic' : 'Non-monotonic'}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#ECEEF2] text-[10px] font-mono uppercase text-[#9CA3AF]">
                          <th className="py-2 text-left">Band / Tier</th>
                          <th className="py-2 text-right">N</th>
                          <th className="py-2 text-right">Pred</th>
                          <th className="py-2 text-right">Obs Hit</th>
                          <th className="py-2 text-right">Gap</th>
                          <th className="py-2 text-right">Flat ROI</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F4F5F7] font-mono tabular-nums">
                        {[
                          ...overview.confidenceTiers.maxProbBands,
                          ...overview.confidenceTiers.safetyTiers,
                        ].map(row => (
                          <tr key={`${row.group}:${row.tier}`}>
                            <td className="py-2 font-sans font-bold text-[#111214]">{row.tier}</td>
                            <td className="py-2 text-right">{row.count}</td>
                            <td className="py-2 text-right">{row.avgPredictedPct}%</td>
                            <td className="py-2 text-right font-bold">{row.actualHitPct}%</td>
                            <td className="py-2 text-right">
                              {row.calibrationGapPct >= 0 ? '+' : ''}
                              {row.calibrationGapPct}%
                            </td>
                            <td
                              className={`py-2 text-right font-bold ${
                                (row.flatRoiPct ?? 0) >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                              }`}
                            >
                              {row.flatRoiPct !== null
                                ? `${row.flatRoiPct >= 0 ? '+' : ''}${row.flatRoiPct}%`
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 5: PINNACLE / MARKET BENCHMARK & EV SIMULATION */}
          {activeSection === 'BENCHMARK' && (
            <div className="space-y-4">
              {/* Reconciliation Card */}
              <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-2">
                <h3 className="font-sport text-base font-extrabold text-[#111214]">
                  Backtesting Benchmark Reconciliation
                </h3>
                <p className="text-xs text-[#4B5563] leading-relaxed">
                  {overview.bookmakerBenchmark.discrepancyReconciliation.explanation}
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px] font-mono tabular-nums">
                  <div className="bg-[#F6F7F9] rounded-xl p-2.5">
                    <div className="text-[#7A7F87]">Top-5 26/27 Full (N)</div>
                    <div className="font-bold text-[#111214]">
                      {overview.bookmakerBenchmark.discrepancyReconciliation.top5CurrentSeasonN} ·{' '}
                      {overview.bookmakerBenchmark.discrepancyReconciliation.top5CurrentSeasonAccPct}%
                    </div>
                  </div>
                  <div className="bg-[#F6F7F9] rounded-xl p-2.5">
                    <div className="text-[#7A7F87]">Trailing 30% Split</div>
                    <div className="font-bold text-[#111214]">
                      N={overview.bookmakerBenchmark.discrepancyReconciliation.trailing30PctSliceN} ·{' '}
                      {overview.bookmakerBenchmark.discrepancyReconciliation.trailing30PctSliceAccPct}%
                    </div>
                  </div>
                  <div className="bg-[#F6F7F9] rounded-xl p-2.5">
                    <div className="text-[#7A7F87]">Pinnacle 24/25–25/26</div>
                    <div className="font-bold text-[#111214]">
                      N={overview.bookmakerBenchmark.discrepancyReconciliation.pinnacle2425_2526CommonN}
                    </div>
                  </div>
                  <div className="bg-[#F6F7F9] rounded-xl p-2.5">
                    <div className="text-[#7A7F87]">Pinnacle 26/27 Rows</div>
                    <div className="font-bold text-[#111214]">
                      {overview.bookmakerBenchmark.discrepancyReconciliation.pinnacle2627AvailableCount}
                    </div>
                  </div>
                </div>
              </div>

              {/* Bookmaker Paired Comparison */}
              <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3">
                <h3 className="font-sport text-base font-extrabold text-[#111214]">
                  De-Vigged Bookmaker Odds vs Model (Common-Match Paired Evaluation)
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#ECEEF2] text-[10px] font-mono uppercase text-[#9CA3AF]">
                        <th className="py-2 text-left">Bookmaker</th>
                        <th className="py-2 text-right">Common N</th>
                        <th className="py-2 text-right">Vig %</th>
                        <th className="py-2 text-right">Model vs Book Acc</th>
                        <th className="py-2 text-right">Model Brier / Book</th>
                        <th className="py-2 text-right">Brier Δ</th>
                        <th className="py-2 text-right">LogLoss Δ</th>
                        <th className="py-2 text-right">RPS Δ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F4F5F7] font-mono tabular-nums">
                      {overview.bookmakerBenchmark.comparisons.map(c => (
                        <tr key={c.bookmaker}>
                          <td className="py-2 font-sans font-bold text-[#111214]">{c.bookmaker}</td>
                          <td className="py-2 text-right">{c.commonMatchesCount}</td>
                          <td className="py-2 text-right">{c.avgOverroundPct}%</td>
                          <td className="py-2 text-right">
                            {c.modelAccuracyPct}% vs {c.bookAccuracyPct}%
                          </td>
                          <td className="py-2 text-right">
                            {c.modelBrier.toFixed(5)} / {c.bookBrier.toFixed(5)}
                          </td>
                          <td
                            className={`py-2 text-right font-bold ${
                              c.brierDelta <= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                            }`}
                          >
                            {c.brierDelta >= 0 ? '+' : ''}
                            {c.brierDelta.toFixed(5)}
                          </td>
                          <td
                            className={`py-2 text-right font-bold ${
                              c.logLossDelta <= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                            }`}
                          >
                            {c.logLossDelta >= 0 ? '+' : ''}
                            {c.logLossDelta.toFixed(5)}
                          </td>
                          <td
                            className={`py-2 text-right font-bold ${
                              c.rpsDelta <= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                            }`}
                          >
                            {c.rpsDelta >= 0 ? '+' : ''}
                            {c.rpsDelta.toFixed(5)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* EV Threshold Backtest & CLV */}
              <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3">
                <h3 className="font-sport text-base font-extrabold text-[#111214]">
                  Real Bookmaker Odds EV Threshold Simulation (Flat 1u & 0.25x Kelly + CLV)
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#ECEEF2] text-[10px] font-mono uppercase text-[#9CA3AF]">
                        <th className="py-2 text-left">Min Edge</th>
                        <th className="py-2 text-right">Bets</th>
                        <th className="py-2 text-right">Win %</th>
                        <th className="py-2 text-right">Avg Odds</th>
                        <th className="py-2 text-right">Flat Profit</th>
                        <th className="py-2 text-right">Flat ROI</th>
                        <th className="py-2 text-right">0.25x Kelly ROI</th>
                        <th className="py-2 text-right">Avg CLV</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F4F5F7] font-mono tabular-nums">
                      {overview.bookmakerBenchmark.evSimulations.map(sim => (
                        <tr key={sim.thresholdPct}>
                          <td className="py-2 font-bold text-[#111214]">
                            ≥ {sim.thresholdPct}%
                            <span className="block text-[10px] font-sans font-normal text-[#9CA3AF]">
                              {sim.bookmakerUsed}
                            </span>
                          </td>
                          <td className="py-2 text-right">{sim.betsCount}</td>
                          <td className="py-2 text-right">{sim.winRatePct}%</td>
                          <td className="py-2 text-right">{sim.avgOdds.toFixed(2)}</td>
                          <td
                            className={`py-2 text-right font-bold ${
                              sim.flatProfitUnits >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                            }`}
                          >
                            {sim.flatProfitUnits >= 0 ? '+' : ''}
                            {sim.flatProfitUnits}u
                          </td>
                          <td
                            className={`py-2 text-right font-bold ${
                              sim.flatRoiPct >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                            }`}
                          >
                            {sim.flatRoiPct >= 0 ? '+' : ''}
                            {sim.flatRoiPct}%
                          </td>
                          <td
                            className={`py-2 text-right font-bold ${
                              sim.kellyQuarterRoiPct >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                            }`}
                          >
                            {sim.kellyQuarterRoiPct >= 0 ? '+' : ''}
                            {sim.kellyQuarterRoiPct}%
                          </td>
                          <td className="py-2 text-right">
                            {sim.avgClvPct !== null
                              ? `${sim.avgClvPct >= 0 ? '+' : ''}${sim.avgClvPct}% (${sim.clvSampleSize})`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 6: CONTROLLED VERSION COMPARISON */}
          {activeSection === 'COMPARE' && (
            <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-sport text-base font-extrabold text-[#111214]">
                    Controlled Paired Model Version Comparison
                  </h3>
                  <p className="text-[11px] text-[#7A7F87]">
                    Evaluates Part 1 Active vs Pre-Part 1 Legacy, Independent Poisson (rho=0), and
                    Walk-Forward Temp-Scaled candidate on identical fixture intersections & cutoffs.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRunComparison(Boolean(compareData))}
                  disabled={loadingCompare}
                  className="flat-press inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] text-xs font-bold cursor-pointer transition-colors disabled:opacity-60"
                >
                  <GitCompare className={`w-3.5 h-3.5 ${loadingCompare ? 'animate-spin' : ''}`} />
                  {loadingCompare
                    ? 'Running Walk-Forward Comparison...'
                    : compareData
                    ? 'Re-run Comparison'
                    : 'Run Controlled Comparison'}
                </button>
              </div>

              {compareError && (
                <div className="text-xs font-semibold text-[#EF4444] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2">
                  {compareError}
                </div>
              )}

              {compareData && (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#ECEEF2] text-[10px] font-mono uppercase text-[#9CA3AF]">
                        <th className="py-2 text-left">Model Version</th>
                        <th className="py-2 text-right">Common N</th>
                        <th className="py-2 text-right">1X2 Acc</th>
                        <th className="py-2 text-right">Brier</th>
                        <th className="py-2 text-right">LogLoss</th>
                        <th className="py-2 text-right">RPS</th>
                        <th className="py-2 text-right">ECE</th>
                        <th className="py-2 text-right">Δ Brier vs Active (95% CI)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F4F5F7] font-mono tabular-nums">
                      {compareData.comparisons.map(v => (
                        <tr key={v.versionId}>
                          <td className="py-2.5 font-sans">
                            <div className="font-bold text-[#111214]">{v.label}</div>
                            <div className="text-[10px] text-[#7A7F87] max-w-xs">
                              {v.description}
                            </div>
                          </td>
                          <td className="py-2.5 text-right">{v.commonMatchesCount}</td>
                          <td className="py-2.5 text-right font-bold">{v.accuracy1X2Pct}%</td>
                          <td className="py-2.5 text-right">{v.brier1X2.toFixed(5)}</td>
                          <td className="py-2.5 text-right">{v.logLoss1X2.toFixed(5)}</td>
                          <td className="py-2.5 text-right">{v.rps.toFixed(5)}</td>
                          <td className="py-2.5 text-right">{v.ecePct}%</td>
                          <td className="py-2.5 text-right">
                            {v.versionId === 'part1_active' ? (
                              <span className="text-[#7A7F87]">Baseline (0.00000)</span>
                            ) : (
                              <div>
                                <span
                                  className={`font-bold ${
                                    v.deltaBrierVsActive > 0
                                      ? 'text-[#EF4444]'
                                      : v.deltaBrierVsActive < 0
                                      ? 'text-[#22C55E]'
                                      : 'text-[#111214]'
                                  }`}
                                >
                                  {v.deltaBrierVsActive >= 0 ? '+' : ''}
                                  {v.deltaBrierVsActive.toFixed(5)}
                                </span>
                                <span className="block text-[10px] text-[#9CA3AF]">
                                  [{v.brierPairedDiffCi95[0].toFixed(5)} to{' '}
                                  {v.brierPairedDiffCi95[1].toFixed(5)}]
                                </span>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Explicit Limitations Footer */}
          <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-2">
            <h3 className="font-sport text-sm font-extrabold text-[#111214]">
              Data Coverage & Evaluation Safeguards
            </h3>
            <ul className="space-y-1 text-xs text-[#6B7280] list-disc pl-4">
              {overview.knownLimitations.map((lim, i) => (
                <li key={i}>{lim}</li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
};

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Globe,
  Calendar,
  RotateCcw,
  Activity,
  RefreshCw,
} from 'lucide-react';
import type {
  LeagueConfigEntry,
  Match,
  SoccerDataSyncResult,
  Team,
} from '../types/predictor';
import { formatLeagueDisplayName } from '../utils/teamMedia';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';
import { DataHubSkeleton } from './SkeletonLoaders';

interface SoccerDataHubProps {
  matches: Match[];
  lastSync: SoccerDataSyncResult | null;
  onSyncComplete: (result: SoccerDataSyncResult) => void;
  onResetArchive: (matches: Match[], teams: Team[]) => void;
  onOpenMatch?: (match: Match) => void;
}

export const SoccerDataHub: React.FC<SoccerDataHubProps> = ({
  matches,
  lastSync,
  onSyncComplete,
  onResetArchive,
  onOpenMatch,
}) => {
  const [leaguesConfig, setLeaguesConfig] = useState<LeagueConfigEntry[]>([]);
  const [selectedLeagues, setSelectedLeagues] = useState<string[]>([
    'ENG-Premier League',
    'ESP-La Liga',
    'ITA-Serie A',
    'GER-Bundesliga',
    'FRA-Ligue 1',
  ]);
  const [season, setSeason] = useState<string>('2627');
  const [noCache, setNoCache] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isCalibrating, setIsCalibrating] = useState<boolean>(false);
  const [nightlyCal, setNightlyCal] = useState<{
    calibratedAt: string;
    engineSource: string;
    rho: number;
    splitDate: string;
    brierScore: number;
    logLoss: number;
    accuracy1X2Pct: number;
    trainMatchesCount: number;
    validationMatchesCount: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadConfig = async () => {
    try {
      const res = await fetch('/api/soccerdata/config');
      if (!res.ok) return;
      const data = await res.json();
      setLeaguesConfig(data.leagues || []);
    } catch {
      // Ignore if offline
    }
  };

  const hasAutoSyncedHub = useRef(false);

  useEffect(() => {
    loadConfig();
    if (!hasAutoSyncedHub.current) {
      hasAutoSyncedHub.current = true;
      void handleSync();
    }
  }, []);

  const toggleLeague = (key: string) => {
    setSelectedLeagues(prev =>
      prev.includes(key) ? prev.filter(item => item !== key) : [...prev, key]
    );
  };

  const handleSync = async () => {
    if (selectedLeagues.length === 0) {
      setErrorMsg('Select at least one league to synchronize.');
      return;
    }
    setIsSyncing(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/soccerdata/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leagues: selectedLeagues,
          season,
          noCache,
          mergeWithArchive: true,
        }),
      });
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }
      if (!res.ok || !data) {
        throw new Error(data?.error || `Sync failed (${res.status})`);
      }
      onSyncComplete(data);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Sync error');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRunNightlyCalibration = async () => {
    setIsCalibrating(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/calibrate/nightly', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trainSplitPct: 70 }),
      });
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }
      if (!res.ok || !data) {
        throw new Error(data?.error || `Calibration failed (${res.status})`);
      }
      setNightlyCal(data);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Nightly calibration error');
    } finally {
      setIsCalibrating(false);
    }
  };

  const handleReset = async () => {
    try {
      const res = await fetch('/api/soccerdata/reset', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        onResetArchive(data.matches, data.teams);
      }
    } catch {
      // Ignore
    }
  };

  const upcomingMatches = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').slice(0, 9),
    [matches]
  );

  return (
    <div className="space-y-6 animate-flat-reveal">
      <div className="bg-[#181714] border border-[#2B2822] rounded-[28px] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-[#2B2822] pb-4">
          <div className="max-w-xl">
            <p className="text-xs text-[#918C82] leading-relaxed">
              Pulls historical stats, xG, and bookmaker odds from open-matchday / Football-Data.co.uk and schedules from ESPN with standardized team mapping.
            </p>
          </div>

          <div className="flex flex-wrap xl:flex-nowrap items-center gap-2 shrink-0">
            <select
              value={season}
              onChange={e => setSeason(e.target.value)}
              className="px-3.5 py-2 bg-[#12110E] border border-[#2B2822] rounded-full text-xs text-white font-medium focus:outline-none focus:border-[#F7B02E]"
            >
              <option value="2627">Season 2026–27</option>
              <option value="2526">Season 2025–26</option>
              <option value="2425">Season 2024–25</option>
            </select>

            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={isSyncing}
              className="flat-press flex items-center gap-1.5 px-4 py-2 text-xs font-black bg-[#F7B02E] hover:bg-[#FFC857] text-[#0D0C0A] rounded-full cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Syncing...' : 'Sync Live Data'}</span>
            </button>

            <button
              type="button"
              onClick={handleRunNightlyCalibration}
              disabled={isCalibrating}
              className="flat-press flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#12110E] hover:border-[#F7B02E] text-[#F7B02E] border border-[#F7B02E]/40 rounded-full cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <Activity className={`w-3.5 h-3.5 ${isCalibrating ? 'animate-pulse' : ''}`} />
              <span>{isCalibrating ? 'Calibrating...' : 'Calibration'}</span>
            </button>

            <button
              onClick={handleReset}
              className="flat-press flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#12110E] hover:bg-white hover:text-[#0D0C0A] text-white border border-[#2B2822] rounded-full cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Archive</span>
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-[#918C82] uppercase tracking-wider">
              Monitored Competitions
            </span>
            <span className="font-mono text-[#F7B02E] tabular-nums">
              {selectedLeagues.length} selected
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
            {leaguesConfig.map(l => {
              const active = selectedLeagues.includes(l.key);
              const prefixMatch = l.key.match(/^([A-Z]{3})-/);
              const countryCode = prefixMatch ? prefixMatch[1] : null;
              return (
                <button
                  key={l.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleLeague(l.key)}
                  className={`flat-press px-3.5 py-2.5 text-xs font-semibold rounded-2xl border cursor-pointer flex items-center justify-between gap-2 text-left transition-all ${
                    active
                      ? 'bg-[#241D12] text-white border-[#F7B02E]/75 font-bold shadow-[inset_0_1px_0_rgba(247,176,46,0.16)]'
                      : 'bg-[#12110E] text-[#918C82] border-[#2B2822] hover:text-white hover:border-white/20'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <LeagueEmblem league={l.key} size="sm" />
                    <span className="truncate">{formatLeagueDisplayName(l.key)}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {countryCode && (
                      <span className="text-[10px] font-mono text-[#757067]">{countryCode}</span>
                    )}
                    {active && <CheckCircle2 className="w-3.5 h-3.5 text-[#F7B02E]" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 bg-rose-950/50 border border-rose-500/40 rounded-2xl text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {(isSyncing || isCalibrating) && <DataHubSkeleton />}

        {nightlyCal && !isCalibrating && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-3 border-t border-[#2B2822] text-xs font-mono tabular-nums">
            <div className="bg-[#12110E] p-3.5 rounded-2xl border border-[#F7B02E]/40">
              <span className="text-[11px] text-[#918C82] font-sans block">Calibration Engine</span>
              <span className="text-xs font-bold text-[#F7B02E]">
                {nightlyCal.engineSource === 'python-fastapi' ? 'Python FastAPI' : 'TS Parity'} (ρ={nightlyCal.rho})
              </span>
            </div>
            <div className="bg-[#12110E] p-3.5 rounded-2xl border border-[#2B2822]">
              <span className="text-[11px] text-[#918C82] font-sans block">Brier Score</span>
              <span className="font-sport text-xl font-extrabold text-[#F7B02E]">
                {nightlyCal.brierScore.toFixed(4)}
              </span>
            </div>
            <div className="bg-[#12110E] p-3.5 rounded-2xl border border-[#2B2822]">
              <span className="text-[11px] text-[#918C82] font-sans block">Log Loss</span>
              <span className="font-sport text-xl font-extrabold text-white">
                {nightlyCal.logLoss.toFixed(4)}
              </span>
            </div>
            <div className="bg-[#12110E] p-3.5 rounded-2xl border border-[#2B2822]">
              <span className="text-[11px] text-[#918C82] font-sans block">Val 1X2 Acc</span>
              <span className="font-sport text-xl font-extrabold text-white">
                {nightlyCal.accuracy1X2Pct}%
              </span>
            </div>
            <div className="bg-[#12110E] p-3.5 rounded-2xl border border-[#2B2822]">
              <span className="text-[11px] text-[#918C82] font-sans block">Cutoff Split</span>
              <span className="text-xs font-bold text-white block mt-0.5">
                {nightlyCal.splitDate} ({nightlyCal.trainMatchesCount}→{nightlyCal.validationMatchesCount})
              </span>
            </div>
          </div>
        )}

        {lastSync && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-3 border-t border-[#2B2822]">
            <div className="bg-[#12110E] border border-[#F7B02E]/45 p-3.5 rounded-2xl">
              <span className="text-[11px] font-medium text-[#918C82]">Sync Status</span>
              <div className="text-xs font-bold text-[#F7B02E] mt-1 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Active ({lastSync.season})</span>
              </div>
            </div>
            <div className="bg-[#12110E] p-3.5 rounded-2xl border border-[#2B2822]">
              <span className="text-[11px] text-[#918C82]">Upcoming ESPN</span>
              <div className="font-sport text-2xl font-extrabold text-[#F7B02E] tabular-nums">
                {lastSync.upcomingFixturesCount}
              </div>
            </div>
            <div className="bg-[#12110E] p-3.5 rounded-2xl border border-[#2B2822]">
              <span className="text-[11px] text-[#918C82]">MatchHistory</span>
              <div className="font-sport text-2xl font-extrabold text-white tabular-nums">
                {lastSync.finishedMatchesCount}
              </div>
            </div>
            <div className="bg-[#12110E] p-3.5 rounded-2xl border border-[#2B2822]">
              <span className="text-[11px] text-[#918C82]">Teams Updated</span>
              <div className="font-sport text-2xl font-extrabold text-white tabular-nums">
                {lastSync.teamsUpdatedCount}
              </div>
            </div>
            <div className="bg-[#12110E] p-3.5 rounded-2xl border border-[#2B2822]">
              <span className="text-[11px] text-[#918C82]">Cache Hits / Misses</span>
              <div className="font-mono text-sm font-bold text-[#F7B02E] mt-1 tabular-nums">
                {lastSync.cacheHits} / {lastSync.cacheMisses}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Upcoming Live Fixtures */}
      <div className="bg-[#181714] border border-[#2B2822] rounded-[28px] p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-[#2B2822] pb-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#F7B02E]" />
            <span className="font-sport text-lg font-bold text-white tracking-tight">
              Upcoming Fixtures
            </span>
          </div>
          <span className="text-xs font-mono text-[#918C82] tabular-nums">
            {upcomingMatches.length > 0
              ? `${upcomingMatches.length} previewed`
              : 'Sync to load upcoming fixtures'}
          </span>
        </div>

        {upcomingMatches.length === 0 ? (
          <div className="p-6 bg-[#12110E] border border-[#2B2822] rounded-2xl text-center text-xs text-[#918C82]">
            Click <strong className="text-[#F7B02E]">Sync Live Data</strong> above to fetch upcoming fixtures and live bookmaker odds.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {upcomingMatches.map(m => (
              <div
                key={m.id}
                role={onOpenMatch ? 'button' : undefined}
                tabIndex={onOpenMatch ? 0 : undefined}
                onClick={() => onOpenMatch?.(m)}
                onKeyDown={e => {
                  if (onOpenMatch && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    onOpenMatch(m);
                  }
                }}
                className={`flat-hover-lift bg-[#12110E] border border-[#2B2822] rounded-2xl p-4 space-y-2.5 ${
                  onOpenMatch ? 'cursor-pointer hover:border-[#F7B02E]/50 transition-colors' : ''
                }`}
              >
                <div className="flex items-center justify-between text-xs text-[#918C82]">
                  <div className="flex items-center gap-1.5" title={m.league}>
                    <LeagueEmblem league={m.league} size="lg" />
                  </div>
                  <span className="font-mono tabular-nums">{m.date}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ClubCrest name={m.homeTeam} size="lg" variant="home" />
                    <span className="font-sport text-sm font-bold text-white truncate">
                      {m.homeTeam}
                    </span>
                  </div>
                  <span className="font-sport text-xs text-[#F7B02E] font-bold">VS</span>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-sport text-sm font-bold text-white truncate text-right">
                      {m.awayTeam}
                    </span>
                    <ClubCrest name={m.awayTeam} size="lg" variant="away" />
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs text-[#918C82] pt-2 border-t border-[#2B2822] font-mono tabular-nums">
                  <span>
                    Top 1X2{' '}
                    <strong className="text-[#F7B02E]">
                      {Math.round(
                        Math.max(
                          m.probabilities.homeWin,
                          m.probabilities.draw,
                          m.probabilities.awayWin
                        )
                      )}
                      %
                    </strong>
                  </span>
                  <span>
                    λ {m.homeGoalsPred} - {m.awayGoalsPred}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* League Registry */}
      <div className="bg-[#181714] border border-[#2B2822] rounded-[28px] p-5 sm:p-6 space-y-3">
        <div className="flex items-center justify-between border-b border-[#2B2822] pb-3">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#F7B02E]" />
            <span className="font-sport text-lg font-bold text-white tracking-tight">
              League Registry
            </span>
          </div>
          <span className="text-xs font-mono text-[#918C82] tabular-nums">
            {leaguesConfig.length} leagues
          </span>
        </div>

        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#12110E] text-[#918C82] sticky top-0">
              <tr>
                <th className="py-2 px-2.5">Key</th>
                <th className="py-2 px-2">MatchHistory</th>
                <th className="py-2 px-2">ESPN</th>
                <th className="py-2 px-2">Understat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2B2822] font-mono">
              {leaguesConfig.map(l => (
                <tr key={l.key} className="hover:bg-[#241D12]/60">
                  <td className="py-2 px-2.5 font-sans font-semibold text-white">{l.key}</td>
                  <td className="py-2 px-2 text-[#F7B02E]">{l.MatchHistory}</td>
                  <td className="py-2 px-2 text-[#CEC9BE]">{l.ESPN}</td>
                  <td className="py-2 px-2 text-[#918C82]">{l.Understat}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

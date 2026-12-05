import React, { useState, useEffect, useMemo } from 'react';
import {
  Database,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Globe,
  ArrowRightLeft,
  Calendar,
  Trash2,
  Plus,
  Search,
  RotateCcw,
  Activity,
} from 'lucide-react';
import type {
  LeagueConfigEntry,
  Match,
  SoccerDataCacheEntryInfo,
  SoccerDataSyncResult,
  Team,
} from '../types/predictor';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';
import { DataHubSkeleton } from './SkeletonLoaders';

interface SoccerDataHubProps {
  matches: Match[];
  lastSync: SoccerDataSyncResult | null;
  onSyncComplete: (result: SoccerDataSyncResult) => void;
  onResetArchive: (matches: Match[], teams: Team[]) => void;
}

export const SoccerDataHub: React.FC<SoccerDataHubProps> = ({
  matches,
  lastSync,
  onSyncComplete,
  onResetArchive,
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

  const [teamMappings, setTeamMappings] = useState<Record<string, string[]>>({});
  const [mappingSearch, setMappingSearch] = useState<string>('');
  const [newCanonical, setNewCanonical] = useState<string>('');
  const [newAlias, setNewAlias] = useState<string>('');
  const [cacheInfo, setCacheInfo] = useState<{
    entries: SoccerDataCacheEntryInfo[];
    hits: number;
    misses: number;
    totalBytes: number;
  }>({ entries: [], hits: 0, misses: 0, totalBytes: 0 });

  const loadConfig = async () => {
    try {
      const res = await fetch('/api/soccerdata/config');
      if (!res.ok) return;
      const data = await res.json();
      setLeaguesConfig(data.leagues || []);
      setTeamMappings(data.teamMappings || {});
      if (data.cache) setCacheInfo(data.cache);
    } catch {
      // Ignore if offline
    }
  };

  useEffect(() => {
    loadConfig();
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
      if (data.cache) setCacheInfo(data.cache);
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

  const handleClearCache = async () => {
    try {
      const res = await fetch('/api/soccerdata/cache/clear', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        if (data.cache) setCacheInfo(data.cache);
      }
    } catch {
      // Ignore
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

  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCanonical.trim() || !newAlias.trim()) return;
    try {
      const res = await fetch('/api/soccerdata/team-mappings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ canonical: newCanonical, alias: newAlias }),
      });
      if (res.ok) {
        const data = await res.json();
        setTeamMappings(data.teamMappings || {});
        setNewCanonical('');
        setNewAlias('');
      }
    } catch {
      // Ignore
    }
  };

  const upcomingMatches = useMemo(
    () => matches.filter(m => m.status === 'UPCOMING').slice(0, 9),
    [matches]
  );

  const filteredMappings = useMemo(() => {
    const q = mappingSearch.trim().toLowerCase();
    const entries = Object.entries(teamMappings);
    if (!q) return entries.slice(0, 24);
    return entries.filter(
      ([canonical, aliases]) =>
        canonical.toLowerCase().includes(q) ||
        aliases.some(a => a.toLowerCase().includes(q))
    );
  }, [teamMappings, mappingSearch]);

  return (
    <div className="space-y-6 animate-flat-reveal">
      <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#262B20] pb-4">
          <div>
            <h2 className="font-sport text-2xl font-bold text-white tracking-tight flex items-center gap-2">
              <Database className="w-5 h-5 text-[#AEFF00]" />
              Live Data Hub
            </h2>
            <p className="text-xs text-[#8E9587] mt-0.5">
              Pulls historical stats, xG, and bookmaker odds from open-matchday / Football-Data.co.uk and schedules from ESPN with standardized team mapping.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={season}
              onChange={e => setSeason(e.target.value)}
              className="px-3.5 py-2 bg-[#0E110B] border border-[#262B20] rounded-full text-xs text-white font-medium focus:outline-none focus:border-[#AEFF00]"
            >
              <option value="2627">Season 2026–27</option>
              <option value="2526">Season 2025–26</option>
              <option value="2425">Season 2024–25</option>
            </select>

            <button
              onClick={handleSync}
              disabled={isSyncing}
              className="flat-press flex items-center gap-2 px-4 py-2 text-xs font-bold bg-[#AEFF00] hover:bg-[#C2FF3D] disabled:opacity-60 text-[#0A0C08] rounded-full cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing...' : 'Sync Live Data'}
            </button>

            <button
              type="button"
              onClick={handleRunNightlyCalibration}
              disabled={isCalibrating}
              className="flat-press flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[#0E110B] hover:border-[#AEFF00] text-[#AEFF00] border border-[#AEFF00]/40 rounded-full cursor-pointer disabled:opacity-60"
            >
              <Activity className={`w-3.5 h-3.5 ${isCalibrating ? 'animate-pulse' : ''}`} />
              {isCalibrating ? 'Calibrating...' : 'Run Nightly Calibration'}
            </button>

            <button
              onClick={handleReset}
              className="flat-press flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0E110B] hover:bg-white hover:text-[#0A0C08] text-white border border-[#262B20] rounded-full cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Archive
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-white font-semibold">
              Select Leagues ({selectedLeagues.length} active)
            </span>
            <label className="flex items-center gap-2 text-[#8E9587] cursor-pointer">
              <input
                type="checkbox"
                checked={noCache}
                onChange={e => setNoCache(e.target.checked)}
                className="accent-[#AEFF00] rounded"
              />
              <span>Bypass TTL Cache</span>
            </label>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {leaguesConfig.map(l => {
              const active = selectedLeagues.includes(l.key);
              return (
                <button
                  key={l.key}
                  onClick={() => toggleLeague(l.key)}
                  className={`flat-press px-3.5 py-1.5 text-xs font-semibold rounded-full border cursor-pointer ${
                    active
                      ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                      : 'bg-[#0E110B] text-[#8E9587] border-[#262B20] hover:text-white'
                  }`}
                >
                  {l.key}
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
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-3 border-t border-[#262B20] text-xs font-mono tabular-nums">
            <div className="bg-[#0E110B] p-3.5 rounded-2xl border border-[#AEFF00]/40">
              <span className="text-[11px] text-[#8E9587] font-sans block">Calibration Engine</span>
              <span className="text-xs font-bold text-[#AEFF00]">
                {nightlyCal.engineSource === 'python-fastapi' ? 'Python FastAPI' : 'TS Parity'} (ρ={nightlyCal.rho})
              </span>
            </div>
            <div className="bg-[#0E110B] p-3.5 rounded-2xl border border-[#262B20]">
              <span className="text-[11px] text-[#8E9587] font-sans block">Brier Score</span>
              <span className="font-sport text-xl font-extrabold text-[#AEFF00]">
                {nightlyCal.brierScore.toFixed(4)}
              </span>
            </div>
            <div className="bg-[#0E110B] p-3.5 rounded-2xl border border-[#262B20]">
              <span className="text-[11px] text-[#8E9587] font-sans block">Log Loss</span>
              <span className="font-sport text-xl font-extrabold text-white">
                {nightlyCal.logLoss.toFixed(4)}
              </span>
            </div>
            <div className="bg-[#0E110B] p-3.5 rounded-2xl border border-[#262B20]">
              <span className="text-[11px] text-[#8E9587] font-sans block">Val 1X2 Acc</span>
              <span className="font-sport text-xl font-extrabold text-white">
                {nightlyCal.accuracy1X2Pct}%
              </span>
            </div>
            <div className="bg-[#0E110B] p-3.5 rounded-2xl border border-[#262B20]">
              <span className="text-[11px] text-[#8E9587] font-sans block">Cutoff Split</span>
              <span className="text-xs font-bold text-white block mt-0.5">
                {nightlyCal.splitDate} ({nightlyCal.trainMatchesCount}→{nightlyCal.validationMatchesCount})
              </span>
            </div>
          </div>
        )}

        {lastSync && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-3 border-t border-[#262B20]">
            <div className="bg-[#AEFF00] text-[#0A0C08] p-3.5 rounded-2xl">
              <span className="text-[11px] font-bold text-[#2C3612]">Sync Status</span>
              <div className="text-xs font-bold text-[#0A0C08] mt-1 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Active ({lastSync.season})
              </div>
            </div>
            <div className="bg-[#0E110B] p-3.5 rounded-2xl border border-[#262B20]">
              <span className="text-[11px] text-[#8E9587]">Upcoming ESPN</span>
              <div className="font-sport text-2xl font-extrabold text-[#AEFF00] tabular-nums">
                {lastSync.upcomingFixturesCount}
              </div>
            </div>
            <div className="bg-[#0E110B] p-3.5 rounded-2xl border border-[#262B20]">
              <span className="text-[11px] text-[#8E9587]">MatchHistory</span>
              <div className="font-sport text-2xl font-extrabold text-white tabular-nums">
                {lastSync.finishedMatchesCount}
              </div>
            </div>
            <div className="bg-[#0E110B] p-3.5 rounded-2xl border border-[#262B20]">
              <span className="text-[11px] text-[#8E9587]">Teams Updated</span>
              <div className="font-sport text-2xl font-extrabold text-white tabular-nums">
                {lastSync.teamsUpdatedCount}
              </div>
            </div>
            <div className="bg-[#0E110B] p-3.5 rounded-2xl border border-[#262B20]">
              <span className="text-[11px] text-[#8E9587]">Cache Hits / Misses</span>
              <div className="font-mono text-sm font-bold text-[#AEFF00] mt-1 tabular-nums">
                {lastSync.cacheHits} / {lastSync.cacheMisses}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Upcoming Live Fixtures */}
      <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-[#262B20] pb-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#AEFF00]" />
            <span className="font-sport text-lg font-bold text-white tracking-tight">
              Upcoming Fixtures
            </span>
          </div>
          <span className="text-xs font-mono text-[#8E9587] tabular-nums">
            {upcomingMatches.length > 0
              ? `${upcomingMatches.length} previewed`
              : 'Sync to load upcoming fixtures'}
          </span>
        </div>

        {upcomingMatches.length === 0 ? (
          <div className="p-6 bg-[#0E110B] border border-[#262B20] rounded-2xl text-center text-xs text-[#8E9587]">
            Click <strong className="text-[#AEFF00]">Sync Live Data</strong> above to fetch upcoming fixtures and live bookmaker odds.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {upcomingMatches.map(m => (
              <div
                key={m.id}
                className="flat-hover-lift bg-[#0E110B] border border-[#262B20] rounded-2xl p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between text-xs text-[#8E9587]">
                  <div className="flex items-center gap-1.5">
                    <LeagueEmblem league={m.league} size="sm" />
                    <span className="font-semibold text-[#AEFF00]">{m.league}</span>
                  </div>
                  <span className="font-mono tabular-nums">{m.date}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ClubCrest name={m.homeTeam} size="sm" variant="home" />
                    <span className="font-sport text-base font-bold text-white truncate">
                      {m.homeTeam}
                    </span>
                  </div>
                  <span className="font-sport text-xs text-[#AEFF00] font-bold">VS</span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-sport text-base font-bold text-white truncate">
                      {m.awayTeam}
                    </span>
                    <ClubCrest name={m.awayTeam} size="sm" variant="away" />
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs text-[#8E9587] pt-2 border-t border-[#262B20] font-mono tabular-nums">
                  <span>
                    Top 1X2{' '}
                    <strong className="text-[#AEFF00]">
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

      {/* Registry & Team Name Standardizer */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between border-b border-[#262B20] pb-3">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#AEFF00]" />
              <span className="font-sport text-lg font-bold text-white tracking-tight">
                League Registry
              </span>
            </div>
            <span className="text-xs font-mono text-[#8E9587] tabular-nums">
              {leaguesConfig.length} leagues
            </span>
          </div>

          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0E110B] text-[#8E9587] sticky top-0">
                <tr>
                  <th className="py-2 px-2.5">Key</th>
                  <th className="py-2 px-2">MatchHistory</th>
                  <th className="py-2 px-2">ESPN</th>
                  <th className="py-2 px-2">Understat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#262B20] font-mono">
                {leaguesConfig.map(l => (
                  <tr key={l.key} className="hover:bg-[#1C2117]/60">
                    <td className="py-2 px-2.5 font-sans font-semibold text-white">{l.key}</td>
                    <td className="py-2 px-2 text-[#AEFF00]">{l.MatchHistory}</td>
                    <td className="py-2 px-2 text-[#C8CEC0]">{l.ESPN}</td>
                    <td className="py-2 px-2 text-[#8E9587]">{l.Understat}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between border-b border-[#262B20] pb-3">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="w-4 h-4 text-[#AEFF00]" />
              <span className="font-sport text-lg font-bold text-white tracking-tight">
                Team Name Standardizer
              </span>
            </div>
            <span className="text-xs font-mono text-[#8E9587] tabular-nums">
              {Object.keys(teamMappings).length} clubs
            </span>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3.5 top-2.5 text-[#8E9587]" />
            <input
              type="text"
              value={mappingSearch}
              onChange={e => setMappingSearch(e.target.value)}
              placeholder="Search canonical or alias name..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#0E110B] border border-[#262B20] rounded-full text-white placeholder-[#6D7466] focus:outline-none focus:border-[#AEFF00]"
            />
          </div>

          <div className="max-h-48 overflow-y-auto divide-y divide-[#262B20] pr-1">
            {filteredMappings.map(([canonical, aliases]) => (
              <div
                key={canonical}
                className="flex items-center justify-between gap-2 py-2 text-xs"
              >
                <span className="font-semibold text-white">{canonical}</span>
                <span className="font-mono text-[11px] text-[#AEFF00] text-right">
                  {aliases.join(' · ')}
                </span>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddMapping} className="pt-2 border-t border-[#262B20] flex gap-2">
            <input
              type="text"
              value={newCanonical}
              onChange={e => setNewCanonical(e.target.value)}
              placeholder="Canonical name"
              className="flex-1 px-3 py-1.5 text-xs bg-[#0E110B] border border-[#262B20] rounded-full text-white placeholder-[#6D7466] focus:outline-none focus:border-[#AEFF00]"
            />
            <input
              type="text"
              value={newAlias}
              onChange={e => setNewAlias(e.target.value)}
              placeholder="Provider alias"
              className="flex-1 px-3 py-1.5 text-xs bg-[#0E110B] border border-[#262B20] rounded-full text-white placeholder-[#6D7466] focus:outline-none focus:border-[#AEFF00]"
            />
            <button
              type="submit"
              className="flat-press px-4 py-1.5 text-xs font-bold bg-[#AEFF00] text-[#0A0C08] rounded-full flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </form>
        </div>
      </div>

      {/* Cache Inspector */}
      <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-3">
        <div className="flex items-center justify-between border-b border-[#262B20] pb-3">
          <span className="font-sport text-base font-bold text-white tracking-tight">
            Provider Response Cache ({cacheInfo.entries.length} entries ·{' '}
            {(cacheInfo.totalBytes / 1024).toFixed(1)} KB)
          </span>
          <button
            onClick={handleClearCache}
            className="flat-press flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#0E110B] hover:bg-white hover:text-[#0A0C08] text-white border border-[#262B20] rounded-full cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-400" />
            Clear Cache
          </button>
        </div>

        {cacheInfo.entries.length === 0 ? (
          <p className="text-xs text-[#8E9587]">
            Cache is empty. Syncing leagues populates TTL-cached CSV and JSON snapshots.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {cacheInfo.entries.map(entry => (
              <div
                key={entry.key}
                className="bg-[#0E110B] border border-[#262B20] rounded-2xl p-3 text-xs space-y-1"
              >
                <div className="flex justify-between font-mono text-[#AEFF00] font-semibold tabular-nums">
                  <span>{entry.key}</span>
                  <span className="text-[#8E9587]">{(entry.sizeBytes / 1024).toFixed(1)} KB</span>
                </div>
                <div className="text-[#6D7466] truncate text-[11px]">{entry.source}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

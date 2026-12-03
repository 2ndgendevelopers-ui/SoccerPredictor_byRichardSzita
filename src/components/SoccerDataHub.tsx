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
} from 'lucide-react';
import type {
  LeagueConfigEntry,
  Match,
  SoccerDataCacheEntryInfo,
  SoccerDataSyncResult,
  Team,
} from '../types/predictor';
import { ClubCrest } from './SportsVisuals';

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
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to sync SoccerData');
      }
      onSyncComplete(data);
      if (data.cache) setCacheInfo(data.cache);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Sync error');
    } finally {
      setIsSyncing(false);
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
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#1A2B3A] pb-4">
          <div>
            <h2 className="font-sport text-2xl font-extrabold text-white tracking-wide flex items-center gap-2">
              <Database className="w-5 h-5 text-[#00B4F0]" />
              Live Data Hub
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Pulls historical stats, xG, and bookmaker odds from Football-Data.co.uk and schedules from ESPN with standardized team mapping.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={season}
              onChange={e => setSeason(e.target.value)}
              className="px-3 py-2 bg-[#05080B] border border-[#1A2B3A] rounded-md text-xs text-white font-medium focus:outline-none focus:border-[#00B4F0]"
            >
              <option value="2627">Season 2026–27</option>
              <option value="2526">Season 2025–26</option>
              <option value="2425">Season 2024–25</option>
            </select>

            <button
              onClick={handleSync}
              disabled={isSyncing}
              className="flat-press flex items-center gap-2 px-4 py-2 text-xs font-bold bg-[#00B4F0] hover:bg-[#38BDF8] disabled:opacity-60 text-[#05080B] rounded-md cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing...' : 'Sync Live Data'}
            </button>

            <button
              onClick={handleReset}
              className="flat-press flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#05080B] hover:bg-white hover:text-[#05080B] text-white border border-[#1A2B3A] rounded-md cursor-pointer"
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
            <label className="flex items-center gap-2 text-[#94A3B8] cursor-pointer">
              <input
                type="checkbox"
                checked={noCache}
                onChange={e => setNoCache(e.target.checked)}
                className="accent-[#00B4F0] rounded"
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
                  className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-md border cursor-pointer ${
                    active
                      ? 'bg-white text-[#05080B] border-white'
                      : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A] hover:text-white'
                  }`}
                >
                  {l.key}
                </button>
              );
            })}
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 bg-rose-950/50 border border-rose-500/40 rounded-md text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {lastSync && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-3 border-t border-[#1A2B3A]">
            <div className="bg-white text-[#05080B] p-3 rounded-md">
              <span className="text-[11px] font-semibold text-[#475569]">Sync Status</span>
              <div className="text-xs font-bold text-[#05080B] mt-1 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#00B4F0]" />
                Active ({lastSync.season})
              </div>
            </div>
            <div className="bg-[#05080B] p-3 rounded-md border border-[#1A2B3A]">
              <span className="text-[11px] text-[#94A3B8]">Upcoming ESPN</span>
              <div className="font-sport text-2xl font-extrabold text-[#00B4F0] tabular-nums">
                {lastSync.upcomingFixturesCount}
              </div>
            </div>
            <div className="bg-[#05080B] p-3 rounded-md border border-[#1A2B3A]">
              <span className="text-[11px] text-[#94A3B8]">MatchHistory</span>
              <div className="font-sport text-2xl font-extrabold text-white tabular-nums">
                {lastSync.finishedMatchesCount}
              </div>
            </div>
            <div className="bg-[#05080B] p-3 rounded-md border border-[#1A2B3A]">
              <span className="text-[11px] text-[#94A3B8]">Teams Updated</span>
              <div className="font-sport text-2xl font-extrabold text-white tabular-nums">
                {lastSync.teamsUpdatedCount}
              </div>
            </div>
            <div className="bg-[#05080B] p-3 rounded-md border border-[#1A2B3A]">
              <span className="text-[11px] text-[#94A3B8]">Cache Hits / Misses</span>
              <div className="font-mono text-sm font-bold text-[#00B4F0] mt-1 tabular-nums">
                {lastSync.cacheHits} / {lastSync.cacheMisses}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Upcoming Live Fixtures */}
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-[#1A2B3A] pb-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#00B4F0]" />
            <span className="font-sport text-lg font-extrabold text-white tracking-wide">
              Upcoming Fixtures
            </span>
          </div>
          <span className="text-xs font-mono text-[#94A3B8] tabular-nums">
            {upcomingMatches.length > 0
              ? `${upcomingMatches.length} previewed`
              : 'Sync to load upcoming fixtures'}
          </span>
        </div>

        {upcomingMatches.length === 0 ? (
          <div className="p-6 bg-[#05080B] border border-[#1A2B3A] rounded-md text-center text-xs text-[#94A3B8]">
            Click <strong className="text-[#00B4F0]">Sync Live Data</strong> above to fetch upcoming fixtures and live bookmaker odds.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {upcomingMatches.map(m => (
              <div
                key={m.id}
                className="flat-hover-lift bg-[#05080B] border border-[#1A2B3A] rounded-md p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                  <span className="font-semibold text-[#00B4F0]">{m.league}</span>
                  <span className="font-mono tabular-nums">{m.date}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ClubCrest name={m.homeTeam} size="sm" variant="home" />
                    <span className="font-sport text-base font-bold text-white truncate">
                      {m.homeTeam}
                    </span>
                  </div>
                  <span className="font-sport text-xs text-[#00B4F0] font-bold">VS</span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-sport text-base font-bold text-white truncate">
                      {m.awayTeam}
                    </span>
                    <ClubCrest name={m.awayTeam} size="sm" variant="away" />
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs text-[#94A3B8] pt-2 border-t border-[#1A2B3A] font-mono tabular-nums">
                  <span>
                    Pred <strong className="text-[#00B4F0]">{m.scorePred1}</strong>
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
        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[#1A2B3A] pb-3">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#00B4F0]" />
              <span className="font-sport text-lg font-extrabold text-white tracking-wide">
                League Registry
              </span>
            </div>
            <span className="text-xs font-mono text-[#94A3B8] tabular-nums">
              {leaguesConfig.length} leagues
            </span>
          </div>

          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#05080B] text-[#94A3B8] sticky top-0">
                <tr>
                  <th className="py-2 px-2.5">Key</th>
                  <th className="py-2 px-2">MatchHistory</th>
                  <th className="py-2 px-2">ESPN</th>
                  <th className="py-2 px-2">Understat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2B3A] font-mono">
                {leaguesConfig.map(l => (
                  <tr key={l.key} className="hover:bg-[#05080B]/60">
                    <td className="py-2 px-2.5 font-sans font-semibold text-white">{l.key}</td>
                    <td className="py-2 px-2 text-[#00B4F0]">{l.MatchHistory}</td>
                    <td className="py-2 px-2 text-[#CBD5E1]">{l.ESPN}</td>
                    <td className="py-2 px-2 text-[#94A3B8]">{l.Understat}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[#1A2B3A] pb-3">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="w-4 h-4 text-[#00B4F0]" />
              <span className="font-sport text-lg font-extrabold text-white tracking-wide">
                Team Name Standardizer
              </span>
            </div>
            <span className="text-xs font-mono text-[#94A3B8] tabular-nums">
              {Object.keys(teamMappings).length} clubs
            </span>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-[#94A3B8]" />
            <input
              type="text"
              value={mappingSearch}
              onChange={e => setMappingSearch(e.target.value)}
              placeholder="Search canonical or alias name..."
              className="w-full pl-8 pr-3 py-2 text-xs bg-[#05080B] border border-[#1A2B3A] rounded-md text-white placeholder-[#64748B] focus:outline-none focus:border-[#00B4F0]"
            />
          </div>

          <div className="max-h-48 overflow-y-auto divide-y divide-[#1A2B3A] pr-1">
            {filteredMappings.map(([canonical, aliases]) => (
              <div
                key={canonical}
                className="flex items-center justify-between gap-2 py-2 text-xs"
              >
                <span className="font-semibold text-white">{canonical}</span>
                <span className="font-mono text-[11px] text-[#00B4F0] text-right">
                  {aliases.join(' · ')}
                </span>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddMapping} className="pt-2 border-t border-[#1A2B3A] flex gap-2">
            <input
              type="text"
              value={newCanonical}
              onChange={e => setNewCanonical(e.target.value)}
              placeholder="Canonical name"
              className="flex-1 px-2.5 py-1.5 text-xs bg-[#05080B] border border-[#1A2B3A] rounded-md text-white placeholder-[#64748B] focus:outline-none focus:border-[#00B4F0]"
            />
            <input
              type="text"
              value={newAlias}
              onChange={e => setNewAlias(e.target.value)}
              placeholder="Provider alias"
              className="flex-1 px-2.5 py-1.5 text-xs bg-[#05080B] border border-[#1A2B3A] rounded-md text-white placeholder-[#64748B] focus:outline-none focus:border-[#00B4F0]"
            />
            <button
              type="submit"
              className="flat-press px-3 py-1.5 text-xs font-bold bg-[#00B4F0] text-[#05080B] rounded-md flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </form>
        </div>
      </div>

      {/* Cache Inspector */}
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between border-b border-[#1A2B3A] pb-3">
          <span className="font-sport text-base font-extrabold text-white tracking-wide">
            Provider Response Cache ({cacheInfo.entries.length} entries ·{' '}
            {(cacheInfo.totalBytes / 1024).toFixed(1)} KB)
          </span>
          <button
            onClick={handleClearCache}
            className="flat-press flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#05080B] hover:bg-white hover:text-[#05080B] text-white border border-[#1A2B3A] rounded-md cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-400" />
            Clear Cache
          </button>
        </div>

        {cacheInfo.entries.length === 0 ? (
          <p className="text-xs text-[#94A3B8]">
            Cache is empty. Syncing leagues populates TTL-cached CSV and JSON snapshots.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {cacheInfo.entries.map(entry => (
              <div
                key={entry.key}
                className="bg-[#05080B] border border-[#1A2B3A] rounded-md p-2.5 text-xs space-y-1"
              >
                <div className="flex justify-between font-mono text-[#00B4F0] font-semibold tabular-nums">
                  <span>{entry.key}</span>
                  <span className="text-[#94A3B8]">{(entry.sizeBytes / 1024).toFixed(1)} KB</span>
                </div>
                <div className="text-[#64748B] truncate text-[11px]">{entry.source}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

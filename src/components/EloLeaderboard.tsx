import React, { useState, useMemo } from 'react';
import { Search, Trophy } from 'lucide-react';
import type { Team } from '../types/predictor';
import { ClubCrest } from './SportsVisuals';

interface EloLeaderboardProps {
  teams: Team[];
  leagues: { name: string; matchesCount: number }[];
}

export const EloLeaderboard: React.FC<EloLeaderboardProps> = ({ teams, leagues }) => {
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<'elo' | 'diff' | 'wins'>('elo');

  const filteredTeams = useMemo(() => {
    return teams
      .filter(t => {
        if (selectedLeague !== 'ALL' && t.league !== selectedLeague) return false;
        if (
          searchQuery.trim() &&
          !t.name.toLowerCase().includes(searchQuery.toLowerCase().trim())
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'diff') return b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst);
        if (sortBy === 'wins') return b.wins - a.wins;
        return b.elo - a.elo;
      });
  }, [teams, selectedLeague, searchQuery, sortBy]);

  return (
    <div className="space-y-6 animate-flat-reveal">
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-sport text-2xl font-extrabold text-white tracking-wide flex items-center gap-2">
              <Trophy className="w-5 h-5 text-[#00B4F0]" />
              Dynamic ELO Power Rankings
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Continuously calibrated with a K=40 rating engine across tracked clubs and leagues.
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'elo', label: 'ELO Rating' },
                { id: 'diff', label: 'Goal Diff' },
                { id: 'wins', label: 'Total Wins' },
              ] as const
            ).map(s => (
              <button
                key={s.id}
                onClick={() => setSortBy(s.id)}
                className={`flat-press px-3 py-1.5 text-xs font-bold rounded-md border cursor-pointer ${
                  sortBy === s.id
                    ? 'bg-[#00B4F0] text-[#05080B] border-[#00B4F0]'
                    : 'bg-[#05080B] text-[#94A3B8] border-[#1A2B3A] hover:text-white'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="pt-4 border-t border-[#1A2B3A] flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-[#94A3B8]" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Filter teams by name..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#05080B] border border-[#1A2B3A] rounded-md text-white placeholder-[#64748B] focus:outline-none focus:border-[#00B4F0]"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            <button
              onClick={() => setSelectedLeague('ALL')}
              className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap border cursor-pointer ${
                selectedLeague === 'ALL'
                  ? 'bg-white text-[#05080B] border-white'
                  : 'bg-[#05080B] text-[#94A3B8] hover:text-white border-[#1A2B3A]'
              }`}
            >
              All Leagues ({teams.length})
            </button>
            {leagues.map(l => (
              <button
                key={l.name}
                onClick={() => setSelectedLeague(l.name)}
                className={`flat-press px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap border cursor-pointer ${
                  selectedLeague === l.name
                    ? 'bg-white text-[#05080B] border-white'
                    : 'bg-[#05080B] text-[#94A3B8] hover:text-white border-[#1A2B3A]'
                }`}
              >
                {l.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Leaderboard Table */}
      <div className="bg-[#0E1A24] border border-[#1A2B3A] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#05080B] text-[#94A3B8] font-semibold border-b border-[#1A2B3A]">
              <tr>
                <th className="py-3 px-4 w-12 text-center">Rank</th>
                <th className="py-3 px-4">Club</th>
                <th className="py-3 px-4">League</th>
                <th className="py-3 px-4 text-center">ELO</th>
                <th className="py-3 px-4 text-center">Played</th>
                <th className="py-3 px-4 text-center">W - D - L</th>
                <th className="py-3 px-4 text-center">GF : GA</th>
                <th className="py-3 px-4 text-center">Diff</th>
                <th className="py-3 px-4 text-center">Form</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2B3A]">
              {filteredTeams.map((t, idx) => {
                const diff = t.goalsFor - t.goalsAgainst;
                return (
                  <tr key={t.name} className="hover:bg-[#05080B]/60 transition-colors">
                    <td className="py-3 px-4 text-center font-mono font-bold text-[#94A3B8] tabular-nums">
                      {idx + 1}
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <ClubCrest
                          name={t.name}
                          size="sm"
                          variant={idx < 3 ? 'home' : 'away'}
                        />
                        <span className="font-sport text-base font-bold text-white">
                          {t.name}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-4 text-[#94A3B8]">{t.league}</td>

                    <td className="py-3 px-4 text-center font-mono font-extrabold tabular-nums">
                      <span
                        className={
                          t.elo >= 1700
                            ? 'text-[#00B4F0]'
                            : t.elo >= 1580
                            ? 'text-white'
                            : 'text-[#94A3B8]'
                        }
                      >
                        {t.elo}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-center font-mono text-[#CBD5E1] tabular-nums">
                      {t.matches}
                    </td>

                    <td className="py-3 px-4 text-center font-mono text-[#CBD5E1] tabular-nums">
                      <span className="text-emerald-400">{t.wins}</span> - {t.draws} -{' '}
                      <span className="text-rose-400">{t.losses}</span>
                    </td>

                    <td className="py-3 px-4 text-center font-mono text-[#94A3B8] tabular-nums">
                      {t.goalsFor} : {t.goalsAgainst}
                    </td>

                    <td className="py-3 px-4 text-center font-mono font-bold tabular-nums">
                      <span
                        className={
                          diff > 0
                            ? 'text-emerald-400'
                            : diff < 0
                            ? 'text-rose-400'
                            : 'text-[#94A3B8]'
                        }
                      >
                        {diff > 0 ? `+${diff}` : diff}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-center">
                      <div className="flex items-center justify-center gap-1 font-mono">
                        {t.form.length > 0 ? (
                          t.form.map((res, fIdx) => (
                            <span
                              key={fIdx}
                              className={`w-4 h-4 rounded-sm text-[10px] font-bold flex items-center justify-center text-[#05080B] ${
                                res === 'W'
                                  ? 'bg-[#00B4F0]'
                                  : res === 'D'
                                  ? 'bg-[#CBD5E1]'
                                  : 'bg-rose-400'
                              }`}
                            >
                              {res}
                            </span>
                          ))
                        ) : (
                          <span className="text-[#64748B]">-</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

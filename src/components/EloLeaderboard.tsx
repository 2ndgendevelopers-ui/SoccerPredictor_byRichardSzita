import React, { useState, useMemo, useEffect, useRef } from 'react';
import * as d3 from 'd3';
import { Search, Trophy, TrendingUp } from 'lucide-react';
import type { Team, Match, EloHistoryPoint } from '../types/predictor';
import { computeTeamEloHistory } from '../utils/predictionEngine';
import { ClubCrest } from './SportsVisuals';

interface EloLeaderboardProps {
  teams: Team[];
  leagues: { name: string; matchesCount: number }[];
  matches: Match[];
}

export const EloLeaderboard: React.FC<EloLeaderboardProps> = ({ teams, leagues, matches }) => {
  const [selectedLeague, setSelectedLeague] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<'elo' | 'diff' | 'wins'>('elo');
  const [selectedTeamName, setSelectedTeamName] = useState<string>('');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const chartWrapperRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(760);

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

  useEffect(() => {
    if (filteredTeams.length === 0) return;
    if (!selectedTeamName || !filteredTeams.some(t => t.name === selectedTeamName)) {
      setSelectedTeamName(filteredTeams[0].name);
    }
  }, [filteredTeams, selectedTeamName]);

  const activeTeam = useMemo(() => {
    return (
      filteredTeams.find(t => t.name === selectedTeamName) ||
      teams.find(t => t.name === selectedTeamName) ||
      filteredTeams[0] ||
      teams[0] ||
      null
    );
  }, [filteredTeams, teams, selectedTeamName]);

  const eloHistory = useMemo<EloHistoryPoint[]>(() => {
    if (!activeTeam) return [];
    return computeTeamEloHistory(activeTeam.name, matches, teams, 10);
  }, [activeTeam, matches, teams]);

  useEffect(() => {
    setHoveredIdx(null);
  }, [activeTeam?.name]);

  // Observe responsive container width
  useEffect(() => {
    const el = chartWrapperRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 120) setChartWidth(w);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Render D3 line + area chart
  useEffect(() => {
    const svgNode = svgRef.current;
    if (!svgNode) return;

    const svg = d3.select(svgNode);
    svg.selectAll('*').remove();

    if (eloHistory.length === 0) return;

    const height = 240;
    const margin = { top: 20, right: 24, bottom: 36, left: 52 };
    const innerWidth = Math.max(160, chartWidth - margin.left - margin.right);
    const innerHeight = height - margin.top - margin.bottom;

    svg
      .attr('viewBox', `0 0 ${chartWidth} ${height}`)
      .attr('width', chartWidth)
      .attr('height', height);

    const defs = svg.append('defs');
    const grad = defs
      .append('linearGradient')
      .attr('id', 'eloAreaGradient')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    grad.append('stop').attr('offset', '0%').attr('stop-color', '#AEFF00').attr('stop-opacity', 0.28);
    grad.append('stop').attr('offset', '100%').attr('stop-color', '#AEFF00').attr('stop-opacity', 0.0);

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const minElo = d3.min(eloHistory, d => d.elo) ?? 1450;
    const maxElo = d3.max(eloHistory, d => d.elo) ?? 1550;
    const span = Math.max(24, maxElo - minElo);
    const pad = Math.max(10, Math.round(span * 0.25));

    const xScale = d3
      .scaleLinear()
      .domain([0, Math.max(1, eloHistory.length - 1)])
      .range([0, innerWidth]);

    const yScale = d3
      .scaleLinear()
      .domain([minElo - pad, maxElo + pad])
      .nice(4)
      .range([innerHeight, 0]);

    // Horizontal grid lines
    const yTicks = yScale.ticks(4);
    g.selectAll('.grid-line')
      .data(yTicks)
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerWidth)
      .attr('y1', d => yScale(d))
      .attr('y2', d => yScale(d))
      .attr('stroke', '#262B20')
      .attr('stroke-dasharray', '3 3');

    // Y Axis
    const yAxis = d3
      .axisLeft(yScale)
      .ticks(4)
      .tickFormat(d => `${Math.round(Number(d))}`);
    const yAxisGroup = g.append('g').call(yAxis);
    yAxisGroup.select('.domain').remove();
    yAxisGroup.selectAll('.tick line').remove();
    yAxisGroup
      .selectAll('.tick text')
      .attr('fill', '#8E9587')
      .attr('font-size', '11px')
      .attr('font-family', 'JetBrains Mono, monospace');

    // X Axis
    const xAxis = d3
      .axisBottom(xScale)
      .ticks(eloHistory.length)
      .tickValues(eloHistory.map((_, idx) => idx))
      .tickFormat(d => {
        const pt = eloHistory[Number(d)];
        return pt ? pt.date.slice(5) : '';
      });
    const xAxisGroup = g
      .append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(xAxis);
    xAxisGroup.select('.domain').attr('stroke', '#262B20');
    xAxisGroup.selectAll('.tick line').attr('stroke', '#262B20');
    xAxisGroup
      .selectAll('.tick text')
      .attr('fill', '#8E9587')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace');

    // Area under curve
    const areaGen = d3
      .area<EloHistoryPoint>()
      .x((_, i) => (eloHistory.length === 1 ? innerWidth / 2 : xScale(i)))
      .y0(innerHeight)
      .y1(d => yScale(d.elo))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(eloHistory)
      .attr('fill', 'url(#eloAreaGradient)')
      .attr('d', areaGen);

    // Line path
    if (eloHistory.length > 1) {
      const lineGen = d3
        .line<EloHistoryPoint>()
        .x((_, i) => xScale(i))
        .y(d => yScale(d.elo))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(eloHistory)
        .attr('fill', 'none')
        .attr('stroke', '#AEFF00')
        .attr('stroke-width', 2.5)
        .attr('d', lineGen);
    }

    // Active crosshair line
    const crosshair = g
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerHeight)
      .attr('stroke', '#AEFF00')
      .attr('stroke-opacity', 0.4)
      .attr('stroke-dasharray', '3 3')
      .style('display', 'none');

    // Match points
    g.selectAll('.elo-dot')
      .data(eloHistory)
      .enter()
      .append('circle')
      .attr('class', 'elo-dot')
      .attr('cx', (_, i) => (eloHistory.length === 1 ? innerWidth / 2 : xScale(i)))
      .attr('cy', d => yScale(d.elo))
      .attr('r', 5)
      .attr('fill', d =>
        d.result === 'W' ? '#AEFF00' : d.result === 'D' ? '#C8CEC0' : '#FB7185'
      )
      .attr('stroke', '#0E110B')
      .attr('stroke-width', 2);

    // Interactive hover capture rect
    g.append('rect')
      .attr('width', innerWidth)
      .attr('height', innerHeight)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mousemove', event => {
        const [mx] = d3.pointer(event);
        const idx =
          eloHistory.length === 1
            ? 0
            : Math.max(0, Math.min(eloHistory.length - 1, Math.round(xScale.invert(mx))));
        const cx = eloHistory.length === 1 ? innerWidth / 2 : xScale(idx);
        crosshair.attr('x1', cx).attr('x2', cx).style('display', null);
        setHoveredIdx(idx);
      })
      .on('mouseleave', () => {
        crosshair.style('display', 'none');
        setHoveredIdx(null);
      });
  }, [eloHistory, chartWidth]);

  const activePoint =
    hoveredIdx !== null && eloHistory[hoveredIdx]
      ? eloHistory[hoveredIdx]
      : eloHistory[eloHistory.length - 1] || null;

  const netTenMatchDelta = useMemo(() => {
    if (eloHistory.length === 0) return 0;
    return eloHistory.reduce((acc, p) => acc + p.delta, 0);
  }, [eloHistory]);

  return (
    <div className="space-y-6 animate-flat-reveal">
      <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-sport text-2xl font-bold text-white tracking-tight flex items-center gap-2">
              <Trophy className="w-5 h-5 text-[#AEFF00]" />
              Dynamic ELO Power Rankings
            </h2>
            <p className="text-xs text-[#8E9587] mt-0.5">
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
                className={`flat-press px-3.5 py-1.5 text-xs font-bold rounded-full border cursor-pointer ${
                  sortBy === s.id
                    ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00]'
                    : 'bg-[#0E110B] text-[#8E9587] border-[#262B20] hover:text-white'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="pt-4 border-t border-[#262B20] flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-[#8E9587]" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Filter teams by name..."
              className="w-full pl-10 pr-3 py-2 text-xs bg-[#0E110B] border border-[#262B20] rounded-full text-white placeholder-[#6D7466] focus:outline-none focus:border-[#AEFF00]"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            <button
              onClick={() => setSelectedLeague('ALL')}
              className={`flat-press px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap border cursor-pointer ${
                selectedLeague === 'ALL'
                  ? 'bg-white text-[#0A0C08] border-white font-bold'
                  : 'bg-[#0E110B] text-[#8E9587] hover:text-white border-[#262B20]'
              }`}
            >
              All Leagues ({teams.length})
            </button>
            {leagues.map(l => (
              <button
                key={l.name}
                onClick={() => setSelectedLeague(l.name)}
                className={`flat-press px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap border cursor-pointer ${
                  selectedLeague === l.name
                    ? 'bg-white text-[#0A0C08] border-white font-bold'
                    : 'bg-[#0E110B] text-[#8E9587] hover:text-white border-[#262B20]'
                }`}
              >
                {l.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* D3 ELO Progression Chart (Last 10 Matches) */}
      {activeTeam && (
        <div className="bg-[#151812] border border-[#262B20] rounded-[28px] p-5 sm:p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <ClubCrest name={activeTeam.name} size="md" variant="home" />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-sport text-lg sm:text-xl font-bold text-white truncate">
                    {activeTeam.name} — Last {Math.max(1, eloHistory.length)} Matches ELO
                  </h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-mono font-bold tabular-nums ${
                      netTenMatchDelta >= 0
                        ? 'bg-[#AEFF00]/15 text-[#AEFF00]'
                        : 'bg-rose-500/15 text-rose-400'
                    }`}
                  >
                    {netTenMatchDelta >= 0 ? `+${netTenMatchDelta}` : netTenMatchDelta} net
                  </span>
                </div>
                <p className="text-xs text-[#8E9587] flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-[#AEFF00]" />
                  Click any club row below or select a club to inspect its 10-match ELO trajectory.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <select
                value={activeTeam.name}
                onChange={e => setSelectedTeamName(e.target.value)}
                aria-label="Select team for ELO progression chart"
                className="px-3.5 py-2 text-xs bg-[#0E110B] border border-[#262B20] rounded-full text-white focus:outline-none focus:border-[#AEFF00] cursor-pointer"
              >
                {(filteredTeams.length > 0 ? filteredTeams : teams).map(t => (
                  <option key={t.name} value={t.name}>
                    {t.name} ({t.elo})
                  </option>
                ))}
              </select>

              <div className="px-3.5 py-1.5 rounded-2xl bg-[#0E110B] border border-[#262B20] text-right font-mono tabular-nums">
                <div className="text-[10px] text-[#8E9587]">Current ELO</div>
                <div className="text-sm font-extrabold text-[#AEFF00]">{activeTeam.elo}</div>
              </div>
            </div>
          </div>

          {eloHistory.length === 0 ? (
            <div className="rounded-2xl bg-[#0E110B] border border-[#262B20] p-8 text-center text-xs text-[#8E9587]">
              No settled matches found yet for {activeTeam.name} to plot ELO progression.
            </div>
          ) : (
            <div className="space-y-3">
              {/* Active Point Readout Bar */}
              {activePoint && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-[#0E110B] border border-[#262B20] text-xs font-mono tabular-nums">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-5 h-5 rounded-full text-[10px] font-extrabold flex items-center justify-center text-[#0A0C08] shrink-0 ${
                        activePoint.result === 'W'
                          ? 'bg-[#AEFF00]'
                          : activePoint.result === 'D'
                          ? 'bg-[#C8CEC0]'
                          : 'bg-rose-400'
                      }`}
                    >
                      {activePoint.result}
                    </span>
                    <span className="text-[#8E9587]">{activePoint.date}</span>
                    <span className="text-white font-semibold truncate">
                      {activePoint.isHome ? 'vs' : '@'} {activePoint.opponent}
                    </span>
                    <span className="text-[#C8CEC0]">
                      ({activePoint.teamGoals}–{activePoint.opponentGoals})
                    </span>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-white font-bold">ELO {activePoint.elo}</span>
                    <span
                      className={
                        activePoint.delta >= 0
                          ? 'text-[#AEFF00] font-bold'
                          : 'text-rose-400 font-bold'
                      }
                    >
                      {activePoint.delta >= 0 ? `+${activePoint.delta}` : activePoint.delta}
                    </span>
                  </div>
                </div>
              )}

              {/* Responsive D3 SVG Container */}
              <div
                ref={chartWrapperRef}
                className="w-full rounded-2xl bg-[#0E110B] border border-[#262B20] px-2 py-3 overflow-hidden"
              >
                <svg ref={svgRef} className="w-full h-[240px] block" />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Leaderboard Table */}
      <div className="bg-[#151812] border border-[#262B20] rounded-[28px] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0E110B] text-[#8E9587] font-semibold border-b border-[#262B20]">
              <tr>
                <th className="py-3.5 px-4 w-12 text-center">Rank</th>
                <th className="py-3.5 px-4">Club</th>
                <th className="py-3.5 px-4">League</th>
                <th className="py-3.5 px-4 text-center">ELO</th>
                <th className="py-3.5 px-4 text-center">Played</th>
                <th className="py-3.5 px-4 text-center">W - D - L</th>
                <th className="py-3.5 px-4 text-center">GF : GA</th>
                <th className="py-3.5 px-4 text-center">Diff</th>
                <th className="py-3.5 px-4 text-center">Form</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#262B20]">
              {filteredTeams.map((t, idx) => {
                const diff = t.goalsFor - t.goalsAgainst;
                const isSelected = activeTeam?.name === t.name;
                return (
                  <tr
                    key={t.name}
                    onClick={() => setSelectedTeamName(t.name)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#AEFF00]/10'
                        : 'hover:bg-[#1C2117]/60'
                    }`}
                  >
                    <td className="py-3 px-4 text-center font-mono font-bold text-[#8E9587] tabular-nums">
                      {idx + 1}
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <ClubCrest
                          name={t.name}
                          size="sm"
                          variant={idx < 3 ? 'home' : 'away'}
                        />
                        <span
                          className={`font-sport text-base font-bold ${
                            isSelected ? 'text-[#AEFF00]' : 'text-white'
                          }`}
                        >
                          {t.name}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-4 text-[#8E9587]">{t.league}</td>

                    <td className="py-3 px-4 text-center font-mono font-extrabold tabular-nums">
                      <span
                        className={
                          t.elo >= 1700
                            ? 'text-[#AEFF00]'
                            : t.elo >= 1580
                            ? 'text-white'
                            : 'text-[#8E9587]'
                        }
                      >
                        {t.elo}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-center font-mono text-[#C8CEC0] tabular-nums">
                      {t.matches}
                    </td>

                    <td className="py-3 px-4 text-center font-mono text-[#C8CEC0] tabular-nums">
                      <span className="text-[#AEFF00]">{t.wins}</span> - {t.draws} -{' '}
                      <span className="text-rose-400">{t.losses}</span>
                    </td>

                    <td className="py-3 px-4 text-center font-mono text-[#8E9587] tabular-nums">
                      {t.goalsFor} : {t.goalsAgainst}
                    </td>

                    <td className="py-3 px-4 text-center font-mono font-bold tabular-nums">
                      <span
                        className={
                          diff > 0
                            ? 'text-[#AEFF00]'
                            : diff < 0
                            ? 'text-rose-400'
                            : 'text-[#8E9587]'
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
                              className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center text-[#0A0C08] ${
                                res === 'W'
                                  ? 'bg-[#AEFF00]'
                                  : res === 'D'
                                  ? 'bg-[#C8CEC0]'
                                  : 'bg-rose-400'
                              }`}
                            >
                              {res}
                            </span>
                          ))
                        ) : (
                          <span className="text-[#6D7466]">-</span>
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

import React, { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Search,
  Check,
  BarChart3,
  Layers,
  Star,
  ArrowLeft,
  TrendingUp,
  History,
} from 'lucide-react';
import type {
  Match,
  MarketCategory,
  PreviousMeeting,
  SlipLeg,
  StarredPickInput,
  Team,
} from '../types/predictor';
import {
  computeFullMatchMarkets,
  computeMatchMarkets,
  buildLegFromMatch,
} from '../utils/predictionEngine';
import { buildPrimaryStarInputFromMatch, getStarredPickId } from '../utils/trackerEngine';
import { formatLeagueDisplayName } from '../utils/teamMedia';
import {
  extractPreviousMeetings,
  extractRecentTeamGames,
  formatShortMatchDate,
  normalizeTeamCompareKey,
} from '../utils/h2hUtils';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';

const AnalystBreakdownPanel = lazy(() =>
  import('./AnalystBreakdownPanel').then(m => ({ default: m.AnalystBreakdownPanel }))
);

interface MatchMarketsModalProps {
  match: Match | null;
  allMatches?: Match[];
  teams?: Team[];
  slipLegs: SlipLeg[];
  onToggleLeg: (leg: SlipLeg) => void;
  onClose: () => void;
  starredPickIds?: Set<string>;
  onToggleStarPick?: (input: StarredPickInput) => void;
}

type ModalTab = 'MATCH' | 'MARKETS' | 'ODDS' | 'H2H';

const CATEGORY_TABS: { id: 'ALL' | MarketCategory; label: string }[] = [
  { id: 'ALL', label: 'All (31)' },
  { id: 'MAIN', label: 'Main & DNB' },
  { id: 'GOALS', label: 'Goals & GG/NG' },
  { id: 'COMBOS', label: 'Combos' },
  { id: 'HALVES', label: 'Halves' },
  { id: 'HANDICAPS', label: 'Handicaps' },
  { id: 'SPECIALS', label: 'Specials' },
];

export const MatchMarketsModal: React.FC<MatchMarketsModalProps> = ({
  match,
  allMatches = [],
  teams = [],
  slipLegs,
  onToggleLeg,
  onClose,
  starredPickIds,
  onToggleStarPick,
}) => {
  const [modalTab, setModalTab] = useState<ModalTab>('MATCH');
  const [category, setCategory] = useState<'ALL' | MarketCategory>('ALL');
  const [marketSearch, setMarketSearch] = useState<string>('');
  const [serverH2H, setServerH2H] = useState<{
    h2h: PreviousMeeting[];
    homeRecent: PreviousMeeting[];
    awayRecent: PreviousMeeting[];
  } | null>(null);
  const [isLoadingH2H, setIsLoadingH2H] = useState<boolean>(false);

  useEffect(() => {
    if (!match) return;
    setModalTab('MATCH');
    setCategory('ALL');
    setMarketSearch('');
    setServerH2H(null);
  }, [match?.id]);

  useEffect(() => {
    if (!match) return;
    let cancelled = false;
    setIsLoadingH2H(true);
    const url = `/api/matches/h2h?home=${encodeURIComponent(match.homeTeam)}&away=${encodeURIComponent(match.awayTeam)}&league=${encodeURIComponent(match.league)}`;
    fetch(url)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!cancelled && data && typeof data === 'object') {
          setServerH2H({
            h2h: Array.isArray(data.h2h) ? data.h2h : [],
            homeRecent: Array.isArray(data.homeRecent) ? data.homeRecent : [],
            awayRecent: Array.isArray(data.awayRecent) ? data.awayRecent : [],
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsLoadingH2H(false);
      });
    return () => {
      cancelled = true;
    };
  }, [match?.id, match?.homeTeam, match?.awayTeam, match?.league]);

  useEffect(() => {
    if (!match) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [match, onClose]);

  const groups = useMemo(() => {
    if (!match) return [];
    return computeFullMatchMarkets(match);
  }, [match]);

  const quickMarkets = useMemo(() => {
    if (!match) return null;
    return computeMatchMarkets(match);
  }, [match]);

  const recentTeamMatches = useMemo(() => {
    if (!match) {
      return {
        home: [] as PreviousMeeting[],
        away: [] as PreviousMeeting[],
        h2h: [] as PreviousMeeting[],
      };
    }

    const extraH2H = [
      ...(match.previousMeetings || []),
      ...(serverH2H?.h2h || []),
    ];
    const h2h = extractPreviousMeetings(
      match.homeTeam,
      match.awayTeam,
      allMatches,
      extraH2H,
      match.id,
      match.status === 'FINISHED' ? match.date : undefined
    ).slice(0, 8);

    const home = extractRecentTeamGames(
      match.homeTeam,
      allMatches,
      serverH2H?.homeRecent || [],
      match.id,
      6
    );
    const away = extractRecentTeamGames(
      match.awayTeam,
      allMatches,
      serverH2H?.awayRecent || [],
      match.id,
      6
    );

    return { home, away, h2h };
  }, [match, allMatches, serverH2H]);

  const filteredGroups = useMemo(() => {
    const q = marketSearch.trim().toLowerCase();
    return groups
      .filter(g => category === 'ALL' || g.category === category)
      .map(g => {
        if (!q) return g;
        const titleMatch = g.title.toLowerCase().includes(q);
        if (titleMatch) return g;
        const matchingSelections = g.selections.filter(
          s =>
            s.label.toLowerCase().includes(q) ||
            s.shortLabel.toLowerCase().includes(q)
        );
        return { ...g, selections: matchingSelections };
      })
      .filter(g => g.selections.length > 0);
  }, [groups, category, marketSearch]);

  if (!match || !quickMarkets) return null;

  const activeLeg = slipLegs.find(l => l.matchId === match.id);
  const safeHomeXg = Number.isFinite(match.homeGoalsPred) ? match.homeGoalsPred : 0;
  const safeAwayXg = Number.isFinite(match.awayGoalsPred) ? match.awayGoalsPred : 0;

  let matchStarredCount = 0;
  if (starredPickIds && starredPickIds.size > 0) {
    const prefix = `${match.id}__`;
    starredPickIds.forEach(id => {
      if (id.startsWith(prefix)) matchStarredCount += 1;
    });
  }

  const primaryStarInput = buildPrimaryStarInputFromMatch(match);
  const primaryStarId = getStarredPickId(match.id, primaryStarInput.market);
  const isPrimaryStarred = Boolean(starredPickIds?.has(primaryStarId));

  const strongest1X2Id =
    quickMarkets.homeWin >= quickMarkets.draw && quickMarkets.homeWin >= quickMarkets.awayWin
      ? 'HOME_WIN'
      : quickMarkets.awayWin >= quickMarkets.draw
      ? 'AWAY_WIN'
      : 'DRAW';

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#111214]/55 backdrop-blur-sm sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${match.homeTeam} vs ${match.awayTeam} Details`}
    >
      <div
        className="w-full max-w-4xl max-h-[94vh] sm:max-h-[90vh] bg-[#E8ECF1] border border-[#DCE1EA] rounded-t-[28px] sm:rounded-[28px] shadow-[0_24px_60px_rgba(17,18,20,0.24)] flex flex-col overflow-hidden text-[#111214]"
        onClick={e => e.stopPropagation()}
      >
        {/* Clean White Top Header (Exact Screen 2 Match Details Layout) */}
        <div className="p-4 sm:p-6 bg-white border-b border-[#ECEEF2] space-y-4 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 text-sm font-bold text-[#111214] hover:opacity-75 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <LeagueEmblem league={match.league} size="sm" />
              <span className="text-xs font-semibold text-[#7A7F87] truncate">
                {formatLeagueDisplayName(match.league)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onToggleStarPick && (
                <button
                  type="button"
                  onClick={() => onToggleStarPick(primaryStarInput)}
                  aria-pressed={isPrimaryStarred}
                  title={isPrimaryStarred ? 'Unstar primary pick' : 'Star primary pick'}
                  className={`w-8 h-8 rounded-full border flex items-center justify-center cursor-pointer transition-colors ${
                    isPrimaryStarred || matchStarredCount > 0
                      ? 'bg-[#111214] border-[#111214] text-[#D6FA3B]'
                      : 'bg-[#F6F7F9] border-[#ECEEF2] text-[#7A7F87] hover:text-[#111214]'
                  }`}
                >
                  <Star className={`w-3.5 h-3.5 ${isPrimaryStarred || matchStarredCount > 0 ? 'fill-[#D6FA3B] text-[#D6FA3B]' : ''}`} />
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Close match details"
                className="w-8 h-8 rounded-full bg-[#F6F7F9] border border-[#ECEEF2] flex items-center justify-center text-[#111214] hover:bg-[#111214] hover:text-white cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Centered Crest — Matchday / Score or xG / Status — Crest */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 max-w-2xl mx-auto w-full">
            <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
              <ClubCrest name={match.homeTeam} size="lg" variant="home" />
              <span className="font-sport text-sm sm:text-base font-bold text-[#111214] truncate max-w-full">
                {match.homeTeam}
              </span>
            </div>

            <div className="flex flex-col items-center text-center gap-0.5 px-2">
              <span className="text-[11px] font-medium text-[#9CA3AF] tabular-nums">
                {match.date}
              </span>
              <span className="font-sport text-2xl sm:text-3xl font-extrabold text-[#111214] tabular-nums tracking-tight">
                {match.realScore
                  ? match.realScore.replace('-', ' : ')
                  : `${safeHomeXg} : ${safeAwayXg}`}
              </span>
              <span className="text-[10px] font-semibold text-[#9CA3AF]">
                {match.status === 'FINISHED' ? 'FT' : 'Projected xG'}
              </span>
            </div>

            <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
              <ClubCrest name={match.awayTeam} size="lg" variant="away" />
              <span className="font-sport text-sm sm:text-base font-bold text-[#111214] truncate max-w-full">
                {match.awayTeam}
              </span>
            </div>
          </div>

          {/* Screen 2 Split Key Signal Summary Strip */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-[11px] max-w-xl mx-auto pt-1">
            <div className="text-right space-y-0.5 text-[#7A7F87] truncate">
              <div>
                <span className="font-semibold text-[#111214]">Top Score</span> {match.scorePred1}
              </div>
              <div>
                O2.5 <span className="font-mono font-bold text-[#111214]">{quickMarkets.over25}%</span>
              </div>
            </div>

            <span className="w-6 h-6 rounded-full bg-[#F6F7F9] border border-[#ECEEF2] flex items-center justify-center shrink-0">
              <BarChart3 className="w-3.5 h-3.5 text-[#111214]" />
            </span>

            <div className="text-left space-y-0.5 text-[#7A7F87] truncate">
              <div>
                <span className="font-semibold text-[#111214]">BTTS (GG)</span>{' '}
                <span className="font-mono font-bold text-[#111214]">{quickMarkets.btts}%</span>
              </div>
              <div>
                Best Edge{' '}
                <span className="font-mono font-bold text-[#16A34A]">
                  {strongest1X2Id === 'HOME_WIN' ? '1' : strongest1X2Id === 'AWAY_WIN' ? '2' : 'X'}
                </span>
              </div>
            </div>
          </div>

          {/* Screen 2 Quick 1 / X / 2 Slip Toggle Pills */}
          <div className="grid grid-cols-3 gap-2 max-w-xl mx-auto">
            {(
              [
                { code: 'HOME_WIN', label: '1', odds: match.odds.home, prob: quickMarkets.homeWin },
                { code: 'DRAW', label: 'X', odds: match.odds.draw, prob: quickMarkets.draw },
                { code: 'AWAY_WIN', label: '2', odds: match.odds.away, prob: quickMarkets.awayWin },
              ] as const
            ).map(opt => {
              const isSelected = activeLeg?.market === opt.code;
              const isStrongest = opt.code === strongest1X2Id;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => onToggleLeg(buildLegFromMatch(match, opt.code))}
                  className={`flat-press py-2 px-3 rounded-xl border flex items-center justify-between text-xs font-mono tabular-nums cursor-pointer transition-all ${
                    isSelected
                      ? 'bg-[#D6FA3B] text-[#111214] border-[#111214] font-extrabold shadow-xs'
                      : isStrongest
                      ? 'bg-[#111214] text-white border-[#111214]'
                      : 'bg-[#F6F7F9] text-[#111214] border-[#ECEEF2] hover:border-[#111214]/40'
                  }`}
                >
                  <span className={isSelected ? 'font-extrabold' : isStrongest ? 'text-[#D6FA3B] font-bold' : 'text-[#9CA3AF]'}>
                    {opt.label}
                  </span>
                  <span className="font-extrabold">
                    {(Number.isFinite(opt.odds) ? opt.odds : 2.0).toFixed(2)} · {opt.prob}%
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Screen 2 Horizontal Rounded-Full Pill Navigation Bar */}
        <div className="px-4 sm:px-6 pt-3 pb-2 flex items-center gap-2 overflow-x-auto scrollbar-none shrink-0 bg-[#F6F7F9]">
          {(
            [
              { id: 'MATCH', label: 'Match & Stats', icon: BarChart3 },
              { id: 'MARKETS', label: '31 Markets', icon: Layers },
              { id: 'ODDS', label: 'Odds & EV', icon: TrendingUp },
              { id: 'H2H', label: 'H2H & Form', icon: History },
            ] as const
          ).map(tab => {
            const Icon = tab.icon;
            const active = modalTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setModalTab(tab.id)}
                className={`flat-press px-4 py-2 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer border inline-flex items-center gap-1.5 transition-all shrink-0 ${
                  active
                    ? 'bg-[#111214] text-white border-[#111214] shadow-xs'
                    : 'bg-white text-[#7A7F87] border-[#ECEEF2] hover:text-[#111214]'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#D6FA3B]' : ''}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}

          {activeLeg && (
            <span className="ml-auto px-3 py-1.5 rounded-full bg-[#D6FA3B] text-[#111214] text-[11px] font-extrabold whitespace-nowrap shrink-0">
              In Slip: {activeLeg.label}
            </span>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-6 pt-2 space-y-4">
          {modalTab === 'MATCH' || modalTab === 'ODDS' ? (
            <>
              {modalTab === 'MATCH' && recentTeamMatches.h2h.length > 0 && (() => {
                const last = recentTeamMatches.h2h[0];
                const winnerText =
                  last.homeGoals === last.awayGoals
                    ? 'Draw'
                    : last.homeGoals > last.awayGoals
                    ? `${last.homeTeam} Won`
                    : `${last.awayTeam} Won`;

                return (
                  <section className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3 shadow-[0_6px_20px_rgba(17,18,20,0.03)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-7 h-7 rounded-full bg-[#111214] text-[#D6FA3B] flex items-center justify-center shrink-0">
                          <History className="w-3.5 h-3.5" />
                        </span>
                        <div>
                          <h3 className="font-sport text-sm sm:text-base font-extrabold text-[#111214] leading-tight">
                            Last Time They Met
                          </h3>
                          <p className="text-[11px] font-mono text-[#7A7F87]">
                            {formatShortMatchDate(last.date)}
                            {last.season ? ` · ${last.season} Season` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-1 rounded-full bg-[#F6F7F9] border border-[#ECEEF2] text-[11px] font-bold text-[#111214]">
                          {winnerText}
                        </span>
                        <button
                          type="button"
                          onClick={() => setModalTab('H2H')}
                          className="px-3 py-1 rounded-full bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] text-[11px] font-bold cursor-pointer transition-colors"
                        >
                          All Previous ({recentTeamMatches.h2h.length})
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4 bg-[#F6F7F9] border border-[#ECEEF2] rounded-2xl px-3 sm:px-5 py-3">
                      <div className="flex items-center justify-end gap-2 min-w-0 text-right">
                        <span className="font-sport text-xs sm:text-sm font-extrabold text-[#111214]">
                          {last.homeTeam}
                        </span>
                        <ClubCrest name={last.homeTeam} size="xs" variant="home" />
                      </div>

                      <div className="flex flex-col items-center px-2">
                        <span className="font-mono text-lg sm:text-xl font-black text-[#111214] bg-white border border-[#ECEEF2] px-3 py-1 rounded-xl tabular-nums shadow-2xs">
                          {last.homeGoals} : {last.awayGoals}
                        </span>
                        <span className="text-[9px] font-mono font-bold uppercase text-[#9CA3AF] mt-0.5">
                          Final Score
                        </span>
                      </div>

                      <div className="flex items-center justify-start gap-2 min-w-0 text-left">
                        <ClubCrest name={last.awayTeam} size="xs" variant="away" />
                        <span className="font-sport text-xs sm:text-sm font-extrabold text-[#111214]">
                          {last.awayTeam}
                        </span>
                      </div>
                    </div>
                  </section>
                );
              })()}

              <Suspense fallback={<div className="py-8 text-center text-xs text-[#7A7F87]">Loading statistics & 3-pillar breakdown...</div>}>
                <AnalystBreakdownPanel
                  match={match}
                  allMatches={allMatches.length > 0 ? allMatches : [match]}
                  teams={teams}
                  sectionFocus={modalTab === 'ODDS' ? 'ODDS' : 'MATCH'}
                />
              </Suspense>
            </>
          ) : modalTab === 'H2H' ? (
            <div className="space-y-4">
              {(() => {
                const homeKey = normalizeTeamCompareKey(match.homeTeam);
                const awayKey = normalizeTeamCompareKey(match.awayTeam);
                let homeWins = 0;
                let draws = 0;
                let awayWins = 0;
                let totalGoals = 0;

                recentTeamMatches.h2h.forEach(item => {
                  totalGoals += item.homeGoals + item.awayGoals;
                  if (item.homeGoals === item.awayGoals) {
                    draws += 1;
                    return;
                  }
                  const hKey = normalizeTeamCompareKey(item.homeTeam);
                  const winnerIsHomeTeamInCurrent =
                    (hKey === homeKey && item.homeGoals > item.awayGoals) ||
                    (hKey === awayKey && item.awayGoals > item.homeGoals);
                  if (winnerIsHomeTeamInCurrent) homeWins += 1;
                  else awayWins += 1;
                });

                const avgGoals =
                  recentTeamMatches.h2h.length > 0
                    ? (totalGoals / recentTeamMatches.h2h.length).toFixed(1)
                    : '—';

                return (
                  <div className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-4 shadow-[0_6px_20px_rgba(17,18,20,0.03)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="font-sport text-base font-extrabold text-[#111214]">
                          Previous Meetings &amp; Final Scores ({recentTeamMatches.h2h.length})
                        </h3>
                        <p className="text-[11px] text-[#7A7F87]">
                          Official finished scores from recent seasons
                        </p>
                      </div>
                      {isLoadingH2H && (
                        <span className="text-[11px] font-mono text-[#7A7F87]">
                          Checking multi-season history...
                        </span>
                      )}
                    </div>

                    {recentTeamMatches.h2h.length > 0 && (
                      <div className="grid grid-cols-4 gap-2 text-center bg-[#F6F7F9] border border-[#ECEEF2] rounded-2xl p-3">
                        <div>
                          <div className="text-[10px] font-bold text-[#7A7F87] truncate">
                            {match.homeTeam}
                          </div>
                          <div className="font-mono text-base font-black text-[#111214] tabular-nums">
                            {homeWins}W
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold text-[#7A7F87]">Draws</div>
                          <div className="font-mono text-base font-black text-[#4B5563] tabular-nums">
                            {draws}D
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold text-[#7A7F87] truncate">
                            {match.awayTeam}
                          </div>
                          <div className="font-mono text-base font-black text-[#111214] tabular-nums">
                            {awayWins}W
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold text-[#7A7F87]">Avg Goals</div>
                          <div className="font-mono text-base font-black text-emerald-600 tabular-nums">
                            {avgGoals}
                          </div>
                        </div>
                      </div>
                    )}

                    {recentTeamMatches.h2h.length === 0 ? (
                      <p className="text-xs text-[#7A7F87]">
                        {isLoadingH2H
                          ? 'Loading head-to-head results...'
                          : 'These clubs have no recorded league meetings in the 2024/25–2026/27 seasons.'}
                      </p>
                    ) : (
                      <div className="divide-y divide-[#F0F1F4]">
                        {recentTeamMatches.h2h.map((item, idx) => (
                          <div
                            key={`${item.id}_${idx}`}
                            className={`py-3 flex flex-wrap items-center justify-between gap-2 text-xs ${
                              idx === 0 ? 'bg-[#D6FA3B]/15 -mx-2 px-2 rounded-xl' : ''
                            }`}
                          >
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono text-[#7A7F87]">{formatShortMatchDate(item.date)}</span>
                              {item.season && (
                                <span className="px-1.5 py-0.5 rounded-md bg-[#F6F7F9] border border-[#ECEEF2] text-[10px] font-mono font-bold text-[#7A7F87]">
                                  {item.season}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2 min-w-0 flex-1 justify-end sm:justify-center">
                              <span
                                className={`font-semibold text-right ${
                                  item.homeGoals > item.awayGoals
                                    ? 'text-[#111214] font-extrabold'
                                    : 'text-[#4B5563]'
                                }`}
                              >
                                {item.homeTeam}
                              </span>
                              <span className="font-mono font-black text-sm text-[#111214] bg-white border border-[#ECEEF2] px-2.5 py-1 rounded-full shrink-0 tabular-nums">
                                {item.homeGoals} - {item.awayGoals}
                              </span>
                              <span
                                className={`font-semibold text-left ${
                                  item.awayGoals > item.homeGoals
                                    ? 'text-[#111214] font-extrabold'
                                    : 'text-[#4B5563]'
                                }`}
                              >
                                {item.awayTeam}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  { title: `${match.homeTeam} Last Games`, team: match.homeTeam, list: recentTeamMatches.home },
                  { title: `${match.awayTeam} Last Games`, team: match.awayTeam, list: recentTeamMatches.away },
                ].map(section => {
                  const targetKey = normalizeTeamCompareKey(section.team);
                  return (
                    <div
                      key={section.title}
                      className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3 shadow-[0_6px_20px_rgba(17,18,20,0.03)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="font-sport text-sm font-extrabold text-[#111214]">
                          {section.title}
                        </h4>
                        {section.list.length > 0 && (
                          <div className="flex items-center gap-1">
                            {section.list.slice(0, 5).map((item, idx) => {
                              const isHome = normalizeTeamCompareKey(item.homeTeam) === targetKey;
                              const gf = isHome ? item.homeGoals : item.awayGoals;
                              const ga = isHome ? item.awayGoals : item.homeGoals;
                              const resChar = gf > ga ? 'W' : gf < ga ? 'L' : 'D';
                              return (
                                <span
                                  key={`${item.id}_dot_${idx}`}
                                  title={`${item.homeTeam} ${item.homeGoals}-${item.awayGoals} ${item.awayTeam} (${item.date})`}
                                  className={`w-5 h-5 rounded-full text-[10px] font-mono font-extrabold flex items-center justify-center ${
                                    resChar === 'W'
                                      ? 'bg-[#22C55E] text-white'
                                      : resChar === 'L'
                                      ? 'bg-[#EF4444] text-white'
                                      : 'bg-[#E5E7EB] text-[#111214]'
                                  }`}
                                >
                                  {resChar}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {section.list.length === 0 ? (
                        <p className="text-xs text-[#7A7F87]">No recent completed fixtures found.</p>
                      ) : (
                        <div className="divide-y divide-[#F0F1F4]">
                          {section.list.map(item => {
                            const isHome = normalizeTeamCompareKey(item.homeTeam) === targetKey;
                            const gf = isHome ? item.homeGoals : item.awayGoals;
                            const ga = isHome ? item.awayGoals : item.homeGoals;
                            const resChar = gf > ga ? 'W' : gf < ga ? 'L' : 'D';
                            return (
                              <div key={item.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                                <span className="text-[#7A7F87] font-mono shrink-0">{item.date}</span>
                                <span className="font-semibold text-[#111214] min-w-0 truncate">
                                  {item.homeTeam} vs {item.awayTeam}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="font-mono font-extrabold text-[#111214] tabular-nums">
                                    {item.homeGoals}-{item.awayGoals}
                                  </span>
                                  <span
                                    className={`w-4 h-4 rounded-full text-[9px] font-mono font-extrabold flex items-center justify-center ${
                                      resChar === 'W'
                                        ? 'bg-emerald-100 text-emerald-700'
                                        : resChar === 'L'
                                        ? 'bg-rose-100 text-rose-700'
                                        : 'bg-[#F3F4F6] text-[#4B5563]'
                                    }`}
                                  >
                                    {resChar}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Markets Search & Category Filter */}
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative sm:w-56 shrink-0">
                  <Search className="w-3.5 h-3.5 absolute left-3.5 top-2.5 text-[#7A7F87]" />
                  <input
                    type="text"
                    value={marketSearch}
                    onChange={e => setMarketSearch(e.target.value)}
                    placeholder="Filter 31 markets..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#ECEEF2] rounded-full text-[#111214] placeholder-[#9CA3AF] focus:outline-none focus:border-[#111214]"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                  {CATEGORY_TABS.map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCategory(tab.id)}
                      className={`flat-press px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap border cursor-pointer transition-colors ${
                        category === tab.id
                          ? 'bg-[#111214] text-white border-[#111214]'
                          : 'bg-white text-[#7A7F87] border-[#ECEEF2] hover:text-[#111214]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredGroups.length === 0 ? (
                <div className="bg-white border border-[#ECEEF2] rounded-[24px] text-center py-12 text-xs text-[#7A7F87]">
                  No markets matched &ldquo;{marketSearch}&rdquo;.
                </div>
              ) : (
                filteredGroups.map(group => (
                  <div
                    key={group.id}
                    className="bg-white border border-[#ECEEF2] rounded-[24px] p-4 sm:p-5 space-y-3 shadow-[0_6px_20px_rgba(17,18,20,0.03)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-sport text-base font-extrabold text-[#111214]">{group.title}</h3>
                      <span className="text-[11px] font-mono text-[#9CA3AF]">
                        {group.selections.length} picks
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {group.selections.map(sel => {
                        const isSelected = activeLeg?.market === sel.code;
                        const isHighProb = sel.prob >= 75;
                        const starId = getStarredPickId(match.id, sel.code);
                        const isStarred = Boolean(starredPickIds?.has(starId));

                        const handleToggleStar = () => {
                          if (!onToggleStarPick) return;
                          const built = buildLegFromMatch(match, sel.code);
                          onToggleStarPick({
                            ...built,
                            kickoffIso: match.kickoffIso,
                          });
                        };

                        return (
                          <div
                            key={sel.code}
                            className={`flex items-stretch rounded-2xl border overflow-hidden transition-all ${
                              isSelected
                                ? 'bg-[#D6FA3B] text-[#111214] border-[#111214] font-bold shadow-xs'
                                : isStarred
                                ? 'bg-[#111214] text-white border-[#111214]'
                                : 'bg-[#F6F7F9] text-[#111214] border-[#ECEEF2] hover:border-[#111214]/40'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onToggleLeg(buildLegFromMatch(match, sel.code))}
                              className="flat-press flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-2.5 text-left cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold truncate flex items-center gap-1">
                                  {isSelected && <Check className="w-3 h-3 shrink-0" />}
                                  <span className="truncate">{sel.shortLabel}</span>
                                </div>
                                <div
                                  className={`text-[10px] font-mono tabular-nums ${
                                    isSelected
                                      ? 'text-[#111214]/75'
                                      : isStarred
                                      ? 'text-[#9CA3AF]'
                                      : 'text-[#7A7F87]'
                                  }`}
                                >
                                  @{(Number.isFinite(sel.odds) ? sel.odds : 1.9).toFixed(2)}
                                </div>
                              </div>

                              <span
                                className={`font-mono text-xs font-extrabold tabular-nums shrink-0 ${
                                  isSelected
                                    ? 'text-[#111214]'
                                    : isStarred
                                    ? 'text-[#D6FA3B]'
                                    : isHighProb
                                    ? 'text-[#16A34A]'
                                    : 'text-[#111214]'
                                }`}
                              >
                                {sel.prob}%
                              </span>
                            </button>

                            {onToggleStarPick && (
                              <button
                                type="button"
                                onClick={handleToggleStar}
                                aria-pressed={isStarred}
                                aria-label={
                                  isStarred
                                    ? `Unstar ${sel.label}`
                                    : `Star ${sel.label} for next-day follow-up`
                                }
                                title={
                                  isStarred
                                    ? 'Starred — click to remove star'
                                    : 'Star this prediction to follow up tomorrow'
                                }
                                className={`px-2.5 flex items-center justify-center border-l cursor-pointer transition-colors shrink-0 ${
                                  isSelected
                                    ? 'border-[#111214]/20 text-[#111214] hover:bg-black/5'
                                    : isStarred
                                    ? 'border-white/15 bg-[#111214] text-[#D6FA3B]'
                                    : 'border-[#ECEEF2] text-[#7A7F87] hover:text-[#111214] hover:bg-white'
                                }`}
                              >
                                <Star
                                  className={`w-3.5 h-3.5 ${
                                    isStarred
                                      ? isSelected
                                        ? 'fill-[#111214] text-[#111214]'
                                        : 'fill-[#D6FA3B] text-[#D6FA3B]'
                                      : ''
                                  }`}
                                />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

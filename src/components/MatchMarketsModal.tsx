import React, { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { X, Search, Check, BarChart3, Layers } from 'lucide-react';
import type { Match, MarketCategory, SlipLeg, Team } from '../types/predictor';
import { computeFullMatchMarkets, buildLegFromMatch } from '../utils/predictionEngine';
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
}

const CATEGORY_TABS: { id: 'ALL' | MarketCategory; label: string }[] = [
  { id: 'ALL', label: 'All Markets (31)' },
  { id: 'MAIN', label: 'Main & DNB' },
  { id: 'GOALS', label: 'Goals & GG/NG' },
  { id: 'COMBOS', label: 'Combos' },
  { id: 'HALVES', label: '1st / 2nd Half' },
  { id: 'HANDICAPS', label: 'Handicaps' },
  { id: 'SPECIALS', label: 'Corners, Cards & Specials' },
];

export const MatchMarketsModal: React.FC<MatchMarketsModalProps> = ({
  match,
  allMatches = [],
  teams = [],
  slipLegs,
  onToggleLeg,
  onClose,
}) => {
  const [modalTab, setModalTab] = useState<'MARKETS' | 'ANALYST'>('MARKETS');
  const [category, setCategory] = useState<'ALL' | MarketCategory>('ALL');
  const [marketSearch, setMarketSearch] = useState<string>('');

  useEffect(() => {
    if (!match) return;
    setModalTab('MARKETS');
    setCategory('ALL');
    setMarketSearch('');
  }, [match?.id]);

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

  if (!match) return null;

  const activeLeg = slipLegs.find(l => l.matchId === match.id);
  const safeHomeXg = Number.isFinite(match.homeGoalsPred) ? match.homeGoalsPred : 0;
  const safeAwayXg = Number.isFinite(match.awayGoalsPred) ? match.awayGoalsPred : 0;

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${match.homeTeam} vs ${match.awayTeam} Markets`}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-[#12150E] border border-[#2A3022] rounded-[28px] shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-6 border-b border-[#262B20] bg-[#151812] space-y-3.5 sm:space-y-4 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <LeagueEmblem league={match.league} size="sm" />
              <span className="text-xs font-bold text-[#AEFF00] truncate">{match.league}</span>
              <span className="text-xs text-[#6D7466]">·</span>
              <span className="text-xs font-mono text-[#8E9587] tabular-nums">{match.date}</span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close match markets"
              className="w-9 h-9 rounded-full bg-[#1D2218] border border-[#262B20] flex items-center justify-center text-white hover:border-[#AEFF00] hover:text-[#AEFF00] cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <ClubCrest name={match.homeTeam} size="md" variant="home" />
              <span className="font-sport text-lg sm:text-xl font-bold text-white truncate">
                {match.homeTeam}
              </span>
              <span className="text-xs font-mono font-bold text-[#8E9587] px-2">VS</span>
              <span className="font-sport text-lg sm:text-xl font-bold text-white truncate">
                {match.awayTeam}
              </span>
              <ClubCrest name={match.awayTeam} size="md" variant="away" />
            </div>

            <div className="flex items-center gap-2 shrink-0 text-xs font-mono tabular-nums">
              <span className="px-3 py-1 rounded-full bg-[#0E110B] border border-[#262B20] text-[#AEFF00]">
                λ {safeHomeXg} – {safeAwayXg}
              </span>
              {activeLeg && (
                <span className="px-3 py-1 rounded-full bg-[#AEFF00] text-[#0A0C08] font-bold">
                  Slip: {activeLeg.label} ({activeLeg.modelProb}%)
                </span>
              )}
            </div>
          </div>

          {/* Primary Modal Mode Switcher: 31 Markets vs 3-Pillar Analyst Breakdown */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <div className="glass-tabs">
              <button
                type="button"
                role="tab"
                aria-selected={modalTab === 'MARKETS'}
                onClick={() => setModalTab('MARKETS')}
                className={`glass-tab !py-2 !px-3.5 font-sport text-xs font-extrabold uppercase tracking-wider ${
                  modalTab === 'MARKETS' ? 'is-active' : ''
                }`}
              >
                <Layers className="w-3.5 h-3.5 text-[#AEFF00]" />
                <span>31 Markets</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={modalTab === 'ANALYST'}
                onClick={() => setModalTab('ANALYST')}
                className={`glass-tab !py-2 !px-3.5 font-sport text-xs font-extrabold uppercase tracking-wider ${
                  modalTab === 'ANALYST' ? 'is-active' : ''
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5 text-[#AEFF00]" />
                <span>3-Pillar Analyst</span>
              </button>
            </div>
          </div>

          {modalTab === 'MARKETS' && (
            <div className="flex flex-col sm:flex-row gap-2.5 pt-0.5">
              <div className="relative sm:w-56 shrink-0">
                <Search className="w-3.5 h-3.5 absolute left-3.5 top-2.5 text-[#8E9587]" />
                <input
                  type="text"
                  value={marketSearch}
                  onChange={e => setMarketSearch(e.target.value)}
                  placeholder="Filter markets..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-[#0E110B] border border-[#262B20] rounded-full text-white placeholder-[#6D7466] focus:outline-none focus:border-[#AEFF00]"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                {CATEGORY_TABS.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategory(tab.id)}
                    className={`flat-press px-3 py-1.5 rounded-full font-sport text-xs font-extrabold uppercase tracking-wider whitespace-nowrap border cursor-pointer ${
                      category === tab.id
                        ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-black'
                        : 'bg-[#0E110B] text-[#8E9587] border-[#262B20] hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Body: Either 31 Markets or 3-Pillar Analyst Breakdown */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
          {modalTab === 'ANALYST' ? (
            <Suspense fallback={<div className="py-8 text-center text-xs text-[#8E9587]">Loading 3-pillar breakdown...</div>}>
              <AnalystBreakdownPanel
                match={match}
                allMatches={allMatches.length > 0 ? allMatches : [match]}
                teams={teams}
              />
            </Suspense>
          ) : filteredGroups.length === 0 ? (
            <div className="text-center py-12 text-xs text-[#8E9587]">
              No markets matched &ldquo;{marketSearch}&rdquo;.
            </div>
          ) : (
            filteredGroups.map(group => (
              <div
                key={group.id}
                className="bg-[#151812] border border-[#262B20] rounded-2xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-sport text-sm font-bold text-white">{group.title}</h3>
                  <span className="text-[10px] font-mono text-[#6D7466] uppercase">
                    {group.selections.length} picks
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {group.selections.map(sel => {
                    const isSelected = activeLeg?.market === sel.code;
                    const isHighProb = sel.prob >= 75;
                    return (
                      <button
                        key={sel.code}
                        type="button"
                        onClick={() => onToggleLeg(buildLegFromMatch(match, sel.code))}
                        className={`flat-press flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] font-bold'
                            : 'bg-[#0E110B] text-[#E6EAE0] border-[#262B20] hover:border-[#AEFF00]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate flex items-center gap-1">
                            {isSelected && <Check className="w-3 h-3 shrink-0" />}
                            <span className="truncate">{sel.shortLabel}</span>
                          </div>
                          <div
                            className={`text-[10px] font-mono tabular-nums ${
                              isSelected ? 'text-[#2C3612]' : 'text-[#6D7466]'
                            }`}
                          >
                            @{(Number.isFinite(sel.odds) ? sel.odds : 1.9).toFixed(2)}
                          </div>
                        </div>

                        <span
                          className={`font-mono text-xs font-extrabold tabular-nums shrink-0 ${
                            isSelected
                              ? 'text-[#0A0C08]'
                              : isHighProb
                              ? 'text-[#AEFF00]'
                              : 'text-white'
                          }`}
                        >
                          {sel.prob}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

import React from 'react';
import { Receipt } from 'lucide-react';

export type AppTab =
  | 'matches'
  | 'slip'
  | 'tracker'
  | 'standings'
  | 'backtest'
  | 'soccerdata'
  | 'diagnostics';

interface HeaderProps {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  matchesCount: number;
  teamsCount: number;
  isLiveSynced: boolean;
  slipLegsCount: number;
  trackerSummary: { won: number; lost: number; pending: number };
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  slipLegsCount,
  trackerSummary,
}) => {
  const navItems: { id: AppTab; label: string; suffix?: string }[] = [
    { id: 'matches', label: 'Matches' },
    {
      id: 'tracker',
      label: 'Won & Lost',
      suffix:
        trackerSummary.won + trackerSummary.lost > 0
          ? `${trackerSummary.won}W-${trackerSummary.lost}L`
          : undefined,
    },
    { id: 'standings', label: 'Rankings' },
    { id: 'soccerdata', label: 'Data Hub' },
    { id: 'diagnostics', label: 'Model' },
  ];

  return (
    <header className="border-b border-[#1A2B3A] bg-[#05080B]/95 backdrop-blur sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Brand Wordmark */}
        <button
          onClick={() => setActiveTab('matches')}
          className="font-sport text-2xl font-extrabold tracking-wide text-white whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-[#00B4F0]"
        >
          <span className="inline-block w-2.5 h-5 bg-[#00B4F0]" aria-hidden="true" />
          <span>SOCCER PREDICTOR</span>
        </button>

        {/* Zone 2: Clean Typographic Nav Links */}
        <nav
          aria-label="Primary Navigation"
          className="flex items-center gap-5 lg:gap-7 overflow-x-auto scrollbar-none h-full"
        >
          {navItems.map(item => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative h-full flex items-center gap-1.5 text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-[#00B4F0] ${
                  isActive ? 'text-white' : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <span>{item.label}</span>
                {item.suffix && (
                  <span className="font-mono text-[11px] text-[#00B4F0] tabular-nums">
                    {item.suffix}
                  </span>
                )}
                {isActive && (
                  <span
                    className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#00B4F0]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action CTA */}
        <div className="shrink-0">
          <button
            onClick={() => setActiveTab('slip')}
            className={`flat-press flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-md whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
              activeTab === 'slip'
                ? 'bg-white text-[#05080B]'
                : 'bg-[#00B4F0] hover:bg-[#38BDF8] text-[#05080B]'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Slip Builder</span>
            {slipLegsCount > 0 && (
              <span className="font-mono font-extrabold tabular-nums">({slipLegsCount})</span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
};

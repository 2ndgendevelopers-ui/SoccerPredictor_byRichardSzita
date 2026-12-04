import React, { useState, useEffect } from 'react';
import { Receipt, LogIn, LogOut, User as UserIcon } from 'lucide-react';
import { auth, loginWithGoogle, logoutUser } from '../services/firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { MascotIcon } from './SportsVisuals';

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
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, user => {
      setCurrentUser(user);
    });
    return () => unsubscribe();
  }, []);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    try {
      await loginWithGoogle();
    } catch (err) {
      console.error('Google login error:', err);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logoutUser();
    } catch (err) {
      console.error('Logout error:', err);
    }
  };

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
    <header className="border-b border-[#23281D] bg-[#0B0E08]/95 backdrop-blur-md sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
        {/* Zone 1: Mascot App Icon + Brand Wordmark */}
        <button
          onClick={() => setActiveTab('matches')}
          className="whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-3 focus-visible:outline-2 focus-visible:outline-[#AEFF00]"
        >
          <MascotIcon size="sm" />
          <span className="font-sport text-xl font-bold tracking-tight text-white">
            Soccer Predictor
          </span>
        </button>

        {/* Zone 2: Clean Single-Line Nav Links */}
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
                className={`relative h-full flex items-center gap-1.5 text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-[#AEFF00] ${
                  isActive ? 'text-white' : 'text-[#8E9587] hover:text-white'
                }`}
              >
                <span>{item.label}</span>
                {item.suffix && (
                  <span className="font-mono text-[11px] text-[#AEFF00] tabular-nums">
                    {item.suffix}
                  </span>
                )}
                {isActive && (
                  <span
                    className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#AEFF00]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Slip Builder Lime CTA + Circular Auth Button */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={() => setActiveTab('slip')}
            className={`flat-press flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-full whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
              activeTab === 'slip'
                ? 'bg-white text-[#0A0C08]'
                : 'bg-[#AEFF00] hover:bg-[#C2FF3D] text-[#0A0C08]'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Slip Builder</span>
            {slipLegsCount > 0 && (
              <span className="font-mono font-extrabold tabular-nums">({slipLegsCount})</span>
            )}
          </button>

          {currentUser ? (
            <div className="flex items-center gap-2 bg-[#151812] border border-[#262B20] rounded-full pl-1.5 pr-2.5 py-1">
              {currentUser.photoURL ? (
                <img
                  src={currentUser.photoURL}
                  alt={currentUser.displayName || 'User'}
                  className="w-6 h-6 rounded-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="w-6 h-6 rounded-full bg-[#22271D] flex items-center justify-center">
                  <UserIcon className="w-3.5 h-3.5 text-[#AEFF00]" />
                </span>
              )}
              <span className="text-xs text-white font-semibold hidden sm:inline truncate max-w-[90px]">
                {currentUser.displayName?.split(' ')[0] || 'Account'}
              </span>
              <button
                onClick={handleLogout}
                title="Sign Out"
                className="p-1 text-[#8E9587] hover:text-rose-400 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              onClick={handleLogin}
              disabled={isLoggingIn}
              title="Sign In with Google"
              className="flat-press flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#151812] hover:bg-[#1E2319] text-white border border-[#262B20] rounded-full cursor-pointer whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5 text-[#AEFF00]" />
              <span className="hidden sm:inline">{isLoggingIn ? 'Signing in...' : 'Sign In'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};

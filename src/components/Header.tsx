import React, { useState, useEffect } from 'react';
import { Receipt, LogIn, LogOut, User as UserIcon } from 'lucide-react';
import { auth, loginWithGoogle, logoutUser } from '../services/firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { MascotIcon } from './SportsVisuals';

export type AppTab =
  | 'matches'
  | 'analyzer'
  | 'slip'
  | 'tracker'
  | 'backtest'
  | 'soccerdata';

interface HeaderProps {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  matchesCount: number;
  teamsCount: number;
  isLiveSynced: boolean;
  slipLegsCount: number;
  trackerSummary: { won: number; lost: number; pending: number };
  isMobile: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  slipLegsCount,
  trackerSummary,
  isMobile,
}) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, user => {
      setCurrentUser(user);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!isMobile) setMobileMenuOpen(false);
  }, [isMobile]);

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
    { id: 'analyzer', label: 'Slip Analyzer' },
    {
      id: 'tracker',
      label: 'Won & Lost',
      suffix:
        trackerSummary.won + trackerSummary.lost > 0
          ? `${trackerSummary.won}W-${trackerSummary.lost}L`
          : undefined,
    },
    { id: 'backtest', label: 'Backtest' },
    { id: 'soccerdata', label: 'Data Hub' },
  ];

  // Dedicated Compact Mobile Header: Only Slip Builder button + 3-dash menu on top-right
  if (isMobile) {
    return (
      <header className="border-b border-[#23281D] bg-[#0B0E08]/95 backdrop-blur-md sticky top-0 z-40">
        <div className="px-4 h-14 flex items-center justify-between gap-3">
          {/* Brand Logo */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('matches');
              setMobileMenuOpen(false);
            }}
            className="whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-[#AEFF00]"
          >
            <MascotIcon size="sm" />
            <span className="font-sport text-lg font-bold tracking-tight text-white">
              Soccer Predictor
            </span>
          </button>

          {/* Right Controls: Slip Builder Button + Three-Dash Hamburger Button */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setActiveTab('slip');
                setMobileMenuOpen(false);
              }}
              className={`flat-press flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-full whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${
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

            <label
              className="hamburger w-11 h-11 rounded-full bg-[#151812] border border-[#262B20] hover:border-[#AEFF00] transition-colors relative"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            >
              <input
                type="checkbox"
                checked={mobileMenuOpen}
                onChange={e => setMobileMenuOpen(e.target.checked)}
                aria-expanded={mobileMenuOpen}
              />
              <svg viewBox="0 0 32 32" aria-hidden="true">
                <path
                  className="line line-top-bottom"
                  d="M27 10 13 10C10.8 10 9 8.2 9 6 9 3.5 10.8 2 13 2 15.2 2 17 3.8 17 6L17 26C17 28.2 18.8 30 21 30 23.2 30 25 28.2 25 26 25 23.8 23.2 22 21 22L7 22"
                />
                <path className="line" d="M7 16 27 16" />
              </svg>
            </label>
          </div>
        </div>

        {/* Mobile Horizontal Scrolling Tabs in Smoked Glass Bar */}
        <div className="px-3 py-2 border-t border-white/5 bg-[#0A0D07]/90">
          <nav
            aria-label="Mobile Primary Navigation Tabs"
            className="glass-tabs w-full"
          >
            {navItems.map(item => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`glass-tab !py-2 !px-3.5 font-sport text-xs font-extrabold uppercase tracking-wider ${
                    isActive ? 'is-active' : ''
                  }`}
                >
                  <span>{item.label}</span>
                  {item.suffix && (
                    <span
                      className={`font-mono text-[10px] tabular-nums font-bold ${
                        isActive ? 'text-[#0A0C08]' : 'text-[#AEFF00]'
                      }`}
                    >
                      {item.suffix}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Slide-Down Mobile Menu Drawer (inside 3-dash button) */}
        {mobileMenuOpen && (
          <div className="absolute top-full inset-x-0 bg-[#0E110B]/98 backdrop-blur-xl border-b border-[#262B20] shadow-2xl px-4 py-4 space-y-3 z-50 animate-flat-reveal">
            <nav aria-label="Mobile Navigation Drawer" className="flex flex-col gap-1.5">
              {navItems.map(item => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`glass-tab !justify-between !w-full !px-4 !py-3 rounded-2xl font-sport text-base font-extrabold uppercase tracking-wider border border-white/5 ${
                      isActive ? 'is-active' : ''
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.suffix && (
                      <span
                        className={`font-mono text-xs tabular-nums font-bold ${
                          isActive ? 'text-[#0A0C08]' : 'text-[#AEFF00]'
                        }`}
                      >
                        {item.suffix}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* User Account / Google Auth Inside 3-Dash Drawer */}
            <div className="pt-2 border-t border-[#23281D]">
              {currentUser ? (
                <div className="flex items-center justify-between gap-3 bg-[#151812] border border-[#262B20] rounded-2xl p-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {currentUser.photoURL ? (
                      <img
                        src={currentUser.photoURL}
                        alt={currentUser.displayName || 'User'}
                        className="w-9 h-9 rounded-full object-cover shrink-0"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span className="w-9 h-9 rounded-full bg-[#22271D] flex items-center justify-center shrink-0">
                        <UserIcon className="w-4 h-4 text-[#AEFF00]" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">
                        {currentUser.displayName || 'Account'}
                      </div>
                      <div className="text-[11px] text-[#8E9587] truncate">
                        {currentUser.email || 'Signed in'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void handleLogout();
                      setMobileMenuOpen(false);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-rose-500/15 text-rose-400 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    void handleLogin();
                    setMobileMenuOpen(false);
                  }}
                  disabled={isLoggingIn}
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold bg-[#151812] hover:bg-[#1E2319] text-white border border-[#262B20] rounded-2xl cursor-pointer"
                >
                  <LogIn className="w-4 h-4 text-[#AEFF00]" />
                  <span>{isLoggingIn ? 'Signing in...' : 'Sign In with Google'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </header>
    );
  }

  // Standard PC / Desktop 3-Zone Header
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

        {/* Zone 2: Smoked Glass Tab Bar */}
        <nav
          aria-label="Primary Navigation"
          className="glass-tabs"
        >
          {navItems.map(item => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(item.id)}
                className={`glass-tab font-sport text-base font-extrabold uppercase tracking-wider ${
                  isActive ? 'is-active' : ''
                }`}
              >
                <span>{item.label}</span>
                {item.suffix && (
                  <span
                    className={`font-mono text-xs tabular-nums font-bold px-1.5 py-0.5 rounded-full border transition-all ${
                      isActive
                        ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00]'
                        : 'bg-[#161B12] text-[#AEFF00] border-[#29321F]'
                    }`}
                  >
                    {item.suffix}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Slip Builder Lime CTA + Circular Auth Button */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('slip')}
            className={`button !py-2 !px-4 !text-xs !font-bold !rounded-full whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'slip' ? 'button-active' : ''
            }`}
          >
            <div className="dots_border" />
            <svg
              className="sparkle"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                className="path"
                d="M14.187 8.096L15 5.25L15.813 8.096C16.0231 8.83163 16.5934 9.4019 17.329 9.613L20.175 10.425L17.329 11.237C16.5934 11.4481 16.0231 12.0184 15.813 12.754L15 15.6L14.187 12.754C13.9769 12.0184 13.4066 11.4481 12.671 11.237L9.825 10.425L12.671 9.613C13.4066 9.4019 13.9769 8.83163 14.187 8.096Z"
                fill="currentColor"
                stroke="currentColor"
                strokeWidth="0.5"
              />
              <path
                className="path"
                d="M6 14.25L6.5 15.75L8 16.25L6.5 16.75L6 18.25L5.5 16.75L4 16.25L5.5 15.75L6 14.25Z"
                fill="currentColor"
                stroke="currentColor"
                strokeWidth="0.5"
              />
              <path
                className="path"
                d="M6.5 6L7 7.5L8.5 8L7 8.5L6.5 10L6 8.5L4.5 8L6 7.5L6.5 6Z"
                fill="currentColor"
                stroke="currentColor"
                strokeWidth="0.5"
              />
            </svg>
            <span className="text_button flex items-center gap-1.5">
              <Receipt className="w-3.5 h-3.5" />
              <span>Slip Builder</span>
              {slipLegsCount > 0 && (
                <span className="font-mono font-extrabold tabular-nums">({slipLegsCount})</span>
              )}
            </span>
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

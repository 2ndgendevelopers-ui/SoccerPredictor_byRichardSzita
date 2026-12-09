import React, { useState, useEffect } from 'react';
import { LogIn, LogOut, User as UserIcon, Star } from 'lucide-react';
import type { User } from 'firebase/auth';
import { MascotIcon } from './SportsVisuals';

export type AppTab =
  | 'matches'
  | 'tracker'
  | 'analyzer'
  | 'soccerdata'
  | 'slip'
  | 'staking';

interface HeaderProps {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  matchesCount: number;
  teamsCount: number;
  isLiveSynced: boolean;
  slipLegsCount: number;
  trackerSummary: { won: number; lost: number; pending: number };
  isMobile: boolean;
  starredCount?: number;
  onOpenStarred?: () => void;
}



export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  slipLegsCount,
  isMobile,
  starredCount = 0,
  onOpenStarred,
}) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Dynamically load Firebase auth only on desktop after initial paint
  useEffect(() => {
    if (isMobile) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const timer = setTimeout(() => {
      void Promise.all([import('../services/firebase'), import('firebase/auth')])
        .then(([fbMod, authMod]) => {
          if (cancelled) return;
          unsubscribe = authMod.onAuthStateChanged(fbMod.auth, user => {
            setCurrentUser(user);
          });
        })
        .catch(() => {
          // Ignore auth initialization errors in restricted environments
        });
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (unsubscribe) unsubscribe();
    };
  }, [isMobile]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    try {
      const { loginWithGoogle } = await import('../services/firebase');
      await loginWithGoogle();
    } catch (err) {
      console.error('Google login error:', err);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      const { logoutUser } = await import('../services/firebase');
      await logoutUser();
    } catch (err) {
      console.error('Logout error:', err);
    }
  };

  const navItems: {
    id: AppTab;
    label: string;
  }[] = [
    { id: 'matches', label: 'Matches' },
    { id: 'tracker', label: 'Won & Lost' },
    { id: 'staking', label: 'Staking Plan' },
    { id: 'analyzer', label: 'Slip Analyzer' },
  ];

  const isNavTabActive = (tabId: AppTab) => activeTab === tabId;
  const isBuilderActive = activeTab === 'slip';

  // Dedicated Mobile View: Top bar + Non-scrolling 4-Tab Smoked-Glass Bar
  if (isMobile) {
    return (
      <header className="border-b border-[#1E2D3D] bg-[#05080B]/95 sticky top-0 z-40 relative">
        <div className="px-4 h-14 flex items-center justify-between gap-2">
          {/* Brand Logo */}
          <button
            type="button"
            onClick={() => setActiveTab('matches')}
            className="whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-white"
          >
            <MascotIcon size="sm" />
            <span className="font-sport text-lg font-bold tracking-tight text-white">
              Soccer Predictor
            </span>
          </button>

          {/* Right Controls: Starred Shortcut + Slip Builder Button */}
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenStarred && (
              <button
                type="button"
                onClick={onOpenStarred}
                title="View Starred Picks Follow-Up"
                aria-label={`View ${starredCount} starred predictions`}
                className={`flat-press flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold rounded-full whitespace-nowrap shrink-0 cursor-pointer min-h-[36px] border transition-all ${
                  starredCount > 0
                    ? 'bg-[#132230] text-[#00B4F0] border-white/70'
                    : 'bg-[#0E1A24] text-[#A1ADBD] border-[#1E2D3D] hover:text-[#00B4F0]'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${starredCount > 0 ? 'fill-[#00B4F0] text-[#00B4F0]' : ''}`} />
                <span className="font-mono font-extrabold tabular-nums text-[11px]">
                  {starredCount}
                </span>
              </button>
            )}

            <button
              type="button"
              aria-current={isBuilderActive ? 'page' : undefined}
              onClick={() => setActiveTab('slip')}
              className={`flat-press flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-full whitespace-nowrap shrink-0 cursor-pointer min-h-[36px] border transition-all ${
                isBuilderActive
                  ? 'bg-[#00B4F0] text-[#05080B] border-white shadow-[0_0_16px_rgba(255,255,255,0.3)]'
                  : 'bg-[#0E1A24] hover:bg-[#132230] text-white border-[#1E2D3D] hover:border-white/60'
              }`}
            >
              <img
                src="/assets/aistudio/Star_Project_dc3aaf3a.jpeg"
                alt=""
                className="w-4 h-4 rounded-full object-cover shrink-0"
              />
              <span>Builder</span>
              {slipLegsCount > 0 && (
                <span
                  className={`font-mono font-extrabold tabular-nums px-1.5 py-0.2 rounded-full text-[11px] ${
                    isBuilderActive
                      ? 'bg-[#05080B]/15 text-[#05080B]'
                      : 'bg-[#00B4F0]/15 text-[#00B4F0]'
                  }`}
                >
                  {slipLegsCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Mobile Persistent 4-Tab Smoked-Glass Bar (All 4 routes always visible, zero off-screen clipping) */}
        <div className="px-2.5 py-2 border-t border-white/5 bg-[#0A1118]/95">
          <nav
            aria-label="Mobile Primary Navigation Tabs"
            role="tablist"
            className="glass-tabs-mobile w-full"
          >
            {navItems.map(item => {
              const isActive = isNavTabActive(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(item.id)}
                  className={`glass-tab-mobile font-sport uppercase tracking-wide ${
                    isActive ? 'is-active' : ''
                  }`}
                >
                  <span className="text-[11px] font-extrabold leading-tight whitespace-nowrap">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>
    );
  }

  // Standard PC / Desktop 3-Zone Header
  return (
    <header className="border-b border-[#1E2D3D] bg-[#05080B]/95 sticky top-0 z-40 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 lg:gap-6">
        {/* Zone 1: Mascot App Icon + Brand Wordmark */}
        <button
          type="button"
          onClick={() => setActiveTab('matches')}
          className="whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-3 focus-visible:outline-2 focus-visible:outline-white"
        >
          <MascotIcon size="sm" />
          <span className="font-sport text-xl font-bold tracking-tight text-white">
            Soccer Predictor
          </span>
        </button>

        {/* Zone 2: Smoked Glass Tab Bar (Stable across all routes) */}
        <nav
          aria-label="Primary Navigation"
          role="tablist"
          className="glass-tabs shrink-0"
        >
          {navItems.map(item => {
            const isActive = isNavTabActive(item.id);
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(item.id)}
                className={`glass-tab font-sport text-sm font-extrabold uppercase tracking-wider ${
                  isActive ? 'is-active' : ''
                }`}
              >
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Starred Shortcut + Slip Builder Action Button + Auth Control */}
        <div className="flex items-center gap-2.5 shrink-0">
          {onOpenStarred && (
            <button
              type="button"
              onClick={onOpenStarred}
              title="View Starred Picks Follow-Up"
              aria-label={`View ${starredCount} starred predictions`}
              className={`flat-press flex items-center gap-1.5 py-2 px-3 text-xs font-bold rounded-full whitespace-nowrap shrink-0 cursor-pointer border transition-all ${
                starredCount > 0
                  ? 'bg-[#132230] text-[#00B4F0] border-white/70 hover:bg-[#00B4F0] hover:text-[#05080B]'
                  : 'bg-[#0E1A24] hover:bg-[#132230] text-[#A1ADBD] hover:text-[#00B4F0] border-[#1E2D3D]'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${starredCount > 0 ? 'fill-current' : ''}`} />
              <span className="font-mono font-extrabold tabular-nums text-xs">
                {starredCount}
              </span>
            </button>
          )}

          <button
            type="button"
            aria-current={isBuilderActive ? 'page' : undefined}
            onClick={() => setActiveTab('slip')}
            className={`flat-press flex items-center gap-2 py-2 px-4 text-xs font-bold rounded-full whitespace-nowrap shrink-0 cursor-pointer border transition-all ${
              isBuilderActive
                ? 'bg-[#00B4F0] text-[#05080B] border-white shadow-[0_0_20px_rgba(255,255,255,0.28)]'
                : 'bg-[#0E1A24] hover:bg-[#132230] text-white border-[#1E2D3D] hover:border-white/60'
            }`}
          >
            <img
              src="/assets/aistudio/Star_Project_dc3aaf3a.jpeg"
              alt=""
              className="w-5 h-5 rounded-full object-cover shrink-0"
            />
            <span className="font-sport text-sm tracking-wide uppercase">Builder</span>
            {slipLegsCount > 0 && (
              <span
                className={`font-mono font-extrabold tabular-nums px-1.5 py-0.5 rounded-full text-[11px] ${
                  isBuilderActive
                    ? 'bg-[#05080B]/15 text-[#05080B]'
                    : 'bg-[#00B4F0]/15 text-[#00B4F0]'
                }`}
              >
                {slipLegsCount}
              </span>
            )}
          </button>

          {currentUser ? (
            <div className="flex items-center gap-2 bg-[#0E1A24] border border-[#1E2D3D] rounded-full pl-1.5 pr-2.5 py-1">
              {currentUser.photoURL ? (
                <img
                  src={currentUser.photoURL}
                  alt={currentUser.displayName || 'User'}
                  className="w-6 h-6 rounded-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="w-6 h-6 rounded-full bg-[#1A2634] flex items-center justify-center">
                  <UserIcon className="w-3.5 h-3.5 text-[#00B4F0]" />
                </span>
              )}
              <span className="text-xs text-white font-semibold hidden sm:inline truncate max-w-[90px]">
                {currentUser.displayName?.split(' ')[0] || 'Account'}
              </span>
              <button
                onClick={handleLogout}
                title="Sign Out"
                className="p-1 text-[#A1ADBD] hover:text-rose-400 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              onClick={handleLogin}
              disabled={isLoggingIn}
              title="Sign In with Google"
              className="flat-press flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0E1A24] hover:bg-[#132230] text-white border border-[#1E2D3D] rounded-full cursor-pointer whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5 text-[#00B4F0]" />
              <span className="hidden lg:inline">{isLoggingIn ? 'Signing in...' : 'Sign In'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};

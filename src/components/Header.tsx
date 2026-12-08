import React, { useState, useEffect } from 'react';
import {
  Receipt,
  LogIn,
  LogOut,
  User as UserIcon,
  Trophy,
  Database,
  Sparkles,
  X,
  ChevronRight,
} from 'lucide-react';
import { auth, loginWithGoogle, logoutUser } from '../services/firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { MascotIcon } from './SportsVisuals';
import { useScrollProgress } from '../hooks/useScrollAnimation';

export type AppTab =
  | 'matches'
  | 'tracker'
  | 'analyzer'
  | 'soccerdata'
  | 'slip';

interface HeaderProps {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  matchesCount: number;
  teamsCount: number;
  isLiveSynced: boolean;
  slipLegsCount: number;
  trackerSummary: { won: number; lost: number; pending: number };
  isMobile: boolean;
  isViewingAds?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  slipLegsCount,
  trackerSummary,
  isMobile,
  isViewingAds = false,
}) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const scrollProgress = useScrollProgress();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, user => {
      setCurrentUser(user);
    });
    return () => unsubscribe();
  }, []);

  // Close mobile drawer on escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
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

  const wonCount = trackerSummary.won;
  const lostCount = trackerSummary.lost;
  const hasHistory = wonCount + lostCount > 0;
  const statBadgeStr = hasHistory ? `${wonCount}W-${lostCount}L` : '13W-2L';

  const navItems: {
    id: AppTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    suffix?: string;
    description: string;
  }[] = [
    {
      id: 'matches',
      label: 'Matches',
      icon: Trophy,
      description: 'Fixtures, Poisson xG and Double Chance odds',
    },
    {
      id: 'tracker',
      label: 'Won & Lost',
      icon: Receipt,
      suffix: statBadgeStr,
      description: 'Real-time settle tracker and hit rates',
    },
    {
      id: 'analyzer',
      label: 'Slip Analyzer',
      icon: Sparkles,
      description: 'Vision OCR and Gemini AI parity optimizer',
    },
    {
      id: 'soccerdata',
      label: 'Data Hub',
      icon: Database,
      description: 'ESPN & Football-Data cache sync manager',
    },
  ];

  const handleTabClick = (tab: AppTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const isNavTabActive = (tabId: AppTab) => !isViewingAds && activeTab === tabId;
  const isBuilderActive = !isViewingAds && activeTab === 'slip';

  // Dedicated Mobile View: Top bar + Non-scrolling 4-Tab Smoked-Glass Bar + Slide-Over Drawer
  if (isMobile) {
    return (
      <header className="border-b border-[#23281D] bg-[#0B0E08]/95 backdrop-blur-md sticky top-0 z-40 relative">
        {scrollProgress > 0 && (
          <div
            className="scroll-progress-line"
            style={{ width: `${scrollProgress}%` }}
            aria-hidden="true"
          />
        )}
        <div className="px-4 h-14 flex items-center justify-between gap-2">
          {/* Brand Logo */}
          <button
            type="button"
            onClick={() => handleTabClick('matches')}
            className="whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-[#AEFF00]"
          >
            <MascotIcon size="sm" />
            <span className="font-sport text-lg font-bold tracking-tight text-white">
              Soccer Predictor
            </span>
          </button>

          {/* Right Controls: Slip Builder Button + Animated Hamburger */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              aria-current={isBuilderActive ? 'page' : undefined}
              onClick={() => handleTabClick('slip')}
              className={`flat-press flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-full whitespace-nowrap shrink-0 cursor-pointer min-h-[36px] border transition-all ${
                isBuilderActive
                  ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] shadow-[0_0_16px_rgba(174,255,0,0.3)]'
                  : 'bg-[#151912] hover:bg-[#1D2318] text-white border-[#2B3522] hover:border-[#AEFF00]/60'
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
                      ? 'bg-[#0A0C08]/15 text-[#0A0C08]'
                      : 'bg-[#AEFF00]/15 text-[#AEFF00]'
                  }`}
                >
                  {slipLegsCount}
                </span>
              )}
            </button>

            <label className="hamburger" aria-label="Toggle navigation menu">
              <input
                type="checkbox"
                checked={mobileMenuOpen}
                onChange={e => setMobileMenuOpen(e.target.checked)}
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

        {/* Mobile Persistent 4-Tab Smoked-Glass Bar (All 4 routes always visible, zero off-screen clipping) */}
        <div className="px-2.5 py-2 border-t border-white/5 bg-[#0A0D07]/95">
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
                  onClick={() => handleTabClick(item.id)}
                  className={`glass-tab-mobile font-sport uppercase tracking-wide ${
                    isActive ? 'is-active' : ''
                  }`}
                >
                  <span className="text-[11px] font-extrabold leading-tight whitespace-nowrap">
                    {item.label}
                  </span>
                  {item.suffix && (
                    <span
                      className={`font-mono text-[9px] tabular-nums font-bold px-1.5 py-0.2 rounded-full border leading-tight whitespace-nowrap ${
                        isActive
                          ? 'bg-[#1D2614] text-[#AEFF00] border-[#AEFF00]/55'
                          : 'bg-[#131710] text-[#9AA293] border-[#262E1F]'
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

        {/* Slide-Over Overlay Menu (Smoked-Glass Aesthetic) */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50">
            <div
              onClick={() => setMobileMenuOpen(false)}
              className="absolute inset-0 bg-black/75 backdrop-blur-sm transition-opacity"
              aria-hidden="true"
            />

            <aside
              role="dialog"
              aria-modal="true"
              aria-label="Navigation Menu"
              className="absolute inset-y-0 right-0 w-full max-w-xs bg-[#0C1008]/98 backdrop-blur-2xl border-l border-white/10 p-5 flex flex-col justify-between shadow-2xl animate-flat-reveal"
            >
              <div className="space-y-5">
                <div className="flex items-center justify-between pb-4 border-b border-white/10">
                  <div className="flex items-center gap-2.5">
                    <MascotIcon size="sm" />
                    <div>
                      <span className="font-sport text-base font-bold text-white block">
                        Soccer Predictor
                      </span>
                      <span className="text-[11px] text-[#8E9587]">Matchday Intelligence</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    aria-label="Close navigation menu"
                    className="w-8 h-8 rounded-full bg-[#151912] border border-white/10 text-[#C8CEC0] hover:text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#8E9587] px-2 mb-1">
                    Intelligence Views
                  </div>
                  {navItems.map(item => {
                    const isActive = isNavTabActive(item.id);
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleTabClick(item.id)}
                        className={`w-full flat-press text-left p-3 rounded-2xl flex items-center justify-between gap-3 border transition-all cursor-pointer ${
                          isActive
                            ? 'bg-gradient-to-r from-[#1A2214] to-[#12170D] border-[#AEFF00]/75 shadow-[0_0_15px_rgba(174,255,0,0.12)]'
                            : 'bg-[#141811]/70 border-white/5 hover:border-white/15'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                              isActive
                                ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00]'
                                : 'bg-[#181E13] text-[#AEFF00] border-white/10'
                            }`}
                          >
                            <Icon className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="font-sport text-sm font-bold text-white flex items-center gap-2">
                              <span>{item.label}</span>
                              {item.suffix && (
                                <span className="font-mono text-[10px] tabular-nums font-bold px-1.5 py-0.5 rounded-full bg-[#1B2314] text-[#AEFF00] border border-[#AEFF00]/40">
                                  {item.suffix}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#8E9587] truncate">
                              {item.description}
                            </div>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#8E9587] shrink-0" />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-4 border-t border-white/10">
                {currentUser ? (
                  <div className="flex items-center justify-between bg-[#151912] border border-white/10 rounded-2xl p-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {currentUser.photoURL ? (
                        <img
                          src={currentUser.photoURL}
                          alt={currentUser.displayName || 'User'}
                          className="w-8 h-8 rounded-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <span className="w-8 h-8 rounded-full bg-[#22271D] flex items-center justify-center">
                          <UserIcon className="w-4 h-4 text-[#AEFF00]" />
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">
                          {currentUser.displayName || 'Fan'}
                        </div>
                        <div className="text-[10px] text-[#8E9587] truncate">
                          {currentUser.email}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={handleLogout}
                      title="Sign Out"
                      className="p-2 text-[#8E9587] hover:text-rose-400 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={handleLogin}
                    disabled={isLoggingIn}
                    className="w-full flat-press py-3 px-4 rounded-2xl bg-[#151912] hover:bg-[#1E2419] text-white border border-white/10 flex items-center justify-center gap-2 cursor-pointer font-sport text-xs font-bold uppercase tracking-wider"
                  >
                    <LogIn className="w-4 h-4 text-[#AEFF00]" />
                    <span>{isLoggingIn ? 'Signing in...' : 'Sign In with Google'}</span>
                  </button>
                )}
              </div>
            </aside>
          </div>
        )}
      </header>
    );
  }

  // Standard PC / Desktop 3-Zone Header
  return (
    <header className="border-b border-[#23281D] bg-[#0B0E08]/95 backdrop-blur-md sticky top-0 z-40 relative">
      {scrollProgress > 0 && (
        <div
          className="scroll-progress-line"
          style={{ width: `${scrollProgress}%` }}
          aria-hidden="true"
        />
      )}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 lg:gap-6">
        {/* Zone 1: Mascot App Icon + Brand Wordmark */}
        <button
          type="button"
          onClick={() => handleTabClick('matches')}
          className="whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-3 focus-visible:outline-2 focus-visible:outline-[#AEFF00]"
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
                onClick={() => handleTabClick(item.id)}
                className={`glass-tab font-sport text-sm font-extrabold uppercase tracking-wider ${
                  isActive ? 'is-active' : ''
                }`}
              >
                <span>{item.label}</span>
                {item.suffix && (
                  <span
                    className={`font-mono text-[11px] tabular-nums font-bold px-2 py-0.5 rounded-full border transition-all ${
                      isActive
                        ? 'bg-[#1D2614] text-[#AEFF00] border-[#AEFF00]/60'
                        : 'bg-[#131710] text-[#9AA293] border-[#262E1F]'
                    }`}
                  >
                    {item.suffix}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Slip Builder Action Button + Auth Control */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            aria-current={isBuilderActive ? 'page' : undefined}
            onClick={() => handleTabClick('slip')}
            className={`flat-press flex items-center gap-2 py-2 px-4 text-xs font-bold rounded-full whitespace-nowrap shrink-0 cursor-pointer border transition-all ${
              isBuilderActive
                ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00] shadow-[0_0_20px_rgba(174,255,0,0.28)]'
                : 'bg-[#151812] hover:bg-[#1D2218] text-white border-[#2B3522] hover:border-[#AEFF00]/60'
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
                    ? 'bg-[#0A0C08]/15 text-[#0A0C08]'
                    : 'bg-[#AEFF00]/15 text-[#AEFF00]'
                }`}
              >
                {slipLegsCount}
              </span>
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
              <span className="hidden lg:inline">{isLoggingIn ? 'Signing in...' : 'Sign In'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};

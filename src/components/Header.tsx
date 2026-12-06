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

  // Dedicated Mobile View: Top bar + Smoked-Glass Tab Bar + Slide-Over Drawer
  if (isMobile) {
    return (
      <header className="border-b border-[#23281D] bg-[#0B0E08]/95 backdrop-blur-md sticky top-0 z-40">
        <div className="px-4 h-14 flex items-center justify-between gap-3">
          {/* Brand Logo */}
          <button
            type="button"
            onClick={() => handleTabClick('matches')}
            className="whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-[#AEFF00]"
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
              onClick={() => handleTabClick('slip')}
              className={`flat-press flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-full whitespace-nowrap shrink-0 cursor-pointer min-h-[36px] ${
                activeTab === 'slip'
                  ? 'bg-white text-[#0A0C08]'
                  : 'bg-[#AEFF00] hover:bg-[#C2FF3D] text-[#0A0C08]'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>Slip</span>
              {slipLegsCount > 0 && (
                <span className="font-mono font-extrabold tabular-nums">({slipLegsCount})</span>
              )}
            </button>

            {/* User-Requested Animated Hamburger Button from index.css */}
            <label className="hamburger" aria-label="Toggle navigation menu">
              <input
                type="checkbox"
                checked={mobileMenuOpen}
                onChange={e => setMobileMenuOpen(e.target.checked)}
              />
              <svg viewBox="0 0 32 32">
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
                  onClick={() => handleTabClick(item.id)}
                  className={`glass-tab !py-2 !px-3 font-sport text-xs font-extrabold uppercase tracking-wider ${
                    isActive ? 'is-active' : ''
                  }`}
                >
                  <span>{item.label}</span>
                  {item.suffix && (
                    <span
                      className={`font-mono text-[10px] tabular-nums font-bold px-1.5 py-0.5 rounded-full border transition-all ${
                        isActive
                          ? 'bg-[#AEFF00] text-[#0A0C08] border-[#AEFF00]'
                          : 'bg-[#151912] text-[#AEFF00] border-[#2B3520]'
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
            {/* Backdrop */}
            <div
              onClick={() => setMobileMenuOpen(false)}
              className="absolute inset-0 bg-black/75 backdrop-blur-sm transition-opacity"
              aria-hidden="true"
            />

            {/* Slide-Over Drawer */}
            <aside
              role="dialog"
              aria-modal="true"
              aria-label="Navigation Menu"
              className="absolute inset-y-0 right-0 w-full max-w-xs bg-[#0C1008]/98 backdrop-blur-2xl border-l border-white/10 p-5 flex flex-col justify-between shadow-2xl animate-flat-reveal"
            >
              <div className="space-y-5">
                {/* Drawer Header */}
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

                {/* Drawer Nav Items List in Smoked Glass Cards */}
                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#8E9587] px-2 mb-1">
                    Intelligence Views
                  </div>
                  {navItems.map(item => {
                    const isActive = activeTab === item.id;
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleTabClick(item.id)}
                        className={`w-full flat-press text-left p-3 rounded-2xl flex items-center justify-between gap-3 border transition-all cursor-pointer ${
                          isActive
                            ? 'bg-gradient-to-r from-[#1A2214] to-[#12170D] border-[#AEFF00] shadow-[0_0_15px_rgba(174,255,0,0.18)]'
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
                                <span className="font-mono text-[10px] tabular-nums font-bold px-1.5 py-0.5 rounded-full bg-[#AEFF00]/15 text-[#AEFF00] border border-[#AEFF00]/40">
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

              {/* Drawer Footer Account Controls */}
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
                className={`glass-tab font-sport text-sm font-extrabold uppercase tracking-wider ${
                  isActive ? 'is-active' : ''
                }`}
              >
                <span>{item.label}</span>
                {item.suffix && (
                  <span
                    className={`font-mono text-xs tabular-nums font-bold px-2 py-0.5 rounded-full border transition-all ${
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

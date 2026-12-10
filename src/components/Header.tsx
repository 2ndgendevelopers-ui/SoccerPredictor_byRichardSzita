import React, { useState, useEffect } from 'react';
import {
  LogIn,
  LogOut,
  User as UserIcon,
  Star,
  Home,
  Search,
  Plus,
  Receipt,
  Link2,
  ScanSearch,
  Wallet,
  Database,
} from 'lucide-react';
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
  onFocusSearch?: () => void;
}

function readActiveStakingBankroll(): number {
  try {
    const rawPlans = localStorage.getItem('soccer_predictor_staking_plans_v1');
    const activeId = localStorage.getItem('soccer_predictor_active_staking_plan_id_v1');
    if (rawPlans) {
      const parsed = JSON.parse(rawPlans) as Array<{ id?: string; startingStake?: number }>;
      if (Array.isArray(parsed) && parsed.length > 0) {
        const active = parsed.find(p => p.id === activeId) || parsed[0];
        if (active && typeof active.startingStake === 'number' && Number.isFinite(active.startingStake)) {
          return active.startingStake;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return 50;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  slipLegsCount,
  isMobile,
  starredCount = 0,
  onOpenStarred,
  onFocusSearch,
}) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [activeStake, setActiveStake] = useState<number>(() => readActiveStakingBankroll());

  useEffect(() => {
    setActiveStake(readActiveStakingBankroll());
  }, [activeTab]);

  useEffect(() => {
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
  }, []);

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

  const dockItems: {
    id: AppTab;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'matches', label: 'Matches', mobileLabel: 'Home', icon: Home },
    {
      id: 'slip',
      label: 'Builder',
      mobileLabel: 'Builder',
      icon: Receipt,
      badge: slipLegsCount > 0 ? slipLegsCount : undefined,
    },
    { id: 'tracker', label: 'Performance', mobileLabel: 'Stats', icon: Link2 },
    { id: 'analyzer', label: 'Analyzer', mobileLabel: 'Scan', icon: ScanSearch },
    { id: 'staking', label: 'Staking', mobileLabel: 'Stake', icon: Wallet },
    { id: 'soccerdata', label: 'Data Hub', mobileLabel: 'Data', icon: Database },
  ];

  // Mobile Layout: Exact Image Top Bar (Bankroll + Lime '+' on Left, Badge & Search & Account Icons on Right)
  // + Fixed Floating Obsidian Capsule Bottom Dock with Electric-Lime Active Circle
  if (isMobile) {
    return (
      <>
        <header className="sticky top-0 z-40 bg-[#F6F7F9]/95 backdrop-blur-md">
          <div className="px-4 h-14 flex items-center justify-between gap-2">
            {/* Left: Brand Tap + Bankroll Pill with Electric-Lime '+' (Matches Screen 1/2/3 Top-Left) */}
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setActiveTab('matches')}
                aria-label="Go to Matches Home"
                className="shrink-0 cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-[#111214]"
              >
                <MascotIcon size="sm" className="border-[#ECEEF2] shadow-xs" />
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('staking')}
                title="Open Staking Plan"
                className="flat-press inline-flex items-center gap-2 bg-white border border-[#ECEEF2] rounded-full pl-3 pr-1 py-1 shadow-[0_2px_10px_rgba(17,18,20,0.04)] cursor-pointer shrink-0"
              >
                <span className="font-mono text-xs font-extrabold text-[#111214] tabular-nums">
                  K{activeStake}
                </span>
                <span className="w-5 h-5 rounded-full bg-[#D6FA3B] text-[#111214] flex items-center justify-center">
                  <Plus className="w-3 h-3 stroke-[2.75]" />
                </span>
              </button>
            </div>

            {/* Right: Starred Picks Notification Badge + Search + Profile/Sign In */}
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenStarred && (
                <button
                  type="button"
                  onClick={onOpenStarred}
                  aria-label={`View ${starredCount} starred picks`}
                  title="Starred Picks"
                  className="flat-press relative w-9 h-9 rounded-full bg-white border border-[#ECEEF2] text-[#111214] flex items-center justify-center shadow-[0_2px_8px_rgba(17,18,20,0.04)] cursor-pointer"
                >
                  <Star className={`w-4 h-4 ${starredCount > 0 ? 'fill-[#111214] text-[#111214]' : ''}`} />
                  {starredCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#D6FA3B] text-[#111214] border border-white font-mono text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                      {starredCount}
                    </span>
                  )}
                </button>
              )}

              {onFocusSearch && (
                <button
                  type="button"
                  onClick={onFocusSearch}
                  aria-label="Search matches"
                  title="Search teams or fixtures"
                  className="flat-press w-9 h-9 rounded-full bg-white border border-[#ECEEF2] text-[#111214] flex items-center justify-center shadow-[0_2px_8px_rgba(17,18,20,0.04)] cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                </button>
              )}

              {currentUser ? (
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign Out"
                  className="flat-press w-9 h-9 rounded-full bg-white border border-[#ECEEF2] p-0.5 flex items-center justify-center cursor-pointer overflow-hidden shadow-[0_2px_8px_rgba(17,18,20,0.04)]"
                >
                  {currentUser.photoURL ? (
                    <img
                      src={currentUser.photoURL}
                      alt={currentUser.displayName || 'Account'}
                      className="w-full h-full rounded-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <UserIcon className="w-4 h-4 text-[#111214]" />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleLogin}
                  disabled={isLoggingIn}
                  aria-label="Sign In with Google"
                  title="Sign In with Google"
                  className="flat-press w-9 h-9 rounded-full bg-[#111214] text-[#D6FA3B] flex items-center justify-center cursor-pointer shadow-xs"
                >
                  <LogIn className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Floating Obsidian Capsule Bottom Dock (Exact Screen 1 & Screen 3 Dock) */}
        <nav
          aria-label="Mobile Bottom Navigation"
          role="tablist"
          className="fixed bottom-3 left-3 right-3 z-40 max-w-md mx-auto bottom-dock"
        >
          {dockItems.map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(item.id)}
                className={`bottom-dock-item ${isActive ? 'is-active' : ''}`}
              >
                <div className="relative flex items-center justify-center">
                  <Icon className="w-4 h-4" />
                  {item.badge !== undefined && (
                    <span
                      className={`absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full font-mono text-[9px] font-extrabold flex items-center justify-center tabular-nums ${
                        isActive
                          ? 'bg-[#111214] text-[#D6FA3B]'
                          : 'bg-[#D6FA3B] text-[#111214]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[9px] font-bold leading-none tracking-tight whitespace-nowrap">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </nav>
      </>
    );
  }

  // Desktop Top Sticky Bar: Brand + Bankroll Pill, Full 6-Tab Obsidian Capsule, Starred + Search + Auth
  return (
    <header className="border-b border-[#ECEEF2] bg-[#F6F7F9]/95 backdrop-blur-md sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Left: Mascot + Brand Wordmark + Bankroll '+' Pill */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('matches')}
            className="whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-[#111214]"
          >
            <MascotIcon size="sm" className="border-[#ECEEF2] shadow-xs" />
            <span className="font-sport text-lg font-extrabold tracking-tight text-[#111214]">
              Soccer Predictor
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('staking')}
            title="Staking Bankroll & Target Plan"
            className="flat-press hidden xl:inline-flex items-center gap-2 bg-white border border-[#ECEEF2] rounded-full pl-3 pr-1 py-1 shadow-xs cursor-pointer"
          >
            <span className="font-mono text-xs font-extrabold text-[#111214] tabular-nums">
              K{activeStake}
            </span>
            <span className="w-5 h-5 rounded-full bg-[#D6FA3B] text-[#111214] flex items-center justify-center">
              <Plus className="w-3 h-3 stroke-[2.75]" />
            </span>
          </button>
        </div>

        {/* Center: Complete 6-Tab Obsidian Capsule (All Features Visible) */}
        <nav
          aria-label="Primary Navigation"
          role="tablist"
          className="glass-tabs shrink-0 max-w-full"
        >
          {dockItems.map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(item.id)}
                className={`glass-tab font-sport ${isActive ? 'is-active' : ''}`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    className={`font-mono font-extrabold tabular-nums px-1.5 py-0.5 rounded-full text-[10px] ${
                      isActive
                        ? 'bg-[#111214] text-[#D6FA3B]'
                        : 'bg-[#D6FA3B] text-[#111214]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: Starred Shortcut + Search + Auth Control */}
        <div className="flex items-center gap-2 shrink-0">
          {onOpenStarred && (
            <button
              type="button"
              onClick={onOpenStarred}
              title="View Starred Picks Follow-Up"
              aria-label={`View ${starredCount} starred predictions`}
              className="flat-press relative flex items-center gap-1.5 py-2 px-3 text-xs font-bold rounded-full whitespace-nowrap shrink-0 cursor-pointer bg-white border border-[#ECEEF2] text-[#111214] hover:border-[#111214]/30 transition-all shadow-xs"
            >
              <Star className={`w-3.5 h-3.5 ${starredCount > 0 ? 'fill-[#111214] text-[#111214]' : ''}`} />
              <span className="font-mono font-extrabold tabular-nums text-xs">
                {starredCount}
              </span>
              {starredCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-[#D6FA3B] ring-1 ring-[#111214]/20" />
              )}
            </button>
          )}

          {onFocusSearch && (
            <button
              type="button"
              onClick={onFocusSearch}
              title="Search matches"
              aria-label="Search matches"
              className="flat-press w-9 h-9 rounded-full bg-white border border-[#ECEEF2] text-[#111214] hover:border-[#111214]/30 flex items-center justify-center cursor-pointer shadow-xs"
            >
              <Search className="w-4 h-4" />
            </button>
          )}

          {currentUser ? (
            <div className="flex items-center gap-2 bg-white border border-[#ECEEF2] rounded-full pl-1.5 pr-2.5 py-1 shadow-xs">
              {currentUser.photoURL ? (
                <img
                  src={currentUser.photoURL}
                  alt={currentUser.displayName || 'User'}
                  className="w-6 h-6 rounded-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="w-6 h-6 rounded-full bg-[#111214] flex items-center justify-center">
                  <UserIcon className="w-3.5 h-3.5 text-[#D6FA3B]" />
                </span>
              )}
              <span className="text-xs text-[#111214] font-semibold hidden xl:inline truncate max-w-[90px]">
                {currentUser.displayName?.split(' ')[0] || 'Account'}
              </span>
              <button
                onClick={handleLogout}
                title="Sign Out"
                className="p-1 text-[#7A7F87] hover:text-[#EF4444] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              onClick={handleLogin}
              disabled={isLoggingIn}
              title="Sign In with Google"
              className="flat-press flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] rounded-full cursor-pointer whitespace-nowrap transition-colors"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{isLoggingIn ? 'Signing in...' : 'Sign In'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};

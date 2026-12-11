import React, { useState, useEffect } from 'react';
import {
  LogOut,
  User as UserIcon,
  Star,
  Home,
  Search,
  Receipt,
  Link2,
  ScanSearch,
  Wallet,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, loginWithGoogle, logoutUser } from '../services/firebase';
import { MascotIcon } from './SportsVisuals';

const CartoonPersonIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    {/* Friendly rounded cartoon head */}
    <circle cx="12" cy="7.8" r="4.2" fill="currentColor" />
    {/* Subtle cartoon hair tuft for playful character */}
    <path
      d="M9.6 4.2c.8-1 2.2-1.4 3.5-.9.6.2 1.1.6 1.5 1.1"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
    {/* Plump rounded torso/shoulders bust */}
    <path
      d="M4.6 19.6c0-3.55 3.31-6.1 7.4-6.1s7.4 2.55 7.4 6.1c0 .99-.81 1.8-1.8 1.8H6.4c-.99 0-1.8-.81-1.8-1.8Z"
      fill="currentColor"
    />
  </svg>
);

export type AppTab =
  | 'matches'
  | 'tracker'
  | 'analyzer'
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
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, user => {
      setCurrentUser(user);
    });
    return () => unsubscribe();
  }, []);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      await loginWithGoogle();
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/unauthorized-domain') {
        setAuthError('Add this domain in Firebase Auth → Authorized Domains.');
        console.error('Google login error:', err);
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Pop-up blocked by browser. Allow pop-ups for this site and try again.');
        console.warn('Google sign-in popup was blocked by the browser.');
      } else if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request'
      ) {
        // User dismissed or superseded the sign-in popup
      } else {
        setAuthError('Google sign-in unavailable right now.');
        console.error('Google login error:', err);
      }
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

  const dockItems: {
    id: AppTab;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'matches', label: 'Matches', mobileLabel: 'Matches', icon: Home },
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
  ];

  const activeDockIndex = Math.max(
    0,
    dockItems.findIndex(item => item.id === activeTab)
  );

  // Mobile Layout: Clean Top Sticky Header (Row 1: Brand + Starred/Auth; Row 2: Top Navigation Capsule with Sliding Active Pill)
  if (isMobile) {
    return (
      <header className="sticky top-0 z-40 bg-[#E8ECF1]/95 backdrop-blur-md border-b border-[#DCE1EA]">
        <div className="px-3.5 h-12 flex items-center justify-between gap-2">
          {/* Left: Mascot + Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('matches')}
            aria-label="Go to Matches Home"
            className="flex items-center gap-2 min-w-0 shrink-0 cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-[#111214]"
          >
            <MascotIcon size="sm" className="border-[#DCE1EA] shadow-xs" />
            <span className="font-sport text-base font-extrabold tracking-tight text-[#111214] whitespace-nowrap">
              kickedge
            </span>
          </button>

          {/* Right: Starred Shortcut + Profile/Sign In */}
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenStarred && (
              <button
                type="button"
                onClick={onOpenStarred}
                aria-label={`View ${starredCount} starred picks`}
                title="Starred Picks"
                className="flat-press relative w-9 h-9 rounded-full bg-white border border-[#DCE1EA] text-[#111214] flex items-center justify-center shadow-[0_2px_8px_rgba(17,18,20,0.05)] cursor-pointer"
              >
                <Star className={`w-4 h-4 ${starredCount > 0 ? 'fill-[#111214] text-[#111214]' : ''}`} />
                {starredCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#D6FA3B] text-[#111214] border border-white font-mono text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                    {starredCount}
                  </span>
                )}
              </button>
            )}

            {currentUser ? (
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Sign Out"
                title="Sign Out"
                className="flat-press h-9 rounded-full bg-white border border-[#DCE1EA] pl-1 pr-2.5 flex items-center gap-1.5 cursor-pointer shadow-[0_2px_8px_rgba(17,18,20,0.05)] hover:border-[#EF4444]/40 group"
              >
                <span className="w-7 h-7 rounded-full overflow-hidden bg-[#111214] flex items-center justify-center shrink-0">
                  {currentUser.photoURL ? (
                    <img
                      src={currentUser.photoURL}
                      alt={currentUser.displayName || 'Account'}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <UserIcon className="w-3.5 h-3.5 text-[#D6FA3B]" />
                  )}
                </span>
                <LogOut className="w-3.5 h-3.5 text-[#7A7F87] group-hover:text-[#EF4444] transition-colors shrink-0" />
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
                <CartoonPersonIcon className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* Row 2: Top Navigation Bar with Smooth Sliding Lime Pill */}
        <div className="px-3 pb-2.5">
          <nav
            aria-label="Mobile Navigation"
            role="tablist"
            className="mobile-top-nav max-w-lg mx-auto"
          >
            <div className="mobile-top-nav-track">
              <div
                aria-hidden="true"
                className="mobile-top-nav-pill"
                style={{ transform: `translate3d(${activeDockIndex * 100}%, 0, 0)` }}
              />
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
                    className={`mobile-top-nav-item ${isActive ? 'is-active' : ''}`}
                  >
                    <div className="relative flex items-center justify-center">
                      <Icon className="w-3.5 h-3.5" />
                      {item.badge !== undefined && (
                        <span
                          className={`absolute -top-1.5 -right-2.5 min-w-[14px] h-[14px] px-1 rounded-full font-mono text-[8px] font-extrabold flex items-center justify-center tabular-nums transition-colors duration-200 ${
                            isActive
                              ? 'bg-[#111214] text-[#D6FA3B]'
                              : 'bg-[#D6FA3B] text-[#111214]'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] font-bold leading-none tracking-tight whitespace-nowrap">
                      {item.mobileLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
        </div>

        {authError && (
          <div className="px-3 pb-2">
            <div className="max-w-md mx-auto flex items-center justify-between gap-2 bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-[11px] font-medium px-3 py-1.5 rounded-xl">
              <span>{authError}</span>
              <button
                type="button"
                onClick={() => setAuthError(null)}
                className="font-bold underline cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </header>
    );
  }

  // Desktop Top Sticky Bar
  return (
    <header className="border-b border-[#DCE1EA] bg-[#E8ECF1]/95 backdrop-blur-md sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Left: Mascot + Brand Wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('matches')}
            className="whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-[#111214]"
          >
            <MascotIcon size="sm" className="border-[#DCE1EA] shadow-xs" />
            <span className="font-sport text-lg font-extrabold tracking-tight text-[#111214]">
              kickedge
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
              aria-label="Sign In with Google"
              title="Sign In with Google"
              className="group flat-press flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] rounded-full cursor-pointer whitespace-nowrap transition-colors"
            >
              <CartoonPersonIcon className="w-4 h-4 text-[#D6FA3B] group-hover:text-[#111214]" />
              <span className="hidden xl:inline">{isLoggingIn ? 'Signing in...' : 'Sign In'}</span>
            </button>
          )}
        </div>
      </div>
      {authError && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-2">
          <div className="flex items-center justify-between gap-2 bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-xs font-medium px-3 py-1.5 rounded-xl">
            <span>{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              className="text-[11px] font-bold underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </header>
  );
};

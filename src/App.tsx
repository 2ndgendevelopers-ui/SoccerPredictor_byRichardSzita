import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Header, type AppTab } from './components/Header';
import { IntroSplash } from './components/IntroSplash';
import { MatchExplorer } from './components/MatchExplorer';
import { MobileMatchDashboard } from './components/MobileMatchDashboard';
import { SlipBuilder } from './components/SlipBuilder';
import { BetSlipAnalyzer } from './components/BetSlipAnalyzer';
import { PlatformTracker } from './components/PlatformTracker';
import { SoccerDataHub } from './components/SoccerDataHub';
import { MatchMarketsModal } from './components/MatchMarketsModal';
import { AdCampaignStudio } from './components/AdCampaignStudio';
import { useDeviceDetection } from './hooks/useDeviceDetection';
import { testFirestoreConnection } from './services/firebase';
import type {
  Match,
  Team,
  SoccerDataSyncResult,
  SlipLeg,
  TrackerLedger,
} from './types/predictor';
import {
  createEmptyLedger,
  getTodayIsoDate,
  reconcileTrackerLedger,
  addSlipToLedger,
} from './utils/trackerEngine';
import matchesStatic from './data/matches.json';
import teamsStatic from './data/teams.json';

const TRACKER_LOCAL_KEY = 'soccer_predictor_won_lost_ledger_v1';

export default function App() {
  const { isMobile } = useDeviceDetection();
  const [showIntro, setShowIntro] = useState<boolean>(false);
  const [showAdStudio, setShowAdStudio] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('ads') === '1' || window.location.hash === '#ads';
  });
  const [activeTab, setActiveTab] = useState<AppTab>('matches');
  const [matches, setMatches] = useState<Match[]>(matchesStatic as Match[]);
  const [teams, setTeams] = useState<Team[]>(teamsStatic as Team[]);
  const [lastSync, setLastSync] = useState<SoccerDataSyncResult | null>(null);
  const [slipLegs, setSlipLegs] = useState<SlipLeg[]>([]);
  const [isSyncingLive, setIsSyncingLive] = useState<boolean>(false);
  const [globalExpandedMatch, setGlobalExpandedMatch] = useState<Match | null>(null);

  const [trackerLedger, setTrackerLedger] = useState<TrackerLedger>(() => {
    const initialMatches = matchesStatic as Match[];
    try {
      const raw = localStorage.getItem(TRACKER_LOCAL_KEY);
      if (raw) {
        return reconcileTrackerLedger(JSON.parse(raw) as TrackerLedger, initialMatches);
      }
    } catch {
      // Ignore storage errors
    }
    return reconcileTrackerLedger(createEmptyLedger(), initialMatches);
  });

  useEffect(() => {
    try {
      const compactLedger: TrackerLedger = {
        startDate: trackerLedger.startDate,
        lastUpdated: trackerLedger.lastUpdated,
        slips: trackerLedger.slips,
        picks: trackerLedger.picks.slice(0, 120),
      };
      localStorage.setItem(TRACKER_LOCAL_KEY, JSON.stringify(compactLedger));
    } catch {
      // Ignore storage quota errors
    }
  }, [trackerLedger]);

  const dashboardMatches = useMemo(() => {
    return matches.filter(
      m =>
        (!m.date || !m.date.startsWith('2024')) &&
        m.status !== 'FINISHED' &&
        m.realHomeGoals === null &&
        m.realAwayGoals === null
    );
  }, [matches]);

  const leagues = useMemo(() => {
    const counts: Record<string, number> = {};
    dashboardMatches.forEach(m => {
      counts[m.league] = (counts[m.league] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, matchesCount]) => ({ name, matchesCount }))
      .sort((a, b) => b.matchesCount - a.matchesCount);
  }, [dashboardMatches]);

  const refreshFromServer = useCallback(async () => {
    try {
      const todayStr = getTodayIsoDate();
      const [mRes, tRes, trkRes] = await Promise.all([
        fetch('/api/matches?limit=2500'),
        fetch('/api/teams'),
        fetch(`/api/tracker?clientDate=${encodeURIComponent(todayStr)}`),
      ]);

      let loadedMatches: Match[] = [];
      if (mRes.ok) {
        const mData = await mRes.json();
        if (mData && Array.isArray(mData.matches) && mData.matches.length > 0) {
          loadedMatches = mData.matches;
          setMatches(loadedMatches);
        }
      }
      if (tRes.ok) {
        const tData = await tRes.json();
        if (Array.isArray(tData) && tData.length > 0) {
          setTeams(tData);
        }
      }
      if (trkRes.ok) {
        const trkData = (await trkRes.json()) as TrackerLedger;
        if (trkData && Array.isArray(trkData.picks)) {
          setTrackerLedger(trkData);
        }
      }
      return loadedMatches;
    } catch {
      return [];
    }
  }, []);

  const hasAutoSyncedLiveRef = useRef(false);

  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  useEffect(() => {
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const todayStr = getTodayIsoDate();

    void refreshFromServer().then(loaded => {
      const hasTodayOrFuture = loaded.some(m => m.date >= todayStr);
      if (!hasTodayOrFuture) {
        retryTimer = setTimeout(() => {
          void refreshFromServer();
        }, 2500);
      }

      // Automatically sync live match results & tracker on first website load
      if (!hasAutoSyncedLiveRef.current) {
        hasAutoSyncedLiveRef.current = true;
        setTimeout(() => {
          void handleSyncLive();
        }, 500);
      }
    });

    return () => {
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [refreshFromServer]);

  const handleSyncComplete = (result: SoccerDataSyncResult & { tracker?: TrackerLedger }) => {
    setLastSync(result);
    if (Array.isArray(result.matches) && result.matches.length > 0) {
      setMatches(result.matches);
    }
    if (Array.isArray(result.teams) && result.teams.length > 0) {
      setTeams(result.teams);
    }
    if (result.tracker) {
      setTrackerLedger(result.tracker);
    } else if (Array.isArray(result.matches)) {
      setTrackerLedger(prev => reconcileTrackerLedger(prev, result.matches));
    }
  };

  const isSyncingLiveRef = useRef(false);

  const handleSyncLive = async () => {
    if (isSyncingLiveRef.current) return;
    isSyncingLiveRef.current = true;
    setIsSyncingLive(true);
    try {
      const res = await fetch('/api/soccerdata/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leagues: [
            'ENG-Premier League',
            'ESP-La Liga',
            'ITA-Serie A',
            'GER-Bundesliga',
            'FRA-Ligue 1',
          ],
          season: '2627',
          noCache: true,
          mergeWithArchive: true,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as SoccerDataSyncResult & { tracker?: TrackerLedger };
        handleSyncComplete(data);
      }
    } finally {
      isSyncingLiveRef.current = false;
      setIsSyncingLive(false);
    }
  };

  const lastTrackerAutoSyncRef = useRef<number>(0);
  useEffect(() => {
    if (activeTab === 'tracker') {
      const now = Date.now();
      // Auto-sync settled results and regrade predictions as soon as the user taps on the Won & Lost tab
      if (now - lastTrackerAutoSyncRef.current > 3000) {
        lastTrackerAutoSyncRef.current = now;
        void handleSyncLive();
      }
    }
  }, [activeTab]);

  const handleResetArchive = (resetMatches: Match[], resetTeams: Team[]) => {
    setLastSync(null);
    setMatches(resetMatches);
    setTeams(resetTeams);
  };

  const handleToggleLeg = (leg: SlipLeg) => {
    setSlipLegs(prev => {
      const existing = prev.find(l => l.matchId === leg.matchId);
      if (existing) {
        if (existing.market === leg.market) {
          return prev.filter(l => l.matchId !== leg.matchId);
        }
        return prev.map(l => (l.matchId === leg.matchId ? leg : l));
      }
      return [...prev, leg];
    });
  };

  const handleRemoveLeg = (matchId: string) => {
    setSlipLegs(prev => prev.filter(l => l.matchId !== matchId));
  };

  const handleClearSlip = () => setSlipLegs([]);
  const handleReplaceSlip = (legs: SlipLeg[]) => setSlipLegs(legs);

  const handleTrackSlip = async (slip: {
    mode: 'PARLAY' | 'SINGLES' | 'DOUBLES';
    stake: number;
    totalOdds: number;
    potentialPayout: number;
    legs: SlipLeg[];
  }) => {
    try {
      const res = await fetch('/api/tracker/slip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(slip),
      });
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }
      if (!res.ok || !data) {
        return { added: false, error: data?.error || 'Failed to track slip.' };
      }
      if (data.ledger) {
        setTrackerLedger(data.ledger);
      }
      return { added: true, skippedPastCount: data.skippedPastCount || 0 };
    } catch {
      const localRes = addSlipToLedger(trackerLedger, slip);
      if (!localRes.added) {
        return {
          added: false,
          error: 'Please add at least one valid match selection to record a slip.',
        };
      }
      setTrackerLedger(reconcileTrackerLedger(localRes.ledger, matches));
      return { added: true, skippedPastCount: localRes.skippedPastCount };
    }
  };

  const handleDeleteTrackedSlip = async (id: string) => {
    try {
      const res = await fetch(`/api/tracker/slip/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const updated = (await res.json()) as TrackerLedger;
        setTrackerLedger(updated);
        return;
      }
    } catch {
      // Fallback locally
    }
    setTrackerLedger(prev => ({
      ...prev,
      slips: prev.slips.filter(s => s.id !== id),
    }));
  };

  const handleResetTracker = async () => {
    try {
      const res = await fetch('/api/tracker/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientDate: getTodayIsoDate() }),
      });
      if (res.ok) {
        const updated = (await res.json()) as TrackerLedger;
        setTrackerLedger(updated);
        return;
      }
    } catch {
      // Fallback locally
    }
    setTrackerLedger(reconcileTrackerLedger(createEmptyLedger(getTodayIsoDate()), matches));
  };

  const trackerSummary = useMemo(() => {
    const lockPicks = trackerLedger.picks.filter(p => p.category === 'LOCK_PICK');
    return {
      won: lockPicks.filter(p => p.result === 'WON').length,
      lost: lockPicks.filter(p => p.result === 'LOST').length,
      pending: lockPicks.filter(p => p.result === 'PENDING').length,
    };
  }, [trackerLedger]);

  if (showIntro) {
    return <IntroSplash onEnterDashboard={() => setShowIntro(false)} />;
  }

  return (
    <div className="min-h-screen bg-[#0B0E08] text-white flex flex-col font-sans">
      <Header
        activeTab={activeTab}
        setActiveTab={tab => {
          setShowAdStudio(false);
          setActiveTab(tab);
        }}
        matchesCount={dashboardMatches.length}
        teamsCount={teams.length}
        isLiveSynced={
          Boolean(lastSync) ||
          trackerSummary.won + trackerSummary.lost + trackerSummary.pending > 0
        }
        slipLegsCount={slipLegs.length}
        trackerSummary={trackerSummary}
        isMobile={isMobile}
        isViewingAds={showAdStudio}
      />

      <main className={`flex-1 max-w-7xl w-full mx-auto ${isMobile ? 'px-4 py-4' : 'px-4 sm:px-6 lg:px-8 py-6'}`}>
        {showAdStudio ? (
          <AdCampaignStudio onBackToApp={() => setShowAdStudio(false)} />
        ) : (
          <>
            {activeTab === 'matches' &&
          (isMobile ? (
            <MobileMatchDashboard
              matches={dashboardMatches}
              allMatches={matches}
              teams={teams}
              leagues={leagues}
              slipLegs={slipLegs}
              onToggleLeg={handleToggleLeg}
              isSyncing={isSyncingLive}
            />
          ) : (
            <MatchExplorer
              matches={dashboardMatches}
              allMatches={matches}
              teams={teams}
              leagues={leagues}
              slipLegs={slipLegs}
              onToggleLeg={handleToggleLeg}
              isSyncing={isSyncingLive}
            />
          ))}

        {activeTab === 'analyzer' && (
          <BetSlipAnalyzer
            matches={matches}
            teams={teams}
            onImportToSlipBuilder={importedLegs => {
              setSlipLegs(importedLegs);
              setActiveTab('slip');
            }}
          />
        )}

        {activeTab === 'slip' && (
          <SlipBuilder
            matches={matches}
            leagues={leagues}
            slipLegs={slipLegs}
            onToggleLeg={handleToggleLeg}
            onRemoveLeg={handleRemoveLeg}
            onClearSlip={handleClearSlip}
            onReplaceSlip={handleReplaceSlip}
            onTrackSlip={handleTrackSlip}
            onOpenAnalyzer={() => setActiveTab('analyzer')}
          />
        )}

        {activeTab === 'tracker' && (
          <PlatformTracker
            ledger={trackerLedger}
            matches={matches}
            isSyncing={isSyncingLive}
            onSyncLive={handleSyncLive}
            onDeleteSlip={handleDeleteTrackedSlip}
            onResetTracker={handleResetTracker}
            onGoToSlipBuilder={() => setActiveTab('slip')}
            onOpenMatch={setGlobalExpandedMatch}
          />
        )}

        {activeTab === 'soccerdata' && (
          <SoccerDataHub
            matches={matches}
            lastSync={lastSync}
            onSyncComplete={handleSyncComplete}
            onResetArchive={handleResetArchive}
              onOpenMatch={setGlobalExpandedMatch}
            />
          )}
          </>
        )}
      </main>

      <footer className="border-t border-white/10 bg-[#090B06] mt-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#8E9587]">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-white">Soccer Predictor</span>
            <span aria-hidden="true">·</span>
            <span>Matchday Intelligence</span>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowAdStudio(prev => !prev);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="text-xs font-semibold text-[#C8CEC0] hover:text-[#AEFF00] transition-colors cursor-pointer"
          >
            {showAdStudio ? 'Back to Matches' : 'Campaign Ads'}
          </button>
        </div>
      </footer>

      <MatchMarketsModal
        match={globalExpandedMatch}
        allMatches={matches}
        teams={teams}
        slipLegs={slipLegs}
        onToggleLeg={handleToggleLeg}
        onClose={() => setGlobalExpandedMatch(null)}
      />
    </div>
  );
}

import React, { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from 'react';
import { Header, type AppTab } from './components/Header';
import { MatchExplorer } from './components/MatchExplorer';
import { MobileMatchDashboard } from './components/MobileMatchDashboard';
import { MascotIcon } from './components/SportsVisuals';
import { useDeviceDetection } from './hooks/useDeviceDetection';
import { PLAYER_DUEL_PHOTOS } from './utils/teamMedia';
import type {
  Match,
  Team,
  SoccerDataSyncResult,
  SlipLeg,
  TrackerLedger,
  PosterFixture,
  PreviousMeeting,
  StarredPick,
  StarredPickInput,
} from './types/predictor';
import type { TrackerMarketId } from './components/PlatformTracker';
import {
  TRACKER_MIN_DATE,
  createEmptyLedger,
  getTodayIsoDate,
  reconcileTrackerLedger,
  addSlipToLedger,
  createStarredPickFromInput,
  getStarredPickId,
  reconcileStarredPicks,
} from './utils/trackerEngine';

import { SlipBuilder } from './components/SlipBuilder';
import { BetSlipAnalyzer } from './components/BetSlipAnalyzer';
import { PlatformTracker } from './components/PlatformTracker';
import { MatchMarketsModal } from './components/MatchMarketsModal';
import { StakingPlannerTab } from './components/StakingPlannerTab';

import { LegalModal, LegalConsentGate, type LegalConsentRecord } from './components/LegalModal';
import { LEGAL_DOCUMENTS, LEGAL_VERSION, type LegalDocId } from './data/legalDocuments';

const TRACKER_LOCAL_KEY = 'soccer_predictor_won_lost_ledger_v1';
const LOCAL_STARRED_PICKS_KEY = 'soccer_predictor_starred_picks_v1';
const LEGAL_CONSENT_LOCAL_KEY = 'kickedge_legal_consent_v1';

const TabFallback: React.FC = () => (
  <div className="space-y-4 py-4" aria-label="Loading view">
    <div className="h-28 rounded-3xl bg-white border border-[#EAECEF] skeleton-shimmer" />
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div className="h-48 rounded-[28px] bg-white border border-[#EAECEF] skeleton-shimmer" />
      <div className="h-48 rounded-[28px] bg-white border border-[#EAECEF] skeleton-shimmer" />
      <div className="h-48 rounded-[28px] bg-white border border-[#EAECEF] skeleton-shimmer hidden md:block" />
    </div>
  </div>
);

const TAB_ORDER: AppTab[] = ['matches', 'slip', 'tracker', 'analyzer', 'staking'];

export default function App() {
  const { isMobile } = useDeviceDetection();
  const [activeTab, setActiveTabState] = useState<AppTab>('matches');
  const [tabDirection, setTabDirection] = useState<'forward' | 'backward' | 'none'>('none');

  const setActiveTab = useCallback((nextTab: AppTab) => {
    setActiveTabState(prevTab => {
      if (prevTab === nextTab) return prevTab;
      const prevIdx = TAB_ORDER.indexOf(prevTab);
      const nextIdx = TAB_ORDER.indexOf(nextTab);
      setTabDirection(nextIdx >= prevIdx ? 'forward' : 'backward');
      return nextTab;
    });
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const [matches, setMatches] = useState<Match[]>([]);
  const [previousScoresMap, setPreviousScoresMap] = useState<Record<string, PreviousMeeting[]>>({});
  const [teams, setTeams] = useState<Team[]>([]);
  const [posterFixtures, setPosterFixtures] = useState<PosterFixture[]>([]);
  const [lastSync, setLastSync] = useState<SoccerDataSyncResult | null>(null);
  const [slipLegs, setSlipLegs] = useState<SlipLeg[]>([]);
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(true);
  const [isSyncingLive, setIsSyncingLive] = useState<boolean>(false);
  const [globalExpandedMatch, setGlobalExpandedMatch] = useState<Match | null>(null);
  const [searchTriggerNonce, setSearchTriggerNonce] = useState(0);
  const [targetOddsFilter, setTargetOddsFilter] = useState<{
    odds: number;
    nonce: number;
  } | null>(null);

  const handleFocusSearch = useCallback(() => {
    setActiveTab('matches');
    setSearchTriggerNonce(n => n + 1);
  }, [setActiveTab]);

  const [legalConsent, setLegalConsent] = useState<LegalConsentRecord | null>(() => {
    try {
      const raw = localStorage.getItem(LEGAL_CONSENT_LOCAL_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<LegalConsentRecord>;
        if (parsed && parsed.version === LEGAL_VERSION && parsed.acceptedAt) {
          return {
            acceptedAt: parsed.acceptedAt,
            version: parsed.version,
            jurisdiction: 'ZM',
          };
        }
      }
    } catch {
      // Ignore storage errors
    }
    return null;
  });

  const [legalModalState, setLegalModalState] = useState<{
    isOpen: boolean;
    docId: LegalDocId;
  }>({ isOpen: false, docId: 'terms' });

  const handleOpenLegalDoc = useCallback((docId: LegalDocId) => {
    setLegalModalState({ isOpen: true, docId });
  }, []);

  const handleAcceptLegalConsent = useCallback(() => {
    const record: LegalConsentRecord = {
      acceptedAt: new Date().toISOString(),
      version: LEGAL_VERSION,
      jurisdiction: 'ZM',
    };
    setLegalConsent(record);
    try {
      localStorage.setItem(LEGAL_CONSENT_LOCAL_KEY, JSON.stringify(record));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const [trackerLedger, setTrackerLedger] = useState<TrackerLedger>(() => {
    try {
      const raw = localStorage.getItem(TRACKER_LOCAL_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TrackerLedger;
        const startDate =
          parsed.startDate && parsed.startDate >= TRACKER_MIN_DATE
            ? parsed.startDate
            : TRACKER_MIN_DATE;
        return {
          ...parsed,
          startDate,
          picks: Array.isArray(parsed.picks)
            ? parsed.picks.filter(p => Boolean(p.date) && p.date >= startDate)
            : [],
        };
      }
    } catch {
      // Ignore storage errors
    }
    return createEmptyLedger();
  });

  useEffect(() => {
    try {
      const startDate =
        trackerLedger.startDate && trackerLedger.startDate >= TRACKER_MIN_DATE
          ? trackerLedger.startDate
          : TRACKER_MIN_DATE;
      const compactLedger: TrackerLedger = {
        startDate,
        lastUpdated: trackerLedger.lastUpdated,
        slips: trackerLedger.slips,
        picks: trackerLedger.picks
          .filter(p => Boolean(p.date) && p.date >= startDate)
          .slice(0, 2500),
      };
      localStorage.setItem(TRACKER_LOCAL_KEY, JSON.stringify(compactLedger));
    } catch {
      // Ignore storage quota errors
    }
  }, [trackerLedger]);

  const [trackerFocusRequest, setTrackerFocusRequest] = useState<{
    market?: TrackerMarketId;
    viewTab?: 'PICKS' | 'STATS' | 'DIAGNOSTICS';
    nonce: number;
  } | null>(null);

  const [starredPicks, setStarredPicks] = useState<StarredPick[]>(() => {
    try {
      const raw = localStorage.getItem(LOCAL_STARRED_PICKS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.slice(0, 150) as StarredPick[];
        }
      }
    } catch {
      // Ignore storage errors
    }
    return [];
  });

  const starredPicksRef = useRef<StarredPick[]>(starredPicks);
  useEffect(() => {
    starredPicksRef.current = starredPicks;
    try {
      localStorage.setItem(
        LOCAL_STARRED_PICKS_KEY,
        JSON.stringify(starredPicks.slice(0, 150))
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [starredPicks]);

  const matchesWithHistory = useMemo(() => {
    const hasMap = Object.keys(previousScoresMap).length > 0;
    if (!hasMap) return matches;
    return matches.map(m => {
      const prev = previousScoresMap[m.id];
      return prev && prev.length > 0 ? { ...m, previousMeetings: prev } : m;
    });
  }, [matches, previousScoresMap]);

  // Exclude 2024 historical matches from frontend UI views while keeping full matches for ML engine
  const frontendMatches = useMemo(() => {
    return matchesWithHistory.filter(m => !m.date || m.date >= '2025-01-01');
  }, [matchesWithHistory]);

  const frontendMatchesRef = useRef<Match[]>(frontendMatches);
  useEffect(() => {
    frontendMatchesRef.current = frontendMatches;
  }, [frontendMatches]);

  // Auto-reconcile starred picks whenever match archive or live scores update
  useEffect(() => {
    if (frontendMatches.length === 0 || starredPicksRef.current.length === 0) {
      return;
    }
    const newlySettled: StarredPick[] = [];
    setStarredPicks(prev => {
      if (prev.length === 0) return prev;
      const reconciled = reconcileStarredPicks(prev, frontendMatches);
      const changed =
        reconciled.length !== prev.length ||
        reconciled.some((item, idx) => {
          const old = prev[idx];
          if (!old) return true;
          if (
            old.result === 'PENDING' &&
            item.result !== 'PENDING'
          ) {
            newlySettled.push(item);
          }
          return (
            item.id !== old.id ||
            item.result !== old.result ||
            item.realScore !== old.realScore ||
            item.matchStatus !== old.matchStatus ||
            item.kickoffIso !== old.kickoffIso
          );
        });
      return changed ? reconciled : prev;
    });

    if (newlySettled.length > 0) {
      void import('./services/firebase')
        .then(fb => {
          if (!fb.auth.currentUser) return;
          newlySettled.slice(0, 20).forEach(pick => {
            void fb.saveStarredPickToFirestore(pick);
          });
        })
        .catch(() => {
          // Ignore sync failures
        });
    }
  }, [frontendMatches]);

  // Merge & sync starred picks with Firestore when user signs in
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const timer = setTimeout(() => {
      void Promise.all([import('./services/firebase'), import('firebase/auth')])
        .then(([fbMod, authMod]) => {
          if (cancelled) return;
          unsubscribe = authMod.onAuthStateChanged(fbMod.auth, async user => {
            if (!user || cancelled) return;
            const remote = await fbMod.fetchUserStarredPicks();
            if (cancelled) return;

            const mergedMap = new Map<string, StarredPick>();
            remote.forEach(item => {
              mergedMap.set(item.id, item);
            });

            const toUpload: StarredPick[] = [];
            starredPicksRef.current.forEach(localItem => {
              const existing = mergedMap.get(localItem.id);
              if (!existing) {
                mergedMap.set(localItem.id, localItem);
                toUpload.push(localItem);
              } else if (
                existing.result === 'PENDING' &&
                localItem.result !== 'PENDING'
              ) {
                mergedMap.set(localItem.id, localItem);
                toUpload.push(localItem);
              }
            });

            const mergedList = reconcileStarredPicks(
              Array.from(mergedMap.values()),
              frontendMatchesRef.current
            );
            setStarredPicks(mergedList);

            toUpload.slice(0, 25).forEach(item => {
              void fbMod.saveStarredPickToFirestore(item);
            });
          });
        })
        .catch(() => {
          // Ignore auth initialization errors in restricted environments
        });
    }, 450);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (unsubscribe) unsubscribe();
    };
  }, []);

  const starredPickIds = useMemo(
    () => new Set(starredPicks.map(p => p.id)),
    [starredPicks]
  );

  const handleToggleStarPick = useCallback((input: StarredPickInput) => {
    const pickId = getStarredPickId(input.matchId, input.market);
    const exists = starredPicksRef.current.some(p => p.id === pickId);

    if (exists) {
      setStarredPicks(prev => prev.filter(p => p.id !== pickId));
      void import('./services/firebase')
        .then(fb => fb.deleteStarredPickFromFirestore(input.matchId, input.market))
        .catch(() => {});
      return;
    }

    const created = createStarredPickFromInput(input);
    const [reconciledSingle] = reconcileStarredPicks(
      [created],
      frontendMatchesRef.current
    );
    const finalPick = reconciledSingle || created;

    setStarredPicks(prev => {
      const next = [finalPick, ...prev.filter(p => p.id !== pickId)];
      next.sort(
        (a, b) =>
          (b.kickoffIso || b.date).localeCompare(a.kickoffIso || a.date) ||
          b.starredAt.localeCompare(a.starredAt) ||
          a.id.localeCompare(b.id)
      );
      return next.slice(0, 150);
    });

    void import('./services/firebase')
      .then(fb => fb.saveStarredPickToFirestore(finalPick))
      .catch(() => {});
  }, []);

  const handleRemoveStarredPick = useCallback((pickId: string) => {
    const found = starredPicksRef.current.find(p => p.id === pickId);
    setStarredPicks(prev => prev.filter(p => p.id !== pickId));
    if (found) {
      void import('./services/firebase')
        .then(fb => fb.deleteStarredPickFromFirestore(found.matchId, found.market))
        .catch(() => {});
    }
  }, []);

  const handleClearAllStarredPicks = useCallback(() => {
    const previous = starredPicksRef.current;
    setStarredPicks([]);
    try {
      localStorage.removeItem(LOCAL_STARRED_PICKS_KEY);
    } catch {
      // Ignore storage errors
    }
    if (previous.length > 0) {
      void import('./services/firebase')
        .then(fb => {
          if (!fb.auth.currentUser) return;
          void Promise.all(
            previous.map(p => fb.deleteStarredPickFromFirestore(p.matchId, p.market))
          );
        })
        .catch(() => {});
    }
  }, []);

  const handleOpenStarredTracker = useCallback(() => {
    setTrackerFocusRequest(prev => ({
      market: 'STARRED',
      viewTab: 'PICKS',
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    setActiveTab('tracker');
  }, []);

  const handleOpenDiagnostics = useCallback(() => {
    setTrackerFocusRequest(prev => ({
      viewTab: 'DIAGNOSTICS',
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    setActiveTab('tracker');
  }, [setActiveTab]);

  const dashboardMatches = useMemo(() => {
    const active = frontendMatches.filter(
      m =>
        m.status !== 'FINISHED' &&
        m.realHomeGoals === null &&
        m.realAwayGoals === null
    );
    return [...active].sort((a, b) => {
      const probA = Math.max(a.probabilities?.homeWin ?? 0, a.probabilities?.draw ?? 0, a.probabilities?.awayWin ?? 0);
      const probB = Math.max(b.probabilities?.homeWin ?? 0, b.probabilities?.draw ?? 0, b.probabilities?.awayWin ?? 0);
      if (probB !== probA) return probB - probA;
      return (a.date || '').localeCompare(b.date || '');
    });
  }, [frontendMatches]);

  const leagues = useMemo(() => {
    const counts: Record<string, number> = {};
    dashboardMatches.forEach(m => {
      counts[m.league] = (counts[m.league] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, matchesCount]) => ({ name, matchesCount }))
      .sort((a, b) => b.matchesCount - a.matchesCount);
  }, [dashboardMatches]);

  const fetchWithTimeout = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit, timeoutMs = 6500): Promise<Response> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetch(input, { ...init, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    },
    []
  );

  const mergeServerTrackerLedger = useCallback(
    (serverLedger: TrackerLedger, currentMatches: Match[]) => {
      setTrackerLedger(prev => {
        const slipMap = new Map<string, (typeof prev.slips)[number]>();
        for (const s of prev.slips || []) {
          slipMap.set(s.id, s);
        }
        for (const s of serverLedger.slips || []) {
          slipMap.set(s.id, s);
        }
        const merged: TrackerLedger = {
          ...serverLedger,
          slips: Array.from(slipMap.values()),
        };
        return currentMatches.length > 0 ? reconcileTrackerLedger(merged, currentMatches) : merged;
      });
    },
    []
  );

  const refreshPreviousScores = useCallback(async () => {
    try {
      const res = await fetchWithTimeout('/api/matches/previous-scores', { cache: 'no-store' }, 8000);
      if (res.ok) {
        const data = (await res.json()) as { byMatchId?: Record<string, PreviousMeeting[]> };
        if (data?.byMatchId && typeof data.byMatchId === 'object') {
          setPreviousScoresMap(data.byMatchId);
        }
      }
    } catch {
      // Non-fatal: modal still performs direct H2H lookup on demand
    }
  }, [fetchWithTimeout]);

  const refreshFromServer = useCallback(async (onlyActive = false) => {
    try {
      const todayStr = getTodayIsoDate();
      const matchesUrl = onlyActive
        ? '/api/matches?excludeFinished=true&limit=300'
        : '/api/matches?limit=3500';

      const [mRes, tRes, trkRes] = await Promise.all([
        fetchWithTimeout(matchesUrl, undefined, 7000),
        onlyActive ? Promise.resolve(null) : fetchWithTimeout('/api/teams', undefined, 7000),
        fetchWithTimeout(`/api/tracker?clientDate=${encodeURIComponent(todayStr)}`, undefined, 7000),
      ]);

      let loadedMatches: Match[] = [];
      if (mRes.ok) {
        const mData = await mRes.json();
        if (mData && Array.isArray(mData.matches) && mData.matches.length > 0) {
          loadedMatches = mData.matches;
          setMatches(loadedMatches);
        }
      }
      if (tRes && tRes.ok) {
        const tData = await tRes.json();
        if (Array.isArray(tData) && tData.length > 0) {
          setTeams(tData);
        }
      }
      if (trkRes.ok) {
        const trkData = (await trkRes.json()) as TrackerLedger;
        if (trkData && Array.isArray(trkData.picks)) {
          mergeServerTrackerLedger(trkData, loadedMatches);
        }
      }
      void refreshPreviousScores();
      return loadedMatches;
    } catch {
      return [];
    }
  }, [fetchWithTimeout, mergeServerTrackerLedger, refreshPreviousScores]);

  const hasHydratedFullArchiveRef = useRef(false);
  const inFlightSyncRef = useRef<{ promise: Promise<void>; includeHistory: boolean } | null>(null);

  const handleSyncLive = useCallback(
    async (forceNoCache = false, includeHistory = forceNoCache) => {
      const existing = inFlightSyncRef.current;
      if (existing) {
        if (!includeHistory || existing.includeHistory) {
          return existing.promise;
        }
        await existing.promise;
      }

      let run: Promise<void> | null = null;
      run = (async () => {
        setIsSyncingLive(true);
        try {
          const res = await fetchWithTimeout(
            '/api/soccerdata/sync',
            {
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
                noCache: forceNoCache,
                mergeWithArchive: true,
                includeHistory,
              }),
            },
            9500
          );
          if (res.ok) {
            const data = (await res.json()) as SoccerDataSyncResult & { tracker?: TrackerLedger };
            setLastSync(data);
            const nextMatches = Array.isArray(data.matches) ? data.matches : [];
            if (nextMatches.length > 0) {
              setMatches(nextMatches);
            }
            if (Array.isArray(data.teams) && data.teams.length > 0) {
              setTeams(data.teams);
            }
            if (data.tracker) {
              mergeServerTrackerLedger(data.tracker, nextMatches);
            } else if (nextMatches.length > 0) {
              setTrackerLedger(prev => reconcileTrackerLedger(prev, nextMatches));
            }
            void refreshPreviousScores();
          }
        } catch {
          // Non-fatal: app stays functional with bundled archive & cached fixtures
        } finally {
          if (inFlightSyncRef.current?.promise === run) {
            inFlightSyncRef.current = null;
          }
          setIsSyncingLive(false);
        }
      })();

      inFlightSyncRef.current = { promise: run, includeHistory };
      return run;
    },
    [fetchWithTimeout, mergeServerTrackerLedger]
  );

  useEffect(() => {
    let cancelled = false;
    const todayStr = getTodayIsoDate();

    const preloadImages = (urls: string[]) => {
      const unique = Array.from(new Set(urls.filter(Boolean))).slice(0, 8);
      if (unique.length === 0) return Promise.resolve();
      const loaders = unique.map(
        src =>
          new Promise<void>(resolve => {
            const img = new Image();
            img.referrerPolicy = 'no-referrer';
            img.onload = () => resolve();
            img.onerror = () => resolve();
            img.src = src;
          })
      );
      const cap = new Promise<void>(resolve => setTimeout(resolve, 1800));
      return Promise.race([Promise.all(loaders).then(() => undefined), cap]);
    };

    const bootApp = async () => {
      try {
        const [loadedMatches, posterRes] = await Promise.all([
          refreshFromServer(false),
          fetchWithTimeout('/api/posters/upcoming', undefined, 6000)
            .then(r => (r.ok ? r.json() : null))
            .catch(() => null),
        ]);

        if (cancelled) return;
        hasHydratedFullArchiveRef.current = true;

        const initialPosters: PosterFixture[] =
          posterRes && Array.isArray(posterRes.fixtures) ? posterRes.fixtures : [];

        if (initialPosters.length > 0) {
          setPosterFixtures(initialPosters);
        }

        const firstPoster = initialPosters[0];
        await preloadImages([
          PLAYER_DUEL_PHOTOS[0]?.url || '',
          firstPoster?.homeTeam?.crest || '',
          firstPoster?.awayTeam?.crest || '',
        ]);

        const hasTodayOrFuture = loadedMatches.some(m => m.date >= todayStr);
        if (!hasTodayOrFuture) {
          // Run live sync with a short 2.5s splash grace cap so Vercel cold starts never hang the UI
          const syncPromise = handleSyncLive(false).then(async () => {
            if (!cancelled && initialPosters.length === 0) {
              const retryPoster = await fetchWithTimeout('/api/posters/upcoming', undefined, 5000)
                .then(r => (r.ok ? r.json() : null))
                .catch(() => null);
              if (!cancelled && retryPoster && Array.isArray(retryPoster.fixtures) && retryPoster.fixtures.length > 0) {
                setPosterFixtures(retryPoster.fixtures);
              }
            }
          });
          await Promise.race([
            syncPromise,
            new Promise<void>(resolve => setTimeout(resolve, 2500)),
          ]);
        }
      } finally {
        if (!cancelled) {
          setIsInitialLoading(false);
        }
      }
    };

    void bootApp();

    return () => {
      cancelled = true;
    };
  }, [refreshFromServer, handleSyncLive, fetchWithTimeout]);

  const lastTrackerAutoSyncRef = useRef<number>(0);
  useEffect(() => {
    if (activeTab === 'tracker') {
      const now = Date.now();
      // Respect server cache when switching tabs while ensuring historical 26/27 match results are included
      if (now - lastTrackerAutoSyncRef.current > 60000) {
        lastTrackerAutoSyncRef.current = now;
        void handleSyncLive(false, true);
      }
    }
  }, [activeTab, handleSyncLive]);

  // Ensure full archive & teams are loaded immediately if user opens secondary tabs early
  useEffect(() => {
    if (activeTab !== 'matches' && !hasHydratedFullArchiveRef.current) {
      hasHydratedFullArchiveRef.current = true;
      void refreshFromServer(false);
    }
  }, [activeTab, refreshFromServer]);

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

  const handleRemoveLeg = (matchId: string, market?: string) => {
    setSlipLegs(prev =>
      prev.filter(l => !(l.matchId === matchId && (!market || l.market === market)))
    );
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

  const handleResetTracker = async (customStartDate?: string) => {
    const startDate =
      customStartDate && customStartDate >= TRACKER_MIN_DATE
        ? customStartDate
        : getTodayIsoDate();
    try {
      const res = await fetch('/api/tracker/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientDate: startDate, startDate }),
      });
      if (res.ok) {
        const updated = (await res.json()) as TrackerLedger;
        setTrackerLedger(updated);
        return;
      }
    } catch {
      // Fallback locally
    }
    setTrackerLedger(reconcileTrackerLedger(createEmptyLedger(startDate), matches));
  };

  const trackerSummary = useMemo(() => {
    const startDate =
      trackerLedger.startDate && trackerLedger.startDate >= TRACKER_MIN_DATE
        ? trackerLedger.startDate
        : TRACKER_MIN_DATE;
    const lockPicks = trackerLedger.picks.filter(
      p => p.category === 'LOCK_PICK' && Boolean(p.date) && p.date >= startDate
    );
    return {
      won: lockPicks.filter(p => p.result === 'WON').length,
      lost: lockPicks.filter(p => p.result === 'LOST').length,
      pending: lockPicks.filter(p => p.result === 'PENDING').length,
    };
  }, [trackerLedger]);

  if (isInitialLoading) {
    return (
      <div
        className="relative min-h-screen bg-[#05080B] text-white flex flex-col items-center justify-center px-6 font-sans overflow-hidden"
        aria-busy="true"
        aria-label="Loading kickedge"
      >
        <img
          src="/assets/aistudio/splash_bg.jpeg"
          alt="Football pitch corner with ball"
          decoding="sync"
          fetchPriority="high"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-75 pointer-events-none select-none"
        />
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#05080B]/85 via-[#05080B]/50 to-[#05080B]/40 pointer-events-none"
          aria-hidden="true"
        />
        <div className="relative z-10 flex flex-col items-center text-center gap-5 max-w-sm">
          <div className="relative flex items-center justify-center">
            <span
              className="absolute inset-0 rounded-2xl border border-[#D6FA3B]/60 animate-logo-ripple pointer-events-none"
              aria-hidden="true"
            />
            <MascotIcon size="lg" className="relative z-10 shadow-2xl animate-logo-pulse border-[#D6FA3B]/35" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-sport text-2xl font-bold tracking-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
              kickedge
            </h1>
            <p className="text-xs text-[#E2E8F0] drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)]">
              Loading matches, odds, and predictions...
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#E8ECF1] text-[#111214] flex flex-col font-sans">
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        matchesCount={dashboardMatches.length}
        teamsCount={teams.length}
        isLiveSynced={
          Boolean(lastSync) ||
          trackerSummary.won + trackerSummary.lost + trackerSummary.pending > 0
        }
        slipLegsCount={slipLegs.length}
        trackerSummary={trackerSummary}
        isMobile={isMobile}
        starredCount={starredPicks.length}
        onOpenStarred={handleOpenStarredTracker}
        onFocusSearch={handleFocusSearch}
      />

      <main className={`flex-1 max-w-7xl w-full mx-auto ${isMobile ? 'px-3.5 pt-3.5 pb-8' : 'px-4 sm:px-6 lg:px-8 py-6'}`}>
        <div
          key={activeTab}
          className={
            tabDirection === 'forward'
              ? 'animate-tab-forward'
              : tabDirection === 'backward'
              ? 'animate-tab-backward'
              : ''
          }
        >
        <Suspense fallback={<TabFallback />}>
          {activeTab === 'matches' &&
            (isMobile ? (
              <MobileMatchDashboard
                matches={dashboardMatches}
                allMatches={matchesWithHistory}
                teams={teams}
                leagues={leagues}
                posterFixtures={posterFixtures}
                slipLegs={slipLegs}
                onToggleLeg={handleToggleLeg}
                isSyncing={isSyncingLive}
                starredPickIds={starredPickIds}
                starredCount={starredPicks.length}
                onToggleStarPick={handleToggleStarPick}
                onOpenStarredTracker={handleOpenStarredTracker}
                searchTriggerNonce={searchTriggerNonce}
                targetOddsFilter={targetOddsFilter}
                onClearTargetOddsFilter={() => setTargetOddsFilter(null)}
              />
            ) : (
              <MatchExplorer
                matches={dashboardMatches}
                allMatches={matchesWithHistory}
                teams={teams}
                leagues={leagues}
                posterFixtures={posterFixtures}
                slipLegs={slipLegs}
                onToggleLeg={handleToggleLeg}
                isSyncing={isSyncingLive}
                starredPickIds={starredPickIds}
                starredCount={starredPicks.length}
                onToggleStarPick={handleToggleStarPick}
                onOpenStarredTracker={handleOpenStarredTracker}
                searchTriggerNonce={searchTriggerNonce}
                targetOddsFilter={targetOddsFilter}
                onClearTargetOddsFilter={() => setTargetOddsFilter(null)}
              />
            ))}

          {activeTab === 'analyzer' && (
            <BetSlipAnalyzer
              matches={frontendMatches}
              teams={teams}
              onImportToSlipBuilder={importedLegs => {
                setSlipLegs(importedLegs);
                setActiveTab('slip');
              }}
            />
          )}

          {activeTab === 'slip' && (
            <SlipBuilder
              matches={frontendMatches}
              leagues={leagues}
              slipLegs={slipLegs}
              onToggleLeg={handleToggleLeg}
              onRemoveLeg={handleRemoveLeg}
              onClearSlip={handleClearSlip}
              onReplaceSlip={handleReplaceSlip}
              onTrackSlip={handleTrackSlip}
              onOpenAnalyzer={() => setActiveTab('analyzer')}
              starredPickIds={starredPickIds}
              onToggleStarPick={handleToggleStarPick}
            />
          )}

          {activeTab === 'tracker' && (
            <PlatformTracker
              ledger={trackerLedger}
              matches={frontendMatches}
              isSyncing={isSyncingLive}
              onSyncLive={() => handleSyncLive(false, true)}
              onDeleteSlip={handleDeleteTrackedSlip}
              onResetTracker={handleResetTracker}
              onGoToSlipBuilder={() => setActiveTab('slip')}
              onOpenMatch={setGlobalExpandedMatch}
              starredPicks={starredPicks}
              starredPickIds={starredPickIds}
              onToggleStarPick={handleToggleStarPick}
              onRemoveStarredPick={handleRemoveStarredPick}
              onClearStarredPicks={handleClearAllStarredPicks}
              focusMarketRequest={trackerFocusRequest}
            />
          )}

          {activeTab === 'staking' && (
            <StakingPlannerTab
              matches={frontendMatches}
              onFindPicksNearOdds={targetOdds => {
                setTargetOddsFilter({ odds: targetOdds, nonce: Date.now() });
                setActiveTab('matches');
              }}
              onOpenMatchesTab={() => setActiveTab('matches')}
            />
          )}
        </Suspense>
        </div>
      </main>

      <footer className="border-t border-[#DCE1EA] bg-white mt-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs text-[#6B7280]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-sport font-extrabold text-[#111214]">kickedge</span>
            <span aria-hidden="true">·</span>
            <span>18+ Analytics Only (Not a Bookmaker)</span>
            <span aria-hidden="true">·</span>
            <span>Use at Your Own Risk · Republic of Zambia</span>
          </div>

          <nav aria-label="Legal Documents" className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
            {LEGAL_DOCUMENTS.map(doc => (
              <button
                key={doc.id}
                type="button"
                onClick={() => handleOpenLegalDoc(doc.id)}
                className="text-xs font-semibold text-[#4B5563] hover:text-[#111214] underline underline-offset-2 cursor-pointer transition-colors"
              >
                {doc.tabLabel}
              </button>
            ))}
            <button
              type="button"
              onClick={handleOpenDiagnostics}
              className="text-xs font-semibold text-[#6B7280] hover:text-[#111214] underline underline-offset-2 cursor-pointer transition-colors"
            >
              Model Diagnostics
            </button>
          </nav>
        </div>
      </footer>

      {globalExpandedMatch && (
        <Suspense fallback={null}>
          <MatchMarketsModal
            match={globalExpandedMatch}
            allMatches={matchesWithHistory}
            teams={teams}
            slipLegs={slipLegs}
            onToggleLeg={handleToggleLeg}
            onClose={() => setGlobalExpandedMatch(null)}
            starredPickIds={starredPickIds}
            onToggleStarPick={handleToggleStarPick}
          />
        </Suspense>
      )}

      <LegalConsentGate
        isOpen={!legalConsent && !legalModalState.isOpen}
        onAccept={handleAcceptLegalConsent}
        onReadDocument={handleOpenLegalDoc}
      />

      <LegalModal
        isOpen={legalModalState.isOpen}
        activeDoc={legalModalState.docId}
        onSelectDoc={docId => setLegalModalState({ isOpen: true, docId })}
        onClose={() => setLegalModalState(prev => ({ ...prev, isOpen: false }))}
        consentRecord={legalConsent}
        onAcceptConsent={handleAcceptLegalConsent}
      />
    </div>
  );
}

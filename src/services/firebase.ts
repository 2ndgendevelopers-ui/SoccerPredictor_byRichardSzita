import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  getDocFromServer,
  collection,
  addDoc,
  query,
  where,
  limit,
  getDocs,
  deleteDoc,
  updateDoc,
  initializeFirestore,
  setLogLevel,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AnalystContextOverride,
  ReliabilityBin,
  StarredPick,
  StakingPlan,
} from '../types/predictor';

// Silence internal Firestore SDK connectivity warnings in sandboxed preview environments
setLogLevel('silent');

const app = initializeApp(firebaseConfig);

let firestoreInstance;
try {
  firestoreInstance = initializeFirestore(
    app,
    {
      experimentalForceLongPolling: true,
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  firestoreInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = firestoreInstance;
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

const LOCAL_ANALYST_CTX_KEY = 'soccer_predictor_analyst_context_v1';
const LOCAL_CALIBRATION_KEY = 'soccer_predictor_calibration_runs_v1';
const LOCAL_STARRED_PICKS_KEY = 'soccer_predictor_starred_picks_v1';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationType = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const errMessage = error instanceof Error ? error.message : String(error);
  const currentUser = auth.currentUser;

  const errorInfo: FirestoreErrorInfo = {
    error: errMessage,
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map(p => ({
          providerId: p.providerId,
          email: p.email,
        })) ?? [],
    },
  };

  console.error('Firestore Error:', JSON.stringify(errorInfo));
  return errorInfo;
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Connection check timeout')), 3000)
    );
    await Promise.race([
      getDocFromServer(doc(db, 'test', 'connection')),
      timeoutPromise,
    ]);
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (
      msg.includes('permission-denied') ||
      msg.includes('not-found') ||
      msg.includes('Missing or insufficient permissions')
    ) {
      return true;
    }
    return false;
  }
}

function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'match';
}

// Auth helpers
export async function loginWithGoogle(): Promise<User> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const user = result.user;

    const userDocRef = doc(db, 'users', user.uid);
    const existingSnap = await getDoc(userDocRef).catch(() => null);
    const createdAt =
      existingSnap && existingSnap.exists() && typeof existingSnap.data()?.createdAt === 'string'
        ? existingSnap.data().createdAt
        : new Date().toISOString();

    await setDoc(
      userDocRef,
      {
        uid: user.uid,
        email: (user.email || '').slice(0, 255),
        displayName: (user.displayName || 'Soccer Fan').slice(0, 100),
        photoURL: (user.photoURL || '').slice(0, 500),
        createdAt,
      },
      { merge: true }
    );

    return user;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `users/${auth.currentUser?.uid || 'unknown'}`
    );
    throw error;
  }
}

export async function logoutUser(): Promise<void> {
  try {
    await signOut(auth);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'auth/logout');
    throw error;
  }
}

// Saved Bet Slips Firestore helpers
export async function saveBetSlipToFirestore(slip: {
  title: string;
  legs: unknown[];
  totalOdds: number;
  stake: number;
  potentialPayout: number;
}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Must be signed in to save bet slips.');

  try {
    const docRef = await addDoc(collection(db, 'savedSlips'), {
      uid: user.uid,
      title: slip.title.slice(0, 100),
      legs: slip.legs.slice(0, 30),
      totalOdds: slip.totalOdds,
      stake: slip.stake,
      potentialPayout: slip.potentialPayout,
      status: 'pending',
      createdAt: new Date().toISOString(),
    });
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'savedSlips');
    throw error;
  }
}

export async function fetchUserSavedSlips() {
  const user = auth.currentUser;
  if (!user) return [];

  try {
    const q = query(
      collection(db, 'savedSlips'),
      where('uid', '==', user.uid),
      limit(50)
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'savedSlips');
    return [];
  }
}

export async function deleteSavedSlipFromFirestore(slipId: string) {
  try {
    await deleteDoc(doc(db, 'savedSlips', slipId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `savedSlips/${slipId}`);
    throw error;
  }
}

export async function updateSlipStatusInFirestore(
  slipId: string,
  status: 'won' | 'lost' | 'pending'
) {
  try {
    await updateDoc(doc(db, 'savedSlips', slipId), { status });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `savedSlips/${slipId}`);
    throw error;
  }
}

// Local JSON cache fallback + Firestore persistence for Pillar B Analyst Context
function readLocalAnalystContextMap(): Record<string, AnalystContextOverride> {
  try {
    const raw = localStorage.getItem(LOCAL_ANALYST_CTX_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, AnalystContextOverride>;
  } catch {
    return {};
  }
}

function writeLocalAnalystContextMap(map: Record<string, AnalystContextOverride>) {
  try {
    localStorage.setItem(LOCAL_ANALYST_CTX_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota issues
  }
}

export async function saveAnalystContextOverride(
  override: AnalystContextOverride
): Promise<{ persistedTo: 'firestore' | 'local-cache' }> {
  const safeMatchId = sanitizeDocId(override.matchId);
  const nowIso = new Date().toISOString();
  const normalized: AnalystContextOverride = {
    ...override,
    matchId: safeMatchId,
    homeRestDays:
      typeof override.homeRestDays === 'number'
        ? Math.max(1, Math.min(30, Math.round(override.homeRestDays)))
        : null,
    awayRestDays:
      typeof override.awayRestDays === 'number'
        ? Math.max(1, Math.min(30, Math.round(override.awayRestDays)))
        : null,
    homeTravelFatigue: Math.max(0, Math.min(1, Number(override.homeTravelFatigue) || 0)),
    awayTravelFatigue: Math.max(0, Math.min(1, Number(override.awayTravelFatigue) || 0)),
    analystNote: (override.analystNote || '').slice(0, 500),
    updatedAt: nowIso,
  };

  // Always keep local JSON fallback synced
  const localMap = readLocalAnalystContextMap();
  localMap[override.matchId] = normalized;
  writeLocalAnalystContextMap(localMap);

  const user = auth.currentUser;
  if (!user) {
    return { persistedTo: 'local-cache' };
  }

  const contextDocId = `${sanitizeDocId(user.uid)}_${safeMatchId}`.slice(0, 128);
  const docPath = `analystContext/${contextDocId}`;
  try {
    await setDoc(doc(db, 'analystContext', contextDocId), {
      uid: user.uid,
      matchId: safeMatchId,
      homeRestDays: normalized.homeRestDays ?? null,
      awayRestDays: normalized.awayRestDays ?? null,
      homeTravelFatigue: normalized.homeTravelFatigue,
      awayTravelFatigue: normalized.awayTravelFatigue,
      homeMissingStriker: Boolean(normalized.homeMissingStriker),
      homeMissingMidfield: Boolean(normalized.homeMissingMidfield),
      homeMissingDefense: Boolean(normalized.homeMissingDefense),
      homeMissingGk: Boolean(normalized.homeMissingGk),
      awayMissingStriker: Boolean(normalized.awayMissingStriker),
      awayMissingMidfield: Boolean(normalized.awayMissingMidfield),
      awayMissingDefense: Boolean(normalized.awayMissingDefense),
      awayMissingGk: Boolean(normalized.awayMissingGk),
      stakes: normalized.stakes,
      openingOddsHome:
        typeof normalized.openingOddsHome === 'number' && normalized.openingOddsHome >= 1.01
          ? normalized.openingOddsHome
          : null,
      openingOddsDraw:
        typeof normalized.openingOddsDraw === 'number' && normalized.openingOddsDraw >= 1.01
          ? normalized.openingOddsDraw
          : null,
      openingOddsAway:
        typeof normalized.openingOddsAway === 'number' && normalized.openingOddsAway >= 1.01
          ? normalized.openingOddsAway
          : null,
      analystNote: normalized.analystNote ?? '',
      updatedAt: nowIso,
    });
    return { persistedTo: 'firestore' };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
    return { persistedTo: 'local-cache' };
  }
}

export async function loadAnalystContextOverride(
  matchId: string
): Promise<AnalystContextOverride | null> {
  const user = auth.currentUser;
  const safeMatchId = sanitizeDocId(matchId);

  if (user) {
    const contextDocId = `${sanitizeDocId(user.uid)}_${safeMatchId}`.slice(0, 128);
    try {
      const snap = await getDoc(doc(db, 'analystContext', contextDocId));
      if (snap.exists()) {
        return { ...(snap.data() as AnalystContextOverride), matchId };
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `analystContext/${contextDocId}`);
    }
  }

  const localMap = readLocalAnalystContextMap();
  return localMap[matchId] || localMap[safeMatchId] || null;
}

export interface CalibrationSnapshotRecord {
  id?: string;
  splitDate: string;
  trainMatchesCount: number;
  validationMatchesCount: number;
  brierScore: number;
  logLoss: number;
  accuracy1X2Pct: number;
  rho: number;
  reliabilityBins: ReliabilityBin[];
  createdAt: string;
  source?: 'firestore' | 'local-cache';
}

export async function saveCalibrationSnapshot(
  snapshot: Omit<CalibrationSnapshotRecord, 'createdAt' | 'id' | 'source'>
): Promise<{ persistedTo: 'firestore' | 'local-cache' }> {
  const createdAt = new Date().toISOString();
  const record: CalibrationSnapshotRecord = {
    ...snapshot,
    reliabilityBins: snapshot.reliabilityBins.slice(0, 10),
    createdAt,
  };

  try {
    const raw = localStorage.getItem(LOCAL_CALIBRATION_KEY);
    const existingList = raw ? (JSON.parse(raw) as CalibrationSnapshotRecord[]) : [];
    const updated = [{ ...record, source: 'local-cache' as const }, ...existingList].slice(0, 10);
    localStorage.setItem(LOCAL_CALIBRATION_KEY, JSON.stringify(updated));
  } catch {
    // Ignore quota issues
  }

  const user = auth.currentUser;
  if (!user) {
    return { persistedTo: 'local-cache' };
  }

  try {
    await addDoc(collection(db, 'calibrationRuns'), {
      uid: user.uid,
      splitDate: record.splitDate.slice(0, 32),
      trainMatchesCount: record.trainMatchesCount,
      validationMatchesCount: record.validationMatchesCount,
      brierScore: record.brierScore,
      logLoss: record.logLoss,
      accuracy1X2Pct: record.accuracy1X2Pct,
      rho: record.rho,
      reliabilityBins: record.reliabilityBins,
      createdAt,
    });
    return { persistedTo: 'firestore' };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'calibrationRuns');
    return { persistedTo: 'local-cache' };
  }
}

export async function fetchCalibrationSnapshots(): Promise<CalibrationSnapshotRecord[]> {
  const user = auth.currentUser;
  if (user) {
    try {
      const q = query(
        collection(db, 'calibrationRuns'),
        where('uid', '==', user.uid),
        limit(10)
      );
      const snap = await getDocs(q);
      if (!snap.empty) {
        return snap.docs
          .map(d => ({
            id: d.id,
            ...(d.data() as Omit<CalibrationSnapshotRecord, 'id'>),
            source: 'firestore' as const,
          }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'calibrationRuns');
    }
  }

  try {
    const raw = localStorage.getItem(LOCAL_CALIBRATION_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as CalibrationSnapshotRecord[];
  } catch {
    return [];
  }
}

// Starred Predictions: LocalStorage + Firestore persistence for next-day follow-up
function buildStarDocId(uid: string, matchId: string, market: string): string {
  const safeUid = sanitizeDocId(uid).slice(0, 32);
  const safeMatch = sanitizeDocId(matchId).slice(0, 56);
  const safeMarket = sanitizeDocId(market).slice(0, 34);
  return `${safeUid}_${safeMatch}__${safeMarket}`.slice(0, 128);
}

export function readLocalStarredPicks(): StarredPick[] {
  try {
    const raw = localStorage.getItem(LOCAL_STARRED_PICKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StarredPick[]) : [];
  } catch {
    return [];
  }
}

export function writeLocalStarredPicks(picks: StarredPick[]): void {
  try {
    localStorage.setItem(LOCAL_STARRED_PICKS_KEY, JSON.stringify(picks.slice(0, 150)));
  } catch {
    // Ignore storage quota issues
  }
}

export async function fetchUserStarredPicks(): Promise<StarredPick[]> {
  const user = auth.currentUser;
  if (!user) return [];

  try {
    const q = query(
      collection(db, 'starredPicks'),
      where('uid', '==', user.uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => {
      const data = d.data() as Record<string, unknown>;
      const matchId = String(data.matchId || '');
      const market = String(data.market || 'HOME_WIN');
      const pickId = String(data.pickId || `${matchId}__${market}`);
      return {
        id: pickId,
        matchId,
        date: String(data.date || ''),
        kickoffIso: typeof data.kickoffIso === 'string' ? data.kickoffIso : undefined,
        league: String(data.league || ''),
        homeTeam: String(data.homeTeam || ''),
        awayTeam: String(data.awayTeam || ''),
        market,
        label: String(data.label || market),
        odds: typeof data.odds === 'number' ? data.odds : 1.9,
        modelProb: typeof data.modelProb === 'number' ? data.modelProb : 50,
        reason: typeof data.reason === 'string' ? data.reason : undefined,
        safetyTier:
          data.safetyTier === 'ULTRA_LOCK' ||
          data.safetyTier === 'BANKER' ||
          data.safetyTier === 'SOLID'
            ? data.safetyTier
            : undefined,
        result:
          data.result === 'WON' || data.result === 'LOST' || data.result === 'PENDING'
            ? data.result
            : 'PENDING',
        matchStatus:
          data.matchStatus === 'FINISHED' || data.matchStatus === 'UPCOMING'
            ? data.matchStatus
            : undefined,
        realHomeGoals:
          typeof data.realHomeGoals === 'number' ? data.realHomeGoals : null,
        realAwayGoals:
          typeof data.realAwayGoals === 'number' ? data.realAwayGoals : null,
        realScore: typeof data.realScore === 'string' ? data.realScore : null,
        starredAt: String(data.starredAt || new Date().toISOString()),
        settledAt: typeof data.settledAt === 'string' ? data.settledAt : undefined,
      } satisfies StarredPick;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'starredPicks');
    return [];
  }
}

export async function saveStarredPickToFirestore(
  pick: StarredPick
): Promise<{ persistedTo: 'firestore' | 'local-cache' }> {
  const user = auth.currentUser;
  if (!user) return { persistedTo: 'local-cache' };

  const starDocId = buildStarDocId(user.uid, pick.matchId, pick.market);
  const docPath = `starredPicks/${starDocId}`;
  const safeOdds = Number.isFinite(pick.odds)
    ? Math.max(1, Math.min(1000, Math.round(pick.odds * 100) / 100))
    : 1.9;
  const safeProb = Number.isFinite(pick.modelProb)
    ? Math.max(0, Math.min(100, Math.round(pick.modelProb * 10) / 10))
    : 50;

  try {
    await setDoc(doc(db, 'starredPicks', starDocId), {
      uid: user.uid,
      pickId: String(pick.id).slice(0, 128),
      matchId: String(pick.matchId).slice(0, 128),
      date: String(pick.date || '').slice(0, 32) || new Date().toISOString().slice(0, 10),
      kickoffIso: pick.kickoffIso ? String(pick.kickoffIso).slice(0, 50) : null,
      league: String(pick.league || 'League').slice(0, 100),
      homeTeam: String(pick.homeTeam || 'Home').slice(0, 100),
      awayTeam: String(pick.awayTeam || 'Away').slice(0, 100),
      market: String(pick.market).slice(0, 64),
      label: String(pick.label || pick.market).slice(0, 140),
      odds: safeOdds,
      modelProb: safeProb,
      reason: pick.reason ? String(pick.reason).slice(0, 400) : null,
      safetyTier: pick.safetyTier ?? null,
      result: pick.result,
      matchStatus: pick.matchStatus ?? null,
      realHomeGoals:
        typeof pick.realHomeGoals === 'number'
          ? Math.max(0, Math.min(50, pick.realHomeGoals))
          : null,
      realAwayGoals:
        typeof pick.realAwayGoals === 'number'
          ? Math.max(0, Math.min(50, pick.realAwayGoals))
          : null,
      realScore: pick.realScore ? String(pick.realScore).slice(0, 20) : null,
      starredAt: String(pick.starredAt || new Date().toISOString()).slice(0, 50),
      settledAt: pick.settledAt ? String(pick.settledAt).slice(0, 50) : null,
    });
    return { persistedTo: 'firestore' };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
    return { persistedTo: 'local-cache' };
  }
}

export async function deleteStarredPickFromFirestore(
  matchId: string,
  market: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;

  const starDocId = buildStarDocId(user.uid, matchId, market);
  const docPath = `starredPicks/${starDocId}`;
  try {
    await deleteDoc(doc(db, 'starredPicks', starDocId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

// Staking Plans Firestore Persistence
export async function fetchUserStakingPlans(): Promise<StakingPlan[]> {
  const user = auth.currentUser;
  if (!user) return [];

  try {
    const q = query(
      collection(db, 'stakingPlans'),
      where('uid', '==', user.uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: String(data.id || d.id),
        name: String(data.name || 'Staking Plan'),
        startingStake: typeof data.startingStake === 'number' ? data.startingStake : 10,
        targetOdds: typeof data.targetOdds === 'number' ? data.targetOdds : 2.0,
        durationDays: typeof data.durationDays === 'number' ? data.durationDays : 10,
        skimPercent: typeof data.skimPercent === 'number' ? data.skimPercent : 25,
        skimStartDay: typeof data.skimStartDay === 'number' ? data.skimStartDay : 3,
        createdAt: String(data.createdAt || new Date().toISOString()),
        updatedAt: String(data.updatedAt || new Date().toISOString()),
      } satisfies StakingPlan;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'stakingPlans');
    return [];
  }
}

export async function saveStakingPlanToFirestore(
  plan: StakingPlan
): Promise<{ persistedTo: 'firestore' | 'local-cache' }> {
  const user = auth.currentUser;
  if (!user) return { persistedTo: 'local-cache' };

  const planId = sanitizeDocId(plan.id).slice(0, 64);
  const docPath = `stakingPlans/${planId}`;
  const nowIso = new Date().toISOString();

  try {
    await setDoc(doc(db, 'stakingPlans', planId), {
      id: planId,
      uid: user.uid,
      name: String(plan.name || 'Plan').slice(0, 100),
      startingStake: Math.max(0.1, Number(plan.startingStake) || 10),
      targetOdds: Math.max(1.01, Number(plan.targetOdds) || 2.0),
      durationDays: Math.max(3, Math.min(30, Number(plan.durationDays) || 10)),
      skimPercent: Math.max(0, Math.min(100, Number(plan.skimPercent) || 25)),
      skimStartDay: Math.max(1, Math.min(30, Number(plan.skimStartDay) || 3)),
      createdAt: String(plan.createdAt || nowIso).slice(0, 50),
      updatedAt: String(nowIso).slice(0, 50),
    });
    return { persistedTo: 'firestore' };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
    return { persistedTo: 'local-cache' };
  }
}

export async function deleteStakingPlanFromFirestore(planId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;

  const safePlanId = sanitizeDocId(planId).slice(0, 64);
  const docPath = `stakingPlans/${safePlanId}`;
  try {
    await deleteDoc(doc(db, 'stakingPlans', safePlanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

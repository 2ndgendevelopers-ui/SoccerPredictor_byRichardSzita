import crypto from 'node:crypto';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { LEAGUE_DICT } from './soccerdata/config.ts';
import {
  fetchDiagnosticHistoryAcrossLeagues,
  getLatestCachedTrainingHistory,
  type TaggedHistoryRecord,
} from './soccerdata/pipeline.ts';
import {
  buildFullDiagnosticsOverview,
  runControlledModelComparison,
  type FullDiagnosticsOverview,
  type ModelVersionComparisonRow,
} from '../utils/diagnosticsEngine.ts';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const DEFAULT_ADMIN_EMAILS = ['2ndgendevelopers@gmail.com'];
const DIAGNOSTICS_TTL_MS = 20 * 60 * 1000;

interface CachedCerts {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let cachedGoogleCerts: CachedCerts | null = null;
let inFlightCertFetch: Promise<Record<string, string>> | null = null;

export function getAllowedAdminEmails(): Set<string> {
  const raw = process.env.ADMIN_EMAILS?.trim();
  const list = raw
    ? raw
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean)
    : DEFAULT_ADMIN_EMAILS;
  return new Set(list.length > 0 ? list : DEFAULT_ADMIN_EMAILS);
}

function base64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedGoogleCerts && now < cachedGoogleCerts.expiresAtMs) {
    return cachedGoogleCerts.certs;
  }
  if (inFlightCertFetch) {
    return inFlightCertFetch;
  }

  inFlightCertFetch = (async () => {
    const res = await fetch(GOOGLE_CERTS_URL, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch Google Firebase public certificates (${res.status})`);
    }
    const certs = (await res.json()) as Record<string, string>;
    const cc = res.headers.get('cache-control') || '';
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.max(60, parseInt(maxAgeMatch[1], 10)) : 3600;
    cachedGoogleCerts = {
      certs,
      expiresAtMs: Date.now() + maxAgeSec * 1000,
    };
    return certs;
  })().finally(() => {
    inFlightCertFetch = null;
  });

  return inFlightCertFetch;
}

export interface VerifiedAdminResult {
  ok: true;
  uid: string;
  email: string;
}

export interface RejectedAdminResult {
  ok: false;
  status: 401 | 403;
  error: string;
}

export async function verifyFirebaseAdminBearer(
  authHeader: string | undefined
): Promise<VerifiedAdminResult | RejectedAdminResult> {
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Authentication required. Sign in with an admin account.' };
  }

  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: 'Malformed Firebase authentication token.' };
  }

  let header: { alg?: string; kid?: string };
  let payload: {
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };
  try {
    header = JSON.parse(base64UrlToBuffer(parts[0]).toString('utf8'));
    payload = JSON.parse(base64UrlToBuffer(parts[1]).toString('utf8'));
  } catch {
    return { ok: false, status: 401, error: 'Unable to parse authentication token.' };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return { ok: false, status: 401, error: 'Unsupported token algorithm or missing key ID.' };
  }

  const projectId = firebaseConfig.projectId;
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    (typeof payload.iat === 'number' && payload.iat > nowSec + 300)
  ) {
    return { ok: false, status: 401, error: 'Firebase session token is expired or invalid for this project.' };
  }

  let certs: Record<string, string>;
  try {
    certs = await fetchGooglePublicCerts(false);
    if (!certs[header.kid]) {
      certs = await fetchGooglePublicCerts(true);
    }
  } catch (err) {
    console.warn('Cert lookup error during Firebase token verify:', err);
    return { ok: false, status: 401, error: 'Unable to verify authentication signature right now.' };
  }

  const certPem = certs[header.kid];
  if (!certPem) {
    return { ok: false, status: 401, error: 'Unrecognized Firebase signing key ID.' };
  }

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const signatureBuf = base64UrlToBuffer(parts[2]);
    const validSig = verifier.verify(certPem, signatureBuf);
    if (!validSig) {
      return { ok: false, status: 401, error: 'Invalid Firebase token signature.' };
    }
  } catch {
    return { ok: false, status: 401, error: 'Token signature verification failed.' };
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email || payload.email_verified !== true) {
    return { ok: false, status: 403, error: 'Verified email address required for diagnostics access.' };
  }

  const allowedAdmins = getAllowedAdminEmails();
  if (!allowedAdmins.has(email)) {
    return {
      ok: false,
      status: 403,
      error: 'Restricted: Model diagnostics are accessible to authorized admin accounts only.',
    };
  }

  return { ok: true, uid: payload.sub, email };
}

interface CacheBucket<T> {
  data: T;
  expiresAt: number;
}

const overviewCache = new Map<string, CacheBucket<{
  overview: FullDiagnosticsOverview;
  dataSource: 'live-multi-season' | 'cached-training-fallback';
}>>();
const inFlightOverview = new Map<string, Promise<{
  overview: FullDiagnosticsOverview;
  dataSource: 'live-multi-season' | 'cached-training-fallback';
}>>();

const compareCache = new Map<string, CacheBucket<{
  generatedAt: string;
  dataSource: 'live-multi-season' | 'cached-training-fallback';
  seasons: string[];
  leaguesCount: number;
  comparisons: ModelVersionComparisonRow[];
}>>();
const inFlightCompare = new Map<string, Promise<{
  generatedAt: string;
  dataSource: 'live-multi-season' | 'cached-training-fallback';
  seasons: string[];
  leaguesCount: number;
  comparisons: ModelVersionComparisonRow[];
}>>();

export function normalizeDiagnosticsScope(input?: {
  seasons?: string[];
  leagues?: string[];
}): { seasons: string[]; leagueKeys: string[]; cacheKey: string } {
  const validSeasons = (input?.seasons || ['2425', '2526', '2627'])
    .map(s => s.trim())
    .filter(s => /^\d{4}$/.test(s));
  const seasons = validSeasons.length > 0 ? Array.from(new Set(validSeasons)).sort() : ['2425', '2526', '2627'];

  const allLeagueKeys = LEAGUE_DICT.map(l => l.key);
  const validLeagues = (input?.leagues || [])
    .map(l => l.trim())
    .filter(l => allLeagueKeys.includes(l));
  const leagueKeys = validLeagues.length > 0 ? Array.from(new Set(validLeagues)).sort() : allLeagueKeys;

  const cacheKey = `${seasons.join(',')}|${leagueKeys.length === allLeagueKeys.length ? 'ALL' : leagueKeys.join(',')}`;
  return { seasons, leagueKeys, cacheKey };
}

async function resolveDiagnosticHistory(
  seasons: string[],
  leagueKeys: string[]
): Promise<{ history: TaggedHistoryRecord[]; dataSource: 'live-multi-season' | 'cached-training-fallback' }> {
  const liveHistory = await fetchDiagnosticHistoryAcrossLeagues({
    seasons,
    leagueKeys,
  });
  if (liveHistory.length > 0) {
    return { history: liveHistory, dataSource: 'live-multi-season' };
  }

  const cachedHistory = getLatestCachedTrainingHistory();
  if (cachedHistory.length > 0) {
    return { history: cachedHistory, dataSource: 'cached-training-fallback' };
  }

  return { history: [], dataSource: 'cached-training-fallback' };
}

export async function getCachedDiagnosticsOverview(options?: {
  seasons?: string[];
  leagues?: string[];
  refresh?: boolean;
}) {
  const { seasons, leagueKeys, cacheKey } = normalizeDiagnosticsScope(options);

  if (!options?.refresh) {
    const hit = overviewCache.get(cacheKey);
    if (hit && Date.now() < hit.expiresAt) {
      return { ...hit.data, fromCache: true };
    }
  } else {
    overviewCache.delete(cacheKey);
  }

  const existing = inFlightOverview.get(cacheKey);
  if (existing) {
    const res = await existing;
    return { ...res, fromCache: true };
  }

  const promise = (async () => {
    const { history, dataSource } = await resolveDiagnosticHistory(seasons, leagueKeys);
    const overview = buildFullDiagnosticsOverview(history, {
      evalSeasons: seasons,
      targetLeagueKeys: leagueKeys,
      refitStepDays: 4,
    });
    const payload = { overview, dataSource };
    if (history.length > 0) {
      overviewCache.set(cacheKey, {
        data: payload,
        expiresAt: Date.now() + DIAGNOSTICS_TTL_MS,
      });
    }
    return payload;
  })().finally(() => {
    inFlightOverview.delete(cacheKey);
  });

  inFlightOverview.set(cacheKey, promise);
  const res = await promise;
  return { ...res, fromCache: false };
}

export async function getCachedModelComparison(options?: {
  seasons?: string[];
  leagues?: string[];
  refresh?: boolean;
}) {
  const { seasons, leagueKeys, cacheKey } = normalizeDiagnosticsScope(options);

  if (!options?.refresh) {
    const hit = compareCache.get(cacheKey);
    if (hit && Date.now() < hit.expiresAt) {
      return { ...hit.data, fromCache: true };
    }
  } else {
    compareCache.delete(cacheKey);
  }

  const existing = inFlightCompare.get(cacheKey);
  if (existing) {
    const res = await existing;
    return { ...res, fromCache: true };
  }

  const promise = (async () => {
    const { history, dataSource } = await resolveDiagnosticHistory(seasons, leagueKeys);
    const comparisons = runControlledModelComparison(history, {
      evalSeasons: seasons,
      targetLeagueKeys: leagueKeys,
      refitStepDays: 7,
      versions: [
        'part1_active',
        'pre_part1_baseline',
        'independent_poisson',
        'temp_scaled_walkforward',
      ],
    });
    const payload = {
      generatedAt: new Date().toISOString(),
      dataSource,
      seasons,
      leaguesCount: leagueKeys.length,
      comparisons,
    };
    if (history.length > 0) {
      compareCache.set(cacheKey, {
        data: payload,
        expiresAt: Date.now() + DIAGNOSTICS_TTL_MS,
      });
    }
    return payload;
  })().finally(() => {
    inFlightCompare.delete(cacheKey);
  });

  inFlightCompare.set(cacheKey, promise);
  const res = await promise;
  return { ...res, fromCache: false };
}

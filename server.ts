import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';
import serverless from 'serverless-http';
import matchesStatic from './src/data/matches.json' with { type: 'json' };
import teamsStatic from './src/data/teams.json' with { type: 'json' };
import { simulateMatch, runBacktest } from './src/utils/predictionEngine.ts';
import {
  analyzeMatchThreePillars,
  createDefaultContextOverride,
  runTimeSplitCalibration,
} from './src/utils/threePillarEngine.ts';
import { generateAnalystBrief } from './src/services/analystBriefService.ts';
import { LEAGUE_DICT, getTeamMappings, addTeamMapping, standardizeTeamName } from './src/services/soccerdata/config.ts';
import { soccerDataCache } from './src/services/soccerdata/cache.ts';
import {
  syncSoccerData,
  getLatestTrainedMleModel,
  getLatestH2HForPair,
} from './src/services/soccerdata/pipeline.ts';
import { predictMatchWithMle } from './src/utils/dixonColesMle.ts';
import {
  getH2HMapForMatches,
  getMatchH2HAndRecent,
} from './src/services/soccerdata/h2hService.ts';
import { generateSlipSuggestionsWithGemini } from './src/services/slipSuggestionService.ts';
import {
  TRACKER_MIN_DATE,
  createEmptyLedger,
  reconcileTrackerLedger,
  addSlipToLedger,
} from './src/utils/trackerEngine.ts';
import { fetchUpcomingPosterFixtures } from './src/services/footballDataService.ts';
import { getCombinedDuelPhotos } from './src/services/mediaPhotoService.ts';
import {
  analyzeBetSlipImage,
  evaluateMissingLegsWithGemini,
  evaluateLiveContextWithGrounding,
} from './src/services/betSlipAnalyzerService.ts';
import {
  extractReadableGeminiError,
  getGeminiErrorStatus,
} from './src/services/geminiClient.ts';
import {
  verifyFirebaseAdminBearer,
  getCachedDiagnosticsOverview,
  getCachedModelComparison,
} from './src/services/diagnosticsServerService.ts';
import type {
  AnalystContextOverride,
  Match,
  Team,
  SimulationParams,
  BacktestParams,
  SlipLeg,
  ThreePillarMatchAnalysis,
  TrackerLedger,
} from './src/types/predictor.ts';

const currentDir = (() => {
  try {
    const metaUrl = (import.meta as { url?: string })?.url;
    if (metaUrl) return path.dirname(fileURLToPath(metaUrl));
  } catch {
    // Fallback if import.meta is empty or unavailable in CJS bundles
  }
  return process.cwd();
})();

const app = express();
app.disable('x-powered-by');
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const isProd = process.env.NODE_ENV === 'production';

const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map(o => o.trim()).filter(Boolean)
  : null;
app.use(
  cors(
    allowedOrigins && allowedOrigins.length > 0
      ? { origin: allowedOrigins }
      : undefined
  )
);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Netlify & Serverless path normalization middleware: map functions path to /api
app.use((req, _res, next) => {
  const originalUrl = req.url || '';
  if (originalUrl.startsWith('/.netlify/functions/api')) {
    req.url = originalUrl.replace(/^\/\.netlify\/functions\/api/, '/api');
    if (!req.url.startsWith('/api')) {
      req.url = '/api' + (req.url.startsWith('/') ? req.url : '/' + req.url);
    }
  } else if (originalUrl.startsWith('/.netlify/functions/')) {
    req.url = originalUrl.replace(/^\/\.netlify\/functions\/[^/?#]+/, '/api');
  } else if (
    (process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) &&
    !req.url.startsWith('/api')
  ) {
    req.url = '/api' + (req.url.startsWith('/') ? req.url : '/' + req.url);
  }
  next();
});

// Secure Bet Slip Analyzer Vision API endpoint (accepts base64 PNG/JPG/WEBP up to 5MB binary ~7MB base64)
app.post(
  '/api/bet-slip/analyze',
  express.json({ limit: '8mb' }),
  async (req, res) => {
    try {
      const body = req.body as { imageBase64?: unknown; mimeType?: unknown } | undefined;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ error: 'Invalid request payload.' });
      }

      const result = await analyzeBetSlipImage({
        imageBase64: body.imageBase64,
        mimeType: body.mimeType,
      });

      return res.json(result);
    } catch (error: unknown) {
      const errObj = error as { statusCode?: number; status?: number; message?: string };
      const status = getGeminiErrorStatus(error) ?? 500;
      const safeStatus = status >= 400 && status < 600 ? status : 500;
      const logFn = safeStatus === 429 || safeStatus === 503 ? console.warn : console.error;
      logFn('Bet slip analysis failed:', errObj?.message || error);

      if (safeStatus === 400 || safeStatus === 413 || safeStatus === 503) {
        return res.status(safeStatus).json({
          error: extractReadableGeminiError(error, 'Unable to process bet slip image.'),
        });
      }
      if (safeStatus === 429) {
        return res.status(429).json({ error: 'Vision analysis rate limit reached. Please wait a moment and try again.' });
      }
      return res.status(500).json({ error: 'Failed to analyze bet slip image.' });
    }
  }
);

app.use(express.json({ limit: '512kb' }));

// Gemini fallback ONLY for bet slip legs whose games are unavailable in Predictor ML
app.post('/api/bet-slip/optimize-missing', async (req, res) => {
  try {
    const body = req.body as { legs?: unknown } | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid request payload.' });
    }
    const assessments = await evaluateMissingLegsWithGemini(body.legs);
    return res.json({ assessments });
  } catch (error: unknown) {
    const errObj = error as { statusCode?: number; status?: number; message?: string };
    const status = getGeminiErrorStatus(error) ?? 500;
    const safeStatus = status >= 400 && status < 600 ? status : 500;
    const logFn = safeStatus === 429 || safeStatus === 503 ? console.warn : console.error;
    logFn('Missing-leg Gemini evaluation failed:', errObj?.message || error);

    if (safeStatus === 400 || safeStatus === 503) {
      return res.status(safeStatus).json({
        error: extractReadableGeminiError(error, 'Unable to evaluate missing fixtures.'),
      });
    }
    if (safeStatus === 429) {
      return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment and try again.' });
    }
    return res.status(500).json({ error: 'Failed to evaluate missing fixtures with AI.' });
  }
});

// Live Google Search Grounding (30% context weight) for Predictor ML bet slip legs (70% ML base)
app.post('/api/bet-slip/ground-context', async (req, res) => {
  try {
    const body = req.body as { legs?: unknown } | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid request payload.' });
    }
    const assessments = await evaluateLiveContextWithGrounding(body.legs);
    return res.json({ assessments });
  } catch (error: unknown) {
    const errObj = error as { statusCode?: number; status?: number; message?: string };
    const status = getGeminiErrorStatus(error) ?? 500;
    const safeStatus = status >= 400 && status < 600 ? status : 500;
    const logFn = safeStatus === 429 || safeStatus === 503 ? console.warn : console.error;
    logFn('Bet slip Search Grounding failed:', errObj?.message || error);

    if (safeStatus === 400 || safeStatus === 503) {
      return res.status(safeStatus).json({
        error: extractReadableGeminiError(error, 'Unable to fetch live search context.'),
      });
    }
    if (safeStatus === 429) {
      return res.status(429).json({ error: 'Search grounding rate limit reached. Please wait a moment and try again.' });
    }
    return res.status(500).json({ error: 'Failed to fetch live search context for bet slip legs.' });
  }
});

// Gemini AI Slip Advisor & Team/Leg Suggestions
app.post('/api/bet-slip/suggest', async (req, res) => {
  try {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid request payload.' });
    }
    const h2hMap = await getH2HMapForMatches(activeMatches, activeMatches).catch(() => ({}));
    const result = await generateSlipSuggestionsWithGemini(
      {
        goal: typeof body.goal === 'string' ? body.goal : undefined,
        preferredTeams: Array.isArray(body.preferredTeams)
          ? (body.preferredTeams as string[])
          : undefined,
        riskStyle:
          body.riskStyle === 'SAFE' || body.riskStyle === 'BALANCED' || body.riskStyle === 'VALUE'
            ? body.riskStyle
            : 'SAFE',
        currentLegMatchIds: Array.isArray(body.currentLegMatchIds)
          ? (body.currentLegMatchIds as string[])
          : undefined,
        currentLegsSummary: Array.isArray(body.currentLegsSummary)
          ? (body.currentLegsSummary as Array<{
              matchId: string;
              homeTeam: string;
              awayTeam: string;
              market: string;
              label: string;
              odds: number;
              modelProb: number;
            }>)
          : undefined,
        desiredCount: typeof body.desiredCount === 'number' ? body.desiredCount : undefined,
      },
      activeMatches,
      h2hMap
    );
    return res.json(result);
  } catch (error: unknown) {
    const errObj = error as { statusCode?: number; status?: number; message?: string };
    const status = getGeminiErrorStatus(error) ?? 500;
    const safeStatus = status >= 400 && status < 600 ? status : 500;
    const logFn = safeStatus === 429 || safeStatus === 503 ? console.warn : console.error;
    logFn('Gemini slip suggestion failed:', errObj?.message || error);

    if (safeStatus === 400 || safeStatus === 503) {
      return res.status(safeStatus).json({
        error: extractReadableGeminiError(error, 'Unable to generate slip suggestions right now.'),
      });
    }
    if (safeStatus === 429) {
      return res.status(429).json({
        error: 'AI suggestion service is busy right now. Please wait a moment and try again.',
      });
    }
    return res.status(500).json({ error: 'Failed to generate AI slip suggestions.' });
  }
});

// Load initial archive datasets into memory
function resolveDataFile(filename: string): string {
  const candidates = [
    path.join(currentDir, 'src/data', filename),
    path.join(currentDir, '../src/data', filename),
    path.join(process.cwd(), 'src/data', filename),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(process.cwd(), 'src/data', filename);
}

const matchesFilePath = resolveDataFile('matches.json');
const teamsFilePath = resolveDataFile('teams.json');
const trackerDir = path.join(os.tmpdir(), 'soccer-predictor');
const trackerFilePath = path.join(trackerDir, 'tracker_ledger.json');

let archiveMatches: Match[] = [];
let archiveTeams: Team[] = [];
let activeMatches: Match[] = [];
let activeTeams: Team[] = [];
const teamsMap = new Map<string, Team>();
let trackerLedger: TrackerLedger = createEmptyLedger();

function saveTrackerLedger(ledger: TrackerLedger) {
  try {
    fs.mkdirSync(trackerDir, { recursive: true });
    fs.writeFileSync(trackerFilePath, JSON.stringify(ledger, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist tracker ledger:', err);
  }
}

function refreshTeamsMap(list: Team[]) {
  teamsMap.clear();
  for (const t of list) {
    teamsMap.set(t.name, t);
  }
}

if (Array.isArray(matchesStatic) && matchesStatic.length > 0) {
  archiveMatches = matchesStatic as Match[];
  activeMatches = [...archiveMatches];
} else if (fs.existsSync(matchesFilePath)) {
  try {
    archiveMatches = JSON.parse(fs.readFileSync(matchesFilePath, 'utf-8'));
    activeMatches = [...archiveMatches];
  } catch (err) {
    console.error('Failed to load initial match data:', err);
  }
}

if (Array.isArray(teamsStatic) && teamsStatic.length > 0) {
  archiveTeams = teamsStatic as Team[];
  activeTeams = [...archiveTeams];
  refreshTeamsMap(activeTeams);
} else if (fs.existsSync(teamsFilePath)) {
  try {
    archiveTeams = JSON.parse(fs.readFileSync(teamsFilePath, 'utf-8'));
    activeTeams = [...archiveTeams];
    refreshTeamsMap(activeTeams);
  } catch (err) {
    console.error('Failed to load initial team data:', err);
  }
}

try {
  if (fs.existsSync(trackerFilePath)) {
    const rawLedger = JSON.parse(fs.readFileSync(trackerFilePath, 'utf-8')) as TrackerLedger;
    trackerLedger = reconcileTrackerLedger(rawLedger, activeMatches);
  } else {
    trackerLedger = reconcileTrackerLedger(createEmptyLedger(), activeMatches);
    saveTrackerLedger(trackerLedger);
  }
} catch (err) {
  console.error('Failed to initialize tracker ledger:', err);
}

async function forwardToPythonML<T>(endpoint: string, payload: unknown): Promise<T | null> {
  const baseUrl = process.env.PYTHON_ML_API_URL?.trim().replace(/\/+$/, '');
  if (!baseUrl) return null;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const secret = process.env.PYTHON_ML_SECRET?.trim();
  if (secret) {
    headers['X-ML-Secret'] = secret;
  }

  try {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch (err) {
    console.warn(`FastAPI ML proxy (${endpoint}) unavailable, using TS parity fallback:`, err);
    return null;
  }
}

function toPythonMatchRecord(m: Match) {
  return {
    id: m.id,
    date: m.date,
    league: m.league,
    homeTeam: m.homeTeam,
    awayTeam: m.awayTeam,
    status: m.status,
    realHomeGoals: m.realHomeGoals,
    realAwayGoals: m.realAwayGoals,
    realXG: m.realXG,
    matchStats: m.matchStats,
    odds: m.odds,
  };
}

function toPythonContext(override: AnalystContextOverride) {
  return {
    home_rest_days: override.homeRestDays ?? null,
    away_rest_days: override.awayRestDays ?? null,
    home_travel_fatigue: override.homeTravelFatigue ?? 0,
    away_travel_fatigue: override.awayTravelFatigue ?? 0,
    home_missing_striker: Boolean(override.homeMissingStriker),
    home_missing_midfield: Boolean(override.homeMissingMidfield),
    home_missing_defense: Boolean(override.homeMissingDefense),
    home_missing_gk: Boolean(override.homeMissingGk),
    away_missing_striker: Boolean(override.awayMissingStriker),
    away_missing_midfield: Boolean(override.awayMissingMidfield),
    away_missing_defense: Boolean(override.awayMissingDefense),
    away_missing_gk: Boolean(override.awayMissingGk),
    stakes: override.stakes || 'STANDARD',
  };
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    matchesCount: activeMatches.length,
    teamsCount: activeTeams.length,
    mlGateway: process.env.PYTHON_ML_API_URL?.trim() ? 'python-fastapi' : 'ts-parity-dixon-coles',
    cache: soccerDataCache.getInfo(),
  });
});

// Get active matches
app.get('/api/matches', (req, res) => {
  const { league, status, search, excludeFinished, limit = '1500', offset = '0' } = req.query;
  let filtered = activeMatches;

  if (excludeFinished === 'true') {
    filtered = filtered.filter(
      m =>
        (!m.date || !m.date.startsWith('2024')) &&
        m.status !== 'FINISHED' &&
        m.realHomeGoals === null &&
        m.realAwayGoals === null
    );
  }
  if (league && typeof league === 'string' && league !== 'ALL') {
    filtered = filtered.filter(m => m.league === league);
  }
  if (status && typeof status === 'string' && status !== 'ALL') {
    filtered = filtered.filter(m => m.status === status);
  }
  if (search && typeof search === 'string' && search.trim()) {
    const q = search.toLowerCase().trim();
    filtered = filtered.filter(
      m =>
        m.homeTeam.toLowerCase().includes(q) ||
        m.awayTeam.toLowerCase().includes(q) ||
        m.league.toLowerCase().includes(q)
    );
  }

  const start = parseInt(offset as string, 10) || 0;
  const count = parseInt(limit as string, 10) || 1500;

  res.json({
    total: filtered.length,
    limit: count,
    offset: start,
    matches: filtered.slice(start, start + count),
  });
});

// Previous H2H scores map for active/upcoming fixtures across 24/25, 25/26, 26/27 seasons
app.get('/api/matches/previous-scores', async (_req, res) => {
  try {
    const byMatchId = await getH2HMapForMatches(activeMatches, activeMatches);
    if (Object.keys(byMatchId).length > 0) {
      res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=300, stale-while-revalidate=600');
    } else {
      res.setHeader('Cache-Control', 'no-store');
    }
    return res.json({ byMatchId });
  } catch (error) {
    console.warn('Failed to build previous scores map:', error);
    return res.json({ byMatchId: {} });
  }
});

// Detailed Head-to-Head + recent 5 form results for any fixture
app.get('/api/matches/h2h', async (req, res) => {
  try {
    const home = typeof req.query.home === 'string' ? req.query.home.trim() : '';
    const away = typeof req.query.away === 'string' ? req.query.away.trim() : '';
    const league = typeof req.query.league === 'string' ? req.query.league.trim() : undefined;
    if (!home || !away) {
      return res.status(400).json({ error: 'Both home and away team names are required.' });
    }
    const result = await getMatchH2HAndRecent(home, away, league, activeMatches);
    res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=300, stale-while-revalidate=600');
    return res.json(result);
  } catch (error) {
    console.warn('Failed to lookup match H2H:', error);
    return res.json({ h2h: [], homeRecent: [], awayRecent: [] });
  }
});

// Get active teams
app.get('/api/teams', (req, res) => {
  const { league } = req.query;
  let result = [...activeTeams];
  if (league && typeof league === 'string' && league !== 'ALL') {
    result = result.filter(t => t.league === league);
  }
  result.sort((a, b) => b.elo - a.elo);
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
  res.json(result);
});

// Automated Pre-Match Poster Fixtures (Football-Data.org + 12h cache + local fallback)
app.get('/api/posters/upcoming', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const data = await fetchUpcomingPosterFixtures({
      fallbackMatches: activeMatches,
      teamsMap,
      forceRefresh,
    });
    if (!forceRefresh) {
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
    }
    return res.json({
      status: 'success',
      count: data.fixtures.length,
      fromCache: data.fromCache,
      cacheAgeHours: data.cacheAgeHours,
      fixtures: data.fixtures,
    });
  } catch (error: unknown) {
    console.error('Poster fixtures fetch failed:', error);
    return res.status(500).json({ error: 'Failed to fetch poster fixtures' });
  }
});

// Live + Google-curated Football Duel Action Photos endpoint
app.get('/api/media/duel-photos', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const result = await getCombinedDuelPhotos(forceRefresh);
    if (!forceRefresh) {
      res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=600, stale-while-revalidate=1200');
    }
    return res.json({
      status: 'success',
      ...result,
    });
  } catch (error: unknown) {
    console.error('Duel photos fetch failed:', error);
    return res.status(500).json({ error: 'Failed to fetch duel photos' });
  }
});

// Match simulation endpoint
app.post('/api/predict', (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid simulation payload.' });
    }
    const params = body as SimulationParams;
    if (
      typeof params.homeTeam !== 'string' ||
      typeof params.awayTeam !== 'string' ||
      !params.homeTeam.trim() ||
      !params.awayTeam.trim()
    ) {
      return res.status(400).json({ error: 'Both homeTeam and awayTeam are required.' });
    }
    const canonHome = standardizeTeamName(params.homeTeam);
    const canonAway = standardizeTeamName(params.awayTeam);
    const trainedModel = getLatestTrainedMleModel();
    if (trainedModel) {
      const hTeam = teamsMap.get(canonHome) ?? teamsMap.get(params.homeTeam);
      const aTeam = teamsMap.get(canonAway) ?? teamsMap.get(params.awayTeam);
      const league = params.league || hTeam?.league || aTeam?.league || 'Premier League';
      const pred = predictMatchWithMle(trainedModel, {
        league,
        homeTeam: canonHome,
        awayTeam: canonAway,
        homeElo: params.homeElo ?? hTeam?.elo,
        awayElo: params.awayElo ?? aTeam?.elo,
        h2hMeetings: getLatestH2HForPair(canonHome, canonAway),
        rho: params.rho,
      });
      return res.json({
        homeTeam: params.homeTeam,
        awayTeam: params.awayTeam,
        expectedHomeGoals: pred.expectedHomeGoals,
        expectedAwayGoals: pred.expectedAwayGoals,
        homeWinProb: pred.homeWinProb,
        drawProb: pred.drawProb,
        awayWinProb: pred.awayWinProb,
        scoreMatrix: pred.scoreMatrix,
        topScores: pred.topScores,
        overUnder: {
          over15: pred.over15,
          over25: pred.over25,
          over35: pred.over35,
          under25: pred.under25,
        },
        btts: {
          yes: pred.bttsYes,
          no: pred.bttsNo,
        },
        fairOdds: pred.fairOdds,
        recommendedBet: {
          selection:
            pred.homeWinProb >= 52
              ? 'HOME_WIN'
              : pred.awayWinProb >= 48
              ? 'AWAY_WIN'
              : pred.over25 >= 58
              ? 'OVER_25'
              : pred.drawProb >= 31
              ? 'DRAW'
              : pred.bttsYes >= 55
              ? 'BTTS'
              : 'HOME_WIN',
          confidence: Math.round(Math.max(pred.homeWinProb, pred.drawProb, pred.awayWinProb, pred.over25)),
          reasoning: `Multi-season Dixon-Coles MLE + MoV ELO + H2H projection (${pred.expectedHomeGoals} – ${pred.expectedAwayGoals} xG).`,
        },
      });
    }
    const result = simulateMatch(params, teamsMap);
    return res.json(result);
  } catch (error: unknown) {
    console.error('Simulation failed:', error);
    return res.status(500).json({ error: 'Simulation failed' });
  }
});

// 3-Pillar + Dixon-Coles Match Analysis endpoint (FastAPI proxy when configured, TS parity fallback)
app.post('/api/analyst/analyze-match', async (req, res) => {
  try {
    const body = req.body as {
      matchId?: unknown;
      match?: Match;
      override?: AnalystContextOverride | null;
    } | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid match analysis payload.' });
    }

    const matchId = typeof body.matchId === 'string' ? body.matchId : body.match?.id;
    const targetMatch =
      (matchId ? activeMatches.find(m => m.id === matchId) : undefined) ||
      (body.match && typeof body.match.homeTeam === 'string' && typeof body.match.awayTeam === 'string'
        ? body.match
        : undefined);

    if (!targetMatch) {
      return res.status(404).json({ error: 'Match not found for 3-pillar analysis.' });
    }

    const override = body.override ?? createDefaultContextOverride(targetMatch);
    const baseline = analyzeMatchThreePillars(targetMatch, activeMatches, activeTeams, override);

    const pyRes = await forwardToPythonML<{
      engine?: string;
      pillarA?: Partial<ThreePillarMatchAnalysis['pillarA']>;
      pillarB?: Partial<ThreePillarMatchAnalysis['pillarB']>;
      pillarC?: Partial<ThreePillarMatchAnalysis['pillarC']>;
    }>('/analyze-match', {
      match: toPythonMatchRecord(targetMatch),
      history: activeMatches
        .filter(m => m.status === 'FINISHED' && m.date < targetMatch.date)
        .slice(-400)
        .map(toPythonMatchRecord),
      context: toPythonContext(override),
      rho: baseline.rho,
    });

    if (pyRes && pyRes.pillarC) {
      return res.json({
        ...baseline,
        engineSource: 'python-fastapi',
        pillarA: { ...baseline.pillarA, ...(pyRes.pillarA || {}) },
        pillarB: { ...baseline.pillarB, ...(pyRes.pillarB || {}) },
        pillarC: { ...baseline.pillarC, ...(pyRes.pillarC || {}) },
      } satisfies ThreePillarMatchAnalysis);
    }

    return res.json(baseline);
  } catch (error: unknown) {
    console.error('3-Pillar match analysis failed:', error);
    return res.status(500).json({ error: 'Failed to analyze match across 3 pillars.' });
  }
});

// Gemini 3-Pillar Analyst Brief endpoint (server-side @google/genai only)
app.post('/api/analyst/brief', async (req, res) => {
  try {
    const body = req.body as {
      match?: {
        id?: string;
        homeTeam?: string;
        awayTeam?: string;
        league?: string;
        date?: string;
        odds?: { home?: number; draw?: number; away?: number };
      };
      analysis?: ThreePillarMatchAnalysis;
      override?: AnalystContextOverride | null;
    } | undefined;

    if (
      !body ||
      typeof body !== 'object' ||
      !body.match ||
      typeof body.match.homeTeam !== 'string' ||
      typeof body.match.awayTeam !== 'string' ||
      !body.analysis ||
      !body.analysis.pillarA ||
      !body.analysis.pillarB ||
      !body.analysis.pillarC
    ) {
      return res.status(400).json({ error: 'Valid match and 3-pillar analysis payload required.' });
    }

    const brief = await generateAnalystBrief({
      match: {
        id: body.match.id,
        homeTeam: body.match.homeTeam,
        awayTeam: body.match.awayTeam,
        league: body.match.league || 'League Fixture',
        date: body.match.date || new Date().toISOString().slice(0, 10),
        odds: body.match.odds,
      },
      analysis: body.analysis,
      override: body.override ?? null,
    });

    return res.json(brief);
  } catch (error: unknown) {
    const errObj = error as { statusCode?: number; status?: number; message?: string };
    const status = getGeminiErrorStatus(error) ?? 500;
    const safeStatus = status >= 400 && status < 600 ? status : 500;
    const logFn = safeStatus === 429 || safeStatus === 503 ? console.warn : console.error;
    logFn('Gemini analyst brief failed:', errObj?.message || error);

    if (safeStatus === 400 || safeStatus === 503) {
      return res.status(safeStatus).json({
        error: extractReadableGeminiError(error, 'Unable to generate analyst brief.'),
      });
    }
    if (safeStatus === 429) {
      return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment and try again.' });
    }
    return res.status(500).json({ error: 'Failed to generate AI analyst brief.' });
  }
});

// Strategy backtest + chronological time-split Brier/LogLoss endpoint
app.post('/api/backtest', async (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid backtest payload.' });
    }
    const params = body as BacktestParams;
    const result = runBacktest(activeMatches, params);

    const pyValidation = await forwardToPythonML<{
      brierScore?: number;
      logLoss?: number;
      accuracy1X2Pct?: number;
      splitDate?: string;
      trainMatchesCount?: number;
      validationMatchesCount?: number;
      reliabilityBins?: Array<{
        bucket: string;
        avgPredictedPct: number;
        actualHitPct: number;
        count: number;
      }>;
    }>('/backtest/time-split', {
      matches: activeMatches.filter(m => m.status === 'FINISHED').slice(-800).map(toPythonMatchRecord),
      strategy: params.strategy || 'VALUE_BET',
      minEdgePercent: params.minEdgePercent ?? 5,
      betSize: params.betSize ?? 50,
      initialBankroll: params.initialBankroll ?? 2000,
    });

    if (pyValidation && typeof pyValidation.brierScore === 'number') {
      return res.json({
        ...result,
        brierScore: pyValidation.brierScore,
        logLoss: pyValidation.logLoss ?? result.logLoss,
        accuracy1X2Pct: pyValidation.accuracy1X2Pct ?? result.accuracy1X2Pct,
        splitDate: pyValidation.splitDate ?? result.splitDate,
        trainMatchesCount: pyValidation.trainMatchesCount ?? result.trainMatchesCount,
        validationMatchesCount: pyValidation.validationMatchesCount ?? result.validationMatchesCount,
        reliabilityBins:
          Array.isArray(pyValidation.reliabilityBins) && pyValidation.reliabilityBins.length > 0
            ? pyValidation.reliabilityBins
            : result.reliabilityBins,
      });
    }

    return res.json(result);
  } catch (error: unknown) {
    console.error('Backtest failed:', error);
    return res.status(500).json({ error: 'Backtest failed' });
  }
});

// Nightly chronological recalibration & Dixon-Coles validation runner
app.post('/api/calibrate/nightly', async (req, res) => {
  try {
    const body = (req.body || {}) as { trainSplitPct?: number };
    const trainSplitPct =
      typeof body.trainSplitPct === 'number' && Number.isFinite(body.trainSplitPct)
        ? Math.max(30, Math.min(90, body.trainSplitPct))
        : 70;

    const finished = activeMatches.filter(
      m => m.status === 'FINISHED' && m.realHomeGoals !== null && m.realAwayGoals !== null
    );
    const tsCalibration = runTimeSplitCalibration(activeMatches, trainSplitPct);

    const pyCal = await forwardToPythonML<{
      tunedRho?: number;
      brierScore?: number;
      logLoss?: number;
      accuracy1X2Pct?: number;
      splitDate?: string;
      trainMatchesCount?: number;
      validationMatchesCount?: number;
      reliabilityBins?: Array<{
        bucket: string;
        avgPredictedPct: number;
        actualHitPct: number;
        count: number;
      }>;
    }>('/calibrate/nightly', finished.slice(-900).map(toPythonMatchRecord));

    if (pyCal && typeof pyCal.brierScore === 'number') {
      return res.json({
        calibratedAt: new Date().toISOString(),
        engineSource: 'python-fastapi',
        rho: pyCal.tunedRho ?? -0.075,
        totalFinishedMatches: finished.length,
        brierScore: pyCal.brierScore,
        logLoss: pyCal.logLoss ?? tsCalibration.logLoss,
        accuracy1X2Pct: pyCal.accuracy1X2Pct ?? tsCalibration.accuracy1X2Pct,
        splitDate: pyCal.splitDate ?? tsCalibration.splitDate,
        trainMatchesCount: pyCal.trainMatchesCount ?? tsCalibration.trainMatchesCount,
        validationMatchesCount: pyCal.validationMatchesCount ?? tsCalibration.validationMatchesCount,
        reliabilityBins:
          Array.isArray(pyCal.reliabilityBins) && pyCal.reliabilityBins.length > 0
            ? pyCal.reliabilityBins
            : tsCalibration.reliabilityBins,
      });
    }

    return res.json({
      calibratedAt: new Date().toISOString(),
      engineSource: 'ts-parity-dixon-coles',
      rho: -0.10,
      totalFinishedMatches: finished.length,
      ...tsCalibration,
    });
  } catch (error: unknown) {
    console.error('Nightly calibration failed:', error);
    return res.status(500).json({ error: 'Nightly calibration failed.' });
  }
});

// Admin-gated Model Calibration & Validation Diagnostics endpoints
async function requireAdminDiagnostics(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const result = await verifyFirebaseAdminBearer(req.headers.authorization);
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error });
  }
  return next();
}

app.get('/api/diagnostics/overview', requireAdminDiagnostics, async (req, res) => {
  try {
    const seasonsParam = typeof req.query.seasons === 'string' ? req.query.seasons : '';
    const leaguesParam = typeof req.query.leagues === 'string' ? req.query.leagues : '';
    const refresh = req.query.refresh === 'true';

    const seasons = seasonsParam
      ? seasonsParam.split(',').map(s => s.trim()).filter(Boolean)
      : undefined;
    const leagues =
      leaguesParam && leaguesParam.toUpperCase() !== 'ALL'
        ? leaguesParam.split(',').map(s => s.trim()).filter(Boolean)
        : undefined;

    const data = await getCachedDiagnosticsOverview({ seasons, leagues, refresh });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(data);
  } catch (error: unknown) {
    console.error('Diagnostics overview failed:', error);
    return res.status(500).json({ error: 'Failed to generate model diagnostics overview.' });
  }
});

app.post('/api/diagnostics/compare', requireAdminDiagnostics, async (req, res) => {
  try {
    const body = (req.body || {}) as {
      seasons?: unknown;
      leagues?: unknown;
      refresh?: unknown;
    };
    const seasons = Array.isArray(body.seasons)
      ? body.seasons.filter((s): s is string => typeof s === 'string')
      : undefined;
    const leagues = Array.isArray(body.leagues)
      ? body.leagues.filter((s): s is string => typeof s === 'string')
      : undefined;
    const refresh = Boolean(body.refresh);

    const data = await getCachedModelComparison({ seasons, leagues, refresh });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(data);
  } catch (error: unknown) {
    console.error('Diagnostics model comparison failed:', error);
    return res.status(500).json({ error: 'Failed to run controlled model comparison.' });
  }
});

// SoccerData: Configuration, LEAGUE_DICT, teamname_replacements, and Cache Info
app.get('/api/soccerdata/config', (_req, res) => {
  const mappings = getTeamMappings();
  const totalAliases = Object.values(mappings).reduce((acc, arr) => acc + arr.length, 0);
  res.json({
    leagues: LEAGUE_DICT,
    canonicalTeamsCount: Object.keys(mappings).length,
    totalAliasesCount: totalAliases,
    teamMappings: mappings,
    cache: soccerDataCache.getInfo(),
  });
});

// SoccerData: Add custom team alias mapping (like $SOCCERDATA_DIR/config/teamname_replacements.json)
app.post('/api/soccerdata/team-mappings', (req, res) => {
  const body = req.body as { canonical?: unknown; alias?: unknown } | undefined;
  const canonical = typeof body?.canonical === 'string' ? body.canonical.trim() : '';
  const alias = typeof body?.alias === 'string' ? body.alias.trim() : '';
  const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);
  if (
    !canonical ||
    !alias ||
    canonical.length > 100 ||
    alias.length > 100 ||
    forbiddenKeys.has(canonical) ||
    forbiddenKeys.has(alias)
  ) {
    return res.status(400).json({ error: 'Valid canonical and alias team names are required.' });
  }
  const updated = addTeamMapping(canonical, alias);
  return res.json({
    canonicalTeamsCount: Object.keys(updated).length,
    totalAliasesCount: Object.values(updated).reduce((acc, arr) => acc + arr.length, 0),
    teamMappings: updated,
  });
});

// SoccerData: Clear TTL cache
app.post('/api/soccerdata/cache/clear', (_req, res) => {
  soccerDataCache.clear();
  res.json({ cleared: true, cache: soccerDataCache.getInfo() });
});

// SoccerData: Reset back to bundled archive dataset
app.post('/api/soccerdata/reset', (_req, res) => {
  activeMatches = [...archiveMatches];
  activeTeams = [...archiveTeams];
  refreshTeamsMap(activeTeams);
  res.json({
    matchesCount: activeMatches.length,
    teamsCount: activeTeams.length,
    matches: activeMatches,
    teams: activeTeams,
  });
});

const inFlightSyncs = new Map<string, Promise<{
  syncResult: Awaited<ReturnType<typeof syncSoccerData>>;
  matches: Match[];
  teams: Team[];
  tracker: TrackerLedger;
}>>();

async function executeCoalescedSync(options: {
  leagues: string[];
  season: string;
  noCache: boolean;
  mergeWithArchive: boolean;
  includeHistory?: boolean;
}) {
  const includeHistory = options.includeHistory !== false;
  const dedupKey = `${[...options.leagues].sort().join(',')}|${options.season}|${options.mergeWithArchive}|${includeHistory}`;
  const existingPromise = inFlightSyncs.get(dedupKey);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async () => {
    const syncResult = await syncSoccerData({
      leagues: options.leagues,
      season: options.season,
      noCache: options.noCache,
      seedTeams: activeTeams.length > 0 ? activeTeams : archiveTeams,
      includeHistory,
    });

    if (options.mergeWithArchive) {
      if (!includeHistory) {
        // Fast live-only sync: merge fresh ESPN fixtures while keeping archive historical matches intact
        const addOneDayOffset = (iso: string, delta: number) => {
          const ms = Date.parse(iso.slice(0, 10) + 'T00:00:00Z');
          return Number.isFinite(ms) ? new Date(ms + delta * 86400000).toISOString().slice(0, 10) : iso;
        };

        const finishedHistoryKeys = new Set<string>();
        for (const m of activeMatches) {
          if (m.source === 'soccerdata:MatchHistory' && m.status === 'FINISHED') {
            finishedHistoryKeys.add(`${m.date}|${m.homeTeam}|${m.awayTeam}`);
            finishedHistoryKeys.add(`${addOneDayOffset(m.date, -1)}|${m.homeTeam}|${m.awayTeam}`);
            finishedHistoryKeys.add(`${addOneDayOffset(m.date, 1)}|${m.homeTeam}|${m.awayTeam}`);
          }
        }

        const freshLiveMatches = syncResult.matches.filter(
          m => !(m.status === 'FINISHED' && finishedHistoryKeys.has(`${m.date}|${m.homeTeam}|${m.awayTeam}`))
        );

        const liveIds = new Set(freshLiveMatches.map(m => m.id));
        const liveMatchKeys = new Set<string>();
        for (const m of freshLiveMatches) {
          liveMatchKeys.add(`${m.date}|${m.homeTeam}|${m.awayTeam}`);
          liveMatchKeys.add(`${addOneDayOffset(m.date, -1)}|${m.homeTeam}|${m.awayTeam}`);
          liveMatchKeys.add(`${addOneDayOffset(m.date, 1)}|${m.homeTeam}|${m.awayTeam}`);
        }
        const existingRemainder = activeMatches.filter(
          m =>
            !liveIds.has(m.id) &&
            !liveMatchKeys.has(`${m.date}|${m.homeTeam}|${m.awayTeam}`)
        );
        activeMatches = [...freshLiveMatches, ...existingRemainder];

        const baseTeamsMap = new Map<string, Team>();
        for (const t of archiveTeams) baseTeamsMap.set(t.name, t);
        for (const t of activeTeams) baseTeamsMap.set(t.name, t);
        for (const t of syncResult.teams) {
          if (!baseTeamsMap.has(t.name)) {
            baseTeamsMap.set(t.name, t);
          }
        }
        activeTeams = Array.from(baseTeamsMap.values()).sort((a, b) => b.elo - a.elo);
      } else {
        const syncedLeagueNames = new Set(syncResult.matches.map(m => m.league));
        // Preserve previously synced live matches for any league that errored out temporarily
        const previousLiveRemainder = activeMatches.filter(
          m => !syncedLeagueNames.has(m.league) && m.source?.startsWith('soccerdata:')
        );
        const coveredLeagues = new Set([
          ...syncedLeagueNames,
          ...previousLiveRemainder.map(m => m.league),
        ]);
        const archiveRemainder = archiveMatches.filter(m => !coveredLeagues.has(m.league));
        activeMatches = [...syncResult.matches, ...previousLiveRemainder, ...archiveRemainder];

        const liveTeamNames = new Set(syncResult.teams.map(t => t.name));
        const previousTeamsRemainder = activeTeams.filter(t => !liveTeamNames.has(t.name));
        const coveredTeamNames = new Set([
          ...liveTeamNames,
          ...previousTeamsRemainder.map(t => t.name),
        ]);
        const archiveTeamsRemainder = archiveTeams.filter(t => !coveredTeamNames.has(t.name));
        activeTeams = [...syncResult.teams, ...previousTeamsRemainder, ...archiveTeamsRemainder].sort(
          (a, b) => b.elo - a.elo
        );
      }
    } else if (syncResult.matches.length > 0) {
      activeMatches = syncResult.matches;
      activeTeams = syncResult.teams;
    }

    refreshTeamsMap(activeTeams);
    trackerLedger = reconcileTrackerLedger(trackerLedger, activeMatches);
    saveTrackerLedger(trackerLedger);

    return {
      syncResult,
      matches: activeMatches,
      teams: activeTeams,
      tracker: trackerLedger,
    };
  })().finally(() => {
    inFlightSyncs.delete(dedupKey);
  });

  inFlightSyncs.set(dedupKey, run);
  return run;
}

// SoccerData: Live sync from MatchHistory (Football-Data.co.uk) + ESPN upcoming fixtures
app.post('/api/soccerdata/sync', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      leagues?: string[];
      season?: string;
      noCache?: boolean;
      mergeWithArchive?: boolean;
      includeHistory?: boolean;
    };

    const leagues = Array.isArray(body.leagues) ? body.leagues : ['ENG-Premier League', 'ESP-La Liga', 'ITA-Serie A', 'GER-Bundesliga', 'FRA-Ligue 1'];
    const season = typeof body.season === 'string' && /^\d{4}$/.test(body.season) ? body.season : '2627';
    const noCache = Boolean(body.noCache);
    const mergeWithArchive = body.mergeWithArchive !== false;
    const includeHistory = body.includeHistory !== false;

    const synced = await executeCoalescedSync({
      leagues,
      season,
      noCache,
      mergeWithArchive,
      includeHistory,
    });

    return res.json({
      ...synced.syncResult,
      matches: synced.matches,
      teams: synced.teams,
      tracker: synced.tracker,
      cache: soccerDataCache.getInfo(),
    });
  } catch (error: unknown) {
    console.error('SoccerData sync failed:', error);
    return res.status(500).json({ error: 'SoccerData sync failed' });
  }
});

// Prediction History (Won & Lost settled games + pending upcoming predictions)
app.get('/api/tracker', (_req, res) => {
  if (!trackerLedger.startDate || trackerLedger.startDate < TRACKER_MIN_DATE) {
    trackerLedger = createEmptyLedger(TRACKER_MIN_DATE);
  }
  trackerLedger = reconcileTrackerLedger(trackerLedger, activeMatches);
  saveTrackerLedger(trackerLedger);
  res.json(trackerLedger);
});

app.post('/api/tracker/slip', (req, res) => {
  const body = (req.body || {}) as {
    mode?: 'PARLAY' | 'SINGLES' | 'DOUBLES';
    stake?: number;
    totalOdds?: number;
    potentialPayout?: number;
    legs?: SlipLeg[];
  };

  if (!Array.isArray(body.legs) || body.legs.length === 0 || body.legs.length > 30) {
    return res.status(400).json({ error: 'Between 1 and 30 slip legs are required.' });
  }

  const hasValidLegs = body.legs.every(
    leg =>
      leg &&
      typeof leg === 'object' &&
      typeof leg.matchId === 'string' &&
      typeof leg.odds === 'number' &&
      Number.isFinite(leg.odds) &&
      leg.odds > 0
  );
  if (!hasValidLegs) {
    return res.status(400).json({ error: 'Invalid slip leg structure.' });
  }

  const mode = body.mode === 'SINGLES' || body.mode === 'DOUBLES' ? body.mode : 'PARLAY';
  const stake = typeof body.stake === 'number' && Number.isFinite(body.stake) && body.stake > 0 ? body.stake : 25;
  const totalOdds = typeof body.totalOdds === 'number' && Number.isFinite(body.totalOdds) && body.totalOdds > 0 ? body.totalOdds : 1;
  const potentialPayout =
    typeof body.potentialPayout === 'number' && Number.isFinite(body.potentialPayout) && body.potentialPayout > 0
      ? body.potentialPayout
      : stake * totalOdds;

  const { ledger, added, skippedPastCount } = addSlipToLedger(trackerLedger, {
    mode,
    stake,
    totalOdds,
    potentialPayout,
    legs: body.legs,
  });

  if (!added) {
    return res.status(400).json({
      error: 'At least one valid match selection is required to record a slip.',
    });
  }

  trackerLedger = reconcileTrackerLedger(ledger, activeMatches);
  saveTrackerLedger(trackerLedger);

  return res.json({
    added: true,
    skippedPastCount,
    ledger: trackerLedger,
  });
});

app.delete('/api/tracker/slip/:id', (req, res) => {
  const { id } = req.params;
  trackerLedger = {
    ...trackerLedger,
    lastUpdated: new Date().toISOString(),
    slips: trackerLedger.slips.filter(s => s.id !== id),
  };
  saveTrackerLedger(trackerLedger);
  res.json(trackerLedger);
});

app.post('/api/tracker/reset', (req, res) => {
  const body = (req.body || {}) as { clientDate?: unknown; startDate?: unknown };
  const candidate =
    typeof body.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate)
      ? body.startDate
      : typeof body.clientDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.clientDate)
      ? body.clientDate
      : TRACKER_MIN_DATE;
  const effectiveDate = candidate >= TRACKER_MIN_DATE ? candidate : TRACKER_MIN_DATE;
  trackerLedger = reconcileTrackerLedger(createEmptyLedger(effectiveDate), activeMatches);
  saveTrackerLedger(trackerLedger);
  res.json(trackerLedger);
});

// Explicit JSON 404 for unknown /api/* routes (prevents Vite/SPA HTML fallback)
app.use('/api', (_req, res) => {
  return res.status(404).json({ error: 'API endpoint not found.' });
});

// JSON body-parser & API error handler (placed after all /api routes)
app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err && typeof err === 'object') {
    const e = err as { type?: string; status?: number };
    if (e.type === 'entity.too.large' || e.status === 413) {
      return res.status(413).json({ error: 'Upload exceeds the maximum allowed payload size (5MB image).' });
    }
    if (e.status === 400 && req.path.startsWith('/api/')) {
      return res.status(400).json({ error: 'Malformed JSON payload.' });
    }
  }
  return next(err);
});

async function warmupTodayFixtures() {
  try {
    const synced = await executeCoalescedSync({
      leagues: [
        'ENG-Premier League',
        'ESP-La Liga',
        'ITA-Serie A',
        'GER-Bundesliga',
        'FRA-Ligue 1',
      ],
      season: '2627',
      noCache: false,
      mergeWithArchive: true,
    });
    console.log(
      `Warm-up sync complete: ${synced.syncResult.matches.filter(m => m.date >= synced.tracker.startDate).length} matches from ${synced.tracker.startDate} onward.`
    );
  } catch (err) {
    console.warn('Background SoccerData warm-up skipped:', err);
  }
}

async function startServer() {
  const isDirectRun = Boolean(process.argv[1]) && (
    process.argv[1].endsWith('server.ts') ||
    process.argv[1].endsWith('server.js') ||
    process.argv[1].endsWith('server.mjs') ||
    process.argv[1].endsWith('index.mjs')
  );

  if (process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || !isDirectRun) {
    return;
  }

  if (!isProd) {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = (await import(vitePkg)) as typeof import('vite');
    const vite = await createViteServer({
      plugins: [
        {
          name: 'disable-hmr-client-ws',
          transform(code, id) {
            if (id.replace(/\\/g, '/').endsWith('/vite/dist/client/client.mjs')) {
              return code.replace(
                'const createWebSocketModuleRunnerTransport = (options) => {',
                'const createWebSocketModuleRunnerTransport = () => ({ connect: async () => {}, disconnect: async () => {}, send: () => {} }); const _unusedCreateWsTransport = (options) => {'
              );
            }
          },
        },
      ],
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distCandidates = [
      path.join(currentDir, 'dist'),
      path.join(currentDir, '../dist'),
      path.join(process.cwd(), 'dist'),
    ];
    const distPath =
      distCandidates.find(p => fs.existsSync(p)) || path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`kickedge server running at http://0.0.0.0:${PORT}`);
    void warmupTodayFixtures();
  });
}

startServer();

export const handler = serverless(app);
export default app;

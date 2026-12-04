import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { simulateMatch, runBacktest } from './src/utils/predictionEngine.ts';
import { LEAGUE_DICT, getTeamMappings, addTeamMapping } from './src/services/soccerdata/config.ts';
import { soccerDataCache } from './src/services/soccerdata/cache.ts';
import { syncSoccerData } from './src/services/soccerdata/pipeline.ts';
import {
  createEmptyLedger,
  getTodayIsoDate,
  getCurrentWeekMondayIsoDate,
  reconcileTrackerLedger,
  addSlipToLedger,
} from './src/utils/trackerEngine.ts';
import { fetchUpcomingPosterFixtures } from './src/services/footballDataService.ts';
import { getCombinedDuelPhotos } from './src/services/mediaPhotoService.ts';
import type {
  Match,
  Team,
  SimulationParams,
  BacktestParams,
  SlipLeg,
  TrackerLedger,
} from './src/types/predictor.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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
app.use(express.json({ limit: '512kb' }));

// Load initial archive datasets into memory
function resolveDataFile(filename: string): string {
  const candidates = [
    path.join(__dirname, 'src/data', filename),
    path.join(__dirname, '../src/data', filename),
    path.join(process.cwd(), 'src/data', filename),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(process.cwd(), 'src/data', filename);
}

const matchesFilePath = resolveDataFile('matches.json');
const teamsFilePath = resolveDataFile('teams.json');
const trackerFilePath =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_VERSION
    ? path.join('/tmp', 'tracker_ledger.json')
    : path.join(process.cwd(), 'src/data/tracker_ledger.json');

let archiveMatches: Match[] = [];
let archiveTeams: Team[] = [];
let activeMatches: Match[] = [];
let activeTeams: Team[] = [];
const teamsMap = new Map<string, Team>();
let trackerLedger: TrackerLedger = createEmptyLedger();

function saveTrackerLedger(ledger: TrackerLedger) {
  try {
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

try {
  if (fs.existsSync(matchesFilePath)) {
    archiveMatches = JSON.parse(fs.readFileSync(matchesFilePath, 'utf-8'));
    activeMatches = [...archiveMatches];
  }
  if (fs.existsSync(teamsFilePath)) {
    archiveTeams = JSON.parse(fs.readFileSync(teamsFilePath, 'utf-8'));
    activeTeams = [...archiveTeams];
    refreshTeamsMap(activeTeams);
  }
  if (fs.existsSync(trackerFilePath)) {
    const rawLedger = JSON.parse(fs.readFileSync(trackerFilePath, 'utf-8')) as TrackerLedger;
    const currentMonday = getCurrentWeekMondayIsoDate();
    if (!rawLedger.startDate || rawLedger.startDate > currentMonday) {
      rawLedger.startDate = currentMonday;
    }
    trackerLedger = reconcileTrackerLedger(rawLedger, activeMatches);
    saveTrackerLedger(trackerLedger);
  } else {
    trackerLedger = reconcileTrackerLedger(createEmptyLedger(getCurrentWeekMondayIsoDate()), activeMatches);
    saveTrackerLedger(trackerLedger);
  }
} catch (err) {
  console.error('Failed to load initial match data:', err);
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    matchesCount: activeMatches.length,
    teamsCount: activeTeams.length,
    cache: soccerDataCache.getInfo(),
  });
});

// Get active matches
app.get('/api/matches', (req, res) => {
  const { league, status, search, limit = '1500', offset = '0' } = req.query;
  let filtered = [...activeMatches];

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

// Get active teams
app.get('/api/teams', (req, res) => {
  const { league } = req.query;
  let result = [...activeTeams];
  if (league && typeof league === 'string' && league !== 'ALL') {
    result = result.filter(t => t.league === league);
  }
  result.sort((a, b) => b.elo - a.elo);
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
    const result = simulateMatch(params, teamsMap);
    return res.json(result);
  } catch (error: unknown) {
    console.error('Simulation failed:', error);
    return res.status(500).json({ error: 'Simulation failed' });
  }
});

// Strategy backtest endpoint
app.post('/api/backtest', (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid backtest payload.' });
    }
    const params = body as BacktestParams;
    const result = runBacktest(activeMatches, params);
    return res.json(result);
  } catch (error: unknown) {
    console.error('Backtest failed:', error);
    return res.status(500).json({ error: 'Backtest failed' });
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

// SoccerData: Live sync from MatchHistory (Football-Data.co.uk) + ESPN upcoming fixtures
app.post('/api/soccerdata/sync', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      leagues?: string[];
      season?: string;
      noCache?: boolean;
      mergeWithArchive?: boolean;
    };

    const leagues = Array.isArray(body.leagues) ? body.leagues : ['ENG-Premier League', 'ESP-La Liga', 'ITA-Serie A', 'GER-Bundesliga', 'FRA-Ligue 1'];
    const season = typeof body.season === 'string' && /^\d{4}$/.test(body.season) ? body.season : '2627';
    const noCache = Boolean(body.noCache);
    const mergeWithArchive = body.mergeWithArchive !== false;

    const syncResult = await syncSoccerData({
      leagues,
      season,
      noCache,
      seedTeams: archiveTeams,
    });

    if (mergeWithArchive) {
      // Combine live synced matches (upcoming + live finished) with non-overlapping archive matches
      const syncedLeagueNames = new Set(syncResult.matches.map(m => m.league));
      const archiveRemainder = archiveMatches.filter(m => !syncedLeagueNames.has(m.league));
      activeMatches = [...syncResult.matches, ...archiveRemainder];

      const liveTeamNames = new Set(syncResult.teams.map(t => t.name));
      const archiveTeamsRemainder = archiveTeams.filter(t => !liveTeamNames.has(t.name));
      activeTeams = [...syncResult.teams, ...archiveTeamsRemainder].sort((a, b) => b.elo - a.elo);
    } else {
      activeMatches = syncResult.matches;
      activeTeams = syncResult.teams;
    }

    refreshTeamsMap(activeTeams);
    trackerLedger = reconcileTrackerLedger(trackerLedger, activeMatches);
    saveTrackerLedger(trackerLedger);

    return res.json({
      ...syncResult,
      matches: activeMatches,
      teams: activeTeams,
      tracker: trackerLedger,
      cache: soccerDataCache.getInfo(),
    });
  } catch (error: unknown) {
    console.error('SoccerData sync failed:', error);
    return res.status(500).json({ error: 'SoccerData sync failed' });
  }
});

// Platform Won & Lost Tracker (Starting from Monday of current week to date)
app.get('/api/tracker', (req, res) => {
  const currentMonday = getCurrentWeekMondayIsoDate();
  if (!trackerLedger.startDate || trackerLedger.startDate > currentMonday) {
    trackerLedger.startDate = currentMonday;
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
      error: `Only today's (${trackerLedger.startDate}) and future games can be added to Won & Lost tracking.`,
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
  const currentMonday = getCurrentWeekMondayIsoDate();
  trackerLedger = reconcileTrackerLedger(createEmptyLedger(currentMonday), activeMatches);
  saveTrackerLedger(trackerLedger);
  res.json(trackerLedger);
});

async function warmupTodayFixtures() {
  try {
    const syncResult = await syncSoccerData({
      leagues: [
        'ENG-Premier League',
        'ESP-La Liga',
        'ITA-Serie A',
        'GER-Bundesliga',
        'FRA-Ligue 1',
      ],
      season: '2627',
      noCache: false,
      seedTeams: archiveTeams,
    });

    const syncedLeagueNames = new Set(syncResult.matches.map(m => m.league));
    const archiveRemainder = archiveMatches.filter(m => !syncedLeagueNames.has(m.league));
    activeMatches = [...syncResult.matches, ...archiveRemainder];

    const liveTeamNames = new Set(syncResult.teams.map(t => t.name));
    const archiveTeamsRemainder = archiveTeams.filter(t => !liveTeamNames.has(t.name));
    activeTeams = [...syncResult.teams, ...archiveTeamsRemainder].sort((a, b) => b.elo - a.elo);

    refreshTeamsMap(activeTeams);
    trackerLedger = reconcileTrackerLedger(trackerLedger, activeMatches);
    saveTrackerLedger(trackerLedger);
    console.log(
      `Warm-up sync complete: ${syncResult.matches.filter(m => m.date >= trackerLedger.startDate).length} matches from ${trackerLedger.startDate} onward.`
    );
  } catch (err) {
    console.warn('Background SoccerData warm-up skipped:', err);
  }
}

async function startServer() {
  if (process.env.VERCEL) {
    return;
  }

  if (!isProd) {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = (await import(vitePkg)) as typeof import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Soccer Predictor server running at http://0.0.0.0:${PORT}`);
    void warmupTodayFixtures();
  });
}

startServer();

export default app;

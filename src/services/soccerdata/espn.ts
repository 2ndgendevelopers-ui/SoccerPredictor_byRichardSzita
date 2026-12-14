import { getLeagueEntry, standardizeTeamName } from './config.ts';
import { soccerDataCache } from './cache.ts';

export interface EspnFixtureRecord {
  espnId: string;
  date: string; // YYYY-MM-DD
  kickoffIso: string;
  league: string;
  leagueKey: string;
  homeTeam: string;
  awayTeam: string;
  rawHomeTeam: string;
  rawAwayTeam: string;
  state: 'pre' | 'in' | 'post';
  homeGoals: number | null;
  awayGoals: number | null;
  venue?: string;
  odds?: {
    home: number;
    draw: number;
    away: number;
    over25?: number;
    under25?: number;
    source: string;
  };
}

interface EspnCompetitor {
  homeAway?: 'home' | 'away';
  score?: string;
  team?: {
    displayName?: string;
    shortDisplayName?: string;
  };
}

interface EspnOddsQuote {
  odds?: string | number;
  line?: string;
}

interface EspnOddsBlock {
  provider?: {
    name?: string;
    displayName?: string;
  };
  moneyline?: {
    home?: { open?: EspnOddsQuote; close?: EspnOddsQuote; current?: EspnOddsQuote };
    draw?: { open?: EspnOddsQuote; close?: EspnOddsQuote; current?: EspnOddsQuote };
    away?: { open?: EspnOddsQuote; close?: EspnOddsQuote; current?: EspnOddsQuote };
  };
  total?: {
    over?: { open?: EspnOddsQuote; close?: EspnOddsQuote; current?: EspnOddsQuote };
    under?: { open?: EspnOddsQuote; close?: EspnOddsQuote; current?: EspnOddsQuote };
  };
}

interface EspnEvent {
  id: string;
  date: string;
  status?: {
    type?: {
      state?: 'pre' | 'in' | 'post';
    };
  };
  competitions?: Array<{
    venue?: {
      fullName?: string;
    };
    competitors?: EspnCompetitor[];
    odds?: EspnOddsBlock[];
  }>;
}

interface EspnScoreboardResponse {
  leagues?: Array<{
    calendar?: string[];
  }>;
  events?: EspnEvent[];
}

function americanToDecimal(raw: string | number | undefined): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim().toUpperCase();
  if (!s) return undefined;
  if (s === 'EVEN' || s === 'EV') return 2.0;
  const n = Number(s.replace(/^\+/, ''));
  if (!Number.isFinite(n) || n === 0) return undefined;
  const dec = n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n);
  const rounded = Math.round(dec * 100) / 100;
  return rounded >= 1.01 && rounded <= 50 ? rounded : undefined;
}

function pickQuote(
  side: { open?: EspnOddsQuote; close?: EspnOddsQuote; current?: EspnOddsQuote } | undefined,
  state: 'pre' | 'in' | 'post'
): EspnOddsQuote | undefined {
  if (!side) return undefined;
  // Use pre-match closing/opening odds when in-play/post so live odds shifts never overwrite pre-match lines
  if (state === 'pre') {
    return side.close ?? side.current ?? side.open;
  }
  return side.close ?? side.open;
}

function extractEspnOdds(
  comp: NonNullable<EspnEvent['competitions']>[number],
  state: 'pre' | 'in' | 'post'
): EspnFixtureRecord['odds'] {
  const oddsBlock = comp.odds?.[0];
  if (!oddsBlock?.moneyline) return undefined;

  const hDec = americanToDecimal(pickQuote(oddsBlock.moneyline.home, state)?.odds);
  const dDec = americanToDecimal(pickQuote(oddsBlock.moneyline.draw, state)?.odds);
  const aDec = americanToDecimal(pickQuote(oddsBlock.moneyline.away, state)?.odds);
  if (!hDec || !dDec || !aDec) return undefined;

  const overQuote = pickQuote(oddsBlock.total?.over, state);
  const underQuote = pickQuote(oddsBlock.total?.under, state);
  const over25 =
    overQuote?.line && /^o2\.5$/i.test(overQuote.line.trim())
      ? americanToDecimal(overQuote.odds)
      : undefined;
  const under25 =
    underQuote?.line && /^u2\.5$/i.test(underQuote.line.trim())
      ? americanToDecimal(underQuote.odds)
      : undefined;

  const providerName = oddsBlock.provider?.displayName || oddsBlock.provider?.name;
  return {
    home: hDec,
    draw: dDec,
    away: aDec,
    ...(over25 ? { over25 } : {}),
    ...(under25 ? { under25 } : {}),
    source: providerName ? `ESPN ${providerName}` : 'ESPN Odds',
  };
}

function parseEventsFromResponse(
  data: EspnScoreboardResponse,
  leagueDisplayName: string,
  leagueKey: string
): EspnFixtureRecord[] {
  const fixtures: EspnFixtureRecord[] = [];
  if (!Array.isArray(data.events)) return fixtures;

  for (const ev of data.events) {
    const comp = ev.competitions?.[0];
    if (!comp?.competitors || comp.competitors.length < 2) continue;

    const homeComp = comp.competitors.find(c => c.homeAway === 'home') ?? comp.competitors[0];
    const awayComp = comp.competitors.find(c => c.homeAway === 'away') ?? comp.competitors[1];

    const rawHome = homeComp.team?.displayName || homeComp.team?.shortDisplayName || '';
    const rawAway = awayComp.team?.displayName || awayComp.team?.shortDisplayName || '';
    if (!rawHome || !rawAway) continue;

    const state = ev.status?.type?.state ?? 'pre';
    const isFinishedOrLive = state === 'post' || state === 'in';
    const hg = isFinishedOrLive && homeComp.score !== undefined ? parseInt(homeComp.score, 10) : null;
    const ag = isFinishedOrLive && awayComp.score !== undefined ? parseInt(awayComp.score, 10) : null;
    const parsedOdds = extractEspnOdds(comp, state);

    fixtures.push({
      espnId: ev.id,
      date: ev.date.slice(0, 10),
      kickoffIso: ev.date,
      league: leagueDisplayName,
      leagueKey,
      homeTeam: standardizeTeamName(rawHome),
      awayTeam: standardizeTeamName(rawAway),
      rawHomeTeam: rawHome,
      rawAwayTeam: rawAway,
      state,
      homeGoals: Number.isFinite(hg) ? hg : null,
      awayGoals: Number.isFinite(ag) ? ag : null,
      venue: comp.venue?.fullName,
      ...(parsedOdds ? { odds: parsedOdds } : {}),
    });
  }

  return fixtures;
}

async function fetchEspnJson(url: string): Promise<EspnScoreboardResponse> {
  const isServerless = Boolean(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const maxAttempts = isServerless ? 1 : 2;
  const timeoutMs = isServerless ? 3000 : 4000;
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'kickedge-SoccerData/2.5' },
      });
      if (!res.ok) {
        const err = new Error(`ESPN API HTTP ${res.status}`) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      return (await res.json()) as EspnScoreboardResponse;
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      if (status && status >= 400 && status < 500) {
        break;
      }
      if (attempt < maxAttempts - 1) {
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}

export async function fetchEspnUpcomingFixtures(
  leagueKeyOrName: string,
  noCache: boolean = false
): Promise<EspnFixtureRecord[]> {
  const league = getLeagueEntry(leagueKeyOrName);
  if (!league) {
    throw new Error(`Unsupported league for ESPN: ${leagueKeyOrName}`);
  }

  const cacheKey = `espn:${league.ESPN}:upcoming`;
  if (!noCache) {
    const cached = soccerDataCache.get<EspnFixtureRecord[]>(cacheKey);
    if (cached) return cached;
  }

  const baseUrl = `https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(league.ESPN)}/scoreboard`;
  const initialData = await fetchEspnJson(baseUrl);

  const seenIds = new Set<string>();
  const allFixtures: EspnFixtureRecord[] = [];

  const collect = (items: EspnFixtureRecord[]) => {
    for (const item of items) {
      if (!seenIds.has(item.espnId)) {
        seenIds.add(item.espnId);
        allFixtures.push(item);
      }
    }
  };

  collect(parseEventsFromResponse(initialData, league.displayName, league.key));

  // Query all calendar matchdays from 2026-11-26 through today (finished results) + up to 2 upcoming matchdays
  const historyStartDate = '2026-11-26';
  const calendar = initialData.leagues?.[0]?.calendar ?? [];
  const todayUtc = new Date().toISOString().slice(0, 10);
  const localBufferDate = new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dateSet = new Set<string>([localBufferDate, todayUtc]);
  let futureAdded = 0;
  for (const d of calendar) {
    const day = d.slice(0, 10);
    if (!day) continue;
    if (day >= historyStartDate && day <= todayUtc) {
      dateSet.add(day);
    } else if (day > todayUtc && futureAdded < 2) {
      dateSet.add(day);
      futureAdded += 1;
    }
  }

  const dateRequests = Array.from(dateSet).map(async d => {
    const compact = d.replace(/-/g, '');
    try {
      const dayData = await fetchEspnJson(`${baseUrl}?dates=${compact}`);
      return parseEventsFromResponse(dayData, league.displayName, league.key);
    } catch {
      return [];
    }
  });

  const extraPages = await Promise.all(dateRequests);
  for (const page of extraPages) {
    collect(page);
  }

  const fixturesInWindow = allFixtures
    .filter(f => f.date >= historyStartDate || f.state === 'pre')
    .sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso));

  soccerDataCache.set(cacheKey, `soccerdata:ESPN (${baseUrl})`, fixturesInWindow, 5 * 60 * 1000);
  return fixturesInWindow;
}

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
}

interface EspnCompetitor {
  homeAway?: 'home' | 'away';
  score?: string;
  team?: {
    displayName?: string;
    shortDisplayName?: string;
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
  }>;
}

interface EspnScoreboardResponse {
  leagues?: Array<{
    calendar?: string[];
  }>;
  events?: EspnEvent[];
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

  // Query today's date (covering western timezones up to -10h) + up to 1 upcoming matchday date
  const calendar = initialData.leagues?.[0]?.calendar ?? [];
  const todayUtc = new Date().toISOString().slice(0, 10);
  const localBufferDate = new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dateSet = new Set<string>([localBufferDate, todayUtc]);
  for (const d of calendar) {
    const day = d.slice(0, 10);
    if (day >= localBufferDate) {
      dateSet.add(day);
    }
    if (dateSet.size >= 3) break;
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

  const fromTodayOnward = allFixtures
    .filter(f => f.date >= localBufferDate || f.state === 'pre')
    .sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso));

  soccerDataCache.set(cacheKey, `soccerdata:ESPN (${baseUrl})`, fromTodayOnward, 5 * 60 * 1000);
  return fromTodayOnward;
}

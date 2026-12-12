import fs from 'fs';
import path from 'path';
import type { Match, Team, PosterFixture } from '../types/predictor.ts';
import { simulateMatch } from '../utils/predictionEngine.ts';
import { getTeamCrestUrl, getTeamShortCode, getLeagueLogoUrl } from '../utils/teamMedia.ts';
import { fetchEspnUpcomingFixtures } from './soccerdata/espn.ts';
import { standardizeTeamName } from './soccerdata/config.ts';

const BUNDLED_CACHE_FILE = path.join(process.cwd(), 'src/data/football_data_posters_cache.json');
const CACHE_FILE =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_VERSION
    ? path.join('/tmp', 'football_data_posters_cache.json')
    : BUNDLED_CACHE_FILE;
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours caching to protect free-tier rate limits

// Known stadium / venue database for marquee European clubs
const VENUE_LOOKUP: Record<string, string> = {
  Arsenal: 'Emirates Stadium, London',
  'Arsenal FC': 'Emirates Stadium, London',
  Chelsea: 'Stamford Bridge, London',
  'Chelsea FC': 'Stamford Bridge, London',
  Liverpool: 'Anfield, Liverpool',
  'Liverpool FC': 'Anfield, Liverpool',
  'Manchester City': 'Etihad Stadium, Manchester',
  'Manchester City FC': 'Etihad Stadium, Manchester',
  'Manchester United': 'Old Trafford, Manchester',
  'Manchester United FC': 'Old Trafford, Manchester',
  Tottenham: 'Tottenham Hotspur Stadium, London',
  'Tottenham Hotspur FC': 'Tottenham Hotspur Stadium, London',
  'Newcastle United': "St. James' Park, Newcastle",
  'Aston Villa': 'Villa Park, Birmingham',
  'Real Madrid': 'Santiago Bernabéu, Madrid',
  'Real Madrid CF': 'Santiago Bernabéu, Madrid',
  Barcelona: 'Estadi Olímpic / Camp Nou, Barcelona',
  'FC Barcelona': 'Estadi Olímpic / Camp Nou, Barcelona',
  'Atlético Madrid': 'Cívitas Metropolitano, Madrid',
  'Club Atlético de Madrid': 'Cívitas Metropolitano, Madrid',
  'Bayern München': 'Allianz Arena, Munich',
  'FC Bayern München': 'Allianz Arena, Munich',
  'Borussia Dortmund': 'Signal Iduna Park, Dortmund',
  'Bayer 04 Leverkusen': 'BayArena, Leverkusen',
  'RB Leipzig': 'Red Bull Arena, Leipzig',
  'Paris Saint-Germain': 'Parc des Princes, Paris',
  'Paris Saint-Germain FC': 'Parc des Princes, Paris',
  Inter: 'San Siro, Milan',
  'FC Internazionale Milano': 'San Siro, Milan',
  Milan: 'San Siro, Milan',
  'AC Milan': 'San Siro, Milan',
  Juventus: 'Allianz Stadium, Turin',
  'Juventus FC': 'Allianz Stadium, Turin',
  Napoli: 'Stadio Diego Armando Maradona, Naples',
  'SSC Napoli': 'Stadio Diego Armando Maradona, Naples',
};

interface CacheStructure {
  timestamp: number;
  fixtures: PosterFixture[];
}

let memoryCache: CacheStructure | null = null;
let inFlightPosterPromise: Promise<{ fixtures: PosterFixture[]; fromCache: boolean; cacheAgeHours: number }> | null = null;

function getKnownVenue(teamName: string): string {
  if (VENUE_LOOKUP[teamName]) return VENUE_LOOKUP[teamName];
  for (const [key, venue] of Object.entries(VENUE_LOOKUP)) {
    if (teamName.toLowerCase().includes(key.toLowerCase())) return venue;
  }
  return `${teamName} Stadium`;
}

function normalizeTeamName(raw: string): string {
  return raw
    .replace(/\b(FC|CF|SSC|AFC|SC|VfB|1\.)\b/g, '')
    .trim()
    .replace(/\s+/g, ' ');
}

export async function fetchUpcomingPosterFixtures(options: {
  fallbackMatches: Match[];
  teamsMap: Map<string, Team>;
  forceRefresh?: boolean;
}): Promise<{ fixtures: PosterFixture[]; fromCache: boolean; cacheAgeHours: number }> {
  if (!options.forceRefresh && inFlightPosterPromise) {
    return inFlightPosterPromise;
  }
  const run = fetchUpcomingPosterFixturesInternal(options).finally(() => {
    inFlightPosterPromise = null;
  });
  if (!options.forceRefresh) {
    inFlightPosterPromise = run;
  }
  return run;
}

async function fetchUpcomingPosterFixturesInternal(options: {
  fallbackMatches: Match[];
  teamsMap: Map<string, Team>;
  forceRefresh?: boolean;
}): Promise<{ fixtures: PosterFixture[]; fromCache: boolean; cacheAgeHours: number }> {
  const { fallbackMatches, teamsMap, forceRefresh } = options;
  const now = Date.now();

  // 1. Check in-memory or on-disk cache if not force refreshing
  if (!forceRefresh) {
    if (memoryCache && now - memoryCache.timestamp < CACHE_TTL_MS) {
      return {
        fixtures: memoryCache.fixtures,
        fromCache: true,
        cacheAgeHours: Math.round(((now - memoryCache.timestamp) / (1000 * 60 * 60)) * 10) / 10,
      };
    }

    const cachePaths = CACHE_FILE === BUNDLED_CACHE_FILE ? [CACHE_FILE] : [CACHE_FILE, BUNDLED_CACHE_FILE];
    for (const filePath of cachePaths) {
      try {
        if (fs.existsSync(filePath)) {
          const raw = fs.readFileSync(filePath, 'utf-8');
          const parsed = JSON.parse(raw) as CacheStructure;
          if (parsed && parsed.timestamp && now - parsed.timestamp < CACHE_TTL_MS && Array.isArray(parsed.fixtures) && parsed.fixtures.length > 0) {
            memoryCache = parsed;
            return {
              fixtures: parsed.fixtures,
              fromCache: true,
              cacheAgeHours: Math.round(((now - parsed.timestamp) / (1000 * 60 * 60)) * 10) / 10,
            };
          }
        }
      } catch (err) {
        console.warn('Failed to read poster cache file:', err);
      }
    }
  }

  // 2. Fetch fresh fixtures from Football-Data.org API if server-side key is configured
  const footballDataToken = (process.env.FOOTBALL_DATA_API_KEY || '').trim();
  if (footballDataToken) {
    try {
      const today = new Date();
      const dateFrom = today.toISOString().split('T')[0];
      const maxWindowAhead = new Date(today.getTime() + 9 * 24 * 60 * 60 * 1000);
      const dateTo = maxWindowAhead.toISOString().split('T')[0];

      const apiUrl = `https://api.football-data.org/v4/matches?dateFrom=${dateFrom}&dateTo=${dateTo}&competitions=PL,PD,BL1,SA,FL1,CL`;
      const res = await fetch(apiUrl, {
        headers: {
          'X-Auth-Token': footballDataToken,
        },
        signal: AbortSignal.timeout(3500),
      });

      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.matches) && data.matches.length > 0) {
        const parsedFixtures: PosterFixture[] = data.matches.map((m: any) => {
          const homeRaw = m.homeTeam?.name || 'Home';
          const awayRaw = m.awayTeam?.name || 'Away';
          const homeClean = normalizeTeamName(homeRaw);
          const awayClean = normalizeTeamName(awayRaw);

          const homeTeamData = teamsMap.get(homeClean) || teamsMap.get(homeRaw);
          const awayTeamData = teamsMap.get(awayClean) || teamsMap.get(awayRaw);

          // Prefer MLE-trained prediction from synced upcoming matches if present
          const matchedFallback = fallbackMatches.find(
            fm =>
              fm.homeTeam.toLowerCase() === homeClean.toLowerCase() &&
              fm.awayTeam.toLowerCase() === awayClean.toLowerCase()
          );

          const sim = simulateMatch(
            {
              homeTeam: homeClean,
              awayTeam: awayClean,
              league: m.competition?.name,
              homeElo: homeTeamData?.elo ?? 1550,
              awayElo: awayTeamData?.elo ?? 1520,
              homeAttack: matchedFallback?.pillarContext?.homeAttack,
              homeDefense: matchedFallback?.pillarContext?.homeDefense,
              awayAttack: matchedFallback?.pillarContext?.awayAttack,
              awayDefense: matchedFallback?.pillarContext?.awayDefense,
              rho: -0.10,
            },
            teamsMap
          );

          const homeCrest =
            m.homeTeam?.crest ||
            getTeamCrestUrl(homeClean) ||
            getTeamCrestUrl(homeRaw) ||
            '';
          const awayCrest =
            m.awayTeam?.crest ||
            getTeamCrestUrl(awayClean) ||
            getTeamCrestUrl(awayRaw) ||
            '';

          return {
            id: `fd_${m.id}`,
            utcDate: m.utcDate,
            dateStr: m.utcDate ? m.utcDate.split('T')[0] : dateFrom,
            status: m.status === 'IN_PLAY' ? 'IN_PLAY' : 'SCHEDULED',
            competition: {
              id: m.competition?.id,
              name: m.competition?.name || 'Top League',
              code: m.competition?.code || 'SOC',
              emblem: m.competition?.emblem || getLeagueLogoUrl(m.competition?.name || ''),
            },
            matchday: m.matchday,
            stage: m.stage,
            venue: getKnownVenue(homeClean),
            homeTeam: {
              id: m.homeTeam?.id,
              name: homeClean,
              shortName: m.homeTeam?.shortName || getTeamShortCode(homeClean),
              tla: m.homeTeam?.tla || getTeamShortCode(homeClean),
              crest: homeCrest,
              elo: homeTeamData?.elo,
            },
            awayTeam: {
              id: m.awayTeam?.id,
              name: awayClean,
              shortName: m.awayTeam?.shortName || getTeamShortCode(awayClean),
              tla: m.awayTeam?.tla || getTeamShortCode(awayClean),
              crest: awayCrest,
              elo: awayTeamData?.elo,
            },
            homeGoalsPred: matchedFallback?.homeGoalsPred ?? sim.expectedHomeGoals,
            awayGoalsPred: matchedFallback?.awayGoalsPred ?? sim.expectedAwayGoals,
            probabilities: matchedFallback?.probabilities ?? {
              homeWin: sim.homeWinProb,
              draw: sim.drawProb,
              awayWin: sim.awayWinProb,
              over25: sim.overUnder.over25,
              btts: sim.btts.yes,
            },
            odds: matchedFallback?.odds ?? {
              home: sim.fairOdds.home,
              draw: sim.fairOdds.draw,
              away: sim.fairOdds.away,
            },
            source: 'football-data.org',
          };
        });

        // Sort by earliest kickoff
        parsedFixtures.sort((a, b) => a.utcDate.localeCompare(b.utcDate));

        const cacheObj: CacheStructure = {
          timestamp: now,
          fixtures: parsedFixtures,
        };
        memoryCache = cacheObj;

        try {
          fs.writeFileSync(CACHE_FILE, JSON.stringify(cacheObj, null, 2), 'utf-8');
        } catch (err) {
          console.warn('Failed to persist poster cache to disk:', err);
        }

        return {
            fixtures: parsedFixtures,
            fromCache: false,
            cacheAgeHours: 0,
          };
        }
      } else {
        console.warn(`Football-Data.org API responded with status ${res.status}`);
      }
    } catch (err) {
      console.warn('Football-Data.org API request failed, switching to local cache/fixtures:', err);
    }
  }

  // 3. Fallback: Build poster fixtures from today/future upcoming activeMatches, or live ESPN scoreboard
  const todayIso = new Date().toISOString().split('T')[0];
  const upcomingLocal = fallbackMatches
    .filter(m => m.status === 'UPCOMING' && m.date >= todayIso)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 16);

  if (upcomingLocal.length < 3) {
    try {
      const espnResults = await Promise.race([
        Promise.all(
          ['ENG-Premier League', 'ESP-La Liga', 'ITA-Serie A', 'GER-Bundesliga', 'FRA-Ligue 1'].map(
            leagueKey => fetchEspnUpcomingFixtures(leagueKey, false).catch(() => [])
          )
        ),
        new Promise<never[]>((resolve) => setTimeout(() => resolve([]), 3500)),
      ]);
      const espnUpcoming = espnResults
        .flat()
        .filter(f => f.state === 'pre' || f.state === 'in')
        .sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso))
        .slice(0, 16);

      if (espnUpcoming.length > 0) {
        const espnPosters: PosterFixture[] = espnUpcoming.map((f, idx) => {
          const homeName = standardizeTeamName(f.homeTeam);
          const awayName = standardizeTeamName(f.awayTeam);
          const homeTeamData = teamsMap.get(homeName);
          const awayTeamData = teamsMap.get(awayName);
          const matchedFallback = fallbackMatches.find(
            fm =>
              fm.homeTeam.toLowerCase() === homeName.toLowerCase() &&
              fm.awayTeam.toLowerCase() === awayName.toLowerCase()
          );
          const sim = simulateMatch(
            {
              homeTeam: homeName,
              awayTeam: awayName,
              league: f.league,
              homeElo: homeTeamData?.elo ?? 1550,
              awayElo: awayTeamData?.elo ?? 1520,
              homeAttack: matchedFallback?.pillarContext?.homeAttack,
              homeDefense: matchedFallback?.pillarContext?.homeDefense,
              awayAttack: matchedFallback?.pillarContext?.awayAttack,
              awayDefense: matchedFallback?.pillarContext?.awayDefense,
              rho: -0.10,
            },
            teamsMap
          );
          return {
            id: `espn_poster_${f.espnId || idx + 1}`,
            utcDate: f.kickoffIso,
            dateStr: f.date,
            status: f.state === 'in' ? 'IN_PLAY' : 'SCHEDULED',
            competition: {
              name: f.league,
              code: f.league.slice(0, 3).toUpperCase(),
              emblem: getLeagueLogoUrl(f.league),
            },
            venue: f.venue || getKnownVenue(homeName),
            homeTeam: {
              name: homeName,
              shortName: getTeamShortCode(homeName),
              tla: getTeamShortCode(homeName),
              crest: getTeamCrestUrl(homeName) || '',
              elo: homeTeamData?.elo,
            },
            awayTeam: {
              name: awayName,
              shortName: getTeamShortCode(awayName),
              tla: getTeamShortCode(awayName),
              crest: getTeamCrestUrl(awayName) || '',
              elo: awayTeamData?.elo,
            },
            homeGoalsPred: matchedFallback?.homeGoalsPred ?? sim.expectedHomeGoals,
            awayGoalsPred: matchedFallback?.awayGoalsPred ?? sim.expectedAwayGoals,
            probabilities: matchedFallback?.probabilities ?? {
              homeWin: sim.homeWinProb,
              draw: sim.drawProb,
              awayWin: sim.awayWinProb,
              over25: sim.overUnder.over25,
              btts: sim.btts.yes,
            },
            odds: matchedFallback?.odds ?? {
              home: sim.fairOdds.home,
              draw: sim.fairOdds.draw,
              away: sim.fairOdds.away,
            },
            source: 'internal',
          };
        });

        memoryCache = { timestamp: now, fixtures: espnPosters };
        return {
          fixtures: espnPosters,
          fromCache: false,
          cacheAgeHours: 0,
        };
      }
    } catch (err) {
      console.warn('ESPN poster fallback failed:', err);
    }
  }

  const fallbackFixtures: PosterFixture[] = upcomingLocal.map(m => {
    const defaultKickoffUtc = `${m.date}T19:00:00Z`;
    return {
      id: `local_${m.id}`,
      utcDate: m.kickoffIso || defaultKickoffUtc,
      dateStr: m.date,
      status: 'SCHEDULED',
      competition: {
        name: m.league,
        code: m.league.slice(0, 3).toUpperCase(),
        emblem: getLeagueLogoUrl(m.league),
      },
      venue: getKnownVenue(m.homeTeam),
      homeTeam: {
        name: m.homeTeam,
        shortName: getTeamShortCode(m.homeTeam),
        tla: getTeamShortCode(m.homeTeam),
        crest: getTeamCrestUrl(m.homeTeam) || '',
        elo: teamsMap.get(m.homeTeam)?.elo,
      },
      awayTeam: {
        name: m.awayTeam,
        shortName: getTeamShortCode(m.awayTeam),
        tla: getTeamShortCode(m.awayTeam),
        crest: getTeamCrestUrl(m.awayTeam) || '',
        elo: teamsMap.get(m.awayTeam)?.elo,
      },
      homeGoalsPred: m.homeGoalsPred,
      awayGoalsPred: m.awayGoalsPred,
      probabilities: m.probabilities,
      odds: m.odds,
      source: 'internal',
    };
  });

  return {
    fixtures: fallbackFixtures,
    fromCache: false,
    cacheAgeHours: 0,
  };
}

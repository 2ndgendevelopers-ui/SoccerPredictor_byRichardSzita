import type { Match, Team, SoccerDataSyncResult } from '../../types/predictor.ts';
import { simulateMatch, calculateEloExpectedScore } from '../../utils/predictionEngine.ts';
import { getLeagueEntry, LEAGUE_DICT, standardizeTeamName } from './config.ts';
import { soccerDataCache } from './cache.ts';
import { fetchMatchHistory, type MatchHistoryRecord } from './matchHistory.ts';
import { fetchEspnUpcomingFixtures, type EspnFixtureRecord } from './espn.ts';
import { computeDaysBetween, deriveProxyXG } from '../../utils/threePillarEngine.ts';

interface RollingPillarTracker {
  homeAttack: number;
  homeDefense: number;
  awayAttack: number;
  awayDefense: number;
  xgHistory: number[];
  lastDate: string | null;
}

const K_FACTOR = 40;
const INITIAL_ELO = 1500;

function getOrCreateTeam(
  map: Map<string, Team>,
  name: string,
  league: string,
  seedMap?: Map<string, Team>
): Team {
  const canonical = standardizeTeamName(name);
  let t = map.get(canonical);
  if (!t) {
    const seed = seedMap?.get(canonical);
    t = {
      name: canonical,
      league,
      elo: seed ? seed.elo : INITIAL_ELO,
      matches: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      form: [],
    };
    map.set(canonical, t);
  }
  return t;
}

function getFormMultiplier(form: ('W' | 'D' | 'L')[]): number {
  if (form.length === 0) return 1.0;
  let pts = 0;
  for (const r of form) {
    if (r === 'W') pts += 3;
    else if (r === 'D') pts += 1;
  }
  const ppg = pts / form.length; // 0 to 3
  // Center around 1.0 (range ~0.88 to 1.12)
  return Math.round((0.88 + (ppg / 3) * 0.24) * 100) / 100;
}

function slugifyIdPart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export async function syncSoccerData(options: {
  leagues: string[];
  season: string;
  noCache?: boolean;
  seedTeams?: Team[];
  includeHistory?: boolean;
}): Promise<SoccerDataSyncResult> {
  const { leagues, season, noCache = false, seedTeams = [], includeHistory = true } = options;

  const targetLeagues = (leagues.length > 0 ? leagues : ['ENG-Premier League', 'ESP-La Liga', 'ITA-Serie A', 'GER-Bundesliga', 'FRA-Ligue 1'])
    .map(l => getLeagueEntry(l))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const hitsBefore = soccerDataCache.hits;
  const missesBefore = soccerDataCache.misses;
  const errors: string[] = [];

  const allHistory: MatchHistoryRecord[] = [];
  const allUpcoming: EspnFixtureRecord[] = [];

  const isServerless = Boolean(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const fetchBudgetMs = isServerless ? 5800 : 12000;

  const fetchAll = Promise.all(
    targetLeagues.map(async leagueEntry => {
      if (includeHistory) {
        try {
          const hist = await fetchMatchHistory(leagueEntry.key, season, noCache);
          allHistory.push(...hist);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`MatchHistory [${leagueEntry.key}]: ${msg}`);
        }
      }

      try {
        const espn = await fetchEspnUpcomingFixtures(leagueEntry.key, noCache);
        allUpcoming.push(...espn);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`ESPN [${leagueEntry.key}]: ${msg}`);
      }
    })
  );

  await Promise.race([
    fetchAll,
    new Promise<void>(resolve => setTimeout(resolve, fetchBudgetMs)),
  ]);

  // Sort historical & upcoming records deterministically so parallel network arrival order never alters IDs or stats
  allHistory.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time || '').localeCompare(b.time || '') ||
      a.leagueKey.localeCompare(b.leagueKey) ||
      a.homeTeam.localeCompare(b.homeTeam) ||
      a.awayTeam.localeCompare(b.awayTeam)
  );
  allUpcoming.sort(
    (a, b) =>
      (a.kickoffIso || a.date).localeCompare(b.kickoffIso || b.date) ||
      a.leagueKey.localeCompare(b.leagueKey) ||
      a.homeTeam.localeCompare(b.homeTeam) ||
      a.awayTeam.localeCompare(b.awayTeam) ||
      a.espnId.localeCompare(b.espnId)
  );

  const seedMap = new Map<string, Team>();
  for (const st of seedTeams) {
    seedMap.set(standardizeTeamName(st.name), st);
  }

  const liveTeamsMap = new Map<string, Team>();
  const rollingMap = new Map<string, RollingPillarTracker>();
  const getRolling = (name: string): RollingPillarTracker => {
    let r = rollingMap.get(name);
    if (!r) {
      r = {
        homeAttack: 1,
        homeDefense: 1,
        awayAttack: 1,
        awayDefense: 1,
        xgHistory: [],
        lastDate: null,
      };
      rollingMap.set(name, r);
    }
    return r;
  };
  const finishedMatches: Match[] = [];

  allHistory.forEach(rec => {
    const homeTeam = getOrCreateTeam(liveTeamsMap, rec.homeTeam, rec.league, seedMap);
    const awayTeam = getOrCreateTeam(liveTeamsMap, rec.awayTeam, rec.league, seedMap);
    const hRoll = getRolling(homeTeam.name);
    const aRoll = getRolling(awayTeam.name);

    const hRestDays = computeDaysBetween(hRoll.lastDate, rec.date, 7);
    const aRestDays = computeDaysBetween(aRoll.lastDate, rec.date, 7);
    const hXG5 =
      hRoll.xgHistory.length > 0
        ? Math.round((hRoll.xgHistory.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, hRoll.xgHistory.length)) * 100) / 100
        : 1.35;
    const aXG5 =
      aRoll.xgHistory.length > 0
        ? Math.round((aRoll.xgHistory.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, aRoll.xgHistory.length)) * 100) / 100
        : 1.15;

    const restAdvHome = hRestDays <= 3 ? 0.94 : 1.0;
    const restAdvAway = aRestDays <= 3 ? 0.93 : 1.0;

    // Pre-match prediction using current ELO + rolling form + Home/Away split + rest adjustment
    const sim = simulateMatch(
      {
        homeTeam: homeTeam.name,
        awayTeam: awayTeam.name,
        homeElo: homeTeam.elo,
        awayElo: awayTeam.elo,
        homeFormWeight: getFormMultiplier(homeTeam.form) * (0.7 + 0.3 * hRoll.homeAttack * aRoll.awayDefense) * restAdvHome,
        awayFormWeight: getFormMultiplier(awayTeam.form) * (0.7 + 0.3 * aRoll.awayAttack * hRoll.homeDefense) * restAdvAway,
        homeAdvantage: 0.35,
      },
      liveTeamsMap
    );

    const outcomePred =
      sim.homeWinProb >= sim.awayWinProb && sim.homeWinProb >= sim.drawProb
        ? 1
        : sim.awayWinProb >= sim.homeWinProb && sim.awayWinProb >= sim.drawProb
        ? 3
        : 2;

    const top1 = sim.topScores[0]?.score ?? `${Math.round(sim.expectedHomeGoals)}-${Math.round(sim.expectedAwayGoals)}`;
    const top2 = sim.topScores[1]?.score ?? top1;
    const deterministicId = `sd_hist_${season}_${slugifyIdPart(rec.leagueKey)}_${rec.date}_${slugifyIdPart(homeTeam.name)}_vs_${slugifyIdPart(awayTeam.name)}`;

    finishedMatches.push({
      id: deterministicId,
      date: rec.date,
      league: rec.league,
      homeTeam: homeTeam.name,
      awayTeam: awayTeam.name,
      homeGoalsPred: sim.expectedHomeGoals,
      awayGoalsPred: sim.expectedAwayGoals,
      scorePred1: top1,
      scorePred2: top2,
      homeGoalsPredRounded: Math.round(sim.expectedHomeGoals),
      awayGoalsPredRounded: Math.round(sim.expectedAwayGoals),
      outcomePred,
      realHomeGoals: rec.homeGoals,
      realAwayGoals: rec.awayGoals,
      realScore: `${rec.homeGoals}-${rec.awayGoals}`,
      status: 'FINISHED',
      source: 'soccerdata:MatchHistory',
      oddsSource: rec.odds.source,
      realXG:
        rec.homeXG !== null || rec.awayXG !== null
          ? { home: rec.homeXG, away: rec.awayXG }
          : undefined,
      matchStats: {
        homeShots: rec.homeShots,
        awayShots: rec.awayShots,
        homeShotsOnTarget: rec.homeShotsOnTarget,
        awayShotsOnTarget: rec.awayShotsOnTarget,
        homeCorners: rec.homeCorners,
        awayCorners: rec.awayCorners,
        referee: rec.referee,
      },
      odds: {
        home: rec.odds.home,
        draw: rec.odds.draw,
        away: rec.odds.away,
      },
      probabilities: {
        homeWin: sim.homeWinProb,
        draw: sim.drawProb,
        awayWin: sim.awayWinProb,
        over25: sim.overUnder.over25,
        btts: sim.btts.yes,
      },
      pillarContext: {
        homeRestDays: hRestDays,
        awayRestDays: aRestDays,
        homeXG5: hXG5,
        awayXG5: aXG5,
        homeAttack: Math.round(hRoll.homeAttack * 100) / 100,
        homeDefense: Math.round(hRoll.homeDefense * 100) / 100,
        awayAttack: Math.round(aRoll.awayAttack * 100) / 100,
        awayDefense: Math.round(aRoll.awayDefense * 100) / 100,
        stakes: 'STANDARD',
      },
    });

    // Update rolling proxy xG & Home/Away attack-defense splits AFTER scoring match
    const matchHomeXG = deriveProxyXG(rec.homeGoals, rec.homeXG, rec.homeShots, rec.homeShotsOnTarget, 1.38);
    const matchAwayXG = deriveProxyXG(rec.awayGoals, rec.awayXG, rec.awayShots, rec.awayShotsOnTarget, 1.14);
    const alpha = 0.14;
    hRoll.homeAttack = Math.max(0.55, Math.min(1.85, (1 - alpha) * hRoll.homeAttack + alpha * (matchHomeXG / 1.38)));
    hRoll.homeDefense = Math.max(0.55, Math.min(1.85, (1 - alpha) * hRoll.homeDefense + alpha * (matchAwayXG / 1.14)));
    aRoll.awayAttack = Math.max(0.55, Math.min(1.85, (1 - alpha) * aRoll.awayAttack + alpha * (matchAwayXG / 1.14)));
    aRoll.awayDefense = Math.max(0.55, Math.min(1.85, (1 - alpha) * aRoll.awayDefense + alpha * (matchHomeXG / 1.38)));
    hRoll.xgHistory.push(matchHomeXG);
    aRoll.xgHistory.push(matchAwayXG);
    hRoll.lastDate = rec.date;
    aRoll.lastDate = rec.date;

    // Update team ELO & stats post-match
    homeTeam.matches += 1;
    awayTeam.matches += 1;
    homeTeam.goalsFor += rec.homeGoals;
    homeTeam.goalsAgainst += rec.awayGoals;
    awayTeam.goalsFor += rec.awayGoals;
    awayTeam.goalsAgainst += rec.homeGoals;

    let homeScore = 0.5;
    let awayScore = 0.5;
    if (rec.homeGoals > rec.awayGoals) {
      homeScore = 1;
      awayScore = 0;
      homeTeam.wins += 1;
      awayTeam.losses += 1;
      homeTeam.form.push('W');
      awayTeam.form.push('L');
    } else if (rec.homeGoals < rec.awayGoals) {
      homeScore = 0;
      awayScore = 1;
      awayTeam.wins += 1;
      homeTeam.losses += 1;
      homeTeam.form.push('L');
      awayTeam.form.push('W');
    } else {
      homeTeam.draws += 1;
      awayTeam.draws += 1;
      homeTeam.form.push('D');
      awayTeam.form.push('D');
    }
    if (homeTeam.form.length > 5) homeTeam.form = homeTeam.form.slice(-5);
    if (awayTeam.form.length > 5) awayTeam.form = awayTeam.form.slice(-5);

    const expHome = calculateEloExpectedScore(homeTeam.elo, awayTeam.elo);
    const expAway = 1 - expHome;
    homeTeam.elo = Math.round(homeTeam.elo + K_FACTOR * (homeScore - expHome));
    awayTeam.elo = Math.round(awayTeam.elo + K_FACTOR * (awayScore - expAway));
  });

  const seenFinishedKeys = new Set<string>(
    finishedMatches.map(m => `${m.date}|${m.homeTeam}|${m.awayTeam}`)
  );

  // Predict today's & upcoming ESPN fixtures using live updated ELO & form
  const espnMatches: Match[] = [];
  allUpcoming.forEach((fix, idx) => {
    const homeTeam = getOrCreateTeam(liveTeamsMap, fix.homeTeam, fix.league, seedMap);
    const awayTeam = getOrCreateTeam(liveTeamsMap, fix.awayTeam, fix.league, seedMap);

    const dedupKey = `${fix.date}|${homeTeam.name}|${awayTeam.name}`;
    const isFinished =
      fix.state === 'post' && fix.homeGoals !== null && fix.awayGoals !== null;

    if (isFinished && seenFinishedKeys.has(dedupKey)) {
      return;
    }

    const hRoll = getRolling(homeTeam.name);
    const aRoll = getRolling(awayTeam.name);
    const hRestDays = computeDaysBetween(hRoll.lastDate, fix.date, 7);
    const aRestDays = computeDaysBetween(aRoll.lastDate, fix.date, 7);
    const hXG5 =
      hRoll.xgHistory.length > 0
        ? Math.round((hRoll.xgHistory.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, hRoll.xgHistory.length)) * 100) / 100
        : 1.35;
    const aXG5 =
      aRoll.xgHistory.length > 0
        ? Math.round((aRoll.xgHistory.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, aRoll.xgHistory.length)) * 100) / 100
        : 1.15;

    const sim = simulateMatch(
      {
        homeTeam: homeTeam.name,
        awayTeam: awayTeam.name,
        homeElo: homeTeam.elo,
        awayElo: awayTeam.elo,
        homeFormWeight: getFormMultiplier(homeTeam.form) * (0.7 + 0.3 * hRoll.homeAttack * aRoll.awayDefense) * (hRestDays <= 3 ? 0.94 : 1),
        awayFormWeight: getFormMultiplier(awayTeam.form) * (0.7 + 0.3 * aRoll.awayAttack * hRoll.homeDefense) * (aRestDays <= 3 ? 0.93 : 1),
        homeAdvantage: 0.35,
      },
      liveTeamsMap
    );

    const outcomePred =
      sim.homeWinProb >= sim.awayWinProb && sim.homeWinProb >= sim.drawProb
        ? 1
        : sim.awayWinProb >= sim.homeWinProb && sim.awayWinProb >= sim.drawProb
        ? 3
        : 2;

    const top1 = sim.topScores[0]?.score ?? `${Math.round(sim.expectedHomeGoals)}-${Math.round(sim.expectedAwayGoals)}`;
    const top2 = sim.topScores[1]?.score ?? top1;

    espnMatches.push({
      id: `sd_espn_${fix.espnId || idx + 1}`,
      date: fix.date,
      kickoffIso: fix.kickoffIso,
      matchState: fix.state,
      league: fix.league,
      homeTeam: homeTeam.name,
      awayTeam: awayTeam.name,
      homeGoalsPred: sim.expectedHomeGoals,
      awayGoalsPred: sim.expectedAwayGoals,
      scorePred1: top1,
      scorePred2: top2,
      homeGoalsPredRounded: Math.round(sim.expectedHomeGoals),
      awayGoalsPredRounded: Math.round(sim.expectedAwayGoals),
      outcomePred,
      realHomeGoals: isFinished ? fix.homeGoals : null,
      realAwayGoals: isFinished ? fix.awayGoals : null,
      realScore: isFinished ? `${fix.homeGoals}-${fix.awayGoals}` : null,
      status: isFinished ? 'FINISHED' : 'UPCOMING',
      source: 'soccerdata:ESPN',
      oddsSource: 'Model Fair + 5% Vig',
      venue: fix.venue,
      odds: {
        home: Math.round(sim.fairOdds.home * 0.95 * 100) / 100,
        draw: Math.round(sim.fairOdds.draw * 0.95 * 100) / 100,
        away: Math.round(sim.fairOdds.away * 0.95 * 100) / 100,
      },
      probabilities: {
        homeWin: sim.homeWinProb,
        draw: sim.drawProb,
        awayWin: sim.awayWinProb,
        over25: sim.overUnder.over25,
        btts: sim.btts.yes,
      },
      pillarContext: {
        homeRestDays: hRestDays,
        awayRestDays: aRestDays,
        homeXG5: hXG5,
        awayXG5: aXG5,
        homeAttack: Math.round(hRoll.homeAttack * 100) / 100,
        homeDefense: Math.round(hRoll.homeDefense * 100) / 100,
        awayAttack: Math.round(aRoll.awayAttack * 100) / 100,
        awayDefense: Math.round(aRoll.awayDefense * 100) / 100,
        stakes: 'STANDARD',
      },
    });
  });

  // Order upcoming/today ESPN matches first (chronological), then historical finished newest-first
  espnMatches.sort((a, b) => (a.kickoffIso || a.date).localeCompare(b.kickoffIso || b.date));
  finishedMatches.sort((a, b) => b.date.localeCompare(a.date));

  const upcomingMatches = espnMatches.filter(m => m.status === 'UPCOMING');
  const combinedMatches = [...espnMatches, ...finishedMatches];
  const updatedTeams = Array.from(liveTeamsMap.values()).sort((a, b) => b.elo - a.elo);

  return {
    syncedAt: new Date().toISOString(),
    season,
    leaguesSynced: targetLeagues.map(l => l.key),
    finishedMatchesCount: finishedMatches.length,
    upcomingFixturesCount: upcomingMatches.length,
    teamsUpdatedCount: updatedTeams.length,
    cacheHits: soccerDataCache.hits - hitsBefore,
    cacheMisses: soccerDataCache.misses - missesBefore,
    matches: combinedMatches,
    teams: updatedTeams,
    errors,
  };
}

export function getSupportedLeagues() {
  return LEAGUE_DICT;
}

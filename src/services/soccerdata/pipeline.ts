import type { Match, Team, SoccerDataSyncResult } from '../../types/predictor.ts';
import { getLeagueEntry, LEAGUE_DICT, standardizeTeamName } from './config.ts';
import { soccerDataCache } from './cache.ts';
import { fetchMatchHistory, type MatchHistoryRecord } from './matchHistory.ts';
import { fetchEspnUpcomingFixtures, type EspnFixtureRecord } from './espn.ts';
import { computeDaysBetween } from '../../utils/threePillarEngine.ts';
import {
  computeMoVEloUpdate,
  fitDixonColesMle,
  predictMatchWithMle,
  shotQualitySignal,
  TOP_FLIGHT_LEAGUE_NAMES,
  type DixonColesMleModel,
  type H2HScoreRecord,
  type MleMatchInput,
} from '../../utils/dixonColesMle.ts';

export interface TaggedHistoryRecord extends MatchHistoryRecord {
  seasonTag: string;
}

const PARTNER_LEAGUE_MAP: Record<string, string[]> = {
  'ENG-Premier League': ['ENG-Championship'],
  'ESP-La Liga': ['ESP-Segunda División'],
  'ITA-Serie A': ['ITA-Serie B'],
  'GER-Bundesliga': ['GER-2. Bundesliga'],
  'FRA-Ligue 1': ['FRA-Ligue 2'],
};

const TOP_LEAGUE_INITIAL_ELO = 1500;
const TIER2_INITIAL_ELO = 1380;

let latestTrainedMleModel: DixonColesMleModel | null = null;
let latestCachedTrainingHistory: TaggedHistoryRecord[] = [];
let latestH2HIndex = new Map<string, H2HScoreRecord[]>();

export function getLatestTrainedMleModel(): DixonColesMleModel | null {
  return latestTrainedMleModel;
}

export function getLatestCachedTrainingHistory(): TaggedHistoryRecord[] {
  return latestCachedTrainingHistory;
}

export function getLatestH2HForPair(homeTeam: string, awayTeam: string): H2HScoreRecord[] {
  const pairKey = [standardizeTeamName(homeTeam), standardizeTeamName(awayTeam)].sort().join('|');
  return latestH2HIndex.get(pairKey) || [];
}

function getPreviousSeasons(season: string): [string, string] {
  const startYr = parseInt(season.slice(0, 2), 10);
  if (!Number.isFinite(startYr)) return ['2526', '2425'];
  const prev1 = `${String(Math.max(0, startYr - 1)).padStart(2, '0')}${String(startYr).padStart(2, '0')}`;
  const prev2 = `${String(Math.max(0, startYr - 2)).padStart(2, '0')}${String(Math.max(0, startYr - 1)).padStart(2, '0')}`;
  return [prev1, prev2];
}

function getOrCreateTeam(
  map: Map<string, Team>,
  name: string,
  league: string,
  seedMap?: Map<string, Team>,
  isTopFlight = true
): Team {
  const canonical = standardizeTeamName(name);
  let t = map.get(canonical);
  if (!t) {
    const seed = seedMap?.get(canonical);
    const defaultElo = isTopFlight ? TOP_LEAGUE_INITIAL_ELO : TIER2_INITIAL_ELO;
    t = {
      name: canonical,
      league,
      elo: seed ? Math.round(seed.elo * 0.6 + defaultElo * 0.4) : defaultElo,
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

function slugifyIdPart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function toMleInput(r: MatchHistoryRecord): MleMatchInput {
  return {
    date: r.date,
    league: r.league,
    homeTeam: r.homeTeam,
    awayTeam: r.awayTeam,
    homeGoals: r.homeGoals,
    awayGoals: r.awayGoals,
    homeXG: r.homeXG,
    awayXG: r.awayXG,
    homeShots: r.homeShots,
    awayShots: r.awayShots,
    homeShotsOnTarget: r.homeShotsOnTarget,
    awayShotsOnTarget: r.awayShotsOnTarget,
    homeCorners: r.homeCorners,
    awayCorners: r.awayCorners,
  };
}

function addDaysIso(isoDate: string, days: number): string {
  const ms = Date.parse(isoDate.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

export async function syncSoccerData(options: {
  leagues: string[];
  season: string;
  noCache?: boolean;
  seedTeams?: Team[];
  includeHistory?: boolean;
}): Promise<SoccerDataSyncResult> {
  const { leagues, season, noCache = false, seedTeams = [], includeHistory = true } = options;

  const targetLeagues = (
    leagues.length > 0
      ? leagues
      : ['ENG-Premier League', 'ESP-La Liga', 'ITA-Serie A', 'GER-Bundesliga', 'FRA-Ligue 1']
  )
    .map(l => getLeagueEntry(l))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const targetLeagueKeys = new Set(targetLeagues.map(l => l.key));
  const [prevSeason1, prevSeason2] = getPreviousSeasons(season);

  const hitsBefore = soccerDataCache.hits;
  const missesBefore = soccerDataCache.misses;
  const errors: string[] = [];

  const collectedHistory: TaggedHistoryRecord[] = [];
  const allUpcoming: EspnFixtureRecord[] = [];

  const isServerless = Boolean(
    process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME
  );
  const fetchBudgetMs = isServerless ? 6500 : 12000;

  // Determine partner Tier-2 divisions for promotion history awareness
  const partnerKeys = new Set<string>();
  for (const tl of targetLeagues) {
    (PARTNER_LEAGUE_MAP[tl.key] || []).forEach(pk => partnerKeys.add(pk));
  }

  const fetchTasks: Promise<void>[] = [];

  for (const leagueEntry of targetLeagues) {
    if (includeHistory) {
      for (const s of [season, prevSeason1, prevSeason2]) {
        fetchTasks.push(
          fetchMatchHistory(leagueEntry.key, s, s === season ? noCache : false)
            .then(hist => {
              for (const rec of hist) {
                collectedHistory.push({ ...rec, seasonTag: s });
              }
            })
            .catch(err => {
              if (s === season) {
                const msg = err instanceof Error ? err.message : String(err);
                errors.push(`MatchHistory [${leagueEntry.key}]: ${msg}`);
              }
            })
        );
      }
    }

    fetchTasks.push(
      fetchEspnUpcomingFixtures(leagueEntry.key, noCache)
        .then(espn => {
          allUpcoming.push(...espn);
        })
        .catch(err => {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`ESPN [${leagueEntry.key}]: ${msg}`);
        })
    );
  }

  if (includeHistory) {
    for (const pk of partnerKeys) {
      for (const s of [season, prevSeason1]) {
        fetchTasks.push(
          fetchMatchHistory(pk, s, false)
            .then(hist => {
              for (const rec of hist) {
                collectedHistory.push({ ...rec, seasonTag: s });
              }
            })
            .catch(() => {
              // Partner tier-2 fetch is best-effort enrichment
            })
        );
      }
    }
  }

  await Promise.race([
    Promise.all(fetchTasks),
    new Promise<void>(resolve => setTimeout(resolve, fetchBudgetMs)),
  ]);

  // Deduplicate & deterministically sort all historical records
  let effectiveHistory: TaggedHistoryRecord[];
  if (includeHistory && collectedHistory.length > 0) {
    const dedupHist = new Map<string, TaggedHistoryRecord>();
    for (const r of collectedHistory) {
      const k = `${r.date}|${r.leagueKey}|${r.homeTeam}|${r.awayTeam}`;
      if (!dedupHist.has(k)) {
        dedupHist.set(k, r);
      }
    }
    effectiveHistory = Array.from(dedupHist.values()).sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.time || '').localeCompare(b.time || '') ||
        a.leagueKey.localeCompare(b.leagueKey) ||
        a.homeTeam.localeCompare(b.homeTeam) ||
        a.awayTeam.localeCompare(b.awayTeam)
    );
    latestCachedTrainingHistory = effectiveHistory;
  } else {
    effectiveHistory = latestCachedTrainingHistory;
  }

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

  const allEloMap = new Map<string, number>();
  const targetLeagueTeamsMap = new Map<string, Team>();
  const xgHistoryMap = new Map<string, number[]>();
  const lastDateMap = new Map<string, string>();
  const h2hHistoryMap = new Map<string, H2HScoreRecord[]>();

  const finishedMatches: Match[] = [];

  if (includeHistory && effectiveHistory.length > 0) {
    const mleInputsAll = effectiveHistory.map(toMleInput);

    // Track off-season ELO mean reversion (22% regression toward division average)
    let lastFootballYear = '';
    let activeMleModel: DixonColesMleModel | null = null;
    let nextRefitDate = '';

    for (let i = 0; i < effectiveHistory.length; i++) {
      const rec = effectiveHistory[i];
      const isTopFlight = TOP_FLIGHT_LEAGUE_NAMES.has(rec.league);

      const monthNum = parseInt(rec.date.slice(5, 7), 10) || 8;
      const yrNum = parseInt(rec.date.slice(0, 4), 10) || 2026;
      const footballSeasonYear = String(monthNum >= 7 ? yrNum : yrNum - 1);
      if (lastFootballYear && footballSeasonYear !== lastFootballYear) {
        for (const [tName, val] of allEloMap.entries()) {
          allEloMap.set(tName, Math.round(val * 0.78 + 1500 * 0.22));
        }
        for (const t of targetLeagueTeamsMap.values()) {
          t.elo = Math.round(t.elo * 0.78 + 1500 * 0.22);
        }
      }
      lastFootballYear = footballSeasonYear;

      const defaultH = isTopFlight ? TOP_LEAGUE_INITIAL_ELO : TIER2_INITIAL_ELO;
      const defaultA = isTopFlight ? TOP_LEAGUE_INITIAL_ELO : TIER2_INITIAL_ELO;
      const hSeed = seedMap.get(rec.homeTeam);
      const aSeed = seedMap.get(rec.awayTeam);
      if (!allEloMap.has(rec.homeTeam)) {
        allEloMap.set(
          rec.homeTeam,
          hSeed && isTopFlight ? Math.round(hSeed.elo * 0.55 + defaultH * 0.45) : defaultH
        );
      }
      if (!allEloMap.has(rec.awayTeam)) {
        allEloMap.set(
          rec.awayTeam,
          aSeed && isTopFlight ? Math.round(aSeed.elo * 0.55 + defaultA * 0.45) : defaultA
        );
      }

      const preMatchHomeElo = allEloMap.get(rec.homeTeam)!;
      const preMatchAwayElo = allEloMap.get(rec.awayTeam)!;

      // Only emit Match records & run walk-forward MLE prediction for the target season & leagues
      const isTargetMatch =
        rec.seasonTag === season && targetLeagueKeys.has(rec.leagueKey);

      if (isTargetMatch) {
        const homeTeam = getOrCreateTeam(
          targetLeagueTeamsMap,
          rec.homeTeam,
          rec.league,
          seedMap,
          true
        );
        const awayTeam = getOrCreateTeam(
          targetLeagueTeamsMap,
          rec.awayTeam,
          rec.league,
          seedMap,
          true
        );
        // Keep team ELO synced with multi-season MoV ELO
        homeTeam.elo = preMatchHomeElo;
        awayTeam.elo = preMatchAwayElo;
        homeTeam.league = rec.league;
        awayTeam.league = rec.league;

        // Strictly chronological refit (only uses matches strictly < rec.date) every 4 days
        if (!activeMleModel || rec.date >= nextRefitDate) {
          let trainEnd = i;
          while (trainEnd > 0 && effectiveHistory[trainEnd - 1].date >= rec.date) {
            trainEnd--;
          }
          activeMleModel = fitDixonColesMle(mleInputsAll.slice(0, trainEnd), rec.date);
          nextRefitDate = addDaysIso(rec.date, 4);
        }

        const hRestDays = computeDaysBetween(lastDateMap.get(homeTeam.name), rec.date, 7);
        const aRestDays = computeDaysBetween(lastDateMap.get(awayTeam.name), rec.date, 7);
        const hXgHist = xgHistoryMap.get(homeTeam.name) || [];
        const aXgHist = xgHistoryMap.get(awayTeam.name) || [];
        const hXG5 =
          hXgHist.length > 0
            ? Math.round(
                (hXgHist.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, hXgHist.length)) * 100
              ) / 100
            : 1.4;
        const aXG5 =
          aXgHist.length > 0
            ? Math.round(
                (aXgHist.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, aXgHist.length)) * 100
              ) / 100
            : 1.18;

        const pairKey = [homeTeam.name, awayTeam.name].sort().join('|');
        const h2hPrior = h2hHistoryMap.get(pairKey) || [];

        const pred = predictMatchWithMle(activeMleModel, {
          league: rec.league,
          homeTeam: homeTeam.name,
          awayTeam: awayTeam.name,
          homeElo: preMatchHomeElo,
          awayElo: preMatchAwayElo,
          homeRestDays: hRestDays,
          awayRestDays: aRestDays,
          h2hMeetings: h2hPrior,
        });

        const outcomePred =
          pred.homeWinProb >= pred.awayWinProb && pred.homeWinProb >= pred.drawProb
            ? 1
            : pred.awayWinProb >= pred.homeWinProb && pred.awayWinProb >= pred.drawProb
            ? 3
            : 2;

        const top1 =
          pred.topScores[0]?.score ??
          `${Math.round(pred.expectedHomeGoals)}-${Math.round(pred.expectedAwayGoals)}`;
        const top2 = pred.topScores[1]?.score ?? top1;
        const deterministicId = `sd_hist_${season}_${slugifyIdPart(rec.leagueKey)}_${rec.date}_${slugifyIdPart(homeTeam.name)}_vs_${slugifyIdPart(awayTeam.name)}`;

        finishedMatches.push({
          id: deterministicId,
          date: rec.date,
          league: rec.league,
          homeTeam: homeTeam.name,
          awayTeam: awayTeam.name,
          homeGoalsPred: pred.expectedHomeGoals,
          awayGoalsPred: pred.expectedAwayGoals,
          scorePred1: top1,
          scorePred2: top2,
          homeGoalsPredRounded: Math.round(pred.expectedHomeGoals),
          awayGoalsPredRounded: Math.round(pred.expectedAwayGoals),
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
            ...(rec.bookmakerMarkets?.ou25
              ? {
                  over25: rec.bookmakerMarkets.ou25.over,
                  under25: rec.bookmakerMarkets.ou25.under,
                }
              : {}),
          },
          probabilities: {
            homeWin: pred.homeWinProb,
            draw: pred.drawProb,
            awayWin: pred.awayWinProb,
            over25: pred.over25,
            btts: pred.bttsYes,
          },
          pillarContext: {
            homeRestDays: hRestDays,
            awayRestDays: aRestDays,
            homeXG5: hXG5,
            awayXG5: aXG5,
            homeAttack: pred.homeAttackMult,
            homeDefense: pred.homeDefenseMult,
            awayAttack: pred.awayAttackMult,
            awayDefense: pred.awayDefenseMult,
            stakes: 'STANDARD',
          },
        });

        homeTeam.matches += 1;
        awayTeam.matches += 1;
        homeTeam.goalsFor += rec.homeGoals;
        homeTeam.goalsAgainst += rec.awayGoals;
        awayTeam.goalsFor += rec.awayGoals;
        awayTeam.goalsAgainst += rec.homeGoals;

        if (rec.homeGoals > rec.awayGoals) {
          homeTeam.wins += 1;
          awayTeam.losses += 1;
          homeTeam.form.push('W');
          awayTeam.form.push('L');
        } else if (rec.homeGoals < rec.awayGoals) {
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
      }

      // Post-match state updates across ALL seasons & divisions (MoV ELO, xG, rest, H2H)
      const hShotXG = shotQualitySignal(
        rec.homeGoals,
        rec.homeXG,
        rec.homeShots,
        rec.homeShotsOnTarget,
        rec.homeCorners
      );
      const aShotXG = shotQualitySignal(
        rec.awayGoals,
        rec.awayXG,
        rec.awayShots,
        rec.awayShotsOnTarget,
        rec.awayCorners
      );
      const matchHomeXG = Math.round((0.46 * rec.homeGoals + 0.54 * hShotXG) * 100) / 100;
      const matchAwayXG = Math.round((0.46 * rec.awayGoals + 0.54 * aShotXG) * 100) / 100;

      const hxList = xgHistoryMap.get(rec.homeTeam) || [];
      hxList.push(matchHomeXG);
      if (hxList.length > 15) hxList.shift();
      xgHistoryMap.set(rec.homeTeam, hxList);

      const axList = xgHistoryMap.get(rec.awayTeam) || [];
      axList.push(matchAwayXG);
      if (axList.length > 15) axList.shift();
      xgHistoryMap.set(rec.awayTeam, axList);

      lastDateMap.set(rec.homeTeam, rec.date);
      lastDateMap.set(rec.awayTeam, rec.date);

      const pairKey = [rec.homeTeam, rec.awayTeam].sort().join('|');
      const h2hArr = h2hHistoryMap.get(pairKey) || [];
      h2hArr.push({
        homeTeam: rec.homeTeam,
        awayTeam: rec.awayTeam,
        homeGoals: rec.homeGoals,
        awayGoals: rec.awayGoals,
      });
      if (h2hArr.length > 10) h2hArr.shift();
      h2hHistoryMap.set(pairKey, h2hArr);

      const { nextHomeElo, nextAwayElo } = computeMoVEloUpdate(
        preMatchHomeElo,
        preMatchAwayElo,
        rec.homeGoals,
        rec.awayGoals,
        26,
        55
      );
      allEloMap.set(rec.homeTeam, nextHomeElo);
      allEloMap.set(rec.awayTeam, nextAwayElo);

      if (targetLeagueTeamsMap.has(rec.homeTeam)) {
        targetLeagueTeamsMap.get(rec.homeTeam)!.elo = nextHomeElo;
      }
      if (targetLeagueTeamsMap.has(rec.awayTeam)) {
        targetLeagueTeamsMap.get(rec.awayTeam)!.elo = nextAwayElo;
      }
    }

    // Fit full up-to-the-minute Dixon-Coles MLE model across all historical matches for upcoming fixtures
    const todayIso = new Date().toISOString().slice(0, 10);
    latestTrainedMleModel = fitDixonColesMle(mleInputsAll, todayIso);
    latestH2HIndex = h2hHistoryMap;
  } else if (effectiveHistory.length > 0 && !latestTrainedMleModel) {
    const todayIso = new Date().toISOString().slice(0, 10);
    latestTrainedMleModel = fitDixonColesMle(effectiveHistory.map(toMleInput), todayIso);
  }

  // Fallback empty model if completely offline and never trained yet
  const activeUpcomingModel: DixonColesMleModel =
    latestTrainedMleModel ??
    fitDixonColesMle([], new Date().toISOString().slice(0, 10));

  const seenFinishedKeys = new Set<string>();
  for (const m of finishedMatches) {
    seenFinishedKeys.add(`${m.date}|${m.homeTeam}|${m.awayTeam}`);
    seenFinishedKeys.add(`${addDaysIso(m.date, -1)}|${m.homeTeam}|${m.awayTeam}`);
    seenFinishedKeys.add(`${addDaysIso(m.date, 1)}|${m.homeTeam}|${m.awayTeam}`);
  }

  // Predict today's & upcoming ESPN fixtures using full multi-season MLE + MoV ELO + Venue + Momentum + H2H
  const espnMatches: Match[] = [];
  allUpcoming.forEach((fix, idx) => {
    const homeTeam = getOrCreateTeam(
      targetLeagueTeamsMap,
      fix.homeTeam,
      fix.league,
      seedMap,
      true
    );
    const awayTeam = getOrCreateTeam(
      targetLeagueTeamsMap,
      fix.awayTeam,
      fix.league,
      seedMap,
      true
    );

    const hElo = allEloMap.get(homeTeam.name) ?? homeTeam.elo;
    const aElo = allEloMap.get(awayTeam.name) ?? awayTeam.elo;
    homeTeam.elo = hElo;
    awayTeam.elo = aElo;

    const dedupKey = `${fix.date}|${homeTeam.name}|${awayTeam.name}`;
    const isFinished =
      fix.state === 'post' && fix.homeGoals !== null && fix.awayGoals !== null;

    if (isFinished && seenFinishedKeys.has(dedupKey)) {
      return;
    }

    const hRestDays = computeDaysBetween(lastDateMap.get(homeTeam.name), fix.date, 7);
    const aRestDays = computeDaysBetween(lastDateMap.get(awayTeam.name), fix.date, 7);
    const hXgHist = xgHistoryMap.get(homeTeam.name) || [];
    const aXgHist = xgHistoryMap.get(awayTeam.name) || [];
    const hXG5 =
      hXgHist.length > 0
        ? Math.round(
            (hXgHist.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, hXgHist.length)) * 100
          ) / 100
        : 1.4;
    const aXG5 =
      aXgHist.length > 0
        ? Math.round(
            (aXgHist.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, aXgHist.length)) * 100
          ) / 100
        : 1.18;

    const pairKey = [homeTeam.name, awayTeam.name].sort().join('|');
    const h2hPrior = h2hHistoryMap.get(pairKey) || latestH2HIndex.get(pairKey) || [];

    const pred = predictMatchWithMle(activeUpcomingModel, {
      league: fix.league,
      homeTeam: homeTeam.name,
      awayTeam: awayTeam.name,
      homeElo: hElo,
      awayElo: aElo,
      homeRestDays: hRestDays,
      awayRestDays: aRestDays,
      h2hMeetings: h2hPrior,
    });

    const outcomePred =
      pred.homeWinProb >= pred.awayWinProb && pred.homeWinProb >= pred.drawProb
        ? 1
        : pred.awayWinProb >= pred.homeWinProb && pred.awayWinProb >= pred.drawProb
        ? 3
        : 2;

    const top1 =
      pred.topScores[0]?.score ??
      `${Math.round(pred.expectedHomeGoals)}-${Math.round(pred.expectedAwayGoals)}`;
    const top2 = pred.topScores[1]?.score ?? top1;

    espnMatches.push({
      id: `sd_espn_${fix.espnId || idx + 1}`,
      date: fix.date,
      kickoffIso: fix.kickoffIso,
      matchState: fix.state,
      league: fix.league,
      homeTeam: homeTeam.name,
      awayTeam: awayTeam.name,
      homeGoalsPred: pred.expectedHomeGoals,
      awayGoalsPred: pred.expectedAwayGoals,
      scorePred1: top1,
      scorePred2: top2,
      homeGoalsPredRounded: Math.round(pred.expectedHomeGoals),
      awayGoalsPredRounded: Math.round(pred.expectedAwayGoals),
      outcomePred,
      realHomeGoals: isFinished ? fix.homeGoals : null,
      realAwayGoals: isFinished ? fix.awayGoals : null,
      realScore: isFinished ? `${fix.homeGoals}-${fix.awayGoals}` : null,
      status: isFinished ? 'FINISHED' : 'UPCOMING',
      source: 'soccerdata:ESPN',
      oddsSource: fix.odds ? fix.odds.source : 'Model Fair',
      venue: fix.venue,
      odds: fix.odds
        ? {
            home: fix.odds.home,
            draw: fix.odds.draw,
            away: fix.odds.away,
            ...(fix.odds.over25 ? { over25: fix.odds.over25 } : {}),
            ...(fix.odds.under25 ? { under25: fix.odds.under25 } : {}),
          }
        : {
            home: pred.fairOdds.home,
            draw: pred.fairOdds.draw,
            away: pred.fairOdds.away,
          },
      probabilities: {
        homeWin: pred.homeWinProb,
        draw: pred.drawProb,
        awayWin: pred.awayWinProb,
        over25: pred.over25,
        btts: pred.bttsYes,
      },
      pillarContext: {
        homeRestDays: hRestDays,
        awayRestDays: aRestDays,
        homeXG5: hXG5,
        awayXG5: aXG5,
        homeAttack: pred.homeAttackMult,
        homeDefense: pred.homeDefenseMult,
        awayAttack: pred.awayAttackMult,
        awayDefense: pred.awayDefenseMult,
        stakes: 'STANDARD',
      },
    });
  });

  // Order upcoming/today ESPN matches first (chronological), then historical finished newest-first
  espnMatches.sort((a, b) => (a.kickoffIso || a.date).localeCompare(b.kickoffIso || b.date));
  finishedMatches.sort((a, b) => b.date.localeCompare(a.date));

  const upcomingMatches = espnMatches.filter(m => m.status === 'UPCOMING');
  const combinedMatches = [...espnMatches, ...finishedMatches];
  const updatedTeams = Array.from(targetLeagueTeamsMap.values()).sort((a, b) => b.elo - a.elo);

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

/**
 * Fetches & deduplicates genuine Football-Data.co.uk match history across all configured
 * leagues and requested seasons (cached cleanly via soccerDataCache) for walk-forward diagnostics.
 */
export async function fetchDiagnosticHistoryAcrossLeagues(options?: {
  seasons?: string[];
  leagueKeys?: string[];
}): Promise<TaggedHistoryRecord[]> {
  const seasons = options?.seasons?.length ? options.seasons : ['2425', '2526', '2627'];
  const leagueList =
    options?.leagueKeys?.length
      ? LEAGUE_DICT.filter(l => options.leagueKeys!.includes(l.key))
      : LEAGUE_DICT;

  const cacheKey = `diagHist:${leagueList.map(l => l.MatchHistory).join(',')}:${seasons.join(',')}`;
  const cached = soccerDataCache.get<TaggedHistoryRecord[]>(cacheKey);
  if (cached && cached.length > 0) {
    return cached;
  }

  const collected: TaggedHistoryRecord[] = [];
  const tasks: Promise<void>[] = [];

  for (const leagueEntry of leagueList) {
    for (const seasonTag of seasons) {
      tasks.push(
        fetchMatchHistory(leagueEntry.key, seasonTag, false)
          .then(rows => {
            for (const row of rows) {
              collected.push({ ...row, seasonTag });
            }
          })
          .catch(() => {
            // Season CSV may be unavailable for some leagues; handled gracefully
          })
      );
    }
  }

  await Promise.all(tasks);

  const dedup = new Map<string, TaggedHistoryRecord>();
  for (const rec of collected) {
    const k = `${rec.date}|${rec.leagueKey}|${rec.homeTeam}|${rec.awayTeam}`;
    if (!dedup.has(k)) {
      dedup.set(k, rec);
    }
  }

  const sorted = Array.from(dedup.values()).sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time || '').localeCompare(b.time || '') ||
      a.leagueKey.localeCompare(b.leagueKey) ||
      a.homeTeam.localeCompare(b.homeTeam) ||
      a.awayTeam.localeCompare(b.awayTeam)
  );

  if (sorted.length > 0) {
    soccerDataCache.set(cacheKey, 'soccerdata:DiagnosticMultiSeason', sorted, 20 * 60 * 1000);
  }
  return sorted;
}

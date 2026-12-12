import type { Match, PreviousMeeting } from '../../types/predictor.ts';
import { getLeagueEntry, standardizeTeamName } from './config.ts';
import { fetchMatchHistory, type MatchHistoryRecord } from './matchHistory.ts';
import { normalizeTeamCompareKey, matchToPreviousMeeting } from '../../utils/h2hUtils.ts';

const PARTNER_LEAGUE_MAP: Record<string, string[]> = {
  'ENG-Premier League': ['ENG-Championship'],
  'ENG-Championship': ['ENG-Premier League'],
  'ESP-La Liga': ['ESP-Segunda División'],
  'ESP-Segunda División': ['ESP-La Liga'],
  'ITA-Serie A': ['ITA-Serie B'],
  'ITA-Serie B': ['ITA-Serie A'],
  'GER-Bundesliga': ['GER-2. Bundesliga'],
  'GER-2. Bundesliga': ['GER-Bundesliga'],
  'FRA-Ligue 1': ['FRA-Ligue 2'],
  'FRA-Ligue 2': ['FRA-Ligue 1'],
};

const H2H_SEASONS = ['2627', '2526', '2425'] as const;

function historyToPreviousMeeting(rec: MatchHistoryRecord, season: string): PreviousMeeting {
  return {
    id: `h2h_${season}_${rec.leagueKey}_${rec.date}_${rec.homeTeam}_vs_${rec.awayTeam}`,
    date: rec.date,
    league: rec.league,
    homeTeam: standardizeTeamName(rec.homeTeam),
    awayTeam: standardizeTeamName(rec.awayTeam),
    homeGoals: rec.homeGoals,
    awayGoals: rec.awayGoals,
    score: `${rec.homeGoals}-${rec.awayGoals}`,
    season: `${season.slice(0, 2)}/${season.slice(2, 4)}`,
  };
}

async function fetchLeagueHistoryAcrossSeasons(
  leagueKeys: string[],
  seasons: readonly string[]
): Promise<PreviousMeeting[]> {
  const uniqueKeys = Array.from(new Set(leagueKeys));
  const tasks: Promise<PreviousMeeting[]>[] = [];

  for (const lKey of uniqueKeys) {
    const entry = getLeagueEntry(lKey);
    if (!entry) continue;
    for (const season of seasons) {
      tasks.push(
        fetchMatchHistory(entry.key, season, false)
          .then(rows => rows.map(r => historyToPreviousMeeting(r, season)))
          .catch(() => [])
      );
    }
  }

  const settled = await Promise.all(tasks);
  return settled.flat();
}

export async function getH2HMapForMatches(
  targetMatches: Match[],
  allActiveMatches: Match[]
): Promise<Record<string, PreviousMeeting[]>> {
  const upcomingOrRecent = targetMatches.filter(m => m.status !== 'FINISHED');
  const poolTargets = upcomingOrRecent.length > 0 ? upcomingOrRecent : targetMatches.slice(0, 40);

  const leagueKeys = new Set<string>();
  for (const m of poolTargets) {
    const entry = getLeagueEntry(m.league);
    if (entry) {
      leagueKeys.add(entry.key);
      const partners = PARTNER_LEAGUE_MAP[entry.key] || [];
      partners.forEach(p => leagueKeys.add(p));
    }
  }

  // Fetch cached historical seasons (26/27 + 25/26 + 24/25) with short budget
  const historyMeetings = await Promise.race([
    fetchLeagueHistoryAcrossSeasons(Array.from(leagueKeys), H2H_SEASONS),
    new Promise<PreviousMeeting[]>(resolve => setTimeout(() => resolve([]), 4500)),
  ]);

  // Index all finished games by canonical team pair
  const pairIndex = new Map<string, Map<string, PreviousMeeting>>();

  const indexMeeting = (item: PreviousMeeting | null) => {
    if (!item) return;
    const hKey = normalizeTeamCompareKey(item.homeTeam);
    const aKey = normalizeTeamCompareKey(item.awayTeam);
    if (!hKey || !aKey) return;
    const pairKey = [hKey, aKey].sort().join('|');
    let byDate = pairIndex.get(pairKey);
    if (!byDate) {
      byDate = new Map<string, PreviousMeeting>();
      pairIndex.set(pairKey, byDate);
    }
    const dedupKey = `${item.date}|${pairKey}`;
    if (!byDate.has(dedupKey)) {
      byDate.set(dedupKey, item);
    }
  };

  for (const hm of historyMeetings) indexMeeting(hm);
  for (const am of allActiveMatches) indexMeeting(matchToPreviousMeeting(am));

  const byMatchId: Record<string, PreviousMeeting[]> = {};

  for (const m of poolTargets) {
    const hKey = normalizeTeamCompareKey(standardizeTeamName(m.homeTeam));
    const aKey = normalizeTeamCompareKey(standardizeTeamName(m.awayTeam));
    const pairKey = [hKey, aKey].sort().join('|');
    const foundMap = pairIndex.get(pairKey);
    if (!foundMap || foundMap.size === 0) continue;

    const sorted = Array.from(foundMap.values())
      .filter(item => item.id !== m.id && (!m.date || item.date < m.date))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 6);

    if (sorted.length > 0) {
      byMatchId[m.id] = sorted;
    }
  }

  return byMatchId;
}

export async function getMatchH2HAndRecent(
  homeTeam: string,
  awayTeam: string,
  league: string | undefined,
  allActiveMatches: Match[]
): Promise<{
  h2h: PreviousMeeting[];
  homeRecent: PreviousMeeting[];
  awayRecent: PreviousMeeting[];
}> {
  const entry = league ? getLeagueEntry(league) : undefined;
  const leagueKeys = entry
    ? [entry.key, ...(PARTNER_LEAGUE_MAP[entry.key] || [])]
    : ['ENG-Premier League', 'ESP-La Liga', 'ITA-Serie A', 'GER-Bundesliga', 'FRA-Ligue 1'];

  const historyMeetings = await Promise.race([
    fetchLeagueHistoryAcrossSeasons(leagueKeys, H2H_SEASONS),
    new Promise<PreviousMeeting[]>(resolve => setTimeout(() => resolve([]), 4500)),
  ]);

  const homeKey = normalizeTeamCompareKey(standardizeTeamName(homeTeam));
  const awayKey = normalizeTeamCompareKey(standardizeTeamName(awayTeam));

  const h2hDedup = new Map<string, PreviousMeeting>();
  const homeDedup = new Map<string, PreviousMeeting>();
  const awayDedup = new Map<string, PreviousMeeting>();

  const consider = (item: PreviousMeeting | null) => {
    if (!item) return;
    const hKey = normalizeTeamCompareKey(item.homeTeam);
    const aKey = normalizeTeamCompareKey(item.awayTeam);
    const matchKey = `${item.date}|${hKey}|${aKey}`;

    if ((hKey === homeKey && aKey === awayKey) || (hKey === awayKey && aKey === homeKey)) {
      const pairDedup = `${item.date}|${[hKey, aKey].sort().join('|')}`;
      if (!h2hDedup.has(pairDedup)) h2hDedup.set(pairDedup, item);
    }
    if (hKey === homeKey || aKey === homeKey) {
      if (!homeDedup.has(matchKey)) homeDedup.set(matchKey, item);
    }
    if (hKey === awayKey || aKey === awayKey) {
      if (!awayDedup.has(matchKey)) awayDedup.set(matchKey, item);
    }
  };

  for (const hm of historyMeetings) consider(hm);
  for (const am of allActiveMatches) consider(matchToPreviousMeeting(am));

  const sortDesc = (map: Map<string, PreviousMeeting>, max: number) =>
    Array.from(map.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, max);

  return {
    h2h: sortDesc(h2hDedup, 8),
    homeRecent: sortDesc(homeDedup, 6),
    awayRecent: sortDesc(awayDedup, 6),
  };
}

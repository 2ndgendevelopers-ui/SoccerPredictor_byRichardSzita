import { getLeagueEntry, standardizeTeamName } from './config.ts';
import { soccerDataCache } from './cache.ts';

export interface MatchHistoryRecord {
  date: string; // YYYY-MM-DD
  time?: string;
  league: string;
  leagueKey: string;
  homeTeam: string;
  awayTeam: string;
  rawHomeTeam: string;
  rawAwayTeam: string;
  homeGoals: number;
  awayGoals: number;
  homeXG: number | null;
  awayXG: number | null;
  homeShots?: number;
  awayShots?: number;
  homeShotsOnTarget?: number;
  awayShotsOnTarget?: number;
  homeCorners?: number;
  awayCorners?: number;
  referee?: string;
  odds: {
    home: number;
    draw: number;
    away: number;
    source: string;
  };
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseUkDateToIso(dateStr: string): string | null {
  const cleaned = dateStr.trim();
  const parts = cleaned.split('/');
  if (parts.length !== 3) return null;
  const day = parts[0].padStart(2, '0');
  const month = parts[1].padStart(2, '0');
  let year = parts[2];
  if (year.length === 2) {
    year = parseInt(year, 10) >= 90 ? `19${year}` : `20${year}`;
  }
  return `${year}-${month}-${day}`;
}

function toNum(val: string | undefined): number | undefined {
  if (!val) return undefined;
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : undefined;
}

export async function fetchMatchHistory(
  leagueKeyOrName: string,
  season: string = '2627',
  noCache: boolean = false
): Promise<MatchHistoryRecord[]> {
  const league = getLeagueEntry(leagueKeyOrName);
  if (!league) {
    throw new Error(`Unsupported league for MatchHistory: ${leagueKeyOrName}`);
  }

  const cacheKey = `matchHistory:${league.MatchHistory}:${season}`;
  if (!noCache) {
    const cached = soccerDataCache.get<MatchHistoryRecord[]>(cacheKey);
    if (cached) return cached;
  }

  const url = `https://www.football-data.co.uk/mmz4281/${encodeURIComponent(season)}/${encodeURIComponent(league.MatchHistory)}.csv`;
  const isServerless = Boolean(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const maxAttempts = isServerless ? 1 : 2;
  const timeoutMs = isServerless ? 3500 : 4500;
  let csvText = '';
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'kickedge-SoccerData/2.5',
        },
      });
      if (!res.ok) {
        const err = new Error(`Football-Data.co.uk HTTP ${res.status} for ${league.key} (${season})`) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      csvText = await res.text();
      lastError = undefined;
      break;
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
  if (lastError) {
    throw lastError;
  }

  const cleanedText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanedText.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) {
    return [];
  }

  const headers = parseCsvLine(lines[0]);
  const idxMap = new Map<string, number>();
  headers.forEach((h, i) => {
    if (!idxMap.has(h)) idxMap.set(h, i);
  });

  const getCol = (row: string[], name: string): string | undefined => {
    const idx = idxMap.get(name);
    return idx !== undefined && idx < row.length ? row[idx] : undefined;
  };

  const records: MatchHistoryRecord[] = [];

  for (let i = 1; i < lines.length; i++) {
    const row = parseCsvLine(lines[i]);
    const rawHome = getCol(row, 'HomeTeam');
    const rawAway = getCol(row, 'AwayTeam');
    const rawDate = getCol(row, 'Date');
    const fthg = toNum(getCol(row, 'FTHG'));
    const ftag = toNum(getCol(row, 'FTAG'));

    if (!rawHome || !rawAway || !rawDate || fthg === undefined || ftag === undefined) {
      continue;
    }

    const isoDate = parseUkDateToIso(rawDate);
    if (!isoDate) continue;

    // Pick best available odds: Pinnacle (PSH/PSD/PSA) -> Market Avg (AvgH/AvgD/AvgA) -> Bet365 (B365H/B365D/B365A) -> Max
    let oddH = toNum(getCol(row, 'PSH'));
    let oddD = toNum(getCol(row, 'PSD'));
    let oddA = toNum(getCol(row, 'PSA'));
    let oddsSource = 'Pinnacle';

    if (!oddH || !oddD || !oddA) {
      oddH = toNum(getCol(row, 'AvgH'));
      oddD = toNum(getCol(row, 'AvgD'));
      oddA = toNum(getCol(row, 'AvgA'));
      oddsSource = 'Market Avg';
    }
    if (!oddH || !oddD || !oddA) {
      oddH = toNum(getCol(row, 'B365H'));
      oddD = toNum(getCol(row, 'B365D'));
      oddA = toNum(getCol(row, 'B365A'));
      oddsSource = 'Bet365';
    }
    if (!oddH || !oddD || !oddA) {
      oddH = toNum(getCol(row, 'MaxH')) ?? 2.4;
      oddD = toNum(getCol(row, 'MaxD')) ?? 3.3;
      oddA = toNum(getCol(row, 'MaxA')) ?? 2.9;
      oddsSource = oddH !== 2.4 ? 'Market Max' : 'Estimated';
    }

    const hxg = toNum(getCol(row, 'HxG')) ?? null;
    const axg = toNum(getCol(row, 'AxG')) ?? null;

    records.push({
      date: isoDate,
      time: getCol(row, 'Time') || undefined,
      league: league.displayName,
      leagueKey: league.key,
      homeTeam: standardizeTeamName(rawHome),
      awayTeam: standardizeTeamName(rawAway),
      rawHomeTeam: rawHome,
      rawAwayTeam: rawAway,
      homeGoals: fthg,
      awayGoals: ftag,
      homeXG: hxg,
      awayXG: axg,
      homeShots: toNum(getCol(row, 'HS')),
      awayShots: toNum(getCol(row, 'AS')),
      homeShotsOnTarget: toNum(getCol(row, 'HST')),
      awayShotsOnTarget: toNum(getCol(row, 'AST')),
      homeCorners: toNum(getCol(row, 'HC')),
      awayCorners: toNum(getCol(row, 'AC')),
      referee: getCol(row, 'Referee') || undefined,
      odds: {
        home: Math.round(oddH * 100) / 100,
        draw: Math.round(oddD * 100) / 100,
        away: Math.round(oddA * 100) / 100,
        source: oddsSource,
      },
    });
  }

  soccerDataCache.set(cacheKey, `soccerdata:MatchHistory (${url})`, records);
  return records;
}

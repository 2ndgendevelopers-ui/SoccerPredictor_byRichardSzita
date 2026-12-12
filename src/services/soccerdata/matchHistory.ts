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
  htHomeGoals?: number;
  htAwayGoals?: number;
  homeYellow?: number;
  awayYellow?: number;
  homeRed?: number;
  awayRed?: number;
  bookmakerMarkets?: {
    pinnacle1x2?: { home: number; draw: number; away: number };
    pinnacleClosing1x2?: { home: number; draw: number; away: number };
    marketAvg1x2?: { home: number; draw: number; away: number };
    marketAvgClosing1x2?: { home: number; draw: number; away: number };
    bet3651x2?: { home: number; draw: number; away: number };
    ou25?: { over: number; under: number; source: string };
    pinnacleOu25?: { over: number; under: number };
    marketAvgOu25?: { over: number; under: number };
    asianHandicap?: { line: number; home: number; away: number; source: string };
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

    const pH = toNum(getCol(row, 'PSH'));
    const pD = toNum(getCol(row, 'PSD'));
    const pA = toNum(getCol(row, 'PSA'));
    const pcH = toNum(getCol(row, 'PSCH'));
    const pcD = toNum(getCol(row, 'PSCD'));
    const pcA = toNum(getCol(row, 'PSCA'));
    const aH = toNum(getCol(row, 'AvgH'));
    const aD = toNum(getCol(row, 'AvgD'));
    const aA = toNum(getCol(row, 'AvgA'));
    const acH = toNum(getCol(row, 'AvgCH'));
    const acD = toNum(getCol(row, 'AvgCD'));
    const acA = toNum(getCol(row, 'AvgCA'));
    const bH = toNum(getCol(row, 'B365H'));
    const bD = toNum(getCol(row, 'B365D'));
    const bA = toNum(getCol(row, 'B365A'));

    const pO25 = toNum(getCol(row, 'P>2.5'));
    const pU25 = toNum(getCol(row, 'P<2.5'));
    const avgO25 = toNum(getCol(row, 'Avg>2.5'));
    const avgU25 = toNum(getCol(row, 'Avg<2.5'));
    const bO25 = toNum(getCol(row, 'B365>2.5'));
    const bU25 = toNum(getCol(row, 'B365<2.5'));
    const ou25 =
      pO25 && pU25
        ? { over: pO25, under: pU25, source: 'Pinnacle' }
        : avgO25 && avgU25
        ? { over: avgO25, under: avgU25, source: 'Market Avg' }
        : bO25 && bU25
        ? { over: bO25, under: bU25, source: 'Bet365' }
        : undefined;

    const ahLine = toNum(getCol(row, 'AHh'));
    const pAhH = toNum(getCol(row, 'PAHH'));
    const pAhA = toNum(getCol(row, 'PAHA'));
    const avgAhH = toNum(getCol(row, 'AvgAHH'));
    const avgAhA = toNum(getCol(row, 'AvgAHA'));
    const bAhH = toNum(getCol(row, 'B365AHH'));
    const bAhA = toNum(getCol(row, 'B365AHA'));
    const asianHandicap =
      ahLine !== undefined
        ? pAhH && pAhA
          ? { line: ahLine, home: pAhH, away: pAhA, source: 'Pinnacle' }
          : avgAhH && avgAhA
          ? { line: ahLine, home: avgAhH, away: avgAhA, source: 'Market Avg' }
          : bAhH && bAhA
          ? { line: ahLine, home: bAhH, away: bAhA, source: 'Bet365' }
          : undefined
        : undefined;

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
      htHomeGoals: toNum(getCol(row, 'HTHG')),
      htAwayGoals: toNum(getCol(row, 'HTAG')),
      homeYellow: toNum(getCol(row, 'HY')),
      awayYellow: toNum(getCol(row, 'AY')),
      homeRed: toNum(getCol(row, 'HR')),
      awayRed: toNum(getCol(row, 'AR')),
      referee: getCol(row, 'Referee') || undefined,
      odds: {
        home: Math.round(oddH * 100) / 100,
        draw: Math.round(oddD * 100) / 100,
        away: Math.round(oddA * 100) / 100,
        source: oddsSource,
      },
      bookmakerMarkets: {
        pinnacle1x2: pH && pD && pA ? { home: pH, draw: pD, away: pA } : undefined,
        pinnacleClosing1x2: pcH && pcD && pcA ? { home: pcH, draw: pcD, away: pcA } : undefined,
        marketAvg1x2: aH && aD && aA ? { home: aH, draw: aD, away: aA } : undefined,
        marketAvgClosing1x2: acH && acD && acA ? { home: acH, draw: acD, away: acA } : undefined,
        bet3651x2: bH && bD && bA ? { home: bH, draw: bD, away: bA } : undefined,
        ou25,
        pinnacleOu25: pO25 && pU25 ? { over: pO25, under: pU25 } : undefined,
        marketAvgOu25: avgO25 && avgU25 ? { over: avgO25, under: avgU25 } : undefined,
        asianHandicap,
      },
    });
  }

  const ttlMs = season === '2627' ? 15 * 60 * 1000 : 6 * 60 * 60 * 1000;
  soccerDataCache.set(cacheKey, `soccerdata:MatchHistory (${url})`, records, ttlMs);
  return records;
}

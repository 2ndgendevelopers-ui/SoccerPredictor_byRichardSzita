import type { Match, PreviousMeeting } from '../types/predictor';

const CLIENT_TEAM_ALIASES: Record<string, string> = {
  'arsenal fc': 'arsenal',
  'aston villa fc': 'aston villa',
  'afc bournemouth': 'bournemouth',
  'bournemouth': 'bournemouth',
  'brentford fc': 'brentford',
  'brighton & hove albion': 'brighton',
  'brighton and hove albion': 'brighton',
  'brighton hove albion': 'brighton',
  'burnley fc': 'burnley',
  'chelsea fc': 'chelsea',
  'coventry city': 'coventry',
  'crystal palace fc': 'crystal palace',
  'everton fc': 'everton',
  'fulham fc': 'fulham',
  'hull city': 'hull',
  'ipswich town': 'ipswich',
  'leeds united': 'leeds',
  'leeds utd': 'leeds',
  'leicester city': 'leicester',
  'liverpool fc': 'liverpool',
  'luton town': 'luton',
  'man city': 'manchester city',
  'man united': 'manchester united',
  'man utd': 'manchester united',
  'middlesbrough fc': 'middlesbrough',
  'newcastle united': 'newcastle',
  'newcastle utd': 'newcastle',
  "nott'm forest": 'nottingham forest',
  "nott'ham forest": 'nottingham forest',
  'oxford united': 'oxford',
  'plymouth argyle': 'plymouth',
  'portsmouth fc': 'portsmouth',
  'preston north end': 'preston',
  'qpr': 'queens park rangers',
  'sheff utd': 'sheffield united',
  'sheffield utd': 'sheffield united',
  'sheff wed': 'sheffield wednesday',
  'sheffield weds': 'sheffield wednesday',
  'southampton fc': 'southampton',
  'stoke city': 'stoke',
  'sunderland afc': 'sunderland',
  'swansea city': 'swansea',
  'tottenham': 'tottenham hotspur',
  'spurs': 'tottenham hotspur',
  'watford fc': 'watford',
  'west brom': 'west bromwich albion',
  'wba': 'west bromwich albion',
  'west ham': 'west ham united',
  'wolves': 'wolverhampton wanderers',
  'wolverhampton': 'wolverhampton wanderers',

  // Spain
  'deportivo alaves': 'alaves',
  'ath bilbao': 'athletic club',
  'athletic bilbao': 'athletic club',
  'ath madrid': 'atletico madrid',
  'fc barcelona': 'barcelona',
  'celta': 'celta vigo',
  'deportivo la coruna': 'deportivo',
  'depor': 'deportivo',
  'la coruna': 'deportivo',
  'elche cf': 'elche',
  'rcd espanyol': 'espanyol',
  'espanol': 'espanyol',
  'getafe cf': 'getafe',
  'girona fc': 'girona',
  'ud las palmas': 'las palmas',
  'levante ud': 'levante',
  'malaga cf': 'malaga',
  'rcd mallorca': 'mallorca',
  'ca osasuna': 'osasuna',
  'racing santander': 'racing',
  'santander': 'racing',
  'vallecano': 'rayo vallecano',
  'betis': 'real betis',
  'real madrid cf': 'real madrid',
  'oviedo': 'real oviedo',
  'sociedad': 'real sociedad',
  'valladolid': 'real valladolid',
  'sevilla fc': 'sevilla',
  'valencia cf': 'valencia',
  'villarreal cf': 'villarreal',

  // Italy
  'milan': 'ac milan',
  'roma': 'as roma',
  'atalanta bc': 'atalanta',
  'bologna fc': 'bologna',
  'cagliari calcio': 'cagliari',
  'como 1907': 'como',
  'us cremonese': 'cremonese',
  'empoli fc': 'empoli',
  'acf fiorentina': 'fiorentina',
  'frosinone calcio': 'frosinone',
  'genoa cfc': 'genoa',
  'verona': 'hellas verona',
  'inter': 'internazionale',
  'inter milan': 'internazionale',
  'juventus fc': 'juventus',
  'ss lazio': 'lazio',
  'us lecce': 'lecce',
  'ac monza': 'monza',
  'ssc napoli': 'napoli',
  'parma calcio': 'parma',
  'pisa sc': 'pisa',
  'us sassuolo': 'sassuolo',
  'torino fc': 'torino',
  'udinese calcio': 'udinese',
  'venezia fc': 'venezia',

  // Germany
  'fc augsburg': 'augsburg',
  'leverkusen': 'bayer leverkusen',
  'bay leverkusen': 'bayer leverkusen',
  'bayern munchen': 'bayern munich',
  'fc bayern munchen': 'bayern munich',
  'vfl bochum': 'bochum',
  'dortmund': 'borussia dortmund',
  'bvb': 'borussia dortmund',
  "m'gladbach": 'borussia monchengladbach',
  'gladbach': 'borussia monchengladbach',
  'ein frankfurt': 'eintracht frankfurt',
  'frankfurt': 'eintracht frankfurt',
  'heidenheim': 'fc heidenheim',
  '1 fc heidenheim': 'fc heidenheim',
  'koln': 'fc koln',
  'fc cologne': 'fc koln',
  '1 fc koln': 'fc koln',
  'sc freiburg': 'freiburg',
  'hamburg': 'hamburger sv',
  'hamburg sv': 'hamburger sv',
  'tsg hoffenheim': 'hoffenheim',
  'kiel': 'holstein kiel',
  'mainz': 'mainz 05',
  '1 fsv mainz 05': 'mainz 05',
  'leipzig': 'rb leipzig',
  'paderborn': 'sc paderborn 07',
  'sc paderborn': 'sc paderborn 07',
  'fc schalke 04': 'schalke 04',
  'schalke': 'schalke 04',
  'st pauli': 'st pauli',
  'fc st pauli': 'st pauli',
  'elversberg': 'sv elversberg',
  '1 fc union berlin': 'union berlin',
  'stuttgart': 'vfb stuttgart',
  'bremen': 'werder bremen',
  'vfl wolfsburg': 'wolfsburg',

  // France
  'auxerre': 'aj auxerre',
  'angers sco': 'angers',
  'monaco': 'as monaco',
  'stade brestois': 'brest',
  'stade brestois 29': 'brest',
  'le havre ac': 'le havre',
  'le mans fc': 'le mans',
  'rc lens': 'lens',
  'losc lille': 'lille',
  'fc lorient': 'lorient',
  'olympique lyonnais': 'lyon',
  'olympique lyon': 'lyon',
  'olympique de marseille': 'marseille',
  'olympique marseille': 'marseille',
  'fc metz': 'metz',
  'montpellier hsc': 'montpellier',
  'fc nantes': 'nantes',
  'ogc nice': 'nice',
  'paris sg': 'paris saint-germain',
  'psg': 'paris saint-germain',
  'stade de reims': 'reims',
  'stade rennais': 'rennes',
  'st etienne': 'saint-etienne',
  'as saint-etienne': 'saint-etienne',
  'rc strasbourg': 'strasbourg',
  'toulouse fc': 'toulouse',
  'estac troyes': 'troyes',

  // Netherlands & Portugal
  'afc ajax': 'ajax',
  'az': 'az alkmaar',
  'feyenoord rotterdam': 'feyenoord',
  'psv': 'psv eindhoven',
  'twente': 'fc twente',
  'utrecht': 'fc utrecht',
  'sl benfica': 'benfica',
  'porto': 'fc porto',
  'sp lisbon': 'sporting cp',
  'sporting lisbon': 'sporting cp',
  'sp braga': 'sc braga',
  'braga': 'sc braga',
};

export function normalizeTeamCompareKey(name: string): string {
  const cleaned = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return CLIENT_TEAM_ALIASES[cleaned] || cleaned;
}

export function matchToPreviousMeeting(m: Match): PreviousMeeting | null {
  if (m.status !== 'FINISHED') return null;
  let hg = m.realHomeGoals;
  let ag = m.realAwayGoals;
  if ((hg === null || ag === null) && m.realScore) {
    const parts = m.realScore.split('-').map(n => parseInt(n.trim(), 10));
    if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      hg = parts[0];
      ag = parts[1];
    }
  }
  if (hg === null || ag === null) return null;
  return {
    id: m.id,
    date: m.date,
    league: m.league,
    homeTeam: m.homeTeam,
    awayTeam: m.awayTeam,
    homeGoals: hg,
    awayGoals: ag,
    score: `${hg}-${ag}`,
  };
}

export function extractPreviousMeetings(
  homeTeam: string,
  awayTeam: string,
  allMatches: Match[],
  extraMeetings: PreviousMeeting[] = [],
  excludeMatchId?: string,
  beforeDate?: string
): PreviousMeeting[] {
  const homeKey = normalizeTeamCompareKey(homeTeam);
  const awayKey = normalizeTeamCompareKey(awayTeam);
  if (!homeKey || !awayKey) return [];

  const dedup = new Map<string, PreviousMeeting>();

  const consider = (item: PreviousMeeting | null) => {
    if (!item) return;
    if (excludeMatchId && item.id === excludeMatchId) return;
    if (beforeDate && item.date && item.date >= beforeDate) return;
    const hKey = normalizeTeamCompareKey(item.homeTeam);
    const aKey = normalizeTeamCompareKey(item.awayTeam);
    const isH2H =
      (hKey === homeKey && aKey === awayKey) || (hKey === awayKey && aKey === homeKey);
    if (!isH2H) return;
    const dedupKey = `${item.date}|${[hKey, aKey].sort().join('|')}`;
    if (!dedup.has(dedupKey)) {
      dedup.set(dedupKey, item);
    }
  };

  extraMeetings.forEach(consider);
  for (const m of allMatches) {
    consider(matchToPreviousMeeting(m));
  }

  return Array.from(dedup.values()).sort((a, b) => b.date.localeCompare(a.date));
}

export function extractRecentTeamGames(
  teamName: string,
  allMatches: Match[],
  extraMeetings: PreviousMeeting[] = [],
  excludeMatchId?: string,
  limit = 6
): PreviousMeeting[] {
  const targetKey = normalizeTeamCompareKey(teamName);
  if (!targetKey) return [];

  const dedup = new Map<string, PreviousMeeting>();

  const consider = (item: PreviousMeeting | null) => {
    if (!item) return;
    if (excludeMatchId && item.id === excludeMatchId) return;
    const hKey = normalizeTeamCompareKey(item.homeTeam);
    const aKey = normalizeTeamCompareKey(item.awayTeam);
    if (hKey !== targetKey && aKey !== targetKey) return;
    const dedupKey = `${item.date}|${hKey}|${aKey}`;
    if (!dedup.has(dedupKey)) {
      dedup.set(dedupKey, item);
    }
  };

  extraMeetings.forEach(consider);
  for (const m of allMatches) {
    consider(matchToPreviousMeeting(m));
  }

  return Array.from(dedup.values())
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit);
}

export function formatShortMatchDate(isoDate: string): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getUTCMonth()] || ''} ${parts[2]}, ${parts[0]}`;
}

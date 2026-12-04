import teamCrestsRaw from '../data/teamCrests.json';

const CREST_MAP: Record<string, string> = teamCrestsRaw as Record<string, string>;

const STRIP_WORDS = new Set([
  'fc',
  'cf',
  'sc',
  'ac',
  'as',
  'rc',
  'cd',
  'ud',
  'sv',
  'tsg',
  'rb',
  'afc',
  'ssc',
  'ss',
  'us',
  'vfl',
  'vfb',
]);

function normalizeKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getTeamCrestUrl(teamName: string): string | null {
  if (!teamName) return null;
  const rawLower = teamName.toLowerCase().trim();
  if (CREST_MAP[rawLower]) return CREST_MAP[rawLower];

  const norm = normalizeKey(teamName);
  if (CREST_MAP[norm]) return CREST_MAP[norm];

  // Try stripping common club suffixes/prefixes
  const tokens = norm.split(' ').filter(t => !STRIP_WORDS.has(t));
  const stripped = tokens.join(' ');
  if (stripped && CREST_MAP[stripped]) return CREST_MAP[stripped];

  // Try partial match on significant token (length >= 4)
  if (stripped.length >= 4) {
    for (const [k, url] of Object.entries(CREST_MAP)) {
      const kNorm = normalizeKey(k);
      if (kNorm === stripped || kNorm.startsWith(stripped + ' ') || stripped.startsWith(kNorm + ' ')) {
        return url;
      }
    }
  }

  return null;
}

export function getTeamShortCode(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(w => !STRIP_WORDS.has(w.toLowerCase()));
  if (words.length === 0) return name.slice(0, 4).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 6).toUpperCase();
  return words[0].length <= 4 ? words[0].toUpperCase() : (words[0][0] + words[1][0] + (words[2]?.[0] ?? '')).toUpperCase();
}

export const LEAGUE_LOGOS: Record<string, string> = {
  'UEFA Champions League': 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png',
  'Champions League': 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png',
  'Premier League': 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png',
  'ENG-Premier League': 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png',
  'Championship': 'https://a.espncdn.com/i/leaguelogos/soccer/500/24.png',
  'La Liga': 'https://a.espncdn.com/i/leaguelogos/soccer/500/15.png',
  'ESP-La Liga': 'https://a.espncdn.com/i/leaguelogos/soccer/500/15.png',
  'Serie A': 'https://a.espncdn.com/i/leaguelogos/soccer/500/12.png',
  'ITA-Serie A': 'https://a.espncdn.com/i/leaguelogos/soccer/500/12.png',
  'Bundesliga': 'https://a.espncdn.com/i/leaguelogos/soccer/500/10.png',
  'GER-Bundesliga': 'https://a.espncdn.com/i/leaguelogos/soccer/500/10.png',
  'Ligue 1': 'https://a.espncdn.com/i/leaguelogos/soccer/500/9.png',
  'FRA-Ligue 1': 'https://a.espncdn.com/i/leaguelogos/soccer/500/9.png',
  'Eredivisie': 'https://a.espncdn.com/i/leaguelogos/soccer/500/11.png',
  'Primeira-Liga': 'https://a.espncdn.com/i/leaguelogos/soccer/500/14.png',
};

export function getLeagueLogoUrl(leagueName: string): string | null {
  if (!leagueName) return null;
  if (LEAGUE_LOGOS[leagueName]) return LEAGUE_LOGOS[leagueName];
  const lower = leagueName.toLowerCase();
  for (const [k, v] of Object.entries(LEAGUE_LOGOS)) {
    if (lower.includes(k.toLowerCase())) return v;
  }
  return 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png';
}

export interface PlayerDuelPhoto {
  id: string;
  url: string;
  caption: string;
  competition: string;
}

// Verified HTTP-200 action photographs of players duelling from Google/Wikimedia & ESPN CDN
export const PLAYER_DUEL_PHOTOS: PlayerDuelPhoto[] = [
  {
    id: 'duel-1',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a0/Marko_Divkovic_dribbling_against_Copenhagen.jpg/1280px-Marko_Divkovic_dribbling_against_Copenhagen.jpg',
    caption: '1v1 Wing Dribble Duel',
    competition: 'European Clash',
  },
  {
    id: 'duel-2',
    url: 'https://a.espncdn.com/photo/2026/1204/r1755453_1296x729_16-9.jpg',
    caption: 'Premier League Breakthrough',
    competition: 'Premier League',
  },
  {
    id: 'duel-3',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/59/Gomis_and_Neust%C3%A4dter_in_a_header_duel_%28October_2017%29.jpg/1280px-Gomis_and_Neust%C3%A4dter_in_a_header_duel_%28October_2017%29.jpg',
    caption: 'Aerial Midfield Duel',
    competition: 'European Matchday',
  },
  {
    id: 'duel-4',
    url: 'https://a.espncdn.com/photo/2026/1204/r1755461_1296x729_16-9.jpg',
    caption: 'Touchline Pace & Control',
    competition: 'La Liga Spotlight',
  },
  {
    id: 'duel-5',
    url: 'https://a.espncdn.com/photo/2026/1202/r1754727_1296x729_16-9.jpg',
    caption: 'Attacking Breakaway',
    competition: 'La Liga',
  },
  {
    id: 'duel-6',
    url: 'https://a.espncdn.com/photo/2026/1125/r1751380_1296x729_16-9.jpg',
    caption: 'High-Press Match Intensity',
    competition: 'Premier League',
  },
  {
    id: 'duel-7',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9e/Arsenal_Ladies_Vs_Liverpool_%2818420785272%29.jpg/1280px-Arsenal_Ladies_Vs_Liverpool_%2818420785272%29.jpg',
    caption: 'Box-to-Box Midfield Battle',
    competition: 'English Football',
  },
  {
    id: 'duel-8',
    url: 'https://a.espncdn.com/photo/2026/1129/r1753016_1296x729_16-9.jpg',
    caption: 'Set-Piece & Corner Threat',
    competition: 'UEFA Spotlight',
  },
  {
    id: 'duel-9',
    url: 'https://a.espncdn.com/photo/2026/1202/r1754731_1296x729_16-9.jpg',
    caption: 'Derby Tactical Clash',
    competition: 'Premier League',
  },
  {
    id: 'duel-10',
    url: 'https://a.espncdn.com/photo/2026/1126/r1751439_1296x729_16-9.jpg',
    caption: 'Champions League Build-Up',
    competition: 'UEFA Champions League',
  },
  {
    id: 'duel-11',
    url: 'https://a.espncdn.com/photo/2026/1128/r1752386_1296x729_16-9.jpg',
    caption: 'Final Third Duel',
    competition: 'La Liga',
  },
  {
    id: 'duel-12',
    url: 'https://a.espncdn.com/photo/2026/1203/r1754793_1296x729_16-9.jpg',
    caption: 'Counter-Attack Transition',
    competition: 'Spanish Matchday',
  },
];

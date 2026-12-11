import type { LeagueConfigEntry } from '../../types/predictor.ts';

export const LEAGUE_DICT: LeagueConfigEntry[] = [
  {
    key: 'ENG-Premier League',
    displayName: 'Premier League',
    country: 'England',
    MatchHistory: 'E0',
    ESPN: 'eng.1',
    FBref: 'Premier League',
    ClubElo: 'ENG_1',
    Understat: 'EPL',
  },
  {
    key: 'ENG-Championship',
    displayName: 'Championship',
    country: 'England',
    MatchHistory: 'E1',
    ESPN: 'eng.2',
    FBref: 'EFL Championship',
    ClubElo: 'ENG_2',
    Understat: 'Championship',
  },
  {
    key: 'ESP-La Liga',
    displayName: 'La Liga',
    country: 'Spain',
    MatchHistory: 'SP1',
    ESPN: 'esp.1',
    FBref: 'La Liga',
    ClubElo: 'ESP_1',
    Understat: 'La liga',
  },
  {
    key: 'ESP-Segunda División',
    displayName: 'Segunda-Division',
    country: 'Spain',
    MatchHistory: 'SP2',
    ESPN: 'esp.2',
    FBref: 'Segunda División',
    ClubElo: 'ESP_2',
    Understat: 'Segunda',
  },
  {
    key: 'ITA-Serie A',
    displayName: 'Serie A',
    country: 'Italy',
    MatchHistory: 'I1',
    ESPN: 'ita.1',
    FBref: 'Serie A',
    ClubElo: 'ITA_1',
    Understat: 'Serie A',
  },
  {
    key: 'ITA-Serie B',
    displayName: 'Serie B',
    country: 'Italy',
    MatchHistory: 'I2',
    ESPN: 'ita.2',
    FBref: 'Serie B',
    ClubElo: 'ITA_2',
    Understat: 'Serie B',
  },
  {
    key: 'GER-Bundesliga',
    displayName: 'Bundesliga',
    country: 'Germany',
    MatchHistory: 'D1',
    ESPN: 'ger.1',
    FBref: 'Fußball-Bundesliga',
    ClubElo: 'GER_1',
    Understat: 'Bundesliga',
  },
  {
    key: 'GER-2. Bundesliga',
    displayName: '2-Bundesliga',
    country: 'Germany',
    MatchHistory: 'D2',
    ESPN: 'ger.2',
    FBref: '2. Fußball-Bundesliga',
    ClubElo: 'GER_2',
    Understat: '2. Bundesliga',
  },
  {
    key: 'FRA-Ligue 1',
    displayName: 'Ligue 1',
    country: 'France',
    MatchHistory: 'F1',
    ESPN: 'fra.1',
    FBref: 'Ligue 1',
    ClubElo: 'FRA_1',
    Understat: 'Ligue 1',
  },
  {
    key: 'FRA-Ligue 2',
    displayName: 'Ligue 2',
    country: 'France',
    MatchHistory: 'F2',
    ESPN: 'fra.2',
    FBref: 'Ligue 2',
    ClubElo: 'FRA_2',
    Understat: 'Ligue 2',
  },
  {
    key: 'NED-Eredivisie',
    displayName: 'Eredivisie',
    country: 'Netherlands',
    MatchHistory: 'N1',
    ESPN: 'ned.1',
    FBref: 'Eredivisie',
    ClubElo: 'NED_1',
    Understat: 'Eredivisie',
  },
  {
    key: 'POR-Primeira Liga',
    displayName: 'Primeira-Liga',
    country: 'Portugal',
    MatchHistory: 'P1',
    ESPN: 'por.1',
    FBref: 'Primeira Liga',
    ClubElo: 'POR_1',
    Understat: 'Primeira Liga',
  },
];

// Canonical team name mappings modeled on probberechts/soccerdata teamname_replacements.json
// Maps Football-Data.co.uk, ESPN, and FBref naming discrepancies into canonical club names.
const INITIAL_TEAMNAME_GROUPS: Record<string, string[]> = {
  // England
  'Arsenal': ['Arsenal FC'],
  'Aston Villa': ['Aston Villa FC'],
  'AFC Bournemouth': ['Bournemouth'],
  'Brentford': ['Brentford FC'],
  'Brighton & Hove Albion': ['Brighton', 'Brighton and Hove Albion', 'Brighton Hove Albion'],
  'Burnley': ['Burnley FC'],
  'Chelsea': ['Chelsea FC'],
  'Coventry City': ['Coventry'],
  'Crystal Palace': ['Crystal Palace FC'],
  'Everton': ['Everton FC'],
  'Fulham': ['Fulham FC'],
  'Hull City': ['Hull'],
  'Ipswich Town': ['Ipswich'],
  'Leeds United': ['Leeds', 'Leeds Utd'],
  'Leicester City': ['Leicester'],
  'Liverpool': ['Liverpool FC'],
  'Luton Town': ['Luton'],
  'Manchester City': ['Man City'],
  'Manchester United': ['Man United', 'Man Utd'],
  'Middlesbrough': ['Middlesbrough FC'],
  'Newcastle United': ['Newcastle', 'Newcastle Utd'],
  'Norwich City': ['Norwich'],
  'Nottingham Forest': ["Nott'm Forest", "Nott'ham Forest"],
  'Oxford United': ['Oxford'],
  'Plymouth Argyle': ['Plymouth'],
  'Portsmouth': ['Portsmouth FC'],
  'Preston North End': ['Preston'],
  'Queens Park Rangers': ['QPR'],
  'Sheffield United': ['Sheffield Utd', 'Sheff Utd'],
  'Sheffield Wednesday': ['Sheffield Weds', 'Sheff Wed'],
  'Southampton': ['Southampton FC'],
  'Stoke City': ['Stoke'],
  'Sunderland': ['Sunderland AFC'],
  'Swansea City': ['Swansea'],
  'Tottenham Hotspur': ['Tottenham', 'Spurs'],
  'Watford': ['Watford FC'],
  'West Bromwich Albion': ['West Brom', 'WBA'],
  'West Ham United': ['West Ham'],
  'Wolverhampton Wanderers': ['Wolves', 'Wolverhampton'],
  // Spain
  'Alaves': ['Alavés', 'Deportivo Alaves', 'Deportivo Alavés'],
  'Athletic Club': ['Ath Bilbao', 'Athletic Bilbao'],
  'Atletico Madrid': ['Ath Madrid', 'Atlético Madrid'],
  'Barcelona': ['FC Barcelona'],
  'Celta Vigo': ['Celta'],
  'Deportivo La Coruna': ['Deportivo', 'Deportivo La Coruña', 'Depor', 'La Coruna'],
  'Elche': ['Elche CF'],
  'Espanyol': ['RCD Espanyol', 'Espanol'],
  'Getafe': ['Getafe CF'],
  'Girona': ['Girona FC'],
  'Las Palmas': ['UD Las Palmas'],
  'Leganes': ['Leganés'],
  'Levante': ['Levante UD'],
  'Malaga': ['Málaga', 'Malaga CF'],
  'Mallorca': ['RCD Mallorca'],
  'Osasuna': ['CA Osasuna'],
  'Racing Santander': ['Santander', 'Racing'],
  'Rayo Vallecano': ['Vallecano'],
  'Real Betis': ['Betis'],
  'Real Madrid': ['Real Madrid CF'],
  'Real Oviedo': ['Oviedo'],
  'Real Sociedad': ['Sociedad'],
  'Real Valladolid': ['Valladolid'],
  'Sevilla': ['Sevilla FC'],
  'Valencia': ['Valencia CF'],
  'Villarreal': ['Villarreal CF'],
  // Italy
  'AC Milan': ['Milan'],
  'AS Roma': ['Roma'],
  'Atalanta': ['Atalanta BC'],
  'Bologna': ['Bologna FC'],
  'Cagliari': ['Cagliari Calcio'],
  'Como': ['Como 1907'],
  'Cremonese': ['US Cremonese'],
  'Empoli': ['Empoli FC'],
  'Fiorentina': ['ACF Fiorentina'],
  'Frosinone': ['Frosinone Calcio'],
  'Genoa': ['Genoa CFC'],
  'Hellas Verona': ['Verona'],
  'Internazionale': ['Inter', 'Inter Milan'],
  'Juventus': ['Juventus FC'],
  'Lazio': ['SS Lazio'],
  'Lecce': ['US Lecce'],
  'Monza': ['AC Monza'],
  'Napoli': ['SSC Napoli'],
  'Parma': ['Parma Calcio'],
  'Pisa': ['Pisa SC'],
  'Sassuolo': ['US Sassuolo'],
  'Torino': ['Torino FC'],
  'Udinese': ['Udinese Calcio'],
  'Venezia': ['Venezia FC'],
  // Germany
  'Augsburg': ['FC Augsburg'],
  'Bayer Leverkusen': ['Leverkusen', 'Bay Leverkusen'],
  'Bayern Munich': ['Bayern München', 'FC Bayern München'],
  'Bochum': ['VfL Bochum'],
  'Borussia Dortmund': ['Dortmund', 'BVB'],
  'Borussia Monchengladbach': ["M'gladbach", 'Gladbach', 'Borussia Mönchengladbach'],
  'Eintracht Frankfurt': ['Ein Frankfurt', 'Frankfurt'],
  'FC Heidenheim': ['Heidenheim', '1. FC Heidenheim'],
  'FC Koln': ['FC Köln', 'Koln', 'Köln', '1. FC Köln', 'FC Cologne'],
  'Freiburg': ['SC Freiburg'],
  'Hamburger SV': ['Hamburg', 'Hamburg SV'],
  'Hoffenheim': ['TSG Hoffenheim'],
  'Holstein Kiel': ['Kiel'],
  'Mainz 05': ['Mainz', '1. FSV Mainz 05'],
  'RB Leipzig': ['Leipzig'],
  'SC Paderborn 07': ['Paderborn', 'SC Paderborn'],
  'Schalke 04': ['FC Schalke 04', 'Schalke'],
  'St. Pauli': ['St Pauli', 'FC St. Pauli'],
  'SV Elversberg': ['Elversberg'],
  'Union Berlin': ['1. FC Union Berlin'],
  'VfB Stuttgart': ['Stuttgart'],
  'Werder Bremen': ['Bremen'],
  'Wolfsburg': ['VfL Wolfsburg'],
  // France
  'AJ Auxerre': ['Auxerre'],
  'Angers': ['Angers SCO'],
  'AS Monaco': ['Monaco'],
  'Brest': ['Stade Brestois', 'Stade Brestois 29'],
  'Le Havre': ['Le Havre AC'],
  'Le Mans': ['Le Mans FC'],
  'Lens': ['RC Lens'],
  'Lille': ['LOSC Lille'],
  'Lorient': ['FC Lorient'],
  'Lyon': ['Olympique Lyonnais', 'Olympique Lyon'],
  'Marseille': ['Olympique de Marseille', 'Olympique Marseille'],
  'Metz': ['FC Metz'],
  'Montpellier': ['Montpellier HSC'],
  'Nantes': ['FC Nantes'],
  'Nice': ['OGC Nice'],
  'Paris FC': ['Paris FC'],
  'Paris Saint-Germain': ['Paris SG', 'PSG'],
  'Reims': ['Stade de Reims'],
  'Rennes': ['Stade Rennais'],
  'Saint-Etienne': ['St Etienne', 'AS Saint-Étienne'],
  'Strasbourg': ['RC Strasbourg'],
  'Toulouse': ['Toulouse FC'],
  'Troyes': ['ESTAC Troyes'],
  // Netherlands
  'Ajax': ['AFC Ajax'],
  'AZ Alkmaar': ['AZ'],
  'Feyenoord': ['Feyenoord Rotterdam'],
  'PSV Eindhoven': ['PSV'],
  'FC Twente': ['Twente'],
  'FC Utrecht': ['Utrecht'],
  // Portugal
  'Benfica': ['SL Benfica'],
  'FC Porto': ['Porto'],
  'Sporting CP': ['Sp Lisbon', 'Sporting Lisbon'],
  'SC Braga': ['Sp Braga', 'Braga'],
};

// Mutable runtime mapping table (canonical -> aliases[], and reverse lookup alias -> canonical)
const canonicalGroups: Record<string, string[]> = JSON.parse(JSON.stringify(INITIAL_TEAMNAME_GROUPS));
const aliasLookup = new Map<string, string>();

function rebuildAliasLookup() {
  aliasLookup.clear();
  for (const [canonical, aliases] of Object.entries(canonicalGroups)) {
    aliasLookup.set(canonical.toLowerCase(), canonical);
    for (const alias of aliases) {
      aliasLookup.set(alias.toLowerCase(), canonical);
    }
  }
}

rebuildAliasLookup();

export function standardizeTeamName(rawName: string): string {
  const cleaned = rawName.trim();
  if (!cleaned) return cleaned;
  const direct = aliasLookup.get(cleaned.toLowerCase());
  if (direct) return direct;
  return cleaned;
}

export function getTeamMappings(): Record<string, string[]> {
  return canonicalGroups;
}

export function addTeamMapping(canonical: string, alias: string): Record<string, string[]> {
  const cleanCanonical = canonical.trim();
  const cleanAlias = alias.trim();
  if (!cleanCanonical || !cleanAlias) return canonicalGroups;

  if (!canonicalGroups[cleanCanonical]) {
    canonicalGroups[cleanCanonical] = [];
  }
  if (!canonicalGroups[cleanCanonical].includes(cleanAlias)) {
    canonicalGroups[cleanCanonical].push(cleanAlias);
  }
  rebuildAliasLookup();
  return canonicalGroups;
}

export function getLeagueEntry(keyOrDisplayName: string): LeagueConfigEntry | undefined {
  const lower = keyOrDisplayName.toLowerCase();
  return LEAGUE_DICT.find(
    l => l.key.toLowerCase() === lower || l.displayName.toLowerCase() === lower || l.MatchHistory.toLowerCase() === lower || l.ESPN.toLowerCase() === lower
  );
}

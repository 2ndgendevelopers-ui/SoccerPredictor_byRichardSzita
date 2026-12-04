export interface Match {
  id: string;
  date: string;
  league: string;
  homeTeam: string;
  awayTeam: string;
  homeGoalsPred: number;
  awayGoalsPred: number;
  scorePred1: string;
  scorePred2: string;
  homeGoalsPredRounded: number;
  awayGoalsPredRounded: number;
  outcomePred: number; // 1: Home Win, 2: Draw, 3: Away Win
  realHomeGoals: number | null;
  realAwayGoals: number | null;
  realScore: string | null;
  status: 'FINISHED' | 'UPCOMING';
  matchState?: 'pre' | 'in' | 'post';
  kickoffIso?: string;
  source?: 'archive' | 'soccerdata:MatchHistory' | 'soccerdata:ESPN';
  oddsSource?: string;
  realXG?: {
    home: number | null;
    away: number | null;
  };
  matchStats?: {
    homeShots?: number;
    awayShots?: number;
    homeShotsOnTarget?: number;
    awayShotsOnTarget?: number;
    homeCorners?: number;
    awayCorners?: number;
    referee?: string;
  };
  venue?: string;
  odds: {
    home: number;
    draw: number;
    away: number;
  };
  probabilities: {
    homeWin: number;
    draw: number;
    awayWin: number;
    over25: number;
    btts: number;
  };
}

export interface Team {
  name: string;
  league: string;
  elo: number;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  form: ('W' | 'D' | 'L')[];
}

export interface SimulationParams {
  homeTeam: string;
  awayTeam: string;
  homeElo?: number;
  awayElo?: number;
  homeLeaguePos?: number;
  awayLeaguePos?: number;
  homeFormWeight?: number; // 0.8 - 1.2
  awayFormWeight?: number;
  homeAdvantage?: number; // e.g. 0.25 - 0.45
}

export interface SimulationResult {
  homeTeam: string;
  awayTeam: string;
  expectedHomeGoals: number;
  expectedAwayGoals: number;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  scoreMatrix: { home: number; away: number; prob: number }[];
  topScores: { score: string; prob: number }[];
  overUnder: {
    over15: number;
    over25: number;
    over35: number;
    under25: number;
  };
  btts: {
    yes: number;
    no: number;
  };
  fairOdds: {
    home: number;
    draw: number;
    away: number;
  };
  recommendedBet: {
    selection: 'HOME_WIN' | 'DRAW' | 'AWAY_WIN' | 'OVER_25' | 'BTTS';
    confidence: number;
    reasoning: string;
  };
}

export interface BacktestParams {
  strategy: 'VALUE_BET' | 'HOME_FAVORITES' | 'HIGH_CONFIDENCE_DRAW' | 'OVER_25';
  minEdgePercent: number; // e.g. 5% edge
  betSize: number; // Flat stake $
  initialBankroll: number;
}

export interface BacktestResult {
  totalBets: number;
  wonBets: number;
  lostBets: number;
  winRate: number;
  totalStaked: number;
  totalReturned: number;
  netProfit: number;
  roi: number;
  maxDrawdown: number;
  equityCurve: { matchIndex: number; date: string; balance: number }[];
}

export interface LeagueConfigEntry {
  key: string;
  displayName: string;
  country: string;
  MatchHistory: string;
  ESPN: string;
  FBref: string;
  ClubElo: string;
  Understat: string;
}

export interface SoccerDataCacheEntryInfo {
  key: string;
  source: string;
  fetchedAt: string;
  expiresAt: string;
  sizeBytes: number;
}

export interface SoccerDataSyncResult {
  syncedAt: string;
  season: string;
  leaguesSynced: string[];
  finishedMatchesCount: number;
  upcomingFixturesCount: number;
  teamsUpdatedCount: number;
  cacheHits: number;
  cacheMisses: number;
  matches: Match[];
  teams: Team[];
  errors: string[];
}

export type CoreSlipMarket =
  | 'OVER_05'
  | 'UNDER_05'
  | 'OVER_15'
  | 'UNDER_15'
  | 'OVER_25'
  | 'UNDER_25'
  | 'OVER_35'
  | 'UNDER_35'
  | 'DC_1X'
  | 'DC_X2'
  | 'DC_12'
  | 'HOME_WIN'
  | 'DRAW'
  | 'AWAY_WIN'
  | 'BTTS';

export type SlipMarket = CoreSlipMarket | (string & {});

export type MarketCategory =
  | 'MAIN'
  | 'GOALS'
  | 'COMBOS'
  | 'HALVES'
  | 'HANDICAPS'
  | 'SPECIALS';

export interface MarketSelection {
  code: SlipMarket;
  shortLabel: string;
  label: string;
  prob: number; // 0.5 - 99.5%
  odds: number;
}

export interface FullMarketGroup {
  id: string;
  title: string;
  category: MarketCategory;
  selections: MarketSelection[];
}

export interface EloHistoryPoint {
  matchIndex: number;
  matchId: string;
  date: string;
  opponent: string;
  isHome: boolean;
  teamGoals: number;
  opponentGoals: number;
  result: 'W' | 'D' | 'L';
  elo: number;
  delta: number;
}

export interface SlipLeg {
  matchId: string;
  date: string;
  league: string;
  homeTeam: string;
  awayTeam: string;
  market: SlipMarket;
  label: string;
  odds: number;
  modelProb: number; // 0 - 100
  reason?: string;
  safetyTier?: 'ULTRA_LOCK' | 'BANKER' | 'SOLID';
  status: 'FINISHED' | 'UPCOMING';
  realHomeGoals: number | null;
  realAwayGoals: number | null;
  realScore: string | null;
}

export interface SavedSlip {
  id: string;
  createdAt: string;
  mode: 'PARLAY' | 'SINGLES' | 'DOUBLES';
  stake: number;
  totalOdds: number;
  potentialPayout: number;
  expectedValuePct: number;
  legs: SlipLeg[];
}

export type PickCategory = 'LOCK_PICK' | 'OUTCOME_1X2';

export interface TrackedPick {
  id: string; // `${matchId}__${category}`
  matchId: string;
  date: string; // YYYY-MM-DD
  kickoffIso?: string;
  league: string;
  homeTeam: string;
  awayTeam: string;
  category: PickCategory;
  market: SlipMarket;
  label: string;
  odds: number;
  modelProb: number;
  reason?: string;
  safetyTier?: 'ULTRA_LOCK' | 'BANKER' | 'SOLID';
  result: 'WON' | 'LOST' | 'PENDING';
  realHomeGoals: number | null;
  realAwayGoals: number | null;
  realScore: string | null;
  createdAt: string;
  settledAt?: string;
}

export interface TrackedSlip {
  id: string;
  createdAt: string;
  mode: 'PARLAY' | 'SINGLES' | 'DOUBLES';
  stake: number;
  totalOdds: number;
  potentialPayout: number;
  legs: SlipLeg[];
  status: 'WON' | 'LOST' | 'PENDING';
  settledReturn: number;
}

export interface TrackerLedger {
  startDate: string; // YYYY-MM-DD (today at initialization; never tracks passed games before this)
  lastUpdated: string;
  picks: TrackedPick[];
  slips: TrackedSlip[];
}

export type PosterAspectRatio = '16:9' | '9:16' | '1:1';

export interface PosterTeamInfo {
  id?: number;
  name: string;
  shortName: string;
  tla: string;
  crest: string;
  elo?: number;
}

export interface PosterFixture {
  id: string;
  utcDate: string; // ISO 8601 UTC timestamp e.g. 2026-12-05T12:30:00Z
  dateStr: string; // YYYY-MM-DD
  status: 'SCHEDULED' | 'TIMED' | 'IN_PLAY' | 'FINISHED';
  competition: {
    id?: number;
    name: string;
    code: string;
    emblem: string | null;
  };
  matchday?: number;
  stage?: string;
  venue?: string;
  homeTeam: PosterTeamInfo;
  awayTeam: PosterTeamInfo;
  homeGoalsPred: number;
  awayGoalsPred: number;
  probabilities: {
    homeWin: number;
    draw: number;
    awayWin: number;
    over25: number;
    btts: number;
  };
  odds?: {
    home: number;
    draw: number;
    away: number;
  };
  source: 'football-data.org' | 'espn' | 'internal';
}


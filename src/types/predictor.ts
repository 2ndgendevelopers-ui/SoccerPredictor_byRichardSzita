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
    over25?: number;
    under25?: number;
  };
  probabilities: {
    homeWin: number;
    draw: number;
    awayWin: number;
    over25: number;
    btts: number;
  };
  pillarContext?: {
    homeRestDays?: number;
    awayRestDays?: number;
    homeXG5?: number;
    awayXG5?: number;
    homeAttack?: number;
    homeDefense?: number;
    awayAttack?: number;
    awayDefense?: number;
    stakes?: MatchStakes;
  };
  previousMeetings?: PreviousMeeting[];
}

export interface PreviousMeeting {
  id: string;
  date: string;
  league: string;
  homeTeam: string;
  awayTeam: string;
  homeGoals: number;
  awayGoals: number;
  score: string;
  season?: string;
}

export type MatchStakes =
  | 'STANDARD'
  | 'TITLE_RACE'
  | 'UCL_SPOT'
  | 'RELEGATION'
  | 'DERBY'
  | 'DEAD_RUBBER';

export interface AnalystContextOverride {
  matchId: string;
  homeRestDays?: number | null;
  awayRestDays?: number | null;
  homeTravelFatigue: number; // 0..1
  awayTravelFatigue: number; // 0..1
  homeMissingStriker: boolean;
  homeMissingMidfield: boolean;
  homeMissingDefense: boolean;
  homeMissingGk: boolean;
  awayMissingStriker: boolean;
  awayMissingMidfield: boolean;
  awayMissingDefense: boolean;
  awayMissingGk: boolean;
  stakes: MatchStakes;
  openingOddsHome?: number | null;
  openingOddsDraw?: number | null;
  openingOddsAway?: number | null;
  analystNote?: string;
  updatedAt?: string;
}

export interface PillarAFeatures {
  homeElo: number;
  awayElo: number;
  homeAttack: number;
  homeDefense: number;
  awayAttack: number;
  awayDefense: number;
  homeRollingXG5: number;
  homeRollingXGA5: number;
  homeRollingXG10: number;
  homeRollingXGA10: number;
  homeGoalsDelta5: number; // goalsFor - xG (positive = clinical/lucky regression risk)
  awayRollingXG5: number;
  awayRollingXGA5: number;
  awayRollingXG10: number;
  awayRollingXGA10: number;
  awayGoalsDelta5: number;
  matchesSampled: number;
}

export interface PillarBContext {
  homeRestDays: number;
  awayRestDays: number;
  stakes: MatchStakes;
  keyFactors: string[];
  impliedHome: number;
  impliedDraw: number;
  impliedAway: number;
  valueEdgeHome: number;
  valueEdgeDraw: number;
  valueEdgeAway: number;
  bestValueMarket: 'HOME_WIN' | 'DRAW' | 'AWAY_WIN';
  bestValueEdgePct: number;
  lineMovementHomePct: number | null;
}

export interface ThreePillarMatchAnalysis {
  matchId: string;
  engineSource: 'python-fastapi' | 'ts-parity-dixon-coles';
  rho: number;
  confidenceTier: 'HIGH_CONVICTION' | 'SOLID_EDGE' | 'BALANCED' | 'HIGH_VARIANCE';
  pillarA: PillarAFeatures;
  pillarB: PillarBContext;
  pillarC: {
    expectedHomeGoals: number;
    expectedAwayGoals: number;
    homeWinProb: number;
    drawProb: number;
    awayWinProb: number;
    dc1X: number;
    dcX2: number;
    dc12: number;
    over15: number;
    over25: number;
    over35: number;
    under25: number;
    bttsYes: number;
    fairOdds: { home: number; draw: number; away: number };
    topScores: { score: string; prob: number }[];
  };
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface LiveGroundingContext {
  verdict: 'value' | 'risky' | 'avoid';
  ml_probability: number; // 0 - 100 percentage
  adjusted_probability: number; // 0 - 100 percentage
  confidence: 'low' | 'medium' | 'high';
  grounding_summary: string;
  team_news: string;
  player_news: string;
  match_conditions: string;
  h2h_analysis: string;
  reason: string;
  risk_factors: string[];
  sources: GroundingSource[];
  hasLiveInfo: boolean;
}

export interface LiveLegGroundingAssessment extends LiveGroundingContext {
  legIndex: number;
  home_team: string;
  away_team: string;
}

export interface GeminiAnalystBrief {
  headline: string;
  verdict: 'STRONG_VALUE' | 'PLAYABLE_EDGE' | 'FAIR_LINE' | 'PASS_RISK';
  confidenceLabel: string;
  keyDrivers: string[];
  riskWarnings: string[];
  recommendedMarket: string;
  generatedAt: string;
  groundingSummary?: string;
  sources?: GroundingSource[];
}

export interface ReliabilityBin {
  bucket: string;
  avgPredictedPct: number;
  actualHitPct: number;
  count: number;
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
  league?: string;
  homeElo?: number;
  awayElo?: number;
  homeLeaguePos?: number;
  awayLeaguePos?: number;
  homeFormWeight?: number; // 0.8 - 1.2
  awayFormWeight?: number;
  homeAdvantage?: number; // e.g. 0.18 - 0.35
  homeAttack?: number;
  homeDefense?: number;
  awayAttack?: number;
  awayDefense?: number;
  rho?: number;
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
  trainSplitPct?: number; // e.g. 70% chronological split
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
  brierScore?: number;
  logLoss?: number;
  poissonDeviance?: number;
  huberLoss?: number;
  rps?: number;
  crps?: number;
  ece?: number;
  avgClv?: number;
  accuracy1X2Pct?: number;
  splitDate?: string;
  trainMatchesCount?: number;
  validationMatchesCount?: number;
  reliabilityBins?: ReliabilityBin[];
  usedSyntheticOdds?: boolean;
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

export type PickCategory =
  | 'LOCK_PICK'
  | 'OUTCOME_1X2'
  | 'OVER_25'
  | 'UNDER_25'
  | 'OVER_15'
  | 'UNDER_35'
  | 'BTTS'
  | 'DOUBLE_CHANCE'
  | 'DNB'
  | (string & {});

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
  result: 'WON' | 'LOST' | 'PUSH' | 'PENDING';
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

export interface StarredPick {
  id: string; // `${matchId}__${market}`
  matchId: string;
  date: string; // YYYY-MM-DD
  kickoffIso?: string;
  league: string;
  homeTeam: string;
  awayTeam: string;
  market: SlipMarket;
  label: string;
  odds: number;
  modelProb: number;
  reason?: string;
  safetyTier?: 'ULTRA_LOCK' | 'BANKER' | 'SOLID';
  result: 'WON' | 'LOST' | 'PENDING';
  matchStatus?: 'FINISHED' | 'UPCOMING';
  realHomeGoals: number | null;
  realAwayGoals: number | null;
  realScore: string | null;
  starredAt: string;
  settledAt?: string;
}

export interface StarredPickInput {
  matchId: string;
  date: string;
  kickoffIso?: string;
  league: string;
  homeTeam: string;
  awayTeam: string;
  market: SlipMarket;
  label: string;
  odds: number;
  modelProb: number;
  reason?: string;
  safetyTier?: 'ULTRA_LOCK' | 'BANKER' | 'SOLID';
  status?: 'FINISHED' | 'UPCOMING';
  realHomeGoals?: number | null;
  realAwayGoals?: number | null;
  realScore?: string | null;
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

export interface AnalyzedBetLeg {
  home_team: string;
  away_team: string;
  market: string;
  selection: string;
  odds: number | null;
  confidence: 'high' | 'low';
}

export interface AnalyzedBetSlip {
  slip_type: 'single' | 'accumulator' | 'system';
  total_odds: number | null;
  legs: AnalyzedBetLeg[];
}

export interface GeminiMissingLegAssessment {
  legIndex: number;
  home_team: string;
  away_team: string;
  estimated_win_prob: number;
  is_high_chance: boolean;
  verdict: 'PASS' | 'RISKY' | 'CONTRADICTS';
  reasoning: string;
  model_top_pick: {
    market: string;
    selection: string;
    estimated_prob: number;
  } | null;
  better_alternative: {
    action: 'SWAP' | 'REMOVE';
    market: string;
    selection: string;
    estimated_prob: number;
    estimated_odds: number | null;
    rationale: string;
  } | null;
  grounding_verdict?: 'value' | 'risky' | 'avoid';
  confidence?: 'low' | 'medium' | 'high';
  grounding_summary?: string;
  team_news?: string;
  player_news?: string;
  match_conditions?: string;
  h2h_analysis?: string;
  risk_factors?: string[];
  sources?: GroundingSource[];
  hasLiveInfo?: boolean;
}

export interface StakingPlan {
  id: string;
  name: string;
  startingStake: number;
  targetOdds: number;
  durationDays: number;
  skimPercent: number; // 0 to 80
  skimStartDay: number; // 1 to durationDays
  createdAt: string;
  updatedAt: string;
}

export interface StakingDay {
  dayNumber: number;
  stake: number;
  targetOdds: number;
  actualOdds: number | null;
  status: 'PENDING' | 'WON' | 'LOST' | 'SKIPPED';
  grossReturn: number;
  profitSkimmed: number;
  safeBank: number;
  rolloverBalance: number;
  linkedMatchId?: string;
  note?: string;
}

export type SlipAdvisorRiskStyle = 'SAFE' | 'BALANCED' | 'VALUE';

export interface SlipAdvisorSuggestion {
  matchId: string;
  market: SlipMarket;
  role: 'Anchor Lock' | 'Smart Pair' | 'Value Boost' | 'Safer Alternative';
  why: string;
  caution?: string;
  leg: SlipLeg;
  lastMeeting?: PreviousMeeting | null;
}

export interface SlipAdvisorResponse {
  headline: string;
  advisorNotes: string[];
  teamTypesTip: string;
  suggestions: SlipAdvisorSuggestion[];
}

import type {
  AnalyzedBetLeg,
  AnalyzedBetSlip,
  GeminiMissingLegAssessment,
  LiveGroundingContext,
  LiveLegGroundingAssessment,
  Match,
  SlipLeg,
  SlipMarket,
  Team,
} from '../types/predictor';
import {
  buildLegFromMatch,
  computeFullMatchMarkets,
  computeMatchMarkets,
  simulateMatch,
} from './predictionEngine';
import { analyzeMatchThreePillars } from './threePillarEngine';
import {
  computeFull15x15ScoreMatrix,
  computeMarketProbFrom15x15,
  evaluateCorrelatedSlip,
  type CorrelatedSlipLegInput,
  type SlipValidationIssue,
} from './correlatedSlip';

export type SlipHealthTier = 'Safe' | 'Moderate Risk' | 'High Risk';
export type LegAnalysisSource = 'PREDICTOR_ML' | 'GEMINI_AI' | 'UNVERIFIED';
export type CombinedVerdict = 'CLEAR_PASS' | 'NEEDS_IMPROVEMENT';

export interface MarketCandidate {
  market: SlipMarket;
  marketName: string;
  selection: string;
  label: string;
  prob: number;
  odds: number;
}

export interface LegOptimizationAnalysis {
  index: number;
  leg: AnalyzedBetLeg;
  analysisSource: LegAnalysisSource;
  matchedMatch: Match | null;
  homeMatchedTeam: Team | null;
  awayMatchedTeam: Team | null;
  mappedMarket: SlipMarket | null;
  mlBaseProb: number | null;
  modelProb: number | null;
  fairOdds: number | null;
  evPercent: number | null;
  expectedGoals: { home: number; away: number } | null;
  modelTopPick: { marketName: string; selection: string; label: string; prob: number } | null;
  contradictsTopModel: boolean;
  isWeakLeg: boolean;
  weakReason: string | null;
  sourceReasoning: string | null;
  liveGrounding: LiveGroundingContext | null;
  recommendedAction:
    | {
        type: 'SWAP';
        title: string;
        rationale: string;
        targetMarket: SlipMarket | null;
        marketName: string;
        selection: string;
        prob: number;
        odds: number | null;
        probGain: number;
      }
    | {
        type: 'REMOVE';
        title: string;
        rationale: string;
      }
    | null;
  importableLeg: SlipLeg | null;
}

export interface SlipOptimizationReport {
  verdict: CombinedVerdict;
  healthTier: SlipHealthTier;
  healthScore: number; // 0 - 100
  healthSummary: string;
  mlCoveredCount: number;
  geminiCoveredCount: number;
  groundedLegsCount: number;
  unverifiedCount: number;
  combinedWinProb: number | null;
  naiveIndependentWinProb: number | null;
  correlationDeltaPct: number | null;
  combinedPushProb: number;
  sameMatchCorrelatedCount: number;
  hasContradiction: boolean;
  hasDuplicate: boolean;
  validationIssues: SlipValidationIssue[];
  independenceNote: string;
  combinedOdds: number | null;
  analyzedLegsCount: number;
  matchedLegsCount: number;
  legAnalyses: LegOptimizationAnalysis[];
  weakestLegs: LegOptimizationAnalysis[];
  recommendedChangesCount: number;
  optimizedLegs: AnalyzedBetLeg[];
  optimizedCombinedWinProb: number | null;
  optimizedOdds: number | null;
  optimizedHealthTier: SlipHealthTier;
  optimizedHealthScore: number;
  optimizedSummaryText: string;
}

const GENERIC_CLUB_TOKENS = new Set([
  'club',
  'united',
  'city',
  'athletic',
  'atletico',
  'real',
  'sporting',
  'olympic',
  'olympique',
  'town',
  'rovers',
  'inter',
  'dynamo',
  'county',
  'wanderers',
  'albion',
  'hotspur',
  'palace',
  'saint',
  'stade',
  'deportivo',
  'racing',
  'union',
  'association',
  'football',
  'team',
  'archive',
  'off',
]);

export function normalizeTeamName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(fc|cf|sc|ac|as|rc|cd|ud|sv|afc|ssc|ss|us|vfl|vfb)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function teamsLooselyMatch(a: string, b: string): boolean {
  const na = normalizeTeamName(a);
  const nb = normalizeTeamName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;

  const tokensA = na
    .split(' ')
    .filter(w => w.length >= 4 && !GENERIC_CLUB_TOKENS.has(w));
  const tokensB = nb
    .split(' ')
    .filter(w => w.length >= 4 && !GENERIC_CLUB_TOKENS.has(w));

  if (tokensA.length === 0 || tokensB.length === 0) {
    return false;
  }

  if (na.length >= 5 && nb.includes(na)) return true;
  if (nb.length >= 5 && na.includes(nb)) return true;

  const setB = new Set(tokensB);
  return tokensA.some(w => setB.has(w));
}

export function mapExtractedMarketToCode(leg: AnalyzedBetLeg): SlipMarket | null {
  const mkt = leg.market.toLowerCase();
  const sel = leg.selection.toLowerCase().trim();
  const combined = `${mkt} ${sel}`;

  // Reject unsupported specialized lines (quarter balls, corners, cards, player props) explicitly instead of mis-mapping
  if (
    /\b(corner|booking|card|yellow|red|scorer|shot|offside|throw)\b/.test(combined) ||
    /\b\d+\.(25|75)\b/.test(combined)
  ) {
    return null;
  }

  // Team-specific Over/Under first so "Arsenal Over 1.5" doesn't get mapped to Match Over 1.5
  const isHomeScoped =
    mkt.includes('home') ||
    (leg.home_team && leg.home_team.trim().length >= 3 && mkt.includes(leg.home_team.toLowerCase().trim()));
  const isAwayScoped =
    mkt.includes('away') ||
    (leg.away_team && leg.away_team.trim().length >= 3 && mkt.includes(leg.away_team.toLowerCase().trim()));

  if (isHomeScoped && !isAwayScoped) {
    if (/\bover\s*0\.?5\b|\bo\s*0\.?5\b/.test(combined)) return 'HOME_O05';
    if (/\bunder\s*0\.?5\b|\bu\s*0\.?5\b/.test(combined)) return 'HOME_U05';
    if (/\bover\s*1\.?5\b|\bo\s*1\.?5\b/.test(combined)) return 'HOME_O15';
    if (/\bunder\s*1\.?5\b|\bu\s*1\.?5\b/.test(combined)) return 'HOME_U15';
    if (/\bover\s*2\.?5\b|\bo\s*2\.?5\b/.test(combined)) return 'HOME_O25';
  }
  if (isAwayScoped && !isHomeScoped) {
    if (/\bover\s*0\.?5\b|\bo\s*0\.?5\b/.test(combined)) return 'AWAY_O05';
    if (/\bunder\s*0\.?5\b|\bu\s*0\.?5\b/.test(combined)) return 'AWAY_U05';
    if (/\bover\s*1\.?5\b|\bo\s*1\.?5\b/.test(combined)) return 'AWAY_O15';
    if (/\bunder\s*1\.?5\b|\bu\s*1\.?5\b/.test(combined)) return 'AWAY_U15';
    if (/\bover\s*2\.?5\b|\bo\s*2\.?5\b/.test(combined)) return 'AWAY_O25';
  }

  // Combos: 1X2 / DC + GG/NG or O/U
  if (/\b1x\b/.test(combined) && (/\bgg\b|\bbtts\s*yes\b/.test(combined))) return 'DC_1X_GG';
  if (/\b1x\b/.test(combined) && (/\bng\b|\bbtts\s*no\b/.test(combined))) return 'DC_1X_NG';
  if (/\bx2\b|\b2x\b/.test(combined) && (/\bgg\b|\bbtts\s*yes\b/.test(combined))) return 'DC_X2_GG';
  if (/\bx2\b|\b2x\b/.test(combined) && (/\bng\b|\bbtts\s*no\b/.test(combined))) return 'DC_X2_NG';
  if (/\b12\b/.test(combined) && (/\bgg\b|\bbtts\s*yes\b/.test(combined))) return 'DC_12_GG';
  if (/\b12\b/.test(combined) && (/\bng\b|\bbtts\s*no\b/.test(combined))) return 'DC_12_NG';

  if (/\b1x\b/.test(combined) && /\bover\s*1\.?5\b/.test(combined)) return 'DC_1X_O15';
  if (/\b1x\b/.test(combined) && /\bunder\s*3\.?5\b/.test(combined)) return 'DC_1X_U35';
  if (/\bx2\b|\b2x\b/.test(combined) && /\bover\s*1\.?5\b/.test(combined)) return 'DC_X2_O15';
  if (/\bx2\b|\b2x\b/.test(combined) && /\bunder\s*3\.?5\b/.test(combined)) return 'DC_X2_U35';
  if (/\b12\b/.test(combined) && /\bover\s*1\.?5\b/.test(combined)) return 'DC_12_O15';
  if (/\b12\b/.test(combined) && /\bover\s*2\.?5\b/.test(combined)) return 'DC_12_O25';

  // Match O/U 0.5 - 4.5
  if (/\bover\s*0\.?5\b|\bo\s*0\.?5\b/.test(combined)) return 'OVER_05';
  if (/\bunder\s*0\.?5\b|\bu\s*0\.?5\b/.test(combined)) return 'UNDER_05';
  if (/\bover\s*1\.?5\b|\bo\s*1\.?5\b/.test(combined)) return 'OVER_15';
  if (/\bunder\s*1\.?5\b|\bu\s*1\.?5\b/.test(combined)) return 'UNDER_15';
  if (/\bover\s*2\.?5\b|\bo\s*2\.?5\b/.test(combined)) return 'OVER_25';
  if (/\bunder\s*2\.?5\b|\bu\s*2\.?5\b/.test(combined)) return 'UNDER_25';
  if (/\bover\s*3\.?5\b|\bo\s*3\.?5\b/.test(combined)) return 'OVER_35';
  if (/\bunder\s*3\.?5\b|\bu\s*3\.?5\b/.test(combined)) return 'UNDER_35';
  if (/\bover\s*4\.?5\b|\bo\s*4\.?5\b/.test(combined)) return 'OVER_45';
  if (/\bunder\s*4\.?5\b|\bu\s*4\.?5\b/.test(combined)) return 'UNDER_45';

  // BTTS / GG / NG
  if (mkt.includes('both teams') || mkt.includes('btts') || /\bgg\b|\bng\b/.test(combined)) {
    if (sel === 'no' || sel === 'ng' || sel.includes('no')) return 'BTTS_NO';
    if (sel === 'yes' || sel === 'gg' || sel.includes('yes')) return 'BTTS';
  }

  // Draw No Bet
  if (mkt.includes('draw no bet') || mkt.includes('dnb')) {
    if (sel === '1' || sel === 'home' || teamsLooselyMatch(sel, leg.home_team)) return 'DNB_1';
    if (sel === '2' || sel === 'away' || teamsLooselyMatch(sel, leg.away_team)) return 'DNB_2';
  }

  // Asian Handicap standard lines (-1.5, -0.5, 0.0, +0.5, +1.5)
  if (mkt.includes('asian') || mkt.includes('handicap') || /\bah\b/.test(mkt)) {
    if (/-1\.5\b/.test(combined)) {
      return sel.includes('2') || teamsLooselyMatch(sel, leg.away_team) ? 'AH_A_M15' : 'AH_H_M15';
    }
    if (/\+1\.5\b/.test(combined)) {
      return sel.includes('1') || teamsLooselyMatch(sel, leg.home_team) ? 'AH_H_P15' : 'AH_A_P15';
    }
    if (/0\.0\b|dnb/.test(combined)) {
      return sel.includes('2') || teamsLooselyMatch(sel, leg.away_team) ? 'AH_A_00' : 'AH_H_00';
    }
  }

  // Odd / Even
  if (mkt.includes('odd/even') || mkt.includes('odd even')) {
    if (sel === 'odd') return 'GOALS_ODD';
    if (sel === 'even') return 'GOALS_EVEN';
  }

  if (/\b1x\b/.test(sel) || combined.includes('home or draw')) return 'DC_1X';
  if (
    /\bx2\b|\b2x\b/.test(sel) ||
    combined.includes('away or draw') ||
    combined.includes('draw or away')
  ) {
    return 'DC_X2';
  }
  if (/\b12\b/.test(sel) || combined.includes('home or away')) return 'DC_12';

  if (
    sel === '1' ||
    sel === 'home' ||
    sel === 'home win' ||
    sel === 'w1' ||
    teamsLooselyMatch(sel, leg.home_team)
  ) {
    return 'HOME_WIN';
  }
  if (sel === 'x' || sel === 'draw' || sel === 'tie') {
    return 'DRAW';
  }
  if (
    sel === '2' ||
    sel === 'away' ||
    sel === 'away win' ||
    sel === 'w2' ||
    teamsLooselyMatch(sel, leg.away_team)
  ) {
    return 'AWAY_WIN';
  }

  return null;
}

/**
 * Checks whether a single leg can be handled by the local Predictor ML model.
 */
export function findPredictorMatchForLeg(
  leg: AnalyzedBetLeg,
  matches: Match[],
  teams: Team[]
): {
  matchedMatch: Match | null;
  homeMatchedTeam: Team | null;
  awayMatchedTeam: Team | null;
  mappedMarket: SlipMarket | null;
  coveredByML: boolean;
} {
  const mappedMarket = mapExtractedMarketToCode(leg);

  const matchCandidates = matches.filter(
    m =>
      teamsLooselyMatch(m.homeTeam, leg.home_team) &&
      teamsLooselyMatch(m.awayTeam, leg.away_team)
  );
  const matchedMatch =
    matchCandidates.find(m => m.status === 'UPCOMING') || matchCandidates[0] || null;

  const homeMatchedTeam =
    teams.find(t => teamsLooselyMatch(t.name, leg.home_team)) || null;
  const awayMatchedTeam =
    teams.find(t => teamsLooselyMatch(t.name, leg.away_team)) || null;

  const hasFixtureOrTeamPair = Boolean(
    matchedMatch || (homeMatchedTeam && awayMatchedTeam)
  );
  const coveredByML = Boolean(hasFixtureOrTeamPair && mappedMarket);

  return {
    matchedMatch,
    homeMatchedTeam,
    awayMatchedTeam,
    mappedMarket,
    coveredByML,
  };
}

function buildCandidatesForMatchOrTeams(
  matchedMatch: Match | null,
  homeTeamObj: Team | null,
  awayTeamObj: Team | null,
  allMatches: Match[],
  allTeams: Team[],
  teamsMap: Map<string, Team>
): {
  candidates: MarketCandidate[];
  expectedGoals: { home: number; away: number } | null;
  pillarContextNote: string | null;
} {
  if (matchedMatch) {
    const mkts = computeMatchMarkets(matchedMatch);
    const threePillar = analyzeMatchThreePillars(matchedMatch, allMatches, allTeams);
    const homeName = matchedMatch.homeTeam;
    const awayName = matchedMatch.awayTeam;
    const pillarNotes: string[] = [
      `3-Pillar Dixon-Coles λ ${threePillar.pillarC.expectedHomeGoals}–${threePillar.pillarC.expectedAwayGoals}`,
      `Rest ${threePillar.pillarB.homeRestDays}d vs ${threePillar.pillarB.awayRestDays}d`,
    ];
    if (threePillar.pillarB.bestValueEdgePct >= 2.5) {
      pillarNotes.push(
        `Best Edge: ${threePillar.pillarB.bestValueMarket.replace('_', ' ')} (+${threePillar.pillarB.bestValueEdgePct}% EV)`
      );
    }
    if (threePillar.pillarB.keyFactors.length > 0) {
      pillarNotes.push(threePillar.pillarB.keyFactors[0]);
    }
    const fullGroups = computeFullMatchMarkets(matchedMatch);
    const fullCandidates: MarketCandidate[] = fullGroups.flatMap(g =>
      g.selections.map(s => ({
        market: s.code as SlipMarket,
        marketName: g.title,
        selection: s.shortLabel,
        label: s.label,
        prob: s.prob,
        odds: s.odds,
      }))
    );
    return {
      pillarContextNote: pillarNotes.join(' · '),
      expectedGoals: {
        home: threePillar.pillarC.expectedHomeGoals,
        away: threePillar.pillarC.expectedAwayGoals,
      },
      candidates:
        fullCandidates.length > 0
          ? fullCandidates
          : [
              {
                market: 'HOME_WIN',
                marketName: '1X2',
                selection: `${homeName} (1)`,
                label: `${homeName} Win (1)`,
                prob: mkts.homeWin,
                odds: mkts.odds.HOME_WIN,
              },
              {
                market: 'DRAW',
                marketName: '1X2',
                selection: 'Draw (X)',
                label: 'Draw (X)',
                prob: mkts.draw,
                odds: mkts.odds.DRAW,
              },
              {
                market: 'AWAY_WIN',
                marketName: '1X2',
                selection: `${awayName} (2)`,
                label: `${awayName} Win (2)`,
                prob: mkts.awayWin,
                odds: mkts.odds.AWAY_WIN,
              },
            ],
    };
  }

  if (homeTeamObj && awayTeamObj) {
    const sim = simulateMatch(
      {
        homeTeam: homeTeamObj.name,
        awayTeam: awayTeamObj.name,
        homeElo: homeTeamObj.elo,
        awayElo: awayTeamObj.elo,
      },
      teamsMap
    );
    const derivedOdds = (prob: number) =>
      Math.max(1.04, Math.round((1 / Math.max(0.05, prob / 100)) * 100) / 100);
    const dc1X = Math.round((sim.homeWinProb + sim.drawProb) * 10) / 10;
    const dcX2 = Math.round((sim.awayWinProb + sim.drawProb) * 10) / 10;
    const dc12 = Math.round((sim.homeWinProb + sim.awayWinProb) * 10) / 10;
    const under35 = Math.round((100 - sim.overUnder.over35) * 10) / 10;
    const under15 = Math.round((100 - sim.overUnder.over15) * 10) / 10;
    const totalLambdaSim = Math.max(0.3, sim.expectedHomeGoals + sim.expectedAwayGoals);
    const over05Sim = Math.round(Math.max(5, Math.min(99, (1 - Math.exp(-totalLambdaSim)) * 100)) * 10) / 10;

    return {
      pillarContextNote: `Team Elo + Dixon-Coles simulation (${homeTeamObj.elo} vs ${awayTeamObj.elo})`,
      expectedGoals: {
        home: sim.expectedHomeGoals,
        away: sim.expectedAwayGoals,
      },
      candidates: [
        {
          market: 'HOME_WIN',
          marketName: '1X2',
          selection: `${homeTeamObj.name} (1)`,
          label: `${homeTeamObj.name} Win (1)`,
          prob: sim.homeWinProb,
          odds: sim.fairOdds.home,
        },
        {
          market: 'DRAW',
          marketName: '1X2',
          selection: 'Draw (X)',
          label: 'Draw (X)',
          prob: sim.drawProb,
          odds: sim.fairOdds.draw,
        },
        {
          market: 'AWAY_WIN',
          marketName: '1X2',
          selection: `${awayTeamObj.name} (2)`,
          label: `${awayTeamObj.name} Win (2)`,
          prob: sim.awayWinProb,
          odds: sim.fairOdds.away,
        },
        {
          market: 'DC_1X',
          marketName: 'Double Chance',
          selection: '1X',
          label: `Double Chance 1X (${homeTeamObj.name}/Draw)`,
          prob: dc1X,
          odds: derivedOdds(dc1X),
        },
        {
          market: 'DC_X2',
          marketName: 'Double Chance',
          selection: 'X2',
          label: `Double Chance X2 (Draw/${awayTeamObj.name})`,
          prob: dcX2,
          odds: derivedOdds(dcX2),
        },
        {
          market: 'DC_12',
          marketName: 'Double Chance',
          selection: '12',
          label: 'Double Chance 12 (No Draw)',
          prob: dc12,
          odds: derivedOdds(dc12),
        },
        {
          market: 'OVER_05',
          marketName: 'Over/Under 0.5',
          selection: 'Over 0.5',
          label: 'Over 0.5 Goals',
          prob: over05Sim,
          odds: derivedOdds(over05Sim),
        },
        {
          market: 'OVER_15',
          marketName: 'Over/Under 1.5',
          selection: 'Over 1.5',
          label: 'Over 1.5 Goals',
          prob: sim.overUnder.over15,
          odds: derivedOdds(sim.overUnder.over15),
        },
        {
          market: 'OVER_25',
          marketName: 'Over/Under 2.5',
          selection: 'Over 2.5',
          label: 'Over 2.5 Goals',
          prob: sim.overUnder.over25,
          odds: derivedOdds(sim.overUnder.over25),
        },
        {
          market: 'UNDER_25',
          marketName: 'Over/Under 2.5',
          selection: 'Under 2.5',
          label: 'Under 2.5 Goals',
          prob: sim.overUnder.under25,
          odds: derivedOdds(sim.overUnder.under25),
        },
        {
          market: 'UNDER_35',
          marketName: 'Over/Under 3.5',
          selection: 'Under 3.5',
          label: 'Under 3.5 Goals',
          prob: under35,
          odds: derivedOdds(under35),
        },
        {
          market: 'UNDER_15',
          marketName: 'Over/Under 1.5',
          selection: 'Under 1.5',
          label: 'Under 1.5 Goals',
          prob: under15,
          odds: derivedOdds(under15),
        },
        {
          market: 'BTTS',
          marketName: 'Both Teams To Score',
          selection: 'Yes',
          label: 'Both Teams To Score (Yes)',
          prob: sim.btts.yes,
          odds: derivedOdds(sim.btts.yes),
        },
      ],
    };
  }

  return { candidates: [], expectedGoals: null, pillarContextNote: null };
}

function classifyHealth(
  score: number,
  combinedProb: number | null,
  weakCount: number
): SlipHealthTier {
  if (score >= 66 && (combinedProb === null || combinedProb >= 40) && weakCount === 0) {
    return 'Safe';
  }
  if (score >= 46 && weakCount <= 1) {
    return 'Moderate Risk';
  }
  return 'High Risk';
}

export function computeMlLegBaseline(
  leg: AnalyzedBetLeg,
  matches: Match[],
  teams: Team[],
  teamsMap: Map<string, Team>
): {
  coveredByML: boolean;
  mlProbability: number | null;
  expectedGoals: { home: number; away: number } | null;
  matchDate: string | null;
  league: string | null;
} {
  const lookup = findPredictorMatchForLeg(leg, matches, teams);
  if (!lookup.coveredByML || !lookup.mappedMarket) {
    return {
      coveredByML: false,
      mlProbability: null,
      expectedGoals: null,
      matchDate: null,
      league: null,
    };
  }
  const { candidates, expectedGoals } = buildCandidatesForMatchOrTeams(
    lookup.matchedMatch,
    lookup.homeMatchedTeam,
    lookup.awayMatchedTeam,
    matches,
    teams,
    teamsMap
  );
  const matchedCandidate = candidates.find(c => c.market === lookup.mappedMarket) || null;
  let resolvedProb = matchedCandidate ? matchedCandidate.prob : null;
  if (resolvedProb === null && expectedGoals) {
    const matrix = computeFull15x15ScoreMatrix({
      lambdaHome: expectedGoals.home,
      lambdaAway: expectedGoals.away,
    });
    const mRes = computeMarketProbFrom15x15(matrix, lookup.mappedMarket);
    if (mRes.supported) {
      resolvedProb = Math.round(mRes.winProb * 1000) / 10;
    }
  }
  return {
    coveredByML: resolvedProb !== null,
    mlProbability: resolvedProb,
    expectedGoals,
    matchDate: lookup.matchedMatch?.date ?? null,
    league:
      lookup.matchedMatch?.league ??
      lookup.homeMatchedTeam?.league ??
      lookup.awayMatchedTeam?.league ??
      null,
  };
}

export function buildSlipOptimizationReport(
  slip: AnalyzedBetSlip,
  matches: Match[],
  teams: Team[],
  teamsMap: Map<string, Team>,
  geminiAssessments?: Map<number, GeminiMissingLegAssessment>,
  liveGroundingAssessments?: Map<number, LiveLegGroundingAssessment>
): SlipOptimizationReport {
  const legAnalyses: LegOptimizationAnalysis[] = slip.legs.map((leg, index) => {
    const lookup = findPredictorMatchForLeg(leg, matches, teams);
    const { matchedMatch, homeMatchedTeam, awayMatchedTeam, mappedMarket, coveredByML } =
      lookup;

    // 1. Primary path: Predictor ML handles every matched fixture/team pair (+ optional 30% Search Grounding)
    if (coveredByML && mappedMarket) {
      const { candidates, expectedGoals, pillarContextNote } = buildCandidatesForMatchOrTeams(
        matchedMatch,
        homeMatchedTeam,
        awayMatchedTeam,
        matches,
        teams,
        teamsMap
      );

      const matchedCandidate = candidates.find(c => c.market === mappedMarket) || null;
      const mlBaseProb = matchedCandidate ? matchedCandidate.prob : null;
      const grounding = liveGroundingAssessments?.get(index) ?? null;

      const modelProb =
        mlBaseProb !== null && grounding && grounding.hasLiveInfo
          ? grounding.adjusted_probability
          : mlBaseProb;

      const fairOdds =
        modelProb !== null && modelProb > 0
          ? Math.round((100 / modelProb) * 100) / 100
          : null;

      const evPercent =
        modelProb !== null && leg.odds !== null && leg.odds > 0
          ? Math.round(((modelProb / 100) * leg.odds - 1) * 1000) / 10
          : null;

      const oneX2Candidates = candidates.filter(
        c => c.market === 'HOME_WIN' || c.market === 'DRAW' || c.market === 'AWAY_WIN'
      );
      const modelTop1X2 = oneX2Candidates.sort((a, b) => b.prob - a.prob)[0] || null;

      const safePool = candidates
        .filter(
          c =>
            c.market !== mappedMarket &&
            c.market !== 'UNDER_35' &&
            c.market !== 'UNDER_25' &&
            c.prob >= 66
        )
        .sort((a, b) => b.prob - a.prob);

      const bestGoalOrDcSwap =
        safePool.find(c => {
          if (mappedMarket === 'HOME_WIN') return c.market === 'DC_1X' || c.market === 'DNB_1' || c.market === 'OVER_15';
          if (mappedMarket === 'AWAY_WIN') return c.market === 'DC_X2' || c.market === 'DNB_2' || c.market === 'OVER_15';
          if (mappedMarket === 'DRAW') {
            return c.market === 'DC_1X' || c.market === 'DC_X2' || c.market === 'OVER_15';
          }
          if (mappedMarket === 'OVER_25') return c.market === 'OVER_15' || c.market === 'BTTS';
          if (mappedMarket === 'UNDER_25' || mappedMarket === 'UNDER_35') {
            return c.market === 'DC_1X' || c.market === 'DC_X2' || c.market === 'OVER_15';
          }
          if (mappedMarket === 'BTTS') return c.market === 'OVER_15';
          return true;
        }) ||
        safePool[0] ||
        candidates
          .filter(c => c.market !== mappedMarket && c.market !== 'UNDER_35' && c.market !== 'UNDER_25')
          .sort((a, b) => b.prob - a.prob)[0] ||
        candidates.filter(c => c.market !== mappedMarket).sort((a, b) => b.prob - a.prob)[0] ||
        null;

      let contradictsTopModel = false;
      if (modelTop1X2) {
        if (
          (mappedMarket === 'HOME_WIN' ||
            mappedMarket === 'DRAW' ||
            mappedMarket === 'AWAY_WIN') &&
          mappedMarket !== modelTop1X2.market &&
          modelTop1X2.prob - (modelProb ?? 0) >= 10
        ) {
          contradictsTopModel = true;
        } else if (
          mappedMarket === 'DC_1X' &&
          modelTop1X2.market === 'AWAY_WIN' &&
          modelTop1X2.prob >= 52
        ) {
          contradictsTopModel = true;
        } else if (
          mappedMarket === 'DC_X2' &&
          modelTop1X2.market === 'HOME_WIN' &&
          modelTop1X2.prob >= 52
        ) {
          contradictsTopModel = true;
        } else if (mappedMarket === 'OVER_25' && (modelProb ?? 100) < 48) {
          contradictsTopModel = true;
        } else if (mappedMarket === 'UNDER_25' && (modelProb ?? 100) < 48) {
          contradictsTopModel = true;
        }
      }

      const isLowProb = modelProb !== null && modelProb < 60;
      const isUnderBiasRisk =
        (mappedMarket === 'UNDER_25' || mappedMarket === 'UNDER_35') &&
        modelProb !== null &&
        modelProb < 75;
      const groundedAvoid = Boolean(grounding?.hasLiveInfo && grounding.verdict === 'avoid');
      const groundedRisky = Boolean(
        grounding?.hasLiveInfo &&
          grounding.verdict === 'risky' &&
          (isLowProb || (mlBaseProb !== null && grounding.adjusted_probability <= mlBaseProb - 4))
      );
      const isWeakLeg =
        contradictsTopModel || isLowProb || isUnderBiasRisk || groundedAvoid || groundedRisky;

      let weakReason: string | null = null;
      if (groundedAvoid && grounding) {
        weakReason = `Live Search Grounding flags AVOID: ${grounding.reason}`;
      } else if (contradictsTopModel && modelTop1X2) {
        weakReason = `Predictor ML disagrees: favors ${modelTop1X2.label} (${modelTop1X2.prob}%) over your pick.`;
      } else if (groundedRisky && grounding) {
        weakReason = `Live context downgrades pick (${mlBaseProb}% → ${modelProb}%): ${grounding.reason}`;
      } else if (isUnderBiasRisk && modelProb !== null) {
        weakReason = `Under 2.5/3.5 lines historically over-predict vs closing odds (${modelProb}%); consider Over 1.5 or Double Chance instead.`;
      } else if (isLowProb && modelProb !== null) {
        weakReason = `Predictor ML flags elevated risk (${modelProb}% win probability).`;
      }

      let recommendedAction: LegOptimizationAnalysis['recommendedAction'] = null;
      if (isWeakLeg && bestGoalOrDcSwap && modelProb !== null) {
        if (!groundedAvoid && bestGoalOrDcSwap.prob >= 68 && bestGoalOrDcSwap.prob - modelProb >= 8) {
          recommendedAction = {
            type: 'SWAP',
            title: `Swap to ${bestGoalOrDcSwap.selection}`,
            rationale: `Predictor ML ${bestGoalOrDcSwap.marketName}: boosts probability from ${modelProb}% to ${bestGoalOrDcSwap.prob}%.`,
            targetMarket: bestGoalOrDcSwap.market,
            marketName: bestGoalOrDcSwap.marketName,
            selection: bestGoalOrDcSwap.selection,
            prob: bestGoalOrDcSwap.prob,
            odds: bestGoalOrDcSwap.odds,
            probGain: Math.round((bestGoalOrDcSwap.prob - modelProb) * 10) / 10,
          };
        } else {
          recommendedAction = {
            type: 'REMOVE',
            title: groundedAvoid ? 'Remove Compromised Leg' : 'Remove Risky Leg',
            rationale: groundedAvoid && grounding
              ? `Live search context flagged severe risk (${grounding.risk_factors[0] || grounding.grounding_summary}); removing protects the slip.`
              : `Predictor ML rates this at ${modelProb}% with no high-confidence hedge; removing strengthens the slip.`,
          };
        }
      }

      let importableLeg: SlipLeg | null = null;
      if (matchedMatch) {
        const built = buildLegFromMatch(matchedMatch, mappedMarket);
        importableLeg = leg.odds ? { ...built, odds: leg.odds } : built;
      }

      const sourceReasoning =
        modelProb !== null
          ? grounding && grounding.hasLiveInfo
            ? `${pillarContextNote || 'Predictor ML calibrated Dixon-Coles/Elo'}: ${mlBaseProb}% base → ${modelProb}% after live grounding (${grounding.grounding_summary})`
            : `${pillarContextNote || 'Predictor ML calibrated Dixon-Coles/Elo'}: ${modelProb}%`
          : null;

      return {
        index,
        leg,
        analysisSource: 'PREDICTOR_ML',
        matchedMatch,
        homeMatchedTeam,
        awayMatchedTeam,
        mappedMarket,
        mlBaseProb,
        modelProb,
        fairOdds,
        evPercent,
        expectedGoals,
        modelTopPick: modelTop1X2
          ? {
              marketName: modelTop1X2.marketName,
              selection: modelTop1X2.selection,
              label: modelTop1X2.label,
              prob: modelTop1X2.prob,
            }
          : null,
        contradictsTopModel,
        isWeakLeg,
        weakReason,
        sourceReasoning,
        liveGrounding: grounding,
        recommendedAction,
        importableLeg,
      };
    }

    // 2. Collaborative fallback: Gemini + Search Grounding evaluates fixtures unavailable in Predictor ML
    const geminiItem = geminiAssessments?.get(index);
    if (geminiItem) {
      const modelProb = geminiItem.estimated_win_prob;
      const fairOdds =
        modelProb > 0 ? Math.round((100 / modelProb) * 100) / 100 : null;
      const evPercent =
        leg.odds !== null && leg.odds > 0
          ? Math.round(((modelProb / 100) * leg.odds - 1) * 1000) / 10
          : null;

      const contradictsTopModel = geminiItem.verdict === 'CONTRADICTS';
      const isWeakLeg =
        !geminiItem.is_high_chance ||
        geminiItem.verdict !== 'PASS' ||
        geminiItem.grounding_verdict === 'avoid' ||
        modelProb < 60;

      let weakReason: string | null = null;
      if (isWeakLeg) {
        weakReason = geminiItem.reasoning;
      }

      let recommendedAction: LegOptimizationAnalysis['recommendedAction'] = null;
      if (isWeakLeg && geminiItem.better_alternative) {
        const alt = geminiItem.better_alternative;
        if (alt.action === 'REMOVE') {
          recommendedAction = {
            type: 'REMOVE',
            title: 'Remove Volatile Off-Archive Leg',
            rationale: alt.rationale,
          };
        } else {
          recommendedAction = {
            type: 'SWAP',
            title: `Swap to ${alt.selection}`,
            rationale: alt.rationale,
            targetMarket: null,
            marketName: alt.market,
            selection: alt.selection,
            prob: alt.estimated_prob,
            odds:
              alt.estimated_odds ??
              Math.max(1.06, Math.round((0.94 / Math.max(0.1, alt.estimated_prob / 100)) * 100) / 100),
            probGain: Math.round((alt.estimated_prob - modelProb) * 10) / 10,
          };
        }
      }

      const liveGrounding: LiveGroundingContext | null =
        geminiItem.grounding_summary || geminiItem.sources?.length
          ? {
              verdict:
                geminiItem.grounding_verdict ||
                (geminiItem.verdict === 'PASS'
                  ? 'value'
                  : geminiItem.verdict === 'CONTRADICTS'
                  ? 'avoid'
                  : 'risky'),
              ml_probability: modelProb,
              adjusted_probability: modelProb,
              confidence: geminiItem.confidence || 'medium',
              grounding_summary: geminiItem.grounding_summary || 'No live info found',
              team_news: geminiItem.team_news || 'No live info found',
              player_news: geminiItem.player_news || 'No live info found',
              match_conditions: geminiItem.match_conditions || 'No live info found',
              h2h_analysis: geminiItem.h2h_analysis || 'No live info found',
              reason: geminiItem.reasoning,
              risk_factors: geminiItem.risk_factors || [],
              sources: geminiItem.sources || [],
              hasLiveInfo: Boolean(geminiItem.hasLiveInfo),
            }
          : null;

      return {
        index,
        leg,
        analysisSource: 'GEMINI_AI',
        matchedMatch,
        homeMatchedTeam,
        awayMatchedTeam,
        mappedMarket,
        mlBaseProb: null,
        modelProb,
        fairOdds,
        evPercent,
        expectedGoals: null,
        modelTopPick: geminiItem.model_top_pick
          ? {
              marketName: geminiItem.model_top_pick.market,
              selection: geminiItem.model_top_pick.selection,
              label: `${geminiItem.model_top_pick.market}: ${geminiItem.model_top_pick.selection}`,
              prob: geminiItem.model_top_pick.estimated_prob,
            }
          : null,
        contradictsTopModel,
        isWeakLeg,
        weakReason,
        sourceReasoning: geminiItem.reasoning,
        liveGrounding,
        recommendedAction,
        importableLeg: null,
      };
    }

    // 3. Unverified fallback (e.g., before async Gemini completes or if unavailable)
    const isHighRiskOdds = leg.odds !== null && leg.odds >= 2.5;
    return {
      index,
      leg,
      analysisSource: 'UNVERIFIED',
      matchedMatch,
      homeMatchedTeam,
      awayMatchedTeam,
      mappedMarket,
      mlBaseProb: null,
      modelProb: null,
      fairOdds: null,
      evPercent: null,
      expectedGoals: null,
      modelTopPick: null,
      contradictsTopModel: false,
      isWeakLeg: isHighRiskOdds,
      weakReason: isHighRiskOdds
        ? `High-variance price (@${leg.odds?.toFixed(2)}) outside Predictor ML dataset.`
        : null,
      sourceReasoning: null,
      liveGrounding: null,
      recommendedAction: isHighRiskOdds
        ? {
            type: 'REMOVE',
            title: 'Review High-Odds Leg',
            rationale: `Unmatched fixture at @${leg.odds?.toFixed(2)} adds parlay variance.`,
          }
        : null,
      importableLeg: null,
    };
  });

  const mlCoveredCount = legAnalyses.filter(a => a.analysisSource === 'PREDICTOR_ML').length;
  const geminiCoveredCount = legAnalyses.filter(a => a.analysisSource === 'GEMINI_AI').length;
  const groundedLegsCount = legAnalyses.filter(a => a.liveGrounding !== null).length;
  const unverifiedCount = legAnalyses.filter(a => a.analysisSource === 'UNVERIFIED').length;

  const toCorrelatedInput = (
    item: LegOptimizationAnalysis,
    overrideMarket?: SlipMarket | null,
    overrideProb?: number | null,
    overrideLeg?: AnalyzedBetLeg
  ): CorrelatedSlipLegInput => {
    const activeLeg = overrideLeg ?? item.leg;
    const hNorm = normalizeTeamName(activeLeg.home_team || '');
    const aNorm = normalizeTeamName(activeLeg.away_team || '');
    const fixtureKey =
      item.matchedMatch?.id ||
      (item.homeMatchedTeam && item.awayMatchedTeam
        ? `teams:${item.homeMatchedTeam.name}|${item.awayMatchedTeam.name}`
        : `ocr:${hNorm}|${aNorm}`);
    const syntheticMatch: Match | null =
      item.matchedMatch ||
      (item.expectedGoals
        ? ({
            id: fixtureKey,
            date: '',
            league: item.homeMatchedTeam?.league || '',
            homeTeam: activeLeg.home_team,
            awayTeam: activeLeg.away_team,
            homeGoalsPred: item.expectedGoals.home,
            awayGoalsPred: item.expectedGoals.away,
            scorePred1: '1-0',
            scorePred2: '1-1',
            homeGoalsPredRounded: Math.round(item.expectedGoals.home),
            awayGoalsPredRounded: Math.round(item.expectedGoals.away),
            outcomePred: 1,
            realHomeGoals: null,
            realAwayGoals: null,
            realScore: null,
            status: 'UPCOMING',
            odds: { home: 2.2, draw: 3.3, away: 3.2 },
            probabilities: {
              homeWin: 45,
              draw: 27,
              awayWin: 28,
              over25: 50,
              btts: 50,
            },
          } as Match)
        : null);

    // Clear targetProbs on synthetic non-matched team pairs so computeMatch15x15Matrix uses exact lambdas
    if (!item.matchedMatch && syntheticMatch) {
      syntheticMatch.probabilities = { homeWin: 0, draw: 0, awayWin: 0, over25: 0, btts: 0 };
    }

    return {
      fixtureKey,
      fixtureLabel: activeLeg.away_team
        ? `${activeLeg.home_team} vs ${activeLeg.away_team}`
        : activeLeg.home_team,
      market: overrideMarket !== undefined ? overrideMarket : item.mappedMarket,
      rawMarket: activeLeg.market,
      rawSelection: activeLeg.selection,
      homeTeam: activeLeg.home_team,
      awayTeam: activeLeg.away_team,
      odds: activeLeg.odds,
      modelProbPct: overrideProb !== undefined ? overrideProb : item.modelProb,
      match: syntheticMatch,
    };
  };

  const correlatedEval = evaluateCorrelatedSlip(legAnalyses.map(it => toCorrelatedInput(it)));
  const combinedWinProb = correlatedEval.combinedWinProbPct;

  // Propagate same-match contradiction or duplicate validation errors onto affected legs
  if (correlatedEval.hasContradiction || correlatedEval.hasDuplicate) {
    for (const issue of correlatedEval.issues) {
      if (issue.code === 'CONTRADICTORY_LEGS' || issue.code === 'DUPLICATE_LEG') {
        const idxToFlag = issue.legIndices[issue.legIndices.length - 1];
        const target = legAnalyses[idxToFlag];
        if (target) {
          target.isWeakLeg = true;
          target.contradictsTopModel = true;
          target.weakReason = issue.message;
          target.recommendedAction = {
            type: 'REMOVE',
            title:
              issue.code === 'DUPLICATE_LEG'
                ? 'Remove Duplicate Leg'
                : 'Remove Contradictory Leg',
            rationale: issue.message,
          };
        }
      }
    }
  }

  const legOdds = slip.legs
    .map(l => l.odds)
    .filter((o): o is number => typeof o === 'number' && o > 0);
  const combinedOdds =
    slip.total_odds !== null
      ? slip.total_odds
      : legOdds.length > 0
      ? Math.round(legOdds.reduce((acc, o) => acc * o, 1) * 100) / 100
      : null;

  const assessedAnalyses = legAnalyses.filter(a => a.modelProb !== null);
  const probs = assessedAnalyses.map(a => a.modelProb as number);
  const avgProb = probs.length > 0 ? probs.reduce((a, b) => a + b, 0) / probs.length : 55;
  const weakestLegs = legAnalyses
    .filter(a => a.isWeakLeg)
    .sort((a, b) => (a.modelProb ?? 45) - (b.modelProb ?? 45));

  const contradictionCount = legAnalyses.filter(a => a.contradictsTopModel).length;
  const lowConfCount = slip.legs.filter(l => l.confidence === 'low').length;

  let rawScore = avgProb;
  if (combinedWinProb !== null) {
    const legBoost = slip.legs.length >= 2 ? 1.65 : 1.15;
    rawScore = avgProb * 0.55 + Math.min(100, combinedWinProb * legBoost) * 0.45;
  }
  rawScore -= contradictionCount * 12;
  if (correlatedEval.hasContradiction) rawScore -= 35;
  if (correlatedEval.hasDuplicate) rawScore -= 15;
  rawScore -= Math.max(0, slip.legs.length - 3) * 4;
  rawScore -= lowConfCount * 3;

  const healthScore = Math.max(5, Math.min(98, Math.round(rawScore)));
  const healthTier = classifyHealth(healthScore, combinedWinProb, weakestLegs.length);

  // Determine Clear Pass vs Better Slip Needed
  const allLegsHighChance =
    assessedAnalyses.length > 0 &&
    unverifiedCount === 0 &&
    weakestLegs.length === 0 &&
    !correlatedEval.hasContradiction &&
    !correlatedEval.hasDuplicate &&
    assessedAnalyses.every(a => (a.modelProb ?? 0) >= 60);

  const combinedStrong =
    combinedWinProb !== null &&
    (slip.legs.length === 1 ? combinedWinProb >= 62 : combinedWinProb >= 40);

  const verdict: CombinedVerdict =
    allLegsHighChance && combinedStrong && healthTier === 'Safe'
      ? 'CLEAR_PASS'
      : 'NEEDS_IMPROVEMENT';

  // If NOT a clear pass and an accumulator has too many medium legs pulling combined prob low without individual swaps,
  // still ensure the weakest remaining leg gets an actionable recommendation
  if (
    verdict === 'NEEDS_IMPROVEMENT' &&
    legAnalyses.every(a => a.recommendedAction === null) &&
    legAnalyses.length > 1
  ) {
    const riskiest = [...legAnalyses].sort(
      (a, b) => (a.modelProb ?? 50) - (b.modelProb ?? 50)
    )[0];
    if (riskiest) {
      riskiest.isWeakLeg = true;
      riskiest.weakReason =
        riskiest.weakReason ||
        `Lowest win probability leg (${riskiest.modelProb ?? '—'}%) dragging down combined accumulator odds.`;
      riskiest.recommendedAction = {
        type: 'REMOVE',
        title: 'Trim Lowest-Probability Leg',
        rationale: `Removing this leg boosts combined accumulator win probability and reduces multi-leg failure risk.`,
      };
      if (!weakestLegs.includes(riskiest)) {
        weakestLegs.push(riskiest);
      }
    }
  }

  const engineLabel =
    mlCoveredCount > 0 && geminiCoveredCount > 0
      ? 'Predictor ML & Gemini AI'
      : mlCoveredCount > 0
      ? 'Predictor ML'
      : 'Gemini AI';

  const healthSummary = correlatedEval.hasContradiction
    ? `Contradictory same-match selections detected (${combinedWinProb ?? 0}% joint probability). Remove or swap conflicting legs.`
    : correlatedEval.hasDuplicate
    ? `Duplicate selections detected on the same fixture. Remove redundant legs before placing.`
    : verdict === 'CLEAR_PASS'
    ? `Clear Pass — ${engineLabel} agree this uploaded slip has a high probability of winning as-is.`
    : weakestLegs.length > 0
    ? `${weakestLegs.length} weak ${weakestLegs.length === 1 ? 'leg' : 'legs'} detected across ${engineLabel}. Review the recommended upgrades below for a stronger slip.`
    : `Combined multi-leg probability (${combinedWinProb ?? '—'}%) is tighter than ideal—review our recommended adjustment for a safer ticket.`;

  // Construct optimized slip when NEEDS_IMPROVEMENT; preserve exact uploaded slip when CLEAR_PASS
  const optimizedLegs: AnalyzedBetLeg[] = [];
  const optimizedProbs: number[] = [];
  const optimizedCorrelatedInputs: CorrelatedSlipLegInput[] = [];

  if (verdict === 'CLEAR_PASS') {
    for (const item of legAnalyses) {
      optimizedLegs.push(item.leg);
      if (item.modelProb !== null) optimizedProbs.push(item.modelProb);
      optimizedCorrelatedInputs.push(toCorrelatedInput(item));
    }
  } else {
    for (const item of legAnalyses) {
      if (item.recommendedAction?.type === 'REMOVE') {
        continue;
      }
      if (item.recommendedAction?.type === 'SWAP') {
        const act = item.recommendedAction;
        const swappedLeg: AnalyzedBetLeg = {
          ...item.leg,
          market: act.marketName,
          selection: act.selection,
          odds: act.odds,
          confidence: 'high',
        };
        optimizedLegs.push(swappedLeg);
        optimizedProbs.push(act.prob);
        optimizedCorrelatedInputs.push(
          toCorrelatedInput(item, act.targetMarket, act.prob, swappedLeg)
        );
      } else {
        optimizedLegs.push(item.leg);
        if (item.modelProb !== null) optimizedProbs.push(item.modelProb);
        optimizedCorrelatedInputs.push(toCorrelatedInput(item));
      }
    }

    if (optimizedLegs.length === 0 && legAnalyses.length > 0) {
      const bestItem = [...legAnalyses].sort(
        (a, b) => (b.modelProb ?? 0) - (a.modelProb ?? 0)
      )[0];
      optimizedLegs.push(bestItem.leg);
      if (bestItem.modelProb !== null) optimizedProbs.push(bestItem.modelProb);
      optimizedCorrelatedInputs.push(toCorrelatedInput(bestItem));
    }
  }

  const optimizedCorrelatedEval = evaluateCorrelatedSlip(optimizedCorrelatedInputs);
  const optimizedCombinedWinProb = optimizedCorrelatedEval.combinedWinProbPct;

  const optValidOdds = optimizedLegs
    .map(l => l.odds)
    .filter((o): o is number => typeof o === 'number' && o > 0);
  const optimizedOdds =
    optValidOdds.length > 0
      ? Math.round(optValidOdds.reduce((acc, o) => acc * o, 1) * 100) / 100
      : null;

  const optAvgProb =
    optimizedProbs.length > 0
      ? optimizedProbs.reduce((a, b) => a + b, 0) / optimizedProbs.length
      : avgProb;
  const optimizedHealthScore = Math.max(
    10,
    Math.min(
      98,
      Math.round(
        optAvgProb * 0.55 +
          Math.min(100, (optimizedCombinedWinProb ?? 50) * 1.15) * 0.45 -
          Math.max(0, optimizedLegs.length - 3) * 3
      )
    )
  );
  const optimizedHealthTier = classifyHealth(
    optimizedHealthScore,
    optimizedCombinedWinProb,
    0
  );

  const recommendedChangesCount =
    verdict === 'CLEAR_PASS'
      ? 0
      : legAnalyses.filter(a => a.recommendedAction !== null).length;

  const summaryHeader =
    verdict === 'CLEAR_PASS'
      ? `SOCCER PREDICTOR · CLEAR PASS SLIP (${optimizedLegs.length} ${optimizedLegs.length === 1 ? 'Leg' : 'Legs'})`
      : `SOCCER PREDICTOR · OPTIMIZED BETTER SLIP (${optimizedLegs.length} ${optimizedLegs.length === 1 ? 'Leg' : 'Legs'})`;

  const summaryLines: string[] = [
    summaryHeader,
    `Verdict: ${verdict === 'CLEAR_PASS' ? 'CLEAR PASS' : optimizedHealthTier} (${optimizedHealthScore}/100)${optimizedCombinedWinProb !== null ? ` · Win Prob: ${optimizedCombinedWinProb}%` : ''}${optimizedOdds !== null ? ` · Est. Odds: ${optimizedOdds.toFixed(2)}x` : ''}`,
    '---',
    ...optimizedLegs.map((l, idx) => {
      const fixture = l.away_team ? `${l.home_team} vs ${l.away_team}` : l.home_team;
      const oddsStr = l.odds !== null ? ` @${l.odds.toFixed(2)}` : '';
      return `${idx + 1}. ${fixture} — ${l.market}: ${l.selection}${oddsStr}`;
    }),
  ];

  return {
    verdict,
    healthTier,
    healthScore,
    healthSummary,
    mlCoveredCount,
    geminiCoveredCount,
    groundedLegsCount,
    unverifiedCount,
    combinedWinProb,
    naiveIndependentWinProb: correlatedEval.naiveIndependentProbPct,
    correlationDeltaPct: correlatedEval.correlationDeltaPct,
    combinedPushProb: correlatedEval.combinedPushProbPct,
    sameMatchCorrelatedCount: correlatedEval.sameMatchGroupsCount,
    hasContradiction: correlatedEval.hasContradiction,
    hasDuplicate: correlatedEval.hasDuplicate,
    validationIssues: correlatedEval.issues,
    independenceNote: correlatedEval.independenceNote,
    combinedOdds,
    analyzedLegsCount: slip.legs.length,
    matchedLegsCount: assessedAnalyses.length,
    legAnalyses,
    weakestLegs,
    recommendedChangesCount,
    optimizedLegs,
    optimizedCombinedWinProb,
    optimizedOdds,
    optimizedHealthTier,
    optimizedHealthScore,
    optimizedSummaryText: summaryLines.join('\n'),
  };
}

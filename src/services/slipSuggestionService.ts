import { ThinkingLevel, Type } from '@google/genai';
import type {
  Match,
  PreviousMeeting,
  SlipAdvisorResponse,
  SlipAdvisorRiskStyle,
  SlipAdvisorSuggestion,
  SlipLeg,
  SlipMarket,
} from '../types/predictor.ts';
import {
  buildLegFromMatch,
  computeMatchMarkets,
} from '../utils/predictionEngine.ts';
import { normalizeTeamCompareKey } from '../utils/h2hUtils.ts';
import { runWithGeminiFallback } from './geminiClient.ts';

interface SuggestRequestInput {
  goal?: string;
  preferredTeams?: string[];
  riskStyle?: SlipAdvisorRiskStyle;
  currentLegMatchIds?: string[];
  currentLegsSummary?: Array<{
    matchId: string;
    homeTeam: string;
    awayTeam: string;
    market: string;
    label: string;
    odds: number;
    modelProb: number;
  }>;
  desiredCount?: number;
}

const VALID_MARKETS_SET = new Set<string>([
  'HOME_WIN',
  'DRAW',
  'AWAY_WIN',
  'DC_1X',
  'DC_X2',
  'DC_12',
  'DNB_1',
  'DNB_2',
  'OVER_05',
  'UNDER_05',
  'OVER_15',
  'UNDER_15',
  'OVER_25',
  'UNDER_25',
  'OVER_35',
  'UNDER_35',
  'BTTS',
]);

const TOP_5_ADVISOR_LEAGUES = new Set([
  'Premier League',
  'La Liga',
  'Serie A',
  'Bundesliga',
  'Ligue 1',
]);
const VALID_ROLES = new Set<SlipAdvisorSuggestion['role']>([
  'Anchor Lock',
  'Smart Pair',
  'Value Boost',
  'Safer Alternative',
]);

function selectCandidatePool(
  allMatches: Match[],
  preferredTeams: string[],
  currentLegMatchIds: Set<string>,
  goalText: string
): Match[] {
  const upcoming = allMatches.filter(m => m.status === 'UPCOMING');
  const sourcePool = upcoming.length > 0 ? upcoming : allMatches.filter(m => !m.date || m.date >= '2026-01-01');

  const preferredKeys = preferredTeams
    .map(t => normalizeTeamCompareKey(t))
    .filter(Boolean);
  const goalLower = goalText.toLowerCase();

  const scored = sourcePool.map(m => {
    const mkts = computeMatchMarkets(m);
    const hKey = normalizeTeamCompareKey(m.homeTeam);
    const aKey = normalizeTeamCompareKey(m.awayTeam);
    const matchesPreferred =
      preferredKeys.some(pk => hKey.includes(pk) || aKey.includes(pk) || pk.includes(hKey) || pk.includes(aKey)) ||
      goalLower.includes(m.homeTeam.toLowerCase()) ||
      goalLower.includes(m.awayTeam.toLowerCase()) ||
      (hKey.length >= 4 && goalLower.includes(hKey)) ||
      (aKey.length >= 4 && goalLower.includes(aKey));

    const maxSafety = Math.max(
      mkts.over15,
      mkts.dc1X,
      mkts.dcX2,
      mkts.btts >= 58 ? mkts.btts + 12 : mkts.btts,
      mkts.homeWin,
      mkts.awayWin
    );

    const priority =
      (matchesPreferred ? 1000 : 0) +
      (currentLegMatchIds.has(m.id) ? 150 : 0) +
      (TOP_5_ADVISOR_LEAGUES.has(m.league) ? 8 : 0) +
      maxSafety;

    return { match: m, priority };
  });

  scored.sort((a, b) => b.priority - a.priority);
  return scored.slice(0, 28).map(item => item.match);
}

export async function generateSlipSuggestionsWithGemini(
  input: SuggestRequestInput,
  allMatches: Match[],
  h2hByMatchId: Record<string, PreviousMeeting[]>
): Promise<SlipAdvisorResponse> {
  const goal = (input.goal || '').trim().slice(0, 400) ||
    'Suggest a smart single bet slip with reliable teams and high-probability legs.';
  const preferredTeams = Array.isArray(input.preferredTeams)
    ? input.preferredTeams.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 8)
    : [];
  const riskStyle: SlipAdvisorRiskStyle =
    input.riskStyle === 'BALANCED' || input.riskStyle === 'VALUE' ? input.riskStyle : 'SAFE';
  const desiredCount = Math.max(2, Math.min(8, Number(input.desiredCount) || 4));
  const currentMatchIds = new Set<string>(
    Array.isArray(input.currentLegMatchIds)
      ? input.currentLegMatchIds.filter((id): id is string => typeof id === 'string')
      : []
  );

  const candidates = selectCandidatePool(allMatches, preferredTeams, currentMatchIds, goal);
  if (candidates.length === 0) {
    throw Object.assign(new Error('No fixtures are currently loaded to build suggestions from.'), {
      statusCode: 400,
    });
  }

  const candidateById = new Map<string, Match>(candidates.map(m => [m.id, m]));

  const serializedCandidates = candidates.map(m => {
    const mkts = computeMatchMarkets(m);
    const dnb1Leg = buildLegFromMatch(m, 'DNB_1');
    const dnb2Leg = buildLegFromMatch(m, 'DNB_2');
    const lastH2H = h2hByMatchId[m.id]?.[0] || m.previousMeetings?.[0] || null;
    return {
      matchId: m.id,
      date: m.date,
      league: m.league,
      isTop5League: TOP_5_ADVISOR_LEAGUES.has(m.league),
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      status: m.status,
      xG: { home: m.homeGoalsPred, away: m.awayGoalsPred },
      topPredScore: m.scorePred1,
      lastH2H: lastH2H
        ? `${lastH2H.homeTeam} ${lastH2H.score} ${lastH2H.awayTeam} (${lastH2H.date})`
        : null,
      markets: {
        HOME_WIN: { prob: mkts.homeWin, odds: m.odds.home },
        DRAW: { prob: mkts.draw, odds: m.odds.draw },
        AWAY_WIN: { prob: mkts.awayWin, odds: m.odds.away },
        DC_1X: { prob: mkts.dc1X, odds: mkts.odds.DC_1X },
        DC_X2: { prob: mkts.dcX2, odds: mkts.odds.DC_X2 },
        DC_12: { prob: mkts.dc12, odds: mkts.odds.DC_12 },
        DNB_1: { prob: dnb1Leg.modelProb, odds: dnb1Leg.odds },
        DNB_2: { prob: dnb2Leg.modelProb, odds: dnb2Leg.odds },
        OVER_05: { prob: mkts.over05, odds: mkts.odds.OVER_05 },
        OVER_15: { prob: mkts.over15, odds: mkts.odds.OVER_15 },
        OVER_25: { prob: mkts.over25, odds: mkts.odds.OVER_25 },
        UNDER_25: { prob: mkts.under25, odds: mkts.odds.UNDER_25 },
        UNDER_35: { prob: mkts.under35, odds: mkts.odds.UNDER_35 },
        BTTS: { prob: mkts.btts, odds: mkts.odds.BTTS },
      },
    };
  });

  const currentSlipText =
    Array.isArray(input.currentLegsSummary) && input.currentLegsSummary.length > 0
      ? JSON.stringify(input.currentLegsSummary.slice(0, 12))
      : 'None (user is starting a fresh slip)';

  const riskInstruction =
    riskStyle === 'SAFE'
      ? 'Prioritize verified high-floor anchors: Over 1.5 Goals (>=78% prob), Elite Double Chance 1X/X2 (>=86% prob as parlay anchors), and Top-5 League Draw No Bet (DNB_1/DNB_2). Avoid Under 2.5/3.5 lines and sub-1.30 1X2 traps.'
      : riskStyle === 'BALANCED'
      ? 'Pair high-floor anchors (Over 1.5 >=78%, Double Chance 1X/X2 >=86%) with strong BTTS (GG >=58%) or Top-5 League 1X2 value favorites (62%+ prob in 1.32–1.75 odds) / DNB edges.'
      : 'Focus on +EV edges in Top-5 League 1X2 favorites (1.32–1.75 odds, >=62%), strong BTTS (GG >=55%), and Draw No Bet (DNB_1/DNB_2). Avoid blind Under 2.5/3.5 picks.';

  const prompt = `You are an expert quantitative football analyst and betting slip advisor helping a user build a high-probability single bet slip.

User Request / Goal: ${JSON.stringify(goal)}
Preferred Teams Mentioned: ${JSON.stringify(preferredTeams)}
Risk Style: ${riskStyle} (${riskInstruction})
Target Number of Suggested Legs: ${desiredCount}
Legs Currently in User's Slip: ${currentSlipText}

Available Real Fixtures & Model Data:
${JSON.stringify(serializedCandidates)}

Instructions:
1. Provide a comprehensive, detailed tactical analysis explaining why these teams and specific markets fit together harmoniously on one slip (covering xG trends, defensive solidity, head-to-head score history, and correlation/risk mitigation).
2. Prefer verified profitable markets: Top-5 League 1X2 favorites (62%+ prob in 1.32–1.75 odds), BTTS (GG >= 58%), Over 1.5 Goals (>= 78%), Draw No Bet (DNB_1 / DNB_2), and Double Chance (DC_1X / DC_X2 >= 86%) as slip anchors. Avoid Under 2.5 / Under 3.5 unless explicitly requested.
3. Recommend ${desiredCount} specific legs strictly chosen from the "matchId" entries above.
   - Use ONLY these exact market codes: HOME_WIN, DRAW, AWAY_WIN, DC_1X, DC_X2, DC_12, DNB_1, DNB_2, OVER_05, UNDER_05, OVER_15, UNDER_15, OVER_25, UNDER_25, OVER_35, UNDER_35, BTTS.
   - Do not repeat the same matchId twice.
   - Provide deep, data-rich reasoning in "why" citing exact model probabilities %, expected goals (xG), odds, and H2H score records.
4. Provide 3-4 professional advisor bullet points in "advisorNotes".`;

  const parsed = await runWithGeminiFallback(
    async (ai, model) => {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          ...(model.startsWith('gemini-4')
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: {
                type: Type.STRING,
                description: 'One clear sentence summarizing the suggested slip plan.',
              },
              teamTypesTip: {
                type: Type.STRING,
                description:
                  'Concise guidance on what types of teams and legs work best together on a single bet slip for this goal.',
              },
              advisorNotes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2 to 4 actionable bullet points of slip-building advice.',
              },
              suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    matchId: { type: Type.STRING },
                    market: { type: Type.STRING },
                    role: {
                      type: Type.STRING,
                      description: 'One of: Anchor Lock, Smart Pair, Value Boost, Safer Alternative',
                    },
                    why: {
                      type: Type.STRING,
                      description: '1-2 sentences citing real model probability, xG, or last H2H score.',
                    },
                    caution: {
                      type: Type.STRING,
                      description: 'Short watch-out note or empty string if none.',
                    },
                  },
                  required: ['matchId', 'market', 'role', 'why'],
                },
              },
            },
            required: ['headline', 'teamTypesTip', 'advisorNotes', 'suggestions'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      return JSON.parse(rawText) as {
        headline?: unknown;
        teamTypesTip?: unknown;
        advisorNotes?: unknown;
        suggestions?: unknown;
      };
    },
    { maxAttemptsPerModel: 2 }
  );

  const rawSuggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions : [];
  const usedMatchIds = new Set<string>();
  const validatedSuggestions: SlipAdvisorSuggestion[] = [];

  for (const item of rawSuggestions) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const matchId = typeof obj.matchId === 'string' ? obj.matchId.trim() : '';
    const marketRaw = typeof obj.market === 'string' ? obj.market.trim().toUpperCase() : '';
    const realMatch = candidateById.get(matchId);
    if (!realMatch || usedMatchIds.has(matchId) || !VALID_MARKETS_SET.has(marketRaw)) {
      continue;
    }

    const validMarket = marketRaw as SlipMarket;
    const leg: SlipLeg = buildLegFromMatch(realMatch, validMarket);
    const roleRaw = typeof obj.role === 'string' ? obj.role.trim() : '';
    const role: SlipAdvisorSuggestion['role'] = VALID_ROLES.has(
      roleRaw as SlipAdvisorSuggestion['role']
    )
      ? (roleRaw as SlipAdvisorSuggestion['role'])
      : 'Smart Pair';

    const why =
      typeof obj.why === 'string' && obj.why.trim().length > 0
        ? obj.why.trim()
        : `${leg.label} carries a ${leg.modelProb}% model probability at @${leg.odds.toFixed(2)}.`;
    const caution =
      typeof obj.caution === 'string' && obj.caution.trim().length > 0
        ? obj.caution.trim()
        : undefined;

    usedMatchIds.add(matchId);
    validatedSuggestions.push({
      matchId,
      market: validMarket,
      role,
      why,
      caution,
      leg,
      lastMeeting: h2hByMatchId[matchId]?.[0] || realMatch.previousMeetings?.[0] || null,
    });
  }

  return {
    headline:
      typeof parsed.headline === 'string' && parsed.headline.trim()
        ? parsed.headline.trim()
        : `Suggested ${riskStyle.toLowerCase()} slip combinations`,
    teamTypesTip:
      typeof parsed.teamTypesTip === 'string' && parsed.teamTypesTip.trim()
        ? parsed.teamTypesTip.trim()
        : 'Combine Over 1.5 Goals (78%+), Double Chance (1X/X2), and Draw No Bet anchors with Top-5 league value favorites or strong BTTS matchups.',
    advisorNotes: Array.isArray(parsed.advisorNotes)
      ? parsed.advisorNotes
          .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
          .slice(0, 4)
      : [],
    suggestions: validatedSuggestions,
  };
}

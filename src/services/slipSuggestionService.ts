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
      mkts.over05,
      mkts.over15,
      mkts.under35,
      mkts.dc1X,
      mkts.dcX2,
      mkts.homeWin,
      mkts.awayWin
    );

    const priority =
      (matchesPreferred ? 1000 : 0) +
      (currentLegMatchIds.has(m.id) ? 150 : 0) +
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
    const lastH2H = h2hByMatchId[m.id]?.[0] || m.previousMeetings?.[0] || null;
    return {
      matchId: m.id,
      date: m.date,
      league: m.league,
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
        OVER_05: { prob: mkts.over05, odds: mkts.odds.OVER_05 },
        OVER_15: { prob: mkts.over15, odds: mkts.odds.OVER_15 },
        UNDER_35: { prob: mkts.under35, odds: mkts.odds.UNDER_35 },
        OVER_25: { prob: mkts.over25, odds: mkts.odds.OVER_25 },
        UNDER_25: { prob: mkts.under25, odds: mkts.odds.UNDER_25 },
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
      ? 'Prioritize high-floor safety legs (Over 1.5, Under 3.5, Double Chance 1X/X2, strong Home Favorites >=72%).'
      : riskStyle === 'BALANCED'
      ? 'Balance high-probability anchors (DC 1X, Over 1.5) with 1-2 medium-odds edges (Home Win, Over 2.5, BTTS).'
      : 'Focus on strong Expected Value (+EV) picks where model probability outpaces the implied odds.';

  const prompt = `You are a sharp football betting slip advisor helping a user decide WHICH teams and WHICH specific leg markets to combine on a single bet slip.

User Request / Goal: ${JSON.stringify(goal)}
Preferred Teams Mentioned: ${JSON.stringify(preferredTeams)}
Risk Style: ${riskStyle} (${riskInstruction})
Target Number of Suggested Legs: ${desiredCount}
Legs Currently in User's Slip: ${currentSlipText}

Available Real Fixtures & Model Data:
${JSON.stringify(serializedCandidates)}

Instructions:
1. Advise the user practically on what type of teams and what type of markets/legs fit well together on ONE slip (for example: combining strong home favorites on 1X or Over 1.5 rather than risky away straight wins, avoiding heavy-fatigue derbies or low-margin draws, and noting any risks in their current slip if legs exist).
2. Recommend ${desiredCount} specific legs strictly chosen from the "matchId" entries above.
   - If the user named specific teams (and they appear in the fixtures list), prioritize giving the smartest leg market for those fixtures AND complementary safe legs from other strong fixtures to complete a cohesive slip.
   - Use ONLY these exact market codes: HOME_WIN, DRAW, AWAY_WIN, DC_1X, DC_X2, DC_12, OVER_05, UNDER_05, OVER_15, UNDER_15, OVER_25, UNDER_25, OVER_35, UNDER_35, BTTS.
   - Do not repeat the same matchId twice.
   - Reference real numbers (probabilities %, xG, odds, or last H2H score when present) in "why".
3. Do NOT mention bankroll staking amounts or betting sites — focus purely on match selection, market type selection, and slip construction advice.`;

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
        : 'Combine high-certainty home favorites on Double Chance (1X) or Over 1.5 Goals with steady defensive matchups rather than stacking volatile away wins.',
    advisorNotes: Array.isArray(parsed.advisorNotes)
      ? parsed.advisorNotes
          .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
          .slice(0, 4)
      : [],
    suggestions: validatedSuggestions,
  };
}

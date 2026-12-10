import type { GenerateContentResponse } from '@google/genai';
import type {
  AnalystContextOverride,
  GeminiAnalystBrief,
  ThreePillarMatchAnalysis,
} from '../types/predictor.ts';
import { runWithGeminiFallback, getGeminiErrorStatus } from './geminiClient.ts';
import { extractGroundingSources } from './betSlipAnalyzerService.ts';

export interface AnalystBriefInput {
  match: {
    id?: string;
    homeTeam: string;
    awayTeam: string;
    league: string;
    date: string;
    odds?: { home?: number; draw?: number; away?: number };
  };
  analysis: ThreePillarMatchAnalysis;
  override?: AnalystContextOverride | null;
}

const BRIEF_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CACHED_BRIEFS = 150;
const briefCache = new Map<string, { brief: GeminiAnalystBrief; expiresAt: number }>();
const inFlightBriefs = new Map<string, Promise<GeminiAnalystBrief>>();

function buildBriefCacheKey(input: AnalystBriefInput): string {
  const { match, analysis, override } = input;
  const ov = override
    ? `${override.stakes}|${override.homeRestDays ?? ''}|${override.awayRestDays ?? ''}|${Number(Boolean(override.homeMissingStriker))}${Number(Boolean(override.homeMissingMidfield))}${Number(Boolean(override.homeMissingDefense))}${Number(Boolean(override.homeMissingGk))}${Number(Boolean(override.awayMissingStriker))}${Number(Boolean(override.awayMissingMidfield))}${Number(Boolean(override.awayMissingDefense))}${Number(Boolean(override.awayMissingGk))}|${override.awayTravelFatigue ?? 0}|${override.openingOddsHome ?? ''}|${(override.analystNote || '').trim()}`
    : 'default';
  return `${match.id || `${match.homeTeam}_vs_${match.awayTeam}_${match.date}`}|${analysis.pillarC.homeWinProb}-${analysis.pillarC.drawProb}-${analysis.pillarC.awayWinProb}|${ov}`;
}

async function executeAnalystBriefGeneration(
  input: AnalystBriefInput
): Promise<GeminiAnalystBrief> {
  const { match, analysis, override } = input;
  const todayStr = new Date().toISOString().slice(0, 10);
  const quantSnapshot = `Today's date: ${todayStr}
You are a senior quantitative football analyst writing an institutional-grade pre-match dossier.
Synthesize ALL THREE analytical pillars below.

FIXTURE:
- Match: ${match.homeTeam} (Home) vs ${match.awayTeam} (Away)
- League & Date: ${match.league} on ${match.date}
- Closing/Live 1X2 Odds: Home ${match.odds?.home ?? 'N/A'} | Draw ${match.odds?.draw ?? 'N/A'} | Away ${match.odds?.away ?? 'N/A'}

PILLAR A (Underlying Quality & Regression):
- Dynamic Elo: ${match.homeTeam} ${analysis.pillarA.homeElo} vs ${match.awayTeam} ${analysis.pillarA.awayElo}
- Home Split (Att/Def): ${analysis.pillarA.homeAttack} / ${analysis.pillarA.homeDefense}
- Away Split (Att/Def): ${analysis.pillarA.awayAttack} / ${analysis.pillarA.awayDefense}
- Rolling 5-Game xG/xGA: Home ${analysis.pillarA.homeRollingXG5} xG / ${analysis.pillarA.homeRollingXGA5} xGA (Goals - xG delta: ${analysis.pillarA.homeGoalsDelta5}) | Away ${analysis.pillarA.awayRollingXG5} xG / ${analysis.pillarA.awayRollingXGA5} xGA (Goals - xG delta: ${analysis.pillarA.awayGoalsDelta5})
- Rolling 10-Game xG: Home ${analysis.pillarA.homeRollingXG10} vs Away ${analysis.pillarA.awayRollingXG10}

PILLAR B (Pre-Match Context & Market Value Edge):
- Rest Days: Home ${analysis.pillarB.homeRestDays}d vs Away ${analysis.pillarB.awayRestDays}d
- Stakes: ${analysis.pillarB.stakes}
- Value Edge vs Implied Odds: Home ${analysis.pillarB.valueEdgeHome}% | Draw ${analysis.pillarB.valueEdgeDraw}% | Away ${analysis.pillarB.valueEdgeAway}%
- Best Value Side: ${analysis.pillarB.bestValueMarket} (${analysis.pillarB.bestValueEdgePct}%)
- Line Movement (Home): ${analysis.pillarB.lineMovementHomePct !== null ? `${analysis.pillarB.lineMovementHomePct}%` : 'No opening line'}
- Active Context Flags: ${analysis.pillarB.keyFactors.join('; ') || 'Standard baseline'}
- Analyst Note: ${override?.analystNote || 'None'}

PILLAR C (Dixon-Coles Bivariate Poisson Output, rho=${analysis.rho}):
- Expected Goals: ${analysis.pillarC.expectedHomeGoals} – ${analysis.pillarC.expectedAwayGoals}
- 1X2 Probabilities: Home ${analysis.pillarC.homeWinProb}% | Draw ${analysis.pillarC.drawProb}% | Away ${analysis.pillarC.awayWinProb}%
- Double Chance: 1X ${analysis.pillarC.dc1X}% | X2 ${analysis.pillarC.dcX2}% | 12 ${analysis.pillarC.dc12}%
- Totals / BTTS: Over 1.5 ${analysis.pillarC.over15}% | Over 2.5 ${analysis.pillarC.over25}% | BTTS ${analysis.pillarC.bttsYes}%
- Top Dixon-Coles Scorelines: ${analysis.pillarC.topScores.map(s => `${s.score} (${s.prob}%)`).join(', ')}`;

  const jsonContract = `INSTRUCTIONS:
- Return ONLY raw valid JSON (no markdown fences, no extra prose) matching this exact structure:
{
  "headline": "punchy headline under 14 words",
  "verdict": "STRONG_VALUE | PLAYABLE_EDGE | FAIR_LINE | PASS_RISK",
  "confidenceLabel": "High Conviction | Solid Edge | Balanced | High Variance",
  "keyDrivers": ["driver 1 citing numbers", "driver 2", "driver 3"],
  "riskWarnings": ["concrete risk 1", "concrete risk 2"],
  "recommendedMarket": "Double Chance 1X",
  "groundingSummary": "1-2 sentences of verified live team news/injuries/weather/H2H, or 'No live info found'"
}`;

  const groundedPrompt = `${quantSnapshot}
AND verify live team/player news, weather/match conditions, and recent H2H using Google Search.
NEVER invent lineups, injuries, suspensions, or weather. If Google Search finds no verified live news, set "groundingSummary" to "No live info found".

${jsonContract}`;

  let response: GenerateContentResponse;
  try {
    response = await runWithGeminiFallback(
      (ai, model) =>
        ai.models.generateContent({
          model,
          contents: groundedPrompt,
          config: {
            systemInstruction:
              'You are a senior quantitative football analyst. Combine the 3-pillar quantitative data with verified Google Search live news. Never invent injuries, lineups, or weather. Output ONLY valid JSON.',
            tools: [{ googleSearch: {} }],
          },
        }),
      { maxAttemptsPerModel: 2 }
    );
  } catch (err: unknown) {
    const status = getGeminiErrorStatus(err);
    // Search Grounding has tighter quota than pure text synthesis; retry once without search tool using real Gemini
    if (status === 429 || status === 503) {
      const quantOnlyPrompt = `${quantSnapshot}
Live web search is currently unavailable for this request. Base your brief strictly on the 3-pillar quantitative figures above, NEVER invent injuries, lineups, or weather, and set "groundingSummary" strictly to "No live info found".

${jsonContract}`;
      response = await runWithGeminiFallback(
        (ai, model) =>
          ai.models.generateContent({
            model,
            contents: quantOnlyPrompt,
            config: {
              systemInstruction:
                'You are a senior quantitative football analyst. Synthesize the 3-pillar quantitative data accurately. Never invent injuries, lineups, or weather. Output ONLY valid JSON.',
              responseMimeType: 'application/json',
            },
          }),
        { maxAttemptsPerModel: 2 }
      );
    } else {
      throw err;
    }
  }

  const jsonText = (response.text ?? '{}').trim();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(jsonText) as Record<string, unknown>;
  } catch {
    const cleaned = jsonText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const firstObj = cleaned.indexOf('{');
    const lastObj = cleaned.lastIndexOf('}');
    const candidate = firstObj !== -1 && lastObj > firstObj ? cleaned.slice(firstObj, lastObj + 1) : cleaned;
    try {
      parsed = JSON.parse(candidate) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }

  const sources = extractGroundingSources(response);
  const rawVerdict = typeof parsed.verdict === 'string' ? parsed.verdict.toUpperCase() : '';
  const verdict: GeminiAnalystBrief['verdict'] =
    rawVerdict === 'STRONG_VALUE' ||
    rawVerdict === 'PLAYABLE_EDGE' ||
    rawVerdict === 'FAIR_LINE' ||
    rawVerdict === 'PASS_RISK'
      ? rawVerdict
      : analysis.pillarB.bestValueEdgePct >= 4
      ? 'PLAYABLE_EDGE'
      : 'FAIR_LINE';

  return {
    headline:
      typeof parsed.headline === 'string' && parsed.headline.trim()
        ? parsed.headline.trim()
        : `${match.homeTeam} vs ${match.awayTeam}: 3-Pillar Dixon-Coles Breakdown`,
    verdict,
    confidenceLabel:
      typeof parsed.confidenceLabel === 'string' && parsed.confidenceLabel.trim()
        ? parsed.confidenceLabel.trim()
        : analysis.confidenceTier.replace('_', ' '),
    keyDrivers: Array.isArray(parsed.keyDrivers)
      ? parsed.keyDrivers.filter((d): d is string => typeof d === 'string').slice(0, 4)
      : analysis.pillarB.keyFactors.slice(0, 3),
    riskWarnings: Array.isArray(parsed.riskWarnings)
      ? parsed.riskWarnings.filter((w): w is string => typeof w === 'string').slice(0, 3)
      : ['Monitor confirmed starting lineups 60 minutes before kickoff.'],
    recommendedMarket:
      typeof parsed.recommendedMarket === 'string' && parsed.recommendedMarket.trim()
        ? parsed.recommendedMarket.trim()
        : analysis.pillarB.bestValueMarket,
    generatedAt: new Date().toISOString(),
    groundingSummary:
      typeof parsed.groundingSummary === 'string' && parsed.groundingSummary.trim()
        ? parsed.groundingSummary.trim()
        : 'No live info found',
    sources,
  };
}

export async function generateAnalystBrief(
  input: AnalystBriefInput
): Promise<GeminiAnalystBrief> {
  const key = buildBriefCacheKey(input);
  const cached = briefCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.brief;
  }
  if (cached) {
    briefCache.delete(key);
  }

  const inFlight = inFlightBriefs.get(key);
  if (inFlight) {
    return inFlight;
  }

  const run = executeAnalystBriefGeneration(input)
    .then(brief => {
      if (briefCache.size >= MAX_CACHED_BRIEFS) {
        const oldestKey = briefCache.keys().next().value;
        if (oldestKey) briefCache.delete(oldestKey);
      }
      briefCache.set(key, { brief, expiresAt: Date.now() + BRIEF_CACHE_TTL_MS });
      return brief;
    })
    .finally(() => {
      inFlightBriefs.delete(key);
    });

  inFlightBriefs.set(key, run);
  return run;
}


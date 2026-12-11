import { ThinkingLevel, type GenerateContentResponse } from '@google/genai';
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

const BRIEF_CACHE_TTL_MS = 60 * 60 * 1000; // 60 minutes to protect quota
const MAX_CACHED_BRIEFS = 200;
const briefCache = new Map<string, { brief: GeminiAnalystBrief; expiresAt: number }>();
const inFlightBriefs = new Map<string, Promise<GeminiAnalystBrief>>();

function formatMarketPlainEnglish(rawMarket: string, homeTeam: string, awayTeam: string): string {
  const map: Record<string, string> = {
    HOME_WIN: `${homeTeam} to Win`,
    DRAW: 'Draw',
    AWAY_WIN: `${awayTeam} to Win`,
    DC_1X: `${homeTeam} Win or Draw (1X)`,
    DC_X2: `${awayTeam} Win or Draw (X2)`,
    DC_12: 'Either Team to Win (12)',
    OVER_15: 'Over 1.5 Goals',
    OVER_25: 'Over 2.5 Goals',
    BTTS_YES: 'Both Teams to Score',
  };
  return map[rawMarket] || rawMarket.replace(/_/g, ' ');
}

function buildBriefCacheKey(input: AnalystBriefInput): string {
  const { match, analysis, override } = input;
  const ov = override
    ? `${override.stakes}|${override.homeRestDays ?? ''}|${override.awayRestDays ?? ''}|${Number(Boolean(override.homeMissingStriker))}${Number(Boolean(override.homeMissingMidfield))}${Number(Boolean(override.homeMissingDefense))}${Number(Boolean(override.homeMissingGk))}${Number(Boolean(override.awayMissingStriker))}${Number(Boolean(override.awayMissingMidfield))}${Number(Boolean(override.awayMissingDefense))}${Number(Boolean(override.awayMissingGk))}|${override.awayTravelFatigue ?? 0}|${override.openingOddsHome ?? ''}|${(override.analystNote || '').trim()}`
    : 'default';
  return `v2|${match.id || `${match.homeTeam}_vs_${match.awayTeam}_${match.date}`}|${analysis.pillarC.homeWinProb}-${analysis.pillarC.drawProb}-${analysis.pillarC.awayWinProb}|${ov}`;
}

async function executeAnalystBriefGeneration(
  input: AnalystBriefInput
): Promise<GeminiAnalystBrief> {
  const { match, analysis, override } = input;
  const todayStr = new Date().toISOString().slice(0, 10);

  const favSide =
    analysis.pillarC.homeWinProb >= analysis.pillarC.awayWinProb &&
    analysis.pillarC.homeWinProb >= analysis.pillarC.drawProb
      ? `${match.homeTeam} (${analysis.pillarC.homeWinProb}% win chance)`
      : analysis.pillarC.awayWinProb >= analysis.pillarC.homeWinProb &&
        analysis.pillarC.awayWinProb >= analysis.pillarC.drawProb
      ? `${match.awayTeam} (${analysis.pillarC.awayWinProb}% win chance)`
      : `Very close / likely draw (${analysis.pillarC.drawProb}% draw chance)`;

  const topScore = analysis.pillarC.topScores[0]?.score || '1-1';
  const bestMarketPlain = formatMarketPlainEnglish(
    analysis.pillarB.bestValueMarket,
    match.homeTeam,
    match.awayTeam
  );

  // Compact plain-language match summary to keep token usage and quota burn minimal
  const matchContext = `Date: ${todayStr}
Match: ${match.homeTeam} (Home) vs ${match.awayTeam} (Away) | ${match.league} on ${match.date}
Odds: Home ${match.odds?.home ?? 'N/A'}, Draw ${match.odds?.draw ?? 'N/A'}, Away ${match.odds?.away ?? 'N/A'}
Model Lean: ${favSide} | Most likely score: ${topScore} | Over 2.5 goals chance: ${analysis.pillarC.over25}% | Both score chance: ${analysis.pillarC.bttsYes}%
Rest Days: ${match.homeTeam} ${analysis.pillarB.homeRestDays}d vs ${match.awayTeam} ${analysis.pillarB.awayRestDays}d
Best Value Angle: ${bestMarketPlain}
Key Notes: ${analysis.pillarB.keyFactors.slice(0, 3).join('; ') || 'Normal form'}${override?.analystNote ? ` | User note: ${override.analystNote}` : ''}`;

  const jsonContract = `Return ONLY raw valid JSON (no markdown fences, no extra text):
{
  "headline": "simple plain-English summary under 10 words",
  "verdict": "STRONG_VALUE | PLAYABLE_EDGE | FAIR_LINE | PASS_RISK",
  "confidenceLabel": "Strong Pick | Good Pick | Even Match | Risky Game",
  "keyDrivers": ["2 or 3 very short plain-English points, under 14 words each"],
  "riskWarnings": ["1 or 2 short simple cautions, under 14 words each"],
  "recommendedMarket": "${bestMarketPlain}",
  "groundingSummary": "1 short plain sentence on any verified team news/injuries, or 'No recent team news found.'"
}`;

  const groundedPrompt = `${matchContext}
Check Google Search for brief recent team news or key injuries. Never invent injuries or lineups.
${jsonContract}`;

  const baseSystemRule =
    'You explain football matches in simple, friendly everyday English for casual fans. ' +
    'NEVER use stats jargon (no xG, Elo, Dixon-Coles, rho, regression, variance, implied odds, or delta). ' +
    'Use mostly plain words and at most 1 simple number (like a win % or rest days) per point only when helpful. ' +
    'Keep every field very brief (2-3 short bullets max, under 14 words each) to save tokens. Output ONLY valid JSON.';

  let response: GenerateContentResponse;
  try {
    response = await runWithGeminiFallback(
      (ai, model) =>
        ai.models.generateContent({
          model,
          contents: groundedPrompt,
          config: {
            systemInstruction: baseSystemRule,
            tools: [{ googleSearch: {} }],
            ...(model.startsWith('gemini-4')
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        }),
      { maxAttemptsPerModel: 1 }
    );
  } catch (err: unknown) {
    const status = getGeminiErrorStatus(err);
    // Search Grounding has tighter quota than plain text; fall back once without search
    if (status === 429 || status === 503) {
      const noSearchPrompt = `${matchContext}
Web search is unavailable right now. Use only the info above, never invent injuries, and set "groundingSummary" to "No recent team news found."
${jsonContract}`;
      response = await runWithGeminiFallback(
        (ai, model) =>
          ai.models.generateContent({
            model,
            contents: noSearchPrompt,
            config: {
              systemInstruction: baseSystemRule,
              responseMimeType: 'application/json',
              ...(model.startsWith('gemini-4')
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
            },
          }),
        { maxAttemptsPerModel: 1 }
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
        : `${match.homeTeam} vs ${match.awayTeam}: Quick Match Outlook`,
    verdict,
    confidenceLabel:
      typeof parsed.confidenceLabel === 'string' && parsed.confidenceLabel.trim()
        ? parsed.confidenceLabel.trim()
        : analysis.confidenceTier === 'HIGH_CONVICTION'
        ? 'Strong Pick'
        : 'Good Pick',
    keyDrivers: Array.isArray(parsed.keyDrivers)
      ? parsed.keyDrivers.filter((d): d is string => typeof d === 'string').slice(0, 3)
      : analysis.pillarB.keyFactors.slice(0, 3),
    riskWarnings: Array.isArray(parsed.riskWarnings)
      ? parsed.riskWarnings.filter((w): w is string => typeof w === 'string').slice(0, 2)
      : ['Check confirmed starting lineups an hour before kickoff.'],
    recommendedMarket:
      typeof parsed.recommendedMarket === 'string' && parsed.recommendedMarket.trim()
        ? parsed.recommendedMarket.trim()
        : bestMarketPlain,
    generatedAt: new Date().toISOString(),
    groundingSummary:
      typeof parsed.groundingSummary === 'string' && parsed.groundingSummary.trim()
        ? parsed.groundingSummary.trim()
        : 'No recent team news found.',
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


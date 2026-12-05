import { GoogleGenAI, Type, type GenerateContentResponse } from '@google/genai';
import type {
  AnalystContextOverride,
  GeminiAnalystBrief,
  ThreePillarMatchAnalysis,
} from '../types/predictor.ts';

let analystRoundRobinIndex = 0;

function getGeminiClient(): GoogleGenAI {
  const key1 = process.env.GEMINI_API_KEY?.trim();
  const key2 = process.env.GEMINI_API_KEY_2?.trim();

  const availableKeys = [key1, key2].filter(Boolean) as string[];
  if (availableKeys.length === 0) {
    const err = new Error(
      'GEMINI_API_KEY or GEMINI_API_KEY_2 is not configured on the server. Add them in Settings > Secrets.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  const apiKey = availableKeys[analystRoundRobinIndex % availableKeys.length];
  analystRoundRobinIndex++;

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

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

export async function generateAnalystBrief(
  input: AnalystBriefInput
): Promise<GeminiAnalystBrief> {
  const ai = getGeminiClient();

  const { match, analysis, override } = input;
  const prompt = `You are a senior quantitative football analyst writing an institutional-grade pre-match dossier.
Synthesize ALL THREE analytical pillars below into a sharp, concise analyst brief.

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
- Top Dixon-Coles Scorelines: ${analysis.pillarC.topScores.map(s => `${s.score} (${s.prob}%)`).join(', ')}

INSTRUCTIONS:
- Return ONLY valid JSON matching the schema.
- "verdict":
  - "STRONG_VALUE" if bestValueEdgePct >= 5 and probability & context align strongly.
  - "PLAYABLE_EDGE" if bestValueEdgePct >= 2.5 or a safer derivative market (Double Chance / O1.5 / U3.5) offers strong edge.
  - "FAIR_LINE" if probabilities closely match bookmaker odds with minimal mispricing.
  - "PASS_RISK" if high variance, key injuries, or negative value edge dominate.
- Keep "headline" punchy (under 14 words).
- Provide 3 crisp "keyDrivers" citing actual xG, rest, split ratings, or value-edge numbers from above.
- Provide 2 concrete "riskWarnings" (e.g., xG regression, schedule fatigue, variance, or draw compression).
- Specify the sharpest single "recommendedMarket" (e.g., "Double Chance 1X", "Over 2.5 Goals", "Home Win (1)", or "Pass / No Bet").`;

  const response: GenerateContentResponse = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          headline: { type: Type.STRING },
          verdict: {
            type: Type.STRING,
            enum: ['STRONG_VALUE', 'PLAYABLE_EDGE', 'FAIR_LINE', 'PASS_RISK'],
          },
          confidenceLabel: { type: Type.STRING },
          keyDrivers: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          riskWarnings: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          recommendedMarket: { type: Type.STRING },
        },
        required: [
          'headline',
          'verdict',
          'confidenceLabel',
          'keyDrivers',
          'riskWarnings',
          'recommendedMarket',
        ],
      },
    },
  });

  const jsonText = (response.text ?? '{}').trim();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(jsonText) as Record<string, unknown>;
  } catch {
    const cleaned = jsonText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  }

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
  };
}

import { ThinkingLevel, Type, type GenerateContentResponse } from '@google/genai';
import type {
  GeminiMissingLegAssessment,
  GroundingSource,
  LiveLegGroundingAssessment,
} from '../types/predictor.ts';
import { getGeminiErrorStatus, runWithGeminiFallback } from './geminiClient.ts';

export interface MissingLegInput {
  legIndex: number;
  home_team: string;
  away_team: string;
  market: string;
  selection: string;
  odds: number | null;
}

export interface GroundedMlLegInput {
  legIndex: number;
  home_team: string;
  away_team: string;
  market: string;
  selection: string;
  odds: number | null;
  ml_probability: number; // 0 - 100 percentage
  expected_goals?: { home: number; away: number } | null;
  match_date?: string | null;
  league?: string | null;
}

function clampProb(val: unknown, fallback = 52): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.round(Math.max(5, Math.min(95, val)) * 10) / 10;
  }
  return fallback;
}

function normalizeProbToPct(val: unknown, fallbackPct: number): number {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    const pct = val <= 1 ? val * 100 : val;
    return clampProb(pct, fallbackPct);
  }
  if (typeof val === 'string') {
    const parsed = parseFloat(val.replace(/[^\d.]/g, ''));
    if (Number.isFinite(parsed) && parsed > 0) {
      const pct = parsed <= 1 ? parsed * 100 : parsed;
      return clampProb(pct, fallbackPct);
    }
  }
  return fallbackPct;
}

function parseJsonFromResponseText<T>(rawText: string, fallback: T): T {
  const trimmed = rawText.trim();
  if (!trimmed) return fallback;

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const cleaned = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      const firstObj = cleaned.indexOf('{');
      const lastObj = cleaned.lastIndexOf('}');
      const firstArr = cleaned.indexOf('[');
      const lastArr = cleaned.lastIndexOf(']');

      if (firstArr !== -1 && (firstObj === -1 || firstArr < firstObj) && lastArr > firstArr) {
        try {
          return JSON.parse(cleaned.slice(firstArr, lastArr + 1)) as T;
        } catch {
          // continue to object fallback
        }
      }
      if (firstObj !== -1 && lastObj > firstObj) {
        try {
          return JSON.parse(cleaned.slice(firstObj, lastObj + 1)) as T;
        } catch {
          return fallback;
        }
      }
      return fallback;
    }
  }
}

export function extractGroundingSources(response: GenerateContentResponse): GroundingSource[] {
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks) || chunks.length === 0) return [];

  const seen = new Set<string>();
  const sources: GroundingSource[] = [];

  for (const chunk of chunks) {
    const web = chunk && typeof chunk === 'object' ? (chunk as { web?: { uri?: string; title?: string } }).web : undefined;
    const uri = typeof web?.uri === 'string' ? web.uri.trim() : '';
    if (!uri || (!uri.startsWith('https://') && !uri.startsWith('http://'))) continue;
    if (seen.has(uri)) continue;
    seen.add(uri);
    const title =
      typeof web?.title === 'string' && web.title.trim()
        ? web.title.trim()
        : new URL(uri).hostname.replace(/^www\./, '');
    sources.push({ title, uri });
    if (sources.length >= 10) break;
  }

  return sources;
}

function cleanTextOrNoInfo(val: unknown, fallback = 'No live info found'): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  return trimmed;
}

function isNoInfoText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return (
    !lower ||
    lower === 'no live info found' ||
    lower === 'no live info found.' ||
    lower === 'none' ||
    lower === 'n/a' ||
    lower.startsWith('no live info found')
  );
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx]);
    }
  });

  await Promise.all(runners);
  return results;
}

async function evaluateSingleMissingLegWithSearch(
  inputLeg: MissingLegInput,
  todayStr: string
): Promise<GeminiMissingLegAssessment> {
  const fixtureLabel = inputLeg.away_team
    ? `${inputLeg.home_team} vs ${inputLeg.away_team}`
    : inputLeg.home_team;

  const prompt = `Today's date: ${todayStr}
You are collaborating with a quantitative ML football predictor to analyze an off-archive bet slip leg NOT covered in the ML database.

LEG TO ANALYZE:
${JSON.stringify(inputLeg, null, 2)}

Use Google Search to verify live context for "${fixtureLabel}" around ${todayStr} across ALL FOUR areas:
1. Team News: confirmed or projected lineups, injuries, suspensions, managerial rotation.
2. Player News: key player injuries, suspensions, and recent form/performance.
3. Match Conditions: weather forecasts, pitch conditions, travel/scheduling impact.
4. Head-to-Head Analysis: recent H2H statistics, recent match results, and motivation.

STRICT GROUNDING RULES:
- NEVER invent lineups, injuries, suspensions, weather, or stats.
- If Google Search returns no verified info for any category, set that field strictly to "No live info found" — do NOT guess.
- Adjust your probability and verdict based on verified search findings + realistic strength + implied odds.

Return ONLY raw valid JSON (no markdown fences, no commentary) matching this exact structure:
{
  "legIndex": ${inputLeg.legIndex},
  "home_team": ${JSON.stringify(inputLeg.home_team)},
  "away_team": ${JSON.stringify(inputLeg.away_team)},
  "estimated_win_prob": 62.5,
  "is_high_chance": false,
  "verdict": "PASS | RISKY | CONTRADICTS",
  "grounding_verdict": "value | risky | avoid",
  "confidence": "low | medium | high",
  "grounding_summary": "1-2 sentences summarizing verified live search findings, or 'No live info found'",
  "team_news": "Verified team news/injuries/lineups or 'No live info found'",
  "player_news": "Verified player news/injuries/form or 'No live info found'",
  "match_conditions": "Verified weather/conditions or 'No live info found'",
  "h2h_analysis": "Verified recent H2H stats/results or 'No live info found'",
  "risk_factors": ["concise verified risk factor"],
  "reasoning": "1-2 concise sentences explaining verdict referencing strength + live search context.",
  "model_top_pick": {
    "market": "1X2",
    "selection": "Most likely outcome",
    "estimated_prob": 58.0
  },
  "better_alternative": null
}
Note: If verdict is "RISKY" or "CONTRADICTS", set "better_alternative" to:
{"action": "SWAP" | "REMOVE", "market": "...", "selection": "...", "estimated_prob": 72.0, "estimated_odds": 1.35, "rationale": "..."}`;

  let response: GenerateContentResponse;
  try {
    response = await runWithGeminiFallback(
      (ai, model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction:
              'You are a Bet Slip Analyser with Google Search Grounding. Always verify live team news, player news, weather, and H2H via Google Search. Never invent lineups, injuries, suspensions, or weather. Output ONLY valid JSON.',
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
    // Search Grounding has tighter quota than plain text; fall back cleanly without search
    if (status === 429 || status === 503 || status === 403 || status === 404) {
      const noSearchPrompt = `Today's date: ${todayStr}
You are collaborating with a quantitative ML football predictor to analyze an off-archive bet slip leg NOT covered in the ML database.
Live web search is temporarily unavailable, so evaluate purely from realistic team strength, market risk, and implied decimal odds.

LEG TO ANALYZE:
${JSON.stringify(inputLeg, null, 2)}

MANDATORY RULES:
- NEVER invent lineups, injuries, suspensions, weather, or recent match scores.
- Set "grounding_summary", "team_news", "player_news", "match_conditions", and "h2h_analysis" strictly to "No live info found".
- Assess whether the chosen market & selection is high probability ("PASS") or high variance ("RISKY" / "CONTRADICTS"), and propose a safer "better_alternative" if risky.

Return ONLY raw valid JSON matching this exact structure:
{
  "legIndex": ${inputLeg.legIndex},
  "home_team": ${JSON.stringify(inputLeg.home_team)},
  "away_team": ${JSON.stringify(inputLeg.away_team)},
  "estimated_win_prob": 62.5,
  "is_high_chance": false,
  "verdict": "PASS | RISKY | CONTRADICTS",
  "grounding_verdict": "value | risky | avoid",
  "confidence": "low | medium",
  "grounding_summary": "No live info found",
  "team_news": "No live info found",
  "player_news": "No live info found",
  "match_conditions": "No live info found",
  "h2h_analysis": "No live info found",
  "risk_factors": ["concise market or odds variance risk factor"],
  "reasoning": "1-2 concise sentences explaining verdict from team strength and market probability.",
  "model_top_pick": {
    "market": "1X2",
    "selection": "Most likely outcome",
    "estimated_prob": 58.0
  },
  "better_alternative": null
}`;
      response = await runWithGeminiFallback(
        (ai, model) =>
          ai.models.generateContent({
            model,
            contents: noSearchPrompt,
            config: {
              systemInstruction:
                'You are a Bet Slip Analyser. Live web search is offline, so never invent lineups, injuries, weather, or H2H scores; set all live info fields strictly to "No live info found". Output ONLY valid JSON.',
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

  const raw = parseJsonFromResponseText<Record<string, unknown>>(response.text ?? '{}', {});
  const sources = extractGroundingSources(response);

  const impliedFallback =
    inputLeg.odds && inputLeg.odds > 1.01
      ? Math.round(Math.min(88, Math.max(15, (0.94 / inputLeg.odds) * 100)) * 10) / 10
      : 52;
  const estProb = normalizeProbToPct(raw.estimated_win_prob, impliedFallback);
  const verdictRaw = typeof raw.verdict === 'string' ? raw.verdict.toUpperCase().trim() : '';
  const verdict: GeminiMissingLegAssessment['verdict'] =
    verdictRaw === 'PASS' || verdictRaw === 'RISKY' || verdictRaw === 'CONTRADICTS'
      ? verdictRaw
      : estProb >= 64
      ? 'PASS'
      : 'RISKY';
  const isHighChance =
    typeof raw.is_high_chance === 'boolean' ? raw.is_high_chance : verdict === 'PASS';

  const gVerdictRaw =
    typeof raw.grounding_verdict === 'string' ? raw.grounding_verdict.toLowerCase().trim() : '';
  const grounding_verdict: 'value' | 'risky' | 'avoid' =
    gVerdictRaw === 'value' || gVerdictRaw === 'risky' || gVerdictRaw === 'avoid'
      ? gVerdictRaw
      : verdict === 'PASS'
      ? 'value'
      : verdict === 'CONTRADICTS'
      ? 'avoid'
      : 'risky';

  const confRaw = typeof raw.confidence === 'string' ? raw.confidence.toLowerCase().trim() : '';
  const confidence: 'low' | 'medium' | 'high' =
    confRaw === 'low' || confRaw === 'medium' || confRaw === 'high'
      ? confRaw
      : sources.length > 0
      ? 'medium'
      : 'low';

  const team_news = cleanTextOrNoInfo(raw.team_news);
  const player_news = cleanTextOrNoInfo(raw.player_news);
  const match_conditions = cleanTextOrNoInfo(raw.match_conditions);
  const h2h_analysis = cleanTextOrNoInfo(raw.h2h_analysis);
  const grounding_summary = cleanTextOrNoInfo(raw.grounding_summary);

  const hasLiveInfo =
    !isNoInfoText(grounding_summary) ||
    !isNoInfoText(team_news) ||
    !isNoInfoText(player_news) ||
    !isNoInfoText(match_conditions) ||
    !isNoInfoText(h2h_analysis);

  const risk_factors = Array.isArray(raw.risk_factors)
    ? raw.risk_factors
        .filter((r): r is string => typeof r === 'string' && Boolean(r.trim()))
        .map(r => r.trim())
        .slice(0, 5)
    : [];

  const topRaw =
    raw.model_top_pick && typeof raw.model_top_pick === 'object'
      ? (raw.model_top_pick as Record<string, unknown>)
      : null;
  const model_top_pick = topRaw
    ? {
        market: typeof topRaw.market === 'string' ? topRaw.market.trim() : '1X2',
        selection: typeof topRaw.selection === 'string' ? topRaw.selection.trim() : '',
        estimated_prob: normalizeProbToPct(topRaw.estimated_prob, 55),
      }
    : null;

  const altRaw =
    raw.better_alternative && typeof raw.better_alternative === 'object'
      ? (raw.better_alternative as Record<string, unknown>)
      : null;
  const better_alternative =
    altRaw && verdict !== 'PASS'
      ? {
          action: (altRaw.action === 'REMOVE' ? 'REMOVE' : 'SWAP') as 'SWAP' | 'REMOVE',
          market:
            typeof altRaw.market === 'string' && altRaw.market.trim()
              ? altRaw.market.trim()
              : 'Double Chance',
          selection:
            typeof altRaw.selection === 'string' ? altRaw.selection.trim() : 'Safer option',
          estimated_prob: normalizeProbToPct(altRaw.estimated_prob, Math.min(85, estProb + 18)),
          estimated_odds: normalizeNumberOrNull(altRaw.estimated_odds),
          rationale:
            typeof altRaw.rationale === 'string' && altRaw.rationale.trim()
              ? altRaw.rationale.trim()
              : 'Improves win probability and lowers slip variance.',
        }
      : null;

  return {
    legIndex: inputLeg.legIndex,
    home_team: inputLeg.home_team,
    away_team: inputLeg.away_team,
    estimated_win_prob: estProb,
    is_high_chance: isHighChance,
    verdict,
    reasoning:
      typeof raw.reasoning === 'string' && raw.reasoning.trim()
        ? raw.reasoning.trim()
        : 'Evaluated from fixture context and implied market probability.',
    model_top_pick,
    better_alternative,
    grounding_verdict,
    confidence,
    grounding_summary,
    team_news,
    player_news,
    match_conditions,
    h2h_analysis,
    risk_factors,
    sources,
    hasLiveInfo,
  };
}

export async function evaluateMissingLegsWithGemini(
  rawLegs: unknown
): Promise<GeminiMissingLegAssessment[]> {
  if (!Array.isArray(rawLegs) || rawLegs.length === 0 || rawLegs.length > 30) {
    const err = new Error('Between 1 and 30 unmatched legs are required for AI evaluation.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const legs: MissingLegInput[] = rawLegs.map((item, idx) => {
    const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    return {
      legIndex:
        typeof obj.legIndex === 'number' && Number.isInteger(obj.legIndex)
          ? obj.legIndex
          : idx,
      home_team: typeof obj.home_team === 'string' ? obj.home_team.trim().slice(0, 100) : '',
      away_team: typeof obj.away_team === 'string' ? obj.away_team.trim().slice(0, 100) : '',
      market: typeof obj.market === 'string' ? obj.market.trim().slice(0, 80) : 'Match Result',
      selection: typeof obj.selection === 'string' ? obj.selection.trim().slice(0, 80) : '',
      odds: normalizeNumberOrNull(obj.odds),
    };
  });

  if (legs.some(l => !l.home_team)) {
    const err = new Error('Each unmatched leg must include a home team or fixture name.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  return mapWithConcurrency(legs, 4, leg =>
    evaluateSingleMissingLegWithSearch(leg, todayStr)
  );
}

async function evaluateSingleMlLegWithGrounding(
  inputLeg: GroundedMlLegInput,
  todayStr: string
): Promise<LiveLegGroundingAssessment> {
  const mlProbPct = clampProb(inputLeg.ml_probability, 55);
  const mlDecimal = Math.round((mlProbPct / 100) * 1000) / 1000;
  const fixtureLabel = inputLeg.away_team
    ? `${inputLeg.home_team} vs ${inputLeg.away_team}`
    : inputLeg.home_team;

  const xgInfo = inputLeg.expected_goals
    ? `Expected Goals (Dixon-Coles λ): ${inputLeg.expected_goals.home} - ${inputLeg.expected_goals.away}`
    : '';

  const prompt = `Today's date: ${todayStr}
Analyse this bet slip leg combining our Predictor ML base prediction (70% weight) with Google Search live context (30% weight):

Bet Slip Leg:
- Fixture: ${fixtureLabel}
- League: ${inputLeg.league || 'Football'}
- Match Date: ${inputLeg.match_date || todayStr}
- Market / Selection: ${inputLeg.market} — ${inputLeg.selection}
- Bookmaker Odds: ${inputLeg.odds ?? 'N/A'}

Predictor ML Prediction (70% base weight):
- ml_probability: ${mlDecimal} (${mlProbPct}%)
${xgInfo ? `- ${xgInfo}` : ''}

Use Google Search to verify today's live context for ${fixtureLabel} across ALL FOUR areas:
1. Team News: confirmed/projected lineups, injuries, suspensions, managerial tactical news.
2. Player News: key player injuries, suspensions, and recent form/performance.
3. Match Conditions: weather forecasts and pitch/stadium conditions that may impact goals or outcome.
4. Head-to-Head Analysis: recent H2H statistics, recent match results, and motivation/stakes.

MANDATORY RULES:
1. Use the ML probability (${mlDecimal} / ${mlProbPct}%) as the base probability (70% weight).
2. Adjust probability up/down ONLY based on verified Google Search grounding (30% weight).
3. NEVER invent lineups, injuries, suspensions, weather, or team news.
4. If Google Search finds no live info for a field or overall, say "No live info found" — do NOT guess, and keep adjusted_probability equal to ${mlDecimal}.

Return ONLY valid raw JSON (no markdown fences, no extra prose):
{
  "verdict": "value | risky | avoid",
  "ml_probability": ${mlDecimal},
  "adjusted_probability": ${mlDecimal},
  "confidence": "low | medium | high",
  "grounding_summary": "what search found in 1-2 sentences, or 'No live info found'",
  "team_news": "confirmed injuries/suspensions/lineups, or 'No live info found'",
  "player_news": "key player injuries/suspensions/form, or 'No live info found'",
  "match_conditions": "weather/pitch conditions, or 'No live info found'",
  "h2h_analysis": "recent H2H stats/results, or 'No live info found'",
  "reason": "why verdict applies, referencing ML (70%) + grounding (30%)",
  "risk_factors": ["..."]
}`;

  let response: GenerateContentResponse;
  try {
    response = await runWithGeminiFallback(
      (ai, model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction:
              'You are a Bet Slip Analyser. Never invent lineups, injuries, suspensions, weather, or team news. Always combine ML data (70% base) + verified Google Search results (30% live context). Return ONLY valid JSON.',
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
    // If Search Grounding is temporarily quota-limited/unavailable, gracefully retain 100% Predictor ML baseline without fabricating live context
    if (status === 429 || status === 503 || status === 403 || status === 404) {
      const impliedPct =
        inputLeg.odds && inputLeg.odds > 1.01 ? (1 / inputLeg.odds) * 100 : null;
      const verdict: 'value' | 'risky' | 'avoid' =
        mlProbPct < 48
          ? 'avoid'
          : mlProbPct < 60 || (impliedPct !== null && mlProbPct < impliedPct - 2)
          ? 'risky'
          : 'value';

      return {
        legIndex: inputLeg.legIndex,
        home_team: inputLeg.home_team,
        away_team: inputLeg.away_team,
        verdict,
        ml_probability: mlProbPct,
        adjusted_probability: mlProbPct,
        confidence: 'medium',
        grounding_summary:
          'Live web search is temporarily busy; verdict retains Predictor ML model probability.',
        team_news: 'No live info found',
        player_news: 'No live info found',
        match_conditions: 'No live info found',
        h2h_analysis: 'No live info found',
        reason: `Predictor ML base evaluation (${mlProbPct}% win probability) retained while live search capacity recovers.`,
        risk_factors: [],
        sources: [],
        hasLiveInfo: false,
      };
    }
    throw err;
  }

  const raw = parseJsonFromResponseText<Record<string, unknown>>(response.text ?? '{}', {});
  const sources = extractGroundingSources(response);

  const grounding_summary = cleanTextOrNoInfo(raw.grounding_summary);
  const team_news = cleanTextOrNoInfo(raw.team_news);
  const player_news = cleanTextOrNoInfo(raw.player_news);
  const match_conditions = cleanTextOrNoInfo(raw.match_conditions);
  const h2h_analysis = cleanTextOrNoInfo(raw.h2h_analysis);

  const hasLiveInfo =
    !isNoInfoText(grounding_summary) ||
    !isNoInfoText(team_news) ||
    !isNoInfoText(player_news) ||
    !isNoInfoText(match_conditions) ||
    !isNoInfoText(h2h_analysis);

  // Enforce 70% ML base / max 30% live-context swing guardrail
  let adjustedProbPct = mlProbPct;
  if (hasLiveInfo) {
    const candidatePct = normalizeProbToPct(raw.adjusted_probability, mlProbPct);
    const maxShift = 18;
    const bounded = Math.max(mlProbPct - maxShift, Math.min(mlProbPct + maxShift, candidatePct));
    adjustedProbPct = clampProb(bounded, mlProbPct);
  }

  const rawVerdict = typeof raw.verdict === 'string' ? raw.verdict.toLowerCase().trim() : '';
  const impliedPct =
    inputLeg.odds && inputLeg.odds > 1.01 ? (1 / inputLeg.odds) * 100 : null;
  const verdict: 'value' | 'risky' | 'avoid' =
    rawVerdict === 'value' || rawVerdict === 'risky' || rawVerdict === 'avoid'
      ? rawVerdict
      : adjustedProbPct < 48
      ? 'avoid'
      : adjustedProbPct < 60 || (impliedPct !== null && adjustedProbPct < impliedPct - 2)
      ? 'risky'
      : 'value';

  const confRaw = typeof raw.confidence === 'string' ? raw.confidence.toLowerCase().trim() : '';
  const confidence: 'low' | 'medium' | 'high' =
    confRaw === 'low' || confRaw === 'medium' || confRaw === 'high'
      ? confRaw
      : hasLiveInfo && sources.length > 0
      ? 'high'
      : hasLiveInfo
      ? 'medium'
      : 'low';

  const risk_factors = Array.isArray(raw.risk_factors)
    ? raw.risk_factors
        .filter((r): r is string => typeof r === 'string' && Boolean(r.trim()))
        .map(r => r.trim())
        .slice(0, 6)
    : [];

  const reason =
    typeof raw.reason === 'string' && raw.reason.trim()
      ? raw.reason.trim()
      : hasLiveInfo
      ? `Combined Predictor ML (${mlProbPct}%) with verified live context (${adjustedProbPct}%).`
      : `No live info found via search; verdict retains Predictor ML base (${mlProbPct}%).`;

  return {
    legIndex: inputLeg.legIndex,
    home_team: inputLeg.home_team,
    away_team: inputLeg.away_team,
    verdict,
    ml_probability: mlProbPct,
    adjusted_probability: adjustedProbPct,
    confidence,
    grounding_summary,
    team_news,
    player_news,
    match_conditions,
    h2h_analysis,
    reason,
    risk_factors,
    sources,
    hasLiveInfo,
  };
}

export async function evaluateLiveContextWithGrounding(
  rawLegs: unknown
): Promise<LiveLegGroundingAssessment[]> {
  if (!Array.isArray(rawLegs) || rawLegs.length === 0 || rawLegs.length > 30) {
    const err = new Error('Between 1 and 30 bet slip legs are required for live search grounding.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const legs: GroundedMlLegInput[] = rawLegs.map((item, idx) => {
    const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const xgObj =
      obj.expected_goals && typeof obj.expected_goals === 'object'
        ? (obj.expected_goals as Record<string, unknown>)
        : null;

    return {
      legIndex:
        typeof obj.legIndex === 'number' && Number.isInteger(obj.legIndex)
          ? obj.legIndex
          : idx,
      home_team: typeof obj.home_team === 'string' ? obj.home_team.trim().slice(0, 100) : '',
      away_team: typeof obj.away_team === 'string' ? obj.away_team.trim().slice(0, 100) : '',
      market: typeof obj.market === 'string' ? obj.market.trim().slice(0, 80) : 'Match Result',
      selection: typeof obj.selection === 'string' ? obj.selection.trim().slice(0, 80) : '',
      odds: normalizeNumberOrNull(obj.odds),
      ml_probability: normalizeProbToPct(obj.ml_probability, 55),
      expected_goals:
        xgObj && typeof xgObj.home === 'number' && typeof xgObj.away === 'number'
          ? { home: xgObj.home, away: xgObj.away }
          : null,
      match_date: typeof obj.match_date === 'string' ? obj.match_date.trim().slice(0, 30) : null,
      league: typeof obj.league === 'string' ? obj.league.trim().slice(0, 80) : null,
    };
  });

  if (legs.some(l => !l.home_team)) {
    const err = new Error('Each leg must include a home team or fixture name.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  return mapWithConcurrency(legs, 4, leg =>
    evaluateSingleMlLegWithGrounding(leg, todayStr)
  );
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

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);


function normalizeMimeType(mime: string): string {
  const clean = mime.trim().toLowerCase();
  if (clean === 'image/jpg') return 'image/jpeg';
  return clean;
}

function matchesImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 12) return false;

  if (mimeType === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }

  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }

  if (mimeType === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }

  return false;
}

export function validateAndDecodeBase64Image(input: {
  imageBase64?: unknown;
  mimeType?: unknown;
}): { mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; data: string; byteLength: number } {
  if (typeof input.imageBase64 !== 'string' || !input.imageBase64.trim()) {
    const err = new Error('Missing base64 image upload.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  let raw = input.imageBase64.trim();
  let detectedMime = typeof input.mimeType === 'string' ? normalizeMimeType(input.mimeType) : '';

  const dataUriMatch = raw.match(/^data:(image\/[a-zA-Z0-9+.-]+)(?:;[^,]+)*;base64,(.+)$/s);
  if (dataUriMatch) {
    detectedMime = normalizeMimeType(dataUriMatch[1]);
    raw = dataUriMatch[2].trim();
  }

  if (!ALLOWED_MIME_TYPES.has(detectedMime)) {
    const err = new Error(
      'Unsupported image format. Only PNG, JPG/JPEG, and WEBP images are allowed.'
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  // Normalize whitespace, URL-safe base64 characters, and optional missing padding
  let cleanBase64 = raw.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64) || cleanBase64.length % 4 === 1) {
    const err = new Error('Invalid base64 image encoding.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  const padNeeded = (4 - (cleanBase64.length % 4)) % 4;
  if (padNeeded > 0) {
    cleanBase64 += '='.repeat(padNeeded);
  }

  // Quick pre-check before Buffer allocation
  const estimatedBytes = Math.floor((cleanBase64.length * 3) / 4);
  if (estimatedBytes > MAX_IMAGE_BYTES + 4) {
    const err = new Error('Image exceeds the maximum allowed size of 5MB.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 413;
    throw err;
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0) {
    const err = new Error('Uploaded image is empty.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error('Image exceeds the maximum allowed size of 5MB.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 413;
    throw err;
  }

  if (!matchesImageMagicBytes(buffer, detectedMime)) {
    const err = new Error(
      'Uploaded file bytes do not match a valid PNG, JPG, or WEBP image.'
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  return {
    mimeType: detectedMime as 'image/png' | 'image/jpeg' | 'image/webp',
    data: cleanBase64,
    byteLength: buffer.length,
  };
}

function normalizeNumberOrNull(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.round(val * 1000) / 1000;
  }
  if (typeof val === 'string') {
    const parsed = parseFloat(val.replace(/[^\d.]/g, ''));
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.round(parsed * 1000) / 1000;
    }
  }
  return null;
}

function normalizeSlipResult(raw: unknown): AnalyzedBetSlip {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const rawType = typeof obj.slip_type === 'string' ? obj.slip_type.toLowerCase().trim() : '';
  const slip_type: AnalyzedBetSlip['slip_type'] =
    rawType === 'single' || rawType === 'accumulator' || rawType === 'system'
      ? rawType
      : Array.isArray(obj.legs) && obj.legs.length > 1
      ? 'accumulator'
      : 'single';

  const legsInput = Array.isArray(obj.legs) ? obj.legs : [];
  const legs: AnalyzedBetLeg[] = legsInput
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map(item => {
      const conf =
        typeof item.confidence === 'string' && item.confidence.toLowerCase().trim() === 'low'
          ? 'low'
          : 'high';
      return {
        home_team: typeof item.home_team === 'string' ? item.home_team.trim() : 'Unknown Home',
        away_team: typeof item.away_team === 'string' ? item.away_team.trim() : 'Unknown Away',
        market: typeof item.market === 'string' ? item.market.trim() : 'Match Result',
        selection: typeof item.selection === 'string' ? item.selection.trim() : '',
        odds: normalizeNumberOrNull(item.odds),
        confidence: conf,
      };
    });

  return {
    slip_type,
    total_odds: normalizeNumberOrNull(obj.total_odds),
    legs,
  };
}

const SLIP_EXTRACTION_PROMPT = `You are a precision sportsbook bet slip OCR and structured data extraction engine.
Examine the uploaded bet slip screenshot or photo carefully and extract every single bet leg visible on the ticket.

Rules:
- Return ONLY valid JSON matching the exact schema with no extra prose, markdown, or explanation.
- "slip_type": classify strictly as "single" (1 leg), "accumulator" (multiple legs combined / parlay / multi), or "system" (system / round-robin / permutation bet).
- "total_odds": decimal total odds if shown on the slip (convert fractional/American odds if needed, or null if not visible).
- "legs": array containing every bet leg on the slip in order:
  - "home_team": home / first team name exactly as written (clean club name without score noise). If an outright/non-team event, put the participant/event name.
  - "away_team": away / second team name (or empty string "" if single competitor/outright).
  - "market": betting market name (e.g. "1X2", "Match Result", "Double Chance", "Over/Under 2.5", "Both Teams To Score", "Asian Handicap", "Draw No Bet", "Total Goals").
  - "selection": exact pick chosen on the ticket (e.g. "Home", "Draw", "Away", "1X", "Over 2.5", "Yes", "Arsenal").
  - "odds": decimal odds for that leg as a number, or null if not shown/illegible.
  - "confidence": "high" if team names, market, selection, and odds are clearly legible; "low" if cropped, blurry, obscured, or uncertain.
- If the image does not contain any betting legs, return { "slip_type": "single", "total_odds": null, "legs": [] }.`;

export async function analyzeBetSlipImage(input: {
  imageBase64?: unknown;
  mimeType?: unknown;
}): Promise<AnalyzedBetSlip> {
  const { mimeType, data } = validateAndDecodeBase64Image(input);

  const imagePart = {
    inlineData: {
      mimeType,
      data,
    },
  };

  const textPart = {
    text: SLIP_EXTRACTION_PROMPT,
  };

  const response: GenerateContentResponse = await runWithGeminiFallback((ai, model) =>
    ai.models.generateContent({
      model,
      contents: { parts: [imagePart, textPart] },
      config: {
        responseMimeType: 'application/json',
        ...(model.startsWith('gemini-4')
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : {}),
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            slip_type: {
              type: Type.STRING,
              description: 'One of: single, accumulator, system',
              enum: ['single', 'accumulator', 'system'],
            },
            total_odds: {
              type: Type.NUMBER,
              description: 'Total decimal odds of the bet slip, or null if unavailable',
              nullable: true,
            },
            legs: {
              type: Type.ARRAY,
              description: 'Every extracted bet leg on the slip',
              items: {
                type: Type.OBJECT,
                properties: {
                  home_team: { type: Type.STRING },
                  away_team: { type: Type.STRING },
                  market: { type: Type.STRING },
                  selection: { type: Type.STRING },
                  odds: { type: Type.NUMBER, nullable: true },
                  confidence: {
                    type: Type.STRING,
                    enum: ['high', 'low'],
                  },
                },
                required: ['home_team', 'away_team', 'market', 'selection', 'confidence'],
              },
            },
          },
          required: ['slip_type', 'legs'],
        },
      },
    })
  );

  const jsonText = (response.text ?? '').trim();
  if (!jsonText) {
    throw new Error('Vision model returned an empty response.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    // Strip markdown code fence if the model ever wraps JSON
    const cleaned = jsonText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    parsed = JSON.parse(cleaned);
  }

  return normalizeSlipResult(parsed);
}




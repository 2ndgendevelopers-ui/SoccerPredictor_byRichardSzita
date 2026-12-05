import { GoogleGenAI, Type, type GenerateContentResponse } from '@google/genai';
import type { GeminiMissingLegAssessment } from '../types/predictor.ts';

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

let roundRobinIndex = 0;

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

  const apiKey = availableKeys[roundRobinIndex % availableKeys.length];
  roundRobinIndex++;

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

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

  const dataUriMatch = raw.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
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

  const cleanBase64 = raw.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64) || cleanBase64.length % 4 !== 0) {
    const err = new Error('Invalid base64 image encoding.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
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
  const ai = getGeminiClient();

  const imagePart = {
    inlineData: {
      mimeType,
      data,
    },
  };

  const textPart = {
    text: SLIP_EXTRACTION_PROMPT,
  };

  const response: GenerateContentResponse = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts: [imagePart, textPart] },
    config: {
      responseMimeType: 'application/json',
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
  });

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

export interface MissingLegInput {
  legIndex: number;
  home_team: string;
  away_team: string;
  market: string;
  selection: string;
  odds: number | null;
}

function clampProb(val: unknown, fallback = 52): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.round(Math.max(5, Math.min(95, val)) * 10) / 10;
  }
  return fallback;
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

  const ai = getGeminiClient();

  const prompt = `You are collaborating with a quantitative ML football predictor to analyze ONLY the bet slip legs whose fixtures are NOT covered in the ML database.

Evaluate each unmatched leg below objectively using realistic football strength, home/away advantage, competition context, and bookmaker implied probability (if odds are provided):
${JSON.stringify(legs, null, 2)}

Instructions for each leg:
- Preserve the exact "legIndex" from the input.
- "estimated_win_prob": realistic percentage probability (5 to 95) that the user's chosen "selection" wins.
- "is_high_chance": true ONLY if the pick has a strong probability of winning (estimated_win_prob >= 64) and aligns with the expected match dynamic; false otherwise.
- "verdict":
  - "PASS" if estimated_win_prob >= 64 and the pick is solid/safe.
  - "RISKY" if probability is moderate/low (below 64%) or carries elevated upset/variance risk.
  - "CONTRADICTS" if the pick goes against the stronger side or likely match profile.
- "reasoning": 1 concise tactical sentence explaining the evaluation.
- "model_top_pick": the most likely primary outcome for this match (market, selection, estimated_prob).
- "better_alternative":
  - If verdict is "PASS", set "better_alternative" to null.
  - If verdict is "RISKY" or "CONTRADICTS", suggest either:
    - action: "SWAP" with a materially safer market & selection for this same fixture (e.g. Double Chance 1X/X2, Over 1.5 Goals, Under 3.5 Goals, or the favored outcome) and realistic estimated_prob & estimated_odds, OR
    - action: "REMOVE" if the match is too volatile even on safer markets.
Return ONLY valid JSON matching the schema.`;

  const response: GenerateContentResponse = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            legIndex: { type: Type.INTEGER },
            home_team: { type: Type.STRING },
            away_team: { type: Type.STRING },
            estimated_win_prob: { type: Type.NUMBER },
            is_high_chance: { type: Type.BOOLEAN },
            verdict: {
              type: Type.STRING,
              enum: ['PASS', 'RISKY', 'CONTRADICTS'],
            },
            reasoning: { type: Type.STRING },
            model_top_pick: {
              type: Type.OBJECT,
              nullable: true,
              properties: {
                market: { type: Type.STRING },
                selection: { type: Type.STRING },
                estimated_prob: { type: Type.NUMBER },
              },
              required: ['market', 'selection', 'estimated_prob'],
            },
            better_alternative: {
              type: Type.OBJECT,
              nullable: true,
              properties: {
                action: { type: Type.STRING, enum: ['SWAP', 'REMOVE'] },
                market: { type: Type.STRING },
                selection: { type: Type.STRING },
                estimated_prob: { type: Type.NUMBER },
                estimated_odds: { type: Type.NUMBER, nullable: true },
                rationale: { type: Type.STRING },
              },
              required: ['action', 'market', 'selection', 'estimated_prob', 'rationale'],
            },
          },
          required: [
            'legIndex',
            'home_team',
            'away_team',
            'estimated_win_prob',
            'is_high_chance',
            'verdict',
            'reasoning',
          ],
        },
      },
    },
  });

  const jsonText = (response.text ?? '[]').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    const cleaned = jsonText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    parsed = JSON.parse(cleaned);
  }

  const arr = Array.isArray(parsed) ? parsed : [];
  const byIndex = new Map<number, Record<string, unknown>>();
  for (const item of arr) {
    if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      if (typeof obj.legIndex === 'number') {
        byIndex.set(obj.legIndex, obj);
      }
    }
  }

  return legs.map(inputLeg => {
    const raw = byIndex.get(inputLeg.legIndex) || {};
    const impliedFallback =
      inputLeg.odds && inputLeg.odds > 1.01
        ? Math.round(Math.min(88, Math.max(15, (0.94 / inputLeg.odds) * 100)) * 10) / 10
        : 52;
    const estProb = clampProb(raw.estimated_win_prob, impliedFallback);
    const verdictRaw = typeof raw.verdict === 'string' ? raw.verdict.toUpperCase() : '';
    const verdict: GeminiMissingLegAssessment['verdict'] =
      verdictRaw === 'PASS' || verdictRaw === 'RISKY' || verdictRaw === 'CONTRADICTS'
        ? verdictRaw
        : estProb >= 64
        ? 'PASS'
        : 'RISKY';
    const isHighChance =
      typeof raw.is_high_chance === 'boolean' ? raw.is_high_chance : verdict === 'PASS';

    const topRaw =
      raw.model_top_pick && typeof raw.model_top_pick === 'object'
        ? (raw.model_top_pick as Record<string, unknown>)
        : null;
    const model_top_pick = topRaw
      ? {
          market: typeof topRaw.market === 'string' ? topRaw.market.trim() : '1X2',
          selection: typeof topRaw.selection === 'string' ? topRaw.selection.trim() : '',
          estimated_prob: clampProb(topRaw.estimated_prob, 55),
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
            estimated_prob: clampProb(altRaw.estimated_prob, Math.min(85, estProb + 18)),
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
    };
  });
}


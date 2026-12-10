import { GoogleGenAI } from '@google/genai';

export const DEFAULT_GEMINI_MODEL_CHAIN = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
] as const;

let roundRobinIndex = 0;
const invalidKeys = new Set<string>();

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getAvailableKeys(): string[] {
  const candidates = [
    process.env.GEMINI_API_KEY?.trim(),
    process.env.GEMINI_API_KEY_2?.trim(),
  ].filter((k): k is string => Boolean(k));

  return Array.from(new Set(candidates));
}

interface ParsedGeminiError {
  code?: number;
  status?: string;
  message?: string;
}

function parseEmbeddedJsonError(rawMsg: string): ParsedGeminiError | null {
  const trimmed = rawMsg.trim();
  const startIdx = trimmed.indexOf('{');
  const endIdx = trimmed.lastIndexOf('}');
  if (startIdx === -1 || endIdx <= startIdx) return null;

  try {
    const parsed = JSON.parse(trimmed.slice(startIdx, endIdx + 1)) as {
      error?: { code?: unknown; status?: unknown; message?: unknown };
      code?: unknown;
      status?: unknown;
      message?: unknown;
    };
    const inner = parsed?.error && typeof parsed.error === 'object' ? parsed.error : parsed;
    return {
      code: typeof inner?.code === 'number' ? inner.code : undefined,
      status: typeof inner?.status === 'string' ? inner.status : undefined,
      message: typeof inner?.message === 'string' ? inner.message : undefined,
    };
  } catch {
    return null;
  }
}

export function getGeminiErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown };
  if (typeof e.statusCode === 'number') return e.statusCode;
  if (typeof e.status === 'number') return e.status;
  if (typeof e.code === 'number') return e.code;

  if (typeof e.message === 'string') {
    const embedded = parseEmbeddedJsonError(e.message);
    if (typeof embedded?.code === 'number') return embedded.code;
  }
  return undefined;
}

function getRawErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

function isInvalidApiKeyError(err: unknown): boolean {
  const status = getGeminiErrorStatus(err);
  const raw = getRawErrorMessage(err);
  const embedded = parseEmbeddedJsonError(raw);
  const msg = `${raw} ${embedded?.message ?? ''} ${embedded?.status ?? ''}`.toUpperCase();
  if (
    msg.includes('API_KEY_INVALID') ||
    msg.includes('API KEY NOT VALID') ||
    msg.includes('API KEY EXPIRED') ||
    msg.includes('PERMISSION_DENIED') ||
    (msg.includes('INVALID_ARGUMENT') && msg.includes('API KEY'))
  ) {
    return true;
  }
  return status === 401 || status === 403;
}

export function isTransientGeminiError(err: unknown): boolean {
  const status = getGeminiErrorStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const raw = getRawErrorMessage(err);
  const embedded = parseEmbeddedJsonError(raw);
  const msg = `${raw} ${embedded?.message ?? ''} ${embedded?.status ?? ''}`.toUpperCase();
  return (
    msg.includes('UNAVAILABLE') ||
    msg.includes('HIGH DEMAND') ||
    msg.includes('OVERLOADED') ||
    msg.includes('TRY AGAIN LATER') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('QUOTA') ||
    msg.includes('RATE') ||
    msg.includes('TIMEOUT') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('ECONNRESET') ||
    msg.includes('FETCH FAILED')
  );
}

function isRetryableWithAlternateKey(err: unknown): boolean {
  return isInvalidApiKeyError(err) || isTransientGeminiError(err) || getGeminiErrorStatus(err) === 400;
}

export function extractReadableGeminiError(err: unknown, fallback = 'AI analysis failed. Please try again.'): string {
  const status = getGeminiErrorStatus(err);
  const raw = getRawErrorMessage(err);
  const embedded = parseEmbeddedJsonError(raw);
  const cleanMsg = (embedded?.message || raw || '').trim();
  const upper = `${cleanMsg} ${embedded?.status ?? ''}`.toUpperCase();

  if (
    status === 503 ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('OVERLOADED')
  ) {
    return 'The AI analysis model is temporarily experiencing high demand. Please wait a few seconds and click Retry.';
  }

  if (status === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA') || upper.includes('RATE')) {
    return 'AI rate limit reached due to heavy traffic. Please wait a moment and try again.';
  }

  if (status === 500 || status === 502 || status === 504 || upper.includes('TIMEOUT')) {
    return 'The AI service experienced a temporary connection hiccup. Please try again.';
  }

  if (cleanMsg && !cleanMsg.startsWith('{')) {
    return cleanMsg;
  }

  return fallback;
}

function parseRetryDelayMs(err: unknown): number | null {
  const raw = getRawErrorMessage(err);
  const secMatch = raw.match(/retry(?:\s+in|Delay["':\s]+)(\d+(?:\.\d+)?)s/i);
  if (secMatch) {
    const secs = parseFloat(secMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(3500, Math.max(800, Math.round(secs * 1000)));
    }
  }
  return null;
}

export interface GeminiFallbackOptions {
  models?: readonly string[];
  maxAttemptsPerModel?: number;
}

export async function runWithGeminiFallback<T>(
  operation: (ai: GoogleGenAI, model: string) => Promise<T>,
  options?: GeminiFallbackOptions
): Promise<T> {
  const allKeys = getAvailableKeys();
  if (allKeys.length === 0) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in your environment variables to enable AI Slip Scanning and Analyst Briefs.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  // Prefer keys that haven't been flagged invalid; if all were flagged (e.g. key rotated), try all
  const healthyKeys = allKeys.filter(k => !invalidKeys.has(k));
  const candidatePool = healthyKeys.length > 0 ? healthyKeys : allKeys;

  const startIdx = roundRobinIndex % candidatePool.length;
  roundRobinIndex++;

  const orderedKeys = [
    ...candidatePool.slice(startIdx),
    ...candidatePool.slice(0, startIdx),
    ...allKeys.filter(k => !candidatePool.includes(k)),
  ];

  const models =
    options?.models && options.models.length > 0
      ? [...options.models]
      : [...DEFAULT_GEMINI_MODEL_CHAIN];
  const isServerless = Boolean(
    process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME
  );
  const defaultAttempts = isServerless ? 2 : 3;
  const maxAttemptsPerModel = Math.max(1, Math.min(3, options?.maxAttemptsPerModel ?? defaultAttempts));

  let lastError: unknown;
  let allInvalidKeyErrors = true;

  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const model = models[mIdx];
    let shouldTryNextModel = false;

    for (let attempt = 0; attempt < maxAttemptsPerModel; attempt++) {
      if (attempt > 0) {
        const hintedDelay = parseRetryDelayMs(lastError);
        const baseDelay = hintedDelay ?? (attempt === 1 ? 1100 : 2200);
        const jitter = Math.floor(Math.random() * 350);
        await sleep(baseDelay + jitter);
      }

      let transientFailureInRound = false;

      for (let i = 0; i < orderedKeys.length; i++) {
        const apiKey = orderedKeys[i];
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        try {
          const result = await operation(ai, model);
          invalidKeys.delete(apiKey);
          return result;
        } catch (err: unknown) {
          lastError = err;
          if (isInvalidApiKeyError(err)) {
            invalidKeys.add(apiKey);
          } else {
            allInvalidKeyErrors = false;
          }

          const isTransient = isTransientGeminiError(err);
          if (isTransient) {
            transientFailureInRound = true;
          }

          const hasNextKey = i < orderedKeys.length - 1;
          if (hasNextKey && isRetryableWithAlternateKey(err)) {
            continue;
          }

          if (!isTransient) {
            // Non-transient error (e.g., invalid image bytes or malformed prompt): fail fast
            break;
          }
        }
      }

      if (!transientFailureInRound) {
        break;
      }

      if (attempt === maxAttemptsPerModel - 1 && mIdx < models.length - 1) {
        shouldTryNextModel = true;
      }
    }

    const lastStatus = getGeminiErrorStatus(lastError);
    const isModelUnavailable = lastStatus === 404;
    if (isModelUnavailable && mIdx < models.length - 1) {
      shouldTryNextModel = true;
    }

    if (!shouldTryNextModel && lastError && !isTransientGeminiError(lastError) && !isModelUnavailable) {
      break;
    }
  }

  if (allInvalidKeyErrors || isInvalidApiKeyError(lastError)) {
    const err = new Error(
      'Configured Gemini API key is invalid or unauthorized. Please check GEMINI_API_KEY in your server environment variables.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  if (isTransientGeminiError(lastError)) {
    const rawStatus = getGeminiErrorStatus(lastError);
    const err = new Error(extractReadableGeminiError(lastError)) as Error & { statusCode?: number };
    err.statusCode = rawStatus === 429 ? 429 : 503;
    throw err;
  }

  const err = new Error(extractReadableGeminiError(lastError)) as Error & { statusCode?: number };
  const status = getGeminiErrorStatus(lastError);
  if (status) err.statusCode = status;
  throw err;
}

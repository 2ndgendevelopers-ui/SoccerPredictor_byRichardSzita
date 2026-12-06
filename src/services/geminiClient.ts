import { GoogleGenAI } from '@google/genai';

let roundRobinIndex = 0;
const invalidKeys = new Set<string>();

function getAvailableKeys(): string[] {
  const candidates = [
    process.env.GEMINI_API_KEY?.trim(),
    process.env.GEMINI_API_KEY_2?.trim(),
  ].filter((k): k is string => Boolean(k));

  return Array.from(new Set(candidates));
}

function getErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { status?: unknown; statusCode?: unknown; code?: unknown };
  if (typeof e.status === 'number') return e.status;
  if (typeof e.statusCode === 'number') return e.statusCode;
  if (typeof e.code === 'number') return e.code;
  return undefined;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

function isInvalidApiKeyError(err: unknown): boolean {
  const status = getErrorStatus(err);
  const msg = getErrorMessage(err).toUpperCase();
  if (
    msg.includes('API_KEY_INVALID') ||
    msg.includes('API KEY NOT VALID') ||
    msg.includes('API KEY EXPIRED') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('INVALID_ARGUMENT') && msg.includes('API KEY')
  ) {
    return true;
  }
  return status === 401 || status === 403;
}

function isRetryableWithAlternateKey(err: unknown): boolean {
  if (isInvalidApiKeyError(err)) return true;
  const status = getErrorStatus(err);
  if (status === 400 || status === 429 || (typeof status === 'number' && status >= 500)) {
    return true;
  }
  const msg = getErrorMessage(err).toUpperCase();
  return msg.includes('RESOURCE_EXHAUSTED') || msg.includes('QUOTA') || msg.includes('RATE');
}

export async function runWithGeminiFallback<T>(
  operation: (ai: GoogleGenAI) => Promise<T>
): Promise<T> {
  const allKeys = getAvailableKeys();
  if (allKeys.length === 0) {
    const err = new Error(
      'GEMINI_API_KEY or GEMINI_API_KEY_2 is not configured on the server. Add a valid key in Settings > Secrets.'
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

  let lastError: unknown;
  let allInvalidKeyErrors = true;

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
      const result = await operation(ai);
      invalidKeys.delete(apiKey);
      return result;
    } catch (err: unknown) {
      lastError = err;
      if (isInvalidApiKeyError(err)) {
        invalidKeys.add(apiKey);
      } else {
        allInvalidKeyErrors = false;
      }

      const hasNextKey = i < orderedKeys.length - 1;
      if (hasNextKey && isRetryableWithAlternateKey(err)) {
        continue;
      }
      break;
    }
  }

  if (allInvalidKeyErrors || isInvalidApiKeyError(lastError)) {
    const err = new Error(
      'Configured Gemini API key is invalid or unauthorized. Please check GEMINI_API_KEY / GEMINI_API_KEY_2 in Settings > Secrets.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  throw lastError;
}

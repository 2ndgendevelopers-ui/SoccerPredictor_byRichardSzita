import type { SoccerDataCacheEntryInfo } from '../../types/predictor.ts';

interface InternalCacheEntry<T> {
  key: string;
  source: string;
  data: T;
  fetchedAt: number;
  expiresAt: number;
  sizeBytes: number;
}

const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes default cache TTL

class SoccerDataCache {
  private store = new Map<string, InternalCacheEntry<unknown>>();
  public hits = 0;
  public misses = 0;

  get<T>(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.misses++;
      return null;
    }
    this.hits++;
    return entry.data as T;
  }

  set<T>(key: string, source: string, data: T, ttlMs: number = DEFAULT_TTL_MS): void {
    const now = Date.now();
    let sizeBytes = 0;
    try {
      sizeBytes = typeof data === 'string' ? data.length : JSON.stringify(data).length;
    } catch {
      sizeBytes = 0;
    }
    this.store.set(key, {
      key,
      source,
      data,
      fetchedAt: now,
      expiresAt: now + ttlMs,
      sizeBytes,
    });
  }

  clear(): void {
    this.store.clear();
    this.hits = 0;
    this.misses = 0;
  }

  getInfo(): {
    entries: SoccerDataCacheEntryInfo[];
    hits: number;
    misses: number;
    totalBytes: number;
  } {
    const now = Date.now();
    const entries: SoccerDataCacheEntryInfo[] = [];
    let totalBytes = 0;

    for (const [k, v] of this.store.entries()) {
      if (now <= v.expiresAt) {
        entries.push({
          key: k,
          source: v.source,
          fetchedAt: new Date(v.fetchedAt).toISOString(),
          expiresAt: new Date(v.expiresAt).toISOString(),
          sizeBytes: v.sizeBytes,
        });
        totalBytes += v.sizeBytes;
      } else {
        this.store.delete(k);
      }
    }

    return {
      entries,
      hits: this.hits,
      misses: this.misses,
      totalBytes,
    };
  }
}

export const soccerDataCache = new SoccerDataCache();

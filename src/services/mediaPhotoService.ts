import type { PlayerDuelPhoto } from '../utils/teamMedia.ts';
import { PLAYER_DUEL_PHOTOS } from '../utils/teamMedia.ts';

interface CachedPhotoPool {
  timestamp: number;
  photos: PlayerDuelPhoto[];
  customCount: number;
  liveApiCount: number;
}

const PHOTO_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes cache
let memoryPhotoCache: CachedPhotoPool | null = null;

// Public Postimages gallery URLs (plus optional POSTIMAGES_ALBUM_URL env var)
export const CUSTOM_HERO_ALBUM_URLS: string[] = [
  'https://postimg.cc/gallery/hxypMdN',
];

const ESPN_LEAGUE_FEEDS = [
  { slug: 'eng.1', label: 'Premier League' },
  { slug: 'uefa.champions', label: 'UEFA Champions League' },
  { slug: 'esp.1', label: 'La Liga' },
  { slug: 'ita.1', label: 'Serie A' },
  { slug: 'ger.1', label: 'Bundesliga' },
  { slug: 'fra.1', label: 'Ligue 1' },
  { slug: 'uefa.europa', label: 'UEFA Europa League' },
];

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getConfiguredAlbumUrls(): string[] {
  const envRaw =
    process.env.POSTIMAGES_ALBUM_URL ||
    process.env.HERO_ALBUM_URL ||
    process.env.CUSTOM_HERO_ALBUM_URL ||
    '';
  const fromEnv = envRaw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...CUSTOM_HERO_ALBUM_URLS, ...fromEnv]));
}

function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.startsWith('169.254.')
    ) {
      return false;
    }
    return (
      host === 'postimg.cc' ||
      host.endsWith('.postimg.cc') ||
      host === 'postimages.org' ||
      host.endsWith('.postimages.org') ||
      host === 'gist.githubusercontent.com' ||
      host === 'raw.githubusercontent.com' ||
      host === 'pastebin.com'
    );
  } catch {
    return false;
  }
}

function isCurrentSeasonEspnPhoto(url: string): boolean {
  const yearMatch = url.match(/\/photo\/(\d{4})\//);
  if (!yearMatch) return true;
  const photoYear = parseInt(yearMatch[1], 10);
  const currentYear = new Date().getUTCFullYear();
  return photoYear >= currentYear - 1;
}

async function fetchEspnNewsPhotos(): Promise<PlayerDuelPhoto[]> {
  const results: PlayerDuelPhoto[] = [];

  await Promise.all(
    ESPN_LEAGUE_FEEDS.map(async feed => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/${feed.slug}/news?limit=16`,
          {
            signal: controller.signal,
            headers: { 'User-Agent': 'kickedge-MediaHub/2.0' },
          }
        );
        if (!res.ok) return;
        const json = (await res.json()) as {
          articles?: Array<{
            headline?: string;
            images?: Array<{
              url?: string;
              width?: number;
              height?: number;
              caption?: string;
              type?: string;
            }>;
          }>;
        };

        for (const article of json.articles || []) {
          for (const img of article.images || []) {
            if (
              img.url &&
              img.url.startsWith('https://a.espncdn.com/photo/') &&
              isCurrentSeasonEspnPhoto(img.url) &&
              (img.width ?? 0) >= 800 &&
              (img.height ?? 0) >= 400
            ) {
              results.push({
                id: `espn_${feed.slug}_${Buffer.from(img.url).toString('base64').slice(-10)}`,
                url: img.url,
                caption: (img.caption || article.headline || `${feed.label} Matchday`).slice(0, 90),
                competition: feed.label,
                source: 'espn',
                width: img.width,
                height: img.height,
              });
            }
          }
        }
      } catch {
        // Ignore single feed failure
      } finally {
        clearTimeout(timeout);
      }
    })
  );

  return results;
}

interface ParsedPostimagesItem {
  url: string;
  caption?: string;
  width?: number;
  height?: number;
}

async function resolvePostimagesItemPage(itemUrl: string): Promise<string | null> {
  if (!isSafePublicHttpsUrl(itemUrl)) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(itemUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; kickedge-MediaBot/1.0)',
        Accept: 'text/html',
      },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const ogMatch =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
      html.match(/href=["'](https:\/\/i\.postimg\.cc\/[^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["']/i);
    return ogMatch?.[1] || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function extractPostimagesItemsFromHtml(html: string): Promise<ParsedPostimagesItem[]> {
  const seen = new Set<string>();
  const items: ParsedPostimagesItem[] = [];

  // 1. Primary: Postimages gallery cards provide full-resolution URLs in data-pswp-src + exact dimensions
  //    (whereas <img src> inside the card is only a tiny grid thumbnail!).
  const anchorMatches = html.matchAll(
    /<a\b[^>]*data-pswp-src=["'](https:\/\/(?:i|s\d+)\.postimg\.cc\/[^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["'][^>]*>/gi
  );
  for (const m of anchorMatches) {
    const tag = m[0];
    const url = m[1];
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const wMatch = tag.match(/data-pswp-width=["'](\d+)["']/i);
    const hMatch = tag.match(/data-pswp-height=["'](\d+)["']/i);
    items.push({
      url,
      width: wMatch ? parseInt(wMatch[1], 10) : undefined,
      height: hMatch ? parseInt(hMatch[1], 10) : undefined,
    });
  }

  if (items.length > 0) {
    return items;
  }

  // 2. Secondary: construct full hotlink from data-hotlink + data-name + data-ext attributes
  const colMatches = html.matchAll(
    /data-hotlink=["']([a-zA-Z0-9_-]+)["'][^>]*data-name=["']([^"']+)["'][^>]*data-ext=["']([a-zA-Z0-9]+)["']/gi
  );
  for (const m of colMatches) {
    const url = `https://i.postimg.cc/${m[1]}/${m[2]}.${m[3]}`;
    if (!seen.has(url)) {
      seen.add(url);
      items.push({ url, caption: m[2].replace(/[-_]+/g, ' ') });
    }
  }

  if (items.length > 0) {
    return items;
  }

  // 3. Fallback: resolve individual postimg.cc/<id> item pages for og:image
  const itemPageMatches = html.matchAll(
    /href=["'](https:\/\/postimg\.cc\/(?!gallery\/|login|signup|faq|terms|privacy)[a-zA-Z0-9]{6,12})["']/gi
  );
  const itemPages = Array.from(new Set(Array.from(itemPageMatches, m => m[1]))).slice(0, 24);
  if (itemPages.length > 0) {
    const resolved = await Promise.all(itemPages.map(p => resolvePostimagesItemPage(p)));
    for (const imgUrl of resolved) {
      if (imgUrl && !seen.has(imgUrl)) {
        seen.add(imgUrl);
        items.push({ url: imgUrl });
      }
    }
  }

  return items;
}

async function fetchAlbumFeedPhotos(albumUrl: string): Promise<PlayerDuelPhoto[]> {
  if (!isSafePublicHttpsUrl(albumUrl)) return [];

  // Direct single Postimages image URL support
  if (/^https:\/\/(?:i|s\d+)\.postimg\.cc\/.+\.(?:jpe?g|png|webp)(?:\?.*)?$/i.test(albumUrl)) {
    return [
      {
        id: `custom_${Buffer.from(albumUrl).toString('base64').slice(-10)}`,
        url: albumUrl,
        caption: 'Current Season Matchday Spotlight',
        competition: 'Featured Matchday',
        source: 'custom',
      },
    ];
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(albumUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; kickedge-MediaBot/1.0)',
        Accept: 'text/html,application/json,text/plain;q=0.9',
      },
    });
    if (!res.ok) return [];
    const body = await res.text();
    const contentType = res.headers.get('content-type') || '';

    let extractedItems: ParsedPostimagesItem[] = [];
    if (contentType.includes('application/json') || body.trim().startsWith('[') || body.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(body) as unknown;
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray((parsed as { images?: unknown[] })?.images)
          ? (parsed as { images: unknown[] }).images
          : [];
        extractedItems = list
          .map(item =>
            typeof item === 'string'
              ? { url: item }
              : typeof (item as { url?: unknown })?.url === 'string'
              ? { url: String((item as { url: string }).url) }
              : { url: '' }
          )
          .filter(it => /^https:\/\/.+\.(?:jpe?g|png|webp)(?:\?.*)?$/i.test(it.url));
      } catch {
        extractedItems = [];
      }
    } else if (
      albumUrl.includes('gist.githubusercontent.com') ||
      albumUrl.includes('raw.githubusercontent.com') ||
      albumUrl.includes('pastebin.com/raw')
    ) {
      extractedItems = body
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(u => /^https:\/\/.+\.(?:jpe?g|png|webp)(?:\?.*)?$/i.test(u))
        .map(url => ({ url }));
    } else {
      extractedItems = await extractPostimagesItemsFromHtml(body);
    }

    return extractedItems.slice(0, 60).map((item, idx) => ({
      id: `custom_${Buffer.from(item.url).toString('base64').slice(-10)}_${idx}`,
      url: item.url,
      caption: item.caption || 'Current Season Matchday Spotlight',
      competition: 'Featured Matchday',
      source: 'custom',
      width: item.width,
      height: item.height,
    }));
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

function blendPhotoPools(
  customPhotos: PlayerDuelPhoto[],
  apiPhotos: PlayerDuelPhoto[]
): PlayerDuelPhoto[] {
  const seenUrls = new Set<string>();
  const dedupe = (items: PlayerDuelPhoto[]) =>
    items.filter(item => {
      if (!item.url || seenUrls.has(item.url)) return false;
      seenUrls.add(item.url);
      return true;
    });

  const cleanCustom = shuffleArray(dedupe(customPhotos));
  const cleanApi = shuffleArray(dedupe(apiPhotos.length > 0 ? apiPhotos : PLAYER_DUEL_PHOTOS));

  // Interleave user-hosted photos with live current-season ESPN photos so both rotate seamlessly
  const blended: PlayerDuelPhoto[] = [];
  const maxLen = Math.max(cleanCustom.length, cleanApi.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < cleanCustom.length) blended.push(cleanCustom[i]);
    if (i < cleanApi.length) blended.push(cleanApi[i]);
  }

  return blended.length > 0 ? blended : [...PLAYER_DUEL_PHOTOS];
}

export async function getCombinedDuelPhotos(forceRefresh = false): Promise<{
  photos: PlayerDuelPhoto[];
  liveApiCount: number;
  customCount: number;
  curatedCount: number;
}> {
  const now = Date.now();

  if (!forceRefresh && memoryPhotoCache && now - memoryPhotoCache.timestamp < PHOTO_CACHE_TTL_MS) {
    return {
      photos: shuffleArray(memoryPhotoCache.photos),
      liveApiCount: memoryPhotoCache.liveApiCount,
      customCount: memoryPhotoCache.customCount,
      curatedCount: PLAYER_DUEL_PHOTOS.length,
    };
  }

  const albumUrls = getConfiguredAlbumUrls();
  const [customBatches, espnPhotos] = await Promise.all([
    Promise.all(albumUrls.map(url => fetchAlbumFeedPhotos(url))),
    fetchEspnNewsPhotos(),
  ]);

  const customPhotos = customBatches.flat();
  const blended = blendPhotoPools(customPhotos, espnPhotos);

  if (customPhotos.length > 0 || espnPhotos.length > 0) {
    memoryPhotoCache = {
      timestamp: now,
      photos: blended,
      customCount: customPhotos.length,
      liveApiCount: espnPhotos.length,
    };
  }

  return {
    photos: blended,
    liveApiCount: espnPhotos.length,
    customCount: customPhotos.length,
    curatedCount: PLAYER_DUEL_PHOTOS.length,
  };
}

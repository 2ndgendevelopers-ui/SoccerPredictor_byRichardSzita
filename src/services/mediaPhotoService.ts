import type { PlayerDuelPhoto } from '../utils/teamMedia.ts';
import { PLAYER_DUEL_PHOTOS } from '../utils/teamMedia.ts';

interface CachedPhotoPool {
  timestamp: number;
  photos: PlayerDuelPhoto[];
}

const PHOTO_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes cache
let memoryPhotoCache: CachedPhotoPool | null = null;

const ESPN_LEAGUE_FEEDS = [
  { slug: 'eng.1', label: 'Premier League' },
  { slug: 'uefa.champions', label: 'UEFA Champions League' },
  { slug: 'esp.1', label: 'La Liga' },
  { slug: 'ita.1', label: 'Serie A' },
  { slug: 'ger.1', label: 'Bundesliga' },
  { slug: 'fra.1', label: 'Ligue 1' },
];

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function fetchEspnNewsPhotos(): Promise<PlayerDuelPhoto[]> {
  const results: PlayerDuelPhoto[] = [];

  await Promise.all(
    ESPN_LEAGUE_FEEDS.map(async feed => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/${feed.slug}/news?limit=10`,
          {
            signal: controller.signal,
            headers: { 'User-Agent': 'SoccerPredictor-MediaHub/2.0' },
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
              (img.width ?? 0) >= 900
            ) {
              results.push({
                id: `espn_${feed.slug}_${Buffer.from(img.url).toString('base64').slice(-10)}`,
                url: img.url,
                caption: (img.caption || article.headline || `${feed.label} Matchday`).slice(0, 90),
                competition: feed.label,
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

async function fetchWikimediaDuelPhotos(): Promise<PlayerDuelPhoto[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const url =
      'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=%22association+football%22+match+OR+duel+OR+dribbling&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1280&format=json';
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'SoccerPredictor-MediaHub/2.0' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid: number;
            title?: string;
            imageinfo?: Array<{
              thumburl?: string;
              url?: string;
              mime?: string;
              width?: number;
              height?: number;
            }>;
          }
        >;
      };
    };

    const out: PlayerDuelPhoto[] = [];
    for (const page of Object.values(data.query?.pages || {})) {
      const info = page.imageinfo?.[0];
      const imgUrl = info?.thumburl || info?.url;
      if (
        imgUrl &&
        info?.mime === 'image/jpeg' &&
        (info.width ?? 0) >= 900 &&
        !String(page.title || '').toLowerCase().includes('basketball')
      ) {
        const cleanTitle = String(page.title || 'Matchday Action')
          .replace(/^File:/i, '')
          .replace(/\.[a-z]+$/i, '')
          .replace(/_/g, ' ')
          .slice(0, 70);
        out.push({
          id: `wiki_${page.pageid}`,
          url: imgUrl,
          caption: cleanTitle,
          competition: 'Google / Wikimedia Sports',
        });
      }
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

export async function getCombinedDuelPhotos(forceRefresh = false): Promise<{
  photos: PlayerDuelPhoto[];
  liveApiCount: number;
  curatedCount: number;
}> {
  const now = Date.now();
  let apiPhotos: PlayerDuelPhoto[] = [];

  if (!forceRefresh && memoryPhotoCache && now - memoryPhotoCache.timestamp < PHOTO_CACHE_TTL_MS) {
    apiPhotos = memoryPhotoCache.photos;
  } else {
    const [espnPhotos, wikiPhotos] = await Promise.all([
      fetchEspnNewsPhotos(),
      fetchWikimediaDuelPhotos(),
    ]);
    apiPhotos = [...espnPhotos, ...wikiPhotos];
    if (apiPhotos.length > 0) {
      memoryPhotoCache = { timestamp: now, photos: apiPhotos };
    }
  }

  // Merge Google/Wikimedia curated pool + live ESPN/Wikimedia API pull, deduplicating by URL
  const seenUrls = new Set<string>();
  const combined: PlayerDuelPhoto[] = [];

  for (const photo of [...apiPhotos, ...PLAYER_DUEL_PHOTOS]) {
    if (!seenUrls.has(photo.url)) {
      seenUrls.add(photo.url);
      combined.push(photo);
    }
  }

  return {
    photos: shuffleArray(combined),
    liveApiCount: apiPhotos.length,
    curatedCount: PLAYER_DUEL_PHOTOS.length,
  };
}

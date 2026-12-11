import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Calendar } from 'lucide-react';
import type { Match, PosterFixture, PosterAspectRatio } from '../types/predictor';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';
import {
  PLAYER_DUEL_PHOTOS,
  formatLeagueDisplayName,
  type PlayerDuelPhoto,
} from '../utils/teamMedia';
import { PosterSkeleton } from './SkeletonLoaders';

interface PreMatchPosterHeroProps {
  initialFixtures?: PosterFixture[];
  onSelectFixtureToBet?: (matchId: string) => void;
  onOpenFixture?: (fixture: PosterFixture) => void;
}

export function resolveMatchFromPosterFixture(fixture: PosterFixture, pool: Match[]): Match {
  const byId = pool.find(m => m.id === fixture.id);
  if (byId) return byId;

  const homeNorm = fixture.homeTeam.name.trim().toLowerCase();
  const awayNorm = fixture.awayTeam.name.trim().toLowerCase();
  const byTeamsAndDate = pool.find(
    m =>
      m.date === fixture.dateStr &&
      (m.homeTeam.toLowerCase() === homeNorm ||
        m.homeTeam.toLowerCase().includes(homeNorm) ||
        homeNorm.includes(m.homeTeam.toLowerCase())) &&
      (m.awayTeam.toLowerCase() === awayNorm ||
        m.awayTeam.toLowerCase().includes(awayNorm) ||
        awayNorm.includes(m.awayTeam.toLowerCase()))
  );
  if (byTeamsAndDate) return byTeamsAndDate;

  const homeP = fixture.probabilities.homeWin || 34;
  const drawP = fixture.probabilities.draw || 33;
  const awayP = fixture.probabilities.awayWin || 33;
  const hRounded = Math.round(fixture.homeGoalsPred ?? 1);
  const aRounded = Math.round(fixture.awayGoalsPred ?? 1);
  const outcomePred = homeP >= awayP && homeP >= drawP ? 1 : awayP >= homeP && awayP >= drawP ? 3 : 2;

  return {
    id: fixture.id,
    date: fixture.dateStr,
    league: fixture.competition.name,
    homeTeam: fixture.homeTeam.name,
    awayTeam: fixture.awayTeam.name,
    homeGoalsPred: fixture.homeGoalsPred ?? 1.4,
    awayGoalsPred: fixture.awayGoalsPred ?? 1.1,
    scorePred1: `${hRounded}-${aRounded}`,
    scorePred2: `${Math.max(0, hRounded)}-${Math.max(0, aRounded)}`,
    homeGoalsPredRounded: hRounded,
    awayGoalsPredRounded: aRounded,
    outcomePred,
    realHomeGoals: null,
    realAwayGoals: null,
    realScore: null,
    status: fixture.status === 'FINISHED' ? 'FINISHED' : 'UPCOMING',
    matchState:
      fixture.status === 'IN_PLAY' ? 'in' : fixture.status === 'FINISHED' ? 'post' : 'pre',
    kickoffIso: fixture.utcDate,
    venue: fixture.venue,
    odds: fixture.odds ?? {
      home: Number((100 / Math.max(10, homeP) * 0.94).toFixed(2)),
      draw: Number((100 / Math.max(10, drawP) * 0.94).toFixed(2)),
      away: Number((100 / Math.max(10, awayP) * 0.94).toFixed(2)),
    },
    probabilities: fixture.probabilities,
  };
}

function formatLocalizedKickoff(utcIso: string): {
  dateFormatted: string;
  timeFormatted: string;
  tzAbbreviation: string;
} {
  try {
    const d = new Date(utcIso);
    if (isNaN(d.getTime())) {
      return {
        dateFormatted: 'Upcoming Matchday',
        timeFormatted: '19:00',
        tzAbbreviation: 'LOCAL',
      };
    }

    const userTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

    const dateOptions: Intl.DateTimeFormatOptions = {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: userTimezone,
    };
    const timeOptions: Intl.DateTimeFormatOptions = {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: userTimezone,
      timeZoneName: 'short',
    };

    const dateFormatted = new Intl.DateTimeFormat(undefined, dateOptions).format(d);
    const timeFull = new Intl.DateTimeFormat(undefined, timeOptions).format(d);

    const parts = timeFull.split(' ');
    const timeFormatted = parts[0] || '19:00';
    const tzAbbreviation = parts.slice(1).join(' ') || userTimezone.split('/').pop() || 'LOCAL';

    return {
      dateFormatted,
      timeFormatted,
      tzAbbreviation,
    };
  } catch {
    return {
      dateFormatted: 'Matchday',
      timeFormatted: '19:00',
      tzAbbreviation: 'LOCAL',
    };
  }
}

export const PreMatchPosterHero: React.FC<PreMatchPosterHeroProps> = ({
  initialFixtures,
  onSelectFixtureToBet,
  onOpenFixture,
}) => {
  const hasPreloaded = Array.isArray(initialFixtures) && initialFixtures.length > 0;
  const [fixtures, setFixtures] = useState<PosterFixture[]>(() =>
    hasPreloaded ? initialFixtures : []
  );
  const [duelPhotos, setDuelPhotos] = useState<PlayerDuelPhoto[]>(() => PLAYER_DUEL_PHOTOS);
  const [portraitMap, setPortraitMap] = useState<Record<string, boolean>>({});
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [aspectRatio] = useState<PosterAspectRatio>('16:9');
  const [isLoading, setIsLoading] = useState<boolean>(!hasPreloaded);
  const [isPaused, setIsPaused] = useState<boolean>(false);

  const posterCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (Array.isArray(initialFixtures) && initialFixtures.length > 0) {
      setFixtures(initialFixtures);
      setIsLoading(false);
    }
  }, [initialFixtures]);

  useEffect(() => {
    let isMounted = true;
    async function loadMediaPhotos() {
      try {
        const res = await fetch('/api/media/duel-photos');
        if (!res.ok) return;
        const data = (await res.json()) as { photos?: PlayerDuelPhoto[] };
        if (isMounted && Array.isArray(data.photos) && data.photos.length > 0) {
          setDuelPhotos(data.photos);
        }
      } catch {
        // Keep current-season fallback pool if offline
      }
    }
    void loadMediaPhotos();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (hasPreloaded) return;
    let isMounted = true;
    async function loadFixtures() {
      setIsLoading(true);
      try {
        const res = await fetch('/api/posters/upcoming');
        if (res.ok) {
          const data = await res.json();
          if (isMounted && Array.isArray(data.fixtures) && data.fixtures.length > 0) {
            setFixtures(data.fixtures);
          }
        }
      } catch (err) {
        console.warn('Failed to load upcoming poster fixtures:', err);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }
    void loadFixtures();
    return () => {
      isMounted = false;
    };
  }, [hasPreloaded]);

  const activeFixture = useMemo(() => {
    if (fixtures.length === 0) return null;
    return fixtures[selectedIdx] || fixtures[0];
  }, [fixtures, selectedIdx]);

  useEffect(() => {
    if (fixtures.length <= 1 || isPaused) return;
    const autoRotate = setInterval(() => {
      setSelectedIdx(prev => (prev + 1) % fixtures.length);
    }, 3000);
    return () => clearInterval(autoRotate);
  }, [fixtures.length, isPaused]);

  const timingInfo = useMemo(() => {
    if (!activeFixture?.utcDate) {
      return {
        dateFormatted: 'Upcoming',
        timeFormatted: '19:00',
        tzAbbreviation: 'LOCAL',
      };
    }
    return formatLocalizedKickoff(activeFixture.utcDate);
  }, [activeFixture?.utcDate]);

  const activePhotoPool = duelPhotos.length > 0 ? duelPhotos : PLAYER_DUEL_PHOTOS;
  const currentDuelPhoto =
    activePhotoPool[selectedIdx % activePhotoPool.length] || PLAYER_DUEL_PHOTOS[0];
  const [morphState, setMorphState] = useState<{
    current: PlayerDuelPhoto;
    prev: PlayerDuelPhoto | null;
  }>({
    current: currentDuelPhoto,
    prev: null,
  });

  useEffect(() => {
    setMorphState(prevState => {
      if (prevState.current.url === currentDuelPhoto.url) return prevState;
      return {
        current: currentDuelPhoto,
        prev: prevState.current,
      };
    });
  }, [currentDuelPhoto]);

  useEffect(() => {
    if (!morphState.prev) return;
    const timer = setTimeout(() => {
      setMorphState(s => (s.prev ? { ...s, prev: null } : s));
    }, 980);
    return () => clearTimeout(timer);
  }, [morphState.current.url, morphState.prev]);

  useEffect(() => {
    const nextPhoto = activePhotoPool[(selectedIdx + 1) % activePhotoPool.length];
    if (!nextPhoto?.url) return;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.src = nextPhoto.url;
  }, [selectedIdx, activePhotoPool]);

  const handlePhotoLoad = (url: string, e: React.SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = e.currentTarget;
    if (!naturalWidth || !naturalHeight) return;
    const isPortraitOrSquare = naturalHeight >= naturalWidth * 0.9;
    setPortraitMap(prev =>
      prev[url] === isPortraitOrSquare ? prev : { ...prev, [url]: isPortraitOrSquare }
    );
  };

  const renderAdaptiveSlide = (
    photo: PlayerDuelPhoto,
    altText: string,
    animClass: string,
    isHidden = false
  ) => {
    const url = photo.url;
    const metaPortrait =
      photo.width && photo.height ? photo.height >= photo.width * 0.9 : undefined;
    const isPortrait = portraitMap[url] ?? metaPortrait ?? false;

    if (isPortrait) {
      return (
        <div
          key={`${isHidden ? 'out-' : 'in-'}${url}`}
          aria-hidden={isHidden || undefined}
          className={`absolute inset-0 overflow-hidden pointer-events-none will-change-[transform,opacity,filter] ${animClass}`}
        >
          {/* Ambient blurred 16:9 backdrop fills edges cleanly for vertical/portrait photos */}
          <img
            src={url}
            alt=""
            aria-hidden="true"
            decoding="async"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover object-center scale-115 blur-xl brightness-75 opacity-85"
          />
          {/* Untouched vertical photo centered cleanly with soft feathered sides */}
          <img
            src={url}
            alt={altText}
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={e => handlePhotoLoad(url, e)}
            style={{
              maskImage: 'linear-gradient(to right, transparent 0%, black 16%, black 84%, transparent 100%)',
              WebkitMaskImage:
                'linear-gradient(to right, transparent 0%, black 16%, black 84%, transparent 100%)',
            }}
            className="relative z-[1] h-full w-auto max-w-[78%] mx-auto object-contain object-top opacity-95"
          />
        </div>
      );
    }

    return (
      <img
        key={`${isHidden ? 'out-' : 'in-'}${url}`}
        src={url}
        alt={altText}
        aria-hidden={isHidden || undefined}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={e => handlePhotoLoad(url, e)}
        className={`absolute inset-0 w-full h-full object-cover object-[center_24%] opacity-80 pointer-events-none will-change-[transform,opacity,filter] ${animClass}`}
      />
    );
  };

  const isTodayHero = activeFixture?.dateStr === new Date().toISOString().slice(0, 10);
  const visibleDots = Math.min(fixtures.length, 6);

  return (
    <div className="space-y-2.5 animate-flat-reveal">
      {isLoading ? (
        <PosterSkeleton aspectRatio={aspectRatio} />
      ) : !activeFixture ? (
        <div className="w-full h-56 rounded-[24px] bg-white border border-[#ECEEF2] flex items-center justify-center text-xs text-[#7A7F87]">
          No upcoming fixture available for spotlight.
        </div>
      ) : (
        <div
          ref={posterCardRef}
          role={onOpenFixture ? 'button' : undefined}
          tabIndex={onOpenFixture ? 0 : undefined}
          onClick={() => {
            if (!activeFixture) return;
            onOpenFixture?.(activeFixture);
            onSelectFixtureToBet?.(activeFixture.id);
          }}
          onKeyDown={e => {
            if (!onOpenFixture || !activeFixture) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenFixture(activeFixture);
              onSelectFixtureToBet?.(activeFixture.id);
            }
          }}
          onPointerEnter={e => {
            if (e.pointerType === 'mouse') setIsPaused(true);
          }}
          onPointerLeave={e => {
            if (e.pointerType === 'mouse') setIsPaused(false);
          }}
          className={`relative w-full overflow-hidden rounded-[24px] bg-[#111315] shadow-[0_14px_34px_rgba(17,18,20,0.16)] transition-all duration-200 flex flex-col justify-between ${
            onOpenFixture ? 'cursor-pointer' : ''
          } min-h-[210px] sm:min-h-[245px]`}
        >
          {/* Stadium / Player Duel Backdrop with Morph Transition & Vertical-to-16:9 Adaptive Framing */}
          {morphState.prev &&
            morphState.prev.url !== morphState.current.url &&
            renderAdaptiveSlide(morphState.prev, '', 'animate-spotlight-morph-out', true)}
          {renderAdaptiveSlide(
            morphState.current,
            'Matchday Spotlight',
            morphState.prev ? 'animate-spotlight-morph-in' : '',
            false
          )}

          {/* Charcoal Scrim + Diagonal Electric-Lime Graphic Streaks (Matches Screen 1 Hero Card) */}
          <div
            className="absolute inset-0 bg-gradient-to-tr from-[#0B0C0E]/82 via-[#111315]/48 to-[#111315]/22"
            aria-hidden="true"
          />
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                'linear-gradient(122deg, rgba(214, 250, 59, 0.28) 0%, transparent 28%, transparent 74%, rgba(214, 250, 59, 0.34) 100%)',
            }}
            aria-hidden="true"
          />

          {/* Top Bar: League Logo on Left, Coral TODAY Pill in Center/Right */}
          <div className="relative z-10 px-4 sm:px-5 pt-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <LeagueEmblem league={activeFixture.competition.name} size="sm" />
              <span className="text-xs font-bold text-white/95 truncate">
                {formatLeagueDisplayName(activeFixture.competition.name)}
              </span>
            </div>

            <span
              className={`px-2.5 py-0.5 rounded-md font-mono text-[10px] font-extrabold uppercase tracking-wider shrink-0 shadow-xs ${
                isTodayHero
                  ? 'bg-[#EF4444] text-white'
                  : 'bg-[#D6FA3B] text-[#111214]'
              }`}
            >
              {isTodayHero ? 'TODAY' : 'FEATURED'}
            </span>
          </div>

          {/* Center Derby Matchup Graphics */}
          <div className="relative z-10 px-4 sm:px-6 py-3 my-auto flex items-center justify-center">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center w-full max-w-lg gap-3">
              {/* Home Club */}
              <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
                <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full p-1.5 bg-[#1B1D21]/90 border border-white/20 flex items-center justify-center shadow-lg overflow-hidden">
                  {activeFixture.homeTeam.crest ? (
                    <img
                      src={activeFixture.homeTeam.crest}
                      alt={activeFixture.homeTeam.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <ClubCrest name={activeFixture.homeTeam.name} size="md" variant="home" onLight={false} />
                  )}
                </div>
                <h3 className="font-sport text-sm sm:text-base font-extrabold text-white tracking-tight leading-tight line-clamp-1">
                  {activeFixture.homeTeam.shortName || activeFixture.homeTeam.name}
                </h3>
              </div>

              {/* Center VS & Kickoff */}
              <div className="flex flex-col items-center justify-center text-center gap-0.5 px-1">
                <span className="font-sport text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                  VS
                </span>
                <span className="text-[11px] font-mono font-bold text-[#D6FA3B] tabular-nums whitespace-nowrap">
                  {timingInfo.timeFormatted} {timingInfo.tzAbbreviation}
                </span>
              </div>

              {/* Away Club */}
              <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
                <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full p-1.5 bg-[#1B1D21]/90 border border-white/20 flex items-center justify-center shadow-lg overflow-hidden">
                  {activeFixture.awayTeam.crest ? (
                    <img
                      src={activeFixture.awayTeam.crest}
                      alt={activeFixture.awayTeam.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <ClubCrest name={activeFixture.awayTeam.name} size="md" variant="away" onLight={false} />
                  )}
                </div>
                <h3 className="font-sport text-sm sm:text-base font-extrabold text-white tracking-tight leading-tight line-clamp-1">
                  {activeFixture.awayTeam.shortName || activeFixture.awayTeam.name}
                </h3>
              </div>
            </div>
          </div>

          {/* Bottom Strip: Mini Match Info on Left + Electric-Lime Pill CTA on Right (Exact Screen 1 Placement) */}
          <div className="relative z-10 px-4 sm:px-5 pb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex items-center -space-x-1.5 shrink-0">
                <ClubCrest name={activeFixture.homeTeam.name} size="xs" variant="home" onLight={false} />
                <ClubCrest name={activeFixture.awayTeam.name} size="xs" variant="away" onLight={false} />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1 text-[10px] font-mono text-white/80 truncate">
                  <Calendar className="w-3 h-3 text-[#D6FA3B] shrink-0" />
                  <span className="truncate">{timingInfo.dateFormatted}</span>
                </div>
              </div>
            </div>

            <span className="px-4 py-2 rounded-full bg-[#D6FA3B] text-[#111214] font-sport text-xs font-extrabold shrink-0 shadow-[0_4px_14px_rgba(214,250,59,0.35)]">
              View Picks
            </span>
          </div>
        </div>
      )}

      {/* Minimal Sleek Carousel Indicators */}
      {fixtures.length > 1 && (
        <div className="flex items-center justify-center px-1">
          <div className="flex items-center gap-1.5" role="tablist" aria-label="Spotlight selector">
            {Array.from({ length: visibleDots }).map((_, idx) => {
              const active = selectedIdx % visibleDots === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`Spotlight ${idx + 1}`}
                  onClick={() => setSelectedIdx(idx)}
                  className={`h-1.5 rounded-full transition-all cursor-pointer ${
                    active ? 'w-6 bg-[#111214]' : 'w-1.5 bg-[#D0D5DD]'
                  }`}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

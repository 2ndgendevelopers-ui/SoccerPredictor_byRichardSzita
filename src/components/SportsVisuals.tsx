import React, { useState, useEffect, useCallback } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import type { Match } from '../types/predictor';
import {
  getTeamCrestUrl,
  getTeamShortCode,
  getLeagueLogoUrl,
  PLAYER_DUEL_PHOTOS,
  type PlayerDuelPhoto,
} from '../utils/teamMedia';
import { DuelShowcaseSkeleton } from './SkeletonLoaders';

export const MASCOT_ICON_SRC =
  '/assets/aistudio/Mascot_App_Icon_by_Dmitri_Litvinov_on_Dribbble_656e9a19.jpeg';

interface MascotIconProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const MascotIcon: React.FC<MascotIconProps> = ({ size = 'md', className = '' }) => {
  const dims =
    size === 'lg' ? 'w-14 h-14 rounded-2xl' : size === 'sm' ? 'w-8 h-8 rounded-lg' : 'w-10 h-10 rounded-xl';

  return (
    <div
      className={`${dims} overflow-hidden bg-[#EDEDED] border border-white/15 shrink-0 relative select-none ${className}`}
    >
      <img
        src={MASCOT_ICON_SRC}
        alt="App Mascot Icon"
        loading="eager"
        className="w-full h-full object-cover scale-[1.48]"
        referrerPolicy="no-referrer"
      />
    </div>
  );
};

interface ClubCrestProps {
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  variant?: 'home' | 'away';
  onLight?: boolean;
}

export const ClubCrest: React.FC<ClubCrestProps> = ({
  name,
  size = 'md',
  variant = 'home',
  onLight = false,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const crestUrl = getTeamCrestUrl(name);
  const code = getTeamShortCode(name).slice(0, 3);

  const dims =
    size === '2xl'
      ? 'w-20 h-20 sm:w-[88px] sm:h-[88px] text-base'
      : size === 'xl'
      ? 'w-[72px] h-[72px] sm:w-20 sm:h-20 text-sm'
      : size === 'lg'
      ? 'w-14 h-14 sm:w-16 sm:h-16 text-xs'
      : size === 'sm'
      ? 'w-10 h-10 text-[10px]'
      : size === 'xs'
      ? 'w-8 h-8 text-[9px]'
      : 'w-12 h-12 text-xs';

  const pad =
    size === 'xs'
      ? 'p-0.5'
      : size === 'sm'
      ? 'p-1'
      : size === '2xl' || size === 'xl'
      ? 'p-1'
      : 'p-1.5';

  if (crestUrl && !imgFailed) {
    return (
      <div
        className={`${dims} ${pad} relative rounded-full shrink-0 inline-flex items-center justify-center overflow-hidden select-none ${
          onLight
            ? 'bg-white/95 border border-black/15 shadow-[0_6px_16px_rgba(0,0,0,0.14)]'
            : 'bg-[#1D2218] border border-white/15 shadow-[0_6px_16px_rgba(0,0,0,0.35)]'
        }`}
      >
        {!imgLoaded && (
          <span
            className="absolute inset-0 rounded-full skeleton-shimmer"
            aria-hidden="true"
          />
        )}
        <img
          src={crestUrl}
          alt={`${name} crest`}
          loading="eager"
          referrerPolicy="no-referrer"
          onLoad={() => setImgLoaded(true)}
          onError={() => setImgFailed(true)}
          className={`relative z-10 w-full h-full object-contain transition-opacity duration-200 ${
            imgLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>
    );
  }

  return (
    <div
      className={`${dims} relative shrink-0 inline-flex items-center justify-center rounded-full select-none border ${
        onLight
          ? 'bg-[#0A0C08] text-[#AEFF00] border-black/20'
          : variant === 'home'
          ? 'bg-[#1E2419] text-[#AEFF00] border-[#AEFF00]/40'
          : 'bg-[#1E2419] text-white border-white/20'
      }`}
      aria-hidden="true"
    >
      <span className="font-sport font-extrabold tracking-wide">{code}</span>
    </div>
  );
};

interface LeagueEmblemProps {
  league: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export const LeagueEmblem: React.FC<LeagueEmblemProps> = ({ league, size = 'sm' }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const logoUrl = getLeagueLogoUrl(league);
  const dims =
    size === 'xl'
      ? 'w-10 h-10 p-1.5'
      : size === 'lg'
      ? 'w-8 h-8 p-1'
      : size === 'md'
      ? 'w-7 h-7 p-1'
      : 'w-6 h-6 p-0.5';

  if (!logoUrl || imgFailed) {
    return (
      <span className={`${dims} rounded-full bg-white text-[#0A0C08] inline-flex items-center justify-center font-bold text-[10px] shrink-0`}>
        {league.slice(0, 2).toUpperCase()}
      </span>
    );
  }

  return (
    <span className={`${dims} relative rounded-full bg-white inline-flex items-center justify-center overflow-hidden shrink-0 shadow-sm`}>
      {!imgLoaded && (
        <span className="absolute inset-0 rounded-full skeleton-shimmer" aria-hidden="true" />
      )}
      <img
        src={logoUrl}
        alt={league}
        loading="eager"
        referrerPolicy="no-referrer"
        onLoad={() => setImgLoaded(true)}
        onError={() => setImgFailed(true)}
        className={`relative z-10 w-full h-full object-contain transition-opacity duration-200 ${
          imgLoaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </span>
  );
};

interface LiveDuelShowcaseProps {
  match: Match | null;
  variant?: 'desktop' | 'mobile';
  onOpenMatch?: (match: Match) => void;
  onQuickPick?: (match: Match) => void;
}

export const LiveDuelShowcase: React.FC<LiveDuelShowcaseProps> = ({
  match,
  variant = 'desktop',
  onOpenMatch,
  onQuickPick,
}) => {
  const [photos, setPhotos] = useState<PlayerDuelPhoto[]>(() => {
    // Start immediately with a randomized ordering of the curated pool
    return [...PLAYER_DUEL_PHOTOS].sort(() => Math.random() - 0.5);
  });
  const [photoIdx, setPhotoIdx] = useState<number>(0);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [imgErrorMap, setImgErrorMap] = useState<Record<string, boolean>>({});
  const [imgLoadedMap, setImgLoadedMap] = useState<Record<string, boolean>>({});

  const fetchLivePhotos = useCallback(async (forceRefresh = false) => {
    setIsRefreshing(true);
    try {
      const res = await fetch(`/api/media/duel-photos${forceRefresh ? '?refresh=true' : ''}`);
      if (res.ok) {
        const data = (await res.json()) as { photos?: PlayerDuelPhoto[] };
        if (Array.isArray(data.photos) && data.photos.length > 0) {
          setPhotos(data.photos);
          if (forceRefresh) setPhotoIdx(0);
        }
      }
    } catch {
      // Keep local curated pool if API request fails
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  // Merge live API photo pull on mount
  useEffect(() => {
    void fetchLivePhotos(false);
  }, [fetchLivePhotos]);

  // Preload next 2 photos in pool for instant zero-lag transitions
  useEffect(() => {
    if (photos.length <= 1) return;
    [1, 2].forEach(offset => {
      const target = photos[(photoIdx + offset) % photos.length];
      if (target?.url) {
        const preload = new Image();
        preload.referrerPolicy = 'no-referrer';
        preload.src = target.url;
      }
    });
  }, [photoIdx, photos]);

  // Auto-advance switching images
  useEffect(() => {
    if (photos.length <= 1) return;
    const timer = setInterval(() => {
      setPhotoIdx(prev => (prev + 1) % photos.length);
    }, 5500);
    return () => clearInterval(timer);
  }, [photos.length]);

  if (!match) return null;

  const currentPhoto = photos[photoIdx % photos.length] || PLAYER_DUEL_PHOTOS[0];
  const photoBroken = imgErrorMap[currentPhoto.id];
  const photoLoaded = Boolean(imgLoadedMap[currentPhoto.id]);

  return (
    <div
      className={`relative rounded-[26px] sm:rounded-[30px] overflow-hidden border border-[#2A3022] bg-[#12150E] flex flex-col justify-between shadow-2xl ${
        variant === 'mobile' ? 'min-h-[240px] max-h-[290px]' : 'min-h-[260px] max-h-[320px]'
      }`}
    >
      {/* Skeleton loader until active duel image finishes decoding */}
      {!photoBroken && !photoLoaded && <DuelShowcaseSkeleton />}

      {/* Background Player Duelling Photography (Live API + Google Curated Pool) */}
      {!photoBroken ? (
        <img
          key={currentPhoto.url}
          src={currentPhoto.url}
          alt={`${match.homeTeam} vs ${match.awayTeam} - ${currentPhoto.caption}`}
          loading="eager"
          referrerPolicy="no-referrer"
          onLoad={() => setImgLoadedMap(prev => ({ ...prev, [currentPhoto.id]: true }))}
          onError={() => {
            setImgErrorMap(prev => ({ ...prev, [currentPhoto.id]: true }));
            setPhotoIdx(prev => (prev + 1) % photos.length);
          }}
          className={`absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-500 ${
            photoLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-[#1C2611] via-[#0F140B] to-[#0A0C08]" />
      )}

      {/* Measured Contrast Scrim */}
      <div
        className="absolute inset-0 bg-gradient-to-t from-[#0A0C08] via-black/30 to-black/55"
        aria-hidden="true"
      />

      {/* Top Bar: Previous / Refresh & Next */}
      <div className="relative z-10 p-4 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setPhotoIdx(prev => (prev - 1 + photos.length) % photos.length)}
          aria-label="Previous match photo"
          className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:border-[#AEFF00] cursor-pointer active:scale-95 transition-all"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void fetchLivePhotos(true)}
            aria-label="Pull fresh action photos"
            title="Pull new action photos"
            className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:border-[#AEFF00] cursor-pointer active:scale-95 transition-all"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-[#AEFF00]' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setPhotoIdx(prev => (prev + 1) % photos.length)}
            aria-label="Next match photo"
            className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:border-[#AEFF00] cursor-pointer active:scale-95 transition-all"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

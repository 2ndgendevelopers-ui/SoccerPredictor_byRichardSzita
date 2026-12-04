import React, { useState, useEffect } from 'react';
import type { Match } from '../types/predictor';
import {
  getTeamCrestUrl,
  getTeamShortCode,
  getLeagueLogoUrl,
  PLAYER_DUEL_PHOTOS,
} from '../utils/teamMedia';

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
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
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
  const crestUrl = getTeamCrestUrl(name);
  const code = getTeamShortCode(name).slice(0, 3);

  const dims =
    size === 'xl'
      ? 'w-14 h-14 text-sm'
      : size === 'lg'
      ? 'w-12 h-12 text-xs'
      : size === 'sm'
      ? 'w-8 h-8 text-[10px]'
      : size === 'xs'
      ? 'w-6 h-6 text-[9px]'
      : 'w-10 h-10 text-xs';

  const pad = size === 'xs' ? 'p-0.5' : size === 'sm' ? 'p-1' : 'p-1.5';

  if (crestUrl && !imgFailed) {
    return (
      <div
        className={`${dims} ${pad} rounded-full shrink-0 inline-flex items-center justify-center overflow-hidden select-none ${
          onLight
            ? 'bg-white/95 border border-black/10 shadow-sm'
            : 'bg-[#1F241A] border border-white/10'
        }`}
      >
        <img
          src={crestUrl}
          alt={`${name} crest`}
          loading="eager"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-contain"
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
  size?: 'sm' | 'md';
}

export const LeagueEmblem: React.FC<LeagueEmblemProps> = ({ league, size = 'sm' }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const logoUrl = getLeagueLogoUrl(league);
  const dims = size === 'md' ? 'w-7 h-7 p-1' : 'w-5 h-5 p-0.5';

  if (!logoUrl || imgFailed) {
    return (
      <span className={`${dims} rounded-full bg-white text-[#0A0C08] inline-flex items-center justify-center font-bold text-[10px] shrink-0`}>
        {league.slice(0, 2).toUpperCase()}
      </span>
    );
  }

  return (
    <span className={`${dims} rounded-full bg-white inline-flex items-center justify-center overflow-hidden shrink-0`}>
      <img
        src={logoUrl}
        alt={league}
        loading="eager"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-full h-full object-contain"
      />
    </span>
  );
};

interface LiveDuelShowcaseProps {
  match: Match | null;
}

export const LiveDuelShowcase: React.FC<LiveDuelShowcaseProps> = ({ match }) => {
  const [photoIdx, setPhotoIdx] = useState<number>(0);
  const [imgErrorMap, setImgErrorMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!match) return;
    let hash = 0;
    for (let i = 0; i < match.id.length; i++) {
      hash = (hash * 31 + match.id.charCodeAt(i)) | 0;
    }
    setPhotoIdx(Math.abs(hash) % PLAYER_DUEL_PHOTOS.length);
  }, [match?.id]);

  useEffect(() => {
    const timer = setInterval(() => {
      setPhotoIdx(prev => (prev + 1) % PLAYER_DUEL_PHOTOS.length);
    }, 6500);
    return () => clearInterval(timer);
  }, []);

  if (!match) return null;

  const currentPhoto = PLAYER_DUEL_PHOTOS[photoIdx] || PLAYER_DUEL_PHOTOS[0];
  const photoBroken = imgErrorMap[currentPhoto.id];

  return (
    <div className="relative rounded-[30px] overflow-hidden border border-[#2A3022] bg-[#12150E] min-h-[430px] lg:min-h-[460px] flex flex-col justify-between shadow-2xl">
      {/* Background Player Duelling Photography */}
      {!photoBroken ? (
        <img
          src={currentPhoto.url}
          alt={`${match.homeTeam} vs ${match.awayTeam} - ${currentPhoto.caption}`}
          referrerPolicy="no-referrer"
          onError={() => setImgErrorMap(prev => ({ ...prev, [currentPhoto.id]: true }))}
          className="absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-500"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-[#1C2611] via-[#0F140B] to-[#0A0C08]" />
      )}

      {/* Measured Contrast Scrim */}
      <div
        className="absolute inset-0 bg-gradient-to-t from-[#0A0C08] via-black/35 to-black/55"
        aria-hidden="true"
      />
    </div>
  );
};

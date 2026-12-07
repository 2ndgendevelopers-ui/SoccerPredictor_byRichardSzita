import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Calendar,
  Clock,
  MapPin,
  ChevronLeft,
  ChevronRight,
  Trophy,
} from 'lucide-react';
import type { Match, PosterFixture, PosterAspectRatio } from '../types/predictor';
import { ClubCrest, LeagueEmblem } from './SportsVisuals';
import { PLAYER_DUEL_PHOTOS, formatLeagueDisplayName } from '../utils/teamMedia';
import { PosterSkeleton } from './SkeletonLoaders';

interface PreMatchPosterHeroProps {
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

// Format local kickoff time and timezone abbreviation using Intl.DateTimeFormat
function formatLocalizedKickoff(utcIso: string): {
  dateFormatted: string;
  timeFormatted: string;
  tzAbbreviation: string;
  fullLocalStr: string;
} {
  try {
    const d = new Date(utcIso);
    if (isNaN(d.getTime())) {
      return {
        dateFormatted: 'Upcoming Matchday',
        timeFormatted: '19:00',
        tzAbbreviation: 'LOCAL',
        fullLocalStr: 'Kickoff Soon',
      };
    }

    // Determine user's local timezone
    const userTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

    const dateOptions: Intl.DateTimeFormatOptions = {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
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

    // Extract timezone name e.g. "18:30 CAT" or "16:30 GMT"
    const parts = timeFull.split(' ');
    const timeFormatted = parts[0] || '19:00';
    const tzAbbreviation = parts.slice(1).join(' ') || userTimezone.split('/').pop() || 'LOCAL';

    return {
      dateFormatted,
      timeFormatted,
      tzAbbreviation,
      fullLocalStr: `${dateFormatted} · ${timeFormatted} ${tzAbbreviation}`,
    };
  } catch {
    return {
      dateFormatted: 'Matchday',
      timeFormatted: '19:00',
      tzAbbreviation: 'LOCAL',
      fullLocalStr: 'Kickoff Soon',
    };
  }
}

// Compute live countdown to kickoff
function computeCountdown(utcIso: string): {
  text: string;
  isLive: boolean;
  isPast: boolean;
} {
  const diff = new Date(utcIso).getTime() - Date.now();
  if (diff <= 0) {
    if (diff > -105 * 60 * 1000) {
      return { text: 'LIVE MATCHDAY', isLive: true, isPast: false };
    }
    return { text: 'KICKOFF COMPLETED', isLive: false, isPast: true };
  }

  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
  const minutes = Math.floor((diff / (1000 * 60)) % 60);

  if (days > 0) {
    return { text: `${days}d ${hours}h ${minutes}m to Kickoff`, isLive: false, isPast: false };
  }
  return { text: `${hours}h ${minutes}m to Kickoff`, isLive: false, isPast: false };
}

export const PreMatchPosterHero: React.FC<PreMatchPosterHeroProps> = ({
  onSelectFixtureToBet,
  onOpenFixture,
}) => {
  const [fixtures, setFixtures] = useState<PosterFixture[]>([]);
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [aspectRatio, setAspectRatio] = useState<PosterAspectRatio>('16:9');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [sourceNote, setSourceNote] = useState<string>('Football-Data.org API');
  const [countdownStr, setCountdownStr] = useState<string>('');
  const [isLiveNow, setIsLiveNow] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);

  const posterCardRef = useRef<HTMLDivElement | null>(null);

  // Fetch upcoming fixtures from server proxy (cached 12h)
  useEffect(() => {
    let isMounted = true;
    async function loadFixtures() {
      setIsLoading(true);
      try {
        const res = await fetch('/api/posters/upcoming');
        if (res.ok) {
          const data = await res.json();
          if (isMounted && Array.isArray(data.fixtures) && data.fixtures.length > 0) {
            setFixtures(data.fixtures);
            setSourceNote(
              data.fromCache
                ? `Football-Data.org (Cached ${data.cacheAgeHours}h ago)`
                : 'Football-Data.org API (Live 12h Cache)'
            );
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
  }, []);

  const activeFixture = useMemo(() => {
    if (fixtures.length === 0) return null;
    return fixtures[selectedIdx] || fixtures[0];
  }, [fixtures, selectedIdx]);

  // Automatically cycle through upcoming pre-match posters every 3 seconds
  useEffect(() => {
    if (fixtures.length <= 1 || isPaused) return;
    const autoRotate = setInterval(() => {
      setSelectedIdx(prev => (prev + 1) % fixtures.length);
    }, 3000);
    return () => clearInterval(autoRotate);
  }, [fixtures.length, selectedIdx, isPaused]);

  // Live countdown ticker
  useEffect(() => {
    if (!activeFixture?.utcDate) return;
    const updateCountdown = () => {
      const { text, isLive } = computeCountdown(activeFixture.utcDate);
      setCountdownStr(text);
      setIsLiveNow(isLive);
    };
    updateCountdown();
    const interval = setInterval(updateCountdown, 60000); // Update every minute
    return () => clearInterval(interval);
  }, [activeFixture?.utcDate]);

  const timingInfo = useMemo(() => {
    if (!activeFixture?.utcDate) {
      return {
        dateFormatted: 'Upcoming Matchday',
        timeFormatted: '19:00',
        tzAbbreviation: 'LOCAL',
        fullLocalStr: 'Kickoff Soon',
      };
    }
    return formatLocalizedKickoff(activeFixture.utcDate);
  }, [activeFixture?.utcDate]);

  // High-Resolution 2D Canvas Rasterizer for PNG Download
  const handleDownloadPoster = async () => {
    if (!activeFixture) return;
    setIsExporting(true);

    try {
      // Define canvas dimensions based on chosen aspect ratio
      const dimensions =
        aspectRatio === '9:16'
          ? { w: 1080, h: 1920 }
          : aspectRatio === '1:1'
          ? { w: 1200, h: 1200 }
          : { w: 1920, h: 1080 }; // 16:9

      const canvas = document.createElement('canvas');
      canvas.width = dimensions.w;
      canvas.height = dimensions.h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not create canvas context');

      // 1. Dark Stadium Canvas Background
      const bgGrad = ctx.createLinearGradient(0, 0, dimensions.w, dimensions.h);
      bgGrad.addColorStop(0, '#0E120A');
      bgGrad.addColorStop(0.5, '#161B11');
      bgGrad.addColorStop(1, '#080A06');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, dimensions.w, dimensions.h);

      // 2. Stadium Floodlight Beam / Atmospheric Radial Glow
      const beamGrad = ctx.createRadialGradient(
        dimensions.w * 0.5,
        dimensions.h * 0.35,
        20,
        dimensions.w * 0.5,
        dimensions.h * 0.35,
        dimensions.w * 0.6
      );
      beamGrad.addColorStop(0, 'rgba(174, 255, 0, 0.16)');
      beamGrad.addColorStop(0.5, 'rgba(174, 255, 0, 0.04)');
      beamGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = beamGrad;
      ctx.fillRect(0, 0, dimensions.w, dimensions.h);

      // 3. Electric Lime Border Framing
      ctx.strokeStyle = '#AEFF00';
      ctx.lineWidth = 6;
      ctx.strokeRect(30, 30, dimensions.w - 60, dimensions.h - 60);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(42, 42, dimensions.w - 84, dimensions.h - 84);

      // Helper function to safely draw image onto canvas
      const drawImageSafe = (
        src: string,
        x: number,
        y: number,
        w: number,
        h: number
      ): Promise<void> => {
        return new Promise(resolve => {
          if (!src) return resolve();
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            try {
              ctx.drawImage(img, x, y, w, h);
            } catch {
              // Ignore canvas drawing security error if un-taintable
            }
            resolve();
          };
          img.onerror = () => resolve();
          img.src = src;
        });
      };

      // Header Branding
      ctx.fillStyle = '#AEFF00';
      ctx.font = 'bold 28px "Chakra Petch", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        `${activeFixture.competition.name.toUpperCase()} · MATCHDAY ${activeFixture.matchday || 'CLASH'}`,
        dimensions.w / 2,
        dimensions.h * 0.12
      );

      ctx.fillStyle = '#8E9587';
      ctx.font = '600 22px "Chakra Petch", monospace';
      ctx.fillText('OFFICIAL PRE-MATCH FIXTURE POSTER', dimensions.w / 2, dimensions.h * 0.155);

      // Draw crests if available
      const crestSize = aspectRatio === '9:16' ? 220 : 200;
      const crestY = aspectRatio === '9:16' ? dimensions.h * 0.32 : dimensions.h * 0.38;

      const homeCrestX = dimensions.w * 0.25 - crestSize / 2;
      const awayCrestX = dimensions.w * 0.75 - crestSize / 2;

      await Promise.all([
        drawImageSafe(activeFixture.homeTeam.crest, homeCrestX, crestY, crestSize, crestSize),
        drawImageSafe(activeFixture.awayTeam.crest, awayCrestX, crestY, crestSize, crestSize),
      ]);

      // Team Names
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 58px "Barlow Condensed", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(activeFixture.homeTeam.name, dimensions.w * 0.25, crestY + crestSize + 70);
      ctx.fillText(activeFixture.awayTeam.name, dimensions.w * 0.75, crestY + crestSize + 70);

      // VS & Center Sparks
      ctx.fillStyle = '#AEFF00';
      ctx.font = '800 76px "Barlow Condensed", sans-serif';
      ctx.fillText('VS', dimensions.w / 2, crestY + crestSize / 2 + 20);

      // Kickoff Time Box (Local Timezone)
      const timeBoxY = aspectRatio === '9:16' ? dimensions.h * 0.65 : dimensions.h * 0.74;

      ctx.fillStyle = '#141810';
      ctx.strokeStyle = '#2A3022';
      ctx.lineWidth = 2;
      const boxW = 560;
      const boxH = 110;
      ctx.beginPath();
      ctx.roundRect((dimensions.w - boxW) / 2, timeBoxY - 75, boxW, boxH, 24);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#AEFF00';
      ctx.font = 'bold 44px "Chakra Petch", monospace';
      ctx.fillText(
        `${timingInfo.timeFormatted} ${timingInfo.tzAbbreviation}`,
        dimensions.w / 2,
        timeBoxY - 26
      );

      ctx.fillStyle = '#C8CEC0';
      ctx.font = '600 24px "DM Sans", sans-serif';
      ctx.fillText(timingInfo.dateFormatted, dimensions.w / 2, timeBoxY + 16);

      // Venue / Stadium
      if (activeFixture.venue) {
        ctx.fillStyle = '#8E9587';
        ctx.font = '500 22px "DM Sans", sans-serif';
        ctx.fillText(`📍 ${activeFixture.venue}`, dimensions.w / 2, timeBoxY + 68);
      }

      // Predicted probabilities banner at bottom
      const probY = dimensions.h - 90;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.font = '600 20px "Chakra Petch", monospace';
      ctx.fillText(
        `AI WIN PROBABILITY: ${activeFixture.homeTeam.shortName} ${activeFixture.probabilities.homeWin}% · DRAW ${activeFixture.probabilities.draw}% · ${activeFixture.awayTeam.shortName} ${activeFixture.probabilities.awayWin}%`,
        dimensions.w / 2,
        probY
      );

      // Trigger high-res PNG download
      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      const cleanHome = activeFixture.homeTeam.name.toLowerCase().replace(/[^a-z0-9]/g, '_');
      const cleanAway = activeFixture.awayTeam.name.toLowerCase().replace(/[^a-z0-9]/g, '_');
      link.download = `prematch_${cleanHome}_vs_${cleanAway}_${aspectRatio.replace(':', 'x')}.png`;
      link.href = dataUrl;
      link.click();

      setExportNotice(`Downloaded high-res ${aspectRatio} poster!`);
      setTimeout(() => setExportNotice(null), 4000);
    } catch (err) {
      console.error('Failed to export poster PNG:', err);
      setExportNotice('Export failed. Please check browser permissions.');
      setTimeout(() => setExportNotice(null), 4000);
    } finally {
      setIsExporting(false);
    }
  };

  const currentDuelPhoto = PLAYER_DUEL_PHOTOS[selectedIdx % PLAYER_DUEL_PHOTOS.length] || PLAYER_DUEL_PHOTOS[0];

  return (
    <section className="space-y-4 animate-flat-reveal">
      {/* Top Section Toolbar */}
      <div className="flex items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2">
          <Trophy className="w-5 h-5 text-[#AEFF00]" />
          <h2 className="font-sport text-xl font-bold text-white tracking-tight">
            Automated Pre-Match Poster
          </h2>
        </div>
      </div>

      {/* Main Dynamic Pre-Match Poster Canvas */}
      <div className="w-full flex justify-center">
        {isLoading ? (
          <PosterSkeleton aspectRatio={aspectRatio} />
        ) : !activeFixture ? (
          <div className="w-full h-80 rounded-[32px] bg-[#151812] border border-[#262B20] flex items-center justify-center text-xs text-[#8E9587]">
            No upcoming fixture available for poster generation.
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
            className={`relative w-full overflow-hidden rounded-[26px] sm:rounded-[32px] border border-[#2A3022] bg-[#0E120A] shadow-2xl transition-all duration-300 flex flex-col justify-between ${
              onOpenFixture ? 'cursor-pointer hover:border-[#AEFF00]/60' : ''
            } ${
              aspectRatio === '9:16'
                ? 'max-w-md min-h-[420px] sm:min-h-[480px]'
                : aspectRatio === '1:1'
                ? 'max-w-lg min-h-[320px] sm:min-h-[380px]'
                : 'min-h-[220px] sm:min-h-[280px] max-h-[340px]' // Tighter 16:9 card that does not push fixtures down
            }`}
          >
            {/* Cinematic Background Stadium Duel Atmosphere */}
            <img
              src={currentDuelPhoto.url}
              alt="Matchday Stadium Atmosphere"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover object-center opacity-80"
            />

            {/* Light Contrast Scrim & Atmospheric Glow */}
            <div
              className="absolute inset-0 bg-gradient-to-t from-[#080B05]/85 via-[#0C1008]/45 to-[#0A0D07]/55"
              aria-hidden="true"
            />
            <div
              className="absolute -top-32 left-1/2 -translate-x-1/2 w-[600px] h-[340px] bg-[#AEFF00]/10 rounded-full blur-[100px] pointer-events-none"
              aria-hidden="true"
            />

            {/* Poster Header: Competition, Matchday Badge & Localized Countdown */}
            <div className="relative z-10 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-black/25 backdrop-blur-sm">
              <div className="flex items-center gap-2 min-w-0">
                <LeagueEmblem league={activeFixture.competition.name} size="sm" />
                <div className="min-w-0">
                  <div className="font-sport text-xs sm:text-sm font-bold text-white uppercase tracking-wider truncate">
                    {formatLeagueDisplayName(activeFixture.competition.name)}
                  </div>
                  <div className="text-[10px] sm:text-[11px] font-mono text-[#AEFF00] font-semibold truncate flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#AEFF00] animate-pulse" />
                    <span>Matchday {activeFixture.matchday || 'Clash'}</span>
                    <span className="hidden sm:inline text-white/50">·</span>
                    <span className="hidden sm:inline text-white/80">{currentDuelPhoto.caption}</span>
                  </div>
                </div>
              </div>

              {/* Localized Countdown Badge */}
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`px-3 py-1 rounded-full text-[11px] sm:text-xs font-mono font-bold flex items-center gap-1.5 shadow-md tabular-nums ${
                    isLiveNow
                      ? 'bg-rose-600 text-white animate-pulse'
                      : 'bg-[#AEFF00] text-[#0A0C08]'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>{countdownStr}</span>
                </span>
              </div>
            </div>

            {/* Center Matchup: Club Crests, Names, and VS Clash */}
            <div className="relative z-10 px-4 sm:px-8 py-2 sm:py-3 my-auto flex flex-col items-center justify-center gap-2 sm:gap-4">
              <div className="grid grid-cols-3 items-center w-full max-w-xl gap-2 sm:gap-4">
                {/* Home Club */}
                <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
                  <div className="w-12 h-12 sm:w-20 sm:h-20 rounded-full p-1.5 bg-[#1C2216] border-2 border-[#AEFF00]/40 flex items-center justify-center shadow-[0_0_24px_rgba(174,255,0,0.15)] overflow-hidden">
                    {activeFixture.homeTeam.crest ? (
                      <img
                        src={activeFixture.homeTeam.crest}
                        alt={activeFixture.homeTeam.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <ClubCrest name={activeFixture.homeTeam.name} size="lg" variant="home" />
                    )}
                  </div>
                  <h3 className="font-sport text-sm sm:text-xl font-bold text-white tracking-tight leading-tight line-clamp-1 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
                    {activeFixture.homeTeam.name}
                  </h3>
                  {activeFixture.homeTeam.elo && (
                    <span className="text-[10px] sm:text-[11px] font-mono font-bold text-[#AEFF00] bg-[#141A0E] px-2 py-0.5 rounded-full border border-[#2A3420] tabular-nums">
                      ELO {activeFixture.homeTeam.elo}
                    </span>
                  )}
                </div>

                {/* Center "VS" Clash */}
                <div className="flex flex-col items-center justify-center text-center gap-0.5">
                  <div className="font-sport text-2xl sm:text-4xl font-extrabold text-[#AEFF00] italic tracking-tighter drop-shadow-[0_0_20px_rgba(174,255,0,0.4)]">
                    VS
                  </div>
                  <span className="text-[9px] sm:text-[10px] font-mono font-bold uppercase tracking-widest text-[#AEFF00]/90">
                    PRE-MATCH
                  </span>
                </div>

                {/* Away Club */}
                <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
                  <div className="w-12 h-12 sm:w-20 sm:h-20 rounded-full p-1.5 bg-[#1C2216] border-2 border-white/20 flex items-center justify-center shadow-lg overflow-hidden">
                    {activeFixture.awayTeam.crest ? (
                      <img
                        src={activeFixture.awayTeam.crest}
                        alt={activeFixture.awayTeam.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <ClubCrest name={activeFixture.awayTeam.name} size="lg" variant="away" />
                    )}
                  </div>
                  <h3 className="font-sport text-sm sm:text-xl font-bold text-white tracking-tight leading-tight line-clamp-1 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
                    {activeFixture.awayTeam.name}
                  </h3>
                  {activeFixture.awayTeam.elo && (
                    <span className="text-[10px] sm:text-[11px] font-mono font-bold text-[#C8CEC0] bg-[#141A0E] px-2 py-0.5 rounded-full border border-[#2A3420] tabular-nums">
                      ELO {activeFixture.awayTeam.elo}
                    </span>
                  )}
                </div>
              </div>

              {/* Localized Kickoff Display Box (Automatically converted to viewer's timezone) */}
              <div className="flex flex-col items-center justify-center text-center bg-[#0F140A]/95 backdrop-blur-md border border-[#2B371E] rounded-2xl px-4 sm:px-6 py-3 sm:py-4 shadow-2xl max-w-md w-full">
                <div className="flex items-center justify-center flex-wrap gap-1.5 sm:gap-2 text-xs font-mono text-[#C8CEC0]">
                  <Calendar className="w-4 h-4 text-[#AEFF00]" />
                  <span className="font-bold text-white text-xs sm:text-sm">{timingInfo.dateFormatted}</span>
                  <span aria-hidden="true" className="text-[#AEFF00]">·</span>
                  <span className="text-[#AEFF00] font-bold text-xs sm:text-sm tracking-wide tabular-nums">
                    {timingInfo.timeFormatted} {timingInfo.tzAbbreviation}
                  </span>
                </div>

                {activeFixture.venue && (
                  <div className="flex items-center gap-1.5 text-xs text-[#E1E6DC] mt-1.5 font-medium truncate max-w-full">
                    <MapPin className="w-3.5 h-3.5 text-[#AEFF00] shrink-0" />
                    <span className="truncate">{activeFixture.venue}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Poster Footer: Machine Learning Win Probabilities */}
            <div className="relative z-10 px-5 py-3.5 bg-[#080B05]/95 border-t border-[#232B1A] flex items-center justify-center gap-2 text-xs font-mono tabular-nums">
              <div className="flex items-center gap-3 text-white font-medium">
                <span>
                  {activeFixture.homeTeam.shortName}{' '}
                  <strong className="text-[#AEFF00] font-black text-sm">
                    {activeFixture.probabilities.homeWin}%
                  </strong>
                </span>
                <span className="text-[#4E5646]">·</span>
                <span>
                  Draw{' '}
                  <strong className="text-white font-bold text-sm">
                    {activeFixture.probabilities.draw}%
                  </strong>
                </span>
                <span className="text-[#4E5646]">·</span>
                <span>
                  {activeFixture.awayTeam.shortName}{' '}
                  <strong className="text-[#AEFF00] font-black text-sm">
                    {activeFixture.probabilities.awayWin}%
                  </strong>
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Marquee Fixture Selector Carousel (Pick any upcoming match to generate its poster) */}
      {fixtures.length > 1 && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-bold text-[#8E9587] uppercase tracking-wider">
              Upcoming Marquee Matches ({fixtures.length})
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  setSelectedIdx(prev => (prev - 1 + fixtures.length) % fixtures.length)
                }
                aria-label="Previous poster match"
                className="w-7 h-7 rounded-full bg-[#151812] border border-[#262B20] text-white flex items-center justify-center hover:border-[#AEFF00] cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setSelectedIdx(prev => (prev + 1) % fixtures.length)}
                aria-label="Next poster match"
                className="w-7 h-7 rounded-full bg-[#151812] border border-[#262B20] text-white flex items-center justify-center hover:border-[#AEFF00] cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-1">
            {fixtures.slice(0, 12).map((fx, idx) => {
              const isSelected = selectedIdx === idx;
              const dateParts = fx.dateStr.split('-');
              const shortDate = `${dateParts[1]}/${dateParts[2]}`;
              return (
                <button
                  key={fx.id}
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className={`flat-press flex items-center gap-2 pl-2.5 pr-3.5 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                    isSelected
                      ? 'bg-[#1C2117] text-white border-[#AEFF00] ring-1 ring-[#AEFF00]/40'
                      : 'bg-[#151812] text-[#8E9587] border-[#262B20] hover:text-white'
                  }`}
                >
                  <span className="flex items-center -space-x-1">
                    <ClubCrest name={fx.homeTeam.name} size="xs" variant="home" />
                    <ClubCrest name={fx.awayTeam.name} size="xs" variant="away" />
                  </span>
                  <span className="font-sport font-bold">
                    {fx.homeTeam.shortName} vs {fx.awayTeam.shortName}
                  </span>
                  <span className="font-mono text-[10px] text-[#6D7466] tabular-nums">
                    {shortDate}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};

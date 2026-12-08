import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Maximize2,
  X,
  Image as ImageIcon,
  Layers,
} from 'lucide-react';
import heroStadiumImg from '../assets/images/ad_hero_stadium_widescreen_1796686901702.jpg';
import mobileStoryImg from '../assets/images/ad_mobile_story_vertical_1796686902151.jpg';
import socialFeedImg from '../assets/images/ad_social_feed_square_1796686902908.jpg';
import editorialPosterImg from '../assets/images/ad_editorial_poster_portrait_1796686903300.jpg';
import featureDeskImg from '../assets/images/ad_feature_analytics_desk_1796686904064.jpg';
import {
  AD_FORMAT_FILTERS,
  filterAdsByFormat,
  formatClipboardAdCopy,
  computeCanvasDrawRect,
  type AdCreativeSpec,
  type AdFormat,
} from '../utils/adCampaignData';
import { MascotIcon } from './SportsVisuals';

interface AdCampaignStudioProps {
  onBackToApp: () => void;
}

const CAMPAIGN_ADS: AdCreativeSpec[] = [
  {
    id: 'hero-widescreen',
    title: '01. Night Kickoff Display Hero',
    channel: 'YouTube & X Display',
    format: '16:9',
    dimensions: { width: 1920, height: 1080 },
    kicker: 'Matchday Intelligence',
    headline: 'Read Every Fixture Before Kickoff',
    subheadline:
      'Calibrated Poisson expected goals, Double Chance splits, and Over/Under probabilities across major football leagues.',
    proofMetric: '31 Markets Calibrated / Match',
    ctaLabel: 'Open Matchday Board',
    primaryAdText:
      'Stop betting blind on full-time guesses. Inspect calibrated Double Chance, BTTS, and Over/Under goal probabilities before kickoff with Soccer Predictor.',
    targetAudience: 'Football analysts and weekend accumulator players',
    scrimStyle: 'left',
    imageSrc: heroStadiumImg,
    imageAlt: 'Night European stadium pitch with floodlights and match football on wet grass',
  },
  {
    id: 'mobile-story',
    title: '02. Tunnel Touchline Story',
    channel: 'Instagram Stories & TikTok',
    format: '9:16',
    dimensions: { width: 1080, height: 1920 },
    kicker: 'Pre-Match Edge',
    headline: 'Know the Odds Before the Whistle',
    subheadline:
      'Track high-probability selections, build safer multi-leg slips, and audit settled picks in real time.',
    proofMetric: 'Live Settled Won/Lost Ledger',
    ctaLabel: 'View Today’s Slate',
    primaryAdText:
      'Built for mobile matchdays. Scan today’s fixtures, compare market probabilities against bookmaker lines, and verify every settled pick.',
    targetAudience: 'Mobile-first football fans and sports bettors',
    scrimStyle: 'top-bottom',
    imageSrc: mobileStoryImg,
    imageAlt: 'Player silhouette in stadium tunnel looking toward floodlit football pitch',
  },
  {
    id: 'social-square',
    title: '03. Tactical Grid Square',
    channel: 'Instagram & X Feed',
    format: '1:1',
    dimensions: { width: 1080, height: 1080 },
    kicker: 'Precision Match Modeling',
    headline: 'Data Over Gut Feeling',
    subheadline:
      'Home and away form splits, goal expectancy matrices, and clean matchday probability tables.',
    proofMetric: 'Dixon-Coles Scoreline Matrix',
    ctaLabel: 'Check Match Odds',
    primaryAdText:
      'Clean matchday numbers without noise. Review Home/Away strength splits and Over/Under goal probabilities for every upcoming slate.',
    targetAudience: 'Social football communities and fantasy/betting audiences',
    scrimStyle: 'bottom',
    imageSrc: socialFeedImg,
    imageAlt: 'Matte-black football resting on dark turf with subtle lime tactical grid lines',
  },
  {
    id: 'editorial-poster',
    title: '04. Penalty Spot Print Poster',
    channel: 'App Store & Editorial Print',
    format: '3:4',
    dimensions: { width: 1200, height: 1600 },
    kicker: 'Matchday Forecast',
    headline: 'Every Margin Counted',
    subheadline:
      'From 1X2 probabilities to Asian Handicap and half-time lines, spot real statistical value on matchday.',
    proofMetric: 'Pre-Match Lineup & Rest Signals',
    ctaLabel: 'Launch Soccer Predictor',
    primaryAdText:
      'Margins decide tight fixtures. Soccer Predictor prices every scoreline before kickoff so you can compare bookmaker odds with clear numbers.',
    targetAudience: 'High-intent App Store and sports publication readers',
    scrimStyle: 'top-bottom',
    imageSrc: editorialPosterImg,
    imageAlt: 'Carbon-black cleats beside match football on wet penalty spot under stadium lights',
  },
  {
    id: 'product-spotlight',
    title: '05. Slip Analyzer Desk Spotlight',
    channel: 'Product Feature Campaign',
    format: '4:3',
    dimensions: { width: 1600, height: 1200 },
    kicker: 'Slip Analyzer',
    headline: 'Stress-Test Your Bet Slip in Seconds',
    subheadline:
      'Upload a bet slip screenshot or pick legs manually to spot weak legs and swap in higher-probability alternatives.',
    proofMetric: 'Screenshot OCR + Leg Audit',
    ctaLabel: 'Analyze Your Slip',
    primaryAdText:
      'Got a weekend accumulator ready? Drop your slip screenshot into Slip Analyzer to check each leg’s calibrated probability and risk spots.',
    targetAudience: 'Multi-leg bettors seeking safer accumulator construction',
    scrimStyle: 'bottom',
    imageSrc: featureDeskImg,
    imageAlt: 'Dark glass phone and tablet beside matte black match football on dark slate desk',
  },
];

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const testLine = current ? `${current} ${word}` : word;
    if (ctx.measureText(testLine).width <= maxWidth) {
      current = testLine;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = err => reject(err);
    img.src = src;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

async function exportComposedAdPng(ad: AdCreativeSpec): Promise<void> {
  const { width, height } = ad.dimensions;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Base dark canvas
  ctx.fillStyle = '#0B0E08';
  ctx.fillRect(0, 0, width, height);

  // Draw cover-fitted background visual
  const bgImg = await loadHtmlImage(ad.imageSrc);
  const crop = computeCanvasDrawRect(
    bgImg.naturalWidth || width,
    bgImg.naturalHeight || height,
    width,
    height
  );
  ctx.drawImage(bgImg, crop.sx, crop.sy, crop.sWidth, crop.sHeight, 0, 0, width, height);

  // Directional contrast scrim
  if (ad.scrimStyle === 'left') {
    const grad = ctx.createLinearGradient(0, 0, width * 0.78, 0);
    grad.addColorStop(0, 'rgba(7, 9, 6, 0.94)');
    grad.addColorStop(0.55, 'rgba(7, 9, 6, 0.72)');
    grad.addColorStop(1, 'rgba(7, 9, 6, 0.14)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  } else if (ad.scrimStyle === 'top-bottom') {
    const topGrad = ctx.createLinearGradient(0, 0, 0, height * 0.42);
    topGrad.addColorStop(0, 'rgba(7, 9, 6, 0.9)');
    topGrad.addColorStop(1, 'rgba(7, 9, 6, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, width, height * 0.42);

    const botGrad = ctx.createLinearGradient(0, height * 0.42, 0, height);
    botGrad.addColorStop(0, 'rgba(7, 9, 6, 0)');
    botGrad.addColorStop(0.55, 'rgba(7, 9, 6, 0.82)');
    botGrad.addColorStop(1, 'rgba(7, 9, 6, 0.97)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, height * 0.42, width, height * 0.58);
  } else {
    const botGrad = ctx.createLinearGradient(0, height * 0.25, 0, height);
    botGrad.addColorStop(0, 'rgba(7, 9, 6, 0.08)');
    botGrad.addColorStop(0.55, 'rgba(7, 9, 6, 0.76)');
    botGrad.addColorStop(1, 'rgba(7, 9, 6, 0.96)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, 0, width, height);
  }

  const pad = Math.round(Math.min(width, height) * 0.07);

  // Top-left brand lockup
  const badgeSize = Math.round(Math.min(width, height) * 0.055);
  try {
    const iconImg = await loadHtmlImage(
      '/assets/aistudio/Mascot_App_Icon_by_Dmitri_Litvinov_on_Dribbble_656e9a19.jpeg'
    );
    ctx.save();
    drawRoundedRectPath(ctx, pad, pad, badgeSize, badgeSize, badgeSize * 0.26);
    ctx.clip();
    ctx.drawImage(iconImg, pad, pad, badgeSize, badgeSize);
    ctx.restore();
  } catch {
    ctx.fillStyle = '#AEFF00';
    drawRoundedRectPath(ctx, pad, pad, badgeSize, badgeSize, badgeSize * 0.26);
    ctx.fill();
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${Math.round(badgeSize * 0.56)}px "Barlow Condensed", "DM Sans", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText('SOCCER PREDICTOR', pad + badgeSize + Math.round(badgeSize * 0.35), pad + badgeSize / 2);

  // Copy geometry
  const isWideLeft = ad.scrimStyle === 'left';
  const copyWidth = isWideLeft ? Math.round(width * 0.48) : width - pad * 2;
  const headlineSize = Math.round(
    isWideLeft ? height * 0.092 : Math.min(width, height) * 0.082
  );
  const subSize = Math.round(headlineSize * 0.36);
  const kickerSize = Math.round(headlineSize * 0.28);

  ctx.font = `800 ${headlineSize}px "Barlow Condensed", "DM Sans", sans-serif`;
  const headlineLines = wrapCanvasText(ctx, ad.headline, copyWidth);

  ctx.font = `500 ${subSize}px "DM Sans", sans-serif`;
  const subLines = wrapCanvasText(ctx, ad.subheadline, copyWidth * 0.94);

  const ctaFontSize = Math.round(kickerSize * 1.05);
  const ctaHeight = Math.round(ctaFontSize * 2.5);
  ctx.font = `800 ${ctaFontSize}px "DM Sans", sans-serif`;
  const ctaTextW = ctx.measureText(ad.ctaLabel).width;
  const ctaWidth = Math.round(ctaTextW + ctaHeight * 1.4);

  const lineH = Math.round(headlineSize * 1.04);
  const subLineH = Math.round(subSize * 1.42);
  const blockHeight =
    kickerSize * 1.6 +
    headlineLines.length * lineH +
    Math.round(subSize * 0.9) +
    subLines.length * subLineH +
    Math.round(ctaHeight * 0.9) +
    ctaHeight;

  let cursorY = isWideLeft
    ? Math.round((height - blockHeight) * 0.56)
    : height - pad - blockHeight;
  cursorY = Math.max(pad + badgeSize + 32, cursorY);

  // Kicker + proof
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#AEFF00';
  ctx.font = `700 ${kickerSize}px "DM Sans", sans-serif`;
  ctx.fillText(`${ad.kicker.toUpperCase()}  ·  ${ad.proofMetric.toUpperCase()}`, pad, cursorY);
  cursorY += Math.round(kickerSize * 1.65);

  // Headline
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 ${headlineSize}px "Barlow Condensed", "DM Sans", sans-serif`;
  for (const line of headlineLines) {
    ctx.fillText(line, pad, cursorY);
    cursorY += lineH;
  }
  cursorY += Math.round(subSize * 0.65);

  // Subheadline
  ctx.fillStyle = '#D5DBD0';
  ctx.font = `500 ${subSize}px "DM Sans", sans-serif`;
  for (const line of subLines) {
    ctx.fillText(line, pad, cursorY);
    cursorY += subLineH;
  }
  cursorY += Math.round(ctaHeight * 0.75);

  // CTA Button
  ctx.fillStyle = '#AEFF00';
  drawRoundedRectPath(ctx, pad, cursorY, ctaWidth, ctaHeight, ctaHeight / 2);
  ctx.fill();

  ctx.fillStyle = '#0A0C08';
  ctx.font = `800 ${ctaFontSize}px "DM Sans", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText(ad.ctaLabel, pad + Math.round(ctaHeight * 0.7), cursorY + ctaHeight / 2);

  const blob = await new Promise<Blob | null>(resolve =>
    canvas.toBlob(resolve, 'image/png', 1)
  );
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `soccer-predictor-${ad.id}-${width}x${height}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function downloadRawAsset(ad: AdCreativeSpec) {
  const link = document.createElement('a');
  link.href = ad.imageSrc;
  link.download = `soccer-predictor-raw-${ad.id}.jpg`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export const AdCampaignStudio: React.FC<AdCampaignStudioProps> = ({ onBackToApp }) => {
  const [selectedFormat, setSelectedFormat] = useState<AdFormat>('all');
  const [viewMode, setViewMode] = useState<'composed' | 'clean'>('composed');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [lightboxAd, setLightboxAd] = useState<AdCreativeSpec | null>(null);

  const visibleAds = useMemo(
    () => filterAdsByFormat(CAMPAIGN_ADS, selectedFormat),
    [selectedFormat]
  );

  useEffect(() => {
    if (!lightboxAd) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxAd(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxAd]);

  const handleCopyAdText = async (ad: AdCreativeSpec) => {
    try {
      await navigator.clipboard.writeText(formatClipboardAdCopy(ad));
      setCopiedId(ad.id);
      setTimeout(() => setCopiedId(prev => (prev === ad.id ? null : prev)), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleDownloadComposed = async (ad: AdCreativeSpec) => {
    setDownloadingId(ad.id);
    try {
      await exportComposedAdPng(ad);
    } finally {
      setDownloadingId(null);
    }
  };

  const renderAdVisual = (ad: AdCreativeSpec, isLarge: boolean) => {
    const aspectClass =
      ad.format === '16:9'
        ? 'w-full min-h-[310px] sm:min-h-0 sm:aspect-video sm:max-h-[460px]'
        : ad.format === '9:16'
        ? 'w-full max-w-[300px] mx-auto aspect-[9/16]'
        : ad.format === '1:1'
        ? 'w-full max-w-[480px] mx-auto aspect-square'
        : ad.format === '3:4'
        ? 'w-full max-w-[380px] mx-auto aspect-[3/4]'
        : 'w-full aspect-[4/3]';

    const scrimOverlay =
      ad.scrimStyle === 'left'
        ? 'bg-gradient-to-r from-[#060805]/95 via-[#070A05]/70 to-transparent'
        : ad.scrimStyle === 'top-bottom'
        ? 'bg-gradient-to-b from-[#060805]/90 via-[#060805]/35 via-45% to-[#050704]/98'
        : 'bg-gradient-to-t from-[#060805]/95 via-[#070A05]/65 to-transparent';

    return (
      <div
        className={`relative overflow-hidden rounded-2xl bg-[#0D100A] border border-white/10 ${aspectClass}`}
      >
        <img
          src={ad.imageSrc}
          alt={ad.imageAlt}
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />

        {viewMode === 'composed' && (
          <>
            <div className={`absolute inset-0 ${scrimOverlay}`} aria-hidden="true" />
            {ad.scrimStyle === 'top-bottom' && (
              <div
                className="absolute inset-x-0 bottom-0 h-[62%] bg-gradient-to-t from-[#050704] via-[#060805]/90 to-transparent pointer-events-none"
                aria-hidden="true"
              />
            )}

            <div
              className={`relative z-10 h-full flex flex-col justify-between ${
                isLarge ? 'p-6 sm:p-10' : 'p-5 sm:p-6'
              }`}
            >
              {/* Brand Lockup */}
              <div className="flex items-center gap-2.5">
                <MascotIcon size="sm" />
                <span className="font-sport text-sm sm:text-base font-bold tracking-wide text-white uppercase">
                  Soccer Predictor
                </span>
              </div>

              {/* Ad Copy Block */}
              <div className={isLarge ? 'max-w-lg space-y-3' : 'space-y-2'}>
                <div className="text-[11px] font-mono font-bold text-[#AEFF00] tracking-wide uppercase">
                  {ad.kicker} <span aria-hidden="true">·</span> {ad.proofMetric}
                </div>

                <h3
                  className={`font-sport font-black text-white leading-[1.04] tracking-tight ${
                    isLarge ? 'text-3xl sm:text-5xl' : 'text-2xl sm:text-3xl'
                  }`}
                  style={{ textWrap: 'balance' }}
                >
                  {ad.headline}
                </h3>

                <p
                  className={`text-[#D4DAD0] leading-relaxed ${
                    isLarge ? 'text-sm sm:text-base max-w-md' : 'text-xs sm:text-sm line-clamp-3'
                  }`}
                >
                  {ad.subheadline}
                </p>

                <div className="pt-1.5">
                  <span
                    className={`inline-flex items-center justify-center rounded-full bg-[#AEFF00] text-[#0A0C08] font-bold tracking-tight ${
                      isLarge ? 'px-5 py-2.5 text-sm' : 'px-4 py-2 text-xs'
                    }`}
                  >
                    {ad.ctaLabel}
                  </span>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-8 animate-flat-reveal pb-6">
      {/* Top Bar & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 pb-6 border-b border-white/10">
        <div className="space-y-2">
          <button
            type="button"
            onClick={onBackToApp}
            className="inline-flex items-center gap-2 text-xs font-semibold text-[#C8CEC0] hover:text-[#AEFF00] transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Matches</span>
          </button>

          <h1
            className="font-sport text-3xl sm:text-5xl font-black text-white tracking-tight leading-none"
            style={{ textWrap: 'balance' }}
          >
            Soccer Predictor Campaign Ads
          </h1>
          <p className="text-sm text-[#A1A89A] max-w-2xl leading-relaxed">
            Five production ad creatives sized for social feeds, vertical stories, display banners, and editorial print. Export ready-to-run PNG composites or download clean artwork.
          </p>
        </div>

        {/* Mode Switcher: Composed Ad vs Clean Photo */}
        <div className="flex items-center gap-1 p-1 bg-[#141811] border border-white/10 rounded-xl self-start lg:self-auto shrink-0">
          <button
            type="button"
            onClick={() => setViewMode('composed')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === 'composed'
                ? 'bg-[#AEFF00] text-[#0A0C08]'
                : 'text-[#C8CEC0] hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Composed Ad</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('clean')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === 'clean'
                ? 'bg-[#AEFF00] text-[#0A0C08]'
                : 'text-[#C8CEC0] hover:text-white'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Clean Artwork</span>
          </button>
        </div>
      </div>

      {/* Format Filter Tabs */}
      <div
        role="tablist"
        aria-label="Filter ads by placement aspect ratio"
        className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-1"
      >
        {AD_FORMAT_FILTERS.map(tab => {
          const isActive = selectedFormat === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setSelectedFormat(tab.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#1D2417] text-[#AEFF00] border-[#AEFF00]/60'
                  : 'bg-[#131710] text-[#9AA293] border-white/10 hover:text-white hover:border-white/20'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Campaign Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {visibleAds.map((ad, index) => {
          const isHeroSpan = ad.format === '16:9' && selectedFormat === 'all' && index === 0;
          const isCopied = copiedId === ad.id;
          const isDownloading = downloadingId === ad.id;

          return (
            <section
              key={ad.id}
              className={`bg-[#131710] border border-white/10 rounded-[28px] p-5 sm:p-6 space-y-5 ${
                isHeroSpan ? 'lg:col-span-2' : ''
              }`}
            >
              {/* Metadata Header (Clean unboxed typography, zero pill sandwiches) */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-sport text-xl sm:text-2xl font-bold text-white tracking-tight">
                    {ad.title}
                  </h2>
                  <div className="text-xs text-[#9AA293] font-mono tabular-nums mt-0.5 flex flex-wrap items-center gap-2">
                    <span>{ad.channel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ad.format}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {ad.dimensions.width} × {ad.dimensions.height}px
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setLightboxAd(ad)}
                  aria-label={`Inspect ${ad.title} fullscreen`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1A2015] border border-white/10 text-xs font-semibold text-white hover:border-[#AEFF00]/60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-[#AEFF00]" />
                  <span>Inspect</span>
                </button>
              </div>

              {/* Creative Frame */}
              {renderAdVisual(ad, isHeroSpan)}

              {/* Ready-to-Run Copy & Actions */}
              <div className="space-y-4 pt-1 border-t border-white/10">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-[#C8CEC0]">
                    Campaign Copy <span aria-hidden="true">·</span>{' '}
                    <span className="text-[#9AA293] font-normal">{ad.targetAudience}</span>
                  </div>
                  <p className="text-sm text-[#D4DAD0] leading-relaxed">{ad.primaryAdText}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={isDownloading}
                    onClick={() => void handleDownloadComposed(ad)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#AEFF00] hover:bg-[#C2FF3D] text-[#0A0C08] text-xs font-extrabold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isDownloading ? 'Exporting PNG...' : 'Download Composed PNG'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadRawAsset(ad)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1A2015] hover:bg-[#232B1D] text-white border border-white/10 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[#AEFF00]" />
                    <span>Download Clean JPG</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyAdText(ad)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1A2015] hover:bg-[#232B1D] text-white border border-white/10 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#AEFF00]" />
                        <span className="text-[#AEFF00]">Copied Copy</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#C8CEC0]" />
                        <span>Copy Ad Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* Lightbox Modal */}
      {lightboxAd && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxAd.title}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 sm:p-8"
          onClick={() => setLightboxAd(null)}
        >
          <div
            className="bg-[#12160E] border border-white/15 rounded-[28px] max-w-4xl w-full p-5 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="font-sport text-xl font-bold text-white">{lightboxAd.title}</h3>
                <p className="text-xs text-[#9AA293] font-mono tabular-nums">
                  {lightboxAd.channel} · {lightboxAd.format} · {lightboxAd.dimensions.width} ×{' '}
                  {lightboxAd.dimensions.height}px
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxAd(null)}
                aria-label="Close ad preview"
                className="w-10 h-10 rounded-full bg-[#1B2116] border border-white/10 text-white hover:border-[#AEFF00] flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {renderAdVisual(lightboxAd, lightboxAd.format === '16:9')}
          </div>
        </div>
      )}
    </div>
  );
};

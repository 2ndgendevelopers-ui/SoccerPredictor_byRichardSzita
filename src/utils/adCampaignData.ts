export type AdFormat = 'all' | '16:9' | '9:16' | '1:1' | '3:4' | '4:3';

export interface AdCreativeSpec {
  id: string;
  title: string;
  channel: string;
  format: Exclude<AdFormat, 'all'>;
  dimensions: { width: number; height: number };
  kicker: string;
  headline: string;
  subheadline: string;
  proofMetric: string;
  ctaLabel: string;
  primaryAdText: string;
  targetAudience: string;
  scrimStyle: 'left' | 'bottom' | 'top-bottom';
  imageSrc: string;
  imageAlt: string;
}

export const AD_FORMAT_FILTERS: { id: AdFormat; label: string }[] = [
  { id: 'all', label: 'All Placements' },
  { id: '16:9', label: '16:9 Display' },
  { id: '9:16', label: '9:16 Story' },
  { id: '1:1', label: '1:1 Feed' },
  { id: '3:4', label: '3:4 Poster' },
  { id: '4:3', label: '4:3 Product' },
];

export function filterAdsByFormat(
  ads: AdCreativeSpec[],
  format: AdFormat
): AdCreativeSpec[] {
  if (format === 'all') return ads;
  return ads.filter(ad => ad.format === format);
}

export function formatClipboardAdCopy(ad: AdCreativeSpec): string {
  return [
    `[${ad.channel} — ${ad.format} (${ad.dimensions.width}x${ad.dimensions.height})]`,
    `Headline: ${ad.headline}`,
    `Subheadline: ${ad.subheadline}`,
    `Primary Text: ${ad.primaryAdText}`,
    `CTA: ${ad.ctaLabel}`,
    `Proof Callout: ${ad.proofMetric}`,
    `Audience: ${ad.targetAudience}`,
  ].join('\n');
}

export interface CoverDrawRect {
  sx: number;
  sy: number;
  sWidth: number;
  sHeight: number;
}

/**
 * Computes source crop coordinates for drawing an image with `object-fit: cover`
 * onto a target canvas of dimensions dstW x dstH.
 */
export function computeCanvasDrawRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): CoverDrawRect {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) {
    return { sx: 0, sy: 0, sWidth: Math.max(1, srcW), sHeight: Math.max(1, srcH) };
  }
  const srcAspect = srcW / srcH;
  const dstAspect = dstW / dstH;

  if (srcAspect > dstAspect) {
    const sHeight = srcH;
    const sWidth = srcH * dstAspect;
    const sx = (srcW - sWidth) / 2;
    return { sx, sy: 0, sWidth, sHeight };
  }

  const sWidth = srcW;
  const sHeight = srcW / dstAspect;
  const sy = (srcH - sHeight) / 2;
  return { sx: 0, sy, sWidth, sHeight };
}

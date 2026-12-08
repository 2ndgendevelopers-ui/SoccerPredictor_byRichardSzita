import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterAdsByFormat,
  formatClipboardAdCopy,
  computeCanvasDrawRect,
  type AdCreativeSpec,
} from './adCampaignData';

const SAMPLE_ADS: AdCreativeSpec[] = [
  {
    id: 'hero',
    title: 'Matchday Night Display',
    channel: 'YouTube & X Display',
    format: '16:9',
    dimensions: { width: 1920, height: 1080 },
    kicker: 'Matchday Intelligence',
    headline: 'Read the Match Before Kickoff',
    subheadline: 'Poisson xG and calibrated odds across major European leagues.',
    proofMetric: '31 Markets / Match',
    ctaLabel: 'Open Matchday Board',
    primaryAdText: 'Track live team ratings and calibrated Over/Under probabilities before kickoff.',
    targetAudience: 'Football bettors and match analysts',
    scrimStyle: 'left',
    imageSrc: '/sample-hero.jpg',
    imageAlt: 'Night stadium football pitch',
  },
  {
    id: 'story',
    title: 'Tunnel Story Vertical',
    channel: 'Instagram Stories & TikTok',
    format: '9:16',
    dimensions: { width: 1080, height: 1920 },
    kicker: 'Pre-Match Edge',
    headline: 'Stop Guessing Full-Time Results',
    subheadline: 'Double Chance, BTTS, and settled slip tracking in one place.',
    proofMetric: 'Live Settled Ledger',
    ctaLabel: 'Explore Today’s Slate',
    primaryAdText: 'See calibrated match probabilities and audit every leg before kickoff.',
    targetAudience: 'Mobile sports fans',
    scrimStyle: 'top-bottom',
    imageSrc: '/sample-story.jpg',
    imageAlt: 'Player silhouette in stadium tunnel',
  },
];

test('filterAdsByFormat returns all ads for "all" and filters exact formats', () => {
  assert.equal(filterAdsByFormat(SAMPLE_ADS, 'all').length, 2);
  const display = filterAdsByFormat(SAMPLE_ADS, '16:9');
  assert.equal(display.length, 1);
  assert.equal(display[0].id, 'hero');
  assert.equal(filterAdsByFormat(SAMPLE_ADS, '1:1').length, 0);
});

test('formatClipboardAdCopy includes channel, headline, primary text, and CTA', () => {
  const formatted = formatClipboardAdCopy(SAMPLE_ADS[0]);
  assert.match(formatted, /YouTube & X Display/);
  assert.match(formatted, /1920x1080/);
  assert.match(formatted, /Read the Match Before Kickoff/);
  assert.match(formatted, /Open Matchday Board/);
});

test('computeCanvasDrawRect crops wider source horizontally for narrower destination', () => {
  const crop = computeCanvasDrawRect(1600, 900, 1000, 1000);
  assert.equal(crop.sy, 0);
  assert.equal(crop.sHeight, 900);
  assert.equal(crop.sWidth, 900);
  assert.equal(crop.sx, 350);
});

test('computeCanvasDrawRect crops taller source vertically for wider destination', () => {
  const crop = computeCanvasDrawRect(1000, 1000, 1600, 800);
  assert.equal(crop.sx, 0);
  assert.equal(crop.sWidth, 1000);
  assert.equal(crop.sHeight, 500);
  assert.equal(crop.sy, 250);
});

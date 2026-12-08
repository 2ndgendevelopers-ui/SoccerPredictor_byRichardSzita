import React from 'react';
import type { PosterAspectRatio } from '../types/predictor';

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`skeleton-shimmer rounded-xl ${className}`} aria-hidden="true" />
);

export const PosterSkeleton: React.FC<{ aspectRatio?: PosterAspectRatio }> = ({
  aspectRatio = '16:9',
}) => {
  const heightClass =
    aspectRatio === '9:16'
      ? 'max-w-md min-h-[640px] sm:min-h-[720px]'
      : aspectRatio === '1:1'
      ? 'max-w-xl min-h-[480px] sm:min-h-[560px]'
      : 'min-h-[380px] sm:min-h-[440px]';

  return (
    <div
      className={`w-full rounded-[32px] border border-[#262B20] bg-[#0E120A] p-5 sm:p-8 flex flex-col justify-between gap-6 ${heightClass}`}
      aria-busy="true"
      aria-label="Loading pre-match poster"
    >
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/10">
        <div className="flex items-center gap-2.5">
          <SkeletonBlock className="w-8 h-8 rounded-full" />
          <div className="space-y-1.5">
            <SkeletonBlock className="w-32 h-3.5 rounded-full" />
            <SkeletonBlock className="w-20 h-2.5 rounded-full" />
          </div>
        </div>
        <SkeletonBlock className="w-36 h-7 rounded-full" />
      </div>

      <div className="grid grid-cols-3 items-center gap-4 my-auto max-w-2xl w-full mx-auto">
        <div className="flex flex-col items-center gap-3">
          <SkeletonBlock className="w-20 h-20 sm:w-28 sm:h-28 rounded-full" />
          <SkeletonBlock className="w-24 sm:w-32 h-5 rounded-full" />
        </div>
        <div className="flex flex-col items-center gap-2">
          <SkeletonBlock className="w-12 h-8 rounded-2xl" />
          <SkeletonBlock className="w-24 h-3 rounded-full" />
        </div>
        <div className="flex flex-col items-center gap-3">
          <SkeletonBlock className="w-20 h-20 sm:w-28 sm:h-28 rounded-full" />
          <SkeletonBlock className="w-24 sm:w-32 h-5 rounded-full" />
        </div>
      </div>

      <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <SkeletonBlock className="w-20 h-7 rounded-full" />
          <SkeletonBlock className="w-20 h-7 rounded-full" />
          <SkeletonBlock className="w-20 h-7 rounded-full" />
        </div>
        <SkeletonBlock className="w-36 h-9 rounded-full" />
      </div>
    </div>
  );
};

export const DuelShowcaseSkeleton: React.FC = () => (
  <div
    className="absolute inset-0 bg-[#12160E] flex flex-col justify-between p-5"
    aria-hidden="true"
  >
    <div className="skeleton-shimmer absolute inset-0 opacity-75" />
    <div className="relative z-10 flex items-center justify-between">
      <SkeletonBlock className="w-10 h-10 rounded-full" />
      <div className="flex items-center gap-2">
        <SkeletonBlock className="w-10 h-10 rounded-full" />
        <SkeletonBlock className="w-10 h-10 rounded-full" />
      </div>
    </div>
    <div className="relative z-10 space-y-2 mt-auto">
      <SkeletonBlock className="w-28 h-4 rounded-full" />
      <SkeletonBlock className="w-56 h-6 rounded-full" />
    </div>
  </div>
);

export const MatchCardsSkeleton: React.FC<{ count?: number; compact?: boolean }> = ({
  count = 6,
  compact = false,
}) => (
  <div
    className={`grid gap-4 ${compact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'}`}
    aria-busy="true"
    aria-label="Loading match fixtures"
  >
    {Array.from({ length: count }).map((_, idx) => (
      <div
        key={idx}
        className="rounded-3xl bg-[#151812] border border-[#262B20] p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SkeletonBlock className="w-5 h-5 rounded-full" />
            <SkeletonBlock className="w-28 h-3.5 rounded-full" />
          </div>
          <SkeletonBlock className="w-16 h-5 rounded-full" />
        </div>

        <div className="grid grid-cols-3 items-center gap-3 py-1">
          <div className="flex items-center gap-2.5">
            <SkeletonBlock className="w-10 h-10 rounded-full shrink-0" />
            <div className="space-y-1.5 flex-1">
              <SkeletonBlock className="w-14 h-4 rounded-full" />
              <SkeletonBlock className="w-20 h-3 rounded-full" />
            </div>
          </div>
          <div className="flex justify-center">
            <SkeletonBlock className="w-10 h-6 rounded-full" />
          </div>
          <div className="flex items-center justify-end gap-2.5">
            <div className="space-y-1.5 flex-1 flex flex-col items-end">
              <SkeletonBlock className="w-14 h-4 rounded-full" />
              <SkeletonBlock className="w-20 h-3 rounded-full" />
            </div>
            <SkeletonBlock className="w-10 h-10 rounded-full shrink-0" />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <SkeletonBlock className="h-8 rounded-full" />
          <SkeletonBlock className="h-8 rounded-full" />
          <SkeletonBlock className="h-8 rounded-full" />
          <SkeletonBlock className="h-8 rounded-full" />
          <SkeletonBlock className="h-8 rounded-full" />
          <SkeletonBlock className="h-8 rounded-full" />
        </div>

        <div className="pt-2 border-t border-[#262B20] flex items-center justify-between">
          <SkeletonBlock className="w-28 h-4 rounded-full" />
          <SkeletonBlock className="w-20 h-4 rounded-full" />
        </div>
      </div>
    ))}
  </div>
);

export const TrackerSkeleton: React.FC = () => (
  <div className="space-y-5" aria-busy="true" aria-label="Loading prediction history">
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className="bg-[#151812] border border-[#262B20] rounded-3xl p-5 space-y-2.5"
        >
          <SkeletonBlock className="w-24 h-3 rounded-full" />
          <SkeletonBlock className="w-20 h-8 rounded-xl" />
        </div>
      ))}
    </div>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="bg-[#151812] border border-[#262B20] rounded-3xl p-5 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-2 flex-1">
              <SkeletonBlock className="w-40 h-3.5 rounded-full" />
              <SkeletonBlock className="w-56 h-5 rounded-full" />
            </div>
            <SkeletonBlock className="w-16 h-6 rounded-full" />
          </div>
          <div className="pt-2.5 border-t border-[#262B20] flex items-center justify-between">
            <div className="space-y-1.5">
              <SkeletonBlock className="w-32 h-4 rounded-full" />
              <SkeletonBlock className="w-48 h-3 rounded-full" />
            </div>
            <SkeletonBlock className="w-16 h-8 rounded-xl" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const DataHubSkeleton: React.FC = () => (
  <div
    className="space-y-4 py-2"
    aria-busy="true"
    aria-label="Loading fixture data..."
  >
    <div className="bg-[#0E110B] border border-[#262B20] rounded-2xl px-4 py-3 flex items-center gap-2.5 text-xs font-mono text-[#AEFF00]">
      <span className="w-2 h-2 rounded-full bg-[#AEFF00] animate-ping shrink-0" aria-hidden="true" />
      <span>Loading fixture data...</span>
    </div>
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="bg-[#0E110B] border border-[#262B20] rounded-2xl p-4 space-y-2">
          <SkeletonBlock className="w-20 h-3 rounded-full" />
          <SkeletonBlock className="w-14 h-7 rounded-xl" />
        </div>
      ))}
    </div>
    <MatchCardsSkeleton count={3} />
  </div>
);

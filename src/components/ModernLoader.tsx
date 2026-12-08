import React, { useState, useEffect } from 'react';
import { Sparkles, Zap } from 'lucide-react';

interface ModernLoaderProps {
  title?: string;
  subtitle?: string;
  compact?: boolean;
  messages?: string[];
}

const PREMIER_LEAGUE_LOGO = '/assets/aistudio/image_8f5dc4bb.png';

const DEFAULT_TELEMETRY_MSGS = [
  'SYNCHRONIZING PREMIER LEAGUE FIXTURES...',
  'CALIBRATING POISSON λ METRICS & ELO RATINGS...',
  'FETCHING SQUAD STATS & GOAL EXPECTANCY...',
  'RECONCILING WON & LOST SETTLEMENTS...',
  'EVALUATING 31 PREDICTION MARKETS...',
];

export const ModernLoader: React.FC<ModernLoaderProps> = ({
  title,
  subtitle,
  compact = false,
  messages = DEFAULT_TELEMETRY_MSGS,
}) => {
  const [activeMsgIdx, setActiveMsgIdx] = useState(0);

  useEffect(() => {
    const msgInterval = setInterval(() => {
      setActiveMsgIdx(prev => (prev + 1) % messages.length);
    }, 1800);

    return () => {
      clearInterval(msgInterval);
    };
  }, [messages.length]);

  if (compact) {
    return (
      <div className="flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-[#12110E]/95 border border-[#2B2822] backdrop-blur-md shadow-xl">
        <div className="w-8 h-8 rounded-full bg-white p-1 shadow-md border border-[#F7B02E] shrink-0 flex items-center justify-center overflow-hidden">
          <img
            src={PREMIER_LEAGUE_LOGO}
            alt="Premier League"
            className="w-full h-full object-contain"
          />
        </div>

        <div className="min-w-0 flex items-center gap-2">
          <div className="bg-white px-3 py-1 rounded-xl border border-black/10 shadow-sm flex items-center justify-center scale-90 origin-left">
            <div className="loader" style={{ fontSize: '16px' }} />
          </div>
          <span className="text-[11px] font-mono text-[#F7B02E] font-bold truncate hidden sm:inline-block">
            {messages[activeMsgIdx]}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full min-h-[340px] rounded-[32px] overflow-hidden bg-[#11100D] border border-[#2B2822] flex flex-col items-center justify-center p-8 text-center shadow-2xl">
      {/* Background Cyber Pitch Grid & Atmospheric Glow */}
      <div
        className="absolute inset-0 opacity-15 bg-[radial-gradient(#F7B02E_1px,transparent_1px)] [background-size:24px_24px]"
        aria-hidden="true"
      />
      <div
        className="absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-48 bg-[#F7B02E]/10 rounded-full blur-[90px] pointer-events-none"
        aria-hidden="true"
      />
      <div
        className="absolute bottom-0 inset-x-0 h-32 bg-gradient-to-t from-[#11100D] to-transparent pointer-events-none"
        aria-hidden="true"
      />

      <div className="relative z-10 flex flex-col items-center justify-center gap-5 max-w-md">
        {/* Premier League Lion Logo Badge */}
        <div className="relative group">
          <div className="absolute -inset-3 rounded-full bg-[#F7B02E]/25 blur-xl animate-pulse" />
          <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-white p-3.5 shadow-[0_0_40px_rgba(247,176,46,0.4)] border-2 border-[#F7B02E] flex items-center justify-center overflow-hidden transition-transform duration-300 hover:scale-105">
            <img
              src={PREMIER_LEAGUE_LOGO}
              alt="Premier League Logo"
              className="w-full h-full object-contain"
            />
          </div>
        </div>

        {/* User-Requested CSS Loading Animation Container */}
        <div className="bg-white px-7 py-3 rounded-2xl shadow-[0_8px_30px_rgba(0,0,0,0.6)] border-2 border-[#F7B02E] flex items-center justify-center">
          <div className="loader" />
        </div>

        {/* Dynamic Status / Subtitle */}
        <div className="space-y-1.5 pt-1">
          {title && (
            <h4 className="font-sport text-lg font-black text-white tracking-tight uppercase">
              {title}
            </h4>
          )}
          <p className="text-xs font-mono font-bold text-[#F7B02E] tracking-wider transition-all duration-300">
            {messages[activeMsgIdx] || subtitle || 'SYNCING LIVE TELEMETRY...'}
          </p>
          {subtitle && (
            <p className="text-[11px] text-[#918C82] max-w-xs mx-auto leading-relaxed">
              {subtitle}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

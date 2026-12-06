import React, { useState, useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import { MascotIcon } from './SportsVisuals';

interface IntroSplashProps {
  onEnterDashboard: () => void;
}

const TARGET_PHRASE = "It's a prediction after all";

export const IntroSplash: React.FC<IntroSplashProps> = ({ onEnterDashboard }) => {
  const [typedText, setTypedText] = useState<string>('');
  const [isExiting, setIsExiting] = useState<boolean>(false);

  useEffect(() => {
    let idx = 0;
    const timer = setInterval(() => {
      idx += 1;
      setTypedText(TARGET_PHRASE.slice(0, idx));
      if (idx >= TARGET_PHRASE.length) {
        clearInterval(timer);
      }
    }, 55);
    return () => clearInterval(timer);
  }, []);

  const handleContinue = () => {
    if (isExiting) return;
    setIsExiting(true);
    setTimeout(() => {
      onEnterDashboard();
    }, 220);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === 'ArrowRight') {
        handleContinue();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div
      className={`fixed inset-0 z-50 bg-[#0B0E08] text-white flex flex-col justify-between overflow-hidden transition-opacity duration-200 ${
        isExiting ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* Full-Bleed _ (2).jpeg Hero Background */}
      <img
        src="/assets/aistudio/___2__49633593.jpeg"
        alt="Matchday football on pitch grass"
        className="absolute inset-0 w-full h-full object-cover object-center scale-[1.02]"
      />

      {/* Multi-Layer High-Contrast Dark Gradient Scrim to Ensure 100% Text Legibility Over White Football Pattern */}
      <div
        className="absolute inset-0 bg-gradient-to-t from-[#060805] via-[#080B06]/85 to-[#080B06]/40"
        aria-hidden="true"
      />
      <div
        className="absolute inset-x-0 bottom-0 h-[80%] bg-gradient-to-t from-[#050704] via-[#070A05]/95 via-50% to-transparent pointer-events-none"
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 bg-gradient-to-r from-[#060805]/90 via-[#070A05]/60 to-transparent pointer-events-none"
        aria-hidden="true"
      />

      {/* Top Bar with Mascot App Icon */}
      <div className="relative z-10 max-w-7xl w-full mx-auto px-6 sm:px-10 pt-7 flex items-center justify-between">
        <div className="flex items-center gap-3.5">
          <MascotIcon size="md" className="shadow-xl" />
          <div className="leading-tight">
            <span className="font-sport text-lg font-bold tracking-tight text-white block">
              Soccer Predictor
            </span>
            <span className="text-xs text-[#A1A89A]">Matchday Intelligence</span>
          </div>
        </div>
      </div>

      {/* Bottom Typewriter Copy + Right-Aligned Circular Arrow Button */}
      <div className="relative z-10 max-w-7xl w-full mx-auto px-6 sm:px-10 pb-12 sm:pb-16 flex flex-col sm:flex-row sm:items-end justify-between gap-8">
        <div className="max-w-2xl space-y-3 drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)]">
          <p className="text-sm font-bold text-[#AEFF00] tracking-wide uppercase font-sport">
            Poisson xG · Dynamic ELO · Lock Slip Engine
          </p>

          <h1
            className="font-sport text-4xl sm:text-6xl font-black text-white leading-[1.06] tracking-tight min-h-[2.4em] sm:min-h-[1.2em] drop-shadow-[0_4px_24px_rgba(0,0,0,0.95)]"
            style={{ textWrap: 'balance' }}
          >
            <span>{typedText}</span>
            <span
              className="inline-block w-[3px] h-[0.9em] bg-[#AEFF00] ml-1.5 align-middle animate-cursor-blink shadow-[0_0_8px_#AEFF00]"
              aria-hidden="true"
            />
          </h1>

          <p className="text-sm sm:text-base text-[#D4DAD0] max-w-lg leading-relaxed font-medium drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
            Live fixtures, probability edges, and automated Over/Under markets calibrated from real matchday data.
          </p>
        </div>

        {/* Circular Right-Pointing Arrow CTA Button */}
        <div className="flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={handleContinue}
            aria-label="Go to Dashboard"
            className="group w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#AEFF00] hover:bg-[#C2FF3D] text-[#060805] flex items-center justify-center shadow-[0_0_40px_rgba(174,255,0,0.35)] hover:scale-105 active:scale-95 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-4"
          >
            <ArrowRight className="w-7 h-7 sm:w-8 sm:h-8 stroke-[3] group-hover:translate-x-1 transition-transform" />
          </button>
        </div>
      </div>
    </div>
  );
};

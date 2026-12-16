import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COOLZZ_LOGO_SRC } from '../netffly/LernOsLogo';

export const INTRO_GIF_SRC = '/assets/aistudio/1797373707645_af0f54cf.gif';
export const INTRO_DURATION_MS = 3_800;
export const WATCH_INTRO_DURATION_MS = 1_500;

interface StartupIntroProps {
  onComplete: () => void;
  deviceHint?: 'portal' | 'tablet' | 'smartphone' | 'scanner' | 'watch' | 'admin';
}

export const StartupIntro: React.FC<StartupIntroProps> = ({
  onComplete,
  deviceHint = 'portal',
}) => {
  const launchSeed = useMemo(() => Date.now(), []);
  const [gifError, setGifError] = useState(false);
  const [gifLoaded, setGifLoaded] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);
  const completedRef = useRef(false);
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth <= 420;
  });

  const isEmbeddedApk =
    typeof window !== 'undefined' &&
    window.location.hostname === 'appassets.lernos.local';

  useEffect(() => {
    const onResize = () => {
      setIsCompactViewport(window.innerWidth <= 420);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const dismissIntro = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    setFadingOut(true);
    window.setTimeout(() => {
      onComplete();
    }, 220);
  }, [onComplete]);

  const isWatchStage =
    deviceHint === 'watch' ||
    (isCompactViewport && typeof window !== 'undefined' && window.innerHeight <= 460);

  useEffect(() => {
    const duration = isWatchStage ? WATCH_INTRO_DURATION_MS : INTRO_DURATION_MS;
    const finishTimer = window.setTimeout(() => {
      dismissIntro();
    }, duration);

    return () => {
      window.clearTimeout(finishTimer);
    };
  }, [dismissIntro, isWatchStage]);

  const gifUrl = isEmbeddedApk ? INTRO_GIF_SRC : `${INTRO_GIF_SRC}?launch=${launchSeed}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="$coolZz.HooD Intro"
      onClick={dismissIntro}
      className={`fixed inset-0 top-0 right-0 bottom-0 left-0 z-[100] bg-[#07080c] flex flex-col items-center justify-center overflow-hidden select-none transition-opacity duration-200 cursor-pointer ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {!isWatchStage && !gifError && gifLoaded && (
        <img
          src={gifUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 top-0 right-0 bottom-0 left-0 w-full h-full object-cover opacity-20 blur-2xl scale-110 pointer-events-none"
        />
      )}

      {isWatchStage ? (
        <div className="relative z-10 flex flex-col items-center justify-center gap-2.5 p-4 text-center">
          <img
            src={COOLZZ_LOGO_SRC}
            alt="$coolZz.HooD Watch"
            className="w-20 h-20 rounded-2xl object-cover border border-cyan-400/50 shadow-[0_12px_40px_rgba(34,211,238,0.28)]"
          />
          <div className="text-sm font-display font-bold tracking-tight text-white">
            $coolZz.HooD Watch
          </div>
          <div className="text-[10px] text-cyan-300/90 font-medium">
            Tippen zum Starten
          </div>
        </div>
      ) : (
        <div className="relative z-10 w-full max-w-5xl px-3 sm:px-8 py-4 flex flex-col items-center justify-center">
          {(!gifLoaded || gifError) && (
            <div className="flex flex-col items-center justify-center gap-3 py-8">
              <img
                src={COOLZZ_LOGO_SRC}
                alt="$coolZz.HooD"
                className="w-24 h-24 sm:w-28 sm:h-28 rounded-3xl object-cover border border-cyan-400/40 shadow-[0_18px_50px_rgba(34,211,238,0.22)]"
              />
              <div className="text-lg sm:text-xl font-display font-bold tracking-tight text-white">
                $coolZz.HooD
              </div>
            </div>
          )}

          {!gifError && (
            <img
              src={gifUrl}
              alt="$coolZz.HooD"
              referrerPolicy="no-referrer"
              onLoad={() => setGifLoaded(true)}
              onError={() => setGifError(true)}
              className={`w-full h-auto object-contain rounded-2xl sm:rounded-3xl max-h-[82vh] shadow-[0_24px_80px_rgba(0,0,0,0.85)] transition-opacity duration-200 ${
                gifLoaded ? 'opacity-100 block' : 'opacity-0 absolute pointer-events-none'
              }`}
            />
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              dismissIntro();
            }}
            className="mt-4 px-4 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-slate-200 cursor-pointer"
          >
            Überspringen
          </button>
        </div>
      )}
    </div>
  );
};


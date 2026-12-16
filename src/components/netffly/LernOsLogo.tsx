import React, { useState } from 'react';

export const COOLZZ_LOGO_SRC = '/assets/aistudio/1797373416112_f0ddaf24.jpg';

interface LernOsLogoProps {
  size?: number;
  variant?: 'badge' | 'wide';
  className?: string;
}

export const LernOsLogo: React.FC<LernOsLogoProps> = ({
  size = 28,
  variant = 'badge',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);

  if (variant === 'wide') {
    return (
      <div
        className={`relative overflow-hidden rounded-xl border border-cyan-400/30 bg-[#090b11] shadow-md ${className}`}
      >
        {!imgError ? (
          <img
            src={COOLZZ_LOGO_SRC}
            alt="$coolZz.HooD Logo"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover object-center block"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-[#090b11] text-cyan-300 font-display font-bold tracking-tight text-sm px-3">
            $coolZz.HooD
          </div>
        )}
      </div>
    );
  }

  return (
    <span
      className={`relative inline-flex items-center justify-center overflow-hidden rounded-lg border border-cyan-400/35 bg-[#090b11] shadow-xs shrink-0 ${className}`}
      style={{ width: size, height: size }}
    >
      {!imgError ? (
        <img
          src={COOLZZ_LOGO_SRC}
          alt="$coolZz.HooD Logo"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover object-center scale-[1.18] block"
        />
      ) : (
        <span className="text-[10px] font-display font-bold text-cyan-300 leading-none">
          $C
        </span>
      )}
    </span>
  );
};

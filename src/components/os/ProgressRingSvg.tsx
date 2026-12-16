import React from 'react';

interface ProgressRingSvgProps {
  /** 0 to 100 */
  progress: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
  trackColor?: string;
  className?: string;
  children?: React.ReactNode;
}

/**
 * Crisp GPU-friendly circular SVG progress gauge for live timelines,
 * Pomodoro timers, and watchfaces.
 */
export const ProgressRingSvg: React.FC<ProgressRingSvgProps> = ({
  progress,
  size = 56,
  strokeWidth = 5,
  color = '#22d3ee',
  trackColor = 'rgba(148, 163, 184, 0.22)',
  className = '',
  children,
}) => {
  const clamped = Math.min(100, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const radius = Math.max(4, (size - strokeWidth) / 2);
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      {children && (
        <div className="absolute inset-0 flex items-center justify-center">
          {children}
        </div>
      )}
    </div>
  );
};

interface ThinkingWaveSvgProps {
  color?: string;
  className?: string;
}

/**
 * Smooth 5-bar animated SVG equalizer used while the AI tutor or deck builder generates content.
 */
export const ThinkingWaveSvg: React.FC<ThinkingWaveSvgProps> = ({
  color = '#7c3aed',
  className = '',
}) => {
  const delays = ['0ms', '120ms', '240ms', '360ms', '480ms'];
  return (
    <svg
      width="24"
      height="16"
      viewBox="0 0 24 16"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {delays.map((delay, idx) => (
        <rect
          key={delay}
          x={idx * 5}
          y={2}
          width="3"
          height="12"
          rx="1.5"
          fill={color}
          className="coolzz-eq-bar"
          style={{ animationDelay: delay }}
        />
      ))}
    </svg>
  );
};

interface SilentWavesSvgProps {
  className?: string;
}

/**
 * Custom acoustic-ring SVG illustrating silenced notifications (WhatsApp Silent Mode).
 */
export const SilentWavesSvg: React.FC<SilentWavesSvgProps> = ({ className = '' }) => (
  <svg
    width="28"
    height="28"
    viewBox="0 0 28 28"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <circle cx="14" cy="14" r="12" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1.5" />
    <path
      d="M9 11.5h3l4-3.2v11.4l-4-3.2H9a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Z"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <path
      d="M19 10.5c.9.9 1.4 2.1 1.4 3.5s-.5 2.6-1.4 3.5"
      stroke="currentColor"
      strokeOpacity="0.45"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <line
      x1="6.5"
      y1="21.5"
      x2="21.5"
      y2="6.5"
      stroke="#10b981"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
);

'use client';

import { useAnimatedNumber } from '@/lib/motion';

const RADIUS = 42;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Score ring. The number counts up and the moon travels the ring to the arc's tip. */
export function HealthOrbit({ score }: { score: number | null }): React.ReactElement {
  const normalized = score === null ? 0 : Math.max(0, Math.min(100, score));
  const value = useAnimatedNumber(normalized, 1100);
  const angle = (value / 100) * 2 * Math.PI;

  return (
    <div className="health-orbit">
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <circle className="health-orbit__track" cx="50" cy="50" r={RADIUS} />
        <circle
          className="health-orbit__value"
          cx="50"
          cy="50"
          r={RADIUS}
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - value / 100)}
        />
        <circle
          className="health-orbit__moon"
          cx={50 + RADIUS * Math.cos(angle)}
          cy={50 + RADIUS * Math.sin(angle)}
          r="3"
        />
      </svg>
      <div className="health-orbit__copy">
        <strong>{score === null ? '—' : Math.round(value)}</strong>
        <span>/100</span>
      </div>
    </div>
  );
}

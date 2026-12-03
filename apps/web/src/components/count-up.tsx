'use client';

import { useAnimatedNumber } from '@/lib/motion';

/** A whole number that counts up to its value, and keeps counting as the value changes. */
export function CountUp({
  value,
  duration,
  className,
}: {
  value: number;
  duration?: number;
  className?: string;
}): React.ReactElement {
  const display = useAnimatedNumber(value, duration);
  return <span className={className}>{Math.round(display)}</span>;
}

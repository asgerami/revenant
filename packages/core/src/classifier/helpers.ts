/**
 * Helper utilities for date and staleness calculations.
 * All functions are pure and deterministic.
 */

/**
 * Calculate the number of days elapsed between a past date and a reference date.
 * @param date - The past date to measure from (or null)
 * @param now - The reference date (current time)
 * @returns Number of days elapsed, or null if date is null
 */
export function daysSince(date: Date | null, now: Date): number | null {
  if (date === null) {
    return null;
  }
  const msPerDay = 1000 * 60 * 60 * 24;
  const diffMs = now.getTime() - date.getTime();
  return diffMs / msPerDay;
}

/**
 * Check if a date is older than a threshold number of days.
 * @param date - The date to check (or null)
 * @param now - The reference date (current time)
 * @param threshold - Number of days threshold
 * @returns true if date is older than threshold, false if date is null or within threshold
 */
export function isStale(
  date: Date | null,
  now: Date,
  threshold: number
): boolean {
  const days = daysSince(date, now);
  if (days === null) {
    return false;
  }
  return days > threshold;
}

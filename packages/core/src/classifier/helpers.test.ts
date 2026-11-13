import { describe, it, expect } from 'vitest';
import { daysSince, isStale } from './helpers';

describe('daysSince', () => {
  it('should calculate days between two dates', () => {
    const past = new Date('2023-01-01T00:00:00Z');
    const now = new Date('2023-01-11T00:00:00Z');
    expect(daysSince(past, now)).toBe(10);
  });

  it('should return null when date is null', () => {
    const now = new Date('2023-01-11T00:00:00Z');
    expect(daysSince(null, now)).toBe(null);
  });

  it('should handle dates exactly one year apart', () => {
    const past = new Date('2022-01-01T00:00:00Z');
    const now = new Date('2023-01-01T00:00:00Z');
    expect(daysSince(past, now)).toBe(365);
  });

  it('should handle same date (zero days)', () => {
    const date = new Date('2023-01-01T00:00:00Z');
    expect(daysSince(date, date)).toBe(0);
  });

  it('should handle fractional days', () => {
    const past = new Date('2023-01-01T00:00:00Z');
    const now = new Date('2023-01-01T12:00:00Z'); // 12 hours later
    expect(daysSince(past, now)).toBe(0.5);
  });

  it('should return a negative count when now is earlier than date', () => {
    const future = new Date('2023-01-11T00:00:00Z');
    const now = new Date('2023-01-01T00:00:00Z');
    expect(daysSince(future, now)).toBe(-10);
  });
});

describe('isStale', () => {
  it('should return true when date exceeds threshold', () => {
    const past = new Date('2021-01-01T00:00:00Z');
    const now = new Date('2023-01-02T00:00:00Z'); // More than 730 days
    expect(isStale(past, now, 730)).toBe(true);
  });

  it('should return false when date is within threshold', () => {
    const past = new Date('2022-01-01T00:00:00Z');
    const now = new Date('2023-01-01T00:00:00Z'); // Exactly 365 days
    expect(isStale(past, now, 730)).toBe(false);
  });

  it('should return false when date is null', () => {
    const now = new Date('2023-01-01T00:00:00Z');
    expect(isStale(null, now, 730)).toBe(false);
  });

  it('should handle exact threshold boundary', () => {
    const past = new Date('2021-01-01T00:00:00Z');
    const now = new Date('2023-01-01T00:00:00Z'); // Exactly 730 days
    expect(isStale(past, now, 730)).toBe(false);
  });

  it('should handle threshold boundary + 1 day', () => {
    const past = new Date('2021-01-01T00:00:00Z');
    const now = new Date('2023-01-02T00:00:00Z'); // 731 days
    expect(isStale(past, now, 730)).toBe(true);
  });

  it('should work with custom thresholds', () => {
    const past = new Date('2023-01-01T00:00:00Z');
    const now = new Date('2023-01-11T00:00:00Z'); // 10 days
    expect(isStale(past, now, 5)).toBe(true);
    expect(isStale(past, now, 15)).toBe(false);
  });

  it('should return false when date is after now', () => {
    const future = new Date('2023-01-11T00:00:00Z');
    const now = new Date('2023-01-01T00:00:00Z');
    expect(isStale(future, now, 0)).toBe(false);
  });
});

import { describe, it, expect, vi } from 'vitest';
import { fetchWithRetry, RetryError } from './retry.js';

const FAST = { initialDelayMs: 1, maxDelayMs: 1 };

describe('fetchWithRetry', () => {
  it('rethrows the same error after one attempt when shouldRetry returns false', async () => {
    const original = new Error('not found');
    const fn = vi.fn(async () => {
      throw original;
    });
    const shouldRetry = vi.fn(() => false);

    const caught = await fetchWithRetry(fn, { ...FAST, shouldRetry }).catch((e: unknown) => e);

    expect(caught).toBe(original);
    expect(caught).not.toBeInstanceOf(RetryError);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(shouldRetry).toHaveBeenCalledWith(original);
  });

  it('retries three times and throws RetryError by default', async () => {
    const original = new Error('server error');
    const fn = vi.fn(async () => {
      throw original;
    });

    const caught = await fetchWithRetry(fn, FAST).catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(RetryError);
    expect((caught as RetryError).lastError).toBe(original);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('keeps retrying while shouldRetry returns true', async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('flaky'))
      .mockResolvedValueOnce('ok');

    const result = await fetchWithRetry(fn, { ...FAST, shouldRetry: () => true });

    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

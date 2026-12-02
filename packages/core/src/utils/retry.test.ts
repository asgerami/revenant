import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWithRetry, RetryError, TimeoutError } from './retry.js';

const FAST = { initialDelayMs: 1, maxDelayMs: 1, timeoutMs: 100 };

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve();
  }
}

describe('fetchWithRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns a successful result with a per-attempt signal', async () => {
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, 'addEventListener');
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
    const fn = vi.fn(async (signal: AbortSignal) => {
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal.aborted).toBe(false);
      return 'ok';
    });

    await expect(fetchWithRetry(fn, { ...FAST, signal: controller.signal })).resolves.toBe(
      'ok'
    );

    expect(fn).toHaveBeenCalledTimes(1);
    expect(addListener).toHaveBeenCalledTimes(1);
    expect(removeListener).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries with a fresh signal after a retryable failure', async () => {
    const signals: AbortSignal[] = [];
    const fn = vi.fn(async (signal: AbortSignal) => {
      signals.push(signal);
      if (signals.length === 1) {
        throw new Error('flaky');
      }
      return 'ok';
    });

    const resultPromise = fetchWithRetry(fn, {
      ...FAST,
      shouldRetry: () => true,
    });
    await vi.advanceTimersByTimeAsync(1);

    await expect(resultPromise).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(signals[0]).not.toBe(signals[1]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rethrows the same error immediately when shouldRetry returns false', async () => {
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, 'addEventListener');
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
    const original = new Error('not found');
    const fn = vi.fn(async () => {
      throw original;
    });
    const shouldRetry = vi.fn(() => false);

    const caught = await fetchWithRetry(fn, {
      ...FAST,
      signal: controller.signal,
      shouldRetry,
    }).catch((error: unknown) => error);

    expect(caught).toBe(original);
    expect(caught).not.toBeInstanceOf(RetryError);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(shouldRetry).toHaveBeenCalledWith(original);
    expect(addListener).toHaveBeenCalledTimes(1);
    expect(removeListener).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborts the underlying operation when an attempt times out', async () => {
    let attemptSignal: AbortSignal | undefined;
    let lateRejectionObserved = false;

    const outcome = fetchWithRetry(
      (signal) => {
        attemptSignal = signal;
        return new Promise<string>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              queueMicrotask(() => {
                lateRejectionObserved = true;
                reject(new Error('operation rejected after abort'));
              });
            },
            { once: true }
          );
        });
      },
      { ...FAST, maxAttempts: 1, timeoutMs: 50 }
    ).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(50);
    const caught = await outcome;
    await flushMicrotasks();

    expect(caught).toBeInstanceOf(RetryError);
    expect((caught as RetryError).lastError).toBeInstanceOf(TimeoutError);
    expect(attemptSignal?.aborted).toBe(true);
    expect(attemptSignal?.reason).toBe((caught as RetryError).lastError);
    expect(lateRejectionObserved).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never retries caller cancellation and preserves its reason', async () => {
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, 'addEventListener');
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
    const reason = new Error('scan cancelled');
    const shouldRetry = vi.fn(() => true);
    let attemptSignal: AbortSignal | undefined;
    const fn = vi.fn((signal: AbortSignal) => {
      attemptSignal = signal;
      return new Promise<string>(() => undefined);
    });

    const outcome = fetchWithRetry(fn, {
      ...FAST,
      signal: controller.signal,
      shouldRetry,
    }).catch((error: unknown) => error);
    await flushMicrotasks();
    controller.abort(reason);

    await expect(outcome).resolves.toBe(reason);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(shouldRetry).not.toHaveBeenCalled();
    expect(attemptSignal?.aborted).toBe(true);
    expect(attemptSignal?.reason).toBe(reason);
    expect(addListener).toHaveBeenCalledTimes(1);
    expect(removeListener).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not start an attempt for an already-aborted caller', async () => {
    const controller = new AbortController();
    const reason = new Error('already cancelled');
    controller.abort(reason);
    const fn = vi.fn(async () => 'unreachable');

    const caught = await fetchWithRetry(fn, {
      ...FAST,
      signal: controller.signal,
    }).catch((error: unknown) => error);

    expect(caught).toBe(reason);
    expect(fn).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborts during backoff and clears the delay timer and listener', async () => {
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, 'addEventListener');
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
    const reason = new Error('cancel during backoff');
    const fn = vi.fn(async () => {
      throw new Error('retry me');
    });

    const outcome = fetchWithRetry(fn, {
      ...FAST,
      initialDelayMs: 1_000,
      maxDelayMs: 1_000,
      signal: controller.signal,
    }).catch((error: unknown) => error);
    await flushMicrotasks();

    expect(fn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort(reason);

    await expect(outcome).resolves.toBe(reason);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(addListener).toHaveBeenCalledTimes(2);
    expect(removeListener).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries three times and wraps the final retryable error', async () => {
    const original = new Error('server error');
    const fn = vi.fn(async () => {
      throw original;
    });

    const outcome = fetchWithRetry(fn, FAST).catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    const caught = await outcome;

    expect(caught).toBeInstanceOf(RetryError);
    expect((caught as RetryError).lastError).toBe(original);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});

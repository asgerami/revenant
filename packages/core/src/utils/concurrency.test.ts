import { describe, it, expect } from 'vitest';
import { mapWithConcurrency } from './concurrency';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets pending promise callbacks run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
}

describe('mapWithConcurrency', () => {
  it('keeps input order when calls finish out of order, and respects the limit', async () => {
    const items = [0, 1, 2, 3, 4, 5];
    const gates = items.map(() => deferred<string>());
    let inFlight = 0;
    let maxInFlight = 0;

    const run = mapWithConcurrency(items, 2, async (item, index) => {
      expect(index).toBe(item);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        return await gates[item]!.promise;
      } finally {
        inFlight--;
      }
    });

    // Finish in reverse order of start, one at a time.
    for (const order of [1, 0, 3, 2, 5, 4]) {
      await flush();
      gates[order]!.resolve(`v${order}`);
    }

    await expect(run).resolves.toEqual(['v0', 'v1', 'v2', 'v3', 'v4', 'v5']);
    expect(maxInFlight).toBe(2);
  });

  it('returns an empty array for empty input without calling fn', async () => {
    let calls = 0;
    const result = await mapWithConcurrency([], 3, async () => {
      calls++;
      return 1;
    });
    expect(result).toEqual([]);
    expect(calls).toBe(0);
  });

  it('rejects with the first error from fn', async () => {
    const gates = [deferred<number>(), deferred<number>()];
    const run = mapWithConcurrency([0, 1], 2, (item) => gates[item]!.promise);

    const first = new Error('first');
    const second = new Error('second');
    gates[1]!.reject(first);
    await flush();
    gates[0]!.reject(second);

    await expect(run).rejects.toBe(first);
  });

  it('treats a synchronous throw from fn as a rejection', async () => {
    const boom = new Error('sync');
    const run = mapWithConcurrency([1], 1, () => {
      throw boom;
    });
    await expect(run).rejects.toBe(boom);
  });

  it('starts no new calls after the first error', async () => {
    const items = [0, 1, 2, 3, 4];
    const gates = items.map(() => deferred<number>());
    const started: number[] = [];

    const run = mapWithConcurrency(items, 2, (item) => {
      started.push(item);
      return gates[item]!.promise;
    });
    const settled = run.catch((error: unknown) => error);

    expect(started).toEqual([0, 1]);
    const failure = new Error('fail');
    gates[0]!.reject(failure);
    await flush();
    // A slot frees up after the error; it must not be used.
    gates[1]!.resolve(1);
    await flush();

    expect(await settled).toBe(failure);
    expect(started).toEqual([0, 1]);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects limit %s with a RangeError without calling fn',
    async (limit) => {
      let calls = 0;
      const run = mapWithConcurrency([1, 2], limit, async (item) => {
        calls++;
        return item;
      });
      await expect(run).rejects.toBeInstanceOf(RangeError);
      expect(calls).toBe(0);
    }
  );
});

// Bounded-concurrency mapping for batched source lookups.

/**
 * Maps items with at most `limit` promises in flight. Results keep input order.
 *
 * - `limit` must be a positive integer; otherwise the returned promise rejects
 *   with a RangeError and `fn` is never called.
 * - Rejects with the first error from `fn` (a synchronous throw counts as a
 *   rejection). After the first error no new calls are started. Calls already
 *   in flight are not cancelled; their results and errors are ignored.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError(`mapWithConcurrency: limit must be a positive integer, got ${limit}`);
  }

  const total = items.length;
  const results = new Array<R>(total);
  if (total === 0) {
    return results;
  }

  return new Promise<R[]>((resolve, reject) => {
    let nextIndex = 0;
    let completed = 0;
    let failed = false;

    const fail = (error: unknown): void => {
      if (failed) return;
      failed = true;
      reject(error);
    };

    const launch = (): void => {
      if (failed || nextIndex >= total) return;
      const index = nextIndex++;

      let pending: Promise<R>;
      try {
        pending = Promise.resolve(fn(items[index] as T, index));
      } catch (error) {
        fail(error);
        return;
      }

      pending.then(
        (value) => {
          if (failed) return;
          results[index] = value;
          completed++;
          if (completed === total) {
            resolve(results);
          } else {
            launch();
          }
        },
        fail
      );
    };

    const initial = Math.min(limit, total);
    for (let i = 0; i < initial; i++) {
      launch();
    }
  });
}

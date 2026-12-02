// Scheduler, completion queue, bounded pool, exactly-once accounting, summary reducer.
import type {
  LifecycleState,
  ScanEvent,
  ScanSummary,
  ScanSummaryInput,
  ScanWarning,
} from '../types.js';

/** Injected timers so flush deadlines are controllable in tests. */
export interface Scheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realScheduler: Scheduler = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Async multi-producer, single-consumer completion queue. */
export class AsyncQueue<T> {
  private items: T[] = [];
  private waiter: { resolve: (r: IteratorResult<T, undefined>) => void; reject: (e: unknown) => void } | null =
    null;
  private closed = false;
  private failure: { error: unknown } | null = null;

  push(item: T): void {
    if (this.closed || this.failure) return;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve({ done: false, value: item });
    } else {
      this.items.push(item);
    }
  }

  /** Ends the queue. Buffered items are still delivered unless `discard` is set. */
  close(discard = false): void {
    if (this.closed) return;
    this.closed = true;
    if (discard) this.items = [];
    if (this.waiter && this.items.length === 0) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve({ done: true, value: undefined });
    }
  }

  /** Fails the queue; the consumer's next read rejects (buffered items are dropped). */
  fail(error: unknown): void {
    if (this.closed || this.failure) return;
    this.failure = { error };
    this.items = [];
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(error);
    }
  }

  next(): Promise<IteratorResult<T, undefined>> {
    if (this.failure) return Promise.reject(this.failure.error);
    const item = this.items.shift();
    if (item !== undefined) return Promise.resolve({ done: false, value: item });
    if (this.closed) return Promise.resolve({ done: true, value: undefined });
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
    });
  }
}

/**
 * Runs `fn` over items with at most `limit` in flight. Stops starting new items once
 * `isStopped()` is true. `fn` rejections propagate after started work settles.
 */
export async function runPool<T>(
  items: readonly T[],
  limit: number,
  isStopped: () => boolean,
  fn: (item: T) => Promise<void>
): Promise<void> {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError(`limit must be a positive integer, got ${limit}`);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      if (isStopped() || next >= items.length) return;
      await fn(items[next++] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Counting limiter: at most `limit` calls to `run` execute at once. */
export function createLimiter(limit: number): <R>(fn: () => Promise<R>) => Promise<R> {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError(`limit must be a positive integer, got ${limit}`);
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <R>(fn: () => Promise<R>): Promise<R> => {
    if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

/** Guards that each key is claimed exactly once. */
export class AccountingSet {
  private readonly keys = new Set<string>();
  /** Returns false when the key was already claimed. */
  claim(key: string): boolean {
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    return true;
  }
  get size(): number {
    return this.keys.size;
  }
}

export interface SummaryState {
  resultCount: number;
  errorCount: number;
  stateCounts: Record<LifecycleState, number>;
  allResultsComplete: boolean;
}

export function emptySummaryState(): SummaryState {
  return {
    resultCount: 0,
    errorCount: 0,
    stateCounts: { ALIVE: 0, DORMANT: 0, DYING: 0, DEAD: 0, ZOMBIE: 0 },
    allResultsComplete: true,
  };
}

/** Pure, commutative reducer step. */
export function reduceSummary(state: SummaryState, event: ScanEvent): SummaryState {
  if (event.type === 'error') return { ...state, errorCount: state.errorCount + 1 };
  return {
    resultCount: state.resultCount + 1,
    errorCount: state.errorCount,
    stateCounts: {
      ...state.stateCounts,
      [event.verdict.state]: state.stateCounts[event.verdict.state] + 1,
    },
    allResultsComplete: state.allResultsComplete && event.complete,
  };
}

/** Stable code/message order with exact duplicates removed. */
export function normalizeWarnings(warnings: readonly ScanWarning[]): ScanWarning[] {
  const seen = new Map<string, ScanWarning>();
  for (const w of warnings) seen.set(`${w.code}\u0000${w.message}\u0000${w.source ?? ''}`, w);
  return [...seen.values()].sort((a, b) =>
    a.code < b.code ? -1 : a.code > b.code ? 1 : a.message < b.message ? -1 : a.message > b.message ? 1 : 0
  );
}

export function buildSummary(args: {
  input: ScanSummaryInput;
  evaluationTime: Date;
  totalDependencies: number;
  state: SummaryState;
  warnings: readonly ScanWarning[];
}): ScanSummary {
  const { state } = args;
  return {
    input: args.input,
    evaluationTime: args.evaluationTime,
    totalDependencies: args.totalDependencies,
    resultCount: state.resultCount,
    errorCount: state.errorCount,
    stateCounts: { ...state.stateCounts },
    warnings: normalizeWarnings(args.warnings),
    complete: state.allResultsComplete && state.errorCount === 0,
  };
}

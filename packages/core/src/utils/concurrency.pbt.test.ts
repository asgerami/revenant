// Feature: prescriber, Property 16: Bounded concurrency preserves order
//
// For any list of items, limit between 1 and 16, and per-item completion delays,
// mapWithConcurrency(items, limit, fn) resolves to results in input order, calls fn once
// per item, and never has more than `limit` calls in flight.
//
// Delays are modelled with fc.scheduler(): an item with delay d awaits one microtask and
// then d scheduled steps. The scheduler releases pending steps in a generated order, so
// every interleaving of completions is reachable and failures shrink to a short schedule.
//
// **Validates: Requirements 5.11, 9.4**
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mapWithConcurrency } from './concurrency.js';

const NUM_RUNS = 200;
const MAX_ITEMS = 40;
const MAX_DELAY = 3;

interface Item {
  id: number;
  value: number;
  delay: number;
}

/** The mapping the property compares against: depends on the item only. */
function f(item: Item): { id: number; doubled: number } {
  return { id: item.id, doubled: item.value * 2 };
}

const limitArb = fc.integer({ min: 1, max: 16 });

const itemSpecArb = fc.record({
  value: fc.integer({ min: -1000, max: 1000 }),
  delay: fc.integer({ min: 0, max: MAX_DELAY }),
});

/** Item lists of 0 to MAX_ITEMS entries; the empty list gets its own weight so it always shows up. */
const itemsArb: fc.Arbitrary<Item[]> = fc
  .oneof(
    { arbitrary: fc.constant([]), weight: 1 },
    { arbitrary: fc.array(itemSpecArb, { maxLength: MAX_ITEMS }), weight: 9 }
  )
  .map((specs) => specs.map((spec, id) => ({ id, ...spec })));

/** Waits one microtask, then `delay` steps released by the scheduler. */
async function wait(s: fc.Scheduler, item: Item): Promise<void> {
  await Promise.resolve();
  for (let step = 0; step < item.delay; step++) {
    await s.schedule(Promise.resolve(), `item ${item.id} step ${step + 1}/${item.delay}`);
  }
}

describe('Property 16: Bounded concurrency preserves order', () => {
  it('resolves to items.map(f) in input order, calls fn once per item, and stays within the limit', async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), itemsArb, limitArb, async (s, items, limit) => {
        const calls: number[] = [];
        let inFlight = 0;
        let maxInFlight = 0;

        const run = mapWithConcurrency(items, limit, async (item, index) => {
          expect(index).toBe(item.id);
          calls.push(index);
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          try {
            await wait(s, item);
          } finally {
            inFlight--;
          }
          return f(item);
        });

        const results = await s.waitFor(run);

        expect(results).toEqual(items.map(f));
        // Once per item; calls start in input order.
        expect(calls).toEqual(items.map((item) => item.id));
        expect(maxInFlight).toBeLessThanOrEqual(limit);
        // The helper fills every slot: it reaches `limit` when there are enough items.
        expect(maxInFlight).toBe(Math.min(limit, items.length));
        expect(inFlight).toBe(0);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  type FailMode = 'ok' | 'async-reject' | 'sync-throw';

  interface FailingItem extends Item {
    mode: FailMode;
  }

  /** One to MAX_ITEMS items, at least one of which fails (asynchronously or by a synchronous throw). */
  const failingItemsArb: fc.Arbitrary<FailingItem[]> = fc
    .tuple(
      fc.array(
        fc.record({
          value: fc.integer({ min: -1000, max: 1000 }),
          delay: fc.integer({ min: 0, max: MAX_DELAY }),
          mode: fc.constantFrom<FailMode>('ok', 'ok', 'async-reject', 'sync-throw'),
        }),
        { minLength: 1, maxLength: MAX_ITEMS }
      ),
      fc.nat(),
      fc.constantFrom<FailMode>('async-reject', 'sync-throw')
    )
    .map(([specs, pick, forcedMode]) =>
      specs.map((spec, id) => ({
        id,
        ...spec,
        mode: id === pick % specs.length && spec.mode === 'ok' ? forcedMode : spec.mode,
      }))
    );

  type Event =
    | { type: 'start'; id: number }
    | { type: 'resolve'; id: number }
    | { type: 'reject'; id: number };

  // "In time" means the order in which the helper can first observe settlements. A promise's
  // reactions run in registration order, back to back, so a `.then` attached just before
  // returning the promise from fn runs immediately before the helper's own handler for it. A
  // synchronous throw is observed at the moment it is thrown. Logging at the body instead is
  // too early: an item that resolved one microtask before another rejected may still (and
  // correctly) hand its slot to a new call, and that call may throw before the queued rejection
  // is handled.
  it('rejects with the error of the first item to reject in time, and starts no call after that', async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), failingItemsArb, limitArb, async (s, items, limit) => {
        const errors = items.map((item) => new Error(`item ${item.id} failed`));
        const log: Event[] = [];
        let inFlight = 0;
        let maxInFlight = 0;

        const fn = (item: FailingItem): Promise<{ id: number; doubled: number }> => {
          log.push({ type: 'start', id: item.id });
          if (item.mode === 'sync-throw') {
            log.push({ type: 'reject', id: item.id });
            throw errors[item.id];
          }
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          const pending = (async () => {
            try {
              await wait(s, item);
            } finally {
              inFlight--;
            }
            if (item.mode === 'async-reject') {
              throw errors[item.id];
            }
            return f(item);
          })();
          pending.then(
            () => log.push({ type: 'resolve', id: item.id }),
            () => log.push({ type: 'reject', id: item.id })
          );
          return pending;
        };

        const run = mapWithConcurrency(items, limit, fn);
        const outcome = await s.waitFor(run).then(
          (value) => ({ status: 'resolved' as const, value }),
          (error: unknown) => ({ status: 'rejected' as const, error })
        );

        // Release the calls still in flight; their freed slots must stay unused.
        await s.waitIdle();

        const firstReject = log.findIndex((event) => event.type === 'reject');
        expect(firstReject).toBeGreaterThanOrEqual(0);
        const firstRejectEvent = log[firstReject]!;

        expect(outcome.status).toBe('rejected');
        if (outcome.status === 'rejected') {
          expect(outcome.error).toBe(errors[firstRejectEvent.id]);
        }

        // No call starts after the first rejection, even as in-flight calls free their slots.
        const startsAfter = log.slice(firstReject + 1).filter((event) => event.type === 'start');
        expect(startsAfter).toEqual([]);

        // Calls start in input order, at most once each, and stay within the limit.
        const started = log.filter((event) => event.type === 'start').map((event) => event.id);
        expect(started).toEqual(started.map((_, i) => i));
        expect(maxInFlight).toBeLessThanOrEqual(limit);
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

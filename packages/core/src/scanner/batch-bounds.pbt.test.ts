import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { namesArb, runFake, syntheticRepo } from './pbt-helpers.arbitraries.js';

// Feature: scanner, Property 6: Source concurrency and batch bounds
describe('Property 6: Source concurrency and batch bounds', () => {
  it('npm, batch size, GitHub group size and batches-in-flight never exceed their limits', async () => {
    await fc.assert(
      fc.asyncProperty(
        namesArb(130),
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 1, max: 2 }),
        async (names, npmConcurrency, batchSize, githubBatchSize, maxBatchesInFlight) => {
          const { events, stats } = await runFake(
            syntheticRepo(names),
            { pkgs: {} },
            { npmConcurrency, batchSize, githubBatchSize, maxBatchesInFlight }
          );
          expect(events).toHaveLength(names.length);
          expect(stats.npmMax).toBeLessThanOrEqual(npmConcurrency);
          expect(stats.batchesMax).toBeLessThanOrEqual(maxBatchesInFlight);
          for (const c of stats.osvCalls) expect(c).toBeLessThanOrEqual(batchSize);
          for (const c of stats.githubCalls) expect(c).toBeLessThanOrEqual(githubBatchSize);
          expect(stats.osvCalls.reduce((a, b) => a + b, 0)).toBe(names.length);
          expect(stats.osvCalls.length).toBe(stats.downloadsCalls.length);
        }
      ),
      { numRuns: 100 }
    );
  });
});

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { namesArb, runFake, syntheticRepo } from './pbt-helpers.arbitraries.js';

// Feature: scanner, Property 10: Source degradation truthfulness
describe('Property 10: Source degradation truthfulness', () => {
  it('failed sources never become authoritative absence and always mark results incomplete', async () => {
    await fc.assert(
      fc.asyncProperty(
        namesArb(12),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        async (names, githubFails, osvFails, downloadsFail) => {
          const { events } = await runFake(syntheticRepo(names), { pkgs: {}, githubFails, osvFails, downloadsFail });
          for (const e of events) {
            if (e.type !== 'result') throw new Error('unexpected error event');
            const codes = e.warnings.map((w) => w.code);
            if (githubFails) {
              expect(e.signals.repoStatus).toBe('unknown');
              expect(e.signals.repoStatus).not.toBe('missing');
              expect(codes).toContain('github-unavailable');
            }
            if (osvFails) {
              expect(e.signals.vulns).toEqual([]);
              expect(codes).toContain('osv-unavailable');
            }
            if (downloadsFail) {
              expect(e.signals.weeklyDownloads).toBeNull();
              expect(codes).toContain('downloads-unavailable');
            }
            expect(e.complete).toBe(!(githubFails || osvFails || downloadsFail));
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});

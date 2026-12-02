import fc from 'fast-check';
import { scanLoadedRepository, type ScanOptions } from './engine.js';
import { NOW, makeFakes, syntheticRepo, type FakeConfig } from './testkit.arbitraries.js';
import type { LoadedRepository, ScanEvent, ScanSummary } from '../types.js';

export const nameArb = fc
  .tuple(fc.boolean(), fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/))
  .map(([scoped, n]) => (scoped ? `@s/${n}` : n));
export const namesArb = (max: number) => fc.uniqueArray(nameArb, { minLength: 0, maxLength: max });

export async function runFake(
  repo: LoadedRepository,
  config: FakeConfig,
  options: ScanOptions = {}
): Promise<{ events: ScanEvent[]; summary: ScanSummary; stats: ReturnType<typeof makeFakes>['stats'] }> {
  const { deps, stats } = makeFakes(config);
  const gen = scanLoadedRepository(repo, { now: NOW, ...options, deps }, undefined);
  const events: ScanEvent[] = [];
  for (;;) {
    const r = await gen.next();
    if (r.done) return { events, summary: r.value, stats };
    events.push(r.value);
  }
}
export { syntheticRepo };

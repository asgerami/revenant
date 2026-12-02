import {
  classify,
  createNpmCandidateFetcher,
  fetchNpmLatest,
  fetchPackageSignals,
  loadE18eIndex,
  prescribe,
  type CandidateFetcher,
  type PackageSignals,
  type PrescriptionResult,
} from '@revenant/core';
import { asRecord, requireNpmName } from './common.js';

export interface ReplacementDeps {
  latestVersion?: (name: string) => Promise<string>;
  fetchSignals?: (name: string, version: string, opts: { githubToken?: string }) => Promise<PackageSignals>;
  prescribe?: typeof prescribe;
  index?: () => ReturnType<typeof loadE18eIndex>;
  fetcher?: (opts: { githubToken?: string }) => CandidateFetcher;
  now?: () => Date;
  githubToken?: string;
}

export async function getReplacementsTool(
  args: unknown,
  deps: ReplacementDeps = {}
): Promise<{ name: string; version: string; state: string; result: PrescriptionResult }> {
  const a = asRecord(args);
  const name = requireNpmName(a['name']);
  const opts = deps.githubToken ? { githubToken: deps.githubToken } : {};
  const version = await (deps.latestVersion ?? (async (n: string) => (await fetchNpmLatest(n)).version))(name);
  const signals = await (deps.fetchSignals ?? fetchPackageSignals)(name, version, opts);
  const now = (deps.now ?? (() => new Date()))();
  const result = await (deps.prescribe ?? prescribe)(signals, now, {
    index: (deps.index ?? loadE18eIndex)(),
    fetcher: (deps.fetcher ?? createNpmCandidateFetcher)(opts),
  });
  return { name, version, state: classify(signals, now).state, result };
}

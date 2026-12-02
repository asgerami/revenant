import { classify, fetchPackageSignals, type LifecycleVerdict, type PackageSignals } from '@revenant/core';
import { asRecord, requireNpmName, requireVersion } from './common.js';

export interface ClassifyDeps {
  fetchSignals?: (name: string, version: string, opts: { githubToken?: string }) => Promise<PackageSignals>;
  now?: () => Date;
  githubToken?: string;
}

export async function classifyPackageTool(
  args: unknown,
  deps: ClassifyDeps = {}
): Promise<{ signals: PackageSignals; verdict: LifecycleVerdict }> {
  const a = asRecord(args);
  const name = requireNpmName(a['name']);
  const version = requireVersion(a['version']);
  const opts = deps.githubToken ? { githubToken: deps.githubToken } : {};
  const signals = await (deps.fetchSignals ?? fetchPackageSignals)(name, version, opts);
  const verdict = classify(signals, (deps.now ?? (() => new Date()))());
  return { signals, verdict };
}

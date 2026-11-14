/**
 * Candidate resolver.
 *
 * Looks up every npm candidate of a plan through an injected CandidateFetcher
 * (one batch call) and classifies each candidate that was found, using the
 * caller's `now`. Apart from calling the fetcher, it reads no clock, network,
 * or global state. Fetcher failures never escape: they become `lookup-failed`
 * outcomes so the prescriber can still return a result (Requirement 11.5).
 */

import { classify } from '../classifier/index.js';
import type { LifecycleVerdict, PackageSignals } from '../types.js';
import type { NpmCandidate } from './plan.js';

/** Result of looking up one candidate name. */
export type CandidateLookup =
  | { status: 'found'; signals: PackageSignals }
  | { status: 'not-found' }
  | { status: 'error'; message: string };

/** Injected I/O: looks up all candidate names of one package in one call. */
export interface CandidateFetcher {
  lookup(names: readonly string[]): Promise<ReadonlyMap<string, CandidateLookup>>;
}

/** What happened to one candidate, in candidate order. */
export type CandidateOutcome =
  | {
      packageName: string;
      status: 'classified';
      version: string;
      verdict: LifecycleVerdict;
      weeklyDownloads: number | null;
    }
  | { packageName: string; status: 'not-found' }
  | { packageName: string; status: 'lookup-failed'; message: string };

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Distinct names in order of first appearance. */
function uniqueNames(candidates: readonly NpmCandidate[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const { packageName } of candidates) {
    if (seen.has(packageName)) continue;
    seen.add(packageName);
    names.push(packageName);
  }
  return names;
}

function toOutcome(
  packageName: string,
  lookup: CandidateLookup | undefined,
  now: Date
): CandidateOutcome {
  if (lookup === undefined) {
    return {
      packageName,
      status: 'lookup-failed',
      message: `No lookup result for ${packageName}`,
    };
  }
  switch (lookup.status) {
    case 'found':
      return {
        packageName,
        status: 'classified',
        version: lookup.signals.resolvedVersion,
        verdict: classify(lookup.signals, now),
        weeklyDownloads: lookup.signals.weeklyDownloads,
      };
    case 'not-found':
      return { packageName, status: 'not-found' };
    case 'error':
      return { packageName, status: 'lookup-failed', message: lookup.message };
  }
}

/**
 * Resolves candidates to outcomes, one per candidate, in candidate order.
 *
 * - An empty list returns `[]` without calling the fetcher.
 * - Otherwise `fetcher.lookup` is called once with the distinct names in order
 *   of first appearance. Plans are already de-duplicated, so for a plan this is
 *   exactly its candidate names.
 * - A synchronous throw or a rejected promise turns every candidate into
 *   `lookup-failed` with the error message.
 * - `found` is classified with the given `now`; `not-found` stays `not-found`;
 *   `error` or a missing key becomes `lookup-failed`.
 */
export async function resolveCandidates(
  candidates: readonly NpmCandidate[],
  fetcher: CandidateFetcher,
  now: Date
): Promise<CandidateOutcome[]> {
  if (candidates.length === 0) return [];

  let results: ReadonlyMap<string, CandidateLookup>;
  try {
    results = await fetcher.lookup(uniqueNames(candidates));
  } catch (error) {
    const message = errorMessage(error);
    return candidates.map(({ packageName }) => ({
      packageName,
      status: 'lookup-failed' as const,
      message,
    }));
  }

  return candidates.map(({ packageName }) =>
    toOutcome(packageName, results.get(packageName), now)
  );
}

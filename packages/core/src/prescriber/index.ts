/**
 * Prescriber entry point (blueprint section 5).
 *
 * `prescribe` runs the three stages in sequence:
 * 1. planPrescriptions (pure): classifies the subject at `now` and builds the
 *    upgrade, the dependency-free prescriptions, and the npm candidates.
 * 2. resolveCandidates (async, injected I/O): looks up and classifies the
 *    candidates. Skipped when the plan has none, so ALIVE and DORMANT packages
 *    never reach the fetcher (Requirement 1.3).
 * 3. assemblePrescriptions (pure): rejects DEAD and ZOMBIE candidates, ranks
 *    and orders the rest, and adds the fork fallback.
 *
 * The same `now` reaches every classification (Requirement 11.2). Fetcher
 * failures become `lookup-failed` rejections inside resolveCandidates, so
 * `prescribe` resolves even when the fetcher throws or rejects
 * (Requirement 11.5).
 */

import type { E18eIndex } from '../sources/e18e/parser.js';
import type { PackageSignals, PrescriptionResult } from '../types.js';
import { assemblePrescriptions } from './assemble.js';
import { planPrescriptions } from './plan.js';
import { resolveCandidates, type CandidateFetcher, type CandidateOutcome } from './resolve.js';

export interface PrescribeDeps {
  /** e18e replacement index, usually `loadE18eIndex()`. */
  index: E18eIndex;
  /** Candidate lookups, usually `createNpmCandidateFetcher()`. */
  fetcher: CandidateFetcher;
}

/** Prescriptions for one package, evaluated at `now`. */
export async function prescribe(
  signals: PackageSignals,
  now: Date,
  deps: PrescribeDeps
): Promise<PrescriptionResult> {
  const plan = planPrescriptions(signals, now, deps.index);
  const outcomes: CandidateOutcome[] =
    plan.candidates.length > 0 ? await resolveCandidates(plan.candidates, deps.fetcher, now) : [];
  return assemblePrescriptions(plan, outcomes);
}

export { planPrescriptions, assemblePrescriptions, resolveCandidates };
export { parseDeprecationMessage } from './deprecation-parser.js';
export { createNpmCandidateFetcher } from './npm-candidate-fetcher.js';
export type { NpmCandidateFetcherOptions } from './npm-candidate-fetcher.js';
export type { NpmCandidate, PrescriptionPlan, DirectPrescription } from './plan.js';
export type { CandidateFetcher, CandidateLookup, CandidateOutcome } from './resolve.js';

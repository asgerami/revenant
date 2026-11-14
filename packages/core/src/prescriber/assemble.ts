/**
 * Prescription assembler.
 *
 * Pure: combines a PrescriptionPlan with the resolver's candidate outcomes
 * into a PrescriptionResult. It rejects DEAD and ZOMBIE candidates, ranks the
 * remaining npm candidates, groups every prescription by kind, and adds the
 * fork-and-patch fallback when nothing else is left. No clock, network, or
 * global state; inputs are not modified.
 */

import type {
  ForkPrescription,
  NpmPrescription,
  Prescription,
  PrescriptionResult,
  RejectedCandidate,
} from '../types.js';
import { ELIGIBLE_STATES, SOURCE_LABELS, type NpmCandidate, type PrescriptionPlan } from './plan.js';
import type { CandidateOutcome } from './resolve.js';

/**
 * Order of prescription kinds in a result (decision D4). Dependency-free fixes
 * come before npm packages; moving `npm` earlier is a change to this array.
 */
export const KIND_ORDER: readonly Prescription['kind'][] = [
  'upgrade',
  'removal',
  'native',
  'snippet',
  'npm',
  'fork',
];

const KIND_RANK: ReadonlyMap<Prescription['kind'], number> = new Map(
  KIND_ORDER.map((kind, index) => [kind, index])
);

/** States that make a found candidate unsuitable as a replacement. */
const REJECTED_STATES: ReadonlySet<string> = new Set(['DEAD', 'ZOMBIE']);

/**
 * Ranking of npm prescriptions (Requirement 6.3 to 6.5): score descending,
 * then weekly downloads descending with null after every number, then package
 * name ascending by UTF-16 code unit. Returns a negative number when `a`
 * comes first.
 */
export function compareNpmPrescriptions(a: NpmPrescription, b: NpmPrescription): number {
  if (a.verdict.score !== b.verdict.score) return b.verdict.score - a.verdict.score;

  const da = a.weeklyDownloads;
  const db = b.weeklyDownloads;
  if (da !== db) {
    if (da === null) return 1;
    if (db === null) return -1;
    return db - da;
  }

  if (a.packageName < b.packageName) return -1;
  if (a.packageName > b.packageName) return 1;
  return 0;
}

function npmPrescription(
  candidate: NpmCandidate,
  outcome: Extract<CandidateOutcome, { status: 'classified' }>
): NpmPrescription {
  const { packageName, source, docsUrl } = candidate;
  const { version, verdict } = outcome;
  return {
    kind: 'npm',
    source,
    packageName,
    version,
    verdict,
    weeklyDownloads: outcome.weeklyDownloads,
    docsUrl,
    reason:
      `${SOURCE_LABELS[source]} suggests ${packageName}. ` +
      `${packageName}@${version} is ${verdict.state} with a health score of ${verdict.score}/100.`,
  };
}

function forkPrescription(packageName: string, failedNames: readonly string[]): ForkPrescription {
  if (failedNames.length > 0) {
    return {
      kind: 'fork',
      source: 'fallback',
      cause: 'lookup-failed',
      message: 'Replacement candidates could not be checked',
      reason:
        `Replacement candidates (${failedNames.join(', ')}) could not be checked. ` +
        `Fork ${packageName}, apply the fix in your fork, and depend on the fork, or scan again later.`,
    };
  }
  return {
    kind: 'fork',
    source: 'fallback',
    cause: 'none-found',
    message: 'No known replacement yet',
    reason:
      `No known replacement yet. Fork ${packageName}, apply the fix in your fork, ` +
      `and depend on the fork until a maintained replacement exists.`,
  };
}

/**
 * Builds the final result for one package.
 *
 * - Ineligible plans (ALIVE, DORMANT) give no prescriptions, no rejections,
 *   and `complete: true`.
 * - Each candidate is matched to the outcome with the same name. A classified
 *   DEAD or ZOMBIE candidate is rejected as `dead`; another classified state
 *   becomes an npm prescription; `not-found` is rejected as `not-on-npm`;
 *   `lookup-failed` or a missing outcome is rejected as `lookup-failed`.
 * - Prescriptions are grouped by KIND_ORDER (stable), npm ones ranked by
 *   compareNpmPrescriptions. A fork is added only when nothing else remains.
 * - `complete` is false exactly when some candidate was `lookup-failed`.
 */
export function assemblePrescriptions(
  plan: PrescriptionPlan,
  outcomes: readonly CandidateOutcome[]
): PrescriptionResult {
  const { packageName, state } = plan;
  if (!ELIGIBLE_STATES.has(state)) {
    return { packageName, state, prescriptions: [], rejected: [], complete: true };
  }

  const outcomeByName = new Map<string, CandidateOutcome>();
  for (const outcome of outcomes) {
    if (!outcomeByName.has(outcome.packageName)) outcomeByName.set(outcome.packageName, outcome);
  }

  const npm: NpmPrescription[] = [];
  const rejected: RejectedCandidate[] = [];
  const seen = new Set<string>();

  for (const candidate of plan.candidates) {
    const name = candidate.packageName;
    if (seen.has(name)) continue; // Requirement 6.6: each name at most once
    seen.add(name);

    const outcome = outcomeByName.get(name);
    const base = { packageName: name, source: candidate.source };

    if (outcome === undefined) {
      rejected.push({ ...base, reason: 'lookup-failed', detail: `No lookup result for ${name}` });
      continue;
    }

    switch (outcome.status) {
      case 'classified': {
        const { verdict, version } = outcome;
        if (REJECTED_STATES.has(verdict.state)) {
          rejected.push({
            ...base,
            reason: 'dead',
            detail: `${name}@${version} is ${verdict.state} (score ${verdict.score}/100)`,
          });
        } else {
          npm.push(npmPrescription(candidate, outcome));
        }
        break;
      }
      case 'not-found':
        rejected.push({
          ...base,
          reason: 'not-on-npm',
          detail: `${name} does not exist on the npm registry`,
        });
        break;
      case 'lookup-failed':
        rejected.push({ ...base, reason: 'lookup-failed', detail: outcome.message });
        break;
    }
  }

  npm.sort(compareNpmPrescriptions);

  // Array.prototype.sort is stable, so planner order is kept within each kind.
  const direct = [...plan.direct].sort(
    (a, b) => (KIND_RANK.get(a.kind) ?? 0) - (KIND_RANK.get(b.kind) ?? 0)
  );

  const prescriptions: Prescription[] = [
    ...(plan.upgrade !== null ? [plan.upgrade] : []),
    ...direct,
    ...npm,
  ];

  const failedNames = rejected
    .filter((r) => r.reason === 'lookup-failed')
    .map((r) => r.packageName);

  if (prescriptions.length === 0) {
    prescriptions.push(forkPrescription(packageName, failedNames));
  }

  return {
    packageName,
    state,
    prescriptions,
    rejected,
    complete: failedNames.length === 0,
  };
}

/**
 * Candidate planner.
 *
 * Pure: turns a package's signals, the evaluation time, and the e18e index
 * into a PrescriptionPlan. It classifies the subject, builds the upgrade
 * prescription (DYING only), translates e18e entries by type, and collects
 * npm candidates from e18e and the deprecation message. Candidates are
 * looked up later by the resolver; nothing here touches the network or clock.
 */

import { classify } from '../classifier/index.js';
import {
  getE18eMapping,
  isValidNpmName,
  type E18eManifestName,
  type E18eMapping,
  type E18eIndex,
} from '../sources/e18e/parser.js';
import type {
  E18ePrescriptionSource,
  LifecycleState,
  NativePrescription,
  NpmCandidateSource,
  PackageSignals,
  RemovalPrescription,
  SnippetPrescription,
  UpgradePrescription,
} from '../types.js';
import { compareSemver, parseSemver, type SemVer } from '../utils/semver.js';
import { parseDeprecationMessage } from './deprecation-parser.js';

/** States that receive prescriptions. */
export const ELIGIBLE_STATES: ReadonlySet<LifecycleState> = new Set<LifecycleState>([
  'DEAD',
  'ZOMBIE',
  'DYING',
]);

/** An npm package proposed as a replacement; must be looked up before it is suggested. */
export interface NpmCandidate {
  packageName: string;
  source: NpmCandidateSource;
  docsUrl: string | null;
}

export type DirectPrescription = RemovalPrescription | NativePrescription | SnippetPrescription;

export interface PrescriptionPlan {
  packageName: string;
  state: LifecycleState;
  upgrade: UpgradePrescription | null;
  direct: DirectPrescription[];
  candidates: NpmCandidate[];
}

const MANIFEST_SOURCE: Record<E18eManifestName, E18ePrescriptionSource> = {
  preferred: 'e18e-preferred',
  native: 'e18e-native',
  'micro-utilities': 'e18e-micro',
};

/** Human-readable label of each source, used at the start of reason text. */
export const SOURCE_LABELS: Readonly<Record<NpmCandidateSource, string>> = {
  'e18e-preferred': 'e18e (preferred)',
  'e18e-native': 'e18e (native)',
  'e18e-micro': 'e18e (micro-utilities)',
  'deprecation-message': 'The npm deprecation notice',
};

function upgradeReason(toVersion: string, fixes: string[], unfixed: string[]): string {
  const noun = fixes.length === 1 ? 'vulnerability' : 'vulnerabilities';
  let reason = `Upgrade to ${toVersion} to fix ${fixes.length} known ${noun}: ${fixes.join(', ')}.`;
  if (unfixed.length > 0) {
    reason += ` ${unfixed.length} remain without a fix: ${unfixed.join(', ')}.`;
  }
  return reason;
}

/**
 * Requirement 10. Target is the highest parseable fixedVersion across all
 * vulnerabilities (SemVer precedence), keeping the original string.
 * Vulnerabilities whose fixedVersion is null or unparseable count as unfixed.
 */
function planUpgrade(signals: PackageSignals): UpgradePrescription | null {
  let best: { parsed: SemVer; raw: string } | null = null;
  const fixes: string[] = [];
  const unfixed: string[] = [];

  for (const vuln of signals.vulns) {
    const raw = vuln.fixedVersion;
    const parsed = raw === null ? null : parseSemver(raw);
    if (raw === null || parsed === null) {
      unfixed.push(vuln.id);
      continue;
    }
    fixes.push(vuln.id);
    if (best === null || compareSemver(parsed, best.parsed) > 0) {
      best = { parsed, raw };
    }
  }

  if (best === null) return null;
  return {
    kind: 'upgrade',
    source: 'osv',
    toVersion: best.raw,
    fixes,
    unfixed,
    reason: upgradeReason(best.raw, fixes, unfixed),
  };
}

function nativeReason(source: E18ePrescriptionSource, api: string): string {
  return `${SOURCE_LABELS[source]} lists the built-in ${api} as a replacement.`;
}

/** Requirement 3. Translates the subject's e18e entries in manifest order. */
function planE18e(
  mapping: E18eMapping,
  subjectName: string,
  direct: DirectPrescription[],
  candidates: NpmCandidate[]
): void {
  const source = MANIFEST_SOURCE[mapping.manifest];
  const label = SOURCE_LABELS[source];

  for (const entry of mapping.entries) {
    const docsUrl = entry.docsUrl ?? mapping.docsUrl;

    switch (entry.type) {
      case 'documented': {
        const module = entry.replacementModule;
        if (module === subjectName) break;
        if (!module.startsWith('node:') && isValidNpmName(module)) {
          candidates.push({ packageName: module, source, docsUrl });
        } else {
          // D6: Node built-ins and framework built-ins cannot be looked up on npm.
          direct.push({
            kind: 'native',
            source,
            api: module,
            description: null,
            docsUrl,
            engines: [],
            reason: nativeReason(source, module),
          });
        }
        break;
      }
      case 'native':
        direct.push({
          kind: 'native',
          source,
          api: entry.id,
          description: entry.description,
          docsUrl,
          engines: entry.engines.map((e) => ({ ...e })),
          reason: nativeReason(source, entry.id),
        });
        break;
      case 'removal':
        direct.push({
          kind: 'removal',
          source,
          description: entry.description,
          docsUrl,
          reason: `${label} says ${subjectName} is no longer needed: ${entry.description}`,
        });
        break;
      case 'simple':
        direct.push({
          kind: 'snippet',
          source,
          description: entry.description,
          example: entry.example,
          docsUrl,
          reason: `${label} lists a short code replacement: ${entry.description}`,
        });
        break;
    }
  }
}

/** Keeps the first candidate for each package name (Requirement 4.14). */
function dedupeCandidates(candidates: NpmCandidate[]): NpmCandidate[] {
  const seen = new Set<string>();
  const result: NpmCandidate[] = [];
  for (const candidate of candidates) {
    if (seen.has(candidate.packageName)) continue;
    seen.add(candidate.packageName);
    result.push(candidate);
  }
  return result;
}

/**
 * Builds the prescription plan for one package. Pure: the classification uses
 * the given `now`, and inputs are not modified.
 */
export function planPrescriptions(
  signals: PackageSignals,
  now: Date,
  index: E18eIndex
): PrescriptionPlan {
  const { state } = classify(signals, now);
  const plan: PrescriptionPlan = {
    packageName: signals.name,
    state,
    upgrade: null,
    direct: [],
    candidates: [],
  };
  if (!ELIGIBLE_STATES.has(state)) return plan;

  if (state === 'DYING') plan.upgrade = planUpgrade(signals);

  const candidates: NpmCandidate[] = [];
  const mapping = getE18eMapping(index, signals.name);
  if (mapping !== null) planE18e(mapping, signals.name, plan.direct, candidates);

  if (signals.deprecatedMessage !== null) {
    for (const name of parseDeprecationMessage(signals.deprecatedMessage, signals.name)) {
      candidates.push({ packageName: name, source: 'deprecation-message', docsUrl: null });
    }
  }

  plan.candidates = dedupeCandidates(candidates);
  return plan;
}

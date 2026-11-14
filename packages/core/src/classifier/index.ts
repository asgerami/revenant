import type { PackageSignals, LifecycleState, LifecycleVerdict } from '../types.js';
import { daysSince, isStale } from './helpers.js';

// Constants
export const STALE_DAYS = 730; // 2 years
export const ZOMBIE_DOWNLOADS = 100_000; // weekly downloads threshold

// Score penalties
const PENALTY_DEPRECATED = 60;
const PENALTY_ARCHIVED = 50;
const PENALTY_MISSING = 40;
const PENALTY_VULN_CRITICAL_UNFIXED = 35;
const PENALTY_VULN_UNFIXED = 25;
const PENALTY_VULN_FIXED_UNPATCHED = 10;
const PENALTY_STALENESS_MAX = 30;
const STALENESS_START_YEARS = 1;
const STALENESS_END_YEARS = 5;

/**
 * Publish staleness for state rules. A null lastPublishAt counts as stale
 * (Requirement 5.1). `isStale` itself keeps null → false, which is what the
 * commit-age rules rely on (Requirement 5.2).
 */
function isPublishStale(signals: PackageSignals, now: Date): boolean {
  return (
    signals.lastPublishAt === null ||
    isStale(signals.lastPublishAt, now, STALE_DAYS)
  );
}

/**
 * Classify a package's lifecycle state based on signals.
 * Evaluates rules in priority order: DEAD → ZOMBIE → DYING → DORMANT → ALIVE
 *
 * @param signals - Package signals containing all metadata
 * @param now - Reference timestamp for staleness calculations
 * @returns The lifecycle state
 */
export function classifyState(
  signals: PackageSignals,
  now: Date
): LifecycleState {
  // Requirement 5.1: a null lastPublishAt is treated as infinitely old.
  const publishStale = isPublishStale(signals, now);

  // Rule 1: DEAD
  // - deprecatedMessage is set, OR
  // - repoStatus is archived/disabled, OR
  // - repoStatus is missing AND lastPublishAt is stale
  const isDead =
    signals.deprecatedMessage !== null ||
    signals.repoStatus === 'archived' ||
    signals.repoStatus === 'disabled' ||
    (signals.repoStatus === 'missing' && publishStale);

  // Rule 2: ZOMBIE
  // - Meets DEAD criteria AND high downloads
  if (isDead) {
    const downloads = signals.weeklyDownloads ?? 0;
    if (downloads >= ZOMBIE_DOWNLOADS) {
      return 'ZOMBIE';
    }
    return 'DEAD';
  }

  // Rule 3: DYING
  // - Any unfixed vulnerability, OR
  // - Has vulnerabilities AND stale commits
  const hasUnfixedVuln = signals.vulns.some((v) => v.hasFix === false);
  const hasVulnsAndStaleCommits =
    signals.vulns.length > 0 && isStale(signals.lastCommitAt, now, STALE_DAYS);

  if (hasUnfixedVuln || hasVulnsAndStaleCommits) {
    return 'DYING';
  }

  // Rule 4: DORMANT
  // - Both publish and commit dates are stale AND
  // - No vulnerabilities AND
  // - Not DEAD or ZOMBIE
  const staleCommit = isStale(signals.lastCommitAt, now, STALE_DAYS);
  const noVulns = signals.vulns.length === 0;

  if (publishStale && staleCommit && noVulns) {
    return 'DORMANT';
  }

  // Rule 5: ALIVE (default)
  return 'ALIVE';
}

/**
 * Calculate a health score for a package based on signals.
 * Starts at 100, applies penalties, clamps to [0, 100], and rounds down.
 *
 * @param signals - Package signals containing all metadata
 * @param now - Reference timestamp for staleness calculations
 * @returns Health score (0-100, integer)
 */
export function calculateScore(signals: PackageSignals, now: Date): number {
  let score = 100;

  // Deprecation penalty
  if (signals.deprecatedMessage !== null) {
    score -= PENALTY_DEPRECATED;
  }

  // Repository status penalties
  if (signals.repoStatus === 'archived') {
    score -= PENALTY_ARCHIVED;
  } else if (signals.repoStatus === 'missing') {
    score -= PENALTY_MISSING;
  }

  // Vulnerability penalties
  for (const vuln of signals.vulns) {
    if (vuln.hasFix === false) {
      if (vuln.severity === 'CRITICAL') {
        score -= PENALTY_VULN_CRITICAL_UNFIXED;
      } else {
        score -= PENALTY_VULN_UNFIXED;
      }
    } else if (
      vuln.hasFix === true &&
      isStale(signals.lastCommitAt, now, STALE_DAYS)
    ) {
      score -= PENALTY_VULN_FIXED_UNPATCHED;
    }
  }

  // Staleness penalty (linear interpolation from 1 to 5 years)
  const days = daysSince(signals.lastCommitAt, now);
  if (days !== null) {
    const yearsSince = days / 365.25;
    if (yearsSince >= STALENESS_START_YEARS) {
      if (yearsSince >= STALENESS_END_YEARS) {
        score -= PENALTY_STALENESS_MAX;
      } else {
        const stalePenalty =
          ((yearsSince - STALENESS_START_YEARS) /
            (STALENESS_END_YEARS - STALENESS_START_YEARS)) *
          PENALTY_STALENESS_MAX;
        score -= stalePenalty;
      }
    }
  }

  // Clamp to [0, 100] and round down
  return Math.floor(Math.max(0, Math.min(100, score)));
}

/**
 * Generate human-readable reasons for the classification.
 *
 * @param signals - Package signals containing all metadata
 * @param state - The classified lifecycle state
 * @param now - Reference timestamp for staleness calculations
 * @returns Array of reason strings
 */
export function generateReasons(
  signals: PackageSignals,
  state: LifecycleState,
  now: Date
): string[] {
  const reasons: string[] = [];

  // Deprecation
  if (signals.deprecatedMessage !== null) {
    reasons.push('Package is deprecated');
  }

  // Repository status
  if (signals.repoStatus === 'archived') {
    reasons.push('Repository is archived');
  } else if (signals.repoStatus === 'disabled') {
    reasons.push('Repository is disabled');
  } else if (signals.repoStatus === 'missing') {
    reasons.push('Repository not found');
  }

  // Vulnerabilities
  const unfixedVulns = signals.vulns.filter((v) => v.hasFix === false);
  if (unfixedVulns.length > 0) {
    const criticalCount = unfixedVulns.filter(
      (v) => v.severity === 'CRITICAL'
    ).length;
    const otherCount = unfixedVulns.length - criticalCount;

    if (criticalCount > 0) {
      reasons.push(
        `Has ${criticalCount} unfixed CRITICAL ${
          criticalCount === 1 ? 'vulnerability' : 'vulnerabilities'
        }`
      );
    }
    if (otherCount > 0) {
      reasons.push(
        `Has ${otherCount} unfixed ${
          otherCount === 1 ? 'vulnerability' : 'vulnerabilities'
        }`
      );
    }
  }

  const fixedUnpatchedVulns = signals.vulns.filter(
    (v) => v.hasFix === true && isStale(signals.lastCommitAt, now, STALE_DAYS)
  );
  if (fixedUnpatchedVulns.length > 0) {
    reasons.push(
      `Has ${fixedUnpatchedVulns.length} fixed ${
        fixedUnpatchedVulns.length === 1 ? 'vulnerability' : 'vulnerabilities'
      } without new commits in 2+ years`
    );
  }

  // Staleness
  const commitDays = daysSince(signals.lastCommitAt, now);
  if (commitDays !== null && commitDays > STALE_DAYS) {
    const years = Math.floor(commitDays / 365.25);
    reasons.push(`No commits in ${years} ${years === 1 ? 'year' : 'years'}`);
  }

  const publishDays = daysSince(signals.lastPublishAt, now);
  if (publishDays !== null && publishDays > STALE_DAYS) {
    const years = Math.floor(publishDays / 365.25);
    reasons.push(
      `Not published in ${years} ${years === 1 ? 'year' : 'years'}`
    );
  }

  // A null publish date counts as stale (Requirement 5.1). Name it only when it
  // drives the state: DEAD/ZOMBIE via the missing-repo rule, or DORMANT.
  if (signals.lastPublishAt === null) {
    const drivesMissingRepoDeath =
      signals.repoStatus === 'missing' &&
      signals.deprecatedMessage === null &&
      (state === 'DEAD' || state === 'ZOMBIE');
    if (drivesMissingRepoDeath || state === 'DORMANT') {
      reasons.push('No publish date on record');
    }
  }

  // High downloads (ZOMBIE)
  if (state === 'ZOMBIE') {
    const downloads = signals.weeklyDownloads ?? 0;
    reasons.push(`Still heavily downloaded (${downloads.toLocaleString()} weekly)`);
  }

  // Ensure at least one reason (requirement 3.1)
  if (reasons.length === 0) {
    if (state === 'ALIVE') {
      reasons.push('Actively maintained');
    } else if (state === 'DORMANT') {
      reasons.push('Stable but no recent activity');
    } else {
      reasons.push('No significant issues detected');
    }
  }

  return reasons;
}

/**
 * Generate a short epitaph summary for display.
 *
 * @param signals - Package signals containing all metadata
 * @param state - The classified lifecycle state
 * @param now - Reference timestamp for staleness calculations
 * @returns A concise one-line summary
 */
export function generateEpitaph(
  signals: PackageSignals,
  state: LifecycleState,
  now: Date
): string {
  // Priority 1: Deprecation message
  if (signals.deprecatedMessage !== null) {
    const days = daysSince(signals.lastPublishAt, now);
    if (days !== null && days > 365) {
      const years = Math.floor(days / 365.25);
      return `Deprecated ${years} ${years === 1 ? 'year' : 'years'} ago`;
    }
    // Collapse all whitespace (line breaks included) so the epitaph stays on one line.
    const msg = signals.deprecatedMessage.replace(/\s+/g, ' ').trim();
    if (msg === '') {
      return 'Deprecated';
    }
    // Use first 50 chars of the normalized deprecation message
    return msg.length > 50 ? msg.substring(0, 50).trimEnd() + '...' : msg;
  }

  // Priority 2: Archived
  if (signals.repoStatus === 'archived') {
    return 'Archived repository';
  }

  // Priority 2b: Repository gone (DEAD only; a ZOMBIE keeps its own epitaph path)
  if (state === 'DEAD') {
    if (signals.repoStatus === 'disabled') {
      return 'Repository disabled';
    }
    if (signals.repoStatus === 'missing') {
      return 'Repository vanished';
    }
  }

  // Priority 3: Critical unfixed vulnerabilities
  const criticalUnfixed = signals.vulns.filter(
    (v) => v.hasFix === false && v.severity === 'CRITICAL'
  );
  if (criticalUnfixed.length > 0) {
    return `${criticalUnfixed.length} critical ${
      criticalUnfixed.length === 1 ? 'vulnerability' : 'vulnerabilities'
    }`;
  }

  // Priority 4: Unfixed vulnerabilities
  const unfixed = signals.vulns.filter((v) => v.hasFix === false);
  if (unfixed.length > 0) {
    return `${unfixed.length} ${
      unfixed.length === 1 ? 'vulnerability' : 'vulnerabilities'
    }`;
  }

  // Priority 5: Stale commits
  const commitDays = daysSince(signals.lastCommitAt, now);
  if (commitDays !== null && commitDays > STALE_DAYS) {
    const years = Math.floor(commitDays / 365.25);
    return `No updates in ${years} ${years === 1 ? 'year' : 'years'}`;
  }

  // Priority 6: ZOMBIE
  if (state === 'ZOMBIE') {
    return 'Dead but heavily used';
  }

  // Default cases
  if (state === 'DORMANT') {
    return 'Old but stable';
  }

  return 'Stable and maintained';
}

/**
 * Main classifier function.
 * Pure, deterministic function that takes package signals and returns a lifecycle verdict.
 *
 * @param signals - Package signals containing all metadata
 * @param now - Reference timestamp for staleness calculations (never use Date.now() internally)
 * @returns Complete lifecycle verdict with state, score, reasons, and epitaph
 */
export function classify(signals: PackageSignals, now: Date): LifecycleVerdict {
  const state = classifyState(signals, now);
  const score = calculateScore(signals, now);
  const reasons = generateReasons(signals, state, now);
  const epitaph = generateEpitaph(signals, state, now);

  return {
    state,
    score,
    reasons,
    epitaph,
  };
}

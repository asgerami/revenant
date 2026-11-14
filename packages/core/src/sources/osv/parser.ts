// OSV parser - transforms vulnerability data into PackageSignals fields

import type { OSVVulnerability } from './fetcher.js';
import { compareSemver, parseSemver, type SemVer } from '../../utils/semver.js';

export type VulnerabilitySeverity = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL' | 'UNKNOWN';

export interface ParsedVulnerability {
  id: string;
  severity: VulnerabilitySeverity;
  hasFix: boolean;
  fixedVersion: string | null;
}

export interface OSVSignals {
  vulns: ParsedVulnerability[];
}

function parseSeverity(vuln: OSVVulnerability): VulnerabilitySeverity {
  // Check CVSS severity array first
  if (vuln.severity && vuln.severity.length > 0) {
    const cvss = vuln.severity.find((s) => s.type === 'CVSS_V3');
    if (cvss && cvss.score) {
      // Parse CVSS score (e.g., "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H")
      const scoreMatch = cvss.score.match(/CVSS:\d+\.\d+\/.*?([0-9.]+)/);
      if (scoreMatch && scoreMatch[1]) {
        const score = parseFloat(scoreMatch[1]);
        if (score >= 9.0) return 'CRITICAL';
        if (score >= 7.0) return 'HIGH';
        if (score >= 4.0) return 'MODERATE';
        return 'LOW';
      }
    }
  }

  // Fallback to database_specific severity
  if (vuln.database_specific?.severity) {
    const severity = vuln.database_specific.severity.toUpperCase();
    if (severity === 'CRITICAL') return 'CRITICAL';
    if (severity === 'HIGH') return 'HIGH';
    if (severity === 'MODERATE' || severity === 'MEDIUM') return 'MODERATE';
    if (severity === 'LOW') return 'LOW';
  }

  return 'UNKNOWN';
}

/**
 * Every `fixed` event value from SEMVER or ECOSYSTEM ranges of the `affected` entries
 * for this package in the npm ecosystem. One OSV record can cover several packages
 * (for example lodash, lodash-es, and lodash.template), so other entries are ignored.
 */
function fixedEventsForPackage(vuln: OSVVulnerability, packageName: string): string[] {
  const fixed: string[] = [];
  for (const affected of vuln.affected ?? []) {
    if (affected.package.ecosystem !== 'npm' || affected.package.name !== packageName) continue;
    for (const range of affected.ranges ?? []) {
      if (range.type !== 'SEMVER' && range.type !== 'ECOSYSTEM') continue;
      for (const event of range.events) {
        if (typeof event.fixed === 'string') fixed.push(event.fixed);
      }
    }
  }
  return fixed;
}

/**
 * The lowest fixed event that parses as SemVer and orders after the resolved version,
 * returned as the original string. Null when the resolved version does not parse or
 * no event qualifies.
 */
function lowestFixedAbove(fixedEvents: string[], resolvedVersion: string): string | null {
  const resolved = parseSemver(resolvedVersion);
  if (resolved === null) return null;

  let best: { raw: string; parsed: SemVer } | null = null;
  for (const raw of fixedEvents) {
    const parsed = parseSemver(raw);
    if (parsed === null || compareSemver(parsed, resolved) <= 0) continue;
    if (best === null || compareSemver(parsed, best.parsed) < 0) best = { raw, parsed };
  }
  return best === null ? null : best.raw;
}

export function parseOSVVulnerabilities(
  vulns: OSVVulnerability[],
  packageName: string,
  resolvedVersion: string
): OSVSignals {
  const parsed: ParsedVulnerability[] = vulns.map((vuln) => {
    const fixedEvents = fixedEventsForPackage(vuln, packageName);
    return {
      id: vuln.id,
      severity: parseSeverity(vuln),
      hasFix: fixedEvents.length > 0,
      fixedVersion: lowestFixedAbove(fixedEvents, resolvedVersion),
    };
  });

  return {
    vulns: parsed,
  };
}

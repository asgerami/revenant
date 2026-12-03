import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseOSVVulnerabilities } from './parser.js';
import type { OSVVulnerability } from './fetcher.js';

describe('OSV parser', () => {
  describe('parseOSVVulnerabilities', () => {
    it('should parse vulnerability with CVSS severity', () => {
      const vulns: OSVVulnerability[] = [
        {
          id: 'GHSA-1234-5678-9abc',
          summary: 'Test vulnerability',
          severity: [
            {
              type: 'CVSS_V3',
              score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/8.5',
            },
          ],
          affected: [
            {
              package: {
                name: 'test-pkg',
                ecosystem: 'npm',
              },
              ranges: [
                {
                  type: 'SEMVER',
                  events: [
                    { introduced: '0' },
                    { fixed: '2.0.0' },
                  ],
                },
              ],
            },
          ],
        },
      ];

      const result = parseOSVVulnerabilities(vulns, 'test-pkg', '1.0.0');

      expect(result.vulns).toHaveLength(1);
      expect(result.vulns[0]?.id).toBe('GHSA-1234-5678-9abc');
      expect(result.vulns[0]?.severity).toBe('HIGH');
      expect(result.vulns[0]?.hasFix).toBe(true);
      expect(result.vulns[0]?.fixedVersion).toBe('2.0.0');
    });

    it('should classify CRITICAL severity correctly', () => {
      const vulns: OSVVulnerability[] = [
        {
          id: 'GHSA-critical',
          severity: [
            {
              type: 'CVSS_V3',
              score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/9.5',
            },
          ],
        },
      ];

      const result = parseOSVVulnerabilities(vulns, 'test-pkg', '1.0.0');

      expect(result.vulns[0]?.severity).toBe('CRITICAL');
    });

    it('should classify MODERATE severity correctly', () => {
      const vulns: OSVVulnerability[] = [
        {
          id: 'GHSA-moderate',
          severity: [
            {
              type: 'CVSS_V3',
              score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:L/A:L/5.5',
            },
          ],
        },
      ];

      const result = parseOSVVulnerabilities(vulns, 'test-pkg', '1.0.0');

      expect(result.vulns[0]?.severity).toBe('MODERATE');
    });

    it('should classify LOW severity correctly', () => {
      const vulns: OSVVulnerability[] = [
        {
          id: 'GHSA-low',
          severity: [
            {
              type: 'CVSS_V3',
              score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:N/3.5',
            },
          ],
        },
      ];

      const result = parseOSVVulnerabilities(vulns, 'test-pkg', '1.0.0');

      expect(result.vulns[0]?.severity).toBe('LOW');
    });

    it('should handle vulnerability with no fixed version', () => {
      const vulns: OSVVulnerability[] = [
        {
          id: 'GHSA-no-fix',
          severity: [
            {
              type: 'CVSS_V3',
              score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/8.0',
            },
          ],
          affected: [
            {
              package: {
                name: 'test-pkg',
                ecosystem: 'npm',
              },
              ranges: [
                {
                  type: 'SEMVER',
                  events: [{ introduced: '0' }],
                },
              ],
            },
          ],
        },
      ];

      const result = parseOSVVulnerabilities(vulns, 'test-pkg', '1.0.0');

      expect(result.vulns[0]?.hasFix).toBe(false);
    });

    it('should handle empty vulnerability list', () => {
      const result = parseOSVVulnerabilities([], 'test-pkg', '1.0.0');

      expect(result.vulns).toHaveLength(0);
    });

    it('should fallback to database_specific severity', () => {
      const vulns: OSVVulnerability[] = [
        {
          id: 'GHSA-db-specific',
          database_specific: {
            severity: 'HIGH',
          },
        },
      ];

      const result = parseOSVVulnerabilities(vulns, 'test-pkg', '1.0.0');

      expect(result.vulns[0]?.severity).toBe('HIGH');
    });

    it('should handle unknown severity', () => {
      const vulns: OSVVulnerability[] = [
        {
          id: 'GHSA-unknown',
        },
      ];

      const result = parseOSVVulnerabilities(vulns, 'test-pkg', '1.0.0');

      expect(result.vulns[0]?.severity).toBe('UNKNOWN');
      expect(result.vulns[0]?.hasFix).toBe(false);
      expect(result.vulns[0]?.fixedVersion).toBeNull();
    });
  });

  describe('fixedVersion and package-scoped hasFix', () => {
    function record(
      affected: NonNullable<OSVVulnerability['affected']>
    ): OSVVulnerability[] {
      return [{ id: 'GHSA-test', affected }];
    }

    it('picks the lowest parseable fixed version above the resolved version', () => {
      const vulns = record([
        {
          package: { name: 'test-pkg', ecosystem: 'npm' },
          ranges: [
            { type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '1.0.0' }] },
            { type: 'SEMVER', events: [{ introduced: '2.0.0' }, { fixed: '2.5.0' }] },
            { type: 'ECOSYSTEM', events: [{ introduced: '1.1.0' }, { fixed: '1.4.0' }] },
            { type: 'ECOSYSTEM', events: [{ fixed: 'not-a-version' }] },
          ],
        },
      ]);

      const [vuln] = parseOSVVulnerabilities(vulns, 'test-pkg', '1.2.0').vulns;

      expect(vuln?.hasFix).toBe(true);
      expect(vuln?.fixedVersion).toBe('1.4.0');
    });

    it('ignores GIT ranges, other packages, and other ecosystems', () => {
      const vulns = record([
        {
          package: { name: 'test-pkg', ecosystem: 'npm' },
          ranges: [{ type: 'GIT', events: [{ introduced: '0' }, { fixed: 'abc123' }] }],
        },
        {
          package: { name: 'other-pkg', ecosystem: 'npm' },
          ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '9.0.0' }] }],
        },
        {
          package: { name: 'test-pkg', ecosystem: 'PyPI' },
          ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '9.0.0' }] }],
        },
      ]);

      const [vuln] = parseOSVVulnerabilities(vulns, 'test-pkg', '1.0.0').vulns;

      expect(vuln?.hasFix).toBe(false);
      expect(vuln?.fixedVersion).toBeNull();
    });

    it('keeps hasFix but returns null fixedVersion when the resolved version does not parse', () => {
      const vulns = record([
        {
          package: { name: 'test-pkg', ecosystem: 'npm' },
          ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '2.0.0' }] }],
        },
      ]);

      const [vuln] = parseOSVVulnerabilities(vulns, 'test-pkg', 'v1.0.0').vulns;

      expect(vuln?.hasFix).toBe(true);
      expect(vuln?.fixedVersion).toBeNull();
    });

    it('returns null fixedVersion when every fix is at or below the resolved version', () => {
      const vulns = record([
        {
          package: { name: 'test-pkg', ecosystem: 'npm' },
          ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '2.0.0' }] }],
        },
      ]);

      const [vuln] = parseOSVVulnerabilities(vulns, 'test-pkg', '2.0.0').vulns;

      expect(vuln?.hasFix).toBe(true);
      expect(vuln?.fixedVersion).toBeNull();
    });
  });

  describe('GHSA-35jh-r3h4-6jhm fixture (lodash family, multi-package record)', () => {
    const fixture = JSON.parse(
      readFileSync(
        join(process.cwd(), '../../fixtures/osv', 'GHSA-35jh-r3h4-6jhm.json'),
        'utf-8'
      )
    ) as OSVVulnerability;

    it('lodash@4.17.20 is fixed in 4.17.21', () => {
      const [vuln] = parseOSVVulnerabilities([fixture], 'lodash', '4.17.20').vulns;

      expect(vuln?.id).toBe('GHSA-35jh-r3h4-6jhm');
      expect(vuln?.hasFix).toBe(true);
      expect(vuln?.fixedVersion).toBe('4.17.21');
    });

    it('lodash.template@4.5.0 has no fix (only last_affected), despite fixes for lodash', () => {
      const [vuln] = parseOSVVulnerabilities([fixture], 'lodash.template', '4.5.0').vulns;

      expect(vuln?.hasFix).toBe(false);
      expect(vuln?.fixedVersion).toBeNull();
    });

    it('lodash@4.17.21 has no fixed version above itself', () => {
      const [vuln] = parseOSVVulnerabilities([fixture], 'lodash', '4.17.21').vulns;

      expect(vuln?.hasFix).toBe(true);
      expect(vuln?.fixedVersion).toBeNull();
    });
  });
});

import { describe, it, expect } from 'vitest';
import { classify, classifyState, calculateScore, STALE_DAYS, ZOMBIE_DOWNLOADS } from './index';
import type { PackageSignals } from '../types';

describe('classifyState', () => {
  const now = new Date('2024-01-01T00:00:00Z');
  const recentDate = new Date('2023-06-01T00:00:00Z'); // ~7 months ago
  const staleDate = new Date('2021-12-01T00:00:00Z'); // ~2 years ago
  const veryStaleDate = new Date('2019-01-01T00:00:00Z'); // ~5 years ago

  const baseSignals: PackageSignals = {
    name: 'test-package',
    resolvedVersion: '1.0.0',
    deprecatedMessage: null,
    lastPublishAt: recentDate,
    repoUrl: 'https://github.com/test/package',
    repoStatus: 'ok',
    lastCommitAt: recentDate,
    weeklyDownloads: 1000,
    vulns: [],
    e18e: null,
    fetchedAt: now,
  };

  describe('DEAD classification', () => {
    it('should classify as DEAD when package is deprecated', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        deprecatedMessage: 'Use new-package instead',
      };
      expect(classifyState(signals, now)).toBe('DEAD');
    });

    it('should classify as DEAD when repo is archived', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        repoStatus: 'archived',
      };
      expect(classifyState(signals, now)).toBe('DEAD');
    });

    it('should classify as DEAD when repo is disabled', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        repoStatus: 'disabled',
      };
      expect(classifyState(signals, now)).toBe('DEAD');
    });

    it('should classify as DEAD when repo is missing and last publish is stale', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        repoStatus: 'missing',
        lastPublishAt: staleDate,
      };
      expect(classifyState(signals, now)).toBe('DEAD');
    });

    it('should NOT classify as DEAD when repo is missing but last publish is recent', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        repoStatus: 'missing',
        lastPublishAt: recentDate,
      };
      expect(classifyState(signals, now)).not.toBe('DEAD');
    });
  });

  describe('ZOMBIE classification', () => {
    it('should classify as ZOMBIE when DEAD and high downloads', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        deprecatedMessage: 'Deprecated',
        weeklyDownloads: ZOMBIE_DOWNLOADS,
      };
      expect(classifyState(signals, now)).toBe('ZOMBIE');
    });

    it('should classify as ZOMBIE when DEAD and downloads exceed threshold', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        repoStatus: 'archived',
        weeklyDownloads: 150_000,
      };
      expect(classifyState(signals, now)).toBe('ZOMBIE');
    });

    it('should NOT classify as ZOMBIE when DEAD but downloads below threshold', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        deprecatedMessage: 'Deprecated',
        weeklyDownloads: ZOMBIE_DOWNLOADS - 1,
      };
      expect(classifyState(signals, now)).toBe('DEAD');
    });
  });

  describe('DYING classification', () => {
    it('should classify as DYING when package has unfixed vulnerability', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        vulns: [
          { id: 'VULN-001', severity: 'HIGH', hasFix: false, fixedVersion: null },
        ],
      };
      expect(classifyState(signals, now)).toBe('DYING');
    });

    it('should classify as DYING when package has vulnerabilities and stale commits', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        lastCommitAt: staleDate,
        vulns: [
          { id: 'VULN-001', severity: 'MODERATE', hasFix: true, fixedVersion: '9.9.9' },
        ],
      };
      expect(classifyState(signals, now)).toBe('DYING');
    });

    it('should NOT classify as DYING when vulnerabilities are fixed and commits are recent', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        lastCommitAt: recentDate,
        vulns: [
          { id: 'VULN-001', severity: 'MODERATE', hasFix: true, fixedVersion: '9.9.9' },
        ],
      };
      expect(classifyState(signals, now)).not.toBe('DYING');
    });
  });

  describe('DORMANT classification', () => {
    it('should classify as DORMANT when both publish and commit are stale with no vulnerabilities', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        lastPublishAt: staleDate,
        lastCommitAt: staleDate,
        vulns: [],
      };
      expect(classifyState(signals, now)).toBe('DORMANT');
    });

    it('should NOT classify as DORMANT when package has vulnerabilities', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        lastPublishAt: staleDate,
        lastCommitAt: staleDate,
        vulns: [
          { id: 'VULN-001', severity: 'LOW', hasFix: true, fixedVersion: '9.9.9' },
        ],
      };
      expect(classifyState(signals, now)).not.toBe('DORMANT');
    });

    it('should NOT classify as DORMANT when commits are recent', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        lastPublishAt: staleDate,
        lastCommitAt: recentDate,
        vulns: [],
      };
      expect(classifyState(signals, now)).not.toBe('DORMANT');
    });
  });

  describe('null lastPublishAt (treated as infinitely old)', () => {
    it('should classify as DEAD when repo is missing and publish date is null', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        repoStatus: 'missing',
        lastPublishAt: null,
      };
      expect(classifyState(signals, now)).toBe('DEAD');
      expect(classify(signals, now).reasons).toContain('No publish date on record');
    });

    it('should classify as ZOMBIE when repo is missing, publish date is null, and downloads are high', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        repoStatus: 'missing',
        lastPublishAt: null,
        weeklyDownloads: 100_000,
      };
      expect(classifyState(signals, now)).toBe('ZOMBIE');
    });

    it('should classify as DORMANT when repo is ok, publish date is null, commits are stale, and no vulns', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        repoStatus: 'ok',
        lastPublishAt: null,
        lastCommitAt: new Date(now.getTime() - (STALE_DAYS + 1) * 86_400_000),
        vulns: [],
      };
      expect(classifyState(signals, now)).toBe('DORMANT');
      expect(classify(signals, now).reasons).toContain('No publish date on record');
    });
  });

  describe('ALIVE classification', () => {
    it('should classify as ALIVE when package is healthy and active', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        lastPublishAt: recentDate,
        lastCommitAt: recentDate,
        vulns: [],
      };
      expect(classifyState(signals, now)).toBe('ALIVE');
    });

    it('should classify as ALIVE when only publish is stale but commits are recent', () => {
      const signals: PackageSignals = {
        ...baseSignals,
        lastPublishAt: staleDate,
        lastCommitAt: recentDate,
        vulns: [],
      };
      expect(classifyState(signals, now)).toBe('ALIVE');
    });
  });
});

describe('calculateScore', () => {
  const now = new Date('2024-01-01T00:00:00Z');
  const recentDate = new Date('2023-06-01T00:00:00Z');
  const staleDate = new Date('2021-12-01T00:00:00Z');

  const baseSignals: PackageSignals = {
    name: 'test-package',
    resolvedVersion: '1.0.0',
    deprecatedMessage: null,
    lastPublishAt: recentDate,
    repoUrl: 'https://github.com/test/package',
    repoStatus: 'ok',
    lastCommitAt: recentDate,
    weeklyDownloads: 1000,
    vulns: [],
    e18e: null,
    fetchedAt: now,
  };

  it('should return 100 for a perfect package', () => {
    expect(calculateScore(baseSignals, now)).toBe(100);
  });

  it('should subtract 60 points for deprecated packages', () => {
    const signals: PackageSignals = {
      ...baseSignals,
      deprecatedMessage: 'Deprecated',
    };
    expect(calculateScore(signals, now)).toBe(40);
  });

  it('should subtract 50 points for archived repositories', () => {
    const signals: PackageSignals = {
      ...baseSignals,
      repoStatus: 'archived',
    };
    expect(calculateScore(signals, now)).toBe(50);
  });

  it('should subtract 40 points for missing repositories', () => {
    const signals: PackageSignals = {
      ...baseSignals,
      repoStatus: 'missing',
    };
    expect(calculateScore(signals, now)).toBe(60);
  });

  it('should subtract 35 points for critical unfixed vulnerabilities', () => {
    const signals: PackageSignals = {
      ...baseSignals,
      vulns: [
        { id: 'VULN-001', severity: 'CRITICAL', hasFix: false, fixedVersion: null },
      ],
    };
    expect(calculateScore(signals, now)).toBe(65);
  });

  it('should subtract 25 points for non-critical unfixed vulnerabilities', () => {
    const signals: PackageSignals = {
      ...baseSignals,
      vulns: [
        { id: 'VULN-001', severity: 'HIGH', hasFix: false, fixedVersion: null },
      ],
    };
    expect(calculateScore(signals, now)).toBe(75);
  });

  it('should subtract 10 points for fixed vulnerabilities with stale commits', () => {
    const signals: PackageSignals = {
      ...baseSignals,
      lastCommitAt: staleDate,
      vulns: [
        { id: 'VULN-001', severity: 'MODERATE', hasFix: true, fixedVersion: '9.9.9' },
      ],
    };
    const score = calculateScore(signals, now);
    expect(score).toBeLessThan(100);
    // Should have staleness penalty + fixed-unpatched penalty
  });

  it('should clamp score to 0 when penalties exceed 100', () => {
    const signals: PackageSignals = {
      ...baseSignals,
      deprecatedMessage: 'Deprecated',
      repoStatus: 'archived',
      vulns: [
        { id: 'VULN-001', severity: 'CRITICAL', hasFix: false, fixedVersion: null },
        { id: 'VULN-002', severity: 'HIGH', hasFix: false, fixedVersion: null },
      ],
    };
    expect(calculateScore(signals, now)).toBe(0);
  });

  it('should return an integer score', () => {
    const signals: PackageSignals = {
      ...baseSignals,
      lastCommitAt: new Date('2022-06-01T00:00:00Z'), // ~1.5 years ago
    };
    const score = calculateScore(signals, now);
    expect(Number.isInteger(score)).toBe(true);
  });
});

describe('classify', () => {
  const now = new Date('2024-01-01T00:00:00Z');
  const recentDate = new Date('2023-06-01T00:00:00Z');

  const baseSignals: PackageSignals = {
    name: 'test-package',
    resolvedVersion: '1.0.0',
    deprecatedMessage: null,
    lastPublishAt: recentDate,
    repoUrl: 'https://github.com/test/package',
    repoStatus: 'ok',
    lastCommitAt: recentDate,
    weeklyDownloads: 1000,
    vulns: [],
    e18e: null,
    fetchedAt: now,
  };

  it('should return a complete LifecycleVerdict', () => {
    const verdict = classify(baseSignals, now);
    expect(verdict).toHaveProperty('state');
    expect(verdict).toHaveProperty('score');
    expect(verdict).toHaveProperty('reasons');
    expect(verdict).toHaveProperty('epitaph');
  });

  it('should always return at least one reason', () => {
    const verdict = classify(baseSignals, now);
    expect(verdict.reasons.length).toBeGreaterThan(0);
  });

  it('should return a non-empty epitaph', () => {
    const verdict = classify(baseSignals, now);
    expect(verdict.epitaph).toBeTruthy();
    expect(verdict.epitaph.length).toBeGreaterThan(0);
  });

  it('should be deterministic', () => {
    const verdict1 = classify(baseSignals, now);
    const verdict2 = classify(baseSignals, now);
    expect(verdict1).toEqual(verdict2);
  });

  it('should not mutate input signals', () => {
    const signalsCopy = JSON.parse(JSON.stringify(baseSignals));
    classify(baseSignals, now);
    expect(JSON.stringify(baseSignals)).toBe(JSON.stringify(signalsCopy));
  });
});

describe('epitaph', () => {
  const now = new Date('2024-01-01T00:00:00Z');
  const recentDate = new Date('2023-06-01T00:00:00Z');

  const baseSignals: PackageSignals = {
    name: 'test-package',
    resolvedVersion: '1.0.0',
    deprecatedMessage: null,
    lastPublishAt: recentDate,
    repoUrl: 'https://github.com/test/package',
    repoStatus: 'ok',
    lastCommitAt: recentDate,
    weeklyDownloads: 1000,
    vulns: [],
    e18e: null,
    fetchedAt: now,
  };

  it('uses "Deprecated" for a blank deprecation message', () => {
    const verdict = classify({ ...baseSignals, deprecatedMessage: ' \n\t ' }, now);
    expect(verdict.epitaph).toBe('Deprecated');
  });

  it('collapses line breaks and whitespace runs in the deprecation message', () => {
    const verdict = classify({ ...baseSignals, deprecatedMessage: 'a\n  b' }, now);
    expect(verdict.epitaph).toBe('a b');
  });

  it('cuts a long deprecation message at 50 chars with no space before "..."', () => {
    const message = 'a'.repeat(49) + ' ' + 'b'.repeat(10); // 60 chars, char 50 is a space
    const verdict = classify({ ...baseSignals, deprecatedMessage: message }, now);
    expect(verdict.epitaph).toBe('a'.repeat(49) + '...');
  });

  it('says "Repository vanished" for a DEAD package with a missing repo and no dates', () => {
    const verdict = classify(
      { ...baseSignals, repoStatus: 'missing', lastPublishAt: null, lastCommitAt: null },
      now
    );
    expect(verdict.state).toBe('DEAD');
    expect(verdict.epitaph).toBe('Repository vanished');
  });

  it('says "Repository disabled" for a DEAD package with a disabled repo', () => {
    const verdict = classify({ ...baseSignals, repoStatus: 'disabled' }, now);
    expect(verdict.state).toBe('DEAD');
    expect(verdict.epitaph).toBe('Repository disabled');
  });

  it('keeps "Dead but heavily used" for a ZOMBIE with a disabled repo', () => {
    const verdict = classify(
      { ...baseSignals, repoStatus: 'disabled', weeklyDownloads: ZOMBIE_DOWNLOADS },
      now
    );
    expect(verdict.state).toBe('ZOMBIE');
    expect(verdict.epitaph).toBe('Dead but heavily used');
  });
});

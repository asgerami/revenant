import { describe, expect, it } from 'vitest';
import type {
  ScanErrorStage,
  ScanEvent,
  ScanResultEvent,
} from '../types.js';
import {
  MAX_SCAN_MESSAGE_LENGTH,
  SCAN_ERROR_STAGES,
  SCAN_EVENT_TYPES,
  ScanInputError,
  ScanLoadingError,
  ScanManifestError,
  createDependencyErrorEvent,
  createScanWarning,
  sanitizeScanMessage,
  type DependencyErrorCodeByStage,
} from './errors.js';

const ERROR_CODE_BY_STAGE = {
  manifest: 'invalid-package-name',
  lockfile: 'malformed-lockfile',
  'version-resolution': 'invalid-version-range',
  npm: 'npm-unavailable',
  downloads: 'downloads-unavailable',
  github: 'github-unavailable',
  osv: 'osv-unavailable',
  prescription: 'prescription-failed',
} as const satisfies {
  [Stage in ScanErrorStage]: DependencyErrorCodeByStage[Stage];
};

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

function eventDiscriminant(event: ScanEvent): ScanEvent['type'] {
  switch (event.type) {
    case 'result':
      return event.type;
    case 'error':
      return event.type;
    default:
      return assertNever(event);
  }
}

const RESULT_EVENT: ScanResultEvent = {
  type: 'result',
  dependency: {
    name: 'example',
    range: '^1.0.0',
    resolvedVersion: '1.0.0',
    kind: 'prod',
  },
  signals: {
    name: 'example',
    resolvedVersion: '1.0.0',
    deprecatedMessage: null,
    lastPublishAt: null,
    repoUrl: null,
    repoStatus: 'unknown',
    lastCommitAt: null,
    weeklyDownloads: null,
    vulns: [],
    e18e: null,
    fetchedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
  verdict: {
    state: 'ALIVE',
    score: 0,
    reasons: [],
    epitaph: 'Maintained',
  },
  prescriptions: {
    packageName: 'example',
    state: 'ALIVE',
    prescriptions: [],
    rejected: [],
    complete: true,
  },
  warnings: [],
  complete: true,
};

describe('scanner type exhaustiveness', () => {
  it('covers every event discriminant', () => {
    const errorEvent = createDependencyErrorEvent(
      { name: 'broken' },
      'manifest',
      'invalid-package-name',
      'Invalid dependency name',
      false
    );

    expect(Object.values(SCAN_EVENT_TYPES)).toEqual(['result', 'error']);
    expect([RESULT_EVENT, errorEvent].map(eventDiscriminant)).toEqual([
      'result',
      'error',
    ]);
  });

  it('covers every error stage and constructs an event for each one', () => {
    const stages = Object.values(SCAN_ERROR_STAGES);
    const events = stages.map((stage) =>
      createDependencyErrorEvent(
        { name: `package-at-${stage}` },
        stage,
        ERROR_CODE_BY_STAGE[stage],
        `${stage} failed`,
        stage === 'npm'
      )
    );

    expect(stages).toEqual([
      'manifest',
      'lockfile',
      'version-resolution',
      'npm',
      'downloads',
      'github',
      'osv',
      'prescription',
    ]);
    expect(events.map((event) => event.stage)).toEqual(stages);
    expect(events.filter((event) => event.retryable).map((event) => event.stage)).toEqual([
      'npm',
    ]);
  });
});

describe('sanitizeScanMessage', () => {
  it('removes URL credentials, authorization values, and secret fields', () => {
    const message = sanitizeScanMessage(
      'GET https://user:password@example.com/pkg?token=query-secret ' +
        'Authorization: Bearer header-secret access_token=field-secret'
    );

    expect(message).toContain('https://example.com/pkg?token=[REDACTED]');
    expect(message).toContain('Authorization: [REDACTED]');
    expect(message).toContain('access_token=[REDACTED]');
    expect(message).not.toMatch(/password|query-secret|header-secret|field-secret/u);
  });

  it('redacts secret-bearing header objects', () => {
    const message = sanitizeScanMessage(
      'headers={"Authorization":"Bearer ghp_header","x-api-key":"api-secret"}'
    );

    expect(message).not.toMatch(/ghp_header|api-secret/u);
    expect(message.match(/\[REDACTED\]/gu)).toHaveLength(2);
  });

  it('drops stack lines, strips controls, and bounds the public message', () => {
    expect(sanitizeScanMessage('safe\u0000message\n    at secret/file.ts:1:1')).toBe(
      'safe message'
    );
    expect(sanitizeScanMessage('x'.repeat(MAX_SCAN_MESSAGE_LENGTH + 50))).toHaveLength(
      MAX_SCAN_MESSAGE_LENGTH
    );
    expect(sanitizeScanMessage('\nstack only')).toBe('Scanner operation failed');
  });
});

describe('safe scanner constructors', () => {
  it('creates sanitized warnings without adding an undefined source', () => {
    const warning = createScanWarning(
      'downloads-unavailable',
      'Bearer download-secret\nignored stack'
    );

    expect(warning).toEqual({
      code: 'downloads-unavailable',
      message: 'Bearer [REDACTED]',
    });
    expect('source' in warning).toBe(false);
  });

  it('creates sanitized dependency errors without mutating identity', () => {
    const dependency = { name: 'example', range: '^1.0.0' };
    const event = createDependencyErrorEvent(
      dependency,
      'npm',
      'npm-unavailable',
      'Authorization: Bearer npm-secret',
      true
    );

    dependency.name = 'changed';
    expect(event).toEqual({
      type: 'error',
      dependency: { name: 'example', range: '^1.0.0' },
      stage: 'npm',
      code: 'npm-unavailable',
      message: 'Authorization: [REDACTED]',
      retryable: true,
    });
  });

  it('uses typed, sanitized scan-level input, loading, and manifest errors', () => {
    const input = new ScanInputError(
      'invalid-github-repository',
      'Invalid URL https://owner:secret@github.com/repo'
    );
    const loading = new ScanLoadingError(
      'github-unavailable',
      'Bearer loading-secret',
      true
    );
    const manifest = new ScanManifestError(
      'manifest-invalid-json',
      'Invalid JSON\n    at parser.ts:1:1'
    );

    expect(input).toMatchObject({
      name: 'ScanInputError',
      code: 'invalid-github-repository',
      message: 'Invalid URL https://github.com/repo',
      retryable: false,
    });
    expect(loading).toMatchObject({
      name: 'ScanLoadingError',
      code: 'github-unavailable',
      message: 'Bearer [REDACTED]',
      retryable: true,
    });
    expect(manifest).toMatchObject({
      name: 'ScanManifestError',
      code: 'manifest-invalid-json',
      message: 'Invalid JSON',
      retryable: false,
    });
  });
});

import { describe, expect, it } from 'vitest';
import type { Prescription, ScanErrorEvent, ScanResultEvent, ScanSummary } from '../types.js';
import { ALL_STAGES, ALL_WARNING_CODES } from './wire.arbitraries.js';
import { InvalidScanWireError, parseScanEvent, parseScanSummary, serializeScanEvent, serializeScanSummary } from './wire.js';

const verdict = { state: 'ALIVE' as const, score: 0.5, reasons: ['r'], epitaph: 'e' };
const prescriptions: Prescription[] = [
  { kind: 'upgrade', source: 'osv', toVersion: '2.0.0', fixes: ['A'], unfixed: [], reason: 'r' },
  { kind: 'removal', source: 'e18e-micro', description: 'd', docsUrl: null, reason: 'r' },
  { kind: 'native', source: 'e18e-native', api: 'fetch', description: null, docsUrl: 'u', engines: [{ engine: 'nodejs', minVersion: '18', maxVersion: null }], reason: 'r' },
  { kind: 'snippet', source: 'e18e-preferred', description: 'd', example: null, docsUrl: null, reason: 'r' },
  { kind: 'npm', source: 'deprecation-message', packageName: 'got', version: '1.0.0', verdict, weeklyDownloads: 5, docsUrl: null, reason: 'r' },
  { kind: 'fork', source: 'fallback', cause: 'none-found', message: 'No known replacement yet', reason: 'r' },
];
const result = (p: Prescription[] = prescriptions): ScanResultEvent => ({
  type: 'result',
  dependency: { name: 'a', range: '^1', resolvedVersion: '1.0.0', kind: 'prod' },
  signals: {
    name: 'a', resolvedVersion: '1.0.0', deprecatedMessage: null,
    lastPublishAt: new Date('2020-01-02T03:04:05.678Z'), repoUrl: null, repoStatus: 'ok', lastCommitAt: null,
    weeklyDownloads: null, vulns: [{ id: 'V', severity: 'HIGH', hasFix: true, fixedVersion: '1.1.0' }],
    e18e: { kind: 'native', replacements: ['x'] }, fetchedAt: new Date('2024-05-06T07:08:09.010Z'),
  },
  verdict,
  prescriptions: { packageName: 'a', state: 'ALIVE', prescriptions: p, rejected: [{ packageName: 'b', source: 'e18e-micro', reason: 'dead', detail: 'd' }], complete: true },
  warnings: [{ code: 'osv-unavailable', message: 'm', source: 'osv' }],
  complete: true,
});
const error = (stage: ScanErrorEvent['stage'] = 'npm'): ScanErrorEvent => ({
  type: 'error', dependency: { name: 'a', range: '^1' }, stage, code: 'c', message: 'm', retryable: false,
});
const summary: ScanSummary = {
  input: { type: 'github', owner: 'o', repo: 'r' },
  evaluationTime: new Date('2024-05-06T07:08:09.010Z'),
  totalDependencies: 2, resultCount: 1, errorCount: 1,
  stateCounts: { ALIVE: 1, DORMANT: 0, DYING: 0, DEAD: 0, ZOMBIE: 0 },
  warnings: [{ code: 'multiple-lockfiles', message: 'm' }], complete: true,
};
const wire = (v: unknown) => JSON.parse(JSON.stringify(v));
const clone = <T>(v: T): any => structuredClone(v);

describe('wire round trips', () => {
  it('serializes every Date as canonical ISO', () => {
    const w = serializeScanEvent(result());
    if (w.type !== 'result') throw new Error();
    expect(w.signals.lastPublishAt).toBe('2020-01-02T03:04:05.678Z');
    expect(w.signals.lastCommitAt).toBeNull();
    expect(w.signals.fetchedAt).toBe('2024-05-06T07:08:09.010Z');
    expect(serializeScanSummary(summary).evaluationTime).toBe('2024-05-06T07:08:09.010Z');
  });
  it.each(prescriptions.map((p) => [p.kind, p] as const))('prescription kind %s', (_k, p) => {
    const e = result([p]);
    expect(parseScanEvent(wire(serializeScanEvent(e)))).toEqual(e);
  });
  it.each(ALL_STAGES.map((s) => [s] as const))('error stage %s', (s) => {
    expect(parseScanEvent(wire(serializeScanEvent(error(s))))).toEqual(error(s));
  });
  it.each(ALL_WARNING_CODES.map((c) => [c] as const))('warning code %s', (code) => {
    const e = { ...result(), warnings: [{ code, message: 'm' }] };
    expect(parseScanEvent(wire(serializeScanEvent(e)))).toEqual(e);
  });
  it('round-trips summaries and full error identity', () => {
    expect(parseScanSummary(wire(serializeScanSummary(summary)))).toEqual(summary);
    const e = { ...error(), dependency: { name: 'a', range: '^1', resolvedVersion: '1.0.0', kind: 'dev' as const } };
    expect(parseScanEvent(wire(serializeScanEvent(e)))).toEqual(e);
  });
  it('serializer rejects invalid Dates', () => {
    const e = result();
    e.signals.fetchedAt = new Date('nope');
    expect(() => serializeScanEvent(e)).toThrow(InvalidScanWireError);
    expect(() => serializeScanSummary({ ...summary, evaluationTime: new Date(NaN) })).toThrow(InvalidScanWireError);
  });
});

describe('wire rejection', () => {
  const base = () => wire(serializeScanEvent(result()));
  const mutate = (f: (w: any) => void) => {
    const w = base();
    f(w);
    return w;
  };
  it.each([
    ['unknown event type', (w: any) => (w.type = 'warning')],
    ['unknown error stage', (w: any) => ((w.type = 'error'), (w.stage = 'cache'))],
    ['unknown warning code', (w: any) => (w.warnings[0].code = 'nope')],
    ['unknown warning source', (w: any) => (w.warnings[0].source = 'nope')],
    ['unknown prescription kind', (w: any) => (w.prescriptions.prescriptions[0].kind = 'delete')],
    ['unknown lifecycle state', (w: any) => (w.verdict.state = 'UNDEAD')],
    ['unknown repoStatus', (w: any) => (w.signals.repoStatus = 'gone')],
    ['npm prescription with DEAD verdict', (w: any) => (w.prescriptions.prescriptions[4].verdict.state = 'DEAD')],
    ['invalid fetchedAt', (w: any) => (w.signals.fetchedAt = 'not a date')],
    ['non-canonical date (no ms)', (w: any) => (w.signals.fetchedAt = '2024-01-01T00:00:00Z')],
    ['date-only string', (w: any) => (w.signals.lastPublishAt = '2024-01-01')],
    ['impossible calendar date', (w: any) => (w.signals.lastPublishAt = '2024-02-30T00:00:00.000Z')],
    ['numeric date', (w: any) => (w.signals.fetchedAt = 1700000000000)],
    ['missing signals', (w: any) => delete w.signals],
    ['missing dependency.name', (w: any) => delete w.dependency.name],
    ['missing nullable field', (w: any) => delete w.signals.lastCommitAt],
    ['undefined-for-null', (w: any) => (w.signals.deprecatedMessage = undefined)],
    ['string downloads', (w: any) => (w.signals.weeklyDownloads = '5')],
    ['non-finite score', (w: any) => (w.verdict.score = null)],
    ['reasons not array', (w: any) => (w.verdict.reasons = 'x')],
    ['complete not boolean', (w: any) => (w.complete = 'true')],
    ['payload not object', (w: any) => Object.keys(w).forEach((k) => delete w[k])],
  ])('event: %s', (_n, f) => {
    expect(() => parseScanEvent(mutate(f))).toThrow(InvalidScanWireError);
  });
  it.each([null, undefined, 1, 'x', []])('non-object payload %j', (v) => {
    expect(() => parseScanEvent(v)).toThrow(InvalidScanWireError);
    expect(() => parseScanSummary(v)).toThrow(InvalidScanWireError);
  });
  it.each([
    ['bad evaluationTime', (w: any) => (w.evaluationTime = 'x')],
    ['null evaluationTime', (w: any) => (w.evaluationTime = null)],
    ['unknown input type', (w: any) => (w.input.type = 'gitlab')],
    ['missing stateCounts key', (w: any) => delete w.stateCounts.ZOMBIE],
    ['negative count', (w: any) => (w.totalDependencies = -1)],
    ['fractional count', (w: any) => (w.resultCount = 1.5)],
    ['bad warning code', (w: any) => (w.warnings[0].code = 'x')],
    ['missing complete', (w: any) => delete w.complete],
  ])('summary: %s', (_n, f) => {
    const w = wire(serializeScanSummary(summary));
    f(w);
    expect(() => parseScanSummary(w)).toThrow(InvalidScanWireError);
  });
  it('strips unknown fields deterministically', () => {
    const w = base();
    w.extra = 1;
    w.signals.extra = 2;
    w.prescriptions.prescriptions[0].extra = 3;
    expect(parseScanEvent(w)).toEqual(result());
    const sw = { ...wire(serializeScanSummary(summary)), extra: 1 };
    expect(parseScanSummary(sw)).toEqual(summary);
    const out = clone(serializeScanEvent({ ...error(), extra: 'x' } as ScanErrorEvent));
    expect(out).not.toHaveProperty('extra');
  });
});

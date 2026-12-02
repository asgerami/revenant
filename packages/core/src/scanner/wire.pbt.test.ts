import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { errorEventArb, resultEventArb, scanEventArb, summaryArb } from './wire.arbitraries.js';
import { InvalidScanWireError, parseScanEvent, parseScanSummary, serializeScanEvent, serializeScanSummary } from './wire.js';

// Feature: scanner, Property 12: Wire serialization round-trips dates and discriminants
describe('Property 12: Wire serialization round-trips dates and discriminants', () => {
  const opts = { numRuns: 150 };

  it('round-trips every event variant through JSON, preserving Date instants', () => {
    fc.assert(
      fc.property(scanEventArb, (event) => {
        const wire = JSON.parse(JSON.stringify(serializeScanEvent(event)));
        const back = parseScanEvent(wire);
        expect(back).toEqual(event);
        expect(back.type).toBe(event.type);
        if (back.type === 'result' && event.type === 'result') {
          expect(back.signals.fetchedAt.getTime()).toBe(event.signals.fetchedAt.getTime());
          expect(back.signals.lastPublishAt?.getTime()).toBe(event.signals.lastPublishAt?.getTime());
          expect(back.signals.lastCommitAt?.getTime()).toBe(event.signals.lastCommitAt?.getTime());
        }
      }),
      opts
    );
  });

  it('round-trips result and error events separately', () => {
    fc.assert(fc.property(resultEventArb, (e) => { expect(parseScanEvent(serializeScanEvent(e))).toEqual(e); }), opts);
    fc.assert(fc.property(errorEventArb, (e) => { expect(parseScanEvent(serializeScanEvent(e))).toEqual(e); }), opts);
  });

  it('round-trips summaries through JSON, preserving evaluationTime', () => {
    fc.assert(
      fc.property(summaryArb, (s) => {
        const back = parseScanSummary(JSON.parse(JSON.stringify(serializeScanSummary(s))));
        expect(back).toEqual(s);
        expect(back.evaluationTime.getTime()).toBe(s.evaluationTime.getTime());
      }),
      opts
    );
  });

  it('rejects unknown event discriminants and invalid dates', () => {
    fc.assert(
      fc.property(scanEventArb, fc.string({ minLength: 1 }).filter((s) => s !== 'result' && s !== 'error'), (event, bad) => {
        const wire = JSON.parse(JSON.stringify(serializeScanEvent(event)));
        expect(() => parseScanEvent({ ...wire, type: bad })).toThrow(InvalidScanWireError);
      }),
      opts
    );
    fc.assert(
      fc.property(summaryArb, fc.constantFrom('', 'yesterday', '2024-02-30T00:00:00.000Z', '2024-01-01', '2024-01-01T00:00:00Z'), (s, bad) => {
        const wire = JSON.parse(JSON.stringify(serializeScanSummary(s)));
        expect(() => parseScanSummary({ ...wire, evaluationTime: bad })).toThrow(InvalidScanWireError);
      }),
      opts
    );
  });
});

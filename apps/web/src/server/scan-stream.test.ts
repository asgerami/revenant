import { describe, expect, it, vi } from 'vitest';
import type { ScanEvent, ScanSummary } from '@revenant/core';
import { createScanStream } from './scan-stream';

const dep = { name: 'a', range: '^1', section: 'dependencies' };
const errEvent = {
  type: 'error',
  dependency: dep,
  stage: 'npm',
  code: 'npm-unavailable',
  message: 'x',
  retryable: true,
} as unknown as ScanEvent;
const summary = {
  input: { type: 'github', owner: 'o', repo: 'r' },
  evaluationTime: new Date('2024-01-01T00:00:00Z'),
  totalDependencies: 1,
  resultCount: 0,
  errorCount: 1,
  stateCounts: { ALIVE: 0, DORMANT: 0, DYING: 0, DEAD: 0, ZOMBIE: 0 },
  warnings: [],
  complete: true,
} as ScanSummary;

async function* fake(events: ScanEvent[], fail?: unknown): AsyncGenerator<ScanEvent, ScanSummary, undefined> {
  for (const e of events) yield e;
  if (fail) throw fail;
  return summary;
}

async function read(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out += dec.decode(value);
  }
}

describe('createScanStream', () => {
  it('emits event frames in order then summary', async () => {
    const onSummary = vi.fn();
    const text = await read(createScanStream(fake([errEvent, errEvent]), { onSummary }));
    const frames = text.trim().split('\n\n');
    expect(frames).toHaveLength(3);
    expect(frames[0]!.startsWith('event: error\ndata: {')).toBe(true);
    expect(frames[2]!.startsWith('event: summary\ndata: ')).toBe(true);
    expect(JSON.parse(frames[2]!.split('data: ')[1]!).evaluationTime).toBe('2024-01-01T00:00:00.000Z');
    expect(onSummary).toHaveBeenCalledWith(summary);
  });

  it('emits sanitized fatal frame for scan errors', async () => {
    const e = Object.assign(new Error('Repository not found'), { name: 'ScanLoadingError', code: 'repository-not-found' });
    const text = await read(createScanStream(fake([], e)));
    expect(text).toBe('event: fatal\ndata: {"code":"repository-not-found","message":"Repository not found"}\n\n');
  });

  it('hides unknown error details and scrubs secrets', async () => {
    const text = await read(createScanStream(fake([], new Error('boom ghp_SECRET')), { secrets: ['ghp_SECRET'] }));
    expect(text).toContain('"code":"scan-failed"');
    expect(text).not.toContain('ghp_SECRET');
    const e = Object.assign(new Error('bad ghp_SECRET here'), { name: 'ScanInputError', code: 'x' });
    expect(await read(createScanStream(fake([], e), { secrets: ['ghp_SECRET'] }))).not.toContain('ghp_SECRET');
  });

  it('calls generator.return() on cancel', async () => {
    const gen = fake([errEvent, errEvent]);
    const ret = vi.spyOn(gen, 'return');
    const reader = createScanStream(gen).getReader();
    await reader.read();
    await reader.cancel();
    expect(ret).toHaveBeenCalledTimes(1);
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  fetchNpmMetadata,
  fetchNpmLatest,
  clearNpmCache,
  NpmNotFoundError,
} from './fetcher.js';
import { RetryError } from '../../utils/retry.js';

interface RecordedResponse {
  url: string;
  status: number;
  body: unknown;
}

function loadFixture(name: string): RecordedResponse {
  const fixturePath = join(process.cwd(), '../../fixtures', `${name}.json`);
  return JSON.parse(readFileSync(fixturePath, 'utf-8')) as RecordedResponse;
}

function respond(recorded: Pick<RecordedResponse, 'status' | 'body'>): Response {
  return new Response(JSON.stringify(recorded.body), {
    status: recorded.status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const notFoundDayJs = loadFixture('npm/not-found-day.js');

describe('npm fetcher', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clearNpmCache();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    clearNpmCache();
  });

  it('throws NpmNotFoundError after one fetch call when the registry returns 404', async () => {
    fetchMock.mockImplementation(async () => respond(notFoundDayJs));

    const caught = await fetchNpmMetadata('day.js').catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(NpmNotFoundError);
    expect((caught as NpmNotFoundError).packageName).toBe('day.js');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(notFoundDayJs.url);
  });

  it('throws NpmNotFoundError from fetchNpmLatest on 404 without retrying', async () => {
    fetchMock.mockImplementation(async () => respond(notFoundDayJs));

    const caught = await fetchNpmLatest('day.js').catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(NpmNotFoundError);
    expect((caught as NpmNotFoundError).packageName).toBe('day.js');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not cache a not-found response', async () => {
    fetchMock.mockImplementation(async () => respond(notFoundDayJs));

    await expect(fetchNpmMetadata('day.js')).rejects.toBeInstanceOf(NpmNotFoundError);
    await expect(fetchNpmMetadata('day.js')).rejects.toBeInstanceOf(NpmNotFoundError);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('still retries a 500 and then throws RetryError', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async () =>
      respond({ status: 500, body: { error: 'Internal Server Error' } })
    );

    const pending = fetchNpmMetadata('lodash').catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    const caught = await pending;

    expect(caught).toBeInstanceOf(RetryError);
    expect(caught).not.toBeInstanceOf(NpmNotFoundError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

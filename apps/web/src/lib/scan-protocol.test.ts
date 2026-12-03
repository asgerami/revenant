import { describe, expect, it } from 'vitest';
import { decodeFatalFrame } from './scan-protocol';

describe('decodeFatalFrame', () => {
  it('returns a valid fatal payload', () => {
    expect(decodeFatalFrame('{"code":"repo-not-found","message":"Missing repository."}')).toEqual({
      code: 'repo-not-found',
      message: 'Missing repository.',
    });
  });

  it.each([null, '{', 'null', '[]', '{"code":12,"message":"no"}', '{"code":"x"}'])(
    'turns malformed payload %j into one deterministic fatal',
    (raw) => {
      expect(decodeFatalFrame(raw)).toEqual({ code: 'unknown', message: 'The scan failed.' });
    }
  );
});

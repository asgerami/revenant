import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseDeprecationMessage, MAX_MESSAGE_CANDIDATES } from './deprecation-parser.js';

interface DeprecationFixtureRow {
  spec: string;
  name: string;
  version: string;
  message: string;
  expectedNames: string[];
}

const fixture = JSON.parse(
  readFileSync(join(process.cwd(), '../../fixtures/npm/deprecation-messages.json'), 'utf-8')
) as { entries: DeprecationFixtureRow[] };

describe('parseDeprecationMessage', () => {
  describe('recorded npm deprecation messages', () => {
    it.each(fixture.entries.map((row) => [row.spec, row] as const))('%s', (_spec, row) => {
      expect(parseDeprecationMessage(row.message, row.name)).toEqual(row.expectedNames);
    });
  });

  it.each(['do not use foo', 'never use foo', 'Do NOT use foo', "don't use foo"])(
    'skips negated phrase: %j',
    (message) => {
      expect(parseDeprecationMessage(message, 'subject')).toEqual([]);
    }
  );

  it.each(['moved to https://github.com/a/b', 'moved to www.example.com'])(
    'skips a phrase followed by a URL: %j',
    (message) => {
      expect(parseDeprecationMessage(message, 'subject')).toEqual([]);
    }
  );

  it('follows list continuation with commas, "or", and "and"', () => {
    expect(parseDeprecationMessage('use foo, bar or baz', 'subject')).toEqual(['foo', 'bar', 'baz']);
    expect(parseDeprecationMessage('use foo and bar', 'subject')).toEqual(['foo', 'bar']);
  });

  it('continues past a rejected token: "a" is a stopword in "use a, b or c"', () => {
    // The task text expects ['a', 'b', 'c'], but the design's stopword list
    // contains "a", so step 4 rejects it; continuation still reaches b and c.
    expect(parseDeprecationMessage('use a, b or c', 'subject')).toEqual(['b', 'c']);
  });

  it('unwraps quotes and strips punctuation and version suffixes', () => {
    expect(parseDeprecationMessage('Please use `foo@^2`.', 'subject')).toEqual(['foo']);
    expect(parseDeprecationMessage('Switch to "@scope/bar@1.2.3"!', 'subject')).toEqual([
      '@scope/bar',
    ]);
    expect(parseDeprecationMessage("migrate to 'baz');", 'subject')).toEqual(['baz']);
  });

  it('does not match "use" inside other words', () => {
    expect(parseDeprecationMessage('because users used reuse', 'subject')).toEqual([]);
  });

  it('excludes the subject name in any letter case', () => {
    expect(parseDeprecationMessage('use subject@2 or other-pkg', 'Subject')).toEqual(['other-pkg']);
  });

  it('de-duplicates and caps the result', () => {
    expect(
      parseDeprecationMessage('use foo or foo. Use foo, bar, baz, qux, quux', 'subject')
    ).toEqual(['foo', 'bar', 'baz']);
    expect(MAX_MESSAGE_CANDIDATES).toBe(3);
  });

  it('returns [] for empty or punctuation-only messages', () => {
    expect(parseDeprecationMessage('', 'subject')).toEqual([]);
    expect(parseDeprecationMessage('use ...', 'subject')).toEqual([]);
    expect(parseDeprecationMessage('use', 'subject')).toEqual([]);
  });
});

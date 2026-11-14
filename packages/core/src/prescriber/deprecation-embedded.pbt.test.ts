// Feature: prescriber, Property 9: Deprecation parser finds an embedded name
/**
 * For any valid npm name `n` that is not a stopword, differs from the own
 * name, does not end in `.`, and, when unwrapped, does not start with `www.`,
 * any phrase from DEPRECATION_PHRASES in any letter case, any wrapping
 * (none, backticks, single quotes, double quotes), any optional version suffix,
 * any optional trailing punctuation, and filler text drawn from words that
 * contain no phrase, negation, or URL, the message
 * `filler + p + " " + wrap(n + suffix) + punct + filler` parses to a list
 * containing `n`. Names ending in `.` and unwrapped names starting with `www.`
 * are excluded because Requirement 4.3 strips a trailing `.` as punctuation and
 * Requirement 4.9 skips text that starts with `www.` as a URL.
 *
 * **Validates: Requirements 4.1, 4.2, 4.3, 4.4**
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  parseDeprecationMessage,
  DEPRECATION_PHRASES,
  DEPRECATION_STOPWORDS,
} from './deprecation-parser.js';
import { isValidNpmName } from '../sources/e18e/parser.js';

/**
 * Filler words. Every word is either capitalized (never a valid npm name) or a
 * stopword, so none can be accepted as a name even if a list continuation
 * reaches it. None is a phrase word (use, moved, renamed, replaced, superseded,
 * in, favor, favour, of, switch, migrate, to, by), a negation (not, never,
 * don't, dont, do), a list word (or, and), or URL-like.
 */
const FILLER_WORDS = [
  'Deprecated',
  'Deprecated.',
  'Please',
  'This',
  'Package',
  'Unmaintained!',
  'Legacy',
  'Thanks.',
  'See',
  'Docs:',
  'Now',
  'Sorry,',
  'the',
  'it',
  'is',
  'are',
  'your',
  'instead',
  'instead.',
  'native',
  'version',
  'latest',
  'new',
  'this',
  'a',
] as const;

const whitespaceArb = fc.constantFrom(' ', '  ', '\t', '\n', ' \n ');

const fillerArb: fc.Arbitrary<string> = fc
  .array(fc.tuple(fc.constantFrom(...FILLER_WORDS), whitespaceArb), { maxLength: 6 })
  .map((pairs) => pairs.map(([w, ws], i) => (i === 0 ? w : ws + w)).join(''));

/** One name part: npm-legal characters, not starting with `.` or `_`. */
const namePartArb: fc.Arbitrary<string> = fc.stringMatching(/^[a-z0-9~-][a-z0-9._~-]{0,15}$/);

/** Valid npm names, scoped and unscoped, excluding stopwords. */
const nameArb: fc.Arbitrary<string> = fc
  .oneof(
    { arbitrary: namePartArb, weight: 3 },
    { arbitrary: fc.tuple(namePartArb, namePartArb).map(([s, p]) => `@${s}/${p}`), weight: 2 },
  )
  .filter((n) => isValidNpmName(n) && !DEPRECATION_STOPWORDS.has(n.toLowerCase()));

/** A phrase in random letter case, with random whitespace runs between its words. */
const phraseArb: fc.Arbitrary<string> = fc
  .constantFrom(...DEPRECATION_PHRASES)
  .chain((p) =>
    fc
      .tuple(
        fc.array(fc.boolean(), { minLength: p.length, maxLength: p.length }),
        fc.array(whitespaceArb, { minLength: 3, maxLength: 3 }),
      )
      .map(([upper, gaps]) => {
        const cased = [...p].map((c, i) => (upper[i] ? c.toUpperCase() : c)).join('');
        return cased
          .split(' ')
          .map((w, i) => (i === 0 ? w : gaps[i - 1] + w))
          .join('');
      }),
  );

const wrapArb = fc.constantFrom('', '`', "'", '"');
const versionSuffixArb = fc.constantFrom('', '@1.2.3', '@^2', '@11', '@~1.0.0-beta.1', '@latest');
const punctArb = fc
  .array(fc.constantFrom('.', ',', ';', ':', '!', '?', ')'), { maxLength: 2 })
  .map((cs) => cs.join(''));

const caseArb = fc
  .record({
    name: nameArb,
    ownName: nameArb,
    phrase: phraseArb,
    wrap: wrapArb,
    suffix: versionSuffixArb,
    punct: punctArb,
    before: fillerArb,
    after: fillerArb,
    gapBefore: whitespaceArb,
    gapPhrase: whitespaceArb,
    gapAfter: whitespaceArb,
  })
  .filter((c) => c.name.toLowerCase() !== c.ownName.toLowerCase())
  // Requirement 4.3: a trailing `.` is stripped as punctuation.
  .filter((c) => !c.name.endsWith('.'))
  // Requirement 4.9: unwrapped text starting with `www.` is skipped as a URL.
  .filter((c) => c.wrap !== '' || !c.name.toLowerCase().startsWith('www.'));

type CaseValue = typeof caseArb extends fc.Arbitrary<infer T> ? T : never;

/** `filler + p + " " + wrap(n + suffix) + punct + filler`, with varied whitespace. */
function buildMessage(c: CaseValue): string {
  const token = c.wrap + c.name + c.suffix + c.wrap + c.punct;
  return (
    (c.before === '' ? '' : c.before + c.gapBefore) +
    c.phrase +
    c.gapPhrase +
    token +
    (c.after === '' ? '' : c.gapAfter + c.after)
  );
}

describe('Property 9: Deprecation parser finds an embedded name', () => {
  it('returns the name that follows a phrase', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const message = buildMessage(c);
        expect(parseDeprecationMessage(message, c.ownName)).toContain(c.name);
      }),
      { numRuns: 200 },
    );
  });
});

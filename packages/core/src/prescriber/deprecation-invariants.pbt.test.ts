import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  parseDeprecationMessage,
  DEPRECATION_PHRASES,
  DEPRECATION_STOPWORDS,
  MAX_MESSAGE_CANDIDATES,
} from './deprecation-parser';
import { isValidNpmName } from '../sources/e18e/parser';

// Feature: prescriber, Property 8: Deprecation parser output invariants

/** Characters allowed in an npm name part, weighted toward letters. */
const NAME_HEAD_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('');
const NAME_TAIL_CHARS = [...NAME_HEAD_CHARS, '-', '.', '_', '~'];

const namePartArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...NAME_HEAD_CHARS),
    fc.string({ unit: fc.constantFrom(...NAME_TAIL_CHARS), maxLength: 12 })
  )
  .map(([head, tail]) => head + tail);

/** Valid npm names, scoped and unscoped. */
const validNameArb: fc.Arbitrary<string> = fc.oneof(
  namePartArb,
  fc.tuple(namePartArb, namePartArb).map(([scope, pkg]) => `@${scope}/${pkg}`)
);

/** Randomly upper-cases letters of a string. */
function caseVariantArb(s: string): fc.Arbitrary<string> {
  return fc
    .array(fc.boolean(), { minLength: s.length, maxLength: s.length })
    .map((flags) => s.split('').map((c, i) => (flags[i] ? c.toUpperCase() : c)).join(''));
}

/**
 * Own (subject) names: valid scoped and unscoped names, plus legacy mixed-case
 * names (npm still hosts packages such as `JSONStream`), and stopword-like
 * names, so the own-name exclusion is exercised for every shape.
 */
const ownNameArb: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: validNameArb, weight: 4 },
  { arbitrary: validNameArb.chain(caseVariantArb), weight: 1 },
  { arbitrary: fc.constantFrom('sass', 'request', '@npmcli/move-file', 'node-sass', 'uuid'), weight: 1 }
);

const VERSION_SUFFIXES = ['', '', '', '@1.2.3', '@^2', '@11', '@latest', '@~1.0.0-beta.1', '@'];
const WRAPPERS: [string, string][] = [['', ''], ['', ''], ['`', '`'], ["'", "'"], ['"', '"']];
const TRAILING = ['', '', '.', ',', ';', ':', '!', '?', ')', '.)', '!?', '...'];

/**
 * A rendering of `name` as it might appear in a message: any letter case,
 * optionally versioned, wrapped in backticks or quotes, and with trailing
 * punctuation before and/or after the closing wrapper.
 */
function decoratedArb(name: string, varyCase = true): fc.Arbitrary<string> {
  return fc
    .tuple(
      varyCase ? caseVariantArb(name) : fc.constant(name),
      fc.constantFrom(...VERSION_SUFFIXES),
      fc.constantFrom(...WRAPPERS),
      fc.constantFrom(...TRAILING),
      fc.constantFrom(...TRAILING)
    )
    .map(([n, version, [open, close], inner, outer]) => `${open}${n}${version}${inner}${close}${outer}`);
}

/** A phrase from the list in any letter case, with any run of whitespace between words. */
const phraseArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...DEPRECATION_PHRASES),
    fc.constantFrom(' ', '  ', '\t', '\n', ' \n ')
  )
  .chain(([p, ws]) => caseVariantArb(p.split(' ').join(ws)));

const separatorArb: fc.Arbitrary<string> = fc.constantFrom(' or ', ' and ', ', ', ' , ', ' OR ', '  and  ');

const stopwordArb: fc.Arbitrary<string> = fc.constantFrom(...DEPRECATION_STOPWORDS);

const urlArb: fc.Arbitrary<string> = fc.constantFrom(
  'https://github.com/a/b',
  'http://example.com/x.',
  'www.example.com',
  'git+ssh://git@github.com/a/b.git'
);

/**
 * Messages that put the own name, in every decoration, after every phrase and
 * inside list continuations, mixed with other valid names, stopwords,
 * negations, URLs, and random filler.
 */
function ownNameMessageArb(own: string): fc.Arbitrary<string> {
  const ownToken = decoratedArb(own);
  // Other names keep their (valid, lowercase) case so that some are found.
  const otherToken = validNameArb.chain((n) => decoratedArb(n, false));
  const tokenArb = fc.oneof(
    { arbitrary: ownToken, weight: 4 },
    { arbitrary: otherToken, weight: 2 },
    { arbitrary: stopwordArb.chain(decoratedArb), weight: 1 },
    { arbitrary: urlArb, weight: 1 }
  );
  const listArb = fc
    .array(fc.tuple(separatorArb, tokenArb), { maxLength: 4 })
    .chain((rest) => tokenArb.map((first) => first + rest.map(([sep, t]) => sep + t).join('')));
  const clauseArb = fc
    .tuple(
      fc.constantFrom('', 'Please ', 'do not ', 'never ', "don't ", 'don’t ', 'This package was ', 'Deprecated. '),
      phraseArb,
      fc.constantFrom(' ', '  ', '\n'),
      listArb,
      fc.constantFrom('', ' instead.', '.', ' for new code', ' (see docs)')
    )
    .map((parts) => parts.join(''));
  // Every phrase at least once, each followed by the own name.
  const everyPhraseArb = fc
    .tuple(
      ...DEPRECATION_PHRASES.map((p) =>
        fc.tuple(caseVariantArb(p), ownToken).map(([ph, t]) => `${ph} ${t}`)
      )
    )
    .map((clauses) => clauses.join('. '));
  return fc
    .tuple(everyPhraseArb, fc.array(clauseArb, { minLength: 0, maxLength: 6 }), fc.boolean())
    .map(([every, clauses, everyFirst]) =>
      everyFirst ? [every, ...clauses].join(' ') : [...clauses, every].join(' ')
    );
}

const PUNCTUATION_CHARS = '.,;:!?)(`\'"@/-_~ \t\n'.split('');

/** Arbitrary inputs: any unicode, very long strings, punctuation only, empty. */
const arbitraryMessageArb: fc.Arbitrary<string> = fc.oneof(
  fc.string(),
  fc.string({ unit: 'grapheme', maxLength: 80 }),
  fc.string({ unit: 'binary', maxLength: 80 }),
  fc.string({ unit: fc.constantFrom(...PUNCTUATION_CHARS), maxLength: 60 }),
  fc.string({ minLength: 2000, maxLength: 6000 }),
  fc.constant(''),
  // Random fragments, phrases, and names glued without structure.
  fc
    .array(
      fc.oneof(
        phraseArb,
        validNameArb.chain(decoratedArb),
        stopwordArb,
        urlArb,
        separatorArb,
        fc.string({ unit: 'grapheme', maxLength: 6 }),
        fc.constantFrom(...PUNCTUATION_CHARS)
      ),
      { maxLength: 30 }
    )
    .map((parts) => parts.join(''))
);

/** The invariants of Property 8, checked on one call. */
function checkInvariants(message: string, own: string): string[] {
  const out = parseDeprecationMessage(message, own);
  expect(Array.isArray(out)).toBe(true);
  expect(out.length).toBeLessThanOrEqual(MAX_MESSAGE_CANDIDATES);
  expect(new Set(out).size).toBe(out.length);
  expect(new Set(out.map((n) => n.toLowerCase())).size).toBe(out.length);
  for (const name of out) {
    expect(typeof name).toBe('string');
    expect(isValidNpmName(name)).toBe(true);
    expect(name).not.toBe(own);
    expect(name.toLowerCase()).not.toBe(own.toLowerCase());
    expect(DEPRECATION_STOPWORDS.has(name.toLowerCase())).toBe(false);
  }
  // Deterministic: a second call gives the same list.
  expect(parseDeprecationMessage(message, own)).toEqual(out);
  return out;
}

describe('Property 8: Deprecation parser output invariants', () => {
  /**
   * **Validates: Requirements 4.5, 4.6, 4.7, 4.11, 4.12**
   *
   * Messages that place the own name (any case, quoted, versioned,
   * punctuated) after every phrase and in list continuations.
   */
  it('never returns the own name, and every output is a valid, unique, non-stopword name', () => {
    let nonEmpty = 0;
    fc.assert(
      fc.property(
        ownNameArb.chain((own) => fc.tuple(fc.constant(own), ownNameMessageArb(own))),
        ([own, message]) => {
          if (checkInvariants(message, own).length > 0) nonEmpty++;
        }
      ),
      { numRuns: 300 }
    );
    // The generator must also produce messages where other names are found,
    // so the invariants are checked on non-empty outputs.
    expect(nonEmpty).toBeGreaterThan(30);
  });

  /**
   * **Validates: Requirements 4.5, 4.6, 4.7, 4.11, 4.12**
   *
   * Arbitrary strings (unicode, very long, punctuation only, unstructured
   * fragments): the parser never throws and the invariants hold.
   */
  it('holds for arbitrary strings and never throws', () => {
    fc.assert(
      fc.property(arbitraryMessageArb, ownNameArb, (message, own) => {
        checkInvariants(message, own);
      }),
      { numRuns: 300 }
    );
  });

  /**
   * **Validates: Requirements 4.12**
   *
   * Messages naming many distinct valid names: the output is capped at
   * MAX_MESSAGE_CANDIDATES.
   */
  it('caps the output at MAX_MESSAGE_CANDIDATES when many names are listed', () => {
    fc.assert(
      fc.property(
        // No trailing "." so that punctuation stripping cannot merge two names.
        fc.uniqueArray(namePartArb.filter((n) => !DEPRECATION_STOPWORDS.has(n) && !n.endsWith('.')), {
          minLength: MAX_MESSAGE_CANDIDATES + 1,
          maxLength: 8,
        }),
        ownNameArb,
        fc.constantFrom(', ', ' or ', ' and '),
        (names, own, sep) => {
          const message = `Please use ${names.join(sep)} instead.`;
          const out = checkInvariants(message, own);
          const expectedFound = names.filter((n) => n !== own.toLowerCase()).length;
          expect(out.length).toBe(Math.min(MAX_MESSAGE_CANDIDATES, expectedFound));
        }
      ),
      { numRuns: 200 }
    );
  });
});

/**
 * "Try it" example repos for the landing page. Single source of truth.
 *
 * TODO(before demo): these have NOT been verified. Scan each one and confirm
 * the graveyard is worth showing. Do not claim they contain dead packages
 * until verified.
 */
export interface ExampleRepo {
  owner: string;
  repo: string;
}

export const EXAMPLE_REPOS: readonly ExampleRepo[] = [
  { owner: 'expressjs', repo: 'express' },
  { owner: 'webpack', repo: 'webpack' },
  { owner: 'mochajs', repo: 'mocha' },
];

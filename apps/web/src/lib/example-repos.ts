/**
 * "Try it" example repos for the landing page. Single source of truth.
 *
 * Verified by live scans on 2026-12-02 (results change as packages evolve; re-check before a demo):
 * - request/request:     40 deps, 7 DEAD/ZOMBIE (e.g. har-validator, phantomjs-prebuilt, karma-phantomjs-launcher)
 * - webpack/webpack-cli: 42 deps, 3 ZOMBIE (css-loader, mini-css-extract-plugin, style-loader)
 * - expressjs/express:   44 deps, 2 ZOMBIE + 1 DYING (eslint 8, supertest 6, hbs)
 */
export interface ExampleRepo {
  owner: string;
  repo: string;
}

export const EXAMPLE_REPOS: readonly ExampleRepo[] = [
  { owner: 'request', repo: 'request' },
  { owner: 'webpack', repo: 'webpack-cli' },
  { owner: 'expressjs', repo: 'express' },
];

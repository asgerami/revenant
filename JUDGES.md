# Revenant: judge evidence map

This page maps the submission's claims to code, tests and live proof. Start with the [live product](https://revenant-jet.vercel.app), then open the [`request/request` graveyard](https://revenant-jet.vercel.app/r/request/request).

## One-sentence pitch

**Dependabot updates packages that are alive. Revenant handles the ones that died.**

Revenant finds deprecated, archived and abandoned npm dependencies that vulnerability scanners often miss, recommends a maintained replacement, and gives Kiro a test-verified procedure for migrating the code.

## What is new

| Existing category | What it does | What Revenant adds |
|---|---|---|
| `npm audit`, Snyk, OSV scanners | Find known vulnerabilities. | Finds lifecycle death even when there is no CVE. |
| Lifecycle detectors | Flag stale or deprecated packages. | Distinguishes stable DORMANT packages from actual risk, shows raw evidence, and ranks replacements. |
| Dependabot, Renovate | Upgrade packages that still release versions. | Handles packages that must be removed, replaced or rewritten. |
| Coding agents | Change code from a prompt. | A guarded migration protocol with a green baseline, one package per branch, before-and-after tests, rollback and a written proof. |

## Working surfaces

| Surface | Proof |
|---|---|
| Web scanner | [Live app](https://revenant-jet.vercel.app), [request/request](https://revenant-jet.vercel.app/r/request/request), [webpack/webpack-cli](https://revenant-jet.vercel.app/r/webpack/webpack-cli), [expressjs/express](https://revenant-jet.vercel.app/r/expressjs/express) |
| Public badge | [`/badge/request/request`](https://revenant-jet.vercel.app/badge/request/request) |
| MCP server | [`revenant-mcp@0.1.1`](https://www.npmjs.com/package/revenant-mcp), source in [`packages/mcp`](packages/mcp) |
| Kiro power | Install from [`power/`](power/): scan, resurrect and badge skills |
| Core engine | Pure TypeScript in [`packages/core`](packages/core): sources, classifier, prescriber and progressive scanner |

## Kiro integration

Kiro is both the development method and the user-facing migration agent.

### Kiro built Revenant

- Four committed specs in [`.kiro/specs`](.kiro/specs).
- 283 acceptance criteria (SHALL statements) and 45 correctness properties.
- Six hooks in [`.kiro/hooks`](.kiro/hooks): dangerous-command guard, classifier tests on save, source-structure validation, web design review, typecheck on stop and task logging.
- Six steering files in [`.kiro/steering`](.kiro/steering): product, technology, structure, design, blueprint and write-up.
- Full narrative and concrete counterexamples: [How Kiro was used](docs/kiro-writeup.md).

### Kiro is part of Revenant

The power's `resurrect` skill follows this procedure:

1. Run the project's tests and stop on a red baseline.
2. Choose exactly one DEAD, DYING or ZOMBIE dependency.
3. Ask `get_replacements` for the smallest maintained path: upgrade, removal, native API, snippet, npm replacement, then fork as a last resort.
4. Ask `find_usages` for every call site.
5. Migrate on `revenant/<old>-to-<new>` using the project's own package manager.
6. Ask `verify_migration` to run the tests again. After three failed fixes, revert.
7. Write `RESURRECTION.md` with evidence, files and test results.
8. Commit locally and ask before any push or pull request.

The submitted demo records this flow in the Kiro IDE on a real `request@2.88.2` project: 9 tests passed before and 9 passed after migration to native `fetch`.

## Correctness and safety evidence

- **747 tests pass:** 651 core, 53 web, 43 MCP.
- **29 fast-check property test files** cover determinism, monotonic risk and staleness, score bounds, honest epitaphs, replacement safety, SemVer laws, source degradation, batch bounds and wire round trips.
- **Pure classifier:** `(PackageSignals, now: Date) => LifecycleVerdict`; it never reads the clock or network.
- **Truthful failure:** a failed source produces `complete: false` and a warning. An OSV outage can never become "no vulnerabilities".
- **Candidate safety:** an npm replacement is classified before it is suggested; DEAD and ZOMBIE candidates are rejected.
- **Migration safety:** tests before and after, user approval for unknown installs, scoped branch, bounded retries, rollback and no autonomous push.
- **Secrets:** GitHub tokens stay server-side. Source code is not uploaded by the web scanner.

## Bugs Kiro and the properties caught

| Finding | Mechanism | Fix |
|---|---|---|
| OSV `querybatch` returns IDs, not full vulnerability records, so every vulnerability looked unfixable. | Prescriber spec review, decision D2. | Hydrate each ID from `/v1/vulns/{id}` before classification. |
| One OSV record can cover several packages with different fixes. | Prescriber spec review, decision D1a. | Scope `hasFix` and `fixedVersion` to the exact npm package. |
| Missing publish date plus missing repository did not become DEAD. | Classifier property/regression. | Treat a missing publish date as infinitely old where the state rule requires it. |
| Whitespace-only or multiline npm deprecation messages produced blank or multiline epitaphs. | Epitaph honesty property. | Collapse whitespace and use an honest fallback epitaph. |
| `verify_migration` passed Node's built-in test runner but could not read its counts. | Real resurrection rehearsal. | `revenant-mcp@0.1.1` parses both Node spec and TAP summaries. |

## Product design evidence

![The five lifecycle states have distinct art and explicit meanings](docs/images/lifecycle-states.jpg)

The theme never hides the data. Every grave maps to a real package, version, score, download count and source link. DORMANT is explicitly "Not a problem." The interface streams results, supports a sortable table and risk filters, and works at 375px with reduced-motion handling.

## Architecture

```mermaid
flowchart LR
  A[package.json + lockfile] --> B[exact installed versions]
  B --> N[npm registry + downloads]
  B --> G[GitHub]
  B --> O[OSV]
  B --> E[e18e replacements]
  N & G & O & E --> C[pure classifier]
  C --> P[prescriber]
  P --> W[Web SSE graveyard]
  P --> M[revenant-mcp]
  M --> K[Kiro power]
  K --> V[tests before + after]
```

## Repository map

```text
apps/web/        Next.js product and streaming scan API
packages/core/   Pure TypeScript evidence, classification, prescription and scanning engine
packages/mcp/    Published MCP server with five tools
power/           Installable Kiro power with scan, resurrect and badge skills
.kiro/           The specs, steering, hooks and skills used to build the project
fixtures/        Recorded source responses for deterministic tests
docs/            Kiro write-up, demo script and product screenshots
```

## Reproduce

```bash
pnpm install
pnpm test        # 747 passing
pnpm typecheck
pnpm build
npx -y revenant-mcp
```

License: [MIT](LICENSE).

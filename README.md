# Revenant

[![npm](https://img.shields.io/npm/v/revenant-mcp?label=revenant-mcp)](https://www.npmjs.com/package/revenant-mcp)
[![Tests: 747 passing](https://img.shields.io/badge/tests-747%20passing-73f5b2)](#development)
[![Live app](https://img.shields.io/website?url=https%3A%2F%2Frevenant-jet.vercel.app&label=live%20app)](https://revenant-jet.vercel.app)
[![Kiro power](https://img.shields.io/badge/Kiro-Revenant%20power-927fa5)](power/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Revenant finds the dead packages in your codebase and brings your code back to life.**

**Live:** [revenant-jet.vercel.app](https://revenant-jet.vercel.app) · **Try it:** [request/request](https://revenant-jet.vercel.app/r/request/request) · [webpack/webpack-cli](https://revenant-jet.vercel.app/r/webpack/webpack-cli) · [expressjs/express](https://revenant-jet.vercel.app/r/expressjs/express) · **Judges:** [evidence map](JUDGES.md)

![Revenant landing page: a moonlit cemetery with five illustrated plots](docs/images/landing.jpg)

## Submission at a glance

| What judges can verify | Evidence |
|---|---|
| **Working product** | The [live web app](https://revenant-jet.vercel.app) streams real scans; [`revenant-mcp@0.1.1`](https://www.npmjs.com/package/revenant-mcp) runs from npm; the [Kiro power](power/) installs from this repo. |
| **The missing layer** | Vulnerability tools find CVEs. Revenant finds deprecated, archived and abandoned packages that often have no CVE, then prescribes the migration path. |
| **Kiro is part of the product** | Kiro uses five MCP tools and three power skills to scan, find usages, migrate one dependency, verify tests, document the proof and ask before pushing. |
| **Kiro built it** | Four committed specs, 283 acceptance criteria, 45 correctness properties, six hooks and six steering files. See [How Kiro was used](docs/kiro-writeup.md). |
| **Proof, not promises** | 747 passing tests, including 29 fast-check property files. The recorded rehearsal passed 9 tests before and after replacing `request` with native `fetch`. |
| **Safe by default** | Red baseline stops the migration; one package per branch; no unknown install scripts without approval; three failed fixes trigger a revert; no push without confirmation. |

Nearly half of production dependencies are stalled or end-of-life, and most of them have no CVE, so `npm audit` and other vulnerability scanners never flag them. Tools that detect dead packages already exist. None of them do the hard part: moving your code off the dead package and proving nothing broke.

Revenant does both:

1. It classifies every direct dependency from public evidence (npm, GitHub, OSV, e18e).
2. It prescribes the replacement the community already moved to.
3. Through its MCP server and Kiro power, it has Kiro migrate the code one package at a time, with your tests run before and after.

## Five lifecycle states

| State | Meaning | Rule |
|---|---|---|
| **ALIVE** | Maintained. | None of the rules below match. |
| **DORMANT** | Finished and stable. Not a problem, and Revenant says so. | Last publish and last commit both older than 2 years, no vulnerabilities. |
| **DYING** | Stale and carrying a known vulnerability. | A vulnerability with no fixed version, or any vulnerability plus no commit in 2 years. |
| **DEAD** | Gone. | Deprecated on npm, archived or disabled on GitHub, or the repository is missing and nothing was published in 2 years. |
| **ZOMBIE** | Dead but still everywhere. | DEAD and at least 100,000 weekly downloads. |

Each package also gets a 0–100 health score, a one-line epitaph, and the reasons behind its verdict. The classifier is a pure function of `(signals, now)`, so the same evidence always gives the same answer. Age alone never makes a package a problem.

![All five lifecycle states: alive, dormant, dying, dead and zombie](docs/images/lifecycle-states.jpg)

## Three ways to use it

### 1. Web: scan any public GitHub repo

Paste a repo URL at [revenant-jet.vercel.app](https://revenant-jet.vercel.app). Graves rise as each package resolves, and the slowest source never holds back the rest. Click a grave to see every raw signal, links to its npm, GitHub and OSV sources, and the ranked prescriptions.

![The request/request graveyard: health score 74, 7 zombies](docs/images/graveyard.jpg)

![Evidence drawer for har-validator: ZOMBIE, deprecated, 12.9 million weekly downloads](docs/images/evidence.jpg)

<p align="center">
  <img src="docs/images/mobile-evidence.jpg" width="320" alt="Revenant evidence drawer at 375 pixels wide, showing responsive raw signal rows" />
</p>

Every results page gives you a README badge that links back to it:

```markdown
[![Revenant graveyard](https://revenant-jet.vercel.app/badge/<owner>/<repo>)](https://revenant-jet.vercel.app/r/<owner>/<repo>)
```

For example, the badge for request/request renders as [![Revenant graveyard](https://revenant-jet.vercel.app/badge/request/request)](https://revenant-jet.vercel.app/r/request/request).

### 2. Kiro power: resurrect dead dependencies

The [Revenant power](power/) teaches Kiro a safe migration procedure called a resurrection:

1. Run the tests to get a baseline. If they already fail, stop.
2. Pick one dead package and create the branch `revenant/<pkg>-to-<replacement>`.
3. Choose the top prescription.
4. Find every import, migrate it, and swap the dependency with your own package manager.
5. Run the tests again. If they still fail after 3 fix attempts, revert.
6. Write `RESURRECTION.md` with the evidence, the files touched, and the tests before and after.
7. Ask before pushing or opening a pull request.

Install it in Kiro:

1. Open the Powers panel and choose **Add Custom Power**.
2. Choose **Import power from a repository URL** and enter `https://github.com/asgerami/revenant/tree/main/power`.
3. Make sure Node.js 20.10 or later is installed. The power starts `npx -y revenant-mcp` on first use.

Then try these prompts:

- `scan my dependencies for dead packages`
- `resurrect my dead dependencies`
- `add the graveyard badge to my README`

### 3. MCP server on its own

[`revenant-mcp`](https://www.npmjs.com/package/revenant-mcp) works with any MCP client:

```json
{
  "mcpServers": {
    "revenant": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "revenant-mcp"],
      "env": { "GITHUB_TOKEN": "<optional, read-only>" }
    }
  }
}
```

| Tool | What it does |
|---|---|
| `scan_repo` | Classifies every direct dependency of a local path or a public `owner/name` repo, worst first, with prescriptions. |
| `classify_package` | Returns the signals and verdict for one `name@version`. |
| `get_replacements` | Returns ranked prescriptions. It never suggests a package that is itself DEAD or ZOMBIE. |
| `find_usages` | Lists the files and lines that import or require a package. |
| `verify_migration` | Runs the project's own test command inside the given path, with a 10-minute timeout and a minimal environment. |

For example, `get_replacements` for `request` currently returns native `fetch` first, then `ofetch` and `ky`, both ALIVE with a score of 100.

## How it works

```mermaid
flowchart LR
  M["package.json + lockfile"] --> S["Scanner<br/>resolves exact versions"]
  S --> N["npm registry<br/>+ downloads"]
  S --> G["GitHub GraphQL<br/>50 repos per query"]
  S --> O["OSV querybatch<br/>+ full records"]
  S --> E["e18e<br/>module-replacements"]
  N & G & O & E --> C["Classifier<br/>pure function"]
  C --> P["Prescriber"]
  P --> W["Web: streamed over SSE"]
  P --> K["MCP: Kiro power"]
```

- **Sources.** Every external call goes through `packages/core/src/sources/<source>/` with a timeout, retries with backoff, and a cache: memory first, then PostgreSQL on Neon, with a 24-hour TTL. A cache failure never fails a scan.
- **Versions.** Revenant classifies the version you actually installed. It reads `pnpm-lock.yaml`, `package-lock.json` (v3) or a Yarn Classic `yarn.lock`, and matches each dependency on name and declared range. Without a lockfile entry, it uses the lowest published version that satisfies the range.
- **Honest degradation.** When a source fails, the result keeps the evidence it has and is marked incomplete. A failed OSV call can never look like "no vulnerabilities".
- **Prescriptions.** They come in a fixed order: upgrade to a fixed version, removal, native API, micro-utility snippet, npm package, then "maintain a fork" as the last resort. npm candidates are classified first and dropped if they are DEAD or ZOMBIE.
- **Privacy.** Scans send package names and versions to public services. Your source code never leaves your machine, and code changes happen in your own Kiro.

## Built with Kiro

Revenant was built with spec-driven development in Kiro. There are four specs in [`.kiro/specs`](.kiro/specs), with 283 acceptance criteria and 45 correctness properties. 29 fast-check property tests check those properties, and they caught real bugs. The repo also has six agent hooks, six steering files, and the Revenant power itself. The full write-up is in [docs/kiro-writeup.md](docs/kiro-writeup.md).

## Repository layout

```
apps/web/        Next.js App Router site: landing, streaming graveyard, badge (Vercel)
packages/core/   Pure TypeScript engine: sources, classifier, prescriber, scanner
packages/mcp/    revenant-mcp, the MCP server published to npm (core bundled with esbuild)
power/           Revenant Kiro power: plugin.json, mcp.json, skills scan / resurrect / badge
fixtures/        Recorded API responses for offline tests
.kiro/           Specs, steering, hooks, settings and skills used to build Revenant
```

## Development

Requires Node.js 20.19 or later and pnpm.

```bash
pnpm install
pnpm test        # 747 tests: core 651, web 53, mcp 43
pnpm typecheck
pnpm build
pnpm dev         # http://localhost:3000
```

Copy `.env.example` to `.env.local`. The web app needs:

- `DATABASE_URL`: the Neon pooled URL.
- `DATABASE_URL_UNPOOLED`: the direct URL, used by Prisma migrations.
- `GITHUB_TOKEN`: a read-only token, used on the server only.
- `NEXT_APP_URL`: the deployed URL, used for share images.

Source parser tests use recorded API responses from `fixtures/`, so they run offline.

## License

[MIT](LICENSE)

# How Kiro was used to build Revenant

I built Revenant between November 1 and December 4, 2026, in more than 90 commits. Everything Kiro used is committed in [`.kiro/`](../.kiro): four specs, six steering files, six hooks, the MCP settings, and two installed skills.

At a glance:

| | Count |
|---|---|
| Specs | 4 (`core-data-sources`, `lifecycle-classifier`, `prescriber`, `scanner`) |
| Acceptance criteria (SHALL statements) | 283 (41 + 87 + 155) |
| Correctness properties in the designs | 45 (15 + 16 + 14) |
| fast-check property test files | 29 |
| Tests | 747 (core 651 in 69 files, web 53, MCP 43) |
| Agent hooks | 6 |
| Steering files | 6 |

## 1. Spec-driven development

| Spec | Files | Requirements | Tasks done / open |
|---|---|---|---|
| `core-data-sources` | design, tasks | (written after the code) | 51 / 0 |
| `lifecycle-classifier` | requirements, design, tasks | 5 requirements, 41 criteria, 15 properties | 23 / 12 (all 12 optional property tasks) |
| `prescriber` | requirements, design, tasks | 13 requirements, 87 criteria, 16 properties | 42 / 2 (1 optional) |
| `scanner` | requirements, design, tasks | 17 requirements, 155 criteria, 14 properties | 26 / 25 |

`core-data-sources` came first and was not spec-driven. I wrote the npm, downloads, GitHub and OSV sources quickly, then asked Kiro to produce a design and task list that documented what already existed. After that I wrote every spec before its code.

**How I reviewed requirements.** The prescriber and scanner requirements open with a "Decisions for review" list: 8 decisions in the prescriber (D1 to D7, plus D1a) and 11 in the scanner. Each decision names the requirement that implements it, so I could change one decision without hunting through 155 criteria. For example, scanner D1 kept version 1 to the root `package.json`, and scanner D3 rejects Yarn Berry lockfiles with a structured error instead of parsing them wrong.

**The spec that caught a design problem early.** While Kiro wrote the prescriber spec, it read the OSV documentation and found that `POST /v1/querybatch` returns only vulnerability IDs and timestamps. That meant every vulnerability in every scan already had `hasFix: false` and severity `UNKNOWN`. No "upgrade to X.Y.Z" prescription could ever work, and the classifier was marking packages DYING on bad data. The spec added decision D2: hydrate each ID from `GET /v1/vulns/{id}`. That shipped in commit `478e1a2`. The same review found a second problem, decision D1a. One OSV record can cover several packages. `GHSA-35jh-r3h4-6jhm` fixes `lodash` but not `lodash.template`, and we were calling `lodash.template` fixable. `hasFix` is now scoped to the package (`b8b4ad9`). Both bugs were silent, and no unit test of the code as written would have caught them.

**Compared with vibe coding.** I used both, on purpose. The engine (classifier, prescriber, scanner) is spec-driven, because a wrong verdict is worse than no verdict. The web UI, the Halloween art and the motion were vibe-coded in chat over many quick rounds of "the zombie is too big" and "the leaves overlap". Specs were slower to start, but they made the engine's behavior reviewable before any code existed. Vibe coding was much faster for visual work, where I only knew what I wanted once I saw it. Under deadline I cut scope from the scanner spec: 25 tasks are still open, mostly optional property tests and workspace support.

## 2. Property-based testing

Every property in the classifier and prescriber designs names the requirements it validates. 29 test files implement them with fast-check.

- **Classifier, properties 1 to 8 (blueprint section 4):**
  1. Determinism.
  2. Deprecated or archived is never ALIVE or DORMANT.
  3. Monotonic staleness.
  4. Monotonic risk.
  5. ZOMBIE implies the DEAD conditions.
  6. DORMANT implies zero vulnerabilities.
  7. The score is an integer in 0 to 100.
  8. Every verdict has reasons and a one-line epitaph.

  There is also an extra "epitaph honesty" property: DEAD, ZOMBIE and DYING never get a healthy epitaph.
- **Prescriber, all 16 properties.** Examples: never suggest a DEAD or ZOMBIE candidate (P1), npm ranking is a strict total order (P2), healthy packages trigger no lookups (P5), and every candidate is accounted for exactly once (P7). The remaining properties cover the SemVer round trip and precedence laws (P14, P15), OSV fixed versions against a reference model (P13), and bounded concurrency preserving order (P16).
- **Scanner, properties 6, 8, 10 and 12:**
  - P6: batch and concurrency bounds.
  - P8: exactly one terminal event per dependency.
  - P10: a failed source never becomes authoritative absence.
  - P12: wire serialization round-trips dates.

**What the properties found:**

1. **A vanished package with no publish date was not DEAD.** Requirement 5.1 says a missing `lastPublishAt` counts as infinitely old, but `isStale(null)` returned false. A package whose repository was gone and had no publish date fell through the DEAD rule. The fix (`fa60fe6`) added `isPublishStale` and pinned three minimal cases as regression tests. With `repoStatus: 'missing'` and `lastPublishAt: null`, the package is now DEAD, or ZOMBIE at 100,000 weekly downloads, and the reason "No publish date on record" is shown.
2. **Blank and multi-line epitaphs (Property 8).** Two deprecation messages broke the "one-line, non-empty epitaph" rule. A message that was only whitespace (`' \n\t '`) produced an empty epitaph. A message with a line break (`'a\n  b'`) produced two lines. The fix (`b057487`) collapses whitespace and falls back to "Deprecated". It also gives honest epitaphs to "Repository vanished" and "Repository disabled", and adds the epitaph-honesty property.
3. **Property 9 was wrong, not the parser.** The deprecation-parser property ("finds an embedded package name") failed on two kinds of names: names ending in `.`, and unwrapped names starting with `www.`. The spec deliberately strips a trailing `.` as punctuation (Requirement 4.3) and skips `www.` text as a URL (Requirement 4.9). Commit `54759c7` narrowed the property to the names the spec says are recoverable. This failure taught me that a failing property can be a bug in the property.
4. **Flakiness.** The coverage guards in the e18e translation property passed or failed depending on the random seed. I pinned them to `seed: 20261202, numRuns: 1500` (`a12d335`, `85eebd5`). Two prescriber properties timed out under full-suite load, so they got a 15-second budget (`b1f16ee`).

Some bugs only showed up on real data, and properties would not have found them:

- The npm downloads API returns a different shape for a single package (`01dbf59`).
- Repository URLs ending in `.git#main` were read as missing repos (`31df2d0`).
- Unsupported version specs were being blamed on the lockfile (`bca64f4`).

## 3. Agent hooks

| Hook | Trigger | What it does |
|---|---|---|
| Guard Dangerous Commands | `PreToolUse` on shell tools | Asks before `git push --force`, `git reset --hard`, `npm publish` and `pnpm publish`, `DROP` and `TRUNCATE`, `prisma migrate reset`, and `rm -rf` outside `node_modules`, `dist` and `.next`. Kiro cannot publish `revenant-mcp` or wipe the Neon database without my explicit yes. |
| Test Classifier on Save | `PostFileSave` in `packages/core/src/classifier/` | Runs the core tests. If a fast-check property fails, it extracts the counterexample and the shrunk input into the log. |
| Validate Source Structure | `PostFileCreate` in `packages/core/src/sources/` | Checks that each source has `fetcher.ts`, `parser.ts` and `parser.test.ts`, and that the parser test uses `fixtures/` instead of the live network. |
| Review Web Design Standards | `PostFileSave` on `apps/web/**/*.tsx` | An agent hook that reviews the file against `steering/design.md`: WCAG AA contrast, `prefers-reduced-motion`, the 375px layout, real data only, and spectral green only on primary actions. |
| Typecheck on Stop | `Stop` | Runs `pnpm -r typecheck` after every agent turn and reports any errors as a short file-and-line list, so broken types surface immediately. |
| Log Spec Task Completions | `PostTaskExec` | Appends a line to `docs/kiro-log.md` after each spec task. |

One honest lesson: the log hook wrote 53 entries, but the task event it read had no spec name or task title. Every line says `spec: unknown | task: unknown`. Instead, the real log is the git history, where most commits name their spec task (for example `feat(core): add prescription planner (prescriber task 6.1)`).

## 4. Steering

| File | Inclusion | Purpose |
|---|---|---|
| `product.md` | always | What Revenant is, the five states, non-goals, tone |
| `tech.md` | always | Stack, data sources, rules for external calls |
| `structure.md` | always | Repo layout and conventions |
| `design.md` | fileMatch `apps/web/**/*.tsx`, `apps/web/**/*.css` | The cemetery concept and UI rules |
| `blueprint.md` | manual (`#blueprint`) | The full product and technical design the specs implement |
| `writeup.md` | manual (`#writeup`) | The outline this write-up follows |

**Before and after, `tech.md`.**

- *Before:* on November 1, Kiro invented a dependency version that does not exist, `module-replacements@^1.1.0`, and `pnpm install` broke.
- *After:* I added one rule: "Before adding or changing any dependency, check the real current version with `npm view <package> version`." Since then every version has been checked. The rule mattered most for Prisma. `prisma@latest` was `8.0.0-rc.35`, which needs Node ^22.18 and does not match the stable client, so we pinned `7.10.1` stable instead.

**Before and after, `product.md`.**

- *Before:* a plain staleness check would flag every old package.
- *After:* the line "DORMANT: finished and stable. Not a problem. We say so honestly" shaped the classifier, the UI and the power. The landing page labels DORMANT "Not a problem". The `request/request` scan shows 19 DORMANT packages that Revenant does not ask you to migrate, and the `resurrect` skill never targets them.

**`design.md` both shaped the UI and got overridden.** Its rules gave the site a single spectral-green accent for primary and resurrect actions. They also made reduced-motion handling ship with every animation. The file also says graves should be SVG components, not images. After seeing the SVG version I asked for illustrated raster art instead, so that rule lost to taste.

## 5. MCP

Two MCP servers are configured in `.kiro/settings/mcp.json`:

- **context7** gives Kiro current library documentation instead of whatever it remembers from training.
- **playwright** let Kiro check the UI in a real browser instead of trusting the code. It took screenshots at 1440px and 375px and timed the score count-up (0 to 92 in about 1.1 seconds). It also measured frame rates: the first version of the art glows used `mix-blend-mode: screen` and dropped the page to about 35 fps, and removing it brought it back to 58.

**Revenant scanning Revenant.** On December 3, `revenant-mcp` was run over stdio against our own three workspace packages. All three flagged the same package: `eslint@8.56.0` is a ZOMBIE ("This version is no longer supported"). Everything else was ALIVE: 8 of 9 in `apps/web`, 8 of 9 in `packages/core`, and 7 of 8 in `packages/mcp`.

The same dogfooding exposed a limitation. The web badge for our own repo reads "0 dead" because version 1 scans only the root `package.json`, which here has no dependencies, and reports `workspace-deferred`. That is why the project README shows the badge for `request/request` instead of a misleading one for us. Following workspaces is the first scanner task after the hackathon.

## 6. Kiro powers

**The Revenant power** (`power/`, Agent Plugins format):

- `plugin.json` holds the keywords "dead dependencies", "deprecated package", "abandoned package", "unmaintained", "revenant", "resurrect" and "dependency graveyard".
- `mcp.json` runs `npx -y revenant-mcp`.
- The `scan` skill reports results worst first and says when a scan is incomplete.
- The `resurrect` skill runs the baseline, the one-package-per-branch migration and the 3-attempt revert rule, then writes `RESURRECTION.md`. It asks before pushing.
- The `badge` skill adds the graveyard badge to a README.

To make it installable from npm, `revenant-mcp` bundles the unpublished `@revenant/core` with esbuild. It is published as `revenant-mcp@0.1.0`.

**Installed skills.** For the final motion pass I installed two MIT-licensed skills from Emil Kowalski, `animate` and `emil-design-eng`, into `.kiro/skills/`. Every animation on the site follows them:

- the ease-out curve `cubic-bezier(0.23, 1, 0.32, 1)`;
- press and hover feedback at 160ms, with longer motion only for the drawer and the score count-up;
- a drawer exit that is faster than its entrance;
- hover zoom on the art only on devices that support hover;
- reduced-motion handling.

## 7. Kiro IDE vs CLI vs Crew

- **IDE.** All of Revenant was built in the Kiro IDE: writing and reviewing specs, running tasks, hooks on save, and the long visual iteration on the cemetery art.
- **Crew.** Night Patrol, the weekly patrol that opens resurrection pull requests, is fully designed in `blueprint.md` section 10 but not built. The site labels it "Coming soon".

## 8. Custom agents

I did not create custom agents; there is no `.kiro/agents/` folder. Kiro's built-in sub-agents ran spec tasks and research in parallel, for example gathering facts for this write-up.

## Resurrection rehearsal

On December 3, Kiro rehearsed the `resurrect` skill on [`resurrect-me`](demo-script.md), a small API client built on `request@2.88.2` with 9 tests against a local server. It followed the skill step by step, calling `revenant-mcp` 0.1.1 over stdio:

1. **Baseline.** `verify_migration` passed 9 tests with 0 failures, in 729 ms.
2. **Verdict.** `scan_repo` classified `request@2.88.2` as ZOMBIE, 5/100 with a GitHub token. Without one, as in the video, GitHub data is unavailable, so the "no commits in 2 years" penalty is skipped and the score is 15/100. It is deprecated, has an unfixed `GHSA-p8p7-x288-28g6`, and still gets 13,031,180 downloads a week.
3. **Replacement.** `get_replacements` ranked native `fetch` first, then `ofetch` and `ky`, both ALIVE.
4. **Call sites.** `find_usages` found exactly two: `src/github.js:3` and `src/health.js:3`.
5. **Migration.** Both files moved to `fetch` on the branch `revenant/request-to-fetch`, and `npm uninstall request` took `node_modules` from 47 packages to 0.
6. **Verify again.** `verify_migration` passed 9 tests with 0 failures, in 928 ms. The tests were not changed.
7. **Record.** Kiro wrote `RESURRECTION.md` and committed on the branch. Nothing was pushed.

The rehearsal found one real bug: `verify_migration` did not read test counts from Node's built-in `node --test` runner. Version 0.1.1 fixes it.

After the fix, I installed the power in the Kiro IDE from `https://github.com/asgerami/revenant/tree/main/power` and ran `resurrect my dead dependencies` on the same project. That run is the one in the demo video.

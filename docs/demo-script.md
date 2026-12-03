# Revenant demo video script (target 2:50, hard limit 3:00)

The narration is about 400 words, which is under 3 minutes at a calm pace. Record the Kiro segment first, because it is the only part that can go wrong.

## Before you record

- [ ] **Warm the cache.** Open https://revenant-jet.vercel.app/r/request/request once, about 10 minutes before recording, so the scan resolves in a few seconds. Leave `webpack/webpack-cli` cold if you want to show graves rising one by one.
- [ ] **Set up the browser.** Use 1920x1080 or 1440x900 at 100% zoom, hide the bookmarks bar, close other tabs, and turn on "Do not disturb".
- [ ] **Prepare Kiro.** Install the Revenant power from `https://github.com/asgerami/revenant/tree/main/power`. Open the rehearsal project `~/Downloads/resurrect-me`. It is a small API client on `request@2.88.2`, and `npm test` passes 9 tests against a local server, with no network needed.
- [ ] **Do a dry run** of "resurrect my dead dependencies" first. Then reset with `git checkout main && git branch -D revenant/request-to-fetch && npm install`.
- [ ] **Check the current rules** on the Kiroween 2026 Devpost page for where to host the video and its length limit.

## Shot list

### 1. Hook (0:00 to 0:15)

**Screen:** the landing page. Hold on the hero art for 2 seconds so the lantern, candle and zombie eyes visibly glow.

**Voice:** "Your dependencies are dying, and nobody tells you. Most dead packages have no CVE, so npm audit stays silent. Revenant finds them."

### 2. A real graveyard (0:15 to 0:35)

**Screen:** click the `request/request` example. The score ring counts up to 74, and the counts show 7 ZOMBIE, 19 DORMANT and 14 ALIVE. Scroll slowly so the zombie plots come into view.

**Voice:** "This is request, one of the most famous packages on npm. Revenant checked all 40 of its dependencies against npm, GitHub, OSV and the e18e replacement data. Seven are zombies: dead, but still downloaded millions of times a week."

### 3. The evidence (0:35 to 1:00)

**Screen:**
1. Click the `har-validator` grave. The drawer slides in and the score counts to 40.
2. Scroll past "Package is deprecated" and "12,947,824 weekly", then the raw signals with their source links.
3. Close the drawer and click the **Stable** filter to show the 19 DORMANT packages.

**Voice:** "Every verdict shows its evidence and links to the source. And Revenant is honest about old packages that are simply finished. These nineteen are dormant: old, stable, no vulnerabilities. Not a problem, and we say so."

### 4. Resurrection in Kiro (1:00 to 1:55)

This is the core of the video, so give it the most time. Speed up the waiting with jump cuts, but show every step.

**Screen:**
1. Type the prompt `resurrect my dead dependencies` in Kiro.
2. The power activates and the `verify_migration` baseline passes.
3. `get_replacements` returns native `fetch` first, then `ofetch` and `ky`.
4. `find_usages` lists the call sites, and the diff appears.
5. `verify_migration` passes again.
6. Open `RESURRECTION.md`.
7. Kiro asks before opening a pull request.

**Voice:** "Detection is the easy half. In Kiro, the Revenant power runs a resurrection. First it runs your tests to get a baseline. If they fail, it stops. It asks the Revenant MCP server for the replacement the community already moved to. For request, that is the platform's own fetch. It finds every call site, migrates them on a separate branch, and runs the tests again. If they still fail after three attempts, it reverts. Then it writes down the evidence, the files it touched, and the test results, and asks before it pushes anything."

### 5. How Kiro built it (1:55 to 2:30)

**Screen:** quick cuts, about 5 seconds each, in this order:
1. The `.kiro/specs` folder, then the "Decisions for review" list in the scanner requirements.
2. The prescriber's OSV querybatch decision (D2) in `.kiro/specs/prescriber/requirements.md`.
3. A property test file, for example `epitaph-honesty.pbt.test.ts`.
4. The `.kiro/hooks` folder.
5. The `npm view` rule in `tech.md`.

**Voice:** "Kiro built Revenant from four specs, with 283 acceptance criteria and 45 correctness properties. Writing the prescriber spec, Kiro found that OSV's batch API returns only IDs, so every vulnerability looked unfixable. We fixed it before writing the code. Twenty-nine property tests run on every change, and they caught real bugs, like a deprecation message made only of whitespace that produced a blank epitaph. Hooks guard dangerous commands and typecheck every turn. And when we pointed Revenant at its own code, it found a zombie: ESLint 8."

### 6. Share it (2:30 to 2:50)

**Screen:**
1. The README badge section and a rendered badge.
2. The `revenant-mcp` page on npm.
3. The "Night Patrol: Coming soon" panel on the landing page.

**Voice:** "Every scan gives you a README badge. The MCP server is on npm for any agent. Next comes Night Patrol, a weekly patrol that opens resurrection pull requests by itself."

### 7. Close (2:50 to 3:00)

**Screen:** back to the hero, with the logo and URL.

**Voice:** "Revenant. We bring your code back from the dead."

## If the Kiro run fails on camera

Do not fake it. Record the dry run that worked, and say "recorded earlier today" in the voiceover. Or show the baseline and the replacement choice, then cut to the finished `RESURRECTION.md` from that run.

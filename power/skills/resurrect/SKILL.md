---
name: resurrect
description: Safely migrate off one dead, deprecated or unmaintained npm dependency to its replacement, with tests run before and after. Use when asked to resurrect, replace, migrate away from, or fix a dead dependency.
---

# Resurrect: the safe migration procedure

Work on one package at a time. Follow the steps in order. Do not skip the baseline.

## Rules that always apply

- Never push a branch or open a pull request without asking the user first.
- Never run install scripts of an unknown package without the user's approval. Ask before installing a replacement the user has not already used.
- Use the project's own package manager (the one that matches its lockfile: pnpm, npm or yarn) to change the dependency and the lockfile. Do not edit the lockfile by hand.
- Run `verify_migration` only on the project path the user gave. It uses the project's own test command, with a 10 minute timeout.

## Procedure

1. **Baseline.** Call `verify_migration` with `{ "path": "<project path>" }` (add `command` if the project's tests do not run with `npm test`). Record pass or fail, counts, and duration. If the tests already fail, **stop** and tell the user. Do not migrate on a red baseline.
2. **Pick one target.** Choose a single package, from the scan results or from what the user named. Create the branch `revenant/<pkg>-to-<replacement>`. If the replacement is not known yet, create the branch after step 3.
3. **Choose the replacement.** Call `get_replacements` with `{ "name": "<pkg>" }`. Choose the top candidate and explain the choice in one line. Follow the kind of prescription the tool returns:
   - "upgrade to X.Y.Z": prefer this first. It is the smallest change.
   - A native API or removal: prefer it over adding a new package.
   - A replacement package: take the highest ranked one. The tool does not suggest candidates that are themselves dead.
   - A micro-utility snippet: inline the snippet and remove the dependency.
   - "No known replacement yet": tell the user, offer the fork-and-patch path, and stop unless they choose it.
4. **Find call sites.** Call `find_usages` with `{ "path": "<project path>", "name": "<pkg>" }`. Migrate every import and require it lists. Use an existing codemod if one exists for this replacement, and name it before you run it.
5. **Swap the dependency.** Update `package.json` and the lockfile with the user's package manager (for example `pnpm remove` then `pnpm add`, or `npm uninstall` then `npm install`). For an upgrade, install the named version.
6. **Verify again.** Call `verify_migration`. If it passes, continue. If it fails, make a fix and run it again, up to 3 fix attempts. After the third failed attempt, revert all changes on the branch (`git restore` and `git checkout` back to the starting branch; delete the empty branch only if the user agrees) and report what failed and why.
7. **Write `RESURRECTION.md`** at the project root with:
   - What died, and the signals behind it (state, score, epitaph from the scan).
   - Why that replacement was chosen.
   - What replaced it.
   - Files touched.
   - Tests before and after (pass or fail, counts, duration).
8. **Commit and offer a PR.** Commit on the branch with a clear message. Then ask whether the user wants to push and open a pull request. Do nothing further until they answer.

## Report

End with a short summary: package, replacement, files changed, tests before and after, branch name, and whether anything was reverted.

---
name: scan
description: Scan the workspace's npm dependencies for dead, deprecated, archived, abandoned or unmaintained packages and show a graveyard table. Use when asked to find dead dependencies, check dependency health, or audit unmaintained packages.
---

# Scan: open the graveyard

## Steps

1. Call the `scan_repo` tool with `{ "path": "<absolute workspace path>" }`. Use the workspace root, or the folder that holds the `package.json` the user means.
2. Sort the results worst first: state order ZOMBIE, DEAD, DYING, DORMANT, ALIVE. Within a state, lowest score first.
3. Show a table with these columns:

| State | Package | Version | Score | Epitaph | Top prescription |
|---|---|---|---|---|---|

   - Version is the resolved version the tool returned.
   - Score is the 0 to 100 number from the tool. Show it as is.
   - Epitaph is the tool's epitaph line, unedited.
   - Top prescription is the first prescription the tool returned, written in its own kind: an upgrade to a version, a replacement package, a native API, a micro-utility snippet, or "No known replacement yet". Use "none" for ALIVE and DORMANT rows that have no prescription.
4. Under the table, give counts per state, then name the next step: the `resurrect` skill, one package at a time.

## Be honest about the results

- If the tool reports warnings, or `complete` is `false`, say so before the table. Name what is missing (for example a rate-limited source or packages that could not be resolved). State that the table may undercount problems. Do not fill gaps with guesses.
- DORMANT is not a problem. These packages are old but finished and stable, with no death signal and no known vulnerabilities. Say this once, plainly, and do not suggest migrating them.
- Report only what the tool returned. Do not invent states, scores, or replacements.
- If the tool is not available or fails, report the error text and stop. See the power README for setup.

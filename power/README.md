# Revenant power for Kiro

Revenant finds the dead packages in your codebase and walks an agent through replacing them, one package at a time, with your tests run before and after.

Most dead packages have no CVE, so vulnerability scanners miss them. Revenant classifies each direct dependency as ALIVE, DORMANT, DYING, DEAD or ZOMBIE. DORMANT means old but finished and stable. That is not a problem and Revenant does not ask you to migrate it.

![Revenant lifecycle states: alive, dormant, dying, dead and zombie](../docs/images/lifecycle-states.jpg)

## Verified resurrection

The submitted Kiro rehearsal used a real project on `request@2.88.2`:

| Step | Result |
|---|---|
| Baseline | 9 tests passed, 0 failed |
| Scan | ZOMBIE; deprecated, unfixed vulnerability, about 13 million weekly downloads. Score 5/100 with GitHub data, 15/100 without a GitHub token (the demo video run) |
| Prescription | Native `fetch` first; `ofetch` and `ky` as maintained package alternatives |
| Usage search | Two call sites found |
| Migration | Both files moved to `fetch`; `request` removed |
| Verification | The same 9 tests passed, 0 failed |
| Safety | Work committed on `revenant/request-to-fetch`; nothing pushed |

Read the full [judge evidence map](../JUDGES.md) and [Kiro build write-up](../docs/kiro-writeup.md).

## Install

This power follows the [Agent Plugins](https://kiro.dev/docs/powers/create/) format.

1. Open Kiro, then the Powers panel, then **Add Custom Power**.
2. Choose **Import power from a repository URL** (named **Import power from GitHub** before Kiro IDE 1.4.236) and enter `https://github.com/asgerami/revenant/tree/main/power`. Or clone the repo, choose **Import power from a folder**, and select this `power/` directory.
3. Node.js 20.10 or later with `npx` must be on your PATH. The MCP server starts with `npx -y revenant-mcp` and is downloaded on first use.

Prefer to look before you install? Scan any public repo at [revenant-jet.vercel.app](https://revenant-jet.vercel.app).

Kiro renames the server when it installs the power (for example to `power-revenant-revenant`).

## Try these prompts

- `scan my dependencies for dead packages`
- `resurrect my dead dependencies`
- `resurrect request` (one named package)
- `add the graveyard badge to my README`

The skills are `scan`, `resurrect` and `badge`. You can also invoke them with `/scan`, `/resurrect` and `/badge`.

## MCP tools

| Tool | What it does |
|---|---|
| `scan_repo` | Reads a local `path` (or an `owner/name` repo) and returns each direct dependency with its lifecycle verdict and prescriptions. |
| `classify_package` | Takes `name` and `version`. Returns the collected signals and the verdict for one package. |
| `get_replacements` | Takes `name`. Returns ranked prescriptions with reasons: upgrade, replacement package, native API, micro-utility snippet, or "No known replacement yet". |
| `find_usages` | Takes `path` and `name`. Lists the files and lines that import or require the package. |
| `verify_migration` | Takes `path` and an optional `command` (default `npm test`). Runs the tests and returns pass or fail, counts, duration, and the last 50 lines of output. |

## Optional: GITHUB_TOKEN

`mcp.json` holds no secrets. Revenant reads GitHub repository status (archived, last push) and works without a token, but unauthenticated GitHub calls are rate limited, so a large scan may come back incomplete. To raise the limit, set a read-only `GITHUB_TOKEN` environment variable in the environment that launches Kiro. If the server does not see it, add an `env` entry to the server in `mcp.json` (`"env": { "GITHUB_TOKEN": "${GITHUB_TOKEN}" }`). Never commit a token.

## Trust and safety

- `verify_migration` runs your project's own test command. It runs only inside the path you give it and stops after 10 minutes. Test code is your code, so read what the command is before you approve it.
- The `resurrect` skill never runs install scripts of an unknown package without your approval.
- It never pushes and never opens a pull request without asking you.
- It changes one package per branch (`revenant/<pkg>-to-<replacement>`). If tests still fail after 3 fix attempts, it reverts and reports.
- If the baseline tests already fail, it stops before changing anything.
- Scans send package names and versions to public services (npm registry, npm downloads, GitHub, OSV). Your source code is not sent.
- When a scan is incomplete (warnings or `complete: false`), the `scan` skill says so.

## Files

- `plugin.json`: manifest.
- `mcp.json`: the `revenant` MCP server.
- `skills/scan`, `skills/resurrect`, `skills/badge`: the skills.

License: MIT.

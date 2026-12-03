# revenant-mcp

[![npm](https://img.shields.io/npm/v/revenant-mcp)](https://www.npmjs.com/package/revenant-mcp)
[![Tests: 43 passing](https://img.shields.io/badge/tests-43%20passing-73f5b2)](../../JUDGES.md#correctness-and-safety-evidence)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

MCP server for [Revenant](https://github.com/asgerami/revenant). It finds the dead packages in a JavaScript/TypeScript project and helps migrate off them safely.

[See the live graveyard](https://revenant-jet.vercel.app/r/request/request) · [Install the Kiro power](../../power/) · [Judge evidence map](../../JUDGES.md)

![Revenant graveyard showing lifecycle counts and dependency plots](../../docs/images/graveyard.jpg)

## Use it

```json
{
  "mcpServers": {
    "revenant": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "revenant-mcp"],
      "env": { "GITHUB_TOKEN": "<optional, a read-only token>" }
    }
  }
}
```

Requires Node.js 20.10 or later. Without `GITHUB_TOKEN`, repository status is reported as unknown and scans are marked incomplete.

## Tools

The tools form one safe migration loop: scan → classify/prescribe → find every use → change code → verify the same tests.

| Tool | Input | What it does |
|---|---|---|
| `scan_repo` | `{ path }` or `{ repo: "owner/name" }` | Classifies every direct dependency as ALIVE, DORMANT, DYING, DEAD or ZOMBIE, worst first, with prescriptions. |
| `classify_package` | `{ name, version }` | Signals and verdict for one package. |
| `get_replacements` | `{ name }` | Ranked replacements. Never suggests a package that is itself dead. |
| `find_usages` | `{ path, name }` | Files and lines that import or require the package. |
| `verify_migration` | `{ path, command? }` | Runs the project's own test command (default `npm test`) inside `path`, with a 10-minute timeout and a minimal environment. Refuses shell control operators. |

Data comes from the public npm registry, npm downloads, GitHub and OSV. Scores are heuristics; check the signals before you act.

## License

MIT

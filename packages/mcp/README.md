# revenant-mcp

MCP server for [Revenant](https://github.com/asgerami/revenant). It finds the dead packages in a JavaScript/TypeScript project and helps migrate off them safely.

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

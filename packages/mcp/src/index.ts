#!/usr/bin/env node
// revenant-mcp: MCP server (stdio) exposing scan, classify, prescribe, usage and verify tools.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { classifyPackageTool, type ClassifyDeps } from './tools/classify-package.js';
import { ToolInputError, asRecord, errorResult, guarded, requireDirectory, requireNpmName, type ToolResult } from './tools/common.js';
import { findUsages } from './tools/find-usages.js';
import { getReplacementsTool, type ReplacementDeps } from './tools/get-replacements.js';
import { scanRepoTool, type ScanRepoDeps } from './tools/scan-repo.js';
import { verifyMigration } from './tools/verify-migration.js';

export interface ServerDeps {
  /** Token for GitHub API calls. Read from the environment only in main(). */
  githubToken?: string;
  scan?: ScanRepoDeps;
  classify?: ClassifyDeps;
  replacements?: ReplacementDeps;
  findUsages?: typeof findUsages;
  verifyMigration?: typeof verifyMigration;
}

const nameProp = { type: 'string', description: 'npm package name, e.g. lodash or @scope/pkg' };
const pathProp = { type: 'string', description: 'Absolute path to a local directory' };

export const TOOL_DEFINITIONS = [
  {
    name: 'scan_repo',
    description:
      'Scan a repository (local path or public GitHub owner/name) and return dependencies with lifecycle verdicts and prescriptions, worst first. Provide exactly one of path or repo.',
    inputSchema: {
      type: 'object',
      properties: { path: pathProp, repo: { type: 'string', description: 'owner/name or https://github.com/owner/name' } },
      additionalProperties: false,
    },
  },
  {
    name: 'classify_package',
    description: 'Fetch signals for one npm package version and return its lifecycle verdict.',
    inputSchema: {
      type: 'object',
      properties: { name: nameProp, version: { type: 'string', description: 'Concrete version, e.g. 1.2.3' } },
      required: ['name', 'version'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_replacements',
    description: 'Ranked replacement prescriptions, with reasons, for the latest version of an npm package.',
    inputSchema: { type: 'object', properties: { name: nameProp }, required: ['name'], additionalProperties: false },
  },
  {
    name: 'find_usages',
    description: 'List files and lines that import or require a package in a local directory.',
    inputSchema: {
      type: 'object',
      properties: { path: pathProp, name: nameProp },
      required: ['path', 'name'],
      additionalProperties: false,
    },
  },
  {
    name: 'verify_migration',
    description:
      'Run the project test command (default npm test) inside the given directory and report pass/fail, counts, duration and the last output lines.',
    inputSchema: {
      type: 'object',
      properties: { path: pathProp, command: { type: 'string', description: 'Command to run instead of npm test' } },
      required: ['path'],
      additionalProperties: false,
    },
  },
] as const;

export function createServer(deps: ServerDeps = {}): Server {
  const token = deps.githubToken;
  const withToken = <T extends object>(d: T | undefined): T & { githubToken?: string } =>
    token ? { ...(d as T), githubToken: token } : { ...(d as T) };
  const handlers: Record<string, (args: unknown) => Promise<ToolResult>> = {
    scan_repo: (args) => guarded(() => scanRepoTool(args, withToken(deps.scan))),
    classify_package: (args) => guarded(() => classifyPackageTool(args, withToken(deps.classify))),
    get_replacements: (args) => guarded(() => getReplacementsTool(args, withToken(deps.replacements))),
    find_usages: (args) =>
      guarded(async () => {
        const a = asRecord(args);
        const path = await requireDirectory(a['path']);
        const name = requireNpmName(a['name']);
        return (deps.findUsages ?? findUsages)({ path, name });
      }),
    verify_migration: (args) =>
      guarded(async () => {
        const a = asRecord(args);
        const path = await requireDirectory(a['path']);
        const command = a['command'];
        if (command !== undefined && (typeof command !== 'string' || command.trim() === '' || command.length > 1000 || command.includes('\0'))) {
          throw new ToolInputError('command must be a non-empty string');
        }
        return (deps.verifyMigration ?? verifyMigration)(
          command === undefined ? { path } : { path, command }
        );
      }),
  };

  const server = new Server({ name: 'revenant-mcp', version: '0.1.1' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => Promise.resolve({ tools: [...TOOL_DEFINITIONS] }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const handler = Object.hasOwn(handlers, request.params.name) ? handlers[request.params.name] : undefined;
    if (!handler) return errorResult(`Unknown tool: ${request.params.name.slice(0, 64)}`);
    return handler(request.params.arguments ?? {});
  });
  return server;
}

export async function main(): Promise<void> {
  const token = process.env['GITHUB_TOKEN'];
  const server = createServer(token ? { githubToken: token } : {});
  await server.connect(new StdioServerTransport());
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch(() => {
    console.error('revenant-mcp failed to start');
    process.exit(1);
  });
}

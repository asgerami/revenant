import { stat } from 'node:fs/promises';

/** Thrown for caller mistakes; the message is safe to show. */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolInputError';
  }
}

export interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

const NPM_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/u;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,127}$/u;

export function asRecord(args: unknown): Record<string, unknown> {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    throw new ToolInputError('Arguments must be an object');
  }
  return args as Record<string, unknown>;
}

export function requireNpmName(value: unknown, field = 'name'): string {
  if (typeof value !== 'string' || value.length > 214 || !NPM_NAME.test(value)) {
    throw new ToolInputError(`${field} must be a valid npm package name`);
  }
  return value;
}

export function requireVersion(value: unknown): string {
  if (typeof value !== 'string' || !VERSION.test(value)) {
    throw new ToolInputError('version must be a concrete package version such as 1.2.3');
  }
  return value;
}

/** Path must be a non-empty string naming an existing directory. */
export async function requireDirectory(value: unknown, field = 'path'): Promise<string> {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw new ToolInputError(`${field} must be a non-empty string`);
  }
  let info;
  try {
    info = await stat(value);
  } catch {
    throw new ToolInputError(`${field} does not exist`);
  }
  if (!info.isDirectory()) throw new ToolInputError(`${field} is not a directory`);
  return value;
}

export function okResult(payload: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

export function errorResult(message: string): ToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

const SECRETISH = /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|bearer\s+\S+|token[=:]\s*\S+)/giu;

/** Converts any thrown value into a message with no stack and no credentials. */
export function safeMessage(error: unknown): string {
  if (error instanceof ToolInputError) return error.message;
  const name = (error as { name?: unknown } | null)?.name;
  const code = (error as { code?: unknown } | null)?.code;
  const raw = error instanceof Error ? (error.message.split(/[\r\n]/u, 1)[0] ?? '') : '';
  const known = typeof name === 'string' && /^Scan(Input|Loading|Manifest)Error$/u.test(name);
  if (known && raw) return `${raw.replace(SECRETISH, '[REDACTED]').slice(0, 300)}${typeof code === 'string' ? ` (${code})` : ''}`;
  return 'Tool failed. Check the input and try again.';
}

export async function guarded(run: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return okResult(await run());
  } catch (error) {
    return errorResult(safeMessage(error));
  }
}

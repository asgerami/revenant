import { normalizeScanInput, scanRepository } from '@revenant/core';
import { getPersistentCache } from '@/server/db';
import { createScanStream } from '@/server/scan-stream';
import { summaryCache, toCachedSummary } from '@/server/summary-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: { owner: string; repo: string } }
): Promise<Response> {
  let owner: string;
  let repo: string;
  try {
    const n = normalizeScanInput({ type: 'github', repo: `${params.owner}/${params.repo}` });
    if (n.type !== 'github') throw new Error('unsupported');
    ({ owner, repo } = n);
  } catch (error) {
    const code = (error as { code?: string }).code ?? 'invalid-github-repository';
    return Response.json({ code, message: 'Invalid GitHub repository' }, { status: 400 });
  }

  const token = process.env.GITHUB_TOKEN || undefined;
  const generator = scanRepository(
    { type: 'github', repo: `${owner}/${repo}` },
    { githubToken: token, signal: request.signal, persistentCache: getPersistentCache() }
  );
  const stream = createScanStream(generator, {
    secrets: token ? [token] : [],
    onSummary: (summary) => summaryCache.set(owner, repo, toCachedSummary(summary)),
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

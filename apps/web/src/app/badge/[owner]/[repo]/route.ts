import { normalizeScanInput } from '@revenant/core';
import { BADGE_COLORS, renderBadgeSvg } from '@/server/badge';
import { scanToSummary } from '@/server/run-scan';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const SCAN_BUDGET_MS = 25_000;

export async function GET(
  _request: Request,
  { params }: { params: { owner: string; repo: string } }
): Promise<Response> {
  let svg: string;
  const cacheControl = 'public, max-age=21600';
  try {
    const n = normalizeScanInput({ type: 'github', repo: `${params.owner}/${params.repo}` });
    if (n.type !== 'github') throw new Error('unsupported');
    const summary = await scanToSummary(n.owner, n.repo, SCAN_BUDGET_MS);
    if (!summary) {
      svg = renderBadgeSvg('graveyard', 'unknown', BADGE_COLORS.grey);
    } else {
      svg = renderBadgeSvg(
        'graveyard',
        `${summary.deadCount} dead`,
        summary.deadCount === 0 ? BADGE_COLORS.green : BADGE_COLORS.red
      );
    }
  } catch {
    svg = renderBadgeSvg('graveyard', 'unknown', BADGE_COLORS.grey);
  }
  return new Response(svg, {
    headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': cacheControl },
  });
}

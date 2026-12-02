export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const BADGE_COLORS = { green: '#3fb950', red: '#e5534b', grey: '#8b949e' } as const;

/** Flat two-part SVG badge. Text is XML-escaped; color must be a hex string (sanitized). */
export function renderBadgeSvg(label: string, value: string, color: string): string {
  const fill = /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : BADGE_COLORS.grey;
  const w = (t: string): number => Math.round(t.length * 6.5 + 12);
  const lw = w(label);
  const vw = w(value);
  const total = lw + vw;
  const l = escapeXml(label);
  const v = escapeXml(value);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="20" role="img" aria-label="${l}: ${v}">` +
    `<title>${l}: ${v}</title>` +
    `<rect width="${lw}" height="20" fill="#24292f"/>` +
    `<rect x="${lw}" width="${vw}" height="20" fill="${fill}"/>` +
    `<g fill="#fff" font-family="Verdana,Geneva,sans-serif" font-size="11" text-anchor="middle">` +
    `<text x="${lw / 2}" y="14">${l}</text>` +
    `<text x="${lw + vw / 2}" y="14">${v}</text>` +
    `</g></svg>`
  );
}

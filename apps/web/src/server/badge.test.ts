import { describe, expect, it } from 'vitest';
import { BADGE_COLORS, renderBadgeSvg } from './badge';

describe('renderBadgeSvg', () => {
  it('renders label, value and color', () => {
    const svg = renderBadgeSvg('graveyard', '3 dead', BADGE_COLORS.red);
    expect(svg).toContain('<svg');
    expect(svg).toContain('graveyard');
    expect(svg).toContain('3 dead');
    expect(svg).toContain(BADGE_COLORS.red);
  });
  it('escapes text and rejects bad colors', () => {
    const svg = renderBadgeSvg('<a&"\'>', '</svg><script>', 'red" onload="x');
    expect(svg).not.toContain('<script>');
    expect(svg).not.toContain('onload');
    expect(svg).toContain('&lt;a&amp;&quot;&#39;&gt;');
    expect(svg).toContain(BADGE_COLORS.grey);
  });
});

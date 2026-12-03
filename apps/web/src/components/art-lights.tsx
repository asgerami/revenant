import type { LifecycleState } from '@revenant/core';

/**
 * Light sources painted into the raster art, measured from the exported WebP files
 * (artifacts/find_lights.py). Positions are percentages of the 5:3 frame, so a soft
 * CSS glow can flicker exactly on top of the painted lantern, candle, or eyes.
 */
type LightKind = 'lantern' | 'candle' | 'eye' | 'ember';
type ArtLight = { kind: LightKind; x: number; y: number };

export const CARD_LIGHTS: Record<LifecycleState, readonly ArtLight[]> = {
  ALIVE: [{ kind: 'lantern', x: 42.0, y: 67.2 }],
  DORMANT: [],
  DYING: [{ kind: 'candle', x: 61.4, y: 77.6 }],
  DEAD: [
    { kind: 'ember', x: 48.0, y: 55.0 },
    { kind: 'ember', x: 51.9, y: 55.0 },
  ],
  ZOMBIE: [
    { kind: 'eye', x: 47.1, y: 47.0 },
    { kind: 'eye', x: 52.5, y: 47.0 },
  ],
};

export const HERO_LIGHTS: readonly ArtLight[] = [
  { kind: 'lantern', x: 6.0, y: 74.3 },
  { kind: 'candle', x: 53.9, y: 79.9 },
  { kind: 'ember', x: 64.3, y: 66.8 },
  { kind: 'ember', x: 66.6, y: 66.8 },
  { kind: 'eye', x: 86.3, y: 61.1 },
  { kind: 'eye', x: 89.5, y: 61.1 },
];

export function ArtLights({ lights }: { lights: readonly ArtLight[] }): React.ReactElement | null {
  if (lights.length === 0) return null;
  return (
    <>
      {lights.map((light, index) => (
        <span
          key={index}
          aria-hidden="true"
          className={`art-light art-light--${light.kind}`}
          style={{ left: `${light.x}%`, top: `${light.y}%` }}
        />
      ))}
    </>
  );
}

/** Stable negative animation delay so plots of the same state don't flicker in unison. */
export function lightOffset(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return `${-(Math.abs(hash) % 4000)}ms`;
}

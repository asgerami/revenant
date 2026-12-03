import type { LifecycleState } from '@revenant/core';
import { ArtLights, CARD_LIGHTS, lightOffset } from '../art-lights';
import { LifecycleArt } from '../lifecycle-art';

/** Cemetery plot illustration. Decorative: the plot always shows its state label as text. */
export function GraveVisual({
  state,
  seed = state,
  sizes = '(max-width: 640px) 100vw, (max-width: 1100px) 50vw, 33vw',
}: {
  state: LifecycleState;
  /** Desynchronises the ambient light loop between plots that share a state. */
  seed?: string;
  sizes?: string;
}): React.ReactElement {
  return (
    <div className={`grave-visual grave-visual--${state.toLowerCase()}`}>
      <div className="art-frame" style={{ '--light-offset': lightOffset(seed) } as React.CSSProperties}>
        <LifecycleArt state={state} className="grave-visual__img" sizes={sizes} />
        <ArtLights lights={CARD_LIGHTS[state]} />
      </div>
      <span className="grave-visual__fog" aria-hidden="true" />
    </div>
  );
}

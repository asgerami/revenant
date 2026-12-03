import type { LifecycleState } from '@revenant/core';
import { LifecycleArt } from '../lifecycle-art';

/** Cemetery plot illustration. Decorative: the plot always shows its state label as text. */
export function GraveVisual({
  state,
  sizes = '(max-width: 640px) 100vw, (max-width: 1100px) 50vw, 33vw',
}: {
  state: LifecycleState;
  sizes?: string;
}): React.ReactElement {
  return (
    <div className={`grave-visual grave-visual--${state.toLowerCase()}`}>
      <LifecycleArt state={state} className="grave-visual__img" sizes={sizes} />
      <span className="grave-visual__fog" aria-hidden="true" />
    </div>
  );
}

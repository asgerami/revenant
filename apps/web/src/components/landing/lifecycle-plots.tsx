import type { LifecycleState } from '@revenant/core';
import { lifecycleStyle } from '@/lib/lifecycle-style';
import { ArtLights, CARD_LIGHTS } from '../art-lights';
import { LifecycleArt } from '../lifecycle-art';
import { RevealOnScroll } from '../reveal-on-scroll';

const DISPLAY_ORDER: readonly LifecycleState[] = ['ALIVE', 'DORMANT', 'DYING', 'DEAD', 'ZOMBIE'];

export function LifecyclePlots(): React.ReactElement {
  return (
    <RevealOnScroll className="lifecycle-plots">
      {DISPLAY_ORDER.map((state) => {
        const style = lifecycleStyle(state);
        return (
          <li key={state} className={`lifecycle-plot lifecycle-plot-${style.token}`}>
            <div className="lifecycle-plot-art">
              <div className="art-frame">
                <LifecycleArt state={state} sizes="(max-width: 640px) 100vw, (max-width: 1100px) 50vw, 20vw" />
                <ArtLights lights={CARD_LIGHTS[state]} />
              </div>
            </div>
            <div>
              <p className="lifecycle-plot-label">{style.label}</p>
              <p className="lifecycle-plot-visual">{style.visualName}</p>
              <p className="lifecycle-plot-meaning">{style.meaning}</p>
              {state === 'DORMANT' && <p className="lifecycle-note">Not a problem</p>}
            </div>
          </li>
        );
      })}
    </RevealOnScroll>
  );
}

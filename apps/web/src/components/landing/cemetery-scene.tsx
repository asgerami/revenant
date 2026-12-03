import Image from 'next/image';
import hero from '@/assets/art/hero.webp';
import { ArtLights, HERO_LIGHTS } from '../art-lights';

const legend = [
  ['Alive', 'Living tree & lantern'],
  ['Dormant', 'Moss, moon & flowers'],
  ['Dying', 'Crack, thorn & candle'],
  ['Dead', 'Carved skull tombstone'],
  ['Zombie', 'Undead rising'],
] as const;

export function CemeteryScene(): React.ReactElement {
  return (
    <figure className="cemetery-figure" aria-labelledby="cemetery-caption">
      <div className="cemetery-art art-lights--hero">
        <Image
          src={hero}
          alt="A moonlit cemetery with five plots: a living tree with a lantern, a mossy stone with flowers, a cracked stone with a candle, a tombstone carved with a skull, and a green zombie climbing out of the earth."
          className="cemetery-art__img"
          sizes="(max-width: 1100px) 100vw, 46rem"
          placeholder="blur"
          priority
        />
        <ArtLights lights={HERO_LIGHTS} />
        <span className="cemetery-art__fog" aria-hidden="true" />
        <span className="cemetery-art__fog cemetery-art__fog--far" aria-hidden="true" />
      </div>
      <figcaption id="cemetery-caption" className="scene-legend">
        {legend.map(([state, visual]) => (
          <span key={state}><strong>{state}</strong><small>{visual}</small></span>
        ))}
      </figcaption>
    </figure>
  );
}

import Image, { type StaticImageData } from 'next/image';
import type { LifecycleState } from '@revenant/core';
import alive from '@/assets/art/alive.webp';
import dormant from '@/assets/art/dormant.webp';
import dying from '@/assets/art/dying.webp';
import dead from '@/assets/art/dead.webp';
import zombie from '@/assets/art/zombie.webp';

export const LIFECYCLE_ART: Record<LifecycleState, StaticImageData> = {
  ALIVE: alive,
  DORMANT: dormant,
  DYING: dying,
  DEAD: dead,
  ZOMBIE: zombie,
};

/**
 * Authored raster illustration for a lifecycle state. Decorative by default because
 * every placement shows the state's text label next to it; pass `alt` when it stands alone.
 */
export function LifecycleArt({
  state,
  className,
  sizes,
  alt = '',
  priority = false,
}: {
  state: LifecycleState;
  className?: string;
  sizes: string;
  alt?: string;
  priority?: boolean;
}): React.ReactElement {
  return (
    <Image
      src={LIFECYCLE_ART[state]}
      alt={alt}
      aria-hidden={alt === '' ? true : undefined}
      className={className}
      sizes={sizes}
      placeholder="blur"
      priority={priority}
      draggable={false}
    />
  );
}

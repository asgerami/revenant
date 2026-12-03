import type { LifecycleState } from '@revenant/core';

export interface LifecycleStyle {
  label: string;
  /** Decorative monochrome marker. The adjacent label always carries the meaning. */
  icon: string;
  /** Plain-language classification meaning, shown in badges and legends. */
  meaning: string;
  /** Visual treatment used for the cemetery plot. */
  visualName: string;
  /** Stable CSS token for authored state illustrations. */
  token: 'alive' | 'dormant' | 'dying' | 'dead' | 'zombie';
  /** Badge: text + background + ring with AA contrast on the dark background. */
  badge: string;
  /** Card left border accent. */
  accent: string;
  /** Count chip text color. */
  text: string;
  /** Higher = worse. Used for worst-first sorting. */
  severity: number;
}

export const LIFECYCLE_ORDER: readonly LifecycleState[] = ['ZOMBIE', 'DEAD', 'DYING', 'DORMANT', 'ALIVE'];

export const LIFECYCLE_STYLE: Record<LifecycleState, LifecycleStyle> = {
  ALIVE: {
    label: 'Alive',
    icon: '✦',
    meaning: 'Maintained.',
    visualName: 'Living tree and lantern',
    token: 'alive',
    badge: 'bg-teal-950 text-teal-200 ring-teal-700',
    accent: 'border-l-teal-500',
    text: 'text-teal-300',
    severity: 0,
  },
  DORMANT: {
    label: 'Dormant',
    icon: '○',
    meaning: 'Finished and stable. Old, but no death signal and no known vulnerabilities.',
    visualName: 'Mossy stone and flowers',
    token: 'dormant',
    badge: 'bg-sky-950 text-sky-200 ring-sky-700',
    accent: 'border-l-sky-500',
    text: 'text-sky-300',
    severity: 1,
  },
  DYING: {
    label: 'Dying',
    icon: '◇',
    meaning: 'Stale and carrying a known vulnerability, or a vulnerability with no fixed version.',
    visualName: 'Cracked stone, thorn and candle',
    token: 'dying',
    badge: 'bg-amber-950 text-amber-200 ring-amber-700',
    accent: 'border-l-amber-500',
    text: 'text-amber-300',
    severity: 2,
  },
  DEAD: {
    label: 'Dead',
    icon: '▰',
    meaning: 'Deprecated on npm, archived on GitHub, or its repository is gone.',
    visualName: 'Skull-carved tombstone',
    token: 'dead',
    badge: 'bg-red-950 text-red-200 ring-red-700',
    accent: 'border-l-red-500',
    text: 'text-red-300',
    severity: 3,
  },
  ZOMBIE: {
    label: 'Zombie',
    icon: '╱',
    meaning: 'Dead, but still heavily downloaded across the ecosystem.',
    visualName: 'Undead climbing from the earth',
    token: 'zombie',
    badge: 'bg-violet-950 text-violet-200 ring-violet-700',
    accent: 'border-l-violet-500',
    text: 'text-violet-300',
    severity: 4,
  },
};

export function lifecycleStyle(state: LifecycleState): LifecycleStyle {
  return LIFECYCLE_STYLE[state];
}

import type { LifecycleState } from '@revenant/core';
import { lifecycleStyle } from '@/lib/lifecycle-style';

export function StateBadge({ state }: { state: LifecycleState }): React.ReactElement {
  const style = lifecycleStyle(state);
  return (
    <span
      title={style.meaning}
      aria-label={`${style.label}: ${style.meaning}`}
      className={`state-badge state-badge--${style.token} ${style.badge}`}
    >
      <span className="state-badge__mark" aria-hidden="true" />
      {style.label}
    </span>
  );
}

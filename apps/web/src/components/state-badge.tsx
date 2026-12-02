import type { LifecycleState } from '@revenant/core';
import { lifecycleStyle } from '@/lib/lifecycle-style';

export function StateBadge({ state }: { state: LifecycleState }): React.ReactElement {
  const s = lifecycleStyle(state);
  return (
    <span
      title={s.meaning}
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ring-1 ring-inset ${s.badge}`}
    >
      <span aria-hidden="true">{s.icon}</span>
      {s.label}
    </span>
  );
}

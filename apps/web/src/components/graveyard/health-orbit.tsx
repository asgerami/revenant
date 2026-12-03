export function HealthOrbit({ score }: { score: number | null }): React.ReactElement {
  const normalized = score === null ? 0 : Math.max(0, Math.min(100, score));
  const circumference = 2 * Math.PI * 42;
  const dashOffset = circumference * (1 - normalized / 100);

  return (
    <div className="health-orbit">
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <circle className="health-orbit__track" cx="50" cy="50" r="42" />
        <circle
          className="health-orbit__value"
          cx="50"
          cy="50"
          r="42"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
        <circle className="health-orbit__moon" cx="50" cy="8" r="3" />
      </svg>
      <div className="health-orbit__copy">
        <strong>{score === null ? '—' : score}</strong>
        <span>/100</span>
      </div>
    </div>
  );
}

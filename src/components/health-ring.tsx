const RADIUS = 42;
const LENGTH = 2 * Math.PI * RADIUS;

function tone(score: number): string {
  if (score >= 80) return "var(--severity-ok)";
  if (score >= 50) return "var(--severity-medium)";
  return "var(--severity-critical)";
}

export function HealthRing({ score }: { score: number }) {
  const filled = (Math.max(0, Math.min(100, score)) / 100) * LENGTH;
  return (
    <svg viewBox="0 0 100 100" className="h-28 w-28 shrink-0" role="img" aria-label={`Site Health ${score} out of 100`}>
      <circle cx="50" cy="50" r={RADIUS} fill="none" stroke="var(--border)" strokeWidth="9" />
      <circle
        cx="50"
        cy="50"
        r={RADIUS}
        fill="none"
        stroke={tone(score)}
        strokeWidth="9"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${LENGTH}`}
        transform="rotate(-90 50 50)"
      />
      <text x="50" y="50" textAnchor="middle" dominantBaseline="central" fontSize="28" fontWeight="700" fill="currentColor">
        {score}
      </text>
    </svg>
  );
}

// Black and white only: people get shades from white down to grey; ForgeOS is hatched.
const COLORS = ["#ffffff", "#d4d4d4", "#a3a3a3", "#7a7a7a", "#e8e8e8", "#bdbdbd"];

export type Share = { label: string; pct: number };

/** One bar: each person's share, then ForgeOS's remainder. */
export function SplitBar({ shares, forgeos, forgeosLabel = "ForgeOS (you)" }: { shares: Share[]; forgeos: number; forgeosLabel?: string }) {
  const f = Math.max(0, forgeos);
  return (
    <div className="splitbar">
      <div className="bar" role="img" aria-label={shares.map((s) => `${s.label} ${s.pct}%`).concat(`${forgeosLabel} ${forgeos}%`).join(", ")}>
        {shares.map((s, i) => (
          <span key={i} style={{ width: `${Math.max(0, s.pct)}%`, background: COLORS[i % COLORS.length] }} />
        ))}
        <span className="forgeos" style={{ width: `${f}%` }} />
      </div>
      <ul className="legend">
        {shares.map((s, i) => (
          <li key={i}>
            <i style={{ background: COLORS[i % COLORS.length] }} />
            {s.label || "Person " + (i + 1)} <b>{s.pct || 0}%</b>
          </li>
        ))}
        <li className={forgeos < 15 ? "bad" : ""}>
          <i className="forgeos" />
          {forgeosLabel} <b>{forgeos}%</b>
        </li>
      </ul>
    </div>
  );
}

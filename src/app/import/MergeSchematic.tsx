const upperPath =
  "M54,150 C104,150 108,74 164,74 H268 C324,74 328,150 392,150";
const lowerPath =
  "M54,150 C104,150 108,226 164,226 H268 C324,226 328,150 392,150";

type NodeTone = "base" | "source" | "target" | "merge";

function Node({
  x,
  y,
  size,
  tone,
  delay,
}: {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly tone: NodeTone;
  readonly delay: number;
}) {
  return (
    <rect
      className="schematic-node"
      data-tone={tone}
      x={x - size / 2}
      y={y - size / 2}
      width={size}
      height={size}
      rx={2.5}
      style={{ animationDelay: `${delay}ms` }}
    />
  );
}

export function MergeSchematic() {
  return (
    <svg
      className="merge-schematic"
      viewBox="-10 -8 480 300"
      role="img"
      aria-label="Diagram. The branch main splits into checkout, which drops the column orders.status, and reporting, which adds an index on that same column. Both rejoin at one merge that reports a single conflict together with its proof."
    >
      <defs>
        <linearGradient id="schematic-upper" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--text-primary)" />
          <stop offset="34%" stopColor="var(--hue-target)" />
          <stop offset="100%" stopColor="var(--accent)" />
        </linearGradient>
        <linearGradient id="schematic-lower" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--text-primary)" />
          <stop offset="34%" stopColor="var(--hue-source)" />
          <stop offset="100%" stopColor="var(--accent)" />
        </linearGradient>
        <radialGradient id="schematic-bloom">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.15" />
          <stop offset="42%" stopColor="var(--accent)" stopOpacity="0.06" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle className="schematic-glow" cx={392} cy={150} r={78} fill="url(#schematic-bloom)" />
      <path className="schematic-axis" d="M20,150 H392" />

      <path
        className="schematic-branch"
        data-side="upper"
        d={upperPath}
        pathLength="1"
        style={{ animationDelay: "140ms" }}
      />
      <path
        className="schematic-branch"
        data-side="lower"
        d={lowerPath}
        pathLength="1"
        style={{ animationDelay: "280ms" }}
      />

      <Node x={54} y={150} size={10} tone="base" delay={40} />
      <Node x={216} y={74} size={10} tone="target" delay={580} />
      <Node x={216} y={226} size={10} tone="source" delay={720} />
      <circle className="schematic-halo" cx={392} cy={150} r={16} />
      <Node x={392} y={150} size={13} tone="merge" delay={900} />

      <g className="schematic-label" style={{ animationDelay: "620ms" }}>
        <text x={54} y={178} textAnchor="middle" data-role="name">main</text>
        <text x={54} y={196} textAnchor="middle" data-role="caption">shared</text>
        <text x={54} y={211} textAnchor="middle" data-role="caption">ancestor</text>
      </g>

      <g className="schematic-label" data-tone="target" style={{ animationDelay: "720ms" }}>
        <text x={216} y={54} textAnchor="middle" data-role="name">checkout</text>
        <text x={216} y={98} textAnchor="middle" data-role="caption">drops orders.status</text>
      </g>

      <g className="schematic-label" data-tone="source" style={{ animationDelay: "820ms" }}>
        <text x={216} y={208} textAnchor="middle" data-role="caption">indexes orders.status</text>
        <text x={216} y={252} textAnchor="middle" data-role="name">reporting</text>
      </g>

      <g className="schematic-label" style={{ animationDelay: "980ms" }}>
        <text x={392} y={178} textAnchor="middle" data-role="name">merge</text>
        <text x={392} y={196} textAnchor="middle" data-role="verdict">1 conflict,</text>
        <text x={392} y={211} textAnchor="middle" data-role="verdict">with proof</text>
      </g>
    </svg>
  );
}

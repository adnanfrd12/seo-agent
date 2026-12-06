/** Average rank over the runs as a filled line (rank axis inverted: 1 at the top). */
export function AreaTrend({ points, height = 168, width = 560 }: { points: { at: string; v: number }[]; height?: number; width?: number }) {
  const W = width, H = height, L = 30, R = 14, T = 16, B = 26;
  if (!points.length) return <div className="grid place-items-center text-sm text-muted" style={{ height }}>No finished runs in this period.</div>;
  const lo = 1, hi = Math.max(20, Math.ceil(Math.max(...points.map((p) => p.v)) / 5) * 5);
  const x = (i: number) => (points.length === 1 ? (L + W - R) / 2 : L + (i / (points.length - 1)) * (W - L - R));
  const y = (v: number) => T + ((v - lo) / (hi - lo)) * (H - T - B);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)},${H - B} L${x(0).toFixed(1)},${H - B} Z`;
  const ticks = [1, 5, 10, 15, 20].filter((t) => t <= hi);
  const lab = (at: string) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const step = Math.max(1, Math.ceil(points.length / 7));
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full overflow-visible" role="img" aria-label="Average rank over the runs">
      <defs><linearGradient id="rt-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" /><stop offset="100%" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--hairline, #eee)" /><text x={L - 8} y={y(t) + 3.5} textAnchor="end" className="fill-[var(--muted)] text-[10px]">{t}</text></g>)}
      <path d={area} fill="url(#rt-area)" />
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => <circle key={p.at} cx={x(i)} cy={y(p.v)} r={3.4} fill="var(--surface, #fff)" stroke="var(--accent)" strokeWidth={2}><title>{`${lab(p.at)}: ${p.v.toFixed(2)}`}</title></circle>)}
      {points.map((p, i) => (i % step === 0 || i === points.length - 1) && <text key={`l${p.at}`} x={x(i)} y={H - 8} textAnchor="middle" className="fill-[var(--muted)] text-[10px]">{lab(p.at)}</text>)}
      <g transform={`translate(${x(points.length - 1)},${y(last.v) - 16})`}><rect x={-17} y={-10} width={34} height={18} rx={5} fill="var(--accent)" /><text y={3} textAnchor="middle" className="fill-white text-[10.5px] font-semibold">{last.v.toFixed(1)}</text></g>
    </svg>
  );
}


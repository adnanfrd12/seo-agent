"use client";

/** A line of rankings over time with rank 1 at the top. A break in the line is a day the keyword was not found. */
export function RankChart({ points, height = 180 }: { points: [string, number | null][]; height?: number }) {
  const w = 520, padL = 34, padR = 10, padT = 10, padB = 22;
  const vals = points.map((p) => p[1]).filter((v): v is number => v != null);
  if (!points.length || !vals.length) return <div className="mute" style={{ height, display: "grid", placeItems: "center" }}>No ranking history yet.</div>;
  const max = Math.max(10, Math.ceil(Math.max(...vals) / 5) * 5), min = 1;
  const x = (i: number) => padL + (points.length === 1 ? (w - padL - padR) / 2 : (i * (w - padL - padR)) / (points.length - 1));
  const y = (v: number) => padT + ((v - min) / (max - min)) * (height - padT - padB);
  const segs: string[] = []; let cur = "";
  points.forEach((p, i) => { if (p[1] == null) { if (cur) segs.push(cur); cur = ""; } else cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`; });
  if (cur) segs.push(cur);
  const ticks = [1, Math.round(max / 2), max];
  return (
    <svg viewBox={`0 0 ${w} ${height}`} width="100%" role="img" aria-label="Ranking over time, rank 1 at the top" style={{ display: "block" }}>
      {ticks.map((t) => <g key={t}><line x1={padL} x2={w - padR} y1={y(t)} y2={y(t)} stroke="var(--a-line)" /><text x={padL - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="var(--a-mute)">{t}</text></g>)}
      {segs.map((d, i) => <path key={i} d={d} fill="none" stroke="var(--a-c1, #4f46e5)" strokeWidth="2" />)}
      {points.map((p, i) => p[1] != null && <circle key={i} cx={x(i)} cy={y(p[1])} r="3" fill="var(--a-c1, #4f46e5)"><title>{`${p[0]}: ${p[1]}`}</title></circle>)}
      <text x={padL} y={height - 5} fontSize="10" fill="var(--a-mute)">{points[0][0]}</text>
      <text x={w - padR} y={height - 5} fontSize="10" textAnchor="end" fill="var(--a-mute)">{points[points.length - 1][0]}</text>
    </svg>
  );
}

/** The small trend line in the keyword list: green when the keyword climbed, red when it fell, grey when flat. */
export function Trend({ points }: { points: [string, number | null][] }) {
  const w = 70, h = 22;
  const vals = points.map((p) => p[1]);
  const nn = vals.filter((v): v is number => v != null);
  if (nn.length < 2) return <span className="mute">-</span>;
  const lo = Math.min(...nn), hi = Math.max(...nn), span = Math.max(1, hi - lo);
  const x = (i: number) => (i * (w - 2)) / (points.length - 1) + 1, y = (v: number) => 2 + ((v - lo) / span) * (h - 4);
  const first = nn[0], last = nn[nn.length - 1];
  const color = last < first - 0.4 ? "#0a8f4e" : last > first + 0.4 ? "#c62828" : "#8a8f98";
  const segs: string[] = []; let cur = "";
  vals.forEach((v, i) => { if (v == null) { if (cur) segs.push(cur); cur = ""; } else cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
  if (cur) segs.push(cur);
  return <svg width={w} height={h} role="img" aria-label={last < first ? "Climbing" : last > first ? "Falling" : "Flat"}>{segs.map((d, i) => <path key={i} d={d} fill="none" stroke={color} strokeWidth="1.6" />)}</svg>;
}

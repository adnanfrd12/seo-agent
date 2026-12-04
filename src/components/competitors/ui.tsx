import Link from "next/link";
import { Spark } from "@/components/ga4x/charts";
import { fmt } from "@/components/ga4x/fmt";
import { Info } from "@/components/ga4x/info";
import { cn } from "@/lib/utils";
import type { Site } from "@/lib/competitors/model";

/* Pieces of the Competitors screens that the GA4 kit doesn't have: site cards, comparison matrices, link graph. */

export const dr = (rank: number | null) => (rank == null ? "–" : String(Math.round(rank / 10)));
export const K = (v: number | null | undefined) => fmt("k", v ?? null);
export const N = (v: number | null | undefined) => fmt("int", v ?? null);
export const P = (v: number | null | undefined) => fmt("pct", v ?? null);

export function Dot({ color }: { color: string }) {
  return <b className="mr-1.5 inline-block size-2.5 shrink-0 rounded-full align-middle" style={{ background: color }} />;
}

export function SiteName({ s }: { s: Site }) {
  return <span className="inline-flex items-center"><Dot color={s.color} />{s.name}{s.own && <span className="ml-1.5 rounded-full bg-accent-soft px-1.5 text-[10px] font-semibold text-accent">You</span>}</span>;
}

/** One card per site (Semrush / Ahrefs style): Domain Rank big, the key numbers, a 12-month sparkline. */
export function SiteCard({ s, mode = "seo" }: { s: Site; mode?: "seo" | "links" }) {
  const rows: [string, string][] = mode === "links"
    ? [["Backlinks", N(s.bl)], ["Ref. domains", N(s.rd)], ["Dofollow", P(s.dof)], ["Spam score", s.spam == null ? "–" : `${s.spam}/100`], ["New RDs, last month", s.newRd30 == null ? "–" : `+${N(s.newRd30)}`], ["Lost RDs, last month", s.lostRd30 == null ? "–" : `−${N(s.lostRd30)}`], ["Broken backlinks", N(s.broken)]]
    : [["Traffic / mo (est.)", K(s.etv)], ["Keywords", N(s.kw)], ["Traffic value (est.)", s.value == null ? "–" : `$${K(s.value)}`], ["Ref. domains", N(s.rd)], ["Backlinks", K(s.bl)], ["Google", s.rating == null ? "–" : `★ ${s.rating.toFixed(1)} (${N(s.reviews)})`], ["Share of voice", P(s.sov)]];
  const spark = (mode === "links" ? s.hRd : s.hEtv).filter((v): v is number => v != null);
  return (
    <div className={cn("flex min-w-0 flex-col rounded-[10px] border bg-surface p-3.5", s.own ? "border-2" : "border-border")} style={s.own ? { borderColor: s.color } : undefined}>
      <div className="flex items-center text-[13.5px] font-semibold leading-tight"><SiteName s={s} /></div>
      <div className="mb-2 mt-0.5 break-all font-mono text-[11px] text-muted">{s.domain}</div>
      <div className="flex items-baseline gap-1.5"><span className="text-[26px] font-semibold leading-none tabular-nums">{dr(s.rank)}</span>
        <span className="text-[11px] text-muted">Domain Rank (0-100)<span className="block font-mono text-[10px] text-faint">rank {s.rank ?? "–"}/1000</span></span>
        <Info title="Domain Rank" text="DataForSEO's rank of the whole domain from its backlink graph (0-1000), shown ÷10 so it reads 0-100 like Domain Authority. Moz DA/PA aren't available in the API. Source: backlinks/summary (rank)." />
      </div>
      <dl className="mt-2.5 grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 text-[12.5px]">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="truncate text-muted">{k}</dt><dd className="text-right font-semibold tabular-nums">{v}</dd></div>)}
      </dl>
      {spark.length > 1 && <Spark values={spark} color={s.color} />}
      <p className="mt-auto pt-1 text-[11px] text-muted">{mode === "links" ? "Referring domains, 12 months" : "Organic traffic, 12 months (est.)"}</p>
    </div>
  );
}

export function SiteCards({ sites, mode }: { sites: Site[]; mode?: "seo" | "links" }) {
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">{sites.map((s) => <SiteCard key={s.domain} s={s} mode={mode} />)}</div>;
}

/** A comparison matrix: one column per site (yours tinted), the best value in each row highlighted. */
export type MxRow = { label: string; vals: (number | string | null | React.ReactElement)[]; f?: (v: number) => string; low?: boolean; cmp?: boolean; extra?: React.ReactNode };
export function Matrix({ sites, rows, extraHead }: { sites: Site[]; rows: MxRow[]; extraHead?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead><tr className="border-b border-hairline text-[11px] font-semibold text-muted">
          <th className="px-2 py-2 text-left" />
          {sites.map((s) => <th key={s.domain} className={cn("whitespace-nowrap px-2 py-2 text-center", s.own && "bg-[color-mix(in_srgb,var(--cat-1)_7%,transparent)]")}><Dot color={s.color} />{s.short}</th>)}
          {extraHead && <th className="px-2 py-2 text-center">{extraHead}</th>}
        </tr></thead>
        <tbody className="divide-y divide-hairline">
          {rows.map((r) => {
            const nums = r.vals.map((v) => (typeof v === "number" ? v : null)), ok = nums.filter((v): v is number => v != null);
            const best = r.cmp !== false && ok.length > 1 ? (r.low ? Math.min(...ok) : Math.max(...ok)) : null;
            return (
              <tr key={r.label}>
                <td className="px-2 py-1.5 text-left">{r.label}</td>
                {r.vals.map((v, i) => {
                  const isBest = best != null && v === best;
                  return <td key={i} className={cn("px-2 py-1.5 text-center tabular-nums", sites[i]?.own && "bg-[color-mix(in_srgb,var(--cat-1)_7%,transparent)]", isBest && "bg-[color-mix(in_srgb,var(--positive)_16%,transparent)] font-bold")}>
                    {v == null ? <span className="text-faint">–</span> : typeof v === "number" ? (r.f ? r.f(v) : N(v)) : v}</td>;
                })}
                {extraHead && <td className="px-2 py-1.5 text-center text-xs">{r.extra}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
export const yn = (b: boolean) => (b ? <span className="font-bold text-positive" aria-label="yes">✓</span> : <span className="font-bold text-negative" aria-label="no">✗</span>);

export function AiBadge({ label = "Auto", title = "Suggested automatically by rules from the data, not written by a person" }: { label?: string; title?: string }) {
  return <span title={title} className="mr-1 inline-block rounded bg-[color-mix(in_srgb,var(--cat-4)_18%,transparent)] px-1 text-[10px] font-semibold uppercase tracking-wide">{label}</span>;
}

/** "Not available yet": what the screen will show, why it's empty and when the data arrives. */
export function NotYet({ what, why }: { what: string; why: string }) {
  return (
    <div className="rounded-lg border border-dashed border-border-strong bg-surface-sunken p-4 text-[13px]">
      <p className="font-medium">{what}</p>
      <p className="mt-1 text-secondary">{why}</p>
    </div>
  );
}

export function Nope({ items, note }: { items: string[]; note?: string }) {
  return (
    <div className="rounded-lg border border-dashed border-border p-3.5 text-[13px]">
      <ul className="ml-4 list-disc space-y-1">{items.map((x) => <li key={x}>{x}</li>)}</ul>
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
    </div>
  );
}

/** Ranked list of short items with a heading line (AI placement plan, missing sections). */
export function MissList({ items }: { items: { title: string; meta?: string; lines: React.ReactNode[] }[] }) {
  if (!items.length) return <p className="py-4 text-sm text-muted">Nothing to show.</p>;
  return (
    <ul className="grid gap-2.5">
      {items.map((it) => (
        <li key={it.title} className="rounded-lg border border-border bg-background px-3 py-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><b className="break-all font-mono text-[13px]">{it.title}</b>{it.meta && <span className="text-xs text-muted">{it.meta}</span>}</div>
          {it.lines.map((l, i) => <p key={i} className="mt-1 text-[13px]">{l}</p>)}
        </li>
      ))}
    </ul>
  );
}

/** Who links to whom: the sites in the middle, linking websites around them (Ahrefs-style link graph). */
export function LinkGraph({ sites, nodes }: { sites: Site[]; nodes: { dom: string; dr: number; spam: number | null; links: boolean[] }[] }) {
  if (!nodes.length) return <p className="py-6 text-center text-sm text-muted">No shared linking websites stored yet.</p>;
  const W = 680, H = 480, cx = W / 2, cy = H / 2;
  const hubs = sites.map((s, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / sites.length; return { s, x: Math.round((cx + 78 * Math.cos(a)) * 10) / 10, y: Math.round((cy + 78 * Math.sin(a)) * 10) / 10 }; });
  const list = [...nodes].sort((a, b) => b.links.filter(Boolean).length - a.links.filter(Boolean).length);
  const half = Math.ceil(list.length / 2);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full [&_text]:fill-[var(--muted)] [&_text]:text-[10.5px]" role="img" aria-label="Link graph of shared referring domains">
        {list.map((r, i) => {
          const left = i % 2 === 0, k = Math.floor(i / 2), rows = left ? half : list.length - half;
          const x = left ? 178 : 502, y = Math.round((22 + (k * (H - 44)) / Math.max(1, rows - 1)) * 10) / 10;
          const gap = !r.links[0] && r.links.slice(1).some(Boolean), spam = (r.spam ?? 0) > 50, rr = Math.round((3 + (r.dr / 100) * 6) * 10) / 10;
          const who = sites.filter((_, h) => r.links[h]).map((s) => s.short).join(", ");
          return (
            <g key={r.dom}>
              {r.links.map((v, h) => v && <line key={h} x1={x} y1={y} x2={hubs[h].x} y2={hubs[h].y} stroke={sites[h].color} strokeWidth={1.1} opacity={spam ? 0.3 : 0.42} strokeDasharray={spam ? "3 3" : undefined} />)}
              <circle cx={x} cy={y} r={rr} fill={spam ? "var(--negative)" : "var(--surface)"} stroke={gap ? "var(--cat-2)" : "var(--muted)"} strokeWidth={gap ? 2.5 : 1.2}>
                <title>{`${r.dom} · Domain Rank: ${r.dr} · Spam score: ${r.spam ?? "–"} · Links to: ${who}${gap ? " · Link gap: yes" : ""}`}</title>
              </circle>
              <text x={left ? x - rr - 5 : x + rr + 5} y={y + 3.5} textAnchor={left ? "end" : "start"} style={gap ? { fill: "var(--foreground)", fontWeight: 600 } : undefined}>{r.dom.length > 26 ? `${r.dom.slice(0, 25)}…` : r.dom}</text>
            </g>
          );
        })}
        {hubs.map((h) => (
          <g key={h.s.domain}>
            <circle cx={h.x} cy={h.y} r={16} fill={h.s.color} stroke="var(--surface)" strokeWidth={2}><title>{`${h.s.name} · Referring domains: ${N(h.s.rd)} · Domain Rank: ${dr(h.s.rank)}`}</title></circle>
            <text x={h.x} y={h.y + (h.y < cy ? -21 : 30)} textAnchor="middle" style={{ fill: "var(--foreground)", fontWeight: 700 }}>{h.s.short}</text>
          </g>
        ))}
      </svg>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {sites.map((s) => <span key={s.domain} className="inline-flex items-center"><Dot color={s.color} />{s.short}</span>)}
        <span className="inline-flex items-center"><b className="mr-1.5 inline-block size-2.5 rounded-full border-2 border-[var(--cat-2)] bg-surface" />Link gap (bold name)</span>
        <span className="inline-flex items-center"><b className="mr-1.5 inline-block size-2.5 rounded-full bg-negative" />Spam score over 50</span>
      </div>
    </div>
  );
}

export function GoLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="inline-flex items-center rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-white hover:opacity-90">{children}</Link>;
}

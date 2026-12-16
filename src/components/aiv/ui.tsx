import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { Info } from "./info";
import "./aiv.css";

/**
 * Shared building blocks of the AI Visibility module (brief section 7). Every screen is assembled from these
 * and from DataTable, StatCards, JumpRow, OpsBar and the chart wrappers; no screen sets its own colours or sizes.
 */
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** The module's root: scopes the design layer. */
export function Aiv({ children }: { children: ReactNode }) {
  return <div className="aiv">{children}</div>;
}

/** Page header: title, a muted meta line under it, filters on the right. */
export function PageHead({ title, meta, filters, back }: { title: string; meta?: ReactNode; filters?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="aiv-rh">
      <div>{back && <div className="aiv-meta" style={{ marginBottom: 2 }}><a href={back.href}>{back.label}</a> /</div>}<h1>{title}</h1>{meta && <div className="aiv-meta">{meta}</div>}</div>
      {filters && <div className="aiv-flt">{filters}</div>}
    </div>
  );
}

/** A level 1 section: divider, accent bar, 20px title, one-line description; registered for the scroll-spy. */
export function Section({ id, title, desc, actions, children }: { id: string; title: string; desc?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} data-spy className="aiv-sec" aria-labelledby={`${id}-h`}>
      <div className="aiv-sh">
        <h2 id={`${id}-h`}>{title}{actions && <span className="sp">{actions}</span>}</h2>
        {desc && <span className="aiv-sd">{desc}</span>}
      </div>
      {children}
    </section>
  );
}

/** Card with a title (16px), optional info icon and actions, and a faint helper line. `flush` holds a table edge to edge. */
export function Card({ title, info, helper, actions, flush, className, children }: {
  title: ReactNode; info?: string; helper?: ReactNode; actions?: ReactNode; flush?: boolean; className?: string; children: ReactNode;
}) {
  return (
    <div className={cx("aiv-card", flush && "flush", className)}>
      <div className="aiv-ct">{title}{info && <Info term={info} />}{actions && <span className="sp">{actions}</span>}</div>
      {helper && <div className="aiv-cs">{helper}</div>}
      {children}
    </div>
  );
}

/** A row of small stat boxes (headline numbers inside a section): coloured top edge, dot, label, value, source. */
export function StatRow({ items }: { items: { label: string; info?: string; value: ReactNode; color: string; delta?: ReactNode; helper?: string; source?: string }[] }) {
  return (
    <div className="aiv-ms">
      {items.map((s) => (
        <div key={s.label} style={{ ["--kc" as string]: s.color }}>
          <div className="l"><i className="ed" style={{ background: s.color }} />{s.label}{s.info && <Info term={s.info} />}</div>
          <b>{s.value}{s.delta && <span className="aiv-kd" style={{ marginLeft: 6 }}>{s.delta}</span>}</b>
          {s.helper && <span className="aiv-ks" style={{ display: "block", marginTop: 6 }}>{s.helper}</span>}
          {s.source && <span className="aiv-src">Source: {s.source}</span>}
        </div>
      ))}
    </div>
  );
}

export function Tag({ tone, children }: { tone?: "ok" | "bad" | "warn" | "you"; children: ReactNode }) {
  return <span className={cx("aiv-tg", tone)}>{children}</span>;
}

/** Where a tracked prompt came from: violet for a competitor, blue for research or a data source, grey when typed. */
export function OriginTag({ kind, children, title }: { kind: "competitor" | "research" | "direct"; children: ReactNode; title?: string }) {
  return <span className={cx("aiv-otg", kind === "competitor" && "c", kind === "research" && "r")} title={title}>{children}</span>;
}

export function SourceLabel({ children }: { children: ReactNode }) {
  return <span className="aiv-src">Source: {children}</span>;
}

/** A known blind spot that makes a number too low: shown first in its section. */
export function GreenNote({ headline, children }: { headline: string; children: ReactNode }) {
  return (
    <div className="aiv-gn" role="note">
      <span className="aiv-gni" aria-hidden><Check className="size-5" /></span>
      <div><b>{headline}</b>{children}</div>
    </div>
  );
}

/** A link to another site: always a new tab. */
export function ExtLink({ href, children }: { href: string; children?: ReactNode }) {
  const safe = /^https?:\/\//i.test(href) ? href : `https://${href}`;
  return <a className="aiv-xl" href={safe} target="_blank" rel="noopener noreferrer">{children ?? href.replace(/^https?:\/\/(www\.)?/, "")}</a>;
}

/** The four states every data component has. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="aiv-state"><b>{title}</b>{children && <span>{children}</span>}{action}</div>;
}
export function ErrorState({ title = "This could not be loaded.", children }: { title?: string; children?: ReactNode }) {
  return <div className="aiv-state" role="alert"><b className="dn">{title}</b>{children && <span>{children}</span>}</div>;
}
export function NotConnected({ what, children }: { what: string; children?: ReactNode }) {
  return (
    <div className="aiv-state">
      <b>{what} is not connected</b>
      <span>{children ?? "Nothing is shown until it is connected, so no number here is invented."}</span>
      <a className="aiv-btn sm" href="/integrations">Open Integrations</a>
    </div>
  );
}
export function Skeleton({ h = 120 }: { h?: number }) {
  return <div className="aiv-skel" style={{ height: h }} aria-hidden />;
}

/** Change against the previous period: green up, red down; `invert` for positions (lower is better). */
export function Delta({ value, invert, unit = "", digits = 1 }: { value: number | null | undefined; invert?: boolean; unit?: string; digits?: number }) {
  if (value == null || !Number.isFinite(value) || value === 0) return null;
  const good = invert ? value < 0 : value > 0;
  const shown = Math.abs(value).toFixed(digits).replace(/\.0+$/, "");
  return <span className={cx("aiv-kd", good ? "up" : "dn")}>{value > 0 ? "↑" : "↓"} {shown}{unit}{invert ? (good ? " better" : " worse") : ""}</span>;
}

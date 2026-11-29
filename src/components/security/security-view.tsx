"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle, Bug, CheckCircle2, ChevronDown, CircleSlash, Code2, Download, ExternalLink, FileWarning, Globe, Lock, Mail, ServerCog, ShieldAlert, Sparkles, XCircle,
} from "lucide-react";
import { ExplainIssue } from "@/components/dashboard/explain-issue";
import { Markdown } from "@/components/nova/markdown";
import type { SecAi, SecAudit } from "@/lib/technical/security";
import type { SecCheck, SecGroup, SecStatus, Severity } from "@/lib/technical/security-scan";
import { cn } from "@/lib/utils";
import { SecurityAiButton, SecurityRun } from "./security-controls";

type Filter = "all" | "fail" | "pass" | "warn" | "unknown";
const day = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "numeric", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

/** score band in the reference wording */
const band = (n: number | null) => (n == null ? "Not scored" : n >= 90 ? "Strong" : n >= 70 ? "Good" : n >= 50 ? "Needs work" : n >= 30 ? "Poor" : "Critical");
const ringColor = (n: number | null) => (n == null ? "var(--muted)" : n >= 90 ? "var(--positive)" : n >= 50 ? "var(--warn)" : "var(--negative)");

const STATUS: Record<SecStatus, { label: string; pill: string; icon: typeof CheckCircle2 }> = {
  fail: { label: "Fail", pill: "bg-negative/10 text-negative", icon: XCircle },
  warn: { label: "Warning", pill: "bg-warn/10 text-warn", icon: AlertTriangle },
  pass: { label: "Pass", pill: "bg-positive/10 text-positive", icon: CheckCircle2 },
  unknown: { label: "Skipped", pill: "bg-surface-muted text-muted", icon: CircleSlash },
};
const SEV: Record<Severity, string> = { high: "bg-negative/10 text-negative", medium: "bg-warn/10 text-warn", low: "bg-surface-muted text-secondary", info: "bg-surface-muted text-muted" };

/** the response header each header check is about (shown as a code chip, like the reference) */
const HEADER_NAME: Record<string, string> = {
  hsts: "strict-transport-security", csp: "content-security-policy", frame_options: "x-frame-options", content_type_options: "x-content-type-options",
  referrer_policy: "referrer-policy", permissions_policy: "permissions-policy", server_disclosure: "server / x-powered-by", cookies: "set-cookie", cors: "access-control-allow-origin",
};

/** sections in page order: [title, subtitle, icon, groups] (HSTS reads best with the other headers) */
const SECTIONS: { key: string; title: string; sub: string; icon: typeof Lock; match: (c: SecCheck) => boolean; headers?: boolean }[] = [
  { key: "headers", title: "Security Headers", sub: "Response headers that protect visitors · click a header for details and the fix", icon: ServerCog, match: (c) => c.group === "Headers" || c.id === "hsts", headers: true },
  { key: "https", title: "SSL & HTTPS", sub: "Certificate, HTTPS redirect and mixed content", icon: Lock, match: (c) => c.group === "HTTPS" && c.id !== "hsts" },
  { key: "wp", title: "WordPress Hardening", sub: "WordPress version, login and API exposure", icon: ShieldAlert, match: (c) => c.group === "WordPress" },
  { key: "exposure", title: "Exposed Files", sub: "Backups, config files and folders anyone can download", icon: FileWarning, match: (c) => c.group === "Exposure" },
  { key: "code", title: "Code & Libraries", sub: "Outdated JavaScript libraries with known bugs", icon: Code2, match: (c) => c.group === "Code" },
  { key: "email", title: "Email Security", sub: "SPF and DMARC records that stop email spoofing", icon: Mail, match: (c) => c.group === "Email" },
  { key: "spam", title: "Spam & Hacks", sub: "Casino, adult and pharma injections, cloaking, spam pages and injected scripts", icon: Bug, match: (c) => c.group === ("Spam & hacks" as SecGroup) },
];

function Fix({ c, wp }: { c: SecCheck; wp: boolean }) {
  const f = c.fix;
  if (!f.steps.length) return null;
  return (
    <div className="mt-3 rounded-lg border border-hairline bg-surface-sunken p-3 text-sm">
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">How to fix</p>
      <ol className="list-decimal space-y-1 pl-5 text-secondary">{f.steps.map((s) => <li key={s} className="break-words">{s}</li>)}</ol>
      {wp && f.wordpress?.length ? (
        <>
          <p className="mb-1 mt-2.5 text-xs font-semibold uppercase tracking-wide text-muted">On WordPress</p>
          <ul className="list-disc space-y-1 pl-5 text-secondary">{f.wordpress.map((s) => <li key={s} className="break-words">{s}</li>)}</ul>
        </>
      ) : null}
      {f.code?.length ? (
        <div className="mt-2.5 space-y-2">
          {f.code.map((x) => (
            <div key={x.label}>
              <p className="mb-0.5 text-xs text-muted">{x.label}</p>
              <pre className="overflow-x-auto whitespace-pre rounded-md border border-hairline bg-surface p-2 font-mono text-[12px] leading-snug">{x.text}</pre>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function CheckRow({ c, wp, header }: { c: SecCheck; wp: boolean; header?: boolean }) {
  const [open, setOpen] = useState(false);
  const s = STATUS[c.status];
  const problem = c.status === "fail" || c.status === "warn";
  return (
    <li className={cn("px-4 py-3 sm:px-5", c.status === "fail" && !header && "bg-negative/[0.03]")}>
      <div className="flex items-start gap-3">
        {header
          ? <s.icon className={cn("mt-0.5 size-5 shrink-0", c.status === "pass" ? "text-positive" : c.status === "fail" ? "text-negative" : c.status === "warn" ? "text-warn" : "text-muted")} aria-label={s.label} />
          : <span className={cn("mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium", s.pill)}><s.icon className="size-3" aria-hidden />{s.label}</span>}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {problem
              ? <ExplainIssue title={`Security: ${c.title}`} detail={`${c.evidence}\n${c.why}`} className="w-auto text-sm font-semibold hover:text-accent">{c.title}</ExplainIssue>
              : <span className="text-sm font-semibold">{c.title}</span>}
            {header && HEADER_NAME[c.id] && <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-secondary">{HEADER_NAME[c.id]}</code>}
            {!header && <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide", SEV[c.severity])}>{c.severity}</span>}
          </div>
          <p className="mt-0.5 break-words text-[13px] text-secondary">{header ? c.why : c.evidence}</p>
        </div>
        {header && (
          <span className={cn("hidden shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium sm:inline", c.status === "pass" ? "bg-positive/10 text-positive" : c.status === "fail" ? "bg-negative/10 text-negative" : c.status === "warn" ? "bg-warn/10 text-warn" : "bg-surface-muted text-muted")}>
            {c.status === "pass" ? "Present" : c.status === "fail" ? "Missing" : c.status === "warn" ? "Weak" : "Not checked"}
          </span>
        )}
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={open ? "Hide details" : "Show details"}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground">
          <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      </div>
      {open && (
        <div className="ml-0 sm:ml-8">
          {header && <p className="mt-2 break-words text-[13px]"><span className="text-muted">Found: </span>{c.evidence}</p>}
          {!header && <p className="mt-2 text-xs text-muted">{c.why}</p>}
          <Fix c={c} wp={wp} />
          {problem && <ExplainIssue title={`Security: ${c.title}`} detail={`${c.evidence}\n${c.why}`} className="mt-2 inline-flex w-auto items-center gap-1 text-xs font-medium text-accent hover:underline"><Sparkles className="size-3.5" aria-hidden /> Explain with AI</ExplainIssue>}
        </div>
      )}
    </li>
  );
}

function Tile({ label, n, tone, icon: Icon }: { label: string; n: number; tone: "positive" | "negative" | "warn" | "muted"; icon: typeof CheckCircle2 }) {
  const c = { positive: "text-positive border-t-positive", negative: "text-negative border-t-negative", warn: "text-warn border-t-warn", muted: "text-muted border-t-border-strong" }[tone];
  return (
    <div className={cn("rounded-lg border border-border border-t-2 bg-surface px-3 py-2.5", c.split(" ")[1])}>
      <div className="flex items-center justify-between text-xs text-muted">{label}<Icon className={cn("size-4", c.split(" ")[0])} aria-hidden /></div>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{n}</p>
    </div>
  );
}

/** Security Audit tab: results after a run (summary, Claude's audit, checks by area, raw headers). */
export function SecurityResults({ audit, ai, canEdit }: { audit: SecAudit; ai: SecAi | null; canEdit: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const count = (s: SecStatus) => audit.checks.filter((c) => c.status === s).length;
  const scored = audit.checks.filter((c) => c.status !== "unknown");
  const shown = useMemo(() => audit.checks.filter((c) => filter === "all" || c.status === filter), [audit.checks, filter]);
  const r = 52, circ = 2 * Math.PI * r, pct = Math.max(0, Math.min(100, audit.score ?? 0)) / 100;

  const csv = () => {
    const rows = [["area", "check", "status", "severity", "evidence", "why"], ...audit.checks.map((c) => [c.group, c.title, STATUS[c.status].label, c.severity, c.evidence, c.why])];
    const blob = new Blob([rows.map((x) => x.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `security-audit-${audit.domain}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-5">
      {/* summary */}
      <section aria-label="Summary" className="grid gap-5 rounded-2xl border border-border bg-surface p-5 md:grid-cols-[14rem_minmax(0,1fr)]">
        <div className="flex flex-col items-center justify-center text-center">
          <div className="relative size-36">
            <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
              <circle cx="60" cy="60" r={r} fill="none" stroke="var(--surface-muted)" strokeWidth="10" />
              <circle cx="60" cy="60" r={r} fill="none" stroke={ringColor(audit.score)} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${circ * pct} ${circ}`} />
            </svg>
            <div className="absolute inset-0 grid place-content-center">
              <span className="text-4xl font-bold tabular-nums" style={{ color: ringColor(audit.score) }}>{audit.score ?? "–"}</span>
              <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider" style={{ color: ringColor(audit.score) }}>{band(audit.score)}</span>
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">{audit.passed} of {scored.length} scored checks passed</p>
        </div>
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Passing" n={count("pass")} tone="positive" icon={CheckCircle2} />
            <Tile label="Failing" n={count("fail")} tone="negative" icon={XCircle} />
            <Tile label="Warnings" n={count("warn")} tone="warn" icon={AlertTriangle} />
            <Tile label="Skipped" n={count("unknown")} tone="muted" icon={CircleSlash} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3 text-xs text-muted">
            <span className="flex min-w-0 items-center gap-1.5"><Globe className="size-3.5 shrink-0" aria-hidden /> Scanned URL
              <a href={audit.finalUrl ?? `https://${audit.domain}`} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 truncate font-medium text-accent hover:underline">{audit.finalUrl ?? audit.domain}<ExternalLink className="size-3 shrink-0" aria-hidden /></a>
            </span>
            <span>{day(audit.checkedAt)}{audit.wordpress ? ` · WordPress${audit.wpVersion ? ` ${audit.wpVersion}` : ""}` : ""}{audit.server ? ` · ${audit.server}` : ""}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {([["all", "All", audit.checks.length], ["fail", "Failing", count("fail")], ["pass", "Passing", count("pass")], ["warn", "Warnings", count("warn")], ["unknown", "Skipped", count("unknown")]] as const).map(([k, l, n]) => (
              <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k}
                className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition", filter === k ? "bg-accent text-accent-foreground" : "text-secondary hover:bg-surface-muted")}>
                {l} <span className={cn("rounded px-1 tabular-nums", filter === k ? "bg-black/15" : "bg-surface-muted")}>{n}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SecurityRun canEdit={canEdit} label="Re-scan" compact />
            <button type="button" onClick={csv} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm font-medium hover:bg-surface-muted"><Download className="size-4" aria-hidden /> Export CSV</button>
          </div>
        </div>
      </section>

      {/* Claude's audit */}
      <section aria-label="Claude security audit" className="rounded-2xl border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg bg-accent-soft text-accent"><Sparkles className="size-4" aria-hidden /></span>
            <div>
              <h2 className="text-sm font-semibold">Claude security audit</h2>
              <p className="text-xs text-muted">{ai ? `Written ${day(ai.at)}${ai.auditAt !== audit.checkedAt ? " · for an earlier scan" : ""} · overall risk, findings with evidence and the fix order` : "Claude reviews every check and the raw evidence and writes the overall risk, findings and fix order."}</p>
            </div>
          </div>
          <SecurityAiButton canEdit={canEdit} has={Boolean(ai)} />
        </div>
        {ai && <details className="border-t border-hairline px-5 py-4"><summary className="cursor-pointer text-xs font-medium text-accent">Read Claude&apos;s audit</summary><div className="mt-3 min-w-0"><Markdown text={ai.text} /></div></details>}
      </section>

      {/* checks by area */}
      {SECTIONS.map((s) => {
        const all = audit.checks.filter(s.match);
        const list = shown.filter(s.match);
        if (!all.length || !list.length) return null;
        const failing = all.filter((c) => c.status === "fail").length;
        return (
          <section key={s.key} aria-label={s.title} className="overflow-hidden rounded-2xl border border-border bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="grid size-9 place-items-center rounded-lg bg-accent-soft text-accent"><s.icon className="size-4" aria-hidden /></span>
                <div>
                  <h2 className="text-sm font-semibold">{s.title}</h2>
                  <p className="text-xs text-muted">{all.length} check{all.length === 1 ? "" : "s"} · {s.sub}</p>
                </div>
              </div>
              <span className={cn("rounded-md px-2 py-0.5 text-[11px] font-medium", failing ? "bg-negative/10 text-negative" : "bg-positive/10 text-positive")}>{failing ? `${failing} failing` : "All clear"}</span>
            </div>
            <ul className="divide-y divide-hairline">{list.map((c) => <CheckRow key={c.id} c={c} wp={audit.wordpress} header={s.headers} />)}</ul>
          </section>
        );
      })}
      {!shown.length && <p className="rounded-2xl border border-border bg-surface p-5 text-sm text-muted">No checks with this status.</p>}

      {/* raw headers */}
      {audit.raw && (
        <details className="group rounded-2xl border border-border bg-surface">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4">
            <span className="flex items-center gap-3">
              <span className="grid size-9 place-items-center rounded-lg bg-accent-soft text-accent"><ServerCog className="size-4" aria-hidden /></span>
              <span><span className="block text-sm font-semibold">Raw Security Headers</span><span className="block text-xs text-muted">Exactly what the server returned for the scanned URL</span></span>
            </span>
            <ChevronDown className="size-4 text-muted transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <dl className="grid gap-x-4 gap-y-1 border-t border-hairline px-5 py-4 font-mono text-[12px] sm:grid-cols-[minmax(10rem,auto)_1fr]">
            {Object.entries(audit.raw.headers).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="break-all">{v}</dd></div>)}
          </dl>
        </details>
      )}
    </div>
  );
}

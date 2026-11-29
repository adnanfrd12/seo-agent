import { EyeOff, Frame, Globe, Lock, ShieldCheck, ShieldHalf } from "lucide-react";
import type { SecAi, SecAudit } from "@/lib/technical/security";
import { SecurityRun } from "./security-controls";
import { SecurityResults } from "./security-view";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** What the audit covers, on the empty state (before the first run). */
const FEATURES = [
  { icon: Lock, title: "HSTS", sub: "Force HTTPS" },
  { icon: ShieldHalf, title: "CSP Headers", sub: "Framing & upgrades" },
  { icon: EyeOff, title: "Version Hiding", sub: "Hide fingerprints" },
  { icon: Frame, title: "Clickjacking", sub: "Frame protection" },
];

/**
 * Security Audit tab: a header card, the website with Run Audit, then either the empty state (before the first
 * run) or the results (summary, Claude's audit, checks by area and the raw headers).
 */
export function SecurityAuditSection({ audit, ai, canEdit, domain }: { audit: SecAudit | null; ai: SecAi | null; canEdit: boolean; domain?: string | null }) {
  const site = audit?.finalUrl ?? (domain ? `https://${domain}` : audit ? `https://${audit.domain}` : null);
  return (
    <div id="security" className="space-y-5">
      {/* header */}
      <section className="rounded-2xl border border-accent/20 bg-gradient-to-br from-accent-soft/70 via-surface to-surface p-5 sm:p-6">
        <div className="flex items-start gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl border border-border bg-surface text-accent shadow-sm"><ShieldCheck className="size-6" aria-hidden /></span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Technical SEO</p>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight sm:text-3xl">Security Audit</h1>
            <p className="mt-1 max-w-3xl text-sm text-secondary">Audit HTTPS, security headers, exposed files, WordPress hardening, email DNS and spam injection, then get Claude&apos;s prioritised fix plan. Click any failed check for the full result and how to fix it.</p>
          </div>
        </div>
      </section>

      {/* the website and Run Audit */}
      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-3 sm:p-4">
        <div className="flex min-w-0 flex-1 items-center gap-3 rounded-xl border border-border bg-surface-sunken px-4 py-2.5">
          <Globe className="size-4 shrink-0 text-muted" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-[15px] text-secondary">{site ?? "No website set for this client"}</span>
          <span className="shrink-0 rounded-md bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">Project</span>
        </div>
        {canEdit ? <SecurityRun canEdit label="Run Audit" big /> : <span className="text-xs text-muted">An owner or admin runs the audit.</span>}
      </section>

      {!audit ? (
        <section className="rounded-2xl border border-border bg-surface px-5 py-12 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-xl bg-accent-soft text-accent"><ShieldCheck className="size-6" aria-hidden /></span>
          <h2 className="mt-4 text-lg font-semibold">Security Audit</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-secondary">
            {canEdit ? <>Click <b>Run Audit</b> above to check HTTPS, security headers, exposed files, WordPress and spam injection for common problems.</> : "No audit yet. It runs on its own within a day of adding a client, then monthly."}
          </p>
          <div className="mx-auto mt-6 grid max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-xl border border-border bg-surface p-3 text-left">
                <f.icon className="size-4 text-accent" aria-hidden />
                <p className="mt-2 text-sm font-semibold">{f.title}</p>
                <p className="text-xs text-muted">{f.sub}</p>
              </div>
            ))}
          </div>
        </section>
      ) : audit.error && !audit.checks.length ? (
        <section className="rounded-2xl border border-negative/30 bg-negative/5 p-5">
          <p className="text-sm font-medium text-negative">{audit.error}</p>
          <p className="mt-1 text-xs text-muted">Tried {day(audit.checkedAt)}.</p>
        </section>
      ) : <SecurityResults audit={audit} ai={ai} canEdit={canEdit} />}
    </div>
  );
}

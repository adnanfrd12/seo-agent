"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, CircleSlash, Loader2, RefreshCw } from "lucide-react";
import { platformByProvider } from "@/config/platforms";
import { ConsentPanel } from "@/components/integrations/consent-panel";
import { LockedChoice } from "@/components/integrations/locked-choice";
import { ConfirmButton } from "@/components/dashboard/dialog";
import { PROVIDER_META, type ProviderId } from "@/lib/integrations/providers";
import { cn } from "@/lib/utils";

export interface ResourceRow {
  id: string;
  external_id: string;
  display_name: string | null;
  timezone: string | null;
  is_selected: boolean;
}
export interface ProviderStatus {
  connection: {
    status: "pending" | "connected" | "disconnected" | "error";
    account_email: string | null;
    last_error: string | null;
    last_synced_at: string | null;
  } | null;
  resources: ResourceRow[];
  last_job: { status: string; job_type: string; error: string | null; finished_at: string | null } | null;
  syncing: boolean;
}

const btn =
  "inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium outline-none transition hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";
const btnPrimary =
  "inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground outline-none transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";

export function IntegrationCard({
  provider, status, canEdit, available = true, unavailableMessage, notes, extra, orgAccounts = [],
}: {
  provider: ProviderId; status: ProviderStatus; canEdit: boolean; available?: boolean;
  /** why Connect can't start (what an owner must add for the organization), shown while `available` is false */
  unavailableMessage?: string | null;
  /** a short note per resource id, shown under its name in the picker */
  notes?: Record<string, string>;
  /** provider-specific settings shown at the bottom (Business Profile: the owner's Google API credentials) */
  extra?: React.ReactNode;
  /** Google logins other clients of the organization already hold, usable here without signing in again */
  orgAccounts?: { id: string; label: string }[];
}) {
  const router = useRouter();
  const meta = PROVIDER_META[provider];
  const conn = status.connection;
  const state = conn?.status ?? "disconnected";
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // the consent panel is shown before leaving for Google's consent screen
  const [consent, setConsent] = useState(false);
  const entry = platformByProvider(provider);
  // one item per provider: chosen with a radio, then locked until an owner or admin chooses "Change selection"
  const [picked, setPicked] = useState<string | null>(status.resources.find((r) => r.is_selected)?.id ?? null);
  const [editing, setEditing] = useState(false);
  const [account, setAccount] = useState(orgAccounts[0]?.id ?? "");

  // synchronous guard: state updates are async, so a fast double click could otherwise send two requests
  const inFlight = useRef(false);
  useEffect(() => {
    // Back from Google can restore this page from the bfcache with the lock still held
    const reset = () => { inFlight.current = false; setBusy(null); };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  async function call(action: string, body?: unknown) {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy(action);
    setMessage(null);
    try {
      const res = await fetch(`/api/integrations/${provider}/${action}`, {
        method: "POST",
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Request failed");
      return json;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed");
      return null;
    } finally {
      setBusy(null);
      // keep the lock after a successful connect: we are about to navigate to Google
      if (action !== "connect") inFlight.current = false;
    }
  }

  async function connect() {
    const json = await call("connect");
    if (json?.redirectUrl) window.location.href = json.redirectUrl;
    else inFlight.current = false;
  }
  async function save() {
    if (!picked) return;
    const json = await call("select", { resourceIds: [picked] });
    if (json) {
      setEditing(false);
      setMessage(
        json.queued > 0 ? "Saved. Sync started: recent data first, then older history in the background." : "Saved.",
      );
      router.refresh();
    }
  }
  async function connectWith() {
    if (!account) return;
    const json = await call("use-account", { sourceConnectionId: account });
    if (json) {
      setMessage(`Connected${json.email ? ` as ${json.email}` : ""}. ${json.found} ${meta.resourceNoun}${json.found === 1 ? "" : "s"} found: choose the one to track.`);
      router.refresh();
    }
  }
  async function sync() {
    const json = await call("sync");
    if (json) {
      setMessage(json.queued > 0 ? "Sync queued." : "A sync is already queued or running.");
      router.refresh();
    }
  }
  async function disconnect() {
    if (await call("disconnect")) { setMessage(`${meta.label} disconnected and its data deleted.`); router.refresh(); }
  }

  const badge =
    state === "connected"
      ? { icon: CheckCircle2, text: "Connected", cls: "text-positive" }
      : state === "error"
        ? { icon: AlertTriangle, text: "Error", cls: "text-negative" }
        : state === "pending"
          ? { icon: Loader2, text: "Pending", cls: "text-muted" }
          : { icon: CircleSlash, text: "Disconnected", cls: "text-muted" };
  const Badge = badge.icon;

  const selected = status.resources.filter((r) => r.is_selected);
  const dirty = picked !== null && (selected.length !== 1 || selected[0].id !== picked);
  const locked = selected.length > 0 && !editing;
  const nameOf = (r: ResourceRow) => r.display_name ?? r.external_id;

  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-[10px] border border-border bg-surface p-5" aria-labelledby={`${provider}-title`}>
      <div className="flex items-start justify-between gap-3">
        <h2 id={`${provider}-title`} className="text-[15px] font-semibold">{meta.label}</h2>
        <span className={cn("inline-flex items-center gap-1 text-sm font-medium", badge.cls)}>
          <Badge className={cn("size-4", state === "pending" && "animate-spin")} aria-hidden /> {badge.text}
        </span>
      </div>

      {!available ? (
        <div className="space-y-2 text-sm text-muted">
          <p>{unavailableMessage ?? "This organization hasn't set this integration up yet: an owner adds its credentials under Organization credentials on this page."}</p>
          <button className={btn} disabled>Connect Account</button>
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Account</dt>
            <dd className="truncate" title={!conn?.account_email && state === "connected" ? "Google didn't share the email with this login. Reconnecting after the email permission is added to the login shows it." : undefined}>
              {conn?.account_email ?? (state === "connected" ? "Google account (email not available)" : "—")}
            </dd>
            {/* while connected and saved, the tracked item is listed below instead */}
            {!(state === "connected" && locked) && <><dt className="text-muted">Tracking</dt>
            <dd className="truncate">
              {selected.length ? selected.map((r) => {
                const name = r.display_name ?? r.external_id;
                // same-named locations: add where each one is
                const where = notes?.[r.id]?.split(" · ")[0];
                return selected.filter((o) => (o.display_name ?? o.external_id) === name).length > 1 && where ? `${name} (${where})` : name;
              }).join(", ") : "Nothing selected"}
            </dd></>}
            <dt className="text-muted">Last sync</dt>
            <dd>
              {conn?.last_synced_at ? new Date(conn.last_synced_at).toLocaleString() : "Never"}
              {status.syncing && <span className="ml-2 text-muted">(sync in progress)</span>}
            </dd>
          </dl>

          {(conn?.last_error || (status.last_job?.status === "failed" && status.last_job.error)) && state !== "disconnected" && (
            <p role="alert" className="break-words rounded-md bg-negative-soft p-2.5 text-[13px] text-negative">
              {conn?.last_error ?? status.last_job?.error}
            </p>
          )}

          {state === "connected" && locked && (
            <LockedChoice noun={meta.resourceNoun} canEdit={canEdit} disabled={busy !== null}
              items={selected.map((r) => ({ key: r.id, name: nameOf(r), sub: [notes?.[r.id], r.timezone].filter(Boolean).join(" · ") || null }))}
              onChange={() => { setPicked(selected[0]?.id ?? null); setEditing(true); }} />
          )}

          {state === "connected" && !locked && (
            <fieldset className="min-w-0 space-y-1.5" disabled={!canEdit}>
              <legend className="mb-1 text-sm font-medium">
                Choose the {meta.resourceNoun} to track
              </legend>
              {status.resources.length === 0 ? (
                <p className="text-sm text-muted">No {meta.resourceNoun}s were found for this Google account.</p>
              ) : (
                <ul className="max-h-48 space-y-1 overflow-y-auto">
                  {status.resources.map((r) => (
                    <li key={r.id}>
                      <label className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-surface-muted">
                        <input
                          type="radio"
                          name={`${provider}-resource`}
                          className="size-4 accent-[var(--accent)]"
                          checked={picked === r.id}
                          onChange={() => setPicked(r.id)}
                        />
                        <span className="min-w-0">
                          <span className="block truncate">{nameOf(r)}</span>
                          {notes?.[r.id] && <span className="block truncate text-xs text-muted" title={notes[r.id]}>{notes[r.id]}</span>}
                        </span>
                        {r.timezone && <span className="ml-auto shrink-0 text-xs text-muted">{r.timezone}</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              {!canEdit && <p className="text-xs text-muted">Only owners and admins can choose.</p>}
              <div className="flex flex-wrap items-center gap-2">
                {canEdit && status.resources.length > 0 && (
                  <button type="button" className={btnPrimary} onClick={save} disabled={busy !== null || !dirty}>
                    {busy === "select" && <Loader2 className="size-4 animate-spin" />} Save selection
                  </button>
                )}
                {editing && (
                  <button type="button" className={btn} onClick={() => { setEditing(false); setPicked(selected[0]?.id ?? null); }} disabled={busy !== null}>Cancel</button>
                )}
                {canEdit && !selected.length && <span className="text-xs text-muted">Saving starts the first sync.</span>}
              </div>
            </fieldset>
          )}

          {state !== "connected" && canEdit && orgAccounts.length > 0 && (
            <div className="min-w-0 space-y-1.5">
              <label htmlFor={`${provider}-org-account`} className="block text-sm font-medium">Use a connected Google account</label>
              <div className="flex min-w-0 flex-wrap gap-2">
                <select id={`${provider}-org-account`} value={account} onChange={(e) => setAccount(e.target.value)} disabled={busy !== null}
                  className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">
                  {orgAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
                <button type="button" className={btnPrimary} onClick={connectWith} disabled={busy !== null || !account}>
                  {busy === "use-account" && <Loader2 className="size-4 animate-spin" />} Use connected account
                </button>
              </div>
              <p className="text-xs text-muted">Already signed in for another client of this organization: no new Google sign-in.</p>
            </div>
          )}

          <div className="mt-auto flex flex-wrap gap-2">
            {state === "connected" ? (
              <>
                <button className={btn} onClick={sync} disabled={!canEdit || busy !== null || selected.length === 0}>
                  {busy === "sync" ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Sync Now
                </button>
                <ConfirmButton className={btn} onConfirm={disconnect} disabled={!canEdit || busy !== null} title={`Disconnect ${meta.label}?`} confirmLabel="Disconnect"
                  body={<p>Access is removed and the data received from it, including its history, is deleted. This can&apos;t be undone.</p>}>Disconnect</ConfirmButton>
              </>
            ) : state === "error" ? (
              <>
                <button className={btnPrimary} onClick={() => (entry ? setConsent(true) : connect())} disabled={!canEdit || busy !== null}>Reconnect</button>
                <ConfirmButton className={btn} onConfirm={disconnect} disabled={!canEdit || busy !== null} title={`Disconnect ${meta.label}?`} confirmLabel="Disconnect"
                  body={<p>Access is removed and the data received from it, including its history, is deleted. This can&apos;t be undone.</p>}>Disconnect</ConfirmButton>
              </>
            ) : (
              <button className={orgAccounts.length ? btn : btnPrimary} onClick={() => (entry ? setConsent(true) : connect())} disabled={!canEdit || busy !== null || consent} aria-expanded={consent}>
                {busy === "connect" && <Loader2 className="size-4 animate-spin" />} {orgAccounts.length ? "Connect another Google account" : "Connect Account"}
              </button>
            )}
          </div>
        </>
      )}
      {extra && <div className="border-t border-border pt-4">{extra}</div>}
      {consent && entry && (
        <ConsentPanel p={entry}>
          <button type="button" className={btnPrimary} onClick={() => { setConsent(false); connect(); }} disabled={busy !== null}>
            {busy === "connect" && <Loader2 className="size-4 animate-spin" />} Continue to Google
          </button>
          <button type="button" className={btn} onClick={() => setConsent(false)}>Cancel</button>
        </ConsentPanel>
      )}
      {message && <p role="status" className="text-sm text-muted">{message}</p>}
    </section>
  );
}

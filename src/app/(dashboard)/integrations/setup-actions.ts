"use server";

import { after } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/analytics/client-context";
import { PAID, PAID_KEYS } from "@/lib/integrations/paid-options";
import {
  clearRun, nextRun, readRun, readSchedule, writeHead, writeItem, writeSchedule,
  type RunItem, type RunState, type Schedule,
} from "@/lib/integrations/setup-run";
import { SYNC, SYNC_KEYS, type SyncKey } from "@/lib/nova/domains/content-ops/syncs";
import { createAdminClient } from "@/lib/supabase/admin";
import { processQueue } from "@/lib/sync/worker";
import { syncAllAction } from "./sync-all-actions";

const KEYS = [...SYNC_KEYS, ...PAID_KEYS] as string[];
const labelOf = (k: string) => (SYNC_KEYS as string[]).includes(k) ? SYNC[k as SyncKey].label : PAID.find((p) => p.key === k)?.label ?? k;
const keysSchema = z.array(z.string().refine((k) => KEYS.includes(k))).min(1).max(KEYS.length);

/** at most this many items run at the same time (each tool already runs its own parallel calls) */
const AT_ONCE = 3;

async function owner() {
  const { client, user } = await getSession();
  if (!client) return { error: "No client selected." } as const;
  if (!["owner", "admin"].includes(client.role)) return { error: "Only owners and admins can run syncs." } as const;
  return { client, user } as const;
}

/**
 * Starts the chosen syncs in the background and returns at once; readSetupRun() reports progress. Each item runs
 * exactly as the Sync all menu runs it (syncAllAction): platform imports go to the sync queue (free), tools are
 * checked again (prerequisites, freshness, the daily DataForSEO limit) and run through their page's own action.
 */
export async function startSetupRun(keys: string[], trigger: "manual" | "schedule" = "manual"): Promise<{ ok: true; run: RunState } | { ok: false; error: string }> {
  const who = await owner();
  if ("error" in who) return { ok: false, error: who.error! };
  const parsed = keysSchema.safeParse([...new Set(keys)]);
  if (!parsed.success) return { ok: false, error: "Pick at least one sync." };
  const { client, user } = who;
  const admin = createAdminClient();
  const prev = await readRun(admin, client.id);
  if (prev?.active) return { ok: false, error: "A run is already in progress for this client. Wait for it to finish." };

  const now = new Date().toISOString();
  const items: RunItem[] = parsed.data.map((key) => ({ key, label: labelOf(key), status: "queued", message: null, at: now }));
  const head = { id: crypto.randomUUID(), startedAt: now, finishedAt: null, by: user.email || user.id, trigger, total: items.length };
  await clearRun(admin, client.id);
  await writeHead(admin, client.id, head);
  await Promise.all(items.map((i) => writeItem(admin, client.id, i)));
  if (trigger === "schedule") await writeSchedule(admin, client.id, { lastRun: now }).catch(() => undefined);

  after(async () => {
    const queue = [...items];
    const work = async () => {
      for (let i = queue.shift(); i; i = queue.shift()) {
        await writeItem(admin, client.id, { ...i, status: "running", at: new Date().toISOString() });
        let done: RunItem;
        try {
          const r = await syncAllAction([i.key]);
          const res = r.ok ? r.results.find((x) => x.key === i.key) ?? r.results[0] : null;
          done = r.ok && res
            ? { ...i, status: res.ok ? "done" : "failed", message: res.message, at: new Date().toISOString() }
            : { ...i, status: "failed", message: r.ok ? "Nothing ran." : r.error, at: new Date().toISOString() };
        } catch (e) {
          done = { ...i, status: "failed", message: e instanceof Error && e.message ? e.message.slice(0, 300) : "It didn't work.", at: new Date().toISOString() };
        }
        await writeItem(admin, client.id, done);
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, work));
    await writeHead(admin, client.id, { ...head, finishedAt: new Date().toISOString() });
    // platform imports were queued: work the queue while this request still has time (the daily crons drain the rest)
    if (items.some((i) => (SYNC_KEYS as string[]).includes(i.key))) await processQueue({ budgetMs: 60_000 }).catch(() => undefined);
  });

  return { ok: true, run: { head, items, active: true } };
}

export async function readSetupRun(): Promise<RunState | null> {
  const { client } = await getSession();
  if (!client) return null;
  return readRun(createAdminClient(), client.id);
}

export async function saveSetupSchedule(mode: Schedule["mode"], keys: string[]): Promise<{ ok: true; next: string | null } | { ok: false; error: string }> {
  const who = await owner();
  if ("error" in who) return { ok: false, error: who.error! };
  if (!["manual", "weekly", "monthly"].includes(mode)) return { ok: false, error: "Invalid schedule." };
  const parsed = z.array(z.string().refine((k) => KEYS.includes(k))).max(KEYS.length).safeParse([...new Set(keys)]);
  if (!parsed.success) return { ok: false, error: "Invalid selection." };
  if (mode !== "manual" && !parsed.data.length) return { ok: false, error: "Pick what the schedule runs." };
  const admin = createAdminClient();
  await writeSchedule(admin, who.client.id, { mode, keys: parsed.data });
  return { ok: true, next: nextRun(await readSchedule(admin, who.client.id)) };
}

/**
 * Called once per visit by the dashboard (owners and admins): starts the client's scheduled run when it is due. The
 * paid tools run with the signed-in user's rights, so a schedule runs on the first visit after it is due rather
 * than at a fixed hour.
 */
export async function runScheduledIfDue(): Promise<{ started: boolean }> {
  const who = await owner();
  if ("error" in who) return { started: false };
  const admin = createAdminClient();
  const s = await readSchedule(admin, who.client.id);
  const due = nextRun(s);
  if (!due || Date.parse(due) > Date.now() || !s.keys.length) return { started: false };
  const r = await startSetupRun(s.keys, "schedule");
  return { started: r.ok };
}

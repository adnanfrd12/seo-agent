"use server";

import { after } from "next/server";
import { revalidatePath } from "@/lib/revalidate";
import { z } from "zod";
import { getSession } from "@/lib/analytics/client-context";
import { BingError, bingOrgKey, cleanKey, userSites } from "@/lib/bing/api";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { processQueue } from "@/lib/sync/worker";

type Result = { ok: true; message: string } | { ok: false; error: string };
export type BingSiteOption = { url: string; verified: boolean };

async function adminClient() {
  const { client } = await getSession();
  if (!client) throw new Error("No client");
  return { client, allowed: ["owner", "admin"].includes(client.role) };
}

async function connection(clientId: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("integration_connections").select("id, status").eq("client_id", clientId).eq("provider", "bing").maybeSingle();
  return { admin, conn: data };
}

const refresh = () => { revalidatePath("/integrations"); revalidatePath("/bing"); revalidatePath("/overview"); };

/** Validates the key with a real API call, then stores it encrypted. Empty input uses the organization's key (Settings → Integrations). */
export async function connectBing(input: string): Promise<Result> {
  const { client, allowed } = await adminClient();
  if (!allowed) return { ok: false, error: "Only owners and admins can connect integrations." };
  const parsed = z.string().min(16).max(200).safeParse(cleanKey(input.trim() || (await bingOrgKey(client.id)) || ""));
  if (!parsed.success) return { ok: false, error: "Paste the API key from Bing Webmaster Tools → Settings → API access (or an owner adds the organization's key in Settings → Integrations)." };
  try {
    await userSites(parsed.data);
  } catch (e) {
    return { ok: false, error: e instanceof BingError ? e.message : "Couldn't reach Bing Webmaster Tools. Try again." };
  }
  let encrypted: string;
  try { encrypted = encryptSecret(parsed.data); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Encryption failed." }; }
  const admin = createAdminClient();
  const { data: conn, error } = await admin.from("integration_connections").upsert(
    { client_id: client.id, provider: "bing", auth_method: "api_token", status: "connected", last_error: null },
    { onConflict: "client_id,provider" },
  ).select("id").single();
  if (error || !conn) return { ok: false, error: "Could not save the connection (has migration 20261027000015 been applied?)." };
  await admin.from("integration_secrets").upsert({ connection_id: conn.id, refresh_token_encrypted: encrypted, updated_at: new Date().toISOString() });
  refresh();
  return { ok: true, message: "Bing connected. Choose this client's site below." };
}

/** Every site in the Bing account the key belongs to. */
export async function bingSites(): Promise<{ ok: true; sites: BingSiteOption[] } | { ok: false; error: string }> {
  const { client, allowed } = await adminClient();
  if (!allowed) return { ok: false, error: "Only owners and admins can manage integrations." };
  const { admin, conn } = await connection(client.id);
  const { data: secret } = conn
    ? await admin.from("integration_secrets").select("refresh_token_encrypted").eq("connection_id", conn.id).maybeSingle()
    : { data: null };
  if (!conn) return { ok: false, error: "Connect Bing first." };
  // the connection's own key, else the organization's (Settings → Integrations)
  let key: string | null = null;
  try { key = secret?.refresh_token_encrypted ? decryptSecret(secret.refresh_token_encrypted) : null; } catch { /* unreadable: the organization's key */ }
  key ??= await bingOrgKey(client.id);
  if (!key) return { ok: false, error: "Connect Bing first." };
  try {
    const sites = await userSites(key);
    return { ok: true, sites: (sites ?? []).map((s) => ({ url: s.Url, verified: s.IsVerified })).sort((a, b) => a.url.localeCompare(b.url)) };
  } catch (e) {
    return { ok: false, error: e instanceof BingError ? e.message : "Couldn't load sites." };
  }
}

/** Saves the chosen site(s) for this client and imports all available history. */
export async function selectBingSites(urls: string[]): Promise<Result> {
  const parsed = z.array(z.url().max(500)).max(1).safeParse(urls);
  if (!parsed.success) return { ok: false, error: "Choose one site: each client tracks a single Bing site." };
  const { client, allowed } = await adminClient();
  if (!allowed) return { ok: false, error: "Only owners and admins can manage integrations." };
  const { admin, conn } = await connection(client.id);
  if (!conn) return { ok: false, error: "Connect Bing first." };
  await admin.from("integration_resources").update({ is_selected: false }).eq("connection_id", conn.id);
  if (parsed.data.length) {
    const { error } = await admin.from("integration_resources").upsert(parsed.data.map((url) => ({
      client_id: client.id, connection_id: conn.id, provider: "bing", external_id: url,
      display_name: url.replace(/^https?:\/\//, "").replace(/\/$/, ""), is_selected: true,
    })), { onConflict: "client_id,provider,external_id" });
    if (error) return { ok: false, error: "Could not save the selection." };
    await (await createClient()).rpc("enqueue_sync_job", { p_client_id: client.id, p_provider: "bing", p_job_type: "initial" });
    after(() => processQueue().catch(() => {}));
  }
  refresh();
  return { ok: true, message: parsed.data.length ? "Saved. Importing Bing history now (about a minute)." : "Selection cleared." };
}

export async function syncBingNow(): Promise<Result> {
  const { client, allowed } = await adminClient();
  if (!allowed) return { ok: false, error: "Only owners and admins can sync." };
  const { data, error } = await (await createClient()).rpc("enqueue_sync_job", { p_client_id: client.id, p_provider: "bing", p_job_type: "manual" });
  if (error) return { ok: false, error: "Could not queue a sync." };
  after(() => processQueue().catch(() => {}));
  refresh();
  return { ok: true, message: data ? "Sync started. Refresh in a minute." : "A sync is already queued or running." };
}

export async function disconnectBing(): Promise<Result> {
  const { client, allowed } = await adminClient();
  if (!allowed) return { ok: false, error: "Only owners and admins can disconnect integrations." };
  const { admin, conn } = await connection(client.id);
  if (conn) {
    // disconnect deletes the stored key and every row of data read with it (src/lib/compliance/deletion.ts)
    const { handleDeletionRequest } = await import("@/lib/compliance/deletion");
    await handleDeletionRequest(admin, { platform: "bing_webmaster", platformUserId: null, source: "dashboard", workspaceId: client.id, refs: [conn.id] });
  }
  refresh();
  return { ok: true, message: "Bing disconnected. The key and the data read with it were deleted." };
}

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { proxyGet } from "@/lib/composio/client";
import { ga4Adapter } from "@/lib/composio/ga4";
import { gscAdapter } from "@/lib/composio/gsc";
import { decryptSecret } from "@/lib/crypto";
import { gbpAppForClient } from "@/lib/google/oauth";
import { createAdminClient } from "@/lib/supabase/admin";
import { discoverLocations, gbpAuth, revokeGbp } from "./gbp-service";
import { HttpError } from "./http";
import type { ProviderId } from "./providers";

/**
 * Google accounts shared across the clients of one organization.
 *
 * A Google login made for one client (a Composio account for GA4 / Search Console, a refresh token for Business
 * Profile) can be used by the organization's other clients without signing in again: their connection points at
 * the same Composio account, or holds a copy of the same refresh token. The organization's accounts are therefore
 * the logins its clients' connections already hold; nothing else is stored.
 *
 * A login still used by another client is never deleted or revoked (see accountsInUse and tokenShared), so
 * disconnecting one client doesn't break the others.
 */

export interface OrgAccount {
  /** a connection that holds the login; "Use connected account" copies it */
  sourceConnectionId: string;
  email: string | null;
  /** the clients that use it */
  clients: string[];
}

type ConnRow = {
  id: string; client_id: string; provider: string; auth_method: string | null; status: string; account_email: string | null;
  composio_connected_account_id: string | null; composio_entity_id: string | null; clients: { name: string; organization_id: string } | null;
};

/** The organization's Google logins for a provider that this client doesn't already use. */
export async function orgGoogleAccounts(admin: SupabaseClient, clientId: string, provider: ProviderId): Promise<OrgAccount[]> {
  const { data: me } = await admin.from("clients").select("organization_id").eq("id", clientId).maybeSingle();
  if (!me?.organization_id) return [];
  const { data } = await admin.from("integration_connections")
    .select("id, client_id, provider, auth_method, status, account_email, composio_connected_account_id, composio_entity_id, clients!inner(name, organization_id)")
    .eq("provider", provider).eq("status", "connected").eq("clients.organization_id", me.organization_id);
  const rows = (data ?? []) as unknown as ConnRow[];
  const mine = rows.find((r) => r.client_id === clientId);
  let secrets = new Map<string, string>();
  if (provider === "gbp") {
    const ids = rows.filter((r) => r.auth_method === "direct").map((r) => r.id);
    const { data: s } = ids.length ? await admin.from("integration_secrets").select("connection_id, refresh_token_encrypted").in("connection_id", ids) : { data: [] };
    secrets = new Map((s ?? []).flatMap((x) => {
      try { return [[x.connection_id as string, decryptSecret(x.refresh_token_encrypted as string)] as [string, string]]; } catch { return []; }
    }));
  }
  // one entry per login: the Composio account, or the refresh token itself
  const keyOf = (r: ConnRow) => (provider === "gbp" ? secrets.get(r.id) ?? null : r.composio_connected_account_id);
  const myKey = mine ? keyOf(mine) : null;
  const out = new Map<string, OrgAccount>();
  for (const r of rows) {
    if (r.client_id === clientId) continue;
    if (provider === "gbp" ? r.auth_method !== "direct" : !r.composio_entity_id) continue;
    const key = keyOf(r);
    if (!key || key === myKey) continue;
    const name = r.clients?.name ?? "another client";
    const prev = out.get(key);
    if (prev) { prev.clients.push(name); prev.email ??= r.account_email; } else out.set(key, { sourceConnectionId: r.id, email: r.account_email, clients: [name] });
  }
  return [...out.values()].sort((a, b) => (a.email ?? "~").localeCompare(b.email ?? "~") || a.clients[0].localeCompare(b.clients[0]));
}

/** Composio accounts referenced by any connection other than `except` (they must not be deleted). */
export async function accountsInUse(admin: SupabaseClient, except?: string): Promise<Set<string>> {
  let q = admin.from("integration_connections").select("composio_connected_account_id").not("composio_connected_account_id", "is", null);
  if (except) q = q.neq("id", except);
  const { data } = await q;
  return new Set((data ?? []).map((r) => String(r.composio_connected_account_id)));
}

/** The Google account's email through Composio's proxy (needs the email permission in the login); null when not available. */
export async function googleEmail(entity: string, connectedAccountId: string): Promise<string | null> {
  try {
    const u = (await proxyGet({ userId: entity, connectedAccountId, url: "https://openidconnect.googleapis.com/v1/userinfo", timeoutMs: 15_000 })) as { email?: unknown } | null;
    return typeof u?.email === "string" ? u.email : null;
  } catch {
    return null;
  }
}

/** Fills in the email of this client's GA4 / Search Console connections that don't have one yet (best effort). */
export async function backfillEmails(clientId: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("integration_connections").select("id, composio_entity_id, composio_connected_account_id")
    .eq("client_id", clientId).in("provider", ["ga4", "gsc"]).eq("status", "connected").is("account_email", null);
  for (const c of data ?? []) {
    if (!c.composio_entity_id || !c.composio_connected_account_id) continue;
    const email = await googleEmail(c.composio_entity_id, c.composio_connected_account_id);
    if (email) await admin.from("integration_connections").update({ account_email: email }).eq("id", c.id).is("account_email", null);
  }
}

/**
 * Connects this client with a login another client of the same organization already holds, and lists what it can
 * see. Returns how many properties / sites / locations were found.
 */
export async function connectWithOrgAccount(clientId: string, provider: ProviderId, sourceConnectionId: string): Promise<{ found: number; email: string | null }> {
  const admin = createAdminClient();
  const [{ data: me }, { data: src }] = await Promise.all([
    admin.from("clients").select("organization_id").eq("id", clientId).maybeSingle(),
    admin.from("integration_connections")
      .select("id, client_id, provider, auth_method, status, account_email, composio_connected_account_id, composio_entity_id, clients!inner(name, organization_id)")
      .eq("id", sourceConnectionId).maybeSingle(),
  ]);
  const source = src as unknown as ConnRow | null;
  // only a working login of the same provider, from another client of this client's organization
  if (!me || !source || source.provider !== provider || source.client_id === clientId || source.clients?.organization_id !== me.organization_id) {
    throw new HttpError(404, "That Google account isn't available for this client.");
  }
  if (source.status !== "connected") throw new HttpError(409, "That Google account needs to be reconnected first.");

  const { data: existing } = await admin.from("integration_connections").select("id").eq("client_id", clientId).eq("provider", provider).maybeSingle();

  if (provider === "gbp") {
    if (source.auth_method !== "direct") throw new HttpError(409, "That Business Profile login can't be shared.");
    const { data: secret } = await admin.from("integration_secrets").select("refresh_token_encrypted").eq("connection_id", source.id).maybeSingle();
    if (!secret?.refresh_token_encrypted) throw new HttpError(409, "That Google account needs to be reconnected first.");
    const app = await gbpAppForClient(clientId);
    // this client's previous login is revoked unless another client uses it too
    if (existing) await revokeGbp(admin, existing.id);
    const row = { client_id: clientId, provider: "gbp", auth_method: "direct", status: "pending", last_error: null, composio_connected_account_id: null, composio_entity_id: null, account_email: source.account_email };
    let saved = await admin.from("integration_connections").upsert({ ...row, oauth_client_id: app.clientId, oauth_app_owner: null }, { onConflict: "client_id,provider" }).select("id").single();
    if (saved.error && /oauth_client_id|oauth_app_owner/.test(saved.error.message)) saved = await admin.from("integration_connections").upsert(row, { onConflict: "client_id,provider" }).select("id").single();
    if (saved.error || !saved.data) throw new Error("Could not save the connection.");
    const connId = saved.data.id as string;
    const { error: sErr } = await admin.from("integration_secrets").upsert(
      { connection_id: connId, refresh_token_encrypted: secret.refresh_token_encrypted, updated_at: new Date().toISOString() }, { onConflict: "connection_id" });
    if (sErr) throw new Error("Could not store the Google grant.");
    try {
      const found = await discoverLocations(admin, clientId, connId, await gbpAuth(admin, connId));
      await admin.from("integration_connections").update({ status: "connected", last_error: null }).eq("id", connId);
      await copyPlatformAccount(admin, source.client_id, clientId, "google_business_profile");
      return { found: found.locations, email: source.account_email };
    } catch (e) {
      const reason = `Listing locations failed: ${e instanceof Error ? e.message : "unknown error"}`.slice(0, 500);
      await admin.from("integration_connections").update({ status: "error", last_error: reason }).eq("id", connId);
      throw new HttpError(502, reason);
    }
  }

  if (!source.composio_entity_id || !source.composio_connected_account_id) throw new HttpError(409, "That Google account needs to be reconnected first.");
  const ctx = { userId: source.composio_entity_id, connectedAccountId: source.composio_connected_account_id };
  const found = await (provider === "ga4" ? ga4Adapter : gscAdapter).listResources(ctx).catch((e: unknown) => {
    throw new HttpError(502, `Couldn't list what this Google account can see: ${(e instanceof Error ? e.message : "").slice(0, 200)}`);
  });
  const email = source.account_email ?? await googleEmail(ctx.userId, ctx.connectedAccountId);
  const { data: saved, error } = await admin.from("integration_connections").upsert({
    client_id: clientId, provider, auth_method: "composio", status: "connected", last_error: null,
    composio_connected_account_id: ctx.connectedAccountId, composio_entity_id: ctx.userId, account_email: email,
  }, { onConflict: "client_id,provider" }).select("id").single();
  if (error || !saved) throw new Error("Could not save the connection.");
  if (found.length) {
    // is_selected is left out so an earlier choice survives
    const { error: rErr } = await admin.from("integration_resources").upsert(found.map((r) => ({
      client_id: clientId, connection_id: saved.id, provider, external_id: r.externalId, display_name: r.displayName,
      timezone: r.timezone ?? null, metadata: r.metadata ?? {},
    })), { onConflict: "client_id,provider,external_id" });
    if (rErr) throw new Error("Could not save the properties and sites found.");
  }
  // this client's own earlier Composio login for this provider is no longer used: remove it (unless shared)
  await dropUnusedOwnAccounts(admin, clientId, provider).catch(() => undefined);
  const { recordPlatformAccount } = await import("@/lib/compliance/deletion");
  await recordPlatformAccount(admin, clientId, provider === "ga4" ? "google_analytics" : "google_search_console", { connected_account: ctx.connectedAccountId }, ctx.connectedAccountId).catch(() => undefined);
  return { found: found.length, email };
}

async function dropUnusedOwnAccounts(admin: SupabaseClient, clientId: string, provider: "ga4" | "gsc") {
  const { composioForClient, entityId } = await import("@/lib/composio/client");
  const c = await composioForClient(clientId);
  const res = await c.connectedAccounts.list({ userIds: [entityId(clientId)], toolkitSlugs: [provider === "ga4" ? "google_analytics" : "google_search_console"], limit: 50 });
  const used = await accountsInUse(admin);
  await Promise.allSettled(res.items.filter((a) => !used.has(a.id)).map((a) => c.connectedAccounts.delete(a.id)));
}

/** The Google account ids recorded for deletion requests, copied from the client that made the login. */
async function copyPlatformAccount(admin: SupabaseClient, fromClient: string, toClient: string, registryId: string) {
  const { data } = await admin.from("clients").select("settings").eq("id", fromClient).maybeSingle();
  const acc = ((data?.settings ?? {}) as { platform_accounts?: Record<string, { ids?: Record<string, string>; composio_account_id?: string | null }> }).platform_accounts?.[registryId];
  if (!acc?.ids) return;
  const { recordPlatformAccount } = await import("@/lib/compliance/deletion");
  await recordPlatformAccount(admin, toClient, registryId, acc.ids, acc.composio_account_id ?? null).catch(() => undefined);
}

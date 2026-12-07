import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Why replying to reviews from the dashboard isn't available, or null when it is: it needs the direct Google
 * connection with approved Business Profile API access (read with the service role, scoped to this client).
 */
export async function replyStatus(clientId: string): Promise<string | null> {
  const { data: conn } = await createAdminClient().from("integration_connections").select("status, last_error").eq("client_id", clientId).eq("provider", "gbp").maybeSingle();
  if (!conn) return "Replying from here needs the direct Google Business Profile connection (Integrations → Google Business Profile). Until then, reply in Google Business Profile.";
  if (/quota 0|isn't approved|not approved/i.test(conn.last_error ?? "")) {
    return "Replies will post from here once Google approves Business Profile API access for the Google Cloud project (pending). Until then, reply in Google Business Profile.";
  }
  if (conn.status !== "connected") return "The Google Business Profile connection needs attention (Integrations). Until it's fixed, reply in Google Business Profile.";
  return null;
}

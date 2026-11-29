import { SecurityAuditSection } from "@/components/security/security-audit";
import { getSession } from "@/lib/analytics/client-context";
import { createClient } from "@/lib/supabase/server";
import { loadSecurity, siteDomain } from "@/lib/technical/security";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300; // the audit (passive checks) and Claude's review run in the Run Audit action

export default async function SecurityAuditPage() {
  const { client } = await getSession();
  if (!client) return null;
  const canEdit = ["owner", "admin"].includes(client.role);
  const [sec, domain] = await Promise.all([
    loadSecurity(await createClient(), client.id).catch(() => ({ audit: null, ai: null })),
    siteDomain(createAdminClient(), client.id).catch(() => null),
  ]);
  return <SecurityAuditSection audit={sec.audit} ai={sec.ai} canEdit={canEdit} domain={domain} />;
}

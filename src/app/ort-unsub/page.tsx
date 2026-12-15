import { timingSafeEqual } from "node:crypto";
import type { Metadata } from "next";
import { unsubSig } from "@/lib/ort/email";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Unsubscribe · Organic Rank Tracker", robots: { index: false, follow: false } };

/** One-click unsubscribe from a tracker's emails (brief 11). The signed link is the only proof needed. */
export default async function Page({ searchParams }: { searchParams: Promise<{ t?: string; e?: string; s?: string }> }) {
  const { t, e, s } = await searchParams;
  let ok = false;
  if (t && e && s && /^[0-9a-f-]{36}$/i.test(t)) {
    const a = Buffer.from(s), b = Buffer.from(unsubSig(t, e));
    if (a.length === b.length && timingSafeEqual(a, b)) {
      const admin = createAdminClient();
      const { data: tr } = await admin.from("ort_trackers").select("id, client_id").eq("id", t).maybeSingle();
      if (tr) { await admin.from("ort_email_optouts").upsert({ tracker_id: tr.id, client_id: tr.client_id, email: e.toLowerCase() }); ok = true; }
    }
  }
  return (
    <main style={{ maxWidth: 480, margin: "15vh auto", padding: 24, fontFamily: "system-ui, sans-serif", textAlign: "center" }}>
      <h1 style={{ fontSize: 20 }}>{ok ? "You are unsubscribed" : "This link is not valid"}</h1>
      <p style={{ color: "#555" }}>{ok ? "You will no longer get Organic Rank Tracker emails for this tracker." : "The link may be incomplete or out of date. Ask the sender to unsubscribe you."}</p>
    </main>
  );
}

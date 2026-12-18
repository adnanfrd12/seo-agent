import { EmptyState } from "@/components/aiv/ui";
import { ortContext } from "@/lib/ort/data";
import { pagedIn, pagedRows } from "@/lib/db/paged";
import { RecTable, type RecRow } from "./rec-table";

/** Recommendations (brief 10): the rules' output for one tracker, open ones first, with the facts each was built from. */
export async function Recommendations({ trackerId }: { trackerId: string }) {
  const ctx = await ortContext();
  if (!ctx) return null;
  // paged: a big tracker has more than 1,000 tips, past one request's row limit
  const { data: recs } = await pagedRows<Record<string, unknown>>((a, b) => ctx.admin.from("ort_recommendations").select("id, keyword_id, kind, priority, gain_estimate, gain_basis, facts, status, engine, device, created_at, done_at, position_at_done").eq("tracker_id", trackerId).in("status", ["open", "done"]).order("gain_estimate", { ascending: false, nullsFirst: false }).order("id").range(a, b), 20_000);
  if (!recs?.length) return <EmptyState title="No recommendations yet">They appear after the first run closes, or after the next import. Keywords in the top 3 never get one.</EmptyState>;
  const { data: tr } = await ctx.admin.from("ort_trackers").select("depth").eq("id", trackerId).maybeSingle();
  const ids = recs.map((r) => r.keyword_id as string);
  // in chunks: a list of 1,000 ids in one request is refused, which left every keyword name blank
  const { data: kws } = await pagedIn<{ id: string; keyword: string; target_url: string | null }>([...new Set(ids)], (c, a, b) => ctx.admin.from("ort_keywords").select("id, keyword, target_url").in("id", c).order("id").range(a, b));
  const by = new Map((kws ?? []).map((k) => [k.id as string, k]));
  const rows: RecRow[] = recs.filter((r) => by.has(r.keyword_id as string)).map((r) => ({
    id: r.id as string, keywordId: r.keyword_id as string, keyword: by.get(r.keyword_id as string)?.keyword ?? "", target: by.get(r.keyword_id as string)?.target_url ?? null, kind: r.kind as string, priority: r.priority as string,
    gain: r.gain_estimate as number | null, basis: r.gain_basis as string | null, facts: r.facts as RecRow["facts"], status: r.status as string, engine: (r.engine as string) ?? "google", device: (r.device as string) ?? "desktop",
    doneAt: r.done_at as string | null, positionAtDone: r.position_at_done as number | null,
  }));
  return <RecTable trackerId={trackerId} rows={rows} canEdit={ctx.canEdit} depth={Number(tr?.depth ?? 20)} />;
}

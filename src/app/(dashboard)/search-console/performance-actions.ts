"use server";

import { z } from "zod";
import { getSession } from "@/lib/analytics/client-context";
import { resourceScope } from "@/lib/analytics/resource-scope";
import { loadPerformance } from "@/lib/gsc-performance/load";
import { PERF_DIMS, type PerfData, type PerfDim } from "@/lib/gsc-performance/types";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = z.string().trim().max(2000).nullable();
const Input = z.object({
  start: day, end: day, prevStart: day.nullable(), prevEnd: day.nullable(), site: z.string().max(200).nullable(),
  dim: z.enum(PERF_DIMS as [PerfDim, ...PerfDim[]]),
  query: text, page: text, country: z.string().max(10).nullable(), device: z.string().max(20).nullable(),
});

/** The Performance section after a tab or filter change (the active client, its picked site, the shown period). */
export async function gscPerformance(input: z.input<typeof Input>): Promise<PerfData | null> {
  const p = Input.safeParse(input);
  if (!p.success) return null;
  const { client } = await getSession();
  if (!client) return null;
  const v = p.data;
  const scope = await resourceScope(client.id, v.site ? { site: v.site } : {});
  return loadPerformance(scope.supabase, client.id, { start: v.start, end: v.end, prevStart: v.prevStart, prevEnd: v.prevEnd, site: v.site }, v.dim,
    { query: v.query || null, page: v.page || null, country: v.country || null, device: v.device || null });
}

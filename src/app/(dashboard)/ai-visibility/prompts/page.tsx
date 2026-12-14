import type { Metadata } from "next";
import { Suspense } from "react";
import { JumpRow } from "@/components/aiv/jump-row";
import { ListsPanel, PromptResearch } from "@/components/aiv/prompts/prompt-research";
import { AivShell } from "@/components/aiv/trackers/shell";
import { Aiv, ErrorState, PageHead, Section } from "@/components/aiv/ui";
import { aivContext, SetupError } from "@/lib/aiv/context";
import { loadListItems, loadListRows } from "@/lib/aiv/prompt-research";
import { loadTrackers } from "@/lib/aiv/trackers";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "AI visibility: prompt research" };

export default async function PromptsPage() {
  let ctx;
  try { ctx = await aivContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof SetupError ? e.message : "AI Visibility could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;
  const [trackers, lists, gsc] = await Promise.all([
    loadTrackers(ctx), loadListRows(ctx),
    createAdminClient().from("integration_connections").select("status").eq("client_id", ctx.client.id).eq("provider", "gsc").maybeSingle(),
  ]);
  const itemsByList = Object.fromEntries(await Promise.all(lists.map(async (l) => [l.id, await loadListItems(ctx, l.id)] as const)));
  const models = ["claude", "chatgpt", "gemini", "perplexity"].map((k) => { const e = ctx.engines.find((x) => x.key === k)!; return { key: k, name: e.name, connected: e.connected && !e.off, price: e.price }; });
  return (
    <AivShell ctx={ctx} screen="Prompt research" trackers={trackers}>
      <PageHead title="Prompt research" meta={<>Brand <b>{ctx.brand.brand_name}</b> · Lists <b>{lists.length}</b> · Country <b>{ctx.brand.country}</b> · Language <b>{ctx.brand.language}</b></>} />
      <Suspense fallback={null}><JumpRow sections={[{ id: "find", label: "Find prompts" }, { id: "lists", label: "Saved lists", count: lists.length }]} /></Suspense>
      <Section id="find" title="Find prompts" desc="Start from good prompts: collect from several sources, keep the ones that matter."><PromptResearch lists={lists} canEdit={ctx.canEdit} models={models} gscConnected={gsc.data?.status === "connected"} /></Section>
      <Section id="lists" title="Saved lists" desc="Reusable lists. A tracker can pick a whole list, or just some of its prompts."><ListsPanel lists={lists} canEdit={ctx.canEdit} itemsByList={itemsByList} /></Section>
    </AivShell>
  );
}

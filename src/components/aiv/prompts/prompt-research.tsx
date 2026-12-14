"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { askAiAction, askEstimateAction, deleteListAction, removeItemsAction, renameListAction, saveToListAction, searchConsoleAction } from "@/app/(dashboard)/ai-visibility/prompts/actions";
import { usd } from "@/lib/aiv/engines";
import type { Candidate, ListItem, ListRow } from "@/lib/aiv/prompt-research";
import { DataTable, type Column } from "../data-table";
import { Dialog, useToast } from "../dialog";
import { Card, EmptyState, SourceLabel, Tag } from "../ui";

type Source = "ai" | "gsc" | "paste";
const SOURCES: { key: Source; label: string; note: string }[] = [
  { key: "ai", label: "Ask AI", note: "Paid, shown before it runs" },
  { key: "gsc", label: "Search Console", note: "Free: your own queries" },
  { key: "paste", label: "Paste or CSV", note: "Free" },
];

/** Find prompts from several sources, choose the ones to keep, save them to a list. */
export function PromptResearch({ lists, canEdit, models, gscConnected }: {
  lists: ListRow[]; canEdit: boolean; models: { key: string; name: string; connected: boolean; price: number }[]; gscConnected: boolean;
}) {
  const toast = useToast();
  const [source, setSource] = useState<Source>("ai");
  const [rows, setRows] = useState<Candidate[]>([]);
  const [pending, start] = useTransition();
  const [seed, setSeed] = useState("");
  const [chosen, setChosen] = useState<string[]>(() => models.filter((m) => m.key === "claude" && m.connected).map((m) => m.key));
  const [estimate, setEstimate] = useState<{ cost: number; line: string; blocked: string | null } | null>(null);
  const [armed, setArmed] = useState(false);
  const [months, setMonths] = useState(12);
  const [paste, setPaste] = useState("");
  const [save, setSave] = useState<{ open: boolean; rows: Candidate[]; target: string; name: string }>({ open: false, rows: [], target: "", name: "" });

  useEffect(() => {
    let live = true;
    askEstimateAction(chosen).then((e) => { if (live) setEstimate(e); });
    return () => { live = false; };
  }, [chosen]);

  const merge = (add: Candidate[]) => setRows((cur) => { const seen = new Set(cur.map((r) => r.text.toLowerCase())); return [...cur, ...add.filter((r) => !seen.has(r.text.toLowerCase()))]; });
  const parsePaste = (text: string): Candidate[] => text.split(/\r?\n/).map((l) => l.split(",")[0].replace(/^["'\s]+|["'\s]+$/g, "").trim()).filter((t) => t.length >= 3 && !/^(prompt|keyword|query|question)s?$/i.test(t)).map((t) => ({ text: t, source: "Pasted" }));

  const cols: Column<Candidate>[] = [
    { key: "t", label: "Prompt", fixed: true, asc: true, value: (r) => r.text },
    { key: "s", label: "Source", asc: true, value: (r) => r.source, cell: (r) => <Tag>{r.source}</Tag> },
    { key: "c", label: "Clicks", num: true, value: (r) => r.clicks ?? null },
    { key: "i", label: "Impressions", num: true, value: (r) => r.impressions ?? null },
    { key: "p", label: "Position", num: true, asc: true, value: (r) => r.position ?? null, cell: (r) => (r.position == null ? "-" : `#${r.position.toFixed(1)}`) },
  ];
  const target = save.target ? lists.find((l) => l.id === save.target) : null;
  const doSave = () => start(async () => {
    const r = await saveToListAction({ listId: save.target || undefined, newName: save.target ? undefined : save.name, items: save.rows.map((x) => ({ text: x.text, source: x.source })) });
    toast(r.message);
    if (r.ok) setSave({ open: false, rows: [], target: "", name: "" });
  });

  return (
    <>
      <Card title="Sources" helper="Pick a source, collect candidates, tick the ones to keep, then save them to a list. Candidates are not saved until you save them.">
        <div className="aiv-kw" role="group" aria-label="Source" style={{ marginBottom: 12 }}>
          {SOURCES.map((s) => <button key={s.key} type="button" className="aiv-chip" aria-pressed={source === s.key} onClick={() => setSource(s.key)} title={s.note}>{s.label}</button>)}
        </div>
        {source === "ai" && (
          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ display: "grid", gap: 4 }}><span className="aiv-hp">Seed: a market segment, product or keyword</span>
              <input className="aiv-in" style={{ maxWidth: 420 }} value={seed} onChange={(e) => { setSeed(e.target.value); setArmed(false); }} placeholder="for example: custom led signs" aria-label="Seed" /></label>
            <div className="aiv-kw">
              {models.map((m) => (
                <label key={m.key} className="aiv-tg" style={{ display: "inline-flex", gap: 6, alignItems: "center", opacity: m.connected ? 1 : 0.5 }}>
                  <input type="checkbox" className="aiv-cb" disabled={!m.connected} checked={chosen.includes(m.key)} onChange={() => { setArmed(false); setChosen((c) => (c.includes(m.key) ? c.filter((k) => k !== m.key) : [...c, m.key])); }} />
                  {m.name} <span className="mute">{m.connected ? `${usd(m.price)} per answer` : "not connected"}</span>
                </label>
              ))}
            </div>
            <p className="aiv-hp">{estimate?.line ? `Estimate: ${estimate.line}.` : "Pick at least one model."}{estimate?.blocked && <> <b style={{ color: "var(--a-bad, #dc4a4a)" }}>{estimate.blocked}</b></>}</p>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button type="button" className="aiv-btn pri" disabled={!canEdit || pending || seed.trim().length < 3 || !chosen.length || !!estimate?.blocked}
                onClick={() => { if (!armed) { setArmed(true); return; } start(async () => { const r = await askAiAction({ seed, models: chosen, confirmed: true }); toast(r.ok ? `${r.message} Cost ${usd(r.cost)}.` : r.message); if (r.ok) merge(r.rows); setArmed(false); }); }}>
                {pending ? "Asking…" : armed ? `Confirm: spend about ${usd(estimate?.cost ?? 0)}` : `Ask AI · about ${usd(estimate?.cost ?? 0)}`}
              </button>
              {armed && !pending && <button type="button" className="aiv-btn" onClick={() => setArmed(false)}>Cancel</button>}
              {!canEdit && <span className="aiv-hp">Only owners and admins can run paid research.</span>}
            </div>
          </div>
        )}
        {source === "gsc" && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select className="aiv-dd" value={months} onChange={(e) => setMonths(Number(e.target.value))} aria-label="Months of data">{[3, 6, 12, 16].map((m) => <option key={m} value={m}>Last {m} months</option>)}</select>
            <button type="button" className="aiv-btn pri" disabled={pending || !gscConnected} onClick={() => start(async () => { const r = await searchConsoleAction(months); toast(r.message); if (r.ok) merge(r.rows); })}>{pending ? "Reading…" : "Read my queries"}</button>
            <span className="aiv-hp">{gscConnected ? "Queries that start with a question word, have five or more words, or show impressions with few clicks." : "Connect Search Console in Integrations first."}</span>
          </div>
        )}
        {source === "paste" && (
          <div style={{ display: "grid", gap: 8 }}>
            <textarea className="aiv-in" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"One prompt per line, or paste a CSV (the first column is used)"} aria-label="Prompts to import" style={{ width: "100%", maxWidth: 640 }} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button type="button" className="aiv-btn pri" disabled={!paste.trim()} onClick={() => { const r = parsePaste(paste); merge(r); toast(`${r.length} prompts added to the candidates.`); setPaste(""); }}>Add to candidates</button>
              <label className="aiv-btn" style={{ cursor: "pointer" }}>Choose a CSV file<input type="file" accept=".csv,text/csv,text/plain" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const r = parsePaste(await f.text()); merge(r); toast(`${r.length} prompts read from ${f.name}.`); e.target.value = ""; }} /></label>
            </div>
          </div>
        )}
        <SourceLabel>{source === "ai" ? "The models you tick" : source === "gsc" ? "Search Console" : "Your file"}</SourceLabel>
      </Card>

      <div className="aiv-card flush mt">
        <div className="aiv-ct">Candidates</div>
        <div className="aiv-cs">{rows.length ? `${rows.length} found. Tick rows, then save them.` : "Nothing yet. Use a source above."}</div>
        <DataTable rows={rows} columns={cols} rowKey={(r) => r.text.toLowerCase()} selectable csvName="prompt-candidates" searchPlaceholder="Search candidates" empty="Collect candidates with a source above."
          selectionBar={(picked, clear) => (
            <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <b>{picked.length} selected</b>
              <button type="button" className="aiv-btn pri sm" disabled={!canEdit} onClick={() => setSave({ open: true, rows: picked, target: lists[0]?.id ?? "", name: "" })}>Save to list</button>
              <button type="button" className="aiv-btn sm" onClick={() => { setRows((cur) => cur.filter((r) => !picked.includes(r))); clear(); }}>Discard</button>
              <button type="button" className="aiv-btn sm" onClick={clear}>Clear</button>
            </span>
          )} />
      </div>

      <Dialog open={save.open} onClose={() => setSave((s) => ({ ...s, open: false }))} title={`Save ${save.rows.length} prompt${save.rows.length === 1 ? "" : "s"} to a list`}
        actions={<><button className="aiv-btn" type="button" onClick={() => setSave((s) => ({ ...s, open: false }))}>Cancel</button><button className="aiv-btn pri" type="button" disabled={pending || (!save.target && !save.name.trim())} onClick={doSave}>{pending ? "Saving…" : "Save"}</button></>}>
        <label style={{ display: "grid", gap: 6 }}><span>List</span>
          <select className="aiv-dd" value={save.target} onChange={(e) => setSave((s) => ({ ...s, target: e.target.value }))}>
            {lists.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.prompts})</option>)}
            <option value="">A new list…</option>
          </select></label>
        {!save.target && <label style={{ display: "grid", gap: 6, marginTop: 10 }}><span>Name of the new list</span><input className="aiv-in" value={save.name} onChange={(e) => setSave((s) => ({ ...s, name: e.target.value }))} placeholder="for example: Pricing questions" /></label>}
        {target && <p className="aiv-hp" style={{ marginTop: 8 }}>Prompts already in {target.name} are skipped, ignoring case.</p>}
      </Dialog>
    </>
  );
}

export function ListsPanel({ lists, canEdit, itemsByList }: { lists: ListRow[]; canEdit: boolean; itemsByList: Record<string, ListItem[]> }) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const rows = useMemo(() => lists.filter((l) => !gone.has(l.id)), [lists, gone]);
  const cols: Column<ListRow>[] = [
    { key: "n", label: "List", fixed: true, asc: true, value: (r) => r.name },
    { key: "p", label: "Prompts", num: true, value: (r) => r.prompts },
    { key: "v", label: "AI volume (est.)", info: "aivol", num: true, value: (r) => r.aiVolume, cell: (r) => (r.aiVolume ? r.aiVolume.toLocaleString("en-US") : "-") },
    { key: "t", label: "Trackers using it", num: true, value: (r) => r.trackers },
    { key: "u", label: "Updated", value: (r) => r.updated },
    ...(canEdit ? [{ key: "a", label: "", value: () => "", cell: (r: ListRow) => (
      <span style={{ display: "inline-flex", gap: 6 }}>
        <button type="button" className="aiv-btn sm" disabled={pending} onClick={() => { const name = window.prompt("Rename the list", r.name); if (name && name.trim() && name !== r.name) start(async () => { const x = await renameListAction(r.id, name); toast(x.message); }); }}>Rename</button>
        <button type="button" className="aiv-btn sm" disabled={pending} onClick={() => { if (window.confirm(`Delete the list "${r.name}"? Its prompts stay in any tracker that already uses them.`)) start(async () => { const x = await deleteListAction(r.id); if (x.ok) setGone((g) => new Set(g).add(r.id)); toast(x.message); }); }}>Delete</button>
      </span>) } as Column<ListRow>] : []),
  ];
  if (!rows.length) return <EmptyState title="No saved lists yet">Find prompts above and save the ones you keep. A tracker can then pick a whole list.</EmptyState>;
  return (
    <div className="aiv-card flush">
      <DataTable rows={rows} columns={cols} rowKey={(r) => r.id} searchable={false} csvName="prompt-lists" pageSize={30}
        detail={(r) => <ListItems listId={r.id} items={itemsByList[r.id] ?? []} canEdit={canEdit} />} />
    </div>
  );
}

function ListItems({ listId, items, canEdit }: { listId: string; items: ListItem[]; canEdit: boolean }) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [pick, setPick] = useState<Set<string>>(new Set());
  const shown = items.filter((i) => !gone.has(i.id));
  if (!shown.length) return <p className="aiv-hp">This list has no prompts.</p>;
  return (
    <div>
      <table className="aiv-sub">
        <thead><tr>{canEdit && <th />}<th>Prompt</th><th>AI volume (est.)</th><th>Google volume</th><th>Source</th></tr></thead>
        <tbody>{shown.map((i) => (
          <tr key={i.id}>{canEdit && <td><input type="checkbox" className="aiv-cb" aria-label="Select prompt" checked={pick.has(i.id)} onChange={() => setPick((p) => { const n = new Set(p); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); return n; })} /></td>}
            <td>{i.text}</td><td>{i.ai ?? "-"}</td><td>{i.google ?? "-"}</td><td>{i.sources.join(", ") || "-"}</td></tr>
        ))}</tbody>
      </table>
      {canEdit && pick.size > 0 && <button type="button" className="aiv-btn sm" style={{ marginTop: 8 }} disabled={pending} onClick={() => start(async () => { const r = await removeItemsAction(listId, [...pick]); if (r.ok) { setGone((g) => new Set([...g, ...pick])); setPick(new Set()); } toast(r.message); })}>Remove {pick.size} from the list</button>}
    </div>
  );
}

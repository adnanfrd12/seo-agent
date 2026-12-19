/**
 * Before / after: how each search moved on Google around one date, from Search Console data already synced.
 * Pure helpers, shared by the server action and the tests.
 */
export type Verdict = "improved" | "declined" | "same" | "new" | "gone" | "thin";
export interface Raw { query: string; imp_b: number | null; clicks_b: number | null; pos_b: number | null; imp_a: number | null; clicks_a: number | null; pos_a: number | null }
export interface Row { query: string; before: number | null; after: number | null; change: number | null; clicksB: number; clicksA: number; impB: number; impA: number; verdict: Verdict }
export interface Windows { b1: string; b2: string; a1: string; a2: string; skipped: string | null }

export const MIN_IMPRESSIONS = 10;
const day = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const addDays = day;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

/** Your own change on one day: the days before it against the days after it, the day itself skipped. A Google update
 * skips its whole rollout: the days before it began against the days after it finished. */
export function windows(start: string, end: string | null, days: number): Windows {
  const last = end ?? start;
  return { b1: day(start, -days), b2: day(start, -1), a1: day(last, 1), a2: day(last, days), skipped: end && end !== start ? `${start}|${end}` : start };
}

/** A position counts as moved when it changed by at least 1 place and by at least a tenth (47 to 46 is not a change, 19 to 11 is). */
export function verdictOf(r: Raw): Verdict {
  const ib = Number(r.imp_b ?? 0), ia = Number(r.imp_a ?? 0);
  if (!ib && ia) return "new";
  if (ib && !ia) return "gone";
  if (ib < MIN_IMPRESSIONS || ia < MIN_IMPRESSIONS || r.pos_b == null || r.pos_a == null) return "thin";
  const gain = Number(r.pos_b) - Number(r.pos_a), need = Math.max(1, Number(r.pos_b) * 0.1);
  return gain >= need ? "improved" : -gain >= need ? "declined" : "same";
}

export function toRows(raw: Raw[]): Row[] {
  return raw.map((r) => {
    const before = r.pos_b == null ? null : Number(r.pos_b), after = r.pos_a == null ? null : Number(r.pos_a);
    return { query: r.query, before, after, change: before != null && after != null ? Math.round((before - after) * 10) / 10 : null,
      clicksB: Number(r.clicks_b ?? 0), clicksA: Number(r.clicks_a ?? 0), impB: Number(r.imp_b ?? 0), impA: Number(r.imp_a ?? 0), verdict: verdictOf(r) };
  });
}

export function summary(rows: Row[]) {
  const n = (v: Verdict) => rows.filter((r) => r.verdict === v).length;
  const moved = rows.filter((r) => r.verdict === "improved" || r.verdict === "declined" || r.verdict === "same").map((r) => r.change!).sort((a, b) => a - b);
  const median = moved.length ? (moved.length % 2 ? moved[(moved.length - 1) / 2] : (moved[moved.length / 2 - 1] + moved[moved.length / 2]) / 2) : null;
  const sum = (k: "clicksB" | "clicksA" | "impB" | "impA") => rows.reduce((a, r) => a + r[k], 0);
  return { improved: n("improved"), declined: n("declined"), same: n("same"), new: n("new"), gone: n("gone"), thin: n("thin"),
    median: median == null ? null : Math.round(median * 10) / 10, clicksB: sum("clicksB"), clicksA: sum("clicksA"), impB: sum("impB"), impA: sum("impA") };
}

/* ---------------------------------------------------------------- Google's own update list (Search Status Dashboard) */
export interface GoogleUpdate { id: string; name: string; start: string; end: string | null }
interface Incident { id?: string; external_desc?: string; service_name?: string; begin?: string; end?: string | null; updates?: { when?: string; status?: string; text?: string }[] }
/** Google's times are UTC; its dashboard and Search Console both count days in Pacific time */
const pacific = (iso: string | null | undefined) => { if (!iso) return ""; const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }); };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Ranking updates only. The start is the day Google says it released the update (not the preannouncement); one not
 * released yet is left out. The end is the day Google says the rollout was complete. */
export function readIncidents(list: Incident[]): GoogleUpdate[] {
  const out: GoogleUpdate[] = [];
  for (const x of list) {
    if (x.service_name !== "Ranking" || !x.external_desc) continue;
    const ups = x.updates ?? [];
    const rel = ups.find((u) => /^released\b/i.test(u.text ?? ""));
    if (!rel) continue;
    const m = /\bon (january|february|march|april|may|june|july|august|september|october|november|december) (\d{1,2}), (\d{4})/i.exec(rel.text ?? "");
    const start = m ? `${m[3]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}` : pacific(rel.when ?? x.begin);
    const done = ups.find((u) => u.status === "AVAILABLE");
    const end = pacific(done?.when ?? x.end) || null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(start)) out.push({ id: String(x.id ?? x.external_desc), name: x.external_desc.replace(/^./, (c) => c.toUpperCase()), start, end });
  }
  return out.sort((a, b) => b.start.localeCompare(a.start));
}

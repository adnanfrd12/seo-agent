import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { dfsGet, dfsGetAll, dfsPost, dfsTaskPostMany, DfsError } from "@/lib/dataforseo/client";
import { serverEnv } from "@/lib/env";
import { mergeEcho, type SerpItem } from "./reader";

/**
 * The one place that talks to DataForSEO for rankings (brief section 4). A provider has four moves: post tasks, list the
 * ready ones (free), get one result (free for 30 days) and one live call. The fake provider answers the same four moves
 * from a seeded generator so the whole module can be built and tested without spending a cent; it is refused in production.
 */
export interface PostTask {
  tag: string; keyword: string; location_code: number; language_code: string; device: "desktop" | "mobile"; os: string;
  depth: number; priority: "standard" | "priority" | "live"; resolve_poisoned: boolean;
  /** Used only by the fake provider (development), so its results page includes the tracker's own site. */
  target?: string;
}
export interface Posted { tag: string; id: string | null; status: number; message: string; cost: number }
export interface Fetched {
  status: number; cost: number; message?: string;
  result: { items?: SerpItem[]; spell?: { keyword?: string }; check_url?: string; keyword?: string; location_code?: number; language_code?: string; device?: string; pages_count?: number | null; se_results_count?: number | null } | null;
  echo: Record<string, unknown> | null;
}
export interface SerpProvider {
  name: string;
  post(clientId: string, engine: string, tasks: PostTask[], pingbackBase: string | null): Promise<Posted[]>;
  ready(clientId: string, engine: string): Promise<{ id: string; tag: string | null }[]>;
  get(clientId: string, engine: string, id: string): Promise<Fetched>;
  live(clientId: string, engine: string, task: PostTask): Promise<{ id: string; fetched: Fetched }>;
}

const path = (engine: string, tail: string) => `/serp/${engine === "bing" ? "bing" : "google"}/organic/${tail}`;

/** A signed pingback secret: the tag and task id are not secret, the route verifies this signature before trusting them. */
export function pingbackSig(tag: string): string { return createHmac("sha256", serverEnv().CRON_SECRET).update(`ort:${tag}`).digest("hex").slice(0, 32); }
export function pingbackOk(tag: string, sig: string | null): boolean {
  const a = Buffer.from(sig ?? ""), b = Buffer.from(pingbackSig(tag));
  return a.length === b.length && timingSafeEqual(a, b);
}

const body = (t: PostTask, engine: string, pingback: string | null) => ({
  keyword: t.keyword, location_code: t.location_code, language_code: t.language_code, device: t.device, os: t.os,
  depth: t.depth, priority: t.priority === "standard" ? 1 : 2, tag: t.tag,
  // sent explicitly on every Google task, never relied on as a default; never sent to Bing
  ...(engine === "google" ? { resolve_poisoned_results: t.resolve_poisoned } : {}),
  ...(pingback ? { pingback_url: `${pingback}?id=$id&tag=$tag&sig=${pingbackSig(t.tag)}` } : {}),
});


export const dataforseo: SerpProvider = {
  name: "dataforseo",
  async post(clientId, engine, tasks, pingbackBase) {
    const out: Posted[] = [];
    for (let i = 0; i < tasks.length; i += 100) {
      const part = tasks.slice(i, i + 100);
      const res = await dfsTaskPostMany(clientId, path(engine, "task_post"), part.map((t) => body(t, engine, pingbackBase)));
      // matched by the echoed tag (the check id) first, by order only when DataForSEO gave no tag back
      const byTag = new Map(res.filter((r) => r.tag).map((r) => [r.tag as string, r]));
      part.forEach((t, k) => { const r = byTag.get(t.tag) ?? (byTag.size ? undefined : res[k]); out.push({ tag: t.tag, id: r?.id ?? null, status: r?.status ?? 0, message: r?.message ?? "no answer", cost: r?.cost ?? 0 }); });
    }
    return out;
  },
  async ready(clientId, engine) {
    // tasks_ready answers with one flat list of every ready task on the account, so read the whole list (dfsGet keeps only its first row)
    const rows = await dfsGetAll(clientId, path(engine, "tasks_ready"), 30_000);
    const flat = rows.flatMap((r) => (Array.isArray((r as { items?: unknown }).items) ? ((r as { items: unknown[] }).items as Record<string, unknown>[]) : [r]));
    return flat.filter((x) => x.id).map((x) => ({ id: String(x.id), tag: typeof x.tag === "string" ? x.tag : null }));
  },
  async get(clientId, engine, id) {
    const r = await dfsGet(clientId, path(engine, `task_get/advanced/${id}`));
    const res = r.result as Fetched["result"];
    return { status: r.status, cost: 0, message: r.message, result: res, echo: mergeEcho(res, r.data) };
  },
  async live(clientId, engine, task) {
    // one attempt with a time limit under the job's own: a live call is billed once it is answered, and the caller puts the check back on failure
    const { result, cost, id, data } = await dfsPost(clientId, path(engine, "live/advanced"), body(task, engine, null), { timeoutMs: 90_000, attempts: 1 });
    const res = result as Fetched["result"];
    return { id: id ?? `live-${task.tag}`, fetched: { status: 20000, cost, result: res, echo: mergeEcho(res, data) } };
  },
};

/* ---------------------------------------------------------------- fake provider (development and tests only) */
type Stored = { task: PostTask; engine: string; cost: number };
// kept on globalThis: in development each route bundle gets its own copy of this module, and the poll must see what a server action posted
const g = globalThis as unknown as { __ortFake?: { store: Map<string, Stored>; seq: number } };
const fake = (g.__ortFake ??= { store: new Map<string, Stored>(), seq: 0 });
const store = fake.store;
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const SITES = ["alpha.com", "bravo.org", "charlie.net", "delta.io", "echo.co", "foxtrot.com", "golf.org", "hotel.net", "india.io", "juliet.co", "kilo.com", "lima.org", "mike.net", "november.io", "oscar.co", "papa.com", "quebec.org", "romeo.net", "sierra.io", "tango.co"];

/** A results page for a keyword: stable per keyword and place, a little different per device; the tracker's site (set by `fakeTargetDomain`) lands at a position derived from the keyword. */
export function fakePage(t: PostTask, engine: string): Fetched["result"] {
  const h = hash(`${t.keyword}|${t.location_code}|${t.language_code}`);
  const sites = SITES.map((s, i) => SITES[(i + h) % SITES.length]);
  const items: SerpItem[] = [];
  const target = t.target ?? "";
  const mine = target && h % 7 !== 0 ? ((h + (t.device === "mobile" ? 2 : 0)) % Math.min(t.depth, 30)) + 1 : 0; // 1 in 7 keywords is not found
  let r = 1;
  for (let i = 0; i < t.depth; i++) {
    const domain = i + 1 === mine ? target : sites[i % sites.length];
    items.push({ type: "organic", rank_group: r, rank_absolute: r + 1, domain, url: `https://${domain}/${encodeURIComponent(t.keyword.replace(/\s+/g, "-"))}`, title: `${t.keyword} · ${domain}`, is_paid: false });
    r++;
  }
  return { items, check_url: `https://www.${engine}.com/search?q=${encodeURIComponent(t.keyword)}`, keyword: t.keyword, location_code: t.location_code, language_code: t.language_code, device: t.device, pages_count: Math.ceil(t.depth / 10), se_results_count: 1_000_000 };
}
export const fakeProvider: SerpProvider = {
  name: "fake",
  async post(_c, engine, tasks) {
    return tasks.map((t) => { const id = `fake-${++fake.seq}-${hash(t.tag)}`; store.set(id, { task: t, engine, cost: 0 }); return { tag: t.tag, id, status: 20100, message: "Task Created.", cost: 0 }; });
  },
  async ready() { return [...store.entries()].map(([id, s]) => ({ id, tag: s.task.tag })); },
  async get(_c, engine, id) {
    const s = store.get(id);
    if (!s) return { status: 40401, cost: 0, result: null, echo: null };
    const per = (s.task.priority === "standard" ? 0.0006 : s.task.priority === "priority" ? 0.0012 : 0.002) * Math.max(1, Math.ceil(s.task.depth / 10)) + (engine === "google" && s.task.resolve_poisoned ? 0.0006 : 0);
    const result = fakePage(s.task, s.engine);
    return { status: 20000, cost: per, result, echo: { keyword: result!.keyword, location_code: result!.location_code, language_code: result!.language_code, device: result!.device } };
  },
  async live(c, engine, task) { const [p] = await fakeProvider.post(c, engine, [task], null); return { id: p.id!, fetched: await fakeProvider.get(c, engine, p.id!) }; },
};

export function provider(): SerpProvider {
  if (process.env.ORT_PROVIDER === "fake") {
    if (process.env.NODE_ENV === "production") throw new DfsError("The fake provider is refused in production.", "config");
    return fakeProvider;
  }
  return dataforseo;
}

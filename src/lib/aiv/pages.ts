import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { canonicalUrl, registrableDomain } from "./extract";
import { Blocked, enqueue, type Job, type Outcome } from "./queue";

/**
 * Cited page reading and the page scan (competitive research sources 2 and 3). A page is fetched once with a normal
 * browser user agent, capped at 1.5 MB, and read for what AI engines reward: headings, words, last update, whether the
 * answer sits early, figures, tables, lists and schema types. This is done from our own fetch at no cost, instead of a
 * paid DataForSEO page scan; referring domains and Google keywords are not part of it (see DECISIONS.md).
 */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const CAP = 1.5 * 1024 * 1024;
const REFETCH_DAYS = 30;
export const PAGE_TYPES = ["pricing guide", "comparison", "listicle", "service page", "FAQ", "reviews page", "location page", "guide", "other"] as const;
export type PageType = (typeof PAGE_TYPES)[number];

export interface PageRead {
  status: number; title: string | null; description: string | null; headings: { level: number; text: string }[];
  words: number; lastModified: string | null; answerEarly: boolean; hasTable: boolean; hasList: boolean; figures: number;
  schema: string[]; pageType: PageType; text: string; links: string[];
}

const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
const strip = (html: string) => decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** Reads a fetched page. Pure, so it can be tested without the network. */
export function readHtml(html: string, url: string, status = 200, lastModifiedHeader: string | null = null): PageRead {
  const body = html.replace(/<!--[\s\S]*?-->/g, "");
  const jsonLd = [...body.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const visible = body.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ").replace(/<(nav|footer|header|aside)[\s\S]*?<\/\1>/gi, " ");
  const main = /<(main|article)[\s\S]*?<\/\1>/i.exec(visible)?.[0] ?? visible;
  const text = strip(main);
  const words = text ? text.split(" ").filter((w) => /[a-z0-9]/i.test(w)).length : 0;
  const title = strip(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1] ?? "") || null;
  const meta = (name: string) => new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*>`, "i").exec(body)?.[0].match(/content=["']([^"']*)["']/i)?.[1] ?? null;
  const description = meta("description") ? decode(meta("description")!) : null;
  const headings = [...main.matchAll(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => ({ level: Number(m[1]), text: strip(m[2]) })).filter((h) => h.text).slice(0, 80);

  // schema types and dates from JSON-LD
  const schema = new Set<string>(); let ldModified: string | null = null;
  for (const raw of jsonLd) {
    try {
      const walk = (v: unknown) => {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (!v || typeof v !== "object") return;
        const o = v as Record<string, unknown>;
        const t = o["@type"]; (Array.isArray(t) ? t : [t]).forEach((x) => typeof x === "string" && schema.add(x));
        if (typeof o.dateModified === "string") ldModified ??= o.dateModified;
        Object.values(o).forEach((x) => typeof x === "object" && walk(x));
      };
      walk(JSON.parse(raw));
    } catch { /* malformed JSON-LD is skipped */ }
  }
  const dates = [meta("article:modified_time"), meta("og:updated_time"), ldModified, lastModifiedHeader].map((d) => (d ? new Date(d) : null)).filter((d): d is Date => !!d && !isNaN(d.getTime()) && d.getTime() < Date.now() + 864e5);
  const lastModified = dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))).toISOString() : null;

  // figures: prices, percentages and numbers with a unit
  const figureRe = /(\$\s?\d[\d,.]*|\d[\d,.]*\s?%|\b\d[\d,.]*\s?(?:sq\.? ?ft|feet|ft|inch(?:es)?|in\.|hours?|days?|weeks?|months?|years?|miles?|km|lbs?|kg|watts?|w\b))/gi;
  const figures = Math.min((text.match(figureRe) ?? []).length, 999);
  // answer early: a substantial paragraph with a figure inside the first third of the page text
  const firstThird = text.slice(0, Math.max(400, Math.floor(text.length / 3)));
  const paras = [...main.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => strip(m[1])).filter((p) => p.split(" ").length >= 20);
  const answerEarly = paras.some((p) => firstThird.includes(p.slice(0, 60)) && /\d/.test(p));
  const hasTable = /<table[\s>]/i.test(main);
  const hasList = [...main.matchAll(/<(ul|ol)[\s\S]*?<\/\1>/gi)].some((m) => (m[0].match(/<li[\s>]/gi) ?? []).length >= 3);
  const links = [...main.matchAll(/<a[^>]+href=["']([^"'#]+)["']/gi)].map((m) => { try { return new URL(m[1], url).toString(); } catch { return ""; } }).filter(Boolean).slice(0, 500);
  return { status, title, description, headings, words, lastModified, answerEarly, hasTable, hasList, figures, schema: [...schema].slice(0, 20), pageType: pageType(url, title, headings), text, links };
}

/** Page type from the address, title and headings (the brief's list). */
export function pageType(url: string, title: string | null, headings: { text: string }[]): PageType {
  const s = `${url} ${title ?? ""} ${headings.slice(0, 3).map((h) => h.text).join(" ")}`.toLowerCase();
  if (/\b(pric|cost|how much|rates?\b|fees?\b)/.test(s)) return "pricing guide";
  if (/\bvs\.?\b|versus|compar|alternative/.test(s)) return "comparison";
  if (/\b(best|top)\s+\d*|\b\d+\s+(best|top|ways|ideas|tips)/.test(s)) return "listicle";
  if (/\bfaqs?\b|frequently asked|questions/.test(s)) return "FAQ";
  if (/review|testimonial|rating/.test(s)) return "reviews page";
  if (/\bnear\b|locations?\b|service[- ]area|\/(city|cities|areas?)\//.test(s)) return "location page";
  if (/how to|guide|what is|tips|learn|blog\//.test(s)) return "guide";
  if (/services?\b|\/products?\//.test(s)) return "service page";
  return "other";
}

/** Fetches a page with a normal browser user agent, reading at most 1.5 MB. */
export async function fetchPage(url: string): Promise<{ status: number; html: string; lastModified: string | null }> {
  const res = await fetch(url, { headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" }, redirect: "follow", signal: AbortSignal.timeout(25_000), cache: "no-store" });
  const type = res.headers.get("content-type") ?? "";
  if (!/html|xml/i.test(type)) return { status: res.status, html: "", lastModified: null };
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  if (reader) {
    while (size < CAP) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); size += value.length; }
    await reader.cancel().catch(() => {});
  }
  const buf = new Uint8Array(Math.min(size, CAP)); let o = 0;
  for (const c of chunks) { const part = c.subarray(0, Math.min(c.length, buf.length - o)); buf.set(part, o); o += part.length; if (o >= buf.length) break; }
  return { status: res.status, html: new TextDecoder("utf-8").decode(buf), lastModified: res.headers.get("last-modified") };
}

/** The page_fetch and page_scan job: read one page and store what it says. Free, so it never touches the budget. */
export async function pageScan(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const url = String(job.payload.url ?? "");
  if (!job.brand_id || !/^https?:\/\//i.test(url)) throw new Blocked("No page address to read.");
  const { data: b } = await admin.from("aiv_brands").select("brand_name, brand_variants, domain").eq("id", job.brand_id).maybeSingle();
  if (!b) throw new Blocked("The brand no longer exists.");
  const role = String(job.payload.role ?? "cited");
  let read: PageRead | null = null; let fetchError: string | null = null; let status = 0;
  try {
    const got = await fetchPage(url);
    status = got.status;
    if (got.status >= 400) fetchError = got.status === 403 || got.status === 429 ? `The site refused to be read (${got.status}).` : `The page answered ${got.status}.`;
    else if (!got.html) fetchError = "The address is not a web page.";
    else read = readHtml(got.html, url, got.status, got.lastModified);
  } catch (e) {
    fetchError = e instanceof Error && /timeout|abort/i.test(e.name + e.message) ? "The page took too long to answer." : "The page could not be reached.";
  }
  const names = [b.brand_name as string, ...((b.brand_variants as string[]) ?? [])].filter(Boolean).map((n) => n.toLowerCase());
  const ownDomain = b.domain ? registrableDomain(String(b.domain)) : null;
  const lower = read?.text.toLowerCase() ?? "";
  const domain = registrableDomain(url);
  const row = {
    client_id: job.client_id, brand_id: job.brand_id, url: canonicalUrl(url) ?? url, http_status: status || null,
    title: read?.title ?? null, meta_description: read?.description ?? null,
    mentions_brand: read ? names.some((n) => n && lower.includes(n)) : null,
    links_brand: read && ownDomain ? read.links.some((l) => registrableDomain(l) === ownDomain) : null,
    category: role === "owned" || (ownDomain && domain === ownDomain) ? "owned" : role === "competitor" ? "competitor" : null,
    page_type: read?.pageType ?? null, word_count: read?.words ?? null, headings: read?.headings ?? null,
    last_modified: read?.lastModified ?? null, answer_early: read?.answerEarly ?? null, has_table: read?.hasTable ?? null,
    has_list: read?.hasList ?? null, figures: read?.figures ?? null, schema_types: read?.schema ?? null,
    fetch_error: fetchError, fetched_at: new Date().toISOString(), scanned_at: read ? new Date().toISOString() : null,
  };
  const { error } = await admin.from("aiv_citation_pages").upsert(row, { onConflict: "brand_id,url" });
  if (error) throw new Error(`Couldn't store the page: ${error.message}`);
  return { cost: 0 };
}

/** Queues a read for pages that were never read or were read more than 30 days ago. Returns how many were queued. */
export async function queuePageReads(admin: SupabaseClient, clientId: string, brandId: string, pages: { url: string; role: "competitor" | "owned" | "cited" }[], force = false): Promise<number> {
  if (!pages.length) return 0;
  const urls = [...new Set(pages.map((p) => canonicalUrl(p.url) ?? p.url))];
  const fresh = new Set<string>();
  if (!force) {
    for (let i = 0; i < urls.length; i += 200) {
      const { data } = await admin.from("aiv_citation_pages").select("url, fetched_at").eq("brand_id", brandId).in("url", urls.slice(i, i + 200));
      for (const r of data ?? []) if (r.fetched_at && Date.now() - new Date(r.fetched_at as string).getTime() < REFETCH_DAYS * 864e5) fresh.add(r.url as string);
    }
  }
  const stamp = force ? new Date().toISOString().slice(0, 16) : new Date().toISOString().slice(0, 10);
  const seen = new Set<string>();
  const jobs = pages.flatMap((p) => {
    const u = canonicalUrl(p.url) ?? p.url;
    if (fresh.has(u) || seen.has(u)) return [];
    seen.add(u);
    return [{ client_id: clientId, brand_id: brandId, kind: "page_scan", payload: { url: p.url, role: p.role }, idempotency_key: `page:${brandId}:${u}:${stamp}`, max_attempts: 2, timeout_seconds: 60 }];
  });
  return enqueue(admin, jobs);
}

/** Nightly: newly cited pages of the last 30 days, up to 300 per brand. */
export async function enqueueCitedPageReads(admin: SupabaseClient): Promise<number> {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const { data: brands } = await admin.from("aiv_brands").select("id, client_id").eq("is_active", true).is("deleted_at", null).limit(500);
  let n = 0;
  for (const b of brands ?? []) {
    const { data: runs } = await admin.from("aiv_runs").select("id").eq("brand_id", b.id).gte("run_at", since).limit(5000);
    const ids = (runs ?? []).map((r) => r.id as string);
    const urls = new Map<string, boolean>();
    for (let i = 0; i < ids.length && urls.size < 300; i += 250) {
      const { data } = await admin.from("aiv_run_citations").select("url, is_owned").in("run_id", ids.slice(i, i + 250)).limit(5000);
      for (const c of data ?? []) if (urls.size < 300) urls.set(c.url as string, !!c.is_owned);
    }
    n += await queuePageReads(admin, b.client_id as string, b.id as string, [...urls].map(([url, owned]) => ({ url, role: owned ? "owned" : "cited" })));
  }
  return n;
}

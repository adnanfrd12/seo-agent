import { brandStats, dayList, domainStats, fanoutStats, gaps, kpis, series, type BrandRow, type CiteRow, type FanRow, type Kpis, type RunRow } from "@/lib/aiv/metrics";
import { registrableDomain } from "@/lib/aiv/extract";
import type { ReportData } from "@/lib/aiv/report";

/** Deterministic made-up runs for the dev preview, pushed through the real metric functions. */
export function synthetic(): ReportData {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const engines = ["chatgpt", "claude", "aio", "aim", "chatgpt_search"];
  const prompts = ["best sample product near me", "sample service cost", "top sample providers", "sample vs alternative", "how to choose a sample provider", "is a sample worth it"];
  const rivals = ["Rival One", "Rival Two", "Rival Three", "Rival Four"];
  const own = "Sample Brand";
  const today = Date.now();
  const runs: RunRow[] = [], brands: BrandRow[] = [], cites: CiteRow[] = [], fans: FanRow[] = [];
  let n = 0;
  for (let dback = 0; dback < 60; dback += 5) {
    const at = new Date(today - dback * 864e5).toISOString();
    const batch = `b${dback}`;
    prompts.forEach((p, pi) => engines.forEach((e) => {
      const id = `r${n++}`;
      const named = rnd() < 0.55;
      const order = [own, ...rivals].sort(() => rnd() - 0.5).filter((b) => b === own ? named : rnd() < 0.6);
      const position = named ? order.indexOf(own) + 1 : null;
      runs.push({ id, prompt_id: `p${pi}`, engine: e, run_at: at, batch_id: batch, detected: named, mention_count: named ? 1 + Math.floor(rnd() * 2) : 0, position, in_top3: !!position && position <= 3, owned_citation: named && rnd() < 0.4, sentiment: named ? (rnd() < 0.7 ? "positive" : "neutral") : null, searched: e !== "chatgpt", cost: 0.01 });
      order.forEach((b, i) => brands.push({ run_id: id, brand_name: b, domain: b === own ? "samplebrand.example" : `${b.toLowerCase().replace(/ /g, "")}.example`, position: i + 1, mention_count: 1, is_own: b === own, sentiment: rnd() < 0.7 ? "positive" : "neutral" }));
      ["samplebrand.example", "reviews-sample.example", "reddit.com", "yelp.com", "en.wikipedia.org"].filter(() => rnd() < 0.5).forEach((dom, ci) => cites.push({ run_id: id, url: `https://${dom}/page-${pi}-${ci}`, canonical_url: `https://${dom}/page-${pi}-${ci}`, domain: dom, title: `Sample page ${pi}-${ci}`, is_owned: dom === "samplebrand.example", near_brand_mention: rnd() < 0.5 }));
      if (e !== "chatgpt") fans.push({ run_id: id, query: `${p} reviews`, probed_domain: rnd() < 0.3 ? "samplebrand.example" : null });
    }));
  }
  const days = dayList(new Date(today - 89 * 864e5).toISOString().slice(0, 10), new Date(today).toISOString().slice(0, 10));
  const k = kpis(runs, brands, cites);
  const keys = Object.keys(k) as (keyof Kpis)[];
  const seriesKpi = Object.fromEntries(keys.map((key) => [key, series(runs, brands, cites, key, days)]));
  const stats = brandStats(runs, brands, cites, own);
  const seriesBrands = stats.map((s) => ({ name: s.name, isOwn: s.isOwn, series: Object.fromEntries(["visibility", "detection", "top3", "position", "mentions", "sov"].map((m) => [m, days.map((_, i) => (i % 3 ? null : (m === "position" ? 1 + rnd() * 3 : m === "mentions" ? Math.round(rnd() * 20) : 20 + rnd() * 60)))])) }));
  const byEngine = Object.fromEntries(keys.map((key) => [key, engines.map((e) => { const r = runs.filter((x) => x.engine === e); const ids = new Set(r.map((x) => x.id)); const v = kpis(r, brands.filter((b) => ids.has(b.run_id)), cites.filter((c) => ids.has(c.run_id)))[key]; return { engine: e, value: v == null ? null : Number(v) }; })]));
  const dom = domainStats(cites, runs, brands, "samplebrand.example", new Set(rivals.map((r) => registrableDomain(`${r.toLowerCase().replace(/ /g, "")}.example`)).filter((x): x is string => !!x)));
  const promptMap = new Map(prompts.map((p, i) => [`p${i}`, p]));
  const fs = fanoutStats(runs, fans);
  return {
    meta: { tracker: null, trackerName: "Sample tracker", engines: 5, enginesTotal: 11, prompts: prompts.length, snapshots: 12, answers: runs.length, updated: "Dec 14, 09:30", ownName: own, ownDomain: "samplebrand.example", notShown: { prompts: 2, answers: 3, byEngine: { aio: 2, aim: 1 } } },
    options: { topics: [{ id: "t1", name: "Sample topic" }], tags: [{ id: "g1", name: "Local" }], lists: [{ id: "l1", name: "Sample list" }], regions: ["United States", "Ohio"] },
    days: days.map((d) => d.slice(5)), kpis: k, prev: { ...k, visibility: k.visibility - 2, detection: k.detection + 1, position: (k.position ?? 3) + 0.2 }, seriesKpi, seriesBrands,
    months: ["Oct 2026", "Nov 2026", "Dec 2026"], monthKpi: Object.fromEntries(keys.map((key) => [key, [0, 1, 2].map(() => (key === "position" ? 1 + rnd() * 3 : 10 + rnd() * 50))])),
    monthBrands: seriesBrands.map((b) => ({ ...b, series: Object.fromEntries(Object.keys(b.series).map((m) => [m, [0, 1, 2].map(() => (m === "position" ? 1 + rnd() * 3 : 10 + rnd() * 50))])) })),
    byEngine,
    prompts: prompts.map((text, i) => ({ id: `p${i}`, text, trackerId: "t", aiVolume: 400 - i * 50, googleVolume: 2900 - i * 300, runs: 60, visibility: 30 + i * 8, position: 1.5 + i * 0.4, sentiment: 60 + i * 5, citations: 10 + i, perEngine: Object.fromEntries(engines.map((e) => [e, rnd() < 0.7 ? 1 + rnd() * 4 : null])), costPerRun: 0.07, every: 7, history: runs.filter((r) => r.prompt_id === `p${i}`).slice(0, 8).map((r) => ({ engine: r.engine, at: r.run_at, position: r.position, detected: r.detected, cost: r.cost })) })),
    brands: stats.map((b, i) => ({ ...b, status: b.isOwn ? "you" as const : i < 3 ? "confirmed" as const : "suggested" as const })), gaps: gaps(runs, brands, promptMap).slice(0, 12), bubbles: stats.map((s) => ({ name: s.name, x: s.visibility, y: s.position ?? 3, z: s.mentions, me: s.isOwn })),
    domains: dom, urls: [...new Map(cites.map((c) => [c.canonical_url, { url: c.canonical_url, title: c.title, domain: c.domain, prompts: 2, brands: [own, "Rival One"], engines: ["chatgpt", "claude"], names: c.near_brand_mention, links: c.is_owned, citations: 3 }])).values()].slice(0, 40),
    citationsByDay: days.map((d) => ({ date: d.slice(5), ...Object.fromEntries(dom.slice(0, 5).map((x) => [x.domain, Math.round(rnd() * 6)])) })), topDomains: dom.slice(0, 5).map((x) => x.domain),
    typeMix: [...dom.reduce((m, x) => m.set(x.type, (m.get(x.type) ?? 0) + x.citations), new Map<string, number>())].map(([type, count]) => ({ type, count })),
    citeTotals: { total: cites.length, urls: new Set(cites.map((c) => c.canonical_url)).size, domains: new Set(cites.map((c) => c.domain)).size, brands: 5, rate: 38, ownedShare: 21 },
    sentiment: { byBrand: stats.slice(0, 5).flatMap((s) => engines.slice(0, 3).map((e) => ({ brand: s.name, engine: e, score: 55 + rnd() * 40, positive: 8, neutral: 3, negative: 1, mentions: 12 }))), split: { positive: 70, neutral: 25, negative: 5 }, positive: [{ phrase: "reliable", count: 9 }, { phrase: "friendly staff", count: 6 }], negative: [{ phrase: "pricey", count: 3 }], byDay: days.map((d) => ({ date: d.slice(5), score: 60 + rnd() * 25 })) },
    fanouts: { ...fs, byPrompt: [], weekly: ["11-02", "11-09", "11-16", "11-23", "11-30", "12-07"].map((w) => ({ week: w, ...Object.fromEntries(engines.slice(1).map((e) => [e, Math.round(rnd() * 30)])) })), table: prompts.map((p) => ({ query: `${p} reviews`, fanouts: 9, detection: 55, rank: 2.1 })), probed: [{ domain: "samplebrand.example", owned: true, appearances: 14, engines: ["claude"] }, { domain: "rivalone.example", owned: false, appearances: 9, engines: ["claude"] }] },
    traffic: { connected: true, sessions: 321, share: 3.1, users: 280, engaged: 240, keyEvents: 38, allSessions: 10300, rows: [{ source: "ChatGPT", engine: "chatgpt", sessions: 180, users: 150, engaged: 130, keyEvents: 20 }, { source: "Perplexity", engine: "perplexity", sessions: 90, users: 80, engaged: 70, keyEvents: 12 }, { source: "Gemini", engine: "gemini", sessions: 51, users: 50, engaged: 40, keyEvents: 6 }], byDay: days.map((d) => ({ date: d.slice(5), ChatGPT: Math.round(rnd() * 4), Perplexity: Math.round(rnd() * 3), Gemini: Math.round(rnd() * 2) })) },
    recs: [{ priority: "High", what: "Win the prompt “sample service cost” on Claude", why: "Rival One is named there and your brand is not.", href: "/ai-visibility#competitors", label: "See the gap table" }, { priority: "Medium", what: "Get listed on reviews-sample.example", why: "Engines cite it most for your prompts.", href: "/ai-visibility#citations", label: "See cited sources" }, { priority: "Low", what: "Connect Gemini, Perplexity", why: "Engines that are not connected are left out.", href: "/integrations", label: "Open integrations" }],
  };
}

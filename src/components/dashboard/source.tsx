"use client";

import { createContext, useContext } from "react";
import { usePathname } from "next/navigation";
import { sourceText, type SourceKind } from "@/lib/source-name";
import { cn } from "@/lib/utils";

/**
 * Data source attribution. A page (or a section of one) says where its data comes from once with
 * <SourceScope>; every card, chart and tile inside then ends with a small "Source: …" line. A card whose data
 * comes from somewhere else, or that is calculated, estimated or written by AI, passes its own `source` / `kind`;
 * `source={false}` hides the line (settings and how-to cards that show no data).
 */
type Scope = { src: string | readonly string[]; kind?: SourceKind } | null;
const Ctx = createContext<Scope>(null);

/** A source code ("ga4"), several ("gsc+ga4" or ["gsc", "ga4"]), false to hide, or undefined to use the page's. */
export type SourceProp = string | readonly string[] | false | null | undefined;

export function SourceScope({ src, kind, children }: { src: string | readonly string[] | null; kind?: SourceKind; children: React.ReactNode }) {
  return <Ctx.Provider value={src && src.length ? { src, kind } : null}>{children}</Ctx.Provider>;
}

/** The small, subtle "Source: …" line at the bottom of a card. */
export function SourceNote({ src, kind, className }: { src?: SourceProp; kind?: SourceKind; className?: string }) {
  const scope = useContext(Ctx);
  if (src === false || src === null) return null;
  const s = src ?? scope?.src;
  if (!s || !s.length) return null;
  const k = kind ?? (src !== undefined ? "api" : scope?.kind) ?? "api";
  const t = sourceText(s, k);
  return (
    <p data-source={k} title={t.hint} className={cn("mt-3 text-[11px] leading-snug text-faint", className)}>
      {t.text}
    </p>
  );
}

/**
 * The source of each screen's data, by route, so every card on a screen is attributed even where the page
 * itself doesn't say. Cards that combine providers, or are calculated, estimated or written by AI, say so
 * themselves (they override this). Screens not listed here show no line unless a card passes its own.
 */
const ROUTES: [prefix: string, src: string, kind?: SourceKind][] = [
  ["/analytics", "ga4"], ["/search-console", "gsc"], ["/bing", "bing"], ["/clarity", "clarity"], ["/business-profile", "gbp"],
  ["/backlinks", "dfs"], ["/local-seo", "dfs"], ["/organic-keywords", "dfs"], ["/rank-tracking", "dfs"], ["/reviews", "dfs"],
  ["/site-audit", "dfs"], ["/technical-seo", "dfs"], ["/keyword-research", "dfs"], ["/competitors", "dfs"], ["/toolkit/seo-disavow", "dfs"],
  ["/seosignalx", "seosignalx"], ["/fan-out-queries", "claude+dfs", "ai"], ["/security-audit", "crawl", "calc"],
  // SEO Toolkit: each tool names the services it calls (lib/toolkit/tools.ts)
  ["/toolkit/seo-page", "crawl+gsc+dfs", "calc"], ["/toolkit/seo-content", "crawl+claude", "ai"], ["/toolkit/seo-content-brief", "dfs+claude", "ai"],
  ["/toolkit/seo-cluster", "dfs+gsc", "calc"], ["/toolkit/seo-sxo", "dfs", "calc"], ["/toolkit/seo-competitor-pages", "dfs+claude", "ai"],
  ["/toolkit/seo-drift", "crawl", "calc"], ["/toolkit/seo-agentic", "crawl", "calc"], ["/toolkit/seo-images", "crawl"], ["/toolkit/seo-hreflang", "crawl"],
  ["/toolkit/seo-ecommerce", "crawl"], ["/toolkit/seo-programmatic", "wordpress+crawl", "calc"], ["/toolkit/seo-image-gen", "gemini", "ai"],
];

export function RouteSourceScope({ children }: { children: React.ReactNode }) {
  const path = usePathname() ?? "";
  const hit = ROUTES.find(([p]) => path === p || path.startsWith(`${p}/`));
  return <SourceScope src={hit?.[1] ?? null} kind={hit?.[2]}>{children}</SourceScope>;
}

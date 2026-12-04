import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { Panel } from "@/components/charts/ai-charts";
import { TrendChart, type TrendPoint } from "@/components/charts/trend-chart";
import { StatCard } from "@/components/dashboard/kpi-card";
import { postFacts } from "@/components/gbp/posts-table";
import { getSession } from "@/lib/analytics/client-context";
import { fmtInt } from "@/lib/analytics/format";
import { shiftDays, todayIn } from "@/lib/analytics/range";
import { derived, loadDaily, type DailyCol, type DayTotals } from "@/lib/google/gbp-view";
import { loadAreaIndex, loadGbpPost, loadGbpPosts, nice, postArea, postTitle, safeUrl, type GbpPostFull } from "@/lib/google/gbp-posts-view";
import { createClient } from "@/lib/supabase/server";
import { siteDomain } from "@/lib/technical/security";
import { cn } from "@/lib/utils";

const WINDOW = 14; // days before and after the post
const day = (d: string | null) => (d ? new Date(d.length === 10 ? `${d}T00:00:00Z` : d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const chip = "rounded-md bg-surface-muted px-2 py-1 text-[13px]";
const btn = "inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium hover:bg-surface-muted";

type Metric = { key: string; label: string };
const METRICS: Metric[] = [
  { key: "impressions", label: "Profile views" }, { key: "website_clicks", label: "Website clicks" },
  { key: "call_clicks", label: "Calls" }, { key: "direction_requests", label: "Direction requests" },
];
const val = (t: DayTotals | undefined, k: string) => (k in derived(t) ? derived(t)[k as keyof ReturnType<typeof derived>] : t?.[k as DailyCol] ?? 0);

function change(before: number, after: number) {
  if (!before && !after) return { text: "no data", tone: undefined };
  if (!before) return { text: "new activity", tone: "good" as const };
  const pct = ((after - before) / before) * 100;
  return { text: `${pct >= 0 ? "+" : ""}${pct.toFixed(0)}% vs ${WINDOW} days before (${fmtInt(before)})`, tone: pct > 5 ? "good" as const : pct < -5 ? "bad" as const : undefined };
}

export default async function GbpPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { client } = await getSession();
  if (!client) return null;
  const supabase = await createClient();
  const post = await loadGbpPost(supabase, client.id, decodeURIComponent(id));
  if (!post) notFound();

  const today = todayIn(client.timezone);
  const d0 = post.postedAt?.slice(0, 10) ?? null;
  const start = d0 ? shiftDays(d0, -WINDOW) : null, endRaw = d0 ? shiftDays(d0, WINDOW - 1) : null;
  const end = endRaw && endRaw > today ? today : endRaw;
  const host = await siteDomain(supabase, client.id).catch(() => null);
  const [idx, daily, all] = await Promise.all([
    loadAreaIndex(supabase, client.id, host),
    start && end && post.resourceId ? loadDaily(supabase, [post.resourceId], start, end) : Promise.resolve(new Map<string, DayTotals>()),
    loadGbpPosts(supabase, client.id, post.resourceId ? [post.resourceId] : null),
  ]);
  const area = postArea(post, idx);
  const facts = postFacts(post, idx).filter((f) => f.value);

  // landing page of the button on the client's site: GA4 views / sessions / key events before vs after
  const landing = area.link && area.link.kind !== "other" ? area.link.path : null;
  let ga4: { before: Record<string, number>; after: Record<string, number>; series: TrendPoint[] } | null = null;
  if (landing && start && end && d0) {
    const { data } = await supabase.from("ga4_page_metrics").select("metric_date, page_path, views, sessions, key_events, is_landing")
      .eq("client_id", client.id).gte("metric_date", start).lte("metric_date", end).limit(20000);
    const norm = (p: string) => p.split("?")[0].replace(/\/+$/, "") || "/";
    const rows = (data ?? []).filter((r) => norm(String(r.page_path)) === landing);
    if (rows.length) {
      const sum = (from: string, to: string) => rows.filter((r) => r.metric_date >= from && r.metric_date <= to).reduce((a, r) => ({
        views: a.views + (r.is_landing ? 0 : Number(r.views)), sessions: a.sessions + (r.is_landing ? Number(r.sessions) : 0), key_events: a.key_events + (r.is_landing ? Number(r.key_events) : 0),
      }), { views: 0, sessions: 0, key_events: 0 });
      const byDay = new Map<string, number>();
      for (const r of rows) if (!r.is_landing) byDay.set(r.metric_date, (byDay.get(r.metric_date) ?? 0) + Number(r.views));
      const series: TrendPoint[] = [];
      for (let d = start; d <= end; d = shiftDays(d, 1)) series.push({ date: d, value: byDay.get(d) ?? 0, previous: null });
      ga4 = { before: sum(start, shiftDays(d0, -1)), after: sum(d0, end), series };
    }
  }

  const dates: string[] = [];
  if (start && end) for (let d = start; d <= end && dates.length < 60; d = shiftDays(d, 1)) dates.push(d);
  const series = (k: string): TrendPoint[] => dates.map((d) => ({ date: d, value: val(daily.get(d), k), previous: null }));
  const total = (k: string, from: string, to: string) => dates.filter((d) => d >= from && d <= to).reduce((a, d) => a + Number(val(daily.get(d), k)), 0);
  const afterDays = d0 && end ? dates.filter((d) => d >= d0).length : 0;

  // newer / older post of the same location
  const pos = all.posts.findIndex((p) => p.id === post.id);
  const newer: GbpPostFull | undefined = pos > 0 ? all.posts[pos - 1] : undefined;
  const older: GbpPostFull | undefined = pos >= 0 ? all.posts[pos + 1] : undefined;
  const href = (p: GbpPostFull) => `/business-profile/posts/${encodeURIComponent(p.id)}`;
  const media = post.media.filter((m) => safeUrl(m.url) || safeUrl(m.thumbnail));

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link href="/business-profile" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground"><ArrowLeft className="size-4" aria-hidden /> Google Business Profile</Link>
        <div className="flex gap-2">
          {newer && <Link href={href(newer)} className={btn}><ChevronLeft className="size-3.5" aria-hidden /> Newer post</Link>}
          {older && <Link href={href(older)} className={btn}>Older post <ChevronRight className="size-3.5" aria-hidden /></Link>}
        </div>
      </div>

      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-4xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Business Profile post</p>
          <h1 className="mt-0.5 text-2xl font-semibold tracking-[-0.015em]">{postTitle(post)}</h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-secondary">
            <span>Published {day(post.postedAt)}{post.updatedAt && post.updatedAt.slice(0, 10) !== d0 ? ` · updated ${day(post.updatedAt)}` : ""}</span>
            {post.topic && <span className="rounded-md bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-secondary">{nice(post.topic)}</span>}
            {post.state && <span className={cn("rounded-md px-2 py-0.5 text-[11px] font-medium", post.state === "LIVE" ? "bg-positive/10 text-positive" : "bg-negative/10 text-negative")}>{nice(post.state)}</span>}
            <span className="rounded-md bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-secondary">Source: {post.source === "google" ? "Google Business Profile" : "DataForSEO (public listing)"}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {safeUrl(post.searchUrl) && <a href={safeUrl(post.searchUrl)!} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-accent-foreground hover:opacity-90">View on Google <ExternalLink className="size-3.5" aria-hidden /></a>}
          {safeUrl(post.ctaUrl) && <a href={safeUrl(post.ctaUrl)!} target="_blank" rel="noopener noreferrer" className={btn}>{nice(post.ctaType) ?? "Button link"} <ExternalLink className="size-3.5" aria-hidden /></a>}
        </div>
      </header>

      <section aria-label="Profile activity around the post" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {METRICS.map((m) => {
          if (!d0 || !start || !daily.size) return <StatCard key={m.key} label={m.label} value="—" sub={post.resourceId ? "No profile data for these dates" : "Needs the direct Google connection"} />;
          const after = total(m.key, d0, end!), before = total(m.key, start, shiftDays(d0, -1));
          const c = change(before, after);
          return <StatCard key={m.key} label={`${m.label} · ${afterDays} days after`} value={fmtInt(after)} sub={c.text} tone={c.tone} />;
        })}
      </section>
      <p className="mt-2 text-xs text-muted">Google doesn&apos;t report views or clicks per post (its post insights API was retired), so these are the whole profile&apos;s numbers in the {WINDOW} days after the post compared with the {WINDOW} days before. Other posts, reviews and seasons affect them too.</p>

      {daily.size > 0 && d0 && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <TrendChart title="Profile views around the post" seriesLabel="Profile views" data={series("impressions")} marker={{ from: d0, label: "After the post" }} />
          <TrendChart title="Website clicks, calls and directions" seriesLabel="Actions" marker={{ from: d0, label: "After the post" }}
            data={dates.map((d) => ({ date: d, value: Number(val(daily.get(d), "website_clicks")) + Number(val(daily.get(d), "call_clicks")) + Number(val(daily.get(d), "direction_requests")), previous: null }))} />
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Panel title="Post" sub={media.length ? `${media.length} photo${media.length === 1 ? "" : "s"} / video${media.length === 1 ? "" : "s"}` : "No photo"} className="lg:col-span-2">
          <div className="space-y-4">
            {media.length > 0 && (
              <div className={cn("grid gap-2", media.length > 1 && "grid-cols-2 sm:grid-cols-3")}>
                {media.map((m, i) => (
                  <a key={i} href={safeUrl(m.url) ?? safeUrl(m.thumbnail)!} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border border-hairline bg-surface-muted">
                    {/* eslint-disable-next-line @next/next/no-img-element -- Google-hosted post media */}
                    <img src={safeUrl(m.thumbnail) ?? safeUrl(m.url)!} alt="" loading="lazy" referrerPolicy="no-referrer" className={cn("w-full object-cover", media.length > 1 ? "aspect-square" : "aspect-[16/9]")} />
                  </a>
                ))}
              </div>
            )}
            <p className="whitespace-pre-line text-sm leading-relaxed">{post.summary ?? "(no text)"}</p>
          </div>
        </Panel>
        <Panel title="Details" sub="Everything Google returned for this post">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
            {facts.map((f, i) => (
              <div key={`${f.label}-${i}`} className="contents">
                <dt className="text-muted">{f.label}</dt>
                <dd className="[overflow-wrap:anywhere]">{f.href ? <a href={f.href} target={/^https?:/.test(f.href) ? "_blank" : undefined} rel="noopener noreferrer" className="font-medium underline decoration-border-strong underline-offset-2 hover:decoration-foreground">{f.value}</a> : f.value}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Area targeted" source={["gbp", "crawl"]} kind="calc" sub="Places from your blog posts found in the text, and the area of the linked post">
          {![...area.neighbourhoods, ...area.cities, ...area.zips, ...area.landmarks, ...area.crossings].length ? <p className="text-sm text-muted">No neighbourhood, landmark or ZIP named in this post.</p> : (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
              {([["Neighbourhood", area.neighbourhoods], ["City", area.cities], ["ZIP", area.zips], ["Landmarks", area.landmarks], ["Road crossings", area.crossings]] as const).map(([l, xs]) => (
                <div key={l} className="contents"><dt className="text-muted">{l}</dt><dd className="flex flex-wrap gap-1.5">{xs.length ? xs.map((x) => <span key={x} className={chip}>{x}</span>) : "—"}</dd></div>
              ))}
            </dl>
          )}
        </Panel>
        <Panel title="Where the button leads" source="ga4" sub={landing ? `GA4 for ${landing}, ${WINDOW} days before and after` : undefined}>
          <div className="space-y-3 text-[13px]">
            {!area.link ? <p className="text-muted">This post has no button link.</p> : (
              <p><span className="text-muted">Linking to: </span>{area.link.href ? <a href={area.link.href} target={area.link.kind === "blog" ? undefined : "_blank"} rel="noopener noreferrer" className="font-medium underline decoration-border-strong underline-offset-2 hover:decoration-foreground">{area.link.label}</a> : area.link.label}</p>
            )}
            {area.link?.kind === "other" && <p className="text-muted">It leads to another site, so there is no website data for it.</p>}
            {landing && !ga4 && <p className="text-muted">No GA4 page data for this page around the post date.</p>}
            {ga4 && (
              <div className="grid grid-cols-3 gap-2">
                {([["Page views", "views"], ["Entrances", "sessions"], ["Key events", "key_events"]] as const).map(([l, k]) => {
                  const c = change(ga4!.before[k], ga4!.after[k]);
                  return (
                    <div key={k} className="rounded-lg border border-hairline p-2.5">
                      <p className="text-xs text-muted">{l}</p>
                      <p className="text-lg font-semibold tabular-nums">{fmtInt(ga4!.after[k])}</p>
                      <p className={cn("text-[11px]", c.tone === "good" ? "text-positive" : c.tone === "bad" ? "text-negative" : "text-muted")}>{c.text.replace(` vs ${WINDOW} days before`, " vs before")}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Panel>
      </div>
      {ga4 && d0 && (
        <div className="mt-4"><TrendChart title={`Page views of ${landing}`} source="GA4" seriesLabel="Page views" data={ga4.series} marker={{ from: d0, label: "After the post" }} /></div>
      )}
    </>
  );
}

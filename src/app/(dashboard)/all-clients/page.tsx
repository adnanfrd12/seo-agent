import { PageHeader } from "@/components/dashboard/page-header";
import { PortfolioView } from "@/components/portfolio/portfolio-view";
import { getSession } from "@/lib/analytics/client-context";
import { shiftDays, todayIn } from "@/lib/analytics/range";
import { first, type SearchParams } from "@/lib/analytics/url";
import { memo } from "@/lib/memo";
import { loadPortfolio } from "@/lib/portfolio/data";
import { RANGES, SOURCE_DEFAULTS, SOURCE_IDS, type CompareMode, type SourceId } from "@/lib/portfolio/metrics";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata = { title: "All clients" };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Every client of the active organization on one page, from the data already stored (free): one source at a time,
 * a card per client with its totals, the change against the comparison period and a daily chart. Opening a card
 * switches to that client.
 */
export default async function AllClientsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { client, clients, organization } = await getSession();
  if (!client) return null;
  const sp = await searchParams;
  const source: SourceId = (SOURCE_IDS as readonly string[]).includes(first(sp.src) ?? "") ? (first(sp.src) as SourceId) : "gsc";
  const cmp = first(sp.compare);
  const mode: CompareMode = cmp === "year" ? "year" : cmp === "none" ? "none" : "previous";

  // the latest complete day in the organization's time zone (today's data is never complete)
  const tz = client.timezone ?? "UTC";
  const last = shiftDays(todayIn(tz), -1);
  // each tab has its own default period (Business Profile: a year)
  const rangeKey = first(sp.range) ?? SOURCE_DEFAULTS[source].range;
  let start: string, end: string;
  const cs = first(sp.start), ce = first(sp.end);
  if (rangeKey === "custom" && cs && ce && ISO.test(cs) && ISO.test(ce) && cs <= ce) {
    end = ce > last ? last : ce;
    start = cs > end ? end : cs;
    // at most a year on one screen
    if (Date.parse(end) - Date.parse(start) > 366 * 86_400_000) start = shiftDays(end, -365);
  } else {
    const days = RANGES.find((r) => r.key === rangeKey)?.days ?? Number(SOURCE_DEFAULTS[source].range);
    end = last;
    start = shiftDays(last, -(days - 1));
  }

  // the active organization's clients this user can open
  const mine = clients.filter((c) => c.organizationId === client.organizationId).map((c) => ({ id: c.id, name: c.name }));
  // the client list is part of the key: two users of one organization can see different clients
  const key = `portfolio|${source}|${start}|${end}|${mode}|${mine.map((c) => c.id).join(",")}`;
  let data: Awaited<ReturnType<typeof loadPortfolio>> | null = null;
  try {
    data = await memo(key, 180_000, () => loadPortfolio(createAdminClient(), mine, source, start, end, mode));
  } catch {
    data = null;
  }

  return (
    <>
      <PageHeader title="All clients" description={`Every client of ${organization?.name ?? "this organization"} side by side, from the data already synced. Open a card to switch to that client.`} />
      {data ? (
        // keyed by tab: each tab starts on its own grouping
        <PortfolioView key={source} source={source} series={data.series} start={start} end={end} mode={mode}
          rangeKey={RANGES.some((r) => r.key === rangeKey) ? rangeKey : "custom"} activeClientId={client.id} />
      ) : (
        <p role="alert" className="rounded-lg bg-negative-soft p-3 text-sm text-negative">Could not load the clients&apos; data. Please try again.</p>
      )}
    </>
  );
}

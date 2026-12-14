import { ResearchTable, type Fact } from "@/components/research/research-table";
import { nice, postArea, postImage, postTitle, safeUrl, schedule, type AreaIndex, type GbpPostFull } from "@/lib/google/gbp-posts-view";

const METRIC: Record<string, string> = { LOCAL_POST_VIEWS_SEARCH: "Views on Search", LOCAL_POST_ACTIONS_CALL_TO_ACTION: "Button clicks" };
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Everything known about a post, as the "View full description" table (also used on the post page). */
export function postFacts(p: GbpPostFull, idx: AreaIndex): Fact[] {
  const a = postArea(p, idx);
  const offer = p.offer ?? {};
  return [
    { label: "Type", value: nice(p.topic) ?? "" },
    { label: "Status", value: nice(p.state) ?? "" },
    { label: "Published", value: p.postedAt?.slice(0, 10) ?? "" },
    { label: "Updated", value: p.updatedAt && p.updatedAt.slice(0, 10) !== p.postedAt?.slice(0, 10) ? p.updatedAt.slice(0, 10) : "" },
    { label: "Neighbourhood", value: a.neighbourhoods.join(", ") },
    { label: "City", value: a.cities.join(", ") },
    { label: "ZIP", value: a.zips.join(", ") },
    { label: "Landmarks", value: a.landmarks.join(", ") },
    { label: "Road crossings", value: a.crossings.join(", ") },
    { label: "Button", value: nice(p.ctaType) ?? "" },
    { label: "Linking to", value: a.link?.label ?? "", href: a.link?.href ?? undefined },
    { label: "Event", value: str(p.event?.title) },
    { label: "Event dates", value: schedule(p.event) ?? "" },
    { label: "Offer code", value: str(offer.couponCode) },
    { label: "Offer terms", value: str(offer.termsConditions) },
    { label: "Redeem online", value: safeUrl(str(offer.redeemOnlineUrl)) ?? "", href: safeUrl(str(offer.redeemOnlineUrl)) ?? undefined },
    { label: "Alert", value: nice(p.alertType) ?? "" },
    { label: "Language", value: p.language ?? "" },
    { label: "Photos / videos", value: p.media.length ? String(p.media.length) : "" },
    ...Object.entries(p.metrics ?? {}).map(([k, v]) => ({ label: METRIC[k] ?? nice(k) ?? k, value: String(v) })),
    { label: "On Google", value: safeUrl(p.searchUrl) ? "View the post" : "", href: safeUrl(p.searchUrl) ?? undefined },
  ];
}

/** Business Profile posts: grid of cards (or a table), each opening its own post page. */
export function GbpPostsTable({ posts, idx, source }: { posts: GbpPostFull[]; idx: AreaIndex; source: string }) {
  const rows = posts.map((p) => {
    const a = postArea(p, idx);
    return {
      published: p.postedAt?.slice(0, 10) ?? "", title: postTitle(p), title_href: `/business-profile/posts/${encodeURIComponent(p.id)}`, title_img: postImage(p),
      title_desc: p.summary ?? "", title_facts: postFacts(p, idx).filter((f) => f.value),
      type: nice(p.topic) ?? "", status: nice(p.state) ?? "", button: nice(p.ctaType) ?? "", linking: a.link?.label ?? "", link: p.ctaUrl ?? "",
      area: [...a.neighbourhoods, ...a.cities].slice(0, 2).join(", "), media: p.media.length,
    };
  });
  return (
    <ResearchTable title="Posts" rows={rows} pageSize={12} defaultLayout="grid" csvName="business-profile-posts"
      grid={{ title: "title", table: ["published", "type", "status", "area", "button", "linking", "media"] }}
      searchKeys={["title", "title_desc", "type", "area", "linking"]} initialSort={{ key: "published", dir: "desc" }}
      facets={[{ key: "type", label: "Type" }, { key: "status", label: "Status" }, { key: "button", label: "Button" }]}
      note={`Source: ${source}. Google doesn't report views or clicks per post; each post page shows the profile's actions before and after it.`}
      columns={[
        { key: "published", label: "Published", type: "date" }, { key: "title", label: "Post", type: "link" },
        { key: "type", label: "Type", type: "badge" }, { key: "status", label: "Status", type: "badge" }, { key: "area", label: "Area" },
        { key: "button", label: "Button" }, { key: "linking", label: "Linking to" }, { key: "link", label: "Button link", type: "open" },
        { key: "media", label: "Photos", type: "int" },
      ]} />
  );
}

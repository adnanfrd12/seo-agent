/**
 * Where to land after switching to another client: the same page for the new client. A page that shows one item of the old
 * client (a tracker, a location, an audit) goes up to its list, because that item does not belong to the new client, and the
 * query string (property, site, tracker, filters) is dropped for the same reason. The All clients page lands on the overview.
 */
const ITEM_PAGES = ["/rank-tracker", "/organic-rank-tracker", "/ai-visibility/trackers", "/business-profile/locations", "/seosignalx/audits"];
const STATIC_CHILDREN = new Set(["new"]);

export function samePageForClient(pathname: string): string {
  const path = (pathname.split(/[?#]/)[0] || "/").replace(/\/+$/, "") || "/";
  if (path === "/" || path === "/all-clients") return "/overview";
  for (const base of ITEM_PAGES) {
    if (!path.startsWith(`${base}/`)) continue;
    const child = path.slice(base.length + 1).split("/")[0];
    return STATIC_CHILDREN.has(child) ? `${base}/${child}` : base;
  }
  return path;
}

/** A short list of well-known sites, to tell a directory from a publisher from a business like yours (brief 8.2). */
const DIRECTORY = "yelp.com yellowpages.com bbb.org angi.com angieslist.com thumbtack.com tripadvisor.com mapquest.com manta.com homeadvisor.com houzz.com nextdoor.com foursquare.com superpages.com porch.com trustpilot.com g2.com capterra.com clutch.co glassdoor.com indeed.com zocdoc.com healthgrades.com".split(" ");
const COMMUNITY = "reddit.com quora.com facebook.com youtube.com linkedin.com pinterest.com instagram.com tiktok.com x.com twitter.com stackexchange.com stackoverflow.com".split(" ");
const PUBLISHER = "wikipedia.org forbes.com nytimes.com cnn.com bbc.com bbc.co.uk healthline.com webmd.com medium.com wikihow.com hgtv.com thespruce.com bobvila.com familyhandyman.com investopedia.com nerdwallet.com usnews.com consumerreports.org mayoclinic.org clevelandclinic.org".split(" ");
const NATIONAL = "homedepot.com lowes.com menards.com wayfair.com ikea.com amazon.com walmart.com target.com costco.com overstock.com build.com ferguson.com etsy.com ebay.com acehardware.com".split(" ");
export function siteKind(domain: string): "directory" | "community" | "publisher" | "national store" | "a business like yours" {
  const d = domain.toLowerCase().replace(/^www\./, "");
  const has = (list: string[]) => list.some((x) => d === x || d.endsWith(`.${x}`));
  return has(DIRECTORY) ? "directory" : has(COMMUNITY) ? "community" : has(PUBLISHER) ? "publisher" : has(NATIONAL) ? "national store" : "a business like yours";
}

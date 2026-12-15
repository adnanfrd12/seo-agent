/** The keyword research sources (brief 9). Each paid one says so on its card. */
export const SOURCES = [
  { key: "ideas", label: "Keyword ideas", paid: true, blurb: "Related terms for a seed word." },
  { key: "phrases", label: "Phrases with the seed", paid: true, blurb: "Longer searches that contain it." },
  { key: "questions", label: "Questions", paid: true, blurb: "Searches that start with how, what, why and similar." },
  { key: "gap", label: "Competitor gap", paid: true, blurb: "Keywords a competitor ranks for and your site does not." },
  { key: "mysite", label: "What my site ranks for", paid: true, blurb: "Keywords DataForSEO sees your site ranking for." },
  { key: "gsc", label: "Search Console", paid: false, blurb: "Searches your site already gets impressions for." },
  { key: "bing", label: "Bing Webmaster", paid: false, blurb: "Searches from Bing." },
  { key: "paste", label: "Paste a list", paid: true, blurb: "Your own keywords, to get their numbers." },
] as const;

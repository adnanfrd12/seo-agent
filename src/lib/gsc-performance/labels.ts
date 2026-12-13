const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Search Console's searchAppearance codes, as its own report names them. Unknown codes are title-cased. */
const APPEARANCE_LABELS: Record<string, string> = {
  AMP_BLUE_LINK: "AMP non-rich results", AMP_TOP_STORIES: "AMP top stories", BREADCRUMB: "Breadcrumbs",
  EVENT: "Event", FAQ_RICH_RESULT: "FAQ rich results", HOWTO: "How-to rich results", JOB_LISTING: "Job listing",
  JOB_DETAILS: "Job details", MERCHANT_LISTINGS: "Merchant listings", ORGANIC_SHOPPING: "Shopping (organic)",
  PRODUCT_SNIPPETS: "Product snippets", RECIPE_FEATURE: "Recipe", RECIPE_RICH_SNIPPET: "Recipe rich results",
  REVIEW_SNIPPET: "Review snippets", SPECIAL_ANNOUNCEMENT: "Special announcement", TRANSLATED_RESULT: "Translated results",
  VIDEO: "Videos", WEBLITE: "Web Light results", LEARNING_VIDEOS: "Education videos", DISCUSSION_FORUMS: "Discussion forums",
  PRACTICE_PROBLEMS: "Practice problems", MATH_SOLVERS: "Math solvers", SEARCH_APPEARANCE_PODCAST: "Podcasts",
};
export const appearanceLabel = (code: string) =>
  APPEARANCE_LABELS[code] ?? cap(code.toLowerCase().replace(/_/g, " "));

import { parseEditorialTags } from "./editorialPaths";

/** Public editorial fields only. No profile, reader or database identifiers. */
export type MatchmakingArticleContext = {
  slug: string;
  title: string;
  excerpt?: string | null;
  tags?: string | null;
  content?: string | null;
  language?: string | null;
};

function editorialText(value: string): string {
  return value
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#\d+|#x[\da-f]+|[a-z]+);/gi, " ")
    .normalize("NFKC")
    .replace(/[\u0591-\u05C7]/g, "");
}

function predominantlyHebrew(text: string): boolean {
  const hebrew = text.match(/[\u05D0-\u05EA]/g)?.length ?? 0;
  const letters = text.match(new RegExp("\\p{L}", "gu"))?.length ?? 0;
  return hebrew > 0 && hebrew / letters >= 0.6;
}

// Match editorial topics, not ambiguous words like "קשר", "פגישה" or "אהבה" alone.
// Unicode boundaries avoid JS \b, which does not treat Hebrew letters as words.
const relationshipTopic = new RegExp(
  "(?:^|[^\\p{L}])(?:[ובכלמשה]{0,2})(?:שידוך|שידוכים|שדכן|שדכנית|שדכנות|היכרויות|הכרויות|זוגיות|זוגית|דייט|דייטים|חיזור|(?:היכרות|הכרות)\\s+(?:זוגית|רומנטית|לזוגיות)|קשר\\s+(?:זוגי|רציני|רומנטי)|מערכת\\s+יחסים\\s+(?:זוגית|רומנטית)|(?:בן|בת)\\s+זוג)(?=$|[^\\p{L}])",
  "u"
);

export function isPersonalMatchmakingArticle(
  article: MatchmakingArticleContext
): boolean {
  // English pages stay excluded even if their tags or quoted snippets are Hebrew.
  if (/^(?:\/?en(?:\/|$)|https?:\/\/)/i.test(article.slug)) return false;
  if (article.language && !/^he(?:[-_]|$)/i.test(article.language))
    return false;
  const title = editorialText(article.title);
  if (!predominantlyHebrew(title)) return false;
  const body = editorialText(article.content ?? "");
  if (new RegExp("\\p{L}", "u").test(body) && !predominantlyHebrew(body))
    return false;
  const topics = [
    title,
    editorialText(article.excerpt ?? ""),
    ...parseEditorialTags(article.tags).map(editorialText),
  ];
  return topics.some(text => relationshipTopic.test(text));
}

export function personalMatchmakingBlogHref(slug: string): string {
  const params = new URLSearchParams({
    utm_source: "blog",
    utm_medium: "organic",
    utm_campaign: "personal_matchmaking_3m5matches",
  });
  // Attribution is a public article slug only, never a URL, query, title or reader ID.
  if (
    /^[a-zA-Z0-9\u05D0-\u05EA._-]{1,160}$/.test(slug) &&
    slug !== "." &&
    slug !== ".."
  ) {
    params.set("utm_content", slug);
  }
  return `/personal-matchmaking?${params.toString()}`;
}

export const BLOG_MATCHMAKING_COPY = {
  ariaLabel: "שידוך אישי בעקבות הקריאה",
  eyebrow: "שידוך אישי עם הילית כספי",
  title: "קליק אישי: דרך אישית לאהבה",
  text: "אם הקריאה עוררה רצון להיכרות חדשה, אפשר לבחור בתהליך שידוך אישי שמתחיל בפגישה אישית עם הילית. מקום להבין מה חשוב לך ולחפש קשר שיש בו מקום לאהבה.",
  process:
    "בתהליך מכוונים ללפחות 5 הצעות שידוך בתוך 3 חודשים. אם בתקופה הזו לא הושלמו 5 הצעות, החיפוש נמשך עד להשלמת 5 הצעות, בהתאם לתנאי השירות.",
  disclaimer:
    "הצעות הן הזדמנות להיכרות, לא הבטחה לזוגיות או לתוצאה מסוימת. ההחלטה להתקדם נשארת של שני הצדדים.",
  linkLabel: "לפרטי השידוך האישי עם הילית",
} as const;

/** Shared presentation tokens keep the initial HTML and React callout consistent. */
export const BLOG_MATCHMAKING_CLASSES = {
  section:
    "mt-8 rounded-2xl border border-[#191265]/15 bg-[#f6eef8] p-5 text-right text-[#191265] sm:p-6",
  eyebrow: "text-sm font-medium text-[#94265b]",
  title: "mt-2 text-xl font-bold leading-snug sm:text-2xl",
  text: "mt-3 text-sm leading-7",
  process: "mt-3 text-sm leading-7",
  disclaimer: "mt-3 text-xs leading-6 text-[#514d5c]",
  link: "mt-5 inline-flex min-h-12 items-center justify-center rounded-xl bg-[#191265] px-5 py-3 text-center text-sm font-bold text-white transition-colors hover:bg-[#2d247e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#191265]",
} as const;

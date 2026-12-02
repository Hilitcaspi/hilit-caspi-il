import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import BlogPersonalMatchmaking from "../client/src/components/BlogPersonalMatchmaking";
import {
  BLOG_MATCHMAKING_COPY,
  isPersonalMatchmakingArticle,
  personalMatchmakingBlogHref,
  type MatchmakingArticleContext,
} from "../shared/blogPersonalMatchmaking";

// An accidental production DB access fails immediately; all articles are synthetic.
vi.mock("./db", () => ({
  getDb: vi.fn(() => {
    throw new Error("Offline test: DB access forbidden");
  }),
}));
import { getDb } from "./db";
import { prepareSeoPage, type SeoBlogReader } from "./seoRoutes";

const article = Object.freeze({
  id: 1,
  slug: "serious-matchmaking-alternatives-to-apps",
  title: "שידוכים לקשר רציני: דרך אישית להיכרות",
  excerpt: "על בחירה בתהליך היכרויות שמתאים לך.",
  content:
    "<h2>לפני ההיכרות</h2><p>חשוב לברר מה מתאים לך ולהשאיר מקום לבחירה הדדית.</p>",
  tags: "היכרויות,קשר רציני,שידוך אישי",
  coverImage: null,
  metaDescription: "איך לבחור דרך להיכרות חדשה.",
  isPublished: true,
  publishedAt: 1780000000000,
  updatedAt: 1780000000000,
  createdAt: 1780000000000,
});
const template =
  '<html lang="he"><head><title>old</title></head><body><div id="root"></div></body></html>';
const now = Date.parse("2026-12-02T12:00:00+02:00");
const renderCallout = (context: MatchmakingArticleContext) =>
  renderToStaticMarkup(
    createElement(BlogPersonalMatchmaking, { article: context })
  );
function reader(post = article): SeoBlogReader {
  return {
    article: vi.fn().mockResolvedValue(post),
    list: vi.fn().mockResolvedValue([post]),
    sitemap: vi.fn().mockResolvedValue([post]),
  };
}
afterEach(() => vi.unstubAllGlobals());

// Comparable fixtures are deterministic unit inputs, not individual article audits.
describe("Hebrew editorial eligibility", () => {
  it.each([
    "שידוך אישי לקשר רציני",
    "על שידוכים והבחירה להיפגש",
    "איך עובדת שדכנית אישית",
    "אפשרויות היכרויות חדשות",
    "כימיה מול התאמה זוגית בדייט ראשון",
    "מה כדאי לבדוק בדייטים",
    "על חיזור ותחילת קשר",
    "בחירה בזוגיות שמתאימה לך",
    "היכרות רומנטית בקצב שלך",
    "בחירת בן זוג",
    "שִׁידּוּךְ אישי",
  ])("accepts the relevant Hebrew topic %s", title => {
    expect(
      isPersonalMatchmakingArticle({
        ...article,
        title,
        tags: null,
        excerpt: null,
      })
    ).toBe(true);
  });
  it.each([
    "היכרות עם תזונה בריאה",
    "הכרות עם העיר",
    "אהבה לבישול וליצירה",
    "איך לשמור על קשר עם לקוחות",
    "פגישה אישית לתכנון העסק",
    "מערכת יחסים עם לקוחות",
    "תכנון טיול חדש",
    "מדריך לכריית נתונים",
  ])("rejects unrelated or ambiguous Hebrew topic %s", title => {
    expect(
      isPersonalMatchmakingArticle({
        ...article,
        title,
        tags: null,
        excerpt: null,
      })
    ).toBe(false);
  });
  it("uses current title, summary and tags rather than stale slug or body keyword mentions", () => {
    const unrelated = {
      ...article,
      title: "תזונה ובריאות",
      excerpt: "בחירה בתפריט מאוזן",
      tags: null,
      content: "<p>תכנון ארוחה טובה, גם לפני דייט או שידוך.</p>",
    };
    expect(isPersonalMatchmakingArticle(unrelated)).toBe(false);
    expect(
      isPersonalMatchmakingArticle({
        ...unrelated,
        excerpt: "איך להתכונן לדייט ראשון",
      })
    ).toBe(true);
    expect(
      isPersonalMatchmakingArticle({
        ...unrelated,
        tags: '["זוגיות", "בחירה"]',
      })
    ).toBe(true);
    expect(
      isPersonalMatchmakingArticle({ ...unrelated, tags: "זוגיות,בחירה" })
    ).toBe(true);
  });
  it.each([
    { title: "Personal matchmaking for a serious relationship" },
    { title: "Dating and relationships: שידוך" },
    { language: "en-US" },
    { slug: "en/blog/matchmaking" },
    { slug: "/en/blog/matchmaking" },
    { slug: "https://example.test/blog/matchmaking" },
    {
      content:
        "<p>How to find a serious relationship and choose a dating service. שידוך</p>",
    },
  ])(
    "excludes English pages and English articles despite Hebrew metadata: %j",
    overrides => {
      expect(isPersonalMatchmakingArticle({ ...article, ...overrides })).toBe(
        false
      );
      expect(renderCallout({ ...article, ...overrides })).toBe("");
    }
  );
  it("ignores markup, scripts and HTML entities when judging language", () => {
    expect(
      isPersonalMatchmakingArticle({
        ...article,
        language: "he-IL",
        content:
          '<p class="many english attributes">היכרות זוגית ודרך חדשה לאהבה &nbsp;</p><script>very long english script content</script>',
      })
    ).toBe(true);
    expect(
      isPersonalMatchmakingArticle({
        ...article,
        title: '<img alt="זוגיות">Cooking tips',
        content: null,
      })
    ).toBe(false);
  });
});

describe("safe internal article attribution", () => {
  it.each([article.slug, "שידוך-אישי", "article.with-dots_2026"])(
    "encodes only a safe public slug %s",
    slug => {
      const url = new URL(
        personalMatchmakingBlogHref(slug),
        "https://hilitcaspi.com"
      );
      expect(url.origin).toBe("https://hilitcaspi.com");
      expect(url.pathname).toBe("/personal-matchmaking");
      expect(Object.fromEntries(url.searchParams)).toEqual({
        utm_source: "blog",
        utm_medium: "organic",
        utm_campaign: "personal_matchmaking_3m5matches",
        utm_content: slug,
      });
      expect(url.hash).toBe("");
    }
  );
  it.each([
    "",
    ".",
    "..",
    "../private",
    "en/blog/test",
    "x?token=secret",
    "x#private",
    "x&evil=1",
    'x\" onclick=evil',
    "person@example.test",
    "https://example.test",
    "bad\\path",
    "bad\nslug",
    "x".repeat(161),
    "\ud800",
  ])(
    "omits unsafe or non-slug attribution %j without changing destination",
    slug => {
      const url = new URL(
        personalMatchmakingBlogHref(slug),
        "https://hilitcaspi.com"
      );
      expect(url.pathname).toBe("/personal-matchmaking");
      expect([...url.searchParams.keys()]).toEqual([
        "utm_source",
        "utm_medium",
        "utm_campaign",
      ]);
      expect(url.searchParams.get("utm_campaign")).toBe(
        "personal_matchmaking_3m5matches"
      );
    }
  );
});

describe("contextual rendering and crawlable parity", () => {
  it("renders one standard anchor, clear service scope and no invented imagery or claims", () => {
    const markup = renderCallout(article);
    expect(markup).toContain('dir="rtl" lang="he"');
    expect(markup.match(/<a /g)).toHaveLength(1);
    expect(markup).toContain(
      'href="/personal-matchmaking?utm_source=blog&amp;utm_medium=organic&amp;utm_campaign=personal_matchmaking_3m5matches'
    );
    for (const copy of Object.values(BLOG_MATCHMAKING_COPY))
      expect(markup).toContain(copy);
    expect(markup).toContain("קליק אישי");
    expect(markup).toContain("פגישה אישית עם הילית");
    expect(markup).toContain("לפחות 5 הצעות שידוך בתוך 3 חודשים");
    expect(markup).toContain("החיפוש נמשך עד להשלמת 5 הצעות");
    expect(markup).toContain("לא הבטחה לזוגיות");
    expect(markup).toContain("focus-visible:outline");
    expect(markup).not.toMatch(/<img|<button|nofollow|target=|[—–]/);
    expect(Object.values(BLOG_MATCHMAKING_COPY).join(" ")).not.toContain("/");
  });
  it("includes exactly the same callout in initial server HTML without changing article or SEO metadata", async () => {
    const page = await prepareSeoPage(
      template,
      `/blog/${article.slug}?utm_source=google`,
      reader(),
      now
    );
    const markup = renderCallout(article);
    expect(page.html).toContain(markup);
    expect(page.html.match(/href="\/personal-matchmaking\?/g)).toHaveLength(1);
    expect(page.html).toContain(article.content);
    expect(page.html.indexOf(article.content)).toBeLessThan(
      page.html.indexOf(markup)
    );
    expect(page.html.indexOf(markup)).toBeLessThan(
      page.html.indexOf('aria-label="המשך מהכתבה"')
    );
    expect(page.html).toContain(`<title>${article.title} | הילית כספי</title>`);
    expect(page.html).toContain(
      `name="description" content="${article.metaDescription}"`
    );
    expect(page.html).toContain(
      `rel="canonical" href="https://hilitcaspi.com/blog/${article.slug}"`
    );
    expect(page.status).toBe(200);
    expect(page.noindex).toBe(false);
    expect(getDb).not.toHaveBeenCalled();
  });
  it("keeps unrelated and English articles free of the callout in both renders", async () => {
    for (const title of [
      "תזונה בריאה והיכרות עם מרכיבים",
      "Dating tips for finding love",
    ]) {
      const post = { ...article, title, excerpt: "", tags: null };
      const page = await prepareSeoPage(
        template,
        `/blog/${post.slug}`,
        reader(post),
        now
      );
      expect(renderCallout(post)).toBe("");
      expect(page.html).not.toContain("/personal-matchmaking?");
      expect(page.html).toContain(post.content);
    }
  });
  it("does not add article callouts to the index, English routes or missing articles", async () => {
    const data = reader();
    const index = await prepareSeoPage(template, "/blog", data, now);
    expect(index.html).not.toContain("/personal-matchmaking?");
    const englishData = reader();
    const english = await prepareSeoPage(
      template,
      "/en/blog/matchmaking",
      englishData,
      now
    );
    expect(english.html).toBe(template);
    expect(englishData.article).not.toHaveBeenCalled();
    const missing = await prepareSeoPage(
      template,
      "/blog/missing",
      { ...reader(), article: vi.fn().mockResolvedValue(null) },
      now
    );
    expect(missing.status).toBe(404);
    expect(missing.html).not.toContain("/personal-matchmaking?");
  });
  it("renders without network calls or changing an immutable source article", () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("Offline test: fetch forbidden");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const before = JSON.stringify(article);
    expect(renderCallout(article)).toContain("קליק אישי");
    expect(JSON.stringify(article)).toBe(before);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getDb).not.toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  PERSONAL_MATCHMAKING_FAQ,
  PERSONAL_MATCHMAKING_OFFER,
  PERSONAL_MATCHMAKING_TERMS,
} from "../shared/personalMatchmakingOffer";
import {
  PUBLIC_ROUTE_META,
  PUBLIC_SITEMAP_PATHS,
} from "../shared/siteSeoMetadata";
vi.mock("./db", () => ({
  getDb: vi.fn(() => {
    throw new Error("Offline test: database forbidden");
  }),
}));
import { getDb } from "./db";
import {
  buildSitemap,
  escapeHtml,
  prepareSeoPage,
  type SeoBlogReader,
} from "./seoRoutes";

const template =
  '<html lang="he"><head><title>old</title><meta name="robots" content="noindex"><link rel="canonical" href="/old"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>';
function forbiddenReader(): SeoBlogReader {
  const forbidden = vi.fn(async () => {
    throw new Error("Offline test: blog read forbidden");
  });
  return { article: forbidden, list: forbidden, sitemap: forbidden };
}

describe("public personal matchmaking SEO", () => {
  it.each(["/personal-matchmaking", "/terms/personal-matchmaking"])(
    "includes %s once in metadata and sitemap with an indexable clean canonical",
    async path => {
      expect(PUBLIC_SITEMAP_PATHS.filter(item => item === path)).toHaveLength(
        1
      );
      expect(PUBLIC_ROUTE_META[path].title).toContain("שידוך");
      const sitemap = buildSitemap([]);
      expect(
        sitemap.split(`<loc>https://hilitcaspi.com${path}</loc>`)
      ).toHaveLength(2);
      const data = forbiddenReader();
      const page = await prepareSeoPage(
        template,
        `${path}?utm_source=blog&utm_content=public-article`,
        data
      );
      expect(page.status).toBe(200);
      expect(page.noindex).toBe(false);
      expect(page.html.match(/rel="canonical"/g)).toHaveLength(1);
      expect(page.html).toContain(
        `rel="canonical" href="https://hilitcaspi.com${path}"`
      );
      expect(page.html).toContain(
        `property="og:url" content="https://hilitcaspi.com${path}"`
      );
      expect(page.html).toContain(
        `<title>${escapeHtml(PUBLIC_ROUTE_META[path].title)}</title>`
      );
      expect(page.html).not.toContain('name="robots"');
      expect(page.html).not.toContain("utm_source");
      expect(page.html).toContain('data-seo-prerender="true"');
      expect(page.html).toContain('src="/src/main.tsx"');
      expect(data.article).not.toHaveBeenCalled();
      expect(data.list).not.toHaveBeenCalled();
      expect(getDb).not.toHaveBeenCalled();
    }
  );
  it("shows the shared offer and every FAQ in the visible first response, not hidden bot text", async () => {
    const page = await prepareSeoPage(
      template,
      "/personal-matchmaking",
      forbiddenReader()
    );
    expect(PUBLIC_ROUTE_META["/personal-matchmaking"].description).toBe(
      PERSONAL_MATCHMAKING_OFFER.description
    );
    expect(page.html).toContain(
      escapeHtml(PERSONAL_MATCHMAKING_OFFER.description)
    );
    expect(page.html).toContain(
      escapeHtml(PERSONAL_MATCHMAKING_OFFER.contactPromise)
    );
    expect(page.html).toContain("2,550 ₪");
    expect(page.html).toContain("2,251 ₪");
    expect(page.html).toContain("299 ₪");
    expect(page.html).toContain("database299");
    expect(page.html).toContain("אהבה שמתאימה לך.");
    expect(page.html).toContain("אין התחייבות לדייט או לזוגיות");
    expect(page.html).toContain('href="/terms/personal-matchmaking"');
    expect(page.html.match(/<details /g)).toHaveLength(
      PERSONAL_MATCHMAKING_FAQ.length
    );
    for (const faq of PERSONAL_MATCHMAKING_FAQ) {
      expect(page.html).toContain(escapeHtml(faq.question));
      expect(page.html).toContain(escapeHtml(faq.answer));
    }
    expect(page.html).toContain("בשנה האחרונה שידכתי מעל 400 זוגות");
    expect(page.html).not.toMatch(
      /aria-hidden="true"|display:\s*none|visibility:\s*hidden|<input|<form|<noscript|AggregateRating|reviewCount/
    );
    const source = readFileSync(
      new URL(
        "../client/src/pages/PersonalMatchmakingSales.tsx",
        import.meta.url
      ),
      "utf8"
    );
    expect(source).toContain("PERSONAL_MATCHMAKING_FAQ.map");
    expect(source).toContain('product="personal_matchmaking"');
    expect(source).toContain("personalMatchmakingLaunchRequested={entry.launchRequested}");
    expect(source).toContain("אהבה שמתאימה לך.");
    expect(source).toContain("שידוך שמתחיל איתי.");
  });
  it("shows the entire same terms data including privacy and cancellation rights", async () => {
    const page = await prepareSeoPage(
      template,
      "/terms/personal-matchmaking",
      forbiddenReader()
    );
    for (const [index, section] of PERSONAL_MATCHMAKING_TERMS.entries()) {
      expect(page.html).toContain(`${index + 1}. ${escapeHtml(section.title)}`);
      expect(page.html).toContain(escapeHtml(section.text));
    }
    expect(page.html).toContain("תקנון קליק אישי");
    expect(page.html).toContain('href="/personal-matchmaking"');
    expect(page.html).toContain('href="mailto:hilitcaspi@gmail.com"');
    expect(page.html).toContain('href="tel:0552442334"');
    expect(page.html).not.toContain("<form");
    const source = readFileSync(
      new URL(
        "../client/src/pages/TermsPersonalMatchmaking.tsx",
        import.meta.url
      ),
      "utf8"
    );
    expect(source).toContain("PERSONAL_MATCHMAKING_TERMS.map");
  });
  it.each([
    "/en/personal-matchmaking",
    "/en/terms/personal-matchmaking",
    "/personal-matchmaking-extra",
  ])("does not expand pre-render into %s", async path => {
    const page = await prepareSeoPage(template, path, forbiddenReader());
    expect(page.html).toBe(template);
  });
  it("keeps thank-you pages private and out of the public sitemap", async () => {
    const page = await prepareSeoPage(
      template,
      "/thank-you/personal-matchmaking?token=private",
      forbiddenReader()
    );
    expect(page.noindex).toBe(true);
    expect(page.html).not.toContain('rel="canonical"');
    expect(page.html).not.toContain(PERSONAL_MATCHMAKING_OFFER.description);
    expect(PUBLIC_SITEMAP_PATHS).not.toContain(
      "/thank-you/personal-matchmaking"
    );
  });
});

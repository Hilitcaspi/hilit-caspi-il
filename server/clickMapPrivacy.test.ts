import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import {
  isClickMapPath,
  stripClickMapAnalyticsHtml,
  clickMapNavigationRequiresReload,
} from "../shared/clickMapPrivacy";
import {
  prepareSeoPage,
  applySeoPageHeaders,
  isPrivatePage,
} from "./seoRoutes";
import { track } from "../client/src/lib/track";
import {
  trackLead,
  trackPurchase,
  trackViewContent,
  trackCompleteRegistration,
  trackInitiateCheckout,
} from "../client/src/lib/metaPixel";
import { gaGenerateLead } from "../client/src/lib/ga";

const template = fs.readFileSync(
  new URL("../client/index.html", import.meta.url),
  "utf8"
);
afterEach(() => vi.unstubAllGlobals());
describe("personal click-map privacy", () => {
  it.each([
    "/click-map",
    "/click-map/",
    "/click-map#private",
    "/crm/click-map/123",
    "/crm/click-map/123?private=yes",
  ])("identifies protected path %s", path => {
    expect(isClickMapPath(path)).toBe(true);
    expect(isPrivatePage(path)).toBe(true);
  });
  it.each([
    "/personal-matchmaking",
    "/click-map-public",
    "/crm",
    "/blog/click-map",
  ])("does not broaden page suppression to %s", path =>
    expect(isClickMapPath(path)).toBe(false)
  );
  it.each([
    ["/crm", "/crm/click-map/123", true],
    ["/personal-matchmaking", "/click-map#private", true],
    ["/click-map", "/crm", true],
    ["/crm/click-map/123", "/click-map", false],
    ["/click-map", "/click-map#replacement", false],
    ["/personal-matchmaking", "/crm", false],
  ] as const)("isolates document transition %s → %s", (from, to, reload) => {
    expect(clickMapNavigationRequiresReload(from, to)).toBe(reload);
  });
  it("removes GA, GTM, both pixels, Umami, noscript and debug replay but retains local app bootstrap", () => {
    const html = stripClickMapAnalyticsHtml(
      template + '<script src="/__manus__/debug-collector.js"></script>'
    );
    expect(html).not.toMatch(/<script[^>]*src=["']https?:/i);
    expect(html).not.toMatch(
      /gtag\(|fbq\(|googletagmanager\.com|facebook\.com\/tr|\/umami|debug-collector/
    );
    expect(html).toContain('src="/src/main.tsx"');
    expect(html).toContain('content="no-referrer"');
  });
  it("keeps the Vite module bootstrap", () => {
    const html = stripClickMapAnalyticsHtml(
      '<script type="module">import RefreshRuntime from "/@react-refresh";</script><script src="/assets/app.js"></script><script src="https://example.test/tracker.js"></script>'
    );
    expect(html).toContain("RefreshRuntime");
    expect(html).toContain("/assets/app.js");
    expect(html).not.toContain("tracker.js");
  });
  it("returns a generic private page without reading any personal record or canonical URL", async () => {
    const reader = { list: vi.fn(), article: vi.fn(), sitemap: vi.fn() };
    const page = await prepareSeoPage(template, "/click-map", reader);
    expect(page).toMatchObject({ status: 200, noindex: true, sensitive: true });
    expect(page.html).toContain("מפת הקליק האישית שלך");
    expect(page.html).not.toContain('rel="canonical"');
    expect(page.html).not.toContain("fbq(");
    expect(reader.list).not.toHaveBeenCalled();
    expect(reader.article).not.toHaveBeenCalled();
    const setHeader = vi.fn();
    applySeoPageHeaders({ setHeader } as any, page);
    expect(setHeader).toHaveBeenCalledWith(
      "Cache-Control",
      "private, no-store"
    );
    expect(setHeader).toHaveBeenCalledWith("Referrer-Policy", "no-referrer");
  });
  it("leaves public sales-page tracking and content intact", async () => {
    const page = await prepareSeoPage(template, "/personal-matchmaking");
    expect(page.noindex).toBe(false);
    expect(page.html).toContain("fbq(");
    expect(page.html).toContain("מפת קליק");
  });
  it.each(["/click-map", "/crm/click-map/123"])(
    "suppresses actual local, Meta and GA helper calls on %s",
    pathname => {
      const fetch = vi.fn().mockResolvedValue({});
      const fbq = vi.fn();
      const push = vi.fn();
      vi.stubGlobal("window", {
        location: { pathname, search: "", hostname: "hilitcaspi.com" },
        fbq,
        dataLayer: { push },
        sessionStorage: { getItem: () => null },
        localStorage: { getItem: () => null },
      });
      vi.stubGlobal("fetch", fetch);
      track({ eventType: "page_view", page: pathname });
      track({
        eventType: "button_click",
        page: "/personal-matchmaking",
        metadata: { label: "PRIVATE" },
      });
      trackLead();
      trackViewContent();
      trackCompleteRegistration();
      trackInitiateCheckout();
      expect(trackPurchase({ value: 2550, eventID: "opaque" })).toBe(false);
      gaGenerateLead("private");
      expect(fetch).not.toHaveBeenCalled();
      expect(fbq).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
    }
  );
});

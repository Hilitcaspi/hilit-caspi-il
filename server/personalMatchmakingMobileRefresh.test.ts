import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import PersonalMatchmakingJourney, { PERSONAL_MATCHMAKING_JOURNEY } from "../client/src/components/PersonalMatchmakingJourney";
import PersonalMatchmakingMedia from "../client/src/components/PersonalMatchmakingMedia";
import { PERSONAL_MATCHMAKING_MEDIA } from "../shared/personalMatchmakingMedia";
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

describe("personal matchmaking mobile journey (offline)", () => {
  it("links 60 minutes, at least 5 proposals and 3 months without changing the offer", () => {
    expect(PERSONAL_MATCHMAKING_JOURNEY.map(step => step.number)).toEqual(["60", "5", "3"]);
    expect(PERSONAL_MATCHMAKING_JOURNEY.map(step => step.unit)).toEqual(["דקות", "הצעות לפחות", "חודשים"]);
    expect(new Set(PERSONAL_MATCHMAKING_JOURNEY.map(step => step.id)).size).toBe(3);
    expect(PERSONAL_MATCHMAKING_JOURNEY[2].text).toContain("ממועד הפגישה");
    expect(PERSONAL_MATCHMAKING_JOURNEY[2].note).toContain("ללא תשלום נוסף");
  });
  it("renders an accessible RTL tablist with exactly one selected panel", () => {
    const html = renderToStaticMarkup(createElement(PersonalMatchmakingJourney));
    expect(html).toContain('dir="rtl"'); expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toContain('role="tabpanel"'); expect(html).toContain("קודם, פגישה אישית איתי, הילית כספי.");
    expect(html).not.toContain("מכאן, אני מחפשת עבורך.");
    expect(html).not.toMatch(/₪|2,550/);
  });
  it("keeps all factual details in panel data and the long FAQ rather than repeated open paragraphs", () => {
    const content = PERSONAL_MATCHMAKING_JOURNEY.map(step => `${step.text} ${step.note}`).join(" ");
    for (const text of ["הילית עצמה", "ב־Zoom", "בתוך יום עסקים", "ממעגלים נוספים", "שני הצדדים", "בוואטסאפ"]) expect(content).toContain(text);
    const page = read("client/src/pages/PersonalMatchmakingSales.tsx");
    expect(page).not.toContain("<details open");
    expect(page).toContain("PERSONAL_MATCHMAKING_FAQ.map");
  });
  it("honors reduced motion during navigation and scopes back-to-top spacing to this page", () => {
    const page = read("client/src/pages/PersonalMatchmakingSales.tsx");
    expect(page).toContain('matches ? "instant" : "smooth"');
    expect(page).toContain('body:has(.pm-page) button[aria-label="חזרה לראש העמוד"]');
    expect(page).toContain("bottom: max(.75rem, env(safe-area-inset-bottom");
    expect(page).toContain("pl-4 pr-16 py-2.5");
  });
});

describe("visual media discovery (offline)", () => {
  it("renders a real thumbnail for every media destination with lazy loading and safe new tabs", () => {
    const html = renderToStaticMarkup(createElement(PersonalMatchmakingMedia));
    expect(html.match(/data-testid="pm-media-/g)).toHaveLength(3);
    expect(html.match(/<img /g)).toHaveLength(3);
    for (const card of PERSONAL_MATCHMAKING_MEDIA.cards) {
      expect(html).toContain(`src="${card.image}"`);
      expect(html).toContain(`alt="${card.alt}"`);
      expect(html).toContain(`href="${card.href}"`);
      expect(html).toContain(card.credit);
    }
    expect(html.match(/loading="lazy"/g)).toHaveLength(3);
    expect(html.match(/target="_blank" rel="noopener noreferrer"/g)).toHaveLength(8);
  });
  it("renders exactly the verified social and podcast platform destinations", () => {
    const html = renderToStaticMarkup(createElement(PersonalMatchmakingMedia));
    for (const link of [...PERSONAL_MATCHMAKING_MEDIA.socialLinks, ...PERSONAL_MATCHMAKING_MEDIA.podcastPlatforms]) expect(html).toContain(`href="${link.href}"`);
    expect(html).toContain("כתבה מקודמת");
    expect(html).not.toContain("לאישה");
  });
  it("provides manual Hebrew carousel controls, RTL keyboard direction and zero motion duration", () => {
    const html = renderToStaticMarkup(createElement(PersonalMatchmakingMedia));
    expect(html).toContain('aria-label="לכרטיס המדיה הבא"'); expect(html).toContain('aria-label="לכרטיס המדיה הקודם"');
    const source = read("client/src/components/PersonalMatchmakingMedia.tsx");
    expect(source).toContain('direction: "rtl"'); expect(source).toContain("duration: 0");
    expect(source).toContain('event.key === "ArrowLeft"'); expect(source).toContain("api?.scrollNext()");
    expect(source).not.toMatch(/autoplay|setInterval|iframe/i);
  });
});

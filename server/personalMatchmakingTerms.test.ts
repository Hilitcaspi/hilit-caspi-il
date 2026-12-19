import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({
  getDb: vi.fn(() => { throw new Error("Terms rendering must not access the database"); }),
}));

import { getDb } from "./db";
import { escapeHtml, prepareSeoPage, type SeoBlogReader } from "./seoRoutes";
import {
  PERSONAL_MATCHMAKING_TERMS,
  PERSONAL_MATCHMAKING_TERMS_UPDATED,
} from "../shared/personalMatchmakingOffer";

const meetingTitle = "ביטול או דחייה של פגישה";
const expectedMeetingText = "על בקשה לביטול או לדחיית הפגישה יש להודיע לפחות 24 שעות לפני המועד שנקבע, באמצעות פרטי הקשר שבתקנון. במקרה של הודעה בפחות מ־24 שעות או אי־הגעה, תיאום מועד חלופי ייעשה בתיאום אישי ובהתאם לזמינות. ביטול הפגישה אינו כשלעצמו הודעה על ביטול העסקה כולה; בקשה לביטול העסקה תטופל לפי סעיף ביטול עסקה וזכויות לפי דין. אין צורך בפנייה נפרדת כאשר מההודעה ברור שמבוקש גם ביטול העסקה. התראה קצרה, אי־הגעה או הכנת מפת קליק אינם שוללים כשלעצמם זכות ביטול או החזר על פי דין, ואינם יוצרים חיוב נוסף שלא נקבע והוסכם מראש כדין. סעיף זה חל על עסקאות חדשות שנעשו לאחר פרסום נוסח זה, ואינו משנה בדיעבד תנאים של עסקאות קודמות.";

describe("personal matchmaking meeting cancellation terms", () => {
  it("adds the approved notice clause next to transaction cancellation without penalties or retroactive terms", () => {
    const cancellationIndex = PERSONAL_MATCHMAKING_TERMS.findIndex(section => section.title === "ביטול עסקה וזכויות לפי דין");
    expect(cancellationIndex).toBeGreaterThanOrEqual(0);
    expect(PERSONAL_MATCHMAKING_TERMS.filter(section => section.title === meetingTitle)).toHaveLength(1);
    const meetingSection = PERSONAL_MATCHMAKING_TERMS[cancellationIndex + 1];
    expect(meetingSection).toEqual({ title: meetingTitle, text: expectedMeetingText });
    expect(meetingSection.text).not.toMatch(/[—–/]|500|₪/);
    expect(PERSONAL_MATCHMAKING_TERMS[cancellationIndex].text).toContain("בניכוי סכומים שמותר לנכות בלבד");
  });

  it("uses the shared update date and sections in the React terms page", () => {
    const clientTerms = readFileSync(new URL("../client/src/pages/TermsPersonalMatchmaking.tsx", import.meta.url), "utf8");
    expect(PERSONAL_MATCHMAKING_TERMS_UPDATED).toBe("19 בדצמבר 2026");
    expect(clientTerms).toContain('from "@shared/personalMatchmakingOffer"');
    expect(clientTerms).toContain("עודכן: {PERSONAL_MATCHMAKING_TERMS_UPDATED}");
    expect(clientTerms).toContain("PERSONAL_MATCHMAKING_TERMS.map");
    expect(clientTerms).not.toContain("2 בדצמבר 2026");
  });

  it("renders the new clause and shared date in actual SSR HTML without any data or service access", async () => {
    const failOnRead = vi.fn(async () => { throw new Error("Static terms must not read blog data"); });
    const reader: SeoBlogReader = { list: failOnRead, article: failOnRead, sitemap: failOnRead };
    const template = '<html><head></head><body><div id="root"></div></body></html>';
    const page = await prepareSeoPage(template, "/terms/personal-matchmaking", reader);
    expect(page.status).toBe(200);
    expect(page.noindex).toBe(false);
    expect(page.transientError).toBeUndefined();
    expect(page.html).toContain('data-seo-prerender="true"');
    expect(page.html).toContain(`עודכן: ${PERSONAL_MATCHMAKING_TERMS_UPDATED}`);
    expect(page.html).not.toContain("2 בדצמבר 2026");
    expect(page.html).toContain(escapeHtml(expectedMeetingText));
    for (const section of PERSONAL_MATCHMAKING_TERMS) {
      expect(page.html).toContain(escapeHtml(section.title));
      expect(page.html).toContain(escapeHtml(section.text));
    }
    expect(page.html.indexOf(meetingTitle)).toBeGreaterThan(page.html.indexOf("ביטול עסקה וזכויות לפי דין"));
    for (const contact of ["mailto:hilitcaspi@gmail.com", "tel:0552442334", "https://wa.me/972552442334"]) {
      expect(page.html).toContain(`href="${contact}"`);
    }
    expect(failOnRead).not.toHaveBeenCalled();
    expect(getDb).not.toHaveBeenCalled();
  });
});

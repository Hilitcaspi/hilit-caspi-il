import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { PERSONAL_MATCHMAKING_OFFER } from "../shared/personalMatchmakingOffer";
import { PERSONAL_MATCHMAKING_MEDIA } from "../shared/personalMatchmakingMedia";
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const page = read("client/src/pages/PersonalMatchmakingSales.tsx");

describe("personal matchmaking brand and owner introduction", () => {
  it("uses the new brand without changing product, route or coupon identity", () => {
    expect(PERSONAL_MATCHMAKING_OFFER.name).toBe("קליק אישי");
    expect(PERSONAL_MATCHMAKING_OFFER.coupon).toBe("DATABASE299");
    expect(page).toContain('product="personal_matchmaking"');
    expect(page).toContain('termsPath="/terms/personal-matchmaking"');
  });
  it.each([
    "client/src/pages/PersonalMatchmakingSales.tsx", "client/src/pages/TermsPersonalMatchmaking.tsx",
    "client/src/components/GrowWallet.tsx", "client/src/pages/CRMMatchmaking.tsx",
    "client/src/components/WaitingTreatmentTabs.tsx", "client/src/components/ProfileStaffMarkers.tsx",
    "client/src/lib/ga.ts", "shared/personalMatchmakingOffer.ts", "shared/blogPersonalMatchmaking.ts",
    "shared/siteSeoMetadata.ts", "server/seoRoutes.ts", "server/growPayment.ts",
  ])("does not show the retired brand in %s", file => {
    expect(read(file)).not.toContain("דוך שידוך");
  });
  it("adds a first-person introduction, intuition, lecturing and wider circles", () => {
    expect(page).toContain("נעים להכיר, אני הילית כספי");
    expect(page).toContain("האינטואיציה שלי עושה את ההבדל");
    expect(page).toContain("מרצה");
    expect(page).toContain("מעגלים רחבים של אנשים איכותיים");
    expect(page).toContain("שידכתי בשנה האחרונה");
    expect(page).not.toContain("בכל שנה אני מחברת מעל 400");
  });
  it("uses an existing third image with an accurate podcast description", () => {
    expect(page).toContain("PERSONAL_MATCHMAKING_MEDIA.podcastImage");
    expect(page).toContain("הילית כספי בהקלטת הפודקאסט");
    expect(page).toContain("height={2730}");
    expect(PERSONAL_MATCHMAKING_MEDIA.podcastImage).toContain("hilit-podcast_");
  });
  it("keeps verified article and social links secondary and opens a separate tab", () => {
    expect(PERSONAL_MATCHMAKING_MEDIA.links).toHaveLength(4);
    expect(PERSONAL_MATCHMAKING_MEDIA.links[0].label).toBe("לכתבה במגזין את");
    expect(PERSONAL_MATCHMAKING_MEDIA.links[0].href).toContain("atmag.co.il");
    expect(PERSONAL_MATCHMAKING_MEDIA.links[1]).toEqual({ label: "לראיון בפותחים יום, ערוץ 13", href: "https://www.instagram.com/reel/Df4-8TasyeI/" });
    expect(page).toContain('target="_blank" rel="noopener noreferrer"');
    expect(page).not.toContain("לאישה");
    expect(PERSONAL_MATCHMAKING_MEDIA.links[1].href).not.toContain("cnvx=");
  });
  it("keeps the same introduction available in crawlable initial HTML", () => {
    const seo = read("server/seoRoutes.ts");
    expect(seo).toContain("נעים להכיר, אני הילית כספי");
    expect(seo).toContain("מרצה");
    expect(seo).toContain("בשנה האחרונה שידכתי מעל 400 זוגות");
  });
});

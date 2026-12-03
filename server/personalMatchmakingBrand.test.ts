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
  ])("does not show the retired brand in %s", file => { expect(read(file)).not.toContain("דוך שידוך"); });
  it("adds a short first-person introduction, intuition, lecturing and wider circles", () => {
    for (const text of ["נעים להכיר, אני הילית כספי", "האינטואיציה שלי עושה את ההבדל", "מרצה", "מעגלים רחבים של אנשים איכותיים", "בשנה האחרונה שידכתי מעל 400 זוגות"]) expect(page).toContain(text);
    expect(page).not.toContain("בכל שנה אני מחברת מעל 400");
  });
  it("has three distinct locally hosted media thumbnails and the verified official podcast cover", () => {
    expect(page).toContain("<PersonalMatchmakingMedia />");
    expect(PERSONAL_MATCHMAKING_MEDIA.cards).toHaveLength(3);
    expect(new Set(PERSONAL_MATCHMAKING_MEDIA.cards.map(card => card.image)).size).toBe(3);
    for (const card of PERSONAL_MATCHMAKING_MEDIA.cards) {
      expect(card.image).toMatch(/^\/manus-storage\/public\/.+\.webp$/); expect(card.alt).toContain("הילית כספי"); expect(card.credit).toBeTruthy();
    }
    const podcast = PERSONAL_MATCHMAKING_MEDIA.cards.find(card => card.id === "podcast")!;
    expect(podcast.image).toBe(PERSONAL_MATCHMAKING_MEDIA.podcastImage);
    expect(podcast.href).toBe("https://open.spotify.com/show/56zE77LSAS1RDvQbTwXq8n");
    expect(podcast.alt).toContain("עדי קירשן");
  });
  it("preserves existing verified links and adds podcast and three social destinations", () => {
    expect(PERSONAL_MATCHMAKING_MEDIA.links).toHaveLength(4);
    expect(PERSONAL_MATCHMAKING_MEDIA.links[0].href).toContain("atmag.co.il");
    expect(PERSONAL_MATCHMAKING_MEDIA.links[1]).toEqual({ label: "לראיון בפותחים יום, ערוץ 13", href: "https://www.instagram.com/reel/Df4-8TasyeI/" });
    expect(PERSONAL_MATCHMAKING_MEDIA.links[1].href).not.toContain("cnvx=");
    expect(PERSONAL_MATCHMAKING_MEDIA.socialLinks.map(link => link.id)).toEqual(["instagram", "facebook", "tiktok"]);
    expect(PERSONAL_MATCHMAKING_MEDIA.podcastPlatforms).toHaveLength(2);
    expect(PERSONAL_MATCHMAKING_MEDIA.cards.find(card => card.id === "article")?.credit).toContain("כתבה מקודמת");
    const component = read("client/src/components/PersonalMatchmakingMedia.tsx");
    expect(component).toContain('target="_blank" rel="noopener noreferrer"');
    expect(component).toContain('direction: "rtl"');
  });
  it("keeps the same introduction available in crawlable initial HTML", () => {
    const seo = read("server/seoRoutes.ts");
    expect(seo).toContain("נעים להכיר, אני הילית כספי"); expect(seo).toContain("מרצה"); expect(seo).toContain("בשנה האחרונה שידכתי מעל 400 זוגות");
  });
});

import { describe, expect, it } from "vitest";
import { purchaseFromThankYouPath, selectSmartUpsell } from "../client/src/lib/smartUpsellPolicy";

describe("smart upsell policy", () => {
  it.each([
    "/crm", "/crm/matches", "/admin", "/admin/dashboard", "/team", "/terms/database",
    "/terms/personal-matchmaking", "/match/respond", "/my-profile", "/unsubscribe",
    "/upload-photo", "/course/view", "/guide/view", "/guide/access",
  ])("does not show upsells in excluded CRM, admin, legal or personal routes: %s", path => {
    expect(selectSmartUpsell(path, {})).toBeNull();
  });

  it.each([
    "/database", "/maagar", "/dna", "/dna-quiz", "/join", "/join/questionnaire",
    "/join/complete", "/thank-you/database", "/database-plus", "/thank-you/plus",
    "/lead", "/live", "/live/database", "/live/thank-you",
  ])("keeps the complete existing funnels free of upsells: %s", path => {
    expect(selectSmartUpsell(path, {})).toBeNull();
  });

  it.each([
    "/personal-matchmaking", "/personal-matchmaking/", "/personal-matchmaking?from=home",
    "/thank-you/personal-matchmaking", "/thank-you/personal-matchmaking/",
    "/thank-you/personal-matchmaking?token=private",
  ])("keeps the personal matchmaking service and thank-you funnel free of upsells: %s", path => {
    expect(selectSmartUpsell(path, {})).toBeNull();
    expect(selectSmartUpsell(path, { personalMatchmaking: true })).toBeNull();
  });

  it.each([
    {}, { database: true }, { session: true }, { course: true },
    { database: true, session: true, course: true, guide: true, coaching: true },
  ])("prioritizes personal matchmaking on the homepage regardless of older preferences: %j", purchases => {
    expect(selectSmartUpsell("/", purchases)?.id).toBe("personal_matchmaking");
  });

  it("describes the distinct service without a price and sends visitors to its own page", () => {
    const offer = selectSmartUpsell("/", {})!;
    expect(offer.title).toBe("קליק אישי");
    expect(offer.text).toContain("60 דקות עם הילית כספי עצמה");
    expect(offer.text).toContain("ואחריה לפחות 5 הצעות היכרות נבחרות במהלך 3 חודשים");
    expect(offer.text).toContain("ההצטרפות למאגר כלולה");
    expect(`${offer.eyebrow} ${offer.title} ${offer.text}`).not.toMatch(/500|₪|מהצוות/);
    expect(offer.primaryHref).toBe("/personal-matchmaking");
    expect(offer.secondaryHref).toBe("/database");
  });

  it("suppresses homepage marketing after the optional local personal matchmaking preference", () => {
    expect(selectSmartUpsell("/", { personalMatchmaking: true })).toBeNull();
    expect(selectSmartUpsell("/", { personalMatchmaking: true, database: true, session: true })).toBeNull();
  });

  it.each(["/blog", "/blog/article", "/signs", "/brain", "/lamekabel"])(
    "preserves the old product progression outside the homepage: %s", path => {
      expect(selectSmartUpsell(path, {})?.id).toBe("singles_database");
      expect(selectSmartUpsell(path, { database: true })?.id).toBe("intro_session");
      expect(selectSmartUpsell(path, { database: true, session: true })?.id).toBe("relationship_course");
      expect(selectSmartUpsell(path, { database: true, session: true, course: true })).toBeNull();
      expect(selectSmartUpsell(path, { personalMatchmaking: true })?.id).toBe("singles_database");
    },
  );

  it.each([
    ["/single-session", "personal_coaching"], ["/coaching", "singles_database"],
    ["/course", "intro_session"], ["/guide", "relationship_course"],
    ["/guide-free", "relationship_course"], ["/tu-bav", "intro_session"],
    ["/thank-you/session", "personal_coaching"], ["/thank-you/course", "intro_session"],
    ["/thank-you/digital", "relationship_course"], ["/thank-you/bundle", "relationship_course"],
    ["/thank-you/coaching", "singles_database"],
  ])("preserves existing service and post-purchase selection on %s", (path, id) => {
    expect(selectSmartUpsell(path, {})?.id).toBe(id);
    expect(selectSmartUpsell(path, { personalMatchmaking: true })?.id).toBe(id);
  });

  it("preserves previously purchased product alternatives on other routes", () => {
    expect(selectSmartUpsell("/single-session", { coaching: true })?.id).toBe("singles_database");
    expect(selectSmartUpsell("/course", { session: true })?.id).toBe("singles_database");
    expect(selectSmartUpsell("/guide", { course: true })?.id).toBe("intro_session");
    expect(selectSmartUpsell("/tu-bav", { session: true })?.id).toBe("relationship_course");
    expect(selectSmartUpsell("/thank-you/digital", { course: true })?.id).toBe("intro_session");
    expect(selectSmartUpsell("/thank-you/coaching", { database: true })).toBeNull();
    expect(selectSmartUpsell("/coaching", { database: true })).toBeNull();
    expect(selectSmartUpsell("/unknown", {})).toBeNull();
  });

  it.each([
    ["/thank-you/database", "database"], ["/thank-you/session", "session"],
    ["/thank-you/course", "course"], ["/thank-you/coaching", "coaching"],
    ["/thank-you/digital", "guide"], ["/thank-you/personal-matchmaking", "personalMatchmaking"],
  ])("maps %s only to the existing kind of optional client-local marketing preference", (path, flag) => {
    expect(purchaseFromThankYouPath(path)).toBe(flag);
  });

  it("does not infer a purchase preference from a sales page or homepage visit", () => {
    expect(purchaseFromThankYouPath("/personal-matchmaking")).toBeNull();
    expect(purchaseFromThankYouPath("/")).toBeNull();
  });
});

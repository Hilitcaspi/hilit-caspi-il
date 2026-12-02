import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { PERSONAL_MATCHMAKING_OFFER as OFFER } from "../shared/personalMatchmakingOffer";

const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const home = read("client/src/pages/Home.tsx");
const feature = read("client/src/components/PersonalMatchmakingFeature.tsx");
const banner = read("client/src/components/PersonalMatchmakingAnnouncement.tsx");

describe("personal matchmaking discovery and product distinction", () => {
  it("places the new service in navigation, services and both product entry points", () => {
    expect(home).toContain("home_navigation");
    expect(home).toContain("home_services");
    expect(home).toContain("<PersonalMatchmakingFeature />");
    expect(home).toContain('placement="home_guide_offers"');
  });
  it("uses canonical prices, coupon and credit in the featured card", () => {
    expect(feature).toContain("OFFER.price.toLocaleString");
    expect(feature).toContain("OFFER.memberPrice.toLocaleString");
    expect(feature).toContain("OFFER.coupon");
    expect(OFFER.price - OFFER.credit).toBe(OFFER.memberPrice);
  });
  it("gives the personal meeting to Hilit alone and accurately describes proposals", () => {
    expect(feature).toContain("עם הילית עצמה");
    expect(feature).toContain("לפחות 5 הצעות התאמה במהלך 3 חודשים");
    expect(feature).toContain("לא לדייטים או לזוגיות");
    expect(feature).toContain("עד השלמתן ללא תוספת תשלום");
    expect(feature).toContain("יום עסקים");
  });
  it("provides an accessible dismissible launch strip with guarded session storage", () => {
    expect(home).toContain("<PersonalMatchmakingAnnouncement />");
    expect(banner).toContain('aria-label="סגירת ההכרזה על קליק אישי"');
    expect(banner).toContain('aria-label="שירות חדש: קליק אישי"');
    expect(banner).toContain('sessionStorage.setItem(DISMISS_KEY, "1")');
    expect(banner).toContain("catch");
    expect(banner).toContain("/personal-matchmaking?from=home_announcement");
  });
  it("does not overwrite external acquisition with internal UTM tags", () => {
    expect(feature).not.toContain("utm_source");
    expect(banner).not.toContain("utm_source");
  });
  it("shows both coaching prices and the team distinction instead of a love guarantee", () => {
    expect(home).toContain("8 פגישות: 3,360 ₪");
    expect(home).toContain("12 פגישות: 4,800 ₪");
    expect(home).toContain("עם הילית או עם איש מקצוע מהצוות");
    expect(home).toContain("500 ₪ מתקזזים ממחיר חבילת הליווי אם ממשיכים");
    expect(home).not.toContain("ליווי עד הזוגיות");
    expect(home).not.toContain("8-12 פגישות אישיות עם הילית");
  });
});

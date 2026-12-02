import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PersonalMatchmakingFeature from "../client/src/components/PersonalMatchmakingFeature";
import { PERSONAL_MATCHMAKING_OFFER as OFFER } from "../shared/personalMatchmakingOffer";

const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const home = read("client/src/pages/Home.tsx");
const feature = read("client/src/components/PersonalMatchmakingFeature.tsx");
const banner = read("client/src/components/PersonalMatchmakingAnnouncement.tsx");

describe("personal matchmaking discovery and product distinction", () => {
  it("places the new service in navigation, services and both product entry points", () => {
    expect(home).toContain("home_navigation");
    expect(home).toContain("home_services");
    expect(home).toContain('<PersonalMatchmakingFeature variant="card" placement="home_products" />');
    expect(home).toContain('placement="home_guide_offers"');
  });
  it("places the compact personal service first inside the actual product grid", () => {
    const products = home.slice(home.indexOf('<section id="products"'), home.indexOf("{/* ── MATCHMAKING", home.indexOf('<section id="products"')));
    const grid = products.indexOf('className="grid md:grid-cols-2 xl:grid-cols-3 gap-5"');
    const personal = products.indexOf('<PersonalMatchmakingFeature variant="card"');
    expect(grid).toBeGreaterThan(0);
    expect(personal).toBeGreaterThan(grid);
    expect(personal).toBeLessThan(products.indexOf("{/* 1 - DNA Quiz"));
    expect(products.match(/<PersonalMatchmakingFeature/g)).toHaveLength(1);
  });
  it("routes desktop and mobile service navigation to services rather than skipping it", () => {
    expect(home).toContain('scrollTo("services")');
    expect(home).toContain('["about","services","podcast"]');
    expect(home).not.toContain('scrollTo("products")');
    const services = home.slice(home.indexOf('<section id="services"'), home.indexOf("{/* ── PRODUCTS"));
    expect(services).toContain("השירותים שלנו");
    expect(services).toContain("scrollMarginTop: '160px'");
    expect(services.indexOf('title: "קליק אישי"')).toBeLessThan(services.indexOf('title: "מאגר הרווקים"'));
  });
  it("renders the product grid card with accurate pricing, Hilit-only meeting and canonical link", () => {
    const html = renderToStaticMarkup(createElement(PersonalMatchmakingFeature, { variant: "card", placement: "home_products" }));
    expect(html).toContain('data-variant="card"');
    expect(html).toContain("קליק אישי");
    expect(html).toContain("2,550 ₪");
    expect(html).toContain("2,251 ₪");
    expect(html).toContain("DATABASE299");
    expect(html).toContain("60 דקות עם הילית עצמה");
    expect(html).toContain("לפחות 5 הצעות התאמה במהלך 3 חודשים מהפגישה");
    expect(html).toContain("לא לדייטים או לזוגיות");
    expect(html).toContain('href="/personal-matchmaking?from=home_products"');
    expect(html).not.toContain("utm_source");
    expect(html.match(/<article/g)).toHaveLength(1);
  });
  it("keeps the existing full featured card for the guide offer without duplicating articles", () => {
    const html = renderToStaticMarkup(createElement(PersonalMatchmakingFeature, { placement: "home_guide_offers" }));
    expect(html).toContain('href="/personal-matchmaking?from=home_guide_offers"');
    expect(html).toContain("יום עסקים");
    expect(html).not.toContain('data-variant="card"');
    expect(html.match(/<article/g)).toHaveLength(1);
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

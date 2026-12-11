import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PERSONAL_MATCHMAKING_OFFER, PERSONAL_MATCHMAKING_FAQ, PERSONAL_MATCHMAKING_TERMS } from "../shared/personalMatchmakingOffer";
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("client/src/pages/PersonalMatchmakingSales.tsx");
const journey = read("client/src/components/PersonalMatchmakingJourney.tsx");
const app = read("client/src/App.tsx");
const terms = PERSONAL_MATCHMAKING_TERMS.map(i => i.text).join(" ");
const heroStart = page.indexOf('<section id="pm-hero"');
const hero = page.slice(heroStart, page.indexOf("</section>", heroStart) + "</section>".length);

describe("personal matchmaking conversion and service contract", () => {
  it("keeps a dedicated Hebrew product route", () => {
    expect(app.slice(app.indexOf("function HeRouter()"), app.indexOf("function App()"))).toContain('path={"/personal-matchmaking"}');
    expect(app.slice(app.indexOf("function UsRouter()"), app.indexOf("function HeRouter()"))).not.toContain('path={"/personal-matchmaking"}');
  });
  it("introduces love and Hilit before price, coupon or payment form", () => {
    expect(hero).toContain("אהבה שמתאימה לך."); expect(hero).toContain("שידוך שמתחיל איתי.");
    expect(hero).toContain("נעים להכיר, אני הילית כספי");
    expect(hero).not.toMatch(/2,550|2,251|299|price|coupon|GrowWallet/);
    expect(page.indexOf('<section id="join"')).toBeGreaterThan(page.indexOf("<PersonalMatchmakingStories"));
    expect(page).toContain("60 דקות איתי"); expect(journey).toContain("הילית עצמה");
  });
  it("uses one checkout and makes the first CTA explain the service", () => {
    expect(page.match(/<GrowWallet\b/g)).toHaveLength(1);
    expect(page).toContain('product="personal_matchmaking"');
    for (const placement of ["nav", "final", "mobile_sticky", "stories"]) expect(page).toContain(`goToCheckout("${placement}")`);
    expect(hero).toContain('scrollTo("process")');
    expect(page).toContain('scrollTo("personal-matchmaking-checkout")');
    expect(page).toContain('#personal-matchmaking-checkout { scroll-margin-top: 90px; }');
  });
  it("offers WhatsApp before the price and keeps checkout and sticky question paths measured", () => {
    expect(page.match(/href=\{WHATSAPP_URL\}/g)).toHaveLength(3);
    expect(hero).toContain("לפרטים בוואטסאפ");
    for (const placement of ["hero_questions", "checkout_questions", "sticky_questions"]) expect(page).toContain(`recordQuestion("${placement}")`);
    expect(page).toContain('eventType: "whatsapp_click"'); expect(page).toContain('action: "checkout_scroll"');
  });
  it("shows the owner-provided track record once, without attributing it to the new product", () => {
    expect(page.match(/בשנה האחרונה שידכתי מעל 400 זוגות/g)).toHaveLength(1);
    expect(page).not.toContain("400 זוגות בקליק אישי"); expect(page).toContain("שירות חדש שנולד מהשטח");
  });
  it("has correct member credit arithmetic and explicit applicability", () => {
    expect(PERSONAL_MATCHMAKING_OFFER.price - PERSONAL_MATCHMAKING_OFFER.credit).toBe(PERSONAL_MATCHMAKING_OFFER.memberPrice);
    expect(PERSONAL_MATCHMAKING_OFFER.coupon).toBe("DATABASE299");
    const answer = PERSONAL_MATCHMAKING_FAQ.find(i => i.question.includes("כבר שילמתי"))?.answer;
    expect(answer).toContain("2,251 ₪"); expect(answer).toContain("למי שכבר רכשו");
    expect(page).toContain('goToCheckout("member_offer", true)');
    expect(page).toContain('setRequestedCoupon(memberLaunch ? "DATABASE10" : PERSONAL_MATCHMAKING_OFFER.coupon)');
    expect(page).toContain("prefillCoupon={requestedCoupon}");
    expect(page).toContain("personalToken={entry.token || undefined}");
  });
  it("starts after the meeting and continues until five distinct proposals", () => {
    expect(terms).toContain("3 חודשים ממועד הפגישה");
    expect(terms).toContain("החיפוש יימשך עד השלמתן ללא תוספת תשלום");
    expect(terms).toContain("שליחה חוזרת של אותה הצעה אינה הצעה חדשה");
    expect(terms).toContain("אין התחייבות לחמישה דייטים"); expect(journey).toContain("מיד אחרי הפגישה מתחיל החיפוש");
    expect(journey).toContain("אני ממשיכה לחפש עד השלמתן, ללא תשלום נוסף");
  });
  it("keeps database and additional circles with mutual approval", () => {
    const content = PERSONAL_MATCHMAKING_FAQ.map(i => i.answer).join(" ");
    expect(content).toContain("הכניסה אליו כלולה במחיר"); expect(content).toContain("במעגלים נוספים");
    expect(content).toContain("פרטי קשר נמסרים רק לאחר אישור שני הצדדים");
    expect(journey).toContain("פרטי קשר נמסרים רק אחרי אישור שני הצדדים");
  });
  it("links dedicated terms and thank-you rather than unrelated single-session service", () => {
    expect(page).toContain('termsPath="/terms/personal-matchmaking"');
    expect(page).not.toContain('termsPath="/terms/single-session"');
    expect(page).toContain('"/thank-you/personal-matchmaking"'); expect(page).not.toContain('"/thank-you/session"');
  });
  it("promises business-day contact but not an appointment on that day", () => {
    expect(PERSONAL_MATCHMAKING_OFFER.contactPromise).toContain("בתוך יום עסקים לתיאום");
    expect(terms).toContain("אינו התחייבות לקיומה בתוך יום עסקים");
    expect(page).toContain("אחרי אישור התשלום ניצור קשר בתוך יום עסקים");
  });
  it("allows professional discretion without waiving rights or arbitrary matches", () => {
    expect(PERSONAL_MATCHMAKING_OFFER.preferencePolicy).toContain("לא לפי רשימת דרישות בלבד");
    expect(PERSONAL_MATCHMAKING_OFFER.preferencePolicy).toContain("אין בכך היתר לשלוח הצעות אקראיות");
    expect(terms).toContain("מזכויות לפי דין"); expect(terms).toContain("אין דרישה לפנייה בכתב בלבד");
  });
  it("uses responsive optimized photos, reduced motion and safe sticky CTA without an early price", () => {
    expect(page).toContain('fetchPriority="high"'); expect(read("client/src/components/PersonalMatchmakingMedia.tsx")).toContain('loading="lazy"');
    expect(page).toContain("hilit-hero-seo-480"); expect(page).toContain("prefers-reduced-motion");
    expect(page).toContain("safe-area-inset-bottom"); expect(page).toContain("IntersectionObserver");
    const sticky = page.slice(page.indexOf('{showSticky && !checkoutVisible'));
    expect(sticky).not.toMatch(/₪|price|2,550/);
    expect(page).toContain('hero.getBoundingClientRect().bottom < 70');
  });
  it("uses dedicated proof and media components and keeps long extras collapsed", () => {
    expect(page).toContain("<PersonalMatchmakingStories />"); expect(page).toContain("<PersonalMatchmakingMedia />");
    expect(page).toContain("<PersonalMatchmakingJourney />"); expect(page).not.toMatch(/wedding-ai|search_images|<blockquote/);
    expect(page).toContain("<details"); expect(page).not.toContain("<details open");
  });
  it("avoids gender slashes and long dashes in new copy", () => {
    expect(page + journey).not.toMatch(/[—–]|קיבל\/ה|חייב\/ת/);
    for (const item of [...PERSONAL_MATCHMAKING_FAQ, ...PERSONAL_MATCHMAKING_TERMS]) expect(JSON.stringify(item)).not.toMatch(/[—–]|קיבל\/ה|חייב\/ת/);
  });
});

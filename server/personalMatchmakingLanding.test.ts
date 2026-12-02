import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PERSONAL_MATCHMAKING_OFFER, PERSONAL_MATCHMAKING_FAQ, PERSONAL_MATCHMAKING_TERMS } from "../shared/personalMatchmakingOffer";
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("client/src/pages/PersonalMatchmakingSales.tsx");
const app = read("client/src/App.tsx");
const terms = PERSONAL_MATCHMAKING_TERMS.map(i => i.text).join(" ");

describe("personal matchmaking conversion and service contract", () => {
  it("keeps a dedicated Hebrew product route", () => {
    expect(app.slice(app.indexOf("function HeRouter()"), app.indexOf("function App()"))).toContain('path={"/personal-matchmaking"}');
    expect(app.slice(app.indexOf("function UsRouter()"), app.indexOf("function HeRouter()"))).not.toContain('path={"/personal-matchmaking"}');
  });
  it("puts love and the personal meeting before the payment form", () => {
    expect(page).toContain("אהבה שמתאימה לך."); expect(page).toContain("שידוך שמתחיל איתי.");
    expect(page.indexOf("<h1")).toBeLessThan(page.indexOf("<GrowWallet"));
    expect(page).toContain("60 דקות איתי"); expect(page).toContain("הילית עצמה");
  });
  it("uses one checkout with purchase CTAs rather than multiple competing forms", () => {
    expect(page.match(/<GrowWallet\b/g)).toHaveLength(1);
    expect(page).toContain('product="personal_matchmaking"');
    for (const placement of ["hero", "nav", "final", "mobile_sticky"]) expect(page).toContain(`goToCheckout("${placement}")`);
    expect(page).toContain('document.getElementById("personal-matchmaking-checkout")?.scrollIntoView');
    expect(page).toContain('#personal-matchmaking-checkout { scroll-margin-top: 90px; }');
    expect(page).not.toContain("השיחה הראשונית אינה מחייבת רכישה");
  });
  it("keeps WhatsApp a secondary question path and measures it separately", () => {
    expect(page.match(/href=\{WHATSAPP_URL\}/g)).toHaveLength(1);
    expect(page).toContain("יש שאלה לפני הרכישה?"); expect(page).toContain('eventType: "whatsapp_click"');
    expect(page).toContain('action: "checkout_scroll"');
  });
  it("shows the owner-provided yearly track record without attributing it to the new product", () => {
    expect(page).toContain("בשנה האחרונה שידכתי מעל 400 זוגות");
    expect(page).not.toContain("400 זוגות בדוך שידוך"); expect(page).toContain("שירות חדש שנולד מהשטח");
  });
  it("has correct member credit arithmetic and explicit applicability", () => {
    expect(PERSONAL_MATCHMAKING_OFFER.price - PERSONAL_MATCHMAKING_OFFER.credit).toBe(PERSONAL_MATCHMAKING_OFFER.memberPrice);
    expect(PERSONAL_MATCHMAKING_OFFER.coupon).toBe("DATABASE299");
    const answer = PERSONAL_MATCHMAKING_FAQ.find(i => i.question.includes("כבר שילמתי"))?.answer;
    expect(answer).toContain("2,251 ₪"); expect(answer).toContain("למי שכבר רכשו");
  });
  it("starts after the meeting and continues until five distinct proposals", () => {
    expect(terms).toContain("3 חודשים ממועד הפגישה");
    expect(terms).toContain("החיפוש יימשך עד השלמתן ללא תוספת תשלום");
    expect(terms).toContain("שליחה חוזרת של אותה הצעה אינה הצעה חדשה");
    expect(terms).toContain("אין התחייבות לחמישה דייטים"); expect(page).toContain("מיד אחרי הפגישה מתחיל החיפוש");
  });
  it("keeps database and additional circles with mutual approval", () => {
    const content = PERSONAL_MATCHMAKING_FAQ.map(i => i.answer).join(" ");
    expect(content).toContain("הכניסה אליו כלולה במחיר"); expect(content).toContain("במעגלים נוספים");
    expect(content).toContain("פרטי קשר נמסרים רק לאחר אישור שני הצדדים");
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
  it("has responsive images, reduced motion and sticky CTA safe areas", () => {
    expect(page).toContain('fetchPriority="high"'); expect(page).toContain('loading="lazy"');
    expect(page).toContain("prefers-reduced-motion"); expect(page).toContain("safe-area-inset-bottom");
    expect(page).toContain("IntersectionObserver");
  });
  it("uses approved media through a dedicated component", () => {
    expect(page).toContain("<PersonalMatchmakingStories />"); expect(page).not.toMatch(/wedding-ai|search_images|<blockquote/);
  });
  it("avoids gender slashes and long dashes in new copy", () => {
    expect(page).not.toMatch(/[—–]/);
    for (const item of [...PERSONAL_MATCHMAKING_FAQ, ...PERSONAL_MATCHMAKING_TERMS]) expect(JSON.stringify(item)).not.toMatch(/[—–]|קיבל\/ה|חייב\/ת/);
  });
});

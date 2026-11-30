import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
// JSX line wrapping must not change the offer-copy regression checks.
const page = readFileSync(
  resolve(root, "client/src/pages/PersonalMatchmakingSales.tsx"),
  "utf8"
).replace(/\s+/g, " ");
const app = readFileSync(resolve(root, "client/src/App.tsx"), "utf8");
const testimonials = readFileSync(
  resolve(root, "client/src/components/DatabaseTestimonials.tsx"),
  "utf8"
);

describe("personal matchmaking landing page", () => {
  it("registers a dedicated Israeli route, not a US route", () => {
    expect(app).toContain(
      'const PersonalMatchmakingSales = lazy(() => import("@/pages/PersonalMatchmakingSales"));'
    );
    const route =
      '<Route path={"/personal-matchmaking"} component={PersonalMatchmakingSales} />';
    const israeliRouter = app.slice(
      app.indexOf("function HeRouter()"),
      app.indexOf("function App()")
    );
    const usRouter = app.slice(
      app.indexOf("function UsRouter()"),
      app.indexOf("function HeRouter()")
    );
    expect(israeliRouter).toContain(route);
    expect(usRouter).not.toContain(route);
    expect(page).toContain('page: "/personal-matchmaking"');
  });

  it("makes the meeting and matchmaking personal with Hilit rather than staff", () => {
    expect(page).toContain("פגישה אישית 1:1 עם הילית");
    expect(page).toContain("פגישה אישית איתי, לא עם איש צוות");
    expect(page).toContain("במסלול הזה הפגישה וההתאמות הן איתי באופן אישי");
    expect(page).toContain(
      "במסלול הליווי העבודה יכולה להיעשות גם עם איש או אשת צוות שעובדים בשיטה שלי"
    );
    expect(page).toContain("אני עוברת על המאגר בעצמי, בודקת את שני הצדדים");
  });

  it("promises at least five proposals within three months, not a cap of five", () => {
    expect(page).toContain("לפחות 5 הצעות התאמה בתוך 3 חודשים");
    expect(page).toContain("5 הצעות התאמה לפחות");
    expect(page).toContain("5 התאמות לפחות בתוך 3 חודשים");
    expect(page).toContain('promise: "5_plus_matches_3_months"');
    expect(page).not.toMatch(/עד\s+5\s+(?:הצעות|התאמות)/);
  });

  it("continues searching after the period until five proposals are completed", () => {
    expect(page).toContain(
      "ואם עדיין לא נמצאו 5 התאמות בתוך התקופה, ממשיכים לחפש ולשלוח עד שמגיעים ל־5 הצעות, בכפוף לתנאי השירות"
    );
    expect(page).toContain(
      "במקרה שלא נמצאו 5 הצעות בתקופת 3 החודשים, יימשך החיפוש עד השלמתן, בהתאם לתנאי השירות"
    );
  });

  it("includes database entry and ongoing membership without extra fees", () => {
    expect(page).toContain("כניסה למאגר ללא עלויות נוספות");
    expect(page).toContain("הכניסה למאגר כלולה במסלול, ללא עלות נוספת");
    expect(page).toContain("אין עלויות נוספות במהלך המסלול");
    expect(page).toContain("ממשיכים להיות במאגר גם לאחר 3 החודשים");
    expect(page).toContain(
      "גם לאחר שלושת החודשים ממשיכים להיות חברים במאגר ללא תשלום נוסף, בהתאם לתנאי השירות"
    );
  });

  it("includes personal WhatsApp communication and measured lead CTAs", () => {
    expect(page).toContain("תקשורת אישית עם הילית בוואטסאפ");
    expect(page).toContain("כדי לדייק את ההצעות וללוות אתכם לאורך הדרך");
    expect(page).toContain("https://wa.me/972552442334?text=");
    expect(page).toContain("encodeURIComponent(");
    expect(page.match(/href=\{WHATSAPP_URL\}/g)).toHaveLength(2);
    expect(page).toContain('recordCta("hero")');
    expect(page).toContain('recordCta("bottom")');
    expect(page).toContain("personal_matchmaking_3m5matches");
    expect(page).toContain('eventType: "whatsapp_click"');
    expect(page).toContain('offer: "personal_matchmaking_5_plus_matches"');
    expect(page).toContain(
      'trackLead({ content_name: "מסלול שידוך אישי עם הילית" })'
    );
  });

  it("allows relevant matches from circles outside the database with consent", () => {
    expect(page).toContain("במידת הצורך אני מחפשת גם במעגלים שאינם במאגר");
    expect(page).toContain("התאמות גם מתוך מעגלים נוספים");
    expect(page).toContain(
      "כאשר אני מזהה התאמה רלוונטית במעגלים נוספים, אפשר לבדוק גם אותה, בכפוף להסכמה ולתהליך המתאים"
    );
  });

  it("describes the planned 299 NIS credit for existing database purchasers", () => {
    expect(page).toContain("כבר רכשתם את המאגר?");
    expect(page).toContain(
      "בעת פתיחת המכירה יוגדר קוד ייעודי למי שכבר רכשו את המאגר"
    );
    expect(page).toContain("זיכוי של 299 ש״ח על עלות המאגר");
    expect(page).toContain(
      "הקוד, תנאי הזיכוי ואופן המימוש יאושרו ויוצגו לפני התשלום"
    );
    expect(page).toContain(
      "הקוד ותנאי הזיכוי יוגדרו בעת פתיחת המכירה, לפני התשלום"
    );
  });

  it("remains a non-binding lead page without checkout or coupon implementation", () => {
    expect(page).toContain("השיחה הראשונית אינה מחייבת רכישה");
    expect(page).toContain("הפנייה אינה מחייבת רכישה");
    expect(page).toContain("המחיר והתנאים יימסרו לפני כל תשלום");
    expect(page).not.toContain("₪2,600");
    expect(page).not.toMatch(
      /\b(?:GrowWallet|GrowPayment|createPayment|initiateCheckout|checkoutSession|couponCode|applyCoupon|validateCoupon|useMutation)\b/
    );
    expect(page).not.toMatch(/<(?:form|input|iframe)\b/);
    expect(page).not.toMatch(
      /(?:href|src)\s*=\s*["'][^"']*(?:checkout|payment|coupon)/i
    );
    expect(page).not.toMatch(/\btrack(?:Purchase|InitiateCheckout)\s*\(/);
  });

  it("reuses approved DatabaseTestimonials instead of adding unapproved quotes", () => {
    expect(page).toContain(
      'import DatabaseTestimonials from "@/components/DatabaseTestimonials";'
    );
    expect(page).toContain("<DatabaseTestimonials />");
    expect(testimonials).toContain("DATABASE_APPROVED_TESTIMONIALS");
    expect(testimonials).toContain(
      "trpc.publicProof.approvedTestimonials.useQuery"
    );
    expect(page).not.toMatch(/<blockquote\b/);
    expect(page).toContain("לא מציגים כאן הבטחות");
  });

  it("honestly distinguishes proposals from mutual interest or a relationship guarantee", () => {
    expect(page).toContain("האם 5 התאמות מבטיחות זוגיות?");
    expect(page).toContain("לא. 5 הצעות הן התחייבות לתהליך חיפוש");
    expect(page).toContain(
      "כל אדם בוחר בעצמו אם להתקדם, ואין הבטחה ששני הצדדים ירצו להמשיך או שתיווצר זוגיות"
    );
    expect(page).toContain(
      "אין התחייבות ששני הצדדים יאשרו את ההיכרות, ימשיכו בקשר או שתיווצר זוגיות"
    );
    expect(page).toContain("לא הבטחה שכל אדם יתאים");
  });

  it("offers in-person meetings in Ramat Hasharon or Tel Aviv and remote Zoom meetings", () => {
    expect(page).toContain(
      "המפגש יכול להתקיים ברמת השרון, בתל אביב או דרך Zoom, לפי בחירתכם"
    );
  });
});

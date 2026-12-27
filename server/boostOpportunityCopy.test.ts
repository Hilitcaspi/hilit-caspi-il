import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ getDb: vi.fn(() => { throw new Error("Live DB forbidden in content test"); }) }));
vi.mock("mysql2/promise", () => ({ default: { createPool: () => { throw new Error("Live DB forbidden"); } } }));
import { buildBoostOpportunityCopy } from "./boostOpportunityCopy";
import { buildBoostOpportunityEmail } from "./lifecycleEmailQueue";
import { addEmailContactNotice } from "./emailContactNotice";

const link = "https://hilitcaspi.com/my-profile?email=synthetic%40example.com&token=synthetic-private-token&tab=boost&boostMatch=104#boost-option-104";
const firstName = "בדיקה";
const preview = { age: 38, region: "מרכז הארץ", occupation: "טכנולוגיה והנדסה", height: 182, education: "תואר ראשון" };

describe("optional Boost explanation with exact anonymous preview", () => {
  it("clearly separates included database proposals from optional paid Boost in HTML and text", () => {
    const copy = buildBoostOpportunityCopy({ firstName, score: 75, link, preview });
    for (const content of [copy.bodyHtml, copy.textBody]) {
      for (const phrase of ["כלולות בהרשמה שלך, ללא תשלום נוסף", "60% עד 79%", "אין חובה להשתמש בו", "אינו תנאי לקבלת ההתאמות הרגילות", "19.90 ₪", "קרדיט זמין או הטבת Plus זמינה", "במקום לשלם שוב", "פתיחת הקישור במייל אינה שולחת הצעה ואינה מחייבת"]) expect(content).toContain(phrase);
      expect(content).not.toContain("Boost חינם");
      expect(content).not.toContain("LOVE20");
    }
    expect(copy.ctaLabel).toBe("לצפייה באפשרות הנוספת");
    expect(copy.textBody).toContain(link);
  });

  it("renders actual anonymous facts in HTML and text before the optional-payment explanation", () => {
    const copy = buildBoostOpportunityCopy({ firstName, score: 75, link, preview });
    for (const content of [copy.bodyHtml, copy.textBody]) {
      for (const value of ["38", "מרכז הארץ", "טכנולוגיה והנדסה", "182 ס״מ", "תואר ראשון"]) expect(content).toContain(value);
      expect(content.indexOf("מרכז הארץ")).toBeLessThan(content.indexOf("19.90"));
      expect(content).toContain("הזמינות נבדקת שוב בכניסה");
      expect(content).not.toContain("הילית בחרה");
    }
    expect(copy.bodyHtml).toContain('role="presentation"');
  });

  it("omits missing or non-finite facts without inventing them", () => {
    const copy = buildBoostOpportunityCopy({ firstName, score: 65, link, preview: { age: NaN, region: null, occupation: null, height: Infinity, education: null } });
    expect(copy.bodyHtml).not.toMatch(/NaN|Infinity|לא צוין|ס״מ/);
    expect(copy.textBody).not.toMatch(/NaN|Infinity|גיל:|אזור:|גובה:/);
  });

  it.each([0, 17, 121, -1])("does not render an invalid age %s", age => {
    const copy = buildBoostOpportunityCopy({ firstName, score: 65, link, preview: { ...preview, age } });
    expect(copy.textBody).not.toContain(`גיל: ${age}\n`);
  });

  it("only renders the allowlist even if an object contains extra counterpart fields", () => {
    const copy = buildBoostOpportunityCopy({ firstName, score: 65, link, preview: { ...preview, name: "PRIVATE_COUNTERPART", email: "private@example.invalid", phone: "PRIVATE_PHONE", photoUrl: "PRIVATE_PHOTO", about: "PRIVATE_ABOUT", reasons: ["PRIVATE_REASON"] } as any });
    expect(JSON.stringify(copy)).not.toMatch(/PRIVATE_|private@example/);
  });

  it("escapes fact values in HTML and preserves the exact destination", () => {
    const copy = buildBoostOpportunityCopy({ firstName, score: 65, link, preview: { ...preview, occupation: '<img src=x onerror="bad">' } });
    expect(copy.bodyHtml).toContain("&lt;img");
    expect(copy.bodyHtml).not.toContain("<img src=x");
    expect(copy.bodyHtml.match(/<img\s/g)).toHaveLength(1);
    const href = /href="([^"]+)"/.exec(copy.bodyHtml)![1].replace(/&amp;/g, "&");
    expect(href).toBe(link);
  });

  it("uses the existing generic silhouette in an email-safe small square, never a counterpart image", () => {
    const copy = buildBoostOpportunityCopy({ firstName, score: 65, link, preview: { ...preview, photoUrl: "https://private.example/REAL_PROFILE.jpg" } as any });
    expect(copy.bodyHtml).toContain('src="https://hilitcaspi.com/email-assets/boost-anonymous-thumbnail.png"');
    expect(copy.bodyHtml).toContain('width="80" height="80"');
    expect(copy.bodyHtml).toContain('alt="צללית אנונימית, לא תמונת הפרופיל"');
    expect(copy.bodyHtml).not.toMatch(/REAL_PROFILE|private\.example|filter:|backdrop-filter:|blur\(/);
    expect(copy.textBody).not.toContain(".png");
    expect(copy.bodyHtml.match(/<img\s/g)).toHaveLength(1);
  });

  it("renders the real wrapper, card URL, neutral copy and service contact notice", () => {
    const result = buildBoostOpportunityEmail({ firstName, score: 75, link, preview, recipientEmail: "synthetic@example.com" });
    expect(result.htmlBody).toContain(`href="${link}"`);
    expect(result.htmlBody).toContain("75% התאמה במסלול Boost");
    expect(result.subject).toContain("אפשרות נוספת לבחירה");
    const visibleCopy = result.htmlBody.replace(/<[^>]*>/g, "");
    expect(visibleCopy).not.toMatch(/\/[תה]|[א-ת]—[א-ת]/);
    const decorated = addEmailContactNotice({ htmlContent: result.htmlBody, textContent: result.textBody });
    expect(decorated.htmlContent.match(/data-hilit-email-contact="notice-v1"/g)).toHaveLength(1);
    expect(decorated.htmlContent).toContain("אין להשיב למייל זה");
    expect(decorated.htmlContent).toContain("https://wa.me/972552442334");
  });
});

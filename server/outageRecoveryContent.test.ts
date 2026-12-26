import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { addEmailContactNotice, EMAIL_CONTACT_WHATSAPP_URL } from "./emailContactNotice";
import { buildOutageRecoveryNewsletter, buildOutageRecoverySms, formatOutageRecoveryExpiry, OUTAGE_RECOVERY_SLOGAN, type OutageRecoveryContentInput } from "./outageRecoveryContent";

const input: OutageRecoveryContentInput = {
  code: "LOVE20", endsAt: "2026-12-30T00:00:00+02:00",
  offerUrl: "https://hilitcaspi.com/?coupon=LOVE20&utm_campaign=outage-recovery-dec2026",
  unsubscribeUrl: "https://hilitcaspi.com/unsubscribe?preview=1",
};

describe("outage recovery content is draft-only", () => {
  it("uses shared slogan, warm apology, honest one-off offer and general examples", () => {
    const email = buildOutageRecoveryNewsletter(input);
    const sms = buildOutageRecoverySms(input);
    for (const content of [email.htmlContent, email.textContent, sms]) {
      expect(content).toContain(OUTAGE_RECOVERY_SLOGAN);
      expect(content).toContain("אני מצטערת");
      expect(content).toContain("מחווה חדפעמית בעקבות התקלה");
      expect(content).toContain("LOVE20");
      expect(content).toContain("20%");
      expect(content).not.toContain("48 שעות");
      expect(content).toContain("עד סוף יום שלישי, 29.12 בלבד");
      expect(content).toContain("29.12.2026 בשעה 23:59, שעון ישראל");
      expect(content).toContain("ללא כפל קופונים");
      expect(content).toContain("20% ההנחה מחושבים לאחר הקיזוז הקיים שאומת");
      expect(content).not.toContain("MEAHAVA20");
      expect(content).not.toMatch(/מעולם|אף פעם|לא נרשם תשלום|התשלום שלך נכשל|לא הצלחת|מבטיחה|זוגיות מובטחת|—|את\/ה/);
      expect(content).not.toMatch(/Plus|פלוס|חיוב ראשון|כל המוצרים/);
    }
    for (const product of ["מאגר ההיכרויות", "מדריך", "קורס", "פגישה אישית", "קליק האישי"]) {
      expect(email.htmlContent).toContain(product);
      expect(email.textContent).toContain(product);
    }
    expect(email.htmlContent).toContain('lang="he" dir="rtl"');
    expect(email.htmlContent).toContain("database-now-hilit-hero_cde5a6ed.jpg");
  });

  it("adds top no-reply and bottom small WhatsApp using the existing idempotent helper", () => {
    const email = buildOutageRecoveryNewsletter(input);
    expect(email.htmlContent).toContain('data-hilit-email-contact="notice-v1"');
    expect(email.htmlContent).toContain('data-hilit-email-contact="footer-v1"');
    expect(email.htmlContent.indexOf("אין להשיב למייל זה")).toBeLessThan(email.htmlContent.indexOf("HILIT CASPI"));
    expect(email.htmlContent).toContain("יצירת קשר בווטסאפ");
    expect(email.htmlContent).toContain(EMAIL_CONTACT_WHATSAPP_URL);
    expect(email.textContent.startsWith("אין להשיב למייל זה\n\n")).toBe(true);
    expect(addEmailContactNotice(email)).toEqual({ htmlContent: email.htmlContent, textContent: email.textContent });
  });

  it("formats absolute Israel dates in both winter and summer independently of local timezone", () => {
    expect(formatOutageRecoveryExpiry("2026-12-29T22:00:00Z")).toBe("29.12.2026 בשעה 23:59, שעון ישראל");
    expect(formatOutageRecoveryExpiry("2026-07-01T21:00:00Z")).toBe("01.07.2026 בשעה 23:59, שעון ישראל");
    expect(formatOutageRecoveryExpiry(Date.parse(input.endsAt as string))).toBe(formatOutageRecoveryExpiry(input.endsAt));
    expect(formatOutageRecoveryExpiry(new Date(input.endsAt))).toBe(formatOutageRecoveryExpiry(input.endsAt));
    for (const endsAt of [NaN, Infinity, 0, -1, "2026-12-28", "2026-12-28T19:30", "tomorrow", "2026-12-29T23:00:00+02:00", new Date(NaN)]) {
      expect(() => buildOutageRecoveryNewsletter({ ...input, endsAt })).toThrow();
    }
  });

  it("escapes HTML while keeping plain text plain and never leaks HTML into a text greeting", () => {
    const email = buildOutageRecoveryNewsletter({ ...input, firstName: '<script> &', eligibilityFootnote: '<b>תנאים</b>' });
    expect(email.htmlContent).toContain("&lt;script&gt;");
    expect(email.htmlContent).not.toContain("<script>");
    expect(email.textContent).toContain("היי <script>,");
    expect(email.textContent).not.toContain("&lt;script&gt;");
    expect(email.htmlContent).toContain("&lt;b&gt;תנאים&lt;/b&gt;");
    expect(email.htmlContent).toContain("&amp;utm_campaign=");
  });

  it("accepts an optional approved eligibility note and always keeps no-stacking copy", () => {
    const note = "ההטבה למוצרים הזכאים בלבד. תנאי קליק מוצגים בקופה.";
    expect(buildOutageRecoveryNewsletter({ ...input, eligibilityFootnote: note }).textContent).toContain(note);
    expect(buildOutageRecoverySms({ ...input, eligibilityFootnote: note })).toContain("ללא כפל קופונים.");
    expect(() => buildOutageRecoverySms({ ...input, eligibilityFootnote: "א".repeat(1201) })).toThrow();
  });

  it("rejects unrelated codes, external links, private routes and identity query fields", () => {
    expect(() => buildOutageRecoverySms({ ...input, code: "MATCH10" as "LOVE20" })).toThrow();
    for (const offerUrl of ["https://evil.example/", "http://hilitcaspi.com/", "/join", "https://hilitcaspi.com/crm", "https://hilitcaspi.com/click-map", "https://hilitcaspi.com/?email=synthetic%40example.com", "https://hilitcaspi.com/?coupon=MATCH10", "https://hilitcaspi.com/?coupon=LOVE20&coupon=LOVE20", "https://hilitcaspi.com/#private", "https://user:pass@hilitcaspi.com/"]) {
      expect(() => buildOutageRecoveryNewsletter({ ...input, offerUrl })).toThrow();
    }
    for (const unsubscribeUrl of ["https://evil.example/unsubscribe?token=synthetic", "https://hilitcaspi.com/unsubscribe?email=synthetic%40example.com", "https://hilitcaspi.com/unsubscribe", "https://hilitcaspi.com/unsubscribe?token=a&token=b"]) {
      expect(() => buildOutageRecoverySms({ ...input, unsubscribeUrl })).toThrow();
    }
  });

  it("is deterministic, independent of the old recovery offer, and has no operational imports", () => {
    expect(buildOutageRecoveryNewsletter(input)).toEqual(buildOutageRecoveryNewsletter(input));
    const source = readFileSync(new URL("./outageRecoveryContent.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from ["'].*(?:db|brevo|vibrate|grow|purchaseRecovery|scheduler)/i);
    expect(source).not.toMatch(/\b(?:fetch|setTimeout|setInterval|Date\.now)\s*\(/);
    expect(source).not.toContain("2026-10-26");
  });
});

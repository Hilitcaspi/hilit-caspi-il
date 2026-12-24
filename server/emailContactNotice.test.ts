import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { addEmailContactNotice, EMAIL_CONTACT_WHATSAPP_URL, EMAIL_NO_REPLY_NOTICE } from "./emailContactNotice";
import { sendEmail, sendEmailBatch } from "./brevo";
import { EMAIL_SEQUENCES, buildMatchProposalEmail, buildContactRevealEmail, renderTemplate } from "./emailTemplates";
import { buildMatchResponseReminderEmail } from "./matchResponseReminderContent";

const recipient = "synthetic@example.test";
const signedUnsubscribe = "https://hilitcaspi.com/unsubscribe?token=synthetic-signed";
const yesUrl = "https://hilitcaspi.com/match/respond?token=synthetic-token&response=yes";
const noUrl = "https://hilitcaspi.com/match/respond?token=synthetic-token&response=no";
const match = {
  firstName: "דוגמה", matchFirstName: "דוגמה נוספת", matchAge: 40, matchCity: "תל אביב",
  compatibilityScore: 90, hilitsNote: "אהבה לטיולים ושיחה", yesUrl, noUrl,
  recipientEmail: recipient, singleId: 123,
};
const input = {
  to: { email: recipient, name: "דוגמה" }, subject: "מייל סינתטי",
  htmlContent: `<html lang="he"><body><p>תוכן קיים</p><a href="${yesUrl}">כן</a><a href="${signedUnsubscribe}">הסרה</a></body></html>`,
  textContent: `תוכן קיים\n${yesUrl}\n${signedUnsubscribe}`,
};
const documentOf = (html: string): Document => new JSDOM(html).window.document;
const links = (html: string) => Array.from(documentOf(html).querySelectorAll("a")).map(a => a.getAttribute("href"));

function expectChrome(html: string, english = false) {
  const doc = documentOf(html);
  const notices = doc.querySelectorAll('[data-hilit-email-contact="notice-v1"]');
  const footers = doc.querySelectorAll('[data-hilit-email-contact="footer-v1"]');
  expect(notices).toHaveLength(1);
  expect(footers).toHaveLength(1);
  expect(notices[0].textContent).toBe(english ? "Please do not reply to this email" : EMAIL_NO_REPLY_NOTICE);
  expect(footers[0].querySelector("a")?.getAttribute("href")).toBe(EMAIL_CONTACT_WHATSAPP_URL);
  expect(footers[0].textContent).toBe(english ? "Contact us on WhatsApp" : "יצירת קשר בווטסאפ");
  expect(notices[0].getAttribute("dir")).toBe(english ? "ltr" : "rtl");
  expect(footers[0].getAttribute("dir")).toBe(english ? "ltr" : "rtl");
  expect(doc.body.lastElementChild).toBe(footers[0]);
}

describe("shared customer email contact content", () => {
  it("adds restrained top and bottom blocks without changing any original link", () => {
    const result = addEmailContactNotice(input);
    expectChrome(result.htmlContent);
    expect(links(result.htmlContent)).toEqual([...links(input.htmlContent), EMAIL_CONTACT_WHATSAPP_URL]);
    expect(result.htmlContent).toContain(input.htmlContent.match(/<p>[\s\S]*<\/a>/)![0]);
    expect(result.textContent).toBe(`${EMAIL_NO_REPLY_NOTICE}\n\n${input.textContent}\n\nיצירת קשר בווטסאפ: ${EMAIL_CONTACT_WHATSAPP_URL}`);
  });

  it("is byte-idempotent in HTML and text", () => {
    const once = addEmailContactNotice(input);
    expect(addEmailContactNotice(once)).toEqual(once);
  });

  it("keeps a hidden preheader first, before the visible notice", () => {
    const preheader = '<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">תצוגה מקדימה קיימת</div>';
    const result = addEmailContactNotice({ htmlContent: `<html><body>\n${preheader}\n<main>תוכן</main></body></html>` });
    expect(result.htmlContent.indexOf(preheader)).toBeLessThan(result.htmlContent.indexOf('data-hilit-email-contact="notice-v1"'));
    expectChrome(result.htmlContent);
  });

  it.each([
    '<p>קטע HTML</p>',
    '<HTML lang="he"><BODY class="mail"><p>מסמך</p></BODY></HTML>',
  ])("supports fragments and case-insensitive body tags", htmlContent => {
    const result = addEmailContactNotice({ htmlContent });
    expectChrome(result.htmlContent);
    expect(result.textContent).toBeUndefined();
    expect(addEmailContactNotice(result)).toEqual(result);
  });

  it("keeps English mail in English and LTR", () => {
    const result = addEmailContactNotice({ htmlContent: '<html lang="en-US"><body>Hello</body></html>', textContent: "Hello" });
    expectChrome(result.htmlContent, true);
    expect(result.textContent).toMatch(/^Please do not reply to this email\n\nHello/);
    expect(result.htmlContent).not.toContain(EMAIL_NO_REPLY_NOTICE);
  });

  it("replaces only exact obsolete reply invitations in queued content", () => {
    const original = "אפשר לענות על המייל הזה ישירות, או לשלוח לי וואטסאפ:";
    const result = addEmailContactNotice({ htmlContent: `<p>${original}</p><p>פשוט ענה למייל הזה עם ערך אחד שחשוב לך בבת זוג.</p>`, textContent: "אפשר לענות על המייל הזה, או לשלוח וואטסאפ:\n(ענה למייל הזה)" });
    expect(result.htmlContent).not.toContain(original);
    expect(result.htmlContent).toContain("אפשר לשלוח לי תשובה בווטסאפ:");
    expect(result.htmlContent).toContain("ערך אחד שחשוב לך בקשר.");
    expect(result.textContent).not.toContain("ענה למייל");
    expect(result.textContent).toContain("בהודעה בווטסאפ");
  });

  it.each([
    "פשוט כתבי לי במייל עם הפרטים - אני קוראת הכול.",
    "פשוט כתבי לי במייל עם ערך אחד שחשוב לך בבן זוג.",
    "(כתבי לי במייל)",
  ])("redirects legacy women's queued reply copy: %s", oldCopy => {
    const result = addEmailContactNotice({ htmlContent: `<p>${oldCopy}</p>`, textContent: oldCopy });
    expect(result.htmlContent).not.toContain("כתבי לי במייל");
    expect(result.textContent).not.toContain("כתבי לי במייל");
    expect(result.textContent).toContain("בווטסאפ");
  });

  it("preserves proposal yes/no URLs and never moves a response into WhatsApp", () => {
    const template = buildMatchProposalEmail(match);
    const decorated = addEmailContactNotice({ htmlContent: template.htmlBody, textContent: template.textBody });
    expectChrome(decorated.htmlContent);
    expect(links(decorated.htmlContent)).toEqual([...links(template.htmlBody), EMAIL_CONTACT_WHATSAPP_URL]);
    expect(decorated.textContent).toContain(yesUrl);
    expect(decorated.textContent).toContain(noUrl);
  });

  it("preserves reminder deadline and intent URLs", () => {
    const template = buildMatchResponseReminderEmail({ ...match, responseUrl: "https://hilitcaspi.com/match/respond?token=synthetic-token", responseDeadline: Date.parse("2026-12-25T18:00:00+02:00") });
    const decorated = addEmailContactNotice({ htmlContent: template.htmlBody, textContent: template.textBody });
    expectChrome(decorated.htmlContent);
    expect(links(decorated.htmlContent)).toEqual([...links(template.htmlBody), EMAIL_CONTACT_WHATSAPP_URL]);
    expect(decorated.textContent).toContain("25/12/2026, 18:00");
  });

  it("preserves mutual contact reveal content and mail preferences", () => {
    const template = buildContactRevealEmail({ ...match, gender: "other", matchPhone: "0500000000", matchEmail: "other@example.test", preDateTip: "טיפ סינתטי", dashboardUrl: "https://hilitcaspi.com/my-profile" });
    const decorated = addEmailContactNotice({ htmlContent: template.htmlBody, textContent: template.textBody });
    expectChrome(decorated.htmlContent);
    expect(links(decorated.htmlContent)).toEqual([...links(template.htmlBody), EMAIL_CONTACT_WHATSAPP_URL]);
    expect(decorated.textContent).toContain("other@example.test");
  });

  for (const [journey, templates] of Object.entries(EMAIL_SEQUENCES)) {
    it(`covers every ${journey} template, including standalone HTML and English`, () => {
      expect(templates.length).toBeGreaterThan(0);
      for (const template of templates) {
        const rendered = renderTemplate(template, { firstName: "דוגמה", recipientEmail: recipient }, recipient);
        const decorated = addEmailContactNotice({ htmlContent: rendered.htmlBody, textContent: rendered.textBody });
        expectChrome(decorated.htmlContent, journey.startsWith("en_"));
        expect(decorated).toEqual({ htmlContent: rendered.htmlBody, textContent: rendered.textBody });
        expect(links(decorated.htmlContent)).toEqual(links(rendered.htmlBody));
        expect(addEmailContactNotice(decorated)).toEqual(decorated);
        expect(decorated.htmlContent).not.toContain("ענה למייל הזה");
        expect(decorated.textContent).not.toContain("אפשר לענות על המייל הזה");
      }
    });
  }
});

describe("actual Brevo payload decoration (provider isolated)", () => {
  const fetcher = vi.fn();
  beforeEach(() => {
    vi.stubEnv("BREVO_API_KEY", "synthetic-provider-key");
    vi.stubEnv("JWT_SECRET", "synthetic-contact-notice-test-secret-only");
    fetcher.mockReset().mockResolvedValue(new Response(JSON.stringify({ messageId: "synthetic-id", messageIds: ["synthetic-id"] }), { status: 201 }));
    vi.stubGlobal("fetch", fetcher);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const payload = () => JSON.parse(String(fetcher.mock.calls[0][1].body));

  it("decorates single sends without changing sender, recipient, subject or success", async () => {
    expect(await sendEmail(input)).toEqual({ success: true, messageId: "synthetic-id" });
    const body = payload();
    expectChrome(body.htmlContent);
    expect(body.sender).toEqual({ name: "הילית כספי", email: "hilit@hilitcaspi.com" });
    expect(body.to).toEqual([input.to]);
    expect(body.subject).toBe(input.subject);
    expect(body.textContent).toContain(EMAIL_NO_REPLY_NOTICE);
    expect(body.htmlContent).toContain(signedUnsubscribe);
    expect(body).not.toHaveProperty("customerContactNotice");
    expect(body).not.toHaveProperty("replyTo");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("covers queued legacy HTML and shared plain text on every batch version", async () => {
    const versions = [
      { to: [input.to], htmlContent: input.htmlContent },
      { to: [{ email: "second@example.test" }], htmlContent: '<html lang="en"><body>English</body></html>', textContent: "Original English" },
    ];
    const snapshot = JSON.stringify(versions);
    const result = await sendEmailBatch({ subject: input.subject, textContent: input.textContent, versions, idempotencyKey: "synthetic-idempotency-key" });
    expect(result).toEqual({ success: true, messageIds: ["synthetic-id"] });
    const body = payload();
    expectChrome(body.messageVersions[0].htmlContent);
    expectChrome(body.messageVersions[1].htmlContent, true);
    expect(body.messageVersions[0].textContent).toContain(EMAIL_NO_REPLY_NOTICE);
    expect(body.messageVersions[1].textContent).toContain("Please do not reply");
    expect(body.textContent).toContain(EMAIL_NO_REPLY_NOTICE);
    expect(body.textContent).toContain(`יצירת קשר בווטסאפ: ${EMAIL_CONTACT_WHATSAPP_URL}`);
    expect(body.headers).toEqual({ idempotencyKey: "synthetic-idempotency-key" });
    expect(body.messageVersions.map((v: any) => v.to)).toEqual(versions.map(v => v.to));
    expect(JSON.stringify(versions)).toBe(snapshot);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("still personalizes legacy unsubscribe links for each batch recipient", async () => {
    await sendEmailBatch({ subject: "test", versions: [recipient, "second@example.test"].map(email => ({ to: [{ email }], htmlContent: `<p>מקור</p><a href="https://hilitcaspi.com/unsubscribe?email=${email}">הסרה</a>` })), idempotencyKey: "unsubscribe-test" });
    const versions = payload().messageVersions;
    expect(versions[0].htmlContent).toContain("/unsubscribe?token=");
    expect(versions[1].htmlContent).toContain("/unsubscribe?token=");
    expect(versions[0].htmlContent).not.toEqual(versions[1].htmlContent);
    expect(versions[0].htmlContent).not.toContain("?email=");
  });

  it("allows explicit internal alerts to keep their original content", async () => {
    await sendEmail({ ...input, customerContactNotice: false });
    expect(payload().htmlContent).toBe(input.htmlContent);
    expect(payload().textContent).toBe(input.textContent);
    expect(payload()).not.toHaveProperty("customerContactNotice");
  });

  it("keeps internal batch opt-out out of the provider payload", async () => {
    await sendEmailBatch({ subject: "internal", versions: [{ to: [input.to], htmlContent: input.htmlContent, textContent: input.textContent }], idempotencyKey: "internal-test", customerContactNotice: false });
    expect(payload().messageVersions[0].htmlContent).toBe(input.htmlContent);
    expect(payload()).not.toHaveProperty("customerContactNotice");
  });

  it("never calls the provider for blocked recipients", async () => {
    await sendEmail({ ...input, to: { email: "pazitvardi@walla.co.il" } });
    await sendEmailBatch({ subject: input.subject, versions: [{ to: [{ email: "pazitvardi@walla.co.il" }], htmlContent: input.htmlContent }], idempotencyKey: "blocked-test" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps an ambiguous provider result and does not retry", async () => {
    fetcher.mockRejectedValue(new Error("synthetic timeout"));
    expect((await sendEmail(input)).success).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("preserves duplicate acknowledgement semantics without retry", async () => {
    fetcher.mockResolvedValue(new Response(JSON.stringify({ code: "duplicate_parameter" }), { status: 400 }));
    const result = await sendEmailBatch({ subject: input.subject, versions: [{ to: [input.to], htmlContent: input.htmlContent }], idempotencyKey: "same-key" });
    expect(result).toEqual({ success: true, duplicate: true, messageIds: [] });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

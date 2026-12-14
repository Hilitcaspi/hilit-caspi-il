import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildMatchResponseReminderEmail,
  buildMatchResponseReminderSms,
  formatMatchReminderDeadline,
} from "./matchResponseReminderContent";
import { buildMatchProposalEmail } from "./emailTemplates";

const params = {
  firstName: "נועה",
  matchFirstName: "יואב",
  responseUrl: "https://hilitcaspi.com/match/respond?token=synthetic_own-token-24h",
  responseDeadline: Date.parse("2026-12-12T10:00:00Z"),
  recipientEmail: "recipient@example.invalid",
  singleId: 101,
};
const message = "התקבלה כבר תשובה מהצד השני, והוא ממתין לתשובתך.";
const deadline = "12/12/2026, 12:00";
function visibleText(html: string): string {
  return html.replace(/<style[^>]*>[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}
beforeEach(() => {
  vi.stubEnv("JWT_SECRET", "synthetic-reminder-test-signing-key");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("NETWORK_FORBIDDEN"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("approved neutral reminder content", () => {
  it("states only that a reply arrived and the other side is waiting, never its yes/no", () => {
    const email = buildMatchResponseReminderEmail(params);
    const sms = buildMatchResponseReminderSms(params);
    expect(email.subject).toBe("ההתאמה מחכה לתשובתך");
    for (const output of [email.htmlBody, email.textBody, sms]) {
      expect(output).toContain(message);
      expect(output).not.toMatch(/התקבל אישור|יואב אישר|הצד השני אישר|הצד השני סירב|אמר כן|אמר לא/);
      expect(output).toContain("יואב");
      expect(output).toContain(deadline);
      expect(output).toContain("שעון ישראל");
    }
  });
  it("uses the original full public proposal card, real Hilit photo and safe image URL", () => {
    const details = { ...params, matchAge: 38, matchCity: "תל אביב", matchGender: "male" as const,
      matchHeight: 182, matchEducation: "bachelor", matchOccupation: "מהנדס", matchAbout: "אוהב ים ומוזיקה",
      matchMaritalStatus: "divorced", matchReligiosity: "traditional", matchShomerShabbat: true,
      matchDnaType: "anchor", matchHasKids: true, matchNumKids: 2,
      matchPhotoUrl: "/manus-storage/public/synthetic-photo.jpg", compatibilityScore: 87,
      hilitsNote: "שניכם מחפשים קשר יציב וקצב דומה." };
    const reminder = buildMatchResponseReminderEmail(details);
    const original = buildMatchProposalEmail({ ...details, yesUrl: `${params.responseUrl}&response=yes`,
      noUrl: `${params.responseUrl}&response=no` });
    for (const output of [reminder.htmlBody, reminder.textBody]) {
      for (const fact of ["38", "תל אביב", "182", "תואר ראשון", "מהנדס", "אוהב ים ומוזיקה", "גרוש", "מסורתי", "שמירת שבת", "87%", "קצב דומה", "העוגן היציב"])
        expect(output).toContain(fact);
    }
    expect(reminder.htmlBody).toContain('alt="הילית כספי"');
    expect(reminder.htmlBody).toContain("hilit-profile_6821862b.jpg");
    expect(reminder.htmlBody).toContain("https://hilitcaspi.com/email-images/public/synthetic-photo.jpg");
    // Same renderer must preserve the exact card markup from the original proposal.
    const card = (html: string) => html.slice(html.indexOf('<div style="background:#f9f6f0'), html.indexOf('<a href="' + params.responseUrl));
    expect(card(reminder.htmlBody)).toBe(card(original.htmlBody));
    expect(original.textBody).not.toContain(message);
    expect(original.textBody).not.toContain(deadline);
    expect(original.subject).toBe("יש לך הצעת התאמה חדשה · 87%");
  });
  it("offers two intent links only, with explicit confirmation and saving on the page", () => {
    const email = buildMatchResponseReminderEmail(params);
    const links = [...email.htmlBody.matchAll(/<a[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)]
      .filter(link => link[1].startsWith(params.responseUrl));
    expect(links).toHaveLength(2);
    for (const [index, response] of ["yes", "no"].entries()) {
      const url = new URL(links[index][1].replaceAll("&amp;", "&"));
      expect([...url.searchParams.keys()]).toEqual(["token", "response"]);
      expect(url.searchParams.get("token")).toBe(new URL(params.responseUrl).searchParams.get("token"));
      expect(url.searchParams.get("response")).toBe(response);
      expect(email.textBody).toContain(`${params.responseUrl}&response=${response}`);
    }
    expect(email.textBody).toContain("התשובה נשמרת רק לאחר הבחירה בעמוד");
    expect(email.textBody).toContain("פתיחת הקישור או מענה למייל אינם שומרים תשובה");
    expect(email.htmlBody).not.toMatch(/<script|<iframe|<form|autoSubmit|api\/match-open|tracking|pixel/i);
    expect(email.htmlBody).toContain('dir="rtl"');
    expect(email.htmlBody).toContain('name="viewport"');
    expect(email.htmlBody).toContain("display:block");
  });
  it("keeps SMS concise, token-only and with an absolute deadline instead of a stale hours-left claim", () => {
    expect(buildMatchResponseReminderSms(params)).toBe(`היי נועה, ${message} ההצעה עם יואב מחכה לך. אפשר להשיב עד ${deadline} (שעון ישראל). לפרטים ולמתן תשובה: ${params.responseUrl}. הילית כספי`);
    expect(buildMatchResponseReminderSms(params)).not.toMatch(/response=|נותרו|התקבל אישור/);
  });
  it("preserves Boost disclosure without claiming personal review or a new Boost purchase", () => {
    const email = buildMatchResponseReminderEmail({ ...params, proposalSource: "boost", hilitsNote: "הצעה אלגוריתמית" });
    for (const output of [email.htmlBody, email.textBody]) {
      expect(output).toContain("Boost");
      expect(output).toContain("לא נבחרה");
      expect(output).toContain("אישית על ידי הילית");
      expect(output).toContain(message);
      expect(output).not.toContain("למה הילית חושבת");
    }
  });
  it("redacts contact and other-answer disclosures in every public free-text field", () => {
    const email = buildMatchResponseReminderEmail({ ...params,
      matchCity: "תל אביב private@example.test", matchOccupation: "מורה 054-1234567",
      matchAbout: "אוהב לטייל. https://example.test/private @private. הצד השני כבר אישר את ההצעה.",
      hilitsNote: "שיחה טובה. other party already accepted. הוא אמר כן להצעה.",
      matchInterests: "ים +972541234567", matchPetType: "private@example.test", matchHasPets: true });
    for (const output of [email.htmlBody, email.textBody]) {
      expect(output).not.toMatch(/private@example|example\.test|054-1234567|972541234567|@private|already accepted|כבר אישר|אמר כן/);
      expect(output).toContain("אוהב לטייל");
      expect(output).toContain(message);
    }
  });
  it("does not create marketing copy or gender slashes", () => {
    const email = buildMatchResponseReminderEmail(params);
    const copy = [visibleText(email.htmlBody), email.textBody, buildMatchResponseReminderSms(params)].join(" ")
      .replace(/https?:\/\/\S+/g, "").replace(/\d{2}\/\d{2}\/\d{4}/g, "");
    expect(copy).not.toContain("/");
    expect(copy).not.toMatch(/הנחה|קופון|מבצע|הזדמנות אחרונה|מושלם|מבטיח|utm_/);
  });
  it("keeps the original token only in the two intended email links, not subject or visible HTML", () => {
    const email = buildMatchResponseReminderEmail(params);
    const token = new URL(params.responseUrl).searchParams.get("token")!;
    expect(email.htmlBody.split(params.responseUrl).length - 1).toBe(2);
    expect(email.textBody.split(params.responseUrl).length - 1).toBe(2);
    expect(visibleText(email.htmlBody)).not.toContain(token);
    expect(email.subject).not.toContain(token);
    expect(email.htmlBody.replaceAll(params.responseUrl, "")).not.toContain(token);
  });
});

describe("reminder name privacy and escaping", () => {
  it("reveals only the first token, never surname or appended contact details", () => {
    const input = { ...params, firstName: "  נועה כהן recipient@example.test 054-1111111 ", matchFirstName: "יואב לוי other@example.test +972-54-2222222" };
    const email = buildMatchResponseReminderEmail(input);
    for (const output of [email.htmlBody, email.textBody, buildMatchResponseReminderSms(input)]) {
      expect(output).toContain("נועה"); expect(output).toContain("יואב");
      expect(output).not.toMatch(/כהן|לוי|example\.test|054-1111111|972-54-2222222|2222222|1111111/);
    }
  });
  it.each([
    "private@example.test", "name+tag@example.test", "054-1234567", "+972541234567",
    "(054) 123-4567", "https://example.test/private", "www.example.test", "mailto:private@example.test",
    '<script>alert("private")</script>', '<img src=x onerror="private">',
    "נועה<script>alert(1)</script>", "נועה&private;", "נועה/פרטי", "נועה\u202Eפרטי",
    "נועה\u0000פרטי", '" onmouseover="private', "", "   ", "A".repeat(41),
  ])("redacts malformed/contact-like names safely: %j", name => {
    const input = { ...params, firstName: name, matchFirstName: name };
    const email = buildMatchResponseReminderEmail(input);
    expect(email.textBody).toContain(message);
    expect(buildMatchResponseReminderSms(input)).toContain(`היי, ${message}`);
    for (const output of [email.htmlBody, email.textBody, buildMatchResponseReminderSms(input)])
      expect(output).not.toMatch(/private|example\.test|1234567|onmouseover|onerror|alert/);
  });
  it("discards injection appended after an otherwise valid first name", () => {
    const input = { ...params, firstName: 'נועה <img src=x onerror="alert(1)">', matchFirstName: "יואב <script>private</script>" };
    expect(buildMatchResponseReminderEmail(input)).toEqual(buildMatchResponseReminderEmail(params));
    expect(buildMatchResponseReminderSms(input)).toEqual(buildMatchResponseReminderSms(params));
  });
  it("escapes allowed internal quotes in HTML, not plain text/SMS", () => {
    const input = { ...params, firstName: "או'קונור", matchFirstName: 'ד"רור' };
    const email = buildMatchResponseReminderEmail(input);
    expect(email.htmlBody).toContain("או&#39;קונור");
    expect(email.htmlBody).toContain("ד&quot;רור");
    expect(email.textBody).toContain("או'קונור");
    expect(buildMatchResponseReminderSms(input)).toContain('ד"רור');
  });
  it.each(["Jean-Luc", "או’קונור", "נֹעָה", "אור־לי", "O'Connor"])("preserves a safe single first name: %s", name => {
    const input = { ...params, firstName: name, matchFirstName: name };
    expect(buildMatchResponseReminderEmail(input).textBody).toContain(`שלום ${name},`);
    expect(buildMatchResponseReminderSms(input)).toContain(`היי ${name}, ${message}`);
  });
});

describe("reminder response URL safety", () => {
  it.each([
    "", "not a URL", "/match/respond?token=own", "http://hilitcaspi.com/match/respond?token=own",
    "https://external.test/match/respond?token=own", "https://hilitcaspi.com.external.test/match/respond?token=own",
    "https://www.hilitcaspi.com/match/respond?token=own", "//hilitcaspi.com/match/respond?token=own",
    "https://hilitcaspi.com@external.test/match/respond?token=own", "https://user@hilitcaspi.com/match/respond?token=own",
    "https://hilitcaspi.com:443/match/respond?token=own", "https://hilitcaspi.com:8443/match/respond?token=own",
    "https://hilitcaspi.com/match/other?token=own", "https://hilitcaspi.com/match/../match/respond?token=own",
    "https://hilitcaspi.com/match/respond/?token=own", "https://hilitcaspi.com/match/respond?token=",
    "https://hilitcaspi.com/match/respond?token=own&response=yes", "https://hilitcaspi.com/match/respond?token=own&response=no",
    "https://hilitcaspi.com/match/respond?response=yes&token=own", "https://hilitcaspi.com/match/respond?token=own&utm_source=email",
    "https://hilitcaspi.com/match/respond?token=own&token=other", "https://hilitcaspi.com/match/respond?token=own&",
    "https://hilitcaspi.com/match/respond?%74oken=own", "https://hilitcaspi.com/match/respond?token=own#response=yes",
    "https://hilitcaspi.com/match/respond?token=own#", "https://hilitcaspi.com/match/respond?token=own%26response%3Dyes",
    "https://hilitcaspi.com/match/respond?token=own%0A", "https://hilitcaspi.com/match/respond?token=own%00",
    "https://hilitcaspi.com/match/respond?token=%20", "https://hilitcaspi.com/match/respond?token=%ZZ",
    "https://hilitcaspi.com/match/respond?token=%C0%AF", 'https://hilitcaspi.com/match/respond?token=own"onmouseover="bad',
    "javascript:alert(1)", ` ${params.responseUrl}`, `${params.responseUrl}\n`,
  ])("rejects unsafe links in both builders without echoing secrets: %j", responseUrl => {
    for (const build of [buildMatchResponseReminderEmail, buildMatchResponseReminderSms])
      expect(() => build({ ...params, responseUrl })).toThrowError("Invalid match response URL");
  });
  it.each(["a".repeat(48), "original_opaque-token.123", "Ab%2Bcd%2Fef%3D", "%61Bc-original"])("preserves an original opaque token without regeneration: %s", token => {
    const responseUrl = `https://hilitcaspi.com/match/respond?token=${token}`;
    const email = buildMatchResponseReminderEmail({ ...params, responseUrl });
    expect(email.htmlBody).toContain(`href="${responseUrl}&amp;response=yes"`);
    expect(email.htmlBody).toContain(`href="${responseUrl}&amp;response=no"`);
    expect(email.textBody).toContain(responseUrl);
    expect(buildMatchResponseReminderSms({ ...params, responseUrl })).toContain(responseUrl);
    expect([...new URL(responseUrl).searchParams.keys()]).toEqual(["token"]);
  });
});

describe("absolute Israel deadline", () => {
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, Number.MAX_SAFE_INTEGER])("rejects invalid deadline %s", responseDeadline => {
    for (const build of [buildMatchResponseReminderEmail, buildMatchResponseReminderSms])
      expect(() => build({ ...params, responseDeadline })).toThrowError("Invalid match reminder deadline");
  });
  it("formats both winter and summer Israel offset", () => {
    expect(formatMatchReminderDeadline(params.responseDeadline)).toBe(deadline);
    expect(formatMatchReminderDeadline(Date.parse("2026-07-12T10:00:00Z"))).toBe("12/07/2026, 13:00");
  });
});

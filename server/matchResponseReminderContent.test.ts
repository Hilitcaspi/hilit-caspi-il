import { describe, expect, it } from "vitest";
import {
  buildMatchResponseReminderEmail,
  buildMatchResponseReminderSms,
} from "./matchResponseReminderContent";

const params = {
  firstName: "נועה",
  matchFirstName: "יואב",
  responseUrl: "https://hilitcaspi.com/match/respond?token=synthetic_own-token-24h",
};
const confirmation = "התקבל אישור מ־יואב להצעת ההתאמה ביניכם.";
const cta = "לצפייה בהתאמה ולמתן תשובה";

function visibleText(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe("match response reminder approved content", () => {
  it("uses the exact approved subject, paragraphs, CTA and signature", () => {
    const email = buildMatchResponseReminderEmail(params);
    expect(email.subject).toBe("יש אישור להתאמה שלך. מה איתך?");
    expect(email.textBody).toBe(
      `היי נועה,\n${confirmation} נשמח לקבל גם את התשובה שלך.\n`
      + "הפרטים מחכים בקישור, ואפשר לבחור אם להמשיך להיכרות.\n\n"
      + `${cta}\n${params.responseUrl}\n\nהילית כספי`,
    );
    expect(visibleText(email.htmlBody)).toBe(
      `היי נועה, ${confirmation} נשמח לקבל גם את התשובה שלך. `
      + `הפרטים מחכים בקישור, ואפשר לבחור אם להמשיך להיכרות. ${cta} הילית כספי`,
    );
  });

  it("uses the exact approved SMS", () => {
    expect(buildMatchResponseReminderSms(params)).toBe(
      `היי נועה, ${confirmation} מה איתך? לצפייה בפרטים ולמתן תשובה: ${params.responseUrl}. הילית כספי`,
    );
  });

  it("shares the recipient first name, other first name, yes statement and own URL across channels", () => {
    const email = buildMatchResponseReminderEmail(params);
    const sms = buildMatchResponseReminderSms(params);
    for (const output of [email.htmlBody, email.textBody, sms]) {
      expect(output).toContain("היי נועה,");
      expect(output).toContain(confirmation);
      expect(output).toContain(params.responseUrl);
    }
  });

  it("has no gender slashes or unapproved claims, deadlines, marketing or profile facts", () => {
    const email = buildMatchResponseReminderEmail(params);
    const sms = buildMatchResponseReminderSms(params);
    const content = [email.subject, visibleText(email.htmlBody), email.textBody, sms]
      .join(" ").replaceAll(params.responseUrl, "");
    expect(content).not.toContain("/");
    expect(content).not.toMatch(/24|שעות|מחר|היום|שבוע|תוקף|דדליין|מועד|הזדמנות אחרונה|מושלמ|מבטיח|הנחה|מבצע|קופון|Boost|גיל|עיר|עיסוק|טלפון|אימייל|אישור הדדי/);
    expect(email.htmlBody).not.toMatch(/<img|<script|<iframe|<form|unsubscribe|utm_|tracking|pixel|mailto:|tel:|wa\.me/i);
  });

  it("uses mobile-first inline RTL layout and a readable CTA at least 44px high", () => {
    const { htmlBody } = buildMatchResponseReminderEmail(params);
    expect(htmlBody).toContain('<html dir="rtl" lang="he">');
    expect(htmlBody).toContain('name="viewport" content="width=device-width, initial-scale=1.0"');
    expect(htmlBody).toContain('role="presentation"');
    expect(htmlBody).toContain("direction:rtl");
    expect(htmlBody).toContain("max-width:520px");
    expect(htmlBody).toContain("#191265");
    expect(htmlBody).toContain("#6d28d9");
    const link = htmlBody.match(/<a\s[^>]*>([^<]*)<\/a>/g);
    expect(link).toHaveLength(1);
    expect(link![0]).toContain(`href="${params.responseUrl}"`);
    expect(link![0]).toContain("min-height:44px");
    expect(link![0]).toContain("line-height:24px");
    expect(link![0]).toContain("display:block");
    expect(link![0]).toContain("color:#ffffff");
    expect(link![0]).toContain(cta);
  });

  it("keeps the token solely in the intended personal link, not in visible HTML or subject", () => {
    const email = buildMatchResponseReminderEmail(params);
    const sms = buildMatchResponseReminderSms(params);
    const token = new URL(params.responseUrl).searchParams.get("token")!;
    expect(occurrences(email.htmlBody, params.responseUrl)).toBe(1);
    expect(occurrences(email.textBody, params.responseUrl)).toBe(1);
    expect(occurrences(sms, params.responseUrl)).toBe(1);
    expect(visibleText(email.htmlBody)).not.toContain(token);
    expect(email.subject).not.toContain(token);
    for (const output of [email.htmlBody, email.textBody, sms]) {
      expect(output.replace(params.responseUrl, "")).not.toContain(token);
      expect(output).not.toMatch(/response=(yes|no)|ownerToken|otherToken/);
    }
  });
});

describe("reminder name privacy and escaping", () => {
  it("reveals only the first token, never a last name or appended contact details", () => {
    const input = {
      ...params,
      firstName: "  נועה כהן recipient@example.test 054-1111111 ",
      matchFirstName: "יואב לוי other@example.test +972-54-2222222",
    };
    const email = buildMatchResponseReminderEmail(input);
    for (const output of [email.htmlBody, email.textBody, buildMatchResponseReminderSms(input)]) {
      expect(output).toContain("נועה");
      expect(output).toContain("יואב");
      expect(output).not.toMatch(/כהן|לוי|example|054|972|2222222|1111111/);
    }
  });

  it.each([
    "private@example.test", "name+tag@example.test", "054-1234567", "+972541234567",
    "(054) 123-4567", "https://example.test/private", "www.example.test", "mailto:private@example.test",
    '<script>alert("private")</script>', '<img src=x onerror="private">',
    "נועה<script>alert(1)</script>", "נועה&private;", "נועה/פרטי", "נועה\u202Eפרטי",
    "נועה\u0000פרטי", '" onmouseover="private', "", "   ", "A".repeat(41),
  ])("redacts malformed or contact-like names safely: %j", name => {
    const input = { ...params, firstName: name, matchFirstName: name };
    const email = buildMatchResponseReminderEmail(input);
    const sms = buildMatchResponseReminderSms(input);
    expect(email.textBody.startsWith("היי,\nהתקבל אישור להצעת ההתאמה ביניכם.")).toBe(true);
    expect(sms.startsWith("היי, התקבל אישור להצעת ההתאמה ביניכם.")).toBe(true);
    expect(visibleText(email.htmlBody).startsWith("היי, התקבל אישור להצעת ההתאמה ביניכם.")).toBe(true);
    for (const output of [email.htmlBody, email.textBody, sms]) {
      expect(output).not.toMatch(/private|example\.test|1234567|onmouseover|onerror|alert/);
    }
  });

  it("discards injection appended after an otherwise valid first name", () => {
    const input = { ...params, firstName: 'נועה <img src=x onerror="alert(1)">', matchFirstName: "יואב <script>private</script>" };
    expect(buildMatchResponseReminderEmail(input)).toEqual(buildMatchResponseReminderEmail(params));
    expect(buildMatchResponseReminderSms(input)).toEqual(buildMatchResponseReminderSms(params));
  });

  it("escapes allowed internal quotes in HTML without escaping text/SMS", () => {
    const input = { ...params, firstName: "או'קונור", matchFirstName: 'ד"רור' };
    const email = buildMatchResponseReminderEmail(input);
    expect(email.htmlBody).toContain("היי או&#39;קונור,");
    expect(email.htmlBody).toContain("מ־ד&quot;רור");
    expect(email.htmlBody).not.toContain("או'קונור");
    expect(email.textBody).toContain("היי או'קונור,");
    expect(buildMatchResponseReminderSms(input)).toContain('מ־ד"רור');
  });

  it.each(["Jean-Luc", "או’קונור", "נֹעָה", "אור־לי", "O'Connor"])("preserves a safe single first name: %s", name => {
    const input = { ...params, firstName: name, matchFirstName: name };
    expect(buildMatchResponseReminderEmail(input).textBody.startsWith(`היי ${name},\nהתקבל אישור מ־${name}`)).toBe(true);
    expect(buildMatchResponseReminderSms(input).startsWith(`היי ${name}, התקבל אישור מ־${name}`)).toBe(true);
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
    const input = { ...params, responseUrl };
    for (const build of [buildMatchResponseReminderEmail, buildMatchResponseReminderSms]) {
      expect(() => build(input)).toThrowError("Invalid match response URL");
      try {
        build(input);
      } catch (error) {
        expect((error as Error).message).toBe("Invalid match response URL");
      }
    }
  });

  it.each(["a".repeat(48), "original_opaque-token.123", "Ab%2Bcd%2Fef%3D", "%61Bc-original"])("preserves an original opaque token without regeneration: %s", token => {
    const responseUrl = `https://hilitcaspi.com/match/respond?token=${token}`;
    const input = { ...params, responseUrl };
    expect(buildMatchResponseReminderEmail(input).htmlBody).toContain(`href="${responseUrl}"`);
    expect(buildMatchResponseReminderEmail(input).textBody).toContain(responseUrl);
    expect(buildMatchResponseReminderSms(input)).toContain(responseUrl);
    expect([...new URL(responseUrl).searchParams.keys()]).toEqual(["token"]);
  });
});

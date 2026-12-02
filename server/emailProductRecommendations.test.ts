import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

// These tests render copy only. Any attempted DB access or message send fails locally.
vi.mock("./db", () => ({ getDb: () => { throw new Error("Offline test: database access forbidden"); } }));
vi.mock("./brevo", () => ({ sendEmail: () => { throw new Error("Offline test: sending forbidden"); } }));
vi.mock("./emailUnsubscribe", () => ({
  buildSignedUnsubscribeUrl: () => "https://hilitcaspi.com/unsubscribe?token=offline-test",
  isEmailMarketingSuppressed: () => { throw new Error("Offline test: suppression lookup forbidden"); },
}));

import { EMAIL_SEQUENCES } from "./emailTemplates";
import { buildSessionJourneyEmail, SEPTEMBER_FOLLOWUP_EXPIRES_AT } from "./databaseSessionJourney";
import {
  COACHING_EMAIL_DETAILS,
  SESSION_EMAIL_DETAILS,
  personalMatchmakingEmailHtml,
  personalMatchmakingEmailText,
  personalMatchmakingEmailUrl,
} from "./emailProductRecommendations";

const recommendationSlots: Record<string, number[]> = {
  women_first_step: [2], men_first_step: [2],
  women_guide: [3], men_guide: [3],
  women_matchmaking: [2], men_matchmaking: [2],
  women_course: [2], men_course: [2],
  free_guide_nurture: [2], sales_call_lead: [2], meta_lead_dna: [2],
  women_first_step_v2: [3, 5], men_first_step_v2: [3, 5],
  women_matchmaking_welcome: [3], men_matchmaking_welcome: [3],
};

describe("evergreen email product copy (offline)", () => {
  it("uses the exact email campaign and source-template attribution without recipient data", () => {
    const url = new URL(personalMatchmakingEmailUrl("women_v2_email_4"));
    expect(url.pathname).toBe("/personal-matchmaking");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      utm_source: "email", utm_medium: "brevo",
      utm_campaign: "personal_matchmaking_3m5matches", utm_content: "women_v2_email_4",
    });
    expect(personalMatchmakingEmailHtml("test&\"<>")).not.toContain('href="https://hilitcaspi.com/personal-matchmaking?utm_source=email&utm_medium');
    expect(personalMatchmakingEmailHtml("test")).toContain("&amp;utm_campaign=");
  });

  it("describes Hilit-only meeting and proposal selection, timeframe and limits in both MIME bodies", () => {
    for (const body of [personalMatchmakingEmailHtml("test"), personalMatchmakingEmailText("test")]) {
      for (const text of ["קליק אישי", "60 דקות", "הילית כספי עצמה", "בידי הילית עצמה", "לפחות 5 הצעות", "3 חודשים ממועד הפגישה", "עד השלמתן ללא תשלום נוסף", "הכניסה למאגר כלולה", "מעגלים נוספים", "לא לחמישה דייטים", "לעניין הדדי או לזוגיות", "₪2,550", "DATABASE299", "₪299", "₪2,251", "למי שכבר רכשו את המאגר בלבד"]) {
        expect(body).toContain(text);
      }
      expect(body).not.toContain("עם מלווה");
    }
  });

  it("adds recommendations only at explicitly selected evergreen slots", () => {
    for (const [journey, templates] of Object.entries(EMAIL_SEQUENCES)) {
      templates.forEach((template, index) => {
        const expected = recommendationSlots[journey]?.includes(index) ?? false;
        for (const body of [template.htmlBody, template.textBody]) {
          expect(body.includes("/personal-matchmaking?"), `${journey}[${index}]`).toBe(expected);
          if (expected) {
            expect(body).toContain("personal_matchmaking_3m5matches");
            expect(body).toContain("utm_content=");
          }
        }
      });
    }
  });

  it("uses guide 149, course 249 and database 299 in evergreen offers", () => {
    for (const key of ["women_first_step", "men_first_step"] as const) {
      for (const template of EMAIL_SEQUENCES[key].slice(1)) {
        expect(template.htmlBody).toContain("₪149");
        expect(template.textBody).toContain("₪149");
        expect(template.htmlBody).not.toMatch(/מדריך[^<\n]*₪249/u);
      }
    }
    for (const key of ["women_guide", "men_guide"] as const) {
      expect(EMAIL_SEQUENCES[key][3].htmlBody).toContain("מחיר הקורס הדיגיטלי: ₪249");
      expect(EMAIL_SEQUENCES[key][3].textBody).toContain("מחיר הקורס הדיגיטלי: ₪249");
    }
    const meta = EMAIL_SEQUENCES.meta_lead_dna[2].htmlBody;
    expect(meta).toContain('המדריך "לבחור נכון" (149 ש"ח)');
    expect(meta).toContain('כניסה למאגר הרווקים (299 ש"ח)');
    for (const key of ["women_first_step_v2", "men_first_step_v2"] as const) {
      for (const template of EMAIL_SEQUENCES[key]) {
        expect(template.htmlBody).not.toContain("₪499");
        expect(template.htmlBody).not.toContain("₪269");
      }
    }
  });

  it("keeps coaching as a Hilit-or-team process with both prices, database access and no guaranteed outcome", () => {
    for (const key of ["women_transformation", "men_transformation"] as const) {
      for (const body of [EMAIL_SEQUENCES[key][0].htmlBody, EMAIL_SEQUENCES[key][0].textBody]) {
        expect(body).toContain(COACHING_EMAIL_DETAILS);
        for (const text of ["הילית או עם הצוות", "8 פגישות", "₪420", "₪3,360", "12 פגישות", "₪400", "₪4,800", "כניסה למאגר ללא תשלום נוסף", "אינו מבטיח הצעות היכרות, זוגיות או נישואין"]) expect(body).toContain(text);
        expect(body).not.toMatch(/ליווי עד שאת(?:ה)? בזוגיות/u);
      }
    }
  });

  it("does not advertise a paid session as a free 15-minute call", () => {
    for (const templates of Object.values(EMAIL_SEQUENCES)) {
      for (const template of templates) {
        expect(`${template.htmlBody}\n${template.textBody}`).not.toMatch(/15 דקות|שיחת היכרות חינמית|שיחת התאמה חינמית/u);
      }
    }
    expect(SESSION_EMAIL_DETAILS).toContain("60 דקות במחיר ₪500");
    expect(SESSION_EMAIL_DETAILS).toContain("עם הילית או עם מלווה מקצועי מהצוות");
    expect(SESSION_EMAIL_DETAILS).toContain("₪500 מתקזזים");
  });

  it("keeps transactional matching builders and the base frame free of added marketing", () => {
    const source = readFileSync(new URL("./emailTemplates.ts", import.meta.url), "utf8");
    const matchSection = source.slice(source.indexOf("// ─── MATCHMAKING EMAILS"), source.indexOf("// ─── JOURNEY V2: Women"));
    const followUp = source.slice(source.indexOf("export function buildMatchFollowUpEmail"), source.indexOf("// ─── JOURNEY: English"));
    const base = source.slice(source.indexOf("function baseTemplate"), source.indexOf("// ─── JOURNEY 1:"));
    for (const section of [matchSection, followUp, base]) expect(section).not.toMatch(/personalMatchmakingEmail|personal-matchmaking/u);
  });

  it("adds the optional personal-matchmaking alternative to current session copy but not historical September offers", () => {
    const single = { firstName: "בדיקה", email: "offline@example.invalid" } as any;
    for (const stage of [1, 2] as const) {
      const current = buildSessionJourneyEmail(stage, single, false, { now: SEPTEMBER_FOLLOWUP_EXPIRES_AT + 1 });
      for (const body of [current.htmlBody, current.textBody]) {
        expect(body).toContain("500 ש״ח");
        expect(body).toContain("60 דקות");
        expect(body).toContain(`utm_content=database_session_journey_stage_${stage}`);
        expect(body).toContain("הילית כספי עצמה");
      }
    }
    const september = buildSessionJourneyEmail(2, single, false, { now: SEPTEMBER_FOLLOWUP_EXPIRES_AT - 1, septemberOfferEnabled: true });
    expect(september.htmlBody).toContain("קורס דיגיטלי ב־125");
    expect(september.htmlBody).toContain("מדריך ב־75");
    expect(september.htmlBody).not.toContain("/personal-matchmaking");
    expect(september.textBody).not.toContain("/personal-matchmaking");
  });
});

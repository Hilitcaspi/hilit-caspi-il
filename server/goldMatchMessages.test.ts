import { describe, expect, it } from "vitest";
import {
  buildGoldMatchDrafts,
  goldMatchWhatsAppUrl,
  type GoldMatchPersonalContext,
  type GoldMatchProfile,
} from "../shared/goldMatchMessages";

const profile = (id: number, overrides: Partial<GoldMatchProfile> = {}): GoldMatchProfile => ({
  id,
  firstName: id === 1 ? "נועה" : "אורי",
  lastName: "פרטי",
  gender: id === 1 ? "female" : "male",
  age: id === 1 ? 31 : 34,
  city: "תל אביב",
  height: 175,
  religiosity: "traditional",
  shomerShabbat: true,
  hasKids: false,
  wantsKids: "yes",
  smokingStatus: "no",
  education: "bachelor",
  occupation: "הוראה",
  about: id === 1 ? "אוהבת לטייל ולקרוא" : "אוהב לבשל ולנגן",
  partnerDescription: "מחפש קשר זוגי רציני",
  isPersonalMatchmaking: id === 1,
  phone: "0501234567",
  ...overrides,
});

const MAP_A: GoldMatchPersonalContext = {
  phase: "after",
  relationship: "PRIVATE_A_RELATIONSHIP",
  priorities: [
    { title: "PRIVATE_A_TITLE_ONE", detail: "PRIVATE_A_DETAIL_ONE" },
    { title: "PRIVATE_A_TITLE_TWO", detail: "PRIVATE_A_DETAIL_TWO" },
    { title: "PRIVATE_A_TITLE_THREE", detail: "PRIVATE_A_DETAIL_THREE" },
  ],
};
const MAP_B: GoldMatchPersonalContext = {
  phase: "after",
  relationship: "PRIVATE_B_RELATIONSHIP",
  priorities: [{ title: "PRIVATE_B_TITLE_ONE", detail: "PRIVATE_B_DETAIL_ONE" }],
};
const aSentinels = ["PRIVATE_A_RELATIONSHIP", "PRIVATE_A_TITLE_ONE", "PRIVATE_A_DETAIL_ONE", "PRIVATE_A_TITLE_TWO", "PRIVATE_A_DETAIL_TWO"];
const bSentinels = ["PRIVATE_B_RELATIONSHIP", "PRIVATE_B_TITLE_ONE", "PRIVATE_B_DETAIL_ONE"];

function build(overrides: Partial<Parameters<typeof buildGoldMatchDrafts>[0]> = {}) {
  const result = buildGoldMatchDrafts({ personA: profile(1), personB: profile(2), ...overrides });
  expect(result).not.toBeNull();
  return result!;
}

function expectAbsent(text: string, sentinels: string[]) {
  for (const sentinel of sentinels) expect(text).not.toContain(sentinel);
}

describe("buildGoldMatchDrafts", () => {
  it("builds two warm, neutral Hebrew drafts with the actual recipient IDs", () => {
    const out = build();
    expect(out.personA.recipientId).toBe(1);
    expect(out.personB.recipientId).toBe(2);
    for (const draft of [out.personA, out.personB]) {
      expect(draft.message).toContain("זו הילית");
      expect(draft.message).toContain("התאמת זהב");
      expect(draft.message).toContain("בחירה אישית");
      expect(draft.message).toContain("לא שדרוג של ציון מספרי");
      expect(draft.message).toContain("הזדמנות אמיתית");
      expect(draft.message).toContain("בלי לחץ");
      expect(draft.message).not.toMatch(/[\/—]/);
    }
  });

  it("requires approval only in the proposal system when the proposal arrives", () => {
    for (const draft of [build().personA, build().personB]) {
      expect(draft.message).toContain("רק כשההצעה תגיע במערכת ההצעות");
      expect(draft.message).toContain("לאשר אותה שם בלבד");
      expect(draft.message).not.toMatch(/שלחתי|נשלחה|כבר מחכה|מובטח|בוודאות|חמש התאמות|5 התאמות/);
      expect(draft.message).toContain("ההיכרות ביניכם היא שתראה אם זה מתאים");
    }
  });

  it("keeps Click A's exact private sentinels exclusively in A's draft", () => {
    const out = build({ mapA: MAP_A, mapB: MAP_B });
    for (const sentinel of aSentinels) expect(out.personA.message).toContain(sentinel);
    expectAbsent(out.personB.message, aSentinels);
    expectAbsent(out.personA.message, bSentinels);
    expectAbsent(out.personB.message, bSentinels); // B is not Click.
    expectAbsent(JSON.stringify(out.publicReasons), [...aSentinels, ...bSentinels]);
    expectAbsent(JSON.stringify(out.warnings), [...aSentinels, ...bSentinels]);
  });

  it("preserves recipient messages and privacy when A/B and their maps reverse", () => {
    const a = profile(1);
    const b = profile(2);
    const forward = build({ personA: a, personB: b, mapA: MAP_A, mapB: MAP_B });
    const reverse = build({ personA: b, personB: a, mapA: MAP_B, mapB: MAP_A });
    expect(reverse.personA).toEqual(forward.personB);
    expect(reverse.personB).toEqual(forward.personA);
    expect(reverse.publicReasons).toEqual(forward.publicReasons);
    expect(reverse.warnings).toEqual(forward.warnings);
    expectAbsent(reverse.personA.message, aSentinels);
    for (const sentinel of aSentinels) expect(reverse.personB.message).toContain(sentinel);
  });

  it("gives both Click recipients only their own map, including after reversal", () => {
    const a = profile(1);
    const b = profile(2, { isPersonalMatchmaking: true });
    const out = build({ personA: a, personB: b, mapA: MAP_A, mapB: MAP_B });
    for (const sentinel of aSentinels) expect(out.personA.message).toContain(sentinel);
    for (const sentinel of bSentinels) expect(out.personB.message).toContain(sentinel);
    expectAbsent(out.personA.message, bSentinels);
    expectAbsent(out.personB.message, aSentinels);
    const reverse = build({ personA: b, personB: a, mapA: MAP_B, mapB: MAP_A });
    expect(reverse.personA).toEqual(out.personB);
    expect(reverse.personB).toEqual(out.personA);
    expectAbsent(JSON.stringify(out.publicReasons), [...aSentinels, ...bSentinels]);
  });

  it("uses at most the first two own map priorities", () => {
    const out = build({ mapA: MAP_A });
    expect(out.personA.message).toContain("PRIVATE_A_DETAIL_TWO");
    expectAbsent(out.personA.message, ["PRIVATE_A_TITLE_THREE", "PRIVATE_A_DETAIL_THREE"]);
  });

  it("asserts the verified Click meeting for the owner and the other side only", () => {
    const out = build({ mapA: MAP_A, mapB: MAP_B });
    expect(out.personA.message).toContain("ההיכרות האישית שלנו בפגישה שקיימנו");
    expect(out.personB.message).toContain("את נועה אני מכירה באופן אישי מפגישה שקיימנו");
    expect(out.personA.message).not.toContain("את אורי אני מכירה");
    expect(out.personA.usesPersonalMeeting).toBe(true);
    expect(out.personB.usesPersonalMeeting).toBe(true);
    expect(out.warnings).toEqual([]);
  });

  it.each([undefined, null, { phase: "before" as const }, {}])("does not claim any meeting with missing or before map: %j", mapA => {
    const out = build({ mapA });
    for (const draft of [out.personA, out.personB]) {
      expect(draft.message).toContain("הצעה במסגרת קליק אישי");
      expect(draft.message).not.toMatch(/מכירה באופן אישי|מכירה אישית|בפגישה שקיימנו|ההיכרות האישית שלנו/);
      expect(draft.usesPersonalMeeting).toBe(false);
    }
    expect(out.warnings).toHaveLength(1);
  });

  it("uses before-map context only as written context without implying a meeting", () => {
    const out = build({ mapA: { ...MAP_A, phase: "before" } });
    expect(out.personA.message).toContain("במפת הקליק שלך כתבת");
    expect(out.personA.message).toContain("PRIVATE_A_RELATIONSHIP");
    expect(out.personA.message).not.toContain("פגישה שקיימנו");
    expectAbsent(out.personB.message, aSentinels);
  });

  it("ignores a non-Click after map even when it is the only after map", () => {
    const out = build({ mapB: MAP_B });
    expect(out.personA.usesPersonalMeeting).toBe(false);
    expect(out.personB.usesPersonalMeeting).toBe(false);
    expectAbsent(JSON.stringify(out), bSentinels);
  });

  it("allows a verified other-side meeting while the recipient's map is before", () => {
    const out = build({
      personB: profile(2, { isPersonalMatchmaking: true }),
      mapA: { ...MAP_A, phase: "before" },
      mapB: MAP_B,
    });
    expect(out.personA.message).toContain("הצעה במסגרת קליק אישי");
    expect(out.personA.message).toContain("את אורי אני מכירה באופן אישי מפגישה שקיימנו");
    expect(out.personA.message).not.toContain("ההיכרות האישית שלנו");
    expect(out.personB.message).not.toContain("את נועה אני מכירה");
    expectAbsent(out.personA.message, bSentinels);
    expectAbsent(out.personB.message, aSentinels);
  });

  it("includes only deterministic explicit shared public facts", () => {
    const out = build();
    expect(out.publicReasons).toContain("בשני הפרופילים מצוינת מסורתיות; זו חפיפה בסיסית בלבד.");
    expect(out.publicReasons).toContain("בשני הפרופילים מצוינת שמירת שבת.");
    expect(out.publicReasons).toContain("בשני הפרופילים מצוין רצון בילדים.");
    expect(out.publicReasons).toContain("בשני הפרופילים מצוין שאין עישון.");
    expect(out.publicReasons).toContain("העיר הרשומה בשני הפרופילים היא תל אביב.");
    expect(out.publicReasons).toContain("הגילים הרשומים: נועה 31, אורי 34.");
    expect(build()).toEqual(out);
  });

  it.each([false, null, undefined])("never treats unknown or false Shabbat as true: %j", shomerShabbat => {
    const out = build({ personA: profile(1, { shomerShabbat }) });
    expect(out.publicReasons.join(" ")).not.toContain("שמירת שבת");
    expect(out.personA.message).not.toContain("שמירת שבת");
  });

  it.each([null, undefined, "", "unknown", "__proto__"])("does not infer the same religion from missing or invalid values: %j", religiosity => {
    const out = build({ personA: profile(1, { religiosity }), personB: profile(2, { religiosity }) });
    expect(out.publicReasons.join(" ")).not.toContain("חפיפה בסיסית");
    expect(out.publicReasons).toContain("בשני הפרופילים מצוינת שמירת שבת.");
  });

  it("supports the same explicit nontraditional religion without inventing similarity for different religions", () => {
    const same = build({ personA: profile(1, { religiosity: "secular" }), personB: profile(2, { religiosity: "secular" }) });
    expect(same.publicReasons).toContain("בשני הפרופילים מצוינת חילוניות; זו חפיפה בסיסית בלבד.");
    const different = build({ personB: profile(2, { religiosity: "religious" }) });
    expect(different.publicReasons.join(" ")).not.toContain("חפיפה בסיסית");
  });

  it("does not turn openness to kids or occasional smoking into shared yes/no facts", () => {
    const out = build({ personB: profile(2, { wantsKids: "open", smokingStatus: "occasionally", city: "חיפה" }) });
    expect(out.publicReasons.join(" ")).not.toMatch(/רצון בילדים|שאין עישון|העיר הרשומה בשני/);
  });

  it("quotes only the other's public written descriptions in each message", () => {
    const out = build({
      personA: profile(1, { about: "PUBLIC_A_DESCRIPTION", partnerDescription: "PUBLIC_A_WANTED" }),
      personB: profile(2, { about: "PUBLIC_B_DESCRIPTION", partnerDescription: "PUBLIC_B_WANTED" }),
    });
    expect(out.personA.message).toContain("בתיאור העצמי בפרופיל של אורי כתוב: ״PUBLIC_B_DESCRIPTION״");
    expect(out.personA.message).toContain("בתיאור הקשר הרצוי בפרופיל של אורי כתוב: ״PUBLIC_B_WANTED״");
    expectAbsent(out.personA.message, ["PUBLIC_A_DESCRIPTION", "PUBLIC_A_WANTED"]);
    expectAbsent(out.personB.message, ["PUBLIC_B_DESCRIPTION", "PUBLIC_B_WANTED"]);
  });

  it("caps quoted public descriptions at 400 with natural word boundaries", () => {
    const long = `${"תיאור ציבורי ".repeat(100)}PUBLIC_END_SENTINEL`;
    const out = build({ personB: profile(2, { about: long, partnerDescription: long }) });
    const quotes = [...out.personA.message.matchAll(/בפרופיל של אורי כתוב: ״([^״]+)״/g)].map(match => match[1]);
    expect(quotes).toHaveLength(2);
    for (const quote of quotes) {
      expect(quote.length).toBeLessThanOrEqual(400);
      expect(quote).toMatch(/ציבורי…$|תיאור…$/);
    }
    expect(out.personA.message).not.toContain("PUBLIC_END_SENTINEL");
  });

  it("never invents personality, DNA interpretation, or life-stage compatibility", () => {
    const a = { ...profile(1, { about: null, partnerDescription: null }), dna: "אדם רגוע ומכיל", personality: "אמפתי" };
    const b = { ...profile(2, { about: null, partnerDescription: null }), dna: "זורם", questionnaire: { attachment: "בטוח" } };
    const out = build({ personA: a, personB: b });
    expect(JSON.stringify(out)).not.toMatch(/DNA|אדם רגוע|מכיל|אמפתי|זורם|בטוח|שלב חיים דומה|התאמה מושלמת/);
    expect(out.publicReasons).toContain("הגילים הרשומים: נועה 31, אורי 34.");
  });

  it("keeps age-preference mismatches as factual warnings without blocking or overriding", () => {
    const out = build({
      personA: profile(1, { minAgePreference: 36 }),
      personB: profile(2, { maxAgePreference: 29 }),
    });
    expect(out.warnings).toContain("גיל אורי (34) נמוך מהעדפת הגיל המינימלי של נועה (36).");
    expect(out.warnings).toContain("גיל נועה (31) גבוה מהעדפת הגיל המקסימלי של אורי (29).");
    expect(JSON.stringify(out)).not.toMatch(/חסימה|לעקוף|override|blocker/);
    expect(out.personA.recipientId).toBe(1);
    expect(out.personB.recipientId).toBe(2);
  });

  it("does not warn on inclusive age boundaries or unknown preferences", () => {
    const out = build({
      personA: profile(1, { minAgePreference: 34, maxAgePreference: 34 }),
      personB: profile(2, { minAgePreference: NaN, maxAgePreference: null }),
      mapA: MAP_A,
    });
    expect(out.warnings).toEqual([]);
  });

  it("handles minimal profiles without fabricated public facts", () => {
    const out = build({ personA: { id: 1, isPersonalMatchmaking: true }, personB: { id: 2 } });
    expect(out.publicReasons).toEqual([]);
    expect(out.personA.message).toContain("הפרופיל המוצע");
    expect(out.personA.message).not.toMatch(/גיל|גובה|עישון|דתיות|שמירת שבת|רצון בילדים/);
  });

  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1", null, undefined])("rejects invalid IDs on either side: %j", id => {
    expect(buildGoldMatchDrafts({ personA: profile(id as number), personB: profile(2) })).toBeNull();
    expect(buildGoldMatchDrafts({ personA: profile(1), personB: profile(id as number) })).toBeNull();
  });

  it("rejects equal IDs and missing profiles", () => {
    expect(buildGoldMatchDrafts({ personA: profile(1), personB: profile(1) })).toBeNull();
    expect(buildGoldMatchDrafts({ personA: null, personB: profile(2) })).toBeNull();
    expect(buildGoldMatchDrafts({ personA: profile(1), personB: undefined })).toBeNull();
  });

  it.each([false, null, undefined, "true", 1])("does not accept truthy or missing Click flags: %j", flag => {
    expect(buildGoldMatchDrafts({ personA: profile(1, { isPersonalMatchmaking: flag as boolean }), personB: profile(2) })).toBeNull();
  });

  it("accepts Click on B alone and valid safe-integer boundary IDs", () => {
    const out = build({
      personA: profile(Number.MAX_SAFE_INTEGER, { isPersonalMatchmaking: false }),
      personB: profile(2, { isPersonalMatchmaking: true }),
      mapB: MAP_B,
    });
    expect(out.personA.recipientId).toBe(Number.MAX_SAFE_INTEGER);
    expect(out.personA.message).toContain("את אורי אני מכירה באופן אישי");
    expectAbsent(out.personA.message, bSentinels);
    expect(out.personB.message).toContain("PRIVATE_B_RELATIONSHIP");
  });

  it("sanitizes and bounds untrusted own context, not the other recipient's context", () => {
    const relationship = `<b>זוגיות</b>\n*אמיתית*\u202e https://evil.test/x 050-123-4567 2026-12-20 ${"מילה ".repeat(180)}PRIVATE_LONG_END`;
    const mapA: GoldMatchPersonalContext = {
      phase: "after",
      relationship,
      priorities: [{ title: "<i>עדיפות</i>\n*אחת*", detail: `${"פרט ".repeat(100)}DETAIL_LONG_END` }],
    };
    const out = build({ mapA });
    const quoted = out.personA.message.match(/הזוגיות הרצויה: ״([^״]+)״/)![1];
    expect(quoted.length).toBeLessThanOrEqual(500);
    expect(quoted).toContain("זוגיות אמיתית");
    expect(quoted).toMatch(/מילה…$/);
    expect(out.personA.message).not.toMatch(/<[^>]+>|\*|https:|evil\.test|050|2026|\u202e|PRIVATE_LONG_END|DETAIL_LONG_END/);
    expect(out.personA.message).toContain("עדיפות אחת");
    expect(out.personB.message).not.toContain("עדיפות אחת");
  });

  it("does not include dates, phones, links, or surnames from public text", () => {
    const out = build({ personB: profile(2, {
      about: "אוהב לטייל https://example.test www.example.test example.test 0501234567 +972 50 123 4567 20/12/2026 2026-12-20",
      city: "חיפה https://example.test",
      occupation: "מורה tel:0501234567",
      phone: "PHONE_FIELD_SENTINEL",
      lastName: "LAST_NAME_SENTINEL",
    }) });
    expect(out.personA.message).toContain("אוהב לטייל");
    expect(JSON.stringify(out)).not.toMatch(/https:|www\.|example\.test|0501234567|972 50|20.12.2026|2026.12.20|PHONE_FIELD_SENTINEL|LAST_NAME_SENTINEL/);
  });

  it("does not mutate profiles or maps", () => {
    const a = Object.freeze(profile(1));
    const b = Object.freeze(profile(2));
    const mapA = Object.freeze({ ...MAP_A, priorities: [...MAP_A.priorities!] });
    const snapshot = JSON.stringify({ a, b, mapA });
    build({ personA: a, personB: b, mapA });
    expect(JSON.stringify({ a, b, mapA })).toBe(snapshot);
  });
});

describe("goldMatchWhatsAppUrl", () => {
  it.each([
    "0501234567", "050-123-4567", " 050 123 4567 ", "501234567",
    "+972501234567", "972501234567", "00972501234567", "+972 50-123-4567", "(050) 123-4567",
  ])("normalizes exactly one Israeli mobile phone: %s", phone => {
    expect(goldMatchWhatsAppUrl(phone, "שלום")).toBe(`https://wa.me/972501234567?text=${encodeURIComponent("שלום")}`);
  });

  it("uses the existing Israeli landline normalization too", () => {
    expect(goldMatchWhatsAppUrl("03-1234567", "שלום")).toBe(`https://wa.me/97231234567?text=${encodeURIComponent("שלום")}`);
  });

  it("encodes the entire Hebrew draft, newlines, ampersands and URL-like text as text only", () => {
    const message = "שלום נועה\nהתאמת זהב & ? # + https://example.test";
    const url = goldMatchWhatsAppUrl("0501234567", message)!;
    expect(url).toBe(`https://wa.me/972501234567?text=${encodeURIComponent(message)}`);
    const parsed = new URL(url);
    expect(parsed.origin).toBe("https://wa.me");
    expect([...parsed.searchParams.keys()]).toEqual(["text"]);
    expect(parsed.searchParams.get("text")).toBe(message);
  });

  it.each([
    "", " ", null, undefined, "050123", "050123456789", "+15551234567",
    "0501234567,0527654321", "0501234567/0527654321", "0501234567;0527654321",
    "0501234567 0527654321", "0501234567\n0527654321", "0501234567 ext 1",
    "tel:0501234567", "https://wa.me/972501234567", "javascript:alert(1)",
    "0501234567?text=bad", "050+1234567", "0501234567#1", "05(0)(1234567)",
    "(0501234567", "0501234567)", "\u202e0501234567", "050\t1234567",
  ])("rejects empty, ambiguous, non-Israeli or unsafe phone input: %j", phone => {
    expect(goldMatchWhatsAppUrl(phone, "שלום")).toBeNull();
  });

  it("rejects empty messages, nonstring runtime values and malformed Unicode without throwing", () => {
    expect(goldMatchWhatsAppUrl("0501234567", "")).toBeNull();
    expect(goldMatchWhatsAppUrl("0501234567", " \n ")).toBeNull();
    expect(goldMatchWhatsAppUrl(501234567 as unknown as string, "שלום")).toBeNull();
    expect(goldMatchWhatsAppUrl("0501234567", null as unknown as string)).toBeNull();
    expect(goldMatchWhatsAppUrl("0501234567", "\ud800")).toBeNull();
  });
});

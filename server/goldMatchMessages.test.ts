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
const privateSentinels = ["PRIVATE_A_", "PRIVATE_B_"];

function build(overrides: Partial<Parameters<typeof buildGoldMatchDrafts>[0]> = {}) {
  const result = buildGoldMatchDrafts({ personA: profile(1), personB: profile(2), ...overrides });
  expect(result).not.toBeNull();
  return result!;
}

function expectAbsent(text: string, sentinels: string[]) {
  for (const sentinel of sentinels) expect(text).not.toContain(sentinel);
}

function messages(out: ReturnType<typeof build>) {
  return [out.personA.message, out.personB.message];
}

describe("buildGoldMatchDrafts", () => {
  it("builds two short personal Hebrew drafts with exact trusted names and recipient IDs", () => {
    const out = build({
      personA: profile(1, { firstName: "דני", gender: "male" }),
      personB: profile(2, { firstName: "אביטל", gender: "female", isPersonalMatchmaking: true }),
      mapA: MAP_A,
      mapB: MAP_B,
    });
    expect(out.personA.recipientId).toBe(1);
    expect(out.personB.recipientId).toBe(2);
    expect(out.personA.message).toContain("היי דני, זו הילית. חשבתי להציע לך ✨ התאמת זהב.");
    expect(out.personA.message).toContain("זו התאמה מיוחדת שבחרתי באופן אישי, מתוך ההיכרות שלי עם אביטל.");
    expect(out.personA.message).toContain("אני מזהה כאן חיבור שחשוב לי באופן אישי, ואשמח שתבחן את ההצעה בעיניים מיטיבות ותיתן לה הזדמנות אמיתית.");
    expect(out.personB.message).toContain("היי אביטל, זו הילית.");
    expect(out.personB.message).toContain("מתוך ההיכרות שלי עם דני.");
    expect(out.personB.message).toContain("שתבחני את ההצעה בעיניים מיטיבות ותיתני לה הזדמנות אמיתית.");
    for (const message of messages(out)) {
      expect(message.length).toBeLessThan(450);
      expect(message).not.toMatch(/[\/—–]|אלגוריתם|ציון|מספרי|שדרוג/);
    }
  });

  it.each([undefined, null, "", "unknown", "nonbinary"])("uses a neutral invitation without guessing gender: %j", gender => {
    const out = build({ personA: profile(1, { gender }) });
    expect(out.personA.message).toContain("ואשמח שההצעה תקבל ממך מבט מיטיב והזדמנות אמיתית.");
    expect(out.personA.message).not.toMatch(/שתבחן|שתבחני|[\/—]/);
  });

  it.each(["pending", "sent"])("keeps %s status unchanged and uses a truthful conditional system-only CTA", status => {
    const a = Object.freeze({ ...profile(1), status, singleAStatus: status, sentAt: status === "sent" ? 123 : null });
    const b = Object.freeze({ ...profile(2), status, singleBStatus: status });
    const input = Object.freeze({ personA: a, personB: b, status });
    const snapshot = JSON.stringify(input);
    const out = buildGoldMatchDrafts(input)!;
    for (const message of messages(out)) {
      expect(message).toContain("כשההצעה מופיעה במערכת ההצעות, אפשר לאשר אותה שם בלבד.");
      expect(message).not.toMatch(/שלחתי|נשלחה|נשלח|כבר מחכה|במייל|בדואר|מובטח|בוודאות|חמש התאמות|5 התאמות|אישור אוטומטי/);
    }
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(out).toEqual(build());
  });

  it("does not expand any private map into either message or staff-facing public reasons", () => {
    const out = build({ personB: profile(2, { isPersonalMatchmaking: true }), mapA: MAP_A, mapB: MAP_B });
    expectAbsent(JSON.stringify(out), privateSentinels);
    for (const message of messages(out)) expect(message).not.toMatch(/מפת הקליק|במפה|הודגשו|הזוגיות הרצויה/);
  });

  it.each([false, true])("preserves both recipient messages when profiles and maps reverse; both Click: %s", bothClick => {
    const a = profile(1);
    const b = profile(2, { isPersonalMatchmaking: bothClick });
    const forward = build({ personA: a, personB: b, mapA: MAP_A, mapB: MAP_B });
    const reverse = build({ personA: b, personB: a, mapA: MAP_B, mapB: MAP_A });
    expect(reverse.personA).toEqual(forward.personB);
    expect(reverse.personB).toEqual(forward.personA);
    expect(reverse.publicReasons).toEqual(forward.publicReasons);
    expect(reverse.warnings).toEqual(forward.warnings);
    expectAbsent(JSON.stringify(reverse), privateSentinels);
  });

  it("references only verified personal familiarity, without describing an unverified partner as known", () => {
    const out = build({ mapA: MAP_A, mapB: MAP_B });
    expect(out.personA.message).toContain("זו התאמה מיוחדת עם אורי שבחרתי באופן אישי, מתוך ההיכרות שלנו.");
    expect(out.personB.message).toContain("מתוך ההיכרות שלי עם נועה.");
    expect(out.personA.message).not.toContain("ההיכרות שלי עם אורי");
    expect(out.personA.usesPersonalMeeting).toBe(true);
    expect(out.personB.usesPersonalMeeting).toBe(true);
    expect(out.warnings).toEqual([]);
  });

  it.each([undefined, null, { phase: "before" as const }, {}])("does not claim personal familiarity with missing or before map: %j", mapA => {
    const out = build({ mapA });
    for (const draft of [out.personA, out.personB]) {
      expect(draft.message).not.toMatch(/מתוך ההיכרות|פגישה|מכירה באופן אישי/);
      expect(draft.usesPersonalMeeting).toBe(false);
    }
    expect(out.personA.message).toContain("עם אורי שבחרתי להציע לך באופן אישי.");
    expect(out.personB.message).toContain("עם נועה שבחרתי להציע לך באופן אישי.");
    expect(out.warnings).toHaveLength(1);
  });

  it("ignores non-Click and before-map context without inventing any meeting", () => {
    const out = build({ mapA: { ...MAP_A, phase: "before" }, mapB: MAP_B });
    expectAbsent(JSON.stringify(out), privateSentinels);
    for (const draft of [out.personA, out.personB]) expect(draft.usesPersonalMeeting).toBe(false);
  });

  it("allows verified other-side familiarity while the recipient's map is before", () => {
    const out = build({ personB: profile(2, { isPersonalMatchmaking: true }), mapA: { ...MAP_A, phase: "before" }, mapB: MAP_B });
    expect(out.personA.message).toContain("מתוך ההיכרות שלי עם אורי.");
    expect(out.personB.message).toContain("עם נועה שבחרתי באופן אישי, מתוך ההיכרות שלנו.");
    expect(out.personB.message).not.toContain("ההיכרות שלי עם נועה");
    expectAbsent(JSON.stringify(out), privateSentinels);
  });

  it("uses at most one short reason supported by the actual explicit shared values", () => {
    const out = build();
    for (const message of messages(out)) {
      expect(message).toContain("שניכם ציינתם רצון בילדים.");
      expect(message.match(/שניכם/g)).toHaveLength(1);
      expect(message).not.toMatch(/שמירת שבת|שומרים שבת|אין עישון|מסורתיות|תל אביב|גיל|גובה/);
    }
    const shabbat = build({ personB: profile(2, { wantsKids: "open" }) });
    for (const message of messages(shabbat)) {
      expect(message).toContain("שניכם שומרים שבת.");
      expect(message).not.toContain("רצון בילדים");
    }
  });

  it.each([false, null, undefined])("omits the optional reason when explicit shared value evidence is absent: %j", shomerShabbat => {
    const out = build({
      personA: profile(1, { shomerShabbat, wantsKids: "open" }),
      personB: profile(2, { about: "רגוע ומכיל, זורם ומקשיב", partnerDescription: "קשר עמוק עם כבוד הדדי" }),
    });
    for (const message of messages(out)) {
      expect(message).not.toMatch(/שניכם|רצון בילדים|שומרים שבת|רגוע|מכיל|זורם|מקשיב|עמוק|כבוד הדדי/);
    }
  });

  it("does not copy dry profile details, public descriptions or old generic paragraphs into WhatsApp drafts", () => {
    const out = build({
      personA: profile(1, { about: "PUBLIC_A_DESCRIPTION", partnerDescription: "PUBLIC_A_WANTED" }),
      personB: profile(2, { about: "PUBLIC_B_DESCRIPTION", partnerDescription: "PUBLIC_B_WANTED" }),
      mapA: MAP_A,
    });
    for (const message of messages(out)) {
      expect(message).not.toMatch(/PUBLIC_|PRIVATE_|31|34|175|תל אביב|הוראה|תואר ראשון|השכלה|גיל|גובה/);
      expect(message).not.toMatch(/כמה נקודות מהפרופילים|בתיאור העצמי|בתיאור הקשר הרצוי|נותנים לנו נקודת פתיחה|מעבר לפרטים היבשים|ההיכרות ביניכם היא שתראה|קליק אישי|ציון מספרי/);
      expect(message.length).toBeLessThan(450);
    }
    // Existing internal factual context stays available, separately from the concise copy.
    expect(out.publicReasons.join(" ")).toContain("PUBLIC_B_DESCRIPTION");
  });

  it("keeps rich and long source data out of both concise messages", () => {
    const long = `${"תיאור ציבורי ".repeat(100)}PUBLIC_END_SENTINEL`;
    const mapA = { ...MAP_A, relationship: "מילה ".repeat(180), priorities: [{ title: "עדיפות", detail: "פרט ".repeat(100) }] };
    const out = build({ mapA, personB: profile(2, { about: long, partnerDescription: long }) });
    for (const message of messages(out)) {
      expect(message.length).toBeLessThan(450);
      expect(message).not.toMatch(/תיאור ציבורי|PUBLIC_END_SENTINEL|מילה|עדיפות|פרט/);
    }
    expect(out.publicReasons.join(" ")).not.toContain("PUBLIC_END_SENTINEL");
  });

  it("retains deterministic explicit public facts separately from outgoing messages", () => {
    const out = build();
    expect(out.publicReasons).toContain("בשני הפרופילים מצוינת מסורתיות; זו חפיפה בסיסית בלבד.");
    expect(out.publicReasons).toContain("בשני הפרופילים מצוינת שמירת שבת.");
    expect(out.publicReasons).toContain("בשני הפרופילים מצוין רצון בילדים.");
    expect(out.publicReasons).toContain("בשני הפרופילים מצוין שאין עישון.");
    expect(out.publicReasons).toContain("העיר הרשומה בשני הפרופילים היא תל אביב.");
    expect(out.publicReasons).toContain("הגילים הרשומים: נועה 31, אורי 34.");
    expect(build()).toEqual(out);
  });

  it.each([null, undefined, "", "unknown", "__proto__"])("does not infer religion from missing or invalid values: %j", religiosity => {
    const out = build({ personA: profile(1, { religiosity }), personB: profile(2, { religiosity }) });
    expect(out.publicReasons.join(" ")).not.toContain("חפיפה בסיסית");
    expect(out.publicReasons).toContain("בשני הפרופילים מצוינת שמירת שבת.");
  });

  it("does not treat different religion, openness to kids or occasional smoking as shared yes/no facts", () => {
    const out = build({ personB: profile(2, { religiosity: "religious", wantsKids: "open", smokingStatus: "occasionally", city: "חיפה" }) });
    expect(out.publicReasons.join(" ")).not.toMatch(/חפיפה בסיסית|רצון בילדים|שאין עישון|העיר הרשומה בשני/);
  });

  it("never invents personality, DNA interpretation, life-stage compatibility or a psychological narrative", () => {
    const a = { ...profile(1, { about: null, partnerDescription: null }), dna: "אדם רגוע ומכיל", personality: "אמפתי" };
    const b = { ...profile(2, { about: null, partnerDescription: null }), dna: "זורם", questionnaire: { attachment: "בטוח" } };
    const out = build({ personA: a, personB: b });
    expect(JSON.stringify(out)).not.toMatch(/DNA|אדם רגוע|מכיל|אמפתי|זורם|בטוח|שלב חיים דומה|התאמה מושלמת/);
  });

  it("keeps age-preference mismatch warnings without blocking, changing IDs or adding them to the copy", () => {
    const out = build({ personA: profile(1, { minAgePreference: 36 }), personB: profile(2, { maxAgePreference: 29 }) });
    expect(out.warnings).toContain("גיל אורי (34) נמוך מהעדפת הגיל המינימלי של נועה (36).");
    expect(out.warnings).toContain("גיל נועה (31) גבוה מהעדפת הגיל המקסימלי של אורי (29).");
    expect(JSON.stringify(out)).not.toMatch(/חסימה|לעקוף|override|blocker/);
    expect(out.personA.recipientId).toBe(1);
    expect(out.personB.recipientId).toBe(2);
    for (const message of messages(out)) expect(message).not.toMatch(/גיל|מינימלי|מקסימלי/);
  });

  it("does not warn on inclusive age boundaries or unknown preferences", () => {
    const out = build({ personA: profile(1, { minAgePreference: 34, maxAgePreference: 34 }), personB: profile(2, { minAgePreference: NaN, maxAgePreference: null }), mapA: MAP_A });
    expect(out.warnings).toEqual([]);
  });

  it("handles minimal profiles without fabricated facts or familiarity", () => {
    const out = build({ personA: { id: 1, isPersonalMatchmaking: true }, personB: { id: 2 } });
    expect(out.publicReasons).toEqual([]);
    for (const message of messages(out)) {
      expect(message).toContain("הפרופיל המוצע");
      expect(message).not.toMatch(/גיל|גובה|עישון|דתיות|שמירת שבת|שומרים שבת|ילדים|מתוך ההיכרות/);
    }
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

  it("accepts Click on B alone and safe-integer boundary IDs without exposing its private map", () => {
    const out = build({ personA: profile(Number.MAX_SAFE_INTEGER, { isPersonalMatchmaking: false }), personB: profile(2, { isPersonalMatchmaking: true }), mapB: MAP_B });
    expect(out.personA.recipientId).toBe(Number.MAX_SAFE_INTEGER);
    expect(out.personA.message).toContain("מתוך ההיכרות שלי עם אורי.");
    expectAbsent(JSON.stringify(out), privateSentinels);
  });

  it("does not include dates, phones, links, markup or surnames from source text", () => {
    const out = build({ personB: profile(2, {
      about: "אוהב לטייל https://example.test www.example.test example.test 0501234567 +972 50 123 4567 20/12/2026 2026-12-20",
      city: "חיפה https://example.test",
      occupation: "מורה tel:0501234567",
      phone: "PHONE_FIELD_SENTINEL",
      lastName: "LAST_NAME_SENTINEL",
      firstName: "<b>אורי</b>\n\u202e https://evil.test/x 050-123-4567",
    }) });
    expect(out.personA.message).toContain("עם אורי");
    expect(JSON.stringify(out)).not.toMatch(/<[^>]+>|\u202e|https:|www\.|example\.test|evil\.test|0501234567|972 50|20.12.2026|2026.12.20|PHONE_FIELD_SENTINEL|LAST_NAME_SENTINEL/);
  });

  it("does not mutate profiles or maps", () => {
    const a = Object.freeze(profile(1));
    const b = Object.freeze(profile(2));
    const mapA = Object.freeze({ ...MAP_A, priorities: Object.freeze(MAP_A.priorities!.map(point => Object.freeze({ ...point }))) });
    const snapshot = JSON.stringify({ a, b, mapA });
    build({ personA: a, personB: b, mapA: mapA as unknown as GoldMatchPersonalContext });
    expect(JSON.stringify({ a, b, mapA })).toBe(snapshot);
  });
});

describe("goldMatchWhatsAppUrl", () => {
  it("keeps both phones mapped to their own short drafts and accepts edited copy verbatim without sending", () => {
    const a = profile(1, { phone: "0501234567" });
    const b = profile(2, { phone: "0527654321" });
    const out = build({ personA: a, personB: b, mapA: MAP_A });
    const first = new URL(goldMatchWhatsAppUrl(a.phone, out.personA.message)!);
    const second = new URL(goldMatchWhatsAppUrl(b.phone, out.personB.message)!);
    expect(first.pathname).toBe("/972501234567");
    expect(second.pathname).toBe("/972527654321");
    expect(first.searchParams.get("text")).toBe(out.personA.message);
    expect(second.searchParams.get("text")).toBe(out.personB.message);
    const edited = "היי נועה, זו הילית.\nבחרתי עבורך היכרות עם אורי, ושניכם ציינתם רצון בילדים.";
    const editedUrl = new URL(goldMatchWhatsAppUrl(a.phone, edited)!);
    expect(editedUrl.pathname).toBe(first.pathname);
    expect(editedUrl.searchParams.get("text")).toBe(edited);
    expect(out.personA.message).not.toBe(edited);
    expect(second.searchParams.get("text")).toBe(out.personB.message);
  });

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

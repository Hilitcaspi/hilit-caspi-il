import { describe, expect, it } from "vitest";
import {
  CLICK_MAP_EXERCISES,
  CLICK_MAP_KINDS,
  CLICK_MAP_PROFILE_PENDING_NOTE,
  CLICK_MAP_RESPONSE_LABELS,
  CLICK_MAP_SOURCES,
  clickMapDocumentSchema,
  clickMapResponseSchema,
  emptyClickMap,
} from "../shared/clickMap";
import {
  buildClickMapMessages,
  clickMapWhatsAppPhone,
  clickMapWhatsAppUrl,
} from "../shared/clickMapSharing";

const url = `https://hilitcaspi.com/click-map#${"a".repeat(64)}`;
const base = { firstName: "שם בדיקה", url, document: null, preparation: null };
const followupPhrases = [
  "נברר יחד",
  "נותר לנו לברר",
  "נמשיך לדייק",
  "מה עוד נרצה לדייק",
  "נשאר משהו לברר",
  "עוד נשאר לברר",
  "נשלים יחד",
  "נדייק יחד",
  "פגישה נוספת",
  "לשיחה נוספת",
  "אפשר לדבר",
  "מקורית של הילית",
];

describe("Click Map share messages", () => {
  it("asks only unanswered preparation questions", () => {
    const result = buildClickMapMessages({
      ...base,
      preparation: { relationship: "עניתי", essentials: "   " },
    });
    expect(result.beforeWhatsApp).not.toContain(
      "איזו זוגיות חשוב לך לבנות עכשיו?"
    );
    expect(result.beforeWhatsApp).toContain("אילו שני דברים חיוניים");
    expect(result.beforeWhatsApp).not.toContain("כמה מפגשים בשבוע");
    expect(result.beforeWhatsApp).toContain(url);
    expect(result.beforeWhatsApp).toContain("לפגישה שנקבעה");
    expect(result.beforeWhatsApp).not.toContain("נשלים יחד");
  });

  it("acknowledges preparation that is already complete", () => {
    const result = buildClickMapMessages({
      ...base,
      preparation: {
        relationship: "א",
        knowMe: "ב",
        changed: "ג",
        essentials: "ד",
        lookingFor: "ה",
        notForMe: "ו",
      },
    });
    expect(result.beforeWhatsApp).toContain("תשובות ההכנה כבר נשמרו");
    expect(result.beforeWhatsApp).not.toContain("1.");
  });

  it("lists published missing details for direct owner completion, followed by final approval", () => {
    const result = buildClickMapMessages({
      ...base,
      document: {
        ...emptyClickMap(),
        openQuestions: ["איזה מרחק מעשי לך?", "", "   "],
      },
    });
    expect(result.afterWhatsApp).toContain(
      "זה הסיכום מהפגישה שלנו. ריכזתי את מה שסיפרת"
    );
    expect(result.afterWhatsApp).toContain(
      "פרטים להשלמה שלך:\n1. איזה מרחק מעשי לך?"
    );
    expect(result.afterWhatsApp).not.toContain("2.");
    expect(result.afterWhatsApp).not.toContain("לקראת הפגישה");
    expect(result.afterWhatsApp).not.toContain("מה השתנה מאז");
    expect(result.afterWhatsApp).toContain("לערוך את הסיכום בעצמך");
    expect(result.afterWhatsApp).toContain(
      "להשלים את הפרטים החסרים ישירות במפה"
    );
    expect(result.afterWhatsApp).toContain(
      "לאחר בדיקת הסיכום ושמירת העדכונים, יש לתת אישור סופי"
    );
    expect(result.afterWhatsApp).toContain("להוריד ולהדפיס");
    expect(result.afterWhatsApp).toContain(url);
  });

  it.each([
    null,
    emptyClickMap(),
    { ...emptyClickMap(), openQuestions: ["פרט לבדיקה"] },
  ])(
    "never invites another meeting or ongoing joint refinement after the meeting",
    document => {
      const { afterWhatsApp } = buildClickMapMessages({ ...base, document });
      for (const phrase of followupPhrases)
        expect(afterWhatsApp).not.toContain(phrase);
      expect(afterWhatsApp).toContain("זה הסיכום מהפגישה שלנו");
      expect(afterWhatsApp).toContain("אישור סופי שהמפה מדויקת לך");
      expect(afterWhatsApp).not.toContain("איפה סיכמנו על גמישות");
      expect(afterWhatsApp).not.toContain("מה אקח בחשבון בחיפוש");
      if (!document?.openQuestions.length) {
        expect(afterWhatsApp).not.toContain("פרטים להשלמה שלך:");
        expect(afterWhatsApp).toContain("אפשר לבדוק שהסיכום מדויק לך");
      }
    }
  );

  it("reassures people without a completed profile in before WhatsApp and SMS, while directing answers into the map", () => {
    const result = buildClickMapMessages(base);
    expect(result.beforeWhatsApp).toContain(CLICK_MAP_PROFILE_PENDING_NOTE);
    expect(result.beforeWhatsApp).toContain("לענות ולשמור ישירות בתוך המפה");
    expect(result.beforeSms).toContain("אם עוד אין פרופיל במאגר");
    expect(result.beforeSms).toContain("יתמלאו לאחר פתיחתו");
    expect(result.afterWhatsApp).not.toContain(CLICK_MAP_PROFILE_PENDING_NOTE);
  });

  it("includes the real DNA name supplied by the profile projection", () => {
    const result = buildClickMapMessages({
      ...base,
      profileContext: {
        facts: [],
        knownAnswers: {},
        dna: { code: "anchor", label: "העוגן היציב", subtitle: "יציבות" },
      },
    });
    expect(result.beforeWhatsApp).toContain("העוגן היציב");
    expect(result.beforeSms).toContain(url);
    expect(result.beforeSms).not.toContain("העוגן");
  });

  it.each([
    "https://evil.example/#" + "a".repeat(64),
    url + "?utm_source=wa",
    "https://hilitcaspi.com/click-map?token=" + "a".repeat(64),
    url.toUpperCase(),
  ])("rejects unsafe share URL %s", value => {
    expect(() => buildClickMapMessages({ ...base, url: value })).toThrow();
  });
});

describe("Click Map shared customer labels", () => {
  it("keeps enum values while using neutral self-completion labels", () => {
    expect(CLICK_MAP_KINDS.clarify).toBe("להשלמה שלך");
    expect(CLICK_MAP_SOURCES.open).toBe("להשלמה במפה");
    expect(CLICK_MAP_SOURCES.impression).toBe("התרשמות מהפגישה");
    expect(CLICK_MAP_RESPONSE_LABELS.clarify).toBe("פרטים להשלמה שלך");
    expect(Object.keys(CLICK_MAP_KINDS)).toEqual([
      "anchor",
      "flexible",
      "clarify",
    ]);
    expect(Object.keys(CLICK_MAP_SOURCES)).toEqual([
      "said",
      "impression",
      "open",
      "profile",
      "written",
    ]);
    expect(Object.keys(CLICK_MAP_RESPONSE_LABELS)).toEqual([
      "approved",
      "correction",
      "clarify",
    ]);
    expect(
      clickMapDocumentSchema.parse({
        ...emptyClickMap(),
        compass: [
          { area: "distance", summary: "", kind: "clarify", source: "open" },
        ],
      }).compass[0]
    ).toMatchObject({ kind: "clarify", source: "open" });
    for (const status of ["approved", "correction", "clarify"] as const)
      expect(
        clickMapResponseSchema.parse({ status, text: "עדכון שלי" }).status
      ).toBe(status);
  });

  it("uses neutral labels, validation and exercise hints without redirecting owners to joint clarification", () => {
    const result = clickMapResponseSchema.safeParse({
      status: "clarify",
      text: " ",
    });
    expect(result.success).toBe(false);
    const error = result.success
      ? ""
      : result.error.issues.map(issue => issue.message).join(" ");
    expect(error).toContain("הפרטים להשלמה שלך");
    const copy = [
      ...Object.values(CLICK_MAP_KINDS),
      ...Object.values(CLICK_MAP_SOURCES),
      ...Object.values(CLICK_MAP_RESPONSE_LABELS),
      ...CLICK_MAP_EXERCISES.map(exercise => exercise.hint),
      error,
    ].join("\n");
    for (const phrase of followupPhrases) expect(copy).not.toContain(phrase);
    expect(copy).not.toContain("לברר");
  });
});

describe("WhatsApp addressed links", () => {
  it.each([
    ["050-123-4567", "972501234567"],
    ["+972 (50) 123 4567", "972501234567"],
    ["00972501234567", "972501234567"],
    ["501234567", "972501234567"],
    ["+1 202 555 0123", "12025550123"],
  ])("normalizes %s", (phone, expected) =>
    expect(clickMapWhatsAppPhone(phone)).toBe(expected)
  );

  it.each([
    null,
    undefined,
    "",
    "0501234567 / 0521234567",
    "05012345670521234567",
    "9720501234567",
    "1+2025550123",
    "55555",
    "hello",
  ])("uses chooser for absent/invalid/ambiguous phone %s", phone =>
    expect(clickMapWhatsAppPhone(phone)).toBeNull()
  );

  it("encodes text exactly, preserving the fragment inside the message", () => {
    const message = "שלום\n" + url;
    const result = new URL(clickMapWhatsAppUrl("0501234567", message));
    expect(result.pathname).toBe("/972501234567");
    expect(result.searchParams.get("text")).toBe(message);
    expect(result.hash).toBe("");
    expect(new URL(clickMapWhatsAppUrl(null, message)).pathname).toBe("/");
  });
});

import { describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { DNA_PROFILES } from "./emailTemplates";
import {
  buildClickMapProfileContext,
  clickMapProfileContextFields,
} from "./clickMapProfileContext";
import { singles } from "../drizzle/schema";

describe("owner-facing click map profile context", () => {
  it("uses an exact source whitelist and ignores all additional private fields", () => {
    const keys = [
      "age",
      "city",
      "height",
      "education",
      "religiosity",
      "shomerShabbat",
      "occupation",
      "about",
      "interests",
      "maritalStatus",
      "hasKids",
      "numKids",
      "wantsKids",
      "relationshipPace",
      "locationPreference",
      "partnerDescription",
      "openToPartnerWithKids",
      "dnaType",
      "photoUrl",
    ];
    expect(Object.keys(clickMapProfileContextFields)).toEqual(keys);
    const columns = getTableColumns(singles);
    for (const key of keys)
      expect(
        clickMapProfileContextFields[
          key as keyof typeof clickMapProfileContextFields
        ]
      ).toBe(columns[key as keyof typeof columns]);
    expect(
      buildClickMapProfileContext({
        gender: "female",
        phone: "PRIVATE",
        adminNotes: "PRIVATE",
        dnaScores: "PRIVATE",
        questionnaireToken: "PRIVATE",
        email: "PRIVATE",
        matchingDifficultyNote: "PRIVATE",
      } as any)
    ).toEqual({ facts: [], dna: null, knownAnswers: {}, photoUrl: null });
  });
  it.each(["leader", "romantic", "free_spirit", "anchor"] as const)(
    "%s uses canonical label/subtitle for each gender, with no personality or compatibility claims",
    code => {
      for (const gender of ["female", "male"] as const) {
        const context = buildClickMapProfileContext({ gender, dnaType: code });
        expect(context).toEqual({
          photoUrl: null,
          facts: [],
          knownAnswers: {},
          dna: {
            code,
            label:
              gender === "female"
                ? DNA_PROFILES[code].label_f
                : DNA_PROFILES[code].label_m,
            subtitle: DNA_PROFILES[code].subtitle,
          },
        });
        expect(context.dna).not.toHaveProperty("superpower");
        expect(context.dna).not.toHaveProperty("match");
      }
    }
  );
  it.each([null, undefined, "unknown", "toString", "__proto__"])(
    "missing or invalid DNA %s is not inferred from text or scores",
    dnaType => {
      const result = buildClickMapProfileContext({
        gender: "male",
        dnaType,
        about: "leadership and romance",
        dnaScores: '{"leader":100}',
      } as any);
      expect(result.dna).toBeNull();
    }
  );
  it("preserves false and zero facts, does not turn null or absent facts into negative answers", () => {
    const result = buildClickMapProfileContext({
      gender: "female",
      hasKids: false,
      numKids: 0,
      shomerShabbat: false,
    });
    expect(result).toEqual({
      photoUrl: null,
      facts: [
        { key: "shomerShabbat", label: "שמירת שבת", value: "לא" },
        { key: "hasKids", label: "ילדים קיימים", value: "אין ילדים" },
        { key: "numKids", label: "מספר ילדים", value: "0" },
      ],
      dna: null,
      knownAnswers: { family: "ילדים קיימים: אין ילדים; מספר ילדים: 0" },
    });
    expect(
      buildClickMapProfileContext({
        gender: "female",
        hasKids: null,
        numKids: null,
        shomerShabbat: null,
        relationshipPace: null,
        locationPreference: null,
        wantsKids: null,
      })
    ).toEqual({ facts: [], dna: null, knownAnswers: {}, photoUrl: null });
  });
  it("known answers contain only explicit profile family, pacing and distance text, never generated interpretation", () => {
    const result = buildClickMapProfileContext({
      gender: "male",
      city: "חיפה",
      age: 39,
      height: 180,
      education: "bachelor",
      religiosity: "secular",
      occupation: "עיסוק לדוגמה",
      about: "עליי לדוגמה",
      interests: "טבע, קריאה",
      maritalStatus: "divorced",
      hasKids: true,
      numKids: 2,
      wantsKids: "no",
      relationshipPace: "medium",
      locationPreference: "anywhere",
      openToPartnerWithKids: "depends_on_age",
      partnerDescription: "העדפה אישית",
    });
    expect(result.facts).toContainEqual({
      key: "education",
      label: "השכלה",
      value: "תואר ראשון",
    });
    expect(result.facts).toContainEqual({
      key: "height",
      label: "גובה",
      value: "180 ס״מ",
    });
    expect(result.knownAnswers).toEqual({
      family:
        "ילדים קיימים: יש ילדים; מספר ילדים: 2; רצון בילדים: לא רוצה ילדים; פתיחות למשפחה קיימת: פתיחות לזוגיות עם הורה לילדים תלויה בגיל הילדים",
      pace: "קצב היכרות: בינוני",
      distance: "העדפת מיקום: כל מקום",
    });
    expect(Object.keys(result.knownAnswers)).toEqual([
      "family",
      "pace",
      "distance",
    ]);
    expect(result.knownAnswers).not.toHaveProperty("relationship");
    expect(result.knownAnswers.distance).not.toMatch(/נסיעה|דקות|מעבר/);
    expect(result.knownAnswers.pace).not.toMatch(/מפגשים|שבוע|פניות/);
  });
  it("does not guess family, pacing or travel availability from owner prose or city", () => {
    const result = buildClickMapProfileContext({
      gender: "female",
      city: "תל אביב",
      about: "אני ספונטנית ומנהיגה",
      partnerDescription: "משפחה במרכז",
      interests: "נסיעות",
    });
    expect(result.knownAnswers).toEqual({});
    expect(result.dna).toBeNull();
  });
  it("empty strings and unknown enum values are omitted rather than relabeled or interpolated", () => {
    const result = buildClickMapProfileContext({
      gender: "female",
      city: " ",
      occupation: "",
      about: "\n",
      wantsKids: "unknown",
      relationshipPace: "toString",
      locationPreference: "__proto__",
      education: "unknown",
    } as any);
    expect(result).toEqual({
      facts: [],
      dna: null,
      knownAnswers: {},
      photoUrl: null,
    });
  });
  it.each([
    [
      "https://storage.example.test/owner.jpg",
      "https://storage.example.test/owner.jpg",
    ],
    [
      " http://storage.example.test/owner.jpg ",
      "http://storage.example.test/owner.jpg",
    ],
    [
      "HTTPS://Storage.Example.test/owner.jpg",
      "https://storage.example.test/owner.jpg",
    ],
    ["/manus-storage/singles/owner.jpg", "/manus-storage/singles/owner.jpg"],
    [" /uploads/owner%20photo.jpg ", "/uploads/owner%20photo.jpg"],
  ])("accepts safe existing image convention %s", (photoUrl, expected) => {
    const result = buildClickMapProfileContext({ gender: "female", photoUrl });
    expect(result.photoUrl).toBe(expected);
    expect(Object.keys(result).sort()).toEqual([
      "dna",
      "facts",
      "knownAnswers",
      "photoUrl",
    ]);
    expect(result.facts).toEqual([]);
  });
  it.each([
    null,
    undefined,
    "",
    "   ",
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:image/png;base64,AAAA",
    "blob:https://hilitcaspi.com/owner",
    "file:///tmp/owner.jpg",
    "ftp://example.test/owner.jpg",
    "//untrusted.example.test/owner.jpg",
    "///untrusted.example.test/owner.jpg",
    "\\\\untrusted.example.test/owner.jpg",
    "/\\untrusted.example.test/owner.jpg",
    "https://user:password@example.test/owner.jpg",
    "https://example.test@untrusted.test/owner.jpg",
    "https://example.test/owner\n.jpg",
    "https://example.test/owner\u0000.jpg",
    "https://example.test/owner photo.jpg",
    "https://example.test\\owner.jpg",
    "https:untrusted.example.test/owner.jpg",
    "https:///untrusted.example.test/owner.jpg",
    "owner.jpg",
    "../owner.jpg",
    "?photo=owner.jpg",
    "#photo",
    "not a URL",
  ])("missing or unsafe photo %s returns explicit null", photoUrl => {
    expect(
      buildClickMapProfileContext({ gender: "male", photoUrl }).photoUrl
    ).toBeNull();
  });
  it.each([
    ["male", "חילוני", "גרוש", "הנדסאי או טכנאי"],
    ["female", "חילונית", "גרושה", "הנדסאית או טכנאית"],
  ] as const)(
    "%s uses original gender-specific labels without slash",
    (gender, religiousLabel, maritalLabel, educationLabel) => {
      const result = buildClickMapProfileContext({
        gender,
        religiosity: "secular",
        maritalStatus: "divorced",
        education: "technician",
        openToPartnerWithKids: "yes",
      });
      expect(result.facts).toContainEqual({
        key: "religiosity",
        label: "זיקה לדת",
        value: religiousLabel,
      });
      expect(result.facts).toContainEqual({
        key: "maritalStatus",
        label: "מצב משפחתי",
        value: maritalLabel,
      });
      expect(result.facts).toContainEqual({
        key: "education",
        label: "השכלה",
        value: educationLabel,
      });
      expect(JSON.stringify(result.facts)).not.toContain("/");
    }
  );
});

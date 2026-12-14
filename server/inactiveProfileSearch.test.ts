import { describe, expect, it } from "vitest";
import { filterInactiveProfiles } from "../shared/inactiveProfileSearch";

type SyntheticProfile = {
  id: number;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  note?: string;
};

// Synthetic fixtures only; no application, database, or provider imports.
const profiles: readonly SyntheticProfile[] = [
  {
    id: 40,
    firstName: "דּוּגְמָה",
    lastName: "בְּדִיקָה",
    email: "hebrew.fixture@example.test",
    note: "retain this field",
  },
  {
    id: 7,
    firstName: "Demo",
    lastName: "Person",
    email: "Demo.Person@Example.TEST",
  },
  {
    id: 19,
    firstName: "טלפון",
    lastName: "מקומי",
    phone: "050-123-4567",
  },
  {
    id: 3,
    firstName: "טלפון",
    lastName: "בינלאומי",
    phone: "+972 (52) 987-6543",
  },
  { id: 22, firstName: "בודד", lastName: null },
  { id: 24, firstName: null, lastName: null, email: null, phone: null },
  { id: 30 },
];

function matchingIds(query: string): number[] {
  return filterInactiveProfiles(profiles, query).map(profile => profile.id);
}

describe("inactive profile search", () => {
  describe("names", () => {
    it.each([
      ["first name", "דוגמה", [40]],
      ["last name", "בדיקה", [40]],
      ["full name", "דוגמה בדיקה", [40]],
      ["reversed name", "בדיקה דוגמה", [40]],
      ["partial name tokens", "בדיק דוגמ", [40]],
      ["query niqqud", "דּוּגְמָה בְּדִיקָה", [40]],
      ["extra whitespace", "  דוגמה\t\n  בדיקה  ", [40]],
      ["direction markers", "\u200fדוגמה\u200e בדיקה", [40]],
      ["English case", "dEmO pErSoN", [7]],
      ["reversed English tokens", "PERSON demo", [7]],
      ["absent surname", "בודד", [22]],
      ["all tokens required", "דוגמה אחר", []],
    ])("matches %s", (_label, query, expected) => {
      expect(matchingIds(query as string)).toEqual(expected);
    });

    it("normalizes stored whitespace and direction markers without changing them", () => {
      const profile = Object.freeze({
        id: 101,
        firstName: "  Test\u200f ",
        lastName: "  Sample  ",
      });
      expect(filterInactiveProfiles([profile], " SAMPLE   test ")).toEqual([profile]);
      expect(profile.firstName).toBe("  Test\u200f ");
      expect(profile.lastName).toBe("  Sample  ");
    });
  });

  describe("email", () => {
    it.each([
      ["partial local part", "demo.per", [7]],
      ["case-insensitive address", "DEMO.PERSON@EXAMPLE.test", [7]],
      ["trimmed query", "  HEBREW.FIXTURE@  ", [40]],
      ["shared domain", "example.test", [40, 7]],
    ])("matches %s", (_label, query, expected) => {
      expect(matchingIds(query as string)).toEqual(expected);
    });
  });

  describe("telephone", () => {
    it.each([
      ["local digits against formatted local storage", "0501234567", [19]],
      ["formatted local query", "(050) 123-4567", [19]],
      ["international query against local storage", "+972501234567", [19]],
      ["formatted international query against local storage", "+972 (50) 123-4567", [19]],
      ["local query against international storage", "0529876543", [3]],
      ["formatted local query against international storage", "052-987-6543", [3]],
      ["international digits", "972529876543", [3]],
      ["formatted international query", "+972 (52) 987-6543", [3]],
      ["partial digits", "1234567", [19]],
      ["formatted partial digits", "987-6543", [3]],
    ])("matches %s", (_label, query, expected) => {
      expect(matchingIds(query as string)).toEqual(expected);
    });

    it.each(["+", "() -", "...", "/"])(
      "does not treat punctuation-only query %j as an empty telephone match",
      query => {
        expect(matchingIds(query)).toEqual([]);
      },
    );
  });

  describe("empty and missing values", () => {
    it.each(["", "   ", "\t\n"])("returns all profiles for blank query %j", query => {
      expect(filterInactiveProfiles(profiles, query)).toEqual(profiles);
    });

    it.each(["not-a-fixture", "undefined", "null", "999999999"])(
      "returns no matches for %j without errors on null or absent fields",
      query => {
        expect(matchingIds(query)).toEqual([]);
      },
    );

    it("handles an empty collection for both blank and nonblank queries", () => {
      expect(filterInactiveProfiles([], "")).toEqual([]);
      expect(filterInactiveProfiles([], "Demo")).toEqual([]);
    });
  });

  describe("collection integrity and pagination", () => {
    it("preserves input order, original object references, and extra fields without mutation", () => {
      const input = Object.freeze(profiles.map(profile => Object.freeze({ ...profile })));
      const before = JSON.stringify(input);
      const result = filterInactiveProfiles(input, "example.test");

      expect(result.map(profile => profile.id)).toEqual([40, 7]);
      expect(result[0]).toBe(input[0]);
      expect(result[1]).toBe(input[1]);
      expect(result[0].note).toBe("retain this field");
      expect(JSON.stringify(input)).toBe(before);
      expect(input).toHaveLength(profiles.length);
    });

    it("retains original references and order when a blank query returns all rows", () => {
      const result = filterInactiveProfiles(profiles, " ");
      expect(result).toHaveLength(profiles.length);
      result.forEach((profile, index) => expect(profile).toBe(profiles[index]));
    });

    it("filters the full collection, including item 166, before caller pagination", () => {
      const input = Array.from({ length: 180 }, (_, index) => ({
        id: index + 1,
        firstName: "Synthetic",
        lastName: index === 165 || index === 179 ? "Target" : "Other",
        email: `fixture-${index + 1}@example.test`,
      }));
      const result = filterInactiveProfiles(input, "target synthetic");

      expect(result.map(profile => profile.id)).toEqual([166, 180]);
      expect(result.slice(0, 1)[0]).toBe(input[165]);
      expect(result[1]).toBe(input[179]);
      expect(filterInactiveProfiles(input, "fixture-166@")).toEqual([input[165]]);
      expect(input).toHaveLength(180);
    });
  });
});

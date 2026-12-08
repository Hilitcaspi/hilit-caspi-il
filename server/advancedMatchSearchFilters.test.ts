import { describe, expect, it } from "vitest";
import { matchesAdvancedMatchSearchFilters } from "../shared/advancedMatchSearchFilters";
import {
  getIsraeliSearchRegion,
  ISRAELI_SEARCH_REGIONS,
  type IsraeliSearchRegion,
} from "../shared/israeliSearchRegions";

type Profile = Parameters<typeof matchesAdvancedMatchSearchFilters>[0];
type Filters = Parameters<typeof matchesAdvancedMatchSearchFilters>[1];
const filters = (overrides: Partial<Filters> = {}): Filters => ({
  shabbatOnly: false,
  regions: [],
  ...overrides,
});

// Pure local helpers only: no CRM page, router, database or provider imports.
describe("advanced search Shabbat filter (synthetic fixtures only)", () => {
  it.each([true, false, null, undefined])("does not gate observance when unchecked: %s", shomerShabbat => {
    expect(matchesAdvancedMatchSearchFilters({ shomerShabbat }, filters())).toBe(true);
  });

  it("keeps profiles with both fields absent when all new filters are off", () => {
    expect(matchesAdvancedMatchSearchFilters({}, filters())).toBe(true);
  });

  it.each([true, false, null, undefined])("requires exact stored true when checked: %s", shomerShabbat => {
    expect(matchesAdvancedMatchSearchFilters({ shomerShabbat }, filters({ shabbatOnly: true })))
      .toBe(shomerShabbat === true);
  });

  it.each(["true", "false", "yes", 1, 0, [], {}, new Boolean(true)])(
    "does not accept a nonboolean legacy value: %j", value => {
      const profile = { shomerShabbat: value } as unknown as Profile;
      expect(matchesAdvancedMatchSearchFilters(profile, filters({ shabbatOnly: true }))).toBe(false);
      expect(matchesAdvancedMatchSearchFilters(profile, filters())).toBe(true);
    },
  );

  it.each(["religious", "traditional", "haredi", "secular"])(
    "never infers Shabbat observance from religiosity=%s", religiosity => {
      const profile = { religiosity, city: "ירושלים", shomerShabbat: null };
      expect(matchesAdvancedMatchSearchFilters(profile, filters({ shabbatOnly: true }))).toBe(false);
      expect(matchesAdvancedMatchSearchFilters({ ...profile, shomerShabbat: true }, filters({ shabbatOnly: true }))).toBe(true);
    },
  );
});

describe("advanced search region selection and intersection", () => {
  it("exposes exactly the three stable region IDs and Hebrew labels", () => {
    expect(ISRAELI_SEARCH_REGIONS).toEqual([
      { id: "north", label: "צפון הארץ" },
      { id: "center", label: "מרכז הארץ" },
      { id: "south", label: "דרום הארץ" },
    ]);
  });

  it.each(["", "Atlantis", "London", "לונדון", "עיר סינתטית לא ידועה", null, undefined])(
    "no region selection preserves unknown/missing/foreign city=%s", city => {
      expect(matchesAdvancedMatchSearchFilters({ city }, filters())).toBe(true);
      for (const regions of [["center"], ["north", "center", "south"]] as const) {
        expect(matchesAdvancedMatchSearchFilters({ city }, filters({ regions }))).toBe(false);
      }
    },
  );

  it("ORs north and center, while excluding south and unknown", () => {
    const profiles = [
      { city: "תל אביב" }, { city: "ירושלים" }, { city: "חיפה" },
      { city: "חדרה" }, { city: "אשדוד" }, { city: "באר שבע" }, { city: "London" }, {},
    ];
    expect(profiles.filter(profile => matchesAdvancedMatchSearchFilters(profile, filters({ regions: ["center", "north"] }))))
      .toEqual(profiles.slice(0, 4));
  });

  it("selecting all three is distinct from selecting none", () => {
    const profiles = [{ city: "חיפה" }, { city: "תל אביב" }, { city: "אשדוד" }, { city: "Atlantis" }, {}];
    expect(profiles.filter(profile => matchesAdvancedMatchSearchFilters(profile, filters())))
      .toEqual(profiles);
    const regions = ISRAELI_SEARCH_REGIONS.map(region => region.id);
    expect(profiles.filter(profile => matchesAdvancedMatchSearchFilters(profile, filters({ regions }))))
      .toEqual(profiles.slice(0, 3));
  });

  it("intersects selected regions with exact observance, not an OR between filters", () => {
    const profiles = [
      { city: "חיפה", shomerShabbat: true }, { city: "תל אביב", shomerShabbat: true },
      { city: "חיפה", shomerShabbat: false }, { city: "תל אביב", shomerShabbat: null },
      { city: "אשדוד", shomerShabbat: true }, { city: "London", shomerShabbat: true },
    ];
    expect(profiles.filter(profile => matchesAdvancedMatchSearchFilters(profile,
      filters({ shabbatOnly: true, regions: ["north", "center"] }))))
      .toEqual(profiles.slice(0, 2));
  });

  it("intersects city free text with both region and Shabbat gates", () => {
    const profiles = [
      { city: "תל אביב-יפו", shomerShabbat: true },
      { city: "תל אביב-יפו", shomerShabbat: false },
      { city: "ירושלים", shomerShabbat: true },
      { city: "חיפה", shomerShabbat: true },
      { city: "Unknown תל אביב", shomerShabbat: true },
    ];
    expect(profiles.filter(profile => matchesAdvancedMatchSearchFilters(profile,
      filters({ city: "תל אביב", regions: ["center", "north"], shabbatOnly: true }))))
      .toEqual([profiles[0]]);
    expect(matchesAdvancedMatchSearchFilters(profiles[0], filters({ city: "תל אביב", regions: ["south"] }))).toBe(false);
  });

  it("keeps case-insensitive city substring filtering without requiring a known region", () => {
    expect(matchesAdvancedMatchSearchFilters({ city: "Synthetic Town" }, filters({ city: "town" }))).toBe(true);
    expect(matchesAdvancedMatchSearchFilters({ city: "Synthetic Town" }, filters({ city: "other" }))).toBe(false);
    expect(matchesAdvancedMatchSearchFilters({}, filters({ city: "Town" }))).toBe(false);
  });

  it("does not mutate a frozen profile or readonly region selection", () => {
    const profile = Object.freeze({ city: "חיפה", shomerShabbat: true });
    const regions: readonly IsraeliSearchRegion[] = Object.freeze(["center", "north"]);
    const selected = Object.freeze(filters({ shabbatOnly: true, regions }));
    expect(matchesAdvancedMatchSearchFilters(profile, selected)).toBe(true);
    expect(regions).toEqual(["center", "north"]);
    expect(profile).toEqual({ city: "חיפה", shomerShabbat: true });
  });
});

describe("advanced search classifier boundary contracts", () => {
  it.each([
    ["ירושלים", "center"], ["נתניה", "center"], ["רעננה", "center"],
    ["רחובות", "center"], ["בית שמש", "center"], ["אריאל", "center"],
    ["חיפה", "north"], ["חדרה", "north"], ["נצרת", "north"],
    ["אשדוד", "south"], ["גן יבנה", "center"], ["באר שבע", "south"], ["אילת", "south"],
  ] as const)("classifies district/product boundary %s as %s", (city, expected) => {
    expect(getIsraeliSearchRegion(city)).toBe(expected);
    expect(matchesAdvancedMatchSearchFilters({ city }, filters({ regions: [expected] }))).toBe(true);
    const otherRegions = ISRAELI_SEARCH_REGIONS.map(region => region.id).filter(region => region !== expected);
    expect(matchesAdvancedMatchSearchFilters({ city }, filters({ regions: otherRegions }))).toBe(false);
  });

  it.each([
    ["תל אביב", "center"], ["תל-אביב-יפו", "center"], ["Tel Aviv", "center"],
    ["פתח תקווה", "center"], ["פתח תקוה", "center"], ["קריית אונו", "center"],
    ["קרית אונו", "center"], ["באר-שבע", "south"], ["Beer Sheva", "south"],
    ["Haifa", "north"], ["  חיפה  ", "north"],
  ] as const)("accepts curated common city variant %s", (city, expected) => {
    expect(getIsraeliSearchRegion(city)).toBe(expected);
    expect(matchesAdvancedMatchSearchFilters({ city }, filters({ regions: [expected] }))).toBe(true);
  });

  it.each(["חיפה החדשה הסינתטית", "Unknown תל אביב", "אשדוד London", "London, חיפה", "חיפה, תל אביב", "ירושלים,", "not-haifa"])(
    "does not classify a known city substring inside an unknown/composite value: %s", city => {
      expect(getIsraeliSearchRegion(city)).toBeNull();
      expect(matchesAdvancedMatchSearchFilters({ city }, filters({ regions: ["north", "center", "south"] }))).toBe(false);
    },
  );
});

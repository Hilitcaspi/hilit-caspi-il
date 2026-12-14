import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({
  getDb: vi.fn(() => {
    throw new Error("No database calls permitted in aggregate tests");
  }),
}));
import {
  aggregateDatabaseDemographics,
  type DatabaseDemographicsProfile,
} from "./databaseDemographics";
import {
  databaseDemographicsFiltersSchema,
  databaseDemographicsCsv,
  escapeDemographicsCsvCell,
  describeDemographicsFilters,
  DEMOGRAPHICS_POPULATION,
  type DatabaseDemographicsFilters,
  type DatabaseDemographicsSummary,
} from "../shared/databaseDemographics";

const NOW = 1_800_000_000_000;
function profile(
  overrides: Partial<DatabaseDemographicsProfile> = {}
): DatabaseDemographicsProfile {
  return {
    isActive: true,
    isPaid: true,
    isSeed: false,
    gender: "female",
    age: 29,
    height: 169,
    city: "תל אביב",
    maritalStatus: "single",
    dnaType: "romantic",
    education: "bachelor",
    religiosity: "traditional",
    shomerShabbat: true,
    ...overrides,
  };
}
const fixtures = [
  profile({ age: 18, height: 120 }),
  profile({ age: 29, height: 159, city: "Tel Aviv" }),
  profile({
    gender: "male",
    age: 30,
    height: 160,
    city: "Haifa",
    maritalStatus: "divorced",
    dnaType: "leader",
    education: "master",
    shomerShabbat: false,
  }),
  profile({
    gender: "male",
    age: 39,
    height: 169,
    city: "באר שבע",
    maritalStatus: "widowed",
    dnaType: "anchor",
    education: "phd",
    religiosity: "religious",
    shomerShabbat: null,
  }),
  profile({
    age: 40,
    height: 170,
    city: "קריית שמונה",
    dnaType: "free_spirit",
  }),
  profile({ gender: "male", age: 49, height: 179 }),
  profile({ age: 50, height: 180 }),
  profile({ gender: "male", age: 59, height: 189 }),
  profile({ age: 60, height: 190 }),
  profile({ gender: "male", age: 69, height: 250 }),
  profile({ age: 70 }),
  profile({ gender: "male", age: 120 }),
  profile({
    gender: null,
    age: null,
    height: null,
    city: null,
    maritalStatus: null,
    dnaType: null,
    education: null,
    religiosity: null,
    shomerShabbat: null,
  }),
  profile({
    gender: "other",
    age: 0,
    height: 0,
    city: "Atlantis",
    maritalStatus: "bad",
    dnaType: "bad",
    education: "bad",
    religiosity: "bad",
    shomerShabbat: null,
  }),
  profile({ age: 121, height: 251, city: "Paris" }),
  profile({ isActive: false }),
  profile({ isPaid: false }),
  profile({ isSeed: true }),
];
const summary = (
  input: Partial<DatabaseDemographicsFilters> = {},
  rows = fixtures
) => aggregateDatabaseDemographics(rows, { regions: [], ...input }, NOW);
const bucket = (
  data: { key: string; count: number; percent: number }[],
  key: string
) => data.find(item => item.key === key)!;
const dimensions = [
  "gender",
  "ageByGender",
  "height",
  "regions",
  "maritalStatus",
  "dnaStyle",
  "education",
  "religiosity",
  "shomerShabbat",
] as const;

describe("current inventory demographics aggregate", () => {
  it("uses exactly paid, active, non-seed inventory, independent of signup/match dates or subscription eligibility", () => {
    const data = summary();
    expect(data).toMatchObject({
      population: DEMOGRAPHICS_POPULATION,
      calculatedAt: NOW,
      baseCount: 15,
      filteredCount: 15,
      percentOfBase: 100,
    });
    expect(bucket(data.gender, "female").count).toBe(7);
    expect(bucket(data.gender, "male").count).toBe(6);
    expect(bucket(data.gender, "unknown").count).toBe(2);
  });
  it("counts each selected row once in each dimension, and each age row equals its gender cells", () => {
    for (const data of [
      summary(),
      summary({ gender: "female" }),
      summary({ minAge: 30, regions: ["center", "north"] }),
    ]) {
      for (const dimension of dimensions)
        expect(data[dimension].reduce((sum, item) => sum + item.count, 0)).toBe(
          data.filteredCount
        );
      for (const age of data.ageByGender) {
        expect(age.female.count + age.male.count + age.unknown.count).toBe(
          age.count
        );
        expect(age.percent).toBe(
          data.filteredCount
            ? Math.round((age.count / data.filteredCount) * 1000) / 10
            : 0
        );
      }
      for (const gender of ["female", "male", "unknown"] as const) {
        expect(
          data.ageByGender.reduce((sum, row) => sum + row[gender].count, 0)
        ).toBe(bucket(data.gender, gender).count);
      }
    }
  });
  it("includes both edges of every age and height band and explicitly buckets missing/out-of-range", () => {
    const data = summary();
    for (const key of ["18-29", "30-39", "40-49", "50-59", "60-69", "70-120"])
      expect(bucket(data.ageByGender, key).count).toBe(2);
    expect(bucket(data.ageByGender, "unknown").count).toBe(3);
    expect(bucket(data.height, "120-159").count).toBe(2);
    expect(bucket(data.height, "160-169").count).toBe(4);
    expect(bucket(data.height, "170-179").count).toBe(2);
    expect(bucket(data.height, "180-189").count).toBe(2);
    expect(bucket(data.height, "190-250").count).toBe(2);
    expect(bucket(data.height, "unknown").count).toBe(3);
  });
  it.each([null, 0, 17, 121, -1, 29.5, NaN, Infinity])(
    "age %s is unknown, never guessed into a band or numeric filter",
    age => {
      expect(
        bucket(summary({}, [profile({ age })]).ageByGender, "unknown").count
      ).toBe(1);
      expect(summary({ minAge: 18 }, [profile({ age })]).filteredCount).toBe(0);
    }
  );
  it.each([null, 0, 119, 251, -1, 169.5, NaN, Infinity])(
    "height %s is unknown and excluded by any explicit numeric bound",
    height => {
      expect(
        bucket(summary({}, [profile({ height })]).height, "unknown").count
      ).toBe(1);
      expect(
        summary({ maxHeight: 250 }, [profile({ height })]).filteredCount
      ).toBe(0);
    }
  );
  it("keeps absent and invalid categorical values unknown and distinguishes 'other' education", () => {
    const data = summary({}, [
      profile({ education: "other" }),
      profile({
        education: "",
        maritalStatus: "",
        dnaType: "",
        religiosity: "",
      }),
      profile({
        education: null,
        maritalStatus: null,
        dnaType: null,
        religiosity: null,
      }),
    ]);
    expect(bucket(data.education, "other").count).toBe(1);
    for (const dimension of [
      "education",
      "maritalStatus",
      "dnaStyle",
      "religiosity",
    ] as const)
      expect(bucket(data[dimension], "unknown").count).toBe(2);
  });
  it("supports AND across all dimensions and OR inside selected regions", () => {
    const data = summary({
      gender: "female",
      minAge: 18,
      maxAge: 40,
      minHeight: 120,
      maxHeight: 170,
      regions: ["center", "north"],
      religiosity: "traditional",
      education: "bachelor",
      shomerShabbat: "yes",
    });
    expect(data.filteredCount).toBe(3);
    expect(data.baseCount).toBe(15);
    expect(data.percentOfBase).toBe(20);
    expect(bucket(data.regions, "center").count).toBe(2);
    expect(bucket(data.regions, "center").percent).toBe(66.7);
    expect(bucket(data.regions, "north").count).toBe(1);
    expect(
      data.ageByGender.find(row => row.key === "18-29")?.female.percent
    ).toBe(66.7);
    expect(summary({ ...data.filters, gender: "male" }).filteredCount).toBe(0);
  });
  it("matches inclusive min/max ranges and excludes unknown age/height only when range is constrained", () => {
    expect(
      summary({ minAge: 30, maxAge: 30, minHeight: 160, maxHeight: 160 })
        .filteredCount
    ).toBe(1);
    expect(summary({ maxAge: 29 }).filteredCount).toBe(2);
    expect(summary({ minAge: 120 }).filteredCount).toBe(1);
    expect(summary({ maxHeight: 159 }).filteredCount).toBe(2);
    expect(summary({ minHeight: 250 }).filteredCount).toBe(1);
    expect(summary().filteredCount).toBe(15);
  });
  it("reuses exact Israeli locality aliases without treating unknown/cross-region composites as center", () => {
    const rows = [
      "תל אביב",
      "Tel Aviv",
      "תל־אביב-יפו",
      "חיפה",
      "Haifa",
      "קריית שמונה",
      "Kiryat Shmona",
      "באר שבע",
      "Beer Sheva",
      "Paris",
      "",
      "תל אביב, חיפה",
      "מקום לא קיים, תל אביב",
      "תל אביב, רמת גן",
    ].map(city => profile({ city }));
    const data = summary({}, rows);
    expect(bucket(data.regions, "center").count).toBe(4);
    expect(bucket(data.regions, "north").count).toBe(3);
    expect(bucket(data.regions, "south").count).toBe(2);
    // This English spelling is deliberately not inferred by the existing mapper.
    expect(bucket(data.regions, "unknown").count).toBe(5);
    expect(summary({ regions: ["north", "south"] }, rows).filteredCount).toBe(
      5
    );
    expect(summary({ regions: ["unknown"] }, rows).filteredCount).toBe(5);
  });
  it("never infers Shabbat observance from religiosity and supports explicit yes/no/unknown", () => {
    const rows = [
      profile({ religiosity: "orthodox", shomerShabbat: null }),
      profile({ religiosity: "secular", shomerShabbat: true }),
      profile({ shomerShabbat: false }),
    ];
    for (const value of ["yes", "no", "unknown"] as const)
      expect(summary({ shomerShabbat: value }, rows).filteredCount).toBe(1);
    expect(
      summary({ religiosity: "orthodox", shomerShabbat: "yes" }, rows)
        .filteredCount
    ).toBe(0);
  });
  it("does not truncate all rows beyond common 1k/5k query limits", () => {
    const rows = Array.from({ length: 10_007 }, (_, index) =>
      profile({ gender: index % 2 ? "male" : "female" })
    );
    const data = summary({}, rows);
    expect(data.baseCount).toBe(10_007);
    expect(data.filteredCount).toBe(10_007);
    expect(bucket(data.gender, "female").count).toBe(5004);
    expect(bucket(data.gender, "male").count).toBe(5003);
  });
  it("returns zero counts only for successfully computed empty inventories/subsets", () => {
    for (const data of [
      summary({}, []),
      summary({ minAge: 100, regions: ["south"] }),
    ]) {
      expect(data.filteredCount).toBe(0);
      expect(data.percentOfBase).toBe(0);
      for (const dimension of dimensions)
        expect(
          data[dimension].every(item => item.count === 0 && item.percent === 0)
        ).toBe(true);
    }
  });
  it("projects summary-only data even if synthetic input rows contain private properties", () => {
    const row = {
      ...profile(),
      id: 883871,
      firstName: "PRIVATE_NAME_SENTINEL",
      email: "private@example.test",
      phone: "050_PRIVATE",
      token: "PRIVATE_TOKEN",
      city: "CITY_PRIVATE",
    };
    const json = JSON.stringify(summary({}, [row]));
    for (const privateValue of [
      "883871",
      "PRIVATE_NAME_SENTINEL",
      "private@example.test",
      "050_PRIVATE",
      "PRIVATE_TOKEN",
      "CITY_PRIVATE",
    ])
      expect(json).not.toContain(privateValue);
    expect(Object.keys(JSON.parse(json))).toEqual([
      "population",
      "calculatedAt",
      "baseCount",
      "filteredCount",
      "percentOfBase",
      "filters",
      "gender",
      "ageByGender",
      "height",
      "regions",
      "maritalStatus",
      "dnaStyle",
      "education",
      "religiosity",
      "shomerShabbat",
    ]);
  });
});

describe("combined filter validation", () => {
  it("blank is unrestricted and selected regions are de-duplicated/canonicalized", () => {
    const parsed = databaseDemographicsFiltersSchema.parse({
      gender: "",
      minAge: "  ",
      maxHeight: "",
      education: "",
      regions: ["south", "north", "north"],
    });
    expect(parsed.gender).toBeUndefined();
    expect(parsed.minAge).toBeUndefined();
    expect(parsed.maxHeight).toBeUndefined();
    expect(parsed.regions).toEqual(["north", "south"]);
    expect(
      describeDemographicsFilters(databaseDemographicsFiltersSchema.parse({}))
    ).toContain("ללא מסננים");
  });
  it.each([
    [{ minAge: 50, maxAge: 30 }, "גיל מינימלי"],
    [{ minHeight: 190, maxHeight: 170 }, "גובה מינימלי"],
  ])("rejects inverted ranges with clear Hebrew message", (input, message) => {
    const result = databaseDemographicsFiltersSchema.safeParse(input);
    expect(result.success).toBe(false);
    if (!result.success)
      expect(
        result.error.issues.some(issue => issue.message.includes(message))
      ).toBe(true);
    expect(() =>
      aggregateDatabaseDemographics(fixtures, { regions: [], ...input }, NOW)
    ).toThrow();
  });
  it.each([
    { minAge: 0 },
    { maxAge: 121 },
    { minAge: 18.5 },
    { maxHeight: 251 },
    { minHeight: 0 },
    { minAge: NaN },
    { maxAge: Infinity },
    { regions: ["east"] },
    { gender: "anything" },
    { education: "not-an-enum" },
    { shomerShabbat: true },
    { from: 1 },
    { email: "private@example.test" },
  ])("rejects invalid inputs and unrelated dates/PII", input => {
    expect(databaseDemographicsFiltersSchema.safeParse(input).success).toBe(
      false
    );
  });
});

describe("safe summary CSV export", () => {
  it("uses UTF-8 BOM, CRLF, explicit denominator, applied filters, UTC timestamp and every aggregate", () => {
    const data = summary({ gender: "female", regions: ["center", "north"] });
    const csv = databaseDemographicsCsv(data);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv).toContain(new Date(NOW).toISOString());
    expect(csv).toContain(describeDemographicsFilters(data.filters));
    expect(csv).toContain('"מכנה לאחוזי החתכים"');
    for (const key of [
      "מצב משפחתי",
      "סגנון DNA",
      "גובה",
      "השכלה",
      "גיל — נשים",
      "גיל — גברים",
    ])
      expect(csv).toContain(key);
  });
  it("escapes quotes, commas and newlines without creating extra cells", () => {
    expect(escapeDemographicsCsvCell('שלום,"עולם"\nשורה')).toBe(
      '"שלום,""עולם""\nשורה"'
    );
  });
  it.each([
    "=SUM(1,2)",
    "+1+2",
    "-1+2",
    "@IMPORT",
    "  =HYPERLINK(x)",
    "\t=CMD()",
    "\r+CMD()",
    "\n@CMD()",
    "\u0000=CMD()",
  ])("guards Excel formula prefix %s", value => {
    expect(escapeDemographicsCsvCell(value)).toBe(`"'${value}"`);
  });
  it("does not serialize extra PII from an enriched/malformed summary object", () => {
    const enriched = {
      ...summary(),
      id: 981731,
      email: "EXPORT_PRIVATE@example.test",
      profiles: [
        { firstName: "EXPORT_PRIVATE_NAME", token: "EXPORT_PRIVATE_TOKEN" },
      ],
    } as DatabaseDemographicsSummary;
    const csv = databaseDemographicsCsv(enriched);
    expect(csv).not.toContain("EXPORT_PRIVATE");
    expect(csv).not.toContain("981731");
  });
});

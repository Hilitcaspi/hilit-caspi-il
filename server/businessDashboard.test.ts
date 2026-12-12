import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  BUSINESS_PRODUCTS,
  type BusinessDashboardInput,
} from "../shared/businessDashboard";
import {
  israelLocalTimeUtc,
  VERIFIED_GROW_FULL_COVERAGE_START,
} from "./dashboardPeriods";
import type { PaymentRow } from "./salesIntelligence";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  execute: vi.fn(),
  behavior: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./businessBehavior", () => ({
  summarizeBusinessBehavior: mocks.behavior,
}));

import {
  buildBusinessDashboardReport,
  businessDashboardInputSchema,
  BusinessDashboardUnavailableError,
  businessLeadSourceKey,
  businessProductKey,
  businessTimelineKeys,
  getBusinessOverview,
  MAX_BUSINESS_RANGE_MS,
  MAX_BUSINESS_RECORDS,
  unavailableBusinessBehavior,
  type BusinessLeadRow,
} from "./businessDashboard";

const hour = 60 * 60 * 1000;
const day = 24 * hour;
const currentStart = israelLocalTimeUtc(2026, 10, 1);
const input: BusinessDashboardInput = {
  startDate: currentStart,
  endDate: israelLocalTimeUtc(2026, 10, 4),
  previousStartDate: israelLocalTimeUtc(2026, 9, 1),
  previousEndDate: israelLocalTimeUtc(2026, 9, 4),
  granularity: "day",
};
const now = israelLocalTimeUtc(2026, 12, 12);
function payment(overrides: Partial<PaymentRow> = {}): PaymentRow {
  return {
    id: 1,
    transactionId: "100001",
    email: "buyer@example.test",
    product: "database",
    couponCode: null,
    amountAgorot: 29_900,
    amountSource: "grow",
    paidAt: currentStart + hour,
    ...overrides,
  };
}
function lead(overrides: Partial<BusinessLeadRow> = {}): BusinessLeadRow {
  return {
    id: 1,
    email: "buyer@example.test",
    createdAt: currentStart,
    source: "dna_quiz",
    utmSource: null,
    utmMedium: null,
    ...overrides,
  };
}
const report = (
  payments: PaymentRow[] = [],
  leads: BusinessLeadRow[] = [],
  range = input
) => buildBusinessDashboardReport(range, { payments, leads }, now);
const dialect = new MySqlDialect();
function queryParts(query: Parameters<MySqlDialect["sqlToQuery"]>[0]) {
  return dialect.sqlToQuery(query);
}
function emptyQueryResult(query: Parameters<MySqlDialect["sqlToQuery"]>[0]) {
  return queryParts(query).sql.includes("COUNT(*) AS legacyEvents")
    ? [[{ legacyEvents: 0 }], []]
    : [[], []];
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDb.mockResolvedValue({ execute: mocks.execute });
  mocks.behavior.mockReturnValue({
    ...unavailableBusinessBehavior(),
    status: "empty",
    note: "אין אירועים",
  });
  mocks.execute.mockImplementation(async query => emptyQueryResult(query));
});

describe("business dashboard range contract", () => {
  it("requires explicit previous dates and day/month granularity", () => {
    expect(businessDashboardInputSchema.safeParse(input).success).toBe(true);
    expect(
      businessDashboardInputSchema.safeParse({ startDate: 0, endDate: 100 })
        .success
    ).toBe(false);
    expect(
      businessDashboardInputSchema.safeParse({ ...input, granularity: "year" })
        .success
    ).toBe(false);
  });
  it.each([NaN, Infinity, -Infinity, 1.2, -1, Number.MAX_SAFE_INTEGER])(
    "rejects invalid timestamps (%s) before DB access",
    async value => {
      await expect(
        getBusinessOverview({ ...input, startDate: value })
      ).rejects.toThrow();
      expect(mocks.getDb).not.toHaveBeenCalled();
    }
  );
  it.each([
    "startDate",
    "endDate",
    "previousStartDate",
    "previousEndDate",
  ] as const)("rejects fractional/non-finite %s", key => {
    expect(
      businessDashboardInputSchema.safeParse({ ...input, [key]: 0.5 }).success
    ).toBe(false);
    expect(
      businessDashboardInputSchema.safeParse({ ...input, [key]: Infinity })
        .success
    ).toBe(false);
  });
  it("rejects inverted, empty and overlapping ranges while accepting adjacent intervals", () => {
    for (const bad of [
      { ...input, endDate: input.startDate },
      { ...input, previousEndDate: input.previousStartDate - 1 },
      {
        ...input,
        previousStartDate: input.startDate - hour,
        previousEndDate: input.startDate + hour,
      },
    ])
      expect(businessDashboardInputSchema.safeParse(bad).success).toBe(false);
    expect(
      businessDashboardInputSchema.safeParse({
        ...input,
        previousEndDate: input.startDate,
      }).success
    ).toBe(true);
  });
  it("caps both periods at 366 exact elapsed days, including the one-ms boundary", () => {
    const maximum = {
      ...input,
      previousStartDate: 0,
      previousEndDate: MAX_BUSINESS_RANGE_MS,
      startDate: MAX_BUSINESS_RANGE_MS,
      endDate: MAX_BUSINESS_RANGE_MS * 2,
    };
    expect(businessDashboardInputSchema.safeParse(maximum).success).toBe(true);
    expect(
      businessDashboardInputSchema.safeParse({
        ...maximum,
        endDate: maximum.endDate + 1,
      }).success
    ).toBe(false);
    expect(
      businessDashboardInputSchema.safeParse({
        ...maximum,
        previousEndDate: maximum.previousEndDate + 1,
      }).success
    ).toBe(false);
  });
});

describe("actual Grow amounts and conservative canonical ledger inclusion", () => {
  it("has exact zero totals, all products/sources, and both zero-filled timelines", () => {
    const result = report();
    expect(result.current).toEqual({
      leads: 0,
      purchases: 0,
      revenueAgorot: 0,
      leadBuyers: 0,
      leadConversionPct: null,
    });
    expect(result.previous).toEqual(result.current);
    expect(result.products.map(product => product.key)).toEqual(
      BUSINESS_PRODUCTS.map(product => product.key)
    );
    expect(result.timeline.map(point => point.key)).toEqual([
      "2026-10-01",
      "2026-10-02",
      "2026-10-03",
    ]);
    expect(result.previousTimeline.map(point => point.key)).toEqual([
      "2026-09-01",
      "2026-09-02",
      "2026-09-03",
    ]);
    expect(
      result.timeline.every(
        point => point.purchases === 0 && point.revenueAgorot === 0
      )
    ).toBe(true);
    expect(result.quality.truncated).toBe(false);
  });
  it("uses stored agorot, includes start, excludes end and separates previous/current", () => {
    const result = report([
      payment({ paidAt: input.startDate, amountAgorot: 12_345 }),
      payment({ id: 2, paidAt: input.endDate, amountAgorot: 50_000 }),
      payment({ id: 3, paidAt: input.previousStartDate, amountAgorot: 6_789 }),
      payment({ id: 4, paidAt: input.previousEndDate, amountAgorot: 10_000 }),
    ]);
    expect(result.current).toMatchObject({
      purchases: 1,
      revenueAgorot: 12_345,
    });
    expect(result.previous).toMatchObject({
      purchases: 1,
      revenueAgorot: 6_789,
    });
    expect(
      result.products.find(product => product.key === "database")?.current
        .revenueAgorot
    ).toBe(12_345);
  });
  it("excludes TEST prefixes, all amounts <=150 agorot, and all estimated amounts", () => {
    const result = report([
      payment({ id: 1, couponCode: " TeSt-discount ", amountAgorot: 29_900 }),
      payment({ id: 2, amountAgorot: 150 }),
      payment({ id: 3, amountAgorot: 0 }),
      payment({ id: 4, amountAgorot: 151 }),
      payment({ id: 5, amountAgorot: 40_000, amountSource: "estimated" }),
      payment({ id: 6, amountAgorot: 1, amountSource: "estimated" }),
      payment({ id: 7, paidAt: input.previousStartDate, couponCode: "TEST" }),
    ]);
    expect(result.current).toMatchObject({ purchases: 1, revenueAgorot: 151 });
    expect(result.previous.purchases).toBe(0);
    expect(result.quality).toMatchObject({
      excludedTests: 5,
      excludedEstimated: 2,
      reviewPayments: 0,
    });
  });
  it("flags the later mixed-format duplicate using an earlier one-hour halo", () => {
    const result = report(
      [
        payment({ id: 1, paidAt: input.startDate - 10 * 60_000 }),
        payment({
          id: 2,
          transactionId: "encoded-provider-ref",
          paidAt: input.startDate + 10 * 60_000,
        }),
      ],
      [lead()]
    );
    expect(result.quality.reviewPayments).toBe(1);
    expect(result.current).toMatchObject({
      purchases: 0,
      revenueAgorot: 0,
      leadBuyers: 0,
      leadConversionPct: 0,
    });
  });
  it("does not exclude a selected earlier row because the later duplicate is outside the end", () => {
    const result = report([
      payment({ id: 1, paidAt: input.endDate - 10 * 60_000 }),
      payment({
        id: 2,
        transactionId: "encoded-provider-ref",
        paidAt: input.endDate + 10 * 60_000,
      }),
    ]);
    expect(result.current.purchases).toBe(1);
    expect(result.quality.reviewPayments).toBe(0);
  });
  it("preserves real repeated numeric charges and repeated canonical Boost charges", () => {
    const result = report([
      payment({ id: 1, transactionId: "100001" }),
      payment({
        id: 2,
        transactionId: "100002",
        paidAt: currentStart + hour + 1,
      }),
      payment({
        id: 3,
        product: "match_boost",
        transactionId: "100003",
        amountAgorot: 1_990,
      }),
      payment({
        id: 4,
        product: "match_boost",
        transactionId: "encoded-boost",
        amountAgorot: 1_990,
      }),
    ]);
    expect(result.current).toMatchObject({
      purchases: 4,
      revenueAgorot: 63_780,
    });
    expect(result.quality.reviewPayments).toBe(0);
  });
  it("counts every shared product and keeps each bundle as ONE charge", () => {
    const payments = BUSINESS_PRODUCTS.map((product, index) =>
      payment({
        id: index + 1,
        product: product.key,
        amountAgorot: 1_001 + index,
      })
    );
    payments.push(
      payment({ id: 99, product: "bundle_new_year", amountAgorot: 39_900 })
    );
    const result = report(payments);
    expect(result.current.purchases).toBe(BUSINESS_PRODUCTS.length + 1);
    expect(
      result.products.find(product => product.key === "personal_matchmaking")
        ?.current.purchases
    ).toBe(1);
    expect(
      result.products.find(product => product.key === "bundles")?.current
        .purchases
    ).toBe(2);
    expect(
      result.products.find(product => product.key === "database")?.current
        .purchases
    ).toBe(1);
    expect(
      result.products.reduce(
        (sum, product) => sum + product.current.purchases,
        0
      )
    ).toBe(result.current.purchases);
    expect(
      result.products.reduce(
        (sum, product) => sum + product.current.revenueAgorot,
        0
      )
    ).toBe(result.current.revenueAgorot);
    expect(
      result.timeline.reduce((sum, point) => sum + point.revenueAgorot, 0)
    ).toBe(result.current.revenueAgorot);
  });
  it.each([
    ["plus", "plus"],
    ["DATABASE_PLUS", "plus"],
    ["database-plus", "plus"],
    ["boost", "match_boost"],
    ["match-boost", "match_boost"],
    ["bundle_november", "bundles"],
    ["bundle_tubav", "bundles"],
    ["personal_matchmaking", "personal_matchmaking"],
    ["not-actually-plus", "other"],
    ["john@example.test", "other"],
    ["boost_campaign", "other"],
    ["constructor", "other"],
    ["__proto__", "other"],
    ["toString", "other"],
  ])("maps only safe product aliases %s -> %s", (value, key) => {
    expect(businessProductKey(value)).toBe(key);
  });
  it("never emits PII, internal identifiers or arbitrary campaigns/products/source labels", () => {
    const result = report(
      [
        payment({
          transactionId: "raw_transaction_secret",
          product: "arbitrary_product_person@example.test",
        }),
      ],
      [
        lead({
          utmSource: "raw_campaign_secret_person@example.test",
          source: "raw_campaign_secret",
        }),
      ]
    );
    const output = JSON.stringify(result);
    for (const secret of [
      "buyer@example.test",
      "person@example.test",
      "raw_transaction_secret",
      "arbitrary_product",
      "raw_campaign_secret",
    ])
      expect(output).not.toContain(secret);
    expect(
      result.leadSources.find(source => source.key === "other")?.current
    ).toBe(1);
  });
});

describe("CRM first-registration cohorts and bounded source labels", () => {
  it("deduplicates normalized email and uses earliest createdAt across old/current/previous history", () => {
    const result = report(
      [],
      [
        lead({ id: 1, createdAt: input.previousStartDate - 1 }),
        lead({
          id: 2,
          createdAt: input.startDate,
          email: " BUYER@EXAMPLE.TEST ",
        }),
        lead({
          id: 3,
          email: "previous@example.test",
          createdAt: input.previousStartDate,
        }),
        lead({
          id: 4,
          email: " PREVIOUS@example.test ",
          createdAt: input.startDate,
        }),
        lead({
          id: 5,
          email: "new@example.test",
          createdAt: input.startDate + 5,
        }),
        lead({
          id: 6,
          email: " NEW@example.test ",
          createdAt: input.startDate + 10,
        }),
        lead({ id: 7, email: "", createdAt: input.startDate }),
        lead({ id: 8, email: "  ", createdAt: input.startDate }),
        lead({ id: 9, email: "end@example.test", createdAt: input.endDate }),
      ]
    );
    expect(result.current.leads).toBe(3);
    expect(result.previous.leads).toBe(1);
    expect(
      result.leadSources.reduce((sum, source) => sum + source.current, 0)
    ).toBe(3);
  });
  it("counts each lead buyer once, requires strict subsequent included payment in its own observation interval", () => {
    const leads = [
      lead({ email: "converted@example.test" }),
      lead({ id: 2, email: "same-time@example.test" }),
      lead({
        id: 3,
        email: "prepayment@example.test",
        createdAt: currentStart + 2 * hour,
      }),
      lead({ id: 4, email: "estimated@example.test" }),
      lead({ id: 5, email: "test@example.test" }),
      lead({ id: 6, email: "later@example.test" }),
      lead({
        id: 7,
        email: "previous@example.test",
        createdAt: input.previousStartDate,
      }),
    ];
    const result = report(
      [
        payment({ id: 1, email: " CONVERTED@EXAMPLE.TEST " }),
        payment({
          id: 2,
          email: "converted@example.test",
          paidAt: currentStart + 2 * hour,
        }),
        payment({
          id: 3,
          email: "same-time@example.test",
          paidAt: currentStart,
        }),
        payment({ id: 4, email: "prepayment@example.test" }),
        payment({
          id: 5,
          email: "estimated@example.test",
          amountSource: "estimated",
        }),
        payment({ id: 6, email: "test@example.test", couponCode: "TEST" }),
        payment({ id: 7, email: "later@example.test", paidAt: input.endDate }),
        payment({
          id: 8,
          email: "previous@example.test",
          paidAt: input.startDate + hour,
        }),
        payment({
          id: 9,
          email: "previous@example.test",
          paidAt: input.previousStartDate + 1,
        }),
      ],
      leads
    );
    expect(result.current.leads).toBe(6);
    expect(result.current.leadBuyers).toBe(1);
    expect(result.current.leadConversionPct).toBeCloseTo(100 / 6);
    expect(result.previous).toMatchObject({
      leads: 1,
      leadBuyers: 1,
      leadConversionPct: 100,
    });
  });
  it.each([
    ["dna_quiz", null, null, "dna_unknown"],
    ["dna_quiz", "unknown", "paid", "direct_unknown"],
    ["dna_quiz", "instagram", "bio", "instagram"],
    ["dna_quiz", "instagram", "paid_social", "meta_paid"],
    ["dna_quiz", "facebook", null, "facebook"],
    ["dna_quiz", "facebook", "cpc", "meta_paid"],
    ["meta_lead_dna", null, null, "meta_paid"],
    ["meta_lead_guide", null, null, "meta_paid"],
    ["meta_lead_call", null, null, "meta_paid"],
    ["dna_quiz", "google", "cpc", "google_paid"],
    ["dna_quiz", "google", "organic", "google_organic"],
    ["dna_quiz", "google", null, "google_unclassified"],
    ["dna_quiz", "google.co.il", null, "google_unclassified"],
    ["dna_quiz", "www.google.co.il", "organic_search", "google_organic"],
    [
      "dna_quiz",
      "https://www.google.co.il/search?q=private",
      "cpc",
      "google_paid",
    ],
    ["dna_quiz", "google.co.il.evil.test", "organic", "other"],
    ["dna_quiz", "youtube", "organic_video", "youtube_organic"],
    ["dna_quiz", "www.youtube.com", "paid_video", "youtube_paid"],
    ["dna_quiz", "youtu.be", "referral", "youtube_unclassified"],
    ["dna_quiz", "youtube", null, "youtube_unclassified"],
    ["dna_quiz", "youtube.com.evil.test", "organic", "other"],
    ["dna_quiz", "brevo", "email", "email"],
    ["direct", "123456789001", "paid", "other"],
    ["dna_quiz", null, "cpc", "dna_unknown"],
    ["guide_form", null, null, "guide_unknown"],
    ["podcast", null, null, "podcast"],
    ["press_article", null, null, "press"],
    ["referral", null, null, "referral"],
    ["unknown-person@example.test", null, null, "other"],
  ])(
    "does not guess source %s/%s/%s => %s",
    (source, utmSource, utmMedium, expected) => {
      expect(businessLeadSourceKey({ source, utmSource, utmMedium })).toBe(
        expected
      );
    }
  );
  it("compares the same fixed source buckets across current and previous periods", () => {
    const result = report(
      [],
      [
        lead({ utmSource: "meta" }),
        lead({
          id: 2,
          email: "other@example.test",
          source: "meta_lead_dna",
          createdAt: input.previousStartDate,
        }),
        lead({ id: 3, email: "unknown@example.test", source: "dna_quiz" }),
      ]
    );
    expect(
      result.leadSources.find(source => source.key === "meta_paid")
    ).toMatchObject({ current: 1, previous: 1 });
    expect(
      result.leadSources.find(source => source.key === "dna_unknown")
    ).toMatchObject({ current: 1, previous: 0 });
  });
});

describe("Asia/Jerusalem calendar timelines and coverage", () => {
  it("assigns a late UTC payment to the next Israel calendar day", () => {
    const result = report([
      payment({ paidAt: Date.parse("2026-10-01T21:05:00Z") }),
    ]);
    expect(result.timeline[0].purchases).toBe(0);
    expect(result.timeline[1]).toMatchObject({
      key: "2026-10-02",
      purchases: 1,
    });
  });
  it.each([
    [
      israelLocalTimeUtc(2026, 3, 26),
      israelLocalTimeUtc(2026, 3, 29),
      ["2026-03-26", "2026-03-27", "2026-03-28"],
    ],
    [
      israelLocalTimeUtc(2026, 10, 24),
      israelLocalTimeUtc(2026, 10, 27),
      ["2026-10-24", "2026-10-25", "2026-10-26"],
    ],
  ])(
    "zero-fills every Israel calendar day across DST (%s)",
    (startDate, endDate, keys) => {
      expect(businessTimelineKeys({ startDate, endDate }, "day")).toEqual(keys);
    }
  );
  it("zero-fills monthly buckets and preserves separate current/previous series", () => {
    const range = {
      ...input,
      startDate: israelLocalTimeUtc(2026, 9, 30),
      endDate: israelLocalTimeUtc(2026, 12, 1),
      previousStartDate: israelLocalTimeUtc(2026, 6, 30),
      previousEndDate: israelLocalTimeUtc(2026, 9, 1),
      granularity: "month" as const,
    };
    const result = report([payment()], [], range);
    expect(result.timeline.map(point => point.key)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    expect(result.previousTimeline.map(point => point.key)).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
    ]);
    expect(result.timeline.map(point => point.purchases)).toEqual([0, 1, 0]);
  });
  it("warns about a partial current month, a shorter prior month and incomplete prior Grow coverage", () => {
    const range = {
      ...input,
      startDate: israelLocalTimeUtc(2026, 3, 1),
      endDate: israelLocalTimeUtc(2026, 3, 31, 12),
      previousStartDate: israelLocalTimeUtc(2026, 2, 1),
      previousEndDate: israelLocalTimeUtc(2026, 3, 1),
      granularity: "month" as const,
    };
    const result = report([], [], range);
    expect(result.quality.previousSalesComplete).toBe(false);
    expect(result.quality.salesCoverageStart).toBe(
      VERIFIED_GROW_FULL_COVERAGE_START
    );
    expect(result.quality.notes.join(" ")).toContain("חלקי");
    expect(result.quality.notes.join(" ")).toContain("פחות ימי לוח");
    expect(result.quality.notes.join(" ")).toContain("הקודמת אינו מלא");
  });
  it("uses the verified coverage boundary inclusively and warns for future empty days", () => {
    const range = {
      ...input,
      previousStartDate: VERIFIED_GROW_FULL_COVERAGE_START,
      previousEndDate: VERIFIED_GROW_FULL_COVERAGE_START + day,
    };
    const result = buildBusinessDashboardReport(
      range,
      { payments: [], leads: [] },
      input.startDate + hour
    );
    expect(result.quality.previousSalesComplete).toBe(true);
    expect(result.quality.notes.join(" ")).toContain("זמן שטרם הסתיים");
  });
});

describe("bounded read-only database adapter and isolated behavior failures", () => {
  it("uses four SELECTs, LIMIT MAX+1 except COUNT, independent ranges and complementary behavior markers", async () => {
    await getBusinessOverview(input);
    expect(mocks.getDb).toHaveBeenCalledOnce();
    expect(mocks.execute).toHaveBeenCalledTimes(4);
    const statements = mocks.execute.mock.calls.map(([query]) =>
      queryParts(query)
    );
    for (const statement of statements) {
      expect(statement.sql.trim()).toMatch(/^SELECT/);
      if (statement.sql.includes("COUNT(*) AS legacyEvents")) {
        expect(statement.sql).not.toMatch(/\bLIMIT\b/i);
        expect(statement.sql).not.toMatch(/\bORDER BY\b/i);
      } else {
        expect(statement.sql).toContain("LIMIT ?");
        expect(statement.params.at(-1)).toBe(MAX_BUSINESS_RECORDS + 1);
      }
      expect(statement.sql).not.toMatch(/\b(?:UPDATE|INSERT|DELETE|ALTER)\b/i);
    }
    const ledger = statements.find(statement =>
      statement.sql.includes("FROM completed_payments")
    )!;
    expect(ledger.params).toEqual([
      input.startDate - hour,
      input.endDate + hour,
      input.previousStartDate - hour,
      input.previousEndDate + hour,
      MAX_BUSINESS_RECORDS + 1,
    ]);
    expect(ledger.sql).not.toContain("utm_campaign");
    const events = statements.find(statement =>
      statement.sql.includes("SELECT eventType, page, metadata, createdAt")
    )!;
    expect(events.params).toEqual([
      input.startDate,
      input.endDate,
      '%"behaviorVersion"%',
      MAX_BUSINESS_RECORDS + 1,
    ]);
    expect(events.sql).toMatch(
      /WHERE createdAt >= \? AND createdAt < \?\s+AND metadata LIKE \?/
    );
    expect(events.sql).not.toContain("behaviorVersion");
    expect(events.sql).not.toContain("previous");
    expect(events.sql).not.toContain("email");
    const legacy = statements.find(statement =>
      statement.sql.includes("COUNT(*) AS legacyEvents")
    )!;
    expect(legacy.params).toEqual([
      input.startDate,
      input.endDate,
      '%"behaviorVersion"%',
    ]);
    expect(legacy.sql.trim()).toMatch(
      /^SELECT COUNT\(\*\) AS legacyEvents\s+FROM analytics_events\s+WHERE createdAt >= \? AND createdAt < \?\s+AND \(metadata IS NULL OR metadata NOT LIKE \?\)$/
    );
    expect(legacy.sql).not.toContain("behaviorVersion");
    expect(legacy.sql).not.toContain("DISTINCT");
    expect(mocks.behavior).toHaveBeenCalledWith([], {
      startDate: input.startDate,
      endDate: input.endDate,
    });
  });
  it("enforces earliest ALL-history CRM registration in SQL, including tied timestamp/id and blank-email fallback", async () => {
    await getBusinessOverview(input);
    const statement = mocks.execute.mock.calls
      .map(([query]) => queryParts(query))
      .find(query => query.sql.includes("FROM crm_leads c"))!;
    expect(statement.params).toEqual([
      input.startDate,
      input.endDate,
      input.previousStartDate,
      input.previousEndDate,
      MAX_BUSINESS_RECORDS + 1,
    ]);
    expect(statement.sql).not.toContain("NOT EXISTS");
    expect(statement.sql).toContain("MIN(createdAt) AS firstCreatedAt");
    expect(statement.sql).toContain("MIN(candidate.id) AS id");
    expect(statement.sql).toContain(
      "candidate.createdAt = earliest.firstCreatedAt"
    );
    expect(statement.sql).toContain("LOWER(TRIM(email))");
    expect(statement.sql).toContain(
      "NULLIF(TRIM(email), '') IS NULL THEN CONCAT('id:', id)"
    );
    expect(statement.sql).toContain("GROUP BY identityKey");
    const historical = statement.sql.slice(
      statement.sql.indexOf("MIN(createdAt) AS firstCreatedAt"),
      statement.sql.indexOf("GROUP BY identityKey")
    );
    expect(historical).not.toContain("WHERE");
  });
  it("maps MySQL integer strings correctly and passes only behavior fields to the helper", async () => {
    const event = {
      eventType: "page_view",
      page: "/",
      metadata: '{"behaviorVersion":2}',
      createdAt: String(currentStart + 1),
    };
    mocks.execute.mockImplementation(async query => {
      const { sql } = queryParts(query);
      if (sql.includes("COUNT(*) AS legacyEvents"))
        return [[{ legacyEvents: "0" }], []];
      if (sql.includes("FROM completed_payments"))
        return [
          [
            {
              ...payment(),
              id: "1",
              amountAgorot: "12345",
              paidAt: String(currentStart + hour),
            },
          ],
          [],
        ];
      if (sql.includes("FROM crm_leads c"))
        return [[{ ...lead(), id: "1", createdAt: String(currentStart) }], []];
      return [[event], []];
    });
    const result = await getBusinessOverview(input);
    expect(result.current).toMatchObject({
      leads: 1,
      purchases: 1,
      revenueAgorot: 12345,
      leadBuyers: 1,
    });
    expect(mocks.behavior).toHaveBeenCalledWith(
      [{ ...event, createdAt: currentStart + 1 }],
      { startDate: input.startDate, endDate: input.endDate }
    );
  });
  it.each(["available", "empty"] as const)(
    "keeps %s v2 behavior with 40001 marker-absent events without raw legacy rows",
    async status => {
      const { summarizeBusinessBehavior } =
        await vi.importActual<typeof import("./businessBehavior")>(
          "./businessBehavior"
        );
      mocks.behavior.mockImplementation(summarizeBusinessBehavior);
      const december = {
        ...input,
        startDate: israelLocalTimeUtc(2026, 12, 1),
        endDate: israelLocalTimeUtc(2026, 12, 13),
        previousStartDate: israelLocalTimeUtc(2026, 11, 1),
        previousEndDate: israelLocalTimeUtc(2026, 11, 13),
      };
      const candidates =
        status === "available"
          ? [
              {
                eventType: "page_view",
                page: "/database",
                metadata: JSON.stringify({
                  behaviorVersion: 2,
                  behaviorSessionId: "b2s_" + "1".repeat(32),
                  behaviorPageId: "b2p_" + "1".repeat(32),
                }),
                createdAt: december.startDate + 1,
              },
            ]
          : [];
      mocks.execute.mockImplementation(async query => {
        const { sql, params } = queryParts(query);
        if (sql.includes("COUNT(*) AS legacyEvents")) {
          expect(params).toEqual([
            december.startDate,
            december.endDate,
            '%"behaviorVersion"%',
          ]);
          expect(sql).toContain("metadata IS NULL OR metadata NOT LIKE ?");
          return [[{ legacyEvents: "40001" }], []];
        }
        if (sql.includes("FROM analytics_events")) {
          expect(sql).toContain("AND metadata LIKE ?");
          expect(params).toEqual([
            december.startDate,
            december.endDate,
            '%"behaviorVersion"%',
            MAX_BUSINESS_RECORDS + 1,
          ]);
          return [candidates, []];
        }
        return sql.includes("FROM completed_payments")
          ? [[payment({ paidAt: december.startDate + hour })], []]
          : emptyQueryResult(query);
      });
      const result = await getBusinessOverview(december);
      expect(result.behavior).toMatchObject({
        status,
        legacyEvents: 40_001,
        measuredSessions: candidates.length,
        measuredPageViews: candidates.length,
        firstMeasuredAt: status === "available" ? december.startDate + 1 : null,
      });
      expect(result.behavior.note).toContain(
        "אינם מבקרים, סשנים או כניסות מדודות"
      );
      expect(result.current).toMatchObject({
        purchases: 1,
        revenueAgorot: 29_900,
      });
      expect(result.quality.truncated).toBe(false);
      expect(mocks.execute).toHaveBeenCalledTimes(4);
      expect(mocks.behavior).toHaveBeenCalledWith(candidates, {
        startDate: december.startDate,
        endDate: december.endDate,
      });
    }
  );
  it("never treats marker-present unknown/malformed versions as legacy or measured v2", async () => {
    const { summarizeBusinessBehavior } =
      await vi.importActual<typeof import("./businessBehavior")>(
        "./businessBehavior"
      );
    mocks.behavior.mockImplementation(summarizeBusinessBehavior);
    const candidates = [
      ...[3, "2", null].map(behaviorVersion => ({
        eventType: "page_view",
        page: "/database",
        metadata: JSON.stringify({
          behaviorVersion,
          behaviorSessionId: "b2s_" + "1".repeat(32),
          behaviorPageId: "b2p_" + "1".repeat(32),
        }),
        createdAt: currentStart + 1,
      })),
      {
        eventType: "page_view",
        page: "/database",
        metadata: '{"behaviorVersion":',
        createdAt: currentStart + 2,
      },
    ];
    mocks.execute.mockImplementation(async query => {
      const { sql } = queryParts(query);
      if (sql.includes("COUNT(*) AS legacyEvents"))
        return [[{ legacyEvents: "40001" }], []];
      return sql.includes("FROM analytics_events")
        ? [candidates, []]
        : emptyQueryResult(query);
    });
    const result = await getBusinessOverview(input);
    expect(mocks.behavior).toHaveBeenCalledWith(candidates, {
      startDate: input.startDate,
      endDate: input.endDate,
    });
    expect(result.behavior).toMatchObject({
      status: "empty",
      measuredSessions: 0,
      measuredPageViews: 0,
      firstMeasuredAt: null,
      legacyEvents: 40_001,
    });
    expect(result.quality.truncated).toBe(false);
  });
  it("uses only the COUNT result for legacyEvents, never adding raw legacy rows from mocks", async () => {
    const { summarizeBusinessBehavior } =
      await vi.importActual<typeof import("./businessBehavior")>(
        "./businessBehavior"
      );
    mocks.behavior.mockImplementation(summarizeBusinessBehavior);
    const legacyRows = [
      {
        eventType: "page_view",
        page: "/database",
        metadata: null,
        createdAt: currentStart + 1,
      },
      {
        eventType: "page_view",
        page: "/database",
        metadata: '{"timeOnPage":"90"}',
        createdAt: currentStart + 2,
      },
    ];
    mocks.execute.mockImplementation(async query => {
      const { sql } = queryParts(query);
      if (sql.includes("COUNT(*) AS legacyEvents"))
        return [[{ legacyEvents: "40001" }], []];
      return sql.includes("FROM analytics_events")
        ? [legacyRows, []]
        : emptyQueryResult(query);
    });
    const result = await getBusinessOverview(input);
    expect(mocks.behavior.mock.results[0].value.legacyEvents).toBe(2);
    expect(result.behavior).toMatchObject({
      status: "empty",
      legacyEvents: 40_001,
      measuredSessions: 0,
      measuredPageViews: 0,
    });
    expect(result.quality.truncated).toBe(false);
  });
  it.each([
    { label: "missing driver result", result: undefined },
    { label: "malformed driver rows", result: [{}, []] },
    { label: "missing count row", result: [[], []] },
    {
      label: "multiple count rows",
      result: [[{ legacyEvents: 0 }, { legacyEvents: 1 }], []],
    },
    { label: "null count row", result: [[null], []] },
    { label: "array count row", result: [[[]], []] },
    { label: "missing count field", result: [[{}], []] },
    { label: "wrong count alias", result: [[{ count: 0 }], []] },
    { label: "null count", result: [[{ legacyEvents: null }], []] },
    { label: "negative count", result: [[{ legacyEvents: -1 }], []] },
    { label: "negative string count", result: [[{ legacyEvents: "-1" }], []] },
    { label: "NaN count", result: [[{ legacyEvents: NaN }], []] },
    { label: "NaN string count", result: [[{ legacyEvents: "NaN" }], []] },
    { label: "infinite count", result: [[{ legacyEvents: Infinity }], []] },
    {
      label: "malformed string count",
      result: [[{ legacyEvents: "not-a-count" }], []],
    },
    { label: "empty string count", result: [[{ legacyEvents: " " }], []] },
    { label: "fractional count", result: [[{ legacyEvents: 1.5 }], []] },
    { label: "boolean count", result: [[{ legacyEvents: false }], []] },
    {
      label: "unsafe count",
      result: [[{ legacyEvents: Number.MAX_SAFE_INTEGER + 1 }], []],
    },
    {
      label: "unsafe string count",
      result: [[{ legacyEvents: "9007199254740992" }], []],
    },
  ])(
    "isolates $label as unavailable behavior while business totals remain exact",
    async ({ result: countResult }) => {
      mocks.execute.mockImplementation(async query => {
        const { sql } = queryParts(query);
        if (sql.includes("COUNT(*) AS legacyEvents")) return countResult;
        if (sql.includes("FROM completed_payments")) return [[payment()], []];
        if (sql.includes("FROM crm_leads c")) return [[lead()], []];
        return emptyQueryResult(query);
      });
      const result = await getBusinessOverview(input);
      expect(result.current).toMatchObject({
        leads: 1,
        purchases: 1,
        revenueAgorot: 29_900,
        leadBuyers: 1,
        leadConversionPct: 100,
      });
      expect(result.behavior).toEqual(unavailableBusinessBehavior());
      expect(result.quality.truncated).toBe(false);
      expect(mocks.behavior).not.toHaveBeenCalled();
      expect(mocks.execute).toHaveBeenCalledTimes(4);
    }
  );
  it.each(["events query", "legacy count query", "summarizer"])(
    "keeps the business report when behavior %s fails",
    async failure => {
      mocks.execute.mockImplementation(async query => {
        const { sql } = queryParts(query);
        if (
          (sql.includes("SELECT eventType") && failure === "events query") ||
          (sql.includes("COUNT(*) AS legacyEvents") &&
            failure === "legacy count query")
        )
          throw new Error("private DB details");
        return sql.includes("FROM completed_payments")
          ? [[payment()], []]
          : emptyQueryResult(query);
      });
      if (failure === "summarizer")
        mocks.behavior.mockImplementationOnce(() => {
          throw new Error("bad metadata");
        });
      const result = await getBusinessOverview(input);
      expect(result.current.purchases).toBe(1);
      expect(result.behavior.status).toBe("unavailable");
      expect(result.quality.truncated).toBe(false);
      if (failure === "summarizer")
        expect(mocks.behavior).toHaveBeenCalledOnce();
      expect(JSON.stringify(result)).not.toContain("private DB details");
    }
  );
  it.each(["FROM completed_payments", "FROM crm_leads c"])(
    "throws unavailable, never a partial report, on capped %s",
    async table => {
      mocks.execute.mockImplementation(async query =>
        queryParts(query).sql.includes(table)
          ? [
              Array(MAX_BUSINESS_RECORDS + 1).fill(
                table === "FROM completed_payments" ? payment() : lead()
              ),
              [],
            ]
          : emptyQueryResult(query)
      );
      await expect(getBusinessOverview(input)).rejects.toMatchObject({
        name: "BusinessDashboardUnavailableError",
        truncated: true,
      });
    }
  );
  it("marks behavior-only truncation without presenting partial behavior measurements", async () => {
    mocks.execute.mockImplementation(async query =>
      queryParts(query).sql.includes("SELECT eventType")
        ? [
            Array(MAX_BUSINESS_RECORDS + 1).fill({
              eventType: "page_view",
              metadata: '{"behaviorVersion":2}',
              createdAt: currentStart,
            }),
            [],
          ]
        : queryParts(query).sql.includes("FROM completed_payments")
          ? [[payment()], []]
          : emptyQueryResult(query)
    );
    const result = await getBusinessOverview(input);
    expect(result.current.purchases).toBe(1);
    expect(result.quality.truncated).toBe(true);
    expect(result.behavior.status).toBe("unavailable");
    expect(result.behavior.measuredSessions).toBe(0);
    expect(mocks.behavior).not.toHaveBeenCalled();
    expect(result.quality.notes.join(" ")).toContain("לא מוצגים מדדים חלקיים");
  });
  it("accepts exactly the maximum complete ledger record count", () => {
    const result = report(
      Array.from({ length: MAX_BUSINESS_RECORDS }, (_, index) =>
        payment({
          id: index + 1,
          transactionId: String(index + 100000),
          email: `person${index}@example.test`,
          product: "match_boost",
          amountAgorot: 1_990,
        })
      )
    );
    expect(result.current.purchases).toBe(MAX_BUSINESS_RECORDS);
    expect(result.current.revenueAgorot).toBe(MAX_BUSINESS_RECORDS * 1_990);
    expect(result.quality.truncated).toBe(false);
  });
  it("rejects absent DB, malformed driver results and malformed numeric amounts", async () => {
    mocks.getDb.mockResolvedValueOnce(null);
    await expect(getBusinessOverview(input)).rejects.toBeInstanceOf(
      BusinessDashboardUnavailableError
    );
    mocks.execute.mockImplementation(async query =>
      queryParts(query).sql.includes("FROM completed_payments")
        ? [{}]
        : emptyQueryResult(query)
    );
    await expect(getBusinessOverview(input)).rejects.toBeInstanceOf(
      BusinessDashboardUnavailableError
    );
    mocks.execute.mockImplementation(async query =>
      queryParts(query).sql.includes("FROM completed_payments")
        ? [[payment({ amountAgorot: NaN })], []]
        : emptyQueryResult(query)
    );
    await expect(getBusinessOverview(input)).rejects.toBeInstanceOf(
      BusinessDashboardUnavailableError
    );
  });
});

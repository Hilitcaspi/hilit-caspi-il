import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  BUSINESS_PRODUCTS,
  type BusinessBehaviorSummary,
  type BusinessDashboardInput,
  type BusinessDashboardReport,
  type BusinessProduct,
  type BusinessProductTotals,
  type BusinessRange,
  type BusinessTimelinePoint,
  type BusinessTotals,
} from "../shared/businessDashboard";
import { getDb } from "./db";
import { classifyMarketingChannel } from "../shared/marketingChannelClassification";
import {
  israelLocalTimeUtc,
  israelZonedParts,
  VERIFIED_GROW_FULL_COVERAGE_START,
} from "./dashboardPeriods";
import {
  findConservativeDuplicateReviewIds,
  type PaymentRow,
} from "./salesIntelligence";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const BEHAVIOR_VERSION_MARKER = '%"behaviorVersion"%';
export const MAX_BUSINESS_RECORDS = 30_000;
export const MAX_BUSINESS_RANGE_MS = 366 * DAY_MS;
// Date's valid range, leaving space for the duplicate-review halo.
const timestampSchema = z
  .number()
  .finite()
  .int()
  .min(0)
  .max(8_640_000_000_000_000 - HOUR_MS);
export const businessDashboardInputSchema = z
  .object({
    startDate: timestampSchema,
    endDate: timestampSchema,
    previousStartDate: timestampSchema,
    previousEndDate: timestampSchema,
    granularity: z.enum(["day", "month"]),
  })
  .superRefine((input, ctx) => {
    for (const [start, end, path] of [
      [input.startDate, input.endDate, "endDate"],
      [input.previousStartDate, input.previousEndDate, "previousEndDate"],
    ] as const) {
      if (end <= start)
        ctx.addIssue({
          code: "custom",
          path: [path],
          message: "טווח תאריכים לא תקין",
        });
      else if (end - start > MAX_BUSINESS_RANGE_MS)
        ctx.addIssue({
          code: "custom",
          path: [path],
          message: "כל תקופה מוגבלת ל־366 ימים",
        });
    }
    if (
      input.previousEndDate > input.startDate &&
      input.endDate > input.previousStartDate
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["previousEndDate"],
        message: "תקופות ההשוואה אינן יכולות לחפוף",
      });
    }
  });

/** A capped ledger/cohort cannot honestly produce exact totals under this contract. */
export class BusinessDashboardUnavailableError extends Error {
  readonly truncated: boolean;
  constructor(truncated = false) {
    super(
      truncated
        ? "טווח הדוח עבר את מגבלת הרשומות; יש לבחור טווח קצר יותר. לא מוצגים סכומים חלקיים."
        : "נתוני העסק אינם זמינים כרגע"
    );
    this.name = "BusinessDashboardUnavailableError";
    this.truncated = truncated;
  }
}

export type BusinessLeadRow = {
  id: number;
  email: string;
  createdAt: number;
  source: string | null;
  utmSource: string | null;
  utmMedium: string | null;
};
export type BusinessEventRow = {
  eventType: string;
  page: string | null;
  metadata: string | null;
  createdAt: number;
};

type ProductMap = Record<BusinessProduct, BusinessProductTotals>;
const productKeys = new Set<string>(
  BUSINESS_PRODUCTS.map(product => product.key)
);
const PRODUCT_ALIASES: Readonly<Record<string, BusinessProduct>> = {
  database_plus: "plus",
  "database-plus": "plus",
  boost: "match_boost",
  "match-boost": "match_boost",
};

export function businessProductKey(value: string): BusinessProduct {
  const key = value.trim().toLowerCase();
  if (key === "bundle" || key === "bundles" || key.startsWith("bundle_"))
    return "bundles";
  if (key === "personalmatchmaking") return "personal_matchmaking";
  if (Object.prototype.hasOwnProperty.call(PRODUCT_ALIASES, key))
    return PRODUCT_ALIASES[key]!;
  return productKeys.has(key) ? (key as BusinessProduct) : "other";
}

// These are display constants, never raw UTM/campaign values or guessed IDs.
export const BUSINESS_LEAD_SOURCES = [
  { key: "meta_paid", label: "Meta — ממומן מתועד" },
  { key: "instagram", label: "Instagram — אורגני / לא ידוע" },
  { key: "facebook", label: "Facebook — אורגני / לא ידוע" },
  { key: "google_paid", label: "Google — ממומן מתועד" },
  { key: "google_organic", label: "Google / חיפוש אורגני" },
  { key: "google_unclassified", label: "Google — לא מסווג" },
  { key: "youtube_paid", label: "YouTube — ממומן מתועד" },
  { key: "youtube_organic", label: "YouTube — אורגני" },
  { key: "youtube_unclassified", label: "YouTube — לא מסווג" },
  { key: "email", label: "אימייל" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "sms", label: "SMS" },
  { key: "referral", label: "הפניה" },
  { key: "podcast", label: "פודקאסט" },
  { key: "press", label: "כתבה" },
  { key: "dna_unknown", label: "שאלון DNA — מקור לא ידוע" },
  { key: "guide_unknown", label: "מדריך חינמי — מקור לא ידוע" },
  { key: "direct_unknown", label: "ישיר / לא ידוע" },
  { key: "other", label: "מקור נוסף / לא מזוהה" },
] as const;
type LeadSourceKey = (typeof BUSINESS_LEAD_SOURCES)[number]["key"];

const normalizedEmail = (email: string) => email.trim().toLowerCase();
export function businessLeadSourceKey(
  row: Pick<BusinessLeadRow, "source" | "utmSource" | "utmMedium">
): LeadSourceKey {
  const source = (
    row.utmSource?.trim() ||
    row.source?.trim() ||
    ""
  ).toLowerCase();
  const medium = (row.utmMedium || "").trim().toLowerCase();
  const marketingChannel = classifyMarketingChannel({ source, medium });
  if (
    marketingChannel.startsWith("google_") ||
    marketingChannel.startsWith("youtube_")
  ) {
    return marketingChannel as LeadSourceKey;
  }
  const paid =
    /^(?:paid|cpc|ppc|paid_social|social_paid|paid-social|paid_search|paid-search)$/.test(
      medium
    );
  if (["email", "brevo", "newsletter"].includes(source) || medium === "email")
    return "email";
  if (
    [
      "meta",
      "meta_ads",
      "meta_lead_guide",
      "meta_lead_dna",
      "meta_lead_call",
    ].includes(source)
  )
    return "meta_paid";
  if (
    ["ig", "instagram", "instagram.com", "www.instagram.com"].includes(source)
  )
    return paid ? "meta_paid" : "instagram";
  if (
    [
      "fb",
      "facebook",
      "facebook.com",
      "www.facebook.com",
      "m.facebook.com",
    ].includes(source)
  )
    return paid ? "meta_paid" : "facebook";
  if (source === "whatsapp") return "whatsapp";
  if (["sms", "vibrate"].includes(source) || medium === "sms") return "sms";
  if (["referral", "shahar"].includes(source)) return "referral";
  if (source === "podcast") return "podcast";
  if (source === "press_article") return "press";
  if (source === "dna_quiz") return "dna_unknown";
  if (source === "guide_form") return "guide_unknown";
  if (["", "direct", "unknown", "(direct)", "none", "(none)"].includes(source))
    return "direct_unknown";
  return "other";
}

function emptyProducts(): ProductMap {
  return Object.fromEntries(
    BUSINESS_PRODUCTS.map(({ key }) => [
      key,
      { purchases: 0, revenueAgorot: 0 },
    ])
  ) as ProductMap;
}
function emptyTotals(): BusinessTotals {
  return {
    leads: 0,
    purchases: 0,
    revenueAgorot: 0,
    leadBuyers: 0,
    leadConversionPct: null,
  };
}
function inRange(timestamp: number, range: BusinessRange) {
  return timestamp >= range.startDate && timestamp < range.endDate;
}

const dateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jerusalem",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
function dateKey(timestamp: number) {
  const parts = Object.fromEntries(
    dateFormatter
      .formatToParts(new Date(timestamp))
      .map(part => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function timelineKey(
  timestamp: number,
  granularity: BusinessDashboardInput["granularity"]
) {
  const key = dateKey(timestamp);
  return granularity === "month" ? key.slice(0, key.lastIndexOf("-")) : key;
}

/** Iterate calendar labels, not 24-hour instants: Israel has 23/25-hour DST days. */
export function businessTimelineKeys(
  range: BusinessRange,
  granularity: BusinessDashboardInput["granularity"]
): string[] {
  const first = israelZonedParts(range.startDate);
  const lastKey = timelineKey(range.endDate - 1, granularity);
  const cursor = new Date(
    Date.UTC(
      first.year,
      first.month - 1,
      granularity === "month" ? 1 : first.day
    )
  );
  const keys: string[] = [];
  for (let index = 0; index < 370; index += 1) {
    const year = cursor.getUTCFullYear();
    const month = String(cursor.getUTCMonth() + 1).padStart(2, "0");
    const day = String(cursor.getUTCDate()).padStart(2, "0");
    const key =
      granularity === "month" ? `${year}-${month}` : `${year}-${month}-${day}`;
    keys.push(key);
    if (key === lastKey) return keys;
    if (granularity === "month") cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  throw new BusinessDashboardUnavailableError();
}
function emptyTimeline(
  range: BusinessRange,
  granularity: BusinessDashboardInput["granularity"]
): BusinessTimelinePoint[] {
  return businessTimelineKeys(range, granularity).map(key => ({
    key,
    leads: 0,
    purchases: 0,
    revenueAgorot: 0,
    products: emptyProducts(),
  }));
}

export function unavailableBusinessBehavior(): BusinessBehaviorSummary {
  return {
    status: "unavailable",
    measuredSessions: 0,
    measuredPageViews: 0,
    legacyEvents: 0,
    firstMeasuredAt: null,
    avgActiveSeconds: null,
    deepScrollPct: null,
    repeatedClickSessions: 0,
    funnel: [],
    pages: [],
    issues: [],
    note: "נתוני התנהגות אינם זמינים כרגע; נתוני הלידים והחיובים מוצגים בנפרד.",
  };
}

function periodSummary(
  range: BusinessRange,
  granularity: BusinessDashboardInput["granularity"],
  leads: BusinessLeadRow[],
  payments: PaymentRow[]
) {
  const totals = emptyTotals();
  const products = emptyProducts();
  const sources = new Map<LeadSourceKey, number>();
  const timeline = emptyTimeline(range, granularity);
  const points = new Map(timeline.map(point => [point.key, point]));
  const cohort = leads.filter(lead => inRange(lead.createdAt, range));
  const sales = payments.filter(payment => inRange(payment.paidAt, range));
  const lastIncludedPayment = new Map<string, number>();
  for (const sale of sales) {
    totals.purchases += 1;
    totals.revenueAgorot += sale.amountAgorot;
    const product = businessProductKey(sale.product);
    products[product].purchases += 1;
    products[product].revenueAgorot += sale.amountAgorot;
    const point = points.get(timelineKey(sale.paidAt, granularity))!;
    point.purchases += 1;
    point.revenueAgorot += sale.amountAgorot;
    point.products[product].purchases += 1;
    point.products[product].revenueAgorot += sale.amountAgorot;
    const email = normalizedEmail(sale.email);
    if (email)
      lastIncludedPayment.set(
        email,
        Math.max(lastIncludedPayment.get(email) ?? 0, sale.paidAt)
      );
  }
  for (const lead of cohort) {
    totals.leads += 1;
    const source = businessLeadSourceKey(lead);
    sources.set(source, (sources.get(source) ?? 0) + 1);
    points.get(timelineKey(lead.createdAt, granularity))!.leads += 1;
    // A buyer is one cohort person, not one payment. Same-time/prior sales are not conversions.
    const paidAt = lastIncludedPayment.get(normalizedEmail(lead.email));
    if (paidAt !== undefined && paidAt > lead.createdAt) totals.leadBuyers += 1;
  }
  totals.leadConversionPct =
    totals.leads > 0 ? (totals.leadBuyers / totals.leads) * 100 : null;
  return { totals, products, sources, timeline };
}

/** Leads must include their earliest all-history registration; the DB query below enforces it. */
export function buildBusinessDashboardReport(
  input: BusinessDashboardInput,
  data: {
    payments: PaymentRow[];
    leads: BusinessLeadRow[];
    behavior?: BusinessBehaviorSummary;
    behaviorTruncated?: boolean;
  },
  now = Date.now()
): BusinessDashboardReport {
  input = businessDashboardInputSchema.parse(input);
  if (
    data.payments.length > MAX_BUSINESS_RECORDS ||
    data.leads.length > MAX_BUSINESS_RECORDS
  )
    throw new BusinessDashboardUnavailableError(true);
  const currentRange = { startDate: input.startDate, endDate: input.endDate };
  const previousRange = {
    startDate: input.previousStartDate,
    endDate: input.previousEndDate,
  };
  // Defensive dedup also makes the pure aggregation deterministic under shuffled fixtures.
  const firstLeads = new Map<string, BusinessLeadRow>();
  for (const lead of data.leads) {
    const email = normalizedEmail(lead.email);
    const key = email ? `email:${email}` : `id:${lead.id}`;
    const previous = firstLeads.get(key);
    if (
      !previous ||
      lead.createdAt < previous.createdAt ||
      (lead.createdAt === previous.createdAt && lead.id < previous.id)
    )
      firstLeads.set(key, lead);
  }
  // Keep raw ledger product identifiers here to match the canonical sales-intelligence helper.
  const reviewIds = findConservativeDuplicateReviewIds(data.payments);
  const selected = data.payments.filter(
    row =>
      inRange(row.paidAt, currentRange) || inRange(row.paidAt, previousRange)
  );
  const excludedTests = selected.filter(
    row =>
      /^test/i.test((row.couponCode || "").trim()) || row.amountAgorot <= 150
  ).length;
  const excludedEstimated = selected.filter(
    row => row.amountSource !== "grow"
  ).length;
  const commercial = selected.filter(
    row =>
      row.amountSource === "grow" &&
      row.amountAgorot > 150 &&
      !/^test/i.test((row.couponCode || "").trim())
  );
  if (commercial.some(row => !Number.isSafeInteger(row.amountAgorot)))
    throw new BusinessDashboardUnavailableError();
  const included = commercial.filter(row => !reviewIds.has(row.id));
  const leads = Array.from(firstLeads.values());
  const current = periodSummary(
    currentRange,
    input.granularity,
    leads,
    included
  );
  const previous = periodSummary(
    previousRange,
    input.granularity,
    leads,
    included
  );
  if (
    !Number.isSafeInteger(current.totals.revenueAgorot) ||
    !Number.isSafeInteger(previous.totals.revenueAgorot)
  )
    throw new BusinessDashboardUnavailableError();
  const notes = [
    "הסכומים באגורות מבוססים רק על חיובי Grow בפועל שנרשמו באתר; אין אומדני מחיר או התאמה עצמאית מלאה מול ספק הסליקה.",
    "לידים נספרים פעם אחת לפי אימייל מנורמל ותאריך ההרשמה הראשון ב־CRM; אימייל חסר נספר לפי רשומת ליד.",
    "המרה היא ליד חדש עם חיוב נכלל אחרי ההרשמה ולפני סוף אותה תקופה. תקופות תצפית קצרות עשויות להפחית המרה.",
    "מקורות הם תיוגי CRM שמורים, שעשויים להשתנות; שאלון ללא UTM אינו מיוחס אוטומטית לפרסום ממומן.",
    "חבילה נספרת כחיוב יחיד, ללא פיצול למרכיביה. מוני ההחרגות והבדיקה מתייחסים לשתי התקופות יחד ועשויים לחפוף.",
  ];
  const previousSalesComplete =
    previousRange.startDate >= VERIFIED_GROW_FULL_COVERAGE_START;
  if (!previousSalesComplete)
    notes.push(
      "כיסוי חיובי Grow בתקופה הקודמת אינו מלא; ההשוואה מציגה רישומים קיימים בלבד ולא שינוי עסקי מלא."
    );
  if (currentRange.startDate < VERIFIED_GROW_FULL_COVERAGE_START)
    notes.push(
      "תחילת התקופה הנוכחית קודמת לכיסוי Grow המלא; הכנסותיה הן הרישומים הקיימים בלבד."
    );
  const finalMonth = israelZonedParts(currentRange.endDate - 1);
  const nextMonth = new Date(Date.UTC(finalMonth.year, finalMonth.month, 1));
  const monthEnd = israelLocalTimeUtc(
    nextMonth.getUTCFullYear(),
    nextMonth.getUTCMonth() + 1,
    1
  );
  if (
    currentRange.endDate < monthEnd ||
    (now >= currentRange.startDate &&
      now < Math.min(currentRange.endDate, monthEnd))
  ) {
    notes.push(
      "החודש האחרון בתקופה הנוכחית חלקי; אין להשוות אותו לחודש מלא ללא התאמת מספר הימים."
    );
  }
  if (
    businessTimelineKeys(previousRange, "day").length <
    businessTimelineKeys(currentRange, "day").length
  ) {
    notes.push(
      "בתקופה הקודמת יש פחות ימי לוח, למשל בחודש קצר יותר; סכומים כוללים אינם השוואה לפי מספר ימים זהה."
    );
  }
  if (now < currentRange.endDate)
    notes.push(
      "התקופה הנוכחית כוללת זמן שטרם הסתיים; אפסים בימים עתידיים אינם היעדר פעילות שנצפתה."
    );
  if (data.behaviorTruncated)
    notes.push(
      "אירועי ההתנהגות עברו את מגבלת הרשומות; ניתוח ההתנהגות אינו זמין ולא מוצגים מדדים חלקיים."
    );
  return {
    generatedAt: now,
    currentRange,
    previousRange,
    granularity: input.granularity,
    current: current.totals,
    previous: previous.totals,
    products: BUSINESS_PRODUCTS.map(product => ({
      ...product,
      current: current.products[product.key],
      previous: previous.products[product.key],
    })),
    leadSources: BUSINESS_LEAD_SOURCES.map(source => ({
      ...source,
      current: current.sources.get(source.key) ?? 0,
      previous: previous.sources.get(source.key) ?? 0,
    })),
    timeline: current.timeline,
    previousTimeline: previous.timeline,
    behavior: data.behavior ?? unavailableBusinessBehavior(),
    quality: {
      excludedTests,
      excludedEstimated,
      reviewPayments: commercial.filter(row => reviewIds.has(row.id)).length,
      salesCoverageStart: VERIFIED_GROW_FULL_COVERAGE_START,
      previousSalesComplete,
      truncated: data.behaviorTruncated ?? false,
      notes,
    },
  };
}

function rowsFromResult(result: unknown): Array<Record<string, unknown>> {
  const rows = (result as unknown[])?.[0];
  if (!Array.isArray(rows)) throw new BusinessDashboardUnavailableError();
  return rows;
}
function requiredInteger(value: unknown): number {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value)
        : NaN;
  if (!Number.isSafeInteger(number))
    throw new BusinessDashboardUnavailableError();
  return number;
}
function text(value: unknown): string {
  return value == null ? "" : String(value);
}
function nullableText(value: unknown): string | null {
  return value == null ? null : String(value);
}

export async function getBusinessOverview(
  input: BusinessDashboardInput
): Promise<BusinessDashboardReport> {
  input = businessDashboardInputSchema.parse(input);
  const db = await getDb(); // Uses the existing LEGACY_DATABASE_URL-first connection only.
  if (!db) throw new BusinessDashboardUnavailableError();
  const limit = MAX_BUSINESS_RECORDS + 1;
  const behaviorPromise = (async () => {
    try {
      const [eventResult, legacyResult] = await Promise.all([
        db.execute(sql`
        SELECT eventType, page, metadata, createdAt
        FROM analytics_events
        WHERE createdAt >= ${input.startDate} AND createdAt < ${input.endDate}
          AND metadata LIKE ${BEHAVIOR_VERSION_MARKER}
        ORDER BY createdAt ASC
        LIMIT ${limit}
      `),
        db.execute(sql`
        SELECT COUNT(*) AS legacyEvents
        FROM analytics_events
        WHERE createdAt >= ${input.startDate} AND createdAt < ${input.endDate}
          AND (metadata IS NULL OR metadata NOT LIKE ${BEHAVIOR_VERSION_MARKER})
      `),
      ]);
      const rows = rowsFromResult(eventResult);
      if (rows.length > MAX_BUSINESS_RECORDS)
        return { summary: unavailableBusinessBehavior(), truncated: true };
      const legacyRows = rowsFromResult(legacyResult);
      if (
        legacyRows.length !== 1 ||
        !legacyRows[0] ||
        typeof legacyRows[0] !== "object" ||
        Array.isArray(legacyRows[0])
      )
        throw new BusinessDashboardUnavailableError();
      const legacyEvents = requiredInteger(legacyRows[0].legacyEvents);
      if (legacyEvents < 0) throw new BusinessDashboardUnavailableError();
      const { summarizeBusinessBehavior } = await import("./businessBehavior");
      const events: BusinessEventRow[] = rows.map(row => ({
        eventType: text(row.eventType),
        page: nullableText(row.page),
        metadata: nullableText(row.metadata),
        createdAt: requiredInteger(row.createdAt),
      }));
      // The marker only selects candidates; the pure sanitizer still validates v2.
      const summary = summarizeBusinessBehavior(events, {
        startDate: input.startDate,
        endDate: input.endDate,
      });
      return {
        summary: {
          ...summary,
          // Count marker-absent events, not sessions or legacy rows in mock results.
          legacyEvents,
          note:
            legacyEvents > 0 && summary.legacyEvents === 0
              ? `${summary.note} אירועים ישנים נספרים בנפרד ואינם מבקרים, סשנים או כניסות מדודות.`
              : summary.note,
        },
        truncated: false,
      };
    } catch {
      return { summary: unavailableBusinessBehavior(), truncated: false };
    }
  })();
  const [paymentResult, leadResult, behavior] = await Promise.all([
    db.execute(sql`
      SELECT id, transaction_id AS transactionId, email, product, coupon_code AS couponCode,
             amount_agorot AS amountAgorot, amount_source AS amountSource, paid_at AS paidAt
      FROM completed_payments
      WHERE (paid_at >= ${input.startDate - HOUR_MS} AND paid_at < ${input.endDate + HOUR_MS})
         OR (paid_at >= ${input.previousStartDate - HOUR_MS} AND paid_at < ${input.previousEndDate + HOUR_MS})
      ORDER BY paid_at ASC, id ASC
      LIMIT ${limit}
    `),
    db.execute(sql`
      SELECT c.id, c.email, c.createdAt, c.source, c.utmSource, c.utmMedium
      FROM crm_leads c
      INNER JOIN (
        SELECT MIN(candidate.id) AS id
        FROM crm_leads candidate
        INNER JOIN (
          SELECT CASE WHEN NULLIF(TRIM(email), '') IS NULL THEN CONCAT('id:', id)
                      ELSE CONCAT('email:', LOWER(TRIM(email))) END AS identityKey,
                 MIN(createdAt) AS firstCreatedAt
          FROM crm_leads
          GROUP BY identityKey
        ) earliest
          ON earliest.identityKey = CASE WHEN NULLIF(TRIM(candidate.email), '') IS NULL THEN CONCAT('id:', candidate.id)
                                        ELSE CONCAT('email:', LOWER(TRIM(candidate.email))) END
         AND candidate.createdAt = earliest.firstCreatedAt
        WHERE (earliest.firstCreatedAt >= ${input.startDate} AND earliest.firstCreatedAt < ${input.endDate})
           OR (earliest.firstCreatedAt >= ${input.previousStartDate} AND earliest.firstCreatedAt < ${input.previousEndDate})
        GROUP BY earliest.identityKey
      ) firstLead ON firstLead.id = c.id
      ORDER BY c.createdAt ASC, c.id ASC
      LIMIT ${limit}
    `),
    behaviorPromise,
  ]);
  const rawPayments = rowsFromResult(paymentResult);
  const rawLeads = rowsFromResult(leadResult);
  if (
    rawPayments.length > MAX_BUSINESS_RECORDS ||
    rawLeads.length > MAX_BUSINESS_RECORDS
  )
    throw new BusinessDashboardUnavailableError(true);
  const payments: PaymentRow[] = rawPayments.map(row => ({
    id: requiredInteger(row.id),
    transactionId: text(row.transactionId),
    email: text(row.email),
    product: text(row.product),
    couponCode: nullableText(row.couponCode),
    amountAgorot: requiredInteger(row.amountAgorot),
    amountSource: row.amountSource === "grow" ? "grow" : "estimated",
    paidAt: requiredInteger(row.paidAt),
  }));
  const leads: BusinessLeadRow[] = rawLeads.map(row => ({
    id: requiredInteger(row.id),
    email: text(row.email),
    createdAt: requiredInteger(row.createdAt),
    source: nullableText(row.source),
    utmSource: nullableText(row.utmSource),
    utmMedium: nullableText(row.utmMedium),
  }));
  return buildBusinessDashboardReport(input, {
    payments,
    leads,
    behavior: behavior.summary,
    behaviorTruncated: behavior.truncated,
  });
}

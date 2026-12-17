import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { emailLog, lifecycleMessageKeys, lifecycleMarketingSettings, lifecycleRunClaims } from "../drizzle/schema";
import { getDb } from "./db";
import { isPermanentlyBlockedEmail, sendEmail } from "./brevo";
import { buildSignedUnsubscribeUrl, isEmailMarketingSuppressed } from "./emailUnsubscribe";
import { renderTemplate, type EmailTemplate } from "./emailTemplates";
import { getSessionUpgradeEligibility } from "./sessionUpgradeOffers";
import { isIsraeliProductionMeasurementRuntime } from "../shared/metaPurchasePolicy";
import { dnaEmailConsentKey } from "./dnaEmailConsent";
import { MEET10_OFFER, SESSION_UPGRADE_OFFERS, recommendedSessionUpgradeCode, type SessionUpgradeEligibility } from "../shared/sessionUpgradeOffers";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const SITE = "https://hilitcaspi.com";
export const POST_SESSION_JOURNEY_KEY = "post_session_upgrade_v1";
/** Fixed deployment cohort boundary, not a sliding all-history enrollment rule.
 * Launch on 17 December: existing purchases 7–30 days old may start immediately;
 * purchases less than 7 days old wait, and future purchases qualify at day 7.
 * Stages stop 60 days after purchase (allows a day-30 entrant to finish safely).
 */
export const POST_SESSION_JOURNEY_LAUNCH_AT = Date.parse("2026-12-17T20:30:00+02:00");
export const POST_SESSION_COHORT_FROM = POST_SESSION_JOURNEY_LAUNCH_AT - 30 * DAY;
export const POST_SESSION_MAX_AGE_DAYS = 60;
export const POST_SESSION_STAGE_DAYS = [7, 10, 14] as const;
const CURSOR_KEY = `${POST_SESSION_JOURNEY_KEY}:scan`;
const PHOTO = "https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-profile_6821862b.jpg";
export type PostSessionStage = 1 | 2 | 3;
export type PostSessionEmailContext = { email: string; firstName?: string; paidDatabase: boolean; unsubscribeUrl?: string };
export type PostSessionActivity = { emailIndex: number; status: string; sentAt: number | null; createdAt: number };
export type PostSessionCandidate = { id: number; email: string; paidAt: number };
export type PostSessionContext = {
  eligibility: SessionUpgradeEligibility;
  firstName: string;
  allowed: boolean;
  reason?: string;
  activity: PostSessionActivity[];
  recentEmailAt: number | null;
};
export type PostSessionJourneyOptions = {
  now?: number;
  dryRun?: boolean;
  limit?: number;
  scanLimit?: number;
  minMarketingGapHours?: number;
  /** Read-only pagination override. Normal executions persist their scan cursor. */
  afterId?: number;
};
export type PostSessionJourneySummary = {
  dryRun: boolean; scanned: number; eligible: number; claims: number; sent: number;
  skipped: number; unknown: number; errors: number; nextCursor: number;
  scanLimitReached: boolean; reasons: Record<string, number>;
  stages: Record<PostSessionStage, number>;
  offers: { MEET10: number; MATCH500: number; MATCH800: number };
  cohortFrom: number; maxPurchaseAgeDays: number; providerChecks: "not_performed" | "before_each_send";
};

function escape(value: string) {
  return value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
function normalized(email: string) { return email.trim().toLowerCase(); }
function hash(email: string) { return crypto.createHash("sha256").update(normalized(email)).digest("hex"); }
function changed(result: any) { return Number(result?.[0]?.affectedRows ?? result?.affectedRows ?? result?.rowsAffected ?? 0); }
function rows<T>(result: any): T[] { return Array.isArray(result?.[0]) ? result[0] : Array.isArray(result) ? result : []; }
function numberLimit(value: number | undefined, fallback: number, max: number) {
  return Number.isFinite(value) ? Math.max(1, Math.min(max, Math.floor(value!))) : fallback;
}

export function postSessionMessageKey(email: string, stage: PostSessionStage): string {
  // One journey per canonical purchaser, not per webhook, payment retry or session purchase.
  return `${POST_SESSION_JOURNEY_KEY}:${hash(email)}:${stage}`;
}

/** Any ambiguous/failed/processing/cancelled claim holds the entire journey for review.
 * Only a confirmed sent predecessor permits the next stage. Never catch up in a burst.
 */
export function selectPostSessionJourneyStage(paidAt: number, now: number, activity: readonly PostSessionActivity[]): PostSessionStage | null {
  if (!Number.isSafeInteger(paidAt) || paidAt < POST_SESSION_COHORT_FROM || paidAt > now || now < POST_SESSION_JOURNEY_LAUNCH_AT || now > paidAt + POST_SESSION_MAX_AGE_DAYS * DAY) return null;
  if (activity.some(row => row.status !== "sent" || !row.sentAt)) return null;
  for (const stage of [1, 2, 3] as const) {
    const prior = activity.filter(row => row.emailIndex === stage);
    if (prior.length > 1) return null;
    if (prior.length) continue;
    if (activity.some(row => row.emailIndex > stage)) return null;
    const previous = stage > 1 ? activity.find(row => row.emailIndex === stage - 1) : undefined;
    if (stage > 1 && !previous?.sentAt) return null;
    const due = Math.max(paidAt + POST_SESSION_STAGE_DAYS[stage - 1] * DAY, previous?.sentAt ? previous.sentAt + 3 * DAY : 0);
    return now >= due ? stage : null;
  }
  return null;
}

function offerUrl(path: string, coupon: string, stage: PostSessionStage) {
  const url = new URL(path, SITE);
  url.search = new URLSearchParams({ coupon, utm_source: "email", utm_medium: "brevo", utm_campaign: POST_SESSION_JOURNEY_KEY, utm_content: `stage_${stage}_${coupon.toLowerCase()}` }).toString();
  return url.toString();
}

/** Pure parent-callable preview builder: use synthetic@example.test and a supplied
 * unsubscribeUrl for screenshots without secrets, DB queries, claims or delivery.
 */
export function buildPostSessionJourneyEmail(stage: PostSessionStage, context: PostSessionEmailContext): EmailTemplate {
  if (![1, 2, 3].includes(stage)) throw new Error("invalid_post_session_stage");
  const firstName = (context.firstName || "").replace(/[\r\n]/g, " ").trim().slice(0, 60);
  const greeting = firstName ? `שלום ${firstName},` : "שלום,";
  const clickCode = context.paidDatabase ? "MATCH800" : "MATCH500";
  const clickUrl = offerUrl("/personal-matchmaking", clickCode, stage);
  const databaseUrl = offerUrl("/join", MEET10_OFFER.code, stage);
  const unsubscribe = context.unsubscribeUrl || buildSignedUnsubscribeUrl({ email: context.email });
  const headlines = ["קליק אישי: תנו לי לחפש בשבילכם", "מה מקבלים בקליק אישי, מעבר למאגר?", "הזמנה אישית להצטרף לקליק אישי"];
  const subject = `${firstName ? `${firstName}, ` : ""}${headlines[stage - 1]}`;
  const intros = [
    "רציתי לספר לכם על קליק אישי. זה השירות הכי מלא והכי אישי שלי: אני מכירה אתכם ומחפשת בעצמי אנשים שאשמח שתכירו. אם עוד לא נפגשנו, נתאם את הפגישה.",
    "המאגר פותח אפשרויות להיכרות דרך הפרופיל והשאלון שלכם. בקליק אישי יש גם היכרות אישית איתי וחיפוש שלי עבורכם. אני בוחרת בעצמי את ההצעות, לפי מי שאתם והקשר שאתם מחפשים.",
    "רציתי להזמין אתכם שוב, באופן אישי, לקליק אישי. אם מתאים לכם שאכיר אתכם ואהיה מעורבת יותר בחיפוש, אשמח לעשות את הדרך הזו איתכם. אפשר לקרוא על השירות בנחת ולבחור אם הוא מתאים לכם.",
  ];
  const clickTitle = "קליק אישי · השירות הכי מלא והכי אישי שלי";
  const serviceBenefits = [
    "פגישה אישית של 60 דקות איתי, הילית כספי, כדי להכיר אתכם ואת הקשר שאתם מחפשים.",
    "הכניסה למאגר כלולה בשירות.",
    "לפחות 5 הצעות התאמה שאני בוחרת עבורכם באופן אישי, במשך 3 חודשים ממועד הפגישה בפועל.",
    "אם לא הושלמו 5 ההצעות בתקופה הזו, אני ממשיכה לחפש עד להשלמתן, ללא תשלום נוסף.",
  ];
  const benefitTitle = "הטבה כי כבר רכשתם פגישת היכרות";
  const additionalBenefit = `בנוסף מקבלים ${SESSION_UPGRADE_OFFERS[clickCode].discountPercent}% הנחה נוספת על היתרה אחרי הקיזוז. הכניסה למאגר כלולה בשירות.`;
  const benefitCopy = context.paidDatabase
    ? `כבר רכשתם גם פגישת היכרות וגם כניסה למאגר. לכן הקוד MATCH800 מקזז בדיוק 800 ₪ ממחיר קליק אישי, קיזוז משולב על שתי הרכישות. ${additionalBenefit}`
    : `500 ₪ ששילמתם על פגישת ההיכרות לא הולכים לאיבוד. הם מקוזזים ממחיר קליק אישי עם הקוד MATCH500. ${additionalBenefit}`;
  const meetingClarification = "כבר הייתם בפגישה ולא רוצים פגישה נוספת? אפשר להמשיך בלעדיה. עלות הפגישה ששולמה מתקזזת ממחיר קליק אישי.";
  const databaseTitle = "המאגר · אפשרות נוספת להיכרות";
  const databaseCopy = "המאגר משלב פרופיל ושאלון, התאמה טכנולוגית ובדיקה אנושית. הצעות נשלחות כשנמצאת התאמה רלוונטית והדדית, ללא התחייבות למספר או לקצב קבוע. לרוכשי הפגישה: 10% הנחה על ההצטרפות למאגר בלבד עם MEET10.";
  const clickLabel = ["תנו לי לחפש בשבילכם", "לראות איך קליק אישי עובד", "לפרטי קליק אישי והצטרפות"][stage - 1];
  const databaseLabel = "לפרטי המאגר";
  const boundary = "הקוד כולל את הקיזוז וההנחה הנוספת, ללא שילוב קופון נוסף. הצעות התאמה אינן הבטחה לדייטים או לזוגיות.";
  const clickTermsUrl = `${SITE}/terms/personal-matchmaking`;
  const databaseTermsUrl = `${SITE}/terms/database`;
  const cta = (url: string, label: string, secondary = false) => `<a href="${escape(url)}" style="display:block;box-sizing:border-box;text-align:center;background:${secondary ? "#ffffff" : "#ffe27c"};color:#191265!important;border:2px solid ${secondary ? "#191265" : "#ffe27c"};border-radius:12px;padding:14px 18px;min-height:48px;text-decoration:none;font-size:16px;font-weight:bold;line-height:1.5;margin:18px 0 0">${escape(label)}</a>`;
  const serviceCard = `<div data-section="personal-service" style="background:#f9f6f0;border:1px solid #e7dfce;border-radius:14px;padding:22px;margin:22px 0 16px"><h2 style="font-size:21px;line-height:1.45;margin:0 0 12px;color:#191265">${escape(clickTitle)}</h2><ul style="margin:0;padding:0 20px 0 0;line-height:1.8">${serviceBenefits.map(text => `<li style="margin:0 0 10px">${escape(text)}</li>`).join("")}</ul>${cta(clickUrl, clickLabel)}</div>`;
  const benefitBox = `<div data-section="purchase-benefit" style="background:#f9f6f0;border:1px solid #e7dfce;border-radius:12px;padding:16px 18px;margin:0 0 22px;font-size:14px;line-height:1.75"><h3 style="font-size:15px;line-height:1.5;margin:0 0 8px;color:#191265">${escape(benefitTitle)}</h3><p style="margin:0">${escape(benefitCopy)}</p><p data-section="meeting-clarification" style="margin:12px 0 0;font-weight:bold">${escape(meetingClarification)}</p></div>`;
  const databaseCard = !context.paidDatabase ? `<div data-section="database-alternative" style="background:#f9f6f0;border:1px solid #e7dfce;border-radius:14px;padding:22px;margin:22px 0"><h2 style="font-size:21px;line-height:1.45;margin:0 0 12px;color:#191265">${escape(databaseTitle)}</h2><p style="margin:0;line-height:1.85">${escape(databaseCopy)}</p>${cta(databaseUrl, databaseLabel, true)}</div>` : "";
  const termsLinks = `<a href="${escape(clickTermsUrl)}" style="color:#625d70;text-decoration:underline">תנאי קליק אישי</a>${!context.paidDatabase ? ` · <a href="${escape(databaseTermsUrl)}" style="color:#625d70;text-decoration:underline">תנאי המאגר</a>` : ""}`;
  const content = `<p>${escape(greeting)}</p><h2 style="font-size:26px;line-height:1.4;margin:14px 0 22px">${escape(headlines[stage - 1])}</h2><p>${escape(intros[stage - 1])}</p>${serviceCard}${benefitBox}${databaseCard}<p style="margin-top:25px">באהבה,<br><strong>הילית כספי</strong></p><p style="font-size:12px;line-height:1.75;color:#625d70">${escape(boundary)}<br>${termsLinks}</p>`;
  const htmlBody = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@media(max-width:480px){.email-body{padding:24px 20px!important}.email-header{padding:25px 20px!important}}</style></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;color:#191265;direction:rtl"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center"><table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#ffffff"><tr><td class="email-header" style="padding:32px 30px;text-align:center;background:#191265"><img src="${PHOTO}" width="64" height="64" alt="הילית כספי" style="width:64px;height:64px;border-radius:50%;object-fit:cover;border:3px solid #e8d9b5"><h1 style="color:#f0eadc;font-size:23px;margin:13px 0 5px">הילית כספי</h1><p style="color:#e4dfed;font-size:13px;margin:0">Relationship Expert &amp; Matchmaker</p></td></tr><tr><td class="email-body" style="padding:34px 36px;text-align:right;font-size:16px;line-height:1.85">${content}</td></tr><tr><td style="background:#191265;padding:24px;text-align:center;color:#e4dfed;font-size:12px;line-height:1.8">הילית כספי · קיבלתם מייל זה על בסיס הסכמה לקבלת עדכונים.<br><a href="${escape(unsubscribe)}" style="color:#f0eadc;text-decoration:underline">הסרה ממסרים שיווקיים</a></td></tr></table></td></tr></table></body></html>`;
  const textBody = `${greeting}\n\n${headlines[stage - 1]}\n\n${intros[stage - 1]}\n\n${clickTitle}\n${serviceBenefits.map(text => `• ${text}`).join("\n")}\n${clickLabel}: ${clickUrl}\n\n${benefitTitle}\n${benefitCopy}\n${meetingClarification}\n\n${!context.paidDatabase ? `${databaseTitle}\n${databaseCopy}\n${databaseLabel}: ${databaseUrl}\n\n` : ""}באהבה,\nהילית כספי\n\n${boundary}\nתנאי קליק אישי: ${clickTermsUrl}${!context.paidDatabase ? `\nתנאי המאגר: ${databaseTermsUrl}` : ""}\n\nהילית כספי · קיבלתם מייל זה על בסיס הסכמה לקבלת עדכונים.\nהסרה ממסרים שיווקיים: ${unsubscribe}`;
  // Existing common renderer is retained; content is already escaped, with no
  // untrusted template substitutions or replacement of the signed footer.
  return renderTemplate({ subject, htmlBody, textBody }, {});
}

export interface PostSessionJourneyStore {
  readCursor(): Promise<number>;
  saveCursor(cursor: number, now: number): Promise<void>;
  listCandidates(afterId: number, limit: number, now: number): Promise<PostSessionCandidate[]>;
  readContext(email: string, now: number): Promise<PostSessionContext>;
  claim(candidate: PostSessionCandidate, stage: PostSessionStage, template: EmailTemplate, now: number, gapMs: number): Promise<number | null>;
  finish(logId: number, state: "sent" | "failed" | "cancelled", now: number, reason?: string): Promise<void>;
}
export type PostSessionJourneyDependencies = {
  store: PostSessionJourneyStore;
  send: typeof sendEmail;
  /** Read-only provider block checks. Never called during dry-run. */
  checkProvider: (email: string) => Promise<string | null>;
};

/** Exported injectable engine for deterministic tests; automatic entry point is
 * processPostSessionJourney, which enforces the existing production guard.
 */
export async function runPostSessionJourney(options: PostSessionJourneyOptions, dependencies: PostSessionJourneyDependencies): Promise<PostSessionJourneySummary> {
  const dryRun = options.dryRun === true;
  const now = options.now ?? Date.now();
  const limit = numberLimit(options.limit, 30, 100);
  const scanLimit = numberLimit(options.scanLimit, 500, 2000);
  // Global rest follows the existing site setting. The separate stage selector
  // enforces at least 72 hours between this journey's actual stage deliveries.
  const gapMs = Math.max(HOUR, Number.isFinite(options.minMarketingGapHours) ? options.minMarketingGapHours! * HOUR : 20 * HOUR);
  const result: PostSessionJourneySummary = {
    dryRun, scanned: 0, eligible: 0, claims: 0, sent: 0, skipped: 0, unknown: 0, errors: 0,
    nextCursor: options.afterId ?? (dryRun ? 0 : await dependencies.store.readCursor()), scanLimitReached: false,
    reasons: {}, stages: { 1: 0, 2: 0, 3: 0 }, offers: { MEET10: 0, MATCH500: 0, MATCH800: 0 },
    cohortFrom: POST_SESSION_COHORT_FROM, maxPurchaseAgeDays: POST_SESSION_MAX_AGE_DAYS,
    providerChecks: dryRun ? "not_performed" : "before_each_send",
  };
  const reason = (value: string) => { result.skipped++; result.reasons[value] = (result.reasons[value] || 0) + 1; };
  const seen = new Set<string>();
  let exhausted = false;
  while (result.scanned < scanLimit && (dryRun || result.claims < limit)) {
    const page = await dependencies.store.listCandidates(result.nextCursor, Math.min(50, scanLimit - result.scanned), now);
    if (!page.length) { exhausted = true; result.nextCursor = 0; break; }
    for (const candidate of page) {
      if (!dryRun && result.claims >= limit) break;
      result.nextCursor = candidate.id; result.scanned++;
      const email = normalized(candidate.email);
      if (seen.has(email)) continue;
      seen.add(email);
      let logId: number | null = null;
      let providerStarted = false;
      try {
        const context = await dependencies.store.readContext(email, now);
        if (!context.allowed) { reason(context.reason || "ineligible"); continue; }
        const paidAt = context.eligibility.sessionPaidAt;
        if (!context.eligibility.sessionPaid || context.eligibility.hasClick || !paidAt) { reason("payment_or_click_eligibility"); continue; }
        const stage = selectPostSessionJourneyStage(paidAt, now, context.activity);
        if (!stage) { reason("not_due_or_journey_held"); continue; }
        if (context.recentEmailAt && now < context.recentEmailAt + gapMs) { reason("marketing_gap"); continue; }
        const code = recommendedSessionUpgradeCode(context.eligibility)!;
        result.eligible++; result.stages[stage]++; result.offers[code]++;
        if (!context.eligibility.paidDatabase) result.offers.MEET10++;
        if (dryRun) continue;
        const providerBlock = await dependencies.checkProvider(email);
        if (providerBlock) { reason(providerBlock); continue; }
        // Read again immediately before the durable boundary; templates always
        // reflect the CURRENT paid-database tier, never a cached isPaid profile.
        const fresh = await dependencies.store.readContext(email, now);
        if (!fresh.allowed || !fresh.eligibility.sessionPaid || fresh.eligibility.hasClick || selectPostSessionJourneyStage(fresh.eligibility.sessionPaidAt || 0, now, fresh.activity) !== stage || (fresh.recentEmailAt && now < fresh.recentEmailAt + gapMs)) { reason(fresh.reason || "eligibility_changed"); continue; }
        const template = buildPostSessionJourneyEmail(stage, { email, firstName: fresh.firstName, paidDatabase: fresh.eligibility.paidDatabase });
        logId = await dependencies.store.claim(candidate, stage, template, now, gapMs);
        if (!logId) { reason("already_claimed_or_recipient_locked"); continue; }
        result.claims++;
        // Post-claim suppression/conversion check closes the durable-claim gap.
        // Ignore only our own processing row when selecting the intended stage.
        const final = await dependencies.store.readContext(email, now);
        const prior = final.activity.filter(row => !(row.emailIndex === stage && row.status === "processing"));
        if (!final.allowed || !final.eligibility.sessionPaid || final.eligibility.hasClick || final.eligibility.paidDatabase !== fresh.eligibility.paidDatabase || selectPostSessionJourneyStage(final.eligibility.sessionPaidAt || 0, now, prior) !== stage || (final.recentEmailAt && now < final.recentEmailAt + gapMs)) {
          await dependencies.store.finish(logId, "cancelled", now, final.reason || "eligibility_changed_after_claim");
          reason("eligibility_changed_after_claim"); continue;
        }
        providerStarted = true;
        const sent = await dependencies.send({ to: { email, name: final.firstName || undefined }, subject: template.subject, htmlContent: template.htmlBody, textContent: template.textBody });
        if (sent.success && sent.messageId && sent.messageId !== "blocked") {
          await dependencies.store.finish(logId, "sent", options.now ?? Date.now()); result.sent++;
        } else {
          await dependencies.store.finish(logId, "failed", options.now ?? Date.now(), "provider_result_unknown_review_required");
          result.unknown++;
        }
      } catch {
        result.errors++;
        if (logId) {
          result.unknown++;
          // The provider may have accepted despite a timeout or failed final DB
          // write. Keep the claim forever; later stages also halt. No blind retry.
          try { await dependencies.store.finish(logId, providerStarted ? "failed" : "cancelled", now, "dispatch_boundary_unknown_review_required"); } catch { /* processing is already an irreversible automatic hold */ }
        } else reason("eligibility_or_provider_check_unavailable");
      }
      if (!dryRun && result.claims >= limit) break;
    }
  }
  result.scanLimitReached = !exhausted && result.scanned >= scanLimit;
  // The durable keyset checkpoint advances even over suppressed/not-due buyers.
  // A full sweep wraps to zero on the next read, preventing prefix starvation.
  if (!dryRun) await dependencies.store.saveCursor(result.nextCursor, now);
  return result;
}

/** SELECT-only consent evidence available in the application schema. Legacy DNA
 * source/quiz/CRM presence and emailUnsubscribed=false are NOT affirmative consent.
 * Existing false profile consent remains a veto via emailUnsubscribe service.
 */
async function readAffirmativeConsent(db: any, email: string): Promise<boolean> {
  const evidence = rows<{ hasConsent: number }>(await db.execute(sql`
    SELECT CASE WHEN EXISTS(SELECT 1 FROM singles WHERE LOWER(TRIM(email))=${email} AND consentEmailMarketing=1)
      OR EXISTS(SELECT 1 FROM course_compass_leads WHERE LOWER(TRIM(email))=${email} AND marketing_consent=1)
      OR EXISTS(SELECT 1 FROM live_open_registrations WHERE LOWER(TRIM(email))=${email} AND marketing_consent=1 AND consented_at IS NOT NULL)
      OR EXISTS(SELECT 1 FROM lifecycle_message_keys WHERE message_key=${dnaEmailConsentKey(email)})
      THEN 1 ELSE 0 END AS hasConsent
  `));
  return Number(evidence[0]?.hasConsent) === 1;
}

export async function createPostSessionJourneyStore(db: NonNullable<Awaited<ReturnType<typeof getDb>>>): Promise<PostSessionJourneyStore> {
  return {
    readCursor: async () => {
      const [row] = await db.select({ resultJson: lifecycleRunClaims.resultJson }).from(lifecycleRunClaims).where(eq(lifecycleRunClaims.runKey, CURSOR_KEY)).limit(1);
      try { const n = JSON.parse(row?.resultJson || "{}").afterId; return Number.isSafeInteger(n) && n >= 0 ? n : 0; } catch { return 0; }
    },
    saveCursor: async (cursor, now) => {
      await db.execute(sql`INSERT INTO lifecycle_run_claims (run_key,status,started_at,completed_at,result_json)
        VALUES (${CURSOR_KEY},'completed',${now},${now},${JSON.stringify({ afterId: cursor })})
        ON DUPLICATE KEY UPDATE status='completed',completed_at=${now},result_json=${JSON.stringify({ afterId: cursor })}`);
    },
    listCandidates: async (afterId, limit, now) => rows<PostSessionCandidate>(await db.execute(sql`
      SELECT MIN(p.id) AS id, LOWER(TRIM(p.email)) AS email, MIN(p.paid_at) AS paidAt
      FROM completed_payments p
      INNER JOIN grow_payment_receipts r
        ON r.receipt_key=SHA2(CONCAT('hilitcaspi-il:grow:transaction:v1:',TRIM(p.transaction_id)),256)
        AND r.product=p.product AND r.amount_agorot=p.amount_agorot
        AND r.state='verified' AND r.category='provider_confirmed'
        AND r.paid_at>0 AND r.paid_at<=${now}
      WHERE p.product='session' AND p.amount_source='grow' AND p.amount_agorot=50000
        AND p.transaction_id REGEXP '^[0-9]{3,30}$'
        AND p.paid_at>0 AND p.paid_at<=${now}
        AND (p.coupon_code IS NULL OR UPPER(TRIM(p.coupon_code)) NOT LIKE 'TEST%')
      GROUP BY LOWER(TRIM(p.email))
      HAVING MIN(p.id)>${afterId} AND MIN(p.paid_at)>=${POST_SESSION_COHORT_FROM}
        AND MIN(p.paid_at)<=${now - 7 * DAY} AND MIN(p.paid_at)>=${now - POST_SESSION_MAX_AGE_DAYS * DAY}
      ORDER BY id ASC LIMIT ${limit}
    `)),
    readContext: async (email, now) => {
      const [eligibility, suppression, consent, profiles, crm, coaching, activity, recent] = await Promise.all([
        getSessionUpgradeEligibility(email, now),
        isEmailMarketingSuppressed(email, { journeyKey: POST_SESSION_JOURNEY_KEY }),
        readAffirmativeConsent(db, email),
        db.execute(sql`SELECT firstName,isActive,isSeed,boostExcluded,market,consentEmailMarketing,isCoachingClient,isPersonalMatchmaking FROM singles WHERE LOWER(TRIM(email))=${email} LIMIT 21`),
        db.execute(sql`SELECT name,emailUnsubscribed,status FROM crm_leads WHERE LOWER(TRIM(email))=${email} LIMIT 21`),
        db.execute(sql`SELECT id FROM completed_payments WHERE LOWER(TRIM(email))=${email} AND product IN ('coaching','coaching_mas','personal_matchmaking') AND amount_source='grow' AND amount_agorot>150 LIMIT 1`),
        db.select({ emailIndex: emailLog.emailIndex, status: emailLog.status, sentAt: emailLog.sentAt, createdAt: emailLog.createdAt }).from(emailLog).where(and(sql`LOWER(TRIM(${emailLog.recipientEmail}))=${email}`, eq(emailLog.journeyKey, POST_SESSION_JOURNEY_KEY))),
        db.execute(sql`SELECT MAX(sentAt) AS recentAt FROM email_log WHERE LOWER(TRIM(recipientEmail))=${email} AND status='sent'`),
      ]);
      const ps = rows<any>(profiles), leads = rows<any>(crm);
      const profileBad = ps.length > 1 || ps.some(p => !p.isActive || p.isSeed || p.boostExcluded || p.market !== "il" || !p.consentEmailMarketing || p.isCoachingClient || p.isPersonalMatchmaking);
      const crmBad = leads.length > 20 || leads.some(p => p.emailUnsubscribed || ["client_coaching", "not_relevant"].includes(p.status));
      const reason = isPermanentlyBlockedEmail(email) ? "permanently_blocked" : suppression.suppressed ? `suppressed:${suppression.reason}` : profileBad ? "profile_suppression" : crmBad ? "crm_suppression" : !consent ? "no_affirmative_email_consent" : rows<any>(coaching).length ? "coaching_or_click_buyer" : undefined;
      return { eligibility, firstName: String(ps[0]?.firstName || leads[0]?.name?.split(/\s+/)[0] || ""), allowed: !reason, reason, activity, recentEmailAt: Number(rows<any>(recent)[0]?.recentAt || 0) || null };
    },
    claim: async (candidate, stage, template, now, gapMs) => db.transaction(async tx => {
      const email = normalized(candidate.email);
      // Durable per-message claim and log are committed together; processing is
      // never visible to the generic pending-email worker, and never reclaimed.
      const inserted = await tx.execute(sql`INSERT IGNORE INTO lifecycle_message_keys(message_key,created_at) VALUES(${postSessionMessageKey(email, stage)},${now})`);
      if (changed(inserted) !== 1) return null;
      await tx.execute(sql`INSERT IGNORE INTO lifecycle_recipient_locks(recipient_hash,locked_until,email_log_id,updated_at) VALUES(${hash(email)},0,NULL,${now})`);
      const lock = await tx.execute(sql`UPDATE lifecycle_recipient_locks SET locked_until=${now + gapMs},updated_at=${now}
        WHERE recipient_hash=${hash(email)} AND locked_until<=${now}`);
      if (changed(lock) !== 1) throw new Error("post_session_recipient_busy"); // rollback claim too
      const result = await tx.insert(emailLog).values({ recipientEmail: email, journeyKey: POST_SESSION_JOURNEY_KEY, emailIndex: stage, subject: template.subject, htmlBody: template.htmlBody, textBody: template.textBody, scheduledAt: now, status: "processing", errorMessage: "post_session_claimed_no_automatic_retry", createdAt: now });
      const logId = Number((result as any)?.[0]?.insertId ?? (result as any)?.insertId ?? 0);
      if (!logId) throw new Error("post_session_log_id_missing");
      await tx.update(lifecycleMessageKeys).set({ emailLogId: logId }).where(eq(lifecycleMessageKeys.messageKey, postSessionMessageKey(email, stage)));
      await tx.execute(sql`UPDATE lifecycle_recipient_locks SET email_log_id=${logId} WHERE recipient_hash=${hash(email)}`);
      return logId;
    }),
    finish: async (logId, state, now, reason) => {
      const updated = await db.update(emailLog).set({ status: state, sentAt: state === "sent" ? now : null, errorMessage: reason || null }).where(and(eq(emailLog.id, logId), eq(emailLog.status, "processing")));
      if (changed(updated) !== 1) throw new Error("post_session_final_status_unconfirmed");
    },
  };
}

async function providerBlockReason(email: string): Promise<string | null> {
  // Reuse the existing SMTP blocklist reader (read-only) and check the current
  // marketing contact suppression independently. Do not unblock/edit contacts.
  const { readBrevoBlockedRecipientSet } = await import("./liveLaunchCampaign");
  const blocks = await readBrevoBlockedRecipientSet();
  if (blocks.has(email)) return "provider_smtp_blocked";
  const key = process.env.BREVO_API_KEY;
  if (!key) throw new Error("provider_check_unconfigured");
  const response = await fetch(`https://api.brevo.com/v3/contacts/${encodeURIComponent(email)}`, { headers: { "api-key": key }, signal: AbortSignal.timeout(10_000) });
  if (response.status === 404) return null; // DB must still prove affirmative consent.
  if (!response.ok) throw new Error("provider_consent_check_unavailable");
  const contact = await response.json();
  return contact.emailBlacklisted === true ? "provider_marketing_suppressed" : null;
}

/** Parent integration: invoke only after the authenticated managed lifecycle
 * settings.isEnabled guard, passing settings.minMarketingGapHours. No timers.
 * Normal calls also recheck the DB flag; dry-run performs SELECTs only and never
 * reads providers, creates claims, updates cursors, or sends messages.
 */
export async function processPostSessionJourney(options: PostSessionJourneyOptions = {}): Promise<PostSessionJourneySummary | { skipped: string }> {
  if (!options.dryRun && !isIsraeliProductionMeasurementRuntime(process.env.NODE_ENV)) return { skipped: "non_production" };
  const db = await getDb();
  if (!db) throw new Error("post_session_database_unavailable");
  if (!options.dryRun) {
    const [settings] = await db.select({ isEnabled: lifecycleMarketingSettings.isEnabled, minMarketingGapHours: lifecycleMarketingSettings.minMarketingGapHours }).from(lifecycleMarketingSettings).where(eq(lifecycleMarketingSettings.name, "israel-site-lifecycle")).limit(1);
    if (!settings?.isEnabled) return { skipped: "lifecycle_disabled" };
    options = { ...options, minMarketingGapHours: Math.max(options.minMarketingGapHours || 0, settings.minMarketingGapHours) };
  }
  return runPostSessionJourney(options, { store: await createPostSessionJourneyStore(db), send: sendEmail, checkProvider: providerBlockReason });
}

export function dryRunPostSessionJourney(options: Omit<PostSessionJourneyOptions, "dryRun"> = {}) {
  return processPostSessionJourney({ ...options, dryRun: true });
}

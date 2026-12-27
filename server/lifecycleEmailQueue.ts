import crypto from "crypto";
import { and, asc, eq, gt, inArray, like, or, sql } from "drizzle-orm";
import {
  emailLog,
  lifecycleMessageKeys,
  lifecycleRunClaims,
  matchBoostMemberships,
  matches,
  plusPilotMembers,
  singles,
} from "../drizzle/schema";
import { buildSignedUnsubscribeUrl, isEmailMarketingSuppressed } from "./emailUnsubscribe";
import { getDb } from "./db";
import { ensureBoostCandidatesForSingle, getEligibleBoostOpportunityForSingle } from "./matchBoostRouter";
import { withBoostEmailTracking } from "../shared/boostEntryChannel";
import { getUnavailableSingleIds } from "./matchingAvailabilityPolicy";
import { buildBoostOpportunityCopy } from "./boostOpportunityCopy";

const DAY_MS = 24 * 60 * 60 * 1000;
const SITE_BASE = "https://hilitcaspi.com";

function affectedRows(result: any): number {
  return Number(result?.[0]?.affectedRows ?? result?.rowsAffected ?? result?.affectedRows ?? 0);
}

function emailHash(email: string): string {
  return crypto.createHash("sha256").update(email.toLowerCase().trim()).digest("hex");
}

function israelDateKey(now: number): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(now));
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function lifecycleTemplate(input: {
  firstName: string;
  headline: string;
  bodyHtml: string;
  ctaLabel: string;
  ctaUrl: string;
  recipientEmail: string;
}) {
  const unsubscribeUrl = buildSignedUnsubscribeUrl({ email: input.recipientEmail });
  return `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f0eadc;font-family:Rubik,Arial,sans-serif;color:#191265}.wrap{max-width:620px;margin:0 auto;background:#fff}.head{background:linear-gradient(145deg,#76143c,#3c1235);padding:34px 28px;text-align:center;color:#fff}.head b{color:#ffe27c;font-size:13px;letter-spacing:1px}.body{padding:34px 30px;line-height:1.75;font-size:16px}.body h1{font-size:28px;line-height:1.25;margin:0 0 18px}.card{background:#fff5f7;border:1px solid #f1c9d4;border-radius:18px;padding:22px;margin:22px 0}.cta{display:block;background:#191265;color:#fff!important;text-decoration:none;text-align:center;font-weight:800;border-radius:999px;padding:15px 22px;margin:26px 0}.foot{background:#191265;color:#fff;padding:22px;text-align:center;font-size:12px}.foot a{color:#ffe27c}</style></head><body><div class="wrap"><div class="head"><b>HILIT CASPI</b><div style="font-size:22px;font-weight:800;margin-top:8px">מדע של התאמה, עם לב</div></div><div class="body"><h1>${input.firstName}, ${input.headline}</h1>${input.bodyHtml}<a class="cta" href="${input.ctaUrl}">${input.ctaLabel}</a><p style="font-size:14px;color:#625966">באהבה,<br><strong>הילית כספי</strong></p></div><div class="foot">הילית כספי · Relationship Expert &amp; Matchmaker<br><a href="${unsubscribeUrl}">הסרה מרשימת התפוצה</a></div></div></body></html>`;
}

export function buildBoostOpportunityEmail(input: {
  firstName: string; score: number; link: string; recipientEmail: string;
  preview?: import("./boostOpportunityCopy").BoostOpportunityPreview;
}) {
  const copy = buildBoostOpportunityCopy(input);
  return {
    subject: copy.subject,
    htmlBody: lifecycleTemplate({
      firstName: input.firstName,
      headline: copy.headline,
      bodyHtml: copy.bodyHtml,
      ctaLabel: copy.ctaLabel,
      ctaUrl: input.link,
      recipientEmail: input.recipientEmail,
    }),
    textBody: copy.textBody,
  };
}

async function hasRecentJourney(db: any, email: string, journeyPattern: string, since: number) {
  const [existing] = await db.select({ id: emailLog.id })
    .from(emailLog)
    .where(and(
      sql`LOWER(${emailLog.recipientEmail}) = ${email.toLowerCase().trim()}`,
      like(emailLog.journeyKey, journeyPattern),
      gt(emailLog.createdAt, since),
      sql`${emailLog.status} IN ('pending','processing','sent')`,
    ))
    .limit(1);
  return Boolean(existing);
}

async function queueLifecycleEmail(db: any, input: {
  email: string;
  firstName: string;
  journeyKey: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  scheduledAt: number;
}): Promise<boolean> {
  const now = Date.now();
  const messageKey = `one:${emailHash(input.email)}:${input.journeyKey}:1`;
  return db.transaction(async (tx: any) => {
    const claim = await tx.execute(sql`
      INSERT IGNORE INTO lifecycle_message_keys (message_key, created_at)
      VALUES (${messageKey}, ${now})
    `);
    if (affectedRows(claim) !== 1) return false;
    const inserted = await tx.insert(emailLog).values({
      leadId: null,
      paymentLeadId: null,
      recipientEmail: input.email.toLowerCase().trim(),
      recipientName: input.firstName,
      journeyKey: input.journeyKey,
      emailIndex: 1,
      subject: input.subject,
      htmlBody: input.htmlBody,
      textBody: input.textBody,
      scheduledAt: input.scheduledAt,
      sentAt: null,
      status: "pending",
      errorMessage: null,
      createdAt: now,
    });
    const emailLogId = Number((inserted as any)[0]?.insertId ?? (inserted as any).insertId ?? 0);
    if (emailLogId) {
      await tx.update(lifecycleMessageKeys).set({ emailLogId })
        .where(eq(lifecycleMessageKeys.messageKey, messageKey));
    }
    return true;
  });
}

// Keep delivery/deadline evidence intact for the shared policy; never log these tokens.
async function loadBoostInvitationAvailability(db: any, now: number, singleIds?: number[]) {
  const rows = await db.select({
    id: matches.id,
    singleAId: matches.singleAId,
    singleBId: matches.singleBId,
    status: matches.status,
    notes: matches.notes,
    returnedToPoolAt: matches.returnedToPoolAt,
    matchDetailStatus: matches.matchDetailStatus,
    proposedAt: matches.proposedAt,
    approvalExpiresAt: matches.approvalExpiresAt,
    ownerApprovedAt: matches.ownerApprovedAt,
    approvalTokenA: matches.approvalTokenA,
    approvalTokenB: matches.approvalTokenB,
    singleAToken: matches.singleAToken,
    singleBToken: matches.singleBToken,
    emailAOpenedAt: matches.emailAOpenedAt,
    emailBOpenedAt: matches.emailBOpenedAt,
    tokenAUsedAt: matches.tokenAUsedAt,
    tokenBUsedAt: matches.tokenBUsedAt,
    approvedByA: matches.approvedByA,
    approvedByB: matches.approvedByB,
    singleAConsentAt: matches.singleAConsentAt,
    singleBConsentAt: matches.singleBConsentAt,
    emailRetriedAt: matches.emailRetriedAt,
    waSentAt: matches.waSentAt,
    matchedAt: matches.matchedAt,
    contactRevealedAt: matches.contactRevealedAt,
  }).from(matches).where(and(
    inArray(matches.status, ["proposed", "matched"]),
    singleIds ? or(inArray(matches.singleAId, singleIds), inArray(matches.singleBId, singleIds)) : undefined,
  ));
  return getUnavailableSingleIds(rows, now);
}

/** Read-only refresh of the original invitation. Never create/fallback to another card. */
export async function refreshBoostOpportunityEmailForDelivery(db: any, entry: {
  journeyKey: string; recipientEmail: string;
}, now = Date.now()): Promise<null | { cancellationReason: string } | {
  content: ReturnType<typeof buildBoostOpportunityEmail>;
}> {
  if (!entry.journeyKey.startsWith("boost_opportunity_v1:")) return null;
  const matchIdText = /^boost_opportunity_v1:([1-9]\d*)$/.exec(entry.journeyKey)?.[1];
  const matchId = Number(matchIdText);
  if (!Number.isSafeInteger(matchId) || matchId <= 0) return { cancellationReason: "boost_option_unavailable" };
  const normalizedEmail = String(entry.recipientEmail || "").trim().toLowerCase();
  const members = await db.select().from(singles)
    .where(sql`LOWER(TRIM(${singles.email})) = ${normalizedEmail}`).limit(2);
  if (members.length !== 1 || !members[0].questionnaireToken) return { cancellationReason: "boost_member_unavailable" };
  const single = members[0];
  const [selectedMatch] = await db.select({ singleAId: matches.singleAId, singleBId: matches.singleBId })
    .from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!selectedMatch || ![selectedMatch.singleAId, selectedMatch.singleBId].includes(single.id)) {
    return { cancellationReason: "boost_option_or_eligibility_changed" };
  }
  const unavailableSingleIds = await loadBoostInvitationAvailability(db, now, [selectedMatch.singleAId, selectedMatch.singleBId]);
  const option = await getEligibleBoostOpportunityForSingle(db, single, matchId, now, {
    unavailableSingleIds, includeEmailPreview: true,
  });
  if (!option?.preview) return { cancellationReason: "boost_option_or_eligibility_changed" };
  const link = withBoostEmailTracking(`${SITE_BASE}/my-profile?email=${encodeURIComponent(single.email)}&token=${encodeURIComponent(single.questionnaireToken)}&tab=boost&boostMatch=${option.id}#boost-option-${option.id}`, "boost_opportunity");
  return { content: buildBoostOpportunityEmail({
    firstName: single.firstName || "", score: Math.round(option.score), link,
    recipientEmail: entry.recipientEmail, preview: option.preview,
  }) };
}

export async function processBoostOpportunityEmails(options: { now?: number; queueLimit?: number } = {}) {
  const reasonCounts = { missing_identity: 0, suppressed: 0, recent_journey: 0, unavailable: 0, no_fresh_visible_card: 0, duplicate_claim: 0 };
  const db = await getDb();
  if (!db) return { scanned: 0, examined: 0, queued: 0, createdOptions: 0, reasonCounts, skipped: "db_unavailable" };
  const now = options.now ?? Date.now();
  const runKey = `boost-opportunity:${israelDateKey(now)}`;
  const runClaim = await db.execute(sql`
    INSERT IGNORE INTO lifecycle_run_claims (run_key, status, started_at)
    VALUES (${runKey}, 'running', ${now})
  `);
  if (affectedRows(runClaim) !== 1) {
    return { scanned: 0, examined: 0, queued: 0, createdOptions: 0, reasonCounts, skipped: "already_ran_today" };
  }
  try {
  const members = await db.select({
    membership: matchBoostMemberships,
    single: singles,
  }).from(matchBoostMemberships)
    .innerJoin(singles, eq(matchBoostMemberships.singleId, singles.id))
    .where(and(
      eq(matchBoostMemberships.status, "active"),
      eq(singles.isActive, true),
      eq(singles.isPaid, true),
    ))
    .orderBy(asc(matchBoostMemberships.eligibleAt), asc(matchBoostMemberships.id))
    .limit(1000);

  const unavailableSingleIds = await loadBoostInvitationAvailability(db, now);
  let queued = 0;
  let createdOptions = 0;
  let examined = 0;
  const queueLimit = Math.max(1, Math.min(50, Math.floor(options.queueLimit ?? 50) || 1));
  for (const row of members as any[]) {
    if (queued >= queueLimit) break;
    examined++;
    const single = row.single;
    if (!single?.email || !single?.questionnaireToken) {
      reasonCounts.missing_identity++;
      continue;
    }
    const suppression = await isEmailMarketingSuppressed(single.email);
    if (suppression.suppressed) {
      reasonCounts.suppressed++;
      continue;
    }
    if (await hasRecentJourney(db, single.email, "boost_opportunity_v1:%", now - 7 * DAY_MS)) {
      reasonCounts.recent_journey++;
      continue;
    }
    if (unavailableSingleIds.has(single.id)) {
      reasonCounts.unavailable++;
      continue;
    }

    // Permanent claims include failed/cancelled emails and claims without an emailLog row.
    const claimPrefix = `one:${emailHash(single.email)}:boost_opportunity_v1:`;
    const claims = await db.select({ messageKey: lifecycleMessageKeys.messageKey })
      .from(lifecycleMessageKeys).where(like(lifecycleMessageKeys.messageKey, `${claimPrefix}%`));
    const excludedMatchIds = new Set<number>();
    for (const claim of claims) {
      if (!claim.messageKey.startsWith(claimPrefix)) continue;
      const suffix = claim.messageKey.slice(claimPrefix.length);
      if (/^\d+:1$/.test(suffix)) excludedMatchIds.add(Number(suffix.slice(0, -2)));
    }
    const invitationOptions = { excludedMatchIds, unavailableSingleIds };
    let option = await getEligibleBoostOpportunityForSingle(db, single, undefined, now, invitationOptions);
    if (!option) {
      createdOptions += await ensureBoostCandidatesForSingle(db, single, now, unavailableSingleIds);
      option = await getEligibleBoostOpportunityForSingle(db, single, undefined, now, invitationOptions);
    }
    if (!option) {
      reasonCounts.no_fresh_visible_card++;
      continue;
    }

    // A proposal can be dispatched during this run. Recheck both participants and
    // the exact visible card just before taking its permanent message claim.
    const [selectedMatch] = await db.select({ singleAId: matches.singleAId, singleBId: matches.singleBId })
      .from(matches).where(eq(matches.id, option.id)).limit(1);
    if (!selectedMatch) {
      reasonCounts.no_fresh_visible_card++;
      continue;
    }
    const freshUnavailableSingleIds = await loadBoostInvitationAvailability(db, options.now ?? Date.now(), [selectedMatch.singleAId, selectedMatch.singleBId]);
    if (freshUnavailableSingleIds.has(single.id) || freshUnavailableSingleIds.has(selectedMatch.singleAId) || freshUnavailableSingleIds.has(selectedMatch.singleBId)) {
      reasonCounts.unavailable++;
      continue;
    }
    option = await getEligibleBoostOpportunityForSingle(db, single, option.id, options.now ?? Date.now(), { excludedMatchIds, unavailableSingleIds: freshUnavailableSingleIds, includeEmailPreview: true });
    if (!option?.preview) {
      reasonCounts.no_fresh_visible_card++;
      continue;
    }

    const score = Math.max(0, Math.min(100, Math.round(Number(option.score || 0))));
    const link = withBoostEmailTracking(`${SITE_BASE}/my-profile?email=${encodeURIComponent(single.email)}&token=${encodeURIComponent(single.questionnaireToken)}&tab=boost&boostMatch=${option.id}#boost-option-${option.id}`, "boost_opportunity");
    const firstName = single.firstName || "";
    const content = buildBoostOpportunityEmail({ firstName, score, link, recipientEmail: single.email, preview: option.preview });
    const didQueue = await queueLifecycleEmail(db, {
      email: single.email,
      firstName,
      journeyKey: `boost_opportunity_v1:${option.id}`,
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody,
      scheduledAt: now,
    });
    if (didQueue) queued++;
    else reasonCounts.duplicate_claim++;
  }
  const result = { scanned: members.length, examined, queued, createdOptions, reasonCounts };
  await db.update(lifecycleRunClaims).set({
    status: "completed",
    completedAt: Date.now(),
    resultJson: JSON.stringify(result),
  }).where(eq(lifecycleRunClaims.runKey, runKey));
  return result;
  } catch (error) {
    await db.update(lifecycleRunClaims).set({
      status: "failed",
      completedAt: Date.now(),
      resultJson: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
    }).where(eq(lifecycleRunClaims.runKey, runKey));
    throw error;
  }
}

export async function queuePostBoostPlusUpsell(input: {
  db: any;
  sender: any;
  requestId: number;
  now?: number;
}) {
  const now = input.now ?? Date.now();
  const sender = input.sender;
  if (!sender?.id || !sender?.email || !sender?.questionnaireToken) return false;
  const [activePlus] = await input.db.select({ id: plusPilotMembers.id })
    .from(plusPilotMembers)
    .where(and(
      eq(plusPilotMembers.singleId, sender.id),
      eq(plusPilotMembers.status, "active"),
      eq(plusPilotMembers.billingStatus, "active"),
    ))
    .limit(1);
  if (activePlus) return false;
  const journeyKey = `boost_plus_upsell_v1:${input.requestId}`;
  if (await hasRecentJourney(input.db, sender.email, journeyKey, now - 90 * DAY_MS)) return false;

  const firstName = sender.firstName || "";
  const link = `${SITE_BASE}/database-plus?email=${encodeURIComponent(sender.email)}&token=${encodeURIComponent(sender.questionnaireToken)}&utm_source=email&utm_medium=lifecycle&utm_campaign=boost_to_plus`;
  const subject = `${firstName}, שלחת Boost. רוצה יותר הזדמנויות בכל חודש?`;
  const bodyHtml = lifecycleTemplate({
    firstName,
    headline: "אחרי ה־Boost, יש מסלול שממשיך לעבוד איתך",
    bodyHtml: `<p>שלחת הצעת Boost בעצמך. אם התחושה של עוד אפשרויות ועוד שליטה מתאימה לך, Database Plus הוא השלב הבא.</p><div class="card"><p style="margin:0 0 8px"><strong>99 ₪ לחודש, בחיוב מתחדש עד לביטול</strong></p><p style="margin:0">לפחות שתי הצעות התאמה חדשות בכל חודש פעיל, Boost אחד נוסף ללא תשלום וקדימות בבדיקת הפרופיל והאפשרויות.</p></div><p>זהו מסלול המשך לחברי המאגר בלבד. אפשר לקרוא את כל התנאים ולהחליט בעמוד ההצטרפות.</p>`,
    ctaLabel: "לבדוק אם Database Plus מתאים לי",
    ctaUrl: link,
    recipientEmail: sender.email,
  });
  const queued = await queueLifecycleEmail(input.db, {
    email: sender.email,
    firstName,
    journeyKey,
    subject,
    htmlBody: bodyHtml,
    textBody: `${firstName}, אחרי שליחת ה־Boost אפשר להמשיך ל־Database Plus: לפחות שתי הצעות התאמה בחודש פעיל, Boost אחד נוסף וקדימות, ב־99 ₪ לחודש בחיוב מתחדש עד לביטול.\n\nלפרטים: ${link}\n\nהילית`,
    scheduledAt: now + 72 * 60 * 60 * 1000,
  });
  return queued;
}

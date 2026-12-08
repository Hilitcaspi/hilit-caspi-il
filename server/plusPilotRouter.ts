import { isPlusWednesdayOfferCohort, PLUS_WEDNESDAY_FIRST_CYCLE_TARGET } from "../shared/plusWednesdayOffer";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { crmTeamTasks, emailLog, matchBoostMemberships, matchBoostRequests, matches, plusCheckoutIntents, plusPaymentEvents, plusPilotMembers, singles } from "../drizzle/schema";
import { getDb } from "./db";
import { getPlusBoostCycle, isPlusBoostRequestInCycle } from "./matchBoostRouter";
import { sendEmail } from "./brevo";
import { zonedMidnightUtc } from "./dailyReportMetrics";
import { getMissingProfileFields } from "./matchmakingMetrics";
import { calculatePlusServiceProgress, plusDeliveryEvidenceSelection } from "./plusSubscription";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import { isPlusArchived } from "../shared/plusServiceCycle";
import { getPlusServiceDeparture } from "../shared/plusServiceDeparture";
import { hasPaidDatabaseMembership } from "../shared/plusDatabaseEligibility";
import { buildPlusServiceHistory, isPersonalProposalAssignedToMember } from "../shared/plusServiceHistory";
import { endPlusLocally } from "./plusLocalEnd";
import { PLUS_ENROLLMENT_POLICY } from "../shared/plusEnrollmentPolicy";
import { calculatePlusPilotCapacity, calculatePlusPilotCapacityBreakdown } from "./plusPilotCapacity";
import { loadPlusPilotCapacityRows } from "./plusPilotCapacityLoader";
import { recordPlusCancellation } from "./plusCancellation";
import { notifyPlusCancellation } from "./plusCancellationNotifications";
import { isPlusCancellationPending, loadPlusCancellationQueue } from "./plusCancellationQueue";
import {
  buildPlusCancellationTracking,
  confirmPlusProviderStopped,
  loadPlusCancellationTrackingEvidence,
} from "./plusCancellationTracking";
import { PLUS_CHECKOUT_PUBLICLY_AVAILABLE } from "./growPayment";
import {
  PLUS_HOLIDAY_LAUNCH_COHORT,
  PLUS_HOLIDAY_LAUNCH_EMAIL_JOURNEY,
  PLUS_HOLIDAY_LAUNCH_EXPIRES_AT,
  PLUS_HOLIDAY_LAUNCH_FIRST_CYCLE_TARGET,
  PLUS_HOLIDAY_LAUNCH_SMS_JOURNEY,
  PLUS_RELAUNCH_BONUS_WINDOW_MS,
  PLUS_RELAUNCH_COHORT,
  PLUS_RELAUNCH_EMAIL_JOURNEY,
  PLUS_RELAUNCH_GUIDE_VALUE_ILS,
  PLUS_RELAUNCH_SMS_JOURNEY,
  qualifiesForPlusHolidayLaunch,
  qualifiesForPlusRelaunchGuideBonus,
} from "./plusLaunchOffer";
import { publicProcedure, router, teamProcedure } from "./_core/trpc";

const PLUS_STATUSES = ["waitlist", "eligible", "invited", "active", "declined", "churned"] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

export function getIsraelCalendarMonthRange(now = Date.now()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date(now));
  const year = Number(parts.find(part => part.type === "year")?.value || 0);
  const month = Number(parts.find(part => part.type === "month")?.value || 0);
  const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
  const nextMonthDate = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  return {
    start: zonedMidnightUtc(startDate),
    end: zonedMidnightUtc(nextMonthDate),
    label: new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", month: "long", year: "numeric" }).format(new Date(now)),
  };
}

export function hasConfirmedProductionPlusPayment(events: Array<{ eventType: string; amountAgorot: number; providerTransactionId?: string | null }>) {
  return events.some(event => ["subscription_started", "payment_succeeded"].includes(event.eventType)
    && Number(event.amountAgorot || 0) >= 9900
    && Boolean(event.providerTransactionId));
}

export function calculatePlusBoostBenefit(member: any, requests: any[], now = Date.now()) {
  const cycle = getPlusBoostCycle(member, now);
  const cycleStart = cycle.cycleStart;
  const request = requests
    .filter(row => isPlusBoostRequestInCycle(row, cycle))
    .sort((a, b) => Number(b.requestedAt || 0) - Number(a.requestedAt || 0))[0];
  const active = member.status === "active" && member.billingStatus === "active";
  const deliveredAt = Number(request?.fulfilledAt || request?.matchProposedAt || 0) || null;
  const terminalWithoutDelivery = Boolean(
    request
    && !deliveredAt
    && ["rejected", "refunded", "cancelled"].includes(String(request.status || "")),
  );
  return {
    available: active && cycleStart > 0 && (!request || terminalWithoutDelivery),
    inProgress: active && Boolean(request) && !deliveredAt && !terminalWithoutDelivery,
    used: Boolean(deliveredAt),
    requestStatus: request?.status || null,
    requestedAt: request?.requestedAt || null,
    usedAt: deliveredAt,
  };
}

export function buildPlusHolidayLaunchTracking(
  member: { pilotCohort?: string | null; monthlyMatchTarget?: number | null },
  checkout: { utmCampaign?: string | null; utmSource?: string | null; utmMedium?: string | null; utmContent?: string | null; paidAt?: number | null } | null,
) {
  const entitled = member.pilotCohort === PLUS_HOLIDAY_LAUNCH_COHORT
    && Number(member.monthlyMatchTarget || 0) === PLUS_HOLIDAY_LAUNCH_FIRST_CYCLE_TARGET;
  return {
    entitled,
    attribution: checkout ? {
      campaign: checkout.utmCampaign || null,
      source: checkout.utmSource || null,
      medium: checkout.utmMedium || null,
      content: checkout.utmContent || null,
      paidAt: checkout.paidAt || null,
    } : null,
  };
}

export function assessPlusEligibility(single: any, memberMatches: any[], now = Date.now()) {
  const missingFields = getMissingProfileFields(single);
  const tenureDays = Math.max(0, Math.floor((now - Number(single.createdAt || now)) / DAY_MS));
  const activeMatch = memberMatches.some(match =>
    !match.returnedToPoolAt && (match.status === "proposed" || match.status === "matched"),
  );
  const positiveOutcome = memberMatches.some(match =>
    !match.returnedToPoolAt && ["continuing", "together", "relationship", "engaged", "married"].includes(match.matchDetailStatus || ""),
  );
  const potentialMatchesUnderReview = memberMatches.filter(match =>
    !match.returnedToPoolAt && match.status === "pending",
  ).length;

  let score = 0;
  const reasons: string[] = [];
  const blockers: string[] = [];
  if (single.isPaid && single.isActive) { score += 15; reasons.push("חברות פעילה במאגר"); }
  else blockers.push("הפרופיל אינו חבר פעיל בתשלום");
  if (missingFields.length === 0) { score += 35; reasons.push("פרופיל מלא ואיכותי"); }
  else blockers.push(`חסרים בפרופיל: ${missingFields.join(", ")}`);
  if (single.questionnaireCompletedAt) { score += 15; reasons.push("השאלון המדעי הושלם"); }
  if (single.photoUrl) { score += 10; reasons.push("תמונה מאושרת"); }
  if (tenureDays >= 14) { score += 10; reasons.push("לפחות 14 ימים במאגר"); }
  if (!positiveOutcome) score += 10;
  if (!activeMatch) score += 5;

  return {
    eligible: score >= 80 && blockers.length === 0 && !positiveOutcome,
    score,
    reasons,
    blockers,
    tenureDays,
    activeMatch,
    positiveOutcome,
    potentialMatchesUnderReview,
  };
}

async function getVerifiedSingle(email: string, token: string) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
  const [single] = await db.select().from(singles)
    .where(and(
      eq(singles.questionnaireToken, token),
      eq(singles.email, email.trim().toLowerCase()),
    ))
    .limit(1);
  if (!single) throw new TRPCError({ code: "NOT_FOUND", message: "הקישור האישי אינו תקין" });
  return { db, single };
}

async function getMemberMatches(db: any, singleId: number) {
  const memberMatches = await db.select({
    ...plusDeliveryEvidenceSelection,
    id: matches.id,
    singleAId: matches.singleAId,
    singleBId: matches.singleBId,
    proposedAt: matches.proposedAt,
    status: matches.status,
    matchDetailStatus: matches.matchDetailStatus,
    returnedToPoolAt: matches.returnedToPoolAt,
  }).from(matches).where(or(eq(matches.singleAId, singleId), eq(matches.singleBId, singleId)));
  const boostRows = await db.select({ matchId: matchBoostRequests.matchId }).from(matchBoostRequests);
  const boostMatchIds = new Set(boostRows.map((row: any) => Number(row.matchId || 0)).filter(Boolean));
  return memberMatches.map((match: any) => ({
    ...match,
    proposalSource: boostMatchIds.has(match.id) ? "boost" : "manual",
  }));
}

function assertAdmin(ctx: any) {
  if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
  if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
}

export const plusPilotRouter = router({
  getMyStatus: publicProcedure
    .input(z.object({ email: z.string().email(), token: z.string().min(16) }))
    .query(async ({ input }) => {
      const { db, single } = await getVerifiedSingle(input.email, input.token);
      const [pilot, memberMatches] = await Promise.all([
        db.select().from(plusPilotMembers).where(eq(plusPilotMembers.singleId, single.id)).limit(1),
        getMemberMatches(db, single.id),
      ]);
      const eligibility = assessPlusEligibility(single, memberMatches);
      const cancellationPending = await isPlusCancellationPending(db, pilot[0]);
      return {
        ...PLUS_ENROLLMENT_POLICY,
        cancellationPending,
        status: pilot[0]?.status || "none",
        pilot: pilot[0] || null,
        profile: {
          firstName: single.firstName,
          lastName: single.lastName,
          email: single.email,
          phone: single.phone,
        },
        databaseMembershipActive: hasPaidDatabaseMembership(single),
        eligibility,
        cycleProgress: pilot[0] ? calculatePlusServiceProgress(pilot[0], memberMatches) : null,
        launchOffer: pilot[0] && isPlusWednesdayOfferCohort(pilot[0].pilotCohort)
          ? { type: "wednesday_three_manual_proposals" as const, firstCycleTarget: PLUS_WEDNESDAY_FIRST_CYCLE_TARGET }
          : pilot[0] && qualifiesForPlusHolidayLaunch(pilot[0].pilotCohort)
          ? {
              type: "third_match" as const,
              firstCycleTarget: PLUS_HOLIDAY_LAUNCH_FIRST_CYCLE_TARGET,
              expiresAt: PLUS_HOLIDAY_LAUNCH_EXPIRES_AT,
            }
          : pilot[0] && qualifiesForPlusRelaunchGuideBonus(pilot[0].pilotCohort, pilot[0].invitedAt)
            ? {
                type: "guide" as const,
                guideIncluded: true,
                guideValueIls: PLUS_RELAUNCH_GUIDE_VALUE_ILS,
                expiresAt: Number(pilot[0].invitedAt || 0) + PLUS_RELAUNCH_BONUS_WINDOW_MS,
              }
            : null,
        paymentConfigured: PLUS_CHECKOUT_PUBLICLY_AVAILABLE,
        benefits: [
          "לפחות שתי הצעות התאמה חדשות שנבדקו ונשלחו בכל מחזור חיוב",
          "בוסט אלגוריתמי אחד כלול בכל מחזור, בנוסף לשתי ההצעות שנבדקו ידנית",
          "קדימות באיתור ובבדיקה ידנית של מועמדים מתאימים",
          "שירות לקוחות Plus בעדיפות דרך המספר העסקי",
          "אפשרות לחשיפה בסושיאל רק לאחר אישור מפורש של הטקסט והתמונה",
        ],
      };
    }),

  joinWaitlist: publicProcedure
    .input(z.object({ email: z.string().email(), token: z.string().min(16), source: z.string().max(100).default("personal_area") }))
    .mutation(async ({ input }) => {
      const { db, single } = await getVerifiedSingle(input.email, input.token);
      const now = Date.now();
      const [existing] = await db.select().from(plusPilotMembers)
        .where(eq(plusPilotMembers.singleId, single.id)).limit(1);
      if (existing) {
        await db.update(plusPilotMembers).set({ lastEngagedAt: now, updatedAt: now })
          .where(eq(plusPilotMembers.id, existing.id));
        return { success: true, status: existing.status, alreadyRegistered: true };
      }
      const memberMatches = await getMemberMatches(db, single.id);
      const eligibility = assessPlusEligibility(single, memberMatches, now);
      const status = eligibility.eligible ? "eligible" : "waitlist";
      await db.insert(plusPilotMembers).values({
        singleId: single.id,
        status,
        eligibilityScore: eligibility.score,
        eligibilityReasons: JSON.stringify({ reasons: eligibility.reasons, blockers: eligibility.blockers }),
        source: input.source,
        waitlistedAt: now,
        lastEngagedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      return { success: true, status, alreadyRegistered: false };
    }),

  updateSocialExposureConsent: publicProcedure
    .input(z.object({
      email: z.string().email(),
      token: z.string().min(16),
      consent: z.enum(["declined", "approved"]),
      photoApproved: z.boolean().default(false),
      copyApproved: z.boolean().default(false),
      approvedText: z.string().max(1500).optional(),
    }))
    .mutation(async ({ input }) => {
      const { db, single } = await getVerifiedSingle(input.email, input.token);
      const [member] = await db.select().from(plusPilotMembers)
        .where(eq(plusPilotMembers.singleId, single.id)).limit(1);
      if (!member) throw new TRPCError({ code: "NOT_FOUND", message: "יש להצטרף תחילה לרשימת Plus" });
      if (input.consent === "approved" && (!input.photoApproved || !input.copyApproved || !input.approvedText?.trim())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "פרסום דורש אישור נפרד לתמונה ולטקסט שאושר" });
      }
      const now = Date.now();
      await db.update(plusPilotMembers).set({
        socialExposureConsent: input.consent,
        socialConsentAt: now,
        socialPhotoApproved: input.consent === "approved" && input.photoApproved,
        socialCopyApproved: input.consent === "approved" && input.copyApproved,
        socialApprovedText: input.consent === "approved" ? input.approvedText?.trim() : null,
        updatedAt: now,
      }).where(eq(plusPilotMembers.id, member.id));
      return { success: true };
    }),

  requestCancellation: publicProcedure
    .input(z.object({
      email: z.string().email(),
      token: z.string().min(16),
      reason: z.string().max(500).optional(),
    }))
    .mutation(async ({ input }) => {
      const { db, single } = await getVerifiedSingle(input.email, input.token);
      const request = await recordPlusCancellation(db, single.id);
      if (request.firstRequest) {
        // Intake is committed before any notification. Repeated clicks do not re-send.
        await notifyPlusCancellation(db, request.requestKey);
        if (single.email) {
          try {
            await sendEmail({
              to: { email: single.email, name: single.firstName },
              subject: "בקשת ביטול Database Plus התקבלה",
              htmlContent: `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:620px;margin:auto;padding:28px;color:#292552"><h2 style="color:#191265">בקשת הביטול התקבלה</h2><p style="line-height:1.8">בקשת עצירת החידוש נקלטה והועברה לטיפול בעצירת הוראת הקבע אצל ספק התשלום. אישור זה הוא אישור קליטת הבקשה, ולא אישור שהחיוב כבר הופסק.</p><p style="line-height:1.8">החברות הרגילה שלך במאגר נשארת ללא שינוי.</p></div>`,
            });
          } catch { console.warn("[PlusCancellation] Confirmation unavailable; request remains queued."); }
        }
      }
      return { success: true, accessUntil: request.accessUntil, cancellationPending: true, providerChanged: false };
    }),

  adminOverview: teamProcedure.query(async ({ ctx }) => {
    assertAdmin(ctx);
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    const rows = await db.select({
      pilot: plusPilotMembers,
      single: {
        id: singles.id,
        firstName: singles.firstName,
        lastName: singles.lastName,
        email: singles.email,
        phone: singles.phone,
        gender: singles.gender,
        age: singles.age,
        city: singles.city,
        photoUrl: singles.photoUrl,
        isCoachingClient: singles.isCoachingClient,
        isNotBasic: singles.isNotBasic,
        isMatchingDifficult: singles.isMatchingDifficult,
        matchingDifficultyNote: singles.matchingDifficultyNote,
      },
    }).from(plusPilotMembers)
      .innerJoin(singles, eq(plusPilotMembers.singleId, singles.id))
      .orderBy(desc(plusPilotMembers.updatedAt));
    const [cancellationQueue, cancellationEvidence] = await Promise.all([
      loadPlusCancellationQueue(db, rows),
      loadPlusCancellationTrackingEvidence(db),
    ]);
    const cancellationPendingIds = new Set(cancellationQueue.map(row => row.plusMemberId));

    const [allMatches, boostRows, boostMembershipRows, paymentRows, matchSingles, pendingPaidProfiles, relaunchLogs, checkoutAttributionRows, holidayLaunchLogs] = await Promise.all([
      db.select({
        ...plusDeliveryEvidenceSelection,
        id: matches.id,
        singleAId: matches.singleAId,
        singleBId: matches.singleBId,
        proposedAt: matches.proposedAt,
        status: matches.status,
        matchDetailStatus: matches.matchDetailStatus,
        score: matches.score,
        returnedToPoolAt: matches.returnedToPoolAt,
      }).from(matches),
      db.select({
        matchId: matchBoostRequests.matchId,
        singleId: matchBoostRequests.singleId,
        source: matchBoostRequests.source,
        status: matchBoostRequests.status,
        plusBillingCycleStartedAt: matchBoostRequests.plusBillingCycleStartedAt,
        requestedAt: matchBoostRequests.requestedAt,
        fulfilledAt: matchBoostRequests.fulfilledAt,
        decidedAt: matchBoostRequests.decidedAt,
        decisionReason: matchBoostRequests.decisionReason,
      }).from(matchBoostRequests),
      db.select({
        singleId: matchBoostMemberships.singleId,
        status: matchBoostMemberships.status,
        source: matchBoostMemberships.source,
        eligibleAt: matchBoostMemberships.eligibleAt,
      }).from(matchBoostMemberships),
      db.select({
        plusMemberId: plusPaymentEvents.plusMemberId,
        eventType: plusPaymentEvents.eventType,
        amountAgorot: plusPaymentEvents.amountAgorot,
        providerTransactionId: plusPaymentEvents.providerTransactionId,
      }).from(plusPaymentEvents),
      db.select({
        id: singles.id,
        firstName: singles.firstName,
        lastName: singles.lastName,
        isCoachingClient: singles.isCoachingClient,
        isNotBasic: singles.isNotBasic,
        isMatchingDifficult: singles.isMatchingDifficult,
        matchingDifficultyNote: singles.matchingDifficultyNote,
      }).from(singles),
      db.select({
        id: plusCheckoutIntents.id,
        fullName: plusCheckoutIntents.fullName,
        email: plusCheckoutIntents.email,
        phone: plusCheckoutIntents.phone,
        amountAgorot: plusCheckoutIntents.amountAgorot,
        paidAt: plusCheckoutIntents.paidAt,
        singleId: plusCheckoutIntents.singleId,
      }).from(plusCheckoutIntents).where(eq(plusCheckoutIntents.status, "paid_pending_profile")),
      db.select({
        recipientEmail: emailLog.recipientEmail,
        journeyKey: emailLog.journeyKey,
        status: emailLog.status,
        openedAt: emailLog.openedAt,
        clickedAt: emailLog.clickedAt,
      }).from(emailLog).where(inArray(emailLog.journeyKey, [PLUS_RELAUNCH_EMAIL_JOURNEY, PLUS_RELAUNCH_SMS_JOURNEY])),
      db.select({
        id: plusCheckoutIntents.id,
        email: plusCheckoutIntents.email,
        singleId: plusCheckoutIntents.singleId,
        plusMemberId: plusCheckoutIntents.plusMemberId,
        utmSource: plusCheckoutIntents.utmSource,
        utmMedium: plusCheckoutIntents.utmMedium,
        utmCampaign: plusCheckoutIntents.utmCampaign,
        utmContent: plusCheckoutIntents.utmContent,
        paidAt: plusCheckoutIntents.paidAt,
        updatedAt: plusCheckoutIntents.updatedAt,
      }).from(plusCheckoutIntents).orderBy(desc(plusCheckoutIntents.updatedAt)),
      db.select({
        recipientEmail: emailLog.recipientEmail,
        journeyKey: emailLog.journeyKey,
        status: emailLog.status,
        openedAt: emailLog.openedAt,
        clickedAt: emailLog.clickedAt,
      }).from(emailLog).where(inArray(emailLog.journeyKey, [PLUS_HOLIDAY_LAUNCH_EMAIL_JOURNEY, PLUS_HOLIDAY_LAUNCH_SMS_JOURNEY])),
    ]);
    const matchById = new Map(allMatches.map(match => [match.id, match]));
    const boostMatchIds = new Set(boostRows
      .map(row => Number(row.matchId || 0))
      .filter(Boolean));
    const countableMatches = allMatches.map(match => ({
      ...match,
      proposalSource: boostMatchIds.has(match.id) ? "boost" : "manual",
    }));
    const monthRange = getIsraelCalendarMonthRange();
    const singleById = new Map(matchSingles.map(single => [single.id, single]));
    const membershipBySingleId = new Map(boostMembershipRows.map(membership => [membership.singleId, membership]));
    const checkoutByMemberId = new Map<number, typeof checkoutAttributionRows[number]>();
    const checkoutBySingleId = new Map<number, typeof checkoutAttributionRows[number]>();
    for (const checkout of checkoutAttributionRows) {
      if (checkout.plusMemberId && !checkoutByMemberId.has(checkout.plusMemberId)) checkoutByMemberId.set(checkout.plusMemberId, checkout);
      if (checkout.singleId && !checkoutBySingleId.has(checkout.singleId)) checkoutBySingleId.set(checkout.singleId, checkout);
    }
    const overviewNow = Date.now();
    const enrichedRows = rows.map(row => {
      const memberMatches = countableMatches.filter(match => match.singleAId === row.single.id || match.singleBId === row.single.id);
      const plusServiceMatches = memberMatches.filter(match => !isPersonalProposalAssignedToMember(row.single.id, match));
      const cycleProgress = calculatePlusServiceProgress(row.pilot, memberMatches, overviewNow);
      const cancellation = cancellationQueue.find(request => request.plusMemberId === row.pilot.id);
      const lastManualProposalAt = plusServiceMatches.filter(match => match.proposalSource !== "boost" && wasMatchProposalSent(match)
        && Number(match.proposedAt || 0) >= cycleProgress.cycleStart && Number(match.proposedAt || 0) < cycleProgress.cycleEnd)
        .reduce((latest, match) => Math.max(latest, Number(match.proposedAt || 0)), 0);
      const serviceDeparture = getPlusServiceDeparture(row.pilot, cycleProgress,
        { pending: Boolean(cancellation), requestedAt: cancellation?.requestedAt, lastManualProposalAt }, overviewNow);
      const serviceHistory = buildPlusServiceHistory(row.pilot, memberMatches, overviewNow);
      const memberMatchById = new Map(memberMatches.map(match => [match.id, match]));
      const historicalServicePeriods = serviceHistory.periods.map(period => ({
        ...period,
        manualProposals: period.manualProposals.map(proposal => {
          const match = memberMatchById.get(proposal.id);
          const otherId = match?.singleAId === row.single.id ? match.singleBId : match?.singleAId;
          const other = otherId ? singleById.get(otherId) : null;
          return {
            ...proposal,
            status: match?.status || null,
            matchDetailStatus: match?.matchDetailStatus || null,
            other: other ? {
              id: other.id,
              firstName: other.firstName,
              lastName: other.lastName,
              isCoachingClient: other.isCoachingClient,
              isNotBasic: other.isNotBasic,
              isMatchingDifficult: other.isMatchingDifficult,
              matchingDifficultyNote: other.matchingDifficultyNote,
            } : null,
          };
        }),
      }));
      const cycleMatches = plusServiceMatches
        .filter(match => wasMatchProposalSent(match) && Number(match.proposedAt || 0) >= cycleProgress.cycleStart && Number(match.proposedAt || 0) < cycleProgress.cycleEnd)
        .sort((a, b) => Number(b.proposedAt || 0) - Number(a.proposedAt || 0))
        .map(match => {
          const otherId = match.singleAId === row.single.id ? match.singleBId : match.singleAId;
          const other = singleById.get(otherId);
          return {
            id: match.id,
            proposedAt: match.proposedAt,
            status: match.status,
            matchDetailStatus: match.matchDetailStatus,
            returnedToPoolAt: match.returnedToPoolAt,
            score: match.score,
            source: match.proposalSource,
            other: other ? {
              id: other.id,
              firstName: other.firstName,
              lastName: other.lastName,
              isCoachingClient: other.isCoachingClient,
              isNotBasic: other.isNotBasic,
              isMatchingDifficult: other.isMatchingDifficult,
              matchingDifficultyNote: other.matchingDifficultyNote,
            } : null,
          };
        });
      const monthMatches = plusServiceMatches
        .filter(match => Number(match.proposedAt || 0) >= monthRange.start && Number(match.proposedAt || 0) < monthRange.end && wasMatchProposalSent(match))
        .sort((a, b) => Number(b.proposedAt || 0) - Number(a.proposedAt || 0))
        .map(match => {
          const otherId = match.singleAId === row.single.id ? match.singleBId : match.singleAId;
          const other = singleById.get(otherId);
          return {
            id: match.id,
            proposedAt: match.proposedAt,
            status: match.status,
            matchDetailStatus: match.matchDetailStatus,
            score: match.score,
            source: match.proposalSource,
            other: other ? {
              id: other.id,
              firstName: other.firstName,
              lastName: other.lastName,
              isCoachingClient: other.isCoachingClient,
              isNotBasic: other.isNotBasic,
              isMatchingDifficult: other.isMatchingDifficult,
              matchingDifficultyNote: other.matchingDifficultyNote,
            } : null,
          };
        });
      const memberBoostRequests = boostRows.filter(request => request.singleId === row.single.id);
      const memberBoostRequestsWithDelivery = memberBoostRequests.map(request => ({
        ...request,
        matchProposedAt: matchById.get(Number(request.matchId || 0))?.proposedAt || null,
      }));
      const paymentEvents = paymentRows.filter(event => event.plusMemberId === row.pilot.id);
      const checkoutAttribution = checkoutByMemberId.get(row.pilot.id) || checkoutBySingleId.get(row.single.id) || null;
      const holidayLaunchTracking = buildPlusHolidayLaunchTracking(row.pilot, checkoutAttribution);
      return {
        ...row,
        cancellationPending: cancellationPendingIds.has(row.pilot.id),
        archived: isPlusArchived(row.pilot) || serviceDeparture.state === "archived",
        serviceDeparture,
        lastManualProposalAt,
        confirmedPayment: hasConfirmedProductionPlusPayment(paymentEvents),
        paymentRecorded: paymentEvents.length > 0,
        cycleProgress,
        cycleMatches,
        cycleMatchCount: cycleMatches.filter(match => match.source !== "boost").length,
        serviceHistory: {
          ...serviceHistory,
          periods: historicalServicePeriods,
        },
        monthMatches,
        monthMatchCount: monthMatches.filter(match => match.source !== "boost").length,
        monthLabel: monthRange.label,
        boostMembership: membershipBySingleId.get(row.single.id) || null,
        boostBenefit: calculatePlusBoostBenefit(row.pilot, memberBoostRequestsWithDelivery),
        holidayLaunchEntitlement: holidayLaunchTracking.entitled && cycleProgress.cycleIndex === 0,
        wednesdayOfferEntitlement: isPlusWednesdayOfferCohort(row.pilot.pilotCohort) && cycleProgress.cycleIndex === 0,
        launchAttribution: holidayLaunchTracking.attribution,
      };
    });
    const { tracking: cancellationTracking, summary: cancellationSummary } = buildPlusCancellationTracking(
      enrichedRows,
      cancellationEvidence.requests,
      cancellationEvidence.tasks,
      new Map(enrichedRows.map(row => [row.pilot.id, {
        cycleStart: row.cycleProgress.cycleStart,
        cycleEnd: row.cycleProgress.cycleEnd,
        target: row.cycleProgress.target,
        delivered: row.cycleProgress.delivered,
        remaining: row.cycleProgress.remaining,
        lastManualProposalAt: row.lastManualProposalAt,
      }])),
      overviewNow,
    );
    const counts = Object.fromEntries(PLUS_STATUSES.map(status => [status, enrichedRows.filter(row =>
      status === "churned" ? row.archived : row.pilot.status === status && !row.archived).length]));
    const invitedBase = counts.invited + counts.active + counts.declined + counts.churned;
    const activatedBase = counts.active + counts.churned;
    const commitment = {
      met: enrichedRows.filter(row => row.pilot.status === "active" && !row.archived && row.cycleProgress.delivered >= row.cycleProgress.target).length,
      atRisk: enrichedRows.filter(row => row.pilot.status === "active" && !row.archived && row.cycleProgress.state === "red").length,
      inProgress: enrichedRows.filter(row => row.pilot.status === "active" && !row.archived && row.cycleProgress.delivered < row.cycleProgress.target && row.cycleProgress.state !== "red").length,
    };
    const capacityRows = await loadPlusPilotCapacityRows(db, { rows, requests: cancellationEvidence.requests });
    const capacity = calculatePlusPilotCapacity(capacityRows, overviewNow);
    const capacityBreakdown = calculatePlusPilotCapacityBreakdown(capacityRows, overviewNow);
    const relaunchMembers = rows.filter(row => row.pilot.pilotCohort === PLUS_RELAUNCH_COHORT);
    const relaunchSmsRecipients = new Set(relaunchLogs
      .filter(row => row.journeyKey === PLUS_RELAUNCH_SMS_JOURNEY)
      .map(row => row.recipientEmail.toLowerCase()));
    const relaunchStats = {
      cohort: relaunchMembers.length,
      invited: relaunchMembers.filter(row => row.pilot.status === "invited").length,
      active: relaunchMembers.filter(row => row.pilot.status === "active").length,
      emailSent: relaunchLogs.filter(row => row.journeyKey === PLUS_RELAUNCH_EMAIL_JOURNEY && row.status === "sent").length,
      emailFailed: relaunchLogs.filter(row => row.journeyKey === PLUS_RELAUNCH_EMAIL_JOURNEY && row.status === "failed").length,
      smsSent: relaunchLogs.filter(row => row.journeyKey === PLUS_RELAUNCH_SMS_JOURNEY && row.status === "sent").length,
      smsFailed: relaunchLogs.filter(row => row.journeyKey === PLUS_RELAUNCH_SMS_JOURNEY && row.status === "failed").length,
      noMobile: relaunchMembers.filter(row => !relaunchSmsRecipients.has(String(row.single.email || "").toLowerCase())).length,
      uniqueOpened: new Set(relaunchLogs.filter(row => row.journeyKey === PLUS_RELAUNCH_EMAIL_JOURNEY && row.openedAt).map(row => row.recipientEmail.toLowerCase())).size,
      uniqueClicked: new Set(relaunchLogs.filter(row => row.journeyKey === PLUS_RELAUNCH_EMAIL_JOURNEY && row.clickedAt).map(row => row.recipientEmail.toLowerCase())).size,
    };
    const holidayLaunchMembers = enrichedRows.filter(row => row.pilot.pilotCohort === PLUS_HOLIDAY_LAUNCH_COHORT);
    const holidayLaunchStats = {
      cohort: holidayLaunchMembers.length,
      invited: holidayLaunchMembers.filter(row => row.pilot.status === "invited").length,
      active: holidayLaunchMembers.filter(row => row.pilot.status === "active").length,
      entitledToThirdMatch: holidayLaunchMembers.filter(row => row.holidayLaunchEntitlement).length,
      emailSent: holidayLaunchLogs.filter(row => row.journeyKey === PLUS_HOLIDAY_LAUNCH_EMAIL_JOURNEY && row.status === "sent").length,
      smsSent: holidayLaunchLogs.filter(row => row.journeyKey === PLUS_HOLIDAY_LAUNCH_SMS_JOURNEY && row.status === "sent").length,
      emailOpened: new Set(holidayLaunchLogs.filter(row => row.journeyKey === PLUS_HOLIDAY_LAUNCH_EMAIL_JOURNEY && row.openedAt).map(row => row.recipientEmail.toLowerCase())).size,
      emailClicked: new Set(holidayLaunchLogs.filter(row => row.journeyKey === PLUS_HOLIDAY_LAUNCH_EMAIL_JOURNEY && row.clickedAt).map(row => row.recipientEmail.toLowerCase())).size,
      fromEmail: holidayLaunchMembers.filter(row => row.launchAttribution?.source === "email").length,
      fromSms: holidayLaunchMembers.filter(row => row.launchAttribution?.source === "sms").length,
    };
    return {
      counts,
      cancellationQueue,
      cancellationTracking,
      cancellationSummary,
      commitment,
      serviceNeeds: { members: enrichedRows.filter(row => !row.archived && row.cycleProgress.needsMatches).length, proposals: enrichedRows.filter(row => !row.archived && row.cycleProgress.needsMatches).reduce((sum, row) => sum + row.cycleProgress.remaining, 0) },
      capacity,
      capacityBreakdown,
      relaunchStats,
      holidayLaunchStats,
      waitlistToInviteRate: rows.length > 0 ? Math.round(invitedBase / rows.length * 100) : 0,
      inviteToActiveRate: invitedBase > 0 ? Math.round((counts.active + counts.churned) / invitedBase * 100) : 0,
      retentionRate: activatedBase > 0 ? Math.round(counts.active / activatedBase * 100) : 0,
      monthLabel: monthRange.label,
      pendingPaidProfiles,
      rows: enrichedRows,
    };
  }),

  adminUpdateStatus: teamProcedure
    .input(z.object({
      id: z.number().int().positive(),
      status: z.enum(PLUS_STATUSES),
      pilotCohort: z.string().max(100).optional(),
      pilotPriceAgorot: z.number().int().min(0).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      assertAdmin(ctx);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const now = Date.now();
      const [member] = await db.select({
        pilot: plusPilotMembers,
        single: {
          firstName: singles.firstName,
          email: singles.email,
          questionnaireToken: singles.questionnaireToken,
          gender: singles.gender,
        },
      }).from(plusPilotMembers)
        .innerJoin(singles, eq(plusPilotMembers.singleId, singles.id))
        .where(eq(plusPilotMembers.id, input.id))
        .limit(1);
      if (!member) throw new TRPCError({ code: "NOT_FOUND", message: "חבר/ת הפיילוט לא נמצא/ה" });

      if (input.status === "active") {
        const paymentEvents = await db.select({
          eventType: plusPaymentEvents.eventType,
          amountAgorot: plusPaymentEvents.amountAgorot,
          providerTransactionId: plusPaymentEvents.providerTransactionId,
        }).from(plusPaymentEvents).where(eq(plusPaymentEvents.plusMemberId, member.pilot.id));
        if (member.pilot.billingStatus !== "active" || !hasConfirmedProductionPlusPayment(paymentEvents)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "אפשר להפעיל Plus רק לאחר תשלום Production מאושר של 99 ₪" });
        }
      }

      // Gender is a profile guard, not an enrollment quota. No cohort query is needed.
      if ((input.status === "invited" || input.status === "active")
        && member.single.gender !== "female" && member.single.gender !== "male") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "יש לעדכן מגדר בפרופיל לפני הזמנה או הפעלה של Plus" });
      }

      await db.update(plusPilotMembers).set({
        status: input.status,
        pilotCohort: input.pilotCohort,
        pilotPriceAgorot: input.pilotPriceAgorot,
        invitedAt: input.status === "invited" ? now : undefined,
        activatedAt: input.status === "active" ? now : undefined,
        endedAt: input.status === "declined" || input.status === "churned" ? now : undefined,
        updatedAt: now,
      }).where(eq(plusPilotMembers.id, input.id));

      if (PLUS_CHECKOUT_PUBLICLY_AVAILABLE && input.status === "invited" && member.single.email && member.single.questionnaireToken) {
        const personalUrl = `https://hilitcaspi.com/database-plus?email=${encodeURIComponent(member.single.email)}&token=${encodeURIComponent(member.single.questionnaireToken)}`;
        try {
          await sendEmail({
            to: { email: member.single.email, name: member.single.firstName },
            subject: "הזמנה אישית ל־Database Plus — יותר קדימות, יותר הזדמנויות",
            htmlContent: `
              <div dir="rtl" style="font-family:Arial,sans-serif;max-width:620px;margin:auto;background:#fff;color:#292552;padding:28px;border-radius:18px">
                <p style="font-size:12px;font-weight:bold;color:#9a7e15">מסלול אישי עם יותר הזדמנויות להכיר</p>
                <h2 style="color:#191265">היי ${member.single.firstName}, יש לך הזמנה ל־Database Plus</h2>
                <p style="line-height:1.8">Plus מוסיף עבודה יזומה וקדימות סביב הפרופיל שלך: לפחות <strong>שתי הצעות התאמה חדשות שנבדקו ונשלחו בכל מחזור חיוב</strong>, ובנוסף <strong>בוסט אלגוריתמי אחד כלול בכל מחזור</strong>, קדימות בבדיקה האנושית, שירות לקוחות בעדיפות ואפשרות לחשיפה בסושיאל רק לאחר אישור מפורש.</p>
                <p style="line-height:1.8"><strong>99 ש״ח לחודש</strong>, ללא צורך ברכישה קודמת של המאגר ועם אפשרות ביטול בכל עת.</p>
                <p style="line-height:1.8;font-size:13px;color:#666"><strong>חשוב:</strong> ההבטחה היא להצעות שנבדקו ונשלחו. אישור הדדי, דייט או זוגיות תלויים גם בצד השני ואינם מובטחים.</p>
                <p style="text-align:center;margin:28px 0"><a href="${personalUrl}" style="display:inline-block;background:#191265;color:#ffe27c;text-decoration:none;padding:14px 24px;border-radius:12px;font-weight:bold">לפרטים ולהצטרפות</a></p>
                <p style="font-size:12px;color:#777;line-height:1.7">לא יתבצע חיוב ללא אישור תנאי המנוי ומסך התשלום.</p>
              </div>`,
          });
        } catch (error) {
          console.error("[PlusPilot] Failed to send invitation email", error);
        }
      }
      return { success: true };
    }),

  adminEndMembership: teamProcedure
    .input(z.object({ id: z.number().int().positive(), providerStoppedConfirmed: z.literal(true) }))
    .mutation(async ({ ctx, input }) => {
      assertAdmin(ctx);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const actor = ctx.user?.email || ctx.user?.openId || ctx.teamMember?.email || ctx.teamMember?.name;
      return endPlusLocally(db, input.id, Date.now(), actor || undefined);
    }),

  adminConfirmProviderStopped: teamProcedure
    .input(z.object({ id: z.number().int().positive(), confirmed: z.literal(true) }))
    .mutation(async ({ ctx, input }) => {
      assertAdmin(ctx);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const actor = ctx.user?.email || ctx.user?.openId || ctx.teamMember?.email || ctx.teamMember?.name;
      if (!actor) throw new TRPCError({ code: "FORBIDDEN" });
      return confirmPlusProviderStopped(db, input.id, actor);
    }),

  adminUpdateSubscription: teamProcedure
    .input(z.object({
      id: z.number().int().positive(),
      billingStatus: z.enum(["not_configured", "pending", "active", "past_due", "cancelled", "ended"]),
      billingCycleStartedAt: z.number().int().positive().nullable().optional(),
      billingCycleEndsAt: z.number().int().positive().nullable().optional(),
      nextBillingAt: z.number().int().positive().nullable().optional(),
      premiumSupportEnabled: z.boolean().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      assertAdmin(ctx);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const now = Date.now();
      const updates: Record<string, unknown> = {
        billingStatus: input.billingStatus,
        billingCycleStartedAt: input.billingCycleStartedAt,
        billingCycleEndsAt: input.billingCycleEndsAt,
        nextBillingAt: input.nextBillingAt,
        premiumSupportEnabled: input.premiumSupportEnabled,
        cancelledAt: input.billingStatus === "cancelled" ? now : undefined,
        updatedAt: now,
      };
      await db.update(plusPilotMembers).set(updates).where(eq(plusPilotMembers.id, input.id));
      return { success: true };
    }),
});

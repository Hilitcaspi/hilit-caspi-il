import { and, eq, isNull } from "drizzle-orm";
import { matches } from "../drizzle/schema";
import type { getDb } from "./db";
import { sendSMS } from "./vibrate";
import { matchDeliveryEventKey, recordMatchDelivery } from "./matchDeliveryLog";
import { getMatchSmsLinkPreference } from "./matchSmsPreferences";
import { buildMatchSmsResponseLink } from "./matchSmsResponseLink";
import { getMatchSmsOnlyPreference, isSmsOnlyForProposal, MATCH_SMS_ONLY } from "./matchProposalEmail";

type AppDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type MatchSide = "A" | "B";
export type BoostRecipientRole = "sender" | "recipient";
type SmsSender = (phone: string, message: string) => Promise<boolean>;
type ProposalEmailResult = { success: boolean; messageId?: string; skipped?: boolean; error?: string };

/** Brevo's local blocklist returns success with "blocked", not provider acceptance. */
export function isBoostProposalEmailAccepted(result?: ProposalEmailResult): boolean {
  return result?.success === true && result.messageId !== "blocked";
}

export type MatchSmsRecipient = {
  side: MatchSide;
  singleId?: number;
  phone?: string | null;
  firstName: string;
  matchFirstName: string;
  isActive?: boolean | null;
  isSeed?: boolean | null;
};

function canReceiveMatchSms(recipient: Omit<MatchSmsRecipient, "side">): recipient is Omit<MatchSmsRecipient, "side"> & { phone: string } {
  return Boolean(recipient.phone && recipient.isActive !== false && recipient.isSeed !== true);
}

export function buildInitialMatchSmsMessage(
  firstName: string,
  matchFirstName: string,
  score: number,
  proposalSource: "manual" | "boost" = "manual",
  boostRole: BoostRecipientRole = "recipient",
  responseLink?: string | null,
  smsOnly = false,
): string {
  if (responseLink) {
    if (proposalSource === "boost") {
      const introduction = boostRole === "sender"
        ? `בקשת ה־Boost שלך עם ${score}% התאמה נשלחה לשני הצדדים. השליחה והתשלום אינם אישור להתאמה.`
        : smsOnly
          ? `נשלחה אליך התאמת Boost עם ${score}% התאמה. זו הצעה אלגוריתמית שלא נבחרה אישית על ידי הילית.`
          : `נשלחה אליך התאמת Boost עם ${score}% התאמה. זו הצעה אלגוריתמית שלא נבחרה אישית על ידי הילית. התאמת ה־Boost ממתינה לך במייל; כדאי לבדוק גם בספאם ובתיקיית השיווק.`;
      return `היי ${firstName}, ${introduction} לצפייה ולהחלטה אישית: ${responseLink} פתיחת הקישור אינה אישור להתאמה. הילית כספי`;
    }
    return `היי ${firstName}, בחרתי עבורך התאמה של ${score}%. ${matchFirstName} מחכה לתשובתך. לצפייה ולהחלטה אישית: ${responseLink} פתיחת הקישור אינה אישור להתאמה. הילית`;
  }
  if (proposalSource === "boost") {
    if (boostRole === "sender") {
      return `היי ${firstName}, בקשת ה־Boost שלך עם ${score}% התאמה נשלחה לשני הצדדים. השליחה והתשלום אינם אישור להתאמה. התמונה, הפרטים וכפתורי האישור מחכים במייל. הילית כספי`;
    }
    return `היי ${firstName}, נשלחה אליך התאמת Boost עם ${score}% התאמה. זו הצעה אלגוריתמית שלא נבחרה אישית על ידי הילית. התאמת ה־Boost ממתינה לך במייל עם הפרטים וכפתורי האישור; כדאי לבדוק גם בספאם ובתיקיית השיווק. הילית כספי`;
  }
  return `היי ${firstName}, שלחתי לך במייל התאמה של ${score}% שבחרתי עבורך. ${matchFirstName} מחכה לתשובתך. כדאי לבדוק גם בספאם ובתיקיית השיווק ולאשר או לדחות דרך המייל. הילית`;
}

export function buildMatchFollowUpSmsMessage(firstName: string, proposalSource: "regular" | "boost"): string {
  const matchLabel = proposalSource === "boost" ? "התאמת ה־Boost" : "ההתאמה";
  return `היי ${firstName}, ${matchLabel} שנשלחה אליך עדיין ממתינה לתשובה. הפרטים וכפתורי האישור נמצאים במייל; כדאי לבדוק גם בספאם ובתיקיית השיווק. הילית כספי`;
}

export function buildMatchExpiredSmsMessage(firstName: string): string {
  return `היי ${firstName}, תוקף הצעת ההתאמה האחרונה הסתיים לפני שהתקבלה תשובתך. בהצעה הבאה חשוב להשיב לפני סיום התוקף. הילית כספי`;
}

export function didClaimMatchSms(result: unknown): boolean {
  const header = Array.isArray(result) ? result[0] : result;
  return Number((header as { affectedRows?: number } | undefined)?.affectedRows ?? 0) > 0;
}

export async function sendInitialMatchSmsOnce(
  db: AppDb,
  input: {
    matchId: number;
    score: number;
    recipientA: Omit<MatchSmsRecipient, "side">;
    recipientB: Omit<MatchSmsRecipient, "side">;
    proposalSource?: "manual" | "boost";
    boostSenderSide?: MatchSide;
    // Only the non-requesting side is gated. Missing/failed/suppressed email
    // results must not trigger a recipient SMS claiming a proposal is in email.
    boostEmailResults?: Partial<Record<MatchSide, ProposalEmailResult>>;
    proposalEmailResults?: Partial<Record<MatchSide, ProposalEmailResult>>;
  },
  sender: SmsSender = sendSMS,
) {
  try {
    // waSentAt is the existing production idempotency column. It is retained for
    // backwards-compatible schema use, but now claims the initial SMS delivery.
    const claimResult = await db.update(matches)
      .set({ waSentAt: Date.now() })
      .where(and(eq(matches.id, input.matchId), isNull(matches.waSentAt)));
    if (!didClaimMatchSms(claimResult)) {
      console.log(`[MatchSms] Skipping match ${input.matchId}; initial SMS already claimed`);
      return { skipped: true, sentA: false, sentB: false };
    }

    const needsDirectLink = (side: MatchSide) => {
      const result = input.proposalEmailResults?.[side] || input.boostEmailResults?.[side];
      return result?.skipped === true && result.error === MATCH_SMS_ONLY;
    };
    const eligibleForSide = (side: MatchSide, recipient: Omit<MatchSmsRecipient, "side">) =>
      canReceiveMatchSms(recipient) && (input.proposalSource !== "boost"
        || side === input.boostSenderSide
        || isBoostProposalEmailAccepted(input.boostEmailResults?.[side])
        || needsDirectLink(side));
    const eligibleA = eligibleForSide("A", input.recipientA);
    const eligibleB = eligibleForSide("B", input.recipientB);

    const [preferenceA, preferenceB] = await Promise.all([
      eligibleA ? getMatchSmsLinkPreference(db, input.recipientA.singleId) : Promise.resolve(null),
      eligibleB ? getMatchSmsLinkPreference(db, input.recipientB.singleId) : Promise.resolve(null),
    ]);
    let linkA: string | null = null;
    let linkB: string | null = null;
    if (preferenceA?.enabled || preferenceB?.enabled) {
      try {
        // Read the persisted state, never accept caller-supplied bearer tokens or
        // regenerate/renew them. Each preference is bound to its own match side.
        const [match] = await db.select().from(matches).where(eq(matches.id, input.matchId)).limit(1);
        if (match) {
          if (preferenceA?.enabled && input.recipientA.singleId) {
            const allowed = !needsDirectLink("A") || isSmsOnlyForProposal(await getMatchSmsOnlyPreference(db, input.recipientA.singleId), match.proposedAt);
            if (allowed) linkA = buildMatchSmsResponseLink(match, "A", input.recipientA.singleId, preferenceA);
          }
          if (preferenceB?.enabled && input.recipientB.singleId) {
            const allowed = !needsDirectLink("B") || isSmsOnlyForProposal(await getMatchSmsOnlyPreference(db, input.recipientB.singleId), match.proposedAt);
            if (allowed) linkB = buildMatchSmsResponseLink(match, "B", input.recipientB.singleId, preferenceB);
          }
        }
      } catch {
        console.warn("[MatchSms] Match link unavailable; using default messages");
      }
    }

    const messageA = eligibleA && (!needsDirectLink("A") || linkA)
      ? buildInitialMatchSmsMessage(
          input.recipientA.firstName,
          input.recipientA.matchFirstName,
          input.score,
          input.proposalSource,
          input.proposalSource === "boost" && input.boostSenderSide === "A" ? "sender" : "recipient",
          linkA,
          needsDirectLink("A"),
        )
      : null;
    const messageB = eligibleB && (!needsDirectLink("B") || linkB)
      ? buildInitialMatchSmsMessage(
          input.recipientB.firstName,
          input.recipientB.matchFirstName,
          input.score,
          input.proposalSource,
          input.proposalSource === "boost" && input.boostSenderSide === "B" ? "sender" : "recipient",
          linkB,
          needsDirectLink("B"),
        )
      : null;

    const [sentA, sentB] = await Promise.all([
      messageA && canReceiveMatchSms(input.recipientA) ? sender(input.recipientA.phone, messageA) : Promise.resolve(false),
      messageB && canReceiveMatchSms(input.recipientB) ? sender(input.recipientB.phone, messageB) : Promise.resolve(false),
    ]);
    await Promise.all([
      input.recipientA.singleId && messageA ? recordMatchDelivery(db, {
        eventKey: matchDeliveryEventKey({ matchId: input.matchId, singleId: input.recipientA.singleId, channel: "sms" }),
        matchId: input.matchId,
        singleId: input.recipientA.singleId,
        side: "A",
        channel: "sms",
        success: sentA,
      }) : Promise.resolve(),
      input.recipientB.singleId && messageB ? recordMatchDelivery(db, {
        eventKey: matchDeliveryEventKey({ matchId: input.matchId, singleId: input.recipientB.singleId, channel: "sms" }),
        matchId: input.matchId,
        singleId: input.recipientB.singleId,
        side: "B",
        channel: "sms",
        success: sentB,
      }) : Promise.resolve(),
    ]);
    return { skipped: false, sentA, sentB };
  } catch (error) {
    console.error(`[MatchSms] Initial SMS delivery failed for match ${input.matchId}:`, error);
    return { skipped: false, sentA: false, sentB: false };
  }
}

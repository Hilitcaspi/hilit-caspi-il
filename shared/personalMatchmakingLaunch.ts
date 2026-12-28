import type { ExternalPersonalProposalView } from "./personalMatchmakingExternal";

export const PERSONAL_MATCHMAKING_LAUNCH = {
  product: "personal_matchmaking",
  policyVersion: "click-personal-20261208-v1",
  timezone: "Asia/Jerusalem",
  startsAt: Date.parse("2026-12-08T00:00:00+02:00"),
  endsAt: Date.parse("2026-12-15T00:00:00+02:00"),
  baseAgorot: 255000,
  databaseCreditAgorot: 29900,
  quoteTtlMs: 15 * 60 * 1000,
} as const;

export const PERSONAL_MATCHMAKING_LAUNCH_END_TEXT = "סוף יום שני, 14.12.2026, לפי שעון ישראל";

/** Separate, code-only restoration. Never extends DATABASE10 or Plus launch perks. */
export const PERSONAL_MATCHMAKING_CLICK_DECEMBER = {
  startsAt: Date.parse("2026-12-18T00:00:00+02:00"),
  endsAt: Date.parse("2027-01-01T00:00:00+02:00"),
  discountAgorot: 25500,
} as const;
export const PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT = "סוף יום חמישי, 31.12.2026, לפי שעון ישראל";

/** Public recovery pricing only; never membership or Plus authorization. */
export const PERSONAL_MATCHMAKING_LOVE299 = {
  code: "LOVE299",
  creditAgorot: 29900,
  discountPercent: 20,
} as const;

export interface PersonalMatchmakingPrice {
  amountAgorot: number;
  baseAgorot: number;
  databaseCreditAgorot: number;
  launchDiscountAgorot: number;
  proposalTarget: 5 | 6;
  priorityMeeting: boolean;
  launchActive: boolean;
}
export interface PersonalMatchmakingQuote extends PersonalMatchmakingPrice {
  quoteToken: string;
  expiresAt: number;
  requiresIdentityVerification: boolean;
}
export type PersonalMatchmakingPurchaseStatus = "pending_profile" | "awaiting_meeting" | "active" | "continuing" | "completed" | "requires_review";
export interface PersonalMatchmakingPurchaseView extends PersonalMatchmakingPrice {
  id: number;
  email: string;
  fullName: string;
  phone: string;
  singleId: number | null;
  status: PersonalMatchmakingPurchaseStatus;
  paidAt: number;
  meetingAt: number | null;
  serviceEndsAt: number | null;
  deliveredPersonalCount: number;
  remainingPersonalCount: number;
  proposalTrackingStatus: "explicit_assignment";
  assignedProposals: { id: number; matchId: number; candidateName: string; sentAt: number | null; status: "assigned" | "delivered" }[];
  externalProposals: ExternalPersonalProposalView[];
}

export function isPersonalMatchmakingLaunchActive(now = Date.now()): boolean {
  return now >= PERSONAL_MATCHMAKING_LAUNCH.startsAt && now < PERSONAL_MATCHMAKING_LAUNCH.endsAt;
}

export function isPersonalMatchmakingClickDecemberActive(now = Date.now()): boolean {
  return now >= PERSONAL_MATCHMAKING_CLICK_DECEMBER.startsAt && now < PERSONAL_MATCHMAKING_CLICK_DECEMBER.endsAt;
}

export function normalizePersonalMatchmakingCouponCode(value?: string): string {
  const normalized = value?.trim().toUpperCase() || "";
  // One field may contain both LOVE codes. They authorize one combined offer,
  // never two discounts; duplicates and every other combination remain invalid.
  const lovePair = normalized.split(/[+\s,]+/);
  if (lovePair.length === 2 && lovePair.includes("LOVE20") && lovePair.includes(PERSONAL_MATCHMAKING_LOVE299.code)) return PERSONAL_MATCHMAKING_LOVE299.code;
  return normalized === "CLICK" ? "CLICK10" : normalized;
}

/** Advisory validation only; checkout still requires the buyer-bound signed quote. */
export function validatePersonalMatchmakingTimedCoupon(input: { code: string; product?: string }, now = Date.now()) {
  const code = normalizePersonalMatchmakingCouponCode(input.code);
  if (code !== "CLICK10" && code !== "DATABASE10") return null;
  if (input.product !== PERSONAL_MATCHMAKING_LAUNCH.product) {
    return { valid: false as const, error: "קוד ההטבה תקף לקליק אישי בלבד" };
  }
  const launchActive = isPersonalMatchmakingLaunchActive(now);
  if (!launchActive && (code !== "CLICK10" || !isPersonalMatchmakingClickDecemberActive(now))) {
    return { valid: false as const, error: code === "CLICK10" ? "הטבת CLICK10 הסתיימה. יש לבחור במפורש הצעת מחיר ללא ההטבה" : "הטבת ההשקה הסתיימה. יש לבחור במפורש הצעת מחיר ללא ההטבה" };
  }
  const price = calculatePersonalMatchmakingPrice({ launchRequested: launchActive, databaseCreditRequested: code === "DATABASE10",
    publicLaunchCredit: code === "DATABASE10", clickDecemberRequested: code === "CLICK10" && !launchActive,
    verifiedPaidDatabase: false, verifiedPaidPlus: false, now });
  return { valid: true as const, code, discountPercent: code === "CLICK10" ? 10 : undefined,
    discountAmount: undefined, fixedPrice: price.amountAgorot / 100 };
}

/** Trusted booleans are server evidence, never browser audience or email flags. */
export function calculatePersonalMatchmakingPrice(input: {
  launchRequested: boolean;
  databaseCreditRequested: boolean;
  verifiedPaidDatabase: boolean;
  verifiedPaidPlus: boolean;
  publicLaunchCredit?: boolean;
  /** Server-authorized DATABASE299 credit; evergreen, not membership evidence. */
  publicDatabaseCredit?: boolean;
  /** CLICK-only discount, independent of the expired launch and non-stackable. */
  clickDecemberRequested?: boolean;
  now?: number;
}): PersonalMatchmakingPrice {
  const windowOpen = isPersonalMatchmakingLaunchActive(input.now);
  // DATABASE10 is launch-only; legacy DATABASE299 credit is evergreen. Neither
  // public coupon proves database membership or unlocks paid Plus privileges.
  const databaseCreditAgorot = input.databaseCreditRequested && (input.verifiedPaidDatabase || input.publicDatabaseCredit || (input.publicLaunchCredit && windowOpen))
    ? PERSONAL_MATCHMAKING_LAUNCH.databaseCreditAgorot : 0;
  const netAgorot = PERSONAL_MATCHMAKING_LAUNCH.baseAgorot - databaseCreditAgorot;
  const launchActive = input.launchRequested && windowOpen;
  const clickDecemberActive = input.clickDecemberRequested && !input.databaseCreditRequested && isPersonalMatchmakingClickDecemberActive(input.now);
  // Keep the immutable discount slot; only the separate signed claim authorizes it.
  const launchDiscountAgorot = launchActive ? Math.round(netAgorot / 10) : clickDecemberActive ? PERSONAL_MATCHMAKING_CLICK_DECEMBER.discountAgorot : 0;
  const priorityMeeting = windowOpen && input.verifiedPaidDatabase && input.verifiedPaidPlus;
  return {
    baseAgorot: PERSONAL_MATCHMAKING_LAUNCH.baseAgorot,
    databaseCreditAgorot, launchDiscountAgorot,
    amountAgorot: netAgorot - launchDiscountAgorot,
    launchActive, priorityMeeting, proposalTarget: priorityMeeting ? 6 : 5,
  };
}

/** Calendar months in Jerusalem, with day clamping and DST offset handling. */
export function personalMatchmakingServiceEndsAt(meetingAt: number): number {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const parts = (at: number) => Object.fromEntries(formatter.formatToParts(at).map(p => [p.type, p.value]));
  const p = parts(meetingAt);
  const monthStart = new Date(Date.UTC(Number(p.year), Number(p.month) - 1 + 3, 1));
  const year = monthStart.getUTCFullYear(), month = monthStart.getUTCMonth();
  const day = Math.min(Number(p.day), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  const localUtc = Date.UTC(year, month, day, Number(p.hour), Number(p.minute), Number(p.second), meetingAt % 1000);
  let result = localUtc;
  for (let i = 0; i < 3; i++) {
    const q = parts(result);
    const represented = Date.UTC(Number(q.year), Number(q.month) - 1, Number(q.day), Number(q.hour), Number(q.minute), Number(q.second), result % 1000);
    result = localUtc - (represented - result);
  }
  return result;
}

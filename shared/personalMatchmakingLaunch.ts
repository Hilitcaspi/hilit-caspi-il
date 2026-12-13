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

export function normalizePersonalMatchmakingCouponCode(value?: string): string {
  const normalized = value?.trim().toUpperCase() || "";
  return normalized === "CLICK" ? "CLICK10" : normalized;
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
  now?: number;
}): PersonalMatchmakingPrice {
  const windowOpen = isPersonalMatchmakingLaunchActive(input.now);
  // DATABASE10 is launch-only; legacy DATABASE299 credit is evergreen. Neither
  // public coupon proves database membership or unlocks paid Plus privileges.
  const databaseCreditAgorot = input.databaseCreditRequested && (input.verifiedPaidDatabase || input.publicDatabaseCredit || (input.publicLaunchCredit && windowOpen))
    ? PERSONAL_MATCHMAKING_LAUNCH.databaseCreditAgorot : 0;
  const netAgorot = PERSONAL_MATCHMAKING_LAUNCH.baseAgorot - databaseCreditAgorot;
  const launchActive = input.launchRequested && windowOpen;
  const launchDiscountAgorot = launchActive ? Math.round(netAgorot / 10) : 0;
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

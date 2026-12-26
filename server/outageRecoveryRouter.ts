import { TRPCError } from "@trpc/server";
import { eq, sql } from "drizzle-orm";
import { purchaseRecoveryRecipients } from "../drizzle/purchaseRecoverySchema";
import { OUTAGE_RECOVERY_CAMPAIGN, OUTAGE_RECOVERY_PRODUCTS, outageRecoveryInterestInput } from "../shared/outageRecovery";
import { router, publicProcedure, teamProcedure } from "./_core/trpc";
import { getDb } from "./db";
import {
  getOutageRecoveryStatus, saveOutageRecoveryInterest, OutageRecoveryRateLimiter,
  OUTAGE_UNAVAILABLE_MESSAGE,
} from "./outageRecovery";

export async function readOutageRecoverySummary() {
  const db = await getDb();
  if (!db) throw new Error("outage_storage_unavailable");
  const grouped = await db.select({ product: purchaseRecoveryRecipients.product,
    total: sql<number>`COUNT(*)`,
    emailRequested: sql<number>`SUM(CASE WHEN ${purchaseRecoveryRecipients.emailConsent}=1 THEN 1 ELSE 0 END)`,
    smsRequested: sql<number>`SUM(CASE WHEN ${purchaseRecoveryRecipients.smsConsent}=1 THEN 1 ELSE 0 END)`,
    held: sql<number>`SUM(CASE WHEN ${purchaseRecoveryRecipients.suppressionReason} IS NOT NULL THEN 1 ELSE 0 END)`,
    acceptedEmail: sql<number>`SUM(CASE WHEN ${purchaseRecoveryRecipients.emailState}='accepted' THEN 1 ELSE 0 END)`,
    acceptedSms: sql<number>`SUM(CASE WHEN ${purchaseRecoveryRecipients.smsState}='accepted' THEN 1 ELSE 0 END)`,
    uniqueEmails: sql<number>`COUNT(DISTINCT ${purchaseRecoveryRecipients.email})`,
    uniquePhones: sql<number>`COUNT(DISTINCT ${purchaseRecoveryRecipients.phone})`,
  }).from(purchaseRecoveryRecipients).where(eq(purchaseRecoveryRecipients.campaignKey, OUTAGE_RECOVERY_CAMPAIGN))
    .groupBy(purchaseRecoveryRecipients.product);
  const products = grouped.filter(row => (OUTAGE_RECOVERY_PRODUCTS as readonly string[]).includes(row.product))
    .map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, key === "product" ? value : Number(value || 0)])));
  return { campaign: OUTAGE_RECOVERY_CAMPAIGN, generatedAt: Date.now(), products,
    countsAreRequestsNotDispatchEligibility: true, broadAudienceStaged: false };
}

export function createOutageRecoveryRouter(deps: {
  status?: typeof getOutageRecoveryStatus;
  saveInterest?: typeof saveOutageRecoveryInterest;
  summary?: typeof readOutageRecoverySummary;
  limiter?: OutageRecoveryRateLimiter;
} = {}) {
  const limiter = deps.limiter ?? new OutageRecoveryRateLimiter();
  const noStore: Parameters<typeof publicProcedure.use>[0] = ({ ctx, next }) => {
    ctx.res.setHeader("Cache-Control", "private, no-store, max-age=0");
    ctx.res.setHeader("Pragma", "no-cache");
    return next();
  };
  const limited: Parameters<typeof publicProcedure.use>[0] = ({ ctx, path, next }) => {
    if (!limiter.consume(ctx.req, path.split(".").at(-1) === "saveInterest" ? "saveInterest" : "status")) {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "התקבלו יותר מדי בקשות. יש להמתין מעט ולנסות שוב." });
    }
    return next();
  };
  const unavailable = () => new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: OUTAGE_UNAVAILABLE_MESSAGE });
  const status = deps.status ?? getOutageRecoveryStatus;
  const summary = deps.summary ?? readOutageRecoverySummary;
  return router({
    status: publicProcedure.use(noStore).use(limited).query(async () => {
      try { return await status(); } catch { throw unavailable(); }
    }),
    saveInterest: publicProcedure.use(noStore).use(limited).input(outageRecoveryInterestInput).mutation(async ({ input }) => {
      try { await (deps.saveInterest ?? saveOutageRecoveryInterest)(input); return { success: true as const }; }
      catch { throw unavailable(); }
    }),
    summary: teamProcedure.use(noStore).query(async () => {
      try { return await summary(); } catch { throw unavailable(); }
    }),
    /** Read-only aggregate preview, not a recipient export or audience approval. */
    preview: teamProcedure.use(noStore).query(async () => {
      try { return { status: await status(), summary: await summary(), dispatchEnabled: false,
        limitations: ["broad_audience_not_staged", "final_content_and_audience_approval_required",
          "grow_approval_required", "pricing_policy_required", "plus_first_charge_unsupported"] }; }
      catch { throw unavailable(); }
    }),
  });
}
export const outageRecoveryRouter = createOutageRecoveryRouter();

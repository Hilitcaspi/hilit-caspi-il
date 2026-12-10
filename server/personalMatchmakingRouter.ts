import { z } from "zod";
import { publicProcedure, router, teamProcedure } from "./_core/trpc";
import { checkoutStatusInputSchema } from "./checkoutPaymentStatus";
import { quotePersonalMatchmaking } from "./personalMatchmakingQuote";
import { activatePersonalMatchmakingProfile, listPersonalMatchmakingPurchases, personalMatchmakingReceiptStatus, setPersonalMatchmakingMeeting } from "./personalMatchmakingService";
import { assignPersonalProposal } from "./personalMatchmakingProposals";
import { resumePersonalMatchmakingCheckout } from "./personalMatchmakingResume";

export const personalMatchmakingRouter = router({
  quote: publicProcedure.input(z.object({ email: z.string().email().max(320), personalToken: z.string().min(16).max(200).optional(),
    couponCode: z.string().max(50).optional(), launchRequested: z.boolean() })).mutation(({ input }) => quotePersonalMatchmaking(input)),
  listPurchases: teamProcedure.input(z.object({ cursor: z.number().int().positive().optional(), limit: z.number().int().min(1).max(100).optional() }).optional())
    .query(({ input }) => listPersonalMatchmakingPurchases(input || {})),
  setMeeting: teamProcedure.input(z.object({ purchaseId: z.number().int().positive(), meetingAt: z.number().int().positive() }))
    .mutation(({ input }) => setPersonalMatchmakingMeeting(input)),
  assignProposal: teamProcedure.input(z.object({ purchaseId: z.number().int().positive(), matchId: z.number().int().positive() }))
    .mutation(({ input }) => assignPersonalProposal(input)),
  activateProfile: publicProcedure.input(z.object({ email: z.string().email().max(320), personalToken: z.string().min(16).max(200) }))
    .mutation(({ input }) => activatePersonalMatchmakingProfile(input)),
  receiptStatus: publicProcedure.input(checkoutStatusInputSchema).query(({ input }) => personalMatchmakingReceiptStatus(input)),
  resumeCheckout: publicProcedure.input(checkoutStatusInputSchema).query(({ input }) => resumePersonalMatchmakingCheckout(input)),
});

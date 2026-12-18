import { z } from "zod";
import { publicProcedure, router, teamProcedure } from "./_core/trpc";
import { checkoutStatusInputSchema } from "./checkoutPaymentStatus";
import { quotePersonalMatchmaking } from "./personalMatchmakingQuote";
import { activatePersonalMatchmakingProfile, listPersonalMatchmakingPurchases, personalMatchmakingReceiptStatus, setPersonalMatchmakingMeeting } from "./personalMatchmakingService";
import { assignPersonalProposal } from "./personalMatchmakingProposals";
import { resumePersonalMatchmakingCheckout } from "./personalMatchmakingResume";
import { requestMemberCheckoutLink } from "./personalMatchmakingMemberAccess";
import { externalPersonalProposalInputSchema, saveExternalPersonalProposal } from "./personalMatchmakingExternal";
import { listPersonalCandidates, personalCandidateInputSchema, personalCandidateOwnerInputSchema, personalCandidateSearchInputSchema, savePersonalCandidate, searchPersonalCandidates } from "./personalMatchmakingCandidates";
import { personalRecommendationInputSchema, personalRecommendationOwnerInputSchema } from "../shared/personalMatchmakingRecommendations";
import { listPersonalRecommendations, savePersonalRecommendation } from "./personalMatchmakingRecommendations";

const privateTeamProcedure = publicProcedure.use(({ ctx, next }) => {
  ctx.res.setHeader("Cache-Control", "private, no-store");
  ctx.res.setHeader("Pragma", "no-cache");
  ctx.res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  ctx.res.setHeader("Referrer-Policy", "no-referrer");
  return next({ ctx });
}).concat(teamProcedure);

export const personalMatchmakingRouter = router({
  recommendations: privateTeamProcedure.input(personalRecommendationOwnerInputSchema).query(({ input }) => listPersonalRecommendations(input)),
  saveRecommendation: privateTeamProcedure.input(personalRecommendationInputSchema).mutation(({ input, ctx }) => savePersonalRecommendation(input, ctx.user
    ? { type: "admin", id: ctx.user.id } : { type: "team", id: ctx.teamMember!.id })),
  candidates: privateTeamProcedure.input(personalCandidateOwnerInputSchema).query(({ input }) => listPersonalCandidates(input)),
  searchCandidates: privateTeamProcedure.input(personalCandidateSearchInputSchema).query(({ input }) => searchPersonalCandidates(input)),
  saveCandidate: privateTeamProcedure.input(personalCandidateInputSchema).mutation(({ input, ctx }) => savePersonalCandidate(input, ctx.user
    ? { type: "admin", id: ctx.user.id } : { type: "team", id: ctx.teamMember!.id })),
  requestMemberCheckoutLink: publicProcedure.input(z.object({
    email: z.string().trim().email().max(320),
    couponCode: z.enum(["DATABASE10", "DATABASE299"]),
    launchRequested: z.boolean(),
  }).strict()).mutation(({ input }) => requestMemberCheckoutLink(input)),
  quote: publicProcedure.input(z.object({ email: z.string().email().max(320), personalToken: z.string().min(16).max(200).optional(),
    couponCode: z.string().max(50).optional(), launchRequested: z.boolean() })).mutation(({ input }) => quotePersonalMatchmaking(input)),
  listPurchases: teamProcedure.input(z.object({ cursor: z.number().int().positive().optional(), limit: z.number().int().min(1).max(100).optional() }).optional())
    .query(({ input, ctx }) => {
      ctx.res.setHeader("Cache-Control", "private, no-store");
      return listPersonalMatchmakingPurchases(input || {});
    }),
  setMeeting: teamProcedure.input(z.object({ purchaseId: z.number().int().positive(), meetingAt: z.number().int().positive() }))
    .mutation(({ input }) => setPersonalMatchmakingMeeting(input)),
  assignProposal: teamProcedure.input(z.object({ purchaseId: z.number().int().positive(), matchId: z.number().int().positive() }))
    .mutation(({ input }) => assignPersonalProposal(input)),
  saveExternalProposal: teamProcedure.input(externalPersonalProposalInputSchema)
    .mutation(({ input, ctx }) => saveExternalPersonalProposal(input, ctx.user
      ? { type: "admin", id: ctx.user.id } : { type: "team", id: ctx.teamMember!.id })),
  activateProfile: publicProcedure.input(z.object({ email: z.string().email().max(320), personalToken: z.string().min(16).max(200) }))
    .mutation(({ input }) => activatePersonalMatchmakingProfile(input)),
  receiptStatus: publicProcedure.input(checkoutStatusInputSchema).query(({ input }) => personalMatchmakingReceiptStatus(input)),
  resumeCheckout: publicProcedure.input(checkoutStatusInputSchema).query(({ input }) => resumePersonalMatchmakingCheckout(input)),
});

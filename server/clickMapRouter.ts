import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  clickMapDocumentSchema,
  clickMapPreparationSchema,
  clickMapResponseSchema,
  clickMapRevisionSchema,
  clickMapTokenSchema,
} from "../shared/clickMap";
import { clickMapRefinementSchema } from "../shared/clickMapRefinement";
import {
  clickMapFinalizeInputSchema,
  clickMapMarkReviewedInputSchema,
} from "../shared/clickMapCompletion";
import { publicProcedure, router, teamProcedure } from "./_core/trpc";
import {
  clickMapActivity,
  createClickMapLink,
  finalizeClickMap,
  getClickMap,
  markClickMapReviewed,
  openClickMap,
  publishClickMap,
  respondToClickMap,
  revokeClickMapLink,
  saveClickMap,
  saveClickMapPreparation,
  saveClickMapRefinement,
} from "./clickMapService";

// Privacy middleware runs before authentication and input parsing, including on
// failures. concat reuses the existing teamProcedure unchanged.
const privateProcedure = publicProcedure.use(async ({ ctx, next }) => {
  ctx.res.setHeader("Cache-Control", "private, no-store");
  ctx.res.setHeader("Pragma", "no-cache");
  ctx.res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  ctx.res.setHeader("Referrer-Policy", "no-referrer");
  const result = await next();
  if (!result.ok && result.error.code === "INTERNAL_SERVER_ERROR") {
    // Never forward SQL/provider details or personal data as error causes.
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "לא ניתן לטעון את המפה כרגע",
    });
  }
  return result;
});
const staffProcedure = privateProcedure.concat(teamProcedure);
const singleIdSchema = z.number().int().positive().max(2147483647);
const singleInput = z.object({ singleId: singleIdSchema }).strict();
const tokenInput = z.object({ token: clickMapTokenSchema }).strict();

export const clickMapRouter = router({
  activity: staffProcedure.query(() => clickMapActivity()),
  markReviewed: staffProcedure
    .input(clickMapMarkReviewedInputSchema)
    .mutation(({ input }) => markClickMapReviewed(input)),
  get: staffProcedure
    .input(singleInput)
    .query(({ input }) => getClickMap(input)),
  save: staffProcedure
    .input(
      z
        .object({
          singleId: singleIdSchema,
          expectedRevision: clickMapRevisionSchema,
          document: clickMapDocumentSchema,
        })
        .strict()
    )
    .mutation(({ input }) => saveClickMap(input)),
  publish: staffProcedure
    .input(
      z
        .object({
          singleId: singleIdSchema,
          expectedRevision: clickMapRevisionSchema,
        })
        .strict()
    )
    .mutation(({ input }) => publishClickMap(input)),
  createLink: staffProcedure
    .input(singleInput)
    .mutation(({ input }) => createClickMapLink(input)),
  revoke: staffProcedure
    .input(singleInput)
    .mutation(({ input }) => revokeClickMapLink(input)),
  // All bearer operations use POST bodies, never GET query strings.
  open: privateProcedure
    .input(tokenInput)
    .mutation(({ input }) => openClickMap(input)),
  savePreparation: privateProcedure
    .input(
      z
        .object({
          token: clickMapTokenSchema,
          expectedUpdatedAt: z
            .number()
            .int()
            .min(0)
            .max(Number.MAX_SAFE_INTEGER)
            .nullable()
            .optional(),
          answers: clickMapPreparationSchema.refine(
            answers =>
              Object.values(answers).some(answer => typeof answer === "string"),
            "יש לשלוח לפחות שדה אחד לעדכון"
          ),
        })
        .strict()
    )
    .mutation(({ input }) => saveClickMapPreparation(input)),
  saveRefinement: privateProcedure
    .input(
      clickMapRefinementSchema
        .omit({ baseRevision: true })
        .extend({
          token: clickMapTokenSchema,
          publishedRevision: clickMapRevisionSchema.min(1),
          expectedUpdatedAt: z
            .number()
            .int()
            .min(0)
            .max(Number.MAX_SAFE_INTEGER)
            .nullable(),
        })
        .strict()
    )
    .mutation(({ input }) => saveClickMapRefinement(input)),
  finalize: privateProcedure
    .input(clickMapFinalizeInputSchema)
    .mutation(({ input }) => finalizeClickMap(input)),
  respond: privateProcedure
    .input(
      z
        .object({
          token: clickMapTokenSchema,
          publishedRevision: clickMapRevisionSchema,
          response: clickMapResponseSchema,
        })
        .strict()
    )
    .mutation(({ input }) => respondToClickMap(input)),
});

import { z } from "zod";
import { clickMapRevisionSchema, clickMapTokenSchema } from "./clickMap";

export type ClickMapCompletion = {
  publishedRevision: number;
  confirmedAt: number;
  isCurrent: boolean;
  reviewedAt: number | null;
};

export type ClickMapActivityItem = {
  singleId: number;
  firstName: string;
  updatedAt: number;
  publishedRevision: number | null;
  status: "awaiting" | "edited" | "finalized";
  completion: ClickMapCompletion | null;
};

export const clickMapTimestampSchema = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER);

export const clickMapFinalizeInputSchema = z
  .object({
    token: clickMapTokenSchema,
    publishedRevision: clickMapRevisionSchema.min(1),
    expectedUpdatedAt: clickMapTimestampSchema.nullable(),
  })
  .strict();

export const clickMapMarkReviewedInputSchema = z
  .object({
    singleId: z.number().int().positive().max(2147483647),
    confirmedAt: clickMapTimestampSchema,
  })
  .strict();

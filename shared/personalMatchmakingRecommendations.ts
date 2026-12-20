import { z } from "zod";

const singleIdSchema = z.number().int().positive().max(2147483647);
const boundedText = (max: number) => z.string().trim().min(1).max(max);
export const personalRecommendationOwnerInputSchema = z.object({ singleId: singleIdSchema, discover: z.boolean().optional() }).strict();
export const personalRecommendationInputSchema = z.object({
  id: z.string().uuid().transform(value => value.toLowerCase()),
  singleId: singleIdSchema,
  candidateSingleId: singleIdSchema,
  expectedRevision: z.number().int().positive().max(2147483646).optional(),
  rank: z.number().int().min(1).max(5),
  status: z.enum(["recommended", "archived"]),
  staffRationale: boundedText(6000),
  clickNarrative: boundedText(4000),
  otherNarrative: boundedText(2000),
  concerns: z.array(boundedText(500)).max(8),
  sources: z.array(boundedText(500)).max(12),
  mapRevision: z.number().int().positive().max(2147483646),
}).strict().superRefine((input, ctx) => {
  if (input.singleId === input.candidateSingleId) ctx.addIssue({ code: "custom", path: ["candidateSingleId"], message: "לא ניתן להמליץ על אדם לעצמו" });
});
export const clickRecommendationSendInputSchema = z.object({
  id: z.string().uuid().transform(value => value.toLowerCase()),
  expectedRevision: z.number().int().positive().max(2147483646),
}).strict();
export type PersonalRecommendationInput = z.infer<typeof personalRecommendationInputSchema>;
export type ClickRecommendationSendInput = z.infer<typeof clickRecommendationSendInputSchema>;
export interface PersonalRecommendationView {
  /** Read-only current-corpus suggestion; never a saved/frozen recommendation send context.
   * Generated entries use revision 0, and mapRevision 0 when no readable current map exists. */
  generated?: boolean;
  id: string;
  singleId: number;
  candidateSingleId: number;
  candidateName: string;
  age: number;
  city: string;
  photoUrl: string | null;
  rank: number;
  revision: number;
  status: "recommended" | "archived";
  staffRationale: string;
  clickNarrative: string;
  otherNarrative: string;
  concerns: string[];
  sources: string[];
  mapRevision: number;
  score: number | null;
  available: boolean;
  availabilityReason: string | null;
  createdAt: number;
  updatedAt: number;
}

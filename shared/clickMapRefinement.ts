import { z } from "zod";
import { clickMapDocumentSchema, clickMapRevisionSchema } from "./clickMap";

/** Owner refinements are separate from the original staff publication. */
export const clickMapRefinementSchema = z
  .object({
    baseRevision: clickMapRevisionSchema.min(1),
    document: clickMapDocumentSchema,
    openAnswers: z
      .array(
        z
          .object({
            question: z.string().trim().min(1).max(240),
            answer: z.string().trim().max(1400),
          })
          .strict()
      )
      .max(8)
      .refine(
        answers =>
          new Set(answers.map(answer => answer.question)).size ===
          answers.length,
        "כל שאלה מופיעה פעם אחת"
      ),
  })
  .strict();

export type ClickMapRefinement = z.infer<typeof clickMapRefinementSchema>;

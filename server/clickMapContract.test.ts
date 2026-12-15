import { describe, expect, it } from "vitest";
import {
  CLICK_MAP_EXERCISES,
  CLICK_MAP_QUESTIONS,
  clickMapDocumentSchema,
  clickMapPreparationSchema,
  clickMapPublishable,
  clickMapResponseSchema,
  clickMapShareUrl,
  emptyClickMap,
} from "../shared/clickMap";

describe("click map document contract", () => {
  it("allows an empty draft but requires relationship and at least one priority to publish", () => {
    const doc = clickMapDocumentSchema.parse(emptyClickMap());
    expect(clickMapPublishable(doc)).toBe(false);
    expect(
      clickMapPublishable({
        ...doc,
        relationship: "קשר רציני",
        priorities: [{ title: "שיחה", detail: "שיחה פתוחה", source: "said" }],
      })
    ).toBe(true);
  });
  it("rejects unknown diagnosis or score fields", () =>
    expect(
      clickMapDocumentSchema.safeParse({
        ...emptyClickMap(),
        mbti: "INFJ",
        score: 97,
      }).success
    ).toBe(false));
  it("rejects duplicate compass areas", () =>
    expect(
      clickMapDocumentSchema.safeParse({
        ...emptyClickMap(),
        compass: Array(2).fill({
          area: "direction",
          summary: "קשר",
          kind: "anchor",
          source: "said",
        }),
      }).success
    ).toBe(false));
  it("bounds text and point arrays", () => {
    expect(
      clickMapDocumentSchema.safeParse({
        ...emptyClickMap(),
        intro: "x".repeat(1801),
      }).success
    ).toBe(false);
    expect(
      clickMapDocumentSchema.safeParse({
        ...emptyClickMap(),
        priorities: Array(9).fill({
          title: "כיוון",
          detail: "קשר",
          source: "said",
        }),
      }).success
    ).toBe(false);
  });
  it("includes yes/no preparation and a closing criteria recap alongside the existing questions", () => {
    expect(CLICK_MAP_QUESTIONS.filter(q => q.phase === "before").map(q => q.id)).toEqual(
      expect.arrayContaining(["relationship", "knowMe", "changed", "essentials", "lookingFor", "notForMe"])
    );
    expect(CLICK_MAP_QUESTIONS.filter(q => q.phase === "meeting").map(q => q.id)).toEqual(
      expect.arrayContaining(["pace", "family", "distance", "routine", "communication", "flexibility", "confirmedCriteria"])
    );
    expect(new Set(CLICK_MAP_QUESTIONS.map(q => q.id)).size).toBe(CLICK_MAP_QUESTIONS.length);
  });
  it("allows partial preparation without unknown questions", () => {
    expect(
      clickMapPreparationSchema.parse({ relationship: "קשר יציב" })
    ).toEqual({ relationship: "קשר יציב" });
    expect(
      clickMapPreparationSchema.safeParse({ privateDiagnoses: "x" }).success
    ).toBe(false);
  });
  it.each(CLICK_MAP_EXERCISES)(
    "accepts partial bounded exercise $id",
    exercise => {
      expect(
        clickMapPreparationSchema.parse({ [exercise.id]: "  תרומה אישית  " })
      ).toEqual({ [exercise.id]: "תרומה אישית" });
      expect(
        clickMapPreparationSchema.safeParse({ [exercise.id]: "x".repeat(1400) })
          .success
      ).toBe(true);
      expect(
        clickMapPreparationSchema.safeParse({ [exercise.id]: "x".repeat(1401) })
          .success
      ).toBe(false);
    }
  );
  it("accepts additions independently with the distinct 4000-character bound", () => {
    expect(clickMapPreparationSchema.parse({ additions: "  תוספת  " })).toEqual(
      { additions: "תוספת" }
    );
    expect(
      clickMapPreparationSchema.safeParse({ additions: "x".repeat(4000) })
        .success
    ).toBe(true);
    expect(
      clickMapPreparationSchema.safeParse({ additions: "x".repeat(4001) })
        .success
    ).toBe(false);
  });
  it.each(["correction", "clarify"])("requires content for %s", status =>
    expect(
      clickMapResponseSchema.safeParse({ status, text: " " }).success
    ).toBe(false)
  );
  it("accepts explicit approval without imposing a correction", () =>
    expect(
      clickMapResponseSchema.parse({ status: "approved", text: "" }).status
    ).toBe("approved"));
  it("uses a fixed origin and fragment only for the bearer", () => {
    const token = "a".repeat(64);
    const url = new URL(clickMapShareUrl(token));
    expect(url.origin).toBe("https://hilitcaspi.com");
    expect(url.pathname).toBe("/click-map");
    expect(url.search).toBe("");
    expect(url.hash).toBe("#" + token);
    expect(() => clickMapShareUrl("javascript:alert(1)")).toThrow();
  });
});

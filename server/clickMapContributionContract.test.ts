import { describe, expect, it } from "vitest";
import { CLICK_MAP_EXERCISES, clickMapPreparationSchema, clickMapDocumentSchema, emptyClickMap } from "../shared/clickMap";
describe("Click Map optional contributions contract", () => {
  it("accepts old preparation without new fields", () => {
    expect(clickMapPreparationSchema.parse({ relationship: "מה חשוב לי", pace: "קצב נעים" })).toEqual({ relationship: "מה חשוב לי", pace: "קצב נעים" });
  });
  it("accepts partial user additions independently from preparation and published document", () => {
    expect(clickMapPreparationSchema.parse({ additions: "  נקודה חדשה  " })).toEqual({ additions: "נקודה חדשה" });
    expect(clickMapDocumentSchema.parse(emptyClickMap())).not.toHaveProperty("additions");
  });
  it.each(CLICK_MAP_EXERCISES)("bounds optional exercise $id", exercise => {
    expect(clickMapPreparationSchema.safeParse({ [exercise.id]: "א".repeat(1400) }).success).toBe(true);
    expect(clickMapPreparationSchema.safeParse({ [exercise.id]: "א".repeat(1401) }).success).toBe(false);
  });
  it("allows a longer user addition without expanding every preparation answer", () => {
    expect(clickMapPreparationSchema.safeParse({ additions: "א".repeat(4000) }).success).toBe(true);
    expect(clickMapPreparationSchema.safeParse({ additions: "א".repeat(4001) }).success).toBe(false);
    expect(clickMapPreparationSchema.safeParse({ relationship: "א".repeat(1401) }).success).toBe(false);
  });
  it("rejects unknown fields and non-string data", () => {
    expect(clickMapPreparationSchema.safeParse({ secretNotes: "לא נחשף" }).success).toBe(false);
    expect(clickMapPreparationSchema.safeParse({ additions: { title: "לא חוזה" } }).success).toBe(false);
  });
  it("permits explicit clearing of an optional contribution", () => {
    expect(clickMapPreparationSchema.parse({ additions: "   " })).toEqual({ additions: "" });
  });
});

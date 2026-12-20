import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Single } from "../drizzle/schema";
import { emptyClickMap } from "../shared/clickMap";
import { decodeDiscoveryAnswers, decodeDiscoveryMap, discoveryViewId, eligibleDiscoveryProfile, explainDiscoveryPair, validDiscoverySingleId } from "./personalRecommendationDiscovery";

const owner = { id: 7, firstName: "Synthetic Owner", lastName: "", gender: "female", seekingGender: "male", age: 30, city: "תל אביב", photoUrl: "/synthetic.webp", isActive: true, isPaid: true, isSeed: false, market: "il", questionnaireCompletedAt: 1, consentMatchmaking: true, consentDataSharing: true } as Single;
const candidate = { ...owner, id: 8, firstName: "Synthetic Candidate", gender: "male", seekingGender: "female" } as Single;

describe("pure deterministic current-corpus evidence helper", () => {
  it("uses valid stable distinct owner/pair UUID identities", () => {
    const id = discoveryViewId(7, 8);
    expect(z.string().uuid().safeParse(id).success).toBe(true);
    expect(discoveryViewId(7, 8)).toBe(id);
    expect(discoveryViewId(8, 7)).not.toBe(id);
    expect(discoveryViewId(7, 9)).not.toBe(id);
  });
  it.each([-1, 0, 1.5, NaN, Infinity, 2147483648])("rejects invalid profile id %s", id => {
    expect(validDiscoverySingleId(id)).toBe(false);
    expect(eligibleDiscoveryProfile({ ...candidate, id })).toBe(false);
  });
  it("accepts the legacy null IL market and complete access, never US/seed/incomplete profiles", () => {
    expect(eligibleDiscoveryProfile({ ...candidate, market: null })).toBe(true);
    expect(eligibleDiscoveryProfile({ ...candidate, market: "us" })).toBe(false);
    expect(eligibleDiscoveryProfile({ ...candidate, isSeed: true })).toBe(false);
    expect(eligibleDiscoveryProfile({ ...candidate, photoUrl: "  " })).toBe(false);
  });
  it("filters malformed current answers without inventing missing values", () => {
    expect(decodeDiscoveryAnswers("{broken")).toEqual([]);
    expect(decodeDiscoveryAnswers("{}")).toEqual([]);
    expect(decodeDiscoveryAnswers([null, { qId: "q_test", myAnswer: -1, importance: 2 }, { qId: "q_test", myAnswer: 0, importance: 3 }, { qId: "q_test", myAnswer: 0, importance: 2 }])).toEqual([{ qId: "q_test", myAnswer: 0, importance: 2 }]);
  });
  it("quotes actual self and sought descriptions with qualified same-topic evidence", () => {
    const map = decodeDiscoveryMap({ revision: 2, draftJson: JSON.stringify({ ...emptyClickMap(), relationship: "טיולים משפחה", lookingFor: [{ title: "תקשורת", detail: "חשובה לי תקשורת", topic: "communication", kind: "important", source: "written" }] }) });
    const b = { ...candidate, about: "טיולים הם חלק מהחיים שלי", partnerDescription: "משפחה חשובה, לא מחפש תקשורת מרחוק", interests: "טיולים, בישול" };
    const prose = explainDiscoveryPair(owner, b, [], [], map, 70);
    expect(prose.staffRationale).toContain("התיאור העצמי שנכתב בפרופיל של Synthetic Candidate: ״טיולים הם חלק מהחיים שלי״");
    expect(prose.staffRationale).toContain("תיאור הקשר או האדם המבוקש שנכתב בפרופיל של Synthetic Candidate: ״משפחה חשובה, לא מחפש תקשורת מרחוק״");
    expect(prose.staffRationale).toContain("אותו נושא מופיע");
    expect(prose.staffRationale).toContain("״תקשורת״ (תיאור הקשר או האדם המבוקש)");
    expect(prose.staffRationale).toContain("גם ניסוח שלילי או העדפה");
    expect(prose.staffRationale).toContain("אין בכך אימות תכונה או מילוי העדפה");
    expect(prose.otherNarrative).not.toMatch(/אותו נושא|מפה|תקשורת מרחוק/);
    expect(prose.sources[0]).toContain("ציטוטי התיאור העצמי");
    expect(prose.staffRationale).not.toContain("—");
    const bounded = explainDiscoveryPair(owner, { ...b, about: "x".repeat(1000) }, [], [], map, 70);
    expect(bounded.staffRationale).toContain("x".repeat(300)); expect(bounded.staffRationale).not.toContain("x".repeat(301));
  });
  it("uses only own map evidence and counterpart prose is invariant to all map fields", () => {
    const document = { ...emptyClickMap(), phase: "after" as const, relationship: "OWN_PRIVATE_RELATIONSHIP", priorities: [{ title: "OWN_PRIVATE_PRIORITY", detail: "Needs to be checked, not candidate trait", source: "said" as const }] };
    const map = decodeDiscoveryMap({ revision: 4, draftJson: JSON.stringify(document) });
    const withMap = explainDiscoveryPair(owner, candidate, [], [], map, 71);
    const noMap = explainDiscoveryPair(owner, candidate, [], [], decodeDiscoveryMap(), 71);
    expect(withMap.staffRationale).toContain("OWN_PRIVATE_PRIORITY");
    expect(withMap.clickNarrative).toContain("OWN_PRIVATE_RELATIONSHIP");
    expect(withMap.otherNarrative).toBe(noMap.otherNarrative);
    expect(withMap.otherNarrative).not.toMatch(/OWN_PRIVATE|מפה|פגישה|קליק/);
    expect(withMap.staffRationale).toContain("לא אומתו");
    expect(withMap.staffRationale).not.toMatch(/עוגן|אישיות יציבה|מנהיג/);
  });
  it("never interprets a before or bad map as proof of a meeting", () => {
    const before = decodeDiscoveryMap({ revision: 2, draftJson: JSON.stringify({ ...emptyClickMap(), phase: "before" }) });
    expect(before.phase).toBe("before");
    const prose = explainDiscoveryPair(owner, candidate, [], [], before, 71);
    expect(prose.clickNarrative).toContain("אין בכך אישור שנערכה פגישה");
    const invalid = decodeDiscoveryMap({ revision: 3, draftJson: "{bad" });
    expect(invalid.document).toBeNull(); expect(invalid.phase).toBe("unavailable");
    expect(explainDiscoveryPair(owner, candidate, [], [], invalid, 71).clickNarrative).toContain("אין כאן מידע מאומת ממפה או מפגישה");
  });
});

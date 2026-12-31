import { describe, expect, it } from "vitest";
import { followupWhatsAppHref, getFollowupTrackingSummary, isActiveFollowupMatch, isCurrentFollowupDetails, selectMatchFollowup, type MatchFollowupDetails } from "../shared/matchFollowup";
import { hasMutualYes } from "../shared/matchLifecycle";
const DAY = 86_400_000, now = 1_000 * DAY;
const pair = (id = 1, overrides: Partial<MatchFollowupDetails> = {}): MatchFollowupDetails => ({
  id, singleAId: id * 2, singleBId: id * 2 + 1, status: "matched", approvedByA: true, approvedByB: true,
  matchedAt: now - id * DAY, singleAName: "אייל בדיקה", singleBName: "יעל סינתטית",
  singleAPhone: "050-123-4567", singleBPhone: "+972 52 765 4321", ...overrides,
});
describe("full follow-up selector and honest duration policy", () => {
  it("defaults to all 84 active pairs, sorting the full input before the 50-item rendering window", () => {
    const rows = Array.from({ length: 84 }, (_, i) => pair(i + 1));
    const original = [...rows];
    const result = selectMatchFollowup(rows, undefined, "", now);
    expect(result.counts).toEqual({ all: 84, active: 84, released: 0 });
    expect(result.items.map(m => m.id)).toEqual(Array.from({ length: 84 }, (_, i) => 84 - i));
    expect(result.items.slice(0, 50).at(-1)?.id).toBe(35);
    expect(rows).toEqual(original);
  });
  it("uses identical active membership for counts/list and preserves ended/released historical approvals", () => {
    const rows = [pair(1), pair(2, { status: "proposed" }), pair(3, { returnedToPoolAt: now - DAY }), pair(4, { matchDetailStatus: "ended" }), pair(5, { approvedByA: false, approvedByB: false, matchedAt: null })];
    expect(selectMatchFollowup(rows, "active", "", now)).toMatchObject({ counts: { all: 4, active: 2, released: 1 }, items: [expect.objectContaining({ id: 2 }), expect.objectContaining({ id: 1 })] });
    expect(selectMatchFollowup(rows, "all", "", now).items).toHaveLength(4);
    expect(selectMatchFollowup(rows, "released", "", now).items.map(m => m.id)).toEqual([3]);
    expect(isActiveFollowupMatch(rows[3])).toBe(false);
    expect(hasMutualYes(rows[2])).toBe(true); expect(hasMutualYes(rows[3])).toBe(true);
  });
  it.each(["אייל", "יעל", "  יעל  "])("searches both participant names before list window without erasing counts (%s)", search => {
    const rows = [pair(1), pair(2, { singleAName: "אחר", singleBName: "אחרת" })];
    const result = selectMatchFollowup(rows, "active", search, now);
    expect(result.items.map(m => m.id)).toEqual([1]); expect(result.counts.active).toBe(2);
  });
  it("uses priority matched/contact/proposed dates only when finite positive and not future; unknowns last with stable ID ties", () => {
    const rows = [pair(7, { matchedAt: null }), pair(6, { matchedAt: now + DAY, contactRevealedAt: now - 8 * DAY }),
      pair(4, { matchedAt: NaN, contactRevealedAt: Infinity, proposedAt: now - 10 * DAY }), pair(3, { matchedAt: 0, proposedAt: now - 10 * DAY }),
      pair(2, { matchedAt: now - 5 * DAY, contactRevealedAt: now - 20 * DAY }), pair(8, { matchedAt: -1, contactRevealedAt: now + DAY })];
    expect(selectMatchFollowup(rows, "active", "", now).items.map(m => m.id)).toEqual([3, 4, 6, 2, 7, 8]);
    expect(getFollowupTrackingSummary(rows[0], now)).toMatchObject({ daysInMatch: null, durationMs: null, label: expect.stringContaining("אינו ידוע") });
    expect(getFollowupTrackingSummary(rows[0], now).label).not.toContain("0 ימים");
    expect(selectMatchFollowup([...rows].reverse(), "active", "", now).items.map(m => m.id)).toEqual([3, 4, 6, 2, 7, 8]);
  });
  it("preserves known duration at release rather than letting it continue growing", () => {
    const row = pair(1, { matchedAt: now - 20 * DAY, returnedToPoolAt: now - 5 * DAY });
    expect(getFollowupTrackingSummary(row, now)).toMatchObject({ state: "released", daysInMatch: 15 });
    expect(getFollowupTrackingSummary(row, now + 30 * DAY).daysInMatch).toBe(15);
  });
  it.each([now + DAY, now - 30 * DAY, Infinity])("does not invent release duration for invalid or pre-start end %s", ended => {
    expect(getFollowupTrackingSummary(pair(1, { returnedToPoolAt: ended }), now).daysInMatch).toBeNull();
  });
});
describe("manual WhatsApp recipient binding", () => {
  it.each(["A", "B"] as const)("addresses only actual side %s and names the other without contact details or assumed relationship", side => {
    const url = new URL(followupWhatsAppHref(pair(), side)!);
    expect(url.hostname).toBe("wa.me"); expect(url.pathname).toBe(side === "A" ? "/972501234567" : "/972527654321");
    const name = side === "A" ? "אייל בדיקה" : "יעל סינתטית", other = side === "A" ? "יעל סינתטית" : "אייל בדיקה";
    expect(url.searchParams.get("text")).toBe(`היי ${name}, זו הילית. רציתי לשמוע איך מתקדם הקשר עם ${other}. האם אתם עדיין יחד? אם הקשר הסתיים, אשמח לעדכון כדי שנוכל להמשיך בחיפוש.`);
    expect(url.searchParams.get("text")).not.toMatch(/\d|—|את\/ה/);
  });
  it.each([null, "", "123", "+1 555 123 4567", "0501234567x"])("fails closed on missing or invalid chosen-side phone (%s) without falling back to B", phone => {
    const row = pair(1, { singleAPhone: phone });
    expect(followupWhatsAppHref(row, "A")).toBeNull(); expect(followupWhatsAppHref(row, "B")).not.toBeNull();
  });
  it("blocks missing names, ended/released details and mismatched identity", () => {
    expect(followupWhatsAppHref(pair(1, { singleAName: undefined }), "B")).toBeNull();
    expect(followupWhatsAppHref(pair(1, { matchDetailStatus: "ended" }), "A")).toBeNull();
    expect(followupWhatsAppHref(pair(1, { returnedToPoolAt: now }), "A")).toBeNull();
    for (const detail of [null, pair(2), pair(1, { singleAId: 999 }), pair(1, { singleBId: 2 })]) expect(isCurrentFollowupDetails(pair(), detail)).toBe(false);
    expect(isCurrentFollowupDetails(pair(), pair())).toBe(true);
  });
});

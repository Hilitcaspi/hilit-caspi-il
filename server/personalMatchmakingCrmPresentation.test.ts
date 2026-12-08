import { describe, expect, it } from "vitest";
import { meetingInputValue, parseJerusalemMeetingInput, personalProgressLabel } from "../client/src/lib/personalMatchmakingCrmPresentation";

describe("personal matchmaking CRM dates", () => {
  it.each([
    ["2026-12-08T19:00", "2026-12-08T19:00:00+02:00"],
    ["2026-07-08T12:15", "2026-07-08T12:15:00+03:00"],
    ["2026-12-11T23:59", "2026-12-11T23:59:00+02:00"],
  ])("interprets %s in Israel and roundtrips", (local, expected) => {
    const timestamp = Date.parse(expected);
    expect(parseJerusalemMeetingInput(local)).toBe(timestamp);
    expect(meetingInputValue(timestamp)).toBe(local);
  });
  it.each(["", "2026-02-30T12:00", "2026-12-08T25:00", "2026-12-08", "2026-03-27T02:30"])("rejects invalid or nonexistent local time %s", input => {
    expect(parseJerusalemMeetingInput(input)).toBeNull();
  });
  it("does not turn missing assignments into fake zero progress", () => {
    expect(personalProgressLabel(null, 6)).toContain("מעקב שיוך");
    expect(personalProgressLabel(0, 6)).toBe("0 מתוך 6 הצעות נמסרו במסגרת השירות");
    expect(personalProgressLabel(6, 6)).toBe("6 מתוך 6 הצעות נמסרו במסגרת השירות");
  });
});

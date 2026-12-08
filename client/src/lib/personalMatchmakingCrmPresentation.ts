export const personalPurchaseStatusLabels: Record<string, string> = {
  pending_profile: "נרכש, ממתין להשלמת פרופיל",
  awaiting_meeting: "ממתין לתיאום פגישה",
  active: "בחיפוש אישי",
  continuing: "ממשיכים עד השלמת ההצעות",
  completed: "היעד הושלם",
  requires_review: "רכישה מאומתת, נדרשת בדיקת תנאי השירות",
};
const meetingFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
export function meetingInputValue(timestamp: number | null | undefined): string {
  if (!timestamp || !Number.isFinite(timestamp)) return "";
  return meetingFormatter.format(new Date(timestamp)).slice(0, 16).replace(" ", "T");
}
/** Interpret an admin datetime-local field explicitly in Israel, not browser timezone. */
export function parseJerusalemMeetingInput(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const wallClockUtc = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(wallClockUtc)) return null;
  let candidate = wallClockUtc;
  for (let i = 0; i < 3; i++) {
    const represented = Date.parse(meetingFormatter.format(new Date(candidate)).replace(" ", "T")+"Z");
    candidate = wallClockUtc - (represented - candidate);
  }
  return meetingInputValue(candidate) === value ? candidate : null;
}
export function personalProgressLabel(delivered: number | null | undefined, target: number): string {
  return Number.isInteger(delivered) && Number(delivered) >= 0
    ? `${delivered} מתוך ${target} הצעות נמסרו במסגרת השירות`
    : `יעד ${target} הצעות · מעקב שיוך הצעות ממתין להפעלה`;
}

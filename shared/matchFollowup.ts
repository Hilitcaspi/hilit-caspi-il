import { hasMutualYes, type MatchLifecycleLike } from "./matchLifecycle";
import { normalizeIsraeliPhone } from "./profileValidation";

export type MatchFollowupFilter = "all" | "active" | "released";
export type MatchFollowupLike = MatchLifecycleLike & { id: number; singleAName?: string; singleBName?: string };
export type MatchFollowupDetails = MatchFollowupLike & {
  singleAId: number; singleBId: number;
  singleAPhone?: string | null; singleBPhone?: string | null;
};
const DAY_MS = 86_400_000;

export function isActiveFollowupMatch(match: MatchLifecycleLike): boolean {
  return hasMutualYes(match) && !match.returnedToPoolAt && match.matchDetailStatus !== "ended";
}

function knownTimestamp(value: number | null | undefined, now: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= now ? value : null;
}

/** Dates are evidence, never inferred from the record's creation or a missing value. */
export function getFollowupTrackingSummary(match: MatchLifecycleLike, now = Date.now()) {
  const mutualYes = hasMutualYes(match);
  const startedAt = [match.matchedAt, match.contactRevealedAt, match.proposedAt]
    .map(value => knownTimestamp(value, now)).find(value => value !== null) ?? null;
  const state = !mutualYes ? "not_mutual" : match.returnedToPoolAt ? "released"
    : match.matchDetailStatus === "ended" ? "ended" : "active";
  const endedAt = state === "released" ? knownTimestamp(match.returnedToPoolAt, now)
    : state === "active" ? now : null;
  const durationMs = startedAt !== null && endedAt !== null && endedAt >= startedAt ? endedAt - startedAt : null;
  const daysInMatch = durationMs === null ? null : Math.floor(durationMs / DAY_MS);
  const labels: Record<string, string> = { talking: "עדיין בקשר", dating: "יוצאים", met: "נפגשו", together: "בזוגיות" };
  const durationLabel = daysInMatch === null ? "משך ההתאמה אינו ידוע" : `${daysInMatch} ימים`;
  const label = state === "not_mutual" ? "לא נוצרה התאמה הדדית"
    : state === "released" ? daysInMatch === null ? `חזרו למאגר · ${durationLabel}` : `חזרו למאגר אחרי ${daysInMatch} ימים`
    : state === "ended" ? "ההתאמה הסתיימה · מועד הסיום אינו ידוע"
    : `${labels[match.matchDetailStatus || ""] || "עדיין בהתאמה"} · ${durationLabel}`;
  return { mutualYes, state, startedAt, durationMs, daysInMatch, label };
}

/** Full membership/counts and longest-known duration order, before any rendering window. */
export function selectMatchFollowup<T extends MatchFollowupLike>(
  matches: readonly T[], filter: MatchFollowupFilter = "active", search = "", now = Date.now(),
) {
  const all = matches.filter(hasMutualYes);
  const active = all.filter(isActiveFollowupMatch);
  const released = all.filter(match => Boolean(match.returnedToPoolAt));
  const query = search.trim().toLowerCase();
  const items = (filter === "active" ? active : filter === "released" ? released : all)
    .filter(match => !query || [match.singleAName, match.singleBName].some(name => (name || "").toLowerCase().includes(query)))
    .map(match => ({ match, duration: getFollowupTrackingSummary(match, now).durationMs }))
    .sort((a, b) => {
      if (a.duration === null && b.duration !== null) return 1;
      if (b.duration === null && a.duration !== null) return -1;
      return (b.duration ?? 0) - (a.duration ?? 0) || a.match.id - b.match.id;
    }).map(({ match }) => match);
  return { items, counts: { all: all.length, active: active.length, released: released.length } };
}

/** Never borrow identity/phone data from another pair, even on a cached query error. */
export function isCurrentFollowupDetails(match: MatchFollowupDetails, details: MatchFollowupDetails | null | undefined): details is MatchFollowupDetails {
  return !!details && details.id === match.id && details.singleAId === match.singleAId && details.singleBId === match.singleBId
    && Number.isSafeInteger(details.singleAId) && details.singleAId > 0
    && Number.isSafeInteger(details.singleBId) && details.singleBId > 0 && details.singleAId !== details.singleBId;
}

export function followupWhatsAppHref(details: MatchFollowupDetails, side: "A" | "B"): string | null {
  if (!isActiveFollowupMatch(details)) return null;
  const name = (side === "A" ? details.singleAName : details.singleBName)?.trim();
  const other = (side === "A" ? details.singleBName : details.singleAName)?.trim();
  const phone = normalizeIsraeliPhone((side === "A" ? details.singleAPhone : details.singleBPhone) || "");
  if (!name || !other || !phone) return null;
  const text = `היי ${name}, זו הילית. רציתי לשמוע איך מתקדם הקשר עם ${other}. האם אתם עדיין יחד? אם הקשר הסתיים, אשמח לעדכון כדי שנוכל להמשיך בחיפוש.`;
  return `https://wa.me/972${phone.slice(1)}?text=${encodeURIComponent(text)}`;
}

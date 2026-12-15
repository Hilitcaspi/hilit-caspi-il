import { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import type { ClickMapCompletion } from "@shared/clickMapCompletion";
import {
  clickMapDate,
  clickMapSecondaryButton,
} from "@/components/ClickMapView";

export const CLICK_MAP_ACTIVITY_LABELS = {
  awaiting: "טרם אושר סופית",
  edited: "עודכנה, ממתינה לאישור סופי",
  finalized: "נוסח סופי אושר",
} as const;

// A previous response (including legacy "approved") is not a final confirmation.
export function clickMapCompletionStatus(
  completion: ClickMapCompletion | null | undefined,
  publishedRevision: number | null,
  hasCurrentEdit: boolean
): keyof typeof CLICK_MAP_ACTIVITY_LABELS {
  if (
    completion?.isCurrent &&
    publishedRevision !== null &&
    completion.publishedRevision === publishedRevision
  )
    return "finalized";
  return hasCurrentEdit ? "edited" : "awaiting";
}

/** Reading a map never marks it reviewed. Only this explicit action does. */
export function ClickMapReviewButton({
  singleId,
  completion,
}: {
  singleId: number;
  completion: ClickMapCompletion;
}) {
  const utils = trpc.useUtils();
  const review = trpc.clickMap.markReviewed.useMutation();
  const [error, setError] = useState("");
  const [reviewedConfirmation, setReviewedConfirmation] = useState<
    number | null
  >(null);
  const reviewed =
    completion.reviewedAt !== null ||
    reviewedConfirmation === completion.confirmedAt;

  return (
    <div className="min-w-0">
      {reviewed ? (
        <p className="text-xs leading-6 text-[#665a77]" role="status">
          נקרא בצוות
          {completion.reviewedAt !== null
            ? ` · ${clickMapDate(completion.reviewedAt)} · שעון ישראל`
            : " · סומן כעת"}
        </p>
      ) : (
        <button
          type="button"
          disabled={review.isPending || !completion.isCurrent}
          className={clickMapSecondaryButton}
          onClick={async () => {
            if (review.isPending || !completion.isCurrent) return;
            setError("");
            try {
              await review.mutateAsync({
                singleId,
                confirmedAt: completion.confirmedAt,
              });
              setReviewedConfirmation(completion.confirmedAt);
              await Promise.all([
                utils.clickMap.get.invalidate({ singleId }),
                utils.clickMap.activity.invalidate(),
              ]);
            } catch {
              setError(
                "הסימון כנקרא לא הושלם. ייתכן שהאישור השתנה; יש לרענן את המצב לפני ניסיון נוסף."
              );
            }
          }}
        >
          <CheckCheck size={15} aria-hidden="true" />
          {review.isPending ? "מסמנת כנקרא…" : "סימון כנקרא"}
        </button>
      )}
      {error && (
        <p
          role="alert"
          className="mt-2 max-w-xl text-xs leading-6 text-rose-800"
        >
          {error}
        </p>
      )}
    </div>
  );
}

function useVisibleFocusedPage() {
  const [active, setActive] = useState(
    () =>
      typeof document !== "undefined" &&
      document.visibilityState === "visible" &&
      document.hasFocus()
  );
  useEffect(() => {
    const update = () =>
      setActive(document.visibilityState === "visible" && document.hasFocus());
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    update();
    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
    };
  }, []);
  return active;
}

function AuthorizedActivity() {
  const active = useVisibleFocusedPage();
  const notified = useRef(new Set<string>());
  const activity = trpc.clickMap.activity.useQuery(undefined, {
    enabled: active,
    retry: false,
    staleTime: 30_000,
    refetchInterval: active ? 60_000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  const items = activity.data?.items ?? [];
  const unread = activity.data?.unreadCount ?? 0;
  const edited = items.filter(item => item.status === "edited").length;

  useEffect(() => {
    if (!active || activity.isError) return;
    for (const item of activity.data?.items ?? []) {
      const completion = item.completion;
      if (
        item.status !== "finalized" ||
        !completion?.isCurrent ||
        completion.publishedRevision !== item.publishedRevision ||
        completion.reviewedAt !== null
      )
        continue;
      const key = `${item.singleId}:${completion.confirmedAt}`;
      if (notified.current.has(key)) continue;
      notified.current.add(key);
      toast.success(`הנוסח הסופי של ${item.firstName} אושר`, {
        description: `${clickMapDate(completion.confirmedAt)} · שעון ישראל. האישור ממתין לקריאה באזור הצוות.`,
        action: {
          label: "לפתיחת המפה",
          onClick: () =>
            window.location.assign(`/crm/click-map/${item.singleId}`),
        },
      });
    }
  }, [active, activity.data, activity.isError]);

  const priority = (item: (typeof items)[number]) =>
    item.status === "finalized" &&
    item.completion?.isCurrent &&
    item.completion.reviewedAt === null
      ? 0
      : item.status === "edited"
        ? 1
        : 2;
  const ordered = [...items].sort(
    (a, b) => priority(a) - priority(b) || b.updatedAt - a.updatedAt
  );

  return (
    <details
      className="mb-4 min-w-0 rounded-xl border border-[#191265]/15 bg-white text-[#191265] shadow-sm"
      dir="rtl"
    >
      <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 px-4 py-3 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#191265]">
        <Bell size={16} aria-hidden="true" />
        <span>פעילות מפת הקליק</span>
        {activity.data && (
          <span className="rounded-full bg-[#f3eef8] px-2 py-1 text-xs">
            {unread} אישורים סופיים שלא נקראו · {edited} ממתינות לאישור סופי
          </span>
        )}
        <span className="mr-auto text-xs text-[#665a77]">פתיחה / סגירה</span>
      </summary>
      <div className="border-t border-[#191265]/10 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-2xl text-xs leading-6 text-[#665a77]">
            כאן נשמרים עדכונים ואישורים סופיים של עד 100 המפות האחרונות שפורסמו.
            פתיחת מפה אינה מסמנת אישור כנקרא. זו התראה בתוך אזור הצוות בלבד, לא
            דוא״ל או התראת דפדפן. המצב מתרענן בכל דקה כשהעמוד גלוי ובמיקוד.
          </p>
          <button
            type="button"
            className={clickMapSecondaryButton}
            disabled={activity.isFetching}
            onClick={() => void activity.refetch()}
          >
            <RefreshCw size={14} aria-hidden="true" /> רענון פעילות
          </button>
        </div>
        {activity.isError && (
          <p
            role="alert"
            className="mt-3 rounded-lg bg-rose-50 p-3 text-xs leading-6 text-rose-800"
          >
            טעינת הפעילות נכשלה.{" "}
            {activity.data
              ? "מוצג המידע האחרון שנטען, ולא מצב מעודכן."
              : "אין כרגע מידע מעודכן להצגה."}{" "}
            אפשר לנסות שוב ברענון פעילות.
          </p>
        )}
        {!activity.data && !activity.isError && (
          <p role="status" className="mt-3 text-xs text-[#665a77]">
            {active
              ? "טוענת פעילות…"
              : "הפעילות תיטען כשהעמוד יהיה גלוי ובמיקוד."}
          </p>
        )}
        {activity.data && ordered.length === 0 && (
          <p className="mt-3 text-sm text-[#665a77]">
            עדיין אין פעילות במפות מפורסמות להצגה.
          </p>
        )}
        <ul className="mt-3 max-h-96 space-y-3 overflow-y-auto">
          {ordered.map(item => {
            const completion = item.completion;
            const status = clickMapCompletionStatus(
              completion,
              item.publishedRevision,
              item.status === "edited"
            );
            return (
              <li
                key={item.singleId}
                className="flex min-w-0 flex-wrap items-start justify-between gap-3 rounded-lg border border-[#191265]/10 p-3"
              >
                <div className="min-w-0">
                  <a
                    href={`/crm/click-map/${item.singleId}`}
                    className="inline-flex min-h-11 max-w-full items-center break-words text-sm font-medium underline decoration-[#191265]/30 underline-offset-4"
                  >
                    מפת הקליק · {item.firstName}
                  </a>
                  <p
                    className={`text-xs leading-6 ${status === "finalized" ? "text-emerald-800" : "text-[#665a77]"}`}
                  >
                    {CLICK_MAP_ACTIVITY_LABELS[status]}
                  </p>
                  <p className="text-xs leading-6 text-[#665a77]">
                    {status === "finalized" && completion
                      ? `אושר ${clickMapDate(completion.confirmedAt)}`
                      : `עודכן ${clickMapDate(item.updatedAt)}`}{" "}
                    · שעון ישראל
                    {status === "finalized" && completion?.reviewedAt === null
                      ? " · טרם נקרא בצוות"
                      : ""}
                  </p>
                </div>
                {status === "finalized" && completion && (
                  <ClickMapReviewButton
                    key={`${item.singleId}:${completion.confirmedAt}`}
                    singleId={item.singleId}
                    completion={completion}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}

export default function ClickMapActivity() {
  const { user, loading, error } = useAuth();
  const authorized =
    !loading &&
    !error &&
    Boolean(
      user &&
        (user.role === "admin" ||
          ("isTeamMember" in user && user.isTeamMember === true))
    );
  // Do not mount the query or display cached staff data before auth succeeds.
  return authorized ? <AuthorizedActivity /> : null;
}

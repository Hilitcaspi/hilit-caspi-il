import { useId, useState } from "react";
import { Calendar, ChevronDown, HeartHandshake, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import {
  meetingInputValue,
  parseJerusalemMeetingInput,
  personalPurchaseStatusLabels,
} from "@/lib/personalMatchmakingCrmPresentation";

const displayDate = (timestamp: number | null | undefined) =>
  timestamp
    ? new Intl.DateTimeFormat("he-IL", {
        timeZone: "Asia/Jerusalem",
        dateStyle: "medium",
      }).format(new Date(timestamp))
    : "טרם נקבע";

export type PersonalMatchmakingPurchasesProps = {
  /** Compatibility fallback. Parent should navigate to the focused Click member, not ordinary profiles. */
  onFindMatch?: (singleId: number) => void;
  onOpenClickMember?: (singleId: number, purchaseId: number) => void;
  onViewProfile?: (singleId: number) => void;
};

export default function PersonalMatchmakingPurchases({
  onFindMatch,
  onOpenClickMember,
}: PersonalMatchmakingPurchasesProps) {
  const { user, loading, error } = useAuth();
  const canAccess =
    !loading &&
    !error &&
    (user?.role === "admin" ||
      Boolean(user && "isTeamMember" in user && user.isTeamMember === true));
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [cursor, setCursor] = useState<number | undefined>();
  const [previousCursors, setPreviousCursors] = useState<
    (number | undefined)[]
  >([]);
  const [meetingDrafts, setMeetingDrafts] = useState<Record<number, string>>(
    {}
  );
  // This query also reconciles purchases on the server: never fetch an untouched, closed panel.
  const purchases = trpc.personalMatchmaking.listPurchases.useQuery(
    { cursor, limit: 30 },
    {
      enabled: canAccess && open,
      staleTime: 0,
      refetchOnWindowFocus: open,
    }
  );
  const utils = trpc.useUtils();
  const refresh = () => {
    void utils.personalMatchmaking.listPurchases.invalidate();
  };
  const setMeeting = trpc.personalMatchmaking.setMeeting.useMutation({
    onSuccess: (_result, input) => {
      refresh();
      const ownerId = purchases.data?.items.find(
        row => row.id === input.purchaseId
      )?.singleId;
      if (ownerId) {
        void utils.personalMatchmaking.candidates.invalidate({
          singleId: ownerId,
        });
      }
      toast.success("מועד הפגישה בפועל נשמר. החיפוש מתחיל ממועד זה.");
    },
    onError: err => toast.error(err.message || "מועד הפגישה לא נשמר"),
  });
  if (!canAccess) return null;

  const saveMeeting = (purchaseId: number, current: number | null) => {
    const input = meetingDrafts[purchaseId] ?? meetingInputValue(current);
    const meetingAt = parseJerusalemMeetingInput(input);
    if (meetingAt === null || meetingAt > Date.now()) {
      toast.error("יש להזין פגישה שכבר התקיימה, לפי שעון ישראל.");
      return;
    }
    setMeeting.mutate({ purchaseId, meetingAt });
  };

  return (
    <section
      dir="rtl"
      className="rounded-2xl border border-violet-200 bg-[#fbf8ff] p-3 shadow-sm sm:p-4"
      aria-label="ניהול רכישות Click"
    >
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            setOpen(value => !value);
            setHasOpened(true);
          }}
          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl text-right text-[#191265] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <span className="flex min-w-0 items-center gap-2 text-base font-bold">
            <HeartHandshake size={19} aria-hidden="true" /> רכישות שטרם הושלם
            להן פרופיל
          </span>
          <ChevronDown
            size={19}
            aria-hidden="true"
            className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
      </h2>
      {/* Keep mounted after the first opening: collapsing must not discard any editor's draft. */}
      <div id={panelId} hidden={!open}>
        {hasOpened && (
          <>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-violet-100 pt-3">
              <p className="max-w-2xl text-xs leading-5 text-[#655774]">
                רכישות ללא פרופיל מופיעות כאן. מועמדים, מפות ושליחה מנוהלים רק
                בסביבת Click של החבר.
              </p>
              <button
                type="button"
                onClick={refresh}
                disabled={purchases.isFetching}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-violet-200 bg-white px-3 py-2 text-xs font-bold text-[#191265] disabled:opacity-50"
              >
                <RefreshCw size={14} aria-hidden="true" /> רענון רכישות
              </button>
            </div>
            {purchases.isError && (
              <p
                role="alert"
                className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-800"
              >
                {purchases.data
                  ? "רענון הרכישות לא הצליח. מוצג המידע מהטעינה האחרונה; הטיוטה הפתוחה נשמרת. אפשר לנסות שוב ברענון."
                  : "הרכישות לא נטענו. אפשר לנסות שוב ברענון."}
              </p>
            )}
            {purchases.isLoading ? (
              <p className="p-4 text-center text-sm text-[#191265]">
                רכישות מאומתות בטעינה...
              </p>
            ) : !purchases.data ? null : !purchases.data.items.length ? (
              <p className="mt-3 rounded-xl bg-white p-3 text-sm text-[#655774]">
                אין כרגע רכישות בעמוד זה.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {!purchases.data.items.some(
                  row => !row.singleId || row.status === "pending_profile"
                ) && (
                  <p className="rounded-lg bg-white p-3 text-xs text-[#655774]">
                    אין בעמוד זה רכישות שממתינות להשלמת פרופיל.
                  </p>
                )}
                {purchases.data.items
                  .filter(
                    row => !row.singleId || row.status === "pending_profile"
                  )
                  .map(row => renderPurchase(row))}
                {purchases.data.items.some(
                  row => row.singleId && row.status !== "pending_profile"
                ) && (
                  <details className="rounded-xl border border-violet-100 bg-white p-3 text-xs text-[#655774]">
                    <summary className="min-h-11 cursor-pointer font-bold text-[#191265]">
                      פרטי ניהול של רכישות עם פרופיל
                    </summary>
                    <div className="space-y-2">
                      {purchases.data.items
                        .filter(
                          row =>
                            row.singleId && row.status !== "pending_profile"
                        )
                        .map(row => renderPurchase(row))}
                    </div>
                  </details>
                )}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#655774]">
              <p>
                הדפדוף כולל את כל הרכישות; רכישות עם פרופיל מופיעות בפרטי הניהול
                בלבד.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!previousCursors.length || purchases.isFetching}
                  onClick={() => {
                    setCursor(previousCursors.at(-1));
                    setPreviousCursors(stack => stack.slice(0, -1));
                  }}
                  className="min-h-10 rounded-lg border border-violet-200 px-3 disabled:opacity-40"
                >
                  הקודם
                </button>
                <button
                  type="button"
                  disabled={!purchases.data?.nextCursor || purchases.isFetching}
                  onClick={() => {
                    setPreviousCursors(stack => [...stack, cursor]);
                    setCursor(purchases.data?.nextCursor ?? undefined);
                  }}
                  className="min-h-10 rounded-lg border border-violet-200 px-3 disabled:opacity-40"
                >
                  הבא
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );

  function renderPurchase(
    row: NonNullable<typeof purchases.data>["items"][number]
  ) {
    return (
      <article
        key={row.id}
        data-personal-purchase={row.id}
        className="min-w-0 rounded-xl border border-violet-100 bg-white p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="min-w-0 break-words text-sm font-bold text-[#191265]">
            {row.fullName || "רכישה ללא שם"}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-full bg-violet-50 px-2 py-1 text-[11px] text-violet-900">
              {personalPurchaseStatusLabels[row.status] || row.status}
            </span>
            {row.priorityMeeting && (
              <span className="rounded-full bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-900">
                Plus · קדימות בקבלת תאריך
              </span>
            )}
          </div>
        </div>
        <p className="mt-2 text-xs font-bold text-[#191265]">
          {Number.isInteger(row.deliveredPersonalCount) &&
          row.deliveredPersonalCount !== null
            ? `${row.deliveredPersonalCount} מתוך ${row.proposalTarget} התאמות קליק הוצעו בפועל`
            : `יעד מינימום: ${row.proposalTarget} התאמות קליק`}
        </p>
        <p className="mt-0.5 text-[11px] leading-5 text-[#766a82]">
          {row.meetingAt
            ? `פגישה: ${displayDate(row.meetingAt)} · תקופת החיפוש עד ${displayDate(row.serviceEndsAt)}`
            : "הפגישה טרם תועדה · תקופת החיפוש עדיין לא התחילה"}
        </p>
        <details className="mt-2 text-xs text-[#655774]">
          <summary className="min-h-8 cursor-pointer font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
            פרטי השירות והיסטוריית ההצעות
          </summary>
          <div className="space-y-1.5 pb-2 leading-5">
            <p className="text-[#766a82]">אושרה {displayDate(row.paidAt)}</p>
            {row.status === "completed" && (
              <p>
                יעד המינימום הושלם. אפשר להמשיך לשמור פוטנציאל ולתעד התאמות קליק
                נוספות.
              </p>
            )}
            <p>
              {row.meetingAt
                ? `פגישה: ${displayDate(row.meetingAt)} · שלושה חודשים עד ${displayDate(row.serviceEndsAt)}. אם היעד לא הושלם ממשיכים ללא תשלום נוסף.`
                : "הפגישה טרם תועדה. שעון החיפוש עדיין לא התחיל."}
            </p>
            {row.priorityMeeting && (
              <p className="text-amber-800">
                קדימות במתן תאריך לפגישה עם הילית, כי מספר שעות הפגישה מוגבל.
              </p>
            )}
            {row.assignedProposals.length > 0 && (
              <details>
                <summary className="min-h-8 cursor-pointer font-bold">
                  היסטוריית ההצעות של השירות
                </summary>
                <ul className="mt-1 space-y-1.5">
                  {row.assignedProposals.map(proposal => (
                    <li
                      key={proposal.id}
                      className="rounded-lg bg-violet-50 p-2"
                    >
                      <span className="font-semibold">
                        {proposal.candidateName || "שם אינו זמין"}
                      </span>
                      <span>
                        {" "}
                        · הצעה {proposal.matchId} ·{" "}
                        {proposal.status === "delivered"
                          ? `נמסרה ${displayDate(proposal.sentAt)}`
                          : "משויכת, טרם נמסרה"}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <details>
              <summary className="min-h-8 cursor-pointer">
                פרטי תיאום לצוות
              </summary>
              <p dir="ltr" className="mt-1 break-all text-right">
                {row.email}
              </p>
              {row.phone && (
                <p dir="ltr" className="mt-1 text-right">
                  {row.phone}
                </p>
              )}
            </details>
          </div>
        </details>
        <div className="mt-2 flex flex-wrap items-start gap-2">
          <details
            data-personal-meeting-editor={row.id}
            className="group w-full min-w-0 rounded-lg border border-violet-200 sm:w-auto sm:flex-1"
          >
            <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-bold text-[#191265] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-1.5">
                <Calendar size={14} aria-hidden="true" /> מועד הפגישה הראשונית
              </span>
              <ChevronDown
                size={15}
                aria-hidden="true"
                className="shrink-0 transition-transform group-open:rotate-180"
              />
            </summary>
            <div className="space-y-3 border-t border-violet-100 p-3">
              <p className="text-xs leading-6 text-[#766a82]">
                מזינים את מועד הפגישה שכבר התקיימה. ספירת שלושת החודשים מתחילה
                ממועד זה, לפי שעון ישראל.
              </p>
              <label
                className="block min-w-0 text-xs font-bold text-[#191265]"
                htmlFor={`personal-meeting-${row.id}`}
              >
                מועד הפגישה שהתקיימה, שעון ישראל
                <input
                  id={`personal-meeting-${row.id}`}
                  type="datetime-local"
                  value={
                    meetingDrafts[row.id] ?? meetingInputValue(row.meetingAt)
                  }
                  onChange={event =>
                    setMeetingDrafts(drafts => ({
                      ...drafts,
                      [row.id]: event.target.value,
                    }))
                  }
                  className="mt-1 block min-h-10 w-full min-w-0 rounded-lg border border-violet-200 bg-white px-2 text-sm"
                />
              </label>
              <button
                type="button"
                onClick={() => saveMeeting(row.id, row.meetingAt)}
                disabled={setMeeting.isPending}
                className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-[#191265] px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                <Calendar size={14} aria-hidden="true" /> שמירת פגישה בפועל
              </button>
            </div>
          </details>
          {row.singleId && (
            <button
              type="button"
              disabled={!onOpenClickMember && !onFindMatch}
              onClick={() => {
                if (onOpenClickMember) onOpenClickMember(row.singleId!, row.id);
                else onFindMatch?.(row.singleId!);
              }}
              className="min-h-11 rounded-lg border border-violet-200 px-3 py-2 text-xs font-bold text-[#191265] disabled:opacity-40"
            >
              פתיחת סביבת Click של החבר
            </button>
          )}
        </div>
      </article>
    );
  }
}

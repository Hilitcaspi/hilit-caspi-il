import { useRef, useState } from "react";
import type {
  ProfileSelfPauseAction,
  ProfileSelfPauseChange,
  ProfileSelfPauseState,
} from "@shared/profileSelfPause";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export type ProfilePauseControlProps = {
  /** Parent queries profileSelfPause.getState with the verified email + token; never infer from isActive. */
  state?: ProfileSelfPauseState;
  isLoading: boolean;
  isRefreshing?: boolean;
  loadError?: boolean;
  onRefresh: () => Promise<void>;
  /** Resolves only with the server's committed, verified state. Parent must update its query cache. */
  onChange: (input: ProfileSelfPauseChange) => Promise<ProfileSelfPauseState>;
};

const buttonClass =
  "rounded-xl bg-[#191265] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#342582] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265]";
const actionLabel = (action: ProfileSelfPauseAction) =>
  action === "pause" ? "הקפאת הפרופיל" : "החזרת הפרופיל למאגר";
const reasonText: Record<
  NonNullable<ProfileSelfPauseState["reason"]>,
  string
> = {
  incomplete: "ניהול ההקפאה זמין אחרי השלמת השאלון ותנאי החברות.",
  not_eligible:
    "הפעולה אינה זמינה כרגע לפי מצב החברות. אפשר לפנות לצוות לבירור; ההקפאה אינה משנה תשלומים או הסכמות.",
  not_self_paused:
    "הפרופיל אינו פעיל, אך לא נמצאה הקפאה עצמית שניתן להחזיר כאן. אפשר לפנות לצוות לבירור.",
  state_changed:
    "הפרופיל השתנה מאז ההקפאה. כדי לשמור עליך, החזרה עצמאית אינה זמינה; אפשר לפנות לצוות לבירור.",
};

/** Mount OUTSIDE tab content, after authenticated dashboard access. No staff router or optimistic writes. */
export default function ProfilePauseControl({
  state,
  isLoading,
  isRefreshing = false,
  loadError = false,
  onRefresh,
  onChange,
}: ProfilePauseControlProps) {
  const [confirmation, setConfirmation] = useState<{
    action: ProfileSelfPauseAction;
    revision: string;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [mutationError, setMutationError] = useState(false);
  const [savedAction, setSavedAction] = useState<ProfileSelfPauseAction | null>(
    null
  );
  const inFlight = useRef(false);
  const busy =
    pending ||
    isLoading ||
    isRefreshing ||
    loadError ||
    mutationError ||
    !state;
  const action = state?.canPause ? "pause" : state?.canResume ? "resume" : null;

  async function refresh() {
    if (pending || isRefreshing) return;
    setSavedAction(null);
    try {
      await onRefresh();
      setMutationError(false);
    } catch {
      /* Keep the error and last verified state. */
    }
  }

  async function confirm() {
    if (
      !confirmation ||
      busy ||
      inFlight.current ||
      !state ||
      state.revision !== confirmation.revision
    )
      return;
    inFlight.current = true;
    setPending(true);
    setMutationError(false);
    setSavedAction(null);
    try {
      const saved = await onChange({
        action: confirmation.action,
        expectedRevision: confirmation.revision,
        operationId: globalThis.crypto.randomUUID(),
        confirmation: true,
      });
      if (
        saved.status !==
        (confirmation.action === "pause" ? "self_paused" : "active")
      )
        throw new Error("unverified_state");
      setSavedAction(confirmation.action);
      setConfirmation(null);
    } catch {
      // Keep the last verified parent state. No automatic retry or raw error/JSON disclosure.
      setMutationError(true);
      setConfirmation(null);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <section
      dir="rtl"
      aria-label="ניהול הפרופיל"
      className="mx-auto mt-6 w-full max-w-2xl px-4"
      aria-busy={pending || isLoading}
    >
      <div className="rounded-2xl border border-[#e6dfcf] bg-[#faf8f2] p-5 shadow-sm sm:p-6">
        <h2 className="text-lg font-bold text-[#191265]">
          הפרופיל שלך, בקצב שלך
        </h2>
        <p className="mt-2 text-sm leading-6 text-[#56536a]">
          נכנסת לזוגיות, או שמתאים לך לקחת הפסקה? אפשר להקפיא את הפרופיל ולחזור
          כשיתאים לך. הפרטים וההיסטוריה נשמרים.
        </p>
        <p className="mt-2 text-sm leading-6 text-[#56536a]">
          ההקפאה מוציאה את הפרופיל מהמאגר להתאמות חדשות. היא אינה מוחקת התאמות
          קיימות, אינה מבטלת חברות או חיובי Plus ואינה משנה הסכמות. ייתכן שעדיין
          יגיעו הודעות על הצעות קיימות שכבר נשלחו.
        </p>
        {isLoading && !state && (
          <p role="status" className="mt-4 text-sm text-[#191265]">
            בודקים את מצב הפרופיל…
          </p>
        )}
        {state && (
          <p className="mt-4 rounded-xl bg-[#eee9f6] px-4 py-3 text-sm font-bold text-[#191265]">
            {state.status === "self_paused"
              ? "הפרופיל בהקפאה עצמית, הפרטים וההיסטוריה נשמרים"
              : state.status === "active"
                ? "הפרופיל פעיל במאגר"
                : "הפרופיל אינו פעיל"}
          </p>
        )}
        {state?.reason && (
          <p className="mt-3 text-sm leading-6 text-[#56536a]">
            {reasonText[state.reason]}
          </p>
        )}
        {action && (
          <button
            type="button"
            className={`mt-4 w-full sm:w-auto ${buttonClass}`}
            disabled={busy}
            onClick={() => {
              setMutationError(false);
              setSavedAction(null);
              setConfirmation({ action, revision: state!.revision });
            }}
          >
            {pending ? "שומרים את השינוי…" : actionLabel(action)}
          </button>
        )}
        {isRefreshing && (
          <p role="status" className="mt-3 text-sm text-[#56536a]">
            מעדכנים את מצב הפרופיל…
          </p>
        )}
        {savedAction &&
          !loadError &&
          state?.status ===
            (savedAction === "pause" ? "self_paused" : "active") && (
            <p
              role="status"
              className="mt-3 text-sm font-semibold text-[#186c4f]"
            >
              {savedAction === "pause"
                ? "ההקפאה נשמרה. הפרופיל לא יהיה זמין להתאמות חדשות."
                : "ההחזרה נשמרה. הפרופיל חזר למאגר בהתאם לתנאי החברות והזמינות."}
            </p>
          )}
        {(loadError || mutationError) && (
          <div className="mt-4">
            <p role="alert" className="text-sm leading-6 text-red-700">
              {loadError
                ? "לא הצלחנו לבדוק את מצב הפרופיל. אי אפשר לבצע שינוי עד לבדיקה מוצלחת."
                : "לא הצלחנו לאמת את השינוי. המצב המוצג לא שונה; יש לבדוק את המצב מחדש לפני פעולה נוספת."}
            </p>
            <button
              type="button"
              disabled={pending || isRefreshing}
              onClick={refresh}
              className="mt-2 rounded-xl border border-[#191265] px-4 py-2 text-sm font-bold text-[#191265] disabled:opacity-50"
            >
              בדיקת המצב מחדש
            </button>
          </div>
        )}
        <AlertDialog
          open={confirmation !== null}
          onOpenChange={open => {
            if (!open && !pending) setConfirmation(null);
          }}
        >
          <AlertDialogContent
            dir="rtl"
            className="max-h-[85dvh] overflow-y-auto border-[#e6dfcf] bg-[#faf8f2] text-right text-[#191265]"
          >
            <AlertDialogHeader className="text-right sm:text-right">
              <AlertDialogTitle>
                {confirmation
                  ? actionLabel(confirmation.action)
                  : "ניהול הפרופיל"}
              </AlertDialogTitle>
              <AlertDialogDescription className="text-right leading-6 text-[#56536a]">
                {confirmation?.action === "pause"
                  ? "להקפיא את הפרופיל להתאמות חדשות? אפשר לחזור מהקפאה עצמית כשיתאים לך, כל עוד תנאי החברות ומצב הפרופיל מאפשרים זאת. הפרטים וההיסטוריה יישמרו."
                  : "להחזיר את הפרופיל למאגר? החזרה מאפשרת בדיקת התאמות חדשות לפי הזמינות והתנאים; אינה מבטיחה הצעה או שולחת הודעה עכשיו."}{" "}
                הפעולה אינה ביטול חיוב Plus, מחיקת פרופיל או שינוי הסכמות.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2 sm:justify-start">
              <AlertDialogCancel
                disabled={pending}
                className="border-[#dcd2ea] text-[#191265]"
              >
                לא עכשיו
              </AlertDialogCancel>
              <button
                type="button"
                className={buttonClass}
                disabled={busy || confirmation?.revision !== state?.revision}
                onClick={confirm}
              >
                {pending
                  ? "שומרים…"
                  : confirmation?.action === "pause"
                    ? "אישור הקפאת הפרופיל"
                    : "אישור החזרת הפרופיל למאגר"}
              </button>
            </AlertDialogFooter>
            {confirmation && confirmation.revision !== state?.revision && (
              <p role="alert" className="text-sm text-red-700">
                המצב השתנה. יש לסגור את האישור ולבדוק מחדש.
              </p>
            )}
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </section>
  );
}

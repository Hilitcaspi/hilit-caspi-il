import { useState } from "react";
import { trpc } from "@/lib/trpc";

export type InitialReviewCandidate = {
  matchId: number;
  kind: "initial";
  potentialLabel: "פוטנציאל לפי השאלונים";
  createdAt: number;
  interested: boolean;
  interestAt: number | null;
};

export type InitialReviewState = {
  reason: "available" | "active_proposal" | "active_connection" | "profile_incomplete" | "none";
};

const EMPTY_COPY: Record<InitialReviewState["reason"], string> = {
  available: "אין כרגע אפשרויות ראשוניות להצגה. עדיין יש מקום להיכרות חדשה, ואין מועד שליחה קבוע.",
  active_proposal: "יש לך הצעה פעילה. אפשר לבדוק אותה באזור ההצעות שנשלחו",
  active_connection: "יש לך חיבור פעיל. אפשר לראות את פרטי ההצעה באזור ההצעות שנשלחו.",
  profile_incomplete: "כדי לפתוח מקום לאפשרויות חדשות, אפשר להשלים את הפרופיל והשאלונים. השלמת הפרטים אינה מבטיחה שליחת הצעה.",
  none: "אין כרגע אפשרויות ראשוניות להצגה. עדיין יש מקום להיכרות חדשה, ואין מועד שליחה קבוע.",
};

export default function InitialReviewCandidates({
  email,
  token,
  candidates,
  reviewState,
}: {
  email: string;
  token: string;
  candidates: InitialReviewCandidate[];
  reviewState: InitialReviewState;
}) {
  const utils = trpc.useUtils();
  const [savedMatchIds, setSavedMatchIds] = useState<number[]>([]);
  const [saveError, setSaveError] = useState<{ matchId: number; stale: boolean } | null>(null);
  const markInterest = trpc.singles.markReviewInterest.useMutation({
    retry: false,
    onSuccess: (_result, input) => {
      setSaveError(null);
      setSavedMatchIds(previous => previous.includes(input.matchId) ? previous : [...previous, input.matchId]);
      void utils.singles.getDashboard.invalidate({ email, token });
    },
    onError: (error, input) => {
      // Never echo provider messages: an error must not reveal another person's state.
      const stale = error.data?.code === "CONFLICT"
        || error.data?.code === "NOT_FOUND"
        || error.data?.code === "PRECONDITION_FAILED";
      setSavedMatchIds(previous => previous.filter(matchId => matchId !== input.matchId));
      setSaveError({ matchId: input.matchId, stale });
      if (stale) void utils.singles.getDashboard.invalidate({ email, token });
    },
  });

  const requestInterest = (candidate: InitialReviewCandidate) => {
    if (candidate.interested || savedMatchIds.includes(candidate.matchId) || markInterest.isPending) return;
    setSaveError(null);
    markInterest.mutate({ email, token, matchId: candidate.matchId });
  };

  return (
    <section
      id="initial-review-candidates"
      aria-labelledby="initial-review-heading"
      data-testid="initial-review-candidates"
      data-review-reason={reviewState.reason}
      data-initial-review-candidates="true"
      data-review-state={reviewState.reason}
      className="scroll-mt-24 overflow-hidden rounded-2xl border border-[#ded8ef] bg-[#faf8f3] text-right shadow-sm"
    >
      <div className="border-b border-[#e8e1d6] p-5 sm:p-6">
        <p className="text-xs font-bold text-[#75658f]">לפני הצעה שנשלחה</p>
        <h2 id="initial-review-heading" className="mt-1 text-xl font-black text-[#191265]">אפשרויות ראשוניות להיכרות</h2>
        <div className="mt-3 space-y-2 text-sm leading-6 text-[#625d70]">
          <p>המערכת זיהתה פוטנציאל לפי הפרופילים והשאלונים. אלו אפשרויות ראשוניות שטרם אושרו לשליחה.</p>
          <p>הילית מחליטה אילו הצעות לשלוח לאחר בחינת ההתאמה והזמינות.</p>
          <p className="font-medium text-[#51448c]">לא כל אפשרות תישלח, ואין מועד שליחה קבוע.</p>
        </div>
      </div>

      <div className="space-y-3 p-4 sm:p-5">
        {saveError?.stale && (
          <p role="alert" data-testid="review-interest-stale" className="rounded-xl border border-[#dfd6ba] bg-[#fff9e8] p-4 text-sm leading-6 text-[#6b5b45]">
            האפשרות התעדכנה ונרענן את הנתונים. אפשר לבדוק את האפשרויות המעודכנות.
          </p>
        )}
        {candidates.length === 0 ? (
          <div data-testid="initial-review-empty" className="rounded-xl border border-[#e8e1d6] bg-white p-5">
            <p className="text-sm leading-6 text-[#625d70]">{EMPTY_COPY[reviewState.reason]}</p>
            {(reviewState.reason === "active_proposal" || reviewState.reason === "active_connection") && (
              <a href="#regular-matches" className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-[#ded8ef] px-4 py-2 text-sm font-bold text-[#191265] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#191265] focus-visible:ring-offset-2">
                להצעות שנשלחו
              </a>
            )}
          </div>
        ) : candidates.map(candidate => {
          const interested = candidate.interested || savedMatchIds.includes(candidate.matchId);
          const pending = markInterest.isPending && markInterest.variables?.matchId === candidate.matchId;
          const failed = saveError?.matchId === candidate.matchId && !saveError.stale;
          return (
            <article
              key={candidate.matchId}
              data-testid="initial-review-candidate"
              data-match-id={candidate.matchId}
              data-review-candidate={candidate.matchId}
              data-interested={interested}
              className="rounded-xl border border-[#ded8ef] bg-white p-4 sm:p-5"
            >
              <span className="inline-flex rounded-full bg-[#f1edf8] px-3 py-1.5 text-xs font-bold leading-5 text-[#51448c]">
                אפשרות ראשונית · טרם אושרה לשליחה
              </span>
              <h3 className="mt-3 text-base font-bold text-[#191265]">{candidate.potentialLabel}</h3>
              <p className="mt-1 text-xs leading-5 text-[#756f80]">האפשרויות עשויות להשתנות לפני שליחה</p>

              {failed ? (
                <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3">
                  <p role="alert" data-testid="review-interest-error" className="text-sm leading-6 text-red-800">לא הצלחנו לשמור את העניין. אפשר לנסות שוב.</p>
                  <button
                    type="button"
                    data-testid="retry-review-interest"
                    disabled={markInterest.isPending}
                    onClick={() => requestInterest(candidate)}
                    className="mt-2 min-h-11 w-full rounded-xl border border-[#191265] bg-white px-4 py-3 text-sm font-bold text-[#191265] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#191265] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    ניסיון נוסף לשמירת העניין
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="mark-review-interest"
                  disabled={interested || markInterest.isPending || (saveError?.stale === true && saveError.matchId === candidate.matchId)}
                  aria-busy={pending}
                  onClick={() => requestInterest(candidate)}
                  className="mt-4 min-h-11 w-full rounded-xl bg-[#191265] px-4 py-3 text-sm font-bold leading-6 text-white transition-colors hover:bg-[#30247e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#191265] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-[#e9e5f0] disabled:text-[#675c80]"
                >
                  {pending ? "שומרים את העניין…" : "אשמח שהילית תשקול את האפשרות הזו"}
                </button>
              )}
              <p className="mt-2 text-xs leading-5 text-[#756f80]">סימון עניין בלבד, ללא תשלום. אינו מבטיח שליחה או קדימות.</p>
              {interested && (
                <p role="status" data-testid="review-interest-success" className="mt-3 rounded-xl bg-[#f1edf8] p-3 text-sm font-medium leading-6 text-[#51448c]">
                  העניין נשמר. השליחה נשארת באישור הילית.
                </p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

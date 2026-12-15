import { useEffect, useState } from "react";
import { BookmarkPlus, Check } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";

/** A private reminder only. No scoring, assignment, approval or dispatch calls. */
export default function ClickPotentialQuickSave({
  singleId,
  firstName,
  candidateSingleId,
  candidateName,
}: {
  singleId: number;
  firstName: string;
  candidateSingleId: number;
  candidateName: string;
}) {
  const { user, loading, error: authError } = useAuth();
  const authorized =
    !loading &&
    !authError &&
    Boolean(
      user &&
        (user.role === "admin" ||
          ("isTeamMember" in user && user.isTeamMember === true))
    );
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const [baseline, setBaseline] = useState<{
    id: string;
    revision?: number;
    notes: string;
  } | null>(null);
  const query = trpc.personalMatchmaking.candidates.useQuery(
    { singleId },
    {
      enabled: authorized && open,
      retry: false,
      refetchOnWindowFocus: false,
    }
  );
  const existing = query.data?.items.find(
    item => item.candidateSingleId === candidateSingleId
  );
  const alreadySaved = saved || (existing && existing.status !== "archived");
  const utils = trpc.useUtils();
  const save = trpc.personalMatchmaking.saveCandidate.useMutation();
  useEffect(() => {
    if (
      !authorized ||
      !open ||
      baseline ||
      !query.data ||
      query.isError ||
      query.isFetching
    )
      return;
    const row = query.data.items.find(
      item => item.candidateSingleId === candidateSingleId
    );
    // Freeze the version behind this draft. Later invalidations must not silently
    // promote our expectedRevision while local notes still describe an older row.
    setBaseline({
      id: row?.id ?? id,
      revision: row?.revision,
      notes: row?.notes ?? "",
    });
  }, [
    authorized,
    open,
    baseline,
    query.data,
    query.isError,
    query.isFetching,
    candidateSingleId,
    id,
  ]);
  if (!authorized || singleId === candidateSingleId) return null;

  return (
    <div className="w-full min-w-0 text-right sm:max-w-xs" dir="rtl">
      <button
        type="button"
        disabled={save.isPending || Boolean(alreadySaved)}
        onClick={() => {
          setBaseline(null);
          setNotes(null);
          setOpen(value => !value);
          setError("");
        }}
        aria-expanded={open}
        aria-label={`שמירה כפוטנציאלית של ${candidateName} עבור ${firstName}`}
        className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-bold text-[#191265] disabled:opacity-60"
      >
        {alreadySaved ? (
          <Check size={14} aria-hidden="true" />
        ) : (
          <BookmarkPlus size={14} aria-hidden="true" />
        )}
        {alreadySaved ? "שמורה בקליק" : `פוטנציאלית לשליחה ל${firstName}`}
      </button>
      {open && !alreadySaved && (
        <form
          className="mt-2 space-y-2 rounded-xl border border-violet-200 bg-white p-3"
          aria-label={`שמירת ${candidateName} להמשך בקליק`}
          onSubmit={async event => {
            event.preventDefault();
            if (
              save.isPending ||
              !query.data ||
              query.isError ||
              query.isFetching ||
              !baseline
            )
              return;
            setError("");
            try {
              await save.mutateAsync({
                id: baseline.id,
                singleId,
                candidateSingleId,
                ...(baseline.revision === undefined
                  ? {}
                  : { expectedRevision: baseline.revision }),
                status: "potential",
                purchaseId: null,
                matchDate: null,
                notes: notes ?? baseline.notes,
              });
              setSaved(true);
              setOpen(false);
              await Promise.all([
                utils.personalMatchmaking.candidates.invalidate({ singleId }),
                utils.personalMatchmaking.listPurchases.invalidate(),
              ]);
              toast.success(
                `נשמר תיעוד של ${candidateName} ברשימת הפוטנציאליות של ${firstName}. לא נשלחה הודעה ולא נוספה למניין.`
              );
            } catch (failure) {
              setError(
                failure instanceof Error
                  ? failure.message
                  : "השמירה לא הושלמה. ההערה נשארה כאן."
              );
            }
          }}
        >
          <p className="text-xs leading-6 text-[#655774]">
            תזכורת פנימית להמשך בלבד, גם כשיש כרגע התאמה אחרת. ללא שליחה וללא
            ספירה בקליק.
          </p>
          <label className="block text-xs font-bold text-[#191265]">
            הערה להמשך · לא חובה
            <textarea
              rows={2}
              maxLength={2000}
              value={notes ?? baseline?.notes ?? ""}
              onChange={event => setNotes(event.target.value)}
              disabled={save.isPending || !baseline}
              className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-violet-200 px-3 py-2 text-sm font-normal"
            />
          </label>
          {query.isPending && (
            <p role="status" className="text-xs">
              הרשימה השמורה בטעינה…
            </p>
          )}
          {query.isError && (
            <p role="alert" className="text-xs text-rose-800">
              הרשימה לא נטענה. יש לסגור ולפתוח שוב לפני שמירה.
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs leading-6 text-rose-800">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={
                save.isPending ||
                !query.data ||
                query.isError ||
                query.isFetching ||
                !baseline
              }
              className="min-h-11 rounded-lg bg-[#191265] px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
            >
              {save.isPending ? "השמירה מתבצעת…" : "שמירה כפוטנציאלית"}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={save.isPending}
              className="min-h-11 rounded-lg border border-violet-200 px-3 py-2 text-xs text-[#191265]"
            >
              ביטול
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

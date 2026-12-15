import { useId, useRef, useState } from "react";
import { Archive, ChevronDown, Pencil, Plus, Search, UserRound } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import type { PersonalCandidateView } from "@shared/personalMatchmakingCandidates";
import { candidateCycleLabel, candidateCycleProgress, eligibleCandidateCycles, resolveCandidateCycle,
  israelCandidateDate as israelDate, displayCandidateDate as displayDate } from "@/lib/personalMatchmakingCandidatePresentation";

const fieldClass = "mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-violet-200 bg-white px-3 py-2 text-sm font-normal text-[#191265] focus:outline-none focus:ring-2 focus:ring-violet-300 disabled:opacity-60";
const buttonClass = "min-h-11 rounded-lg border border-violet-200 bg-white px-3 py-2 text-xs font-bold text-[#191265] disabled:opacity-40";
const statusLabels = { potential: "פוטנציאלית · לא נספרת", offered: "הוצעה בפועל", archived: "בארכיון · לא נספרת" };

type Props = {
  singleId: number;
  preferredPurchaseId?: number;
  firstName?: string;
  onSaved?: () => void;
  onViewProfile?: (singleId: number) => void;
};
type Draft = {
  id: string;
  candidateSingleId: number | null;
  candidateName: string;
  expectedRevision?: number;
  status: PersonalCandidateView["status"];
  purchaseId: string;
  fixedPurchaseId?: number;
  matchDate: string;
  notes: string;
  confirmedOffered: boolean;
};

/** Staff-only internal notebook. This component never creates a match or sends a proposal. */
export default function PersonalMatchmakingCandidates(props: Props) {
  const { user, loading, error } = useAuth();
  const canAccess = !loading && !error && (user?.role === "admin" || Boolean(user && "isTeamMember" in user && user.isTeamMember === true));
  // Do not mount the workspace (or its private queries) before authorization resolves.
  if (!canAccess) return null;
  return <CandidateWorkspace key={props.singleId} {...props} />;
}

function CandidateWorkspace({ singleId, preferredPurchaseId, firstName, onSaved, onViewProfile }: Props) {
  const prefix = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saveError, setSaveError] = useState("");
  const saving = useRef(false);
  const utils = trpc.useUtils();
  const candidates = trpc.personalMatchmaking.candidates.useQuery({ singleId }, { staleTime: 0, refetchOnWindowFocus: true });
  const search = trpc.personalMatchmaking.searchCandidates.useQuery({ singleId, query: query.trim() }, {
    enabled: Boolean(draft && draft.candidateSingleId === null && query.trim().length >= 2),
    staleTime: 0,
  });
  const save = trpc.personalMatchmaking.saveCandidate.useMutation({
    onSuccess: () => {
      saving.current = false;
      setDraft(null); setQuery(""); setSaveError("");
      void utils.personalMatchmaking.candidates.invalidate({ singleId });
      void utils.personalMatchmaking.listPurchases.invalidate();
      onSaved?.();
      toast.success("התיעוד נשמר. לא נוצרה התאמה ולא נשלחה הודעה.");
    },
    onError: error => {
      saving.current = false;
      const message = error.message || "התיעוד לא נשמר. אפשר לנסות שוב.";
      setSaveError(`${message} הטיוטה נשארת כאן ללא שינוי; אין דריסה של עדכון אחר.`);
      toast.error(message);
    },
  });
  const purchases = candidates.data?.purchases ?? [];
  // A completed target is a minimum, not a cap. Active matches do not block saving potentials.
  const eligiblePurchases = eligibleCandidateCycles(purchases, singleId);
  const selectedPurchase = resolveCandidateCycle(eligiblePurchases, {
    currentPurchaseId: draft?.fixedPurchaseId ?? (draft?.purchaseId ? Number(draft.purchaseId) : null), preferredPurchaseId,
  });
  const initialPurchaseId = resolveCandidateCycle(eligiblePurchases, { preferredPurchaseId })?.id;
  const needsCycleSelection = draft?.fixedPurchaseId === undefined && preferredPurchaseId === undefined && eligiblePurchases.length > 1;
  const progressPurchases = preferredPurchaseId === undefined ? purchases : purchases.filter(purchase => purchase.id === preferredPurchaseId);
  const items = candidates.data?.items ?? [];
  const counts = {
    potential: items.filter(row => row.status === "potential").length,
    offered: items.filter(row => row.status === "offered").length,
    archived: items.filter(row => row.status === "archived").length,
  };
  const offered = draft?.status === "offered";
  const minimumDate = selectedPurchase?.meetingAt != null ? israelDate(selectedPurchase.meetingAt) : undefined;
  const validOffer = !offered || Boolean(selectedPurchase && draft?.confirmedOffered && draft.matchDate
    && draft.matchDate >= (minimumDate ?? "") && draft.matchDate <= israelDate());
  const busy = save.isPending;
  const start = (status: "potential" | "offered") => {
    setOpen(true); setQuery(""); setSaveError("");
    setDraft({ id: crypto.randomUUID(), candidateSingleId: null, candidateName: "", status,
      purchaseId: initialPurchaseId === undefined ? "" : String(initialPurchaseId),
      matchDate: status === "offered" ? israelDate() : "", notes: "", confirmedOffered: false });
  };
  const edit = (row: PersonalCandidateView, status = row.status) => {
    setOpen(true); setQuery(""); setSaveError("");
    setDraft({ id: row.id, candidateSingleId: row.candidateSingleId, candidateName: row.candidateName,
      expectedRevision: row.revision, status,
      purchaseId: row.purchaseId === null ? (initialPurchaseId === undefined ? "" : String(initialPurchaseId)) : String(row.purchaseId),
      fixedPurchaseId: row.purchaseId ?? undefined,
      matchDate: row.matchDate ?? (status === "offered" ? israelDate() : ""), notes: row.notes,
      confirmedOffered: row.status === "offered" && status === "offered" });
  };
  const change = (patch: Partial<Draft>) => setDraft(current => current ? { ...current, ...patch } : null);
  const submit = () => {
    if (!draft || !draft.candidateSingleId || busy || saving.current || !validOffer) return;
    saving.current = true; setSaveError("");
    save.mutate({ id: draft.id, singleId, candidateSingleId: draft.candidateSingleId,
      ...(draft.expectedRevision === undefined ? {} : { expectedRevision: draft.expectedRevision }),
      status: draft.status, purchaseId: offered ? selectedPurchase!.id : null,
      matchDate: offered ? draft.matchDate : null, notes: draft.notes });
  };

  return <section dir="rtl" aria-label={`התאמות פוטנציאליות${firstName ? ` עבור ${firstName}` : ""}`} className="mt-3 min-w-0 rounded-xl border border-violet-200 bg-[#fbf8ff] p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-bold text-[#191265]">התאמות פוטנציאליות לשליחה{firstName ? ` · ${firstName}` : ""}</h4>
      <div className="flex flex-wrap gap-2"><button type="button" onClick={() => start("offered")} disabled={Boolean(draft) || busy} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#191265] px-3 py-2 text-xs font-bold text-white disabled:opacity-40"><Plus size={15} aria-hidden="true" /> תיעוד התאמת קליק מהמאגר</button><button type="button" onClick={() => start("potential")} disabled={Boolean(draft) || busy} className={buttonClass}>הוספת פוטנציאל מהמאגר</button></div>
    </div>
    <p className="mt-2 text-xs leading-5 text-[#766a82]">פוטנציאל נשמר להמשך — ללא שליחה או ספירה.</p>
    {progressPurchases.length > 0 && <ul aria-label="התקדמות קליק אישי לפי מחזור שירות" className="mt-2 flex flex-wrap gap-1.5 text-[11px] leading-5 text-[#655774]">{progressPurchases.map(purchase => <li key={purchase.id} className="min-w-0 rounded-lg border border-violet-100 bg-white px-2 py-1">{progressPurchases.length > 1 && <span>{candidateCycleLabel(purchase, progressPurchases)} · </span>}{candidateCycleProgress(purchase)}</li>)}</ul>}
    {candidates.data && <div aria-label="סיכום תיעוד מהמאגר" className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold"><span className="rounded-full bg-violet-100 px-2 py-1 text-violet-900">פוטנציאל {counts.potential}</span><span className="rounded-full bg-emerald-50 px-2 py-1 text-emerald-900">הוצעו {counts.offered}</span><span className="rounded-full bg-gray-100 px-2 py-1 text-gray-600">ארכיון {counts.archived}</span></div>}
    <details open={open} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }} className="group mt-1">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-xs font-bold text-[#191265] [&::-webkit-details-marker]:hidden"><span>רשימת הפוטנציאל והיסטוריית התיעוד{candidates.data ? ` (${items.length})` : ""}</span><ChevronDown size={15} aria-hidden="true" className="transition-transform group-open:rotate-180" /></summary>
      <div className="mt-2 space-y-3">
        {candidates.isLoading && <p role="status" className="text-xs text-[#655774]">רשימת ההתאמות בטעינה...</p>}
        {candidates.isError && <div role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">הרשימה לא נטענה. טיוטה פתוחה נשמרת ללא שינוי. <button type="button" onClick={() => { void candidates.refetch(); }} className="min-h-10 underline">ניסיון טעינה נוסף</button></div>}
        {draft && <form aria-label="תיעוד התאמה מהמאגר" onSubmit={event => { event.preventDefault(); submit(); }} className="rounded-xl border border-violet-200 bg-white p-3">
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <h5 className="text-sm font-bold text-[#191265]">{offered ? "כבר הוצעה — לספור בקליק" : draft.status === "archived" ? "העברה לארכיון" : "שמירת פוטנציאל להמשך"}</h5>
            {draft.candidateSingleId === null ? <div className="space-y-2">
              <label htmlFor={`${prefix}-search`} className="block text-xs font-bold text-[#191265]"><span className="flex items-center gap-1"><Search size={14} aria-hidden="true" /> חיפוש לפי שם במאגר</span><input id={`${prefix}-search`} type="search" autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} className={fieldClass} /></label>
              <p className="text-xs text-[#766a82]">יש להזין לפחות שני תווים ולבחור אדם מהרשימה. אין בחירה אוטומטית.</p>
              {query.trim().length >= 2 && search.isFetching && <p role="status" className="text-xs text-[#655774]">חיפוש במאגר...</p>}
              {query.trim().length >= 2 && search.isError && <p role="alert" className="text-xs text-rose-800">החיפוש לא הצליח. אפשר לנסות לשנות את השם.</p>}
              {query.trim().length >= 2 && !search.isFetching && !search.isError && search.data?.items.length === 0 && <p className="text-xs text-[#655774]">לא נמצאו שמות מתאימים.</p>}
              {query.trim().length >= 2 && !search.isFetching && !search.isError && <ul aria-label="תוצאות חיפוש במאגר" className="max-h-72 space-y-2 overflow-y-auto">{search.data?.items.map(person => {
                const name = [person.firstName, person.lastName].filter(Boolean).join(" ");
                return <li key={person.id}><button type="button" aria-label={`בחירת ${name}`} onClick={() => change({ candidateSingleId: person.id, candidateName: name })} className="flex min-h-14 w-full items-center gap-3 rounded-lg border border-violet-100 p-2 text-right hover:bg-violet-50 focus-visible:ring-2 focus-visible:ring-violet-300">
                  {person.photoUrl ? <img src={person.photoUrl} alt="" referrerPolicy="no-referrer" className="h-12 w-12 shrink-0 rounded-full object-cover" /> : <UserRound size={32} aria-hidden="true" className="shrink-0 text-violet-300" />}
                  <span className="min-w-0"><span className="block break-words text-sm font-bold text-[#191265]">{name}</span><span className="block text-xs leading-5 text-[#766a82]">{[person.age ? `גיל ${person.age}` : null, person.city, person.isActive ? null : "הפרופיל אינו פעיל כרגע"].filter(Boolean).join(" · ")}</span></span>
                </button></li>;
              })}</ul>}
              {query.trim().length >= 2 && search.data?.hasMore && <p className="text-xs text-[#766a82]">יש תוצאות נוספות. כדאי לדייק את השם או להוסיף שם משפחה.</p>}
            </div> : <div className="rounded-lg bg-violet-50 p-3"><p className="text-sm font-bold text-[#191265]">השם שנבחר: {draft.candidateName}</p><div className="mt-2 flex flex-wrap gap-2">{onViewProfile && <button type="button" onClick={() => onViewProfile(draft.candidateSingleId!)} className={buttonClass}>פתיחת פרופיל</button>}{draft.expectedRevision === undefined && <button type="button" onClick={() => change({ candidateSingleId: null, candidateName: "" })} className={buttonClass}>בחירת אדם אחר</button>}</div></div>}
            <label htmlFor={`${prefix}-notes`} className="block text-xs font-bold text-[#191265]">הערות לצוות<textarea id={`${prefix}-notes`} rows={3} maxLength={2000} value={draft.notes} onChange={event => change({ notes: event.target.value })} className={`${fieldClass} resize-y`} /></label>
            {draft.status === "potential" && <button type="button" onClick={() => change({ status: "offered", matchDate: israelDate(), confirmedOffered: false })} className={buttonClass}>כבר הוצעה — לספור בקליק</button>}
            {offered && <div className="space-y-3 rounded-lg border border-violet-200 bg-[#fbf8ff] p-3">
              <p className="text-xs leading-5 text-[#655774]">רק הצעה שכבר ניתנה אחרי הפגישה נספרת, גם אם הקשר לא הצליח. לא נשלחת הודעה.</p>
              {!selectedPurchase && !needsCycleSelection && <p role="status" className="rounded-lg bg-amber-50 p-2 text-xs leading-5 text-amber-900">כדי לספור בקליק נדרשת רכישה תקינה ופגישה שכבר התקיימה במחזור השירות הזה. אפשר לשמור כפוטנציאלית, ללא ספירה.</p>}
              {needsCycleSelection ? <label htmlFor={`${prefix}-purchase`} className="block text-xs font-bold text-[#191265]">מחזור השירות לספירה<select id={`${prefix}-purchase`} required value={draft.purchaseId} onChange={event => change({ purchaseId: event.target.value })} className={fieldClass}><option value="">בחירת מחזור לפי הפגישה</option>{eligiblePurchases.map(purchase => <option key={purchase.id} value={purchase.id}>{candidateCycleLabel(purchase, eligiblePurchases)} · {purchase.deliveredPersonalCount}/{purchase.proposalTarget} בקליק</option>)}</select></label>
                : selectedPurchase && <p className="text-xs font-bold leading-5 text-[#191265]">{candidateCycleLabel(selectedPurchase, eligiblePurchases)}{draft.fixedPurchaseId !== undefined ? " · המחזור המקורי של התיעוד" : ""}</p>}
              <label htmlFor={`${prefix}-date`} className="block text-xs font-bold text-[#191265]">התאריך שבו ההתאמה הוצעה בפועל<input id={`${prefix}-date`} type="date" required min={minimumDate} max={israelDate()} value={draft.matchDate} onChange={event => change({ matchDate: event.target.value })} className={fieldClass} /></label>
              <label className="flex min-h-11 items-center gap-2 text-xs font-bold leading-6 text-[#191265]"><input type="checkbox" checked={draft.confirmedOffered} onChange={event => change({ confirmedOffered: event.target.checked })} className="h-4 w-4 accent-[#191265]" />ההתאמה כבר הוצעה בפועל — לספור בקליק</label>
              <button type="button" onClick={() => change({ status: "potential", purchaseId: "", matchDate: "", confirmedOffered: false })} className={buttonClass}>שמירה כפוטנציאלית במקום ספירה</button>
            </div>}
            {draft.status === "archived" && <p className="rounded-lg bg-amber-50 p-3 text-xs leading-6 text-amber-900">השם וההערות נשמרים בהיסטוריה. התיעוד לא ייספר בקליק. אם ההתאמה כבר הוצעה בפועל, אין להעביר לארכיון רק משום שהקשר לא הצליח.</p>}
            {saveError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs leading-6 text-rose-800">{saveError}</p>}
            <div className="flex flex-wrap gap-2"><button type="submit" disabled={!draft.candidateSingleId || !validOffer} className="min-h-11 rounded-lg bg-[#191265] px-4 py-2 text-xs font-bold text-white disabled:opacity-40">{busy ? "השמירה מתבצעת..." : offered ? "סימון כהתאמת קליק" : draft.status === "archived" ? "שמירה בארכיון" : "שמירה כפוטנציאלית"}</button><button type="button" onClick={() => { setDraft(null); setQuery(""); setSaveError(""); }} className={buttonClass}>סגירה ללא שמירה</button></div>
          </fieldset>
        </form>}
        {candidates.data?.items.length === 0 && <p className="text-xs leading-6 text-[#766a82]">עדיין אין התאמות שמורות. אפשר להתחיל מפוטנציאל ולסמן בקליק רק לאחר שההתאמה הוצעה בפועל.</p>}
        {items.length > 0 && <ul aria-label="התאמות שמורות מהמאגר" className="space-y-2">{items.map(row => <li key={row.id} className={`min-w-0 rounded-xl border p-2.5 ${row.status === "archived" ? "border-gray-200 bg-gray-50" : "border-violet-100 bg-white"}`}>
          <div className="flex items-center gap-2.5">{row.photoUrl ? <img src={row.photoUrl} alt="" referrerPolicy="no-referrer" className="h-11 w-11 shrink-0 rounded-full object-cover" /> : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-violet-50"><UserRound size={22} aria-hidden="true" className="text-violet-400" /></span>}<div className="min-w-0 flex-1"><p className="break-words text-sm font-bold text-[#191265]">{row.candidateName}</p><p className="mt-0.5 break-words text-[11px] leading-5 text-[#766a82]">{[row.age ? `גיל ${row.age}` : null, row.city, row.matchDate ? displayDate(row.matchDate) : null].filter(Boolean).join(" · ")}</p></div></div>
          <p className={`mt-1 text-[11px] font-bold leading-5 ${row.countsTowardTarget ? "text-emerald-800" : "text-[#655774]"}`}>{statusLabels[row.status]}{row.status === "offered" ? ` · ${row.countsTowardTarget ? "נספרת בקליק" : "לא נספרת בקליק"}` : ""}</p>
          <div className="mt-1 flex flex-wrap gap-1.5">{onViewProfile && <button type="button" onClick={() => onViewProfile(row.candidateSingleId)} className={buttonClass}>פתיחת פרופיל</button>}{row.status === "potential" && <button type="button" onClick={() => edit(row, "offered")} disabled={Boolean(draft) || busy} className={`${buttonClass} border-violet-300 bg-violet-50`}>סימון כהתאמת קליק</button>}</div>
          <details className="mt-1 text-xs text-[#655774]"><summary className="flex min-h-11 cursor-pointer items-center font-bold">הערות ופעולות</summary>
            {!row.isActive && <p className="text-[11px]">הפרופיל אינו פעיל כרגע</p>}
            {row.notes && <p className="whitespace-pre-wrap break-words text-xs leading-5">{row.notes}</p>}
            <div className="mt-2 flex flex-wrap gap-2"><button type="button" aria-label={`עריכת התיעוד של ${row.candidateName}`} onClick={() => edit(row)} disabled={Boolean(draft) || busy} className={`inline-flex items-center gap-1 ${buttonClass}`}><Pencil size={13} aria-hidden="true" /> עריכה</button>{row.status !== "archived" ? <button type="button" aria-label={`העברה לארכיון של ${row.candidateName}`} onClick={() => edit(row, "archived")} disabled={Boolean(draft) || busy} className={`inline-flex items-center gap-1 ${buttonClass}`}><Archive size={13} aria-hidden="true" /> ארכיון</button> : <button type="button" onClick={() => edit(row, "potential")} disabled={Boolean(draft) || busy} className={buttonClass}>החזרה לפוטנציאל</button>}</div>
          </details>
        </li>)}</ul>}
        {candidates.data?.hasMore && <p className="text-xs leading-6 text-[#766a82]">מוצגת רשימה חלקית של התיעוד האחרון.</p>}
      </div>
    </details>
  </section>;
}

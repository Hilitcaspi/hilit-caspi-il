import { useId, useRef, useState, type ReactNode } from "react";
import {
  Archive,
  ChevronDown,
  HeartHandshake,
  Pencil,
  Plus,
  Search,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import type { PersonalCandidateView } from "@shared/personalMatchmakingCandidates";
import {
  candidateCycleLabel,
  candidateCycleProgress,
  eligibleCandidateCycles,
  resolveCandidateCycle,
  israelCandidateDate as israelDate,
  displayCandidateDate as displayDate,
} from "@/lib/personalMatchmakingCandidatePresentation";

const fieldClass =
  "mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-violet-200 bg-white px-3 py-2 text-sm font-normal text-[#191265] focus:outline-none focus:ring-2 focus:ring-violet-300 disabled:opacity-60";
const buttonClass =
  "min-h-11 rounded-lg border border-violet-200 bg-white px-3 py-2 text-xs font-bold text-[#191265] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-40";
const statusLabels = {
  potential: "פוטנציאלית · טרם נשלחה · לא נספרת",
  offered: "תיעוד ידני: הוצעה בפועל",
  archived: "בארכיון · לא נספרת",
};
const tabs = ["potential", "offered", "archived"] as const;
type NotebookTab = (typeof tabs)[number];

export type PersonalMatchmakingCandidatesProps = {
  singleId: number;
  /** Candidate-only slot inside the parent Click workspace: no duplicate header/tabs/service disclosure. */
  embedded?: boolean;
  embeddedTab?: "potential" | "offered" | "archived";
  preferredPurchaseId?: number;
  firstName?: string;
  onSaved?: () => void;
  onViewProfile?: (singleId: number) => void;
  /** Opens the pair in the parent's focused Click workspace; does not dispatch here. */
  onInspectPair?: (candidateSingleId: number) => void;
  renderGoldActions?: (candidateSingleId: number) => ReactNode;
  onFindMatch?: (singleId: number) => void;
  /** Maps / WhatsApp controls scoped by the parent to this member only. */
  children?: ReactNode;
  /** Actual Gold / Click delivery management supplied by the parent, not inferred from manual notes. */
  sentContent?: ReactNode;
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

/** Staff-only Click notebook. Manual notes never create a match or send a proposal. */
export default function PersonalMatchmakingCandidates(
  props: PersonalMatchmakingCandidatesProps
) {
  const { user, loading, error } = useAuth();
  const canAccess =
    !loading &&
    !error &&
    (user?.role === "admin" ||
      Boolean(user && "isTeamMember" in user && user.isTeamMember === true));
  if (!canAccess) return null;
  return <CandidateWorkspace key={props.singleId} {...props} />;
}

function CandidateWorkspace({
  singleId,
  preferredPurchaseId,
  firstName,
  onSaved,
  onViewProfile,
  onInspectPair,
  renderGoldActions,
  onFindMatch,
  children,
  sentContent,
  embedded = false,
  embeddedTab = "potential",
}: PersonalMatchmakingCandidatesProps) {
  const prefix = useId();
  const [tab, setTab] = useState<NotebookTab>("potential");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saveError, setSaveError] = useState("");
  const saving = useRef(false);
  const utils = trpc.useUtils();
  const candidates = trpc.personalMatchmaking.candidates.useQuery(
    { singleId },
    { staleTime: 0, refetchOnWindowFocus: true }
  );
  const search = trpc.personalMatchmaking.searchCandidates.useQuery(
    { singleId, query: query.trim() },
    {
      enabled: Boolean(
        draft && draft.candidateSingleId === null && query.trim().length >= 2
      ),
      staleTime: 0,
    }
  );
  const save = trpc.personalMatchmaking.saveCandidate.useMutation({
    onSuccess: () => {
      saving.current = false;
      setDraft(null);
      setQuery("");
      setSaveError("");
      void utils.personalMatchmaking.candidates.invalidate({ singleId });
      void utils.personalMatchmaking.listPurchases.invalidate();
      onSaved?.();
      toast.success("התיעוד נשמר. לא נוצרה התאמה ולא נשלחה הודעה.");
    },
    onError: error => {
      saving.current = false;
      const message = error.message || "התיעוד לא נשמר. אפשר לנסות שוב.";
      setSaveError(
        `${message} הטיוטה נשארת כאן ללא שינוי; אין דריסה של עדכון אחר.`
      );
      toast.error(message);
    },
  });
  const purchases = candidates.data?.purchases ?? [];
  const eligiblePurchases = eligibleCandidateCycles(purchases, singleId);
  const selectedPurchase = resolveCandidateCycle(eligiblePurchases, {
    currentPurchaseId:
      draft?.fixedPurchaseId ??
      (draft?.purchaseId ? Number(draft.purchaseId) : null),
    preferredPurchaseId,
  });
  const initialPurchaseId = resolveCandidateCycle(eligiblePurchases, {
    preferredPurchaseId,
  })?.id;
  const needsCycleSelection =
    draft?.fixedPurchaseId === undefined &&
    preferredPurchaseId === undefined &&
    eligiblePurchases.length > 1;
  const progressPurchases = (
    preferredPurchaseId === undefined
      ? purchases
      : purchases.filter(purchase => purchase.id === preferredPurchaseId)
  )
    .slice()
    .sort((a, b) => (b.meetingAt ?? 0) - (a.meetingAt ?? 0) || b.id - a.id);
  // Unassigned potentials belong to the member, not to an arbitrary purchase. Bound rows stay in their exact cycle.
  const items = (candidates.data?.items ?? []).filter(
    row =>
      row.singleId === singleId &&
      (preferredPurchaseId === undefined ||
        row.purchaseId === preferredPurchaseId ||
        (row.purchaseId === null && row.status !== "offered"))
  );
  const counts = {
    potential: items.filter(row => row.status === "potential").length,
    offered: items.filter(row => row.status === "offered").length,
    archived: items.filter(row => row.status === "archived").length,
  };
  const offered = draft?.status === "offered";
  const minimumDate =
    selectedPurchase?.meetingAt != null
      ? israelDate(selectedPurchase.meetingAt)
      : undefined;
  const validOffer =
    !offered ||
    Boolean(
      selectedPurchase &&
        draft?.confirmedOffered &&
        draft.matchDate &&
        draft.matchDate >= (minimumDate ?? "") &&
        draft.matchDate <= israelDate()
    );
  const busy = save.isPending;
  const start = (status: "potential" | "offered") => {
    setTab(status);
    setQuery("");
    setSaveError("");
    setDraft({
      id: crypto.randomUUID(),
      candidateSingleId: null,
      candidateName: "",
      status,
      purchaseId:
        initialPurchaseId === undefined ? "" : String(initialPurchaseId),
      matchDate: status === "offered" ? israelDate() : "",
      notes: "",
      confirmedOffered: false,
    });
  };
  const edit = (row: PersonalCandidateView, status = row.status) => {
    setQuery("");
    setSaveError("");
    setDraft({
      id: row.id,
      candidateSingleId: row.candidateSingleId,
      candidateName: row.candidateName,
      expectedRevision: row.revision,
      status,
      purchaseId:
        row.purchaseId === null
          ? initialPurchaseId === undefined
            ? ""
            : String(initialPurchaseId)
          : String(row.purchaseId),
      fixedPurchaseId: row.purchaseId ?? undefined,
      matchDate: row.matchDate ?? (status === "offered" ? israelDate() : ""),
      notes: row.notes,
      confirmedOffered: row.status === "offered" && status === "offered",
    });
  };
  const change = (patch: Partial<Draft>) =>
    setDraft(current => (current ? { ...current, ...patch } : null));
  const submit = () => {
    if (
      !draft ||
      !draft.candidateSingleId ||
      busy ||
      saving.current ||
      !validOffer
    )
      return;
    saving.current = true;
    setSaveError("");
    save.mutate({
      id: draft.id,
      singleId,
      candidateSingleId: draft.candidateSingleId,
      ...(draft.expectedRevision === undefined
        ? {}
        : { expectedRevision: draft.expectedRevision }),
      status: draft.status,
      purchaseId: offered ? selectedPurchase!.id : null,
      matchDate: offered ? draft.matchDate : null,
      notes: draft.notes,
    });
  };
  const cycleLabel = (row: PersonalCandidateView) => {
    if (row.purchaseId === null)
      return row.status === "potential"
        ? "פוטנציאל כללי של החבר · לא משויך למחזור"
        : "ללא שיוך למחזור שירות";
    const cycle = purchases.find(purchase => purchase.id === row.purchaseId);
    return cycle
      ? candidateCycleLabel(cycle, purchases)
      : "מחזור השירות המקורי אינו זמין · אין שיוך למחזור אחר";
  };

  return (
    <section
      dir="rtl"
      aria-label={`מחברת Click${firstName ? ` עבור ${firstName}` : ""}`}
      data-click-member={singleId}
      className="mt-3 min-w-0 overflow-hidden rounded-2xl border border-violet-200 bg-[#fbf8ff] shadow-sm"
    >
      {!embedded && (
        <header className="space-y-3 p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="flex items-center gap-2 break-words text-base font-bold text-[#191265]">
                <HeartHandshake size={19} aria-hidden="true" />
                מחברת Click{firstName ? ` · ${firstName}` : ""}
              </h3>
              <p className="mt-1 text-xs leading-5 text-[#766a82]">
                התאמות פוטנציאליות לשליחה, הצעות שנשלחו ותיעוד — במקום אחד.
              </p>
            </div>
            {onFindMatch && (
              <button
                type="button"
                onClick={() => onFindMatch(singleId)}
                className={buttonClass}
              >
                <Search size={14} aria-hidden="true" className="ml-1 inline" />
                חיפוש התאמה לחבר
              </button>
            )}
          </div>
          {children && (
            <div
              aria-label="מפה ושיתוף של חבר Click"
              className="flex flex-wrap gap-2"
            >
              {children}
            </div>
          )}
          <details className="group rounded-xl border border-violet-100 bg-white px-3 text-xs text-[#655774]">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-bold text-[#191265] [&::-webkit-details-marker]:hidden">
              <span>השירות וההתקדמות לפי פגישה</span>
              <ChevronDown
                size={15}
                aria-hidden="true"
                className="transition-transform group-open:rotate-180"
              />
            </summary>
            {progressPurchases.length ? (
              <ul
                aria-label="התקדמות קליק אישי לפי מחזור שירות"
                className="space-y-2 pb-3"
              >
                {progressPurchases.map(purchase => (
                  <li
                    key={purchase.id}
                    className="rounded-lg bg-[#fbf8ff] p-2 leading-6"
                  >
                    <p className="font-bold">
                      {candidateCycleLabel(purchase, purchases)}
                    </p>
                    <p>{candidateCycleProgress(purchase)}</p>
                    {purchase.meetingAt === null && (
                      <p>
                        שעון החיפוש טרם התחיל. מועד הפגישה מוזן בנפרד בפרטי
                        הרכישה.
                      </p>
                    )}
                    {purchase.status === "requires_review" && (
                      <p className="text-amber-800">
                        נדרשת בדיקת הרכישה לפני ספירה.
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="pb-3 leading-6">
                {candidates.isLoading
                  ? "פרטי השירות בטעינה..."
                  : preferredPurchaseId !== undefined
                    ? "מחזור השירות שנבחר אינו זמין. אין מעבר אוטומטי למחזור אחר."
                    : "אין עדיין מחזור שירות להצגה. פוטנציאל כללי נשמר ללא ספירה."}
              </p>
            )}
            <p className="pb-3 text-[11px] leading-5">
              ההתקדמות מחושבת בשרת לפי מחזור השירות; מספר רשומות התיעוד אינו
              מספר ההודעות שנמסרו.
            </p>
          </details>
        </header>
      )}
      {!embedded && (
        <div
          role="tablist"
          aria-label="לשוניות מחברת Click"
          className="grid grid-cols-3 gap-1 border-y border-violet-200 bg-violet-50 p-1.5"
        >
          {tabs.map((value, index) => (
            <button
              key={value}
              id={`${prefix}-${value}-tab`}
              type="button"
              role="tab"
              aria-selected={tab === value}
              aria-controls={`${prefix}-${value}-panel`}
              tabIndex={tab === value ? 0 : -1}
              onClick={() => setTab(value)}
              onKeyDown={event => {
                if (
                  !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                    event.key
                  )
                )
                  return;
                event.preventDefault();
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? 2
                      : (index + (event.key === "ArrowLeft" ? 1 : -1) + 3) % 3;
                setTab(tabs[next]);
                document.getElementById(`${prefix}-${tabs[next]}-tab`)?.focus();
              }}
              className={`min-h-12 rounded-lg px-2 py-2 text-xs font-bold leading-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${tab === value ? "bg-[#191265] text-white shadow-sm" : "text-[#655774] hover:bg-white"}`}
            >
              {value === "potential"
                ? `1 · פוטנציאל (${counts.potential})`
                : value === "offered"
                  ? "2 · נשלחו ב-Gold / Click"
                  : `3 · ארכיון (${counts.archived})`}
            </button>
          ))}
        </div>
      )}
      <div className="space-y-3 p-3 sm:p-4">
        {candidates.isLoading && (
          <p role="status" className="text-xs text-[#655774]">
            רשימת ההתאמות בטעינה...
          </p>
        )}
        {candidates.isError && (
          <div
            role="alert"
            className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800"
          >
            הרשימה לא נטענה. טיוטה פתוחה נשמרת ללא שינוי.{" "}
            <button
              type="button"
              onClick={() => {
                void candidates.refetch();
              }}
              className="min-h-10 underline"
            >
              ניסיון טעינה נוסף
            </button>
          </div>
        )}
        {draft && (
          <form
            aria-label="תיעוד התאמה מהמאגר"
            onSubmit={event => {
              event.preventDefault();
              submit();
            }}
            className="rounded-xl border border-violet-200 bg-white p-3"
          >
            <fieldset disabled={busy} className="min-w-0 space-y-3">
              <h4 className="text-sm font-bold text-[#191265]">
                {offered
                  ? "כבר הוצעה — תיעוד בלבד, ללא שליחה"
                  : draft.status === "archived"
                    ? "העברה לארכיון"
                    : "שמירת פוטנציאל להמשך"}
              </h4>
              <p className="text-[11px] leading-5 text-[#766a82]">
                הטיוטה נשארת פתוחה גם במעבר בין לשוניות, עד שמירה או סגירה
                מפורשת.
              </p>
              {draft.candidateSingleId === null ? (
                <div className="space-y-2">
                  <label
                    htmlFor={`${prefix}-search`}
                    className="block text-xs font-bold text-[#191265]"
                  >
                    <span className="flex items-center gap-1">
                      <Search size={14} aria-hidden="true" /> חיפוש לפי שם במאגר
                    </span>
                    <input
                      id={`${prefix}-search`}
                      type="search"
                      autoComplete="off"
                      value={query}
                      onChange={event => setQuery(event.target.value)}
                      className={fieldClass}
                    />
                  </label>
                  <p className="text-xs text-[#766a82]">
                    יש להזין לפחות שני תווים ולבחור אדם מהרשימה. אין בחירה
                    אוטומטית.
                  </p>
                  {query.trim().length >= 2 && search.isFetching && (
                    <p role="status" className="text-xs text-[#655774]">
                      חיפוש במאגר...
                    </p>
                  )}
                  {query.trim().length >= 2 && search.isError && (
                    <p role="alert" className="text-xs text-rose-800">
                      החיפוש לא הצליח. אפשר לנסות לשנות את השם.
                    </p>
                  )}
                  {query.trim().length >= 2 &&
                    !search.isFetching &&
                    !search.isError &&
                    search.data?.items.length === 0 && (
                      <p className="text-xs text-[#655774]">
                        לא נמצאו שמות מתאימים.
                      </p>
                    )}
                  {query.trim().length >= 2 &&
                    !search.isFetching &&
                    !search.isError && (
                      <ul
                        aria-label="תוצאות חיפוש במאגר"
                        className="max-h-72 space-y-2 overflow-y-auto"
                      >
                        {search.data?.items.map(person => {
                          const name = [person.firstName, person.lastName]
                            .filter(Boolean)
                            .join(" ");
                          return (
                            <li key={person.id}>
                              <button
                                type="button"
                                aria-label={`בחירת ${name}`}
                                onClick={() =>
                                  change({
                                    candidateSingleId: person.id,
                                    candidateName: name,
                                  })
                                }
                                className="flex min-h-14 w-full items-center gap-3 rounded-lg border border-violet-100 p-2 text-right hover:bg-violet-50 focus-visible:ring-2 focus-visible:ring-violet-300"
                              >
                                {person.photoUrl ? (
                                  <img
                                    src={person.photoUrl}
                                    alt=""
                                    referrerPolicy="no-referrer"
                                    className="h-12 w-12 shrink-0 rounded-full object-cover"
                                  />
                                ) : (
                                  <UserRound
                                    size={32}
                                    aria-hidden="true"
                                    className="shrink-0 text-violet-300"
                                  />
                                )}
                                <span className="min-w-0">
                                  <span className="block break-words text-sm font-bold text-[#191265]">
                                    {name}
                                  </span>
                                  <span className="block text-xs leading-5 text-[#766a82]">
                                    {[
                                      person.age ? `גיל ${person.age}` : null,
                                      person.city,
                                      person.isActive
                                        ? null
                                        : "הפרופיל אינו פעיל כרגע",
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </span>
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  {query.trim().length >= 2 && search.data?.hasMore && (
                    <p className="text-xs text-[#766a82]">
                      יש תוצאות נוספות. כדאי לדייק את השם או להוסיף שם משפחה.
                    </p>
                  )}
                </div>
              ) : (
                <div className="rounded-lg bg-violet-50 p-3">
                  <p className="text-sm font-bold text-[#191265]">
                    השם שנבחר: {draft.candidateName}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {onViewProfile && (
                      <button
                        type="button"
                        onClick={() => onViewProfile(draft.candidateSingleId!)}
                        className={buttonClass}
                      >
                        פתיחת פרופיל
                      </button>
                    )}
                    {draft.expectedRevision === undefined && (
                      <button
                        type="button"
                        onClick={() =>
                          change({ candidateSingleId: null, candidateName: "" })
                        }
                        className={buttonClass}
                      >
                        בחירת אדם אחר
                      </button>
                    )}
                  </div>
                </div>
              )}
              <label
                htmlFor={`${prefix}-notes`}
                className="block text-xs font-bold text-[#191265]"
              >
                הערות לצוות
                <textarea
                  id={`${prefix}-notes`}
                  rows={3}
                  maxLength={2000}
                  value={draft.notes}
                  onChange={event => change({ notes: event.target.value })}
                  className={`${fieldClass} resize-y`}
                />
              </label>
              {draft.status === "potential" && (
                <button
                  type="button"
                  onClick={() =>
                    change({
                      status: "offered",
                      matchDate: israelDate(),
                      confirmedOffered: false,
                    })
                  }
                  className={buttonClass}
                >
                  כבר הוצעה — לספור בקליק
                </button>
              )}
              {offered && (
                <div className="space-y-3 rounded-lg border border-violet-200 bg-[#fbf8ff] p-3">
                  <p className="text-xs leading-5 text-[#655774]">
                    רק הצעה שכבר ניתנה אחרי הפגישה נספרת, גם אם הקשר לא הצליח.
                    לא נשלחת הודעה.
                  </p>
                  {!selectedPurchase && !needsCycleSelection && (
                    <p
                      role="status"
                      className="rounded-lg bg-amber-50 p-2 text-xs leading-5 text-amber-900"
                    >
                      כדי לספור בקליק נדרשת רכישה תקינה ופגישה שכבר התקיימה
                      במחזור השירות הזה. אפשר לשמור כפוטנציאלית, ללא ספירה.
                    </p>
                  )}
                  {needsCycleSelection ? (
                    <label
                      htmlFor={`${prefix}-purchase`}
                      className="block text-xs font-bold text-[#191265]"
                    >
                      מחזור השירות לספירה
                      <select
                        id={`${prefix}-purchase`}
                        required
                        value={draft.purchaseId}
                        onChange={event =>
                          change({ purchaseId: event.target.value })
                        }
                        className={fieldClass}
                      >
                        <option value="">בחירת מחזור לפי הפגישה</option>
                        {eligiblePurchases.map(purchase => (
                          <option key={purchase.id} value={purchase.id}>
                            {candidateCycleLabel(purchase, purchases)} ·{" "}
                            {purchase.deliveredPersonalCount}/
                            {purchase.proposalTarget} בקליק
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    selectedPurchase && (
                      <p className="text-xs font-bold leading-5 text-[#191265]">
                        {candidateCycleLabel(selectedPurchase, purchases)}
                        {draft.fixedPurchaseId !== undefined
                          ? " · המחזור המקורי של התיעוד"
                          : ""}
                      </p>
                    )
                  )}
                  <label
                    htmlFor={`${prefix}-date`}
                    className="block text-xs font-bold text-[#191265]"
                  >
                    התאריך שבו ההתאמה הוצעה בפועל
                    <input
                      id={`${prefix}-date`}
                      type="date"
                      required
                      min={minimumDate}
                      max={israelDate()}
                      value={draft.matchDate}
                      onChange={event =>
                        change({ matchDate: event.target.value })
                      }
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex min-h-11 items-center gap-2 text-xs font-bold leading-6 text-[#191265]">
                    <input
                      type="checkbox"
                      checked={draft.confirmedOffered}
                      onChange={event =>
                        change({ confirmedOffered: event.target.checked })
                      }
                      className="h-4 w-4 accent-[#191265]"
                    />
                    ההתאמה כבר הוצעה בפועל — לספור בקליק
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      change({
                        status: "potential",
                        purchaseId: "",
                        matchDate: "",
                        confirmedOffered: false,
                      })
                    }
                    className={buttonClass}
                  >
                    שמירה כפוטנציאלית במקום ספירה
                  </button>
                </div>
              )}
              {draft.status === "archived" && (
                <p className="rounded-lg bg-amber-50 p-3 text-xs leading-6 text-amber-900">
                  השם וההערות נשמרים בהיסטוריה. התיעוד לא ייספר בקליק. אם ההתאמה
                  כבר הוצעה בפועל, אין להעביר לארכיון רק משום שהקשר לא הצליח.
                </p>
              )}
              {saveError && (
                <p
                  role="alert"
                  className="rounded-lg bg-rose-50 p-3 text-xs leading-6 text-rose-800"
                >
                  {saveError}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  aria-label={offered ? "סימון כהתאמת קליק" : undefined}
                  disabled={!draft.candidateSingleId || !validOffer}
                  className="min-h-11 rounded-lg bg-[#191265] px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
                >
                  {busy
                    ? "השמירה מתבצעת..."
                    : offered
                      ? "שמירת תיעוד הצעה שכבר ניתנה"
                      : draft.status === "archived"
                        ? "שמירה בארכיון"
                        : "שמירה כפוטנציאלית"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(null);
                    setQuery("");
                    setSaveError("");
                  }}
                  className={buttonClass}
                >
                  סגירה ללא שמירה
                </button>
              </div>
            </fieldset>
          </form>
        )}
        {(embedded ? [embeddedTab] : tabs).map(value => (
          <div
            key={value}
            id={`${prefix}-${value}-panel`}
            role={embedded ? undefined : "tabpanel"}
            aria-labelledby={embedded ? undefined : `${prefix}-${value}-tab`}
            hidden={!embedded && tab !== value}
            tabIndex={0}
            className="space-y-3"
          >
            {value === "potential" ? (
              <>
                <p className="text-xs leading-6 text-[#655774]">
                  פוטנציאל נשמר להמשך — ללא שליחה או ספירה. לבדיקת ההתאמה ושליחה
                  פותחים את הזוג; תיעוד ידני מיועד רק להצעה שכבר ניתנה.
                </p>
                <button
                  type="button"
                  onClick={() => start("potential")}
                  disabled={Boolean(draft) || busy}
                  className={`inline-flex items-center gap-1.5 ${buttonClass}`}
                >
                  <Plus size={15} aria-hidden="true" />
                  הוספת פוטנציאל מהמאגר
                </button>
              </>
            ) : value === "offered" ? (
              <>
                {sentContent}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-[#191265]">
                    הצעות שכבר ניתנו · תיעוד ידני ({counts.offered})
                  </h4>
                  <button
                    type="button"
                    aria-label="תיעוד התאמת קליק מהמאגר"
                    onClick={() => start("offered")}
                    disabled={Boolean(draft) || busy}
                    className={buttonClass}
                  >
                    תיעוד הצעה שכבר ניתנה
                  </button>
                </div>
                <p className="text-xs leading-6 text-[#766a82]">
                  תיעוד ידני אינו אישור מסירה ב-Gold או ב-WhatsApp. סטטוס שליחה
                  אמיתי מוצג רק במעקב ההודעות.
                </p>
              </>
            ) : (
              <p className="text-xs leading-6 text-[#766a82]">
                פוטנציאלים שהועברו לארכיון נשמרים בהיסטוריה ואינם נספרים.
              </p>
            )}
            {candidates.data && counts[value] === 0 && (
              <p className="rounded-lg bg-white p-3 text-xs text-[#766a82]">
                {value === "potential"
                  ? "אין כרגע פוטנציאלים שמורים לחבר."
                  : value === "offered"
                    ? "אין תיעוד ידני של הצעות במחזור המוצג."
                    : "הארכיון ריק."}
              </p>
            )}
            {counts[value] > 0 && (
              <ul
                aria-label={
                  value === "potential"
                    ? "התאמות שמורות מהמאגר"
                    : value === "offered"
                      ? "הצעות מתועדות מהמאגר"
                      : "ארכיון התאמות מהמאגר"
                }
                className="space-y-2"
              >
                {items
                  .filter(row => row.status === value)
                  .map(row => (
                    <li
                      key={row.id}
                      className={`min-w-0 rounded-xl border p-3 ${row.status === "archived" ? "border-gray-200 bg-gray-50" : "border-violet-100 bg-white"}`}
                    >
                      <div className="flex items-center gap-2.5">
                        {row.photoUrl ? (
                          <img
                            src={row.photoUrl}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="h-11 w-11 shrink-0 rounded-full object-cover"
                          />
                        ) : (
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-violet-50">
                            <UserRound
                              size={22}
                              aria-hidden="true"
                              className="text-violet-400"
                            />
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-bold text-[#191265]">
                            {row.candidateName}
                          </p>
                          <p className="mt-0.5 break-words text-[11px] leading-5 text-[#766a82]">
                            {[
                              row.age ? `גיל ${row.age}` : null,
                              row.city,
                              row.matchDate ? displayDate(row.matchDate) : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                      </div>
                      <p
                        className={`mt-2 text-[11px] font-bold leading-5 ${row.countsTowardTarget ? "text-emerald-800" : "text-[#655774]"}`}
                      >
                        {statusLabels[row.status]}
                        {row.status === "offered"
                          ? ` · ${row.countsTowardTarget ? "נספרת בקליק" : "לא נספרת בקליק"}`
                          : ""}
                      </p>
                      <p className="mt-1 text-[11px] leading-5 text-[#766a82]">
                        {cycleLabel(row)}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {renderGoldActions?.(row.candidateSingleId)}
                        {row.status === "potential" && onInspectPair && (
                          <button
                            type="button"
                            onClick={() => onInspectPair(row.candidateSingleId)}
                            className="min-h-11 rounded-lg bg-[#191265] px-3 py-2 text-xs font-bold text-white focus-visible:ring-2 focus-visible:ring-violet-400"
                          >
                            בדיקת הזוג ושליחה
                          </button>
                        )}
                        {onViewProfile && (
                          <button
                            type="button"
                            onClick={() => onViewProfile(row.candidateSingleId)}
                            className={buttonClass}
                          >
                            פתיחת פרופיל
                          </button>
                        )}
                        {row.status === "potential" && (
                          <button
                            type="button"
                            aria-label="סימון כהתאמת קליק"
                            onClick={() => edit(row, "offered")}
                            disabled={Boolean(draft) || busy}
                            className={buttonClass}
                          >
                            כבר הוצעה — תיעוד בלבד
                          </button>
                        )}
                      </div>
                      <CandidateNotes embedded={embedded}>
                        {!row.isActive && (
                          <p className="text-[11px]">הפרופיל אינו פעיל כרגע</p>
                        )}
                        {row.notes && (
                          <p className="whitespace-pre-wrap break-words text-xs leading-5">
                            {row.notes}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            aria-label={`עריכת התיעוד של ${row.candidateName}`}
                            onClick={() => edit(row)}
                            disabled={Boolean(draft) || busy}
                            className={`inline-flex items-center gap-1 ${buttonClass}`}
                          >
                            <Pencil size={13} aria-hidden="true" /> עריכה
                          </button>
                          {row.status !== "archived" ? (
                            <button
                              type="button"
                              aria-label={`העברה לארכיון של ${row.candidateName}`}
                              onClick={() => edit(row, "archived")}
                              disabled={Boolean(draft) || busy}
                              className={`inline-flex items-center gap-1 ${buttonClass}`}
                            >
                              <Archive size={13} aria-hidden="true" /> ארכיון
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => edit(row, "potential")}
                              disabled={Boolean(draft) || busy}
                              className={buttonClass}
                            >
                              החזרה לפוטנציאל
                            </button>
                          )}
                        </div>
                      </CandidateNotes>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        ))}
        {candidates.data?.hasMore && (
          <p className="text-xs leading-6 text-[#766a82]">
            מוצגת רשימה חלקית של התיעוד האחרון. מספרי הלשוניות מתייחסים לרשומות
            המוצגות בלבד.
          </p>
        )}
      </div>
    </section>
  );
}

function CandidateNotes({
  embedded,
  children,
}: {
  embedded: boolean;
  children: ReactNode;
}) {
  if (embedded)
    return (
      <div className="mt-2 border-t border-violet-100 pt-2 text-xs text-[#655774]">
        {children}
      </div>
    );
  return (
    <details className="mt-1 text-xs text-[#655774]">
      <summary className="flex min-h-11 cursor-pointer items-center font-bold">
        הערות ופעולות
      </summary>
      {children}
    </details>
  );
}

export type ClickMemberServiceMetadataProps = Pick<
  PersonalMatchmakingCandidatesProps,
  "singleId" | "preferredPurchaseId"
>;

/** Compact read-only service metadata for the parent's framework/map slot; no purchase or clock changes. */
export function ClickMemberServiceMetadata(
  props: ClickMemberServiceMetadataProps
) {
  const { user, loading, error } = useAuth();
  const canAccess =
    !loading &&
    !error &&
    (user?.role === "admin" ||
      Boolean(user && "isTeamMember" in user && user.isTeamMember === true));
  return canAccess ? <MemberServiceMetadata {...props} /> : null;
}

function MemberServiceMetadata({
  singleId,
  preferredPurchaseId,
}: ClickMemberServiceMetadataProps) {
  const query = trpc.personalMatchmaking.candidates.useQuery(
    { singleId },
    { staleTime: 0, refetchOnWindowFocus: true }
  );
  const purchases = query.data?.purchases ?? [];
  const cycles = (
    preferredPurchaseId === undefined
      ? purchases
      : purchases.filter(purchase => purchase.id === preferredPurchaseId)
  )
    .slice()
    .sort((a, b) => (b.meetingAt ?? 0) - (a.meetingAt ?? 0) || b.id - a.id);
  return (
    <section
      dir="rtl"
      aria-label="מסגרת שירות Click"
      className="min-w-0 rounded-xl border border-violet-200 bg-[#fbf8ff] p-3"
    >
      <h4 className="text-sm font-bold text-[#191265]">
        מסגרת השירות לפי פגישה
      </h4>
      {query.isLoading && (
        <p role="status" className="mt-2 text-xs text-[#655774]">
          פרטי השירות בטעינה...
        </p>
      )}
      {query.isError && (
        <p role="alert" className="mt-2 text-xs text-rose-800">
          פרטי השירות לא נטענו. אין שינוי במחזור או בספירה.{" "}
          <button
            type="button"
            onClick={() => {
              void query.refetch();
            }}
            className={buttonClass}
          >
            ניסיון נוסף
          </button>
        </p>
      )}
      {cycles.length > 0 ? (
        <ul className="mt-2 space-y-2">
          {cycles.map(cycle => (
            <li
              key={cycle.id}
              className="rounded-lg border border-violet-100 bg-white p-2 text-xs leading-6 text-[#655774]"
            >
              <p className="font-bold text-[#191265]">
                {candidateCycleLabel(cycle, purchases)}
              </p>
              <p>{candidateCycleProgress(cycle)}</p>
              {cycle.meetingAt === null && (
                <p>הפגישה טרם תועדה · שעון החיפוש עדיין לא התחיל.</p>
              )}
              {cycle.status === "requires_review" && (
                <p className="text-amber-800">
                  הרכישה בבדיקה · אין ספירה עד אישור.
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        query.data && (
          <p className="mt-2 text-xs leading-6 text-[#655774]">
            {preferredPurchaseId === undefined
              ? "אין עדיין מחזור שירות להצגה."
              : "המחזור המבוקש אינו זמין; אין מעבר אוטומטי למחזור אחר."}
          </p>
        )
      )}
      <p className="mt-2 text-[11px] leading-5 text-[#766a82]">
        הספירה מחושבת בשרת למחזור המדויק. פוטנציאל ותיעוד טיוטה אינם נספרים; יעד
        המינימום אינו תקרה.
      </p>
      {query.data?.hasMore && (
        <p className="mt-1 text-[11px] text-[#766a82]">
          מוצגים מחזורי השירות שהתקבלו בטעינה האחרונה; הרשימה עשויה להיות חלקית.
        </p>
      )}
    </section>
  );
}

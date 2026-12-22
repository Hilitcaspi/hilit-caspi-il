import { useId, useState, type ReactNode } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import type { PersonalRecommendationView } from "@shared/personalMatchmakingRecommendations";

export type PendingClickRecommendation = Pick<PersonalRecommendationView,
  "id" | "singleId" | "candidateSingleId" | "candidateName" | "clickNarrative" | "otherNarrative" | "available" | "availabilityReason" | "generated"
> & { expectedRevision: number; ownerName: string };

/** Recipient order is intentional: the Click owner must remain person A. */
export function matchesClickRecommendationPair(
  recommendation: PendingClickRecommendation | null,
  idA: number | null,
  idB: number | null,
): recommendation is PendingClickRecommendation {
  return recommendation !== null && !recommendation.generated && idA !== idB
    && recommendation.singleId === idA && recommendation.candidateSingleId === idB;
}

export function ClickRecommendationNarratives({ ownerName, candidateName, clickNarrative, otherNarrative }: {
  ownerName: string;
  candidateName: string;
  clickNarrative: string;
  otherNarrative: string;
}) {
  return <div className="space-y-2 text-xs leading-6">
    <section aria-label={`נוסח אישי לקליק: ${ownerName}`} data-click-owner-narrative className="rounded-lg border border-violet-200 bg-[#f3eef8] p-3">
      <h4 className="font-bold text-[#191265]">נוסח אישי לקליק: {ownerName}</h4>
      <p className="text-[11px] text-[#766a82]">מידע ממפת הקליק, אם קיים, מיועד לאדם שבקליק בלבד. אין בכך אישור שנערכה פגישה.</p>
      <p className="mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[#191265]">{clickNarrative}</p>
    </section>
    <section aria-label={`נוסח רגיל לצד השני: ${candidateName}`} data-click-other-narrative className="rounded-lg border border-[#191265]/15 bg-white p-3">
      <h4 className="font-bold text-[#191265]">נוסח רגיל לצד השני: {candidateName}</h4>
      <p className="text-[11px] text-[#766a82]">ללא פרטי הפגישה האישית או סיכום הקליק.</p>
      <p className="mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[#191265]">{otherNarrative}</p>
    </section>
  </div>;
}

type Props = {
  singleId: number;
  firstName?: string;
  /** The parent Click workspace controls mounting/visibility instead of a nested disclosure. */
  embedded?: boolean;
  onViewProfile?: (singleId: number) => void;
  onInspectPair: (recommendation: PersonalRecommendationView) => void;
  onPrepareForSend: (recommendation: PersonalRecommendationView) => void;
  renderGoldActions?: (candidateSingleId: number) => ReactNode;
};

/** Staff-only, read-only recommendations. No mutations are mounted here. */
export default function ClickSystemRecommendations(props: Props) {
  const { user, loading, error } = useAuth();
  const canAccess = !loading && !error && (user?.role === "admin"
    || Boolean(user && "isTeamMember" in user && user.isTeamMember === true));
  if (!canAccess) return null;
  if (!Number.isInteger(props.singleId) || props.singleId <= 0 || props.singleId > 2147483647) return null;
  if (props.embedded) return <div dir="rtl" className="min-w-0" onClick={event => event.stopPropagation()}><RecommendationsList key={`${user?.id}:${props.singleId}`} {...props} open /></div>;
  return <RecommendationsDisclosure key={`${user?.id}:${props.singleId}`} {...props} />;
}

function RecommendationsDisclosure(props: Props) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  return <div className="mt-2 min-w-0 border-t border-violet-100 pt-2" dir="rtl" onClick={event => event.stopPropagation()}>
    <button type="button" aria-expanded={open} aria-controls={panelId} data-testid={`click-recommendations-disclosure-${props.singleId}`}
      onClick={() => { setHasOpened(true); setOpen(value => !value); }}
      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 text-right text-xs font-semibold text-[#191265] hover:bg-violet-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
      <span>המלצות מערכת לקליק</span><ChevronDown size={14} aria-hidden="true" className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
    </button>
    <div id={panelId} hidden={!open}>{hasOpened && <RecommendationsList {...props} open={open} />}</div>
  </div>;
}

function RecommendationsList({ singleId, firstName, onViewProfile, onInspectPair, onPrepareForSend, renderGoldActions, open }: Props & { open: boolean }) {
  const query = trpc.personalMatchmaking.recommendations.useQuery({ singleId, discover: true }, {
    enabled: open,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    trpc: { context: { skipBatch: true } },
  });
  const busy = query.isPending || query.isFetching;
  const items = !busy && !query.isError && !query.isPlaceholderData
    ? (query.data?.items ?? []).filter(item => item.singleId === singleId && Number.isInteger(item.candidateSingleId) && item.candidateSingleId > 0 && item.candidateSingleId <= 2147483647 && item.candidateSingleId !== singleId && item.status === "recommended")
      .sort((a, b) => a.rank - b.rank).filter((item, index, all) => all.findIndex(other => other.candidateSingleId === item.candidateSingleId) === index).slice(0, 15)
    : [];
  const buttonClass = "min-h-10 rounded-lg border border-violet-200 px-3 py-2 text-xs font-semibold text-[#191265] hover:bg-violet-50 focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-40 disabled:cursor-not-allowed";
  return <div className="min-w-0 space-y-2 pb-2 [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2 px-2">
      <p className="text-[11px] leading-5 text-[#766a82]">עד 15 אפשרויות רלוונטיות מהמאגר הנוכחי לצד המלצות שמורות, אם קיימות. אפשרויות חדשות אינן שמורות או מאושרות לשליחה. פתיחה או הכנה אינן שליחה ואינן נספרות כהצעה.</p>
      <button type="button" disabled={busy || !open} onClick={() => void query.refetch()} className={buttonClass}><RefreshCw size={12} aria-hidden="true" className="inline ml-1" />רענון המלצות</button>
    </div>
    {busy ? <p role="status" className="rounded-lg bg-white p-3 text-xs text-[#191265]">טוענת המלצות עדכניות...</p>
      : query.isError ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-xs text-red-800">לא ניתן לטעון המלצות עדכניות כרגע. אפשר לנסות רענון.</p>
      : query.isPlaceholderData ? <p role="status" className="p-3 text-xs text-[#766a82]">ממתינה להמלצות של הפרופיל הנוכחי.</p>
      : items.length === 0 ? <p className="rounded-lg bg-white p-3 text-xs text-[#766a82]">אין כרגע אפשרויות רלוונטיות מהמאגר הנוכחי או המלצות שמורות לפרופיל הזה. אפשר להמשיך בחיפוש ההתאמה הקיים.</p>
      : items.map(item => <article key={item.id} data-click-recommendation={item.id} className="min-w-0 rounded-xl border border-violet-200 bg-white p-3">
        <div className="flex items-start gap-2">
          {item.photoUrl ? <img src={item.photoUrl} alt={`תמונה של ${item.candidateName}`} loading="lazy" referrerPolicy="no-referrer" className="size-10 shrink-0 rounded-full object-cover object-[center_20%]" />
            : <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#191265] text-sm font-bold text-white">{item.candidateName.charAt(0)}</span>}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-bold text-[#191265]">{item.candidateName}</h3><span className="text-[11px] text-violet-800">דירוג {item.rank}</span></div>
            <p className="text-xs text-[#766a82]">{item.age > 0 ? `גיל ${item.age}` : "גיל לא צוין"} · {item.city || "עיר לא צוינה"}{item.score !== null && Number.isFinite(item.score) ? ` · ציון מאגר ${Math.round(item.score)}` : " · ציון אינו זמין"}</p>
            <p className="mt-1 text-[11px] text-violet-800">{item.generated ? "מהמאגר הנוכחי · לא שמורה · נדרשת בדיקת זוג רגילה" : "המלצה שמורה · הנוסחים וגרסת ההמלצה נשמרו"}</p>
            <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${item.available ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-900"}`}>{item.available ? "זמין להכנה" : "לא זמין לשליחה"}</span>
            {!item.available && <p className="mt-1 text-[11px] text-amber-900">{item.availabilityReason || "יש לבדוק את הזמינות לפני שליחה."}</p>}
          </div>
        </div>
        <details className="group mt-2 rounded-lg border border-violet-100">
          <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-2 text-xs font-semibold text-[#191265] focus-visible:ring-2 focus-visible:ring-violet-300 [&::-webkit-details-marker]:hidden"><span>{item.generated ? "למה כדאי לבדוק · טיוטות לעיון בלבד" : "למה הומלץ ומה יישלח"}</span><ChevronDown size={13} aria-hidden="true" className="shrink-0 group-open:rotate-180" /></summary>
          <div className="space-y-3 border-t border-violet-100 p-2">
            <section data-click-staff-rationale className="text-xs leading-6 text-[#191265]"><h4 className="font-bold">נימוק מפורט לצוות בלבד</h4><p className="whitespace-pre-wrap break-words">{item.staffRationale}</p>
              {item.concerns.length > 0 && <><h5 className="mt-2 font-semibold">נקודות לבדיקה</h5><ul className="list-inside list-disc">{item.concerns.map((text, index) => <li key={index}>{text}</li>)}</ul></>}
              {item.sources.length > 0 && <><h5 className="mt-2 font-semibold">מקורות ההמלצה</h5><ul className="list-inside list-disc">{item.sources.map((text, index) => <li key={index}>{text}</li>)}</ul></>}
              <p className="mt-1 text-[11px] text-[#766a82]">{item.generated ? `אפשרות חיה, ללא גרסת המלצה שמורה · ${item.mapRevision > 0 ? `מפת קליק נוכחית ${item.mapRevision}` : "אין מפת קליק תקינה זמינה"}` : `גרסת המלצה ${item.revision} · גרסת מפת קליק ${item.mapRevision}`}</p>
            </section>
            <ClickRecommendationNarratives ownerName={firstName || "האדם שבקליק"} candidateName={item.candidateName} clickNarrative={item.clickNarrative} otherNarrative={item.otherNarrative} />
          </div>
        </details>
        <div className="mt-2 flex flex-wrap gap-2">
          {onViewProfile && <button type="button" onClick={() => onViewProfile(item.candidateSingleId)} className={buttonClass}>פתיחת פרופיל</button>}
          <button type="button" onClick={() => onInspectPair(item)} className={buttonClass}>בדיקת הזוג</button>
          {renderGoldActions?.(item.candidateSingleId)}
          <button type="button" disabled={!item.available} title={!item.available ? item.availabilityReason || "ההמלצה אינה זמינה לשליחה" : item.generated ? "הכנת זוג רגילה לבדיקה בלבד, ללא הקשר המלצה שמורה וללא שליחה" : "הכנת הזוג והנוסחים בלבד, ללא שליחה"} onClick={() => { if (item.available) onPrepareForSend(item); }} className={`${buttonClass} bg-[#191265] text-white hover:bg-[#1800ad]`}>{item.generated ? "הכנה לבדיקת זוג" : "הכנה לשליחה"}</button>
        </div>
      </article>)}
    <p className="px-2 text-[11px] leading-5 text-[#766a82]">הנוסחים מוצגים לקריאה בלבד. לאחר בדיקת הזוג נדרש אישור שליחה מפורש של הילית. הזמינות נבדקת שוב בשרת; אפשרות מהמאגר אינה הקשר של המלצה שמורה לשליחה. אפשרות שאינה זמינה כעת נשארת לעיון ולהמשך טיפול.</p>
  </div>;
}

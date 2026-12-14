import { useState } from "react";
import { Calendar, ChevronDown, HeartHandshake, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { meetingInputValue, parseJerusalemMeetingInput, personalProgressLabel, personalPurchaseStatusLabels } from "@/lib/personalMatchmakingCrmPresentation";
import PersonalMatchmakingExternalProposals from "./PersonalMatchmakingExternalProposals";

const displayDate = (timestamp: number | null | undefined) => timestamp
  ? new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", dateStyle: "medium" }).format(new Date(timestamp))
  : "טרם נקבע";

export default function PersonalMatchmakingPurchases({ onFindMatch }: { onFindMatch: (singleId: number) => void }) {
  const { user, loading, error } = useAuth();
  const canAccess = !loading && !error && (user?.role === "admin" || Boolean(user && "isTeamMember" in user && user.isTeamMember === true));
  const [cursor, setCursor] = useState<number | undefined>();
  const [previousCursors, setPreviousCursors] = useState<(number | undefined)[]>([]);
  const [meetingDrafts, setMeetingDrafts] = useState<Record<number, string>>({});
  const [proposalDrafts, setProposalDrafts] = useState<Record<number, string>>({});
  const purchases = trpc.personalMatchmaking.listPurchases.useQuery({ cursor, limit: 30 }, { enabled: canAccess, staleTime: 0, refetchOnWindowFocus: true });
  const utils = trpc.useUtils();
  const refresh = () => { void utils.personalMatchmaking.listPurchases.invalidate(); };
  const setMeeting = trpc.personalMatchmaking.setMeeting.useMutation({
    onSuccess: () => { refresh(); toast.success("מועד הפגישה בפועל נשמר. החיפוש מתחיל ממועד זה."); },
    onError: (err) => toast.error(err.message || "מועד הפגישה לא נשמר"),
  });
  const assignProposal = trpc.personalMatchmaking.assignProposal.useMutation({
    onSuccess: () => { refresh(); toast.success("ההצעה שויכה לקליק אישי. היא תיספר רק אחרי אישור ושליחה בפועל."); },
    onError: (err) => toast.error(err.message || "לא ניתן לשייך את ההצעה"),
  });
  if (!canAccess) return null;

  const saveMeeting = (purchaseId: number, current: number | null) => {
    const input = meetingDrafts[purchaseId] ?? meetingInputValue(current);
    const meetingAt = parseJerusalemMeetingInput(input);
    if (meetingAt === null || meetingAt > Date.now()) { toast.error("יש להזין פגישה שכבר התקיימה, לפי שעון ישראל."); return; }
    setMeeting.mutate({ purchaseId, meetingAt });
  };
  const assign = (purchaseId: number) => {
    const matchId = Number(proposalDrafts[purchaseId]);
    if (!Number.isSafeInteger(matchId) || matchId <= 0) { toast.error("יש להזין מספר הצעה תקין מהדאשבורד."); return; }
    assignProposal.mutate({ purchaseId, matchId });
  };

  return <section dir="rtl" className="rounded-2xl border border-violet-200 bg-[#fbf8ff] p-4 shadow-sm" aria-label="רכישות קליק אישי">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-xl font-bold text-[#191265]"><HeartHandshake size={20} /> רכישות קליק אישי</h2><p className="mt-1 max-w-2xl text-xs leading-6 text-[#655774]">כל רכישה מאומתת מופיעה כאן, גם לפני השלמת הפרופיל. יעד השירות נשמר לכל רכישה. שלושת חודשי החיפוש מתחילים בפגישה שהתקיימה בפועל.</p></div>
      <button type="button" onClick={refresh} disabled={purchases.isFetching} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-violet-200 bg-white px-3 py-2 text-xs font-bold text-[#191265] disabled:opacity-50"><RefreshCw size={14} /> רענון רכישות</button>
    </div>
    {purchases.isError && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-4 text-sm text-rose-800">{purchases.data ? "רענון הרכישות לא הצליח. מוצג המידע מהטעינה האחרונה; הטיוטה הפתוחה נשמרת. אפשר לנסות שוב ברענון." : "הרכישות לא נטענו. אפשר לנסות שוב ברענון."}</p>}
    {purchases.isLoading ? <p className="p-5 text-center text-sm text-[#191265]">טוענת רכישות מאומתות...</p> : !purchases.data ? null : !purchases.data.items.length ? <p className="mt-4 rounded-xl bg-white p-4 text-sm text-[#655774]">אין כרגע רכישות מאומתות בעמוד זה.</p> : <div className="mt-4 space-y-3">
      {purchases.data.items.map((row) => <article key={row.id} data-personal-purchase={row.id} className="rounded-xl border border-violet-100 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold text-[#191265]">{row.fullName || "רכישה ללא שם"}</h3><p className="mt-1 text-xs text-[#766a82]">רכישה {row.id} · אושרה {displayDate(row.paidAt)}</p></div><div className="flex flex-wrap gap-2"><span className="rounded-full bg-violet-50 px-3 py-1 text-xs text-violet-900">{personalPurchaseStatusLabels[row.status] || row.status}</span>{row.priorityMeeting && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">Plus · קדימות בקבלת תאריך</span>}</div></div>
        <p className="mt-3 text-sm font-bold text-[#191265]">{personalProgressLabel(row.deliveredPersonalCount, row.proposalTarget)}</p>
        <p className="mt-1 text-xs leading-6 text-[#766a82]">{row.meetingAt ? `פגישה: ${displayDate(row.meetingAt)} · שלושה חודשים עד ${displayDate(row.serviceEndsAt)}. אם היעד לא הושלם ממשיכים ללא תשלום נוסף.` : "הפגישה טרם תועדה. שעון החיפוש עדיין לא התחיל."}</p>
        {row.assignedProposals.length > 0 && <details className="mt-3 text-xs text-[#655774]"><summary className="cursor-pointer font-bold">היסטוריית ההצעות של השירות</summary><ul className="mt-2 space-y-2">{row.assignedProposals.map(proposal => <li key={proposal.id} className="rounded-lg bg-violet-50 p-2"><span className="font-semibold">{proposal.candidateName || "שם אינו זמין"}</span><span> · הצעה {proposal.matchId} · {proposal.status === "delivered" ? `נמסרה ${displayDate(proposal.sentAt)}` : "משויכת, טרם נמסרה"}</span></li>)}</ul></details>}
        {row.priorityMeeting && <p className="mt-1 text-xs text-amber-800">קדימות במתן תאריך לפגישה עם הילית, כי מספר שעות הפגישה מוגבל.</p>}
        <details className="mt-3 text-xs text-[#655774]"><summary className="cursor-pointer">פרטי תיאום לצוות</summary><p dir="ltr" className="mt-2 break-all text-right">{row.email}</p>{row.phone && <p dir="ltr" className="mt-1 text-right">{row.phone}</p>}</details>
        <div className="mt-4 flex flex-wrap items-start gap-2">
          <details data-personal-meeting-editor={row.id} className="group min-w-0 w-full rounded-lg border border-violet-200 sm:w-auto sm:flex-1">
            <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-bold text-[#191265] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-1.5"><Calendar size={14} aria-hidden="true" /> מועד הפגישה הראשונית</span>
              <ChevronDown size={15} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-3 border-t border-violet-100 p-3">
              <p className="text-xs leading-6 text-[#766a82]">מזינים את מועד הפגישה שכבר התקיימה. ספירת שלושת החודשים מתחילה ממועד זה, לפי שעון ישראל.</p>
              <label className="block min-w-0 text-xs font-bold text-[#191265]" htmlFor={`personal-meeting-${row.id}`}>מועד הפגישה שהתקיימה, שעון ישראל
                <input id={`personal-meeting-${row.id}`} type="datetime-local" value={meetingDrafts[row.id] ?? meetingInputValue(row.meetingAt)} onChange={event => setMeetingDrafts(drafts => ({ ...drafts, [row.id]: event.target.value }))} className="mt-1 block min-h-10 w-full min-w-0 rounded-lg border border-violet-200 bg-white px-2 text-sm" />
              </label>
              <button type="button" onClick={() => saveMeeting(row.id, row.meetingAt)} disabled={setMeeting.isPending} className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-[#191265] px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><Calendar size={14} aria-hidden="true" /> שמירת פגישה בפועל</button>
            </div>
          </details>
          <button type="button" disabled={!row.singleId || row.status === "pending_profile" || row.status === "requires_review"} onClick={() => row.singleId && onFindMatch(row.singleId)} className="min-h-10 rounded-lg border border-violet-200 px-3 py-2 text-xs font-bold text-[#191265] disabled:opacity-40">חיפוש התאמה לפרופיל</button>
          {row.singleId && <a href={`/crm/click-map/${row.singleId}`} className="inline-flex min-h-11 items-center rounded-lg bg-[#f3eef8] px-3 py-2 text-xs font-bold text-[#191265] hover:bg-violet-100">מפת קליק אישית</a>}
        </div>
        {row.status !== "pending_profile" && row.meetingAt && row.status !== "completed" && <details className="mt-4 border-t border-violet-100 pt-3"><summary className="cursor-pointer text-xs font-bold text-[#191265]">שיוך הצעה לקליק אישי לפני שליחה</summary><p className="mt-2 text-xs leading-6 text-[#766a82]">מזינים את מספר ההצעה החדשה מהדאשבורד. השיוך אינו מאשר או שולח אותה. רק הצעה שאישרת ונמסרה תיספר; בוסט והצעות Plus קודמות לא ייספרו.</p><div className="mt-2 flex gap-2"><input aria-label={`מספר הצעה לרכישה ${row.id}`} type="number" min="1" inputMode="numeric" value={proposalDrafts[row.id] || ""} onChange={event => setProposalDrafts(drafts => ({ ...drafts, [row.id]: event.target.value }))} className="min-h-10 min-w-0 flex-1 rounded-lg border border-violet-200 px-3 text-sm" /><button type="button" onClick={() => assign(row.id)} disabled={assignProposal.isPending} className="rounded-lg bg-violet-100 px-3 py-2 text-xs font-bold text-violet-900 disabled:opacity-50">שיוך לשירות</button></div></details>}
        <PersonalMatchmakingExternalProposals purchaseId={row.id} proposals={row.externalProposals || []} meetingAt={row.meetingAt} requiresReview={row.status === "requires_review"} onSaved={refresh} />
      </article>)}
    </div>}
    <div className="mt-4 flex items-center justify-between gap-2 text-xs text-[#655774]"><p>רכישות מוצגות בנפרד מסימוני הצוות הידניים.</p><div className="flex gap-2"><button type="button" disabled={!previousCursors.length || purchases.isFetching} onClick={() => { setCursor(previousCursors.at(-1)); setPreviousCursors(stack => stack.slice(0, -1)); }} className="min-h-10 rounded-lg border border-violet-200 px-3 disabled:opacity-40">הקודם</button><button type="button" disabled={!purchases.data?.nextCursor || purchases.isFetching} onClick={() => { setPreviousCursors(stack => [...stack, cursor]); setCursor(purchases.data?.nextCursor ?? undefined); }} className="min-h-10 rounded-lg border border-violet-200 px-3 disabled:opacity-40">הבא</button></div></div>
  </section>;
}

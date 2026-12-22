import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { wasMatchProposalSent } from "@shared/matchDelivery";
import { isValidClickGoldPurchase, type ClickGoldAssignment } from "@shared/clickGoldTracking";
import { candidateCycleLabel, candidateCycleProgress } from "@/lib/personalMatchmakingCandidatePresentation";
import { parseJerusalemMeetingInput } from "@/lib/personalMatchmakingCrmPresentation";
import PersonalMatchmakingExternalProposals from "./PersonalMatchmakingExternalProposals";

type SentMatch = {
  id: number; singleAId: number; singleBId: number; singleAName?: string; singleBName?: string;
  status: string; proposedAt?: number | null; createdAt: number | Date; ownerApprovedAt?: number | null;
  approvedByA: boolean | null; approvedByB: boolean | null; tokenAUsedAt?: number | null; tokenBUsedAt?: number | null;
  proposalSource?: "regular" | "boost"; clickGoldAssignments?: ClickGoldAssignment[];
};
const button = "min-h-10 rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-40";
export default function ClickSentMatches({ singleId, firstName, matches, onPreparePair, renderGoldActions, onChanged }: {
  singleId: number; firstName: string; matches: SentMatch[]; onPreparePair: (candidateId: number) => void; onChanged: () => unknown;
  renderGoldActions?: (candidateId: number) => ReactNode;
}) {
  const frames = trpc.personalMatchmaking.serviceFrames.useQuery({ singleId }, { staleTime: 0, retry: false });
  const [selected, setSelected] = useState<number | null>(null);
  const utils = trpc.useUtils();
  const assign = trpc.personalMatchmaking.tagSentProposal.useMutation({ onSuccess: () => {
    void Promise.all([utils.personalMatchmaking.serviceFrames.invalidate({ singleId }), utils.personalMatchmaking.candidates.invalidate({ singleId }), utils.personalMatchmaking.goldResponses.invalidate(), utils.personalMatchmaking.listPurchases.invalidate()]);
    void onChanged(); toast.success("ההתאמה סומנה כקליק למנוי ולמסגרת שבחרת. לא נשלחה הודעה נוספת.");
  }, onError: error => toast.error(error.message || "הסימון לא נשמר. הנתונים לא השתנו.") });
  const purchases = frames.data?.items ?? [];
  const eligible = purchases.filter(purchase => purchase.singleId === singleId && isValidClickGoldPurchase(purchase));
  const needsMeeting = purchases.some(purchase => purchase.singleId === singleId && purchase.status === "awaiting_meeting" && purchase.meetingAt === null);
  const active = selected !== null ? eligible.find(purchase => purchase.id === selected) : eligible.length === 1 ? eligible[0] : undefined;
  const sent = matches.filter(match => (match.singleAId === singleId || match.singleBId === singleId) && wasMatchProposalSent(match)).slice().sort((a, b) => Number(b.proposedAt || b.createdAt) - Number(a.proposedAt || a.createdAt));
  const refresh = () => { void utils.personalMatchmaking.serviceFrames.invalidate({ singleId }); void utils.personalMatchmaking.candidates.invalidate({ singleId }); void onChanged(); };
  return <div className="min-w-0 space-y-3" data-click-sent-member={singleId}>
    <h4 className="text-sm font-bold text-[#191265]">התאמות שנשלחו ל{firstName}</h4>
    <p className="text-xs leading-6 text-[#766a82]">לא כל התאמה של מנוי קליק נספרת בקליק. לאחר שליחה, סמני כאן את ההתאמה והמסגרת. השרת מאמת מסירה לצד הזה ומועד פגישה; הסימון אינו שולח שוב.</p>
    {frames.isPending && <p role="status" className="text-xs">טוענת מסגרות שירות...</p>}
    {frames.isError && <p role="alert" className="text-xs text-rose-800">מסגרות השירות לא נטענו. <button type="button" onClick={() => void frames.refetch()} className="underline">ניסיון נוסף</button></p>}
    {eligible.length > 1 && <label className="block text-xs font-bold text-[#191265]">המסגרת שאליה לשייך את הסימון<select value={active?.id ?? ""} onChange={event => setSelected(event.target.value ? Number(event.target.value) : null)} className="mt-1 min-h-11 w-full rounded-lg border border-violet-200 bg-white p-2"><option value="">בחירת מסגרת לפי מועד הפגישה</option>{eligible.map(purchase => <option key={purchase.id} value={purchase.id}>{candidateCycleLabel(purchase, eligible)} · {candidateCycleProgress(purchase)}</option>)}</select></label>}
    {active && <div className="rounded-lg bg-[#fff8dd] p-3 text-xs leading-6 text-[#73551b]"><b>{candidateCycleLabel(active, eligible)}</b><p>{candidateCycleProgress(active)}</p></div>}
    {!active && !frames.isPending && !frames.isError && <p className="text-xs leading-6 text-[#766a82]">{eligible.length > 1 ? "יש לבחור מסגרת מפורשת לפני סימון." : needsMeeting ? "הרכישה משויכת לפרופיל. חסר רק מועד הפגישה במסגרת השירות, לא תשלום נוסף. אפשר להזין אותו כאן ולהמשיך לסמן את ההתאמה שכבר נשלחה." : purchases.length === 0 ? "אין עדיין מסגרת שירות מקושרת לפרופיל הזה. אם הרכישה כבר קיימת, צריך להשלים את השיוך שלה, לא לשלם שוב." : "המסגרת עדיין אינה מוכנה לסימון. אפשר לבדוק את השיוך ומועד הפגישה בלשונית מסגרת ומפה."}</p>}
    {eligible.length === 0 && needsMeeting && <details className="rounded-xl border border-violet-100 bg-[#f8f6fb] p-3" data-click-sent-meeting={singleId}><summary className="cursor-pointer text-xs font-bold text-[#191265]">הזנת מועד הפגישה כאן</summary><div className="mt-3"><ClickServiceDetails singleId={singleId} /></div></details>}
    {!sent.length && <p className="rounded-lg bg-[#f8f6f0] p-3 text-xs text-[#766a82]">אין עדיין התאמות שנשלחו למנוי הזה.</p>}
    {sent.map(match => {
      const candidateId = match.singleAId === singleId ? match.singleBId : match.singleAId;
      const name = match.singleAId === singleId ? match.singleBName : match.singleAName;
      const own = match.clickGoldAssignments?.find(assignment => assignment.singleId === singleId);
      const frame = own ? purchases.find(purchase => purchase.id === own.purchaseId) : undefined;
      const response = (side: "A" | "B") => { const at = side === "A" ? match.tokenAUsedAt : match.tokenBUsedAt; const choice = side === "A" ? match.approvedByA : match.approvedByB; return at && typeof choice === "boolean" ? choice ? "אישור" : "סירוב" : "טרם השיב"; };
      return <article key={match.id} className="rounded-xl border border-violet-100 bg-white p-3" data-click-sent-match={match.id}>
        <div className="flex flex-wrap items-center justify-between gap-2"><b className="text-sm text-[#191265]">{name || "פרופיל מהמאגר"}</b><span className={`rounded-full px-2 py-1 text-[11px] font-bold ${own ? "bg-[#ffe27c] text-[#73551b]" : "bg-[#f0eadc] text-[#766a82]"}`}>{own ? "התאמת קליק זהב" : match.proposalSource === "boost" ? "התאמת Boost · אינה קליק" : "התאמה רגילה · טרם סומנה קליק"}</span></div>
        {own && <p className="mt-1 text-xs text-[#766a82]">{frame ? candidateCycleLabel(frame, purchases) : "משויכת למסגרת שירות מתועדת"}</p>}
        <p className="mt-1 text-xs text-[#766a82]">{match.singleAName || "צד א"}: {response("A")} · {match.singleBName || "צד ב"}: {response("B")}</p>
        <div className="mt-2 flex flex-wrap gap-2">{renderGoldActions?.(candidateId)}<button type="button" onClick={() => onPreparePair(candidateId)} className={`${button} border border-[#d7b86a] bg-[#fff8dd] text-[#191265]`}>בדיקת הזוג</button>{!own && match.proposalSource !== "boost" && <button type="button" disabled={!active || assign.isPending || frames.isFetching} onClick={() => { if (active) assign.mutate({ purchaseId: active.id, matchId: match.id, singleId, candidateSingleId: candidateId }); }} className={`${button} bg-[#191265] text-white`}>סימון כהתאמת קליק במסגרת הזו</button>}</div>
      </article>;
    })}
    {purchases.map(purchase => <details key={purchase.id} className="rounded-xl border border-violet-100 bg-white p-3"><summary className="cursor-pointer text-xs font-bold text-[#191265]">התאמות מחוץ למאגר · {candidateCycleLabel(purchase, purchases)}</summary><PersonalMatchmakingExternalProposals purchaseId={purchase.id} proposals={purchase.externalProposals} meetingAt={purchase.meetingAt} requiresReview={purchase.status === "requires_review" || purchase.status === "pending_profile"} onSaved={refresh} /></details>)}
    {frames.data?.hasMore && <p className="text-xs text-amber-800">מוצגות מאה מסגרות ראשונות בלבד.</p>}
  </div>;
}

export function ClickServiceDetails({ singleId }: { singleId: number }) {
  const frames = trpc.personalMatchmaking.serviceFrames.useQuery({ singleId }, { staleTime: 0, retry: false });
  const utils = trpc.useUtils();
  const [date, setDate] = useState<Record<number, string>>({});
  const meeting = trpc.personalMatchmaking.setMeeting.useMutation({ onSuccess: () => { void utils.personalMatchmaking.serviceFrames.invalidate({ singleId }); void utils.personalMatchmaking.candidates.invalidate({ singleId }); void utils.personalMatchmaking.listPurchases.invalidate(); toast.success("מועד הפגישה נשמר ומסגרת השירות עודכנה."); }, onError: error => toast.error(error.message) });
  return <div className="space-y-2" data-click-service-member={singleId}>
    {frames.isPending && <p role="status" className="text-xs">טוענת מסגרת שירות...</p>}
    {frames.isError && <p role="alert" className="text-xs text-rose-800">המסגרת לא נטענה. <button type="button" onClick={() => void frames.refetch()} className="underline">ניסיון נוסף</button></p>}
    {!frames.isPending && !frames.isError && !frames.data?.items.length && <p className="text-xs leading-6 text-[#766a82]">הפרופיל מסומן קליק אך עדיין אין לו רכישת שירות מקושרת. פוטנציאל נשמר בלי ספירה עד שיוך רכישה תקין.</p>}
    {frames.data?.items.map(purchase => <div key={purchase.id} className="rounded-xl border border-violet-100 bg-white p-3 text-xs leading-6 text-[#191265]"><b>{candidateCycleLabel(purchase, frames.data.items)}</b><p>{candidateCycleProgress(purchase)}</p>{purchase.serviceEndsAt && <p className="text-[#766a82]">שלושת החודשים עד {new Date(purchase.serviceEndsAt).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" })}{purchase.status === "continuing" ? " · ממשיכים עד השלמת היעד" : ""}</p>}<details className="mt-2"><summary className="cursor-pointer font-bold">{purchase.meetingAt ? "עדכון מועד הפגישה" : "הזנת הפגישה שהתקיימה"}</summary><label className="mt-2 block">מועד הפגישה בפועל<input type="datetime-local" value={date[purchase.id] ?? ""} onChange={event => setDate(current => ({ ...current, [purchase.id]: event.target.value }))} className="mt-1 min-h-11 w-full rounded-lg border border-violet-200 p-2" /></label><button type="button" disabled={!date[purchase.id] || meeting.isPending || purchase.status === "requires_review" || purchase.status === "pending_profile"} onClick={() => { const value = parseJerusalemMeetingInput(date[purchase.id]); if (value === null || value > Date.now()) { toast.error("יש להזין מועד פגישה שכבר התקיימה."); return; } meeting.mutate({ purchaseId: purchase.id, meetingAt: value }); }} className={`${button} mt-2 bg-[#191265] text-white`}>שמירת מועד הפגישה</button></details></div>)}
  </div>;
}

import { useEffect, useMemo, useState } from "react";
import { Copy, MessageSquareText, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { MatchProfile } from "./MatchProfileCard";
import type { ClickMapDocument } from "@shared/clickMap";
import { buildGoldMatchDrafts, goldMatchWhatsAppUrl, type GoldMatchPersonalContext } from "@shared/goldMatchMessages";

export type GoldStaffMapData = {
  profile: { id: number; phone?: string | null };
  draft: ClickMapDocument;
  published: ClickMapDocument | null;
  revision: number;
  publishedRevision: number | null;
  refinement?: { baseRevision: number; document: ClickMapDocument } | null;
  response?: { revision: number; status: string } | null;
};

/** Use only an identity-checked, current document. An owner's correction is not silently ignored. */
export function goldPersonalContext(data: GoldStaffMapData | undefined, recipientId: number): GoldMatchPersonalContext | undefined {
  if (!data || data.profile.id !== recipientId) return undefined;
  const hasNewDraft = data.revision !== data.publishedRevision;
  const refined = !hasNewDraft && data.refinement?.baseRevision === data.publishedRevision;
  const document = hasNewDraft ? data.draft : refined ? data.refinement!.document : data.published ?? data.draft;
  const phase = (hasNewDraft ? data.draft : data.published ?? data.draft).phase;
  if (phase !== "after") return { phase: "before" };
  if (data.response?.revision === data.publishedRevision && data.response.status !== "approved") return { phase: "after" };
  return { phase, relationship: document.relationship, priorities: document.priorities.filter(point => point.source !== "open") };
}

type Props = {
  personA: MatchProfile & { phone?: string | null };
  personB: MatchProfile & { phone?: string | null };
  warnings?: string[];
  communicationBlocked?: boolean;
  onVerifyPair?: () => void;
  compact?: boolean;
};

export default function GoldMatchMessages(props: Props) {
  const { personA, personB } = props;
  if (!Number.isSafeInteger(personA.id) || !Number.isSafeInteger(personB.id) || personA.id <= 0 || personB.id <= 0 || personA.id === personB.id
    || (personA.isPersonalMatchmaking !== true && personB.isPersonalMatchmaking !== true)) return null;
  // A new pair or changed profile must never reuse edits or a recipient from the previous pair.
  return <GoldPairMessages key={JSON.stringify([personA, personB])} {...props} />;
}

function GoldPairMessages({ personA, personB, warnings = [], communicationBlocked = false, onVerifyPair, compact = false }: Props) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<[string, string] | null>(null);
  const [edited, setEdited] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const mapA = trpc.clickMap.get.useQuery({ singleId: personA.id }, {
    enabled: open && !!personA.isPersonalMatchmaking, retry: false, staleTime: 0, refetchOnWindowFocus: false,
  });
  const mapB = trpc.clickMap.get.useQuery({ singleId: personB.id }, {
    enabled: open && !!personB.isPersonalMatchmaking, retry: false, staleTime: 0, refetchOnWindowFocus: false,
  });
  const readyA = !personA.isPersonalMatchmaking || (!mapA.isPending && !mapA.isFetching);
  const readyB = !personB.isPersonalMatchmaking || (!mapB.isPending && !mapB.isFetching);
  const identityError = (!!personA.isPersonalMatchmaking && !!mapA.data && mapA.data.profile.id !== personA.id)
    || (!!personB.isPersonalMatchmaking && !!mapB.data && mapB.data.profile.id !== personB.id);
  const ready = open && readyA && readyB && !identityError;
  const drafts = useMemo(() => buildGoldMatchDrafts({
    personA, personB,
    mapA: personA.isPersonalMatchmaking && !mapA.isError ? goldPersonalContext(mapA.data, personA.id) : undefined,
    mapB: personB.isPersonalMatchmaking && !mapB.isError ? goldPersonalContext(mapB.data, personB.id) : undefined,
  }), [personA, personB, mapA.data, mapB.data, mapA.isError, mapB.isError]);
  const sourceSignature = JSON.stringify([mapA.data?.revision, mapA.data?.publishedRevision, mapA.data?.refinement, mapA.data?.response,
    mapB.data?.revision, mapB.data?.publishedRevision, mapB.data?.refinement, mapB.data?.response, mapA.isError, mapB.isError, warnings, communicationBlocked]);
  useEffect(() => { setReviewed(false); }, [sourceSignature]);
  useEffect(() => {
    if (ready && drafts && !edited) setMessages([drafts.personA.message, drafts.personB.message]);
  }, [ready, drafts, edited]);
  const regenerate = () => {
    if (!ready || !drafts || (edited && !window.confirm("להחליף את שתי ההודעות בנוסח המוכן? השינויים שלך בטיוטות יוחלפו."))) return;
    setEdited(false); setReviewed(false); setMessages([drafts.personA.message, drafts.personB.message]);
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.success("ההודעה הועתקה. לא נשלחה הודעה."); }
    catch { toast.error("ההעתקה לא הצליחה. אפשר לבחור את הטקסט ולהעתיק ידנית."); }
  };
  const allWarnings = [...warnings, ...(drafts?.warnings ?? [])];
  const sourceFailed = (personA.isPersonalMatchmaking && mapA.isError) || (personB.isPersonalMatchmaking && mapB.isError);
  const correction = [mapA.data, mapB.data].some(data => data?.response?.revision === data?.publishedRevision && data?.response?.status !== undefined && data.response.status !== "approved");
  return <div data-gold-match-pair={`${personA.id}:${personB.id}`} className="min-w-0 max-w-full" onClick={event => event.stopPropagation()}>
    <button type="button" onClick={() => setOpen(true)} title={`הודעות זהב עבור ${personA.firstName || personA.name || "אדם א"} ו${personB.firstName || personB.name || "אדם ב"}`} className={`inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-full border border-[#b78c37] bg-[#ffe27c] py-2.5 font-bold leading-5 text-[#191265] shadow-sm transition-colors hover:bg-[#ffd84a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#191265] focus-visible:ring-offset-2 ${compact ? "px-3 text-xs" : "px-4 text-sm"}`}>
      <Sparkles size={16} aria-hidden="true" className="shrink-0" /><span>הודעות התאמת זהב</span>
    </button>
    <Dialog open={open} onOpenChange={value => { setOpen(value); setReviewed(false); }}>
      <DialogContent dir="rtl" className="z-[90] max-h-[90dvh] w-[calc(100vw-2rem)] max-w-4xl overflow-y-auto rounded-2xl bg-[#faf8f2] p-4 font-rubik sm:max-w-4xl sm:p-6">
        <DialogTitle className="pr-8 text-xl font-bold text-[#191265]">הודעות התאמת זהב</DialogTitle>
        <DialogDescription className="text-sm leading-6 text-[#60566d]">{personA.firstName} ו{personB.firstName}. שתי הודעות אישיות מהילית, להכנה ולבדיקה. אין שליחה אוטומטית, יצירת התאמה או שינוי במניין הקליק.</DialogDescription>
        {communicationBlocked && onVerifyPair && <button type="button" onClick={() => { setOpen(false); setReviewed(false); onVerifyPair(); }} className="rounded-xl border border-[#191265]/20 px-4 py-3 text-sm font-bold text-[#191265]">פתיחת בדיקת הזוג במערכת</button>}
        {!ready && !identityError && <p role="status" className="flex items-center gap-2 text-sm text-[#191265]"><RefreshCw size={16} className="animate-spin" />טוענת את מפת הקליק הפרטית כדי להכין את הנוסחים...</p>}
        {identityError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">המפה שהתקבלה אינה שייכת לזוג הזה. ההודעות חסומות. סגרי את החלון ובדקי את הזוג מחדש.</p>}
        {ready && sourceFailed && <p className="rounded-xl bg-amber-50 p-3 text-xs leading-6 text-amber-900">המפה לא נטענה. הנוסח מבוסס על הפרופילים בלבד ואינו טוען שהתקיימה פגישה אישית. לפני השיתוף כדאי לנסות שוב.</p>}
        {ready && correction && <p className="rounded-xl bg-amber-50 p-3 text-xs leading-6 text-amber-900">במפה יש תגובה שמבקשת דיוק. פרטי הסיכום לא הוכנסו אוטומטית להודעה. בדקי את העדכון בעורך המפה לפני שיתוף.</p>}
        {allWarnings.length > 0 && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900"><b>לבדיקה שלך בלבד</b>{Array.from(new Set(allWarnings)).map((warning, index) => <p key={index}>{warning}</p>)}</div>}
        {ready && drafts && messages && <>
          <label className="flex items-start gap-2 rounded-xl bg-[#f0eadc] p-3 text-sm leading-6 text-[#191265]"><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} className="mt-1 shrink-0" />בדקתי את ההודעות והנמענים. אפשר גם לפתוח ישירות ולאשר את הבדיקה בלחיצה.</label>
          <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
            {[personA, personB].map((person, index) => {
              const data = index === 0 ? mapA.data : mapB.data;
              const phone = person.phone || (person.isPersonalMatchmaking && data?.profile.id === person.id ? data.profile.phone : null);
              const message = messages[index];
              const url = goldMatchWhatsAppUrl(phone, message);
              const disabled = !message.trim() || !url;
              return <section key={person.id} className="min-w-0 rounded-xl border border-[#d9d2e2] bg-white p-3">
                <h3 className="mb-2 font-bold text-[#191265]">הודעה ל{person.firstName} {person.lastName}</h3>
                <p className="mb-2 text-xs text-[#766a82]">{person.isPersonalMatchmaking ? "צד הקליק: התייחסות למפה האישית שלו בלבד." : "הצד השני: פרופילים ועצם ההיכרות האישית בלבד, בלי תוכן המפה."}</p>
                <label className="sr-only" htmlFor={`gold-message-${person.id}`}>עריכת הודעה ל{person.firstName}</label>
                <textarea id={`gold-message-${person.id}`} value={message} maxLength={6000} onChange={event => {
                  const text = event.target.value; setMessages(previous => previous ? index === 0 ? [text, previous[1]] : [previous[0], text] : previous); setEdited(true); setReviewed(false);
                }} className="min-h-[330px] w-full resize-y rounded-lg border border-[#e7e2eb] bg-[#fcfbf8] p-3 text-sm leading-7 text-[#191265] focus:outline-[#bc9854]" />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={() => void copy(message)} className="inline-flex items-center gap-1 rounded-full border border-[#191265]/20 px-3 py-2 text-xs font-bold text-[#191265]"><Copy size={13} />העתקת הודעה</button>
                  {disabled ? <button type="button" disabled className="inline-flex items-center gap-1 rounded-full bg-[#e6e9e4] px-3 py-2 text-xs font-bold text-[#71796c]"><MessageSquareText size={13} />פתיחה ב־WhatsApp</button>
                    : <a href={url!} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={event => {
                      if (!reviewed && !window.confirm(`בדקת את ההודעה ואת הנמען ${person.firstName} ${person.lastName || ""}? פתיחת WhatsApp מכינה הודעה בלבד ואינה שולחת התאמה במערכת.`)) event.preventDefault();
                    }} className="inline-flex items-center gap-1 rounded-full bg-[#267b4b] px-3 py-2 text-xs font-bold text-white"><MessageSquareText size={13} />פתיחה ב־WhatsApp</a>}
                </div>
                {!url && <p className="mt-2 text-xs text-[#766a82]">אין מספר טלפון תקין לנמען הזה. אפשר להעתיק ולבחור את הנמען ידנית ב־WhatsApp.</p>}
              </section>;
            })}
          </div>
          {communicationBlocked && <p className="text-xs leading-6 text-amber-800">מצב הזוג עדיין דורש בדיקה לפני שליחת התאמה במערכת. אפשר להכין ולפתוח הודעת WhatsApp ידנית בנפרד.</p>}
          <p className="text-xs leading-6 text-[#766a82]">פתיחת WhatsApp מכינה הודעה בלבד. השיתוף מתבצע על ידך שם. את ההתאמה עצמה יש לשלוח בפעולת אישור ההתאמה הקיימת; רק מסירה מאומתת במסלול קליק נספרת. העריכות נשמרות בחלון הזה בלבד, לא לאחר רענון או החלפת זוג.</p>
          <button type="button" onClick={regenerate} className="justify-self-start text-xs font-bold text-[#191265] underline">הכנה מחדש של שתי הטיוטות</button>
        </>}
      </DialogContent>
    </Dialog>
  </div>;
}

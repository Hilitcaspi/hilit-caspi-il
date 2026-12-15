import { useId, useRef, useState } from "react";
import { Plus, Pencil, UserRound, CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import {
  externalProposalOutcomeLabels,
  externalProposalStatusLabels,
  type ExternalPersonalProposalInput,
  type ExternalPersonalProposalView,
} from "@shared/personalMatchmakingExternal";

const todayInIsrael = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const displayDate = (value: string) => value ? value.split("-").reverse().join(".") : "לא נקבע";
const fieldClass = "mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-violet-200 bg-white px-3 py-2 text-sm font-normal text-[#191265] focus:outline-none focus:ring-2 focus:ring-violet-300 disabled:opacity-60";
const labelClass = "block min-w-0 text-xs font-bold text-[#191265]";

export default function PersonalMatchmakingExternalProposals({ purchaseId, proposals, meetingAt, requiresReview, onSaved }: {
  purchaseId: number;
  proposals: ExternalPersonalProposalView[];
  meetingAt: number | null;
  requiresReview: boolean;
  onSaved: () => void;
}) {
  const instanceId = useId();
  const [draft, setDraft] = useState<ExternalPersonalProposalInput | null>(null);
  const [saveError, setSaveError] = useState("");
  const saving = useRef(false);
  const save = trpc.personalMatchmaking.saveExternalProposal.useMutation({
    onSuccess: () => {
      saving.current = false;
      setDraft(null); setSaveError(""); onSaved();
      toast.success("תיעוד ההתאמה נשמר והמעקב עודכן. לא נשלחה הודעה.");
    },
    onError: error => {
      saving.current = false;
      const message = error.message || "התיעוד לא נשמר. אפשר לנסות שוב.";
      setSaveError(`${message} הטיוטה נשארת כאן ללא שינוי.`); toast.error(message);
    },
  });
  const startNew = () => {
    setSaveError("");
    setDraft({ purchaseId, id: crypto.randomUUID(), candidateName: "", phone: "", matchDate: todayInIsrael(),
      compatibilityNotes: "", outcome: "unknown", notes: "", status: "draft", followUpDate: null });
  };
  const edit = (row: ExternalPersonalProposalView) => {
    setSaveError("");
    setDraft({ purchaseId: row.purchaseId, id: row.id, expectedRevision: row.revision, candidateName: row.candidateName,
      phone: row.phone, matchDate: row.matchDate, compatibilityNotes: row.compatibilityNotes,
      outcome: row.outcome, notes: row.notes, status: row.status, followUpDate: row.followUpDate });
  };
  const change = <K extends keyof ExternalPersonalProposalInput>(key: K, value: ExternalPersonalProposalInput[K]) => {
    setDraft(current => current ? { ...current, [key]: value } : null);
  };
  const prefix = `external-${purchaseId}`;
  const counted = draft && draft.status !== "draft" && draft.status !== "void";
  const meetingHasOccurred = meetingAt !== null && Number.isFinite(meetingAt) && meetingAt <= Date.now();
  const minimumDate = meetingAt !== null && Number.isFinite(meetingAt) ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(meetingAt)) : undefined;
  const validCount = !counted || Boolean(meetingHasOccurred && draft?.matchDate && draft.matchDate >= (minimumDate ?? "") && draft.matchDate <= todayInIsrael());
  const sorted = proposals.filter(row => row.purchaseId === purchaseId).sort((a, b) => b.matchDate.localeCompare(a.matchDate) || b.createdAt - a.createdAt);
  const counts = { draft: sorted.filter(row => row.status === "draft").length,
    offered: sorted.filter(row => row.status !== "draft" && row.status !== "void").length,
    void: sorted.filter(row => row.status === "void").length };

  return <div dir="rtl" className="mt-3 min-w-0 border-t border-violet-100 pt-3" aria-label="התאמות מחוץ למאגר">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="flex items-center gap-1.5 text-sm font-bold text-[#191265]"><UserRound size={16} aria-hidden="true" /> התאמות מחוץ למאגר</h4>
      <button type="button" onClick={startNew} disabled={Boolean(draft) || save.isPending || requiresReview}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-violet-100 px-3 py-2 text-xs font-bold text-violet-900 disabled:opacity-40">
        <Plus size={15} aria-hidden="true" /> תיעוד התאמת קליק מחוץ למאגר
      </button>
    </div>
    <p className="mt-1 text-xs leading-5 text-[#766a82]">תיעוד בלבד, ללא שליחה. טיוטה אינה נספרת בקליק.</p>
    <div aria-label="סיכום תיעוד מחוץ למאגר" className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold"><span className="rounded-full bg-violet-100 px-2 py-1 text-violet-900">פוטנציאל / טיוטה {counts.draft}</span><span className="rounded-full bg-emerald-50 px-2 py-1 text-emerald-900">הוצעו {counts.offered}</span><span className="rounded-full bg-gray-100 px-2 py-1 text-gray-600">ארכיון / בוטלו {counts.void}</span></div>
    {requiresReview && <p className="mt-2 text-xs text-amber-800">אפשר לתעד לאחר השלמת בדיקת הרכישה.</p>}
    {draft && <form aria-label={draft.expectedRevision ? "עריכת התאמה חיצונית" : "תיעוד התאמה חיצונית"}
      className="mt-3 min-w-0 rounded-xl border border-violet-200 bg-[#fbf8ff] p-3"
      onSubmit={event => { event.preventDefault(); if (!save.isPending && !saving.current && !requiresReview && draft.purchaseId === purchaseId && validCount) { saving.current = true; setSaveError(""); save.mutate(draft); } }}>
      <h5 className="mb-3 text-sm font-bold text-[#191265]">{draft.expectedRevision ? "עדכון התיעוד" : "תיעוד התאמה חדשה"}</h5>
      <fieldset disabled={save.isPending} className="min-w-0 space-y-3">
        <label className="flex min-h-11 items-center gap-2 text-xs font-bold leading-6 text-[#191265]">
          <input type="checkbox" checked={Boolean(counted)} onChange={event => change("status", event.target.checked ? "proposed" : "draft")} className="h-4 w-4 accent-[#191265]" />
          ההתאמה כבר הוצעה בפועל — לספור בקליק
        </label>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={labelClass} htmlFor={`${prefix}-name`}>שם האדם מחוץ למאגר · חובה
            <input id={`${prefix}-name`} required maxLength={200} autoComplete="off" value={draft.candidateName} onChange={e => change("candidateName", e.target.value)} className={fieldClass} />
          </label>
          <label className={labelClass} htmlFor={`${prefix}-phone`}>טלפון · לא חובה
            <input id={`${prefix}-phone`} type="tel" dir="ltr" maxLength={30} autoComplete="off" value={draft.phone} onChange={e => change("phone", e.target.value)} className={`${fieldClass} text-right`} />
          </label>
          <label className={labelClass} htmlFor={`${prefix}-date`}>תאריך ההתאמה · חובה
            <input id={`${prefix}-date`} required type="date" value={draft.matchDate} min={counted ? minimumDate : undefined} max={counted ? todayInIsrael() : undefined} onChange={e => change("matchDate", e.target.value)} className={fieldClass} />
          </label>
        </div>
        <details className="rounded-lg border border-violet-100 p-3 text-xs text-[#655774]">
          <summary className="flex min-h-11 cursor-pointer items-center font-bold">אפשרויות מעקב מתקדמות</summary>
          <label className={labelClass} htmlFor={`${prefix}-status`}>סטטוס ההתאמה
            <select id={`${prefix}-status`} value={draft.status} onChange={e => change("status", e.target.value as ExternalPersonalProposalInput["status"])} className={fieldClass}>
              {Object.entries(externalProposalStatusLabels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </label>
          <p className="mt-2 leading-6">הוצעה בפועל, נוצר קשר וסיום מעקב נספרים בקליק. טיוטה ותיעוד מבוטל אינם נספרים. שינוי הסטטוס מעדכן גם את סימון הספירה.</p>
        </details>
        {counted && !meetingHasOccurred && <p className="rounded-lg bg-amber-50 p-2 text-xs leading-6 text-amber-900">כדי לספור התאמה יש לתעד קודם את הפגישה שהתקיימה. אפשר לשמור בינתיים כטיוטה.</p>}
        {draft.status === "void" && <p className="rounded-lg bg-amber-50 p-2 text-xs leading-6 text-amber-900">ביטול מיועד לתיעוד שנרשם בטעות ומוציא אותו מהמונה. אם ההתאמה הוצעה אך לא הצליחה, בוחרים סיום מעקב ותוצאה: לא הצליחה.</p>}
        <label className={labelClass} htmlFor={`${prefix}-compatibility`}>טיב ההתאמה · הסיבה לבחירה
          <textarea id={`${prefix}-compatibility`} rows={3} maxLength={2000} value={draft.compatibilityNotes} onChange={e => change("compatibilityNotes", e.target.value)} className={`${fieldClass} resize-y`} />
        </label>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={labelClass} htmlFor={`${prefix}-outcome`}>האם ההתאמה הצליחה?
            <select id={`${prefix}-outcome`} value={draft.outcome} onChange={e => change("outcome", e.target.value as ExternalPersonalProposalInput["outcome"])} className={fieldClass}>
              {Object.entries(externalProposalOutcomeLabels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </label>
          <label className={labelClass} htmlFor={`${prefix}-follow-up`}>תאריך המעקב הבא · לא חובה
            <input id={`${prefix}-follow-up`} type="date" min={draft.matchDate || undefined} value={draft.followUpDate || ""} onChange={e => change("followUpDate", e.target.value || null)} className={fieldClass} />
          </label>
        </div>
        <label className={labelClass} htmlFor={`${prefix}-notes`}>הערות לצוות
          <textarea id={`${prefix}-notes`} rows={3} maxLength={4000} value={draft.notes} onChange={e => change("notes", e.target.value)} className={`${fieldClass} resize-y`} />
        </label>
        <p className="text-xs leading-6 text-[#766a82]">{draft.status === "draft" ? "נשמרת טיוטה בלבד, ללא שינוי במונה." : draft.status === "void" ? "התיעוד נשמר בהיסטוריה אך לא ייספר במסלול." : "השמירה מאשרת לצורכי המעקב שההתאמה כבר הוצעה בתאריך שנבחר. אין צורך בהצלחת הקשר כדי שתיספר."}</p>
        {saveError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs leading-6 text-rose-800">{saveError}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={!validCount || requiresReview || draft.purchaseId !== purchaseId} className="min-h-11 rounded-lg bg-[#191265] px-4 py-2 text-xs font-bold text-white disabled:opacity-40">{save.isPending ? "השמירה מתבצעת..." : counted ? "סימון כהתאמת קליק" : "שמירת תיעוד ההתאמה"}</button>
          <button type="button" onClick={() => { setDraft(null); setSaveError(""); }} className="min-h-11 rounded-lg border border-violet-200 bg-white px-4 py-2 text-xs font-bold text-[#191265]">סגירה ללא שמירה</button>
        </div>
      </fieldset>
    </form>}
    {sorted.length > 0 && <details className="group mt-1"><summary aria-controls={`${instanceId}-history`} className="flex min-h-11 cursor-pointer items-center text-xs font-bold text-[#191265]">היסטוריית התאמות מחוץ למאגר ({sorted.length})</summary><ul id={`${instanceId}-history`} className="mt-1 space-y-2" aria-label="היסטוריית התאמות מחוץ למאגר">
      {sorted.map(row => <li key={row.id} className={`min-w-0 rounded-xl border p-2.5 ${row.status === "void" ? "border-gray-200 bg-gray-50" : "border-violet-100 bg-violet-50/50"}`}>
        <div className="flex items-center gap-2.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white"><UserRound size={22} aria-hidden="true" className="text-violet-400" /></span>
          <div className="min-w-0 flex-1"><p className="break-words text-sm font-bold text-[#191265]">{row.candidateName}</p><p className="mt-0.5 text-[11px] leading-5 text-[#766a82]">מחוץ למאגר · {displayDate(row.matchDate)}</p></div>
        </div>
        <p className={`mt-1 text-[11px] font-bold leading-5 ${row.countsTowardTarget ? "text-emerald-800" : "text-[#655774]"}`}>{externalProposalStatusLabels[row.status]} · {row.countsTowardTarget ? "נספרת בקליק" : "לא נספרת בקליק"}</p>
        {row.followUpDate && <p className={`mt-1 flex items-center gap-1 text-[11px] ${row.followUpDate <= todayInIsrael() && row.status !== "closed" && row.status !== "void" ? "font-bold text-amber-900" : "text-[#766a82]"}`}><CalendarClock size={13} aria-hidden="true" /> מעקב: {displayDate(row.followUpDate)}</p>}
        <details className="mt-1 text-xs text-[#655774]"><summary className="flex min-h-11 cursor-pointer items-center font-bold">פרטי התיעוד ועריכה</summary>
          <p className="mt-1">תוצאה: {externalProposalOutcomeLabels[row.outcome]}</p>
          {row.phone && <p dir="ltr" className="mt-2 break-all text-right">{row.phone}</p>}
          {row.compatibilityNotes && <p className="mt-2 whitespace-pre-wrap break-words leading-6"><strong>טיב ההתאמה: </strong>{row.compatibilityNotes}</p>}
          {row.notes && <p className="mt-2 whitespace-pre-wrap break-words leading-6"><strong>הערות: </strong>{row.notes}</p>}
          <button type="button" aria-label={`עריכת התאמה עם ${row.candidateName}`} onClick={() => edit(row)} disabled={Boolean(draft) || save.isPending || requiresReview} className="mt-2 inline-flex min-h-11 items-center gap-1 rounded-lg border border-violet-200 bg-white px-3 py-2 text-xs font-bold text-[#191265] disabled:opacity-40"><Pencil size={13} aria-hidden="true" /> {row.status === "void" ? "עריכה ושחזור" : "עריכה"}</button>
        </details>
      </li>)}
    </ul></details>}
  </div>;
}

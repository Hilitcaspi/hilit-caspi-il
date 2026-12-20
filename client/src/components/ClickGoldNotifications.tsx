import { useEffect, useRef, useState } from "react";
import { Bell, Check } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import type { ClickGoldResponseNotification } from "@shared/clickGoldTracking";

type MatchHeader = { id: number; singleAId: number; singleBId: number; singleAName?: string | null; singleBName?: string | null };
export default function ClickGoldNotifications({ matches = [], onViewMatch }: { matches?: MatchHeader[]; onViewMatch?: (matchId: number) => void }) {
  const [open, setOpen] = useState(false);
  const seen = useRef<Set<string> | null>(null);
  const query = trpc.personalMatchmaking.goldResponses.useQuery(undefined, { staleTime: 0, refetchInterval: 30_000, refetchOnWindowFocus: true, retry: false });
  const utils = trpc.useUtils();
  const mark = trpc.personalMatchmaking.markGoldResponsesRead.useMutation({ onSuccess: () => { void utils.personalMatchmaking.goldResponses.invalidate(); void utils.matchmaking.getCrmMatchIndex.invalidate(); }, onError: error => toast.error(error.message || "לא הצלחנו לשמור את סימון הקריאה.") });
  const unread = (query.data ?? []).filter(response => response.readAt === null);
  useEffect(() => {
    if (!query.data) return;
    const current = new Set(query.data.map(response => response.id));
    if (seen.current) for (const response of query.data) if (response.readAt === null && !seen.current.has(response.id)) toast.info(`התקבלה ${response.response === "yes" ? "תשובת אישור" : "תשובת סירוב"} להתאמת קליק זהב. ההתראה נשמרה בדאשבורד.`);
    seen.current = current;
  }, [query.data]);
  const participantName = (response: ClickGoldResponseNotification) => {
    const match = matches.find(item => item.id === response.matchId);
    return match ? (match.singleAId === response.singleId ? match.singleAName : match.singleBName) || "אחד הצדדים" : "אחד הצדדים";
  };
  return <section className="rounded-xl border border-[#d7b86a] bg-[#fff9e6] p-3" data-click-gold-notifications>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="flex min-h-10 items-center gap-2 text-sm font-bold text-[#191265]"><Bell size={16} aria-hidden="true" />תשובות להתאמות קליק זהב{query.data ? ` · ${unread.length} חדשות` : ""}</button>
      {unread.length > 0 && <button type="button" disabled={mark.isPending} onClick={() => mark.mutate({ responses: unread.slice(0, 100).map(({ matchId, singleId, respondedAt, response }) => ({ matchId, singleId, respondedAt, response })) })} className="min-h-10 rounded-lg border border-[#d7b86a] bg-white px-3 py-2 text-xs font-bold text-[#73551b] disabled:opacity-40"><Check size={12} className="ml-1 inline" />סימון החדשות כנקראו</button>}
    </div>
    {query.isPending && <p className="text-xs text-[#766a82]" role="status">טוענת תשובות...</p>}
    {query.isError && <p className="text-xs text-rose-800" role="alert">התשובות לא נטענו. <button type="button" onClick={() => void query.refetch()} className="underline">ניסיון נוסף</button></p>}
    {open && <div className="mt-2 space-y-2">
      {!unread.length && !query.isPending && !query.isError && <p className="text-xs text-[#766a82]">אין תשובות חדשות. אישורים וסירובים נשמרים לצד ההתאמה גם אחרי סימון כנקראו.</p>}
      {unread.slice(0, 50).map(response => <div key={response.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-3 text-xs">
        <div><b className="text-[#191265]">{participantName(response)}: {response.response === "yes" ? "אישור ההתאמה" : "סירוב להתאמה"}</b><p className="mt-1 text-[#766a82]">{new Date(response.respondedAt).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })}</p></div>
        <div className="flex flex-wrap gap-2">{onViewMatch && <button type="button" onClick={() => onViewMatch(response.matchId)} className="min-h-10 rounded-lg bg-[#191265] px-3 text-xs font-bold text-white">פתיחת ההתאמה</button>}<button type="button" disabled={mark.isPending} onClick={() => mark.mutate({ responses: [{ matchId: response.matchId, singleId: response.singleId, respondedAt: response.respondedAt, response: response.response }] })} className="min-h-10 rounded-lg border border-[#d7b86a] px-3 text-xs font-bold text-[#73551b]">נקראה</button></div>
      </div>)}
      {unread.length > 50 && <p className="text-xs text-[#766a82]">מוצגות 50 התראות. לאחר סימון כנקראו יופיעו הבאות.</p>}
    </div>}
  </section>;
}

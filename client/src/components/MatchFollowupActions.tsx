import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { followupWhatsAppHref, isActiveFollowupMatch, isCurrentFollowupDetails, type MatchFollowupDetails } from "@shared/matchFollowup";

type Props = {
  match: MatchFollowupDetails;
  indexUpdatedAt: number;
  loadedDetails?: MatchFollowupDetails | null;
  releasePending: boolean;
  onRelease: (matchId: number) => void;
  onOpenDetails: () => void;
};

export default function MatchFollowupActions({ match, indexUpdatedAt, loadedDetails, releasePending, onRelease, onOpenDetails }: Props) {
  const [open, setOpen] = useState(false);
  const supplied = isCurrentFollowupDetails(match, loadedDetails) ? loadedDetails : null;
  const query = trpc.matchmaking.getCrmMatchDetails.useQuery({ matchId: match.id }, {
    enabled: open && isActiveFollowupMatch(match) && !supplied,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    trpc: { context: { skipBatch: true } },
  });
  if (!isActiveFollowupMatch(match)) return null;
  const details = supplied || query.data as MatchFollowupDetails | null | undefined;
  const loading = !supplied && !query.isError && (query.isPending || query.isFetching);
  const ready = !loading && (supplied || (!query.isError && query.dataUpdatedAt >= indexUpdatedAt))
    && isCurrentFollowupDetails(match, details);
  const namesKnown = ready && !!details?.singleAName?.trim() && !!details?.singleBName?.trim();
  const active = ready && isActiveFollowupMatch(details!);
  const panelId = `match-followup-actions-${match.id}`;
  const buttonClass = "rounded-lg border bg-white px-3 py-2 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#191265] disabled:opacity-50";
  return <div className="px-4 pb-3" data-match-followup-actions={match.id}>
    <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}
      className={`${buttonClass} border-purple-200 text-[#191265]`}>מעקב ושחרור למאגר</button>
    {open && <div id={panelId} className="mt-2 space-y-2 rounded-xl border border-purple-100 bg-purple-50 p-3">
      <p className="text-xs text-[#191265]">טיוטת WhatsApp אישית לכל צד. פתיחת השיחה אינה שולחת הודעה.</p>
      {loading ? <p role="status" className="text-xs">טוענת פרטי התאמה למעקב...</p>
        : !ready ? <div role="alert" className="space-y-2 text-xs text-red-800">
          <p>לא ניתן לטעון פרטי נמען עדכניים של ההתאמה. הפעולות חסומות.</p>
          <button type="button" onClick={() => void query.refetch()} className={buttonClass}>נסי שוב</button>
        </div> : !active ? <p role="status" className="text-xs">ההתאמה אינה פעילה לפי הפרטים העדכניים. אין פעולות מעקב או שחרור.</p>
        : <>
          <div className="flex flex-wrap gap-2">
            {(["A", "B"] as const).map(side => {
              const name = (side === "A" ? details!.singleAName : details!.singleBName)?.trim();
              const href = followupWhatsAppHref(details!, side);
              return <div key={side} className="min-w-0 max-w-full">
                {href ? <a href={href} target="_blank" rel="noopener noreferrer"
                  className={`${buttonClass} inline-block border-green-200 text-green-800 break-words`}>טיוטה ל־{name}</a>
                  : <p className="text-xs text-amber-900">{name || `צד ${side}`} נוסח המעקב חסום כי חסרים שם או מספר ישראלי תקין.</p>}
              </div>;
            })}
          </div>
          <button type="button" disabled={releasePending || !namesKnown} className={`${buttonClass} border-red-200 text-red-800`}
            onClick={() => {
              if (!active || !namesKnown || releasePending) return;
              if (window.confirm(`לסיים את ההתאמה בין ${details!.singleAName} לבין ${details!.singleBName} ולהחזיר את שניהם למאגר? לא יישלחו הודעות.`)) onRelease(match.id);
            }}>שחרור למאגר</button>
        </>}
      <button type="button" onClick={onOpenDetails} className={`${buttonClass} border-purple-200 text-[#191265]`}>פתיחת פרטי ההתאמה</button>
    </div>}
  </div>;
}

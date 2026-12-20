import { useState } from "react";
import { BookmarkPlus } from "lucide-react";
import ClickPotentialQuickSave from "./ClickPotentialQuickSave";

type Member = { id: number; firstName: string; lastName?: string | null; isPersonalMatchmaking?: boolean | null };

/** Only a potential reminder is saved here. The member's notebook lives in the Click tab. */
export default function ClickPotentialToMember({ candidateSingleId, candidateName, members }: {
  candidateSingleId: number;
  candidateName: string;
  members: Member[];
}) {
  const [open, setOpen] = useState(false);
  const [ownerId, setOwnerId] = useState<number | null>(null);
  const eligible = members.filter(member => member.isPersonalMatchmaking === true && member.id !== candidateSingleId);
  const owner = eligible.find(member => member.id === ownerId);
  return <div className="min-w-0 max-w-full" dir="rtl" onClick={event => event.stopPropagation()}>
    <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-bold text-[#191265]">
      <BookmarkPlus size={14} aria-hidden="true" />הצע התאמה פוטנציאלית למנוי קליק
    </button>
    {open && <div className="mt-2 max-w-sm space-y-2 rounded-xl border border-violet-200 bg-white p-3">
      <label className="block text-xs font-bold text-[#191265]" htmlFor={`potential-click-owner-${candidateSingleId}`}>למי לשמור את המועמדות?</label>
      <select id={`potential-click-owner-${candidateSingleId}`} value={owner?.id ?? ""} onChange={event => setOwnerId(event.target.value ? Number(event.target.value) : null)} className="min-h-11 w-full max-w-full rounded-lg border border-violet-200 p-2 text-sm text-[#191265]">
        <option value="">בחירת מנוי קליק</option>
        {eligible.map(member => <option key={member.id} value={member.id}>{member.firstName} {member.lastName || ""}</option>)}
      </select>
      {!eligible.length && <p className="text-xs text-[#766a82]">אין כרגע מנוי קליק אחר ברשימת הפרופילים שנטענה.</p>}
      {owner && <ClickPotentialQuickSave key={`${owner.id}:${candidateSingleId}`} singleId={owner.id} firstName={owner.firstName} candidateSingleId={candidateSingleId} candidateName={candidateName} />}
      <p className="text-xs leading-5 text-[#766a82]">המועמדות תופיע אצל המנוי שבחרת בלבד, בהתאמות לטיפול &gt; קליק. היא אינה נשלחת ואינה נספרת במניין ההתאמות.</p>
    </div>}
  </div>;
}

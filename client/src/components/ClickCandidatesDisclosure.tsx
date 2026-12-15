import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import PersonalMatchmakingCandidates from "./PersonalMatchmakingCandidates";

/** Lazy notebook access without opening the entire customer profile. */
export default function ClickCandidatesDisclosure({ singleId, firstName, onViewProfile }: {
  singleId: number;
  firstName?: string;
  onViewProfile?: (singleId: number) => void;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  return <div className="mt-3 min-w-0 border-t border-violet-100 pt-2">
    <button type="button" aria-expanded={open} aria-controls={panelId} data-testid={`click-candidates-disclosure-${singleId}`} onClick={() => { setHasOpened(true); setOpen(value => !value); }} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 text-right text-xs font-semibold text-[#191265] hover:bg-violet-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
      <span>פוטנציאל והתאמות קליק</span><ChevronDown size={14} aria-hidden="true" className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
    </button>
    <div id={panelId} hidden={!open}>{hasOpened && <PersonalMatchmakingCandidates singleId={singleId} firstName={firstName} onViewProfile={onViewProfile} />}</div>
  </div>;
}

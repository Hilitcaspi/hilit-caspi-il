import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { ClickWorkspaceState } from "@/lib/clickNavigation";

export default function ClickProfileWorkspace({ singleId, firstName, candidates, sent, service, pair, navigationState, onNavigationChange }: {
  singleId: number;
  firstName: string;
  candidates: ReactNode;
  sent: ReactNode;
  service: ReactNode;
  pair?: ReactNode;
  navigationState?: ClickWorkspaceState;
  onNavigationChange?: (state: ClickWorkspaceState) => void;
}) {
  const [opened, setOpened] = useState(navigationState?.open ?? false);
  const [localState, setLocalState] = useState<ClickWorkspaceState>({ open: false, section: "candidates" });
  const state = navigationState ?? localState;
  const active = state.section;
  const update = (next: ClickWorkspaceState) => { setLocalState(next); onNavigationChange?.(next); };
  return <div className="mt-3 min-w-0 space-y-3" data-click-workspace={singleId}>
    <details open={state.open} className="group rounded-xl border border-violet-200 bg-white" onToggle={event => { const open = event.currentTarget.open; if (open) setOpened(true); if (open !== state.open) update({ ...state, open }); }}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-3 text-sm font-bold text-[#191265] [&::-webkit-details-marker]:hidden">
        <span>סביבת הקליק של {firstName}</span><ChevronDown size={15} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      {(opened || state.open) && <div className="min-w-0 border-t border-violet-100 p-3">
        <div className="mb-3 flex flex-wrap gap-1 rounded-xl bg-[#f6f2fa] p-1" role="tablist" aria-label={`ניהול הקליק של ${firstName}`}>
          {([{ id: "candidates", label: "מועמדויות והמלצות" }, { id: "sent", label: "התאמות שנשלחו" }, { id: "service", label: "מסגרת ומפה" }] as const).map(section => <button key={section.id} type="button" role="tab" id={`click-tab-${singleId}-${section.id}`} aria-selected={active === section.id} aria-controls={`click-panel-${singleId}-${section.id}`} onClick={() => update({ ...state, section: section.id })} className={`min-h-10 flex-1 rounded-lg px-3 py-2 text-xs font-bold ${active === section.id ? "bg-[#191265] text-white shadow-sm" : "text-[#766a82] hover:bg-white"}`}>{section.label}</button>)}
        </div>
        <div role="tabpanel" id={`click-panel-${singleId}-candidates`} aria-labelledby={`click-tab-${singleId}-candidates`} hidden={active !== "candidates"} className="space-y-4">{candidates}</div>
        <div role="tabpanel" id={`click-panel-${singleId}-sent`} aria-labelledby={`click-tab-${singleId}-sent`} hidden={active !== "sent"}>{sent}</div>
        <div role="tabpanel" id={`click-panel-${singleId}-service`} aria-labelledby={`click-tab-${singleId}-service`} hidden={active !== "service"}>{service}</div>
      </div>}
    </details>
    {pair}
  </div>;
}

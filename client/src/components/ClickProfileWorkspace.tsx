import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

type Section = "candidates" | "sent" | "service";
export default function ClickProfileWorkspace({ singleId, firstName, candidates, sent, service, pair }: {
  singleId: number;
  firstName: string;
  candidates: ReactNode;
  sent: ReactNode;
  service: ReactNode;
  pair?: ReactNode;
}) {
  const [opened, setOpened] = useState(false);
  const [active, setActive] = useState<Section>("candidates");
  return <div className="mt-3 min-w-0 space-y-3" data-click-workspace={singleId}>
    <details className="group rounded-xl border border-violet-200 bg-white" onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-3 text-sm font-bold text-[#191265] [&::-webkit-details-marker]:hidden">
        <span>סביבת הקליק של {firstName}</span><ChevronDown size={15} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      {opened && <div className="min-w-0 border-t border-violet-100 p-3">
        <div className="mb-3 flex flex-wrap gap-1 rounded-xl bg-[#f6f2fa] p-1" role="tablist" aria-label={`ניהול הקליק של ${firstName}`}>
          {([{ id: "candidates", label: "מועמדויות והמלצות" }, { id: "sent", label: "התאמות שנשלחו" }, { id: "service", label: "מסגרת ומפה" }] as const).map(section => <button key={section.id} type="button" role="tab" id={`click-tab-${singleId}-${section.id}`} aria-selected={active === section.id} aria-controls={`click-panel-${singleId}-${section.id}`} onClick={() => setActive(section.id)} className={`min-h-10 flex-1 rounded-lg px-3 py-2 text-xs font-bold ${active === section.id ? "bg-[#191265] text-white shadow-sm" : "text-[#766a82] hover:bg-white"}`}>{section.label}</button>)}
        </div>
        <div role="tabpanel" id={`click-panel-${singleId}-candidates`} aria-labelledby={`click-tab-${singleId}-candidates`} hidden={active !== "candidates"} className="space-y-4">{candidates}</div>
        <div role="tabpanel" id={`click-panel-${singleId}-sent`} aria-labelledby={`click-tab-${singleId}-sent`} hidden={active !== "sent"}>{sent}</div>
        <div role="tabpanel" id={`click-panel-${singleId}-service`} aria-labelledby={`click-tab-${singleId}-service`} hidden={active !== "service"}>{service}</div>
      </div>}
    </details>
    {pair}
  </div>;
}

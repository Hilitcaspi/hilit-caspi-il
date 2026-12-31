import type { MatchFollowupFilter } from "@shared/matchFollowup";

type Props = {
  value: MatchFollowupFilter;
  onChange: (value: MatchFollowupFilter) => void;
  counts: Record<MatchFollowupFilter, number>;
};
export default function MatchFollowupFilters({ value, onChange, counts }: Props) {
  return <div className="space-y-2">
    <div role="group" aria-label="סינון מעקב התאמות" className="grid gap-2 sm:grid-cols-3">
      {([
        { id: "all", label: "כל הזוגות שאמרו כן", color: "border-purple-200 bg-purple-50 text-purple-800" },
        { id: "active", label: "עדיין בהתאמה", color: "border-green-200 bg-green-50 text-green-800" },
        { id: "released", label: "חזרו למאגר", color: "border-slate-200 bg-slate-50 text-slate-700" },
      ] as const).map(item => <button key={item.id} type="button" aria-pressed={value === item.id}
        onClick={() => onChange(item.id)}
        className={`rounded-xl border p-3 text-right text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#191265] ${item.color} ${value === item.id ? "ring-2 ring-[#191265] font-bold" : "hover:brightness-95"}`}>
        <strong>{counts[item.id]}</strong> {item.label}
        {value === item.id && <span className="block mt-1">נבחר</span>}
      </button>)}
    </div>
    <p className="text-xs leading-5 text-[#727272]">ממוינים ממשך ההתאמה הידוע הארוך לקצר. משך שאינו ידוע מופיע בסוף. התאמות שהסתיימו ללא שחרור מופיעות בכל ההיסטוריה, לא ברשימת הפעילות.</p>
  </div>;
}

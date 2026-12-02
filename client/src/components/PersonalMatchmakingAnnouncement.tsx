import { useState } from "react";
import { ArrowLeft, X } from "lucide-react";

const DISMISS_KEY = "personal-matchmaking-announcement-v1";

export default function PersonalMatchmakingAnnouncement() {
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(DISMISS_KEY) === "1"; } catch { return false; }
  });
  if (dismissed) return null;
  return (
    <aside aria-label="שירות חדש: קליק אישי" dir="rtl" className="border-b border-[#ffe27c]/25 bg-[#332477] text-white">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2 md:justify-center">
        <a href="/personal-matchmaking?from=home_announcement" className="flex min-h-9 flex-1 flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-center text-xs leading-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffe27c] md:flex-none md:text-sm">
          <span className="font-black text-[#ffe27c]">חדש: קליק אישי</span>
          <span>פגישה עם הילית. חיפוש אישי. לפחות 5 הצעות התאמה.</span>
          <span className="inline-flex items-center gap-1 font-bold text-[#ffe27c]">לגלות את השירות <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /></span>
        </a>
        <button type="button" aria-label="סגירת ההכרזה על קליק אישי" onClick={() => {
          setDismissed(true);
          try { sessionStorage.setItem(DISMISS_KEY, "1"); } catch { /* Dismissal still works without storage. */ }
        }} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-[#ffe27c] active:scale-[.97]">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}

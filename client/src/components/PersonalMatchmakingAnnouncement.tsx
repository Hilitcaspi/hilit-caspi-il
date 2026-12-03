import { useState } from "react";
import { ArrowLeft, X } from "lucide-react";

const DISMISS_KEY = "personal-matchmaking-announcement-v1";

export default function PersonalMatchmakingAnnouncement() {
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(DISMISS_KEY) === "1"; } catch { return false; }
  });
  if (dismissed) return null;

  return (
    <aside
      aria-label="שירות חדש: קליק אישי"
      dir="rtl"
      className="border-b border-[#ded4e7] bg-[#f4f0f8] text-[#493754]"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-3 py-2.5 sm:gap-4 sm:px-6 sm:py-3">
        <a
          href="/personal-matchmaking?from=home_announcement"
          className="group grid min-h-11 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#684b7b] sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-6"
        >
          <span className="col-start-1 row-start-1 text-[13px] font-semibold leading-5 sm:text-sm">
            חדש · קליק אישי
          </span>
          <span className="col-span-2 col-start-1 row-start-2 text-[13px] leading-5 text-[#62546b] sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:text-sm">
            פגישה אישית עם הילית והצעות שהיא בוחרת עבורך.
          </span>
          <span className="col-start-2 row-start-1 inline-flex items-center gap-1 text-[13px] font-semibold leading-5 text-[#684b7b] underline-offset-4 group-hover:underline sm:col-start-3 sm:text-sm">
            לפרטים
            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          </span>
        </a>
        <button
          type="button"
          aria-label="סגירת ההכרזה על קליק אישי"
          onClick={() => {
            setDismissed(true);
            try { sessionStorage.setItem(DISMISS_KEY, "1"); } catch { /* Dismissal still works without storage. */ }
          }}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#62546b] hover:bg-[#e9e1f0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#684b7b]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}

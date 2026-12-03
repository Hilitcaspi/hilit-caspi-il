import { useState } from "react";
import { ArrowLeft, Heart, Sparkles, X } from "lucide-react";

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
      className="relative isolate border-b border-[#ffe27c]/40 bg-[#191265] text-[#f8f4ed]"
    >
      <style>{`
        @keyframes personal-announcement-sheen {
          0% { opacity: 0; transform: translateX(-120%) skewX(-18deg); }
          20% { opacity: 1; }
          80% { opacity: .7; }
          100% { opacity: 0; transform: translateX(420%) skewX(-18deg); }
        }
        @keyframes personal-announcement-twinkle {
          0%, 100% { opacity: .7; transform: scale(1); }
          50% { opacity: 1; transform: scale(1.12); }
        }
        @media (prefers-reduced-motion: no-preference) {
          .personal-announcement-sheen {
            animation: personal-announcement-sheen 1500ms cubic-bezier(.23, 1, .32, 1) 350ms 1 both;
          }
          .personal-announcement-sparkle {
            animation: personal-announcement-twinkle 1200ms ease-in-out 500ms 2 both;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .personal-announcement-sheen, .personal-announcement-sparkle { animation: none; }
        }
      `}</style>
      {/* Clip decoration only, leaving keyboard focus outlines unobstructed. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          background: "radial-gradient(ellipse at 15% 0%, #ffe27c1a, transparent 55%), linear-gradient(110deg, #0f0b3d, #332477 55%, #191265)",
        }}
      >
        <span className="personal-announcement-sheen absolute inset-y-0 left-0 w-[35%] bg-gradient-to-r from-transparent via-[#ffe27c]/20 to-transparent opacity-0" />
        <Heart className="absolute left-[22%] top-3 h-5 w-5 -rotate-12 text-[#ffe27c]/20 sm:left-[12%]" />
      </div>
      <div className="relative mx-auto flex max-w-6xl items-center gap-2 px-3 py-3 sm:gap-4 sm:px-4 md:justify-center md:py-2">
        <a
          href="/personal-matchmaking?from=home_announcement"
          className="group grid min-h-11 min-w-0 flex-1 grid-cols-1 items-center gap-x-6 gap-y-2 rounded-xl px-1 py-1 text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffe27c] sm:grid-cols-[minmax(0,1fr)_auto] md:flex md:flex-none"
        >
          <span className="flex min-w-0 flex-col gap-1 md:flex-row md:items-center md:gap-4">
            <span className="inline-flex items-center gap-2 text-sm font-black text-[#ffe27c]">
              <Sparkles className="personal-announcement-sparkle h-5 w-5 shrink-0" aria-hidden="true" />
              חדש · קליק אישי
            </span>
            <span className="text-sm font-medium leading-6 text-[#f8f4ed] md:text-base">
              נכיר באמת. ואז אחפש עבורך.
            </span>
          </span>
          <span className="inline-flex min-h-11 w-fit max-w-full items-center justify-center gap-2 rounded-full border border-[#ffe27c] bg-[#ffe27c] px-4 py-2 text-sm font-black leading-5 text-[#191265] shadow-[0_3px_16px_#ffe27c26] group-hover:bg-[#fff0b3] motion-safe:transition-colors">
            לגלות את הקליק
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
          className="flex h-11 w-11 shrink-0 self-start items-center justify-center rounded-full border border-[#f8f4ed]/20 text-[#f8f4ed] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffe27c] motion-safe:transition-colors motion-safe:active:scale-[.97] sm:self-center"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}

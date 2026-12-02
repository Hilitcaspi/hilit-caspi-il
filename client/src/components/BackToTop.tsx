import { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";
import { backToTopBehavior } from "@/lib/scrollNavigation";

export default function BackToTop() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const update = () => setVisible(window.scrollY > 280);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  if (!visible) return null;
  return (
    <button
      type="button"
      aria-label="חזרה לראש העמוד"
      title="חזרה לראש העמוד"
      onClick={() => window.scrollTo({ top: 0, left: 0, behavior: backToTopBehavior() })}
      className="fixed right-3 z-[85] flex h-11 w-11 items-center justify-center rounded-full border border-[#ffe27c]/65 bg-[#191265] text-[#ffe27c] shadow-lg transition-colors hover:bg-[#332477] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#94265b] active:scale-[.97] md:right-5"
      style={{ bottom: "max(16rem, calc(env(safe-area-inset-bottom, 0px) + 1rem))" }}
    >
      <ArrowUp className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

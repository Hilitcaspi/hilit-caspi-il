import React from "react";
import { HeartHandshake } from "lucide-react";

/** Staff-only presentation: this label never changes service or proposal state. */
export default function PersonalMatchmakingBadge({
  profile,
}: {
  profile?: { isPersonalMatchmaking?: boolean | null } | null;
}) {
  if (profile?.isPersonalMatchmaking !== true) return null;

  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-red-700 bg-red-600 px-2.5 py-1 text-xs font-black text-white"
      data-personal-matchmaking-badge="true"
      aria-label="קליק אישי"
    >
      <HeartHandshake className="size-3.5" aria-hidden="true" />
      קליק אישי
    </span>
  );
}

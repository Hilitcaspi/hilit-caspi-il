import { useEffect } from "react";

/** Fixed in-site campaign aliases. Never forward identity or entitlement tokens. */
export function personalMatchmakingLaunchDestination(path: string, search: string): string {
  const incoming = new URLSearchParams(search);
  const params = new URLSearchParams({
    offer: "click10",
    utm_source: "sms",
    utm_medium: "campaign",
    utm_campaign: "click_personal_launch_dec2026",
  });
  if (path.replace(/\/+$/, "").toLowerCase() === "/database10") params.set("coupon", "DATABASE10");
  for (const key of ["utm_source", "utm_medium", "utm_content", "utm_term"] as const) {
    const value = incoming.get(key)?.trim();
    if (value && /^[a-zA-Z0-9_-]{1,80}$/.test(value)) params.set(key, value);
  }
  return `/personal-matchmaking?${params.toString()}`;
}

export default function PersonalMatchmakingLaunchRedirect() {
  const target = personalMatchmakingLaunchDestination(
    typeof window === "undefined" ? "/click10" : window.location.pathname,
    typeof window === "undefined" ? "" : window.location.search,
  );
  // A new document captures the final canonical UTM, as for the existing SMS alias.
  useEffect(() => { window.location.replace(target); }, [target]);
  return <main dir="rtl" className="min-h-[45vh] flex items-center justify-center px-6 text-center text-[#191265]" aria-live="polite"><div><p>מעבירים אותך להטבת קליק אישי...</p><a href={target} className="mt-3 inline-block underline">אם העמוד לא נפתח, אפשר ללחוץ כאן</a></div></main>;
}

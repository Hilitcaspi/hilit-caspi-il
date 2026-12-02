import { useEffect, useLayoutEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { trackPageView } from "@/lib/track";
import { resetBehaviorTracker } from "@/lib/behaviorTracker";
import { resetPageScroll } from "@/lib/scrollNavigation";

export default function PageScrollReset() {
  const [path] = useLocation();
  const search = useSearch();

  useLayoutEffect(() => resetPageScroll(), [path, search]);

  useEffect(() => {
    let cleanup = () => {};
    const reset = () => { cleanup(); cleanup = resetPageScroll(); };
    // Includes reload, bfcache restoration, back/forward and same-page anchors.
    window.addEventListener("pageshow", reset);
    window.addEventListener("popstate", reset);
    window.addEventListener("hashchange", reset);
    return () => {
      cleanup();
      window.removeEventListener("pageshow", reset);
      window.removeEventListener("popstate", reset);
      window.removeEventListener("hashchange", reset);
    };
  }, []);

  useEffect(() => {
    trackPageView(path);
    resetBehaviorTracker(path);
  }, [path]);
  return null;
}

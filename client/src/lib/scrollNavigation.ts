/** The Israeli site starts ordinary navigation at the top, never at a saved offset. */
export function disableNativeScrollRestoration(): void {
  try {
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  } catch { /* Restricted history must not affect navigation. */ }
}

export function resetViewportScroll(): void {
  // `instant` overrides the site's CSS smooth scrolling during navigation.
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
}

export function scrollToExplicitAnchor(hash = window.location.hash): boolean {
  if (!hash || hash === "#") return false;
  let id: string;
  try { id = decodeURIComponent(hash.slice(1)); } catch { return false; }
  const target = document.getElementById(id);
  if (!target) return false;
  target.scrollIntoView({ block: "start", behavior: "instant" });
  return true;
}

/** Wait only for an explicitly requested anchor in a lazy page, not for saved scroll. */
export function resetPageScroll(): () => void {
  disableNativeScrollRestoration();
  resetViewportScroll();
  const hash = window.location.hash;
  if (!hash || scrollToExplicitAnchor(hash)) return () => {};
  let observer: MutationObserver | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    observer?.disconnect();
    if (timeout) clearTimeout(timeout);
    window.removeEventListener("pointerdown", stop);
    window.removeEventListener("wheel", stop);
    window.removeEventListener("keydown", stop);
  };
  observer = new MutationObserver(() => { if (scrollToExplicitAnchor(hash)) stop(); });
  observer.observe(document.body, { childList: true, subtree: true });
  timeout = setTimeout(stop, 2000);
  window.addEventListener("pointerdown", stop, { passive: true, once: true });
  window.addEventListener("wheel", stop, { passive: true, once: true });
  window.addEventListener("keydown", stop, { once: true });
  return stop;
}

export function backToTopBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
}

/** Aggregate-only diagnostics, not replay: never reads DOM text, IDs, URLs or field values. */
import { BEHAVIOR_PAGES, MAX_ACTIVE_SECONDS, publicBehaviorPath, type BehaviorMetadata } from "@shared/businessBehavior";
import { getBehaviorContext, rememberLandingPath, track } from "./track";
let initialized = false;
type Visit = {
  page: string; route: string; context: BehaviorMetadata; activeMs: number; runningAt: number | null;
  maxScroll: number; lastSentActive: number; lastSentScroll: number;
  thresholds: Set<number>; forms: WeakSet<Element>; invalidForms: WeakSet<Element>;
  clickTarget: Element | null; clickTimes: number[]; repeatedReported: boolean;
};
let visit: Visit | undefined;
let scrollTimeout: ReturnType<typeof setTimeout> | undefined;
function now(): number { return performance.now(); }
function foreground(): boolean {
  return document.visibilityState === "visible" && (typeof document.hasFocus !== "function" || document.hasFocus());
}
function safeCurrentVisit(): Visit | undefined {
  // Guard BEFORE touching event targets or any private/unknown page DOM, including stale SPA callbacks.
  const page = publicBehaviorPath(window.location.pathname);
  const route = window.location.pathname.replace(/\/$/, "") || "/";
  if (!page || page !== visit?.page || route !== visit.route || BEHAVIOR_PAGES[page].stageOnly) return;
  return visit;
}
function accrue(v: Visit, stop = false): void {
  const t = now();
  if (v.runningAt !== null) v.activeMs = Math.min(MAX_ACTIVE_SECONDS * 1000, v.activeMs + Math.max(0, t - v.runningAt));
  v.runningAt = !stop && foreground() ? t : null;
}
function send(v: Visit, eventType: "button_click" | "scroll_depth" | "form_start" | "form_submit" | "section_view", metadata: Record<string, string | number | boolean>): void {
  track({ eventType, page: v.page, metadata: { ...metadata, ...v.context } });
}
function flush(v: Visit | undefined = visit, stop = false): void {
  if (!v || BEHAVIOR_PAGES[v.page]?.stageOnly) return;
  accrue(v, stop);
  const activeSeconds = Math.round(v.activeMs) / 1000;
  if (activeSeconds === v.lastSentActive && v.maxScroll === v.lastSentScroll) return;
  v.lastSentActive = activeSeconds;
  v.lastSentScroll = v.maxScroll;
  // CUMULATIVE per visit. Server takes maxima, so duplicate delivery never adds duration.
  send(v, "section_view", { action: "engagement", activeSeconds, maxScroll: v.maxScroll });
}
function handleClick(e: Event): void {
  const v = safeCurrentVisit();
  if (!v || !foreground()) return;
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function") return;
  if (target.closest("[data-behavior-private]")) return;
  const clickable = target.closest("button, a, [role='button'], input[type='submit'], input[type='button']");
  if (!clickable) return;
  const tag = clickable.tagName.toLowerCase();
  const category = tag === "a" ? "link" : tag === "input" ? "submit" : "button";
  send(v, "button_click", { action: "interaction", category, label: category });
  const t = now();
  if (v.clickTarget !== clickable) { v.clickTarget = clickable; v.clickTimes = []; v.repeatedReported = false; }
  v.clickTimes = v.clickTimes.filter(time => t - time <= 1200);
  if (v.clickTimes.length === 0) v.repeatedReported = false;
  v.clickTimes.push(t);
  if (v.clickTimes.length >= 3 && !v.repeatedReported) {
    send(v, "button_click", { action: "repeated_click", category, label: category });
    v.repeatedReported = true;
  }
}
function handleScroll(): void {
  const v = safeCurrentVisit();
  if (!v || !foreground()) return;
  const height = document.documentElement.scrollHeight - window.innerHeight;
  if (height <= 0) return; // A short page does not prove deep scrolling.
  const depth = Math.min(100, Math.max(0, Math.round(window.scrollY / height * 100)));
  v.maxScroll = Math.max(v.maxScroll, depth);
  for (const threshold of [25, 50, 75, 90, 100]) {
    if (depth >= threshold && !v.thresholds.has(threshold)) {
      v.thresholds.add(threshold);
      send(v, "scroll_depth", { depth: threshold });
    }
  }
}
function formFor(e: Event, v: Visit): Element | null {
  if (!safeCurrentVisit() || !foreground()) return null;
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function" || target.closest("[data-behavior-private]")) return null;
  return target.closest("form");
}
function handleFormFocus(e: Event): void {
  const v = safeCurrentVisit();
  if (!v) return;
  const form = formFor(e, v);
  if (!form || v.forms.has(form)) return;
  v.forms.add(form);
  send(v, "form_start", { category: "form" });
}
function handleFormSubmit(e: Event): void {
  const v = safeCurrentVisit();
  if (!v || !formFor(e, v)) return;
  send(v, "form_submit", { category: "form" });
}
function handleInvalid(e: Event): void {
  const v = safeCurrentVisit();
  if (!v) return;
  const form = formFor(e, v);
  if (!form || v.invalidForms.has(form)) return;
  v.invalidForms.add(form);
  // Native validity signal only. No values, validationMessage, field name or element ID.
  const type = (e.target as HTMLInputElement | null)?.type;
  const reason = type === "email" ? "email" : type === "tel" ? "phone" : type === "file" ? "photo" : "required_field";
  send(v, "button_click", { action: "form_invalid", category: "form", reason });
}

export function resetBehaviorTracker(newPage: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  // main.tsx already initializes; also support navigation hooks mounted independently.
  // init sets initialized BEFORE its first reset, so this cannot recurse indefinitely.
  if (!initialized) initBehaviorTracker();
  const page = publicBehaviorPath(newPage);
  const route = newPage.split(/[?#]/, 1)[0].replace(/\/$/, "") || "/";
  if (page === visit?.page && route === visit?.route) return; // Duplicate hooks must not restart the visit.
  flush(visit, true);
  if (scrollTimeout) { clearTimeout(scrollTimeout); scrollTimeout = undefined; }
  visit = undefined;
  const context = getBehaviorContext(newPage);
  if (!page || !context) return;
  visit = {
    page, route, context, activeMs: 0, runningAt: !BEHAVIOR_PAGES[page].stageOnly && foreground() ? now() : null,
    maxScroll: 0, lastSentActive: 0, lastSentScroll: 0, thresholds: new Set(), forms: new WeakSet(),
    invalidForms: new WeakSet(), clickTarget: null, clickTimes: [], repeatedReported: false,
  };
}
export function initBehaviorTracker(): void {
  if (initialized || typeof window === "undefined" || typeof document === "undefined") return;
  initialized = true;
  rememberLandingPath();
  resetBehaviorTracker(window.location.pathname);
  document.addEventListener("click", handleClick, { capture: true, passive: true });
  document.addEventListener("focusin", handleFormFocus, { passive: true });
  document.addEventListener("submit", handleFormSubmit, { capture: true });
  document.addEventListener("invalid", handleInvalid, { capture: true });
  window.addEventListener("scroll", () => {
    if (!safeCurrentVisit()) return;
    if (scrollTimeout) clearTimeout(scrollTimeout);
    scrollTimeout = setTimeout(handleScroll, 200);
  }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (!foreground()) flush(visit, true);
    else if (safeCurrentVisit() && visit && visit.runningAt === null) visit.runningAt = now();
  });
  window.addEventListener("blur", () => flush(visit, true));
  window.addEventListener("focus", () => { if (safeCurrentVisit() && foreground() && visit && visit.runningAt === null) visit.runningAt = now(); });
  window.addEventListener("pagehide", () => flush(visit, true));
  window.addEventListener("pageshow", () => { if (safeCurrentVisit() && foreground() && visit && visit.runningAt === null) visit.runningAt = now(); });
  setInterval(() => {
    if (!safeCurrentVisit()) { flush(visit, true); return; }
    flush(visit, !foreground());
  }, 15_000);
}

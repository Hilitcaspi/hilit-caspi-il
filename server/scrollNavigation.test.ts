import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { backToTopBehavior, disableNativeScrollRestoration, resetPageScroll, resetViewportScroll, scrollToExplicitAnchor } from "../client/src/lib/scrollNavigation";

let history: { scrollRestoration: string };
let scrollTo: ReturnType<typeof vi.fn>;
let getElementById: ReturnType<typeof vi.fn>;
let anchorScroll: ReturnType<typeof vi.fn>;
let mutationCallback: () => void;
let disconnect: ReturnType<typeof vi.fn>;
let matchMedia: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  history = { scrollRestoration: "auto" };
  scrollTo = vi.fn(); getElementById = vi.fn(); anchorScroll = vi.fn(); disconnect = vi.fn();
  matchMedia = vi.fn(() => ({ matches: false }));
  vi.stubGlobal("window", { history, scrollTo, location: { hash: "" }, matchMedia, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("document", { getElementById, body: {} });
  vi.stubGlobal("MutationObserver", class {
    constructor(callback: () => void) { mutationCallback = callback; }
    observe = vi.fn();
    disconnect = disconnect;
  });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Israeli navigation starts at the top", () => {
  it("turns off native restoration rather than retaining bottom-page history", () => {
    disableNativeScrollRestoration(); expect(history.scrollRestoration).toBe("manual");
  });
  it("tolerates blocked history APIs", () => {
    Object.defineProperty(history, "scrollRestoration", { get() { throw new Error("blocked"); } });
    expect(disableNativeScrollRestoration).not.toThrow();
  });
  it("uses instant scrolling even when global CSS requests smooth", () => {
    resetViewportScroll(); expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" });
  });
  it("ordinary page resets need no storage, timers or mutation observers", () => {
    resetPageScroll(); expect(scrollTo).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });
  it("honors an explicit encoded anchor with safe ID lookup", () => {
    getElementById.mockReturnValue({ scrollIntoView: anchorScroll });
    expect(scrollToExplicitAnchor("#%D7%AA%D7%A9%D7%9C%D7%95%D7%9D")).toBe(true);
    expect(getElementById).toHaveBeenCalledWith("תשלום");
    expect(anchorScroll).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
  });
  it("malformed and missing anchors never throw", () => {
    expect(scrollToExplicitAnchor("#%E0%A4%A")).toBe(false);
    expect(scrollToExplicitAnchor("#missing")).toBe(false);
    expect(scrollToExplicitAnchor("")).toBe(false);
  });
  it("waits for a lazy-page anchor, then disconnects and clears its timeout", () => {
    window.location.hash = "#checkout";
    resetPageScroll();
    getElementById.mockReturnValue({ scrollIntoView: anchorScroll });
    mutationCallback();
    expect(anchorScroll).toHaveBeenCalledTimes(1); expect(disconnect).toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it("stops waiting after two seconds or on route cleanup", () => {
    window.location.hash = "#missing";
    const cleanup = resetPageScroll();
    vi.advanceTimersByTime(2000); expect(disconnect).toHaveBeenCalled();
    cleanup(); expect(vi.getTimerCount()).toBe(0);
  });
  it("honors reduced motion for the back-to-top arrow", () => {
    matchMedia.mockReturnValue({ matches: true }); expect(backToTopBehavior()).toBe("instant");
    matchMedia.mockReturnValue({ matches: false }); expect(backToTopBehavior()).toBe("smooth");
  });
  it("handles reload, back/forward, query changes and bfcache without saved scroll storage", () => {
    const source = readFileSync(new URL("../client/src/components/PageScrollReset.tsx", import.meta.url), "utf8");
    for (const event of ["pageshow", "popstate", "hashchange"]) expect(source).toContain(`addEventListener("${event}"`);
    expect(source).toContain("[path, search]"); expect(source).not.toContain("sessionStorage");
  });
  it("mounts the arrow and the new policy only in the Israeli router", () => {
    const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
    const israeli = app.slice(app.indexOf("function HeRouter()"), app.indexOf("function App()"));
    expect(israeli).toContain("<PageScrollReset />"); expect(israeli).toContain("<BackToTop />");
    expect(israeli).not.toContain("<ScrollToTop />");
  });
});

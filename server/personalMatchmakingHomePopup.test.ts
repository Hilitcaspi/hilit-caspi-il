import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { transformSync } from "esbuild";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as policy from "../client/src/lib/smartUpsellPolicy";

const componentCode = transformSync(
  readFileSync(new URL("../client/src/components/ContextualUpsell.tsx", import.meta.url), "utf8"),
  { loader: "tsx", format: "cjs", jsx: "automatic" },
).code;
const DAY = 24 * 60 * 60 * 1000;
const DISMISS_KEY = "hilit_upsell_dismissed_personal_matchmaking";
const MARKETING_KEY = "hilit_purchase_personalMatchmaking";

type Node = { type: string; props: Record<string, any> };
function nodes(value: any): Node[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(nodes);
  return [value, ...nodes(value.props?.children)];
}
function text(value: any): string {
  if (value == null || typeof value === "boolean") return "";
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) return value.map(text).join(" ");
  return text(value.props?.children);
}

/** Execute the real component and policy, with fail-closed module access and no DOM/network. */
function popupHarness(options: { path?: string; storage?: Map<string, string>; blockedStorage?: boolean; promo?: boolean } = {}) {
  const storage = options.storage ?? new Map<string, string>();
  const track = vi.fn();
  const forbidden = vi.fn(() => { throw new Error("Network and payment calls forbidden in this offline suite"); });
  const getItem = vi.fn((key: string) => {
    if (options.blockedStorage) throw new Error("Synthetic storage denial");
    return storage.get(key) ?? null;
  });
  const setItem = vi.fn((key: string, value: string) => {
    if (options.blockedStorage) throw new Error("Synthetic storage denial");
    storage.set(key, value);
  });
  let path = options.path ?? "/";
  let stateIndex = 0, effectIndex = 0;
  const states: any[] = [], dependencies: Array<any[] | undefined> = [], cleanups: any[] = [];
  const effects: Array<() => void> = [];
  const react = {
    useState(initial: any) {
      const index = stateIndex++;
      if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
      return [states[index], (value: any) => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
    },
    useMemo(factory: () => unknown) { return factory(); },
    useEffect(effect: () => unknown, next: any[]) {
      const index = effectIndex++;
      if (!dependencies[index] || next.some((value, i) => !Object.is(value, dependencies[index]![i]))) {
        dependencies[index] = next;
        effects.push(() => {
          if (typeof cleanups[index] === "function") cleanups[index]();
          cleanups[index] = effect();
        });
      }
    },
  };
  const jsx = (type: string, props: Record<string, any>) => ({ type, props });
  const modules: Record<string, any> = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "lucide-react": { Sparkles: "Sparkles", X: "X" },
    wouter: { useLocation: () => [path] },
    "@/lib/track": { track },
    "@/lib/novemberPromoPolicy": { isNovemberPopupPage: () => options.promo ?? false },
    "@/lib/smartUpsellPolicy": policy,
  };
  const context = createContext({
    module: { exports: {} }, exports: {}, Date,
    localStorage: { getItem, setItem }, window: { setTimeout, clearTimeout }, fetch: forbidden,
    require: (name: string) => {
      if (!(name in modules)) throw new Error(`Unmocked module forbidden: ${name}`);
      return modules[name];
    },
  });
  runInContext(componentCode, context);
  const Component = (context as any).module.exports.default;
  function render() {
    stateIndex = effectIndex = 0;
    const tree = Component();
    effects.splice(0).forEach(effect => effect());
    return tree as Node | null;
  }
  function show() {
    render();
    vi.advanceTimersByTime(7000);
    return render();
  }
  return {
    render, show, storage, track, getItem, setItem, forbidden,
    navigate(next: string) { path = next; render(); return render(); },
    unmount() { cleanups.forEach(cleanup => { if (typeof cleanup === "function") cleanup(); }); },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe("personal matchmaking homepage popup (offline actual component)", () => {
  it("waits seven seconds and tracks the new offer instead of the intro session", () => {
    const h = popupHarness();
    expect(h.render()).toBeNull();
    vi.advanceTimersByTime(6999);
    expect(h.render()).toBeNull();
    expect(h.track).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    const tree = h.render();
    expect(text(tree)).toContain("קליק אישי");
    expect(text(tree)).toContain("60 דקות עם הילית כספי עצמה");
    expect(text(tree)).toContain("לפחות 5 הצעות היכרות נבחרות במהלך 3 חודשים");
    expect(text(tree)).toContain("ההצטרפות למאגר כלולה");
    expect(text(tree)).not.toMatch(/500|₪|מהצוות/);
    expect(h.track).toHaveBeenCalledTimes(1);
    expect(h.track).toHaveBeenCalledWith({
      eventType: "section_view", page: "/",
      metadata: { component: "contextual_upsell", action: "view", offerId: "personal_matchmaking" },
    });
    expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("has a named RTL aside, lavender details, accessible focus rings, and 44px controls", () => {
    const h = popupHarness();
    const tree = h.show()!;
    expect(tree.type).toBe("aside");
    expect(tree.props.dir).toBe("rtl");
    expect(tree.props["aria-label"]).toBe(policy.selectSmartUpsell("/", {})!.title);
    expect(tree.props.className).toContain("border-[#ded4e7] bg-[#faf8fc]");
    const all = nodes(tree);
    const close = all.find(node => node.type === "button")!;
    expect(close.props.type).toBe("button");
    expect(close.props["aria-label"]).toBe("סגירת ההצעה");
    expect(close.props.className).toContain("h-11 w-11");
    const anchors = all.filter(node => node.type === "a");
    expect(anchors).toHaveLength(2);
    for (const control of [close, ...anchors]) {
      expect(control.props.className).toContain("focus-visible:outline-2");
      expect(control.props.className).toContain("focus-visible:outline-offset-2");
      expect(control.props.className).toContain("focus-visible:outline-[#684b7b]");
    }
    for (const anchor of anchors) expect(anchor.props.className).toContain("min-h-11");
    expect(anchors[0].props.className).toContain("bg-[#684b7b]");
    expect(all.find(node => node.type === "p")!.props.className).toContain("text-[#684b7b]");
    expect(all.find(node => node.type === "X")!.props["aria-hidden"]).toBe("true");
    expect(all.map(node => node.props.className ?? "").join(" ")).not.toMatch(/#d9c76c|#8b7420|#ffe27c/);
  });

  it("keeps the centered banner below the modal overlay instead of covering its controls", () => {
    const tree = popupHarness().show()!;
    expect(tree.props["data-testid"]).toBe("contextual-upsell");
    expect(tree.props.className).toContain("left-3 right-3 z-40 mx-auto max-w-3xl");
    expect(tree.props.className).not.toContain("z-[80]");
    const modal = readFileSync(new URL("../client/src/components/ui/dialog.tsx", import.meta.url), "utf8");
    expect(modal).toContain("fixed inset-0 z-50");
    expect(modal).toContain("fixed top-[50%] left-[50%] z-50");
  });

  it("uses distinct UTM and click reporting for the service and optional database CTA", () => {
    const h = popupHarness();
    const anchors = nodes(h.show()).filter(node => node.type === "a");
    expect(anchors[0].props.href).toBe("/personal-matchmaking?utm_source=site_upsell&utm_medium=onsite&utm_campaign=personal_matchmaking");
    expect(anchors[1].props.href).toBe("/database?utm_source=site_upsell&utm_medium=onsite&utm_campaign=personal_matchmaking_secondary");
    anchors[0].props.onClick();
    anchors[1].props.onClick();
    expect(h.track).toHaveBeenCalledWith({ eventType: "product_click", page: "/", metadata: {
      component: "contextual_upsell", action: "primary_click", offerId: "personal_matchmaking", destination: "/personal-matchmaking",
    } });
    expect(h.track).toHaveBeenCalledWith({ eventType: "product_click", page: "/", metadata: {
      component: "contextual_upsell", action: "secondary_click", offerId: "personal_matchmaking_secondary", destination: "/database",
    } });
    expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("closes immediately and persists only this offer's seven-day dismissal", () => {
    const h = popupHarness();
    nodes(h.show()).find(node => node.type === "button")!.props.onClick();
    expect(h.render()).toBeNull();
    expect(h.setItem).toHaveBeenCalledTimes(1);
    expect(h.setItem).toHaveBeenCalledWith(DISMISS_KEY, String(Date.now()));
    expect(h.track).toHaveBeenCalledWith({ eventType: "button_click", page: "/", metadata: {
      component: "contextual_upsell", action: "dismiss", offerId: "personal_matchmaking",
    } });
    h.unmount();
    const fresh = popupHarness({ storage: h.storage });
    expect(fresh.show()).toBeNull();
    expect(fresh.track).not.toHaveBeenCalled();
    vi.advanceTimersByTime(7 * DAY);
    const later = popupHarness({ storage: h.storage });
    expect(text(later.show())).toContain("קליק אישי");
  });

  it("does not reuse old session or database dismissal preferences", () => {
    const storage = new Map([
      ["hilit_upsell_dismissed_intro_session", String(Date.now())],
      ["hilit_upsell_dismissed_singles_database", String(Date.now())],
      ["hilit_purchase_database", "1"], ["hilit_purchase_session", "1"], ["hilit_purchase_course", "1"],
    ]);
    expect(text(popupHarness({ storage }).show())).toContain("קליק אישי");
  });

  it.each(["/personal-matchmaking", "/thank-you/personal-matchmaking", "/crm", "/admin", "/join", "/database"])(
    "does not display or track a popup on the excluded route %s", path => {
      const h = popupHarness({ path });
      expect(h.show()).toBeNull();
      expect(h.track).not.toHaveBeenCalled();
      expect(h.forbidden).not.toHaveBeenCalled();
    },
  );

  it("thank-you visits save only optional local marketing suppression, never verified purchase", () => {
    const h = popupHarness({ path: "/thank-you/personal-matchmaking" });
    expect(h.show()).toBeNull();
    expect(h.setItem).toHaveBeenCalledTimes(1);
    expect(h.setItem).toHaveBeenCalledWith(MARKETING_KEY, "1");
    expect(h.navigate("/")).toBeNull();
    vi.advanceTimersByTime(7000);
    expect(h.render()).toBeNull();
    expect(h.track).not.toHaveBeenCalled();
    expect(h.forbidden).not.toHaveBeenCalled();
    expect(popupHarness({ storage: h.storage }).show()).toBeNull();
  });

  it("keeps other public offers and their styling unchanged after the new local preference", () => {
    const h = popupHarness({ path: "/blog/article", storage: new Map([[MARKETING_KEY, "1"]]) });
    const tree = h.show()!;
    expect(text(tree)).toContain("מאגר הרווקים והרווקות");
    expect(tree.props.className).toContain("border-[#d9c76c] bg-white");
    expect(nodes(tree).find(node => node.type === "a")!.props.className).toContain("bg-[#191265]");
    expect(nodes(tree).find(node => node.type === "button")!.props.className).toContain("p-1 text-[#777]");
    expect(h.track).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ offerId: "singles_database" }) }));
  });

  it("cancels pending homepage timers when entering an excluded funnel", () => {
    const h = popupHarness();
    h.render();
    vi.advanceTimersByTime(6000);
    h.navigate("/personal-matchmaking");
    vi.advanceTimersByTime(10000);
    expect(h.render()).toBeNull();
    expect(h.track).not.toHaveBeenCalled();
  });

  it("retains existing seasonal popup suppression", () => {
    const h = popupHarness({ promo: true });
    expect(h.show()).toBeNull();
    expect(h.track).not.toHaveBeenCalled();
  });

  it("still displays and closes in memory if optional local preferences are blocked", () => {
    const h = popupHarness({ blockedStorage: true });
    const tree = h.show();
    expect(text(tree)).toContain("קליק אישי");
    expect(() => nodes(tree).find(node => node.type === "button")!.props.onClick()).not.toThrow();
    expect(h.render()).toBeNull();
    expect(h.forbidden).not.toHaveBeenCalled();
  });
});

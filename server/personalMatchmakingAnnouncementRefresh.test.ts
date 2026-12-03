import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Only callback-contract tests replace the single state hook. SSR tests use React's
// real hook; no DOM, app router, network, database, or new dependencies are needed.
const hook = vi.hoisted(() => ({
  enabled: false,
  initialized: false,
  value: false,
  setState: vi.fn(),
}));
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: boolean | (() => boolean)) => {
      if (!hook.enabled) return actual.useState(initial);
      if (!hook.initialized) {
        hook.value = typeof initial === "function" ? initial() : initial;
        hook.initialized = true;
      }
      return [hook.value, (value: boolean) => {
        hook.value = value;
        hook.setState(value);
      }];
    },
  };
});
import PersonalMatchmakingAnnouncement from "../client/src/components/PersonalMatchmakingAnnouncement";

const source = readFileSync(
  new URL("../client/src/components/PersonalMatchmakingAnnouncement.tsx", import.meta.url),
  "utf8",
);
const DISMISS_KEY = "personal-matchmaking-announcement-v1";
const render = () => renderToStaticMarkup(React.createElement(PersonalMatchmakingAnnouncement));

type ElementProps = {
  children?: React.ReactNode;
  className?: string;
  type?: string;
  onClick?: () => void;
  "aria-label"?: string;
};
function findClose(node: React.ReactNode): React.ReactElement<ElementProps> | undefined {
  if (!React.isValidElement<ElementProps>(node)) return undefined;
  if (node.type === "button") return node;
  for (const child of React.Children.toArray(node.props.children)) {
    const result = findClose(child);
    if (result) return result;
  }
  return undefined;
}

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  // Vitest's node JSX transform uses the classic runtime in this project.
  vi.stubGlobal("React", React);
  vi.stubGlobal("sessionStorage", undefined);
  fetchSpy = vi.fn(() => { throw new Error("Network is forbidden in this offline suite"); });
  vi.stubGlobal("fetch", fetchSpy);
  hook.enabled = false;
  hook.initialized = false;
  hook.value = false;
  hook.setState.mockClear();
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("personal matchmaking announcement refresh (offline)", () => {
  it("clearly offers a personal meeting with Hilit and her chosen proposals through the unchanged link", () => {
    const html = render();
    expect(html).toContain("חדש · קליק אישי");
    expect(html).toContain("פגישה אישית עם הילית והצעות שהיא בוחרת עבורך.");
    expect(html).toContain("לפרטים");
    expect(html).toContain('href="/personal-matchmaking?from=home_announcement"');
    expect(html.match(/<a\b/g)).toHaveLength(1);
    expect(html).not.toMatch(/₪|2,550|2,251|utm_source|DATABASE299|נכיר באמת/);
    expect(html.replace(/<[^>]*>/g, "")).not.toContain("/");
  });

  it("preserves the RTL landmark, native controls, accessible close label, and visible focus rings", () => {
    const html = render();
    expect(html).toContain('<aside aria-label="שירות חדש: קליק אישי" dir="rtl"');
    expect(html).toContain('<button type="button" aria-label="סגירת ההכרזה על קליק אישי"');
    expect(html.match(/focus-visible:outline-2/g)).toHaveLength(2);
    expect(html.match(/focus-visible:outline-offset-2/g)).toHaveLength(2);
    expect(html.match(/focus-visible:outline-\[#684b7b\]/g)).toHaveLength(2);
    expect(html).not.toMatch(/tabindex="-1"|role="button"|autofocus|overflow-hidden/i);
  });

  it("uses a pale lavender surface, subtle border, and dark purple typography instead of purple and gold", () => {
    const html = render();
    const aside = html.match(/<aside\b[^>]*>/)?.[0] ?? "";
    expect(aside).toContain("bg-[#f4f0f8]");
    expect(aside).toContain("border-b border-[#ded4e7]");
    expect(aside).toContain("text-[#493754]");
    expect(html).toContain("text-[#62546b]");
    expect(html).toContain("text-[#684b7b]");
    expect(html).not.toMatch(/#ffe27c|#191265|#f8f4ed|gold|yellow|shadow-|gradient/i);
    // SVG's xmlns URI is a namespace, not a network request.
    expect(html).not.toMatch(/<img\b|<iframe\b|(?:src|href)="https?:\/\/|url\(https?:\/\//);
  });

  it("keeps the mobile CTA beside the heading rather than adding a tall button row, with 44px controls", () => {
    const html = render();
    const anchor = html.match(/<a\b[^>]*>/)?.[0] ?? "";
    const button = html.match(/<button\b[^>]*>/)?.[0] ?? "";
    expect(anchor).toContain("min-h-11 min-w-0 flex-1");
    expect(anchor).toContain("grid-cols-[minmax(0,1fr)_auto]");
    expect(anchor).toContain("gap-y-1");
    expect(anchor).toContain("sm:grid-cols-[auto_minmax(0,1fr)_auto]");
    expect(html).toMatch(/<span class="col-start-1 row-start-1[^>]*>חדש · קליק אישי<\/span>/);
    expect(html).toMatch(/<span class="col-start-2 row-start-1[^>]*>לפרטים/);
    expect(html).toContain("col-span-2 col-start-1 row-start-2");
    expect(html).toContain("text-[13px] leading-5");
    expect(html).toContain("px-3 py-2.5");
    expect(button).toContain("h-11 w-11 shrink-0");
    expect(html).not.toMatch(/whitespace-nowrap|min-w-\[|w-screen|py-[4-9]|min-h-\[/);
    // These are layout contracts, not a browser-measured assertion of pixel height.
  });

  it("stays visually quiet with only functional icons and no decorative layers or motion", () => {
    const html = render();
    expect(html.match(/<svg\b/g)).toHaveLength(2);
    expect(html).toContain("lucide-arrow-left");
    expect(html).toContain("lucide-x");
    expect(html.match(/aria-hidden="true"/g)).toHaveLength(2);
    expect(html).not.toMatch(/<style\b|lucide-heart|lucide-sparkles|pointer-events-none|absolute/);
    expect(source).not.toMatch(/@keyframes|animation:|animate-|transition-|scale-|sheen|twinkle|setInterval|setTimeout/);
  });

  it("SSR remains safe when sessionStorage is unavailable", () => {
    expect(() => render()).not.toThrow();
    expect(render()).toContain("לפרטים");
  });

  it("honors only the existing session dismissal sentinel and reappears when that preference is cleared", () => {
    const getItem = vi.fn((): string | null => "1");
    vi.stubGlobal("sessionStorage", { getItem });
    expect(render()).toBe("");
    expect(getItem).toHaveBeenCalledWith(DISMISS_KEY);
    getItem.mockReturnValue("true");
    expect(render()).toContain("חדש · קליק אישי");
    getItem.mockReturnValue(null);
    expect(render()).toContain("חדש · קליק אישי");
  });

  it("falls back to a visible strip when reading storage is blocked", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: vi.fn(() => { throw new Error("SecurityError"); }),
    });
    expect(() => render()).not.toThrow();
    expect(render()).toContain("פגישה אישית עם הילית והצעות שהיא בוחרת עבורך.");
  });

  it("closes immediately and persists the unchanged session dismissal preference", () => {
    const setItem = vi.fn();
    vi.stubGlobal("sessionStorage", { getItem: vi.fn(() => null), setItem });
    hook.enabled = true;
    const close = findClose(PersonalMatchmakingAnnouncement());
    expect(close?.props["aria-label"]).toBe("סגירת ההכרזה על קליק אישי");
    expect(close?.props.onClick).toBeTypeOf("function");
    close!.props.onClick!();
    expect(hook.setState).toHaveBeenCalledWith(true);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith(DISMISS_KEY, "1");
    expect(PersonalMatchmakingAnnouncement()).toBeNull();
    // A subsequent fresh render in the same session also respects the saved value.
    hook.enabled = false;
    vi.stubGlobal("sessionStorage", { getItem: vi.fn(() => "1"), setItem });
    expect(render()).toBe("");
  });

  it("still closes in memory when storage writes fail, without permanently hiding a fresh mount", () => {
    const setItem = vi.fn(() => { throw new Error("QuotaExceededError"); });
    vi.stubGlobal("sessionStorage", { getItem: vi.fn(() => null), setItem });
    hook.enabled = true;
    const close = findClose(PersonalMatchmakingAnnouncement());
    expect(close?.props.onClick).toBeTypeOf("function");
    expect(() => close!.props.onClick!()).not.toThrow();
    expect(setItem).toHaveBeenCalledWith(DISMISS_KEY, "1");
    expect(hook.setState).toHaveBeenCalledWith(true);
    expect(PersonalMatchmakingAnnouncement()).toBeNull();
    hook.enabled = false;
    expect(render()).toContain("חדש · קליק אישי");
  });
});

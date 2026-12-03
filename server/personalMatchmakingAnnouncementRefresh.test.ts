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
  it("SSR renders the short launch copy and exact existing attribution link without prices", () => {
    const html = render();
    expect(html).toContain("חדש · קליק אישי");
    expect(html).toContain("נכיר באמת. ואז אחפש עבורך.");
    expect(html).toContain("לגלות את הקליק");
    expect(html).toContain('href="/personal-matchmaking?from=home_announcement"');
    expect(html.match(/<a\b/g)).toHaveLength(1);
    expect(html).not.toMatch(/₪|2,550|2,251|utm_source|DATABASE299/);
  });

  it("preserves the RTL landmark, existing aria labels, and native keyboard controls", () => {
    const html = render();
    expect(html).toContain('<aside aria-label="שירות חדש: קליק אישי" dir="rtl"');
    expect(html).toContain('<button type="button" aria-label="סגירת ההכרזה על קליק אישי"');
    expect(html.match(/focus-visible:outline-2/g)).toHaveLength(2);
    expect(html.match(/focus-visible:outline-offset-2/g)).toHaveLength(2);
    expect(html.match(/focus-visible:outline-\[#ffe27c\]/g)).toHaveLength(2);
    expect(html).not.toMatch(/tabindex="-1"|role="button"|autofocus/i);
  });

  it("uses brand colors and modest decorative SVGs without external image requests", () => {
    const html = render();
    expect(html).toContain("bg-[#191265]");
    expect(html).toContain("bg-[#ffe27c]");
    expect(html).toContain("text-[#f8f4ed]");
    expect(html).toContain("lucide-sparkles");
    expect(html).toContain("lucide-heart");
    expect(html).toContain('aria-hidden="true" class="pointer-events-none absolute inset-0 overflow-hidden"');
    // SVG's xmlns URI is a namespace, not a network request.
    expect(html).not.toMatch(/<img\b|<iframe\b|(?:src|href)="https?:\/\/|url\(https?:\/\//);
  });

  it("keeps mobile content shrinkable and stacked, with at least 44px action targets", () => {
    const html = render();
    const anchor = html.match(/<a\b[^>]*>/)?.[0] ?? "";
    const button = html.match(/<button\b[^>]*>/)?.[0] ?? "";
    expect(anchor).toContain("min-h-11");
    expect(anchor).toContain("min-w-0");
    expect(anchor).toContain("flex-1");
    expect(anchor).toContain("grid-cols-1");
    expect(anchor).toContain("sm:grid-cols-[minmax(0,1fr)_auto]");
    expect(button).toContain("h-11 w-11 shrink-0");
    expect(html).toContain("min-h-11 w-fit max-w-full");
    expect(html).not.toMatch(/whitespace-nowrap|min-w-\[|w-screen/);
    // Clip the absolutely positioned sheen, not the accessible content/focus ring.
    expect(html.match(/overflow-hidden/g)).toHaveLength(1);
    expect(html.match(/<aside\b[^>]*>/)?.[0]).not.toContain("overflow-hidden");
  });

  it("limits sheen to one pass and twinkle to two, with explicit reduced-motion protection", () => {
    expect(source).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(source).toContain("personal-announcement-sheen 1500ms cubic-bezier(.23, 1, .32, 1) 350ms 1 both");
    expect(source).toContain("personal-announcement-twinkle 1200ms ease-in-out 500ms 2 both");
    expect(source).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?animation: none/);
    expect(source).not.toMatch(/\binfinite\b|animate-pulse|animate-bounce|setInterval|setTimeout/);
    expect(source).toContain("motion-safe:transition-colors");
    expect(source).toContain("motion-safe:active:scale-[.97]");
  });

  it("SSR remains safe when sessionStorage is unavailable", () => {
    expect(() => render()).not.toThrow();
    expect(render()).toContain("לגלות את הקליק");
  });

  it("honors the exact existing session dismissal key and sentinel", () => {
    const getItem = vi.fn(() => "1");
    vi.stubGlobal("sessionStorage", { getItem });
    expect(render()).toBe("");
    expect(getItem).toHaveBeenCalledWith(DISMISS_KEY);
    getItem.mockReturnValue("true");
    expect(render()).toContain("חדש · קליק אישי");
  });

  it("falls back to a visible strip when reading storage is blocked", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: vi.fn(() => { throw new Error("SecurityError"); }),
    });
    expect(() => render()).not.toThrow();
    expect(render()).toContain("נכיר באמת. ואז אחפש עבורך.");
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

  it("still closes in memory when writing sessionStorage throws", () => {
    const setItem = vi.fn(() => { throw new Error("QuotaExceededError"); });
    vi.stubGlobal("sessionStorage", { getItem: vi.fn(() => null), setItem });
    hook.enabled = true;
    const close = findClose(PersonalMatchmakingAnnouncement());
    expect(close?.props.onClick).toBeTypeOf("function");
    expect(() => close!.props.onClick!()).not.toThrow();
    expect(setItem).toHaveBeenCalledWith(DISMISS_KEY, "1");
    expect(hook.setState).toHaveBeenCalledWith(true);
    expect(PersonalMatchmakingAnnouncement()).toBeNull();
  });
});

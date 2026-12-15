import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ClickCandidatesDisclosure from "./ClickCandidatesDisclosure";

const calls = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock("./PersonalMatchmakingCandidates", async () => {
  const React = await import("react");
  return { default: (props: any) => {
    calls.render(props); const [draft, setDraft] = React.useState("");
    return React.createElement("div", {}, React.createElement("textarea", { value: draft, onChange: (event: any) => setDraft(event.target.value) }), React.createElement("button", { onClick: () => props.onViewProfile?.(88) }, "פתיחת פרופיל בדיקה"));
  } };
});
let root: Root; let host: HTMLDivElement;
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = async (props: any = {}) => { await act(async () => root.render(createElement(ClickCandidatesDisclosure, { singleId: 7, firstName: "נועם", key: props.singleId ?? 7, ...props }))); };
const toggle = async () => { await act(async () => host.querySelector<HTMLButtonElement>('[aria-controls]')!.click()); };

describe("quick access to click potentials without full profile", () => {
  it("starts closed without mounting the private candidate workspace", async () => {
    await render(); expect(calls.render).not.toHaveBeenCalled(); expect(host.querySelector("textarea")).toBeNull(); expect(host.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
  });
  it("opens by explicit action and retains child draft on close/reopen", async () => {
    await render(); await toggle(); const field = host.querySelector("textarea")!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "טיוטה נשמרת"); field.dispatchEvent(new Event("input", { bubbles: true })); });
    const panel = field.closest('[id]')!; await toggle(); expect(panel.hasAttribute("hidden")).toBe(true); await toggle(); expect(host.querySelector("textarea")?.value).toBe("טיוטה נשמרת"); expect(host.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
  });
  it("forwards profile identity and callback without a public link", async () => {
    const view = vi.fn(); await render({ onViewProfile: view }); await toggle();
    expect(calls.render.mock.calls.at(-1)?.[0]).toMatchObject({ singleId: 7, firstName: "נועם", onViewProfile: view });
    await act(async () => [...host.querySelectorAll("button")].at(-1)!.click()); expect(view).toHaveBeenCalledWith(88); expect(host.querySelector("a")).toBeNull();
  });
  it("keyed queue members never inherit another person's expanded workspace", async () => {
    await render(); await toggle(); await render({ singleId: 8 }); expect(host.querySelector("textarea")).toBeNull(); expect(host.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
  });
});

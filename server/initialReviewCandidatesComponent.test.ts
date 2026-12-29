// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InitialReviewCandidate } from "../shared/initialReviewCandidates";
const mock = vi.hoisted(() => ({ options: null as any, mutate: vi.fn(), invalidate: vi.fn(), pending: false, variables: undefined as any }));
vi.mock("../client/src/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ singles: { getDashboard: { invalidate: mock.invalidate } } }),
  singles: { markReviewInterest: { useMutation: (options: any) => { mock.options = options; return { mutate: mock.mutate, isPending: mock.pending, variables: mock.variables }; } } },
} }));
import InitialReviewCandidates from "../client/src/components/InitialReviewCandidates";
const owner = { email: "synthetic@example.test", token: "synthetic-questionnaire-token" };
const candidate = (id: number, extra: any = {}): InitialReviewCandidate => ({ candidateRef: `rr1_${String(id).padStart(43, "x")}`, kind: "initial", potentialLabel: "פוטנציאל לפי השאלונים", interested: false, interestAt: null, ...extra });
let host: HTMLDivElement, root: Root;
const render = async (candidates = [candidate(20)], credentials = owner, reason: any = "available") => {
  await act(async () => root.render(createElement(InitialReviewCandidates, { ...credentials, candidates, reviewState: { reason } })));
};
const button = () => host.querySelector<HTMLButtonElement>('[data-testid="mark-review-interest"]')!;
beforeEach(() => {
  vi.clearAllMocks(); mock.options = null; mock.pending = false; mock.variables = undefined;
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); mock.invalidate.mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });
describe("mounted anonymous initial possibilities", () => {
  it.each([320, 390, 1280])("renders supplied 3 anonymous cards and accessible deliberate actions at viewport %i", async width => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    await render([candidate(20, { firstName: "PRIVATE NAME", photoUrl: "/private.jpg", answers: "PRIVATE ANSWERS", score: 99 }), candidate(21), candidate(22)]);
    expect(host.querySelectorAll('[data-testid="initial-review-candidate"]')).toHaveLength(3);
    expect(host.querySelector("section")?.getAttribute("dir")).toBe("rtl");
    expect(host.textContent).toContain("רק אם תאשר שהאפשרות מתאימה, היא תשלח לך הצעה");
    expect(host.textContent).toContain("אפשרות 3"); expect(host.innerHTML).not.toMatch(/PRIVATE|private.jpg|99%|img |tel:|mailto:|data-match-id/);
    for (const control of Array.from(host.querySelectorAll("button"))) { expect(control.type).toBe("button"); expect(control.className).toContain("min-h-11"); expect(control.className).toContain("focus-visible:ring-2"); }
    expect(mock.mutate).not.toHaveBeenCalled(); await act(async () => button().click());
    expect(mock.mutate).toHaveBeenCalledWith({ ...owner, candidateRef: candidate(20).candidateRef }); expect(host.querySelector('[role="status"]')).toBeNull();
  });
  it("ignores a late prior-owner success and prevents interest UI crossing owners", async () => {
    await render(); await act(async () => button().click()); const oldOptions = mock.options;
    const second = { email: "another@example.test", token: "another-synthetic-token" }; await render([candidate(20)], second);
    await act(async () => oldOptions.onSuccess({ success: true, interested: true, interestAt: 1 }, { ...owner, candidateRef: candidate(20).candidateRef }));
    expect(host.querySelector('[role="status"]')).toBeNull(); expect(button().disabled).toBe(false); expect(mock.invalidate).not.toHaveBeenCalled();
    await act(async () => mock.options.onSuccess({ success: true, interested: true, interestAt: 1 }, { ...second, candidateRef: candidate(20).candidateRef }));
    expect(button().disabled).toBe(true); expect(host.textContent).toContain("העניין נשמר");
    await render([candidate(20)], owner); expect(button().disabled).toBe(false); expect(host.querySelector('[role="status"]')).toBeNull();
  });
  it("stale errors are generic, refresh once, disable the stale signal and never auto-retry", async () => {
    await render(); await act(async () => button().click());
    await act(async () => mock.options.onError({ message: "PRIVATE CONNECTION", data: { code: "CONFLICT" } }, { ...owner, candidateRef: candidate(20).candidateRef }));
    expect(host.textContent).toContain("האפשרות התעדכנה"); expect(host.textContent).not.toContain("PRIVATE CONNECTION"); expect(button().disabled).toBe(true);
    await act(async () => button().click()); expect(mock.mutate).toHaveBeenCalledOnce(); expect(mock.invalidate).toHaveBeenCalledOnce();
    await render([candidate(21)]); expect(button().disabled).toBe(false); expect(host.querySelector('[role="status"]')).toBeNull();
  });
  it("ordinary failures retain an explicit retry instead of invented saved success", async () => {
    await render(); await act(async () => button().click());
    await act(async () => mock.options.onError({ message: "PRIVATE DATA", data: { code: "INTERNAL_SERVER_ERROR" } }, { ...owner, candidateRef: candidate(20).candidateRef }));
    expect(host.textContent).toContain("לא הצלחנו לשמור את העניין"); expect(host.textContent).not.toContain("PRIVATE DATA"); expect(host.querySelector('[role="status"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="retry-review-interest"]')!.click()); expect(mock.mutate).toHaveBeenCalledTimes(2); expect(mock.invalidate).not.toHaveBeenCalled();
  });
  it("does not show unavailable data as no possibilities and paused profile is not questionnaire incomplete", async () => {
    await render([], owner, "unavailable"); expect(host.textContent).toContain("זו לא הודעה שאין התאמות"); expect(host.textContent).not.toContain("אין אפשרויות ראשוניות שעומדות");
    await render([], owner, "profile_paused"); expect(host.textContent).toContain("הפרטים וההיסטוריה שלך נשמרים"); expect(host.textContent).not.toContain("להשלים את הפרופיל");
  });
  it("suppresses duplicate actions while pending and shows success only on verified callback", async () => {
    mock.pending = true; mock.variables = { ...owner, candidateRef: candidate(20).candidateRef }; await render([candidate(20), candidate(21)]);
    expect(button().getAttribute("aria-busy")).toBe("true"); expect(Array.from(host.querySelectorAll("button")).every(control => control.disabled)).toBe(true); await act(async () => button().click()); expect(mock.mutate).not.toHaveBeenCalled();
    mock.pending = false; await render(); await act(async () => button().click());
    await act(async () => mock.options.onSuccess({ success: true, interested: true, interestAt: 1 }, { ...owner, candidateRef: candidate(20).candidateRef }));
    expect(host.querySelector('[role="status"]')?.textContent).toContain("העניין נשמר. השליחה נשארת באישור הילית"); expect(button().disabled).toBe(true); expect(mock.invalidate).toHaveBeenCalledWith(owner);
  });
});

// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PersonalMatchmakingCandidates from "../components/PersonalMatchmakingCandidates";
import PersonalMatchmakingExternalProposals from "../components/PersonalMatchmakingExternalProposals";
import { candidateCycleLabel, candidateCycleProgress, eligibleCandidateCycles, israelCandidateDate,
  resolveCandidateCycle, type CandidateServiceCycle } from "./personalMatchmakingCandidatePresentation";

const mocks = vi.hoisted(() => ({ data: {} as any, save: vi.fn(), external: vi.fn() }));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => ({ user: { role: "admin" }, loading: false, error: null }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/trpc", async () => {
  const { useState } = await import("react");
  const boundary = (call: any, options: any) => {
    const [isPending, setPending] = useState(false);
    return { isPending, mutate: (input: any) => {
      setPending(true);
      void Promise.resolve().then(() => call(input)).then(value => {
        setPending(false); options.onSuccess?.(value);
      }, error => { setPending(false); options.onError?.(error); });
    } };
  };
  return { trpc: { useUtils: () => ({ personalMatchmaking: {
    candidates: { invalidate: vi.fn() }, listPurchases: { invalidate: vi.fn() },
  } }), personalMatchmaking: {
    candidates: { useQuery: () => ({ data: mocks.data, isLoading: false, isError: false }) },
    searchCandidates: { useQuery: () => ({ data: { items: [], hasMore: false }, isFetching: false, isError: false }) },
    saveCandidate: { useMutation: (options: any) => boundary(mocks.save, options) },
    saveExternalProposal: { useMutation: (options: any) => boundary(mocks.external, options) },
    // No delivery, matching, contacts or database boundary exists in these synthetic tests.
  } } };
});

const owner = 7;
const now = Date.now();
const meetingAt = now - 7 * 86400000;
const cycle = (patch: Partial<CandidateServiceCycle> = {}): CandidateServiceCycle => ({ id: 41, meetingAt,
  status: "active", deliveredPersonalCount: 2, proposalTarget: 6, remainingPersonalCount: 4, ...patch });
const candidate = (patch: any = {}) => ({ id: "a41b8c3a-8d9a-4dce-9217-0a973d007333", singleId: owner,
  candidateSingleId: 8134, candidateName: "שם סינתטי", age: 36, city: "חיפה", photoUrl: null, isActive: true,
  status: "potential", purchaseId: null, matchDate: null, notes: "הערה מקורית", revision: 3,
  createdAt: 1, updatedAt: 2, countsTowardTarget: false, ...patch });
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.resetAllMocks(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.data = { purchases: [cycle()], items: [candidate()], hasMore: false };
  mocks.save.mockResolvedValue({ saved: true }); mocks.external.mockResolvedValue({ success: true });
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = async (props: any = {}) => { await act(async () => root.render(createElement(PersonalMatchmakingCandidates, { singleId: owner, ...props }))); };
const button = (text: string) => {
  const found = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === text || item.getAttribute("aria-label") === text);
  expect(found, text).toBeTruthy(); return found!;
};
const click = async (text: string) => { await act(async () => button(text).click()); };
const setValue = async (element: HTMLInputElement | HTMLSelectElement, value: string) => {
  expect(element).toBeTruthy(); await act(async () => {
    Object.getOwnPropertyDescriptor(element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
};
const confirm = async () => { await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()); };
const submit = async () => { await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); };
const offerPotential = async () => { await click("סימון כהתאמת קליק"); await confirm(); };

describe("service cycle resolution uses only the owner-scoped eligibility list", () => {
  it("keeps completed targets and finite occurred meetings, excluding pending/review/other owners", () => {
    const completed = cycle({ status: "completed", deliveredPersonalCount: 8, remainingPersonalCount: 0 });
    expect(eligibleCandidateCycles([completed, cycle({ id: 2, singleId: 99 }), cycle({ id: 3, meetingAt: null }),
      cycle({ id: 4, meetingAt: now + 1 }), cycle({ id: 5, meetingAt: NaN }), cycle({ id: 6, meetingAt: Infinity }),
      cycle({ id: 7, status: "requires_review" }), cycle({ id: 8, status: "pending_profile" })], owner, now)).toEqual([completed]);
  });
  it("resolves a sole cycle but never guesses among multiple cycles", () => {
    expect(resolveCandidateCycle([cycle()], {})).toEqual(cycle());
    expect(resolveCandidateCycle([cycle(), cycle({ id: 42 })], {})).toBeUndefined();
    expect(resolveCandidateCycle([], {})).toBeUndefined();
  });
  it("invalid preferred and established IDs never fall back to the sole other cycle", () => {
    expect(resolveCandidateCycle([cycle()], { preferredPurchaseId: 99 })).toBeUndefined();
    expect(resolveCandidateCycle([cycle()], { currentPurchaseId: 99, preferredPurchaseId: 41 })).toBeUndefined();
    expect(resolveCandidateCycle([cycle(), cycle({ id: 42 })], { currentPurchaseId: 41, preferredPurchaseId: 42 })?.id).toBe(41);
  });
  it("labels same-day cycles distinctly without exposing technical purchase IDs", () => {
    const cycles = [cycle({ id: 900001 }), cycle({ id: 900002 })];
    expect(candidateCycleLabel(cycles[0], cycles)).toContain("מחזור שירות 1");
    expect(candidateCycleLabel(cycles[1], cycles)).toContain("מחזור שירות 2");
    expect(candidateCycleLabel(cycles[0], cycles)).not.toContain("900001");
    expect(candidateCycleProgress(cycle({ deliveredPersonalCount: 8, remainingPersonalCount: 0 }))).toContain("8/6");
  });
  it("formats calendar boundaries by Israel time, not UTC or the browser timezone", () => {
    expect(israelCandidateDate(Date.parse("2026-12-14T22:30:00Z"))).toBe("2026-12-15");
  });
});

describe("compact candidates: contextual resolution, original ownership and no send/count for potentials", () => {
  it("valid preferred cycle removes the selector and supplies the same ID for dates and mutation", async () => {
    const laterMeeting = now - 2 * 86400000;
    mocks.data.purchases = [cycle(), cycle({ id: 42, meetingAt: laterMeeting })];
    await render({ preferredPurchaseId: 42 }); await offerPotential();
    expect(host.querySelector("select")).toBeNull();
    expect(host.querySelector<HTMLInputElement>('input[type="date"]')!.min).toBe(israelCandidateDate(laterMeeting));
    await submit(); expect(mocks.save.mock.calls[0][0]).toMatchObject({ purchaseId: 42, status: "offered", expectedRevision: 3 });
  });
  it.each([
    { id: 99 }, { id: 42, meetingAt: null }, { id: 42, meetingAt: now + 86400000 },
    { id: 42, status: "requires_review" }, { id: 42, status: "pending_profile" }, { id: 42, singleId: 99 },
  ])("invalid preferred cycle blocks counting instead of switching to another eligible cycle: %j", async patch => {
    mocks.data.purchases = [cycle(), cycle(patch)]; await render({ preferredPurchaseId: patch.id === 99 ? 98 : 42 });
    await offerPotential(); expect(host.querySelector("select")).toBeNull();
    expect(button("סימון כהתאמת קליק").disabled).toBe(true); await submit(); expect(mocks.save).not.toHaveBeenCalled();
    await click("שמירה כפוטנציאלית במקום ספירה"); await submit();
    expect(mocks.save.mock.calls[0][0]).toMatchObject({ status: "potential", purchaseId: null, matchDate: null });
  });
  it("multiple eligible cycles require a human choice labeled by meeting date", async () => {
    const laterMeeting = now - 86400000;
    mocks.data.purchases = [cycle(), cycle({ id: 42, meetingAt: laterMeeting })]; await render(); await offerPotential();
    const select = host.querySelector<HTMLSelectElement>("select")!;
    expect(select.value).toBe(""); expect(select.options[1].textContent).toContain("פגישה");
    expect(select.options[1].textContent).not.toContain("רכישה 41");
    await submit(); expect(mocks.save).not.toHaveBeenCalled();
    await setValue(select, "42");
    expect(host.querySelector<HTMLInputElement>('input[type="date"]')!.min).toBe(israelCandidateDate(laterMeeting));
    await submit(); expect(mocks.save.mock.calls[0][0].purchaseId).toBe(42);
  });
  it("only genuinely eligible cycles influence whether selection is necessary", async () => {
    mocks.data.purchases = [cycle({ status: "completed", remainingPersonalCount: 0 }), cycle({ id: 42, status: "requires_review" }),
      cycle({ id: 43, meetingAt: now + 86400000 }), cycle({ id: 44, status: "pending_profile" })];
    await render(); await offerPotential(); expect(host.querySelector("select")).toBeNull();
    await submit(); expect(mocks.save.mock.calls[0][0].purchaseId).toBe(41);
  });
  it("editing an offered record preserves its established purchase despite a different preferred cycle", async () => {
    mocks.data.purchases = [cycle(), cycle({ id: 42, meetingAt: now - 86400000 })];
    mocks.data.items = [candidate({ status: "offered", purchaseId: 41, matchDate: israelCandidateDate(meetingAt), countsTowardTarget: true })];
    await render({ preferredPurchaseId: 42 }); await click("עריכת התיעוד של שם סינתטי");
    expect(host.querySelector("select")).toBeNull();
    expect(host.querySelector<HTMLInputElement>('input[type="date"]')!.min).toBe(israelCandidateDate(meetingAt));
    expect(host.textContent).toContain("המחזור המקורי");
    await submit(); expect(mocks.save.mock.calls[0][0]).toMatchObject({ purchaseId: 41, expectedRevision: 3 });
  });
  it("an unavailable established purchase cannot silently move to another cycle", async () => {
    mocks.data.purchases = [cycle({ id: 42 })];
    mocks.data.items = [candidate({ status: "offered", purchaseId: 41, matchDate: israelCandidateDate() })];
    await render({ preferredPurchaseId: 42 }); await click("עריכת התיעוד של שם סינתטי");
    expect(host.querySelector("select")).toBeNull(); expect(button("סימון כהתאמת קליק").disabled).toBe(true);
    await submit(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("refreshes preserve the selected cycle, local revision and notes without reassignment", async () => {
    mocks.data.purchases = [cycle(), cycle({ id: 42 })]; await render(); await offerPotential();
    await setValue(host.querySelector("select")!, "41");
    mocks.data = { ...mocks.data, purchases: [cycle({ id: 42 })], items: [candidate({ revision: 4, notes: "עדכון אחר" })] };
    await render(); expect(button("סימון כהתאמת קליק").disabled).toBe(true);
    expect(host.querySelector("textarea")!.value).toBe("הערה מקורית"); await submit(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("shows compact separate status counters and keeps long notes/actions in nested details", async () => {
    mocks.data.items = [candidate({ notes: "הערה ארוכה ".repeat(100) }), candidate({ id: "two", status: "offered" }), candidate({ id: "three", status: "archived" })];
    await render(); const summary = host.querySelector('[aria-label="סיכום תיעוד מהמאגר"]')!;
    expect(summary.textContent).toBe("פוטנציאל 1הוצעו 1ארכיון 1");
    const details = host.querySelector('[aria-label="התאמות שמורות מהמאגר"] li details')!;
    expect(details.hasAttribute("open")).toBe(false); expect(details.textContent).toContain("הערה ארוכה");
    expect(details.querySelector("button")!.className).toContain("min-h-11");
    expect(host.querySelector("section")!.dir).toBe("rtl"); expect(host.textContent).not.toContain("רכישה 41");
  });
});

describe("external compact history stays scoped to its cycle", () => {
  const proposal = (patch: any = {}) => ({ id: "external-synthetic", purchaseId: 41, candidateName: "שם חיצוני", phone: "", matchDate: israelCandidateDate(),
    compatibilityNotes: "הסבר", outcome: "unknown", notes: "הערה", status: "draft", followUpDate: null, revision: 4, createdAt: 1, updatedAt: 2, countsTowardTarget: false, ...patch });
  const renderExternal = async (props: any = {}) => { await act(async () => root.render(createElement(PersonalMatchmakingExternalProposals,
    { purchaseId: 41, proposals: [], meetingAt, requiresReview: false, onSaved: vi.fn(), ...props }))); };
  it("separates drafts/offered/archive and collapses both history and details", async () => {
    await renderExternal({ proposals: [proposal(), proposal({ id: "two", status: "closed", countsTowardTarget: true }), proposal({ id: "three", status: "void" }), proposal({ id: "wrong-owner", purchaseId: 99, candidateName: "לא שייך" })] });
    expect(host.querySelector('[aria-label="סיכום תיעוד מחוץ למאגר"]')!.textContent).toBe("פוטנציאל / טיוטה 1הוצעו 1ארכיון / בוטלו 1");
    expect(host.textContent).not.toContain("לא שייך"); expect(host.querySelector("details")!.open).toBe(false);
    expect(host.querySelector('[aria-label="היסטוריית התאמות מחוץ למאגר"] li details')!.hasAttribute("open")).toBe(false);
    expect(host.querySelector("select")).toBeNull();
  });
  it("review becoming required retains the draft but blocks a synthetic submit", async () => {
    await renderExternal(); await click("תיעוד התאמת קליק מחוץ למאגר");
    await setValue(host.querySelector<HTMLInputElement>('[id="external-41-name"]')!, "שם מקומי");
    await renderExternal({ requiresReview: true }); await submit(); expect(mocks.external).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLInputElement>('[id="external-41-name"]')!.value).toBe("שם מקומי");
  });
  it("void records remain recoverable with original CAS revision and no immediate mutation", async () => {
    await renderExternal({ proposals: [proposal({ status: "void" })] }); await click("עריכת התאמה עם שם חיצוני");
    expect(mocks.external).not.toHaveBeenCalled(); await confirm(); await submit();
    expect(mocks.external.mock.calls[0][0]).toMatchObject({ status: "proposed", purchaseId: 41, expectedRevision: 4, notes: "הערה" });
  });
});

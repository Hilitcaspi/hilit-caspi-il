// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MatchFollowupActions from "../client/src/components/MatchFollowupActions";
import MatchFollowupFilters from "../client/src/components/MatchFollowupFilters";
import type { MatchFollowupDetails } from "../shared/matchFollowup";
const io = vi.hoisted(() => ({ useQuery: vi.fn(), refetch: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { matchmaking: { getCrmMatchDetails: { useQuery: io.useQuery } } } }));
const match: MatchFollowupDetails = { id: 73001, singleAId: 73101, singleBId: 73102, status: "proposed", approvedByA: true, approvedByB: true, singleAName: "אייל בדיקה", singleBName: "יעל סינתטית" };
const detail = { ...match, singleAPhone: "0501234567", singleBPhone: "+972527654321" };
let root: Root, host: HTMLDivElement;
const release = vi.fn(), openDetails = vi.fn();
let state: { data: MatchFollowupDetails | null | undefined; isError: boolean; isPending: boolean; isFetching: boolean; dataUpdatedAt: number };
const render = async (props: Record<string, unknown> = {}) => act(async () => root.render(createElement(MatchFollowupActions, { match, indexUpdatedAt: 100, releasePending: false, onRelease: release, onOpenDetails: openDetails, ...props })));
const button = (text: string) => [...host.querySelectorAll("button")].find(b => b.textContent === text)!;
const click = async (text: string) => act(async () => button(text).click());
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  state = { data: detail, isError: false, isPending: false, isFetching: false, dataUpdatedAt: 200 };
  io.useQuery.mockImplementation(() => ({ ...state, refetch: io.refetch }));
  vi.spyOn(window, "confirm").mockReturnValue(false);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No QA network"); }));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("real rendered follow-up actions, synthetic details only", () => {
  it("starts closed and does not enable detail fetch until actions are opened, without expanding the profile", async () => {
    await render(); expect(io.useQuery.mock.calls.at(-1)?.[1].enabled).toBe(false); expect(host.querySelector("a")).toBeNull();
    await click("מעקב ושחרור למאגר"); expect(io.useQuery.mock.calls.at(-1)).toEqual([{ matchId: match.id }, expect.objectContaining({ enabled: true })]);
    expect(host.querySelectorAll("a")).toHaveLength(2); expect(openDetails).not.toHaveBeenCalled(); expect(release).not.toHaveBeenCalled();
  });
  it("reuses only exact supplied loaded details, never requesting all pairs", async () => {
    await render({ loadedDetails: detail }); await click("מעקב ושחרור למאגר");
    expect(io.useQuery.mock.calls.at(-1)?.[1].enabled).toBe(false); expect(host.querySelectorAll("a")).toHaveLength(2);
    await render({ loadedDetails: { ...detail, id: 90002 } }); expect(io.useQuery.mock.calls.at(-1)?.[1].enabled).toBe(true);
  });
  it.each([
    ["missing", { data: null }], ["match mismatch", { data: { ...detail, id: 90002 } }],
    ["participant mismatch", { data: { ...detail, singleAId: 90003 } }], ["cached error", { isError: true }],
    ["stale", { dataUpdatedAt: 50 }], ["loading", { isPending: true, data: undefined }], ["refreshing", { isFetching: true }],
  ])("blocks WA and release for %s while retaining open-details fallback", async (_label, changes) => {
    Object.assign(state, changes); await render(); await click("מעקב ושחרור למאגר");
    expect(host.querySelector("a")).toBeNull(); expect(button("שחרור למאגר")).toBeUndefined();
    await click("פתיחת פרטי ההתאמה"); expect(openDetails).toHaveBeenCalledOnce(); expect(release).not.toHaveBeenCalled();
  });
  it("supports retry after missing/error data and never displays the cached phone", async () => {
    state.isError = true; await render(); await click("מעקב ושחרור למאגר"); await click("נסי שוב");
    expect(io.refetch).toHaveBeenCalledOnce(); expect(host.innerHTML).not.toContain("972501234567");
  });
  it("missing A phone does not borrow B phone; B draft addresses only B with A's name", async () => {
    state.data = { ...detail, singleAPhone: null }; await render(); await click("מעקב ושחרור למאגר");
    const links = host.querySelectorAll("a"); expect(links).toHaveLength(1);
    const url = new URL(links[0].href); expect(url.pathname).toBe("/972527654321"); expect(url.searchParams.get("text")).toContain("היי יעל סינתטית"); expect(url.searchParams.get("text")).toContain("עם אייל בדיקה");
    expect(links[0].target).toBe("_blank"); expect(host.textContent).toContain("חסרים שם או מספר ישראלי תקין");
  });
  it("names both people and explicitly says no messages; cancel never mutates and confirm calls existing release once", async () => {
    await render(); await click("מעקב ושחרור למאגר"); await click("שחרור למאגר");
    expect(window.confirm).toHaveBeenCalledWith("לסיים את ההתאמה בין אייל בדיקה לבין יעל סינתטית ולהחזיר את שניהם למאגר? לא יישלחו הודעות."); expect(release).not.toHaveBeenCalled();
    vi.mocked(window.confirm).mockReturnValue(true); await click("שחרור למאגר"); expect(release).toHaveBeenCalledOnce(); expect(release).toHaveBeenCalledWith(match.id);
  });
  it("does not release during a pending mutation and does not show actions after current details report ended", async () => {
    await render({ releasePending: true }); await click("מעקב ושחרור למאגר"); expect(button("שחרור למאגר").disabled).toBe(true);
    await click("שחרור למאגר"); expect(window.confirm).not.toHaveBeenCalled();
    state.data = { ...detail, matchDetailStatus: "ended" }; await render(); expect(host.querySelectorAll("a")).toHaveLength(0); expect(button("שחרור למאגר")).toBeUndefined();
  });
  it("missing names block confirmation as well as drafts", async () => {
    state.data = { ...detail, singleBName: undefined }; await render(); await click("מעקב ושחרור למאגר");
    expect(button("שחרור למאגר").disabled).toBe(true); expect(host.querySelectorAll("a")).toHaveLength(0);
  });
  it("keeps history controls keyboard-native, with a clear selected active state and longest-first description", async () => {
    const change = vi.fn(); await act(async () => root.render(createElement(MatchFollowupFilters, { value: "active", onChange: change, counts: { all: 90, active: 84, released: 5 } })));
    expect(host.querySelectorAll('button[aria-pressed="true"]')).toHaveLength(1); expect(host.querySelector('button[aria-pressed="true"]')?.textContent).toContain("84 עדיין בהתאמה");
    const all = host.querySelector("button")!; await act(async () => all.click()); expect(change).toHaveBeenCalledWith("all"); expect(host.textContent).toContain("הארוך לקצר");
  });
});

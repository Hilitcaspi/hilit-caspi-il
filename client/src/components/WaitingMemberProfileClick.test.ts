import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEGACY_PERSONAL_EVIDENCE_SOURCE_LABEL } from "@shared/unmatchedQueuePresentation";
import WaitingMemberProfile from "./WaitingMemberProfile";

vi.mock("./MatchProfileCard", () => ({ default: () => null }));
vi.mock("./ProfileStaffMarkers", () => ({ default: () => null, profileStaffSurface: (_profile: unknown, surface: string) => surface }));
vi.mock("./ProfileClosureDialog", () => ({ default: () => null }));
vi.mock("./ProfileMatchingDifficultyControl", () => ({ default: () => null }));

let host: HTMLDivElement;
let root: Root;
const at = Date.UTC(2026, 11, 13, 10);
const entry = (patch: Record<string, unknown> = {}) => ({ matchId: 70, opponentName: "מועמדת בדיקה", opponentPhotoUrl: "https://profile.example.test/synthetic.svg", sentAt: at, status: "proposed", score: 84.4, sourceLabel: "מסירה מאומתת", ...patch });
const render = async (history: any[], personal = true) => {
  await act(async () => root.render(createElement(WaitingMemberProfile, {
    profile: { id: 7, firstName: "נועם", gender: "male", isPersonalMatchmaking: personal } as any,
    history, onPhoto: vi.fn(), onEdit: vi.fn(), onDeactivate: vi.fn(), onClosed: vi.fn(),
  })));
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const rows = () => host.querySelector('ul[aria-label="רשימת היסטוריית התאמות"]')!;

describe("compact sent click history with unchanged evidence", () => {
  it("keeps the whole history closed and secondary facts in a closed row disclosure", async () => {
    await render([entry()]);
    expect((rows().closest("details") as HTMLDetailsElement).open).toBe(false);
    const row = rows().querySelector("li")!;
    expect(row.textContent).toContain("מועמדת בדיקה"); expect(row.textContent).toContain("נשלחה");
    expect(row.textContent).not.toContain("הצעה 70");
    const disclosure = row.querySelector("details")!;
    expect(disclosure.open).toBe(false); expect(disclosure.textContent).toContain("מסירה מאומתת");
    expect(disclosure.textContent).toContain("ציון: 84");
    expect(row.querySelector("img")?.getAttribute("referrerpolicy")).toBe("no-referrer");
    await act(async () => { disclosure.open = true; disclosure.dispatchEvent(new Event("toggle")); });
    expect(disclosure.open).toBe(true);
  });
  it("retains latest-per-match dedupe and newest-first order without mutating input", async () => {
    const history = [entry({ sentAt: at - 5000, opponentName: "גרסה ישנה" }), entry(), entry({ matchId: 71, sentAt: at + 5000, opponentName: "חדשה יותר", score: 91 })];
    const original = JSON.stringify(history); await render(history);
    expect([...rows().querySelectorAll("li")].map(row => row.querySelector("p")?.textContent)).toEqual(["חדשה יותר", "מועמדת בדיקה"]);
    expect(host.textContent).not.toContain("גרסה ישנה"); expect(JSON.stringify(history)).toBe(original);
    expect(host.textContent).toContain("2 התאמות");
  });
  it("does not turn legacy exposure or unknown timing into verified delivery", async () => {
    await render([entry({ sourceLabel: LEGACY_PERSONAL_EVIDENCE_SOURCE_LABEL }), entry({ matchId: 71, sentAt: null, opponentName: "ללא תאריך", status: "expired", score: null })]);
    expect(rows().textContent).toContain("תועדה חשיפה או תגובה"); expect(rows().textContent).toContain("מועד שליחה לא ידוע");
    expect(rows().textContent).toContain("פגה"); expect(rows().querySelectorAll("li")).toHaveLength(2);
  });
  it("shows the Boost marker without opening details and preserves original evidence", async () => {
    await render([entry({ sourceLabel: "Boost · נשלחה" })]);
    const row = rows().querySelector("li")!;
    const badge = [...row.querySelectorAll("span")].find(node => node.textContent === "התאמת בוסט")!;
    expect(badge).toBeTruthy(); expect(row.querySelector("details")?.contains(badge)).toBe(false);
    expect(row.querySelector("details")?.textContent).toContain("Boost · נשלחה");
  });
  it("leaves non-click history presentation unchanged", async () => {
    await render([entry()], false);
    expect(rows().querySelector("li details")).toBeNull(); expect(rows().textContent).toContain("ראיה: מסירה מאומתת");
  });
  it("keeps a genuinely empty history distinct", async () => {
    await render([]); expect(host.textContent).toContain("אין היסטוריית התאמות להצגה."); expect(rows()).toBeNull();
  });
});

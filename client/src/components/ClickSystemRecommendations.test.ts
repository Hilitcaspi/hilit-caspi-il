import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PersonalRecommendationView } from "@shared/personalMatchmakingRecommendations";
import ClickSystemRecommendations, { ClickRecommendationNarratives, matchesClickRecommendationPair, type PendingClickRecommendation } from "./ClickSystemRecommendations";

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 101, role: "admin" } as { id: number; role: string; isTeamMember?: boolean } | null, loading: false, error: null as Error | null },
  items: [] as PersonalRecommendationView[],
  query: vi.fn(), refetch: vi.fn(), mutation: vi.fn(),
  pending: false, fetching: false, error: false, placeholder: false,
}));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => mocks.auth }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  personalMatchmaking: {
    recommendations: { useQuery: (input: unknown, options: unknown) => {
      mocks.query(input, options);
      return { data: { items: mocks.items }, isPending: mocks.pending, isFetching: mocks.fetching, isError: mocks.error, isPlaceholderData: mocks.placeholder, refetch: mocks.refetch };
    } },
    saveRecommendation: { useMutation: mocks.mutation },
    saveCandidate: { useMutation: mocks.mutation },
  },
  admin: { createAndSendMatch: { useMutation: mocks.mutation }, checkCompatibility: { useMutation: mocks.mutation } },
} }));

const fixture = (rank = 1, overrides: Partial<PersonalRecommendationView> = {}): PersonalRecommendationView => ({
  id: `synthetic-recommendation-${rank}`, singleId: 7, candidateSingleId: 80 + rank,
  candidateName: `SYNTHETIC_CANDIDATE_${rank}`, age: 34, city: "עיר בדיקה", photoUrl: null,
  rank, revision: 4, status: "recommended", staffRationale: "STAFF_PRIVATE_RATIONALE",
  clickNarrative: "OWNER_PERSONAL_MEETING_NARRATIVE", otherNarrative: "OTHER_NORMAL_NARRATIVE",
  concerns: ["SYNTHETIC_CONCERN"], sources: ["SYNTHETIC_SOURCE"], mapRevision: 3,
  score: 81.4, available: true, availabilityReason: null, createdAt: 100, updatedAt: 101, ...overrides,
});
let root: Root; let host: HTMLDivElement;
const inspect = vi.fn(); const prepare = vi.fn(); const profile = vi.fn();
const render = async (singleId = 7) => { await act(async () => root.render(createElement(ClickSystemRecommendations, {
  singleId, firstName: "SYNTHETIC_OWNER", onViewProfile: profile, onInspectPair: inspect, onPrepareForSend: prepare,
}))); };
const button = (label: string, parent: ParentNode = host) => [...parent.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === label)!;
const click = async (label: string, parent: ParentNode = host) => { await act(async () => button(label, parent).click()); };
const open = async () => { await render(); await click("המלצות מערכת לקליק"); };
const options = () => mocks.query.mock.calls.at(-1)![1];
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.auth = { user: { id: 101, role: "admin" }, loading: false, error: null };
  mocks.items = [fixture()]; mocks.pending = false; mocks.fetching = false; mocks.error = false; mocks.placeholder = false;
  mocks.mutation.mockImplementation(() => { throw new Error("Recommendations must never mount mutations"); });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { expect(mocks.mutation).not.toHaveBeenCalled(); await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("read-only Click recommendations", () => {
  it("does not mount a recommendation query before explicit expansion; folding disables it", async () => {
    await render(); expect(mocks.query).not.toHaveBeenCalled(); expect(host.querySelector("article")).toBeNull();
    await click("המלצות מערכת לקליק"); expect(mocks.query.mock.calls.at(-1)![0]).toEqual({ singleId: 7, discover: true });
    expect(options()).toMatchObject({ enabled: true, staleTime: 0, retry: false, refetchOnMount: "always" });
    await click("המלצות מערכת לקליק"); expect(options().enabled).toBe(false);
    expect(host.querySelector('[aria-controls]')?.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector('[id]')?.hasAttribute("hidden")).toBe(true);
  });
  it.each(["loading", "auth error", "anonymous", "ordinary user"])("hides staff information and never queries for %s", async mode => {
    mocks.auth.loading = mode === "loading"; mocks.auth.error = mode === "auth error" ? new Error("synthetic") : null;
    mocks.auth.user = mode === "anonymous" ? null : { id: 101, role: mode === "ordinary user" ? "user" : "admin" };
    await render(); expect(host.textContent).toBe(""); expect(mocks.query).not.toHaveBeenCalled();
  });
  it("permits a verified team member and rejects a truthy non-boolean marker", async () => {
    mocks.auth.user = { id: 101, role: "user", isTeamMember: true }; await open(); expect(host.querySelectorAll("article")).toHaveLength(1);
    mocks.auth.user.isTeamMember = "true" as any; await render(); expect(host.textContent).toBe("");
  });
  it("renders up to fifteen distinct current items in rank order without inventing more", async () => {
    mocks.items = [fixture(1, { singleId: 8 }), fixture(1, { status: "archived" }), fixture(1, { candidateSingleId: 7 }), fixture(1, { candidateSingleId: -1 }), ...Array.from({ length: 17 }, (_, index) => fixture(17 - index)), fixture(2)];
    await open(); const rows = [...host.querySelectorAll("article")]; expect(rows).toHaveLength(15);
    expect(rows.map(row => row.querySelector("h3")?.textContent)).toEqual(Array.from({ length: 15 }, (_, index) => `SYNTHETIC_CANDIDATE_${index + 1}`));
    expect(host.textContent).toContain("SYNTHETIC_CANDIDATE_6");
    expect(host.textContent).not.toContain("SYNTHETIC_CANDIDATE_16");
  });
  it("shows an honest empty state and no placeholder people", async () => {
    mocks.items = []; await open(); expect(host.textContent).toContain("אין כרגע אפשרויות רלוונטיות מהמאגר הנוכחי או המלצות שמורות לפרופיל הזה");
    expect(host.querySelector("article")).toBeNull(); expect(button("הכנה לשליחה")).toBeUndefined();
  });
  it("keeps meeting narrative only inside its separately labelled owner section", async () => {
    await open(); const owner = host.querySelector('[data-click-owner-narrative]')!; const other = host.querySelector('[data-click-other-narrative]')!;
    expect(owner.getAttribute("aria-label")).toContain("SYNTHETIC_OWNER"); expect(other.getAttribute("aria-label")).toContain("SYNTHETIC_CANDIDATE_1");
    expect(owner.textContent).toContain("OWNER_PERSONAL_MEETING_NARRATIVE"); expect(owner.textContent).not.toContain("OTHER_NORMAL_NARRATIVE");
    expect(other.textContent).toContain("OTHER_NORMAL_NARRATIVE"); expect(other.textContent).not.toContain("OWNER_PERSONAL_MEETING_NARRATIVE");
    expect(other.textContent).not.toContain("STAFF_PRIVATE_RATIONALE"); expect(host.querySelector('[data-click-staff-rationale]')?.textContent).toContain("SYNTHETIC_CONCERN");
    expect(host.querySelector('[data-click-staff-rationale]')?.textContent).toContain("SYNTHETIC_SOURCE");
    expect(host.querySelector("textarea, input")).toBeNull();
  });
  it("opens profile or prepares the exact saved recommendation only through callbacks", async () => {
    await open(); expect(inspect).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled();
    await click("פתיחת פרופיל"); expect(profile).toHaveBeenCalledWith(81);
    await click("בדיקת הזוג"); expect(inspect).toHaveBeenCalledWith(mocks.items[0]);
    await click("הכנה לשליחה"); expect(prepare).toHaveBeenCalledOnce(); expect(prepare).toHaveBeenCalledWith(mocks.items[0]);
    expect(host.textContent).toContain("אינן שליחה ואינן נספרות"); expect(host.querySelector('a[href^="https:"]')).toBeNull();
  });
  it("disables unavailable preparation, but leaves pair inspection available", async () => {
    mocks.items = [fixture(1, { available: false, availabilityReason: "SYNTHETIC_CURRENT_CONNECTION" })]; await open();
    expect(button("הכנה לשליחה").disabled).toBe(true); expect(host.textContent).toContain("SYNTHETIC_CURRENT_CONNECTION");
    await click("הכנה לשליחה"); expect(prepare).not.toHaveBeenCalled();
    await click("בדיקת הזוג"); expect(inspect).toHaveBeenCalledWith(mocks.items[0]);
  });
  it.each(["pending", "fetching", "error", "placeholder"])("never allows preparation from cached items while %s", async state => {
    mocks.pending = state === "pending"; mocks.fetching = state === "fetching"; mocks.error = state === "error"; mocks.placeholder = state === "placeholder";
    await open(); expect(host.querySelector("article")).toBeNull(); expect(host.textContent).not.toContain("OWNER_PERSONAL_MEETING_NARRATIVE");
    expect(prepare).not.toHaveBeenCalled(); expect(host.querySelector(state === "error" ? '[role="alert"]' : '[role="status"]')).not.toBeNull();
  });
  it("refreshes read-only data on request", async () => {
    await open(); await click("רענון המלצות"); expect(mocks.refetch).toHaveBeenCalledOnce();
  });
  it("resets expansion when owner or staff changes and rejects another owner's late result", async () => {
    await open(); await render(8); expect(host.querySelector('[aria-controls]')?.getAttribute("aria-expanded")).toBe("false");
    await click("המלצות מערכת לקליק"); expect(host.querySelector("article")).toBeNull(); expect(host.textContent).not.toContain("SYNTHETIC_CANDIDATE_1");
    mocks.items = [fixture(1, { singleId: 8 })]; await render(8); expect(host.querySelectorAll("article")).toHaveLength(1);
    mocks.auth.user = { id: 102, role: "admin" }; await render(8); expect(host.querySelector('[aria-controls]')?.getAttribute("aria-expanded")).toBe("false");
  });
  it("uses responsive compact structure and actual photos without decorative assets", async () => {
    mocks.items = [fixture(1, { photoUrl: "/synthetic-candidate.webp" })]; await open();
    const row = host.querySelector("article")!; expect(row.className).toContain("min-w-0"); expect(row.querySelector(".flex-wrap")).not.toBeNull();
    expect(row.querySelector("img")?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(button("הכנה לשליחה").className).toContain("min-h-10");
    expect(host.querySelector("details summary")?.textContent).toContain("למה הומלץ ומה יישלח");
  });
});

describe("ordered recipient safety and pending preview", () => {
  const pending: PendingClickRecommendation = { id: "synthetic", singleId: 7, candidateSingleId: 81, expectedRevision: 4, ownerName: "SYNTHETIC_OWNER", candidateName: "SYNTHETIC_OTHER", clickNarrative: "OWNER_MEETING_DETAILS", otherNarrative: "OTHER_NORMAL", available: true, availabilityReason: null };
  it("accepts only the unchanged owner-A/candidate-B pair", () => {
    expect(matchesClickRecommendationPair(pending, 7, 81)).toBe(true);
    for (const [a, b] of [[81, 7], [7, 82], [8, 81], [null, 81], [7, null], [7, 7]]) expect(matchesClickRecommendationPair(pending, a, b)).toBe(false);
    expect(matchesClickRecommendationPair(null, 7, 81)).toBe(false);
  });
  it("renders the exact two read-only previews without staff rationale", async () => {
    await act(async () => root.render(createElement(ClickRecommendationNarratives, pending)));
    expect(host.querySelector('[data-click-owner-narrative]')?.textContent).toContain("OWNER_MEETING_DETAILS");
    expect(host.querySelector('[data-click-other-narrative]')?.textContent).toContain("OTHER_NORMAL");
    expect(host.querySelector('[data-click-other-narrative]')?.textContent).not.toContain("OWNER_MEETING_DETAILS");
    expect(host.querySelector("textarea, input, button")).toBeNull();
  });
});

describe("current-corpus provenance and parent-controlled embedded mode", () => {
  it("mounts visibly and queries immediately in embedded mode without a disclosure", async () => {
    await act(async () => root.render(createElement(ClickSystemRecommendations, {
      singleId: 7, embedded: true, onInspectPair: inspect, onPrepareForSend: prepare,
    })));
    expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(host.querySelector("[aria-expanded]")).toBeNull();
    expect(mocks.query.mock.calls.at(-1)![0]).toEqual({ singleId: 7, discover: true });
    expect(options().enabled).toBe(true);
  });
  it("still applies staff guards in embedded mode", async () => {
    mocks.auth.user = null;
    await act(async () => root.render(createElement(ClickSystemRecommendations, {
      singleId: 7, embedded: true, onInspectPair: inspect, onPrepareForSend: prepare,
    })));
    expect(mocks.query).not.toHaveBeenCalled(); expect(host.textContent).toBe("");
  });
  it("labels generated items unsaved and passes them unchanged for ordinary pair preparation", async () => {
    mocks.items = [fixture(6, { generated: true, revision: 0, mapRevision: 0, createdAt: 0, updatedAt: 0 })];
    await open();
    expect(host.textContent).toContain("מהמאגר הנוכחי · לא שמורה");
    expect(host.textContent).toContain("ללא גרסת המלצה שמורה");
    expect(host.textContent).toContain("אין מפת קליק תקינה זמינה");
    expect(host.textContent).not.toContain("גרסת המלצה 0");
    expect(button("הכנה לשליחה")).toBeUndefined();
    await click("הכנה לבדיקת זוג"); expect(prepare).toHaveBeenCalledWith(mocks.items[0]);
    expect(host.querySelector("details summary")?.textContent).toContain("טיוטות לעיון בלבד");
  });
  it("keeps unavailable generated future candidates visible and inspectable", async () => {
    mocks.items = [fixture(6, { generated: true, revision: 0, available: false, availabilityReason: "OWNER_BUSY" })];
    await open(); expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(button("הכנה לבדיקת זוג").disabled).toBe(true);
    await click("בדיקת הזוג"); expect(inspect).toHaveBeenCalledWith(mocks.items[0]);
    await click("הכנה לבדיקת זוג"); expect(prepare).not.toHaveBeenCalled();
  });
  it("never accepts a generated item as a pending saved recommendation context", () => {
    const pending = { ...fixture(1), generated: true, expectedRevision: 1, ownerName: "SYNTHETIC_OWNER" };
    expect(matchesClickRecommendationPair(pending, 7, 81)).toBe(false);
  });
  it("does not claim a meeting occurred in the common narrative heading", async () => {
    await open(); expect(host.querySelector("[data-click-owner-narrative]")?.textContent).toContain("אין בכך אישור שנערכה פגישה");
    expect(host.textContent).not.toContain("מבוסס על ההיכרות בפגישה");
  });
});

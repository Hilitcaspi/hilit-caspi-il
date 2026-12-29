// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ dashboard: null as any, pending: null as any, editor: null as any,
  refetch: vi.fn(async () => ({})), network: vi.fn(() => { throw new Error("Network forbidden"); }),
  mutate: vi.fn(() => { throw new Error("Unexpected mutation"); }),
}));
vi.mock("../client/src/components/ProfilePausePanel", () => ({ default: ({ email, token }: any) =>
  React.createElement("section", { "data-testid": "synthetic-pause-control", "data-owner": email, "data-proof": token }, "ניהול הפרופיל"),
}));
vi.mock("../client/src/components/ProfileEditForm", () => ({ default: (props: any) => {
  state.editor = props;
  return React.createElement("div", { "data-testid": "synthetic-profile-editor" },
    React.createElement("button", { onClick: props.onSubmitted }, "השלמה סינתטית"));
} }));
vi.mock("../client/src/components/DatabaseExpectations", () => ({ default: () => null }));
vi.mock("../client/src/components/LiveVoucherCard", () => ({ default: () => null }));
vi.mock("../client/src/components/PersonalMatchmakingMemberOffer", () => ({ default: () => null }));
vi.mock("../client/src/components/EssentialEmailOptIn", () => ({ default: () => null }));
vi.mock("../client/src/components/GrowWallet", () => ({ default: () => null }));
vi.mock("../client/src/components/AnonymousBoostSilhouette", () => ({ default: () => null }));
vi.mock("../client/src/components/PlusCycleProgressCard", () => ({ PlusCycleProgressCard: () => null }));
vi.mock("framer-motion", () => ({ motion: { div: ({ children, initial, animate, exit, ...props }: any) => React.createElement("div", props, children) }, AnimatePresence: ({ children }: any) => children }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("../client/src/lib/trpc", () => {
  const op = () => ({ useQuery: () => ({ data: null, isLoading: false, error: null }), useMutation: () => ({ mutate: state.mutate, isPending: false }) });
  return { trpc: {
    singles: { getDashboard: { useQuery: () => ({ data: state.dashboard, isLoading: false, error: null }) }, markReviewInterest: op() },
    plusPilot: { getMyStatus: op(), updateSocialExposureConsent: op(), requestCancellation: op() },
    profileUpdates: { getMyPending: { useQuery: () => ({ data: state.pending, isLoading: false, error: null, refetch: state.refetch }) } },
    matchmaking: { returnToPool: op() },
    matchBoost: { getMyStatus: op(), joinPool: op(), leavePool: op(), redeemPaidCredit: op(), redeemPlusBoost: op(), refreshOptions: op() },
    useUtils: () => ({ singles: { getDashboard: { invalidate: vi.fn() } }, matchBoost: { getMyStatus: { invalidate: vi.fn() } } }),
  } };
});
import UserDashboard from "../client/src/pages/UserDashboard";
const credentials = { email: "synthetic@example.test", token: "synthetic-dashboard-token" };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("fetch", state.network);
  window.history.replaceState(null, "", `/my-profile?email=${encodeURIComponent(credentials.email)}&token=${credentials.token}`);
  state.pending = null; state.editor = null;
  state.dashboard = { profile: { id: 800001, firstName: "בדיקה", email: credentials.email, gender: "male", isActive: true, isPaid: true, photoUrl: "https://synthetic.invalid/photo.png", height: 180, education: "bachelor", religiosity: "datlash", occupation: "בדיקות", about: "דמה", maritalStatus: "single", wantsKids: "open" },
    matches: [], reviewCandidates: [1, 2, 3].map(id => ({ candidateRef: `rr1_${String(id).padStart(43, "a")}`, kind: "initial", potentialLabel: "פוטנציאל לפי השאלונים", interested: false, interestAt: null })),
    reviewState: { reason: "available" }, dnaResult: null, hasCompletedQuestionnaire: true, questionnaireToken: credentials.token,
  };
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); expect(state.network).not.toHaveBeenCalled(); expect(state.mutate).not.toHaveBeenCalled(); });
const render = async () => { await act(async () => root.render(createElement(UserDashboard))); };
const click = async (selector: string) => { const button = host.querySelector<HTMLButtonElement>(selector); expect(button, selector).not.toBeNull(); await act(async () => button!.click()); };

describe("personal dashboard parent controls integration", () => {
  it("shows three anonymous initial options on the default profile tab", async () => {
    await render(); expect(host.querySelector('[data-testid="dashboard-tab-profile"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelectorAll('[data-testid="initial-review-candidate"]')).toHaveLength(3);
    expect(host.querySelector('[data-testid="open-matches-from-profile"]')).not.toBeNull();
  });
  it.each(["profile", "matches", "dna"])("keeps exactly one owner-bound pause control outside the %s tab", async tab => {
    await render(); await click(`[data-testid="dashboard-tab-${tab}"]`);
    const controls = host.querySelectorAll('[data-testid="synthetic-pause-control"]'); expect(controls).toHaveLength(1);
    expect(controls[0].getAttribute("data-owner")).toBe(credentials.email); expect(controls[0].getAttribute("data-proof")).toBe(credentials.token);
    expect(controls[0].closest('[data-testid="sent-proposals"]')).toBeNull();
  });
  it("opens the sent proposals and unchanged Boost introduction from the profile CTA", async () => {
    await render(); await click('[data-testid="open-matches-from-profile"]');
    expect(host.querySelector('[data-testid="dashboard-tab-matches"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("אפשרויות Boost לבחירה עצמאית");
    expect(host.querySelectorAll('[data-testid="initial-review-candidate"]')).toHaveLength(3);
  });
  it("does not describe an inactive completed profile as waiting for a questionnaire", async () => {
    state.dashboard.profile.isActive = false; await render(); expect(host.textContent).toContain("הפרופיל שלך אינו פעיל כרגע");
    expect(host.textContent).not.toContain("ממתין/ה להשלמת");
  });
  it("keeps editing available when a request is pending and supplies that same persisted draft", async () => {
    state.pending = { id: 800099, changesJson: '{"city":"חיפה"}', pendingPhotoUrl: null, status: "pending" };
    await render(); expect(host.querySelector('[data-testid="profile-update-pending"]')).not.toBeNull();
    expect(host.textContent).not.toContain("24 שעות"); await click('[data-testid="open-profile-editor"]');
    expect(host.querySelector('[data-testid="synthetic-profile-editor"]')).not.toBeNull(); expect(state.editor.pendingRequest).toEqual(state.pending);
  });
  it("keeps a fresh submitted banner and allows reopening instead of a terminal early return", async () => {
    await render(); await click('[data-testid="open-profile-editor"]'); await click('[data-testid="synthetic-profile-editor"] button');
    expect(host.querySelector('[data-testid="synthetic-profile-editor"]')).toBeNull(); expect(host.querySelector('[data-testid="profile-update-pending"]')).not.toBeNull();
    expect(state.refetch).toHaveBeenCalledTimes(1); await click('[data-testid="open-profile-editor"]'); expect(host.querySelector('[data-testid="synthetic-profile-editor"]')).not.toBeNull();
  });
});

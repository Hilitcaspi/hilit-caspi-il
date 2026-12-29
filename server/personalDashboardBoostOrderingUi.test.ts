// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  dashboard: null as any,
  boost: null as any,
  mutate: vi.fn(() => { throw new Error("Mutations forbidden in synthetic ordering tests"); }),
  network: vi.fn(() => { throw new Error("Network forbidden in synthetic ordering tests"); }),
  wallet: vi.fn(),
  scroll: vi.fn(),
}));
vi.mock("../client/src/components/ProfileEditForm", () => ({ default: () => null }));
vi.mock("../client/src/components/ProfilePausePanel", () => ({ default: () => null }));
vi.mock("../client/src/components/DatabaseExpectations", () => ({ default: () => null }));
vi.mock("../client/src/components/LiveVoucherCard", () => ({ default: () => null }));
vi.mock("../client/src/components/PlusCycleProgressCard", () => ({ PlusCycleProgressCard: () => null }));
vi.mock("../client/src/components/PersonalMatchmakingMemberOffer", () => ({ default: () => null }));
vi.mock("../client/src/components/EssentialEmailOptIn", () => ({ default: () => null }));
vi.mock("../client/src/components/AnonymousBoostSilhouette", () => ({ default: () => null }));
vi.mock("../client/src/components/GrowWallet", () => ({ default: (props: any) => {
  mock.wallet(props);
  return React.createElement("div", { "data-synthetic-wallet": props.boostMatchId }, props.buttonLabel);
} }));
vi.mock("framer-motion", () => ({
  motion: { div: ({ initial, animate, exit, children, ...props }: any) => React.createElement("div", props, children) },
  AnimatePresence: ({ children }: any) => children,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("../client/src/lib/trpc", () => {
  const operation = () => ({
    useQuery: () => ({ data: null, isLoading: false, error: null }),
    useMutation: () => ({ mutate: mock.mutate, isPending: false }),
  });
  return { trpc: {
    singles: {
      getDashboard: { useQuery: () => ({ data: mock.dashboard, isLoading: false, error: null }) },
      markReviewInterest: operation(),
    },
    matchmaking: { returnToPool: operation() },
    matchBoost: {
      getMyStatus: { useQuery: () => ({ data: mock.boost, isLoading: false, isError: false }) },
      joinPool: operation(), leavePool: operation(), redeemPaidCredit: operation(),
      redeemPlusBoost: operation(), refreshOptions: operation(),
    },
    plusPilot: { getMyStatus: operation(), updateSocialExposureConsent: operation(), requestCancellation: operation() },
    profileUpdates: { getMyPending: operation() },
    useUtils: () => ({
      singles: { getDashboard: { invalidate: vi.fn() } },
      matchBoost: { getMyStatus: { invalidate: vi.fn() } },
    }),
  } };
});
import UserDashboard from "../client/src/pages/UserDashboard";

const NOW = Date.UTC(2026, 11, 19, 9);
const credentials = { email: "synthetic@example.test", token: "synthetic-dashboard-token" };
const sent = (matchId: number, extra: any = {}) => ({
  matchId, status: "expired", proposalSent: true, score: 84,
  proposedAt: NOW - (72 + matchId) * 3600000, approvalExpiresAt: NOW - 3600000,
  returnedToPoolAt: null, matchDetailStatus: null, myResponse: "yes", myConsent: true,
  theirConsent: false, contactRevealed: false,
  other: { firstName: `היסטוריה ${matchId}`, age: 40, city: "בדיקה" }, ...extra,
});
const review = (matchId: number) => ({
  candidateRef: `rr1_${String(matchId).padStart(43, "a")}`, kind: "initial", potentialLabel: "פוטנציאל לפי השאלונים",
  interested: false, interestAt: null,
});
let host: HTMLDivElement;
let root: Root;
let originalScroll: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", mock.network);
  originalScroll = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: function(this: Element, options: ScrollIntoViewOptions) { mock.scroll(this, options); },
  });
  window.history.replaceState(null, "", `/my-profile?email=${encodeURIComponent(credentials.email)}&token=${credentials.token}&tab=matches`);
  mock.dashboard = {
    profile: { firstName: "בדיקה", email: credentials.email, gender: "male", isPaid: true, isActive: true },
    matches: Array.from({ length: 15 }, (_, i) => sent(i + 1)).reverse(),
    reviewCandidates: [review(21), review(22)], reviewState: { reason: "available" },
    dnaResult: null, hasCompletedQuestionnaire: true, questionnaireToken: credentials.token,
  };
  mock.boost = {
    membership: { active: true }, profileReady: true, blockers: [], eligible: true,
    candidateCount: 6, creditAvailable: false, plusActive: false, plusBenefitAvailable: false,
    openRequest: null,
    options: Array.from({ length: 6 }, (_, i) => ({ matchId: 401 + i, card: {
      score: 80 + i, age: 40, region: "אזור בדיקה", reasons: ["חיבור סינתטי"],
      disclosure: "בדיקה אנונימית", participationReason: "הסכמה סינתטית",
    } })),
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  if (originalScroll) Object.defineProperty(Element.prototype, "scrollIntoView", originalScroll);
  else Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(mock.network).not.toHaveBeenCalled();
  expect(mock.mutate).not.toHaveBeenCalled();
});
async function render() {
  await act(async () => root.render(createElement(UserDashboard)));
}
function element(selector: string): Element {
  const result = host.querySelector(selector);
  expect(result, selector).not.toBeNull();
  return result!;
}
function before(first: Element, second: Element) {
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe("personal dashboard Boost visibility and exact deeplink: mounted React renderer", () => {
  it("keeps active proposals and two review options first, then Boost, then all 15 SENT history cards", async () => {
    mock.dashboard.matches.push(sent(99, {
      status: "proposed", approvalExpiresAt: NOW + 3600000, other: { firstName: "הצעה פעילה" },
    }));
    mock.dashboard.matches.push(sent(100, {
      status: "pending", proposalSent: false, other: { firstName: "טיוטה פרטית" },
    }));
    await render();
    const active = element('[data-testid="active-sent-proposals"]');
    const initial = element("#initial-review-candidates");
    const boost = element("#boost-card");
    const history = element('[data-testid="sent-proposals-history"]');
    before(active, initial);
    before(initial, boost);
    before(boost, history);
    expect(active.textContent).toContain("הצעה פעילה");
    expect(initial.querySelectorAll("[data-review-candidate]")).toHaveLength(2);
    expect(history.querySelectorAll('[data-testid="historical-match-partner"]')).toHaveLength(15);
    expect(history.querySelector("h2")?.textContent).toBe("היסטוריית ההתאמות · 15");
    const names = [...history.querySelectorAll("h4")].map(node => node.textContent);
    expect(names).toEqual(Array.from({ length: 15 }, (_, i) => `היסטוריה ${i + 1}`));
    expect(host.textContent).toContain("הצעות שנשלחו (16)");
    expect(host.textContent).not.toContain("טיוטה פרטית");
    const introduction = [...host.querySelectorAll("p")].find(node => node.textContent === "אפשרויות Boost לבחירה עצמאית");
    expect(introduction).toBeDefined();
    before(initial, introduction!);
    before(introduction!, boost);
    expect(boost.querySelectorAll("details[id^='boost-option-']")).toHaveLength(6);
    expect(mock.wallet).toHaveBeenCalledWith(expect.objectContaining({
      product: "match_boost", boostMatchId: 402, personalToken: credentials.token,
      buttonLabel: "שליחת Boost | 19.90 ₪", termsPath: "/terms/match-boost",
      onSuccess: expect.any(Function), onFailure: expect.any(Function),
    }));
  });

  it.each(["tab=matches", "tab=boost", "focus=boost"])("preserves %s and opens/scrolls only the exact requested Boost card", async navigation => {
    window.history.replaceState(null, "", `/my-profile?email=${encodeURIComponent(credentials.email)}&token=${credentials.token}&${navigation}&boostMatch=402#boost-card`);
    await render();
    expect(element('[data-testid="dashboard-tab-matches"]').getAttribute("aria-pressed")).toBe("true");
    const exact = element("#boost-option-402") as HTMLDetailsElement;
    expect(exact.open).toBe(true);
    expect([...host.querySelectorAll<HTMLDetailsElement>("details[id^='boost-option-']")].filter(card => card.open)).toEqual([exact]);
    await act(async () => { vi.advanceTimersByTime(80); });
    expect(mock.scroll).toHaveBeenCalledTimes(1);
    expect(mock.scroll).toHaveBeenCalledWith(exact, { behavior: "smooth", block: "center" });
    before(element("#initial-review-candidates"), element("#boost-card"));
    before(element("#boost-card"), element('[data-testid="sent-proposals-history"]'));
  });

  it("preserves the Boost anchor fallback when the exact requested option is no longer available", async () => {
    window.history.replaceState(null, "", `/my-profile?email=${encodeURIComponent(credentials.email)}&token=${credentials.token}&tab=matches&boostMatch=999#boost-card`);
    await render();
    expect(host.querySelector("#boost-option-999")).toBeNull();
    expect(host.querySelectorAll("details[id^='boost-option-'][open]")).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(80); });
    expect(mock.scroll).toHaveBeenCalledTimes(1);
    expect(mock.scroll).toHaveBeenCalledWith(element("#boost-card"), { behavior: "smooth", block: "center" });
    expect(element('a[href="#boost-card"]').textContent).toBe("אפשרויות Boost");
  });
});

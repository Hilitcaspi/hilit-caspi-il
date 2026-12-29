import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  dashboard: null as any,
  mutate: vi.fn(),
  invalidate: vi.fn(),
  options: null as any,
  pending: false,
  variables: undefined as any,
  hooks: null as null | { values: any[]; cursor: number },
}));
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useRef: (initial: any) => {
      if (!mock.hooks) return actual.useRef(initial);
      const index = mock.hooks.cursor++;
      if (!(index in mock.hooks.values)) mock.hooks.values[index] = { current: initial };
      return mock.hooks.values[index];
    },
    useState: (initial: any) => {
      if (!mock.hooks) return actual.useState(initial);
      const hooks = mock.hooks;
      const index = hooks.cursor++;
      if (!(index in hooks.values)) hooks.values[index] = typeof initial === "function" ? initial() : initial;
      return [hooks.values[index], (value: any) => {
        hooks.values[index] = typeof value === "function" ? value(hooks.values[index]) : value;
      }];
    },
  };
});
vi.mock("../client/src/components/ProfilePausePanel", () => ({ default: () => null }));
vi.mock("../client/src/components/ProfileEditForm", () => ({ default: () => null }));
vi.mock("../client/src/components/DatabaseExpectations", () => ({ default: () => null }));
vi.mock("../client/src/components/LiveVoucherCard", () => ({ default: () => null }));
vi.mock("../client/src/components/PlusCycleProgressCard", () => ({ PlusCycleProgressCard: () => null }));
vi.mock("../client/src/components/PersonalMatchmakingMemberOffer", () => ({ default: () => null }));
vi.mock("../client/src/components/EssentialEmailOptIn", () => ({ default: () => null }));
vi.mock("../client/src/components/GrowWallet", () => ({ default: () => null }));
vi.mock("../client/src/components/AnonymousBoostSilhouette", () => ({ default: () => null }));
vi.mock("framer-motion", () => ({ motion: { div: ({ children }: any) => React.createElement("div", null, children) }, AnimatePresence: ({ children }: any) => children }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("../client/src/lib/trpc", () => {
  const operation = () => ({ useQuery: () => ({ data: null, isLoading: false, error: null }), useMutation: () => ({ mutate: vi.fn(), isPending: false }) });
  return { trpc: {
    singles: {
      getDashboard: { useQuery: () => ({ data: mock.dashboard, isLoading: false, error: null }) },
      markReviewInterest: { useMutation: (options: any) => {
        mock.options = options;
        return { mutate: mock.mutate, isPending: mock.pending, variables: mock.variables };
      } },
    },
    matchmaking: { returnToPool: operation() },
    matchBoost: { getMyStatus: operation(), joinPool: operation(), leavePool: operation(), redeemPaidCredit: operation(), redeemPlusBoost: operation(), refreshOptions: operation() },
    plusPilot: { getMyStatus: operation(), updateSocialExposureConsent: operation(), requestCancellation: operation() },
    profileUpdates: { getMyPending: operation() },
    useUtils: () => ({ singles: { getDashboard: { invalidate: mock.invalidate } }, matchBoost: { getMyStatus: { invalidate: vi.fn() } } }),
  } };
});
import InitialReviewCandidates, { type InitialReviewCandidate, type InitialReviewState } from "../client/src/components/InitialReviewCandidates";
import UserDashboard from "../client/src/pages/UserDashboard";

const NOW = Date.UTC(2026, 11, 11, 11);
const credentials = { email: "synthetic@example.test", token: "synthetic-dashboard-token" };
const candidateRef = (id: number) => `rr1_${String(id).padStart(43, "x")}`;
const candidate = (id = 21, extra: any = {}): InitialReviewCandidate => ({ candidateRef: candidateRef(id), kind: "initial", potentialLabel: "פוטנציאל לפי השאלונים", interested: false, interestAt: null, ...extra });
const props = (candidates = [candidate()], reason: InitialReviewState["reason"] = "available") => ({ ...credentials, candidates, reviewState: { reason } });
const html = (candidates = [candidate()], reason: InitialReviewState["reason"] = "available") => renderToStaticMarkup(React.createElement(InitialReviewCandidates, props(candidates, reason)));
const sent = (extra: any = {}) => ({ matchId: 1, status: "expired", proposalSent: true, score: 84, proposedAt: NOW - 72 * 3600000, approvalExpiresAt: NOW - 3600000, returnedToPoolAt: null, matchDetailStatus: null, myResponse: "yes", myConsent: true, theirConsent: false, contactRevealed: false, other: { firstName: "הצעה שנשלחה", age: 40, city: "בדיקה" }, ...extra });
const dashboard = (matches: any[], reviewCandidates = [candidate()], reason: InitialReviewState["reason"] = "available") => ({ profile: { firstName: "בדיקה", email: credentials.email, gender: "male", isActive: true, isPaid: true }, matches, reviewCandidates, reviewState: { reason }, dnaResult: null, hasCompletedQuestionnaire: true, questionnaireToken: credentials.token });

// These tests invoke actual JSX event callbacks with hook slots, not a browser or mounted React lifecycle.
function find(node: any, predicate: (element: any) => boolean): any {
  if (!node || typeof node !== "object") return undefined;
  if (Array.isArray(node)) {
    for (const child of node) { const found = find(child, predicate); if (found) return found; }
  } else if (node.props) {
    if (predicate(node)) return node;
    return find(node.props.children, predicate);
  }
}
function harness(initialProps = props()) {
  mock.hooks = { values: [], cursor: 0 };
  return (nextProps = initialProps) => {
    mock.hooks!.cursor = 0;
    return InitialReviewCandidates(nextProps);
  };
}
const byTestId = (tree: any, id: string) => find(tree, element => element.props["data-testid"] === id);
const click = (tree: any, id = "mark-review-interest") => byTestId(tree, id).props.onClick();
const reviewSource = readFileSync(new URL("../client/src/components/InitialReviewCandidates.tsx", import.meta.url), "utf8");
const dashboardSource = readFileSync(new URL("../client/src/pages/UserDashboard.tsx", import.meta.url), "utf8");
function astNodes(source: string) {
  const nodes: ts.Node[] = [];
  const root = ts.createSourceFile("component.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const walk = (node: ts.Node) => { nodes.push(node); ts.forEachChild(node, walk); };
  walk(root);
  return { nodes, root };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  vi.stubGlobal("React", React);
  vi.stubGlobal("window", { location: { search: `?email=${encodeURIComponent(credentials.email)}&token=${credentials.token}&tab=matches` } });
  mock.dashboard = dashboard([]);
  mock.options = null; mock.pending = false; mock.variables = undefined; mock.hooks = null;
  mock.invalidate.mockResolvedValue(undefined);
});
afterEach(() => { mock.hooks = null; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("initial review candidates: actual static React markup", () => {
  it("renders only supplied options with the exact limitations and no score or identifying fields", () => {
    const markup = html([candidate(21, { other: { firstName: "PRIVATE NAME", phone: "0509999999" }, score: 80, singleBId: 876 }), candidate(22)]);
    expect(markup.match(/data-review-candidate=/g)).toHaveLength(2);
    expect(markup).toContain('data-initial-review-candidates="true"');
    expect(markup).toContain('data-review-state="available"');
    expect(markup).toContain("אפשרויות ראשוניות להיכרות");
    for (const text of ["אפשרות ראשונית · טרם אושרה לשליחה", "יש כאן אפשרויות ראשוניות שהמערכת מצאה לפי הפרופילים והשאלונים העדכניים", "הילית עוברת על האפשרויות ובודקת את ההתאמה והזמינות. רק אם תאשר שהאפשרות מתאימה, היא תשלח לך הצעה.", "לא כל אפשרות תישלח, ואין מועד שליחה קבוע.", "האפשרויות עשויות להשתנות לפני שליחה", "אשמח שהילית תשקול את האפשרות הזו", "סימון עניין בלבד, ללא תשלום. אינו מבטיח שליחה או קדימות."]) expect(markup).toContain(text);
    for (const privateText of ["PRIVATE NAME", "0509999999", "876", "80%", "tel:", "mailto:", "img", "הצד השני", "קדימות מובטחת"]) expect(markup).not.toContain(privateText);
    expect(mock.mutate).not.toHaveBeenCalled();
  });
  it.each(["available", "none", "profile_incomplete", "profile_paused", "unavailable", "active_proposal", "active_connection"] as const)("renders server empty state %s without deadline or invented other-person state", reason => {
    const markup = html([], reason);
    expect(markup).toContain(`data-review-state="${reason}"`);
    expect(markup).toContain('data-testid="initial-review-empty"');
    expect(markup).not.toContain('data-review-candidate=');
    expect(markup).not.toContain("תקבל עדכון בקרוב");
    expect(markup).not.toMatch(/הצד השני|תוך \d+|מחר|דייט מובטח|נשלח בקרוב/);
    if (reason === "active_proposal") expect(markup).toContain("יש לך הצעה פעילה. אפשר לבדוק אותה באזור ההצעות שנשלחו");
  });
  it("disables already persisted interest and displays backend-confirmed saved copy", () => {
    const markup = html([candidate(21, { interested: true, interestAt: NOW })]);
    expect(markup).toContain('data-interested="true"');
    expect(markup).toContain('disabled=""');
    expect(markup).toContain("העניין נשמר. השליחה נשארת באישור הילית.");
  });
});

describe("initial review interest: real component callbacks", () => {
  it("sends only credentials and candidateRef after a deliberate click, never optimistic success", () => {
    const render = harness();
    let tree = render();
    expect(mock.mutate).not.toHaveBeenCalled();
    expect(mock.options.retry).toBe(false);
    click(tree);
    expect(mock.mutate).toHaveBeenCalledTimes(1);
    expect(mock.mutate).toHaveBeenCalledWith({ ...credentials, candidateRef: candidateRef(21) });
    tree = render();
    expect(byTestId(tree, "review-interest-success")).toBeUndefined();
    expect(byTestId(tree, "mark-review-interest").props.disabled).toBe(false);
  });
  it("disables all new submissions while pending without marking either option interested", () => {
    mock.pending = true; mock.variables = { ...credentials, candidateRef: candidateRef(21) };
    const render = harness(props([candidate(21), candidate(22)]));
    const tree = render();
    expect(byTestId(tree, "mark-review-interest").props.disabled).toBe(true);
    expect(byTestId(tree, "mark-review-interest").props["aria-busy"]).toBe(true);
    click(tree);
    expect(mock.mutate).not.toHaveBeenCalled();
    expect(byTestId(tree, "review-interest-success")).toBeUndefined();
  });
  it("shows success only after the successful mutation callback and invalidates the current dashboard inputs", async () => {
    const render = harness(); click(render());
    await mock.options.onSuccess({ success: true, interested: true, interestAt: NOW }, { ...credentials, candidateRef: candidateRef(21) });
    const tree = render();
    expect(byTestId(tree, "review-interest-success").props.children).toBe("העניין נשמר. השליחה נשארת באישור הילית.");
    expect(byTestId(tree, "mark-review-interest").props.disabled).toBe(true);
    expect(mock.invalidate).toHaveBeenCalledTimes(1);
    expect(mock.invalidate).toHaveBeenCalledWith(credentials);
    click(tree);
    expect(mock.mutate).toHaveBeenCalledTimes(1);
  });
  it("keeps a normal error free of success and permits retry only through its explicit button", () => {
    const render = harness(); click(render());
    mock.options.onError({ message: "PRIVATE OTHER STATE", data: { code: "INTERNAL_SERVER_ERROR" } }, { ...credentials, candidateRef: candidateRef(21) });
    const tree = render();
    expect(byTestId(tree, "review-interest-success")).toBeUndefined();
    expect(byTestId(tree, "mark-review-interest")).toBeUndefined();
    expect(byTestId(tree, "review-interest-error").props.children).toBe("לא הצלחנו לשמור את העניין. אפשר לנסות שוב.");
    expect(renderToStaticMarkup(tree)).not.toContain("PRIVATE OTHER STATE");
    expect(mock.mutate).toHaveBeenCalledTimes(1);
    expect(mock.invalidate).not.toHaveBeenCalled();
    click(tree, "retry-review-interest");
    expect(mock.mutate).toHaveBeenCalledTimes(2);
    expect(byTestId(render(), "review-interest-error")).toBeUndefined();
    expect(byTestId(render(), "review-interest-success")).toBeUndefined();
  });
  it.each(["CONFLICT", "NOT_FOUND", "PRECONDITION_FAILED"])("refreshes stale %s without auto-retry or success, then displays fresh candidates", code => {
    const render = harness(); click(render());
    mock.options.onError({ message: "PRIVATE OTHER STATE", data: { code } }, { ...credentials, candidateRef: candidateRef(21) });
    const tree = render(props([candidate(22)]));
    expect(byTestId(tree, "review-interest-stale").props.children).toContain("האפשרות התעדכנה ונרענן את הנתונים");
    expect(byTestId(tree, "review-interest-success")).toBeUndefined();
    expect(byTestId(tree, "initial-review-candidate").props["data-review-candidate"]).toBe(candidateRef(22));
    expect(mock.invalidate).toHaveBeenCalledTimes(1);
    expect(mock.invalidate).toHaveBeenCalledWith(credentials);
    expect(mock.mutate).toHaveBeenCalledTimes(1);
    expect(renderToStaticMarkup(tree)).not.toContain("PRIVATE OTHER STATE");
  });
  it("does not submit already interested candidates even if a callback is invoked directly", () => {
    const render = harness(props([candidate(21, { interested: true })]));
    click(render()); expect(mock.mutate).not.toHaveBeenCalled();
  });
});

describe("dashboard integration: actual static React markup", () => {
  it("counts sent proposals only, uses only backend review options, and preserves all 15 sent history rows", () => {
    const history = Array.from({ length: 15 }, (_, i) => sent({ matchId: i + 1, proposedAt: NOW - (72 + i) * 3600000, other: { firstName: `היסטוריה ${i}` } }));
    const draft = sent({ matchId: 91, status: "pending", proposalSent: false, score: 95, other: { firstName: "טיוטה פרטית" } });
    mock.dashboard = dashboard([...history, draft], [candidate(21), candidate(22)]);
    const markup = renderToStaticMarkup(React.createElement(UserDashboard));
    expect(markup).toContain("הצעות שנשלחו (15)");
    expect(markup).not.toContain("הצעות שנשלחו (16)");
    expect(markup.match(/historical-match-partner/g)).toHaveLength(15);
    expect(markup).toContain("היסטוריית ההתאמות · 15");
    expect(markup.match(/data-review-candidate=/g)).toHaveLength(2);
    expect(markup).toContain("היסטוריה 14");
    expect(markup).not.toContain("טיוטה פרטית");
    expect(markup).not.toContain('data-review-candidate="91"');
    expect(markup.indexOf("היסטוריה 0")).toBeLessThan(markup.indexOf("היסטוריה 14"));
  });
  it("keeps an active own proposal ahead of review and Boost without draft cards or counterpart decisions", () => {
    mock.dashboard = dashboard([sent({ status: "proposed", approvalExpiresAt: NOW + 3600000 })], [], "active_proposal");
    const markup = renderToStaticMarkup(React.createElement(UserDashboard));
    expect(markup).toContain('data-testid="active-sent-proposals"');
    expect(markup.indexOf('data-testid="active-sent-proposals"')).toBeLessThan(markup.indexOf('data-initial-review-candidates="true"'));
    expect(markup.indexOf('data-initial-review-candidates="true"')).toBeLessThan(markup.indexOf("אפשרויות Boost לבחירה עצמאית</p>"));
    expect(markup).not.toContain('data-review-candidate=');
    expect(markup).not.toMatch(/הצד השני (?:אישר|דחה)/);
  });
  it("does not treat a scheduler-lagged expired own proposal as active", () => {
    mock.dashboard = dashboard([sent({ status: "proposed", approvalExpiresAt: NOW - 1000 })], [], "none");
    const markup = renderToStaticMarkup(React.createElement(UserDashboard));
    expect(markup).not.toContain('data-testid="active-sent-proposals"');
    expect(markup).toContain('data-testid="sent-proposals-history"');
    expect(markup).toContain("חלון האישור של ההצעה הסתיים");
    expect(markup).toContain("התשובה שלך: אישרת את ההצעה");
  });
});

describe("review UI TypeScript AST contracts", () => {
  it("has exactly the interest-only mutation, without approval, sending, purchase, consent or notification procedures", () => {
    const { nodes, root } = astNodes(reviewSource);
    const mutations = nodes.filter(ts.isCallExpression).filter(node => node.expression.getText(root).endsWith(".useMutation"));
    expect(mutations.map(node => node.expression.getText(root))).toEqual(["trpc.singles.markReviewInterest.useMutation"]);
    const submissions = nodes.filter(ts.isCallExpression).filter(node => node.expression.getText(root).endsWith(".mutate"));
    expect(submissions).toHaveLength(1);
    const payload = submissions[0].arguments[0] as ts.ObjectLiteralExpression;
    expect(payload.properties.map(property => property.name?.getText(root))).toEqual(["email", "token", "candidateRef"]);
    expect(reviewSource).not.toMatch(/approveMatch|createAndSend|GrowWallet|markConsent|sendEmail|sendSms|joinPool|redeemCredit|redeemPlus|notifications/);
  });
  it("maps the direct backend candidates without fallback scoring, ranking, hidden totals or profile properties", () => {
    const { nodes, root } = astNodes(reviewSource);
    const candidateAccess = nodes.filter(ts.isPropertyAccessExpression).filter(node => node.expression.getText(root) === "candidate").map(node => node.name.text);
    expect([...new Set(candidateAccess)].sort()).toEqual(["candidateRef", "interested", "potentialLabel"]);
    expect(reviewSource).toContain("candidates.map((candidate, index) =>");
    expect(dashboardSource).toContain("candidates={reviewCandidates} reviewState={reviewState}");
    expect(dashboardSource).not.toMatch(/allPendingMatches|preferredPendingMatches|pendingMatches|myMatches\.length|>= 65/);
    expect(reviewSource).not.toMatch(/\.score|\.sort\(|\.slice\(|totalCandidates|hiddenCount/);
  });
  it("provides keyboard focus and minimum 44px review and retry buttons", () => {
    const { nodes, root } = astNodes(reviewSource);
    const buttons = nodes.filter(ts.isJsxOpeningElement).filter(node => node.tagName.getText(root) === "button");
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      const attributes = button.attributes.getText(root);
      expect(attributes).toContain("min-h-11");
      expect(attributes).toContain("focus-visible:ring-2");
      expect(attributes).toContain("disabled=");
      expect(attributes).toContain('type="button"');
    }
  });
});

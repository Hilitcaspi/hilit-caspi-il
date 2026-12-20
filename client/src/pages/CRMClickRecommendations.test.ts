import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { matchesClickRecommendationPair } from "../components/ClickSystemRecommendations";

// Extract and execute the real CRM callbacks with synthetic state and external
// side effects isolated. This avoids mounting unrelated CRM services or a DB.
const source = ts.createSourceFile("CRMMatchmaking.tsx", readFileSync(resolve(process.cwd(), "client/src/pages/CRMMatchmaking.tsx"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function nodes(node: ts.Node, predicate: (node: ts.Node) => boolean): ts.Node[] {
  const result: ts.Node[] = [];
  const visit = (child: ts.Node) => { if (predicate(child)) result.push(child); ts.forEachChild(child, visit); };
  visit(node); return result;
}
function initializer(name: string): ts.Expression {
  const declaration = nodes(source, node => ts.isVariableDeclaration(node) && node.name.getText(source) === name)[0] as ts.VariableDeclaration;
  expect(declaration, name).toBeTruthy(); return declaration.initializer!;
}
function jsxAttribute(name: string): ts.Expression {
  const attribute = nodes(source, node => ts.isJsxAttribute(node) && node.name.getText(source) === name)[0] as ts.JsxAttribute;
  expect(attribute, name).toBeTruthy(); return (attribute.initializer as ts.JsxExpression).expression!;
}
function callback(expression: ts.Expression, scope: Record<string, unknown>) {
  const code = ts.transpileModule(`const handler = ${expression.getText(source)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  return new Function(...Object.keys(scope), `${code}\nreturn handler;`)(...Object.values(scope));
}
const recommendation = {
  id: "synthetic-recommendation", singleId: 7, candidateSingleId: 81, candidateName: "SYNTHETIC_OTHER",
  rank: 1, revision: 4, status: "recommended", available: true, availabilityReason: null,
  clickNarrative: "OWNER_MEETING_DETAILS", otherNarrative: "OTHER_NORMAL", staffRationale: "STAFF_ONLY",
};
const pending = { ...recommendation, expectedRevision: 4, ownerName: "SYNTHETIC_OWNER" };
function stateScope() {
  const state: Record<string, unknown> = { pendingClickRecommendation: pending, compatResult: { old: true } };
  const sequence: string[] = [];
  const scope: Record<string, any> = {
    manualPairRef: { current: { idA: 20, idB: 7 } }, manualPreviewGeneration: { current: 5 },
    compatPairEdited: { current: false }, compatInitialSource: { current: 7 },
    toast: { error: vi.fn() }, window: { scrollTo: vi.fn(), setTimeout: vi.fn() },
    checkCompatMutation: { mutate: vi.fn(() => { throw new Error("No check on preparation"); }) },
    createAndSendMatch: { mutate: vi.fn(() => { throw new Error("No send on preparation"); }) },
    approveMatch: { mutate: vi.fn(() => { throw new Error("No approval on preparation"); }) },
    setTimeout: vi.fn(),
    clickNavigationId: (id: number) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647 ? id : null,
    profileById: new Map([[7, { id: 7, isPersonalMatchmaking: true }], [81, { id: 81 }]]),
  };
  for (const name of ["CompatPersonA", "CompatPersonB", "CompatSearchA", "CompatSearchB", "CompatDropdownA", "CompatDropdownB", "CompatResult", "CompatNarrativeLoading", "PendingClickRecommendation", "ActiveTab", "ClickPairOwnerId", "UnmatchedView", "ClickFocusedOwnerId", "ClickCandidateProfile"]) {
    const key = name.charAt(0).toLowerCase() + name.slice(1);
    scope[`set${name}`] = vi.fn((value: unknown) => { sequence.push(name); state[key] = value; });
  }
  return { state, scope, sequence };
}

describe("actual CRM recommendation pair preparation", () => {
  it("sets owner A and candidate B atomically, clears old check and never checks, writes, counts, or sends", () => {
    const { scope, state } = stateScope(); callback(initializer("openClickRecommendationPair"), scope)(7, "SYNTHETIC_OWNER", recommendation, true);
    expect(scope.manualPairRef.current).toEqual({ idA: 7, idB: 81 }); expect(scope.manualPreviewGeneration.current).toBe(6);
    expect(state).toMatchObject({ compatPersonA: 7, compatPersonB: 81, compatResult: null, compatNarrativeLoading: false, activeTab: "unmatched", unmatchedView: "personalMatchmaking", clickPairOwnerId: 7, compatSearchA: "", compatSearchB: "", compatDropdownA: false, compatDropdownB: false });
    expect(state.pendingClickRecommendation).toEqual({ id: recommendation.id, expectedRevision: 4, singleId: 7, candidateSingleId: 81, candidateName: "SYNTHETIC_OTHER", ownerName: "SYNTHETIC_OWNER", clickNarrative: "OWNER_MEETING_DETAILS", otherNarrative: "OTHER_NORMAL", available: true, availabilityReason: null });
    expect(scope.compatInitialSource.current).toBeNull(); expect(scope.compatPairEdited.current).toBe(true);
    expect(scope.checkCompatMutation.mutate).not.toHaveBeenCalled(); expect(scope.createAndSendMatch.mutate).not.toHaveBeenCalled(); expect(scope.approveMatch.mutate).not.toHaveBeenCalled();
    const calls = nodes(initializer("openClickRecommendationPair"), ts.isCallExpression).map(node => node.getText(source));
    expect(calls.some(text => /\.(?:mutate|mutateAsync|fetch|invalidate)\(/.test(text))).toBe(false);
  });
  it("pair inspection prepares the pair but does not attach recipient narratives or send intent", () => {
    const { scope, state } = stateScope(); callback(initializer("openClickRecommendationPair"), scope)(7, "SYNTHETIC_OWNER", { ...recommendation, available: false }, false);
    expect(state.pendingClickRecommendation).toBeNull(); expect(state.compatPersonA).toBe(7); expect(state.compatPersonB).toBe(81); expect(state.activeTab).toBe("unmatched");
    expect(state.unmatchedView).toBe("personalMatchmaking"); expect(state.clickPairOwnerId).toBe(7);
  });
  it("prepares a live generated option only as an ordinary pair, without a saved-send context", () => {
    const { scope, state } = stateScope();
    callback(initializer("openClickRecommendationPair"), scope)(7, "SYNTHETIC_OWNER", { ...recommendation, generated: true, revision: 0 }, true);
    expect(state.pendingClickRecommendation).toBeNull();
    expect(scope.manualPairRef.current).toEqual({ idA: 7, idB: 81 });
    expect(state).toMatchObject({ activeTab: "unmatched", unmatchedView: "personalMatchmaking", clickPairOwnerId: 7 });
    expect(scope.createAndSendMatch.mutate).not.toHaveBeenCalled();
  });
  it.each([
    ["compatibility", "over14", null, true],
    ["unmatched", "personalMatchmaking", 7, true],
    ["unmatched", "personalMatchmaking", null, false],
    ["unmatched", "over14", 7, false],
    ["matches", "personalMatchmaking", 7, false],
  ])("loads full recipient phones only in an open pair workspace: %s/%s/%s", (activeTab, unmatchedView, clickPairOwnerId, expected) => {
    expect(callback(initializer("isCompatibilityWorkspaceActive"), { activeTab, unmatchedView, clickPairOwnerId })).toBe(expected);
  });
  it.each([
    [true, "personalMatchmaking", false], [false, "personalMatchmaking", false],
    [true, "over14", true], [false, "over14", false], [true, "nonresponse", false],
  ])("keeps Click workspace mounted during background refresh: %s/%s", (unmatchedFetching, unmatchedView, expected) => {
    expect(callback(initializer("unmatchedQueueIsRefreshing"), { unmatchedFetching, unmatchedView })).toBe(expected);
  });
  it.each([
    { singleId: 8 }, { candidateSingleId: 7 }, { status: "archived" }, { available: false, availabilityReason: "SYNTHETIC_BUSY" },
  ])("rejects invalid or unavailable preparation before changing any selection: %s", override => {
    const { scope, state } = stateScope(); callback(initializer("openClickRecommendationPair"), scope)(7, "SYNTHETIC_OWNER", { ...recommendation, ...override }, true);
    expect(scope.toast.error).toHaveBeenCalledOnce(); expect(scope.setCompatPersonA).not.toHaveBeenCalled(); expect(scope.setCompatPersonB).not.toHaveBeenCalled(); expect(state.pendingClickRecommendation).toBe(pending);
  });
  it.each([["A", "selectCompatPersonA", 8], ["B", "selectCompatPersonB", 82]] as const)("clears recommendation immediately when person %s changes, including clear-selection", (person, name, nextId) => {
    for (const id of [nextId, null]) {
      const { scope, state } = stateScope(); scope.manualPairRef.current = { idA: 7, idB: 81 };
      callback(initializer(name), scope)(id); expect(state.pendingClickRecommendation).toBeNull(); expect(state.compatResult).toBeNull();
      expect(scope.manualPairRef.current[person === "A" ? "idA" : "idB"]).toBe(id); expect(scope.manualPreviewGeneration.current).toBe(6);
    }
  });
});

function sendScope(overrides: Record<string, unknown> = {}) {
  return {
    matchIndexReady: true, isCurrentManualPreview: vi.fn(() => true), displayedCompatResult: { personA: { id: 7 }, personB: { id: 81 } },
    pendingClickRecommendation: pending, compatPersonA: 7, compatPersonB: 81, manualPairRef: { current: { idA: 7, idB: 81 } },
    matchesClickRecommendationPair, toast: { error: vi.fn() },
    createAndSendMatch: { mutate: vi.fn() }, approveMatch: { mutate: vi.fn() }, setCompatResult: vi.fn(),
    clickWorkspace: false, clickPairOwnerId: 7, ...overrides,
  };
}
describe("actual CRM explicit-send recommendation guard", () => {
  it.each([undefined, 501])("uses only recommendation id and revision, including existing pending match %s", matchId => {
    const scope = sendScope({ displayedCompatResult: { matchId, personA: { id: 7 }, personB: { id: 81 } } }); callback(jsxAttribute("onSendMatch"), scope)(true);
    expect(scope.createAndSendMatch.mutate).toHaveBeenCalledWith({ idA: 7, idB: 81, allowCriteriaOverride: true, clickRecommendation: { id: "synthetic-recommendation", expectedRevision: 4 } });
    expect(scope.approveMatch.mutate).not.toHaveBeenCalled();
    const payload = scope.createAndSendMatch.mutate.mock.calls[0][0]; expect(payload).not.toHaveProperty("hilitsNote"); expect(payload).not.toHaveProperty("clickNarrative"); expect(payload).not.toHaveProperty("otherNarrative"); expect(payload).not.toHaveProperty("staffRationale");
  });
  it.each([
    { matchIndexReady: false }, { isCurrentManualPreview: () => false }, { compatPersonA: 8 }, { compatPersonB: 82 },
    { compatPersonA: 81, compatPersonB: 7 }, { manualPairRef: { current: { idA: 81, idB: 7 } } },
    { pendingClickRecommendation: { ...pending, available: false } },
  ])("rejects stale, swapped, changed or unavailable pairs without fallback to a regular send: %s", override => {
    const scope = sendScope(override); callback(jsxAttribute("onSendMatch"), scope)();
    expect(scope.createAndSendMatch.mutate).not.toHaveBeenCalled(); expect(scope.approveMatch.mutate).not.toHaveBeenCalled(); expect(scope.toast.error).toHaveBeenCalledOnce();
  });
  it("rejects a pair belonging to another Click card even with a current preview", () => {
    const scope = sendScope({ clickWorkspace: true, clickPairOwnerId: 8 });
    callback(jsxAttribute("onSendMatch"), scope)();
    expect(scope.createAndSendMatch.mutate).not.toHaveBeenCalled();
    expect(scope.approveMatch.mutate).not.toHaveBeenCalled();
    expect(scope.toast.error).toHaveBeenCalledOnce();
  });
  it("keeps regular non-Click send behavior without attaching Click context", () => {
    const scope = sendScope({ pendingClickRecommendation: null }); callback(jsxAttribute("onSendMatch"), scope)();
    expect(scope.createAndSendMatch.mutate).toHaveBeenCalledWith({ idA: 7, idB: 81, allowCriteriaOverride: false });
    const existing = sendScope({ pendingClickRecommendation: null, displayedCompatResult: { matchId: 501 } }); callback(jsxAttribute("onSendMatch"), existing)();
    expect(existing.approveMatch.mutate).toHaveBeenCalledOnce(); expect(existing.createAndSendMatch.mutate).not.toHaveBeenCalled();
  });
  it("renders separated preview above both existing explicit-confirm send controls", () => {
    const preview = nodes(source, node => ts.isJsxAttribute(node) && node.name.getText(source) === "data-pending-click-preview")[0]; expect(preview).toBeTruthy();
    const sendCalls = nodes(source, node => ts.isCallExpression(node) && node.expression.getText(source) === "onSendMatch") as ts.CallExpression[];
    expect(sendCalls).toHaveLength(2);
    for (const call of sendCalls) {
      expect(call.pos).toBeGreaterThan(preview.pos);
      let node: ts.Node | undefined = call.parent; while (node && !ts.isIfStatement(node)) node = node.parent;
      expect(node && ts.isIfStatement(node) && node.expression.getText(source)).toContain("window.confirm");
    }
    expect(nodes(source, node => ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === "ClickRecommendationNarratives")).toHaveLength(1);
  });
});

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import ClickProfileWorkspace from "../components/ClickProfileWorkspace";
import { clickNavigationId, clickMapEditorHref, clickMapReturnHref, clickMemberHref, readClickNavigation, type ClickNavigationContext } from "../lib/clickNavigation";

const context: ClickNavigationContext = { ownerId: 7, page: 4, search: "שם סינתטי", sort: "shortest", workspace: { open: true, section: "sent" }, expanded: true };
describe("strict same-owner map round trip", () => {
  it.each(["7junk", "07", "0", "-7", "7.0", "7e0", " 7", "2147483648", null, undefined])("rejects noncanonical database ID %s", id => expect(clickNavigationId(id)).toBeNull());
  it("preserves owner, queue page, name search, sort, expanded profile and selected workspace section", () => {
    const map = new URL(clickMapEditorHref(context), "https://synthetic.invalid");
    expect(map.pathname).toBe("/crm/click-map/7");
    const result = clickMapReturnHref(7, map.search);
    expect(result).toBe(clickMemberHref(context));
    expect(readClickNavigation(new URL(result, map).search)).toEqual(context);
    expect(result).not.toMatch(/token|https:|#|returnUrl/);
  });
  it("never returns to a different owner or trusts an external return URL", () => {
    const href = clickMapReturnHref(8, `${new URL(clickMapEditorHref(context), "https://synthetic.invalid").search}&returnUrl=https://evil.invalid`);
    expect(readClickNavigation(new URL(href, "https://synthetic.invalid").search)?.ownerId).toBe(8);
    expect(href).not.toContain("evil");
    expect(href).not.toContain("clickSearch=%D7");
  });
  it("rejects duplicate owner or state parameters instead of choosing one arbitrarily", () => {
    expect(readClickNavigation("?clickOwner=7&clickOwner=8")).toBeNull();
    expect(readClickNavigation("?clickOwner=7&clickSection=sent&clickSection=service")).toBeNull();
  });
  it("direct map entry returns to its exact owner even without history", () => {
    const parsed = readClickNavigation(new URL(clickMapReturnHref(7, ""), "https://synthetic.invalid").search);
    expect(parsed).toMatchObject({ ownerId: 7, workspace: { open: true, section: "service" } });
  });
});

const source = ts.createSourceFile("CRMMatchmaking.tsx", readFileSync(resolve(process.cwd(), "client/src/pages/CRMMatchmaking.tsx"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function nodes(node: ts.Node, predicate: (child: ts.Node) => boolean): ts.Node[] {
  const result: ts.Node[] = []; const visit = (child: ts.Node) => { if (predicate(child)) result.push(child); ts.forEachChild(child, visit); }; visit(node); return result;
}
function initializer(name: string) { return (nodes(source, node => ts.isVariableDeclaration(node) && node.name.getText(source) === name)[0] as ts.VariableDeclaration).initializer!; }
function execute(name: string, scope: Record<string, any>) {
  const code = ts.transpileModule(`const callback = ${initializer(name).getText(source)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  return new Function(...Object.keys(scope), `${code}; return callback;`)(...Object.values(scope));
}
function stateScope(overrides: Record<string, any> = {}) {
  const owner = { id: 7, firstName: "OWNER", isPersonalMatchmaking: true };
  const state: Record<string, any> = {};
  const scope: Record<string, any> = {
    profileById: new Map<number, any>([[7, owner], [81, { id: 81, firstName: "OTHER" }]]), clickNavigationId,
    activeTab: "unmatched", unmatchedView: "personalMatchmaking", clickAdvancedOwnerId: null, filterCompatTarget: null,
    batchGeneration: { current: 0 }, filterTargetRef: { current: null }, manualPreviewGeneration: { current: 2 },
    manualPairRef: { current: { idA: 7, idB: null } }, compatPairEdited: { current: false }, compatInitialSource: { current: null },
    waitingReturnPosition: { current: null }, applyPreferredSearchFilters: vi.fn(),
    window: { scrollY: 150, scrollTo: vi.fn(), setTimeout: vi.fn() }, document: { getElementById: vi.fn(), querySelector: vi.fn() },
    toast: { error: vi.fn() },
  };
  const setters = nodes(source, node => ts.isIdentifier(node) && /^set[A-Z]/.test(node.getText(source))).map(node => node.getText(source));
  for (const setter of setters) scope[setter] = vi.fn((value: any) => { state[setter] = value; });
  return { state, scope: Object.assign(scope, overrides), owner };
}

describe("actual Click navigation callbacks and button wiring", () => {
  it("opens advanced search in the same member without generic filter navigation or changing queue state", () => {
    const { scope, state, owner } = stateScope(); execute("openAdvancedForUnmatched", scope)(owner);
    expect(state.setClickAdvancedOwnerId).toBe(7); expect(scope.filterTargetRef.current).toBe(7); expect(state.setFilterCompatTarget).toBe(7);
    expect(scope.setActiveTab).not.toHaveBeenCalled(); expect(scope.setUnmatchedPage).not.toHaveBeenCalled(); expect(scope.setUnmatchedNameSearch).not.toHaveBeenCalled();
    expect(scope.window.scrollTo).not.toHaveBeenCalled(); expect(scope.applyPreferredSearchFilters).toHaveBeenCalledWith(owner);
  });
  it("does not clamp a restored page using pre-auth fallback data and still corrects genuinely invalid loaded pages", () => {
    const effect = nodes(source, node => ts.isCallExpression(node) && node.expression.getText(source) === "useEffect" && node.arguments[0]?.getText(source).includes("const lastPage"))[0] as ts.CallExpression;
    expect(effect).toBeTruthy();
    const code = ts.transpileModule(`const callback = ${effect.arguments[0].getText(source)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    const setUnmatchedPage = vi.fn();
    const run = (unmatchedHasData: boolean, total: number, activeTab = "unmatched") => new Function("unmatchedHasData", "activeTab", "unmatchedLoading", "unmatchedFetching", "unmatchedError", "unmatchedResult", "unmatchedPage", "setUnmatchedPage", `${code}; callback();`)(unmatchedHasData, activeTab, false, false, false, { total, limit: 40 }, 3, setUnmatchedPage);
    run(false, 0); run(true, 0, "matches"); run(true, 81);
    expect(setUnmatchedPage).not.toHaveBeenCalled();
    run(true, 40); expect(setUnmatchedPage).toHaveBeenCalledOnce(); expect(setUnmatchedPage).toHaveBeenCalledWith(1);
  });
  it.each([7, null])("reopening the same search preserves edited filters and result pagination, previous open owner %s", previousOwner => {
    const { scope, owner } = stateScope({ clickAdvancedOwnerId: previousOwner, filterCompatTarget: 7 }); execute("openAdvancedForUnmatched", scope)(owner);
    expect(scope.setClickAdvancedOwnerId).toHaveBeenCalledWith(7);
    expect(scope.setFilterName).not.toHaveBeenCalled(); expect(scope.setFilterVisibleLimit).not.toHaveBeenCalled(); expect(scope.applyPreferredSearchFilters).not.toHaveBeenCalled();
  });
  it("generic waiting search still uses its established standalone flow", () => {
    const { scope, state, owner } = stateScope({ unmatchedView: "over14" }); execute("openAdvancedForUnmatched", scope)(owner);
    expect(state.setActiveTab).toBe("filter_search"); expect(scope.waitingReturnPosition.current).toEqual({ memberId: 7, scrollY: 150, rowOffsetY: null });
  });
  it.each([0, 8, 7.1, "7junk"])("rejects invalid or non-Click search owner %s before changing filters", id => {
    const { scope, owner } = stateScope(); execute("openAdvancedForUnmatched", scope)({ ...owner, id });
    expect(scope.toast.error).toHaveBeenCalledOnce(); expect(scope.setFilterCompatTarget).not.toHaveBeenCalled();
  });
  it("profile viewing opens actual profile identity and does not mutate the selected pair or send intent", () => {
    const { scope, state } = stateScope(); execute("openClickCandidateProfile", scope)(7, 81);
    expect(state.setClickCandidateProfile).toEqual({ ownerId: 7, candidateId: 81 }); expect(state.setClickFocusedOwnerId).toBe(7);
    expect(scope.setCompatPersonA).not.toHaveBeenCalled(); expect(scope.setCompatPersonB).not.toHaveBeenCalled(); expect(scope.setPendingClickRecommendation).not.toHaveBeenCalled();
  });
  it.each([[7, 7], [8, 81], [7, 999], ["07", 81]])("rejects wrong profile navigation %s/%s", (owner, other) => {
    const { scope } = stateScope(); execute("openClickCandidateProfile", scope)(owner, other);
    expect(scope.toast.error).toHaveBeenCalledOnce(); expect(scope.setClickCandidateProfile).not.toHaveBeenCalled();
  });
  it("ordinary Click pair selection clears recommendation context without auto-checking or auto-sending", () => {
    const { scope, state } = stateScope(); execute("openClickPair", scope)(7, 81);
    expect(scope.manualPairRef.current).toEqual({ idA: 7, idB: 81 }); expect(state.setPendingClickRecommendation).toBeNull(); expect(state.setClickPairOwnerId).toBe(7);
    const calls = nodes(initializer("openClickPair"), ts.isCallExpression).map(node => node.getText(source));
    expect(calls.some(text => /\.(mutate|mutateAsync|fetch|invalidate)\(/.test(text))).toBe(false);
  });
  it("all actual recommendation/notebook profile buttons point to profile viewing, not duplicated pair callbacks", () => {
    const workspace = nodes(source, node => ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === "ClickProfileWorkspace")[0];
    const attributes = nodes(workspace, node => ts.isJsxAttribute(node) && node.name.getText(source) === "onViewProfile");
    expect(attributes).toHaveLength(2); for (const attribute of attributes) expect(attribute.getText(source)).toContain("openClickCandidateProfile(s.id, candidateId)");
    expect(workspace.getText(source)).toContain("onPreparePair={candidateId => openClickPair(s.id, candidateId)}");
    expect(workspace.getText(source)).toContain("filterCompatTarget === s.id ? renderAdvancedSearch(true)");
  });
  it("focused owner is retained when outside queue page, but never inserted twice or with another owner ID", () => {
    const focused = { id: 7, isPersonalMatchmaking: true };
    expect(execute("clickWaitingMembers", { unmatchedView: "personalMatchmaking", focusedClickProfile: focused, singlesWithoutMatches: [{ id: 8 }] }).map((p: any) => p.id)).toEqual([7, 8]);
    expect(execute("clickWaitingMembers", { unmatchedView: "personalMatchmaking", focusedClickProfile: focused, singlesWithoutMatches: [focused] })).toEqual([focused]);
    expect(execute("clickWaitingMembers", { unmatchedView: "personalMatchmaking", focusedClickProfile: { id: 7, isPersonalMatchmaking: false }, singlesWithoutMatches: [{ id: 8 }] })).toEqual([{ id: 8 }]);
  });
  it("return keeps the owner while closing only pair/profile navigation and preserving advanced search state", () => {
    const { scope, state } = stateScope(); execute("returnToClickMember", scope)(7);
    expect(state.setClickFocusedOwnerId).toBe(7); expect(state.setClickPairOwnerId).toBeNull(); expect(state.setClickCandidateProfile).toBeNull();
    expect(scope.setFilterName).not.toHaveBeenCalled(); expect(scope.setFilterCompatTarget).not.toHaveBeenCalled(); expect(scope.setUnmatchedPage).not.toHaveBeenCalled();
  });
});

describe("actual restorable Click workspace", () => {
  it("restores the same selected section and retains child draft across hiding and reopening", async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
    const props = { singleId: 7, firstName: "OWNER", candidates: createElement("textarea", { defaultValue: "draft" }), sent: "SENT", service: "SERVICE", navigationState: { open: true, section: "sent" as const } };
    await act(async () => root.render(createElement(ClickProfileWorkspace, props)));
    expect(host.querySelector('[id="click-tab-7-sent"]')?.getAttribute("aria-selected")).toBe("true");
    const textarea = host.querySelector("textarea")!; textarea.value = "edited draft";
    await act(async () => root.render(createElement(ClickProfileWorkspace, { ...props, navigationState: { open: false, section: "service" } })));
    await act(async () => root.render(createElement(ClickProfileWorkspace, { ...props, navigationState: { open: true, section: "candidates" } })));
    expect(host.querySelector("textarea")).toBe(textarea); expect(textarea.value).toBe("edited draft");
    await act(async () => root.unmount()); host.remove();
  });
});

import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

// Execute the actual component callbacks. Only browser DOM/network boundaries
// are synthetic; freshness/invalidation remain covered by real QueryObserver.
const source = ts.createSourceFile("CRMMatchmaking.tsx", readFileSync(new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const nodes: ts.Node[] = [];
const visit = (node: ts.Node) => { nodes.push(node); ts.forEachChild(node, visit); };
visit(source);
function declaration(name: string) {
  const node = nodes.find((node): node is ts.VariableDeclaration => ts.isVariableDeclaration(node) && node.name.getText(source) === name);
  if (!node?.initializer) throw new Error(`Actual declaration missing: ${name}`);
  return node.initializer;
}
function evaluate<T>(node: ts.Node, scope: Record<string, unknown>): T {
  const code = ts.transpileModule(`const extracted = (${node.getText(source)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  return new Function(...Object.keys(scope), `${code}\nreturn extracted;`)(...Object.values(scope));
}
const restore = nodes.find((node): node is ts.CallExpression => ts.isCallExpression(node)
  && node.expression.getText(source) === "useLayoutEffect" && node.arguments[0]?.getText(source).includes("waitingReturnPending.current = false")
  && node.arguments[0]?.getText(source).includes("rowOffsetY"));
if (!restore) throw new Error("Actual pre-paint return effect missing");

function restoreScope(changes: Record<string, unknown> = {}) {
  const row = { getBoundingClientRect: vi.fn(() => ({ top: 420 })), scrollIntoView: vi.fn() };
  return { activeTab: "unmatched", unmatchedHasData: true, unmatchedLoading: false, unmatchedError: false,
    unmatchedFetching: true, unmatchedSearchIsDebouncing: false, waitingReturnPending: { current: true },
    waitingReturnPosition: { current: { memberId: 800024, scrollY: 900, rowOffsetY: -180 } },
    document: { querySelector: vi.fn(() => row) }, window: { scrollY: 0, scrollTo: vi.fn() }, row,
    requestAnimationFrame: vi.fn(), ...changes };
}
describe("waiting-profile return before paint, actual CRM code", () => {
  it("restores the point inside the expanded card without waiting for fetch or another frame", () => {
    const h = restoreScope(); evaluate<() => void>(restore!.arguments[0], h)();
    expect(h.window.scrollTo).toHaveBeenCalledWith({ top: 600, behavior: "instant" });
    expect(h.row.scrollIntoView).not.toHaveBeenCalled();
    expect(h.requestAnimationFrame).not.toHaveBeenCalled();
    expect(h.waitingReturnPending.current).toBe(false);
  });
  it("accounts for layout movement instead of jumping to the old document coordinate", () => {
    const h = restoreScope({ window: { scrollY: 50, scrollTo: vi.fn() } });
    evaluate<() => void>(restore!.arguments[0], h)();
    expect(h.window.scrollTo).toHaveBeenCalledWith({ top: 650, behavior: "instant" });
  });
  it("falls back to original scroll if the source member left the refreshed list", () => {
    const h = restoreScope({ document: { querySelector: () => null } });
    evaluate<() => void>(restore!.arguments[0], h)();
    expect(h.window.scrollTo).toHaveBeenCalledWith({ top: 900, behavior: "instant" });
  });
  it.each([{ unmatchedHasData: false }, { unmatchedLoading: true }, { unmatchedError: true },
    { unmatchedSearchIsDebouncing: true }, { activeTab: "compatibility" }, { waitingReturnPending: { current: false } }])("does not restore stale/wrong/unready contexts: %j", change => {
    const h = restoreScope(change); evaluate<() => void>(restore!.arguments[0], h)();
    expect(h.window.scrollTo).not.toHaveBeenCalled(); expect(h.row.scrollIntoView).not.toHaveBeenCalled();
  });
  it("consumes the return once; same-key background data must not pull the user back again", () => {
    const h = restoreScope(); const run = evaluate<() => void>(restore!.arguments[0], h); run(); run();
    expect(h.window.scrollTo).toHaveBeenCalledOnce();
  });
});

describe("retain only the current queue during a search/pair excursion", () => {
  it.each(["filter_search", "compatibility"])("retains DOM in %s only with a known waiting origin", activeTab => {
    expect(evaluate<boolean>(declaration("waitingQueueIsRetained"), { waitingSearchOriginId: 800024, activeTab })).toBe(true);
    expect(evaluate<boolean>(declaration("waitingQueueIsRetained"), { waitingSearchOriginId: null, activeTab })).toBe(false);
  });
  it.each(["unmatched", "matches", "singles", "tokens"])("does not retain off-flow data for %s", activeTab => {
    expect(evaluate<boolean>(declaration("waitingQueueIsRetained"), { waitingSearchOriginId: 800024, activeTab })).toBe(false);
  });
  it("return action preserves the expanded profile and does not await or call any refresh", () => {
    const h = { waitingReturnPending: { current: false }, closeWaitingSearch: vi.fn(), setActiveTab: vi.fn(),
      setWaitingExpandedId: vi.fn(), refetchUnmatched: vi.fn(), refreshScoringData: vi.fn() };
    evaluate<() => void>(declaration("returnToWaitingQueue"), h)();
    expect(h.waitingReturnPending.current).toBe(true); expect(h.closeWaitingSearch).toHaveBeenCalledOnce();
    expect(h.setActiveTab).toHaveBeenCalledWith("unmatched");
    expect(h.setWaitingExpandedId).not.toHaveBeenCalled(); expect(h.refetchUnmatched).not.toHaveBeenCalled();
    expect(h.refreshScoringData).not.toHaveBeenCalled();
  });
  it("both workspace and main treatment-tab return controls use the same handler", () => {
    expect(declaration("renderWaitingQueueReturn").getText(source)).toContain("onClick={returnToWaitingQueue}");
    const tabHandler = nodes.find((node): node is ts.JsxAttribute => ts.isJsxAttribute(node) && node.name.getText(source) === "onClick"
      && node.getText(source).includes('tab.id === "unmatched"'));
    expect(tabHandler?.getText(source)).toContain("returnToWaitingQueue()");
    const compatibility = source.getFullText().slice(source.getFullText().indexOf("{/* Compatibility Check Tab */}"));
    expect(compatibility.slice(0, 300)).toContain("{renderWaitingQueueReturn()}");
  });
  it("retained tree is hidden, not removed, while the comparison workspace is visible", () => {
    const tree = nodes.find((node): node is ts.JsxAttribute => ts.isJsxAttribute(node) && node.name.getText(source) === "data-waiting-queue-retained");
    expect(tree?.parent.getText(source)).toContain('hidden={activeTab !== "unmatched"}');
    expect(source.getFullText()).toContain('(activeTab === "unmatched" || waitingQueueIsRetained) &&');
  });
});

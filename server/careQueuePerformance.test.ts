import { readFileSync } from "node:fs";
import ts from "typescript";
import { QueryClient, QueryObserver, focusManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WAITING_QUEUE_CATEGORIES } from "../shared/waitingQueueCategories";

// Real query options and scroll callback from the actual CRM. Only the network
// query function is synthetic; QueryClient/QueryObserver are not mocked.
const source = ts.createSourceFile("CRMMatchmaking.tsx", readFileSync(new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function find(predicate: (node: ts.Node) => boolean) {
  const result: ts.Node[] = [];
  const visit = (node: ts.Node) => { if (predicate(node)) result.push(node); ts.forEachChild(node, visit); };
  visit(source); return result;
}
function evaluate<T>(node: ts.Node, scope: Record<string, unknown>): T {
  const code = ts.transpileModule(`const extracted = (${node.getText(source)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  return new Function(...Object.keys(scope), `${code}\nreturn extracted;`)(...Object.values(scope));
}
const query = find(node => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
  && node.expression.name.text === "useQuery" && node.expression.expression.getText(source).endsWith(".getSinglesWithoutMatches"))[0] as ts.CallExpression;
if (!query) throw new Error("Actual waiting query missing");
function queryOptions(changes: Record<string, unknown> = {}) {
  const scope = { user: { role: "admin" }, activeTab: "unmatched", unmatchedPage: 1,
    debouncedUnmatchedNameSearch: "", unmatchedSortOrder: "longest", unmatchedView: "over14", ...changes };
  const input = evaluate<any>(query.arguments[0], scope);
  const options = evaluate<any>(query.arguments[1], scope);
  return { ...options, queryKey: [["matchmaking", "getSinglesWithoutMatches"], { input, type: "query" }] };
}
const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); vi.restoreAllMocks(); focusManager.setFocused(undefined); });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function harness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.mount();
  const options = queryOptions();
  const data = { items: [{ id: 700002 }], total: 1 };
  let release!: (value: typeof data) => void;
  let fail!: (error: Error) => void;
  const queryFn = vi.fn().mockResolvedValueOnce(data).mockImplementation(() => new Promise((resolve, reject) => { release = resolve; fail = reject; }));
  const observerOptions = { ...options, queryFn };
  await client.fetchQuery(observerOptions);
  const observer = new QueryObserver(client, observerOptions);
  const unsubscribe = observer.subscribe(() => {});
  cleanups.push(() => { unsubscribe(); observer.destroy(); client.unmount(); client.clear(); });
  return { client, options, observerOptions, observer, queryFn, data, release: (value = data) => release(value), fail: (error: Error) => fail(error) };
}

describe("care queue exact-key cache, actual options and real React Query", () => {
  it("returns from advanced search within 30 seconds without another network request", async () => {
    const h = await harness();
    h.observer.setOptions({ ...h.observerOptions, enabled: false });
    h.observer.setOptions(h.observerOptions);
    expect(h.queryFn).toHaveBeenCalledOnce();
    expect(h.observer.getCurrentResult()).toMatchObject({ data: h.data, isSuccess: true, isFetching: false });
  });
  it("keeps the same cached row visible while an expired return refreshes", async () => {
    const h = await harness();
    h.observer.setOptions({ ...h.observerOptions, enabled: false });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30_001);
    h.observer.setOptions(h.observerOptions);
    expect(h.queryFn).toHaveBeenCalledTimes(2);
    expect(h.observer.getCurrentResult()).toMatchObject({ data: h.data, isLoading: false, isFetching: true });
    h.release({ items: [], total: 0 }); await tick();
    expect(h.observer.getCurrentResult().data).toEqual({ items: [], total: 0 });
  });
  it("always checks on window focus, even while the short cache is fresh", async () => {
    const h = await harness();
    focusManager.setFocused(false); focusManager.setFocused(true); await tick();
    expect(h.queryFn).toHaveBeenCalledTimes(2);
    expect(h.observer.getCurrentResult()).toMatchObject({ data: h.data, isFetching: true, isLoading: false });
    h.release(); await tick();
  });
  it.each([
    { unmatchedPage: 2 }, { unmatchedView: "difficulty" }, { debouncedUnmatchedNameSearch: "Other" }, { unmatchedSortOrder: "shortest" },
  ])("does not label another key's cached rows as new results: %j", async changes => {
    const h = await harness();
    h.observer.setOptions({ ...queryOptions(changes), queryFn: h.queryFn });
    expect(h.queryFn).toHaveBeenCalledTimes(2);
    expect(h.observer.getCurrentResult()).toMatchObject({ data: undefined, isLoading: true, isFetching: true });
    h.release({ items: [], total: 0 }); await tick();
  });
  it.each([true, false])("namespace invalidation after marker %s covers every category/page/search/sort despite fresh cache", async _enabled => {
    const h = await harness();
    const variants = [];
    for (const unmatchedView of WAITING_QUEUE_CATEGORIES) for (const unmatchedPage of [1, 2, 99]) {
      for (const debouncedUnmatchedNameSearch of ["", "Target"]) for (const unmatchedSortOrder of ["longest", "shortest"]) {
        const options = queryOptions({ unmatchedView, unmatchedPage, debouncedUnmatchedNameSearch, unmatchedSortOrder });
        variants.push(options);
        h.client.setQueryData(options.queryKey, { items: [], total: 9 });
      }
    }
    h.observer.setOptions({ ...h.observerOptions, enabled: false });
    await h.client.invalidateQueries({ queryKey: [["matchmaking", "getSinglesWithoutMatches"]] });
    expect(h.client.getQueryState(h.options.queryKey)?.isInvalidated).toBe(true);
    for (const options of variants) expect(h.client.getQueryState(options.queryKey)?.isInvalidated).toBe(true);
    h.observer.setOptions(h.observerOptions);
    expect(h.queryFn).toHaveBeenCalledTimes(2);
    h.release({ items: [], total: 0 }); await tick();
    expect(h.observer.getCurrentResult().data).toEqual({ items: [], total: 0 });
  });
  it("a failed refresh is an error, never a successful zero-result list", async () => {
    const h = await harness();
    const refresh = h.observer.refetch();
    h.fail(new Error("Synthetic queue refresh failure")); await refresh;
    expect(h.observer.getCurrentResult()).toMatchObject({ isError: true, isSuccess: false, data: h.data });
  });
});

const waitingLoading = find(node => ts.isVariableDeclaration(node) && node.name.getText(source) === "unmatchedQueueIsLoading")[0] as ts.VariableDeclaration;
if (!waitingLoading?.initializer) throw new Error("Actual waiting loading gate missing");
describe("actual waiting loading gate does not wait for unrelated CRM reads", () => {
  it.each(["over14", "difficulty", "blocked", "feedback", "neverDelivered", "missingPhoto", "vipWeekly"])("renders a ready %s queue while full profiles/index/response summaries are still loading", unmatchedView => {
    const scope = { unmatchedView, unmatchedLoading: false, unmatchedFetching: true,
      singlesLoading: true, singlesHasData: false, matchIndexLoading: true, matchIndexHasData: false, responsesLoading: true };
    expect(evaluate<boolean>(waitingLoading.initializer!, scope)).toBe(false);
  });
  it("still waits for the queue itself on first load or a changed key", () => {
    expect(evaluate<boolean>(waitingLoading.initializer!, { unmatchedView: "over14", unmatchedLoading: true,
      singlesLoading: false, matchIndexLoading: false, responsesLoading: false })).toBe(true);
  });
});

const restoreCall = find(node => ts.isCallExpression(node) && node.expression.getText(source) === "useLayoutEffect"
  && !!node.arguments[0] && node.arguments[0].getText(source).includes("waitingReturnPending.current = false")
  && node.arguments[0].getText(source).includes("scrollIntoView"))[0] as ts.CallExpression;
if (!restoreCall) throw new Error("Actual waiting return effect missing");
function restoreScope(changes: Record<string, unknown> = {}) {
  const row = { scrollIntoView: vi.fn() };
  return { activeTab: "unmatched", unmatchedHasData: true, unmatchedLoading: false, unmatchedError: false,
    unmatchedFetching: true, unmatchedSearchIsDebouncing: false,
    waitingReturnPending: { current: true }, waitingReturnPosition: { current: { memberId: 700002, scrollY: 500, rowOffsetY: null } },
    requestAnimationFrame: vi.fn((callback: () => void) => { callback(); return 1; }), cancelAnimationFrame: vi.fn(),
    document: { querySelector: vi.fn(() => row) }, window: { scrollTo: vi.fn() }, row, ...changes };
}
describe("actual CRM waiting return callback", () => {
  it("restores the same member immediately during a cached background refresh", () => {
    const scope = restoreScope(); evaluate<() => unknown>(restoreCall.arguments[0], scope)();
    expect(scope.row.scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
    expect(scope.waitingReturnPending.current).toBe(false);
    expect(scope.window.scrollTo).not.toHaveBeenCalled();
  });
  it("falls back to the saved scroll position if the member left the queue", () => {
    const scope = restoreScope({ document: { querySelector: () => null } });
    evaluate<() => unknown>(restoreCall.arguments[0], scope)();
    expect(scope.window.scrollTo).toHaveBeenCalledWith({ top: 500, behavior: "instant" });
  });
  it.each([
    { unmatchedHasData: false }, { unmatchedLoading: true }, { unmatchedError: true },
    { unmatchedSearchIsDebouncing: true }, { activeTab: "filter_search" }, { waitingReturnPending: { current: false } },
  ])("does not restore on an unready/error/different context: %j", changes => {
    const scope = restoreScope(changes); evaluate<() => unknown>(restoreCall.arguments[0], scope)();
    expect(scope.requestAnimationFrame).not.toHaveBeenCalled();
    expect(scope.row.scrollIntoView).not.toHaveBeenCalled();
    expect(scope.window.scrollTo).not.toHaveBeenCalled();
  });
});

import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

// Execute callbacks and query options extracted from the real component's AST.
// No React renderer, browser, tRPC client, DB, providers or network are imported.
const source = ts.createSourceFile("CRMMatchmaking.tsx", readFileSync(new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "CRMMatchmaking");
if (!component?.body) throw new Error("Actual CRMMatchmaking component missing");
const declarations = component.body.statements.flatMap(statement => ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : []);
function declaration(name: string): ts.VariableDeclaration {
  const result = declarations.find(node => ts.isIdentifier(node.name) && node.name.text === name);
  if (!result) throw new Error(`Actual CRM declaration missing: ${name}`);
  return result;
}
function evaluate<T>(node: ts.Node, dependencies: Record<string, unknown>): T {
  const compiled = ts.transpileModule(`const extracted = (${node.getText(source)});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return new Function(...Object.keys(dependencies), `${compiled}\nreturn extracted;`)(...Object.values(dependencies));
}
function refreshCallback(name: "refetchMatches" | "refreshScoringData", dependencies: Record<string, unknown>): () => Promise<unknown> {
  const initializer = declaration(name).initializer;
  if (!initializer || !ts.isCallExpression(initializer) || initializer.expression.getText(source) !== "useCallback") throw new Error(`${name} is not an actual useCallback`);
  return evaluate(initializer.arguments[0], dependencies);
}
function successCallback(name: string, dependencies: Record<string, unknown>): (...args: any[]) => unknown {
  const initializer = declaration(name).initializer;
  if (!initializer || !ts.isCallExpression(initializer) || !ts.isPropertyAccessExpression(initializer.expression) || initializer.expression.name.text !== "useMutation") throw new Error(`${name} is not a mutation`);
  const options = initializer.arguments[0];
  if (!options || !ts.isObjectLiteralExpression(options)) throw new Error(`${name} mutation options missing`);
  const onSuccess = options.properties.find((node): node is ts.PropertyAssignment => ts.isPropertyAssignment(node) && node.name.getText(source) === "onSuccess");
  if (!onSuccess) throw new Error(`${name} actual success callback missing`);
  return evaluate(onSuccess.initializer, dependencies);
}
function waitingQuery(): ts.CallExpression {
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "useQuery"
      && ts.isPropertyAccessExpression(node.expression.expression) && node.expression.expression.name.text === "getSinglesWithoutMatches") calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(component!);
  if (calls.length !== 1) throw new Error(`Expected one waiting queue query; found ${calls.length}`);
  return calls[0];
}
const resolved = () => vi.fn().mockResolvedValue(undefined);
const inputVariants = [
  { category: "difficulty", page: 1, limit: 40 },
  { category: "difficulty", page: 2, limit: 40, search: "Target", sortOrder: "shortest" },
  { category: "over14", page: 3, limit: 40 },
  { category: "personalMatchmaking", page: 1, limit: 40 },
  { category: "vipWeekly", page: 1, limit: 40 },
  { category: "feedback", page: 1, limit: 40, search: "Other" },
];
function refreshHarness(activeTab = "matches") {
  const cache = inputVariants.map(input => ({ input, stale: false }));
  const invalidateWaiting = vi.fn(async (input?: unknown) => {
    // A procedure-wide invalidation has no input filter. Model cached variants
    // explicitly so a current-page/current-category-only refresh cannot pass.
    for (const entry of cache) if (input === undefined || JSON.stringify(input) === JSON.stringify(entry.input)) entry.stale = true;
  });
  const invalidateDetails = resolved();
  const refetchMatchIndex = resolved();
  const refetchResponses = resolved();
  const dependencies = {
    trpcUtils: { matchmaking: { getCrmMatchDetails: { invalidate: invalidateDetails }, getSinglesWithoutMatches: { invalidate: invalidateWaiting } } },
    refetchMatchIndex, refetchResponses,
  };
  const refetchMatches = vi.fn(refreshCallback("refetchMatches", dependencies));
  const scoringDependencies = {
    activeTab, isCompatibilityWorkspaceActive: activeTab === "compatibility", invalidateScoringPreviews: vi.fn(), refetchSingles: resolved(),
    refetchMatches, refetchUnmatched: resolved(), refetchAllSinglesForCompat: resolved(),
  };
  const refreshScoringData = vi.fn(refreshCallback("refreshScoringData", scoringDependencies));
  return { cache, invalidateWaiting, invalidateDetails, refetchMatchIndex, refetchResponses,
    refreshScoringData, ...scoringDependencies };
}
async function settle(callback: (...args: any[]) => unknown, ...args: any[]) {
  await callback(...args);
  // Some production success handlers intentionally fire-and-forget the refresh.
  await Promise.resolve();
  await Promise.resolve();
}

describe("care queue refresh contract (actual AST-extracted callbacks, offline)", () => {
  it("invalidates all cached categories/pages/searches, not only the current waiting query", async () => {
    const harness = refreshHarness();
    await harness.refetchMatches();
    expect(harness.invalidateWaiting).toHaveBeenCalledOnce();
    expect(harness.invalidateWaiting).toHaveBeenCalledWith();
    expect(harness.cache.every(entry => entry.stale)).toBe(true);
    expect(harness.invalidateDetails).toHaveBeenCalledWith(undefined, { refetchType: "none" });
    expect(harness.refetchMatchIndex).toHaveBeenCalledOnce();
    expect(harness.refetchResponses).toHaveBeenCalledOnce();
  });

  it("does not finish the central refresh before waiting-queue invalidation completes", async () => {
    const harness = refreshHarness();
    let release!: () => void;
    harness.invalidateWaiting.mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    let completed = false;
    const pending = harness.refetchMatches().then(() => { completed = true; });
    await Promise.resolve();
    await Promise.resolve();
    expect(harness.invalidateWaiting).toHaveBeenCalledWith();
    expect(completed).toBe(false);
    release();
    await pending;
    expect(completed).toBe(true);
  });

  it.each(["matches", "singles", "unmatched", "compatibility"])("profile/scoring refresh invalidates every waiting variant while active tab is %s", async activeTab => {
    const harness = refreshHarness(activeTab);
    await harness.refreshScoringData();
    expect(harness.invalidateScoringPreviews).toHaveBeenCalledOnce();
    expect(harness.refetchSingles).toHaveBeenCalledOnce();
    expect(harness.refetchMatches).toHaveBeenCalledOnce();
    expect(harness.invalidateWaiting).toHaveBeenCalledWith();
    expect(harness.cache.every(entry => entry.stale)).toBe(true);
  });

  it.each(["difficulty", "over14", "personalMatchmaking", "vipWeekly", "nonresponse"])("uses a short same-key cache and always checks on focus for waiting view %s", unmatchedView => {
    const query = waitingQuery();
    const dependencies = { user: { role: "admin" }, activeTab: "unmatched", unmatchedPage: 2,
      debouncedUnmatchedNameSearch: "Target", unmatchedSortOrder: "shortest", unmatchedView };
    const input = evaluate<Record<string, unknown>>(query.arguments[0], dependencies);
    const options = evaluate<Record<string, unknown>>(query.arguments[1], dependencies);
    expect(options).toMatchObject({ enabled: true, staleTime: 30_000, refetchOnWindowFocus: "always" });
    expect(input).toMatchObject({ page: 2, limit: 40, search: "Target", sortOrder: "shortest", category: unmatchedView === "nonresponse" ? "over14" : unmatchedView });
    expect(options.refetchInterval).toBeUndefined();
    expect(options.placeholderData).toBeUndefined();
  });

  it.each([
    { user: null, activeTab: "unmatched" },
    { user: { role: "user" }, activeTab: "unmatched" },
    { user: { role: "admin" }, activeTab: "matches" },
  ])("does not enable waiting queries outside the authorized waiting tab (%j)", dependencies => {
    const options = evaluate<Record<string, unknown>>(waitingQuery().arguments[1], dependencies);
    expect(options.enabled).toBe(false);
    expect(options.staleTime).toBe(30_000);
    expect(options.refetchOnWindowFocus).toBe("always");
  });
});

describe("care queue mutation refresh wiring (executed actual success handlers)", () => {
  const cases = [
    ["createAndSendMatch", { delivery: { emailA: true, emailB: true } }, { idA: 1, idB: 2 }],
    ["createAndSendMatch", { delivery: { emailA: true, emailB: false } }, { idA: 1, idB: 2 }],
    ["approveMatch", undefined, { matchId: 10 }],
    ["rejectMatch", undefined, { matchId: 10 }],
    ["releaseFromMatch", undefined, { matchId: 10 }],
    ["updateMatchDetailStatus", undefined, { matchId: 10 }],
    ["updateMatchOutcome", undefined, { matchId: 10 }],
    ["requestOutcomeFeedback", undefined, { matchId: 10, side: "A" }],
    ["toggleActive", undefined, { id: 1, isActive: false }],
    ["approveUpdateMutation", undefined, { id: 1 }],
    ["updatePhotoMutation", undefined, { id: 1 }],
    ["updateSingleInline", undefined, { id: 1 }],
    ["toggleCoachingClient", undefined, { id: 1 }],
    ["toggleNotBasic", undefined, { id: 1 }],
    ["setPersonalMatchmaking", undefined, { id: 1 }],
    ["setVipWeekly", undefined, { id: 1 }],
  ] as const;
  it.each(cases)("%s refreshes all waiting variants after success (%j)", async (name, data, variables) => {
    const harness = refreshHarness("matches");
    const dependencies = {
      ...harness,
      setCompatResult: vi.fn(), isCurrentManualPreview: vi.fn(() => false),
      setHilitsNotes: vi.fn(), setOutcomeNotes: vi.fn(),
      setSelectedSingle: vi.fn(), setWaitingExpandedId: vi.fn(),
      closeWaitingSearch: vi.fn(), refetchInactive: resolved(),
      refetchUpdateRequests: resolved(), setPhotoUploadSingleId: vi.fn(),
      toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
    };
    await settle(successCallback(name, dependencies), data, variables);
    expect(harness.refetchMatches).toHaveBeenCalledOnce();
    expect(harness.invalidateWaiting).toHaveBeenCalledOnce();
    expect(harness.invalidateWaiting).toHaveBeenCalledWith();
    expect(harness.cache.every(entry => entry.stale)).toBe(true);
    if (["approveUpdateMutation", "updatePhotoMutation", "updateSingleInline", "toggleCoachingClient", "toggleNotBasic", "setPersonalMatchmaking", "setVipWeekly"].includes(name)) {
      expect(harness.refreshScoringData).toHaveBeenCalledOnce();
    }
  });
});

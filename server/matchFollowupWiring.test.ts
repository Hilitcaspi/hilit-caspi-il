import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { selectMatchFollowup } from "../shared/matchFollowup";
const text = readFileSync(new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("CRMMatchmaking.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations: ts.VariableDeclaration[] = [];
function visit(node: ts.Node) { if (ts.isVariableDeclaration(node)) declarations.push(node); ts.forEachChild(node, visit); } visit(source);
function declaration(name: string) { const node = declarations.find(n => n.name.getText(source) === name); if (!node?.initializer) throw new Error(`Missing actual ${name}`); return node; }
function evaluate<T>(node: ts.Node, scope: Record<string, unknown>): T {
  const code = ts.transpileModule(`const result = (${node.getText(source)});`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function(...Object.keys(scope), `${code}; return result;`)(...Object.values(scope));
}
function releaseCallback(name: "onSuccess" | "onError", scope: Record<string, unknown>) {
  const init = declaration("releaseFromMatch").initializer as ts.CallExpression;
  const options = init.arguments[0] as ts.ObjectLiteralExpression;
  const prop = options.properties.find(p => p.name?.getText(source) === name) as ts.PropertyAssignment;
  return evaluate<(...args: unknown[]) => Promise<void>>(prop.initializer, scope);
}
const resolved = () => vi.fn().mockResolvedValue(undefined);
function harness() {
  const invalidateDetails = resolved(), invalidateWaiting = resolved(), refetchMatchIndex = resolved(), refetchResponses = resolved();
  const refresh = declaration("refetchMatches").initializer as ts.CallExpression;
  const refetchMatches = vi.fn(evaluate<() => Promise<void>>(refresh.arguments[0], {
    trpcUtils: { matchmaking: { getCrmMatchDetails: { invalidate: invalidateDetails }, getSinglesWithoutMatches: { invalidate: invalidateWaiting } } }, refetchMatchIndex, refetchResponses,
  }));
  return { invalidateDetails, invalidateWaiting, refetchMatchIndex, refetchResponses, refetchMatches, refetchSingles: resolved(), refetchUnmatched: resolved(), toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } };
}
describe("actual CRM follow-up selector/callback wiring", () => {
  it("feeds full shared selection into followup before ProgressiveList and defaults active without overwriting search", () => {
    expect(declaration("[followupFilter, setFollowupFilter]").getText(source)).toContain('useState<MatchFollowupFilter>("active")');
    const typedMatches = Array.from({ length: 84 }, (_, i) => ({ id: i + 1, status: "matched", approvedByA: true, approvedByB: true, matchedAt: 100_000 - i * 100, singleAName: "אייל", singleBName: "יעל" }));
    const view = evaluate<ReturnType<typeof selectMatchFollowup>>(declaration("followupView").initializer!, { typedMatches, followupFilter: "active", matchSearch: "יעל", matchAvailabilityNow: 200_000, selectMatchFollowup });
    expect(view.counts.active).toBe(84); expect(view.items[0].id).toBe(84);
    expect(declaration("filteredMatchesBySubTab").getText(source)).toContain("followup: followupView.items");
    expect(text).toContain('resetKey={`${activeTab}|${matchSubTab}|${matchSearch}|${followupFilter}`}');
    expect(text.indexOf("const followupView")).toBeLessThan(text.indexOf("items={filteredMatchesBySubTab[matchSubTab]}"));
    expect(text).toContain("onChange={setFollowupFilter}");
  });
  it("success awaits index, full detail cache, every waiting key, response and profile refresh", async () => {
    const h = harness(); await releaseCallback("onSuccess", h)();
    expect(h.toast.success).toHaveBeenCalledOnce(); expect(h.toast.error).not.toHaveBeenCalled();
    expect(h.invalidateDetails).toHaveBeenCalledWith(undefined, { refetchType: "none" });
    expect(h.invalidateWaiting).toHaveBeenCalledWith(); expect(h.refetchMatchIndex).toHaveBeenCalledOnce();
    expect(h.refetchSingles).toHaveBeenCalledOnce(); expect(h.refetchResponses).toHaveBeenCalledOnce(); expect(h.refetchUnmatched).toHaveBeenCalledOnce();
  });
  it("release error does not hide rows, report success or trigger a successful refresh", async () => {
    const h = harness(); await releaseCallback("onError", h)(new Error("Synthetic release failure"));
    expect(h.toast.error).toHaveBeenCalledWith("Synthetic release failure"); expect(h.toast.success).not.toHaveBeenCalled(); expect(h.refetchMatches).not.toHaveBeenCalled();
  });
  it("successful persistence plus failed refresh is explicitly distinguished from release failure", async () => {
    const h = harness(); h.refetchSingles.mockRejectedValue(new Error("Synthetic refresh failure"));
    await releaseCallback("onSuccess", h)(); expect(h.toast.success).toHaveBeenCalledOnce(); expect(h.toast.warning).toHaveBeenCalledWith("השחרור נשמר, אך לא כל הרשימות התרעננו. אפשר לרענן שוב."); expect(h.toast.error).not.toHaveBeenCalled();
  });
  it("only uses existing releaseFromMatch and current detail checks, leaving the pre-approval reminder and gold controls intact", () => {
    expect(declaration("releaseFromMatch").getText(source)).toContain("releaseFromMatch.useMutation");
    expect(text).not.toContain("releaseMatch.mutate"); expect(text).toContain("data-existing-match-gold-actions");
    expect(text).toContain("sendMatchReminder.mutate"); expect(text).toContain("isActiveFollowupMatch(match) && <MatchFollowupActions");
    expect(text).not.toContain("Follow-up actions for matched 14+ days");
    expect(text).toContain("expandedMatchDetailsQuery.data?.singleAId === match.singleAId");
    expect(text).toContain("expandedMatchDetailsQuery.data?.singleBId === match.singleBId");
  });
});

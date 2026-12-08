import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildMatchResponseSummaries, type ResponseMatch } from "../shared/matchResponseSummary";

const source = readFileSync(resolve(process.cwd(), "client/src/pages/CRMMatchmaking.tsx"), "utf8");
function section(start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`Missing CRM source section: ${start}`);
  return source.slice(from, to);
}
function callbackBody(name: string) {
  return section(`const ${name} = useCallback(async () => {`, "\n  }, [")
    .split("useCallback(async () => {")[1];
}
// Execute only the refresh callback's source with injected mocks, never the page,
// React hooks, tRPC client, database, or a live endpoint.
function mockedRefresh(name: string, dependencies: Record<string, unknown>): () => Promise<unknown> {
  return new Function(...Object.keys(dependencies), `return async () => {${callbackBody(name)}\n};`)(...Object.values(dependencies));
}
function queryMocks() {
  return {
    trpcUtils: { matchmaking: {
      getCrmMatchDetails: { invalidate: vi.fn().mockResolvedValue(undefined) },
      getSinglesWithoutMatches: { invalidate: vi.fn().mockResolvedValue(undefined) },
    } },
    refetchMatchIndex: vi.fn().mockResolvedValue({ data: [] }),
    refetchResponses: vi.fn().mockResolvedValue({ data: {} }),
  };
}

describe("CRM response refresh — offline source contracts (not interaction tests)", () => {
  it("enables admin-only response-summary focus refresh without polling", () => {
    const query = section("= trpc.matchmaking.getResponseSummaries.useQuery", "\n  });");
    expect(query).toContain('enabled: !!user && user.role === "admin"');
    expect(query).toContain("refetchOnWindowFocus: true");
    expect(query).not.toContain("refetchInterval");
    const refresh = section("const refetchMatches", "\n  const matchIndexReady");
    expect(refresh).toContain("refetchResponses()");
    expect(refresh).toMatch(/\}, \[[^\]]*refetchResponses/);
    expect(source.indexOf("refetch: refetchResponses")).toBeLessThan(source.indexOf("const refetchMatches"));
  });

  it("keeps the general refresh wired to the shared refresh and the separate response button", () => {
    expect(callbackBody("refreshScoringData")).toContain("refetchMatches()");
    expect(source).toContain("onClick={() => void refreshScoringData()}");
    expect(source).toContain("refresh={() => void refetchResponses()}");
  });
});

describe("CRM response refresh — offline source-extracted callbacks with mocks (not React/browser integration)", () => {
  it("match refresh invalidates details and awaits both the index and response summaries", async () => {
    const mocks = queryMocks();
    let resolveResponses!: (value: unknown) => void;
    mocks.refetchResponses.mockImplementation(() => new Promise(resolve => { resolveResponses = resolve; }));
    let completed = false;
    const pending = mockedRefresh("refetchMatches", mocks)().then(() => { completed = true; });
    await Promise.resolve();
    expect(mocks.trpcUtils.matchmaking.getCrmMatchDetails.invalidate).toHaveBeenCalledWith(undefined, { refetchType: "none" });
    expect(mocks.refetchMatchIndex).toHaveBeenCalledOnce();
    expect(mocks.refetchResponses).toHaveBeenCalledOnce();
    expect(mocks.trpcUtils.matchmaking.getSinglesWithoutMatches.invalidate).toHaveBeenCalledWith();
    expect(completed).toBe(false);
    resolveResponses({ data: {} });
    await pending;
    expect(completed).toBe(true);
  });

  it("general refresh includes response summaries through the shared match refresh", async () => {
    const mocks = queryMocks();
    const dependencies = {
      activeTab: "matches", invalidateScoringPreviews: vi.fn(),
      refetchSingles: vi.fn().mockResolvedValue({ data: [] }),
      refetchMatches: mockedRefresh("refetchMatches", mocks),
      refetchUnmatched: vi.fn(), refetchAllSinglesForCompat: vi.fn(),
    };
    await mockedRefresh("refreshScoringData", dependencies)();
    expect(dependencies.refetchSingles).toHaveBeenCalledOnce();
    expect(mocks.refetchMatchIndex).toHaveBeenCalledOnce();
    expect(mocks.refetchResponses).toHaveBeenCalledOnce();
  });

  it("an externally recorded modern yes clears the warning when the summary is refreshed (pure synthetic state)", async () => {
    const now = 2_000_000_000;
    const day = 24 * 60 * 60 * 1000;
    const rows: ResponseMatch[] = [1, 2, 3].map(id => ({
      id, singleAId: 10, singleBId: 20, status: "expired", proposedAt: now - (7 - id) * day,
      approvedByA: false, approvedByB: false,
    }));
    const deliveries = rows.map(row => ({ matchId: row.id, singleId: 10, status: "accepted", acceptedAt: row.proposedAt, attemptType: "initial" }));
    let summaries = buildMatchResponseSummaries(rows, deliveries, now);
    expect(summaries[10].needsFollowup).toBe(true);
    expect(summaries[10].consecutiveUnanswered).toBe(3);
    const externallyUpdated = rows.map(row => row.id === 3 ? { ...row, approvedByA: true, tokenAUsedAt: now - 1000 } : row);
    const mocks = queryMocks();
    mocks.refetchResponses.mockImplementation(async () => ({ data: summaries = buildMatchResponseSummaries(externallyUpdated, deliveries, now) }));
    expect(summaries[10].needsFollowup).toBe(true); // Cached until refresh, despite the external answer.
    await mockedRefresh("refetchMatches", mocks)();
    expect(summaries[10].respondedCount).toBe(1);
    expect(summaries[10].unansweredCount).toBe(2);
    expect(summaries[10].consecutiveUnanswered).toBe(0);
    expect(summaries[10].needsFollowup).toBe(false);
    expect(rows[2].approvedByA).toBe(false); // No mutation or backfill of the original snapshot.
  });
});

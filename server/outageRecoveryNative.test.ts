import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { processOutageRecoveryCampaign } from "./outageRecoveryCampaign";

describe("prepared outage campaign native heartbeat", () => {
  it("stays paused with the exact native preparation payload", async () => {
    const result = await processOutageRecoveryCampaign({ featureEnabled: true, managedTaskVerified: true,
      taskUid: "synthetic-native-owner", dryRun: true });
    expect(result).toMatchObject({ skipped: "paused_or_unverified", dryRun: true, claims: 0, accepted: 0, scanned: 0 });
  });
  it("cannot read or send when payload approval is missing even if adapters were supplied", async () => {
    const forbidden = vi.fn(() => { throw new Error("no side effect permitted"); });
    const result = await processOutageRecoveryCampaign({ featureEnabled: true, managedTaskVerified: true,
      taskUid: "synthetic-native-owner", dryRun: false }, {
      readGate: forbidden, readDue: forbidden, refreshEligibility: forbidden,
      claim: forbidden, finish: forbidden, deliver: forbidden,
    });
    expect(result.skipped).toBe("paused_or_unverified");
    expect(forbidden).not.toHaveBeenCalled();
  });
  it("places the preparation call after native authentication, owner lookup and feature flag", () => {
    const source = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
    const start = source.indexOf('app.post("/api/scheduled/lifecycle-automation"');
    const end = source.indexOf('app.post("/api/scheduled/boost-lifecycle"', start);
    const handler = source.slice(start, end);
    const call = handler.indexOf("await processOutageRecoveryCampaign(");
    expect(call).toBeGreaterThan(handler.indexOf("await sdk.authenticateRequest"));
    expect(call).toBeGreaterThan(handler.indexOf('skipped: "orphan"'));
    expect(call).toBeGreaterThan(handler.indexOf("if (!settings?.isEnabled)"));
    expect(handler).toContain("managedTaskVerified: isCron");
    expect(handler).toContain("taskUid: isCron ? taskUid : undefined");
    expect(handler.slice(call, handler.indexOf("const now = Date.now()", call))).toContain("dryRun: true");
    expect(handler.slice(call, handler.indexOf("const now = Date.now()", call))).not.toContain("approvedPayloadHash");
  });
});

import { describe, expect, it, vi } from "vitest";
import { createOutageRecoveryRouter } from "./outageRecoveryRouter";
import { OutageRecoveryRateLimiter } from "./outageRecovery";

const identity = { name: "נועם דוגמה", email: "person@example.com", phone: "0501234567", product: "database",
  emailConsent: true, smsConsent: false };
function context(team = false) {
  return { req: { socket: { remoteAddress: "192.0.2.123" } }, res: { setHeader: vi.fn() },
    user: null, teamMember: team ? { id: 1, role: "team", name: "Synthetic", email: "staff@example.com" } : null } as any;
}
const status = { suspended: true, promotion: { active: false, code: "LOVE20" as const, percent: 20 as const,
  startedAt: null, endsAt: null } };

describe("outage recovery standalone router", () => {
  it("public status is exactly identity-free and no-store", async () => {
    const ctx = context();
    const router = createOutageRecoveryRouter({ status: async () => status });
    expect(await router.createCaller(ctx).status()).toEqual(status);
    expect(ctx.res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store, max-age=0");
    expect(Object.keys(status.promotion).sort()).toEqual(["active", "code", "endsAt", "percent", "startedAt"]);
  });
  it("returns only success even if mocked persistence returns extra identity", async () => {
    const save = vi.fn(async () => ({ success: true, ...identity } as any));
    const ctx = context();
    expect(await createOutageRecoveryRouter({ saveInterest: save }).createCaller(ctx).saveInterest(identity as any)).toEqual({ success: true });
    expect(save).toHaveBeenCalledWith(identity);
    expect(ctx.res.setHeader).toHaveBeenCalledWith("Pragma", "no-cache");
  });
  it("sanitizes raw storage errors and never claims success on failure", async () => {
    const router = createOutageRecoveryRouter({ saveInterest: async () => { throw new Error("secret person@example.com"); } });
    await expect(router.createCaller(context()).saveInterest(identity as any)).rejects.toThrow("לא ניתן להשלים");
    try { await router.createCaller(context()).saveInterest(identity as any); } catch (error) {
      expect(String(error)).not.toContain("person@example.com");
    }
  });
  it("rejects invalid input before storage and still sets no-store headers", async () => {
    const save = vi.fn(); const ctx = context();
    const caller = createOutageRecoveryRouter({ saveInterest: save }).createCaller(ctx);
    await expect(caller.saveInterest({ ...identity, emailConsent: false, smsConsent: false } as any)).rejects.toThrow();
    await expect(caller.saveInterest({ ...identity, processToken: "forbidden" } as any)).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
    expect(ctx.res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store, max-age=0");
  });
  it("staff summary/preview refuse public access and never invoke provider or activation", async () => {
    const summary = vi.fn(async () => ({ campaign: "outage-recovery-dec2026" as const, generatedAt: 1,
      products: [], countsAreRequestsNotDispatchEligibility: true, broadAudienceStaged: false }));
    const router = createOutageRecoveryRouter({ summary, status: async () => status });
    await expect(router.createCaller(context()).summary()).rejects.toThrow();
    await expect(router.createCaller(context()).preview()).rejects.toThrow();
    expect(summary).not.toHaveBeenCalled();
    expect(await router.createCaller(context(true)).preview()).toMatchObject({ dispatchEnabled: false,
      status, summary: { products: [], broadAudienceStaged: false } });
    expect(Object.keys(router._def.procedures).sort()).toEqual(["preview", "saveInterest", "status", "summary"]);
  });
  it("rejects excessive interest writes before storage and does not affect Grow quotas", async () => {
    const save = vi.fn(async () => ({ success: true as const }));
    const limiter = new OutageRecoveryRateLimiter();
    const caller = createOutageRecoveryRouter({ saveInterest: save, status: async () => status, limiter }).createCaller(context());
    for (let i = 0; i < 8; i++) await caller.saveInterest(identity as any);
    await expect(caller.saveInterest(identity as any)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(save).toHaveBeenCalledTimes(8);
    expect(await caller.status()).toEqual(status);
  });
});

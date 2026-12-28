import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
const effects = vi.hoisted(() => ({ db: vi.fn(), provider: vi.fn(), email: vi.fn() }));
vi.mock("./db", () => ({ getDb: effects.db, resetDb: vi.fn() }));
vi.mock("./growPayment", () => ({ createPaymentProcess: effects.provider }));
vi.mock("./brevo", () => ({ sendEmail: effects.email, addContactToList: vi.fn() }));
vi.mock("./storage", () => ({ storagePut: vi.fn() }));
import { appRouter, addToPaymentLogBuffer } from "./routers";
let peer = 0;
function ctx(user: TrpcContext["user"] = null, teamMember: TrpcContext["teamMember"] = null) {
  return { user, teamMember, req: { socket: { remoteAddress: `192.0.2.${++peer}` }, headers: {} }, res: { setHeader: vi.fn() } } as unknown as TrpcContext;
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "test"); vi.stubEnv("JWT_SECRET", "synthetic-log-access-only");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External requests forbidden"); }));
  effects.db.mockImplementation(() => { throw new Error("Live DB forbidden"); });
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function noEffects() { Object.values(effects).forEach(fn => expect(fn).not.toHaveBeenCalled()); expect(fetch).not.toHaveBeenCalled(); }
describe("actual payment log procedures", () => {
  it.each(["synthetic-log-ac", "", "arbitrary"])("rejects anonymous access even with an old key %s", async key => {
    const caller = appRouter.createCaller(ctx());
    await expect(caller.payment.getLogs({ last: 1, key } as any)).rejects.toMatchObject({ code: "UNAUTHORIZED" }); noEffects();
  });
  it("fails closed without JWT_SECRET", async () => {
    vi.stubEnv("JWT_SECRET", "");
    await expect(appRouter.createCaller(ctx()).payment.getLogs({ last: 1 })).rejects.toMatchObject({ code: "UNAUTHORIZED" }); noEffects();
  });
  it("allows an authenticated administrator without any signing-secret fragment", async () => {
    addToPaymentLogBuffer("synthetic-staff-log-marker");
    const result = await appRouter.createCaller(ctx({ id: 1, role: "admin" } as any)).payment.getLogs({ last: 1 });
    expect(result.logs).toEqual([expect.stringMatching(/^\[[^\]]+\] synthetic-staff-log-marker$/)]); noEffects();
  });
  it("rejects a non-admin Manus user", async () => {
    await expect(appRouter.createCaller(ctx({ id: 1, role: "user" } as any)).payment.getLogs({ last: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" }); noEffects();
  });
  it("allows an authenticated staff identity", async () => {
    expect((await appRouter.createCaller(ctx(null, { id: 1 } as any)).payment.getLogs({ last: 1 })).logs).toHaveLength(1); noEffects();
  });
  it.each([
    { product: "guide\nforged", step: "sdk" },
    { product: "guide", step: "sdk\nforged" },
    { product: "guide", step: "sdk", detail: "x".repeat(1001) },
    { product: "guide", step: "sdk", email: "x".repeat(321) },
  ])("rejects forged or oversized telemetry %#", async input => {
    await expect(appRouter.createCaller(ctx()).payment.logStep(input)).rejects.toMatchObject({ code: "BAD_REQUEST" }); noEffects();
  });
  it("redacts credentials and prevents multiline log injection", async () => {
    await appRouter.createCaller(ctx()).payment.logStep({ product: "guide", step: "sdk_failure", email: "synthetic@example.test", detail: 'userId="synthetic-user-secret" pageCode=abcdef123456 processToken="opaque-secret-process"\nforged-log' });
    const { logs } = await appRouter.createCaller(ctx({ id: 1, role: "admin" } as any)).payment.getLogs({ last: 1 });
    expect(logs[0]).toContain("emailDomain=example.test");
    expect(logs[0]).not.toMatch(/synthetic-user-secret|abcdef123456|opaque-secret-process|\n/); noEffects();
  });
});

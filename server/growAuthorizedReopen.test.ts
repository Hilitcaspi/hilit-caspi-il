import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { TrpcContext } from "./_core/context";

const effects = vi.hoisted(() => ({ getDb: vi.fn(() => { throw new Error("No live database in availability test"); }) }));
vi.mock("./db", () => ({ getDb: effects.getDb, resetDb: vi.fn() }));
import { appRouter } from "./routers";
import { GROW_API_CHECKOUT_SUSPENDED, getGrowApiCheckoutAvailability } from "../shared/growApiSecurity";

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("owner and Grow authorized reopening, 28 December 2026", () => {
  it("reports source-controlled availability without treating it as paid proof", () => {
    expect(GROW_API_CHECKOUT_SUSPENDED).toBe(false);
    expect(getGrowApiCheckoutAvailability()).toEqual({ available: true, reason: null, message: null });
  });

  it("returns the same availability through the real public route without database or provider calls", async () => {
    const fetch = vi.fn(() => { throw new Error("No provider in availability test"); });
    vi.stubGlobal("fetch", fetch);
    const ctx = { user: null, req: { protocol: "https", headers: {}, socket: { remoteAddress: "198.51.100.240" } }, res: {} } as TrpcContext;
    await expect(appRouter.createCaller(ctx).payment.checkoutAvailability()).resolves.toEqual({ available: true, reason: null, message: null });
    expect(effects.getDb).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the official public SDK and does not restore relay, private readiness gates or fetch patches", () => {
    const source = readFileSync(resolve(process.cwd(), "client/src/components/GrowWallet.tsx"), "utf8");
    expect(source).toContain('const GROW_SDK_URL = "https://cdn.meshulam.co.il/sdk/gs.min.js"');
    expect(source).not.toMatch(/growRuntime|__growServicesLoaded|window\.fetch\s*=|globalThis\.fetch\s*=|grow-proxy\.hilitcaspi\.workers\.dev/);
  });
});

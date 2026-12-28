import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isGrowPaymentRendererReady, isGrowWalletVisible } from "../client/src/lib/growSdkReadiness";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden in synthetic SDK tests"); }));
  vi.stubEnv("DATABASE_URL", "");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const source = readFileSync(resolve(process.cwd(), "client/src/components/GrowWallet.tsx"), "utf8");
describe("Grow wallet public SDK readiness", () => {
  it.each([undefined, {}, { init: () => undefined }, { renderPaymentOptions: () => undefined },
    { init: "loading", renderPaymentOptions: () => undefined },
    { init: () => undefined, renderPaymentOptions: "loading" }])("rejects incomplete public API %j", growPayment => {
    expect(isGrowPaymentRendererReady({ growPayment })).toBe(false);
  });
  it("requires BOTH callable public methods, without any private globals", () => {
    expect(isGrowPaymentRendererReady({ growPayment: { init: () => undefined, renderPaymentOptions: () => undefined } })).toBe(true);
  });
  it("never reads or trusts retired native readiness flags", () => {
    const privateRead = vi.fn(() => { throw new Error("Private SDK field forbidden"); });
    const host = { growPayment: { init: () => undefined, renderPaymentOptions: () => undefined } };
    Object.defineProperty(host, "__growServicesLoaded", { get: privateRead });
    Object.defineProperty(host, "growRuntime", { get: privateRead });
    expect(isGrowPaymentRendererReady(host)).toBe(true);
    expect(privateRead).not.toHaveBeenCalled();
  });
  it("fails closed for a throwing public API getter", () => {
    expect(isGrowPaymentRendererReady({ get growPayment(): never { throw new Error("partial boot"); } })).toBe(false);
  });
  it("keeps the standalone visibility helper truthful without making it a checkout gate", () => {
    expect(isGrowWalletVisible({ display: "block", visibility: "hidden", opacity: "0" })).toBe(false);
    expect(isGrowWalletVisible({ display: "none", visibility: "visible", opacity: "1" })).toBe(false);
    expect(isGrowWalletVisible({ display: "block", visibility: "visible", opacity: "1" })).toBe(true);
    expect(source).not.toContain("waitForGrowWalletOpen");
  });
  it("rechecks public readiness after creation and performs one bounded render", () => {
    const create = source.indexOf("const result = await createProcessMutation.mutateAsync");
    expect(create).toBeGreaterThan(-1);
    expect(source.indexOf("await renderGrowPaymentOptions(result.authCode, logStep, isCurrentAttempt)", create)).toBeGreaterThan(create);
    expect(source).toContain("await waitForGrowRuntime();");
    expect(source).toContain("boundedGrowOperation(sdk.renderPaymentOptions(authCode), GROW_RUNTIME_TIMEOUT_MS");
    expect(source).not.toContain("for (let attempt = 1; attempt <= 2; attempt++)");
    expect(source).toContain("const GROW_RUNTIME_TIMEOUT_MS = 35_000");
  });
  it("completes bounded public initialization before process creation", () => {
    const init = source.indexOf("await boundedGrowOperation(window.growPayment.init({");
    const wait = source.indexOf("await waitForGrowRuntime(GROW_RUNTIME_TIMEOUT_MS)", init);
    const create = source.indexOf("const result = await createProcessMutation.mutateAsync", wait);
    expect(init).toBeGreaterThan(-1);
    expect(wait).toBeGreaterThan(init);
    expect(create).toBeGreaterThan(wait);
    expect(source).not.toMatch(/__growServicesLoaded|servicesReadyAt/);
  });
  it("classifies SDK failures separately from createProcess incidents", () => {
    const init = source.indexOf('let failureStage: "createProcess" | "sdk_failure"');
    const creating = source.indexOf('failureStage = "createProcess"', init + 1);
    const create = source.indexOf("const result = await createProcessMutation.mutateAsync", creating);
    const sdk = source.indexOf('failureStage = "sdk_failure"', create);
    expect(init).toBeGreaterThan(-1);
    expect(creating).toBeGreaterThan(init);
    expect(create).toBeGreaterThan(creating);
    expect(sdk).toBeGreaterThan(create);
    expect(source.indexOf("stage: failureStage", sdk)).toBeGreaterThan(sdk);
  });
  it("does not report expected or proven pre-provider validation rejections as payment failures", () => {
    const caught = source.indexOf("const expectedRejection = isExpectedCheckoutRejection(technicalMessage)");
    const guard = source.indexOf("if (!expectedRejection && !safeInputRejection)", caught);
    expect(caught).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(caught);
    expect(source.indexOf("reportFailureMutation.mutate", guard)).toBeGreaterThan(guard);
  });
  it("uses the official CDN without injecting a proxy or patching fetch", () => {
    expect(source).toContain('const GROW_SDK_URL = "https://cdn.meshulam.co.il/sdk/gs.min.js"');
    expect(source).not.toContain('const GROW_SDK_URL = "/grow-sdk/gs.min.js"');
    expect(source).not.toContain("grow-proxy.hilitcaspi.workers.dev");
    expect(source).not.toMatch(/window\.fetch\s*=|globalThis\.fetch\s*=|__growFetchPatched/);
  });
});

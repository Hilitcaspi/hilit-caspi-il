import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer, request as httpRequest, type Server } from "node:http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import superjson from "superjson";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { TrpcContext } from "./_core/context";

const state = vi.hoisted(() => ({ suspended: false }));
const effects = vi.hoisted(() => ({ db: vi.fn(), provider: vi.fn(), email: vi.fn(), notify: vi.fn(), webhook: vi.fn() }));
// Synchronous mock avoids concurrent dynamic-import/mock-factory races in a batch.
// The production source-controlled policy is never changed by this harness.
vi.mock("../shared/growApiSecurity", () => ({
  get GROW_API_CHECKOUT_SUSPENDED() { return state.suspended; },
  GROW_API_SUSPENSION_MESSAGE: "התשלום באתר אינו זמין כרגע עקב בדיקת אבטחה של ספק התשלום. אין לנסות לשלם שוב עד לחידוש השירות. אם כבר בוצע ניסיון תשלום, יש לבדוק את מצבו לפני תשלום נוסף.",
}));
vi.mock("./db", () => ({ getDb: effects.db, resetDb: vi.fn() }));
vi.mock("./growPayment", () => ({ createPaymentProcess: effects.provider }));
vi.mock("./brevo", () => ({ sendEmail: effects.email, addContactToList: vi.fn() }));
vi.mock("./_core/notification", () => ({ notifyOwner: effects.notify }));
vi.mock("./storage", () => ({ storagePut: vi.fn() }));

import { appRouter } from "./routers";
import { GrowPaymentRateLimiter, GROW_PAYMENT_RATE_QUOTAS, GROW_PAYMENT_MAX_RATE_KEYS, GROW_PAYMENT_RATE_LIMIT_MESSAGE, createGrowPaymentIngressMiddleware, isGrowPaymentIngress } from "./growPaymentRateLimit";
import { GROW_API_SUSPENSION_MESSAGE } from "../shared/growApiSecurity";

let clock = Date.UTC(2026, 11, 24, 12);
let server: Server | undefined;
const base = { product: "guide" as const, email: "synthetic@example.test", checkoutAttemptId: "11111111-1111-4111-8111-111111111111" };
const customer = { fullName: "Synthetic Checkout", phone: "0500000000" };
const peer = (remoteAddress = "192.0.2.1", forwarded = "198.51.100.1") => ({ socket: { remoteAddress }, ip: forwarded, headers: { "x-forwarded-for": forwarded, "cf-connecting-ip": forwarded } }) as any;
function noEffects() { Object.values(effects).forEach(effect => expect(effect).not.toHaveBeenCalled()); expect(fetch).not.toHaveBeenCalled(); }
beforeEach(() => {
  vi.clearAllMocks(); state.suspended = false; clock += 120_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.stubEnv("JWT_SECRET", "synthetic-http-checkout-secret-not-live"); vi.stubEnv("NODE_ENV", "test");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("All external requests forbidden"); }));
  effects.db.mockImplementation(() => { throw new Error("No database access allowed"); });
  effects.provider.mockImplementation(() => { throw new Error("No provider access allowed"); });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined; }
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

async function start(store = new GrowPaymentRateLimiter()) {
  const app = express();
  app.set("trust proxy", 1); // Matches production, but the payment helper ignores req.ip.
  app.use(createGrowPaymentIngressMiddleware(store));
  app.use(express.json());
  for (const path of ["/api/grow/webhook", "/api/grow/live-webhook"]) {
    app.post(path, (req, res) => { effects.webhook(req.body); res.json({ ok: true }); });
  }
  app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext: ({ req, res }) => ({ req, res, user: null, teamMember: null }) }));
  server = createServer(app);
  await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  async function call(path: string, body?: unknown, headers: Record<string, string> = {}, method = "POST") {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return new Promise<{ status: number; body: any; headers: any }>((resolve, reject) => {
      const request = httpRequest({ host: "127.0.0.1", port, path, method, headers: { ...(payload ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) } : {}), ...headers } }, response => {
        let data = ""; response.setEncoding("utf8"); response.on("data", chunk => { data += chunk; });
        response.on("end", () => { resolve({ status: response.statusCode!, body: data ? JSON.parse(data) : null, headers: response.headers }); });
      });
      request.on("error", reject); if (payload) request.write(payload); request.end();
    });
  }
  const rpc = (name: string, input: unknown, headers?: Record<string, string>) => call(`/api/trpc/payment.${name}`, superjson.serialize(input), headers);
  const batch = (names: string[], inputs: unknown[]) => call(`/api/trpc/${names.join(",")}?batch=1`, Object.fromEntries(inputs.map((input, i) => [i, superjson.serialize(input)])));
  return { call, rpc, batch, store };
}
function resultData(response: { body: any }) { return superjson.deserialize(response.body.result.data) as any; }

describe("bounded per-process payment quotas", () => {
  it("cannot reset the socket quota through arbitrary forwarded IPs, products or email", () => {
    const store = new GrowPaymentRateLimiter();
    for (let i = 0; i < GROW_PAYMENT_RATE_QUOTAS.createProcess.peer; i++) expect(store.consume(peer("192.0.2.1", `198.51.100.${i}`), "createProcess", 1, clock)).toBe(true);
    expect(store.consume(peer("192.0.2.1", "203.0.113.99"), "createProcess", 1, clock)).toBe(false);
    expect(store.consume(peer("192.0.2.2"), "createProcess", 1, clock)).toBe(true);
    noEffects();
  });
  it("a saturated abusive peer cannot exhaust the global allowance of other buyers", () => {
    const store = new GrowPaymentRateLimiter();
    expect(store.consume(peer("192.0.2.1"), "createProcess", 8, clock)).toBe(true);
    for (let i = 0; i < 1000; i++) expect(store.consume(peer("192.0.2.1"), "createProcess", 1, clock)).toBe(false);
    for (let i = 2; i <= 15; i++) expect(store.consume(peer(`192.0.2.${i}`), "createProcess", 8, clock)).toBe(true);
    expect(store.consume(peer("192.0.2.16"), "createProcess", 1, clock)).toBe(false);
    noEffects();
  });
  it("rejected oversized work cannot drain an otherwise unused provider allowance", () => {
    const store = new GrowPaymentRateLimiter();
    expect(store.consume(peer("192.0.2.1"), "createProcess", 1000, clock)).toBe(false);
    expect(store.consume(peer("192.0.2.2"), "createProcess", 8, clock)).toBe(true);
    expect(store.consume(peer("192.0.2.1"), "createProcess", 1, clock)).toBe(false);
    expect(store.size).toBe(3);
    noEffects();
  });
  it("normalizes IPv4-mapped peers and missing sockets share a safe quota", () => {
    const store = new GrowPaymentRateLimiter();
    expect(store.consume(peer("::ffff:192.0.2.1"), "createProcess", 8, clock)).toBe(true);
    expect(store.consume(peer("192.0.2.1"), "createProcess", 1, clock)).toBe(false);
    expect(store.consume(peer(undefined as any), "createProcess", 8, clock)).toBe(false); // default peer remains the same
    const unknown = { socket: {}, headers: { "x-forwarded-for": "1.2.3.4" } } as any;
    expect(store.consume(unknown, "createProcess", 8, clock)).toBe(true);
    expect(store.consume({ headers: {} } as any, "createProcess", 1, clock)).toBe(false);
    noEffects();
  });
  it("charges a global quota across peers and expires fixed windows", () => {
    const store = new GrowPaymentRateLimiter();
    for (let i = 1; i <= 15; i++) expect(store.consume(peer(`192.0.2.${i}`), "createProcess", 8, clock)).toBe(true);
    expect(store.consume(peer("192.0.2.16"), "createProcess", 1, clock)).toBe(false);
    expect(store.consume(peer("192.0.2.1"), "createProcess", 1, clock + 60_000)).toBe(true);
    noEffects();
  });
  it("caps active memory without eviction allowing identity churn to reset limits", () => {
    const store = new GrowPaymentRateLimiter(3);
    expect(store.consume(peer("192.0.2.1"), "createProcess", 1, clock)).toBe(true);
    expect(store.consume(peer("192.0.2.2"), "createProcess", 1, clock)).toBe(true);
    expect(store.consume(peer("192.0.2.3"), "createProcess", 1, clock)).toBe(false);
    expect(store.size).toBe(3);
    expect(store.consume(peer("192.0.2.3"), "createProcess", 1, clock + 60_000)).toBe(true);
    expect(store.size).toBeLessThanOrEqual(GROW_PAYMENT_MAX_RATE_KEYS);
    for (const weight of [0, -1, 1.1, NaN, Infinity]) expect(store.consume(peer(), "createProcess", weight, clock)).toBe(false);
    noEffects();
  });
  it("reconciles the /api mounted general limiter with weighted payment ingress", () => {
    expect(isGrowPaymentIngress({ path: "/trpc/payment.createProcess", originalUrl: "/api/trpc/payment.createProcess?batch=1" })).toBe(true);
    expect(isGrowPaymentIngress({ path: "/api/grow/webhook" })).toBe(true);
    expect(isGrowPaymentIngress({ path: "/api/grow-proxy/anything" })).toBe(true);
    expect(isGrowPaymentIngress({ path: "/api/trpc/leads.submit" })).toBe(false);
    const source = readFileSync("server/_core/index.ts", "utf8");
    expect(source.indexOf("app.use(createGrowPaymentIngressMiddleware())")).toBeLessThan(source.indexOf('app.use(express.json({ limit: "10mb" }))'));
    expect(source).toContain("isGrowPaymentIngress(req)");
    noEffects();
  });
});

describe("real HTTP tRPC payment ingress and procedures, external effects blocked", () => {
  it("requires an intent on the real HTTP create route and rejects wrong-product and forged tokens", async () => {
    const h = await start();
    const issued = await h.rpc("issueCheckoutIntent", base);
    expect(issued.status).toBe(200);
    const { paymentIntent } = resultData(issued);
    for (const input of [{ ...base, product: "course", paymentIntent }, { ...base, paymentIntent: "forged" }, base]) {
      const response = await h.rpc("createProcess", { ...input, ...customer });
      expect(response.status).toBe(403);
      expect(response.body.error.json.data.code).toBe("FORBIDDEN");
    }
    noEffects();
  });
  it("per-procedure issuance quotas apply to each member of a tRPC batch, not just one HTTP request", async () => {
    const h = await start();
    const response = await h.batch(Array(13).fill("payment.issueCheckoutIntent"), Array(13).fill(base));
    expect(response.status).toBe(207);
    expect(response.body.slice(0, 12).every((item: any) => Boolean(item.result))).toBe(true);
    expect(response.body[12].error.json.data.code).toBe("TOO_MANY_REQUESTS");
    expect(response.body[12].error.json.message).toBe(GROW_PAYMENT_RATE_LIMIT_MESSAGE);
    noEffects();
  });
  it("per-procedure create quotas apply to batched forged attempts before database/provider", async () => {
    const h = await start();
    // Warm the router's dynamic policy import before parallel batch dispatch;
    // Vitest otherwise races its mocked namespace with the real true policy.
    expect((await h.rpc("createProcess", { ...base, ...customer, paymentIntent: "forged" })).status).toBe(403);
    clock += 120_000;
    const response = await h.batch(Array(9).fill("payment.createProcess"), Array(9).fill({ ...base, ...customer, paymentIntent: "forged" }));
    expect(response.status).toBe(207);
    expect(response.body.slice(0, 8).map((item: any) => ({ code: item.error.json.data.code, message: item.error.json.message }))).toEqual(Array(8).fill({ code: "FORBIDDEN", message: "לא ניתן לאמת את בקשת התשלום. יש לחזור לפרטי הרכישה ולבדוק את מצב הניסיון לפני המשך." }));
    expect(response.body[8].error.json.data.code).toBe("TOO_MANY_REQUESTS");
    noEffects();
  });
  it("blocks oversized and mixed batches before any procedure dispatch", async () => {
    const h = await start();
    const names = [...Array(20).fill("system.health"), "payment.issueCheckoutIntent"];
    const response = await h.batch(names, Array(21).fill(base));
    expect(response.status).toBe(429); expect(response.headers["retry-after"]).toBe("60");
    expect(response.body).toEqual({ error: GROW_PAYMENT_RATE_LIMIT_MESSAGE });
    noEffects();
  });
  it("weights ALL members of a mixed batch, preventing the general-limiter skip from being a bypass", async () => {
    const h = await start();
    for (let i = 0; i < 12; i++) {
      const response = await h.batch([...Array(19).fill("system.health"), "payment.issueCheckoutIntent"], [...Array(19).fill({ timestamp: 1 }), base]);
      expect(response.status).not.toBe(429);
    }
    const blocked = await h.rpc("issueCheckoutIntent", base);
    expect(blocked.status).toBe(429);
    noEffects();
  });
  it("suspension precedes authorization and all DB/provider work on actual single and batch routes", async () => {
    const h = await start(); state.suspended = true;
    for (const name of ["issueCheckoutIntent", "createProcess"]) {
      const response = await h.rpc(name, { ...base, ...customer });
      expect(response.status).toBe(503); expect(response.body.error.json.message).toBe(GROW_API_SUSPENSION_MESSAGE);
    }
    const response = await h.batch(["payment.issueCheckoutIntent", "payment.createProcess", "payment.createProcess"], [null, { ...base, ...customer, paymentIntent: "forged" }, { ...base, ...customer }]);
    expect(response.status).toBe(503);
    expect(response.body.every((item: any) => item.error.json.message === GROW_API_SUSPENSION_MESSAGE)).toBe(true);
    noEffects();
  });
  it("bounds both webhook paths using socket and global quotas without treating origin as authorization", async () => {
    const h = await start();
    for (let i = 0; i < 120; i++) {
      const response = await h.call(i % 2 ? "/api/grow/webhook" : "/api/grow/live-webhook", { synthetic: true }, { "x-forwarded-for": `198.51.100.${i}`, "origin": "https://forged.invalid" });
      expect(response.status).toBe(200);
    }
    effects.webhook.mockClear();
    const blocked = await h.call("/api/grow/webhook", { synthetic: true }, { "x-forwarded-for": "203.0.113.1" });
    expect(blocked.status).toBe(429); noEffects();
  });
  it("keeps unrelated routes outside the dedicated payment rate policy", async () => {
    const h = await start(new GrowPaymentRateLimiter(0));
    const response = await h.call(`/api/trpc/system.health?input=${encodeURIComponent(JSON.stringify(superjson.serialize({ timestamp: 1 })))}`, undefined, {}, "GET");
    expect(response.status).toBe(200); noEffects();
  });
});

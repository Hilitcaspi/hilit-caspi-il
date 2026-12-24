import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

const effects = vi.hoisted(() => ({
  getDb: vi.fn(() => { throw new Error("Synthetic database access forbidden"); }),
  resetDb: vi.fn(),
  log: vi.fn(),
  markUncertain: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: effects.getDb, resetDb: effects.resetDb }));
vi.mock("./routers", () => ({ addToPaymentLogBuffer: effects.log }));
vi.mock("./checkoutReservation", () => ({
  markCheckoutReservationPaymentUncertain: effects.markUncertain,
}));

// The suspension policy and route implementation are deliberately NOT mocked.
import { GROW_API_SUSPENSION_MESSAGE } from "../shared/growApiSecurity";
import { registerGrowProxy } from "./_core/growProxy";

const expectedBody = {
  status: 0,
  err: { category: "provider_security_review", message: GROW_API_SUSPENSION_MESSAGE },
};
const privateMarker = "synthetic-private-do-not-echo";
const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
type LocalResponse = { status: number; body: string; headers: IncomingHttpHeaders };
type RequestOptions = { method?: string; path?: string; headers?: Record<string, string | undefined>; body?: string };

async function startProxy() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  registerGrowProxy(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    }),
  };
}

function requestProxy(port: number, options: RequestOptions = {}): Promise<LocalResponse> {
  const { method = "POST", path = "/api/grow-proxy", headers = {}, body = "" } = options;
  return new Promise((resolve, reject) => {
    // Native HTTP preserves the raw path, including encoded/traversal attempts.
    // This socket is loopback only; global fetch is always a throwing spy.
    const req = httpRequest({
      hostname: "127.0.0.1", port, method, path,
      headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
    }, res => {
      let responseBody = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { responseBody += chunk; });
      res.on("end", () => resolve({ status: res.statusCode || 0, body: responseBody, headers: res.headers }));
      res.on("error", reject);
    });
    req.setTimeout(5_000, () => req.destroy(new Error("Synthetic loopback request timed out")));
    req.on("error", reject);
    req.end(body);
  });
}

describe("retired Grow proxy security tombstone", () => {
  let proxy: Awaited<ReturnType<typeof startProxy>>;
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    fetchSpy = vi.fn(() => { throw new Error("All upstream requests forbidden in security suspension tests"); });
    vi.stubGlobal("fetch", fetchSpy);
    proxy = await startProxy();
  });

  afterEach(async () => {
    try { await proxy?.close(); }
    finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  });

  function expectNoEffects() {
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(effects.getDb).not.toHaveBeenCalled();
    expect(effects.resetDb).not.toHaveBeenCalled();
    expect(effects.markUncertain).not.toHaveBeenCalled();
    expect(effects.log).not.toHaveBeenCalled();
  }

  function expectTombstone(response: LocalResponse, method = "POST") {
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["content-type"]).toMatch(/^application\/json\b/);
    expect(response.headers.location).toBeUndefined();
    expect(Object.keys(response.headers).filter(key => key.startsWith("access-control-"))).toEqual([]);
    expect(JSON.stringify(response)).not.toContain(privateMarker);
    if (method === "HEAD") {
      expect(response.body).toBe("");
      expect(Number(response.headers["content-length"])).toBe(Buffer.byteLength(JSON.stringify(expectedBody)));
    } else {
      expect(JSON.parse(response.body)).toEqual(expectedBody);
    }
    expectNoEffects();
  }

  it.each(methods)("keeps retired SDK assets unavailable for %s without redirects or upstream", async method => {
    for (const path of ["/grow-sdk", "/grow-sdk/", "/grow-sdk/gs.min.js", "/grow-sdk/gs.min.js.orig", "/grow-sdk/sdk/1.3.5/js/mp.min.js", "/grow-sdk/api-versions.json"]) {
      const response = await requestProxy(proxy.port, { method, path, headers: { Origin: `https://${privateMarker}.invalid` } });
      expect(response.status).toBe(410);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      expect(response.headers["content-type"]).toMatch(/^text\/plain\b/);
      expect(response.headers.location).toBeUndefined();
      expect(Object.keys(response.headers).filter(key => key.startsWith("access-control-"))).toEqual([]);
      expect(response.body).toBe(method === "HEAD" ? "" : "The local payment SDK has been retired.");
      expectNoEffects();
    }
  });

  const routeCases = [
    ...methods.map(method => ({ method, path: "/api/grow-proxy" })),
    { method: "POST", path: "/api/grow-proxy/" },
    { method: "POST", path: "/api/grow-proxy/doPayment" },
    { method: "POST", path: "/api/grow-proxy/api/light/web/1.0/chargePaymentToken" },
    { method: "POST", path: "/api/grow-proxy/setBitPayment" },
    { method: "GET", path: "/api/grow-proxy/drawWalletPageData" },
    { method: "PUT", path: "/api/grow-proxy/api/light/server/1.0/createPaymentProcess" },
    { method: "PATCH", path: "/api/grow-proxy/%64oPayment%2f%2e%2e%2fcreatePaymentProcess" },
    { method: "DELETE", path: "/api/grow-proxy/../../api/light/server/1.0/createPaymentProcess" },
  ];
  it.each(routeCases)("rejects $method $path with the exact fixed response", async ({ method, path }) => {
    expectTombstone(await requestProxy(proxy.port, { method, path }), method);
  });

  it("keeps every method closed across legacy mutation, draw, and unknown routes", async () => {
    for (const method of methods) {
      for (const route of ["/doPayment", "/drawWalletPageData", "/api/light/web/1.0/chargePaymentToken", "/unknown/nested/route"]) {
        expectTombstone(await requestProxy(proxy.port, { method, path: `/api/grow-proxy${route}` }), method);
      }
    }
  });

  it("cannot reopen through a query, encoded traversal, target URL, or client override", async () => {
    for (const path of [
      `/api/grow-proxy/doPayment?token=${privateMarker}&suspended=false&available=true`,
      `/api/grow-proxy/%2e%2e/%2e%2e/createPaymentProcess?userId=${privateMarker}`,
      `/api/grow-proxy/https%3A%2F%2Fsynthetic-upstream.invalid%2FdoPayment?target=${privateMarker}`,
      `/api/grow-proxy?url=https%3A%2F%2Fsynthetic-upstream.invalid&proxy=${privateMarker}`,
    ]) {
      expectTombstone(await requestProxy(proxy.port, { path }));
    }
  });

  it.each([
    { label: "forged external Origin", headers: { Origin: `https://${privateMarker}.invalid` } },
    { label: "forged same-site Origin and Referer", headers: { Origin: "https://hilitcaspi.com", Referer: `https://hilitcaspi.com/?proof=${privateMarker}` } },
    { label: "forged X-API-Key and suspension override", headers: { "X-API-Key": privateMarker, "X-Grow-API-Checkout-Suspended": "false" } },
    { label: "preflight authorization headers", headers: { Origin: `https://${privateMarker}.invalid`, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-api-key,content-type" } },
  ])("does not trust $label or reflect CORS", async ({ headers }) => {
    for (const method of ["POST", "OPTIONS"]) {
      expectTombstone(await requestProxy(proxy.port, { method, path: "/api/grow-proxy/doPayment", headers }));
    }
  });

  it.each(["application/json", "application/x-www-form-urlencoded"])(
    "discards synthetic merchant/authorization bodies (%s) without echo or payment-state writes",
    async contentType => {
      // Deliberately no card number, expiry, CVV, or real merchant identifier.
      const fields = {
        userId: privateMarker, pageCode: privateMarker, authCode: privateMarker,
        processToken: privateMarker, sum: "1", successUrl: `https://${privateMarker}.invalid`,
        notifyUrl: `https://${privateMarker}.invalid`, suspended: "false", providerApproved: "true",
      };
      const body = contentType === "application/json" ? JSON.stringify(fields) : new URLSearchParams(fields).toString();
      for (const path of ["/api/grow-proxy", "/api/grow-proxy/doPayment", "/api/grow-proxy/createPaymentProcess"]) {
        expectTombstone(await requestProxy(proxy.port, { path, headers: { "content-type": contentType }, body }));
      }
    },
  );

  it("fails closed for encoded mount separators without reaching a provider", async () => {
    for (const path of ["/api/grow-proxy%2FdoPayment", "/api/grow-proxy%2f..%2fcreatePaymentProcess"]) {
      const response = await requestProxy(proxy.port, { path });
      expect([400, 404, 503]).toContain(response.status);
      expect(response.headers.location).toBeUndefined();
      expect(Object.keys(response.headers).filter(key => key.startsWith("access-control-"))).toEqual([]);
      expect(response.body).not.toContain(privateMarker);
      if (response.status === 503) expectTombstone(response);
      expectNoEffects();
    }
  });
});

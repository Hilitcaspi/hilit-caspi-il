import { describe, it, expect, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "net";
import { registerGrowProxy } from "./_core/growProxy";

/** Real loopback HTTP only; the retired proxy stays closed, with no reopening. */
describe("retired Grow proxy", () => {
  it("returns a closed 503 without echo, reflected CORS or provider egress", async () => {
    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    registerGrowProxy(app);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const port = (server.address() as AddressInfo).port;
    const localFetch = globalThis.fetch;
    // The captured native fetch may only reach our loopback HTTP server.
    // Every request made by route code is fully stubbed and fails offline.
    const providerFetch = vi.fn().mockRejectedValue(new Error("Provider egress forbidden in offline test"));
    vi.stubGlobal("fetch", providerFetch);
    const origin = "https://synthetic-untrusted.example.test";
    const privateValues = ["synthetic-private-page", "synthetic-private-user", "synthetic-private-card-token", origin];
    try {
      const res = await localFetch(`http://127.0.0.1:${port}/api/grow-proxy/api/light/server/1.0/createPaymentProcess`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          Referer: `${origin}/synthetic-checkout`,
        },
        body: JSON.stringify({
          pageCode: privateValues[0], userId: privateValues[1],
          card_token: { paymentData: { data: privateValues[2] } },
          successUrl: `${origin}/synthetic-success`, sum: "299",
        }),
        signal: AbortSignal.timeout(5000),
      });
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ status: 0, err: { category: "provider_security_review" } });
      for (const value of privateValues) expect(text).not.toContain(value);
      expect(providerFetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  }, 10000);
});

/**
 * Retired Grow relay.
 *
 * The former general-purpose proxy accepted arbitrary provider paths, request
 * bodies and reflected CORS. It must never be re-enabled, even after Grow lifts
 * its security suspension. Use Grow's documented native Wallet SDK and narrow,
 * authorized server-side checkout operations instead.
 *
 * No fetch, provider credentials, request-body forwarding, card handling,
 * fallback worker, database access or payment-state writes are permitted here.
 */
import type { Express } from "express";
import { GROW_API_SUSPENSION_MESSAGE } from "../../shared/growApiSecurity";

export function registerGrowProxy(app: Express): void {
  // use() matches the bare route and every subpath, with every HTTP method.
  // No Origin/Referer/header/body can turn this tombstone into a provider call.
  app.use("/api/grow-proxy", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({
      status: 0,
      err: {
        category: "provider_security_review",
        message: GROW_API_SUSPENSION_MESSAGE,
      },
    });
  });
}

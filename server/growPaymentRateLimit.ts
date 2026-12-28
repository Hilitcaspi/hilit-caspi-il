import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { Request, RequestHandler } from "express";
import { TRPCError } from "@trpc/server";
import type { publicProcedure } from "./_core/trpc";

export const GROW_PAYMENT_RATE_LIMIT_MESSAGE = "התקבלו יותר מדי בקשות. יש להמתין מעט ולבדוק את מצב התשלום לפני המשך.";
export const GROW_PAYMENT_RATE_LIMIT_WINDOW_MS = 60_000;
export const GROW_PAYMENT_MAX_BATCH_SIZE = 20;
export const GROW_PAYMENT_MAX_RATE_KEYS = 4096;
// All quotas are per process, NOT shared between replicas. Behind a proxy the
// socket identifies that proxy, so limits are conservatively shared by its users.
// Do not trust req.ip, X-Forwarded-For, or client-supplied identity/capability keys.
export const GROW_PAYMENT_RATE_QUOTAS = {
  issueCheckoutIntent: { peer: 12, global: 180 },
  createProcess: { peer: 8, global: 120 },
  checkoutStatus: { peer: 90, global: 1800 },
  confirmPurchaseTracking: { peer: 30, global: 600 },
  reportFailure: { peer: 12, global: 120 },
  logStep: { peer: 90, global: 1800 },
  getLogs: { peer: 12, global: 120 },
  publicConfig: { peer: 90, global: 1800 },
  rpcIngress: { peer: 240, global: 6000 },
  webhookIngress: { peer: 120, global: 1200 },
  retiredRelayIngress: { peer: 30, global: 300 },
} as const;
export type GrowPaymentRateOperation = keyof typeof GROW_PAYMENT_RATE_QUOTAS;
type PeerRequest = Pick<Request, "socket">;
type Counter = { count: number; expiresAt: number };

function peerKey(req: PeerRequest): string {
  const address = req.socket?.remoteAddress;
  const normalized = address?.startsWith("::ffff:") && isIP(address.slice(7)) === 4 ? address.slice(7) : address;
  const peer = normalized && isIP(normalized) ? normalized : "unknown-peer";
  return createHash("sha256").update(peer).digest("hex");
}
export class GrowPaymentRateLimiter {
  private counters = new Map<string, Counter>();
  constructor(private readonly maxKeys = GROW_PAYMENT_MAX_RATE_KEYS) {}
  get size() { return this.counters.size; }
  consume(req: PeerRequest, operation: GrowPaymentRateOperation, weight = 1, now = Date.now()): boolean {
    if (!Number.isSafeInteger(weight) || weight < 1 || !Number.isSafeInteger(now)) return false;
    this.counters.forEach((counter, key) => {
      if (counter.expiresAt <= now) this.counters.delete(key);
    });
    const quota = GROW_PAYMENT_RATE_QUOTAS[operation];
    const keys = [`${operation}:global`, `${operation}:peer:${peerKey(req)}`];
    const limits = [quota.global, quota.peer];
    const missing = keys.filter(key => !this.counters.has(key)).length;
    // Never evict an active key: random-peer churn must not reset an allowance.
    if (this.counters.size + missing > this.maxKeys) return false;
    const allowed = keys.every((key, i) => (this.counters.get(key)?.count || 0) + weight <= limits[i]);
    // A rejected peer must not drain the shared allowance of other buyers.
    // Retain a bounded, saturated peer counter for abuse accounting; only
    // admitted work consumes the global provider quota.
    const peerCounter = this.counters.get(keys[1]) || { count: 0, expiresAt: now + GROW_PAYMENT_RATE_LIMIT_WINDOW_MS };
    peerCounter.count = Math.min(quota.peer + 1, peerCounter.count + weight);
    this.counters.set(keys[1], peerCounter);
    if (allowed) {
      const globalCounter = this.counters.get(keys[0]) || { count: 0, expiresAt: now + GROW_PAYMENT_RATE_LIMIT_WINDOW_MS };
      globalCounter.count += weight;
      this.counters.set(keys[0], globalCounter);
    }
    return allowed;
  }
}
const limiter = new GrowPaymentRateLimiter();
export function enforceGrowPaymentRateLimit(req: PeerRequest, operation: GrowPaymentRateOperation): void {
  if (!limiter.consume(req, operation)) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: GROW_PAYMENT_RATE_LIMIT_MESSAGE });
  }
}
export const growPaymentProcedureRateLimit: Parameters<typeof publicProcedure.use>[0] = ({ ctx, path, next }) => {
  const name = path.split(".")[1];
  const operation = name === "checkoutStatus" || name === "confirmPurchaseTracking" || name === "reportFailure" || name === "logStep" || name === "getLogs"
    ? name : "publicConfig";
  enforceGrowPaymentRateLimit(ctx.req, operation);
  return next();
};

function ingress(path: string): { operation: GrowPaymentRateOperation; weight: number } | null {
  if (path === "/api/grow" || path.startsWith("/api/grow/")) return { operation: "webhookIngress", weight: 1 };
  if (path === "/api/grow-proxy" || path.startsWith("/api/grow-proxy/")) return { operation: "retiredRelayIngress", weight: 1 };
  if (!path.startsWith("/api/trpc/")) return null;
  let procedurePath: string;
  try { procedurePath = decodeURIComponent(path.slice("/api/trpc/".length)); }
  catch { return { operation: "rpcIngress", weight: GROW_PAYMENT_MAX_BATCH_SIZE + 1 }; }
  const paths = procedurePath.split(",");
  const sensitive = paths.some(value => value.startsWith("payment.") || value === "personalMatchmaking.quote" || value === "coupons.validate");
  return sensitive ? { operation: "rpcIngress", weight: paths.length } : null;
}
/** Reuse this predicate in the general limiter's skip: a mixed batch is charged
 * for ALL its procedures here, and each payment procedure has its own quota.
 */
export function isGrowPaymentIngress(req: Pick<Request, "path"> & Partial<Pick<Request, "originalUrl">>): boolean {
  // Express strips /api from req.path inside app.use('/api', ...).
  return ingress(req.originalUrl?.split("?")[0] || req.path) !== null;
}
export function createGrowPaymentIngressMiddleware(store = limiter): RequestHandler {
  return (req, res, next) => {
    const policy = ingress(req.path);
    if (!policy) return next();
    res.setHeader("Cache-Control", "private, no-store");
    if (policy.weight > GROW_PAYMENT_MAX_BATCH_SIZE || !store.consume(req, policy.operation, policy.weight)) {
      res.setHeader("Retry-After", "60");
      res.status(429).json({ error: GROW_PAYMENT_RATE_LIMIT_MESSAGE });
      return;
    }
    next();
  };
}

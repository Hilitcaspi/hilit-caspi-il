import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { lifecycleRunClaims, lifecycleMessageKeys } from "../drizzle/schema";
import { getDb } from "./db";
import { sendEmail } from "./brevo";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type GrowFulfillmentState = "processing" | "retryable" | "completed" | "reconciliation";
export type GrowFulfillmentStatus = {
  state: GrowFulfillmentState;
  product: string;
  serviceActivated: boolean;
  delivery: "not_started" | "unknown" | "accepted";
};
type Stored = GrowFulfillmentStatus & { version: 1; identity: string; owner: string; leaseUntil: number; reason?: string };
type Input = { transactionId: string; processToken: string; email: string; product: string; amountAgorot: number };
type Scope = { db: Db; input: Input; deliveries: Array<() => Promise<"unknown" | "accepted">>; externalDelivery?: boolean; effects: Array<() => Promise<unknown>> };
const scope = new AsyncLocalStorage<Scope>();
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const growFulfillmentKey = (transactionId: string) => `grow-fulfillment:v1:${hash(transactionId.trim())}`;
const changed = (value: any) => Number(value?.[0]?.affectedRows ?? value?.affectedRows ?? 0);
const isDuplicate = (error: any) => error?.code === "ER_DUP_ENTRY" || error?.cause?.code === "ER_DUP_ENTRY"
  || Number(error?.errno ?? error?.cause?.errno) === 1062;
function decode(value: string | null): Stored {
  try {
    const row = JSON.parse(value || "");
    if (row.version !== 1 || !["processing", "retryable", "completed", "reconciliation"].includes(row.state)
      || !/^[a-f0-9]{64}$/.test(row.identity) || typeof row.owner !== "string"
      || !Number.isSafeInteger(row.leaseUntil) || typeof row.serviceActivated !== "boolean"
      || !["not_started", "unknown", "accepted"].includes(row.delivery) || typeof row.product !== "string") throw new Error();
    return row;
  } catch { throw new Error("grow_fulfillment_claim_invalid"); }
}
async function requireDb() { const db = await getDb(); if (!db) throw new Error("grow_fulfillment_storage_unavailable"); return db; }
/** SELECT-only private status. No provider calls, messages, repair or lazy writes. */
export async function readGrowFulfillmentStatus(transactionId: string): Promise<GrowFulfillmentStatus | null> {
  if (!/^\d{3,30}$/.test(transactionId)) return null;
  const db = await requireDb();
  const [row] = await db.select().from(lifecycleRunClaims).where(eq(lifecycleRunClaims.runKey, growFulfillmentKey(transactionId))).limit(1);
  if (!row) return null;
  const value = decode(row.resultJson);
  return { state: value.state, product: value.product, serviceActivated: value.serviceActivated, delivery: value.delivery };
}
export class GrowReconciliationError extends Error {
  constructor(reason: string) { super(reason); this.name = "GrowReconciliationError"; }
}
/** Owned handlers use the claim's transaction; external service modules retain their own durable proof checks. */
export async function getGrowFulfillmentDb(): Promise<Db | null> { return scope.getStore()?.db ?? getDb(); }
/** Non-core notification/marketing work cannot run before the entitlement transaction commits. */
export async function deferGrowFulfillmentEffect(effect: () => Promise<unknown>) {
  const current = scope.getStore();
  if (current) { current.effects.push(effect); return true; }
  try { return await effect(); } catch { return false; }
}
/** A durable permanent key is committed BEFORE touching an external mail adapter.
 * Unknown acceptance (including crash before invocation) is never retried automatically.
 * The key is transaction + purpose + exact ORIGINAL recipient, never a time window.
 */
export async function sendGrowFulfillmentEmail(input: Parameters<typeof sendEmail>[0]) {
  const current = scope.getStore();
  const email = input.to.email.trim().toLowerCase();
  if (current && email !== current.input.email.trim().toLowerCase()) throw new GrowReconciliationError("grow_delivery_owner_mismatch");
  const db = current?.db ?? await requireDb();
  const transactionId = current?.input.transactionId;
  // Direct legacy callers still get permanent per-recipient/purpose claims.
  const key = `grow-mail:v1:${hash(JSON.stringify([transactionId || "legacy", email, input.subject]))}`;
  try { await db.insert(lifecycleMessageKeys).values({ messageKey: key, createdAt: Date.now() }); }
  catch (error) { if (isDuplicate(error)) return { success: true }; throw new Error("grow_delivery_claim_failed"); }
  const runKey = `grow-delivery:v1:${hash(key)}`;
  await db.insert(lifecycleRunClaims).values({ runKey, status: "running", startedAt: Date.now(),
    resultJson: JSON.stringify({ version: 1, state: "unknown" }) });
  const deliver = async () => {
    let state: "unknown" | "accepted" = "unknown";
    try { const result = await sendEmail({ ...input, to: { ...input.to, email } }); if (result?.success) state = "accepted"; }
    catch { /* The permanent claim remains: a thrown/timeout response is not proof of non-acceptance. */ }
    try { await (await requireDb()).update(lifecycleRunClaims).set({ status: state === "accepted" ? "completed" : "failed",
      completedAt: Date.now(), resultJson: JSON.stringify({ version: 1, state }) }).where(eq(lifecycleRunClaims.runKey, runKey)); }
    catch { console.error("[GrowFulfillment] Delivery outcome persistence unavailable; permanent unknown claim retained"); }
    return state;
  };
  if (current) current.deliveries.push(deliver); else await deliver();
  return { success: true };
}
/** Stable permanent claim for a service whose adapter sends only AFTER its durable
 * core proof. The caller MUST read that proof on retries and never invoke the service
 * again once it exists, including when its final external send threw/was unknown.
 */
export async function claimGrowServiceDelivery(transactionId: string, email: string, purpose: string) {
  const db = await requireDb();
  const key = `grow-service-mail:v1:${hash(JSON.stringify([transactionId, email.trim().toLowerCase(), purpose]))}`;
  const current = scope.getStore();
  if (current) current.externalDelivery = true;
  try { await db.insert(lifecycleMessageKeys).values({ messageKey: key, createdAt: Date.now() }); }
  catch (error) { if (!isDuplicate(error)) throw new Error("grow_delivery_claim_failed"); }
}
/** Serialize exact transaction work with a persisted lease and a row lock/fenced CAS.
 * No completed marker precedes durable core entitlement. A crash/rollback leaves a
 * recoverable claim; no receipt or email/product time-window can suppress it.
 */
export async function runGrowFulfillment(input: Input, work: () => Promise<void>, options: { transactional?: boolean } = {}): Promise<"completed" | "reconciliation"> {
  const db = await requireDb();
  const runKey = growFulfillmentKey(input.transactionId);
  const identity = hash(JSON.stringify([input.transactionId, input.processToken, input.email.trim().toLowerCase(), input.product, input.amountAgorot]));
  const owner = randomUUID(), now = Date.now();
  const initial: Stored = { version: 1, identity, owner, leaseUntil: now + 120_000, state: "processing", product: input.product,
    serviceActivated: false, delivery: "not_started" };
  let inserted = false;
  try {
    await db.insert(lifecycleRunClaims).values({ runKey, status: "running", startedAt: now, resultJson: JSON.stringify(initial) });
    inserted = true;
  } catch (error) { if (!isDuplicate(error)) throw new Error("grow_fulfillment_claim_storage_failed"); }
  const current: Scope = { db, input, deliveries: [], effects: [] };
  try {
    const result = await db.transaction(async tx => {
      const [row] = await tx.select().from(lifecycleRunClaims).where(eq(lifecycleRunClaims.runKey, runKey)).limit(1).for("update");
      if (!row) throw new Error("grow_fulfillment_claim_missing");
      const previous = decode(row.resultJson);
      if (previous.identity !== identity) throw new Error("grow_fulfillment_transaction_collision");
      if (previous.state === "completed") return "completed" as const;
      // Reconciliation is deliberately re-evaluated on a verified exact retry: a
      // missing original/profile may have been repaired without changing authority.
      if (!inserted && previous.state === "processing" && previous.leaseUntil > Date.now()) throw new Error("grow_fulfillment_processing");
      const active: Stored = { ...initial, leaseUntil: Date.now() + 120_000 };
      const update = await tx.update(lifecycleRunClaims).set({ status: "running", startedAt: now, completedAt: null, resultJson: JSON.stringify(active) })
        .where(and(eq(lifecycleRunClaims.runKey, runKey), sql`BINARY ${lifecycleRunClaims.resultJson} = BINARY ${row.resultJson}`));
      if (changed(update) !== 1) throw new Error("grow_fulfillment_claim_lost");
      // Existing Personal/Boost/Plus services perform independently durable
      // writes through their own root connection. Do not hide an uncommitted
      // membership from them or nest a transaction across connection pools.
      current.db = options.transactional === false ? db : tx as Db;
      await scope.run(current, work);
      const completed: Stored = { ...active, state: "completed", serviceActivated: true, leaseUntil: 0,
        delivery: current.deliveries.length || current.externalDelivery ? "unknown" : "not_started" };
      const done = await tx.update(lifecycleRunClaims).set({ status: "completed", completedAt: Date.now(), resultJson: JSON.stringify(completed) })
        .where(and(eq(lifecycleRunClaims.runKey, runKey), sql`BINARY ${lifecycleRunClaims.resultJson} = BINARY ${JSON.stringify(active)}`));
      if (changed(done) !== 1) throw new Error("grow_fulfillment_completion_lost");
      return "completed" as const;
    });
    // Completion is durable before irreversible provider effects. Unknown delivery
    // never changes service proof and cannot cause an email resend on a retry.
    const outcomes = [];
    for (const deliver of current.deliveries) outcomes.push(await deliver());
    if (outcomes.length && !current.externalDelivery && outcomes.every(value => value === "accepted")) {
      try {
        const [row] = await db.select().from(lifecycleRunClaims).where(eq(lifecycleRunClaims.runKey, runKey)).limit(1);
        const value = decode(row?.resultJson ?? null);
        if (value.state === "completed" && value.identity === identity) await db.update(lifecycleRunClaims)
          .set({ resultJson: JSON.stringify({ ...value, delivery: "accepted" }) })
          .where(and(eq(lifecycleRunClaims.runKey, runKey), sql`BINARY ${lifecycleRunClaims.resultJson} = BINARY ${row.resultJson}`));
      } catch { console.error("[GrowFulfillment] Delivery summary unknown; durable entitlement retained"); }
    }
    for (const effect of current.effects) { try { await effect(); } catch { console.error("[GrowFulfillment] Non-core effect unavailable"); } }
    return result;
  } catch (error) {
    if ((error as Error)?.message === "grow_fulfillment_processing" || (error as Error)?.message === "grow_fulfillment_transaction_collision") throw error;
    const reconciliation = error instanceof GrowReconciliationError;
    const failed: Stored = { ...initial, state: reconciliation ? "reconciliation" : "retryable", leaseUntil: 0,
      reason: reconciliation ? error.message : "durable_core_unavailable" };
    // Rollback restored the pre-work claim. CAS prevents a stale worker from
    // overwriting another worker's durable completion or newer lease.
    const [row] = await db.select().from(lifecycleRunClaims).where(eq(lifecycleRunClaims.runKey, runKey)).limit(1);
    if (!row) throw new Error("grow_fulfillment_retry_storage_failed");
    const value = decode(row.resultJson);
    if (value.identity !== identity || value.state === "completed") throw error;
    if (value.owner !== owner && value.state === "processing" && value.leaseUntil > Date.now()) throw error;
    const saved = await db.update(lifecycleRunClaims).set({ status: "failed", completedAt: null, resultJson: JSON.stringify(failed) })
      .where(and(eq(lifecycleRunClaims.runKey, runKey), sql`BINARY ${lifecycleRunClaims.resultJson} = BINARY ${row.resultJson}`));
    if (changed(saved) !== 1) throw new Error("grow_fulfillment_retry_storage_failed");
    if (reconciliation) return "reconciliation";
    throw error;
  }
}

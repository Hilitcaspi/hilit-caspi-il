import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { lifecycleMarketingSettings, lifecycleRunClaims } from "../drizzle/schema";
import { purchaseRecoveryRecipients } from "../drizzle/purchaseRecoverySchema";
import {
  OUTAGE_RECOVERY_CAMPAIGN, OUTAGE_RECOVERY_PRODUCTS, OUTAGE_RECOVERY_ENDS_AT,
  outageRecoveryInterestInput, assertOutagePromotionWindow, isOutagePromotionWindowActive,
  isOutageRecoveryCode,
} from "../shared/outageRecovery";
import {
  createOutageRecoveryService, outageRecoveryPayloadHash, OutageRecoveryRateLimiter,
  OUTAGE_LAUNCH_SETTING, OUTAGE_LAUNCH_APPROVAL_KEY, matchesSubmittedInterest,
} from "./outageRecovery";

const now = Date.parse("2026-12-28T13:00:00+02:00");
const proof = { version: 1, provider: "grow", mode: "production", kind: "provider_process_and_wallet_ready", checkoutOpenedAt: now - 5000, verifiedAt: now - 1000, checkoutBindingVerified: true, providerAcknowledged: true, walletUiOpened: true, checkoutProofHash: "c".repeat(64), providerProofHash: "d".repeat(64) };
const proofJson = JSON.stringify(proof);
const submitted = { name: "  נועם   דוגמה  ", email: "  PERSON@EXAMPLE.COM ", phone: "+972 50 123 4567",
  product: "database", emailConsent: true, smsConsent: false };
const normalized = { ...submitted, name: "נועם דוגמה", email: "person@example.com", phone: "0501234567" };
const payload = { contentHash: "a".repeat(64), audienceHash: "b".repeat(64),
  pricingPolicy: "after_verified_credit" as const, plusPolicy: "excluded" as const, taskUid: "synthetic-lifecycle", audienceCutoff: now - 500,
  conditionalUserAuthorizationAt: Date.parse("2026-12-28T12:48:07+02:00"),
  restorationEvidence: { version: 1 as const, provider: "grow" as const, mode: "production" as const, kind: "provider_process_and_wallet_ready" as const, reference: "grow:restoration:local-proof", evidenceHash: createHash("sha256").update(proofJson).digest("hex"), checkoutOpenedAt: now - 5000, verifiedAt: now - 1000, checkoutBindingVerified: true as const, providerAcknowledged: true as const, walletUiOpened: true as const } };
const confirmations = { payload, approvedPayloadHash: outageRecoveryPayloadHash(payload),
  confirmedGrow: true as const, confirmedContent: true as const, confirmedAudience: true as const,
  confirmedPricing: true as const, confirmedLaunchNow: true as const };
function storage() {
  let recipient: any;
  let setting: any;
  let audit: any;
  const writes: { table: any; value: any; patch?: any }[] = [];
  const db: any = {};
  db.select = vi.fn(() => {
    let table: any;
    const q: any = { from: vi.fn((value: any) => { table = value; return q; }), where: vi.fn((query: any) => { q.query = query; return q; }),
      limit: vi.fn(async () => table === purchaseRecoveryRecipients ? (recipient ? [{ ...recipient }] : [])
        : table === lifecycleMarketingSettings ? (setting ? [{ ...setting, taskUid: setting.lifecycleCronTaskUid }] : [])
          : new MySqlDialect().sqlToQuery(q.query).params.includes("grow:restoration:local-proof") ? [{status:"completed", resultJson: proofJson}] : (audit ? [{ resultJson: audit.resultJson, status:audit.status }] : [])) };
    return q;
  });
  db.insert = vi.fn((table: any) => ({ values: vi.fn((value: any) => {
    if (table === purchaseRecoveryRecipients) return { onDuplicateKeyUpdate: vi.fn(async ({ set }: any) => {
      writes.push({ table, value, patch: set });
      if (!recipient) recipient = { ...value }; else for (const [key, item] of Object.entries(set)) {
        if (key !== "metadata") recipient[key] = item;
      }
      return [{ affectedRows: 1 }];
    }) };
    return Promise.resolve().then(() => {
      if (table === lifecycleMarketingSettings) { if (setting) throw new Error("duplicate"); setting = { ...value }; }
      else if (table === lifecycleRunClaims) { if (audit) throw new Error("duplicate"); audit = { ...value }; }
      writes.push({ table, value }); return [{ affectedRows: 1 }];
    });
  }) }));
  db.transaction = vi.fn(async (fn: any) => {
    const oldSetting = setting, oldAudit = audit;
    try { return await fn(db); } catch (error) { setting = oldSetting; audit = oldAudit; throw error; }
  });
  return { db, writes, setRecipient: (value: any) => { recipient = value; }, getRecipient: () => recipient,
    setSetting: (value: any) => { setting = value; }, setAudit: (value: any) => { audit = value; } };
}

describe("outage input and window contract", () => {
  it("normalizes identity and preserves explicitly selected/unselected channel choices", () => {
    expect(outageRecoveryInterestInput.parse(submitted)).toEqual(normalized);
    expect(outageRecoveryInterestInput.parse({ ...submitted, emailConsent: false, smsConsent: true }).emailConsent).toBe(false);
    expect(isOutageRecoveryCode(" love20 ")).toBe(true);
    expect(isOutageRecoveryCode("MATCH10")).toBe(false);
  });
  it.each(OUTAGE_RECOVERY_PRODUCTS)("collects GrowWallet product %s without opening checkout", product => {
    expect(outageRecoveryInterestInput.parse({ ...submitted, product }).product).toBe(product);
  });
  it.each([
    { name: "נועם" }, { name: "נועם <script>" }, { name: "נועם 123" }, { name: "א".repeat(256) },
    { email: "not-email" }, { email: "x\n@example.com" }, { phone: "x501234567" },
    { phone: "05012345678" }, { phone: "1".repeat(33) }, { product: "other" },
    { emailConsent: false, smsConsent: false }, { emailConsent: "true" }, { extra: "ignored" },
  ])("rejects invalid bounded strict input %j", patch => {
    expect(outageRecoveryInterestInput.safeParse({ ...submitted, ...patch }).success).toBe(false);
  });
  it("requires both explicit consent booleans", () => {
    const { smsConsent: _, ...missing } = submitted;
    expect(outageRecoveryInterestInput.safeParse(missing).success).toBe(false);
  });
  it("enforces the fixed Tuesday exclusive end even for shorter late launches", () => {
    const end = OUTAGE_RECOVERY_ENDS_AT;
    expect(isOutagePromotionWindowActive(now, end, now - 1)).toBe(false);
    expect(isOutagePromotionWindowActive(now, end, now)).toBe(true);
    expect(isOutagePromotionWindowActive(now, end, end - 1)).toBe(true);
    expect(isOutagePromotionWindowActive(now, end, end)).toBe(false);
    expect(isOutagePromotionWindowActive(end - 3600000, end, end - 1)).toBe(true);
    expect(() => assertOutagePromotionWindow(end, end)).toThrow();
    expect(() => assertOutagePromotionWindow(now, end + 1)).toThrow();
    expect(() => assertOutagePromotionWindow(now, end - 1)).toThrow();
    expect(() => assertOutagePromotionWindow(0, OUTAGE_RECOVERY_ENDS_AT)).toThrow();
    expect(isOutagePromotionWindowActive(now, end, NaN)).toBe(false);
  });
});

describe("outage durable collection and immutable launch", () => {
  it("returns identity-free success only after exact normalized durable read-back", async () => {
    const s = storage();
    const service = createOutageRecoveryService({ getDb: async () => s.db, now: () => now });
    expect(await service.saveInterest(submitted)).toEqual({ success: true });
    expect(s.writes[0].value).toMatchObject({ campaignKey: OUTAGE_RECOVERY_CAMPAIGN, ...normalized,
      consentSource: "outage-v1", evidenceAt: now, evidence: "outage_interest_submitted",
      emailState: "draft", smsState: "draft" });
    expect(s.db.select).toHaveBeenCalledOnce();
  });
  it("does not reset sent, claimed, failed, skipped or held states or prior suppression", async () => {
    for (const state of ["processing", "accepted", "failed", "skipped", "held"]) {
      const s = storage();
      s.setRecipient({ ...normalized, emailState: state, smsState: state, suppressionReason: "prior_optout",
        emailProviderMessageId: "prior", metadata: "{\"prior\":true}" });
      const service = createOutageRecoveryService({ getDb: async () => s.db, now: () => now });
      await service.saveInterest({ ...submitted, emailConsent: false, smsConsent: true });
      expect(s.getRecipient()).toMatchObject({ emailState: state, smsState: state,
        suppressionReason: "prior_optout", emailProviderMessageId: "prior", emailConsent: false, smsConsent: true });
      const patch = s.writes[0].patch;
      expect(patch).not.toHaveProperty("emailState"); expect(patch).not.toHaveProperty("suppressionReason");
      expect(new MySqlDialect().sqlToQuery(patch.metadata).sql).toContain("JSON_SET");
    }
  });
  it("fails without DB and on missing/mismatched read-back", async () => {
    const unavailable = createOutageRecoveryService({ getDb: async () => null });
    await expect(unavailable.saveInterest(submitted)).rejects.toThrow("outage_storage_unavailable");
    const s = storage();
    s.db.select = () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) });
    await expect(createOutageRecoveryService({ getDb: async () => s.db, now: () => now }).saveInterest(submitted)).rejects.toThrow("outage_save_unconfirmed");
    expect(matchesSubmittedInterest({ ...normalized, smsConsent: true }, normalized as any)).toBe(false);
  });
  it("rejects mismatched durable contact, consents or evidence instead of trusting write affectedRows", async () => {
    for (const mismatch of [{ phone: "0509999999" }, { emailConsent: false }, { evidenceAt: now - 1 }, { consentSource: "legacy" }]) {
      const s = storage();
      s.db.select = () => ({ from: () => ({ where: () => ({ limit: async () => [{ ...normalized,
        evidence: "outage_interest_submitted", evidenceAt: now, consentSource: "outage-v1", ...mismatch }] }) }) });
      await expect(createOutageRecoveryService({ getDb: async () => s.db, now: () => now }).saveInterest(submitted)).rejects.toThrow("outage_save_unconfirmed");
      expect(s.writes).toHaveLength(1);
    }
  });
  it("security suspension denies launch before DB access even with all confirmations", async () => {
    const load = vi.fn();
    await expect(createOutageRecoveryService({ getDb: load, suspended: () => true }).approveLaunch(confirmations)).rejects.toThrow("outage_security_suspended");
    expect(load).not.toHaveBeenCalled();
  });
  it("reopened production default still fails closed when restoration storage is unavailable", async () => {
    const load = vi.fn(async () => null);
    await expect(createOutageRecoveryService({ getDb: load }).approveLaunch(confirmations)).rejects.toThrow("outage_storage_unavailable");
    expect(load).toHaveBeenCalledOnce();
  });
  it("requires exact hashes and resolved pricing/Plus exclusion", async () => {
    const load = vi.fn();
    const service = createOutageRecoveryService({ getDb: load, suspended: () => false });
    await expect(service.approveLaunch({ ...confirmations, approvedPayloadHash: "c".repeat(64) })).rejects.toThrow("outage_payload_not_approved");
    await expect(service.approveLaunch({ ...confirmations, confirmedGrow: false } as any)).rejects.toThrow();
    await expect(service.approveLaunch({ ...confirmations, payload: { ...payload, pricingPolicy: "pending" } } as any)).rejects.toThrow();
    await expect(service.approveLaunch({ ...confirmations, payload: { ...payload, plusPolicy: "first_charge_only" } } as any)).rejects.toThrow();
    expect(load).not.toHaveBeenCalled();
  });
  it("starts once on explicitly approved launch; repeated launch and daily reset are impossible", async () => {
    const s = storage(); let time = now;
    const service = createOutageRecoveryService({ getDb: async () => s.db, suspended: () => false, now: () => time });
    const launched = await service.approveLaunch(confirmations);
    expect(launched).toMatchObject({ active: true, startedAt: now, endsAt: OUTAGE_RECOVERY_ENDS_AT,
      pricingPolicy: "after_verified_credit", plusPolicy: "excluded" });
    expect(s.writes.find(row => row.table === lifecycleMarketingSettings)?.value.name).toBe(OUTAGE_LAUNCH_SETTING);
    expect(s.writes.find(row => row.table === lifecycleRunClaims)?.value.runKey).toBe(OUTAGE_LAUNCH_APPROVAL_KEY);
    await expect(service.approveLaunch(confirmations)).rejects.toThrow("outage_existing_launch_held");
    time = OUTAGE_RECOVERY_ENDS_AT;
    expect(await service.readPromotion()).toMatchObject({ active: false, startedAt: now, endsAt: time });
    await expect(service.approveLaunch(confirmations)).rejects.toThrow("outage_invalid_launch_window");
  });
  it("does not activate incomplete or malformed state, and status stays PII-free and suspended", async () => {
    const s = storage();
    const approved = createOutageRecoveryService({ getDb: async () => s.db, now: () => now, suspended: () => false });
    await approved.approveLaunch(confirmations);
    const held = createOutageRecoveryService({ getDb: async () => s.db, now: () => now, suspended: () => true });
    expect(await held.status()).toEqual({ suspended: true, promotion: { active: false, code: "LOVE20",
      percent: 20, startedAt: now, endsAt: OUTAGE_RECOVERY_ENDS_AT } });
    s.setAudit({ resultJson: "invalid" });
    expect(await held.readPromotion()).toMatchObject({ active: false, pricingPolicy: "pending", startedAt: null });
  });
  it("uses SELECT-only readers and no lazy launch record", async () => {
    const s = storage();
    expect(await createOutageRecoveryService({ getDb: async () => s.db }).readPromotion()).toMatchObject({ active: false, startedAt: null });
    expect(s.db.insert).not.toHaveBeenCalled(); expect(s.db.transaction).not.toHaveBeenCalled();
  });
});

describe("isolated bounded outage rate limits", () => {
  const req = { socket: { remoteAddress: "192.0.2.1" } };
  it("limits writes per socket, keeps status separate and expires buckets", () => {
    const limiter = new OutageRecoveryRateLimiter();
    for (let i = 0; i < 8; i++) expect(limiter.consume(req, "saveInterest", now)).toBe(true);
    expect(limiter.consume(req, "saveInterest", now)).toBe(false);
    expect(limiter.consume(req, "status", now)).toBe(true);
    expect(limiter.consume(req, "saveInterest", now + 60000)).toBe(true);
    expect(limiter.consume(req, "saveInterest", NaN)).toBe(false);
  });
  it("fails closed without evicting active peer keys and ignores forwarded identity", () => {
    const limiter = new OutageRecoveryRateLimiter(2);
    expect(limiter.consume(req, "saveInterest", now)).toBe(true);
    expect(limiter.consume({ socket: { remoteAddress: "192.0.2.2" } }, "saveInterest", now)).toBe(false);
    expect(limiter.size).toBe(2);
    for (let i = 1; i < 8; i++) expect(limiter.consume({ ...req, headers: { "x-forwarded-for": `192.0.2.${i + 2}` } } as any, "saveInterest", now)).toBe(true);
    expect(limiter.consume(req, "saveInterest", now)).toBe(false);
  });
});

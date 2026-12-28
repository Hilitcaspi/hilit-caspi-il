import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { purchaseRecoveryRecipients } from "../drizzle/purchaseRecoverySchema";
import { OUTAGE_RECOVERY_CAMPAIGN, OUTAGE_RECOVERY_ENDS_AT } from "../shared/outageRecovery";
import { processOutageRecoveryCampaign, outageRecoveryClaimKeys, createOutageRecoveryCampaignDependencies,
  type OutageCampaignDependencies, type OutageCampaignGate } from "./outageRecoveryCampaign";
const now = Date.parse("2026-12-28T13:00:00+02:00");
const taskUid = "synthetic-lifecycle";
const gate: OutageCampaignGate = { active: true, suspended: false, taskUid,
  startedAt: now - 1, endsAt: OUTAGE_RECOVERY_ENDS_AT,
  payloadHash: "a".repeat(64), contentHash: "b".repeat(64), audienceHash: "c".repeat(64), audienceCutoff: now - 200 };
const run = { featureEnabled: true, managedTaskVerified: true, taskUid, approvedPayloadHash: gate.payloadHash!, now, dryRun: false };
function row(id = 1, patch: any = {}): any {
  return { id, campaignKey: OUTAGE_RECOVERY_CAMPAIGN, name: "נועם דוגמה", email: "person@example.com", phone: "0501234567",
    product: "database", evidence: "identified_purchase_attempt", evidenceAt: now - 300,
    consentSource: "outage-v1", emailConsent: true, smsConsent: true, suppressionReason: null,
    emailState: "queued", smsState: "queued", sendAt: now - 1, sendExpiresAt: OUTAGE_RECOVERY_ENDS_AT,
    offerCode: "LOVE20", scheduleCronTaskUid: taskUid,
    metadata: JSON.stringify({version:1, outageApprovedAudienceHash: gate.audienceHash, outageAttemptSources:[{source:"payment_leads",reference:"12",at:now-300}],outageAudienceCutoff:gate.audienceCutoff,channelConsents:{email:{source:"singles.consentEmailMarketing",reference:"1",at:now-400},sms:{source:"outage_interest",reference:"1",at:now-400,phone:"0501234567"}}}), ...patch };
}
function dependencies(candidates: any[] = [row()]): OutageCampaignDependencies {
  const permanent = new Set<string>();
  return {
    readGate: vi.fn(async () => ({ ...gate })),
    readDue: vi.fn(async (_channel, afterId, limit) => candidates.filter(item => item.id > afterId).slice(0, limit)),
    refreshEligibility: vi.fn(async (item,channel) => ({ allowed: true, row: {...item,[channel==="email"?"emailState":"smsState"]: permanent.has(outageRecoveryClaimKeys(item.email,channel,item.phone)[0]) ? "processing" : "queued"} })),
    claim: vi.fn(async (item, channel) => {
      const keys = outageRecoveryClaimKeys(item.email, channel, item.phone);
      if (keys.some(key => permanent.has(key))) return false;
      keys.forEach(key => permanent.add(key)); return true;
    }),
    finish: vi.fn(async () => {}),
    deliver: vi.fn(async () => ({ accepted: true, providerId: "synthetic-accepted" })),
  };
}

describe("outage campaign worker permanent boundaries", () => {
  it("defaults paused, never reads candidates or dispatches without native feature/task proof", async () => {
    const deps = dependencies();
    expect(await processOutageRecoveryCampaign({}, deps)).toMatchObject({ skipped: "paused_or_unverified", claims: 0 });
    expect(deps.readGate).not.toHaveBeenCalled(); expect(deps.deliver).not.toHaveBeenCalled();
    expect(await processOutageRecoveryCampaign({ ...run, managedTaskVerified: false }, deps)).toMatchObject({ skipped: "paused_or_unverified" });
  });
  it.each([{ suspended: true }, { active: false }, { taskUid: "another" }, { payloadHash: "wrong" },
    { contentHash: null }, { audienceHash: null }, { endsAt: now }])("holds campaign gate %j", async patch => {
    const deps = dependencies(); deps.readGate = vi.fn(async () => ({ ...gate, ...patch }));
    expect(await processOutageRecoveryCampaign(run, deps)).toMatchObject({ claims: 0, skipped: "inactive_or_unapproved" });
    expect(deps.readDue).not.toHaveBeenCalled(); expect(deps.deliver).not.toHaveBeenCalled();
  });
  it("dry-run is read-only including no permanent claims or finish writes", async () => {
    const deps = dependencies();
    expect(await processOutageRecoveryCampaign({ ...run, dryRun: true }, deps)).toMatchObject({ eligible: 2, claims: 0 });
    expect(deps.claim).not.toHaveBeenCalled(); expect(deps.finish).not.toHaveBeenCalled(); expect(deps.deliver).not.toHaveBeenCalled();
  });
  it("deduplicates email across products and phone across emails durably and on rerun", async () => {
    const deps = dependencies([row(), row(2, { product: "course" }), row(3, { email: "another@example.com", product: "session" })]);
    expect(await processOutageRecoveryCampaign(run, deps)).toMatchObject({ claims: 3, accepted: 3 });
    expect(deps.deliver).toHaveBeenCalledTimes(3); // email A, email B, one phone
    expect(await processOutageRecoveryCampaign(run, deps)).toMatchObject({ claims: 0, accepted: 0 });
    expect(deps.deliver).toHaveBeenCalledTimes(3);
    const keys = outageRecoveryClaimKeys("  PERSON@EXAMPLE.COM ", "sms", "+972501234567");
    expect(keys).toEqual(outageRecoveryClaimKeys("person@example.com", "sms", "0501234567"));
    expect(keys.join()).not.toContain("person@example.com"); expect(keys.join()).not.toContain("0501234567");
    expect(keys.every(key => key.length <= 191)).toBe(true);
  });
  it("gates channel selection, namespace, state, suppression and approved audience without sending", async () => {
    const candidates = [row(1, { campaignKey: "purchase-recovery-legacy" }), row(2, { emailConsent: false, smsConsent: false }),
      row(3, { emailState: "accepted", smsState: "processing" }), row(4, { suppressionReason: "optout" }),
      row(5, { metadata: "{}" }), row(6, { sendExpiresAt: now })];
    const deps = dependencies(candidates);
    expect(await processOutageRecoveryCampaign(run, deps)).toMatchObject({ claims: 0, accepted: 0 });
    expect(deps.deliver).not.toHaveBeenCalled();
  });
  it("holds suppression after irreversible claim and never retries it", async () => {
    const deps = dependencies([row(1, { smsConsent: false })]); let reads = 0;
    deps.refreshEligibility = vi.fn(async item => ({ allowed: ++reads === 1, row: item }));
    expect(await processOutageRecoveryCampaign(run, deps)).toMatchObject({ claims: 1, accepted: 0 });
    expect(deps.deliver).not.toHaveBeenCalled(); expect(deps.finish).toHaveBeenCalledWith(expect.anything(), "email", "skipped", now);
    expect(await processOutageRecoveryCampaign(run, deps)).toMatchObject({ accepted: 0 });
  });
  it("rechecks security after claim, not only at scan", async () => {
    const deps = dependencies([row(1, { smsConsent: false })]); let gates = 0;
    deps.readGate = vi.fn(async () => ({ ...gate, suspended: ++gates >= 4 }));
    expect(await processOutageRecoveryCampaign(run, deps)).toMatchObject({ claims: 1, accepted: 0 });
    expect(deps.deliver).not.toHaveBeenCalled();
  });
  it.each(["throw", "unknown", "finish-fails"])("retains permanent claims after %s outcome", async mode => {
    const deps = dependencies([row(1, { smsConsent: false })]);
    deps.deliver = vi.fn(async () => { if (mode === "throw") throw new Error("timeout");
      return { accepted: mode === "finish-fails", providerId: mode === "finish-fails" ? "accepted" : undefined }; });
    if (mode === "finish-fails") deps.finish = vi.fn(async () => { throw new Error("db"); });
    const result = await processOutageRecoveryCampaign(run, deps);
    expect(result.claims).toBe(1); expect(result.unknown).toBe(1);
    await processOutageRecoveryCampaign(run, deps); expect(deps.deliver).toHaveBeenCalledOnce();
  });
  it("does not remove broad-message recipients just because a product was purchased", async () => {
    const deps = dependencies([row(1, { offerRedeemedAt: now - 100, product: "personal_matchmaking", smsConsent: false })]);
    expect(await processOutageRecoveryCampaign(run, deps)).toMatchObject({ accepted: 1 });
  });
  it("uses keyset paging and bounded scanning over long held prefixes", async () => {
    const candidates = Array.from({ length: 150 }, (_, index) => row(index + 1, { email: `person${index}@example.com`, suppressionReason: index < 140 ? "hold" : null, smsConsent: false }));
    const deps = dependencies(candidates);
    const result = await processOutageRecoveryCampaign({ ...run, scanLimit: 500, limit: 5 }, deps);
    expect(result.accepted).toBe(5); expect(deps.readDue).toHaveBeenCalledWith("email", 100, 100);
  });
});

describe("native outage store uses current consent/suppression and atomic durable keys", () => {
  function fakeDb(blocked = 0) {
    const texts: string[] = []; const keys = new Set<string>(); let updated = 0;
    const db: any = {};
    db.select = () => ({ from: (table: any) => { expect(table).toBe(purchaseRecoveryRecipients);
      return { where: () => ({ limit: async () => [row()] }) }; } });
    db.execute = vi.fn(async (query: any) => {
      const q = new MySqlDialect().sqlToQuery(query); texts.push(q.sql);
      if (q.sql.includes("SELECT CASE")) return [[{ blocked }], []];
      if (q.sql.includes("FROM purchase_recovery_recipients") && q.sql.includes("SELECT email,phone")) return [[{email:"person@example.com",phone:"0501234567",smsConsent:true,emailConsent:true,metadata:JSON.stringify({consentedAt:now-400,smsConsent:true,emailConsent:true})}], []];
      if (q.sql.includes("SELECT id FROM singles")) return [[{id:1}], []];
      if (q.sql.includes("FROM payment_leads")) return [[{ id:12,email:"person@example.com",product:"database",at:now-300 }], []];
      if (q.sql.includes("INSERT IGNORE INTO lifecycle_message_keys")) {
        const key = String(q.params[0]); if (keys.has(key)) return [{ affectedRows: 0 }]; keys.add(key); return [{ affectedRows: 1 }];
      }
      return [{ affectedRows: 1 }];
    });
    db.update = () => ({ set: () => ({ where: async () => { updated++; return [{ affectedRows: 1 }]; } }) });
    db.transaction = async (fn: any) => { const before = new Set(keys); try { return await fn(db); }
      catch (error) { keys.clear(); before.forEach(key => keys.add(key)); throw error; } };
    return { db, texts, keys, updated: () => updated };
  }
  const adapters = () => ({ contentHash: gate.contentHash!, providerSuppression: vi.fn(async () => ({ allowed: true })),
    isTestIdentity: () => false, deliver: vi.fn(async () => ({ accepted: true, providerId: "synthetic" })) });
  it("checks current sms_optouts and every CRM unsubscribe; never infers permission or excludes purchases", async () => {
    const s = fakeDb(1), a = adapters(); const deps = createOutageRecoveryCampaignDependencies(s.db, taskUid, a);
    expect(await deps.refreshEligibility(row(), "sms", now, gate)).toMatchObject({ allowed: false });
    expect(s.texts.join()).toContain("sms_optouts"); expect(s.texts.join()).toContain("emailUnsubscribed=1");
    expect(s.texts.join()).not.toContain("FROM completed_payments"); expect(a.providerSuppression).not.toHaveBeenCalled();
  });
  it("allows purchased broad identities with actual dedicated consent when no suppression exists", async () => {
    const s = fakeDb(0), a = adapters(); const deps = createOutageRecoveryCampaignDependencies(s.db, taskUid, a);
    expect(await deps.refreshEligibility(row(), "email", now, gate)).toMatchObject({ allowed: true });
    expect(a.providerSuppression).toHaveBeenCalledOnce();
  });
  it("atomically rolls back email key on duplicate phone across emails, never recycles claimed keys", async () => {
    const s = fakeDb(), deps = createOutageRecoveryCampaignDependencies(s.db, taskUid, adapters());
    expect(await deps.claim(row(), "sms", now, gate)).toBe(true);
    expect(await deps.claim(row(2, { email: "another@example.com" }), "sms", now, gate)).toBe(false);
    expect(s.keys.size).toBe(2); expect(s.updated()).toBe(1);
    expect(await deps.claim(row(), "sms", now, gate)).toBe(false);
    expect(s.texts.join()).not.toMatch(/DELETE|REPLACE/);
  });
});

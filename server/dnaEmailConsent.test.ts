import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
import { dnaEmailConsentKey, recordDnaEmailConsent } from "./dnaEmailConsent";
import { lifecycleMessageKeys } from "../drizzle/schema";

beforeEach(() => vi.clearAllMocks());
function store(durable = true) {
  let saved: any;
  const duplicate = vi.fn(async () => undefined);
  const db: any = {
    insert: vi.fn((table: unknown) => { expect(table).toBe(lifecycleMessageKeys); return { values: (value: any) => { saved = value; return { onDuplicateKeyUpdate: duplicate }; } }; }),
    select: () => ({ from: (table: unknown) => { expect(table).toBe(lifecycleMessageKeys); return { where: () => ({ limit: async () => durable ? [saved] : [] }) }; } }),
  };
  return { db, duplicate, saved: () => saved };
}
describe("explicit DNA email consent audit", () => {
  it("uses a stable namespaced hash without exposing an email in message keys", () => {
    const key = dnaEmailConsentKey(" NOAM@EXAMPLE.TEST ");
    expect(key).toBe(dnaEmailConsentKey("noam@example.test"));
    expect(key).toMatch(/^dna-email-consent:v1:[a-f0-9]{64}$/);
    expect(key).not.toContain("@");
  });
  it("does not infer consent or contact the database for a false flag", async () => {
    expect(await recordDnaEmailConsent({ email: "noam@example.test", confirmed: false })).toBe(false);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("stores an explicit affirmative versioned proof and verifies durability", async () => {
    const h=store();
    expect(await recordDnaEmailConsent({ email: "noam@example.test", confirmed: true }, h.db, 1000)).toBe(true);
    expect(h.saved()).toEqual({ messageKey: dnaEmailConsentKey("noam@example.test"), createdAt: 1000 });
    expect(h.duplicate).toHaveBeenCalledWith({ set: { messageKey: dnaEmailConsentKey("noam@example.test") } });
  });
  it("fails if the evidence cannot be read back", async () => {
    await expect(recordDnaEmailConsent({ email: "noam@example.test", confirmed: true }, store(false).db, 1000)).rejects.toThrow("consent_not_durable");
  });
  it("never clears an opt-out or grants a paid profile as part of consent recording", () => {
    const source=readFileSync(new URL("./dnaEmailConsent.ts",import.meta.url),"utf8");
    expect(source).not.toMatch(/update\(singles|update\(crmLeads|emailUnsubscribed:\s*false|consentEmailMarketing:\s*true/);
  });
  it("the real DNA submit sends the affirmative flag only after the required checkbox guard", () => {
    const source=readFileSync(new URL("../client/src/pages/DnaQuiz.tsx",import.meta.url),"utf8");
    const capture=source.slice(source.indexOf('const handleCapture = async'),source.indexOf('// Submit quiz answers'));
    expect(capture.indexOf('if (!captureConsent)')).toBeLessThan(capture.indexOf('emailMarketingConsent: true'));
    expect(capture).toContain('source: "dna_quiz"');
  });
});

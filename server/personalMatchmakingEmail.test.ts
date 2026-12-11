import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), send: vi.fn(), blocked: vi.fn(), destination: vi.fn(), forbidden: vi.fn(() => { throw new Error("Live effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./brevo", () => ({ sendEmailBatch: mocks.send, isPermanentlyBlockedEmail: mocks.blocked, sendEmail: mocks.forbidden }));
vi.mock("./personalMatchmakingRegistration", () => ({ personalRegistrationEmailDestination: mocks.destination }));
import { emailLog, lifecycleMessageKeys, type PersonalMatchmakingPurchase } from "../drizzle/schema";
import { buildPersonalMatchmakingPaymentEmail, personalMatchmakingEmailKey, personalMatchmakingEmailProviderKey, sendPersonalMatchmakingPaymentEmail } from "./personalMatchmakingEmail";
const now = 1796803200000;
const email = "synthetic@example.test";
const token = "a".repeat(64);
const purchase = { id: 1, transactionId: "123456789", processToken: "Synthetic-exact-process", email, fullName: "נועה", status: "pending_profile", proposalTarget: 5, amountAgorot: 255000, paidAt: now } as PersonalMatchmakingPurchase;
const destination = { url: `https://hilitcaspi.com/join?free_token=${token}`, kind: "registration" as const };
function harness() {
  const keys = new Set<string>(); const rows: any[] = []; const writes: any[] = [];
  const db: any = {
    execute: vi.fn(async (query: unknown) => {
      // SQL identity is already covered by the key's public pure function; this
      // fake database models the primary-key INSERT IGNORE, not a live server.
      const key = personalMatchmakingEmailKey(purchase);
      if (keys.has(key)) return [{ affectedRows: 0 }];
      keys.add(key); return [{ affectedRows: 1 }];
    }),
    insert: vi.fn((table: unknown) => ({ values: async (values: any) => { writes.push({ table, values }); rows.push({ id: rows.length + 1, ...values }); return [{ insertId: rows.length }]; } })),
    update: vi.fn((table: unknown) => ({ set: (values: any) => ({ where: async () => { writes.push({ table, values }); if (table === emailLog) Object.assign(rows[0], values); return [{ affectedRows: 1 }]; } }) })),
    transaction: vi.fn(async (callback: any) => callback(db)),
  };
  mocks.getDb.mockResolvedValue(db);
  return { db, keys, rows, writes };
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("fetch", mocks.forbidden); vi.spyOn(Date, "now").mockReturnValue(now);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.blocked.mockReturnValue(false); mocks.send.mockResolvedValue({ success: true, messageIds: ["accepted"] });
  mocks.destination.mockResolvedValue(destination);
});
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("verified payment operational email", () => {
  it("sends the included-database invite to the purchase mailbox, after durable claim/audit", async () => {
    const h = harness(); expect(mocks.send).not.toHaveBeenCalled();
    await expect(sendPersonalMatchmakingPaymentEmail(purchase)).resolves.toBe("sent");
    expect(mocks.send).toHaveBeenCalledOnce();
    const mail = mocks.send.mock.calls[0][0];
    expect(mail.versions[0].to).toEqual([{ email }]);
    expect(mail.versions[0].textContent).toContain(destination.url);
    expect(mail.versions[0].htmlContent).toContain("פגישה אישית עם הילית כספי ו־5 הצעות התאמה אישיות");
    expect(mail.versions[0].textContent).toContain("אין צורך בתשלום נוסף");
    expect(mail.versions[0].htmlContent).toContain("להשלמת הפרופיל והשאלון");
    expect(h.db.transaction.mock.invocationCallOrder[0]).toBeLessThan(mocks.send.mock.invocationCallOrder[0]);
    expect(h.rows[0]).toMatchObject({ status: "sent", sentAt: now, errorMessage: null, recipientEmail: email });
    expect(h.writes.some(w => w.table === lifecycleMessageKeys && w.values.emailLogId === 1)).toBe(true);
    expect(JSON.stringify(h.writes.map(w => w.values))).not.toContain(token);
    expect(JSON.stringify(h.writes.map(w => w.values))).not.toContain(destination.url);
  });
  it("sequential and concurrent callbacks never duplicate the permanent claim or send", async () => {
    const h = harness();
    const result = await Promise.all([sendPersonalMatchmakingPaymentEmail(purchase), sendPersonalMatchmakingPaymentEmail(purchase)]);
    expect(result.sort()).toEqual(["already_claimed", "sent"]);
    await expect(sendPersonalMatchmakingPaymentEmail(purchase)).resolves.toBe("already_claimed");
    expect(mocks.send).toHaveBeenCalledOnce(); expect(h.rows).toHaveLength(1); expect(h.keys.size).toBe(1);
  });
  it.each([
    { success: true },
    { success: true, messageIds: [] },
    { success: true, messageIds: [""] },
    { success: true, messageIds: ["   "] },
    { success: true, messageIds: [null] },
    { success: true, messageIds: ["one", "two"] },
    { success: true, duplicate: true, messageIds: [] },
    { success: true, duplicate: true, messageIds: ["old-accepted"] },
    { success: false, messageIds: ["not-proof-of-success"] },
  ])("never marks ambiguous provider response %j as a newly accepted email", async response => {
    const h = harness(); mocks.send.mockResolvedValueOnce(response);
    await expect(sendPersonalMatchmakingPaymentEmail(purchase)).resolves.toBe("delivery_uncertain");
    expect(h.rows[0]).toMatchObject({ status: "failed", errorMessage: "delivery_uncertain" });
    expect(h.rows[0].sentAt).toBeUndefined();
    await expect(sendPersonalMatchmakingPaymentEmail(purchase)).resolves.toBe("already_claimed");
    expect(mocks.send).toHaveBeenCalledOnce(); expect(h.keys.size).toBe(1);
  });
  it.each(["negative", "throw", "accepted_then_persist_fails"])("never releases or blindly reposts an uncertain %s result", async variant => {
    const h = harness();
    if (variant === "negative") mocks.send.mockResolvedValueOnce({ success: false, error: `${destination.url} ${email}` });
    if (variant === "throw") mocks.send.mockRejectedValueOnce(new Error(`${destination.url} ${email}`));
    if (variant === "accepted_then_persist_fails") h.db.update.mockImplementationOnce((table: unknown) => ({ set: (values: unknown) => ({ where: async () => [{ affectedRows: 1 }] }) }))
      .mockImplementationOnce(() => ({ set: () => ({ where: async () => { throw new Error("private storage exception"); } }) }));
    await expect(sendPersonalMatchmakingPaymentEmail(purchase)).resolves.toBe("delivery_uncertain");
    await expect(sendPersonalMatchmakingPaymentEmail(purchase)).resolves.toBe("already_claimed");
    expect(mocks.send).toHaveBeenCalledOnce(); expect(h.keys.size).toBe(1);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(token);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(email);
  });
  it("a crash after durable claim is review-only even after provider dedupe expires", async () => {
    const h = harness(); h.keys.add(personalMatchmakingEmailKey(purchase));
    vi.mocked(Date.now).mockReturnValue(now + 31 * 60000);
    expect(await sendPersonalMatchmakingPaymentEmail(purchase)).toBe("already_claimed");
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("fails closed when the existing durable claim table is unavailable, before any provider call", async () => {
    const h = harness(); h.db.execute.mockRejectedValue(new Error(`missing claim table ${token}`));
    expect(await sendPersonalMatchmakingPaymentEmail(purchase)).toBe("unavailable");
    expect(mocks.send).not.toHaveBeenCalled(); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it("does not authorize a provider call with an unknown claim affected-row count", async () => {
    const h = harness(); h.db.execute.mockResolvedValue({});
    expect(await sendPersonalMatchmakingPaymentEmail(purchase)).toBe("already_claimed"); expect(mocks.send).not.toHaveBeenCalled();
  });
  it("respects permanent and SMTP provider blocks, never alters marketing consent", async () => {
    const h = harness(); mocks.blocked.mockReturnValueOnce(true);
    expect(await sendPersonalMatchmakingPaymentEmail(purchase)).toBe("suppressed"); expect(h.db.execute).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
    mocks.send.mockResolvedValueOnce({ success: false, error: "recipient SMTP blocked" });
    expect(await sendPersonalMatchmakingPaymentEmail(purchase)).toBe("delivery_uncertain");
    expect(await sendPersonalMatchmakingPaymentEmail(purchase)).toBe("already_claimed");
    expect(h.writes.every(w => w.table === emailLog || w.table === lifecycleMessageKeys)).toBe(true);
  });
  it("delivers irrespective of marketing opt-out, with no marketing lookup or unblock", async () => {
    const h = harness();
    expect(await sendPersonalMatchmakingPaymentEmail({ ...purchase, consentEmailMarketing: false, emailUnsubscribed: true } as any)).toBe("sent");
    expect(h.db.update.mock.calls.map(call => call[0]).every(table => table === emailLog || table === lifecycleMessageKeys)).toBe(true);
  });
  it("sends a resume questionnaire bearer only within mail to the immutable purchase email", async () => {
    harness(); mocks.destination.mockResolvedValue({ kind: "questionnaire", url: `https://hilitcaspi.com/join/questionnaire?token=${token}` });
    expect(await sendPersonalMatchmakingPaymentEmail(purchase)).toBe("sent");
    expect(mocks.send.mock.calls[0][0].versions[0].to).toEqual([{ email }]);
    expect(mocks.send.mock.calls[0][0].versions[0].textContent).toContain(`/join/questionnaire?token=${token}`);
  });
  it("existing completed profiles receive ordinary sign-in, not another registration", async () => {
    harness(); mocks.destination.mockResolvedValue({ kind: "profile", url: "https://hilitcaspi.com/my-profile" });
    expect(await sendPersonalMatchmakingPaymentEmail(purchase)).toBe("sent");
    const mail = mocks.send.mock.calls[0][0].versions[0];
    expect(mail.textContent).toContain("הפרופיל שלך כבר קיים"); expect(mail.htmlContent).toContain("לאזור האישי"); expect(mail.textContent).not.toContain(token);
  });
  it.each([null, { ...destination, url: "https://outside.invalid/join" }, { ...destination, url: "https://hilitcaspi.com/checkout" }])("rejects absent or noncanonical destinations without claims or mail", async value => {
    const h = harness(); mocks.destination.mockResolvedValue(value);
    expect(await sendPersonalMatchmakingPaymentEmail(purchase)).toBe("unavailable"); expect(h.db.execute).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each([{ status: "requires_review" }, { transactionId: "unverified" }, { email: " Synthetic@Example.test " }])("never sends ineligible purchase %j", async change => {
    const h = harness(); expect(await sendPersonalMatchmakingPaymentEmail({ ...purchase, ...change } as any)).toBe("unavailable");
    expect(h.db.execute).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
  });
});

describe("safe confirmation content and stable identities", () => {
  it("preserves verified six proposals only; all other targets use five, without gender slashes", () => {
    for (const target of [5, 6, 99]) {
      const mail = buildPersonalMatchmakingPaymentEmail({ ...purchase, proposalTarget: target }, destination);
      expect(mail.textContent).toContain(`ו־${target === 6 ? 6 : 5} הצעות התאמה אישיות`);
      expect(mail.textContent).not.toMatch(/[א-ת]\/[א-ת]/);
      expect(mail.textContent).toContain("ההצטרפות למאגר כלולה ברכישה");
    }
  });
  it("escapes stored names and CTA URLs in HTML, retaining usable plain text", () => {
    const mail = buildPersonalMatchmakingPaymentEmail({ ...purchase, fullName: `<img src=x onerror="alert('x')">` }, { ...destination, url: destination.url + "&other=\"<x>" });
    expect(mail.htmlContent).not.toContain("<img src=x"); expect(mail.htmlContent).toContain("&lt;img");
    expect(mail.htmlContent).toContain("&amp;other=&quot;&lt;x&gt;"); expect(mail.textContent).toContain(destination.url);
  });
  it("binds hashed permanent and provider dedupe keys to the transaction and buyer, no bearer data", () => {
    const key = personalMatchmakingEmailKey(purchase); const provider = personalMatchmakingEmailProviderKey(purchase);
    expect(key).toMatch(/^personal-payment:v1:[a-f0-9]{64}$/); expect(key).not.toContain(email);
    expect(provider).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(personalMatchmakingEmailKey({ ...purchase, transactionId: "987654321" })).not.toBe(key);
    expect(personalMatchmakingEmailKey({ ...purchase, email: "other@example.test" })).not.toBe(key);
    expect(personalMatchmakingEmailProviderKey(purchase)).toBe(provider);
  });
});

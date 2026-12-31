import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import net from "node:net";
import tls from "node:tls";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName, type SQL } from "drizzle-orm";
const effects = vi.hoisted(() => ({
  getDb: vi.fn(), send: vi.fn(), smtp: vi.fn(), permanent: vi.fn(), background: vi.fn(),
  forbidden: vi.fn(() => { throw new Error("External side effects forbidden"); }),
  watch: vi.fn(), link: vi.fn(), nowTask: vi.fn(), feedback: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: effects.getDb, resetDb: vi.fn() }));
vi.mock("./brevo", () => ({ sendEmail: effects.send, sendEmailBatch: effects.forbidden, addContactToList: effects.forbidden,
  isPermanentlyBlockedEmail: effects.permanent, blacklistBrevoContactEmail: effects.forbidden, resumeTransactionalEmail: effects.forbidden }));
vi.mock("./liveLaunchCampaign", () => ({ readBrevoBlockedRecipientSet: effects.smtp }));
vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn().mockResolvedValue(true) }));
vi.mock("./_core/ga4", () => ({ ga4GenerateLead: vi.fn(), ga4SignUp: vi.fn(), clientIdFromEmail: vi.fn(() => "synthetic-client") }));
vi.mock("./personalMatchmakingService", () => ({ linkPersonalMatchmakingAfterQuestionnaire: effects.link }));
vi.mock("./registrationCompletionReminder", async importOriginal => ({
  ...await importOriginal<typeof import("./registrationCompletionReminder")>(), notifyRegistrationCompletionIfWatched: effects.watch,
}));
vi.mock("./databaseNowFulfillment", () => ({ ensureDatabaseNowMatchTask: effects.nowTask }));
vi.mock("./feedbackAutomation", () => ({ buildFeedbackRequestKey: () => "synthetic-feedback", ensurePositiveFeedbackRequest: effects.feedback }));
vi.mock("./acquisitionCapture", async importOriginal => ({ ...await importOriginal<typeof import("./acquisitionCapture")>(), recordAcquisitionSafely: vi.fn() }));
import { crmLeads, emailLog, lifecycleMessageKeys, matchmakingAnswers, singles, type Single } from "../drizzle/schema";
import { createGrowTestDb } from "./growFulfillmentTestDb";
import { appRouter } from "./routers";
import { processPendingEmails, startJourney } from "./automation";
import { REGISTRATION_WELCOME_ACTIVATED_AT as CUTOFF, REGISTRATION_WELCOME_KEY, REGISTRATION_WELCOME_QUESTIONS, hasCompleteWelcomeAnswers, registrationWelcomeMessageKeys, registrationWelcomeQuestions, sendRegistrationWelcomeOnce } from "./registrationWelcome";
import { buildRegistrationWelcomeEmail, REGISTRATION_WELCOME_SUBJECT } from "./registrationWelcomeCopy";
import { addEmailContactNotice } from "./emailContactNotice";
import { MATCH_QUESTIONS } from "../client/src/lib/matchmakingQuestions";
import type { TrpcContext } from "./_core/context";
const NOW = CUTOFF + 60_000;
const EMAIL = "Synthetic.Owner+welcome@Example.test";
const TOKEN = "a".repeat(64);
const dialect = new MySqlDialect();
function full(overrides: Record<string, any> = {}): Single {
  return { id: 7, email: EMAIL, firstName: "Synthetic", lastName: "Owner", questionnaireToken: TOKEN,
    questionnaireCompletedAt: NOW, age: 32, gender: "female", seekingGender: "male", city: "Test City", height: 168,
    photoUrl: "https://example.test/photo.jpg", dnaType: "anchor", occupation: "Synthetic QA", religiosity: "secular",
    about: "Synthetic meaningful profile", partnerDescription: "Synthetic meaningful partner preferences",
    minAgePreference: 28, maxAgePreference: 40, minHeightPreference: 150, maxHeightPreference: 200,
    religiosityPreference: "secular", locationPreference: "anywhere", isPaid: true, isActive: true, isSeed: false,
    boostExcluded: false, market: "il", country: "IL", consentMatchmaking: true, consentDataSharing: true,
    consentEmailMarketing: true, maritalStatus: "single", hasKids: false, createdAt: CUTOFF - 1000,
    ...overrides } as Single;
}
function answers(profile = full()) {
  return registrationWelcomeQuestions(profile).map(q => ({ qId: q.id, myAnswer: q.rank ? [0, 1, 2] : 0, importance: 1 as const }));
}
function harness(overrides: Record<string, any> = {}, json?: string) {
  const h = createGrowTestDb();
  const profile = full(overrides);
  h.seed(singles, [profile]);
  h.seed(matchmakingAnswers, [{ id: 1, singleId: profile.id, completedAt: profile.questionnaireCompletedAt,
    answersJson: json ?? JSON.stringify(answers(profile)) }]);
  const deleteAnswers = vi.fn(async (condition: SQL) => {
    const q = dialect.sqlToQuery(condition);
    expect(q.sql).toBe("`matchmaking_answers`.`singleId` = ?"); expect(q.params).toEqual([profile.id]);
    h.seed(matchmakingAnswers, []); return [{ affectedRows: 1 }];
  });
  h.db.delete = (table: any) => { if (table !== matchmakingAnswers) throw new Error(`Forbidden delete ${getTableName(table)}`); return { where: deleteAnswers }; };
  effects.getDb.mockResolvedValue(h.db);
  const input = { singleId: profile.id, email: profile.email!, completedAt: profile.questionnaireCompletedAt! };
  const caller = appRouter.createCaller({ user: null, req: { protocol: "https", headers: {} }, res: {} } as TrpcContext);
  return { ...h, profile, input, caller, deleteAnswers };
}
function resultState(h: ReturnType<typeof harness>) { return JSON.parse(h.rows(emailLog)[0].errorMessage).state; }
function assertNoSend(h: ReturnType<typeof harness>) {
  expect(effects.send).not.toHaveBeenCalled(); expect(effects.smtp).not.toHaveBeenCalled();
  expect(h.rows(lifecycleMessageKeys)).toHaveLength(0); expect(h.rows(emailLog)).toHaveLength(0);
}
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(NOW);
  effects.getDb.mockReset().mockImplementation(() => { throw new Error("Explicit isolated DB required"); });
  effects.send.mockReset().mockResolvedValue({ success: true, messageId: "<synthetic-provider-id@example.test>" });
  effects.smtp.mockReset().mockResolvedValue(new Set()); effects.permanent.mockReset().mockReturnValue(false);
  effects.watch.mockResolvedValue({ notified: false }); effects.link.mockResolvedValue({ success: true });
  effects.nowTask.mockResolvedValue(null); effects.feedback.mockResolvedValue(null);
  vi.stubGlobal("fetch", effects.forbidden); vi.stubGlobal("setImmediate", effects.background);
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(effects.forbidden);
  vi.spyOn(tls, "connect").mockImplementation(effects.forbidden);
  vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { expect(effects.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("durable native registration service", () => {
  it("commits BOTH permanent claims and processing log BEFORE SMTP GET or send; link uses only stored original record", async () => {
    const h = harness();
    effects.smtp.mockImplementationOnce(async () => {
      expect(h.rows(lifecycleMessageKeys)).toHaveLength(2);
      expect(h.rows(emailLog)[0]).toMatchObject({ status: "processing", htmlBody: "", textBody: "" });
      expect(resultState(h)).toBe("unknown"); return new Set();
    });
    effects.send.mockImplementationOnce(async (payload: any) => {
      expect(h.rows(emailLog)[0].status).toBe("processing");
      expect(payload.to.email).toBe(EMAIL);
      const link = new URL(/href="([^"]*my-profile[^"]*)"/.exec(payload.htmlContent)![1].replaceAll("&amp;", "&"));
      expect(link.searchParams.get("email")).toBe(EMAIL); expect(link.searchParams.get("token")).toBe(TOKEN);
      expect([...link.searchParams.keys()]).toEqual(["email", "token"]);
      return { success: true, messageId: "<synthetic-accepted@example.test>" };
    });
    expect(await sendRegistrationWelcomeOnce(h.input)).toMatchObject({ state: "accepted" });
    expect(h.rows(emailLog)[0]).toMatchObject({ journeyKey: REGISTRATION_WELCOME_KEY, status: "sent", sentAt: NOW });
    expect(resultState(h)).toBe("accepted");
    expect(h.rows(lifecycleMessageKeys).map(r => r.messageKey)).toEqual(registrationWelcomeMessageKeys(7, EMAIL));
    expect(h.rows(lifecycleMessageKeys).every(r => r.emailLogId === h.rows(emailLog)[0].id)).toBe(true);
  });
  it("concurrent execution and replay produce exactly one provider call and retain claims permanently", async () => {
    const h = harness();
    const results = await Promise.all(Array.from({ length: 12 }, () => sendRegistrationWelcomeOnce(h.input)));
    expect(results.filter(r => r.state === "accepted")).toHaveLength(1);
    expect(effects.send).toHaveBeenCalledOnce(); expect(h.rows(emailLog)).toHaveLength(1);
    expect(await sendRegistrationWelcomeOnce(h.input)).toMatchObject({ state: "skipped", reason: "permanent_claim_exists" });
    expect(effects.send).toHaveBeenCalledOnce();
  });
  it("per-profile claim prevents changed-recipient resend, and per-recipient claim prevents replacement-profile resend", async () => {
    const h = harness(); await sendRegistrationWelcomeOnce(h.input);
    h.seed(singles, [full({ email: "replacement@example.test" })]);
    expect(await sendRegistrationWelcomeOnce({ ...h.input, email: "replacement@example.test" })).toMatchObject({ state: "skipped" });
    h.seed(singles, [full({ id: 8 })]); h.seed(matchmakingAnswers, [{ singleId: 8, completedAt: NOW, answersJson: JSON.stringify(answers()) }]);
    expect(await sendRegistrationWelcomeOnce({ ...h.input, singleId: 8 })).toMatchObject({ state: "skipped" });
    expect(effects.send).toHaveBeenCalledOnce(); expect(h.rows(lifecycleMessageKeys)).toHaveLength(2);
  });
  it.each([{ isSeed: true }, { boostExcluded: true }, { market: "us" }, { country: "US" }, { isPaid: false }, { isActive: false },
    { questionnaireToken: null }, { questionnaireCompletedAt: null }, { questionnaireCompletedAt: CUTOFF - 1 }, { photoUrl: null },
    { dnaType: null }, { age: 0 }, { city: "" }, { about: "על עצמי" }, { partnerDescription: "מחפשת זוגיות" },
    { consentMatchmaking: false }, { consentDataSharing: false }])("does not send for ineligible profile %j", async patch => {
    const h = harness(patch); expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("skipped"); assertNoSend(h);
  });
  it("existing free entitlement isPaid semantics and pre-consent legacy semantics are preserved", async () => {
    const h = harness({ paymentRef: null, createdAt: Date.parse("2026-01-01T00:00:00Z"), consentMatchmaking: false, consentDataSharing: false });
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("accepted");
  });
  it.each(["[]", "not-json", JSON.stringify([{ qId: "invented", myAnswer: 0, importance: 1 }]), JSON.stringify(answers().slice(1)),
    JSON.stringify([...answers(), answers()[0]]), JSON.stringify(answers().map((a, i) => i === 0 ? { ...a, myAnswer: [0, 0, 2] } : a))])("incomplete/malformed persisted answers cannot trigger provider: %s", async json => {
    const h = harness({}, json); expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("skipped"); assertNoSend(h);
  });
  it.each(["q_commitment", "q_love_language"].flatMap(qId => [1, 2, 3].map(length => ({ qId, length }))))("accepts persisted $qId with $length distinct ranked choices", async ({ qId, length }) => {
    const savedAnswers = answers().map(a => a.qId === qId ? { ...a, myAnswer: [4, 2, 0].slice(0, length), importance: length - 1 } : a);
    const json = JSON.stringify(savedAnswers);
    const h = harness({}, json);
    expect(await sendRegistrationWelcomeOnce(h.input)).toMatchObject({ state: "accepted" });
    expect(h.rows(matchmakingAnswers)[0].answersJson).toBe(json);
    expect(effects.smtp).toHaveBeenCalledOnce(); expect(effects.send).toHaveBeenCalledOnce();
    expect(h.rows(lifecycleMessageKeys)).toHaveLength(2); expect(h.rows(emailLog)).toHaveLength(1);
    expect(resultState(h)).toBe("accepted");
  });
  it.each(["q_commitment", "q_love_language"].flatMap(qId => [
    { kind: "empty", value: [] }, { kind: "four choices", value: [0, 1, 2, 3] },
    { kind: "five choices", value: [0, 1, 2, 3, 4] }, { kind: "duplicates", value: [0, 0] },
    { kind: "fraction", value: [0, 1.5] }, { kind: "negative index", value: [-1] },
    { kind: "out-of-range index", value: [5] }, { kind: "numeric string index", value: ["0"] },
    { kind: "scalar", value: 0 }, { kind: "string", value: "0" },
    { kind: "null", value: null }, { kind: "object", value: { 0: 0, length: 1 } },
  ].map(test => ({ qId, ...test }))))("rejects persisted $qId rank with $kind before provider or claims", async ({ qId, value }) => {
    const json = JSON.stringify(answers().map(a => a.qId === qId ? { ...a, myAnswer: value } : a));
    const h = harness({}, json);
    expect(await sendRegistrationWelcomeOnce(h.input)).toMatchObject({ state: "skipped", reason: "ineligible_or_incomplete" });
    assertNoSend(h);
  });
  it.each(registrationWelcomeQuestions(full()).map(q => q.id))("still requires active question %s with otherwise valid mixed ranks", async qId => {
    const savedAnswers = answers().filter(a => a.qId !== qId).map(a => a.qId === "q_commitment" ? { ...a, myAnswer: [4] }
      : a.qId === "q_love_language" ? { ...a, myAnswer: [3, 1] } : a);
    const h = harness({}, JSON.stringify(savedAnswers));
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("skipped"); assertNoSend(h);
  });
  it.each(["q_kids_flexibility", "q_step_parent", "q_kids_involvement", "q_relationship_pace"])("still requires conditionally active question %s", async qId => {
    const patch = { age: 38, maritalStatus: "divorced", hasKids: true };
    const savedAnswers = answers(full(patch)); expect(savedAnswers.some(a => a.qId === qId)).toBe(true);
    const h = harness(patch, JSON.stringify(savedAnswers.filter(a => a.qId !== qId)));
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("skipped"); assertNoSend(h);
  });
  it.each([-1, 3, 0.5, "1", null, undefined])("rejects invalid persisted importance %j with valid mixed ranks", async importance => {
    const savedAnswers = answers().map(a => a.qId === "q_commitment" ? { ...a, myAnswer: [4], importance }
      : a.qId === "q_love_language" ? { ...a, myAnswer: [3, 1] } : a);
    const h = harness({}, JSON.stringify(savedAnswers));
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("skipped"); assertNoSend(h);
  });
  it("rejects non-unique identity, wrong recipient and wrong completion timestamp", async () => {
    const h = harness();
    expect((await sendRegistrationWelcomeOnce({ ...h.input, email: "other@example.test" })).state).toBe("skipped");
    expect((await sendRegistrationWelcomeOnce({ ...h.input, singleId: 8 })).state).toBe("skipped");
    expect((await sendRegistrationWelcomeOnce({ ...h.input, completedAt: NOW - 1 })).state).toBe("skipped");
    h.seed(singles, [h.profile, full({ id: 8, email: EMAIL.toLowerCase() })]);
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("skipped"); assertNoSend(h);
  });
  it("activation boundary is fixed and historical/future timestamps cannot enrol", async () => {
    expect(CUTOFF).toBe(Date.parse("2026-12-30T15:41:36+02:00"));
    const h = harness({ questionnaireCompletedAt: CUTOFF });
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("accepted");
    const future = harness({ questionnaireCompletedAt: NOW + 1 });
    expect((await sendRegistrationWelcomeOnce(future.input)).state).toBe("skipped");
  });
  it("marketing opt-out only removes secondary invitations, never the service or WhatsApp support", async () => {
    const h = harness({ consentEmailMarketing: false });
    await sendRegistrationWelcomeOnce(h.input);
    const mail = effects.send.mock.calls[0][0]; expect(mail.htmlContent).toContain("my-profile?");
    expect(mail.htmlContent).not.toContain("/single-session"); expect(mail.htmlContent).not.toContain("/api/wa/email");
    expect(mail.htmlContent).toContain("wa.me/972552442334");
  });
  it("CRM marketing unsubscribe hides secondary copy, not essential service", async () => {
    const h = harness(); h.seed(crmLeads, [{ id: 31, email: EMAIL, emailUnsubscribed: true }]);
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("accepted");
    expect(effects.send.mock.calls[0][0].htmlContent).not.toContain("/personal-matchmaking");
  });
  it.each(["email", "seed", "inactive", "answers", "consent"])("fresh-state mutation during read-only provider check: %s", async kind => {
    const h = harness(); effects.smtp.mockImplementationOnce(async () => {
      if (kind === "answers") h.seed(matchmakingAnswers, []);
      else h.seed(singles, [full(kind === "email" ? { email: "wrong@example.test" } : kind === "seed" ? { isSeed: true } : kind === "inactive" ? { isActive: false } : { consentEmailMarketing: false })]);
      return new Set();
    });
    const r = await sendRegistrationWelcomeOnce(h.input);
    if (kind === "consent") { expect(r.state).toBe("accepted"); expect(effects.send.mock.calls[0][0].htmlContent).not.toContain("/single-session"); }
    else { expect(r.state).toBe("blocked"); expect(effects.send).not.toHaveBeenCalled(); }
    expect(h.rows(lifecycleMessageKeys)).toHaveLength(2);
  });
  it.each(["permanent", "smtp", "smtp_unknown"])("blocked/unknown check retains claims without send: %s", async mode => {
    const h = harness(); if (mode === "permanent") effects.permanent.mockReturnValue(true);
    if (mode === "smtp") effects.smtp.mockResolvedValue(new Set([EMAIL.toLowerCase()]));
    if (mode === "smtp_unknown") effects.smtp.mockRejectedValue(new Error("Synthetic read unavailable"));
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe(mode === "smtp_unknown" ? "unknown" : "blocked");
    expect(effects.send).not.toHaveBeenCalled(); expect(h.rows(lifecycleMessageKeys)).toHaveLength(2);
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("skipped");
  });
  it.each([
    [{ success: true, messageId: "blocked" }, "blocked"], [{ success: true, messageId: "duplicate" }, "unknown"],
    [{ success: true, messageId: "" }, "unknown"], [{ success: true }, "unknown"], [{ success: true, messageId: "   " }, "unknown"],
    [{ success: false, error: "provider explicitly rejected" }, "failed"], [{ success: false, error: "fetch failed" }, "unknown"],
    [undefined, "unknown"],
  ])("provider outcome %j is %s, never retried", async (response, state) => {
    const h = harness(); effects.send.mockResolvedValueOnce(response);
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe(state); expect(resultState(h)).toBe(state);
    expect(h.rows(emailLog)[0].sentAt).toBeNull();
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("skipped"); expect(effects.send).toHaveBeenCalledOnce();
  });
  it("thrown provider/timeout is unknown, secrets are not persisted, claims never reopened", async () => {
    const h = harness(); effects.send.mockRejectedValueOnce(new Error(`timeout ${TOKEN}`));
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("unknown");
    expect(h.rows(emailLog)[0].errorMessage).not.toContain(TOKEN);
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("skipped"); expect(effects.send).toHaveBeenCalledOnce();
  });
  it("transactional log/claim write failure rolls back before any provider work", async () => {
    const h = harness(); h.failNext("insert", emailLog);
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("failed"); assertNoSend(h);
  });
  it("claim linkage failure rolls back claim and log atomically before SMTP GET", async () => {
    const h = harness(); h.failNext("update", lifecycleMessageKeys);
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("failed"); assertNoSend(h);
  });
  it("content persistence failure holds unknown permanent claim without contacting send provider", async () => {
    const h = harness(); h.failNext("update", emailLog, undefined, patch => !!patch.htmlBody);
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("unknown");
    expect(effects.send).not.toHaveBeenCalled(); expect(h.rows(lifecycleMessageKeys)).toHaveLength(2);
    expect(resultState(h)).toBe("unknown");
  });
  it("final acknowledgement failure stays processing/unknown and cannot retry", async () => {
    const h = harness(); h.failNext("update", emailLog, undefined, patch => patch.status === "sent");
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("unknown");
    expect(h.rows(emailLog)[0].status).toBe("processing"); expect(resultState(h)).toBe("unknown");
    expect((await sendRegistrationWelcomeOnce(h.input)).state).toBe("skipped"); expect(effects.send).toHaveBeenCalledOnce();
  });
});

describe("actual native tRPC hooks", () => {
  it("full completion saves answers/profile then sends exactly one, with replay never sending", async () => {
    const h = harness({ questionnaireCompletedAt: null, isActive: false });
    effects.smtp.mockImplementationOnce(async () => {
      expect(h.rows(singles)[0]).toMatchObject({ isActive: true, questionnaireCompletedAt: NOW });
      expect(h.rows(matchmakingAnswers)[0].answersJson).toBe(JSON.stringify(answers())); return new Set();
    });
    expect(await h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: answers() })).toMatchObject({ success: true, alreadyCompleted: false });
    expect(effects.send).toHaveBeenCalledOnce(); expect(effects.background).toHaveBeenCalledOnce();
    expect(await h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: answers() })).toMatchObject({ success: true, alreadyCompleted: true });
    expect(effects.send).toHaveBeenCalledOnce();
  });
  it.each([[1, 2], [2, 1]])("mixed rank lengths %i/%i save and send once with the original personal-area link; replay never resends", async (commitmentLength, loveLanguageLength) => {
    const h = harness({ questionnaireCompletedAt: null, isActive: false });
    const submittedAnswers = answers().map(a => a.qId === "q_commitment" ? { ...a, myAnswer: [4, 0].slice(0, commitmentLength), importance: 0 as const }
      : a.qId === "q_love_language" ? { ...a, myAnswer: [3, 1].slice(0, loveLanguageLength), importance: 2 as const } : a);
    const json = JSON.stringify(submittedAnswers);
    effects.smtp.mockImplementationOnce(async () => {
      expect(h.rows(singles)[0]).toMatchObject({ questionnaireToken: TOKEN, questionnaireCompletedAt: NOW, isActive: true });
      expect(h.rows(matchmakingAnswers)).toHaveLength(1);
      expect(h.rows(matchmakingAnswers)[0]).toMatchObject({ singleId: h.profile.id, answersJson: json, completedAt: NOW });
      expect(h.rows(lifecycleMessageKeys)).toHaveLength(2);
      expect(h.rows(emailLog)[0].status).toBe("processing"); return new Set();
    });
    expect(await h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: submittedAnswers })).toMatchObject({ success: true, alreadyCompleted: false });
    expect(effects.send).toHaveBeenCalledOnce(); expect(effects.smtp).toHaveBeenCalledOnce();
    expect(h.rows(matchmakingAnswers)[0].answersJson).toBe(json);
    expect(h.rows(emailLog)).toHaveLength(1); expect(resultState(h)).toBe("accepted");
    expect(h.rows(lifecycleMessageKeys).map(r => r.messageKey)).toEqual(registrationWelcomeMessageKeys(h.profile.id, EMAIL));
    const mail = effects.send.mock.calls[0][0];
    expect(mail.to.email).toBe(EMAIL);
    const link = /href="([^"]*my-profile[^"]*)"/.exec(mail.htmlContent)![1].replaceAll("&amp;", "&");
    const originalLink = `https://hilitcaspi.com/my-profile?email=${encodeURIComponent(EMAIL)}&token=${encodeURIComponent(TOKEN)}`;
    expect(link).toBe(originalLink); expect(mail.textContent).toContain(originalLink);
    expect(await h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: submittedAnswers })).toMatchObject({ success: true, alreadyCompleted: true });
    expect(effects.send).toHaveBeenCalledOnce(); expect(effects.smtp).toHaveBeenCalledOnce();
    expect(h.rows(singles)[0]).toMatchObject({ questionnaireToken: TOKEN, questionnaireCompletedAt: NOW });
    expect(h.rows(matchmakingAnswers)).toHaveLength(1); expect(h.rows(matchmakingAnswers)[0].answersJson).toBe(json);
    expect(h.rows(emailLog)).toHaveLength(1); expect(h.rows(lifecycleMessageKeys)).toHaveLength(2);
  });
  it.each(["answers", "profile"])("failed durable %s save never reaches mail service", async mode => {
    const h = harness({ questionnaireCompletedAt: null, isActive: false });
    h.failNext(mode === "answers" ? "insert" : "update", mode === "answers" ? matchmakingAnswers : singles);
    await expect(h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: answers() })).rejects.toBeDefined(); assertNoSend(h);
  });
  it("failed activation rolls back newly saved answers and keeps original completion unset", async () => {
    const h = harness({ questionnaireCompletedAt: null, isActive: false });
    const originalAnswers = h.rows(matchmakingAnswers);
    h.failNext("update", singles, undefined, patch => !!patch.questionnaireCompletedAt);
    await expect(h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: answers() })).rejects.toBeDefined();
    expect(h.rows(singles)[0].questionnaireCompletedAt).toBeNull(); expect(h.rows(matchmakingAnswers)).toEqual(originalAnswers); assertNoSend(h);
  });
  it.each(["answers", "photo", "seed", "US"])("native incomplete/ineligible %s completion cannot send", async mode => {
    const h = harness({ questionnaireCompletedAt: null, isActive: false, ...(mode === "photo" ? { photoUrl: null } : mode === "seed" ? { isSeed: true } : mode === "US" ? { market: "us" } : {}) });
    expect(await h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: mode === "answers" ? [] : answers() })).toMatchObject({ success: true }); assertNoSend(h);
  });
  it("unpaid or wrong bearer cannot complete or send", async () => {
    const h = harness({ questionnaireCompletedAt: null, isPaid: false });
    await expect(h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: answers() })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(h.caller.singles.completeQuestionnaire({ token: "b".repeat(64), answers: answers() })).rejects.toMatchObject({ code: "NOT_FOUND" }); assertNoSend(h);
  });
  it("historical alreadyCompleted is never enrolled even with current complete request", async () => {
    const h = harness({ questionnaireCompletedAt: CUTOFF - 10_000 });
    expect(await h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: answers() })).toMatchObject({ alreadyCompleted: true }); assertNoSend(h);
  });
  it("provider failure cannot roll back native saved completion", async () => {
    const h = harness({ questionnaireCompletedAt: null, isActive: false }); effects.send.mockRejectedValueOnce(new Error("Synthetic timeout"));
    expect(await h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: answers() })).toMatchObject({ success: true });
    expect(h.rows(singles)[0].questionnaireCompletedAt).toBe(NOW); expect(resultState(h)).toBe("unknown");
  });
  it("parallel native completions cannot send twice", async () => {
    const h = harness({ questionnaireCompletedAt: null, isActive: false });
    await Promise.all([h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: answers() }), h.caller.singles.completeQuestionnaire({ token: TOKEN, answers: answers() })]);
    expect(effects.send).toHaveBeenCalledOnce(); expect(h.rows(emailLog)).toHaveLength(1);
  });
  it("relevant missing-field transition permits new cohort only; historical completion does not backfill", async () => {
    const h = harness({ occupation: null });
    expect(await h.caller.singles.updateMissingFields({ token: TOKEN, occupation: "Synthetic QA" })).toMatchObject({ success: true });
    expect(effects.send).toHaveBeenCalledOnce();
    const old = harness({ occupation: null, questionnaireCompletedAt: CUTOFF - 1 });
    await old.caller.singles.updateMissingFields({ token: TOKEN, occupation: "Synthetic QA" });
    expect(effects.send).toHaveBeenCalledOnce(); expect(old.rows(lifecycleMessageKeys)).toHaveLength(0);
  });
  it("legacy register and CRM client_database transitions cannot start old welcome or any sequence stages", async () => {
    const h = harness(); h.seed(singles, []); h.seed(matchmakingAnswers, []);
    expect(await h.caller.singles.register({ firstName: "Synthetic", gender: "female", age: 32, city: "Test", phone: "0501234567", email: EMAIL })).toMatchObject({ success: true });
    const admin = appRouter.createCaller({ user: { id: 99, role: "admin" }, req: { protocol: "https", headers: {} }, res: {} } as TrpcContext);
    expect(await admin.crm.updateStatus({ id: h.rows(crmLeads)[0].id, status: "client_database" })).toMatchObject({ success: true });
    assertNoSend(h);
  });
});

describe("real legacy journey/queue guard", () => {
  it.each(["women_matchmaking_welcome", "men_matchmaking_welcome"] as const)("startJourney %s stops BEFORE DB/provider reads", async journeyKey => {
    await startJourney({ email: EMAIL, firstName: "Synthetic", gender: "female", journeyKey });
    expect(effects.getDb).not.toHaveBeenCalled(); expect(effects.send).not.toHaveBeenCalled();
  });
  it("all old stages 1–4 cancel individually, accepted old history and unrelated access mail stay unchanged", async () => {
    const h = harness();
    const old = ["women_matchmaking_welcome", "men_matchmaking_welcome"].flatMap((journeyKey, index) => [1, 2, 3, 4].map(emailIndex => ({
      id: index * 4 + emailIndex, recipientEmail: EMAIL, journeyKey, emailIndex, subject: "legacy", htmlBody: "old", status: "pending", scheduledAt: NOW - 1000, createdAt: NOW,
    })));
    h.seed(emailLog, [...old, { id: 9, recipientEmail: EMAIL, journeyKey: "women_matchmaking_welcome", emailIndex: 1, subject: "accepted old history", status: "sent", sentAt: NOW - 5000, scheduledAt: NOW - 6000, createdAt: NOW - 7000 },
      { id: 10, recipientEmail: EMAIL, recipientName: "Synthetic", journeyKey: "women_matchmaking", emailIndex: 1, subject: "access retained", htmlBody: "<p>Original access</p>", textBody: "Original access", status: "pending", scheduledAt: NOW - 1000, createdAt: NOW }]);
    expect(await processPendingEmails({ eligibleCreatedAfter: CUTOFF })).toBe(1);
    expect(effects.send).toHaveBeenCalledOnce(); expect(effects.send.mock.calls[0][0].subject).toBe("access retained");
    const logs = h.rows(emailLog);
    expect(logs.slice(0, 8).every(r => r.status === "cancelled" && r.errorMessage === "replaced_by_registration_complete_v1" && r.sentAt === null)).toBe(true);
    expect(logs[8]).toMatchObject({ status: "sent", sentAt: NOW - 5000 }); expect(logs[9].status).toBe("sent");
    expect(h.rows(lifecycleMessageKeys)).toHaveLength(0);
  });
});

describe("approved copy and structural questionnaire contract", () => {
  it("aligns all server metadata/conditional filters with the real UI, including chapter2 and parent branches", () => {
    expect(REGISTRATION_WELCOME_QUESTIONS).toEqual(MATCH_QUESTIONS.map(q => ({ id: q.id, count: q.options.length,
      ...(q.type === "rankTop3" ? { rank: true } : {}), ...(q.chapter2Only ? { chapter2: true } : {}),
      ...(q.forParentsOnly ? { parents: true } : {}), ...(q.conditionalAge ? { age: q.conditionalAge } : {}) })));
    for (const maritalStatus of ["single", "divorced", "widowed"] as const) for (const hasKids of [false, true]) for (const age of [32, 38, 50]) {
      const p = full({ maritalStatus, hasKids, age }); expect(hasCompleteWelcomeAnswers(p, JSON.stringify(answers(p)))).toBe(true);
      expect(hasCompleteWelcomeAnswers(p, JSON.stringify(answers(p).slice(1)))).toBe(false);
    }
  });
  it("preserves approved subject/design/limits, no base64, one no-reply and support footer after Brevo decoration", () => {
    const content = buildRegistrationWelcomeEmail({ email: EMAIL, questionnaireToken: TOKEN });
    expect(content.subject).toBe("ההרשמה למאגר הושלמה. כך זה עובד מכאן"); expect(content.subject).toBe(REGISTRATION_WELCOME_SUBJECT);
    expect(content.htmlBody).not.toMatch(/data:|base64|@font-face|<main|<section|<header|<footer/);
    expect(content.htmlBody).toContain('role="presentation"'); expect(content.htmlBody).toContain("max-width:600px");
    for (const phrase of ["#191265", "#ffe27c", "#f0eadc", "Rubik", "hilit-profile_6821862b.jpg"]) expect(content.htmlBody).toContain(phrase);
    for (const phrase of ["כשבועיים", "כ־2", "ממוצעים בלבד", "לא התחייבות", "באופן אישי", "80%", "לא הבטחה לזוגיות", "SMS", "כל צד מחליט באופן עצמאי", "רק אחרי ששני הצדדים מאשרים", "5 הצעות", "3 חודשים מהפגישה", "/api/wa/email", "/single-session", "/personal-matchmaking"]) {
      expect(content.htmlBody).toContain(phrase); expect(content.textBody).toContain(phrase);
    }
    const again = addEmailContactNotice({ htmlContent: content.htmlBody, textContent: content.textBody });
    expect(again).toEqual({ htmlContent: content.htmlBody, textContent: content.textBody });
    expect(content.htmlBody.match(/אין להשיב למייל זה/g)).toHaveLength(1);
    expect(content.htmlBody.match(/href="https:\/\/wa.me\/972552442334"/g)).toHaveLength(1);
    expect(content.textBody.match(/אין להשיב למייל זה/g)).toHaveLength(1);
    expect(content.textBody.match(/https:\/\/wa.me\/972552442334/g)).toHaveLength(1);
    expect(content.htmlBody).not.toContain("/api/email/"); expect(content.htmlBody).not.toContain("utm_");
    expect(content.htmlBody.length).toBeLessThan(20_000);
  });
});

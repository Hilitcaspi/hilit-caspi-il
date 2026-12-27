import crypto from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Column, getTableColumns, getTableName, is, SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { crmLeads, emailLog, lifecycleMarketingSettings, lifecycleMessageKeys, lifecycleRecipientLocks, lifecycleRunClaims, matchBoostMemberships, matchBoostRequests, matches, matchmakingAnswers, plusPilotMembers, singles } from "../drizzle/schema";

const external = vi.hoisted(() => ({
  getDb: vi.fn(), resetDb: vi.fn(), provider: vi.fn(),
  forbidden: vi.fn(() => { throw new Error("Unexpected external operation in delivery regression"); }),
}));
vi.mock("./db", () => ({ getDb: external.getDb, resetDb: external.resetDb }));
vi.mock("mysql2/promise", () => ({ default: { createPool: external.forbidden }, createPool: external.forbidden }));
vi.mock("./brevo", () => ({ sendEmail: external.provider, addContactToList: external.forbidden }));
vi.mock("./vibrate", () => ({ sendSMS: external.forbidden }));
vi.mock("./matchSms", () => ({ sendInitialMatchSmsOnce: external.forbidden }));
vi.mock("./matchProposalEmail", () => ({ sendMatchProposalEmail: external.forbidden }));

import { processPendingEmails } from "./automation";
import { buildBoostOpportunityEmail, refreshBoostOpportunityEmailForDelivery } from "./lifecycleEmailQueue";
import { BOOST_CONSENT_VERSION, getEligibleBoostOpportunityForSingle } from "./matchBoostRouter";
import { computeFullScore } from "./compatibility";

const NOW = Date.parse("2026-12-19T09:00:00Z");
const DAY = 86_400_000;
const GAP = 20 * 60 * 60 * 1000;
const OPTIONS = { eligibleCreatedAfter: NOW - DAY };
const dialect = new MySqlDialect();
const tables = [crmLeads, emailLog, lifecycleMarketingSettings, lifecycleMessageKeys, lifecycleRecipientLocks, lifecycleRunClaims, matchBoostMemberships, matchBoostRequests, matches, matchmakingAnswers, plusPilotMembers, singles];
type Row = Record<string, any>;
type Joined = Record<string, Row>;
const propertyNames = new Map<string, Record<string, string>>(tables.map(table => [getTableName(table), Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, column]) => [column.name, key]))]));
const propertyName = (table: string, column: string) => propertyNames.get(table)?.[column] ?? column;
const comparable = (value: any) => typeof value === "boolean" ? Number(value) : value;
const emailHash = (email: string) => crypto.createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
const messageKey = (email: string) => `one:${emailHash(email)}:boost_opportunity_v1:101:1`;

/** Copied/adapted from the producer behavior harness: evaluate actual Drizzle
 * predicates; unsupported SQL fails closed instead of returning canned results. */
function predicate(expression: SQL | undefined): (row: Joined) => boolean {
  if (!expression) return () => true;
  const query = dialect.sqlToQuery(expression);
  const tokens = query.sql.match(/`[^`]+`\.`[^`]+`|\?|>=|<=|<>|!=|=|>|<|\(|\)|,|'[^']*'|[a-z_]+|\d+/gi) ?? [];
  let index = 0; let parameter = 0;
  const peek = () => tokens[index]?.toLowerCase();
  const take = () => tokens[index++];
  const expectToken = (token: string) => { if (take()?.toLowerCase() !== token) throw new Error(`Unsupported SQL: ${query.sql}`); };
  type Value = (row: Joined) => any;
  function value(): Value {
    const token = take();
    if (token === "?") { const result = query.params[parameter++]; return () => result; }
    if (/^`/.test(token)) {
      const [, table, column] = token.match(/^`([^`]+)`\.`([^`]+)`$/)!;
      return row => row[table]?.[propertyName(table, column)];
    }
    if (["lower", "trim"].includes(token?.toLowerCase())) {
      expectToken("("); const inner = value(); expectToken(")");
      return token.toLowerCase() === "lower" ? row => String(inner(row) ?? "").toLowerCase() : row => String(inner(row) ?? "").trim();
    }
    if (/^'/.test(token)) return () => token.slice(1, -1);
    if (/^\d+$/.test(token)) return () => Number(token);
    throw new Error(`Unsupported operand ${token}: ${query.sql}`);
  }
  function atom(): Value {
    if (peek() === "(") { take(); const inner = expressionOr(); expectToken(")"); return inner; }
    const left = value(); const op = take()?.toLowerCase();
    if (op === "is") { const not = peek() === "not"; if (not) take(); expectToken("null"); return row => not ? left(row) != null : left(row) == null; }
    if (op === "in") {
      expectToken("("); const items = [value()];
      while (peek() === ",") { take(); items.push(value()); }
      expectToken(")"); return row => items.some(item => comparable(item(row)) === comparable(left(row)));
    }
    const right = value();
    if (op === "=") return row => comparable(left(row)) === comparable(right(row));
    if (op === "<>" || op === "!=") return row => left(row) != null && left(row) !== right(row);
    if (op === ">") return row => left(row) > right(row);
    if (op === "<") return row => left(row) < right(row);
    if (op === ">=") return row => left(row) >= right(row);
    if (op === "<=") return row => left(row) <= right(row);
    if (op === "like") return row => new RegExp(`^${String(right(row)).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".")}$`).test(String(left(row) ?? ""));
    throw new Error(`Unsupported operator ${op}: ${query.sql}`);
  }
  function expressionAnd(): Value {
    let left = atom();
    while (peek() === "and") { take(); const a = left; const b = atom(); left = row => a(row) && b(row); }
    return left;
  }
  function expressionOr(): Value {
    let left = expressionAnd();
    while (peek() === "or") { take(); const a = left; const b = expressionAnd(); left = row => a(row) || b(row); }
    return left;
  }
  const result = expressionOr();
  if (index !== tokens.length || parameter !== query.params.length) throw new Error(`Incomplete SQL: ${query.sql}`);
  return result;
}

function member(id: number, overrides: Row = {}): Row {
  return { id, firstName: "Dana", lastName: "Synthetic", email: `member-${id}@example.com`, phone: "0500000000", gender: "female", seekingGender: "male", age: 35, city: "תל אביב", height: 168, occupation: "QA", religiosity: "secular", about: "Synthetic profile with enough detail for deterministic tests", partnerDescription: "Synthetic partner description", photoUrl: "/synthetic.jpg", dnaType: "anchor", questionnaireCompletedAt: NOW - 1000, createdAt: NOW - 90 * DAY, isActive: true, isPaid: true, isSeed: false, boostExcluded: false, consentMatchmaking: true, consentEmailMarketing: true, questionnaireToken: `synthetic-personal-token-${id}-123456`, ...overrides };
}

function memoryDb() {
  const data = new Map<any, Row[]>(tables.map(table => [table, []]));
  const state = { afterProcessingClaim: undefined as (() => void) | undefined, loseCas: false, failRefresh: false, events: [] as string[], claims: 0, forbiddenWrites: [] as string[] };
  const rows = (table: any): Row[] => { const result = data.get(table); if (!result) throw new Error(`Unknown table ${getTableName(table)}`); return result; };
  const forbiddenWrite = (operation: string): never => { state.forbiddenWrites.push(operation); throw new Error(`Delivery must not ${operation}`); };
  const project = (selection: any, joined: Joined): any => {
    if (is(selection, Column)) return joined[getTableName(selection.table)]?.[propertyName(getTableName(selection.table), selection.name)];
    if (tables.includes(selection)) return { ...joined[getTableName(selection)] };
    return Object.fromEntries(Object.entries(selection).map(([key, item]) => [key, project(item, joined)]));
  };
  const db: any = {
    select: (selection?: any) => {
      let table: any; let filter: SQL | undefined; let join: { table: any; on: SQL } | undefined; let limit = Infinity;
      const execute = () => {
        if (!table) throw new Error("Missing table");
        if (table === matches && selection?.approvalTokenA && state.claims) {
          state.events.push("fresh-availability");
          if (state.failRefresh) throw new Error("synthetic refresh read failure");
        }
        let result: Joined[] = rows(table).map(row => ({ [getTableName(table)]: row }));
        if (join) result = result.flatMap(row => rows(join!.table).map(other => ({ ...row, [getTableName(join!.table)]: other })).filter(predicate(join!.on)));
        return result.filter(predicate(filter)).slice(0, limit).map(row => selection ? project(selection, row) : { ...row[getTableName(table)] });
      };
      const chain: any = { from: (value: any) => { table = value; return chain; }, innerJoin: (value: any, on: SQL) => { join = { table: value, on }; return chain; }, where: (value: SQL) => { filter = value; return chain; }, orderBy: () => chain, limit: (value: number) => { limit = value; return chain; }, then: (resolve: any, reject: any) => Promise.resolve().then(execute).then(resolve, reject) };
      return chain;
    },
    execute: async (expression: SQL) => {
      const query = dialect.sqlToQuery(expression);
      if (/INSERT IGNORE INTO lifecycle_recipient_locks/.test(query.sql)) {
        const [recipientHash, updatedAt] = query.params;
        if (!rows(lifecycleRecipientLocks).some(row => row.recipientHash === recipientHash)) rows(lifecycleRecipientLocks).push({ recipientHash, lockedUntil: 0, emailLogId: null, updatedAt });
        return [{ affectedRows: 1 }];
      }
      if (/UPDATE lifecycle_recipient_locks/.test(query.sql)) {
        if (/locked_until <=/.test(query.sql)) {
          const [lockedUntil, emailLogId, updatedAt, recipientHash, boundary] = query.params;
          const lock = rows(lifecycleRecipientLocks).find(row => row.recipientHash === recipientHash && row.lockedUntil <= Number(boundary));
          if (!lock) return [{ affectedRows: 0 }];
          Object.assign(lock, { lockedUntil, emailLogId, updatedAt }); state.events.push("lock-acquired");
          return [{ affectedRows: 1 }];
        }
        const [lockedUntil, updatedAt, recipientHash, emailLogId] = query.params;
        const lock = rows(lifecycleRecipientLocks).find(row => row.recipientHash === recipientHash && row.emailLogId === emailLogId);
        if (!lock) return [{ affectedRows: 0 }];
        Object.assign(lock, { lockedUntil, updatedAt }); state.events.push(`lock-released:${lockedUntil}`);
        return [{ affectedRows: 1 }];
      }
      return forbiddenWrite(`execute ${query.sql}`);
    },
    update: (table: any) => ({ set: (patch: Row) => ({ where: async (filter: SQL) => {
      if (table !== emailLog) return forbiddenWrite(`update ${getTableName(table)}`);
      const selected = rows(table).filter(row => predicate(filter)({ [getTableName(table)]: row }));
      if (patch.status === "processing" && state.loseCas) {
        for (const row of selected) row.status = "processing";
        state.events.push("lost-processing-claim"); return [{ affectedRows: 0 }];
      }
      for (const row of selected) Object.assign(row, patch);
      if (patch.status === "processing" && selected.length) {
        state.claims++; state.events.push("processing-claimed"); state.afterProcessingClaim?.();
      }
      return [{ affectedRows: selected.length }];
    } }) }),
    insert: (table: any) => forbiddenWrite(`insert ${getTableName(table)}`),
    delete: () => forbiddenWrite("delete any record"),
    transaction: () => forbiddenWrite("start queue/ensure transaction"),
  };
  function addMember(id: number, overrides: Row = {}) {
    const single = member(id, overrides); rows(singles).push(single);
    rows(matchBoostMemberships).push({ id, singleId: id, status: "active", consentVersion: BOOST_CONSENT_VERSION, algorithmicDisclosureAccepted: true, anonymousProfileAccepted: true, termsAccepted: true, consentedAt: NOW - 1000, lastActiveAt: NOW - 1000, eligibleAt: NOW - id });
    return single;
  }
  function addCard(owner: Row, id: number) {
    const candidate = addMember(100_000 + id, { firstName: `PRIVATE-NAME-${id}`, lastName: `PRIVATE-SURNAME-${id}`, email: `private-candidate-${id}@example.com`, phone: "0591234567", gender: "male", seekingGender: "female", height: 180, occupation: "מורה OLD-EMPLOYER", education: "high_school", photoUrl: `/private-photo-${id}.jpg`, about: `PRIVATE-ABOUT-${id}`, partnerDescription: `PRIVATE-PARTNER-${id}` });
    const row: Row = { id, singleId: owner.id, singleAId: owner.id, singleBId: candidate.id, status: "pending", score: 74, notes: "[BOOST_CANDIDATE] synthetic", returnedToPoolAt: null, matchDetailStatus: null };
    rows(matches).push(row); return { row, candidate };
  }
  return { db, rows, state, addMember, addCard };
}

type Harness = ReturnType<typeof memoryDb>;
let used: Harness[];
beforeEach(() => {
  vi.clearAllMocks(); used = [];
  external.getDb.mockReset().mockImplementation(() => { throw new Error("Explicit in-memory DB required"); });
  external.provider.mockReset().mockResolvedValue({ success: true, messageId: "synthetic-accepted" });
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  vi.stubEnv("JWT_SECRET", "synthetic-delivery-secret");
  vi.stubEnv("DATABASE_URL", "mysql://forbidden.invalid/never-connect");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => { throw new Error("Network socket forbidden"); });
  vi.spyOn(tls, "connect").mockImplementation(() => { throw new Error("TLS forbidden"); });
});
afterEach(() => {
  expect(external.forbidden).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  for (const h of used) expect(h.state.forbiddenWrites).toEqual([]);
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers();
});

function fixture() {
  const h = memoryDb(); used.push(h);
  const owner = h.addMember(10); const { row: card, candidate } = h.addCard(owner, 101);
  const old = buildBoostOpportunityEmail({ firstName: owner.firstName, score: 74, link: "https://hilitcaspi.com/my-profile?boostMatch=101&token=OLD-SNAPSHOT-TOKEN", recipientEmail: owner.email, preview: { age: 31, region: "דרום הארץ", occupation: "חינוך ואקדמיה", height: 171, education: "OLD-EDUCATION" } });
  const log: Row = { id: 501, leadId: null, paymentLeadId: null, recipientEmail: owner.email, recipientName: owner.firstName, journeyKey: "boost_opportunity_v1:101", emailIndex: 1, ...old, status: "pending", scheduledAt: NOW - 1000, createdAt: NOW - 2000, sentAt: null, errorMessage: null };
  h.rows(emailLog).push(log);
  const claim = { messageKey: messageKey(owner.email), emailLogId: log.id, createdAt: NOW - 2000 };
  h.rows(lifecycleMessageKeys).push({ ...claim });
  external.getDb.mockResolvedValue(h.db);
  return { h, owner, card, candidate, log, claim };
}
function assertPermanentClaim(h: Harness, claim: Row) {
  expect(h.rows(lifecycleMessageKeys)).toEqual([claim]);
  expect(h.rows(emailLog).filter(row => row.journeyKey === "boost_opportunity_v1:101")).toHaveLength(1);
  expect(h.rows(matchBoostRequests)).toEqual([]); expect(h.rows(lifecycleRunClaims)).toEqual([]);
  expect(h.state.forbiddenWrites).toEqual([]);
}
function assertCancelled(f: ReturnType<typeof fixture>) {
  expect(external.provider).not.toHaveBeenCalled(); expect(f.log.status).toBe("cancelled");
  expect(f.log.errorMessage).toMatch(/boost_/); expect(f.log.sentAt).toBe(NOW);
  expect(f.h.rows(lifecycleRecipientLocks)).toEqual([expect.objectContaining({ recipientHash: emailHash(f.owner.email), emailLogId: f.log.id, lockedUntil: NOW })]);
  assertPermanentClaim(f.h, f.claim);
}
function proposal(h: Harness, singleId: number) {
  h.rows(matches).push({ id: 900, singleAId: singleId, singleBId: 999_999, status: "proposed", proposedAt: NOW - 1000, ownerApprovedAt: NOW - 1000 });
}

describe("actual pending-email worker with real Boost refresh and provider boundary", () => {
  it("rebuilds the same exact card from post-CAS facts and current score before real sendScheduledEmail and tracking", async () => {
    const f = fixture(); const { h, owner, candidate, card, log } = f;
    h.addCard(owner, 102); // A different live option must never replace the queued card.
    h.state.afterProcessingClaim = () => {
      Object.assign(candidate, { age: 38, city: "חיפה", height: 183, occupation: "מהנדס PRIVATE-NEW-EMPLOYER", education: "bachelor" });
      card.score = 79; owner.questionnaireToken = "CURRENT-OWNER-TOKEN-123456";
    };
    external.provider.mockImplementation(async (payload: Row) => {
      h.state.events.push("provider"); expect(log.status).toBe("processing");
      expect(h.state.events.indexOf("processing-claimed")).toBeLessThan(h.state.events.indexOf("provider"));
      expect(payload.to).toEqual({ email: owner.email, name: owner.firstName });
      return { success: true, messageId: "synthetic-accepted" };
    });
    expect(await processPendingEmails(OPTIONS)).toBe(1);
    expect(external.provider).toHaveBeenCalledTimes(1);
    const sent = external.provider.mock.calls[0][0];
    const score = Math.round(computeFullScore(owner as any, candidate as any, [], []).total);
    expect(score).toBeGreaterThanOrEqual(60); expect(score).toBeLessThan(80); expect(score).not.toBe(74); expect(score).not.toBe(card.score);
    expect(sent.subject).toContain(`${score}%`);
    for (const fact of ["גיל: 38", "אזור: צפון הארץ", "תחום עיסוק: טכנולוגיה והנדסה", "גובה: 183 ס״מ", "השכלה: תואר ראשון"]) expect(sent.textContent).toContain(fact);
    for (const fact of ["38", "צפון הארץ", "טכנולוגיה והנדסה", "183 ס״מ", "תואר ראשון"]) expect(sent.htmlContent).toContain(fact);
    const allCopy = `${sent.subject}\n${sent.htmlContent}\n${sent.textContent}`;
    for (const privateOrOld of ["74%", "OLD-SNAPSHOT-TOKEN", "OLD-EDUCATION", "דרום הארץ", "חינוך ואקדמיה", "171 ס״מ", "גיל: 31", candidate.firstName, candidate.lastName, candidate.email, candidate.phone, candidate.photoUrl, candidate.about, candidate.partnerDescription, "PRIVATE-NEW-EMPLOYER", "חיפה", "boostMatch=102"]) expect(allCopy).not.toContain(privateOrOld);
    const tracked = [...sent.htmlContent.matchAll(/href="([^"]+)"/g)].map(match => match[1]).filter(url => url.includes(`/api/email/click/${log.id}?url=`));
    expect(tracked).toHaveLength(2);
    for (const trackedLink of tracked) {
      const destination = new URL(new URL(trackedLink.replace(/&amp;/g, "&")).searchParams.get("url")!);
      expect(destination.pathname).toBe("/my-profile"); expect(destination.searchParams.get("boostMatch")).toBe("101");
      expect(destination.searchParams.get("token")).toBe(owner.questionnaireToken); expect(destination.hash).toBe("#boost-option-101");
      expect(destination.searchParams.get("email")).toBe(owner.email); expect(destination.searchParams.get("tab")).toBe("boost");
      expect([...destination.searchParams.keys()].some(key => key.startsWith("amp;"))).toBe(false);
    }
    expect(sent.htmlContent).toContain(`/api/email/open/${log.id}`);
    expect(sent.textContent).toContain("boostMatch=101"); expect(sent.textContent).toContain("CURRENT-OWNER-TOKEN-123456");
    expect(log).toMatchObject({ status: "sent", sentAt: NOW, errorMessage: null });
    expect(h.rows(lifecycleRecipientLocks)[0].lockedUntil).toBe(NOW + GAP);
    expect(h.rows(matches)).toHaveLength(2); assertPermanentClaim(h, f.claim);
  });

  it.each(["&amp;", "&"])("preserves non-Boost copy and legacy tracking for %s query separators without refresh", async separator => {
    const f = fixture();
    const link = `https://hilitcaspi.com/my-profile?email=member%40example.com${separator}token=LEGACY-TOKEN`;
    Object.assign(f.log, {
      journeyKey: "other_marketing", subject: "Existing non-Boost subject",
      htmlBody: `<!DOCTYPE html><html><body><p>Existing non-Boost content</p><a href="${link}">Open</a></body></html>`,
      textBody: "Existing non-Boost plain text",
    });
    f.h.state.failRefresh = true;
    expect(await processPendingEmails(OPTIONS)).toBe(1);
    expect(external.provider).toHaveBeenCalledTimes(1);
    const sent = external.provider.mock.calls[0][0];
    expect(sent.subject).toBe(f.log.subject); expect(sent.textContent).toBe(f.log.textBody);
    expect(sent.htmlContent).toContain("Existing non-Boost content");
    const tracked = /href="([^"]+)"/.exec(sent.htmlContent)![1];
    expect(new URL(tracked).searchParams.get("url")).toBe(link);
    expect(sent.htmlContent).toContain(`/api/email/open/${f.log.id}`);
    expect(sent.htmlContent).not.toContain("boost-anonymous-thumbnail");
    expect(f.log.status).toBe("sent"); expect(f.h.rows(lifecycleMessageKeys)).toEqual([f.claim]);
    expect(f.h.rows(matches)).toHaveLength(1); expect(f.h.rows(matchBoostRequests)).toEqual([]);
  });

  it.each(["owner", "candidate"])("cancels when the %s receives a current proposal at processing CAS, retaining claim and releasing lock now", async participant => {
    const f = fixture(); f.h.addCard(f.owner, 102);
    f.h.state.afterProcessingClaim = () => proposal(f.h, participant === "owner" ? f.owner.id : f.candidate.id);
    expect(await processPendingEmails(OPTIONS)).toBe(0); assertCancelled(f);
    expect(f.h.state.claims).toBe(1); expect(f.h.rows(matches)).toHaveLength(3);
  });

  it.each([
    ["exact card loses ownership", (f: ReturnType<typeof fixture>) => { f.card.singleId = 999; }],
    ["exact card is returned", (f: ReturnType<typeof fixture>) => { f.card.returnedToPoolAt = NOW - 1; }],
    ["candidate photo disappears", (f: ReturnType<typeof fixture>) => { f.candidate.photoUrl = null; }],
    ["owner token disappears", (f: ReturnType<typeof fixture>) => { f.owner.questionnaireToken = null; }],
    ["recipient identity becomes ambiguous", (f: ReturnType<typeof fixture>) => { f.h.addMember(99, { email: `  ${f.owner.email.toUpperCase()}  ` }); }],
    ["owner disappears", (f: ReturnType<typeof fixture>) => { f.h.rows(singles).splice(f.h.rows(singles).indexOf(f.owner), 1); }],
  ] as const)("does not substitute available card 102 when %s after CAS", async (_reason, mutate) => {
    const f = fixture(); f.h.addCard(f.owner, 102); f.h.state.afterProcessingClaim = () => mutate(f);
    expect(await processPendingEmails(OPTIONS)).toBe(0); assertCancelled(f);
    expect(f.h.rows(matches)).toHaveLength(2);
  });

  it("does not deliver or reserve a 20-hour lock after losing pending-to-processing CAS", async () => {
    const f = fixture(); f.h.state.loseCas = true;
    expect(await processPendingEmails(OPTIONS)).toBe(0); expect(external.provider).not.toHaveBeenCalled();
    expect(f.log.status).toBe("processing"); expect(f.h.rows(lifecycleRecipientLocks)[0].lockedUntil).toBe(NOW);
    expect(f.h.state.claims).toBe(0); assertPermanentClaim(f.h, f.claim);
  });

  it("honors real marketing suppression before claiming or invoking the provider", async () => {
    const f = fixture(); f.owner.consentEmailMarketing = false;
    expect(await processPendingEmails(OPTIONS)).toBe(0); expect(external.provider).not.toHaveBeenCalled();
    expect(f.log).toMatchObject({ status: "cancelled", errorMessage: "suppressed:marketing_consent" });
    expect(f.h.state.claims).toBe(0); expect(f.h.rows(lifecycleRecipientLocks)).toEqual([]); assertPermanentClaim(f.h, f.claim);
  });

  it("preserves the 20-hour marketing gap without sending, claiming, or creating another queue row", async () => {
    const f = fixture(); const sentAt = NOW - 60 * 60 * 1000;
    f.h.rows(emailLog).push({ id: 500, recipientEmail: f.owner.email, journeyKey: "other_marketing", status: "sent", sentAt, createdAt: sentAt });
    expect(await processPendingEmails(OPTIONS)).toBe(0); expect(external.provider).not.toHaveBeenCalled();
    expect(f.log).toMatchObject({ status: "pending", scheduledAt: sentAt + GAP, errorMessage: "frequency_cap_rescheduled" });
    expect(f.h.state.claims).toBe(0); expect(f.h.rows(lifecycleRecipientLocks)).toEqual([]); assertPermanentClaim(f.h, f.claim);
  });

  it("marks a real refresh read exception failed without leaking stale snapshot content to the provider", async () => {
    const f = fixture(); f.h.state.failRefresh = true;
    expect(await processPendingEmails(OPTIONS)).toBe(0); expect(external.provider).not.toHaveBeenCalled();
    expect(f.log.status).toBe("failed"); expect(f.log.errorMessage).toContain("synthetic refresh read failure");
    expect(f.h.rows(lifecycleRecipientLocks)[0].lockedUntil).toBe(NOW + GAP); assertPermanentClaim(f.h, f.claim);
  });

  it.each(["rejected", "exception"])("marks provider %s failed and retains the normal rest lock and permanent claim", async failure => {
    const f = fixture();
    if (failure === "exception") external.provider.mockRejectedValueOnce(new Error("synthetic provider exception"));
    else external.provider.mockResolvedValueOnce({ success: false, error: "synthetic provider rejection" });
    expect(await processPendingEmails(OPTIONS)).toBe(0); expect(external.provider).toHaveBeenCalledTimes(1);
    expect(f.log.status).toBe("failed"); expect(f.log.errorMessage).toContain(`synthetic provider ${failure === "exception" ? "exception" : "rejection"}`);
    expect(f.h.rows(lifecycleRecipientLocks)[0].lockedUntil).toBe(NOW + GAP); assertPermanentClaim(f.h, f.claim);
  });
});

describe("real delivery refresh helper is read-only and exact-card only", () => {
  it("ignores non-Boost journeys without a DB lookup", async () => {
    expect(await refreshBoostOpportunityEmailForDelivery({ select: () => { throw new Error("Unexpected read"); } }, { journeyKey: "other_marketing", recipientEmail: "member@example.com" }, NOW)).toBeNull();
  });

  it("does not turn an existing permanent claim into a delivery exclusion or write another claim", async () => {
    const f = fixture();
    expect(await getEligibleBoostOpportunityForSingle(f.h.db, f.owner, 101, NOW)).toMatchObject({ id: 101 });
    const result = await refreshBoostOpportunityEmailForDelivery(f.h.db, f.log as any, NOW);
    expect(result).toHaveProperty("content"); expect(result && "content" in result && result.content.textBody).toContain("boostMatch=101");
    expect(f.log.status).toBe("pending"); expect(f.h.rows(lifecycleRecipientLocks)).toEqual([]); assertPermanentClaim(f.h, f.claim);
  });
});

import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { singles, matches, matchmakingAnswers, matchDeliveryEvents, type Match, type Single } from "../drizzle/schema";
import type { MatchAnswer } from "../shared/matchmakingTypes";
import { BOOST_CANDIDATE_NOTE_MARKER } from "../shared/boostScorePolicy";
import { computeFullScore } from "./compatibility";
import { IL_SERVICE_CHOICES_STARTED_AT } from "./regularMatchingEligibility";
import { initialReviewCandidateRef, isInitialRegularReviewDraft, isPersonalDashboardReviewProfileEligible, loadPersonalDashboardReviewCandidates, parseInitialReviewAnswers, REGULAR_REVIEW_WINDOW_MS, savePersonalDashboardReviewInterest, selectPersonalDashboardReviewCandidates } from "./personalDashboardReviewCandidates";

const NOW = 1_800_000_000_000;
const dialect = new MySqlDialect();
function person(id: number, extra: Partial<Single> = {}): Single {
  return { id, firstName: "PRIVATE NAME", lastName: "PRIVATE SURNAME", email: `private-${id}@example.test`, phone: "0509999999", questionnaireToken: "PRIVATE TOKEN",
    age: 35, height: id === 10 ? 165 : 180, gender: id === 10 ? "female" : "male", seekingGender: id === 10 ? "male" : "female",
    city: "תל אביב", occupation: "QA", about: "Synthetic profile", partnerDescription: "Synthetic preference", dnaType: "anchor", religiosity: "secular", education: "bachelor", photoUrl: "/private-photo.jpg",
    isPaid: true, isActive: true, isSeed: false, market: "il", country: "IL", consentMatchmaking: true, consentDataSharing: true,
    questionnaireCompletedAt: NOW - 100, createdAt: NOW - 1000, hasKids: false, wantsKids: "open", hasPets: false, locationPreference: "anywhere", smokingStatus: "no", ...extra } as Single;
}
function row(id: number, extra: Partial<Match> = {}): Match {
  return { id, singleAId: 10, singleBId: 20, status: "pending", score: 0, createdAt: new Date(NOW - 1000), proposedAt: null, approvalExpiresAt: null,
    approvedByA: false, approvedByB: false, tokenAUsedAt: null, tokenBUsedAt: null, singleAConsent: false, singleBConsent: false, singleAConsentAt: null, singleBConsentAt: null,
    approvalTokenA: null, approvalTokenB: null, ownerApprovalToken: null, ownerApprovedAt: null, singleAToken: null, singleBToken: null, matchedAt: null, contactRevealedAt: null,
    emailAOpenedAt: null, emailBOpenedAt: null, emailRetriedAt: null, waSentAt: null, returnedToPoolAt: null, matchDetailStatus: null, notes: null, autoExplanation: null, ...extra } as Match;
}
const sent = (id: number, extra: Partial<Match> = {}) => row(id, { status: "proposed", approvalTokenA: "synthetic-delivery-proof", proposedAt: NOW - 100, approvalExpiresAt: NOW + 100, ...extra });
const answers: MatchAnswer[] = [
  { qId: "q_marriage", myAnswer: 1, importance: 1 }, { qId: "q_kids_future", myAnswer: 1, importance: 1 }, { qId: "q_commitment", myAnswer: 0, importance: 2 },
  { qId: "q_conflict_style", myAnswer: 0, importance: 2 }, { qId: "q_love_language", myAnswer: [0, 1, 2], importance: 2 }, { qId: "q_attachment", myAnswer: 0, importance: 2 },
  { qId: "q_living_together", myAnswer: 1, importance: 1 }, { qId: "q_friday_night", myAnswer: 0, importance: 1 }, { qId: "q_religion", myAnswer: 0, importance: 1 },
  { qId: "q_money", myAnswer: 0, importance: 1 }, { qId: "q_energy", myAnswer: 1, importance: 1 }, { qId: "q_communication", myAnswer: 0, importance: 2 },
  { qId: "q_ambition", myAnswer: 1, importance: 1 }, { qId: "q_humor", myAnswer: 0, importance: 1 }, { qId: "q_location", myAnswer: 2, importance: 1 },
];
const score80 = vi.fn(() => ({ total: 80 } as ReturnType<typeof computeFullScore>));
function select(rows: Match[] = [], overrides: Partial<Parameters<typeof selectPersonalDashboardReviewCandidates>[0]> = {}) {
  return selectPersonalDashboardReviewCandidates({ profile: person(10), rows, profiles: new Map([20, 21, 22, 23].map(id => [id, person(id)])),
    answers: new Map([10, 20, 21, 22, 23].map(id => [id, answers])), blockers: rows, now: NOW, score: score80, ...overrides });
}
const ref = (id: number, owner = 10) => initialReviewCandidateRef(owner, id);

/** Actual Drizzle expressions compiled by MySQL dialect. No real DB or app/provider imports. */
function harness(people = [person(10), person(20)], history: Match[] = [], answerData = people.map(p => ({ singleId: p.id, answersJson: JSON.stringify(answers) })), acceptedIds: number[] = []) {
  const queries: Array<{ table: unknown; projection?: Record<string, any>; sql: string; params: unknown[]; limit?: number }> = [];
  const ledger = new Map<string, number>();
  const forbidden = vi.fn(() => { throw new Error("External effects forbidden"); });
  const db: any = {
    select: vi.fn((projection?: Record<string, any>) => {
      let table: unknown, query: typeof queries[number];
      const result = () => {
        let values: any[] = [];
        if (table === singles) values = people.filter(p => p.id !== 10); // SQL gate independently asserted below; pure eligibility rechecked.
        if (table === matches) values = history.filter(m => query.params.includes(m.singleAId) || query.params.includes(m.singleBId));
        if (table === matchmakingAnswers) values = answerData.filter(a => query.params.includes(a.singleId));
        if (table === matchDeliveryEvents) values = acceptedIds.filter(id => query.params.includes(id)).map(matchId => ({ matchId }));
        return values.slice(0, query.limit).map(value => projection ? Object.fromEntries(Object.entries(projection).map(([name, column]) => [name, value[column.name]])) : value);
      };
      const chain: any = { from(value: unknown) { table = value; return chain; }, where(value: SQL) { query = { table, projection, ...dialect.sqlToQuery(value) }; queries.push(query); return chain; }, orderBy: () => chain,
        limit(value: number) { if (table !== singles) throw new Error("Cannot silently cap lifecycle/answers"); query.limit = value; return chain; },
        then: (resolve: any, reject: any) => Promise.resolve().then(result).then(resolve, reject) };
      return chain;
    }),
    execute: vi.fn(async (value: SQL) => {
      const query = dialect.sqlToQuery(value); queries.push({ table: "interest", ...query });
      if (query.sql.includes("INSERT IGNORE INTO lifecycle_message_keys")) {
        const [key, time] = query.params as [string, number]; const existed = ledger.has(key); if (!existed) ledger.set(key, time);
        return [{ affectedRows: existed ? 0 : 1 }, []];
      }
      if (!query.sql.includes("SELECT message_key, created_at FROM lifecycle_message_keys")) throw new Error("Forbidden SQL");
      return [query.params.filter(key => ledger.has(String(key))).map(key => ({ message_key: key, created_at: ledger.get(String(key)) })), []];
    }),
    insert: forbidden, update: forbidden, delete: forbidden, transaction: forbidden,
  };
  return { db, ledger, queries, forbidden, people, history, answerData };
}
beforeEach(() => { vi.stubEnv("JWT_SECRET", "synthetic-review-secret-not-production"); vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); })); score80.mockClear(); });
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("current anonymous initial review policy", () => {
  it("returns up to three unique real current candidates without requiring drafts or manufacturing matches", () => {
    const result = select([row(1), row(2), row(3, { singleBId: 21 })]);
    expect(result.reviewCandidates.map(c => c.candidateRef)).toEqual([ref(20), ref(21), ref(22)]);
    expect(result.reviewState).toEqual({ reason: "available", availableCount: 3 });
    expect(select([], { profiles: new Map([[20, person(20)]]) }).reviewCandidates).toHaveLength(1);
    for (const c of result.reviewCandidates) expect(Object.keys(c).sort()).toEqual(["candidateRef", "kind", "potentialLabel", "interested", "interestAt"].sort());
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|private-|050999|singleId|matchId|photo|score|answers|token|createdAt/);
  });
  it("re-evaluates old never-sent drafts including older than seven days, but rejects invalid/future dates", () => {
    const old = row(1, { createdAt: new Date(NOW - REGULAR_REVIEW_WINDOW_MS * 10), score: 1 });
    expect(isInitialRegularReviewDraft(old, 10, NOW)).toBe(true);
    expect(select([old]).reviewCandidates[0].candidateRef).toBe(ref(20));
    for (const createdAt of [new Date(NOW + 1), new Date(NaN), null]) expect(select([row(1, { createdAt })]).reviewCandidates.map(c => c.candidateRef)).not.toContain(ref(20));
  });
  it("ranks by CURRENT score not stale stored score and never fills with <80, >100 or nonfinite scores", () => {
    const result = select([row(1, { score: 100 }), row(2, { singleBId: 21, score: 0 })], { score: ((_a, b) => ({ total: b.id === 20 ? 79 : b.id === 21 ? 92 : 80 })) as typeof computeFullScore });
    expect(result.reviewCandidates.map(c => c.candidateRef)).toEqual([ref(21), ref(22), ref(23)]);
    for (const total of [79, 101, NaN, Infinity]) expect(select([], { score: (() => ({ total })) as typeof computeFullScore }).reviewCandidates).toEqual([]);
  });
  it("uses actual strict scorer and mutual profile AND answer hard filters", () => {
    expect(computeFullScore(person(10), person(20), answers, answers).total).toBeGreaterThanOrEqual(80);
    expect(select([], { score: computeFullScore, profiles: new Map([[20, person(20)]]) }).reviewCandidates).toHaveLength(1);
    for (const options of [{ profile: person(10, { maxAgePreference: 30 }) }, { profiles: new Map([[20, person(20, { maxAgePreference: 30 })]]) }, { profiles: new Map([[20, person(20, { seekingGender: "male" })]]) }]) expect(select([], options).reviewCandidates).toEqual([]);
    const a = [{ qId: "q_marriage", myAnswer: 0, importance: 2 } as MatchAnswer], b = [{ qId: "q_marriage", myAnswer: 2, importance: 1 } as MatchAnswer];
    expect(select([], { profiles: new Map([[20, person(20)]]), answers: new Map([[10, a], [20, b]]) }).reviewCandidates).toEqual([]);
  });
  it.each([{ isPaid: false }, { isActive: false }, { isSeed: true }, { market: "us" }, { country: "US" }, { consentMatchmaking: false }, { consentDataSharing: false }, { questionnaireCompletedAt: null }, { photoUrl: " " }, { age: 0 }, { height: null }, { about: "" }, { dnaType: null }, { occupation: null }, { partnerDescription: null }, { education: null }, { religiosity: null }, { city: "" }] as Partial<Single>[])('preserves owner/counterpart eligibility %#', extra => {
    expect(isPersonalDashboardReviewProfileEligible(person(10, extra))).toBe(false);
    expect(select([], { profile: person(10, extra) }).reviewCandidates).toEqual([]);
    expect(select([], { profiles: new Map([[20, person(20, extra)]]) }).reviewCandidates).toEqual([]);
  });
  it("preserves only canonical legacy completed IL access without assuming fresh refusal is consent", () => {
    const old = { createdAt: IL_SERVICE_CHOICES_STARTED_AT - 1, consentMatchmaking: false, consentDataSharing: false, market: null, country: null };
    expect(isPersonalDashboardReviewProfileEligible(person(10, old))).toBe(true);
    for (const extra of [{ createdAt: IL_SERVICE_CHOICES_STARTED_AT }, { country: "US" }, { market: "us" }, { isSeed: true }, { subscriptionCancelledAt: NOW }]) expect(isPersonalDashboardReviewProfileEligible(person(10, { ...old, ...extra } as Partial<Single>))).toBe(false);
  });
  it.each([{ status: "rejected" }, { status: "expired" }, { status: "proposed" }, { status: "matched" }, { returnedToPoolAt: NOW }, { matchDetailStatus: "ended" }, { matchDetailStatus: "talking" }, { ownerApprovalToken: "reserved" }, { ownerApprovedAt: NOW }, { approvalTokenA: "sent" }, { singleAConsent: true }, { singleBConsentAt: NOW }, { tokenAUsedAt: NOW }, { approvedByB: true }, { contactRevealedAt: NOW }, { notes: BOOST_CANDIDATE_NOTE_MARKER }, { autoExplanation: "[BOOST] private" }] as Partial<Match>[])('suppresses a prior declined/sent/reserved/Boost pair despite a newer clean row %#', extra => {
    const history = [row(1, extra), row(2)]; const snapshot = JSON.stringify(history);
    expect(select(history).reviewCandidates.map(c => c.candidateRef)).not.toContain(ref(20)); expect(JSON.stringify(history)).toBe(snapshot);
  });
  it("supports reversed pair history, accepted delivery evidence and duplicate profile records", () => {
    expect(select([row(1, { singleAId: 20, singleBId: 10 }), row(2)], { sentMatchIds: new Set([1]) }).reviewCandidates.map(c => c.candidateRef)).not.toContain(ref(20));
    expect(select([], { profiles: new Map([[20, person(20)], [99, person(20)]]) }).reviewCandidates).toHaveLength(1);
  });
  it("keeps complete availability policy, exact expiry, connection precedence and paused guard", () => {
    expect(select([], { blockers: [sent(1, { singleAId: 20, singleBId: 50, approvalExpiresAt: NOW })] }).reviewCandidates.map(c => c.candidateRef)).toContain(ref(20));
    expect(select([], { blockers: [sent(1, { singleAId: 20, singleBId: 50 })] }).reviewCandidates.map(c => c.candidateRef)).not.toContain(ref(20));
    const proposal = sent(2, { singleBId: 50 }), connection = sent(3, { singleAId: 50, singleBId: 10, status: "matched", approvalExpiresAt: NOW - 1 });
    expect(select([], { blockers: [proposal, connection] }).reviewState.reason).toBe("active_connection");
    expect(select([], { blockers: [connection, proposal] }).reviewState.reason).toBe("active_connection");
    expect(select([], { profile: person(10, { isActive: false, questionnaireCompletedAt: null }) }).reviewState.reason).toBe("profile_paused");
    expect(select([], { blockers: [sent(2, { proposedAt: null, approvalExpiresAt: null })] }).reviewState.reason).toBe("active_proposal");
    expect(select([], { blockers: [sent(1, { singleAId: 20, singleBId: 50, status: "matched", matchDetailStatus: "ended" })] }).reviewCandidates.map(c => c.candidateRef)).toContain(ref(20));
  });
  it("reference is stable, opaque and owner/secret-scoped; missing secret never uses predictable fallback", () => {
    expect(ref(20)).toMatch(/^rr1_[A-Za-z0-9_-]{43}$/); expect(ref(20)).toBe(ref(20)); expect(ref(20, 11)).not.toBe(ref(20));
    const prior = ref(20); vi.stubEnv("JWT_SECRET", "different-synthetic-secret"); expect(ref(20)).not.toBe(prior);
    vi.stubEnv("JWT_SECRET", ""); expect(() => ref(20)).toThrow();
  });
  it.each(['bad-json', '{}', '[]', '[null]', '[{"qId":"unknown","myAnswer":0,"importance":1}]', '[{"qId":"q_marriage","myAnswer":99,"importance":1}]', '[{"qId":"q_marriage","myAnswer":-1,"importance":1}]', '[{"qId":"q_marriage","myAnswer":0.5,"importance":1}]', '[{"qId":"q_marriage","myAnswer":"1","importance":1}]', '[{"qId":"q_marriage","myAnswer":[0,1],"importance":1}]', '[{"qId":"q_love_language","myAnswer":[0,0],"importance":1}]'])('malformed current answers fail closed %#', value => { expect(parseInitialReviewAnswers(value)).toBeNull(); });
  it("only valid own signal is displayed, never future/cross-owner interests", () => {
    const result = select([], { interests: new Map([[ref(20), NOW - 1], [ref(21, 11), NOW - 1], [ref(22), NOW + 1]]) });
    expect(result.reviewCandidates.map(c => c.interestAt)).toEqual([NOW - 1, null, null]);
  });
});

describe("real read-only loader and separate interest helper", () => {
  it("finds scored counterparts even with no stored drafts, in fixed batched reads with SQL eligibility gates", async () => {
    const h = harness([person(10), ...[20, 21, 22, 23].map(id => person(id))]);
    const result = await loadPersonalDashboardReviewCandidates(h.db, person(10), [], NOW);
    expect(result.reviewCandidates).toHaveLength(3); expect(h.queries.filter(q => q.table === singles)).toHaveLength(1);
    expect(h.queries.filter(q => q.table === matchmakingAnswers)).toHaveLength(1); expect(h.queries.filter(q => q.table === matches)).toHaveLength(1);
    expect(h.queries[0].sql).toMatch(/isActive.*isPaid.*isSeed/); expect(h.queries[0].sql).toContain('`singles`.`country`');
    for (const name of ["firstName", "lastName", "phone", "email", "questionnaireToken", "adminNotes", "dnaScores"]) expect(Object.keys(h.queries[0].projection!)).not.toContain(name);
    expect(h.queries.filter(q => q.table === "interest")).toHaveLength(1); expect(h.forbidden).not.toHaveBeenCalled();
  });
  it("old drafts restore real fresh relevance; stored low score is not authoritative and legacy own interest remains", async () => {
    const h = harness([person(10), person(20)], [row(1, { score: 1, createdAt: new Date(NOW - REGULAR_REVIEW_WINDOW_MS * 8) })]);
    h.ledger.set("regular-review-interest:1:10", NOW - 1); h.ledger.set("regular-review-interest:1:20", NOW - 2);
    const result = await loadPersonalDashboardReviewCandidates(h.db, person(10), [], NOW);
    expect(result.reviewCandidates[0]).toMatchObject({ candidateRef: ref(20), interested: true, interestAt: NOW - 1 });
    expect(h.queries.filter(q => q.table === "interest").flatMap(q => q.params)).not.toContain("regular-review-interest:1:20");
    expect(h.queries.every(q => !q.sql.includes("INSERT"))).toBe(true);
  });
  it("reads full history not caller-filtered rows; prior sent/declined pairs and accepted deliveries cannot reappear", async () => {
    const h = harness([person(10), person(20), person(21), person(22)], [row(1), row(2, { singleAId: 20, singleBId: 10, status: "rejected" }), row(3, { singleBId: 21 })], undefined, [3]);
    const result = await loadPersonalDashboardReviewCandidates(h.db, person(10), [row(1)], NOW);
    expect(result.reviewCandidates.map(c => c.candidateRef)).toEqual([ref(22)]);
    expect(h.queries.filter(q => q.table === matches || q.table === matchDeliveryEvents).every(q => q.limit === undefined)).toBe(true);
  });
  it("malformed newest answer never reuses an older valid row and DB failures are not false empty results", async () => {
    const h = harness([person(10), person(20)], [], [{ singleId: 10, answersJson: JSON.stringify(answers) }, { singleId: 20, answersJson: 'bad-json' }, { singleId: 20, answersJson: JSON.stringify(answers) }]);
    expect((await loadPersonalDashboardReviewCandidates(h.db, person(10), [], NOW)).reviewCandidates).toEqual([]);
    h.db.select.mockImplementationOnce(() => { throw new Error("DB unavailable"); }); await expect(loadPersonalDashboardReviewCandidates(h.db, person(10), [], NOW)).rejects.toThrow("DB unavailable");
  });
  it("fails explicitly if corpus exceeds resource bound rather than truncating plausible candidates", async () => {
    const h = harness([person(10), ...Array.from({ length: 10001 }, (_, index) => person(20 + index))]);
    await expect(loadPersonalDashboardReviewCandidates(h.db, person(10), [], NOW)).rejects.toThrow("Review unavailable"); expect(h.queries).toHaveLength(1);
  });
  it("interest helper revalidates top3 and writes only exact owner-scoped idempotent interest, never matches", async () => {
    const h = harness([person(10), person(20)]);
    const first = await savePersonalDashboardReviewInterest(h.db, person(10), ref(20), NOW);
    const repeat = await savePersonalDashboardReviewInterest(h.db, person(10), ref(20), NOW + 100);
    expect(first).toEqual({ createdAt: NOW, alreadyInterested: false }); expect(repeat).toEqual({ createdAt: NOW, alreadyInterested: true });
    const inserts = h.queries.filter(q => q.sql.includes("INSERT")); expect(inserts).toHaveLength(1); expect(inserts[0].sql).toContain("lifecycle_message_keys");
    expect(inserts[0].params).toEqual([`initial-review-interest:v1:10:${ref(20)}`, NOW]); expect(h.forbidden).not.toHaveBeenCalled();
  });
  it.each(['pair-closed', 'busy', 'inactive', 'photo-removed', 'answers-changed', 'outside-top3', 'wrong-owner', 'bad-ref'])('stale interest is generic with no persistence or dispatch: %s', async reason => {
    const h = harness([person(10), person(20)]); expect((await loadPersonalDashboardReviewCandidates(h.db, person(10), [], NOW)).reviewCandidates).toHaveLength(1);
    let requested = ref(20);
    if (reason === 'pair-closed') h.history.push(row(9, { status: 'rejected' }));
    if (reason === 'busy') h.history.push(sent(9, { singleAId: 20, singleBId: 50, status: 'matched' }));
    if (reason === 'inactive') h.people[1].isActive = false;
    if (reason === 'photo-removed') h.people[1].photoUrl = null;
    if (reason === 'answers-changed') h.answerData[1].answersJson = 'bad-json';
    if (reason === 'outside-top3') { h.people[1].id = 99; h.answerData[1].singleId = 99; for (const id of [20, 21, 22]) { h.people.push(person(id)); h.answerData.push({ singleId: id, answersJson: JSON.stringify(answers) }); } requested = ref(99); }
    if (reason === 'wrong-owner') requested = ref(20, 11);
    if (reason === 'bad-ref') requested = 'rr1_invalid';
    await expect(savePersonalDashboardReviewInterest(h.db, person(10), requested, NOW)).rejects.toThrow('STALE');
    expect(h.queries.every(q => !q.sql.includes('INSERT'))).toBe(true); expect(h.forbidden).not.toHaveBeenCalled();
  });
  it("paused owner avoids discovery; corrupted interest storage never invents a successful save", async () => {
    const h = harness(); expect((await loadPersonalDashboardReviewCandidates(h.db, person(10, { isActive: false }), [], NOW)).reviewState.reason).toBe('profile_paused'); expect(h.queries).toEqual([]);
    h.ledger.set(`initial-review-interest:v1:10:${ref(20)}`, NOW + 1); await expect(loadPersonalDashboardReviewCandidates(h.db, person(10), [], NOW)).rejects.toThrow('Review interest unavailable');
  });
});

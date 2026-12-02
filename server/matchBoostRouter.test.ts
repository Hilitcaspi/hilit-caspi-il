import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BOOST_CANDIDATE_NOTE_MARKER, BOOST_CONSENT_VERSION, MAX_BOOST_SCORE, MIN_BOOST_SCORE, buildAnonymousBoostCard, createBoostCheckoutReference, evaluateBoostEligibility, evaluateLoadedBoostContext, getBoostProfileReadiness, isDuplicateBoostRequestError, parseBoostCheckoutReference, selectOnDemandBoostCandidates, syncBoostRequestAfterMatchDecision } from "./matchBoostRouter";
import { buildMatchProposalEmail } from "./emailTemplates";

const NOW = new Date("2026-08-25T12:00:00Z").getTime();

describe("Plus Boost dispatch and database errors", () => {
  it("preserves delivery timestamp on rejection, but records fulfillment on approval", async () => {
    const patches: Record<string, any>[] = [];
    const db = { transaction: async (fn: (tx: any) => Promise<void>) => fn({
      update: () => ({ set: (patch: Record<string, any>) => {
        patches.push(patch);
        return { where: async () => ({ affectedRows: 1 }) };
      } }),
    }) };
    await syncBoostRequestAfterMatchDecision(db, { matchId: 101, decision: "rejected", now: NOW });
    expect(patches[0]).toMatchObject({ status: "rejected", decidedAt: NOW });
    expect(patches[0]).not.toHaveProperty("fulfilledAt");
    patches.length = 0;
    await syncBoostRequestAfterMatchDecision(db, { matchId: 102, decision: "approved", now: NOW });
    expect(patches[0]).toMatchObject({ status: "approved", fulfilledAt: NOW });
  });

  it("detects duplicate keys wrapped by Drizzle and never treats another SQL failure as a duplicate", () => {
    expect(isDuplicateBoostRequestError({ cause: { code: "ER_DUP_ENTRY", errno: 1062 } })).toBe(true);
    expect(isDuplicateBoostRequestError({ code: "ER_DUP_ENTRY" })).toBe(true);
    expect(isDuplicateBoostRequestError({ cause: { code: "ER_BAD_FIELD_ERROR" } })).toBe(false);
  });

  it("shows a used Plus benefit after a proposal has been sent even if the recipient rejects it", () => {
    const cycleStart = NOW - 5 * 24 * 60 * 60 * 1000;
    const state = evaluateBoostEligibility({
      single: completeSingle(), memberMatches: [pendingMatch()], membership: activeMembership(),
      plusMember: { status: "active", billingStatus: "active", billingCycleStartedAt: cycleStart },
      boostRequests: [{ source: "plus_included", status: "rejected", matchId: 999,
        plusBillingCycleStartedAt: cycleStart, fulfilledAt: NOW - 1000 }], now: NOW,
    });
    expect(state.plusBenefitAvailable).toBe(false);
    expect(state.eligible).toBe(true); // Paid Boost remains available.
  });
});

function completeSingle(overrides: Record<string, unknown> = {}) {
  return {
    id: 10,
    firstName: "בדיקה",
    lastName: "בטוחה",
    email: "boost@example.com",
    phone: "0500000000",
    gender: "female",
    age: 38,
    city: "תל אביב",
    height: 168,
    occupation: "מנהלת",
    religiosity: "חילונית",
    about: "טקסט מלא ומשמעותי על עצמי",
    partnerDescription: "תיאור מלא ומשמעותי של הזוגיות המבוקשת",
    photoUrl: "/manus-storage/photo.jpg",
    dnaType: "anchor",
    questionnaireCompletedAt: NOW - 10 * 24 * 60 * 60 * 1000,
    createdAt: NOW - 60 * 24 * 60 * 60 * 1000,
    isActive: true,
    isPaid: true,
    isSeed: false,
    consentMatchmaking: true,
    ...overrides,
  };
}

function pendingMatch(overrides: Record<string, unknown> = {}) {
  return {
    id: 101,
    singleAId: 10,
    singleBId: 11,
    status: "pending",
    score: 77,
    scoreBreakdown: JSON.stringify({ source: "boost_on_demand" }),
    notes: `${BOOST_CANDIDATE_NOTE_MARKER} synthetic pending candidate`,
    matchDetailStatus: null,
    returnedToPoolAt: null,
    ...overrides,
  };
}

function activeMembership(overrides: Record<string, unknown> = {}) {
  return {
    status: "active",
    consentVersion: BOOST_CONSENT_VERSION,
    algorithmicDisclosureAccepted: true,
    anonymousProfileAccepted: true,
    termsAccepted: true,
    consentedAt: NOW - 1000,
    ...overrides,
  };
}

describe("match boost eligibility", () => {
  it("signs the prepared checkout to the exact request and member and rejects tampering", () => {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "boost-checkout-test-secret";
    try {
      const reference = createBoostCheckoutReference(321, 654);
      expect(parseBoostCheckoutReference(reference)).toEqual({ requestId: 321, singleId: 654 });
      expect(parseBoostCheckoutReference(reference.replace("321", "322"))).toBeNull();
      expect(parseBoostCheckoutReference("invalid.reference")).toBeNull();
    } finally {
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    }
  });

  it("creates at most six on-demand choices from mutually consented, recent, eligible members", () => {
    const single = completeSingle({ seekingGender: "male", religiosity: "secular" });
    const candidateProfiles = Array.from({ length: 10 }, (_, index) => completeSingle({
      id: 20 + index,
      email: `candidate-${index}@example.com`,
      gender: "male",
      seekingGender: "female",
      height: 180,
      religiosity: "secular",
    }));
    const memberships = candidateProfiles.map((candidate, index) => ({
      ...activeMembership(),
      singleId: candidate.id,
      lastActiveAt: index === 1 ? NOW - 91 * 24 * 60 * 60 * 1000 : NOW - 1000,
    }));
    const options = selectOnDemandBoostCandidates({
      single,
      candidateProfiles,
      memberships,
      answersBySingle: new Map(),
      existingCandidateIds: new Set([20]),
      now: NOW,
    });
    expect(options).toHaveLength(6);
    expect(options.map(option => option.candidate.id)).not.toContain(20);
    expect(options.map(option => option.candidate.id)).not.toContain(21);
    expect(options.every(option => option.score >= MIN_BOOST_SCORE)).toBe(true);
    expect(options.every(option => option.score <= MAX_BOOST_SCORE)).toBe(true);
    expect(options.map(option => option.score)).toEqual([...options.map(option => option.score)].sort((a, b) => b - a));
  });

  it("never creates a Boost option for an excluded profile or owner-contact duplicate, but preserves unrelated similar names", () => {
    const single = completeSingle({ seekingGender: "male", religiosity: "secular" });
    const candidateProfiles = [
      completeSingle({ id: 20, gender: "male", seekingGender: "female", boostExcluded: true }),
      completeSingle({ id: 21, email: "f.i.c.t.i.o.n.a.l.o.w.n.e.r+test@gmail.com", gender: "male", seekingGender: "female" }),
      completeSingle({ id: 22, phone: "+972-50-123-4567", gender: "male", seekingGender: "female" }),
      completeSingle({ id: 23, firstName: "הילית", email: "other@example.com", phone: "0500000000", gender: "male", seekingGender: "female" }),
    ];
    const options = selectOnDemandBoostCandidates({
      single,
      candidateProfiles,
      memberships: candidateProfiles.map(candidate => ({ ...activeMembership(), singleId: candidate.id, lastActiveAt: NOW })),
      answersBySingle: new Map(),
      exclusions: { emails: new Set(["fictionalowner@gmail.com"]), phones: new Set(["0501234567"]) },
      now: NOW,
    });
    expect(options.map(option => option.candidate.id)).toEqual([23]);
  });

  it("hides an older pending card for an excluded test profile before a checkout can be created", () => {
    const state = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch({ candidateEligible: false })],
      membership: activeMembership(),
      now: NOW,
    });
    expect(state.candidates).toHaveLength(0);
    expect(state.eligible).toBe(false);
  });

  it("opens Boost choices at 60 percent and excludes every score outside 60–79", () => {
    expect(MIN_BOOST_SCORE).toBe(60);
    expect(MAX_BOOST_SCORE).toBe(79);
    const result = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [
        pendingMatch({ id: 301, score: 59 }),
        pendingMatch({ id: 302, score: 60 }),
        pendingMatch({ id: 303, score: 79 }),
        pendingMatch({ id: 304, score: 80 }),
        pendingMatch({ id: 305, score: 86 }),
        pendingMatch({ id: 306, score: 91 }),
      ],
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(result.eligible).toBe(true);
    expect(result.candidates.map(candidate => candidate.id)).toEqual([303, 302]);
    expect(result.candidates.every(candidate => candidate.score >= 60 && candidate.score <= 79)).toBe(true);
  });

  it("allows a complete paid active member with a hidden pending candidate", () => {
    const result = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch()],
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(result.eligible).toBe(true);
    expect(result.candidateCount).toBe(1);
    expect(result.topScore).toBe(77);
  });

  it("does not block Boost only because the legacy free-text partner description is missing", () => {
    const readiness = getBoostProfileReadiness(completeSingle({ partnerDescription: null }));
    expect(readiness.ready).toBe(true);
    expect(readiness.missingFields).toEqual([]);
  });

  it("still blocks Boost when the personal description is missing", () => {
    const readiness = getBoostProfileReadiness(completeSingle({ about: "על עצמי" }));
    expect(readiness.ready).toBe(false);
    expect(readiness.missingFields).toContain("על עצמי");
  });

  it("keeps multiple eligible Boost options sorted by score for an explicit card choice", () => {
    const result = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [
        pendingMatch({ id: 201, score: 74 }),
        pendingMatch({ id: 202, score: 79 }),
        pendingMatch({ id: 203, score: 77 }),
      ],
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(result.eligible).toBe(true);
    expect(result.candidateCount).toBe(3);
    expect(result.candidates.map(candidate => candidate.id)).toEqual([202, 203, 201]);
    expect(result.topScore).toBe(79);
  });

  it("never exposes high-score or regular-review pending drafts as a Boost card", () => {
    const result = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [
        pendingMatch({ id: 401, score: 79 }),
        pendingMatch({ id: 402, score: 80 }),
        pendingMatch({ id: 403, score: 86 }),
        pendingMatch({ id: 404, score: 91 }),
        pendingMatch({ id: 405, score: 77, notes: "[REGULAR_REVIEW] manual owner draft" }),
      ],
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(result.eligible).toBe(true);
    expect(result.candidates.map(candidate => candidate.id)).toEqual([401]);
    expect(result.candidates[0]).toMatchObject({ score: 79, notes: expect.stringContaining(BOOST_CANDIDATE_NOTE_MARKER) });
  });

  it("does not offer a boost when the hidden candidate is no longer eligible", () => {
    const result = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch({ candidateEligible: false })],
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(result.eligible).toBe(false);
    expect(result.candidateCount).toBe(0);
    expect(result.blockers).toContain("אין כרגע התאמה אפשרית שמתאימה לבדיקת בוסט");
  });

  it("blocks incomplete profiles and never bypasses the scientific questionnaire", () => {
    const result = evaluateBoostEligibility({
      single: completeSingle({ questionnaireCompletedAt: null, photoUrl: null }),
      memberMatches: [pendingMatch()],
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(result.eligible).toBe(false);
    expect(result.blockers.join(" ")).toContain("להשלים את הפרופיל");
    expect(result.blockers.join(" ")).toContain("השאלון המדעי");
  });

  it("allows another card while a proposal awaits approval, but blocks an approved active match", () => {
    const proposed = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch(), pendingMatch({ id: 102, status: "proposed" })],
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(proposed.eligible).toBe(true);

    const active = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch(), pendingMatch({ id: 102, status: "matched" })],
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(active.eligible).toBe(false);
    expect(active.blockers).toContain("יש לך התאמה פעילה כרגע");

    const ended = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch(), pendingMatch({ id: 102, status: "matched", matchDetailStatus: "ended" })],
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(ended.eligible).toBe(true);

    const relationship = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch(), pendingMatch({ id: 103, status: "matched", matchDetailStatus: "relationship" })],
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(relationship.positiveOutcome).toBe(true);
    expect(relationship.eligible).toBe(false);
  });

  it("keeps other Boost cards available while hiding the exact card already in flight", () => {
    const result = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch(), pendingMatch({ id: 102, singleBId: 12 })],
      membership: activeMembership(),
      boostRequests: [{ id: 1, status: "queued", matchId: 101, requestedAt: NOW - 1000, source: "paid" }],
      now: NOW,
    });
    expect(result.eligible).toBe(true);
    expect(result.candidates.map(match => match.id)).toEqual([102]);
    expect(result.openRequest?.id).toBe(1);
    expect(result.blockers).toEqual([]);
  });

  it("reserves the same card during a live checkout but frees it after checkout expiry", () => {
    const input = {
      single: completeSingle(),
      memberMatches: [pendingMatch()],
      membership: activeMembership(),
      boostRequests: [{ id: 7, status: "awaiting_payment", matchId: 101, expiresAt: NOW + 1000, requestedAt: NOW, source: "paid" }],
    };
    const reserved = evaluateBoostEligibility({ ...input, now: NOW });
    expect(reserved.eligible).toBe(false);
    expect(reserved.candidateCount).toBe(0);
    const expired = evaluateBoostEligibility({ ...input, now: NOW + 1001 });
    expect(expired.eligible).toBe(true);
    expect(expired.candidateCount).toBe(1);
  });

  it("allows another paid Boost immediately after a completed request", () => {
    const result = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch()],
      membership: activeMembership(),
      boostRequests: [{ id: 1, status: "rejected", requestedAt: NOW - 1000, source: "paid" }],
      now: NOW,
    });
    expect(result.eligible).toBe(true);
    expect(result.openRequest).toBeNull();
  });

  it("lets a Plus member use the unused included Boost after a recent paid Boost", () => {
    const paidAt = NOW - 25 * 24 * 60 * 60 * 1000;
    const member = {
      status: "active",
      billingStatus: "active",
      billingCycleStartedAt: NOW - 7 * 24 * 60 * 60 * 1000,
    };
    const input = {
      single: completeSingle(),
      memberMatches: [pendingMatch()],
      plusMember: member,
      membership: activeMembership(),
      boostRequests: [{ id: 2, source: "paid", status: "rejected", requestedAt: paidAt }],
    };
    const result = evaluateBoostEligibility({ ...input, now: NOW });
    expect(result.plusBenefitAvailable).toBe(true);
    expect(result.candidateCount).toBe(1);
    expect(result.eligible).toBe(true);
    expect(result.blockers).toEqual([]);
  });

  it("includes one Plus boost per active billing cycle only", () => {
    const plusMember = {
      status: "active",
      billingStatus: "active",
      billingCycleStartedAt: NOW - 5 * 24 * 60 * 60 * 1000,
    };
    const available = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch()],
      plusMember,
      membership: activeMembership(),
      boostRequests: [],
      now: NOW,
    });
    expect(available.plusBenefitAvailable).toBe(true);

    const used = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch()],
      plusMember,
      membership: activeMembership(),
      boostRequests: [{
        id: 3,
        status: "approved",
        source: "plus_included",
        requestedAt: NOW - 4 * 24 * 60 * 60 * 1000,
        plusBillingCycleStartedAt: plusMember.billingCycleStartedAt,
        fulfilledAt: NOW - 4 * 24 * 60 * 60 * 1000,
      }],
      now: NOW,
    });
    expect(used.plusBenefitAvailable).toBe(false);
    expect(used.eligible).toBe(true); // Further Boosts use the paid checkout, not a second Plus benefit.

    const retryAfterDeliveryFailure = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch()],
      plusMember,
      membership: activeMembership(),
      boostRequests: [{
        id: 4,
        status: "cancelled",
        source: "plus_included",
        requestedAt: NOW - 1000,
        plusBillingCycleStartedAt: plusMember.billingCycleStartedAt,
        fulfilledAt: null,
      }],
      now: NOW,
    });
    expect(retryAfterDeliveryFailure.plusBenefitAvailable).toBe(true);
    expect(retryAfterDeliveryFailure.eligible).toBe(true);
  });

  it("does not restore an already-used Plus benefit after many additional paid Boosts", () => {
    const cycleStart = NOW - 20 * 24 * 60 * 60 * 1000;
    const paidBoosts = Array.from({ length: 12 }, (_, i) => ({
      id: 100 + i, status: "rejected", source: "paid", requestedAt: NOW - (i + 1) * 1000,
    }));
    const result = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch()],
      plusMember: { status: "active", billingStatus: "active", billingCycleStartedAt: cycleStart },
      membership: activeMembership(),
      boostRequests: [
        ...paidBoosts,
        { id: 1, status: "rejected", source: "plus_included", plusBillingCycleStartedAt: cycleStart, requestedAt: cycleStart, fulfilledAt: cycleStart + 1000 },
      ],
      now: NOW,
    });
    expect(result.eligible).toBe(true);
    expect(result.plusBenefitAvailable).toBe(false);
  });

  it("maps loaded context requests into eligibility checks", () => {
    const cycleStart = NOW - 5 * 24 * 60 * 60 * 1000;
    const result = evaluateLoadedBoostContext({
      single: completeSingle(),
      context: {
        memberMatches: [pendingMatch()],
        plusMember: { status: "active", billingStatus: "active", billingCycleStartedAt: cycleStart },
        membership: activeMembership(),
        requests: [{
          id: 3,
          status: "approved",
          source: "plus_included",
          requestedAt: NOW - 1000,
          plusBillingCycleStartedAt: cycleStart,
          fulfilledAt: NOW - 900,
        }],
      },
      now: NOW,
    });

    expect(result.plusBenefitAvailable).toBe(false);
    expect(result.plusBenefitUsed).toBe(true);
    expect(result.eligible).toBe(true);
  });

  it("blocks members without current explicit Boost consent", () => {
    const missing = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch()],
      boostRequests: [],
      now: NOW,
    });
    expect(missing.eligible).toBe(false);
    expect(missing.blockers).toContain("יש להצטרף למסלול Boost ולאשר את תנאי השירות");

    const outdated = evaluateBoostEligibility({
      single: completeSingle(),
      memberMatches: [pendingMatch()],
      membership: activeMembership({ consentVersion: "old-version" }),
      boostRequests: [],
      now: NOW,
    });
    expect(outdated.eligible).toBe(false);
  });
});

describe("match boost privacy and payment gate", () => {
  const source = fs.readFileSync(path.join(process.cwd(), "server/matchBoostRouter.ts"), "utf8");
  const uiSource = fs.readFileSync(path.join(process.cwd(), "client/src/pages/UserDashboard.tsx"), "utf8");
  const operationsSource = fs.readFileSync(path.join(process.cwd(), "client/src/components/OperationsSection.tsx"), "utf8");
  const emailSource = fs.readFileSync(path.join(process.cwd(), "server/emailTemplates.ts"), "utf8");
  const smsSource = fs.readFileSync(path.join(process.cwd(), "server/matchSms.ts"), "utf8");
  const paymentSource = fs.readFileSync(path.join(process.cwd(), "server/growPayment.ts"), "utf8");
  const paymentRouterSource = fs.readFileSync(path.join(process.cwd(), "server/routers.ts"), "utf8");
  const webhookSource = fs.readFileSync(path.join(process.cwd(), "server/growWebhook.ts"), "utf8");
  const walletSource = fs.readFileSync(path.join(process.cwd(), "client/src/components/GrowWallet.tsx"), "utf8");
  const termsSource = fs.readFileSync(path.join(process.cwd(), "client/src/pages/TermsMatchBoost.tsx"), "utf8");
  const demoSource = fs.readFileSync(path.join(process.cwd(), "client/src/pages/MatchBoostDemo.tsx"), "utf8");
  const landingSource = fs.readFileSync(path.join(process.cwd(), "client/src/pages/MatchBoostLanding.tsx"), "utf8");
  const responseSource = fs.readFileSync(path.join(process.cwd(), "client/src/pages/MatchRespond.tsx"), "utf8");
  const silhouetteSource = fs.readFileSync(path.join(process.cwd(), "client/src/components/AnonymousBoostSilhouette.tsx"), "utf8");
  const thankYouSource = fs.readFileSync(path.join(process.cwd(), "client/src/pages/ThankYouMatchBoost.tsx"), "utf8");
  const routersSource = fs.readFileSync(path.join(process.cwd(), "server/routers.ts"), "utf8");
  const crmSource = fs.readFileSync(path.join(process.cwd(), "client/src/pages/CRMMatchmaking.tsx"), "utf8");
  const automationSource = fs.readFileSync(path.join(process.cwd(), "server/automation.ts"), "utf8");
  const boostCardSource = uiSource.slice(uiSource.indexOf("function MatchBoostCard"), uiSource.indexOf("function DnaSection"));

  it("returns a sanitized anonymous card to the personal area, not candidate identity", () => {
    const publicReturn = source.slice(source.indexOf("return {\n        eligible:"), source.indexOf("redeemPlusBoost:"));
    expect(publicReturn).toContain("candidateCount");
    expect(publicReturn).toContain("topScore");
    expect(publicReturn).toContain("anonymousCard");
    expect(publicReturn).toContain("buildAnonymousBoostCard");
    expect(publicReturn).not.toContain("otherId");

    const card = buildAnonymousBoostCard({
      firstName: "נועה",
      lastName: "בדיקה",
      email: "private@example.com",
      phone: "0501234567",
      photoUrl: "/private-photo.jpg",
      city: "רעננה",
      age: 37,
      occupation: "מנהלת מוצר בהייטק",
      education: "master",
      height: 168,
      maritalStatus: "single",
      hasKids: false,
      smokingStatus: "no",
      religiosity: "traditional",
      wantsKids: "yes",
    }, { score: 86, scoreBreakdown: JSON.stringify({ questionnaire: 90, dna: 82, lifeStage: 88 }) });
    const serialized = JSON.stringify(card);
    expect(card.region).toBe("השרון");
    expect(card.occupation).toBe("טכנולוגיה והנדסה");
    expect(card.reasons.length).toBeGreaterThanOrEqual(3);
    expect(serialized).not.toContain("נועה");
    expect(serialized).not.toContain("בדיקה");
    expect(serialized).not.toContain("private@example.com");
    expect(serialized).not.toContain("0501234567");
    expect(serialized).not.toContain("private-photo.jpg");
    expect(serialized).not.toContain("רעננה");
  });

  it("allows every active database member to opt in with all three explicit consents and records opt-in and opt-out events", () => {
    expect(BOOST_CONSENT_VERSION).toBe("2026-08-29-v2");
    expect(source).toContain("membership.consentVersion === BOOST_CONSENT_VERSION");
    expect(source).toContain("inviteMember: teamProcedure");
    expect(source).toContain('status: "invited"');
    expect(operationsSource).toContain("פתיחת הזמנה אישית");
    expect(operationsSource).toContain("אינה מצרפת את האדם למסלול");
    expect(source).toContain("joinPool: publicProcedure");
    expect(source).toContain("algorithmicDisclosureAccepted: z.literal(true)");
    expect(source).toContain("anonymousProfileAccepted: z.literal(true)");
    expect(source).toContain("termsAccepted: z.literal(true)");
    expect(source).not.toContain("פיילוט Boost פתוח כרגע בהזמנה אישית בלבד");
    expect(source).toContain('"opted_in"');
    expect(source).toContain('"consent_updated"');
    expect(source).toContain("leavePool: publicProcedure");
    expect(source).toContain('eventType: "opted_out"');
    expect(uiSource).toContain("הצטרפות למסלול Boost");
    expect(uiSource).toContain("שירות נוסף לבחירתכם");
    expect(uiSource).toContain("ניהול או יציאה משירות Boost");
    expect(source).toContain("consentSavedBeforeProfileCompletion");
    expect(source).toContain("profileReadiness.ready ? now : null");
    expect(source).not.toContain("יש להשלים את הפרופיל, התמונה והשאלון המדעי לפני ההצטרפות ל־Boost");
    expect(uiSource).toContain("✓ אישור Boost נשמר בפרופיל");
    expect(uiSource).toContain("האישור וההצטרפות ל־Boost אינם כרוכים בתשלום");
    expect(uiSource).toContain("השם, התמונה ופרטי הפרופיל יישלחו לשני הצדדים במייל");
    expect(landingSource).toContain("פרטי הקשר נשלחים רק לאחר ששני הצדדים מאשרים");
    expect(uiSource).not.toContain("במערכת וב־CRM");
    expect(crmSource).toContain("✓ אישור Boost פעיל");
    expect(crmSource).toContain("הופעה בכרטיס אנונימי ושליחת הצעות מותנות בהשלמת הפרופיל ובזכאות תקינה");
  });

  it("opens a one-time 19.90 ILS Grow payment only from the selected personal Boost card with explicit terms", () => {
    expect(paymentSource).toContain('match_boost:  { description: "Boost - הצעת התאמה אלגוריתמית",');
    expect(paymentSource).toContain("sum: 19.90, paymentNum: 1");
    expect(paymentRouterSource).toContain('"match_boost"');
    expect(paymentRouterSource).toContain("boostTermsAccepted: z.literal(true).optional()");
    expect(paymentRouterSource).toContain("preparePaidBoostCheckout");
    expect(uiSource).not.toContain("const regularPaymentReady = false");
    expect(uiSource).toContain('product="match_boost"');
    expect(uiSource).toContain("שליחת Boost | 19.90 ₪");
    expect(uiSource).toContain('status.plusActive ? "שליחת Boost נוסף | 19.90 ₪"');
    expect(boostCardSource.match(/19\.90/g)).toHaveLength(2); // Regular and additional-Plus paid buttons.
    expect(uiSource).toContain("boostMatchId={option.matchId}");
    expect(source).toContain("eligibility.candidates.find((candidate: any) => candidate.id === input.matchId)");
    expect(boostCardSource).not.toContain("Plus חודשי");
    expect(boostCardSource).not.toContain("במערכת וב־CRM");
    expect(uiSource).toContain('termsPath="/terms/match-boost"');
    expect(walletSource).toContain('boostTermsAccepted: product === "match_boost" ? true : undefined');
    expect(walletSource).toContain("שליחת שם, תמונה ופרטי פרופיל לשני הצדדים בעת שליחת ההצעה");
    expect(termsSource).toContain("התשלום אינו מהווה אישור של ההתאמה מצד המשלם");
    expect(source).toContain("הצעת Boost אלגוריתמית, לא נבדקה ידנית על ידי הילית");
    expect(uiSource).toContain("card.disclosure");
  });

  it("revalidates the candidate at payment confirmation and creates a reusable credit if dispatch cannot complete", () => {
    expect(source).toContain("fulfillPaidBoostPayment");
    expect(source).toContain('status: "paid"');
    expect(source).toContain("dispatchAlgorithmicBoostProposal(db, request.id)");
    expect(source).toContain('eq(matches.status, "pending")');
    expect(source).toContain("boost_credit_available:");
    expect(source).toContain("redeemPaidCredit: publicProcedure");
    expect(uiSource).toContain("מימוש קרדיט ושליחת Boost");
    expect(webhookSource).toContain("const boostResult = await handleMatchBoost");
    expect(webhookSource).toContain("shouldApplyTemporalWebhookDedupe(product, Boolean(verifiedBoostReference))");
    expect(webhookSource).toContain("completedPaymentDedupeKey");
    expect(webhookSource).toContain('product !== "match_boost" && sum >= 19 && sum <= 21');
    expect(source).toContain("checkoutReference?: string");
    expect(source).toContain("parseBoostCheckoutReference(input.checkoutReference)");
    expect(source).toContain("if (!request && !input.checkoutReference)");
    expect(source).toContain('eq(matchBoostRequests.status, "awaiting_payment")');
    expect(source).toContain("if (affectedRows < 1)");
    expect(source).toContain("alreadyProcessed: true");
    expect(source).toContain("creditCount");
    expect(source).not.toContain("ignoreRequestCooldown");
    expect(uiSource).toContain("קרדיטי Boost שמורים עבורך");
    expect(uiSource).toContain("קרדיטים זמינים");
  });

  it("generates anonymous pending choices without sending messages or charging and hides them from Hilit's regular queue", () => {
    const generationSource = source.slice(source.indexOf("async function ensureBoostCandidatesForSingle"), source.indexOf("const EDUCATION_LABELS"));
    const routersSource = fs.readFileSync(path.join(process.cwd(), "server/routers.ts"), "utf8");
    expect(source).toContain("refreshOptions: publicProcedure");
    expect(source).toContain('from "../shared/boostScorePolicy"');
    expect(source).toContain("BOOST_CANDIDATE_NOTE_MARKER");
    expect(generationSource).toContain('status: "pending"');
    expect(generationSource).toContain("selectOnDemandRegularCandidates");
    expect(generationSource).toContain("regular_review_on_demand");
    expect(generationSource).not.toContain("OPEN_BOOST_STATUSES.includes(request.status)");
    expect(generationSource).not.toContain("30 * DAY_MS");
    expect(source).not.toContain("orderBy(desc(matchBoostRequests.requestedAt)).limit(10)");
    expect(source).not.toContain('inArray(matches.status, ["proposed", "matched"])');
    expect(source).toContain('ne(matches.matchDetailStatus, "ended")');
    expect(source).toContain("const [newActiveRelationship] = await db.select");
    expect(generationSource).not.toContain("sendEmail(");
    expect(generationSource).not.toContain("sendInitialMatchWhatsAppsOnce(");
    expect(generationSource).not.toContain("preparePaidBoostCheckout(");
    expect(routersSource).toContain("pendingOwnerReviewSql()");
    expect(boostCardSource).toContain("didRefreshOptionsRef");
    expect(boostCardSource).toContain("refreshOptions.mutate({ email, token })");
    expect(boostCardSource).toContain("אין כרגע אפשרויות Boost זמינות");
    expect(boostCardSource).not.toContain("ניתן להפעיל בוסט אחד בכל 30 יום");
    const termsSource = fs.readFileSync(path.join(process.cwd(), "client/src/pages/TermsMatchBoost.tsx"), "utf8");
    expect(termsSource).toContain("אין מכסה חודשית לשליחה או לקבלה של Boost לחברי המאגר");
    expect(termsSource).not.toContain("ללא בקשה פתוחה");
    expect(boostCardSource).toContain("Boost הכלול במחזור Plus הנוכחי כבר מומש");
    expect(boostCardSource).toContain("Boost אחד ללא עלות זמין במחזור Plus הנוכחי");
    expect(boostCardSource).toContain("כרגע יש לך התאמה פעילה");
    expect(boostCardSource).toContain("תשלום עבור כרטיס נוסף דורש אישור נפרד");
  });

  it("provides a clearly labelled non-customer demo of the paid Boost card without opening Grow", () => {
    expect(demoSource).toContain("המחשה בלבד: אין פרטי לקוח ולא מתבצע חיוב");
    expect(demoSource).toContain("שליחת Boost | 19.90 ₪");
    expect(demoSource).toContain('href="/terms/match-boost"');
    expect(demoSource).not.toContain('product="match_boost"');
    expect(demoSource).not.toContain("questionnaireToken");
    expect(demoSource).toContain("התשלום אינו אישור להתאמה");
    expect(demoSource).toContain("כפתורי אישור");
    expect(demoSource).not.toContain("השלמת התשלום מהווה אישור שלך");
  });

  it("keeps the 60 percent eligibility rule without highlighting it in the personal-area sales copy", () => {
    expect(MIN_BOOST_SCORE).toBe(60);
    expect(MAX_BOOST_SCORE).toBe(79);
    expect(source).toContain("isBoostCandidate(match)");
    expect(boostCardSource).not.toContain("60% ומעלה");
    expect(boostCardSource).toContain("השם והתמונה מוסתרים כדי לשמור על הפרטיות");
    expect(demoSource).not.toContain("60% ומעלה");
    expect(`${boostCardSource}\n${landingSource}\n${demoSource}`).not.toContain("לפי המחקרים");
  });

  it("never exposes candidate identity in the personal-area Boost card", () => {
    expect(source).toContain("listReviewQueue: teamProcedure");
    expect(uiSource).not.toContain("candidate.firstName");
    expect(uiSource).not.toContain("candidate.photoUrl");
  });

  it("dispatches an included Plus boost automatically without a Hilit approval task", () => {
    const plusFlow = source.slice(source.indexOf("redeemPlusBoost:"), source.indexOf("startPaidBoost:"));
    expect(source).toContain("dispatchAlgorithmicBoostProposal");
    expect(plusFlow).toContain("dispatchAlgorithmicBoostProposal");
    expect(plusFlow).toContain('source: "plus_included"');
    expect(plusFlow).toContain("amountAgorot: 0");
    expect(plusFlow).toContain('const idempotencyKey = `plus:${single.id}:${cycleStart}`');
    expect(uiSource).toContain("שליחת Boost ללא עלות · הטבת Plus");
    expect(plusFlow).not.toContain("tx.insert(crmTeamTasks)");
    expect(source).toContain('proposalSource: "boost"');
    expect(source).toContain('ownerApprovedAt: null');
    expect(source).toContain('decisionReason: "algorithmic_boost_auto_dispatch"');
  });

  it("labels Boost as algorithmic while sending name and photo to both sides for separate approval", () => {
    expect(emailSource).toContain('proposalSource?: "manual" | "boost"');
    expect(emailSource).toContain('boostRole?: "sender" | "recipient"');
    expect(emailSource).toContain("בקשת ה־Boost שלך נשלחה ומחכה לאישור שלך");
    expect(emailSource).toContain("נשלחה עבורך התאמת Boost שמחכה לאישור שלך");
    expect(emailSource).toContain("התשלום ושליחת ה־Boost אינם אישור להתאמה");
    expect(emailSource).toContain("לא נבחרה או נבדקה אישית על ידי הילית");
    expect(emailSource).toContain("const matchPhotoUrl = toEmailImageUrl(params.matchPhotoUrl)");
    expect(emailSource).toContain("${matchPhotoUrl ?");
    expect(source).toContain("...matchEmailProfile(partyB)");
    expect(source).toContain("...matchEmailProfile(partyA)");
    const profileSource = fs.readFileSync(new URL("./matchEmailProfile.ts", import.meta.url), "utf8");
    expect(profileSource).toContain("matchPhotoUrl: single.photoUrl ?? undefined");
    expect(smsSource).toContain('proposalSource === "boost"');
    expect(smsSource).toContain("בקשת ה־Boost שלך");
    expect(smsSource).toContain("נשלחה אליך התאמת Boost");
    expect(smsSource).toContain("לא נבחרה אישית על ידי הילית");
    expect(automationSource).toContain('proposalSource: isBoost ? "boost" : "manual"');
    expect(emailSource).toContain('proposalSource?: "regular" | "boost"');
    expect(emailSource).toContain("התאמת ה־Boost עדיין ממתינה לאישור שלך");
    expect(emailSource).not.toContain("לפני שבוע שלחתי לך הצעה: ${params.matchFirstName}");

    for (const recipientGender of ["female", "male"] as const) {
      const recipient = buildMatchProposalEmail({
        firstName: recipientGender === "female" ? "דנה" : "איתי",
        recipientGender,
        matchFirstName: "נועם",
        matchAge: 35,
        matchCity: "המרכז",
        compatibilityScore: 77,
        hilitsNote: "התאמה סינתטית בלבד",
        yesUrl: "https://example.com/yes",
        noUrl: "https://example.com/no",
        recipientEmail: `${recipientGender}@example.com`,
        singleId: recipientGender === "female" ? 1 : 2,
        proposalSource: "boost",
        boostRole: "recipient",
      });
      expect(recipient.htmlBody).toContain("נשלחה עבורך התאמת Boost שמחכה לאישור שלך");
      expect(recipient.textBody).toContain("נשלחה עבורך התאמה במסגרת מסלול Boost. ההתאמה ממתינה לאישור שלך בעמוד ההצעה");
      expect(recipient.htmlBody).not.toContain("נשלחה אליך התאמת Boost");
    }
  });

  it("requires separate approval from both Boost sides and shows the full profile without contact details", () => {
    expect(source).toContain("approvedByA: false");
    expect(source).toContain("approvedByB: false");
    expect(source).toContain("tokenAUsedAt: null");
    expect(source).toContain("tokenBUsedAt: null");
    expect(source).toContain("boostSenderSide: senderIsA ? \"A\" : \"B\"");
    expect(routersSource).toContain("buildAnonymousBoostCard(partner, match, me)");
    expect(routersSource).toContain("photoUrl: partner.photoUrl");
    expect(routersSource).toContain("isAnonymous: false");
    expect(responseSource).toContain("קיבלת התאמת Boost");
    expect(responseSource).toContain("התשלום ושליחת ה־Boost אינם אישור להתאמה");
    expect(routersSource).toContain('reason: "boost_participant_declined"');
    expect(source).toContain('["paid", "queued", "reviewing", "approved"] as const');
  });

  it("uses an anonymous silhouette instead of a question mark and confirms reveal only after mutual consent", () => {
    expect(silhouetteSource).toContain("צללית אנונימית");
    expect(silhouetteSource).toContain("התמונה תישלח לשני הצדדים במייל לאחר שליחת Boost");
    expect(boostCardSource).toContain("AnonymousBoostSilhouette");
    expect(boostCardSource).not.toContain('blur-[1px]\">?</div>');
    expect(boostCardSource).toContain("למה האלגוריתם מצא כאן פוטנציאל");
    expect(boostCardSource).toContain("group-open:rotate-180");
    expect(boostCardSource).toContain("פתחו לפרטים האנונימיים ולסיבות ההתאמה");
    expect(boostCardSource).not.toContain("מה כדאי לקחת בחשבון");
    expect(boostCardSource).toContain("card.participationReason");
    expect(uiSource).toContain("preferredPendingMatches.length > 0 ? preferredPendingMatches : allPendingMatches");
    expect(thankYouSource).toContain("שלחת Boost");
    expect(thankYouSource).toContain("התשלום אינו אישור להתאמה");
    expect(boostCardSource).toContain("טוענים את אפשרויות ה־Boost");
    expect(boostCardSource).toContain("לא הצלחנו לטעון את Boost כרגע");
  });

  it("shows a waiting note without hiding other available Boost cards", () => {
    expect(source).toContain('latestRequestMatch?.status === "proposed"');
    expect(source).toContain("!latestRequestMatch?.returnedToPoolAt");
    expect(source).toContain("!(Boolean(latestRequestMatch?.approvedByA) && Boolean(latestRequestMatch?.approvedByB))");
    expect(source).toContain("awaitingRecipientResponse");
    expect(boostCardSource).not.toContain("if (status.awaitingRecipientResponse) {");
    expect(boostCardSource).toContain("Boost אחר ששלחת עדיין ממתין לאישור שני הצדדים");
    expect(boostCardSource).toContain("זה לא מונע קבלת הצעות אחרות");
    expect(boostCardSource).not.toContain("status.candidateCount === 0 && !status.openRequest && status.awaitingRecipientResponse");
    expect(boostCardSource).not.toContain('status.latestRequest?.status === "approved"');
  });

  it("matches the refund terms to delivery, rejection and automatic credit behavior", () => {
    expect(termsSource).toContain("דחייה של הצד השני, אי־תגובה, פקיעת ההצעה");
    expect(termsSource).toContain("אינם מזכים בהחזר כספי");
    expect(termsSource).toContain("הכול בכפוף לזכויות שלא ניתן להתנות עליהן לפי דין");
    expect(termsSource).toContain("עומדות 48 שעות להגיב");
    expect(termsSource).toContain("נשמר אוטומטית קרדיט Boost");
    expect(termsSource).toContain("חיוב כפול");
    expect(source).toContain("bothSidesReceivedAtLeastOneChannel");
    expect(source).toContain("boost_recipient_delivery_failed");
    expect(source).toContain("boost_credit_available:");
    expect(source).toContain('status: "reviewing"');
    expect(source).toContain('status: "approved"');
  });
});

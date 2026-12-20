import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { clickMaps } from "../drizzle/clickMapSchema";
import { matchmakingAnswers, matches, matchDeliveryEvents, personalMatchmakingRecommendations as recommendations, singles, type PersonalMatchmakingRecommendation, type Single } from "../drizzle/schema";
import { clickMapDocumentSchema } from "../shared/clickMap";
import { clickRecommendationSendInputSchema, personalRecommendationInputSchema, personalRecommendationOwnerInputSchema, type ClickRecommendationSendInput, type PersonalRecommendationInput, type PersonalRecommendationView } from "../shared/personalMatchmakingRecommendations";
import type { MatchAnswer } from "../shared/matchmakingTypes";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import { getDb } from "./db";
import { computeFullScore, getStrictMatchEligibility, MATCH_THRESHOLD } from "./compatibility";
import { findBlockingMatchForSingle, matchAvailabilityColumns, possibleBlockingMatchSql } from "./matchAvailabilityQueries";
import { isBlockingMatch } from "../shared/matchAvailability";
import { decodeDiscoveryAnswers, decodeDiscoveryMap, DISCOVERY_LIMIT, discoveryThematicOverlap, discoveryViewId, eligibleDiscoveryProfile, explainDiscoveryPair, validDiscoverySingleId } from "./personalRecommendationDiscovery";
import { hasRegularMatchingAccess } from "./regularMatchingEligibility";
import type { ExternalProposalActor } from "./personalMatchmakingExternal";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Store = Pick<Db, "select" | "update" | "insert">;
const conflict = () => new TRPCError({ code: "CONFLICT", message: "ההמלצה או הפרופיל השתנו. יש לרענן ולבדוק שוב" });
function sanitized(error: unknown): never {
  if (error instanceof TRPCError && error.code !== "INTERNAL_SERVER_ERROR") throw error;
  if ((error as { code?: string; cause?: { code?: string } })?.code === "ER_DUP_ENTRY" || (error as { cause?: { code?: string } })?.cause?.code === "ER_DUP_ENTRY") throw conflict();
  throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "לא ניתן לטעון או לשמור כרגע את המלצות קליק אישי" });
}
function realIsraeli(profile: Single | undefined): profile is Single {
  return !!profile && !profile.isSeed && (profile.market === "il" || profile.market == null);
}
function requireOwner(profile: Single | undefined): asserts profile is Single {
  if (!realIsraeli(profile) || !profile.isPersonalMatchmaking) throw new TRPCError({ code: "NOT_FOUND", message: "פרופיל קליק אישי לא נמצא" });
}
function parseAnswers(value: unknown): MatchAnswer[] {
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (parsed == null) return [];
  if (!Array.isArray(parsed)) throw new Error("invalid_answers");
  return parsed as MatchAnswer[];
}
function decodedFields(row: PersonalMatchmakingRecommendation) {
  return personalRecommendationInputSchema.parse({ id: row.id, singleId: row.ownerSingleId, candidateSingleId: row.candidateSingleId,
    rank: row.rank, status: row.status, staffRationale: row.staffRationale, clickNarrative: row.clickNarrative, otherNarrative: row.otherNarrative,
    concerns: JSON.parse(row.concernsJson), sources: JSON.parse(row.sourcesJson), mapRevision: row.mapRevision });
}
async function currentMap(db: Store, singleId: number) {
  const [map] = await db.select({ revision: clickMaps.revision, draftJson: clickMaps.draftJson }).from(clickMaps).where(eq(clickMaps.singleId, singleId)).limit(1);
  return map;
}
function currentMapMatches(map: Awaited<ReturnType<typeof currentMap>>, revision: number) {
  return !!map && map.revision === revision && (clickMapDocumentSchema.parse(JSON.parse(map.draftJson)).phase ?? "after") === "after";
}
function profileReason(profile: Single | undefined) {
  if (!realIsraeli(profile)) return "הפרופיל אינו זמין במאגר הישראלי";
  if (!profile.photoUrl?.trim()) return "נדרשת תמונה לפני בדיקת ההצעה";
  if (!profile.questionnaireCompletedAt) return "נדרש שאלון מלא לפני שליחה";
  if (!hasRegularMatchingAccess(profile)) return "הפרופיל אינו פעיל או אינו זכאי לקבלת הצעה";
  return null;
}
async function pairState(db: Store, owner: Single, candidate: Single | undefined, answers: Map<number, MatchAnswer[]>, excludeMatchId?: number) {
  const strict = candidate && realIsraeli(candidate) ? getStrictMatchEligibility(owner as any, candidate as any, answers.get(owner.id) || [], answers.get(candidate.id) || []) : null;
  const score = candidate && strict?.pass ? computeFullScore(owner as any, candidate as any, answers.get(owner.id) || [], answers.get(candidate.id) || []).total : null;
  let reason = profileReason(owner) || profileReason(candidate) || (!strict?.pass ? strict?.reason || "הזוג אינו עומד במסננים ההדדיים" : null);
  if (!reason && candidate) {
    const [blockingOwner, blockingCandidate] = await Promise.all([
      findBlockingMatchForSingle(db, owner.id, Date.now(), excludeMatchId), findBlockingMatchForSingle(db, candidate.id, Date.now(), excludeMatchId),
    ]);
    if (blockingOwner || blockingCandidate) reason = "לאחד הצדדים קיימת הצעה או התאמה פעילה";
  }
  return { score, available: !reason, availabilityReason: reason };
}
async function answerMap(db: Store, ids: number[]) {
  const rows = await db.select({ singleId: matchmakingAnswers.singleId, answersJson: matchmakingAnswers.answersJson }).from(matchmakingAnswers).where(inArray(matchmakingAnswers.singleId, ids));
  const map = new Map<number, MatchAnswer[]>();
  for (const row of rows) if (!map.has(row.singleId)) map.set(row.singleId, parseAnswers(row.answersJson));
  return map;
}

/** SELECT only, including absent recommendations. No contact/token/source rows leave the service. */
export async function listPersonalRecommendations(raw: { singleId: number; discover?: boolean }): Promise<{ items: PersonalRecommendationView[] }> {
  const input = personalRecommendationOwnerInputSchema.parse(raw);
  try {
    const db = await getDb(); if (!db) throw new Error("database_unavailable");
    const [owner] = await db.select().from(singles).where(eq(singles.id, input.singleId)).limit(1);
    requireOwner(owner);
    if (input.discover === true) return await discoverPersonalRecommendations(db, owner);
    const rows = await db.select().from(recommendations).where(eq(recommendations.ownerSingleId, input.singleId)).orderBy(asc(recommendations.rank), asc(recommendations.id)).limit(100);
    if (!rows.length) return { items: [] as PersonalRecommendationView[] };
    const ids = rows.map(row => row.candidateSingleId);
    const [profiles, answers, map] = await Promise.all([
      db.select().from(singles).where(inArray(singles.id, ids)), answerMap(db, [owner.id, ...ids]), currentMap(db, owner.id),
    ]);
    const byId = new Map(profiles.map(profile => [profile.id, profile]));
    const items = await Promise.all(rows.map(async row => {
      const fields = decodedFields(row);
      const candidate = byId.get(row.candidateSingleId);
      const publicCandidate = realIsraeli(candidate) ? candidate : undefined;
      const state = await pairState(db, owner, publicCandidate, answers);
      const reason = row.status === "archived" ? "ההמלצה בארכיון" : row.sentMatchId != null ? "ההמלצה משויכת להתאמה. המשך הטיפול מתוך ההתאמה" : !currentMapMatches(map, row.mapRevision) ? "מפת הקליק השתנתה. יש לעדכן את ההמלצה" : state.availabilityReason;
      return { id: row.id, singleId: owner.id, candidateSingleId: row.candidateSingleId,
        candidateName: publicCandidate ? [publicCandidate.firstName, publicCandidate.lastName].filter(Boolean).join(" ") : "פרופיל לא זמין",
        age: publicCandidate?.age ?? 0, city: publicCandidate?.city ?? "", photoUrl: publicCandidate?.photoUrl ?? null,
        rank: row.rank, revision: row.revision, status: row.status, staffRationale: fields.staffRationale,
        clickNarrative: fields.clickNarrative, otherNarrative: fields.otherNarrative, concerns: fields.concerns, sources: fields.sources,
        mapRevision: row.mapRevision, score: state.score, available: !reason, availabilityReason: reason,
        createdAt: row.createdAt, updatedAt: row.updatedAt } satisfies PersonalRecommendationView;
    }));
    return { items };
  } catch (error) { sanitized(error); }
}

/** Opt-in SELECT-only view. Read the corpus once; never persist generated identities or narratives. */
async function discoverPersonalRecommendations(db: Store, owner: Single) {
  // All saved rows are needed for durable archived/sent suppression, not just the first five.
  const rows = await db.select().from(recommendations).where(eq(recommendations.ownerSingleId, owner.id)).orderBy(asc(recommendations.rank), asc(recommendations.id));
  const savedIds = rows.map(row => row.candidateSingleId).filter(validDiscoverySingleId);
  const effectiveSeeking = !owner.seekingGender || owner.seekingGender === "any" ? owner.gender === "female" ? "male" : "female" : owner.seekingGender;
  const [profiles, rawMap, history] = await Promise.all([
    db.select().from(singles).where(or(
      and(eq(singles.isSeed, false), or(eq(singles.market, "il"), isNull(singles.market)), eq(singles.gender, effectiveSeeking)),
      savedIds.length ? inArray(singles.id, savedIds) : undefined,
    )),
    currentMap(db, owner.id),
    db.select(matchAvailabilityColumns).from(matches).where(or(eq(matches.singleAId, owner.id), eq(matches.singleBId, owner.id))),
  ]);
  const map = decodeDiscoveryMap(rawMap);
  const byId = new Map(profiles.map(profile => [profile.id, profile]));
  const corpus = profiles.filter(profile => profile.id !== owner.id && eligibleDiscoveryProfile(profile));
  const ids = Array.from(new Set([owner.id, ...savedIds, ...corpus.map(profile => profile.id)]));
  const [answerRows, deliveryRows] = await Promise.all([
    db.select({ singleId: matchmakingAnswers.singleId, answersJson: matchmakingAnswers.answersJson }).from(matchmakingAnswers)
      .where(inArray(matchmakingAnswers.singleId, ids)).orderBy(desc(matchmakingAnswers.updatedAt), desc(matchmakingAnswers.completedAt), desc(matchmakingAnswers.id)),
    history.length ? db.select({ matchId: matchDeliveryEvents.matchId }).from(matchDeliveryEvents)
      .where(and(inArray(matchDeliveryEvents.matchId, history.map(match => match.id)), eq(matchDeliveryEvents.status, "accepted"))) : Promise.resolve([]),
  ]);
  const answers = new Map<number, MatchAnswer[]>();
  for (const row of answerRows) if (!answers.has(row.singleId)) answers.set(row.singleId, decodeDiscoveryAnswers(row.answersJson));
  const ownerAnswers = answers.get(owner.id) ?? [];
  const acceptedMatchIds = new Set(deliveryRows.map(row => row.matchId));
  const sentCandidates = new Set(history.filter(match => wasMatchProposalSent(match) || acceptedMatchIds.has(match.id))
    .map(match => match.singleAId === owner.id ? match.singleBId : match.singleAId));
  // A saved row owns this pair forever, even if archived, stale, busy or already associated.
  const suppressed = new Set(rows.map(row => row.candidateSingleId));
  const scored = corpus.filter(candidate => !suppressed.has(candidate.id) && !sentCandidates.has(candidate.id))
    .flatMap(candidate => {
      const candidateAnswers = answers.get(candidate.id) ?? [];
      if (!getStrictMatchEligibility(owner, candidate, ownerAnswers, candidateAnswers).pass) return [];
      const score = computeFullScore(owner, candidate, ownerAnswers, candidateAnswers).total;
      return Number.isFinite(score) && score >= MATCH_THRESHOLD ? [{ candidate, score, thematicEvidence: discoveryThematicOverlap(map, candidate).length }] : [];
    }).sort((a, b) => b.score - a.score || b.thematicEvidence - a.thematicEvidence || a.candidate.id - b.candidate.id);
  const remaining = Math.max(0, DISCOVERY_LIMIT - rows.filter(row => row.status === "recommended").length);
  const selected = scored.slice(0, remaining);
  const selectedIds = Array.from(new Set([...savedIds, ...selected.map(item => item.candidate.id)]));
  // Availability is distinct from relevance. A blocked owner/candidate remains a future option.
  // Recheck only the bounded top subset (plus saved rows), never one query for each corpus member.
  const blockers = await db.select(matchAvailabilityColumns).from(matches).where(and(
    or(inArray(matches.singleAId, [owner.id, ...selectedIds]), inArray(matches.singleBId, [owner.id, ...selectedIds])), possibleBlockingMatchSql(),
  ));
  const blockedIds = new Set<number>();
  const now = Date.now();
  for (const match of blockers) if (isBlockingMatch(match, now)) { blockedIds.add(match.singleAId); blockedIds.add(match.singleBId); }
  const state = (candidate: Single | undefined, score: number | null) => {
    const reason = profileReason(owner) || profileReason(candidate)
      || (candidate && !getStrictMatchEligibility(owner, candidate, ownerAnswers, answers.get(candidate.id) ?? []).pass ? "הזוג אינו עומד במסננים ההדדיים" : null)
      || (candidate && (blockedIds.has(owner.id) || blockedIds.has(candidate.id)) ? "לאחד הצדדים קיימת הצעה או התאמה פעילה" : null);
    return { score, available: !reason, availabilityReason: reason };
  };
  const savedItems: PersonalRecommendationView[] = rows.map(row => {
    const fields = decodedFields(row);
    const candidate = byId.get(row.candidateSingleId);
    const publicCandidate = realIsraeli(candidate) ? candidate : undefined;
    const strict = publicCandidate && getStrictMatchEligibility(owner, publicCandidate, ownerAnswers, answers.get(row.candidateSingleId) ?? []);
    const score = publicCandidate && strict?.pass ? computeFullScore(owner, publicCandidate, ownerAnswers, answers.get(row.candidateSingleId) ?? []).total : null;
    const pair = state(publicCandidate, score);
    const reason = row.status === "archived" ? "ההמלצה בארכיון" : row.sentMatchId != null ? "ההמלצה משויכת להתאמה. המשך הטיפול מתוך ההתאמה"
      : sentCandidates.has(row.candidateSingleId) ? "הזוג כבר הוצע בעבר. המשך הטיפול מתוך ההתאמה"
      : !map.document || map.phase !== "after" || map.revision !== row.mapRevision ? "מפת הקליק השתנתה. יש לעדכן את ההמלצה" : pair.availabilityReason;
    return { id: row.id, singleId: owner.id, candidateSingleId: row.candidateSingleId,
      candidateName: publicCandidate ? [publicCandidate.firstName, publicCandidate.lastName].filter(Boolean).join(" ") : "פרופיל לא זמין",
      age: publicCandidate?.age ?? 0, city: publicCandidate?.city ?? "", photoUrl: publicCandidate?.photoUrl ?? null,
      rank: row.rank, revision: row.revision, status: row.status, staffRationale: fields.staffRationale,
      clickNarrative: fields.clickNarrative, otherNarrative: fields.otherNarrative, concerns: fields.concerns, sources: fields.sources,
      mapRevision: row.mapRevision, score, available: !reason, availabilityReason: reason, createdAt: row.createdAt, updatedAt: row.updatedAt };
  });
  const rankStart = Math.max(0, ...rows.filter(row => row.status === "recommended").map(row => row.rank));
  const generated: PersonalRecommendationView[] = selected.map(({ candidate, score }, index) => ({
    generated: true, id: discoveryViewId(owner.id, candidate.id), singleId: owner.id, candidateSingleId: candidate.id,
    candidateName: [candidate.firstName, candidate.lastName].filter(Boolean).join(" "), age: candidate.age, city: candidate.city, photoUrl: candidate.photoUrl,
    rank: rankStart + index + 1, revision: 0, status: "recommended", mapRevision: map.document ? map.revision : 0,
    ...explainDiscoveryPair(owner, candidate, ownerAnswers, answers.get(candidate.id) ?? [], map, score),
    ...state(candidate, score), createdAt: 0, updatedAt: 0,
  }));
  return { items: [...savedItems, ...generated] };
}

/** Explicit staff draft save. Busy profiles can remain recommended; no delivery/count mutations. */
export async function savePersonalRecommendation(raw: PersonalRecommendationInput, actor: ExternalProposalActor | null) {
  const parsed = personalRecommendationInputSchema.safeParse(raw);
  if (!parsed.success) throw new TRPCError({ code: "BAD_REQUEST", message: parsed.error.issues[0]?.message || "פרטי ההמלצה אינם תקינים" });
  const input = parsed.data;
  try {
    const db = await getDb(); if (!db) throw new Error("database_unavailable");
    return await db.transaction(async tx => {
      const [owner] = await tx.select().from(singles).where(eq(singles.id, input.singleId)).limit(1).for("update");
      requireOwner(owner);
      const [prior] = await tx.select().from(recommendations).where(eq(recommendations.id, input.id)).limit(1).for("update");
      if (prior && (prior.ownerSingleId !== input.singleId || prior.candidateSingleId !== input.candidateSingleId)) throw conflict();
      if (prior ? input.expectedRevision !== prior.revision : input.expectedRevision !== undefined) throw conflict();
      const payload = { rank: input.rank, status: input.status, staffRationale: input.staffRationale, clickNarrative: input.clickNarrative,
        otherNarrative: input.otherNarrative, concernsJson: JSON.stringify(input.concerns), sourcesJson: JSON.stringify(input.sources), mapRevision: input.mapRevision };
      if (prior?.sentMatchId != null && Object.entries(payload).some(([key, value]) => key !== "status" && prior[key as keyof typeof prior] !== value)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "נוסח המשויך להתאמה נשלחת נשמר ללא שינוי" });
      if (input.status === "recommended" && prior?.sentMatchId == null) {
        const [candidate] = await tx.select().from(singles).where(eq(singles.id, input.candidateSingleId)).limit(1);
        if (!realIsraeli(candidate) || !candidate.photoUrl?.trim()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "נדרש מועמד אמיתי עם תמונה במאגר הישראלי" });
        const [map] = await tx.select({ revision: clickMaps.revision, draftJson: clickMaps.draftJson }).from(clickMaps).where(eq(clickMaps.singleId, owner.id)).limit(1).for("update");
        if (!currentMapMatches(map, input.mapRevision)) throw conflict();
        const answers = await answerMap(tx, [owner.id, candidate.id]);
        const eligibility = getStrictMatchEligibility(owner as any, candidate as any, answers.get(owner.id) || [], answers.get(candidate.id) || []);
        if (!eligibility.pass) throw new TRPCError({ code: "PRECONDITION_FAILED", message: eligibility.reason || "הזוג אינו עומד במסננים ההדדיים" });
      } else if (!prior) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "ניתן להעביר לארכיון רק המלצה קיימת" });
      }
      if (input.status === "recommended") {
        const active = await tx.select({ id: recommendations.id, rank: recommendations.rank }).from(recommendations).where(and(eq(recommendations.ownerSingleId, owner.id), eq(recommendations.status, "recommended"))).limit(6);
        const other = active.filter(row => row.id !== input.id);
        if (other.length >= 5 || other.some(row => row.rank === input.rank)) throw new TRPCError({ code: "CONFLICT", message: "ניתן לשמור עד חמש המלצות, בדירוג ייחודי" });
      }
      const [duplicate] = await tx.select({ id: recommendations.id }).from(recommendations).where(and(eq(recommendations.ownerSingleId, owner.id), eq(recommendations.candidateSingleId, input.candidateSingleId))).limit(1);
      if (duplicate && duplicate.id !== input.id) throw conflict();
      if (prior && Object.entries(payload).every(([key, value]) => prior[key as keyof typeof prior] === value)) return { saved: true as const, id: input.id, revision: prior.revision };
      const revision = prior ? prior.revision + 1 : 1;
      if (revision > 2147483646) throw conflict();
      const now = Date.now();
      const values = { ...payload, revision, updatedAt: now, updatedByActorType: actor?.type ?? null, updatedByActorId: actor?.id ?? null };
      if (prior) {
        const result = await tx.update(recommendations).set(values).where(and(eq(recommendations.id, input.id), eq(recommendations.ownerSingleId, owner.id), eq(recommendations.candidateSingleId, input.candidateSingleId), eq(recommendations.revision, input.expectedRevision!)));
        if (result[0].affectedRows !== 1) throw conflict();
      } else {
        await tx.insert(recommendations).values({ id: input.id, ownerSingleId: owner.id, candidateSingleId: input.candidateSingleId,
          ...values, createdAt: now, createdByActorType: actor?.type ?? null, createdByActorId: actor?.id ?? null });
      }
      return { saved: true as const, id: input.id, revision };
    });
  } catch (error) { sanitized(error); }
}

/** Authoritative optional send context; validates before the caller writes or contacts a provider. */
export async function requireClickRecommendationForSend(db: Store, raw: ClickRecommendationSendInput, idA: number, idB: number) {
  const input = clickRecommendationSendInputSchema.parse(raw);
  try {
    // A generated identity is only a checked-pair view, even if a staff draft reused its ID.
    if (input.id === discoveryViewId(idA, idB) || input.id === discoveryViewId(idB, idA)) throw conflict();
    const [row] = await db.select().from(recommendations).where(eq(recommendations.id, input.id)).limit(1);
    if (!row || row.status !== "recommended" || row.revision !== input.expectedRevision || row.sentMatchId != null ||
      !(row.ownerSingleId === idA && row.candidateSingleId === idB || row.ownerSingleId === idB && row.candidateSingleId === idA)) throw conflict();
    decodedFields(row);
    const people = await db.select().from(singles).where(inArray(singles.id, [idA, idB]));
    const owner = people.find(person => person.id === row.ownerSingleId);
    requireOwner(owner);
    const candidate = people.find(person => person.id === row.candidateSingleId);
    const map = await currentMap(db, owner.id);
    if (!currentMapMatches(map, row.mapRevision)) throw conflict();
    const state = await pairState(db, owner, candidate, await answerMap(db, [idA, idB]));
    if (!state.available) throw new TRPCError({ code: "PRECONDITION_FAILED", message: state.availabilityReason! });
    const existing = await db.select().from(matches).where(or(and(eq(matches.singleAId, idA), eq(matches.singleBId, idB)), and(eq(matches.singleAId, idB), eq(matches.singleBId, idA))));
    if (existing.some(match => wasMatchProposalSent(match) || match.status !== "pending")) throw conflict();
    return row;
  } catch (error) { sanitized(error); }
}

/** Conditional association freezes recipient narratives before send. It is not proof of delivery. */
export async function bindClickRecommendationToMatch(db: Store, row: PersonalMatchmakingRecommendation, matchId: number) {
  const result = await db.update(recommendations).set({ sentMatchId: matchId }).where(and(eq(recommendations.id, row.id), eq(recommendations.ownerSingleId, row.ownerSingleId), eq(recommendations.candidateSingleId, row.candidateSingleId), eq(recommendations.revision, row.revision), eq(recommendations.status, "recommended"), isNull(recommendations.sentMatchId)));
  if (result[0].affectedRows !== 1) throw conflict();
}

/** One recommendation/pair preparation claim. No tokens, notifications or delivery/count events. */
export async function prepareClickRecommendationMatch(db: Db, input: ClickRecommendationSendInput, idA: number, idB: number) {
  try {
    return await db.transaction(async tx => {
      // Shared order also serializes reciprocal recommendation sends.
      await tx.select({ id: singles.id }).from(singles).where(inArray(singles.id, [idA, idB])).orderBy(asc(singles.id)).for("update");
      const [locked] = await tx.select().from(recommendations).where(eq(recommendations.id, input.id)).limit(1).for("update");
      if (!locked) throw conflict();
      await tx.select({ revision: clickMaps.revision }).from(clickMaps).where(eq(clickMaps.singleId, locked.ownerSingleId)).limit(1).for("update");
      const row = await requireClickRecommendationForSend(tx, input, idA, idB);
      const pair = await tx.select().from(matches).where(or(and(eq(matches.singleAId, idA), eq(matches.singleBId, idB)), and(eq(matches.singleAId, idB), eq(matches.singleBId, idA)))).limit(2).for("update");
      if (pair.length > 1 || pair.some(match => wasMatchProposalSent(match) || match.status !== "pending")) throw conflict();
      const people = await tx.select().from(singles).where(inArray(singles.id, [idA, idB]));
      const a = people.find(person => person.id === idA)!;
      const b = people.find(person => person.id === idB)!;
      const answers = await answerMap(tx, [idA, idB]);
      const breakdown = computeFullScore(a as any, b as any, answers.get(idA) || [], answers.get(idB) || []);
      const now = Date.now();
      let matchId = pair[0]?.id;
      if (pair[0]) {
        await tx.update(matches).set({ score: breakdown.total, scoreBreakdown: JSON.stringify(breakdown), updatedAt: now }).where(and(eq(matches.id, matchId), eq(matches.status, "pending")));
      } else {
        const [inserted] = await tx.insert(matches).values({ singleId: idA, matchedSingleId: idB, singleAId: idA, singleBId: idB,
          score: breakdown.total, scoreBreakdown: JSON.stringify(breakdown), status: "pending", updatedAt: now }).$returningId();
        matchId = inserted.id;
      }
      await bindClickRecommendationToMatch(tx, row, matchId);
      return { matchId, recommendation: row };
    });
  } catch (error) { sanitized(error); }
}

export function clickRecommendationNarrativeForRecipient(row: Pick<PersonalMatchmakingRecommendation, "ownerSingleId" | "candidateSingleId" | "clickNarrative" | "otherNarrative">, recipientSingleId: number) {
  if (recipientSingleId === row.ownerSingleId) return row.clickNarrative;
  if (recipientSingleId === row.candidateSingleId) return row.otherNarrative;
  throw new TRPCError({ code: "FORBIDDEN", message: "הנמען אינו משתתף בהמלצה" });
}

/** Only an already-bound match can retrieve one recipient's frozen narrative. */
export async function getClickRecommendationRecipientNarrative(db: Store, match: { id: number; singleAId: number; singleBId: number }, recipientSingleId: number): Promise<string | null> {
  try {
    const [row] = await db.select().from(recommendations).where(eq(recommendations.sentMatchId, match.id)).limit(1);
    if (!row) return null;
    if (!(row.ownerSingleId === match.singleAId && row.candidateSingleId === match.singleBId || row.ownerSingleId === match.singleBId && row.candidateSingleId === match.singleAId)) throw conflict();
    decodedFields(row);
    return clickRecommendationNarrativeForRecipient(row, recipientSingleId);
  } catch (error) { sanitized(error); }
}

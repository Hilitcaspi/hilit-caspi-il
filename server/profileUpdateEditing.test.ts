import { describe, expect, it, vi } from "vitest";
import { singles } from "../drizzle/schema";
import { createProfileUpdateDraft, profileUpdateApprovalData, profileUpdateChangesSchema,
  profileUpdateFieldErrors, profileUpdateInputSchema, validateProfileUpdateDraft } from "../shared/profileUpdateInput";
import { reviewProfileUpdateRequest, submitProfileUpdateRequest } from "./profileUpdateService";
import { profileUpdateTestDb } from "./profileUpdateTestFixture";

const token = "a".repeat(64);
const existing = () => ({ id: 55, singleId: 7, changesJson: JSON.stringify({ occupation: "טיוטה קיימת", height: 172 }),
  pendingPhotoUrl: "https://example.test/pending.jpg", status: "pending", createdAt: 100, adminNote: null, reviewedAt: null });

describe("actual shared profile update schema", () => {
  it("supports all five existing religiosities including datlash", () => {
    for (const religiosity of ["secular", "traditional", "religious", "orthodox", "datlash"]) expect(profileUpdateChangesSchema.parse({ religiosity })).toEqual({ religiosity });
  });
  it.each(["", " ", "\t\n", undefined])("omits optional blank numbers (%j), never 0/NaN", height => {
    expect(profileUpdateChangesSchema.parse({ height }).height).toBeUndefined();
  });
  it.each([NaN, Infinity, -Infinity, "abc", "NaN", "1e2", "0xA", "170.5", 170.5, 0, 99, 251])("rejects malformed/out-of-range height (%j)", height => {
    const result = profileUpdateChangesSchema.safeParse({ height });
    expect(result.success).toBe(false);
    if (!result.success) expect(profileUpdateFieldErrors(result.error).height).toMatch(/[א-ת]/);
  });
  it("validates integer numeric limits and inclusive supported ranges", () => {
    expect(profileUpdateChangesSchema.parse({ height: "170", minAgePreference: 18, maxAgePreference: 120,
      minHeightPreference: 140, maxHeightPreference: 220, numberOfChildren: "0" }).numberOfChildren).toBe(0);
  });
  it.each([
    [{ minAgePreference: 45, maxAgePreference: 35 }, "maxAgePreference"],
    [{ minHeightPreference: 180, maxHeightPreference: 160 }, "maxHeightPreference"],
  ])("gives field-specific Hebrew inverted-range errors (%j)", (changes, field) => {
    const result = profileUpdateChangesSchema.safeParse(changes); expect(result.success).toBe(false);
    if (!result.success) expect(profileUpdateFieldErrors(result.error)[field as string]).toMatch(/[א-ת]/);
  });
  it.each([
    { stepParentOpenness: "legacy" }, { relationshipPace: "unknown" }, { locationFlexibility: "nearby" },
    { partnerReligiosity: "traditional,unknown" }, { occupation: "א".repeat(151) }, { city: "ב".repeat(101) },
    { petType: "ג".repeat(101) }, { aboutMe: "ד".repeat(2001) },
  ])("rejects invalid enum/text values (%j)", changes => expect(profileUpdateChangesSchema.safeParse(changes).success).toBe(false));
  it("protects noneditable profile fields, rather than stripping them into an apparent success", () => {
    for (const field of ["isPaid", "isActive", "consentDataSharing", "questionnaireCompletedAt", "dnaScores"])
      expect(profileUpdateChangesSchema.safeParse({ [field]: true }).success).toBe(false);
  });
  it("hydrates pending fields over actual profile aliases and preserves false, zero, and missing numbers", () => {
    const draft = createProfileUpdateDraft({ about: "current", wantsKids: "yes", hasKids: true, numKids: 0,
      acceptsPets: false, locationPreference: "close", religiosityPreference: "datlash,secular" }, {
      changesJson: JSON.stringify({ aboutMe: "pending", hasChildren: false, numberOfChildren: 0, acceptsPets: false }),
    });
    expect(draft).toMatchObject({ aboutMe: "pending", wantsChildren: "yes", hasChildren: false, numberOfChildren: "0",
      acceptsPets: "false", locationFlexibility: "close", partnerReligiosity: "datlash,secular", height: "" });
    expect(validateProfileUpdateDraft(draft).success).toBe(true);
  });
  it.each(["{bad", "null", "[]", "42"])("does not crash on malformed older pending storage (%s)", changesJson => {
    expect(createProfileUpdateDraft({ occupation: "current" }, { changesJson }).occupation).toBe("current");
  });
  it("maps every alias to a real Drizzle column and preserves false/zero, never paid/consent/quiz", () => {
    const mapped = profileUpdateApprovalData({ aboutMe: "  טקסט  ", wantsChildren: "no", hasChildren: false,
      numberOfChildren: 0, hasPets: false, acceptsPets: false, locationFlexibility: "anywhere", partnerReligiosity: " datlash, secular,datlash " }, "https://example.test/new.jpg");
    expect(mapped).toMatchObject({ about: "טקסט", wantsKids: "no", hasKids: false, numKids: 0, acceptsPets: false,
      hasPets: false, petType: null, locationPreference: "anywhere", religiosityPreference: "datlash,secular", photoUrl: "https://example.test/new.jpg" });
    for (const field of Object.keys(mapped)) expect(singles).toHaveProperty(field);
    expect(mapped).not.toHaveProperty("locationFlexibility"); expect(mapped).not.toHaveProperty("partnerReligiosity");
  });
  it("accepts pending version metadata and rejects missing owner token", () => {
    expect(profileUpdateInputSchema.parse({ token, changes: { city: "חיפה" }, expectedPending: { id: 55, createdAt: 100 } }).expectedPending?.id).toBe(55);
    expect(profileUpdateInputSchema.safeParse({ token: " ", changes: {} }).success).toBe(false);
  });
});

describe("pending request persistence and approval, real helper with isolated storage", () => {
  it("creates one pending request and returns verified proof without changing the profile", async () => {
    const h = profileUpdateTestDb(); const before = h.profile();
    const result = await submitProfileUpdateRequest(h.db, token, { religiosity: "datlash", height: 170 });
    expect(result).toMatchObject({ success: true, requestId: 56 });
    expect(h.requests()).toHaveLength(1); expect(h.requests()[0].status).toBe("pending"); expect(h.profile()).toEqual(before);
    expect(h.effects).toContain("lock:singles:update"); expect(h.effects.at(-1)).toBe("commit");
  });
  it("updates pending row in place, retaining older changes/photo and approved/rejected history", async () => {
    const old = { ...existing(), id: 54, status: "approved" }; const h = profileUpdateTestDb([old, existing()]);
    await submitProfileUpdateRequest(h.db, token, { city: "חיפה" }, { id: 55, createdAt: 100 });
    expect(h.requests()).toHaveLength(2); expect(h.requests()[0]).toEqual(old);
    expect(h.requests()[1].id).toBe(55); expect(h.requests()[1].pendingPhotoUrl).toBe(existing().pendingPhotoUrl);
    expect(JSON.parse(h.requests()[1].changesJson)).toMatchObject({ occupation: "טיוטה קיימת", height: 172, city: "חיפה" });
    expect(h.effects).not.toContain("insert");
  });
  it.each(["request-update", "read", "silent-update"])("rolls back failed replacement and never loses the older pending request (%s)", async failure => {
    const h = profileUpdateTestDb([existing()]); h.fail(failure);
    await expect(submitProfileUpdateRequest(h.db, token, { city: "חיפה" }, { id: 55, createdAt: 100 })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(h.requests()).toEqual([existing()]); expect(h.effects).toContain("rollback");
  });
  it.each(["insert", "silent-insert"])("does not claim success when insertion isn't persisted (%s)", async failure => {
    const h = profileUpdateTestDb(); h.fail(failure);
    await expect(submitProfileUpdateRequest(h.db, token, { height: 170 })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(h.requests()).toEqual([]);
  });
  it("serializes two initial submissions and rejects the stale second draft without duplicates", async () => {
    const h = profileUpdateTestDb();
    const result = await Promise.allSettled([submitProfileUpdateRequest(h.db, token, { height: 170 }), submitProfileUpdateRequest(h.db, token, { city: "חיפה" })]);
    expect(result.map(item => item.status)).toEqual(["fulfilled", "rejected"]);
    expect(h.requests()).toHaveLength(1); expect(JSON.parse(h.requests()[0].changesJson)).toEqual({ height: 170 });
  });
  it("rejects stale pending versions and unexpected new pending rows instead of overwriting", async () => {
    const h = profileUpdateTestDb([existing()]);
    for (const version of [undefined, null, { id: 55, createdAt: 99 }, { id: 54, createdAt: 100 }])
      await expect(submitProfileUpdateRequest(h.db, token, { height: 180 }, version)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.requests()).toEqual([existing()]);
  });
  it("preserves duplicate/malformed old requests for review", async () => {
    for (const rows of [[existing(), { ...existing(), id: 56 }], [{ ...existing(), changesJson: "{bad" }]]) {
      const h = profileUpdateTestDb(rows);
      await expect(submitProfileUpdateRequest(h.db, token, { city: "חיפה" })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(h.requests()).toEqual(rows);
    }
  });
  it("rejects invalid/empty submissions and missing ownership before writing", async () => {
    const h = profileUpdateTestDb();
    await expect(submitProfileUpdateRequest(h.db, "unknown", { height: 170 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(submitProfileUpdateRequest(h.db, token, {})).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(submitProfileUpdateRequest(h.db, token, { height: NaN })).rejects.toThrow();
    expect(h.requests()).toEqual([]);
  });
  it("applies real-column mapping only on approval, atomically records status, keeps protected fields", async () => {
    const h = profileUpdateTestDb([{ ...existing(), changesJson: JSON.stringify({ religiosity: "datlash", aboutMe: "new",
      locationFlexibility: "anywhere", partnerReligiosity: "datlash", acceptsPets: false }) }]);
    const before = h.profile(); await reviewProfileUpdateRequest(h.db, { requestId: 55, action: "approve" });
    expect(h.profile()).toMatchObject({ ...before, about: "new", religiosity: "datlash", locationPreference: "anywhere", religiosityPreference: "datlash", acceptsPets: false });
    expect(h.requests()[0].status).toBe("approved");
    expect(h.profile()).not.toHaveProperty("locationFlexibility");
  });
  it("rejection never changes singles", async () => {
    const h = profileUpdateTestDb([existing()]); const before = h.profile();
    await reviewProfileUpdateRequest(h.db, { requestId: 55, action: "reject", adminNote: "בדיקה" });
    expect(h.profile()).toEqual(before); expect(h.requests()[0]).toMatchObject({ status: "rejected", adminNote: "בדיקה" });
  });
  it("rolls back the approved profile when status persistence fails", async () => {
    const h = profileUpdateTestDb([existing()]); const before = h.profile(); h.fail("request-update");
    await expect(reviewProfileUpdateRequest(h.db, { requestId: 55, action: "approve" })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(h.profile()).toEqual(before); expect(h.requests()).toEqual([existing()]);
  });
  it("rejects replay/invalid stored approvals, leaving profile and pending request intact", async () => {
    for (const row of [{ ...existing(), status: "approved" }, { ...existing(), changesJson: JSON.stringify({ isPaid: false }) }]) {
      const h = profileUpdateTestDb([row]); const before = h.profile();
      await expect(reviewProfileUpdateRequest(h.db, { requestId: 55, action: "approve" })).rejects.toBeDefined();
      expect(h.profile()).toEqual(before); expect(h.requests()).toEqual([row]);
    }
  });
});

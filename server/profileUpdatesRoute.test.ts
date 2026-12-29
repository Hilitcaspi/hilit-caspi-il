import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { z } from "zod";
import { and, eq, desc } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { router, publicProcedure, teamProcedure } from "./_core/trpc";
import { profileUpdateRequests, singles } from "../drizzle/schema";
import { profileUpdateInputSchema } from "../shared/profileUpdateInput";
import { submitProfileUpdateRequest, reviewProfileUpdateRequest } from "./profileUpdateService";
import { profileUpdateTestDb } from "./profileUpdateTestFixture";

// Extract the ACTUAL route property, never a reimplementation. This avoids
// importing unrelated router providers/startup effects. Only module resolution
// for the actual Drizzle schema is replaced; all procedures/helpers are real.
const source = ts.createSourceFile("routers.ts", readFileSync(path.join(import.meta.dirname, "routers.ts"), "utf8"), ts.ScriptTarget.Latest, true);
let property: ts.PropertyAssignment | undefined;
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && node.name.getText(source) === "profileUpdates") property = node;
  ts.forEachChild(node, visit);
}
visit(source);
if (!property) throw new Error("Actual profileUpdates route not found");
function createCaller(db: any, context: any = { user: null, teamMember: null }) {
  const getDb = vi.fn(async () => db);
  const notifyRegistrationCompletionIfWatched = vi.fn(async () => undefined);
  const scope = { z, and, eq, desc, TRPCError, router, publicProcedure, teamProcedure, singles, profileUpdateRequests,
    profileUpdateInputSchema, submitProfileUpdateRequest, reviewProfileUpdateRequest, getDb, notifyRegistrationCompletionIfWatched,
    loadSchema: () => Promise.resolve({ profileUpdateRequests }) };
  const code = ts.transpileModule(`const extracted = (${property!.initializer.getText(source)});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText.replace(/import\(["']\.\.\/drizzle\/schema["']\)/g, "loadSchema()");
  const extracted = new Function(...Object.keys(scope), `${code}\nreturn extracted;`)(...Object.values(scope));
  return { caller: extracted.createCaller(context), getDb, notify: notifyRegistrationCompletionIfWatched };
}
const token = "a".repeat(64);
const row = () => ({ id: 55, singleId: 7, changesJson: JSON.stringify({ occupation: "pending" }), pendingPhotoUrl: null,
  status: "pending", createdAt: 100, reviewedAt: null, adminNote: null });
beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); })));
afterEach(() => vi.unstubAllGlobals());

describe("actual profileUpdates route block with synthetic storage only", () => {
  it("accepts datlash on the public route, persists pending only and returns proof", async () => {
    const h = profileUpdateTestDb(); const before = h.profile(); const c = createCaller(h.db);
    const result = await c.caller.submit({ token, changes: { religiosity: "datlash" }, expectedPending: null });
    expect(result).toMatchObject({ success: true, requestId: 56 }); expect(h.requests()[0].status).toBe("pending");
    expect(h.profile()).toEqual(before); expect(c.notify).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it("returns Hebrew field validation before storage for malformed numbers/ranges/enums", async () => {
    const h = profileUpdateTestDb(); const c = createCaller(h.db);
    for (const changes of [{ height: NaN }, { minAgePreference: 60, maxAgePreference: 30 }, { relationshipPace: "bad" }])
      await expect(c.caller.submit({ token, changes })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(c.getDb).not.toHaveBeenCalled(); expect(h.requests()).toEqual([]);
  });
  it("preserves a previous pending request on storage failure and does not return success", async () => {
    const h = profileUpdateTestDb([row()]); h.fail("request-update"); const c = createCaller(h.db);
    await expect(c.caller.submit({ token, changes: { city: "חיפה" }, expectedPending: { id: 55, createdAt: 100 } }))
      .rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: "לא ניתן לשמור את בקשת העדכון כרגע. אפשר לנסות שוב" });
    expect(h.requests()).toEqual([row()]);
  });
  it("rejects stale replacement snapshots through the public route", async () => {
    const h = profileUpdateTestDb([row()]); const c = createCaller(h.db);
    await expect(c.caller.submit({ token, changes: { height: 180 }, expectedPending: null })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.requests()).toEqual([row()]);
  });
  it("reads existing pending state rather than a save error", async () => {
    const h = profileUpdateTestDb([row()]); const c = createCaller(h.db);
    expect(await c.caller.getMyPending({ token })).toEqual(row()); expect(h.profile().occupation).toBeUndefined();
    expect(await createCaller(profileUpdateTestDb().db).caller.getMyPending({ token })).toBeNull();
  });
  it("treats unavailable storage as an actual error, never as no pending request", async () => {
    await expect(createCaller(null).caller.getMyPending({ token })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    await expect(createCaller(null).caller.submit({ token, changes: { height: 170 } })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });
  it("refuses case-variant tokens even if synthetic SQL returns a collation-insensitive hit", async () => {
    const base = profileUpdateTestDb([row()]);
    const caseInsensitiveDb: any = {
      ...base.db,
      select: (projection: any) => ({ from: (table: any) => table === singles ? {
        where: () => ({ limit: () => {
          const answer = [{ id: 7, questionnaireToken: token }];
          return Object.assign(Promise.resolve(answer), { for: () => Promise.resolve(answer) });
        } }),
      } : base.db.select(projection).from(table) }),
      transaction: (run: any) => base.db.transaction(() => run(caseInsensitiveDb)),
    };
    const c = createCaller(caseInsensitiveDb);
    await expect(c.caller.getMyPending({ token: token.toUpperCase() })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(c.caller.submit({ token: token.toUpperCase(), changes: { height: 170 } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(base.requests()).toEqual([row()]);
  });
  it("preserves genuine staff-only review authorization", async () => {
    const h = profileUpdateTestDb([row()]);
    for (const context of [{ user: null, teamMember: null }, { user: { role: "user" }, teamMember: null }]) {
      await expect(createCaller(h.db, context).caller.review({ requestId: 55, action: "approve" })).rejects.toBeDefined();
    }
    expect(h.requests()[0].status).toBe("pending"); expect(h.effects).toEqual([]);
  });
  it("updates singles only through actual authorized approval and blocks review replay", async () => {
    const h = profileUpdateTestDb([{ ...row(), changesJson: JSON.stringify({ locationFlexibility: "anywhere", partnerReligiosity: "datlash" }) }]);
    const c = createCaller(h.db, { user: { role: "admin" }, teamMember: null });
    expect(await c.caller.review({ requestId: 55, action: "approve" })).toEqual({ success: true });
    expect(h.profile()).toMatchObject({ locationPreference: "anywhere", religiosityPreference: "datlash" });
    expect(c.notify).toHaveBeenCalledOnce(); expect(h.requests()[0].status).toBe("approved");
    await expect(c.caller.review({ requestId: 55, action: "approve" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(c.notify).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });
});

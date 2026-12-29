import { readFileSync } from "node:fs";
import ts from "typescript";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { describe, expect, it, vi } from "vitest";
import { router, teamProcedure } from "./_core/trpc";
import { singles, lifecycleRunClaims } from "../drizzle/schema";
import { invalidateProfileSelfPause } from "./profileSelfPauseRouter";

const source = ts.createSourceFile("routers.ts", readFileSync(new URL("./routers.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const procedures = new Map<string, ts.PropertyAssignment>();
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && ["toggleActive", "toggleSingleActive", "deactivateSingle"].includes(node.name.getText(source))) procedures.set(node.name.getText(source), node);
  ts.forEachChild(node, visit);
}
visit(source);
const cases = [
  ["toggleActive", { id: 7, isActive: false }],
  ["toggleSingleActive", { singleId: 7, isActive: false }],
  ["deactivateSingle", { id: 7 }],
] as const;
function harness(name: string, fail = false, context: any = { user: { role: "admin" }, teamMember: null }) {
  let active = true, validMarker = true, transactions = 0;
  const events: string[] = [];
  const tx = { update: (table: any) => ({ set: (values: any) => ({ where: async () => {
    if (table === singles) { events.push("single"); active = values.isActive; }
    else if (table === lifecycleRunClaims) {
      events.push("marker"); expect(values).toEqual({ status: "failed", resultJson: null });
      if (fail) throw new Error("synthetic storage failure"); validMarker = false;
    } else throw new Error("Unexpected update");
    return [{ affectedRows: 1 }];
  } }) }) };
  const db = { transaction: async (work: any) => { transactions++; const before = { active, validMarker };
    try { const value = await work(tx); events.push("commit"); return value; }
    catch (error) { active = before.active; validMarker = before.validMarker; events.push("rollback"); throw error; }
  } };
  const getDb = vi.fn(async () => db);
  const recordSelfServiceEventSafely = vi.fn(async () => { events.push("audit"); });
  const scope = { z, eq, and, TRPCError, teamProcedure, singles, getDb, invalidateProfileSelfPause, recordSelfServiceEventSafely, hashActor: () => "synthetic-actor" };
  const node = procedures.get(name); if (!node) throw new Error("Actual staff procedure missing");
  const code = ts.transpileModule(`const extracted = (${node.initializer.getText(source)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const procedure = new Function(...Object.keys(scope), `${code}\nreturn extracted;`)(...Object.values(scope));
  const caller = router({ operation: procedure }).createCaller(context);
  return { caller, events, getDb, audit: recordSelfServiceEventSafely, state: () => ({ active, validMarker, transactions }) };
}

describe("actual staff profile-state routes revoke self-pause proof transactionally", () => {
  it.each(cases)("%s writes the owner first and revokes the marker before committing", async (name, input) => {
    const h = harness(name); expect(await h.caller.operation(input)).toEqual({ success: true });
    expect(h.state()).toEqual({ active: false, validMarker: false, transactions: 1 });
    expect(h.events.slice(0, 3)).toEqual(["single", "marker", "commit"]);
    if (name !== "toggleActive") expect(h.events[3]).toBe("audit");
  });
  it.each(cases)("%s rolls back the profile when marker invalidation fails", async (name, input) => {
    const h = harness(name, true); await expect(h.caller.operation(input)).rejects.toBeDefined();
    expect(h.state()).toEqual({ active: true, validMarker: true, transactions: 1 }); expect(h.audit).not.toHaveBeenCalled();
  });
  it.each(cases)("%s cannot be called by a public or non-admin user", async (name, input) => {
    for (const context of [{ user: null, teamMember: null }, { user: { role: "user" }, teamMember: null }]) {
      const h = harness(name, false, context); await expect(h.caller.operation(input)).rejects.toBeDefined(); expect(h.getDb).not.toHaveBeenCalled();
    }
  });
  it.each(cases.slice(0, 2))("%s also clears an old proof after staff activation", async (name, input) => {
    const h = harness(name); await h.caller.operation({ ...input, isActive: true }); expect(h.state()).toEqual({ active: true, validMarker: false, transactions: 1 });
  });
});

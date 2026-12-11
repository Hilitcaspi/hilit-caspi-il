import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { eq, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { z } from "zod";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growPaymentAccounting", () => ({ decryptGrowReferences: mocks.forbidden, growReceiptKey: mocks.forbidden }));
vi.mock("./personalMatchmakingReceipt", () => ({ getPersonalMatchmakingPaymentProof: mocks.forbidden }));
vi.mock("./personalMatchmakingRegistration", () => ({ ensurePersonalRegistration: mocks.forbidden, personalRegistrationUrl: mocks.forbidden }));
vi.mock("./personalMatchmakingProposals", () => ({ loadPersonalProposalProgress: mocks.forbidden }));
vi.mock("./personalMatchmakingEmail", () => ({ sendPersonalMatchmakingPaymentEmail: mocks.forbidden }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden, sendEmailBatch: mocks.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.forbidden }));

import { singles, personalMatchmakingPurchases } from "../drizzle/schema";
import { publicProcedure, router } from "./_core/trpc";
import { linkPersonalMatchmakingAfterQuestionnaire } from "./personalMatchmakingService";

// Extract the actual tRPC procedures, including their input validation and
// authorization callbacks. Do not import unrelated routers/providers/schedulers.
const source = ts.createSourceFile("routers.ts", readFileSync(new URL("./routers.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const procedures = new Map<string, string>();
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && ["updateMissingFields", "savePhoto"].includes(node.name.getText(source))) {
    procedures.set(node.name.getText(source), node.initializer.getText(source));
  }
  ts.forEachChild(node, visit);
}
visit(source);
if (procedures.size !== 2) throw new Error("Native late-save procedures missing");
const compiled = ts.transpileModule(`globalThis.testRouter = router({${[...procedures].map(([name, procedure]) => `${name}: ${procedure.replace(/await import\("([^"]+)"\)/g, 'await __imports("$1")')}`).join(",")}});`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

const now = 1_800_000_000_000;
const email = "Synthetic.Buyer@Example.test";
const personalToken = "Synthetic-Original-Questionnaire-Token-ABC";
const photoToken = "synthetic-photo-upload-token";
const photoUrl = "https://synthetic.example.test/photo.jpg";
const dialect = new MySqlDialect();
type Row = Record<string, any>;
type Write = { table: unknown; values: Row };
type Path = "missing" | "photo";

function harness(options: { profile?: Row; ordinary?: boolean; noProfile?: boolean; writeError?: boolean; importError?: boolean; caseInsensitiveToken?: boolean; saveGate?: Promise<void> } = {}) {
  const profile: Row = {
    id: 71, email, questionnaireToken: personalToken, photoUploadToken: photoToken,
    photoUploadTokenExpiresAt: now + 60_000, isPaid: true, isActive: true,
    isSeed: false, market: "il", questionnaireCompletedAt: now - 1000,
    firstName: "Synthetic", lastName: "Buyer", age: 30, height: 170,
    city: "Synthetic", occupation: "Synthetic", gender: "female", dnaType: "anchor",
    photoUrl, isPersonalMatchmaking: false, marketingConsent: false,
    emailUnsubscribedAt: now - 2000, personalMatchmakingStartedAt: null,
    ...options.profile,
  };
  const purchase: Row = {
    id: 81, email: email.toLowerCase(), singleId: null, status: "pending_profile",
    paidAt: now - 5000, meetingAt: null, serviceEndsAt: null,
  };
  const writes: Write[] = [];
  const selected: { table: unknown; sql: string; params: unknown[] }[] = [];
  const events: string[] = [];
  const db: any = {
    select: vi.fn((projection?: Row) => {
      let table: unknown;
      let condition: SQL;
      const chain: any = {
        from: (value: unknown) => { table = value; return chain; },
        where: (value: SQL) => { condition = value; return chain; },
        orderBy: () => chain,
        limit: async () => {
          const query = dialect.sqlToQuery(condition);
          selected.push({ table, ...query });
          let rows = table === singles ? (options.noProfile ? [] : [profile])
            : table === personalMatchmakingPurchases ? (options.ordinary ? [] : [purchase]) : [];
          if (query.sql.includes("`email`")) rows = rows.filter(row => row.email?.trim().toLowerCase() === query.params[0]);
          if (query.sql.includes("`questionnaireToken`")) {
            const supplied = query.params[query.params.length - 1];
            rows = rows.filter(row => options.caseInsensitiveToken && !query.sql.includes("BINARY")
              ? row.questionnaireToken?.toLowerCase() === String(supplied).toLowerCase()
              : row.questionnaireToken === supplied);
          }
          if (query.sql.includes("`photoUploadToken`")) rows = rows.filter(row => row.photoUploadToken === query.params[0]);
          if (query.sql.includes("requires_review")) rows = rows.filter(row => row.status !== "requires_review");
          return rows.map(row => projection
            ? Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, row[column.name]]))
            : { ...row });
        },
      };
      return chain;
    }),
    update: vi.fn((table: unknown) => ({ set: (values: Row) => ({ where: async (condition: SQL) => {
      if (options.writeError) throw new Error("Synthetic save failure");
      if (writes.length === 0 && options.saveGate) await options.saveGate;
      const query = dialect.sqlToQuery(condition);
      const row = table === singles ? profile : purchase;
      expect(row.id).toBe(query.params[0]);
      if (table === personalMatchmakingPurchases && (row.singleId != null || row.status !== "pending_profile")) return [{ affectedRows: 0 }];
      writes.push({ table, values: { ...values } });
      Object.assign(row, values);
      events.push(writes.length === 1 ? "saved" : "service-write");
      return [{ affectedRows: 1 }];
    } }) })),
    transaction: vi.fn(async (callback: any) => callback(db)),
  };
  mocks.getDb.mockResolvedValue(db);
  const link = vi.fn(async (identity: { email: string; personalToken: string }) => {
    events.push("link");
    expect(events[0]).toBe("saved");
    return linkPersonalMatchmakingAfterQuestionnaire(identity);
  });
  const watch = vi.fn(async () => { events.push("watch"); return { notified: false }; });
  const storagePut = vi.fn(async () => ({ url: photoUrl }));
  const imports = vi.fn(async (path: string) => {
    expect(path).toBe("./personalMatchmakingService");
    if (options.importError) throw new Error("Synthetic module failure");
    return { linkPersonalMatchmakingAfterQuestionnaire: link };
  });
  const logError = vi.fn();
  const sandbox: any = {
    router, publicProcedure, z, getDb: mocks.getDb, singles, eq, TRPCError,
    Buffer, Date, storagePut, notifyRegistrationCompletionIfWatched: watch,
    __imports: imports, console: { error: logError }, fetch: mocks.forbidden,
    setImmediate: mocks.forbidden, setInterval: mocks.forbidden,
  };
  vm.runInNewContext(compiled, sandbox);
  const caller = sandbox.testRouter.createCaller({ user: null, teamMember: null });
  const run = (path: Path, input: Row = {}) => path === "missing"
    ? caller.updateMissingFields({ token: personalToken, ...input })
    : caller.savePhoto({ token: photoToken, photoUrl, ...input });
  return { run, profile, purchase, writes, selected, events, db, link, watch, storagePut, imports, logError };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDb.mockImplementation(() => { throw new Error("Unmocked database forbidden"); });
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.stubGlobal("fetch", mocks.forbidden);
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("LEGACY_DATABASE_URL", "");
});
afterEach(() => {
  expect(mocks.forbidden).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

function expectLinked(h: ReturnType<typeof harness>) {
  expect(h.link).toHaveBeenCalledOnce();
  expect(h.link).toHaveBeenCalledWith({ email, personalToken });
  expect(h.profile.isPersonalMatchmaking).toBe(true);
  expect(h.purchase).toMatchObject({ singleId: 71, status: "awaiting_meeting", meetingAt: null, serviceEndsAt: null });
  expect(h.events[0]).toBe("saved");
  expect(h.events.indexOf("link")).toBeLessThan(h.events.indexOf("watch"));
  expect(h.watch).toHaveBeenCalledOnce();
  expect(h.watch).toHaveBeenCalledWith(71);
  expect(h.profile.questionnaireToken).toBe(personalToken);
  expect(h.profile.marketingConsent).toBe(false);
  expect(h.profile.emailUnsubscribedAt).toBe(now - 2000);
  expect(h.writes.every(write => !Object.keys(write.values).some(key => /consent|isActive|questionnaireCompletedAt|meetingAt|serviceEndsAt/i.test(key)))).toBe(true);
}

describe("native personal purchase linkage after durable late saves", () => {
  it("links after missing age/city are persisted, using original stored email and questionnaire token", async () => {
    // MySQL's existing non-binary lookup may accept a case variant; the hook
    // must still pass the byte-exact stored questionnaire token to the service.
    const h = harness({ profile: { age: 0, city: "" }, caseInsensitiveToken: true });
    expect(await h.run("missing", { token: personalToken.toLowerCase(), age: 31, city: "Saved City", email: "attacker@example.test", personalToken: "wrong" }))
      .toEqual({ success: true, updatedFields: ["age", "city"] });
    expect(h.profile).toMatchObject({ age: 31, city: "Saved City", email });
    expect(h.writes[0].values).toEqual({ updatedAt: now, age: 31, city: "Saved City" });
    expectLinked(h);
  });

  it("links after a missing-field photo upload is durably saved", async () => {
    const h = harness({ profile: { photoUrl: null } });
    expect(await h.run("missing", { photoBase64: "data:image/png;base64,c3ludGhldGlj" }))
      .toEqual({ success: true, updatedFields: ["photoUrl"] });
    expect(h.storagePut).toHaveBeenCalledOnce();
    expect(h.storagePut).toHaveBeenCalledWith(`singles-photos/single-71-${now}.png`, Buffer.from("synthetic"), "image/png");
    expect(h.profile.photoUrl).toBe(photoUrl);
    expectLinked(h);
  });

  it("links after savePhoto clears its separate upload bearer, never forwarding it as the personal token", async () => {
    const h = harness({ profile: { photoUrl: null } });
    expect(await h.run("photo", { email: "attacker@example.test", personalToken: "wrong" })).toEqual({ success: true });
    expect(h.writes[0].values).toEqual({ photoUrl, photoUploadToken: null, photoUploadTokenExpiresAt: null });
    expect(h.profile.photoUploadToken).toBeNull();
    expect(h.storagePut).not.toHaveBeenCalled();
    expectLinked(h);
    await expect(h.run("photo")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.link).toHaveBeenCalledOnce();
  });

  it.each(["missing", "photo"] as const)("waits for the durable %s save before invoking linkage or owner watch", async path => {
    let finishSave!: () => void;
    const saveGate = new Promise<void>(resolve => { finishSave = resolve; });
    const h = harness({ profile: { city: "", photoUrl: null }, saveGate });
    const result = h.run(path, { city: "Saved City" });
    await vi.waitFor(() => expect(h.db.update).toHaveBeenCalledOnce());
    expect(h.link).not.toHaveBeenCalled(); expect(h.watch).not.toHaveBeenCalled();
    finishSave();
    expect(await result).toMatchObject({ success: true });
    expect(h.link).toHaveBeenCalledOnce();
  });

  it.each(["missing", "photo"] as const)("ordinary members remain a genuine service no-op after %s save", async path => {
    const h = harness({ ordinary: true, profile: { city: "" } });
    expect(await h.run(path, { city: "Saved City" })).toMatchObject({ success: true });
    expect(h.link).toHaveBeenCalledOnce();
    expect(h.link).toHaveBeenCalledWith({ email, personalToken });
    expect(await h.link.mock.results[0].value).toBeNull();
    expect(h.writes).toHaveLength(1); expect(h.db.transaction).not.toHaveBeenCalled();
    expect(h.profile.isPersonalMatchmaking).toBe(false);
    expect(h.watch).toHaveBeenCalledOnce();
  });

  it.each(["missing", "photo"] as const)("linkage rejection does not fail a successful %s save or leak private error details", async path => {
    const h = harness({ profile: { city: "" } });
    h.link.mockRejectedValueOnce(new Error("Synthetic private buyer details"));
    expect(await h.run(path, { city: "Saved City" })).toMatchObject({ success: true });
    expect(h.writes).toHaveLength(1); expect(h.watch).toHaveBeenCalledOnce();
    expect(h.logError).toHaveBeenCalledOnce();
    expect(h.logError).toHaveBeenCalledWith(`[${path === "missing" ? "updateMissingFields" : "savePhoto"}] Personal purchase linkage deferred to CRM reconciliation`);
  });

  it.each(["missing", "photo"] as const)("module load failure is isolated from a successful %s save", async path => {
    const h = harness({ importError: true, profile: { city: "" } });
    expect(await h.run(path, { city: "Saved City" })).toMatchObject({ success: true });
    expect(h.writes).toHaveLength(1); expect(h.watch).toHaveBeenCalledOnce();
    expect(h.link).not.toHaveBeenCalled(); expect(h.logError).toHaveBeenCalledOnce();
  });

  it.each(["missing", "photo"] as const)("never links or watches after a failed %s durable save", async path => {
    const h = harness({ writeError: true, profile: { city: "" } });
    await expect(h.run(path, { city: "Saved City" })).rejects.toThrow("Synthetic save failure");
    expect(h.writes).toHaveLength(0); expect(h.link).not.toHaveBeenCalled();
    expect(h.imports).not.toHaveBeenCalled(); expect(h.watch).not.toHaveBeenCalled();
  });

  it("preserves missing-fields-only updates and skips linkage when nothing changed", async () => {
    const h = harness();
    expect(await h.run("missing", { age: 31, city: "Replacement", photoBase64: "ignored" }))
      .toEqual({ success: true, updatedFields: [] });
    expect(h.db.update).not.toHaveBeenCalled(); expect(h.link).not.toHaveBeenCalled();
    expect(h.watch).not.toHaveBeenCalled(); expect(h.storagePut).not.toHaveBeenCalled();
    expect(h.profile).toMatchObject({ age: 30, city: "Synthetic", photoUrl });
  });

  it("does not link a failed photo upload that saved no missing data", async () => {
    const h = harness({ profile: { photoUrl: null } });
    h.storagePut.mockRejectedValueOnce(new Error("Synthetic upload failure"));
    expect(await h.run("missing", { photoBase64: "data:image/png;base64,c3ludGhldGlj" }))
      .toEqual({ success: true, updatedFields: [] });
    expect(h.writes).toHaveLength(0); expect(h.link).not.toHaveBeenCalled(); expect(h.watch).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", { isActive: false }], ["photo", { isActive: false }],
    ["missing", { questionnaireCompletedAt: null }], ["photo", { questionnaireCompletedAt: null }],
    ["missing", { dnaType: null }], ["photo", { dnaType: null }],
    ["missing", { photoUrl: null }], ["photo", { age: 0 }],
    ["photo", { city: "" }], ["photo", { gender: "unknown" }],
  ] as [Path, Row][])("%s save cannot promote a still-ineligible profile %j", async (path, profile) => {
    const h = harness({ profile: { occupation: "", ...profile } });
    expect(await h.run(path, { occupation: "Saved Occupation" })).toMatchObject({ success: true });
    expect(h.link).toHaveBeenCalledOnce(); expect(h.db.transaction).not.toHaveBeenCalled();
    expect(h.purchase).toMatchObject({ singleId: null, status: "pending_profile", meetingAt: null, serviceEndsAt: null });
    expect(h.profile.isPersonalMatchmaking).toBe(false);
    expect(h.writes.every(write => !Object.keys(write.values).some(key => /consent|isActive|questionnaireCompletedAt/i.test(key)))).toBe(true);
  });

  it.each([
    ["missing", { noProfile: true }, {}, "NOT_FOUND"],
    ["missing", {}, { token: "wrong-questionnaire-token" }, "NOT_FOUND"],
    ["missing", { profile: { isPaid: false } }, {}, "FORBIDDEN"],
    ["photo", { noProfile: true }, {}, "NOT_FOUND"],
    ["photo", {}, { token: "wrong-photo-token" }, "NOT_FOUND"],
    ["photo", {}, { token: personalToken }, "NOT_FOUND"],
    ["photo", { profile: { photoUploadTokenExpiresAt: now - 1 } }, {}, "FORBIDDEN"],
  ] as const)("unauthorized %s save rejects before writes, hooks, or upload (%j / %j)", async (path, options, input, code) => {
    const h = harness(options);
    await expect(h.run(path, { age: 31, city: "Saved City", photoBase64: "ignored", ...input })).rejects.toMatchObject({ code });
    expect(h.db.update).not.toHaveBeenCalled(); expect(h.link).not.toHaveBeenCalled();
    expect(h.imports).not.toHaveBeenCalled(); expect(h.watch).not.toHaveBeenCalled(); expect(h.storagePut).not.toHaveBeenCalled();
  });

  it.each(["missing", "photo"] as const)("missing database rejects %s save without side effects", async path => {
    const h = harness(); mocks.getDb.mockResolvedValue(null);
    await expect(h.run(path, { city: "Saved City" })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(h.writes).toHaveLength(0); expect(h.link).not.toHaveBeenCalled(); expect(h.watch).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", { email: null }], ["photo", { email: null }], ["photo", { questionnaireToken: null }],
  ] as [Path, Row][])("preserves %s saves without forwarding missing stored identity %j", async (path, profile) => {
    const h = harness({ profile: { occupation: "", ...profile } });
    expect(await h.run(path, { occupation: "Saved Occupation" })).toMatchObject({ success: true });
    expect(h.writes).toHaveLength(1); expect(h.link).not.toHaveBeenCalled();
    expect(h.imports).not.toHaveBeenCalled(); expect(h.watch).toHaveBeenCalledOnce();
  });
});

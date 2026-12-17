import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
let callback = "";
function visit(node: ts.Node) {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.getText(ast) === "app.post"
      && ts.isStringLiteral(node.arguments[0])
      && node.arguments[0].text === "/api/scheduled/lifecycle-automation") {
    callback = node.arguments[node.arguments.length - 1].getText(ast);
  }
  ts.forEachChild(node, visit);
}
visit(ast);
if (!callback) throw new Error("Managed lifecycle handler missing");

function harness(options: { authError?: boolean; role?: string; orphan?: boolean; enabled?: boolean; reminderError?: boolean } = {}) {
  const reminder = vi.fn(async () => { if (options.reminderError) throw new Error("synthetic failure"); return 3; });
  const recovery = vi.fn(async () => 2);
  const pending = vi.fn(async () => 4);
  const postSession = vi.fn(async () => ({ sent: 1 }));
  const update = vi.fn(async () => undefined);
  const settings = { id: 7, isEnabled: options.enabled !== false, launchedAt: 100, minMarketingGapHours: 48 };
  const table = { name: "name", lifecycleCronTaskUid: "uid", id: "id" };
  const db = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => options.orphan ? [] : [settings] }) }) }),
    update: () => ({ set: () => ({ where: update }) }),
  };
  const response: any = { statusCode: 200, body: undefined, status(code: number) { this.statusCode = code; return this; }, json(body: unknown) { this.body = body; return this; } };
  const sandbox: any = {
    sdk: { authenticateRequest: async () => { if (options.authError) throw new Error("not authenticated"); return { isCron: options.role === undefined, taskUid: "existing-cron", role: options.role || "user" }; } },
    getDb: async () => db, eq: (...values: unknown[]) => values,
    processMatchFollowUps: reminder, sendErrorAlert: vi.fn(async () => undefined),
    console: { error: vi.fn() }, fetch: () => { throw new Error("Network forbidden"); },
    __imports: async (path: string) => path.includes("drizzle/schema")
      ? { lifecycleMarketingSettings: table }
      : path.includes("postSessionJourney") ? { processPostSessionJourney: postSession }
      : { processCartAbandonment: recovery, processPendingEmails: pending },
  };
  const compiled = ts.transpileModule(`globalThis.handler = ${callback.replace(/await import\("([^"]+)"\)/g, 'await __imports("$1")')};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  vm.runInNewContext(compiled, sandbox);
  return { run: () => sandbox.handler({ headers: {}, body: { taskUid: "untrusted" }, path: "/api/scheduled/lifecycle-automation" }, response), response, reminder, recovery, pending, postSession, update };
}

describe("same match reminder worker in existing managed lifecycle heartbeat", () => {
  it.each([{ authError: true }, { role: "user" }])("does not send for an unauthenticated or non-admin caller", async options => {
    const h = harness(options); await h.run();
    expect(h.response.statusCode).toBe(403); expect(h.reminder).not.toHaveBeenCalled();
  });
  it("does not send for an orphan cron without its stored owner row", async () => {
    const h = harness({ orphan: true }); await h.run();
    expect(h.response.body.skipped).toBe("orphan"); expect(h.reminder).not.toHaveBeenCalled();
  });
  it("allows approved service reminders while unrelated marketing journeys are paused", async () => {
    const h = harness({ enabled: false }); await h.run();
    expect(h.reminder).toHaveBeenCalledOnce(); expect(h.recovery).not.toHaveBeenCalled();
    expect(h.pending).not.toHaveBeenCalled(); expect(h.update).not.toHaveBeenCalled();
    expect(h.postSession).not.toHaveBeenCalled();
    expect(h.response.body).toMatchObject({ enabled: false, matchReminderEmails: 3 });
  });
  it("keeps existing recovery and pending-mail work intact and returns aggregate reminder count", async () => {
    const h = harness(); await h.run();
    expect(h.reminder).toHaveBeenCalledOnce(); expect(h.recovery).toHaveBeenCalledWith({ eligibleAfter: 100 });
    expect(h.pending).toHaveBeenCalledWith({ minMarketingGapHours: 48, eligibleCreatedAfter: 100 });
    expect(h.update).toHaveBeenCalledOnce();
    expect(h.postSession).toHaveBeenCalledWith({ limit: 30, minMarketingGapHours: 48 });
    expect(h.response.body).toMatchObject({ success: true, recoveryQueued: 2, sent: 4, matchReminderEmails: 3, postSessionJourney: { sent: 1 } });
  });
  it("allows the existing admin path without bypassing stored row validation", async () => {
    const h = harness({ role: "admin" }); await h.run(); expect(h.reminder).toHaveBeenCalledOnce();
  });
  it("returns a handled error rather than reporting reminder success after failure", async () => {
    const h = harness({ reminderError: true }); await h.run();
    expect(h.response.statusCode).toBe(500); expect(h.recovery).not.toHaveBeenCalled();
  });
  it("uses the same worker, not a new cron or timer, and never trusts a body task id", () => {
    expect(callback).toContain("await processMatchFollowUps()");
    expect(callback).toContain("lifecycleMarketingSettings.lifecycleCronTaskUid, taskUid!");
    expect(callback).not.toContain("req.body"); expect(callback).not.toMatch(/setInterval|createHeartbeatJob|createCron/);
    expect(source).toContain('import { processPendingEmails, processMeetingReminders, processMatchFollowUps');
  });
});

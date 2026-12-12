import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { sanitizeBusinessTrackingPayload } from "./businessTrackingPayload";

function actualTrackHandler() {
  const text = readFileSync(
    resolve(process.cwd(), "server/_core/index.ts"),
    "utf8"
  );
  const source = ts.createSourceFile(
    "index.ts",
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  let handler: ts.Node | undefined;
  function visit(node: ts.Node) {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(source) === "app.post" &&
      ts.isStringLiteral(node.arguments[0]) &&
      node.arguments[0].text === "/api/track"
    )
      handler = node.arguments[node.arguments.length - 1];
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (!handler) throw new Error("Actual track handler not found");
  const writes: Record<string, unknown>[] = [];
  const getDb = vi.fn(async () => ({
    insert: vi.fn(() => ({
      values: vi.fn(async (value: Record<string, unknown>) => {
        writes.push(value);
      }),
    })),
  }));
  const context = {
    exports: {} as { handler: (req: unknown, res: unknown) => Promise<void> },
    sanitizeBusinessTrackingPayload,
    getDb,
    analyticsEvents: {},
    Date,
    console,
  };
  const code = ts.transpileModule(
    `const handler = ${handler.getText(source)}; exports.handler = handler;`,
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    }
  ).outputText;
  vm.runInNewContext(code, context);
  return { handler: context.exports.handler, writes, getDb };
}
const metadata = {
  behaviorVersion: 2,
  behaviorSessionId: "b2s_" + "a".repeat(32),
  behaviorPageId: "b2p_" + "b".repeat(32),
};
function response() {
  const res = { status: vi.fn(), end: vi.fn() };
  res.status.mockReturnValue(res);
  return res;
}

describe("actual Express anonymous tracking integration", () => {
  it("sanitizes public v2 before DB, strips identity and userAgent", async () => {
    const { handler, writes } = actualTrackHandler(),
      res = response();
    await handler(
      {
        body: {
          eventType: "page_view",
          page: "/personal-matchmaking?token=never-store",
          email: "private@example.test",
          leadId: 999,
          metadata: {
            ...metadata,
            label: "private@example.test",
            answer: "never-store",
          },
        },
        headers: { "user-agent": "never-store-UA" },
      },
      res
    );
    expect(res.status).toHaveBeenCalledWith(204);
    expect(writes).toHaveLength(1);
    expect(writes[0].email).toBeNull();
    expect(writes[0].leadId).toBeNull();
    expect(writes[0].userAgent).toBeNull();
    expect(writes[0].page).toBe("/personal-matchmaking");
    expect(JSON.stringify(writes)).not.toMatch(
      /private@example|never-store|999/
    );
  });
  it.each(["/crm/dashboard", "/my-profile", "/join/secret", "/match/respond"])(
    "drops private v2 %s without even opening DB",
    async page => {
      const { handler, writes, getDb } = actualTrackHandler();
      await handler(
        { body: { eventType: "page_view", page, metadata }, headers: {} },
        response()
      );
      expect(writes).toHaveLength(0);
      expect(getDb).not.toHaveBeenCalled();
    }
  );
  it("malformed v2 cannot fall back to legacy and save identity", async () => {
    const { handler, writes, getDb } = actualTrackHandler();
    await handler(
      {
        body: {
          eventType: "page_view",
          page: "/database",
          email: "private@example.test",
          metadata: { ...metadata, behaviorVersion: 3 },
        },
        headers: {},
      },
      response()
    );
    expect(writes).toHaveLength(0);
    expect(getDb).not.toHaveBeenCalled();
  });
  it("keeps existing explicit legacy transactional events unchanged", async () => {
    const { handler, writes } = actualTrackHandler();
    await handler(
      {
        body: {
          eventType: "purchase",
          page: "/thank-you/database",
          email: "buyer@example.test",
          leadId: 42,
          metadata: { transaction: "test-only" },
        },
        headers: { "user-agent": "test-only-agent" },
      },
      response()
    );
    expect(writes).toHaveLength(1);
    expect(writes[0].eventType).toBe("purchase");
    expect(writes[0].email).toBe("buyer@example.test");
    expect(writes[0].leadId).toBe(42);
    expect(writes[0].userAgent).toBe("test-only-agent");
  });
});

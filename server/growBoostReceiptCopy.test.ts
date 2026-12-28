import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
const source = readFileSync("client/src/pages/UserDashboard.tsx", "utf8");
const file = ts.createSourceFile("UserDashboard.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name: string) {
  let result: ts.Expression | undefined;
  function walk(node: ts.Node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === "GrowWallet") {
      const product = node.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(file) === "product") as ts.JsxAttribute | undefined;
      if (product?.initializer?.getText(file) === '"match_boost"') {
        const prop = node.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(file) === name) as ts.JsxAttribute | undefined;
        if (prop?.initializer && ts.isJsxExpression(prop.initializer)) result = prop.initializer.expression;
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(file);
  if (!result) throw new Error("Actual Boost callback missing");
  const message = vi.fn(), invalidate = vi.fn(), timer = vi.fn();
  const fn = new Function("setResultMessage", "setTimeout", "utils", "email", "token", `return (${result.getText(file)});`)(message, timer, { matchBoost: { getMyStatus: { invalidate } } }, "synthetic@example.test", "synthetic-token");
  fn();
  return { message: message.mock.calls[0]?.[0], timer, invalidate };
}
describe("actual Boost wallet receipt messages", () => {
  it("states payment confirmation without inventing proposal delivery", () => {
    const result = callback("onSuccess");
    expect(result.message).toContain("התשלום אושר");
    expect(result.message).toContain("יש לבדוק את הקרדיט לפני תשלום נוסף");
    expect(result.message).not.toMatch(/נשלחה|נמסרה|נשלח לשני/);
    expect(result.timer).toHaveBeenCalledWith(expect.any(Function), 1800);
    result.timer.mock.calls[0][0](); expect(result.invalidate).toHaveBeenCalledOnce();
  });
  it("does not classify an unconfirmed callback as proof of no charge", () => {
    const result = callback("onFailure");
    expect(result.message).toContain("לא התקבל עדיין אישור");
    expect(result.message).toContain("לפני תשלום נוסף");
    expect(result.message).not.toContain("לא יישלח");
  });
});

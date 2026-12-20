import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = ts.createSourceFile(
  "CRMMatchmaking.tsx",
  readFileSync(new URL("./CRMMatchmaking.tsx", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);
function elementsWithAttribute(name: string): ts.JsxElement[] {
  const found: ts.JsxElement[] = [];
  function visit(node: ts.Node) {
    if (ts.isJsxElement(node) && node.openingElement.attributes.properties.some(
      item => ts.isJsxAttribute(item) && item.name.getText(source) === name
    )) found.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}
function classes(node: ts.JsxElement) {
  const attr = node.openingElement.attributes.properties.find(
    (item): item is ts.JsxAttribute => ts.isJsxAttribute(item) && item.name.getText(source) === "className"
  );
  assert.ok(attr?.initializer && ts.isStringLiteral(attr.initializer));
  return attr.initializer.text.split(/\s+/);
}

test("general profile details and actions stay on separate full-width rows at every breakpoint", () => {
  const [header] = elementsWithAttribute("data-profile-card-header");
  const [info] = elementsWithAttribute("data-profile-card-info");
  const [actions] = elementsWithAttribute("data-profile-card-actions");
  assert.ok(header && info && actions);
  assert.equal(info.parent, header);
  assert.equal(actions.parent, header);
  assert.ok(classes(header).includes("flex-col"));
  assert.ok(!classes(header).some(c => /(?:^|:)flex-row$/.test(c)));
  for (const node of [info, actions]) assert.ok(classes(node).includes("w-full"));
  assert.ok(classes(actions).includes("flex-wrap"));
  assert.ok(info.end < actions.pos);
  assert.match(info.getText(source), /overflow-wrap:anywhere/);
  assert.match(actions.getText(source), /ClickMapQuickShare[\s\S]*singleId=\{single.id\} direct/);
  assert.match(actions.getText(source), /setPersonalMatchmaking\.mutate/);
  assert.match(actions.getText(source), /setVipWeekly\.mutate/);
});

test("waiting profile actions cannot compete with the name or facts for horizontal space", () => {
  const [info] = elementsWithAttribute("data-waiting-member-info");
  const [actions] = elementsWithAttribute("data-waiting-member-actions");
  assert.ok(info && actions && ts.isJsxElement(info.parent));
  assert.equal(info.parent, actions.parent);
  assert.ok(classes(info.parent).includes("flex-wrap"));
  assert.ok(classes(info).includes("min-w-[min(100%,16rem)]"));
  assert.ok(classes(actions).includes("w-full"));
  assert.ok(classes(actions).includes("flex-wrap"));
  assert.ok(!classes(actions).some(c => /(?:^|:)(?:w-auto|shrink-0)$/.test(c)));
  assert.match(actions.getText(source), /ClickMapQuickShare[\s\S]*singleId=\{s.id\} direct/);
  assert.match(actions.getText(source), /פעולות צוות/);
  assert.match(actions.getText(source), /openAdvancedForUnmatched\(profile\)/);
});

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
function descendants(
  node: ts.Node,
  predicate: (child: ts.Node) => boolean
): ts.Node[] {
  const matches: ts.Node[] = [];
  const visit = (child: ts.Node) => {
    if (predicate(child)) matches.push(child);
    ts.forEachChild(child, visit);
  };
  visit(node);
  return matches;
}
function attribute(element: ts.JsxElement, name: string) {
  return element.openingElement.attributes.properties.find(
    (item): item is ts.JsxAttribute =>
      ts.isJsxAttribute(item) && item.name.getText(source) === name
  )?.initializer;
}
const anchors = descendants(
  source,
  node =>
    ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "a"
).filter((node): node is ts.JsxElement => ts.isJsxElement(node));
const mapAnchors = anchors.filter(element =>
  element.children.some(
    child => ts.isJsxText(child) && child.text.trim() === "מפת קליק"
  )
);
const queueSection = descendants(
  source,
  node =>
    ts.isJsxElement(node) &&
    node.openingElement.tagName.getText(source) === "section" &&
    Boolean(attribute(node, "data-waiting-member"))
)[0];
assert.ok(queueSection, "waiting-treatment candidate card section must exist");
const queueLinks = mapAnchors.filter(
  link => link.pos >= queueSection.pos && link.end <= queueSection.end
);

test("Click map links are centralized in the member workspace and carry exact owner context", () => {
  const contextLinks = anchors.filter(link => attribute(link, "href")?.getText(source) === "{clickMapEditorHref(clickNavigationContext(s.id))}");
  assert.equal(contextLinks.length, 2, "visible card and service section have contextual links");
  for (const link of contextLinks) {
    assert.ok(link.pos >= queueSection.pos && link.end <= queueSection.end);
    const classes = attribute(link, "className");
    assert.ok(classes && ts.isStringLiteral(classes));
    assert.match(classes.text, /min-h-11/);
    assert.match(attribute(link, "onClick")?.getText(source) || "", /rememberClickMapOrigin\(s.id\)/);
    assert.doesNotMatch(attribute(link, "onClick")?.getText(source) || "", /mutate|publish|createLink|fetch/);
  }
  assert.equal(mapAnchors.length, 1, "no generic profile map buttons reintroduced");
  const condition = mapAnchors[0].parent;
  assert.ok(ts.isBinaryExpression(condition));
  assert.equal(condition.left.getText(source), "isPersonalQueue");
});

test("map fallback links from direct share receive the same owner context without changing share URLs", () => {
  const capture = attribute(queueSection as ts.JsxElement, "onClickCapture")?.getText(source) || "";
  assert.match(capture, /if \(!isPersonalQueue\) return/);
  assert.match(capture, /getAttribute\("href"\) === `\/crm\/click-map\/\$\{s.id\}`/);
  assert.match(capture, /clickMapEditorHref\(clickNavigationContext\(s.id\)\)/);
  assert.doesNotMatch(capture, /mutate|publish|createLink|wa.me/);
});

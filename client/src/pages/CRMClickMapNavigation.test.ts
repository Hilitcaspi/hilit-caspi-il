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

test("manual Click waiting cards and their expanded full profile both expose the protected map route", () => {
  assert.equal(
    queueLinks.length,
    2,
    "one visible card link and one expanded-profile link"
  );
  for (const link of queueLinks) {
    assert.equal(
      attribute(link, "href")?.getText(source),
      "{`/crm/click-map/${s.id}`}"
    );
    const condition = link.parent;
    assert.ok(ts.isBinaryExpression(condition));
    assert.equal(
      condition.left.getText(source),
      "(isPersonalQueue || profile.isPersonalMatchmaking)",
      "manual marking or current Click queue is sufficient; purchase not required"
    );
    assert.equal(
      condition.operatorToken.kind,
      ts.SyntaxKind.AmpersandAmpersandToken
    );
  }
  const expanded = descendants(
    queueSection,
    node =>
      ts.isJsxExpression(node) &&
      node.expression?.getText(source).startsWith("isExpanded &&") === true
  )[0];
  assert.ok(expanded, "on-demand full profile remains intact");
  assert.equal(
    queueLinks.filter(
      link => link.pos >= expanded.pos && link.end <= expanded.end
    ).length,
    1
  );
  assert.ok(
    queueLinks[0].end < expanded.pos,
    "card link is visible before expansion"
  );
});

test("map links provide 44px targets and stop card/profile propagation without data writes or bearer links", () => {
  assert.ok(
    mapAnchors.length >= 3,
    "general profile link is retained in addition to new queue links"
  );
  for (const link of mapAnchors) {
    const classes = attribute(link, "className");
    assert.ok(classes && ts.isStringLiteral(classes));
    assert.match(classes.text, /(?:^|\s)min-h-11(?:\s|$)/);
    const href = attribute(link, "href")?.getText(source) || "";
    assert.match(href, /^\{`\/crm\/click-map\/\$\{(?:s|single)\.id\}`\}$/);
    assert.doesNotMatch(href, /token|https?:|#|\?/i);
    const click = attribute(link, "onClick");
    assert.ok(
      click &&
        ts.isJsxExpression(click) &&
        click.expression &&
        ts.isArrowFunction(click.expression)
    );
    const calls = descendants(click, ts.isCallExpression).map(node =>
      node.getText(source)
    );
    assert.equal(calls.length, 1);
    assert.match(calls[0], /^\w+\.stopPropagation\(\)$/);
    assert.doesNotMatch(
      click.getText(source),
      /mutate|save|publish|fetch|createLink|send/i
    );
  }
});

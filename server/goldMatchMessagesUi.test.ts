import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import GoldMatchMessages, { goldPersonalContext, type GoldStaffMapData } from "../client/src/components/GoldMatchMessages";
import { emptyClickMap } from "../shared/clickMap";

const get = vi.hoisted(() => vi.fn());
vi.stubGlobal("React", React);
vi.mock("@/lib/trpc", () => ({ trpc: { clickMap: { get: { useQuery: (input: unknown, options: unknown) => {
  get(input, options); return { data: undefined, isPending: true, isFetching: false, isError: false };
} } } } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const a = { id: 700001, firstName: "אלון", isPersonalMatchmaking: true };
const b = { id: 700002, firstName: "דנה", isPersonalMatchmaking: false };
const map = (overrides: Partial<GoldStaffMapData> = {}): GoldStaffMapData => ({ profile: { id: a.id }, draft: { ...emptyClickMap(), phase: "after", relationship: "OWN_RELATIONSHIP", priorities: [{ title: "OWN_PRIORITY", detail: "own details", source: "said" }] }, published: { ...emptyClickMap(), phase: "after", relationship: "PUBLISHED_SELF", priorities: [{ title: "PUBLISHED_PRIORITY", detail: "self details", source: "said" }] }, revision: 2, publishedRevision: 2, ...overrides });

describe("Gold pair private map selection", () => {
  it("does not accept a map returned for another identity", () => expect(goldPersonalContext(map(), b.id)).toBeUndefined());
  it("does not claim a meeting when no map exists", () => expect(goldPersonalContext(undefined, a.id)).toBeUndefined());
  it("uses the current published map over an unpublished draft with the same revision", () => expect(goldPersonalContext(map(), a.id)?.relationship).toBe("PUBLISHED_SELF"));
  it("uses a newer staff draft rather than an old publication", () => expect(goldPersonalContext(map({ revision: 3 }), a.id)?.relationship).toBe("OWN_RELATIONSHIP"));
  it("applies owner section refinements only to their bound publication", () => {
    const data = map(); data.refinement = { baseRevision: 2, document: { ...data.draft, relationship: "REFINED_SELF" } };
    expect(goldPersonalContext(data, a.id)?.relationship).toBe("REFINED_SELF");
  });
  it("does not apply an old refinement to a new publication", () => {
    const data = map(); data.refinement = { baseRevision: 1, document: { ...data.draft, relationship: "OLD_PRIVATE" } };
    expect(goldPersonalContext(data, a.id)?.relationship).toBe("PUBLISHED_SELF");
  });
  it("does not use an owner refinement when there is a newer staff draft", () => {
    const data = map({ revision: 3 }); data.refinement = { baseRevision: 2, document: { ...data.draft, relationship: "OLD_PRIVATE" } };
    expect(goldPersonalContext(data, a.id)?.relationship).toBe("OWN_RELATIONSHIP");
  });
  it("does not add priorities or relationship from a before-meeting map", () => {
    expect(goldPersonalContext(map({ published: { ...emptyClickMap(), phase: "before", relationship: "BEFORE" } }), a.id)).toEqual({ phase: "before" });
  });
  it.each(["correction", "clarify"])("does not repeat a summary currently marked %s", status => {
    expect(goldPersonalContext(map({ response: { revision: 2, status } }), a.id)).toEqual({ phase: "after" });
  });
  it("does not treat a response to an old version as a correction to the current map", () => {
    expect(goldPersonalContext(map({ response: { revision: 1, status: "correction" } }), a.id)?.relationship).toBe("PUBLISHED_SELF");
  });
  it("excludes unresolved points instead of representing them as findings", () => {
    const data = map(); data.published!.priorities.push({ title: "OPEN", detail: "unknown", source: "open" });
    expect(goldPersonalContext(data, a.id)?.priorities?.map((p: { title: string }) => p.title)).toEqual(["PUBLISHED_PRIORITY"]);
  });
});

describe("Gold messages pair action", () => {
  it("renders one pair button for Click without loading the map while closed", () => {
    get.mockClear(); const html = renderToStaticMarkup(React.createElement(GoldMatchMessages, { personA: a, personB: b }));
    expect(html.match(/הודעות התאמת זהב/g)).toHaveLength(1);
    expect(html).toContain('data-gold-match-pair="700001:700002"');
    expect(get).toHaveBeenCalledTimes(2);
    for (const [, options] of get.mock.calls) expect(options.enabled).toBe(false);
    expect(html).not.toContain("wa.me");
    expect(html).not.toContain("textarea");
  });
  it("works when Click is person B", () => expect(renderToStaticMarkup(React.createElement(GoldMatchMessages, { personA: b, personB: a }))).toContain("הודעות התאמת זהב"));
  it("does not render for two regular profiles", () => expect(renderToStaticMarkup(React.createElement(GoldMatchMessages, { personA: b, personB: { ...b, id: 700003 } }))).toBe(""));
  it("does not render for identical identities", () => expect(renderToStaticMarkup(React.createElement(GoldMatchMessages, { personA: a, personB: a }))).toBe(""));
  it.each([0, -1, NaN, Infinity, 1.5])("does not render unsafe identity %s", id => expect(renderToStaticMarkup(React.createElement(GoldMatchMessages, { personA: { ...a, id }, personB: b }))).toBe(""));
  it.each(["false", "true", 1])("does not infer Click membership from truthy value %s", value => {
    expect(renderToStaticMarkup(React.createElement(GoldMatchMessages, { personA: { ...a, isPersonalMatchmaking: value as unknown as boolean }, personB: b }))).toBe("");
  });
  it("keeps a clearly visible accessible action when communication is blocked", () => {
    const html = renderToStaticMarkup(React.createElement(GoldMatchMessages, { personA: a, personB: b, communicationBlocked: true }));
    expect(html).toContain("הודעות התאמת זהב");
    expect(html).toContain("min-h-11");
    expect(html).toContain("bg-[#ffe27c]");
    expect(html).not.toContain("disabled");
    expect(html).not.toContain("wa.me");
  });
});

describe("CRM gold pair action placement", () => {
  const source = readFileSync(new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url), "utf8");
  const file = ts.createSourceFile("CRMMatchmaking.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const collect = <T extends ts.Node>(root: ts.Node, predicate: (node: ts.Node) => node is T): T[] => {
    const result: T[] = [];
    const walk = (node: ts.Node) => {
      if (predicate(node)) result.push(node);
      ts.forEachChild(node, walk);
    };
    walk(root);
    return result;
  };
  const components = (name: string) => collect(file, (node): node is ts.JsxSelfClosingElement => ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === name);
  const attribute = (node: ts.JsxSelfClosingElement | ts.JsxOpeningElement, name: string) => node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(file) === name)?.getText(file);
  const declaration = (name: string) => collect(file, (node): node is ts.VariableDeclaration => ts.isVariableDeclaration(node) && node.name.getText(file) === name)[0];
  const ancestor = (node: ts.Node, predicate: (parent: ts.Node) => boolean): ts.Node | undefined => {
    for (let parent = node.parent; parent; parent = parent.parent) if (predicate(parent)) return parent;
  };
  const taggedAction = (tag: string) => {
    const container = collect(file, (node): node is ts.JsxElement => ts.isJsxElement(node) && node.openingElement.attributes.properties.some(item => ts.isJsxAttribute(item) && item.name.getText(file) === tag))[0];
    expect(container, tag).toBeDefined();
    const actions = collect(container, (node): node is ts.JsxSelfClosingElement => ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === "GoldMatchMessages");
    expect(actions).toHaveLength(1);
    return { container, action: actions[0] };
  };

  it("exposes manual Gold for either workspace while clickWorkspace controls only its heading", () => {
    const { container, action } = taggedAction("data-manual-gold-actions");
    const gate = container.parent.getText(file);
    expect(gate).toContain("comparisonProfiles?.[0] && comparisonProfiles?.[1]");
    expect(gate).not.toMatch(/showGoldMessages|clickWorkspace|compatResult|canSendDirectly|isLoading/);
    expect(source).not.toContain("showGoldMessages");
    expect(source).toContain("clickWorkspace={clickWorkspace}");
    expect(source).toContain("{renderCompatibilityPanel(true)}");
    expect(source).toContain("{renderCompatibilityPanel(false)}");
    const tab = collect(file, (node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "CompatibilityCheckTab")[0];
    const references = collect(tab.body!, (node): node is ts.Identifier => ts.isIdentifier(node) && node.text === "clickWorkspace");
    expect(references).toHaveLength(1);
    expect(ancestor(references[0], node => ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === "h2")).toBeDefined();
    expect(attribute(action, "personA")).toContain("allSingles.find(single => single.id === comparisonProfiles[0]!.id)?.phone");
    expect(attribute(action, "personB")).toContain("allSingles.find(single => single.id === comparisonProfiles[1]!.id)?.phone");
    expect(attribute(action, "warnings")).toBe("warnings={compatibilityWarnings}");
  });
  it("keeps the pair button before the long comparison without coupling WhatsApp to sending", () => {
    const { action } = taggedAction("data-manual-gold-actions");
    expect(action.getStart(file)).toBeLessThan(source.indexOf("{/* Results */}", source.indexOf("function CompatibilityCheckTab(")));
    expect(attribute(action, "communicationBlocked")).toBeUndefined();
    for (const action of components("GoldMatchMessages")) expect(action.getText(file)).not.toMatch(/\.mutate\(/);
    expect(source).toContain("comparisonProfiles={[compatPersonA, compatPersonB].map(id =>");
  });
  it("resolves pair profiles and history from exact IDs without availability or Click-workspace gates", () => {
    const pair = declaration("renderGoldPairActions").getText(file);
    expect(pair).toContain("profileById.get(idA)");
    expect(pair).toContain("profileById.get(idB)");
    expect(pair).toContain("!personA || !personB");
    expect(pair).toContain("personA.isPersonalMatchmaking !== true && personB.isPersonalMatchmaking !== true");
    expect(pair).toContain("personA={asMatchProfile(personA)} personB={asMatchProfile(personB)} warnings={warnings} compact={compact}");
    expect(pair).not.toMatch(/available|isPersonalQueue|embedded|clickWorkspace|\.mutate\(/);
    const history = declaration("renderGoldHistoryActions").getText(file);
    expect(history).toContain("typedMatches.find(item => item.id === matchId)");
    expect(history).toContain("renderGoldPairActions(match.singleAId, match.singleBId)");
    expect(source).toContain("renderGoldHistoryActions(history.matchId)");
    expect(source).toContain("renderGoldHistoryActions(h.matchId)");
    expect(source).toContain("renderHistoryActions={renderGoldHistoryActions}");
    expect(declaration("asMatchProfile").getText(file)).toContain("...single");
    expect(declaration("comparisonProfile").getText(file)).toContain("profileById.get(person.id)");
  });
  it("wires advanced search and top candidates independently of pair inspection or details opening", () => {
    expect(source).toContain("{filterCompatTarget && renderGoldPairActions(filterCompatTarget, single.id, compatibilityWarnings)}");
    expect(source).toContain("data-top-match-gold-actions>{renderGoldPairActions(single.id, m.opponent?.id, m.warnings)}");
    expect(source).toContain("renderGoldPairActions(s.id, clickCandidateProfile.candidateId)");
    const calls = collect(file, (node): node is ts.CallExpression => ts.isCallExpression(node) && node.expression.getText(file) === "renderGoldPairActions");
    const advanced = calls.find(call => call.arguments[0]?.getText(file) === "filterCompatTarget" && call.arguments[1]?.getText(file) === "single.id")!;
    expect(advanced).toBeDefined();
    expect(advanced.parent.getText(file)).not.toMatch(/embedded|isPersonalMatchmaking|available|isExpanded|onClick/);
  });
  it("keeps Gold outside expanded content in the common match renderer used by every subtab", () => {
    const { container, action } = taggedAction("data-existing-match-gold-actions");
    for (const [prop, index] of [["personA", 0], ["personB", 1]] as const) {
      const binding = action.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(file) === prop) as ts.JsxAttribute;
      expect(ts.isJsxExpression(binding.initializer!)).toBe(true);
      const expression = (binding.initializer as ts.JsxExpression).expression!;
      const profile = ts.isIdentifier(expression) ? declaration(expression.text).initializer! : expression;
      expect(ts.isCallExpression(profile)).toBe(true);
      expect((profile as ts.CallExpression).expression.getText(file)).toBe("comparisonProfile");
      expect((profile as ts.CallExpression).arguments[0].getText(file)).toBe(`persons[${index}]`);
    }
    expect(container.parent.getText(file)).toContain("isPersonalMatchmaking === true");
    expect(attribute(action, "compact")).toBe("compact");
    const list = ancestor(container, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === "ProgressiveList") as ts.JsxElement;
    expect(list).toBeDefined();
    expect(attribute(list.openingElement, "items")).toBe("items={filteredMatchesBySubTab[matchSubTab]}");
    for (const tab of ["pending", "proposed", "unsuccessful", "mutual_yes", "followup", "click_gold"]) expect(declaration("filteredMatchesBySubTab").getText(file)).toContain(`${tab}:`);
    expect(container.getStart(file)).toBeLessThan(source.indexOf("{/* Expanded content */}", list.getStart(file)));
    expect(ancestor(container, node => ts.isBinaryExpression(node) && /isExpanded|isClickGold|available/.test(node.left.getText(file)))).toBeUndefined();
  });
  it("passes owner-A/candidate-B Gold callbacks to candidate, recommendation and sent children", () => {
    for (const name of ["PersonalMatchmakingCandidates", "ClickSystemRecommendations", "ClickSentMatches"]) {
      const children = components(name);
      expect(children.length).toBeGreaterThan(0);
      for (const child of children) {
        expect(attribute(child, "singleId")).toBe("singleId={s.id}");
        expect(attribute(child, "renderGoldActions")).toBe("renderGoldActions={candidateId => renderGoldPairActions(s.id, candidateId)}");
      }
    }
    expect(components("PersonalMatchmakingCandidates").map(child => attribute(child, "embeddedTab"))).toEqual(expect.arrayContaining([undefined, 'embeddedTab="archived"', 'embeddedTab="offered"']));
    for (const [name, call] of [["PersonalMatchmakingCandidates", "renderGoldActions?.(row.candidateSingleId)"], ["ClickSystemRecommendations", "renderGoldActions?.(item.candidateSingleId)"], ["ClickSentMatches", "renderGoldActions?.(candidateId)"]]) {
      const childSource = readFileSync(new URL(`../client/src/components/${name}.tsx`, import.meta.url), "utf8");
      const childFile = ts.createSourceFile(`${name}.tsx`, childSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const callback = collect(childFile, (node): node is ts.CallExpression => ts.isCallExpression(node) && node.getText(childFile) === call)[0];
      expect(callback, name).toBeDefined();
      expect(ts.isJsxExpression(callback.parent)).toBe(true);
      expect(ts.isJsxElement(callback.parent.parent)).toBe(true);
      expect(ancestor(callback, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(childFile) === "details")).toBeUndefined();
    }
  });
  it("passes history actions to both ordinary and compact history cards, outside their details", () => {
    const historySource = readFileSync(new URL("../client/src/components/WaitingMemberProfile.tsx", import.meta.url), "utf8");
    expect(historySource).toContain("compact={profile.isPersonalMatchmaking === true} actions={renderHistoryActions?.(item.matchId)}");
    expect(historySource.match(/\{actions && <div className="mt-2 flex flex-wrap gap-2">\{actions\}<\/div>\}/g)).toHaveLength(2);
  });
  it("retains Click-only map, share and service mounting without coupling Gold to that boundary", () => {
    for (const child of [...components("ClickMapQuickShare"), ...components("ClickServiceDetails"), ...components("ClickProfileWorkspace")]) {
      expect(ancestor(child, node => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && node.left.getText(file) === "isPersonalQueue"), child.tagName.getText(file)).toBeDefined();
    }
    expect(source).toContain("{isPersonalQueue && <a href={clickMapEditorHref(clickNavigationContext(s.id))}");
  });
  it("does not mount maps or notebooks in ordinary profile actions", () => {
    const start = source.indexOf("data-profile-card-actions=");
    const end = source.indexOf("{/* Expanded", start);
    const actions = source.slice(start, end > start ? end : start + 9000);
    expect(actions).toContain("ClickPotentialToMember");
    expect(actions).not.toContain("ClickMapQuickShare");
    expect(source).not.toContain('key={`profile-click-share-');
    expect(source).not.toContain('key={`click-candidates-${single.id}`}');
  });
  it("opens a recommendation inside the Click tab and never gives generated results saved-send authority", () => {
    const start = source.indexOf("const openClickRecommendationPair =");
    const end = source.indexOf("// Prefill", start);
    const body = source.slice(start, end > start ? end : start + 2300);
    expect(body).toContain('setActiveTab("unmatched")');
    expect(body).toContain('setUnmatchedView("personalMatchmaking")');
    expect(body).not.toContain('setActiveTab("compatibility")');
    expect(body).toContain("prepareForSend && !recommendation.generated");
  });
  it("retains current-pair and availability gates for actual server dispatch", () => {
    expect(source).toContain("!matchIndexReady || !isCurrentManualPreview(displayedCompatResult)");
    expect(source).toContain("matchesClickRecommendationPair(pendingClickRecommendation, compatPersonA, compatPersonB)");
    expect(source).toContain("createAndSendMatch.mutate");
  });
  it("keeps manual WhatsApp links active with an explicit recipient review instead of send-state blocking", () => {
    const gold = readFileSync(new URL("../client/src/components/GoldMatchMessages.tsx", import.meta.url), "utf8");
    expect(gold).toContain("const disabled = !message.trim() || !url;");
    expect(gold).not.toContain("!reviewed || communicationBlocked");
    expect(gold.indexOf("checked={reviewed}")).toBeLessThan(gold.indexOf('grid min-w-0 grid-cols-1'));
    expect(gold).toContain("window.confirm");
    expect(gold).toContain('referrerPolicy="no-referrer"');
  });
});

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
  const actions: ts.JsxSelfClosingElement[] = [];
  const walk = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === "GoldMatchMessages") actions.push(node);
    ts.forEachChild(node, walk);
  };
  walk(file);
  it("centralizes the only Gold component behind the explicit Click workspace prop", () => {
    expect(actions).toHaveLength(1);
    expect(source).toContain("{showGoldMessages && comparisonProfiles?.[0]");
    expect(source).toContain("showGoldMessages={clickWorkspace}");
    expect(source).toContain("{renderCompatibilityPanel(true)}");
    expect(source).toContain("{renderCompatibilityPanel(false)}");
  });
  it("keeps the pair button before the long comparison without coupling WhatsApp to sending", () => {
    expect(actions[0].getStart(file)).toBeLessThan(source.indexOf("{/* Results */}", source.indexOf("function CompatibilityCheckTab(")));
    expect(actions[0].getText(file)).not.toContain("communicationBlocked");
    expect(actions[0].getText(file)).not.toMatch(/\.mutate\(/);
    expect(source).toContain("comparisonProfiles={[compatPersonA, compatPersonB].map(id =>");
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

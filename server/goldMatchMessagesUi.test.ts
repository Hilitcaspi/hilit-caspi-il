import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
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
});

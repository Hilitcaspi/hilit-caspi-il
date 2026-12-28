import { readFileSync } from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { isAdvancedMatchCandidate, type AdvancedMatchExclusions } from "../shared/advancedMatchCandidates";
import { getAdvancedMatchFilterDefaults } from "../shared/advancedMatchFilterDefaults";
import { matchesAdvancedMatchSearchFilters } from "../shared/advancedMatchSearchFilters";
import { ISRAELI_SEARCH_REGIONS, type IsraeliSearchRegion } from "../shared/israeliSearchRegions";
import { filterProfilesByName } from "../shared/profileNameSearch";

// Read the page as inert source. Compile only local pure expressions/callbacks:
// never import the CRM page, auth, transport, routers, database or send providers.
const crm = readFileSync(new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("CRMMatchmaking.tsx", crm, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

function findNode<T extends ts.Node>(root: ts.Node, predicate: (node: ts.Node) => node is T): T {
  let found: T | undefined;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (predicate(node)) found = node;
    else ts.forEachChild(node, visit);
  };
  visit(root);
  if (!found) throw new Error("Expected CRM AST node is missing");
  return found;
}

function variable(name: string, root: ts.Node = source): ts.VariableDeclaration {
  return findNode(root, (node): node is ts.VariableDeclaration =>
    ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name);
}

function initializer(name: string, root: ts.Node = source): ts.Expression {
  const result = variable(name, root).initializer;
  if (!result) throw new Error(`Missing initializer for ${name}`);
  return result;
}

function evaluate<T>(node: ts.Node, scope: Record<string, unknown> = {}): T {
  const compiled = ts.transpileModule(`const extracted = (${node.getText(source)});`, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function(...Object.keys(scope), `${compiled}\nreturn extracted;`)(...Object.values(scope)) as T;
}

function attribute(node: ts.JsxSelfClosingElement | ts.JsxOpeningElement, name: string): ts.JsxAttribute | undefined {
  return node.attributes.properties.find((attr): attr is ts.JsxAttribute =>
    ts.isJsxAttribute(attr) && attr.name.getText(source) === name);
}

function attributeExpression(node: ts.JsxSelfClosingElement | ts.JsxOpeningElement, name: string): ts.Expression {
  const value = attribute(node, name)?.initializer;
  if (!value || !ts.isJsxExpression(value) || !value.expression) throw new Error(`Missing ${name} expression`);
  return value.expression;
}

const advancedRenderer = initializer("renderAdvancedSearch");
const candidateFilter = initializer("eligibleFilterResults", advancedRenderer);
const rawNameFilter = initializer("filteredResultsRaw", advancedRenderer);
const clearButton = findNode(advancedRenderer, (node): node is ts.JsxElement =>
  ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "button"
  && node.children.some(child => ts.isJsxText(child) && child.text.trim() === "נקה הכל"));
const shabbatInput = findNode(advancedRenderer, (node): node is ts.JsxSelfClosingElement =>
  ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === "input"
  && attribute(node, "id")?.initializer?.getText(source) === '"advanced-filter-shabbat"');
const shabbatContainer = shabbatInput.parent.parent as ts.JsxElement;
const regionFieldset = findNode(advancedRenderer, (node): node is ts.JsxElement =>
  ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "fieldset"
  && node.children.some(child => ts.isJsxElement(child)
    && child.openingElement.tagName.getText(source) === "legend"
    && child.children.some(text => ts.isJsxText(text) && text.text.trim() === "אזורי מגורים")));

function stateInitializer(name: string): ts.Expression {
  const declaration = findNode(source, (node): node is ts.VariableDeclaration =>
    ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name)
    && node.name.elements.some(element => ts.isBindingElement(element)
      && ts.isIdentifier(element.name) && element.name.text === name));
  if (!declaration.initializer || !ts.isCallExpression(declaration.initializer)) throw new Error(`Missing hook for ${name}`);
  expect(declaration.initializer.expression.getText(source)).toBe("useState");
  return declaration.initializer.arguments[0];
}

const emptyFilters = {
  filterGender: "", filterMinAge: "", filterMaxAge: "", filterCity: "", filterReligiosity: "",
  filterDna: "", filterName: "", filterMinHeight: "", filterMaxHeight: "", filterMaritalStatus: "",
  filterWantsKids: "", filterHasKids: "", filterShabbatOnly: false, filterRegions: [] as IsraeliSearchRegion[],
};
const emptyExclusions: AdvancedMatchExclusions = { unavailableIds: new Set(), previousPartnerIds: new Set() };
const candidate = (id: number, overrides: Record<string, unknown> = {}) => ({
  id, firstName: "Synthetic", lastName: `Member${id}`, isActive: true, isSeed: false,
  city: "תל אביב", shomerShabbat: true, gender: "female", age: 35, height: 170,
  religiosity: "traditional", dnaType: "A", maritalStatus: "single", wantsKids: "yes", hasKids: false,
  ...overrides,
});

function runCandidateFilter(profiles: ReturnType<typeof candidate>[], overrides: Record<string, unknown> = {}) {
  const scope = {
    ...emptyFilters, allSinglesForFilter: profiles, advancedExclusions: emptyExclusions,
    filterCompatTarget: null, freshFilterCompatResult: {}, isAdvancedMatchCandidate,
    matchesAdvancedMatchSearchFilters, ...overrides,
  };
  const eligible = evaluate<ReturnType<typeof candidate>[]>(candidateFilter, scope);
  return evaluate<ReturnType<typeof candidate>[]>(rawNameFilter, {
    eligibleFilterResults: eligible, filterName: scope.filterName, filterProfilesByName,
  });
}

describe("CRM advanced candidate callback behavior (synthetic data only)", () => {
  it("preserves missing/foreign city and missing observance when both new filters are off", () => {
    const profiles = [candidate(1), candidate(2, { city: null, shomerShabbat: undefined }),
      candidate(3, { city: "London", shomerShabbat: null }), candidate(4, { shomerShabbat: false })];
    expect(runCandidateFilter(profiles)).toEqual(profiles);
  });

  it("uses OR within selected regions and AND with Shabbat and explicit city", () => {
    const profiles = [candidate(1), candidate(2, { city: "חיפה" }), candidate(3, { city: "אשדוד" }),
      candidate(4, { shomerShabbat: false }), candidate(5, { city: "ירושלים", shomerShabbat: null }),
      candidate(6, { city: "London" }), candidate(7, { city: "Unknown תל אביב" })];
    expect(runCandidateFilter(profiles, { filterRegions: ["north", "center"] }).map(profile => profile.id))
      .toEqual([1, 2, 4, 5]);
    expect(runCandidateFilter(profiles, { filterRegions: ["north", "center"], filterShabbatOnly: true })
      .map(profile => profile.id)).toEqual([1, 2]);
    expect(runCandidateFilter(profiles, { filterRegions: ["north", "center"], filterShabbatOnly: true, filterCity: "תל אביב" })
      .map(profile => profile.id)).toEqual([1]);
    expect(runCandidateFilter(profiles, { filterRegions: ["south"], filterCity: "תל אביב" })).toEqual([]);
  });

  it("keeps none/all region selection observably different through the actual CRM callback", () => {
    const profiles = [candidate(1, { city: "חיפה" }), candidate(2), candidate(3, { city: "אשדוד" }),
      candidate(4, { city: "Atlantis" }), candidate(5, { city: null })];
    expect(runCandidateFilter(profiles)).toEqual(profiles);
    expect(runCandidateFilter(profiles, { filterRegions: ["north", "center", "south"] })).toEqual(profiles.slice(0, 3));
  });

  it("cannot reintroduce inactive, seed, self, unavailable, previously sent or already-scored-as-sent candidates", () => {
    const profiles = [candidate(1), candidate(2, { isActive: false }), candidate(3, { isSeed: true }),
      candidate(4), candidate(5), candidate(6), candidate(7)];
    const advancedExclusions = { unavailableIds: new Set([5]), previousPartnerIds: new Set([6]) };
    for (const newFilters of [{}, { filterShabbatOnly: true, filterRegions: ["center"] }]) {
      expect(runCandidateFilter(profiles, {
        ...newFilters, advancedExclusions, filterCompatTarget: 4,
        freshFilterCompatResult: { 7: { alreadySent: true } },
      }).map(profile => profile.id)).toEqual([1]);
    }
  });

  it.each([
    ["filterGender", "male"], ["filterMinAge", "36"], ["filterMaxAge", "34"],
    ["filterCity", "ירושלים"], ["filterReligiosity", "religious"], ["filterDna", "B"],
    ["filterMinHeight", "171"], ["filterMaxHeight", "169"], ["filterMaritalStatus", "divorced"],
    ["filterWantsKids", "no"], ["filterHasKids", "yes"], ["filterName", "NoSuchSyntheticPerson"],
  ])("retains the pre-existing %s gate even when both new gates match", (name, value) => {
    expect(runCandidateFilter([candidate(1)], { filterShabbatOnly: true, filterRegions: ["center"] })).toHaveLength(1);
    expect(runCandidateFilter([candidate(1)], { filterShabbatOnly: true, filterRegions: ["center"], [name]: value })).toEqual([]);
  });

  it("retains legacy children aliases and both yes/no children gates", () => {
    const legacy = candidate(1, { wantsKids: undefined, wantsChildren: "yes", hasKids: undefined, hasChildren: true });
    expect(runCandidateFilter([legacy], { filterWantsKids: "yes", filterHasKids: "yes" })).toEqual([legacy]);
    expect(runCandidateFilter([legacy], { filterHasKids: "no" })).toEqual([]);
    expect(runCandidateFilter([candidate(2)], { filterHasKids: "no" })).toHaveLength(1);
  });

  it("still rejects absent height when a height bound is supplied", () => {
    for (const height of [null, undefined, 0]) {
      for (const range of [{ filterMinHeight: "150" }, { filterMaxHeight: "190" }]) {
        expect(runCandidateFilter([candidate(1, { height })], range)).toEqual([]);
      }
    }
  });

  it("does not infer observance from the existing religiosity filter", () => {
    const religious = candidate(1, { religiosity: "religious", shomerShabbat: null });
    expect(runCandidateFilter([religious], { filterReligiosity: "religious" })).toEqual([religious]);
    expect(runCandidateFilter([religious], { filterReligiosity: "religious", filterShabbatOnly: true })).toEqual([]);
  });
});

type Element = React.ReactElement<Record<string, unknown>>;
function elements(tree: React.ReactNode, type: string): Element[] {
  const found: Element[] = [];
  const visit = (child: React.ReactNode) => {
    if (Array.isArray(child)) child.forEach(visit);
    else if (React.isValidElement<Record<string, unknown>>(child)) {
      if (child.type === type) found.push(child);
      visit(child.props.children as React.ReactNode);
    }
  };
  visit(tree);
  return found;
}

describe("isolated advanced filter controls and their real onChange callbacks", () => {
  it("starts with unchecked Shabbat and an empty typed region multiselect", () => {
    expect(evaluate(stateInitializer("filterShabbatOnly"))).toBe(false);
    expect(evaluate(stateInitializer("filterRegions"))).toEqual([]);
    expect(evaluate(stateInitializer("filterCity"))).toBe("");
  });

  it("renders a labeled native Shabbat checkbox and passes actual checked state to its setter", () => {
    const setFilterShabbatOnly = vi.fn();
    const tree = evaluate<Element>(shabbatContainer, { React, filterShabbatOnly: false, setFilterShabbatOnly });
    const html = renderToStaticMarkup(tree);
    expect(html).toContain("שמירת שבת");
    expect(html).toContain('for="advanced-filter-shabbat"');
    expect(html).toContain("שומרי שבת בלבד");
    const input = elements(tree, "input")[0];
    expect(input.props).toMatchObject({ id: "advanced-filter-shabbat", type: "checkbox", checked: false });
    const onChange = input.props.onChange as (event: { target: { checked: boolean } }) => void;
    onChange({ target: { checked: true } });
    onChange({ target: { checked: false } });
    expect(setFilterShabbatOnly.mock.calls).toEqual([[true], [false]]);
    const checked = evaluate<Element>(shabbatContainer, { React, filterShabbatOnly: true, setFilterShabbatOnly });
    expect(elements(checked, "input")[0].props.checked).toBe(true);
  });

  it("renders exactly three labeled checkbox choices in an accessible region fieldset", () => {
    const tree = evaluate<Element>(regionFieldset, {
      React, ISRAELI_SEARCH_REGIONS, filterRegions: [], setFilterRegions: vi.fn(),
    });
    expect(tree.type).toBe("fieldset");
    expect(elements(tree, "legend")).toHaveLength(1);
    expect(elements(tree, "legend")[0].props.children).toBe("אזורי מגורים");
    const labels = elements(tree, "label");
    expect(labels).toHaveLength(3);
    expect(elements(tree, "input").map(input => input.props.type)).toEqual(["checkbox", "checkbox", "checkbox"]);
    for (const [index, region] of ISRAELI_SEARCH_REGIONS.entries()) {
      expect(elements(labels[index], "input")).toHaveLength(1);
      expect(renderToStaticMarkup(labels[index])).toContain(region.label);
    }
    const describedBy = tree.props["aria-describedby"];
    expect(elements(tree, "p").some(paragraph => paragraph.props.id === describedBy)).toBe(true);
  });

  it("adds/removes independent regions without changing Shabbat or free-text city", () => {
    let regions: IsraeliSearchRegion[] = [];
    const initialEmpty = regions;
    const unrelated = { filterShabbatOnly: true, filterCity: "תל אביב" };
    const setFilterRegions = vi.fn((next: IsraeliSearchRegion[] | ((previous: IsraeliSearchRegion[]) => IsraeliSearchRegion[])) => {
      regions = typeof next === "function" ? next(regions) : next;
    });
    const render = () => evaluate<Element>(regionFieldset, { React, ISRAELI_SEARCH_REGIONS, filterRegions: regions, setFilterRegions, ...unrelated });
    const toggle = (id: IsraeliSearchRegion) => {
      const index = ISRAELI_SEARCH_REGIONS.findIndex(region => region.id === id);
      const input = elements(render(), "input")[index];
      (input.props.onChange as () => void)();
    };
    toggle("center");
    const firstSelection = regions;
    toggle("north");
    expect(regions).toEqual(["center", "north"]);
    expect(elements(render(), "input").map(input => input.props.checked)).toEqual([true, true, false]);
    toggle("south");
    expect(new Set(regions)).toEqual(new Set(["north", "center", "south"]));
    toggle("center");
    expect(regions).toEqual(["north", "south"]);
    toggle("north"); toggle("south");
    expect(regions).toEqual([]);
    expect(initialEmpty).toEqual([]);
    expect(firstSelection).toEqual(["center"]);
    expect(unrelated).toEqual({ filterShabbatOnly: true, filterCity: "תל אביב" });
  });
});

function resetHarness(embedded: boolean) {
  const state: Record<string, unknown> = {
    ...Object.fromEntries(Object.keys(emptyFilters).map(key => [key, key === "filterRegions" ? ["north", "south"] : "stale"])),
    filterShabbatOnly: true, filterVisibleLimit: 100, filterCompatTarget: 42,
    filterCompatSearch: "Synthetic Target", filterCompatResult: { 9: { score: 88 } }, batchProgress: { done: 1 },
  };
  const scope: Record<string, unknown> = {
    embedded, getAdvancedMatchFilterDefaults, batchGeneration: { current: 7 }, filterTargetRef: { current: 42 },
    waitingReturnPosition: { current: null }, window: { scrollY: 123, scrollTo: vi.fn() },
    activeTab: "unmatched", unmatchedView: "over14",
  };
  const setters: Record<string, ReturnType<typeof vi.fn>> = {};
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^set[A-Z]/.test(node.expression.text)) {
      const name = node.expression.text;
      if (!setters[name]) {
        const key = name[3].toLowerCase() + name.slice(4);
        setters[name] = vi.fn((value: unknown) => { state[key] = value; });
        scope[name] = setters[name];
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  scope.applyPreferredSearchFilters = evaluate(initializer("applyPreferredSearchFilters"), scope);
  return { state, scope, setters };
}

describe("actual advanced-search reset callbacks and pagination dependencies", () => {
  it.each([false, true])("clear-all removes both new filters and all other display filters, embedded=%s", embedded => {
    const { state, scope, setters } = resetHarness(embedded);
    evaluate<() => void>(attributeExpression(clearButton.openingElement, "onClick"), scope)();
    expect(state).toMatchObject(emptyFilters);
    expect(state.filterVisibleLimit).toBe(10);
    expect(state.filterCompatResult).toEqual({});
    expect(state.batchProgress).toBeNull();
    expect(scope.batchGeneration).toEqual({ current: 8 });
    if (embedded) {
      expect(state.filterCompatTarget).toBe(42);
      expect(state.filterCompatSearch).toBe("Synthetic Target");
      expect(setters.setFilterCompatTarget).not.toHaveBeenCalled();
    } else {
      expect(state.filterCompatTarget).toBeNull();
      expect(state.filterCompatSearch).toBe("");
    }
  });

  it("opening from the waiting queue resets stale new filters but retains original preference-derived defaults", () => {
    const { state, scope } = resetHarness(false);
    const profile = Object.freeze({ id: 101, firstName: "Synthetic", lastName: "Target", seekingGender: "female",
      minAgePreference: 30, maxAgePreference: 40, minHeightPreference: 165,
      city: "חיפה", religiosity: "religious", shomerShabbat: true });
    evaluate<(single: typeof profile) => void>(initializer("openAdvancedForUnmatched"), scope)(profile);
    expect(state).toMatchObject({
      ...emptyFilters, filterGender: "female", filterMinAge: "28", filterMaxAge: "42", filterMinHeight: "165",
      filterCompatTarget: 101, filterCompatSearch: "Synthetic Target", filterVisibleLimit: 10,
      filterCompatResult: {}, filterCompatDropdown: false, waitingSearchOriginId: 101, activeTab: "filter_search",
    });
    expect(scope.filterTargetRef).toEqual({ current: 101 });
    expect(scope.waitingReturnPosition).toEqual({ current: { memberId: 101, scrollY: 123 } });
    expect(profile.shomerShabbat).toBe(true);
    expect(profile.city).toBe("חיפה");
  });

  it("changing target defaults alone does not infer or overwrite the new display filters", () => {
    const { state, scope, setters } = resetHarness(false);
    evaluate<(single: Record<string, unknown>) => void>(initializer("applyPreferredSearchFilters"), scope)({
      seekingGender: "male", minAgePreference: 25, maxAgePreference: 35, minHeightPreference: 160,
      shomerShabbat: false, city: "אשדוד", religiosity: "secular",
    });
    expect(state).toMatchObject({ filterGender: "male", filterMinAge: "23", filterMaxAge: "37", filterMinHeight: "160",
      filterShabbatOnly: true, filterRegions: ["north", "south"] });
    expect(setters.setFilterShabbatOnly).not.toHaveBeenCalled();
    expect(setters.setFilterRegions).not.toHaveBeenCalled();
  });

  it("resets the result window when either new state changes, keeping all prior filter dependencies", () => {
    const effect = findNode(source, (node): node is ts.CallExpression =>
      ts.isCallExpression(node) && node.expression.getText(source) === "useEffect"
      && node.arguments[0]?.getText(source).includes("setFilterVisibleLimit(10)"));
    const dependencies = effect.arguments[1];
    if (!dependencies || !ts.isArrayLiteralExpression(dependencies)) throw new Error("Missing pagination dependency list");
    const names = dependencies.elements.map(element => element.getText(source));
    for (const name of ["filterCompatTarget", ...Object.keys(emptyFilters)]) expect(names).toContain(name);
    const before = { ...emptyFilters, filterCompatTarget: 101 };
    const previous = evaluate<unknown[]>(dependencies, before);
    for (const change of [{ filterShabbatOnly: true }, { filterRegions: ["north"] }]) {
      const next = evaluate<unknown[]>(dependencies, { ...before, ...change });
      expect(next.some((value, index) => !Object.is(value, previous[index]))).toBe(true);
      const setFilterVisibleLimit = vi.fn();
      evaluate<() => void>(effect.arguments[0], { setFilterVisibleLimit })();
      expect(setFilterVisibleLimit).toHaveBeenCalledTimes(1);
      expect(setFilterVisibleLimit).toHaveBeenCalledWith(10);
    }
  });
});

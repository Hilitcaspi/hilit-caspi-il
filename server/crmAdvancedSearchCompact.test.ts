import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import PersonalMatchmakingBadge from "../client/src/components/PersonalMatchmakingBadge";
import ProfileStaffMarkers from "../client/src/components/ProfileStaffMarkers";
import { getAdvancedMatchFilterDefaults } from "../shared/advancedMatchFilterDefaults";
import { ISRAELI_SEARCH_REGIONS } from "../shared/israeliSearchRegions";
import { filterProfilesByName, getProfileNameSuggestions } from "../shared/profileNameSearch";

// Compile only inert page AST nodes with synthetic state. No page/transport,
// router, database, provider, send/create mutation or browser is imported/run.
const text = readFileSync(new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("CRMMatchmaking.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function find<T extends ts.Node>(root: ts.Node, predicate: (node: ts.Node) => node is T): T {
  let found: T | undefined;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (predicate(node)) found = node;
    else ts.forEachChild(node, visit);
  };
  visit(root);
  if (!found) throw new Error("Required CRM AST node missing");
  return found;
}
function initializer(name: string): ts.Expression {
  const node = find(source, (node): node is ts.VariableDeclaration => ts.isVariableDeclaration(node)
    && ts.isIdentifier(node.name) && node.name.text === name);
  if (!node.initializer) throw new Error(`Missing ${name} initializer`);
  return node.initializer;
}
function evaluate<T>(node: ts.Node, scope: Record<string, unknown> = {}): T {
  const compiled = ts.transpileModule(`const extracted = (${node.getText(source)}); extracted;`, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return runInNewContext(`(() => { ${compiled} return extracted; })()`, scope, { timeout: 1000 }) as T;
}
function attribute(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) {
  return node.attributes.properties.find((attr): attr is ts.JsxAttribute => ts.isJsxAttribute(attr)
    && attr.name.getText(source) === name);
}
function expression(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string): ts.Expression {
  const value = attribute(node, name)?.initializer;
  if (!value || !ts.isJsxExpression(value) || !value.expression) throw new Error(`Missing ${name}`);
  return value.expression;
}
type Element = React.ReactElement<Record<string, any>>;
function elements(tree: React.ReactNode, type?: string): Element[] {
  const output: Element[] = [];
  const visit = (child: React.ReactNode) => {
    if (Array.isArray(child)) child.forEach(visit);
    else if (React.isValidElement<Record<string, any>>(child)) {
      if (!type || child.type === type) output.push(child);
      visit(child.props.children);
    }
  };
  visit(tree);
  return output;
}
const icon = () => React.createElement("span", { "aria-hidden": true });
const emptyFilters = {
  filterName: "", filterGender: "", filterMinAge: "", filterMaxAge: "", filterCity: "",
  filterReligiosity: "", filterDna: "", filterMinHeight: "", filterMaxHeight: "",
  filterMaritalStatus: "", filterWantsKids: "", filterHasKids: "", filterShabbatOnly: false, filterRegions: [],
};
function harness(initial: Record<string, any> = {}) {
  const state: Record<string, any> = {
    ...emptyFilters, filterCompatTarget: null, filterCompatSearch: "", filterCompatDropdown: false,
    filterVisibleLimit: 10, compatPersonA: null, compatPersonB: null, compatSearchA: "", compatSearchB: "",
    compatDropdownA: false, compatDropdownB: false, compatResult: null, compatNarrativeLoading: false,
    activeTab: "compatibility", ...initial,
  };
  const scope: Record<string, any> = {
    React, PersonalMatchmakingBadge, ProfileStaffMarkers: () => null, profileStaffSurface: () => "bg-white",
    Search: icon, X: icon, ChevronDown: icon, CheckCircle: icon, RefreshCw: icon, Zap: icon,
    toast: { error: vi.fn() }, matchIndexReady: true, typedSingles: [], freshFilterCompatResult: {},
    filterTargetProfile: undefined, waitingSearchOriginId: null, batchProgress: null,
    filterProfilesByName, getProfileNameSuggestions, ISRAELI_SEARCH_REGIONS,
    advancedExclusions: { unavailableIds: new Set(), previousPartnerIds: new Set() },
    getAdvancedMatchFilterDefaults, checkCompatForFilter: { isPending: false },
    manualPreviewGeneration: { current: 0 }, scoringInputsRevision: { current: 0 },
    scoringInputsSignature: "synthetic-revision", manualPairRef: { current: { idA: state.compatPersonA, idB: state.compatPersonB } },
    compatInitialSource: { current: null }, compatPairEdited: { current: false },
    batchGeneration: { current: 0 }, filterTargetRef: { current: state.filterCompatTarget },
    loading: false, user: { role: "admin" }, selectedSingle: null, allSinglesForCompat: [],
  };
  for (const name of ["RELIGIOSITY_LABELS", "DNA_LABELS", "MARITAL_LABELS"]) scope[name] = evaluate(initializer(name));
  for (const key of Object.keys(state)) Object.defineProperty(scope, key, { enumerable: true, get: () => state[key] });
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^set[A-Z]/.test(node.expression.text)) {
      const setter = node.expression.text;
      if (!(setter in scope)) {
        const key = setter[3].toLowerCase() + setter.slice(4);
        scope[setter] = vi.fn((next: any) => { state[key] = typeof next === "function" ? next(state[key]) : next; });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  scope.applyPreferredSearchFilters = evaluate(initializer("applyPreferredSearchFilters"), scope);
  scope.closeWaitingSearch = evaluate(initializer("closeWaitingSearch"), scope);
  return { state, scope };
}
function advancedTree(scope: Record<string, any>, embedded = false) {
  return evaluate<(embedded?: boolean) => Element>(initializer("renderAdvancedSearch"), scope)(embedded);
}
const selectorNode = find(source, (node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node)
  && node.name?.text === "PersonSelector");
const prefillEffect = find(source, (node): node is ts.CallExpression => ts.isCallExpression(node)
  && node.expression.getText(source) === "useEffect"
  && node.arguments[0]?.getText(source).includes("// A November queue link may nominate only person A."));
const profile = (id: number, personal = false) => ({ id, firstName: `Synthetic${id}`, lastName: "Person", isPersonalMatchmaking: personal });
function picker(scope: Record<string, any>, side: "A" | "B", profiles: ReturnType<typeof profile>[]) {
  return evaluate<(props: Record<string, any>) => Element>(selectorNode, scope)({
    label: side === "A" ? "אדם א׳" : "אדם ב׳", selectorId: `compat-person-${side.toLowerCase()}`,
    allSingles: profiles, selectedId: scope[`compatPerson${side}`], excludedId: scope[`compatPerson${side === "A" ? "B" : "A"}`],
    onSelect: evaluate(initializer(`selectCompatPerson${side}`), scope),
    search: scope[`compatSearch${side}`], setSearch: scope[`setCompatSearch${side}`],
    dropdownOpen: scope[`compatDropdown${side}`], setDropdownOpen: scope[`setCompatDropdown${side}`],
  });
}

describe("compact advanced search uses the real form callbacks", () => {
  it.each([false, true])("groups narrow age/height bounds without separate grid rows, embedded=%s", embedded => {
    const { scope } = harness();
    const tree = advancedTree(scope, embedded);
    const panel = elements(tree, "div").find(element => "data-advanced-search-compact" in element.props)!;
    const grid = elements(panel, "div").find(element => String(element.props.className).startsWith("grid "))!;
    expect(grid.props.className).toContain("grid-cols-2 lg:grid-cols-4");
    expect(grid.props.className).toContain("items-start gap-x-2 gap-y-2");
    expect(grid.props.className).not.toMatch(/gap-[3456]|mb-4|divide-y/);
    for (const range of ["age", "height"]) {
      const fieldset = elements(grid, "fieldset").find(element => element.props["data-advanced-range"] === range)!;
      expect(elements(fieldset, "input")).toHaveLength(2);
      expect(elements(fieldset, "legend")).toHaveLength(1);
      expect(elements(fieldset, "div")[0].props.className).toContain("flex min-h-11");
      for (const input of elements(fieldset, "input")) {
        expect(input.props.className).toContain("w-1/2 min-w-0");
        expect(elements(fieldset, "label").some(label => label.props.htmlFor === input.props.id)).toBe(true);
      }
    }
    const regions = elements(grid, "fieldset").find(element => element.props["aria-describedby"] === "advanced-regions-help")!;
    expect(regions.props.className).toContain("col-span-full");
    expect(elements(regions, "input")).toHaveLength(3);
    expect(elements(panel, "input").some(input => input.props.id === "advanced-filter-shabbat")).toBe(true);
    for (const control of [...elements(panel, "input"), ...elements(panel, "select")].filter(control => control.props.type !== "checkbox")) {
      expect(elements(panel, "label").some(label => label.props.htmlFor === control.props.id)).toBe(true);
    }
  });

  it("edits and clears both independent range bounds without affecting Shabbat, regions or target", () => {
    const { state, scope } = harness({ filterShabbatOnly: true, filterRegions: ["north"], filterCompatTarget: 71 });
    // Suppress the optional target summary, not the actual target state.
    const ranges = ["min-age", "max-age", "min-height", "max-height"];
    for (const [index, range] of ranges.entries()) {
      const node = find(source, (node): node is ts.JsxSelfClosingElement => ts.isJsxSelfClosingElement(node)
        && attribute(node, "id")?.initializer?.getText(source) === `"advanced-filter-${range}"`);
      const change = evaluate<(event: { target: { value: string } }) => void>(expression(node, "onChange"), scope);
      change({ target: { value: String(30 + index) } });
      const key = ["filterMinAge", "filterMaxAge", "filterMinHeight", "filterMaxHeight"][index];
      expect(state[key]).toBe(String(30 + index));
      change({ target: { value: "" } });
      expect(state[key]).toBe("");
    }
    expect(state.filterShabbatOnly).toBe(true);
    expect(state.filterRegions).toEqual(["north"]);
    expect(state.filterCompatTarget).toBe(71);
  });

  it.each([false, true])("reset clears every display filter while retaining only embedded target, embedded=%s", embedded => {
    const { state, scope } = harness({ ...Object.fromEntries(Object.keys(emptyFilters).map(key => [key, "stale"])),
      filterRegions: ["north", "south"], filterShabbatOnly: true, filterCompatResult: { 9: { score: 99 } } });
    const clear = elements(advancedTree(scope, embedded), "button").find(element => element.props.children === "נקה הכל")!;
    // Target is installed after rendering; this keeps rendering entirely local.
    state.filterCompatTarget = 71;
    state.filterCompatSearch = "Synthetic71";
    clear.props.onClick();
    expect(state).toMatchObject(emptyFilters);
    expect(state.filterCompatResult).toEqual({});
    expect(state.filterCompatTarget).toBe(embedded ? 71 : null);
    expect(state.filterCompatSearch).toBe(embedded ? "Synthetic71" : "");
    expect(scope.batchGeneration.current).toBe(1);
  });
});

describe("both compatibility people remain free to select/change/clear", () => {
  it("prefills the source once, then does not reselect A on rerender, tab return, or source change", () => {
    const { state, scope } = harness();
    scope.selectedSingle = 71;
    scope.compatInitialSource.current = 71;
    scope.allSinglesForCompat = [profile(71), profile(72), profile(73)];
    const runEffect = evaluate<() => void>(prefillEffect.arguments[0], scope);
    runEffect();
    expect(state.compatPersonA).toBe(71);
    expect(scope.compatInitialSource.current).toBeNull();
    evaluate<(id: number | null) => void>(initializer("selectCompatPersonA"), scope)(72);
    runEffect();
    expect(state.compatPersonA).toBe(72);
    evaluate<(id: number | null) => void>(initializer("selectCompatPersonA"), scope)(null);
    runEffect();
    expect(state.compatPersonA).toBeNull();
    state.activeTab = "filter_search"; runEffect();
    state.activeTab = "compatibility"; runEffect();
    scope.selectedSingle = 73; runEffect();
    expect(state.compatPersonA).toBeNull();
    expect(scope.compatPairEdited.current).toBe(true);
  });

  it.each(["A", "B"] as const)("real %s picker search/select/clear callbacks invalidate preview and detach source", side => {
    const { state, scope } = harness({ compatPersonA: 71, compatPersonB: 72, compatResult: { score: 99 }, compatNarrativeLoading: true });
    scope.compatInitialSource.current = 71;
    const profiles = [profile(71), profile(72), profile(73, true)];
    let tree = picker(scope, side, profiles);
    const trigger = elements(tree, "button").find(element => element.props.id === `compat-person-${side.toLowerCase()}-trigger`)!;
    expect(trigger.props.disabled).toBeUndefined();
    trigger.props.onClick();
    expect(state[`compatDropdown${side}`]).toBe(true);
    tree = picker(scope, side, profiles);
    const search = elements(tree, "input")[0];
    search.props.onChange({ target: { value: "Synthetic73 Person" } });
    tree = picker(scope, side, profiles);
    const choices = elements(tree, "button").filter(element => element.props.role === "option");
    expect(choices.map(element => element.props["data-crm-profile-row"])).toEqual([73]);
    choices[0].props.onClick();
    expect(state[`compatPerson${side}`]).toBe(73);
    expect(state[`compatPerson${side === "A" ? "B" : "A"}`]).toBe(side === "A" ? 72 : 71);
    expect(state.compatResult).toBeNull();
    expect(state.compatNarrativeLoading).toBe(false);
    expect(scope.compatInitialSource.current).toBeNull();
    expect(scope.manualPreviewGeneration.current).toBe(1);
    expect(state[`compatSearch${side}`]).toBe("");
    tree = picker(scope, side, profiles);
    const clear = elements(tree, "button").find(element => element.props["aria-label"] === `ניקוי ${side === "A" ? "אדם א׳" : "אדם ב׳"}`)!;
    clear.props.onClick();
    expect(state[`compatPerson${side}`]).toBeNull();
    expect(scope.manualPreviewGeneration.current).toBe(2);
    expect(state[`compatDropdown${side}`]).toBe(false);
    expect(state.filterCompatTarget).toBeNull();
  });

  it.each(["A", "B"] as const)("excludes the other ID and rejects a duplicate injected into %s callback", side => {
    const { state, scope } = harness({ compatPersonA: 71, compatPersonB: 72, compatDropdownA: true, compatDropdownB: true });
    const otherId = side === "A" ? 72 : 71;
    const choices = elements(picker(scope, side, [profile(71), profile(72), profile(73)]), "button")
      .filter(element => element.props.role === "option");
    expect(choices.some(element => element.props["data-crm-profile-row"] === otherId)).toBe(false);
    evaluate<(id: number | null) => void>(initializer(`selectCompatPerson${side}`), scope)(otherId);
    expect(state.compatPersonA).toBe(71);
    expect(state.compatPersonB).toBe(72);
    expect(scope.toast.error).toHaveBeenCalledWith("בחר/י שני אנשים שונים");
    expect(scope.manualPreviewGeneration.current).toBe(0);
  });

  it("fences a stale A→C→A preview and never changes the independent advanced target", () => {
    const { state, scope } = harness({ compatPersonA: 71, compatPersonB: 72, filterCompatTarget: 91 });
    const result = { personA: { id: 71 }, personB: { id: 72 }, __previewIdentity: {
      epoch: 0, revision: 0, signature: "synthetic-revision", idA: 71, idB: 72,
    } };
    const current = evaluate<(result: unknown) => boolean>(initializer("isCurrentManualPreview"), scope);
    expect(current(result)).toBe(true);
    const choose = evaluate<(id: number | null) => void>(initializer("selectCompatPersonA"), scope);
    choose(73); expect(current(result)).toBe(false);
    choose(71); expect(current(result)).toBe(false);
    expect(state.filterCompatTarget).toBe(91);
    expect(scope.filterTargetRef.current).toBe(91);
    expect(scope.batchGeneration.current).toBe(0);
  });

  it("does not prefill before verified admin data, or after staff edits B first", () => {
    for (const overrides of [{ loading: true }, { user: { role: "user" } }, { allSinglesForCompat: [] }]) {
      const { state, scope } = harness();
      Object.assign(scope, { selectedSingle: 71, allSinglesForCompat: [profile(71)], ...overrides });
      scope.compatInitialSource.current = 71;
      evaluate<() => void>(prefillEffect.arguments[0], scope)();
      expect(state.compatPersonA).toBeNull();
    }
    const { state, scope } = harness();
    Object.assign(scope, { selectedSingle: 71, allSinglesForCompat: [profile(71)] });
    scope.compatInitialSource.current = 71;
    evaluate<(id: number) => void>(initializer("selectCompatPersonB"), scope)(72);
    evaluate<() => void>(prefillEffect.arguments[0], scope)();
    expect(state.compatPersonA).toBeNull();
    expect(state.compatPersonB).toBe(72);
  });
});

describe("display-only red personal-service badge on CRM surfaces", () => {
  it("hides only the optional original personal label while retaining every other staff flag", () => {
    const member = Object.freeze({ isPersonalMatchmaking: true, isCoachingClient: true, isNotBasic: true,
      isMatchingDifficult: true, isVipWeekly: true });
    const defaults = renderToStaticMarkup(React.createElement(ProfileStaffMarkers, { profile: member }));
    expect(defaults).toContain("קליק אישי");
    const hidden = renderToStaticMarkup(React.createElement(ProfileStaffMarkers, { profile: member, hidePersonalMatchmaking: true }));
    expect(hidden).not.toContain("קליק אישי");
    for (const flag of ["coaching", "special-attention", "matching-difficult", "vip-weekly"]) expect(hidden).toContain(`data-profile-${flag}="true"`);
    const { scope } = harness();
    scope.ProfileStaffMarkers = ProfileStaffMarkers;
    const selected = picker(scope, "A", [profile(71, true)]);
    const marker = elements(selected).find(element => element.type === ProfileStaffMarkers);
    // Empty picker has no markers; after deliberate selection the red marker
    // and opt-in original-marker suppression both belong to the same person.
    expect(marker).toBeUndefined();
    scope.setCompatPersonA(71);
    const selectedTree = picker(scope, "A", [profile(71, true)]);
    expect(elements(selectedTree).find(element => element.type === ProfileStaffMarkers)?.props.hidePersonalMatchmaking).toBe(true);
  });

  it("renders a conspicuous nonanimated label only for exact true and does not mutate input", () => {
    const member = Object.freeze({ isPersonalMatchmaking: true });
    const html = renderToStaticMarkup(React.createElement(PersonalMatchmakingBadge, { profile: member }));
    expect(html).toContain("קליק אישי");
    expect(html).toContain('data-personal-matchmaking-badge="true"');
    expect(html).toContain("bg-red-600"); expect(html).toContain("text-white");
    expect(html).not.toMatch(/animate|blink|button/);
    expect(member.isPersonalMatchmaking).toBe(true);
    for (const value of [false, null, undefined]) {
      expect(renderToStaticMarkup(React.createElement(PersonalMatchmakingBadge, { profile: { isPersonalMatchmaking: value } }))).toBe("");
    }
  });

  it("preserves both metadata fallback and authoritative current false for regular/Boost person cards", () => {
    for (const proposalSource of ["regular", "boost"]) {
      const { scope } = harness();
      scope.profileById = new Map(); scope.asMatchProfile = (value: unknown) => value;
      const convert = evaluate<(value: any) => any>(initializer("comparisonProfile"), scope);
      const person = { id: 71, isPersonalMatchmaking: true, proposalSource };
      expect(convert(person).isPersonalMatchmaking).toBe(true);
      scope.profileById.set(71, { id: 71 });
      expect(convert(person).isPersonalMatchmaking).toBe(true);
      scope.profileById.set(71, { id: 71, isPersonalMatchmaking: false });
      expect(convert(person).isPersonalMatchmaking).toBe(false);
      expect(person.isPersonalMatchmaking).toBe(true);
    }
    const badges: ts.JsxSelfClosingElement[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === "PersonalMatchmakingBadge") badges.push(node);
      ts.forEachChild(node, visit);
    }; visit(source);
    const profiles = badges.map(node => expression(node, "profile").getText(source));
    for (const profile of ["single", "comparisonProfile(persons[0])", "comparisonProfile(persons[1])", "comparisonProfile(s)", "selectedPerson", "s", "comparisonProfiles?.[0] || compatResult.personA", "comparisonProfiles?.[1] || compatResult.personB"]) {
      expect(profiles).toContain(profile);
    }
    // The proposal header rendering is not conditioned on regular vs Boost.
    for (const node of badges.filter(node => expression(node, "profile").getText(source).startsWith("comparisonProfile("))) {
      expect(node.parent.getText(source)).not.toContain("proposalSource ===");
    }
  });
});

describe("difficulty can be unmarked directly from advanced search", () => {
  it("places the existing authenticated difficulty control on each candidate without requiring a score preview", () => {
    const renderer = initializer("renderAdvancedSearch");
    const control = find(renderer, (node): node is ts.JsxSelfClosingElement => ts.isJsxSelfClosingElement(node)
      && node.tagName.getText(source) === "ProfileMatchingDifficultyControl"
      && expression(node, "profile").getText(source) === "single");
    expect(attribute(control, "compact")).toBeDefined();
    expect(control.parent.getText(source)).toContain("checkOneVisible(single.id)");
    expect(control.parent.getText(source).startsWith("<div")).toBe(true);
  });
});

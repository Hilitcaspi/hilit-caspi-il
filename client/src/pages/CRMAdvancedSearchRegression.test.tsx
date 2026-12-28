import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAdvancedMatchExclusions, isAdvancedMatchCandidate } from "@shared/advancedMatchCandidates";
import { matchesAdvancedMatchSearchFilters } from "@shared/advancedMatchSearchFilters";
import { filterProfilesByName, getProfileNameSuggestions } from "@shared/profileNameSearch";
import { ISRAELI_SEARCH_REGIONS } from "@shared/israeliSearchRegions";

// Execute the actual extracted JSX renderer, not a copied implementation. Leaf
// profile/service controls are isolated here; browser-search-qa.py exercises the
// full CRM and real descendants through synthetic server-shaped network routes.
const source = ts.createSourceFile("CRMMatchmaking.tsx", readFileSync(resolve(process.cwd(), "client/src/pages/CRMMatchmaking.tsx"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function findInitializer(name: string) {
  let found: ts.Expression | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) found = node.initializer;
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (!found) throw new Error(`Missing actual initializer ${name}`);
  return found;
}
const code = ts.transpileModule(`const renderer = ${findInitializer("renderAdvancedSearch").getText(source)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, jsx: ts.JsxEmit.React } }).outputText;
const leaf = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
const now = Date.now();
const owner = { id: 700001, firstName: "דנה סינתטית", lastName: "בדיקת קליק", gender: "female", age: 56, city: "תל אביב", isActive: true, isSeed: false, isPaid: true, isPersonalMatchmaking: true, seekingGender: "male", minAgePreference: 50, maxAgePreference: 65, minHeightPreference: 160, maxHeightPreference: null, createdAt: now, updatedAt: now, questionnaireCompletedAt: now, height: 168, hasKids: false, numKids: null, wantsKids: "no", about: null, partnerDescription: null, photoUrl: null, email: "synthetic@example.test", phone: null, education: null, religiosity: "secular", shomerShabbat: false, boostStatus: null, plusStatus: null, plusBillingStatus: null };
const people = [owner, ...[700010, 700014, 700015].map((id, i) => ({ ...owner, id, firstName: `מועמד סינתטי ${i + 1}`, isPersonalMatchmaking: false, gender: "male", age: 59 + i, height: 175 + i, city: i === 2 ? "חיפה" : "תל אביב", shomerShabbat: i === 1 }))];
const history = [{ id: 710001, singleAId: owner.id, singleBId: 700010, status: "expired", createdAt: now - 86400000, proposedAt: now - 86400000, approvedByA: null, approvedByB: null, approvalTokenA: "present", approvalTokenB: "present", scoreBreakdown: null, autoExplanation: null }];
function scope(changes: Record<string, any> = {}) {
  const values: Record<string, any> = {
    React, matchIndexReady: true, singlesHasData: true, singlesError: false, matchIndexError: false,
    typedSingles: people, freshFilterCompatResult: {}, advancedExclusions: buildAdvancedMatchExclusions(history),
    filterCompatTarget: null, filterTargetProfile: undefined, filterTargetChoices: people, filterTargetIsSuggestion: false,
    filterTargetVisibleLimit: 10, filterVisibleLimit: 10, filterCompatSearch: "", filterCompatDropdown: false,
    filterGender: "", filterMinAge: "", filterMaxAge: "", filterCity: "", filterReligiosity: "", filterDna: "", filterName: "",
    filterMinHeight: "", filterMaxHeight: "", filterMaritalStatus: "", filterWantsKids: "", filterHasKids: "", filterShabbatOnly: false, filterRegions: [],
    waitingSearchOriginId: null, clickAdvancedOwnerId: null, batchProgress: null, batchGeneration: { current: 0 },
    checkCompatForFilter: { isPending: false }, profileById: new Map(people.map(p => [p.id, p])), matchHistoryBySingleId: new Map(),
    isAdvancedMatchCandidate, matchesAdvancedMatchSearchFilters, filterProfilesByName, getProfileNameSuggestions, ISRAELI_SEARCH_REGIONS,
    RELIGIOSITY_LABELS: {}, DNA_LABELS: {}, MARITAL_LABELS: {}, EDUCATION_LABELS: {}, GENDER_LABELS: {}, MATCH_STATUS_CONFIG: {},
    asMatchProfile: (p: any) => p, profileStaffSurface: () => "", displayAge: (a: any) => a, preferenceRange: () => "", getCompatibilityWarnings: () => [],
    MatchProfileCard: leaf, MatchProfileFacts: leaf, ProfileStaffMarkers: leaf, PersonalMatchmakingBadge: leaf, ProfileMatchingDifficultyControl: leaf,
    ClickPotentialQuickSave: leaf, Badge: leaf, X: leaf, Send: leaf, PairCriteriaLegend: leaf, InternalAdminNotes: leaf,
    refetchSingles: vi.fn(), refetchMatches: vi.fn(), checkAllVisible: vi.fn(), checkOneVisible: vi.fn(), openClickPair: vi.fn(),
    openClickCandidateProfile: vi.fn(), returnToWaitingQueue: vi.fn(), closeWaitingSearch: vi.fn(), selectFilterTarget: vi.fn(),
    renderGoldPairActions: vi.fn(() => null),
  };
  // Preserve test edits on a subsequent render just as CRM state does.
  for (const match of Array.from(source.text.matchAll(/\b(set[A-Z]\w*)\b/g))) {
    const key = match[1].slice(3); const field = key[0].toLowerCase() + key.slice(1);
    values[match[1]] = vi.fn(value => { values[field] = typeof value === "function" ? value(values[field]) : value; });
  }
  return Object.assign(values, changes);
}
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
async function mount(values: Record<string, any>, embedded: boolean) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const render = async () => {
    const renderer = new Function(...Object.keys(values), `${code}; return renderer;`)(...Object.values(values));
    await act(async () => root.render(renderer(embedded)));
  };
  cleanups.push(async () => { await act(async () => root.unmount()); host.remove(); });
  await render(); return { host, render };
}

describe.each([false, true])("actual advanced search renderer, embedded=%s", embedded => {
  it("shows full controls and server-shaped result rows without a render extraction guard", async () => {
    const { host } = await mount(scope(), embedded);
    expect(host.querySelector("#advanced-filter-name")).not.toBeNull();
    expect(host.querySelector('[data-crm-profile-row="700014"]')).not.toBeNull();
    expect(host.querySelector("#advanced-filter-target") !== null).toBe(!embedded);
  });
  it("uses combined global gender/age/city/Shabbat filters and actual DTO keys", async () => {
    const { host } = await mount(scope({ filterGender: "male", filterMinAge: "60", filterCity: "תל אביב", filterShabbatOnly: true, filterMinHeight: "170", filterWantsKids: "no" }), embedded);
    expect(Array.from(host.querySelectorAll("div[data-crm-profile-row]")).map(n => n.getAttribute("data-crm-profile-row"))).toEqual(["700014"]);
  });
  it("excludes self, previously delivered partners, seeds, inactive people and globally unavailable candidates", async () => {
    const blocked = { id: 710002, singleAId: 700015, singleBId: 700099, status: "matched", createdAt: now, proposedAt: now, approvedByA: true, approvedByB: true, approvalTokenA: "present", approvalTokenB: "present" };
    const values = scope({ filterCompatTarget: owner.id, filterTargetProfile: owner, advancedExclusions: buildAdvancedMatchExclusions([...history, blocked], owner.id), typedSingles: [...people, { ...owner, id: 800001, isSeed: true }, { ...owner, id: 800002, isActive: false }] });
    const { host } = await mount(values, embedded);
    expect(Array.from(host.querySelectorAll("div[data-crm-profile-row]")).map(n => n.getAttribute("data-crm-profile-row"))).toEqual(["700014"]);
  });
  it.each(["history", "profiles"])("keeps controls, no unsafe/false-empty results, and retries both queries after %s failure", async kind => {
    const values = scope(kind === "history" ? { matchIndexReady: false, matchIndexError: true } : { singlesHasData: false, singlesError: true });
    const { host, render } = await mount(values, embedded);
    expect(host.querySelector("#advanced-filter-name")).not.toBeNull();
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.querySelectorAll("div[data-crm-profile-row]")).toHaveLength(0);
    expect(host.textContent).not.toContain("לא נמצאו תוצאות לפי השם");
    const retry = Array.from(host.querySelectorAll("button")).find(n => n.textContent === "נסי שוב")!;
    await act(async () => retry.click()); expect(values.refetchSingles).toHaveBeenCalledOnce(); expect(values.refetchMatches).toHaveBeenCalledOnce();
    values.setFilterName("מועמד סינתטי 2");
    Object.assign(values, { matchIndexReady: true, matchIndexError: false, singlesHasData: true, singlesError: false }); await render();
    expect((host.querySelector("#advanced-filter-name") as HTMLInputElement).value).toBe("מועמד סינתטי 2");
    expect(host.querySelector('[data-crm-profile-row="700014"]')).not.toBeNull();
  });
  it("keeps controls during auth/query initialization without interpreting fallback arrays as successful results", async () => {
    const { host } = await mount(scope({ matchIndexReady: false, singlesHasData: false }), embedded);
    expect(host.querySelector("#advanced-filter-name")).not.toBeNull(); expect(host.querySelector('[role="status"]')).not.toBeNull();
    expect(host.querySelectorAll("div[data-crm-profile-row]")).toHaveLength(0); expect(host.textContent).not.toContain("0 תוצאות");
  });
});

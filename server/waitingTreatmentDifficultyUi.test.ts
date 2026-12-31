import { readFileSync } from "node:fs";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import WaitingTreatmentTabs, { WAITING_TREATMENT_TABS } from "../client/src/components/WaitingTreatmentTabs";
import { isWaitingQueueCategoryEligible, selectWaitingQueueCategory } from "../shared/waitingQueueCategories";
import { filterProfilesByName } from "../shared/profileNameSearch";

vi.mock("../client/src/components/ProfileMatchingDifficultyControl", () => ({ default: () => null }));
vi.mock("../client/src/components/ProfileStaffMarkers", () => ({ default: () => null, profileStaffSurface: (_p: unknown, base: string) => base }));
vi.mock("../client/src/components/MatchProfileCard", () => ({ ProfilePhoto: () => null }));
import ResponseFollowupSection from "../client/src/components/ResponseFollowupSection";

const crm = readFileSync(new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("CRMMatchmaking.tsx", crm, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function jsxExpression(tag: string, attribute: string): ts.Expression {
  let result: ts.Expression | undefined;
  function visit(node: ts.Node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === tag) {
      for (const prop of node.attributes.properties) if (ts.isJsxAttribute(prop) && prop.name.getText(source) === attribute
        && prop.initializer && ts.isJsxExpression(prop.initializer)) result = prop.initializer.expression;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (!result) throw new Error(`Actual ${tag}.${attribute} expression missing`);
  return result;
}
function evaluate<T>(expression: ts.Expression, scope: Record<string, unknown>): T {
  const code = ts.transpileModule(`const result = (${expression.getText(source)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  return new Function(...Object.keys(scope), `${code}\nreturn result;`)(...Object.values(scope));
}
const day = 86400000;
const now = 1000 * day;
const profiles = [1, 2, 3].map(id => ({ id, firstName: id === 3 ? "Other" : "Target", lastName: "Synthetic", questionnaireCompletedAt: now - 30 * day,
  photoUrl: null, isActive: true, isSeed: false, isMatchingDifficult: id === 1, isPersonalMatchmaking: true, isVipWeekly: true }));
const facts = { lastAcceptedDeliveryBySingle: new Map<number, number>(), activeDeliveredConnectionIds: new Set<number>(), blockingIds: new Set<number>(), feedbackAttentionIds: new Set([1, 2, 3]) };
const response = { deliveredCount: 3, respondedCount: 0, unansweredCount: 3, waitingCount: 0, closedBeforeDeadlineCount: 0, consecutiveUnanswered: 3, needsFollowup: true, lastDeliveredAt: now - 30 * day, lastRespondedAt: null };
const responseSummaries = { 1: { ...response, consecutiveUnanswered: 9 }, 2: response, 3: response };
const scope = (changes = {}) => ({ typedSingles: profiles, responseSummaries, responsesLoading: false, responsesError: false,
  debouncedUnmatchedNameSearch: "  TARGET  ", isWaitingQueueCategoryEligible, filterProfilesByName, ...changes });

describe("difficulty treatment UI (actual React components and actual CRM expressions)", () => {
  it.each(WAITING_TREATMENT_TABS)("renders all eight tabs with global separated counts and selected $id", tab => {
    const queue = selectWaitingQueueCategory(profiles, facts, { now, search: "Target", category: "difficulty", limit: 10 });
    const html = renderToStaticMarkup(createElement(WaitingTreatmentTabs, { value: tab.id, onChange: () => {}, summary: queue.summary, nonresponseCount: 1 }));
    expect((html.match(/<button\b/g) ?? []).length).toBe(8);
    expect((html.match(/aria-pressed="true"/g) ?? []).length).toBe(1);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("מופיע רק בטאב הקושי ולא בטאבי הטיפול האחרים");
    expect(html).not.toContain("אותו פרופיל יכול להופיע בכמה קבוצות");
    const buttons = [...html.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map(match => match[1]);
    for (let i = 0; i < WAITING_TREATMENT_TABS.length; i++) {
      expect(buttons[i]).toContain(WAITING_TREATMENT_TABS[i].label);
      expect(buttons[i]).toMatch(/>1<\/span>$/);
    }
    if (tab.id === "difficulty") {
      for (const text of ["סימון הקושי נשמר", "יותר מ־14 יום", "ללא הצעה או קשר פעילים", "מחזיר לטאבי הטיפול המתאימים", "בלי למחוק את הסיבה הפרטית"]) expect(html).toContain(text);
    } else expect(html).toContain("בין שאר קבוצות הטיפול יכולה להיות חפיפה");
  });

  it("excludes marked IDs in both actual nonresponse count and component input, before name search and response sorting", () => {
    const count = evaluate<number>(jsxExpression("WaitingTreatmentTabs", "nonresponseCount"), scope());
    const rows = evaluate<typeof profiles>(jsxExpression("ResponseFollowupSection", "profiles"), scope());
    expect(count).toBe(1);
    expect(rows.map(p => p.id)).toEqual([2, 3]);
    vi.stubGlobal("React", React);
    try {
      const html = renderToStaticMarkup(createElement(ResponseFollowupSection, { profiles: rows as any, summaries: responseSummaries, loading: false, error: false,
        refresh: () => {}, onPhoto: () => {}, searchQuery: "Target" }));
      expect(html).toContain("מעקב תגובות להצעות התאמה (1)");
      expect((html.match(/<article\b/g) ?? []).length).toBe(1);
      expect(html).toContain("Target Synthetic");
      expect(html).not.toContain("9 הצעות אחרונות ללא תגובה");
      expect(html).not.toContain("Other Synthetic");
    } finally { vi.unstubAllGlobals(); }
    const unmarked = profiles.map(p => ({ ...p, isMatchingDifficult: false }));
    expect(evaluate<number>(jsxExpression("WaitingTreatmentTabs", "nonresponseCount"), scope({ typedSingles: unmarked }))).toBe(2);
    expect(evaluate<typeof profiles>(jsxExpression("ResponseFollowupSection", "profiles"), scope({ typedSingles: unmarked })).map(p => p.id)).toEqual([1, 2, 3]);
  });

  it.each([{ responsesLoading: true }, { responsesError: true }])("keeps unavailable nonresponse counts unknown: %j", changes => {
    expect(evaluate(jsxExpression("WaitingTreatmentTabs", "nonresponseCount"), scope(changes))).toBeUndefined();
  });

  it("corrects CRM prose without filtering free search or the focused Click workspace", () => {
    expect(crm).toContain("הסינון מחושב על כל הרשימה לפני החלוקה לעמודים. פרופיל שסומן בקושי מופיע רק בטאב הקושי.");
    expect(crm).not.toContain("פרופיל שסומן בקושי נשאר גם בקבוצות האחרות");
    const focused = crm.slice(crm.indexOf("const clickWaitingMembers ="), crm.indexOf("const clickWaitingMembers =") + 500);
    expect(focused).toContain("isFocusedClickMember: true");
    expect(focused).not.toContain("isWaitingQueueCategoryEligible");
    expect((crm.match(/isWaitingQueueCategoryEligible\(/g) ?? []).length).toBe(2);
  });
});

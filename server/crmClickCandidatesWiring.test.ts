import { readFileSync } from "node:fs";
import React from "react";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

const source = ts.createSourceFile(
  "CRMMatchmaking.tsx",
  readFileSync(
    new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url),
    "utf8"
  ),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);
const nodes: ts.JsxSelfClosingElement[] = [];
function visit(node: ts.Node) {
  if (
    ts.isJsxSelfClosingElement(node) &&
    [
      "PersonalMatchmakingCandidates",
      "ClickPotentialQuickSave",
      "PersonalMatchmakingPurchases",
    ].includes(node.tagName.getText(source))
  )
    nodes.push(node);
  ts.forEachChild(node, visit);
}
visit(source);
function compile(text: string) {
  return ts.transpileModule(text, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}
function expression(node: ts.Node) {
  let parent = node.parent;
  while (parent && !ts.isJsxExpression(parent)) parent = parent.parent;
  if (!parent || !ts.isJsxExpression(parent) || !parent.expression)
    throw new Error("Expected a guarded JSX expression");
  return parent.expression.getText(source);
}
const component = () => null;

describe("Click candidates real CRM integration callbacks and conditional JSX", () => {
  const quick = nodes.filter(
    node => node.tagName.getText(source) === "ClickPotentialQuickSave"
  );
  const workspaces = nodes.filter(
    node => node.tagName.getText(source) === "PersonalMatchmakingCandidates"
  );
  it("has one quick save, two profile workspaces and one purchase workspace", () => {
    expect(quick).toHaveLength(1);
    expect(workspaces).toHaveLength(2);
    expect(
      nodes.filter(
        node => node.tagName.getText(source) === "PersonalMatchmakingPurchases"
      )
    ).toHaveLength(1);
  });
  it.each([null, 1, 2])(
    "does not show a quick save without a different Click owner, target=%s",
    target => {
      const render = new Function(
        "React",
        "ClickPotentialQuickSave",
        "filterCompatTarget",
        "single",
        "profileById",
        compile(`return (${expression(quick[0])});`)
      );
      expect(
        render(
          React,
          component,
          target,
          { id: 2, firstName: "נועה" },
          new Map([
            [1, { isPersonalMatchmaking: false }],
            [2, { isPersonalMatchmaking: true }],
          ])
        )
      ).toBeFalsy();
    }
  );
  it("binds quick save to the searched-for Click owner, not to the candidate", () => {
    const render = new Function(
      "React",
      "ClickPotentialQuickSave",
      "filterCompatTarget",
      "single",
      "profileById",
      compile(`return (${expression(quick[0])});`)
    );
    const row = render(
      React,
      component,
      1,
      { id: 2, firstName: "נועה", lastName: "בדיקה", isActive: false },
      new Map([[1, { isPersonalMatchmaking: true, firstName: "נועם" }]])
    );
    expect(row.props).toEqual({
      singleId: 1,
      firstName: "נועם",
      candidateSingleId: 2,
      candidateName: "נועה בדיקה",
    });
  });
  it.each([false, true])(
    "main profile workspace is gated by its Click marker %s",
    flag => {
      const node = workspaces.find(node =>
        node.attributes.getText(source).includes("singleId={single.id}")
      )!;
      const render = new Function(
        "React",
        "PersonalMatchmakingCandidates",
        "single",
        "setSinglesSearch",
        "setActiveTab",
        "setSelectedSingle",
        compile(`return (${expression(node)});`)
      );
      const row = render(
        React,
        component,
        { id: 7, firstName: "נועם", isPersonalMatchmaking: flag },
        vi.fn(),
        vi.fn(),
        vi.fn()
      );
      if (flag) expect(row.props.singleId).toBe(7);
      else expect(row).toBe(false);
    }
  );
  it.each([
    [false, false],
    [true, false],
    [false, true],
  ])(
    "waiting profile uses the expanded owner, queue=%s marker=%s",
    (queue, flag) => {
      const node = workspaces.find(node =>
        node.attributes.getText(source).includes("singleId={s.id}")
      )!;
      const render = new Function(
        "React",
        "PersonalMatchmakingCandidates",
        "isPersonalQueue",
        "profile",
        "s",
        "setSinglesSearch",
        "setActiveTab",
        "setSelectedSingle",
        compile(`return (${expression(node)});`)
      );
      const row = render(
        React,
        component,
        queue,
        { isPersonalMatchmaking: flag },
        { id: 8, firstName: "נועם" },
        vi.fn(),
        vi.fn(),
        vi.fn()
      );
      if (queue || flag) expect(row.props.singleId).toBe(8);
      else expect(row).toBe(false);
    }
  );
  it.each([0, 1, 2])(
    "opening a saved candidate clears stale name filters and expands that ID, path=%s",
    index => {
      const node = nodes.filter(
        node => node.tagName.getText(source) !== "ClickPotentialQuickSave"
      )[index];
      const attribute = node.attributes.properties.find(
        prop =>
          ts.isJsxAttribute(prop) &&
          prop.name.getText(source) === "onViewProfile"
      ) as ts.JsxAttribute;
      expect(attribute).toBeDefined();
      const code = (
        attribute.initializer as ts.JsxExpression
      ).expression!.getText(source);
      const setSinglesSearch = vi.fn(),
        setActiveTab = vi.fn(),
        setSelectedSingle = vi.fn(),
        setHideProposed = vi.fn(),
        setShowOnlyUpdatedThisMonth = vi.fn();
      const setSavedInactiveProfileId = vi.fn();
      const callback = new Function(
        "setSinglesSearch",
        "setActiveTab",
        "setSelectedSingle",
        "setHideProposed",
        "setShowOnlyUpdatedThisMonth",
        "setSavedInactiveProfileId",
        "profileById",
        compile(`return (${code});`)
      )(
        setSinglesSearch,
        setActiveTab,
        setSelectedSingle,
        setHideProposed,
        setShowOnlyUpdatedThisMonth,
        setSavedInactiveProfileId,
        new Map([[44, { id: 44 }]])
      );
      callback(44);
      expect(setHideProposed).toHaveBeenCalledWith(false);
      expect(setShowOnlyUpdatedThisMonth).toHaveBeenCalledWith(false);
      expect(setSinglesSearch).toHaveBeenCalledWith("");
      expect(setActiveTab).toHaveBeenCalledWith("singles");
      expect(setSelectedSingle).toHaveBeenCalledWith(44);
      expect(setSavedInactiveProfileId).not.toHaveBeenCalled();
      callback(55);
      expect(setActiveTab).toHaveBeenLastCalledWith("inactive");
      expect(setSavedInactiveProfileId).toHaveBeenCalledWith(55);
    }
  );
  it("focuses one inactive saved profile without changing its state, with all rows restored on clear", () => {
    let profilesCode = "";
    const find = (node: ts.Node) => {
      if (
        ts.isJsxOpeningElement(node) &&
        node.tagName.getText(source) === "InactiveProfilesSearch"
      ) {
        const prop = node.attributes.properties.find(
          p => ts.isJsxAttribute(p) && p.name.getText(source) === "profiles"
        ) as ts.JsxAttribute;
        profilesCode = (
          prop.initializer as ts.JsxExpression
        ).expression!.getText(source);
      }
      ts.forEachChild(node, find);
    };
    find(source);
    expect(profilesCode).not.toBe("");
    const profiles = [{ id: 55 }, { id: 66 }];
    const select = new Function(
      "allInactiveSingles",
      "savedInactiveProfileId",
      compile(`return (${profilesCode});`)
    );
    expect(select(profiles, 55)).toEqual([{ id: 55 }]);
    expect(select(profiles, null)).toBe(profiles);
    expect(profiles).toEqual([{ id: 55 }, { id: 66 }]);
  });
});

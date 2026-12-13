import { readFileSync } from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HeartHandshake } from "lucide-react";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

// Compile the actual page's button and mutation callbacks, without importing its
// queries, transport, database, providers, or the rest of the large CRM page.
const source = ts.createSourceFile("CRMMatchmaking.tsx", readFileSync(
  new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url), "utf8",
), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const mainButtons: ts.JsxElement[] = [];
let mutationOptions: ts.Expression | undefined;
function visit(node: ts.Node) {
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "button"
    && node.openingElement.attributes.getText(source).includes("setPersonalMatchmaking.mutate({ id: single.id")) {
    mainButtons.push(node);
  }
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === "setPersonalMatchmaking"
    && node.initializer && ts.isCallExpression(node.initializer)) {
    mutationOptions = node.initializer.arguments[0];
  }
  ts.forEachChild(node, visit);
}
visit(source);
if (mainButtons.length !== 1 || !mutationOptions) throw new Error("Expected one existing main-profile marker button and its mutation");
const buttonSource = mainButtons[0].getText(source);
function compile(code: string) {
  return ts.transpileModule(code, { compilerOptions: {
    jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022,
  } }).outputText;
}
function button(enabled: boolean | null, pending = false) {
  const mutate = vi.fn();
  const profile = { id: 17, isPersonalMatchmaking: enabled, isCoachingClient: true, isNotBasic: true };
  const render = new Function("React", "HeartHandshake", "single", "setPersonalMatchmaking", compile(`return (${buttonSource});`));
  const element = render(React, HeartHandshake, profile, { mutate, isPending: pending }) as React.ReactElement<any>;
  return { element, mutate, profile, html: renderToStaticMarkup(element) };
}

describe("existing main-profile personal matchmaking marker (isolated actual JSX)", () => {
  it.each([false, null, true])("shows the explicit action and current pressed state for %s", enabled => {
    const { element, html } = button(enabled);
    const action = enabled ? "הסרה מקליק אישי" : "העברה לקליק אישי";
    expect(element.props["aria-label"]).toBe(action);
    expect(element.props["aria-pressed"]).toBe(Boolean(enabled));
    expect(element.props.disabled).toBe(false);
    expect(html).toContain(`aria-pressed="${Boolean(enabled)}"`);
    expect(html).toContain(`>${action}</button>`);
    expect(html).toContain("lucide-heart-handshake");
    expect(html).toContain("סימון צוות בלבד — ללא יצירת רכישה או קביעת פגישה");
  });

  it.each([false, true])("uses only the existing id/enabled mutation for enabled=%s", enabled => {
    const { element, mutate, profile } = button(enabled);
    const stopPropagation = vi.fn();
    element.props.onClick({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(mutate).toHaveBeenCalledOnce();
    expect(mutate).toHaveBeenCalledWith({ id: 17, enabled: !enabled });
    expect(profile).toEqual({ id: 17, isPersonalMatchmaking: enabled, isCoachingClient: true, isNotBasic: true });
  });

  it.each([false, true])("disables the real button while the shared mutation is pending, enabled=%s", enabled => {
    const { element, html, mutate } = button(enabled, true);
    expect(element.props.disabled).toBe(true);
    expect(html).toContain('disabled=""');
    expect(mutate).not.toHaveBeenCalled();
  });

  it("keeps the one existing action outside the collapsible profile details", () => {
    expect(mainButtons).toHaveLength(1);
    let ancestor: ts.Node | undefined = mainButtons[0].parent;
    while (ancestor && !ts.isArrowFunction(ancestor)) {
      if (ts.isJsxExpression(ancestor)) {
        expect(ancestor.getText(source)).not.toContain("selectedSingle === single.id &&");
      }
      ancestor = ancestor.parent;
    }
    expect(ancestor && ts.isArrowFunction(ancestor)).toBe(true);
    // The expanded profile is ID-based, not a separately stored profile snapshot.
    expect(ancestor!.getText(source)).toContain("selectedSingle === single.id &&");
  });

  it("refreshes the existing shared data on success and leaves errors retryable", () => {
    const refreshScoringData = vi.fn();
    const toast = { success: vi.fn(), error: vi.fn() };
    const callbacks = new Function("refreshScoringData", "toast", compile(`return (${mutationOptions!.getText(source)});`))(refreshScoringData, toast);
    callbacks.onSuccess(undefined, { id: 17, enabled: true });
    expect(refreshScoringData).toHaveBeenCalledOnce();
    expect(toast.success).toHaveBeenCalledWith("מסלול קליק אישי עודכן");
    callbacks.onError(new Error("synthetic marker failure"));
    expect(toast.error).toHaveBeenCalledWith("synthetic marker failure");
    expect(refreshScoringData).toHaveBeenCalledOnce();
  });
});

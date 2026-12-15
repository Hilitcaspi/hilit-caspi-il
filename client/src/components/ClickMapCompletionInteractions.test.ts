import * as React from "react";
import { act, createElement } from "react";
import { createRequire } from "node:module";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyClickMap, type ClickMapDocument } from "@shared/clickMap";
import type { ClickMapCompletion } from "@shared/clickMapCompletion";
import ClickMapPublic from "../pages/ClickMapPublic";
import type { SavedClickMapRefinement } from "./ClickMapOwnerWorkspace";

// Real components and DOM events; only RPC and native download/print boundaries are mocked.
// Missing jsdom fails this suite rather than silently skipping completion regressions.
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.CLICK_MAP_TEST_DOM || "jsdom");
const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  refinement: vi.fn(),
  preparation: vi.fn(),
  finalize: vi.fn(),
  respond: vi.fn(),
  download: vi.fn(),
  print: vi.fn(),
  finalizing: false,
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    clickMap: {
      open: {
        useMutation: () => ({ mutateAsync: mocks.open, isPending: false }),
      },
      saveRefinement: {
        useMutation: () => ({
          mutateAsync: mocks.refinement,
          isPending: false,
        }),
      },
      savePreparation: {
        useMutation: () => ({
          mutateAsync: mocks.preparation,
          isPending: false,
        }),
      },
      finalize: {
        useMutation: () => ({
          mutateAsync: mocks.finalize,
          isPending: mocks.finalizing,
        }),
      },
      respond: {
        useMutation: () => ({ mutateAsync: mocks.respond, isPending: false }),
      },
    },
  },
}));
vi.mock("@shared/clickMapExport", () => ({
  downloadClickMapExport: mocks.download,
}));
vi.mock("@/lib/printClickMap", () => ({ printClickMapProduct: mocks.print }));

const token = "a".repeat(64);
const finalLabel = "סיימתי ואישרתי את המפה";
const finalTitle = "המפה אושרה בנוסח הסופי שלך";
const questions = ["SYNTHETIC_REQUIRED_FIRST", "SYNTHETIC_REQUIRED_SECOND"];
const published = (openQuestions = questions): ClickMapDocument => ({
  ...emptyClickMap(),
  intro: "SYNTHETIC_PUBLISHED_INTRO",
  relationship: "SYNTHETIC_PUBLISHED_RELATIONSHIP",
  priorities: [
    { title: "SYNTHETIC_PRIORITY", detail: "SYNTHETIC_DETAIL", source: "said" },
  ],
  openQuestions: [...openQuestions],
});
const completion = (isCurrent = true): ClickMapCompletion => ({
  publishedRevision: 3,
  confirmedAt: 102,
  isCurrent,
  reviewedAt: null,
});
const data = (openQuestions = questions) => {
  const document = published(openQuestions);
  return {
    profile: { firstName: "SYNTHETIC_OWNER", gender: "female" as const },
    published: document,
    publishedRevision: 3,
    publishedAt: 90,
    preparation: {
      answers: {
        relationship: "SYNTHETIC_PRIOR_PREPARATION",
        additions: "SYNTHETIC_SAVED_ADDITION",
      },
      updatedAt: 100,
    },
    refinement: {
      baseRevision: 3,
      document: { ...document, intro: "SYNTHETIC_SAVED_OWNER_INTRO" },
      openAnswers: openQuestions.map(question => ({
        question,
        answer: `SYNTHETIC_SAVED_${question}`,
      })),
      updatedAt: 100,
    } as SavedClickMapRefinement | null,
    completion: null as ClickMapCompletion | null,
    response: {
      status: "approved" as const,
      text: "SYNTHETIC_LEGACY_RESPONSE",
      revision: 3,
      updatedAt: 99,
    },
    expiresAt: 1800000000000,
  };
};
type PublicFixture = ReturnType<typeof data>;
let dom: any;
let root: Root | null;
let host: HTMLElement;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.finalizing = false;
  mocks.download.mockResolvedValue(undefined);
  mocks.print.mockResolvedValue(undefined);
  dom = new JSDOM(
    "<!doctype html><html><body><div id='test'></div></body></html>",
    {
      url: `https://hilitcaspi.com/click-map#${token}`,
    }
  );
  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLTextAreaElement",
    "Event",
    "MouseEvent",
  ])
    vi.stubGlobal(name, dom.window[name]);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = dom.window.document.getElementById("test");
  root = null;
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  dom.window.close();
  vi.unstubAllGlobals();
});
const render = async (fixture = data()) => {
  mocks.open.mockResolvedValue(fixture);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(host);
  await act(async () => root!.render(createElement(ClickMapPublic)));
};
const reload = async (fixture: PublicFixture) => {
  await act(async () => root!.unmount());
  root = null;
  await render(fixture);
};
const findButton = (label: string) =>
  [...host.querySelectorAll("button")].find(
    item =>
      item.textContent?.trim() === label ||
      item.getAttribute("aria-label") === label
  );
const button = (label: string): HTMLButtonElement => {
  const result = findButton(label);
  expect(result, `button: ${label}`).toBeTruthy();
  return result!;
};
const click = async (label: string) => {
  await act(async () => button(label).click());
};
const textarea = (label: string): HTMLTextAreaElement => {
  const result = [...host.querySelectorAll("textarea")].find(
    item => item.getAttribute("aria-label") === label
  );
  expect(result, `textarea: ${label}`).toBeTruthy();
  return result!;
};
const additions = () =>
  host.querySelector<HTMLTextAreaElement>(
    'form[aria-label="הוספת נקודות אישיות למפה"] textarea'
  )!;
const input = async (field: HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(field, value);
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
};
const visible = () => {
  const clone = host.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll('[hidden], [aria-hidden="true"]')
    .forEach(node => node.remove());
  return clone;
};
const finalResult = (updatedAt = 102) => ({
  saved: true,
  updatedAt,
  completion: completion(),
});

describe("explicit final map completion in the actual public page", () => {
  it("does not treat legacy approval as final; explicitly confirms saved content and persists the final state on reload", async () => {
    const fixture = data();
    const original = JSON.stringify(fixture);
    mocks.finalize.mockResolvedValue(finalResult());
    await render(fixture);
    expect(host.textContent).not.toContain(finalTitle);
    expect(button(finalLabel).disabled).toBe(false);
    expect(mocks.finalize).not.toHaveBeenCalled();
    expect(mocks.respond).not.toHaveBeenCalled();
    await click(finalLabel);
    expect(mocks.finalize).toHaveBeenCalledTimes(1);
    expect(mocks.finalize).toHaveBeenCalledWith({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 100,
    });
    expect(host.textContent).toContain(finalTitle);
    expect(host.textContent).toContain("האישור נשמר");
    expect(host.textContent).toContain("עריכה נוספת תחייב אישור מחדש");
    expect(findButton(finalLabel)).toBeUndefined();
    expect(button("הורדת המפה (Word)").disabled).toBe(false);
    expect(mocks.refinement).not.toHaveBeenCalled();
    expect(mocks.preparation).not.toHaveBeenCalled();
    expect(JSON.stringify(fixture)).toBe(original);
    await reload({
      ...fixture,
      completion: completion(),
      preparation: { ...fixture.preparation, updatedAt: 102 },
    });
    expect(host.textContent).toContain(finalTitle);
    expect(findButton(finalLabel)).toBeUndefined();
    expect(mocks.finalize).toHaveBeenCalledTimes(1);
  });

  it("allows the untouched published original with no open questions to be confirmed without creating a duplicate owner document", async () => {
    const fixture = data([]);
    fixture.refinement = null;
    mocks.finalize.mockResolvedValue(finalResult());
    await render(fixture);
    expect(button(finalLabel).disabled).toBe(false);
    expect(
      host.querySelector('section[aria-label="פרטים להשלמה שלך"]')
    ).toBeNull();
    await click(finalLabel);
    expect(mocks.finalize).toHaveBeenCalledTimes(1);
    expect(mocks.finalize).toHaveBeenCalledWith({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 100,
    });
    expect(host.textContent).toContain(finalTitle);
    expect(mocks.refinement).not.toHaveBeenCalled();
  });

  it("uses a null contribution CAS for a never-saved zero-question original", async () => {
    const fixture = { ...data([]), preparation: null, refinement: null };
    mocks.finalize.mockResolvedValue(finalResult());
    // The public API allows an absent preparation, unlike the convenient saved fixture above.
    mocks.open.mockResolvedValue(fixture);
    const { createRoot } = await import("react-dom/client");
    root = createRoot(host);
    await act(async () => root!.render(createElement(ClickMapPublic)));
    expect(button(finalLabel).disabled).toBe(false);
    await click(finalLabel);
    expect(mocks.finalize).toHaveBeenCalledTimes(1);
    expect(mocks.finalize).toHaveBeenCalledWith({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: null,
    });
    expect(host.textContent).toContain(finalTitle);
  });

  it("blocks finalization for every missing answer and for whitespace, then requires answers to be saved before confirming", async () => {
    const fixture = data();
    fixture.refinement = null;
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    mocks.finalize.mockResolvedValue(finalResult());
    await render(fixture);
    expect(button(finalLabel).disabled).toBe(true);
    expect(host.textContent).toContain("יש להשלים 2 תשובות");
    await click(finalLabel);
    expect(mocks.finalize).not.toHaveBeenCalled();
    await input(textarea(questions[0]), "SYNTHETIC_REQUIRED_ANSWER");
    await input(textarea(questions[1]), "   ");
    expect(host.textContent).toContain("יש להשלים 1 תשובות");
    await click("שמירת ההשלמות");
    expect(
      host.querySelector(`textarea[aria-label="${questions[0]}"]`)
    ).toBeNull();
    expect(textarea(questions[1]).value).toBe("");
    expect(button(finalLabel).disabled).toBe(true);
    await input(textarea(questions[1]), "לא רלוונטי עבורי");
    expect(button(finalLabel).disabled).toBe(true);
    await click(finalLabel);
    expect(mocks.finalize).not.toHaveBeenCalled();
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 102 });
    await click("שמירת ההשלמות");
    expect(mocks.refinement.mock.calls[1][0].expectedUpdatedAt).toBe(101);
    expect(button(finalLabel).disabled).toBe(false);
    await click(finalLabel);
    expect(mocks.finalize).toHaveBeenCalledTimes(1);
    expect(mocks.finalize).toHaveBeenCalledWith({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 102,
    });
    expect(host.textContent).toContain(finalTitle);
  });

  it("blocks completion while any map section is open, even unchanged, and cancel restores eligibility without any mutation", async () => {
    await render();
    await click("עריכת הסיכום האישי");
    expect(button(finalLabel).disabled).toBe(true);
    expect(button("הורדת המפה (Word)").disabled).toBe(true);
    await click(finalLabel);
    expect(mocks.finalize).not.toHaveBeenCalled();
    await input(textarea("הסיכום האישי"), "SYNTHETIC_CANCELLED_EDIT");
    await click("ביטול");
    expect(button(finalLabel).disabled).toBe(false);
    expect(button("הורדת המפה (Word)").disabled).toBe(false);
    expect(visible().textContent).not.toContain("SYNTHETIC_CANCELLED_EDIT");
    expect(mocks.refinement).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it("blocks approval for unsaved additions and optional exercises until each is saved using the advanced shared CAS", async () => {
    mocks.preparation
      .mockResolvedValueOnce({ saved: true, updatedAt: 101 })
      .mockResolvedValueOnce({ saved: true, updatedAt: 102 });
    mocks.finalize.mockResolvedValue(finalResult(103));
    await render();
    await input(additions(), "SYNTHETIC_LOCAL_ADDITION");
    expect(button(finalLabel).disabled).toBe(true);
    expect(host.textContent).toContain("יש לשמור גם את התוספות והתרגילים");
    await click(finalLabel);
    expect(mocks.finalize).not.toHaveBeenCalled();
    await click("שמירת הנקודות והתרגולים");
    expect(button(finalLabel).disabled).toBe(false);
    const exercise = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-describedby="hint-strength"]'
    )!;
    await input(exercise, "SYNTHETIC_LOCAL_EXERCISE");
    expect(button(finalLabel).disabled).toBe(true);
    await click("שמירת הנקודות והתרגולים");
    expect(mocks.preparation.mock.calls[1][0]).toEqual({
      token,
      expectedUpdatedAt: 101,
      answers: { strength: "SYNTHETIC_LOCAL_EXERCISE" },
    });
    expect(button(finalLabel).disabled).toBe(false);
    await click(finalLabel);
    expect(mocks.finalize).toHaveBeenCalledTimes(1);
    expect(mocks.finalize).toHaveBeenCalledWith({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 102,
    });
    expect(host.textContent).toContain(finalTitle);
  });

  it("a new section save invalidates existing completion, updates visible saved content, and requires reapproval at the new CAS", async () => {
    const fixture = data();
    fixture.completion = completion();
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 103 });
    mocks.finalize.mockResolvedValue(finalResult(104));
    await render(fixture);
    expect(host.textContent).toContain(finalTitle);
    await click("עריכת הסיכום האישי");
    await input(textarea("הסיכום האישי"), "SYNTHETIC_EDIT_AFTER_FINAL");
    expect(host.textContent).not.toContain(finalTitle);
    expect(button(finalLabel).disabled).toBe(true);
    await click("שמירת הסעיף");
    expect(host.textContent).not.toContain(finalTitle);
    expect(visible().textContent).toContain("SYNTHETIC_EDIT_AFTER_FINAL");
    expect(button(finalLabel).disabled).toBe(false);
    await click(finalLabel);
    expect(mocks.finalize).toHaveBeenCalledTimes(1);
    expect(mocks.finalize).toHaveBeenCalledWith({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 103,
    });
    expect(host.textContent).toContain(finalTitle);
  });

  it("saving additions invalidates prior approval and subsequent finalization advances the preparation form's CAS too", async () => {
    const fixture = data();
    fixture.completion = completion();
    mocks.preparation
      .mockResolvedValueOnce({ saved: true, updatedAt: 103 })
      .mockResolvedValueOnce({ saved: true, updatedAt: 105 });
    mocks.finalize.mockResolvedValue(finalResult(104));
    await render(fixture);
    await input(additions(), "SYNTHETIC_AFTER_FINAL_ADDITION");
    expect(host.textContent).not.toContain(finalTitle);
    await click("שמירת הנקודות והתרגולים");
    expect(host.textContent).not.toContain(finalTitle);
    expect(button(finalLabel).disabled).toBe(false);
    await click(finalLabel);
    expect(mocks.finalize.mock.calls[0][0].expectedUpdatedAt).toBe(103);
    expect(host.textContent).toContain(finalTitle);
    await input(additions(), "SYNTHETIC_SECOND_ADDITION");
    await click("שמירת הנקודות והתרגולים");
    expect(mocks.preparation.mock.calls[1][0].expectedUpdatedAt).toBe(104);
    expect(host.textContent).not.toContain(finalTitle);
    expect(button(finalLabel).disabled).toBe(false);
  });

  it("finalization advances the shared CAS for the next refinement save without discarding saved answers", async () => {
    mocks.finalize.mockResolvedValue(finalResult(102));
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 103 });
    await render();
    await click(finalLabel);
    await click("עריכת הזוגיות הרצויה");
    await input(
      textarea("הזוגיות הרצויה"),
      "SYNTHETIC_RELATIONSHIP_AFTER_FINAL"
    );
    await click("שמירת הסעיף");
    expect(mocks.refinement.mock.calls[0][0]).toMatchObject({
      expectedUpdatedAt: 102,
      document: {
        intro: "SYNTHETIC_SAVED_OWNER_INTRO",
        relationship: "SYNTHETIC_RELATIONSHIP_AFTER_FINAL",
      },
      openAnswers: questions.map(question => ({
        question,
        answer: `SYNTHETIC_SAVED_${question}`,
      })),
    });
    expect(host.textContent).not.toContain(finalTitle);
  });

  it("does not mistake a stale completion for a current approval on reload", async () => {
    const fixture = data();
    fixture.completion = { ...completion(false), publishedRevision: 2 };
    await render(fixture);
    expect(host.textContent).not.toContain(finalTitle);
    expect(button(finalLabel).disabled).toBe(false);
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it("requires exact-match answers carried from a stale owner revision to be saved against the new publication before finalization", async () => {
    const fixture = data();
    fixture.refinement!.baseRevision = 2;
    fixture.refinement!.document.intro = "SYNTHETIC_STALE_OWNER";
    fixture.completion = { ...completion(false), publishedRevision: 2 };
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    mocks.finalize.mockResolvedValue(finalResult());
    await render(fixture);
    expect(visible().textContent).toContain("SYNTHETIC_PUBLISHED_INTRO");
    expect(visible().textContent).not.toContain("SYNTHETIC_STALE_OWNER");
    expect(
      host.querySelectorAll('section[aria-label="פרטים להשלמה שלך"] textarea')
    ).toHaveLength(0);
    expect(host.textContent).toContain(`SYNTHETIC_SAVED_${questions[0]}`);
    expect(button(finalLabel).disabled).toBe(true);
    expect(button("הורדת המפה (Word)").disabled).toBe(true);
    await click("שמירת ההשלמות");
    expect(mocks.refinement).toHaveBeenCalledTimes(1);
    expect(mocks.refinement).toHaveBeenCalledWith({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 100,
      document: fixture.published,
      openAnswers: fixture.refinement!.openAnswers,
    });
    expect(button(finalLabel).disabled).toBe(false);
    await click(finalLabel);
    expect(mocks.finalize.mock.calls[0][0].expectedUpdatedAt).toBe(101);
    expect(host.textContent).toContain(finalTitle);
  });

  it("keeps saved content on an ordinary completion failure and retries at the same CAS, never showing a false success", async () => {
    mocks.finalize
      .mockRejectedValueOnce(new Error("SYNTHETIC_PRIVATE_NETWORK_DETAIL"))
      .mockResolvedValueOnce(finalResult());
    await render();
    await click(finalLabel);
    expect(host.textContent).not.toContain(finalTitle);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "האישור לא נשמר"
    );
    expect(host.textContent).not.toContain("SYNTHETIC_PRIVATE_NETWORK_DETAIL");
    expect(host.textContent).toContain("SYNTHETIC_SAVED_OWNER_INTRO");
    expect(button(finalLabel).disabled).toBe(false);
    await click(finalLabel);
    expect(mocks.finalize).toHaveBeenCalledTimes(2);
    expect(mocks.finalize.mock.calls[1][0]).toEqual(
      mocks.finalize.mock.calls[0][0]
    );
    expect(host.textContent).toContain(finalTitle);
  });

  it("shows required-answer server precondition errors without losing saved content or claiming completion", async () => {
    mocks.finalize.mockRejectedValue({ data: { code: "PRECONDITION_FAILED" } });
    await render();
    await click(finalLabel);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "יש למלא ולשמור את הפרטים להשלמה"
    );
    expect(host.textContent).not.toContain(finalTitle);
    expect(host.textContent).toContain(`SYNTHETIC_SAVED_${questions[0]}`);
    expect(button(finalLabel).disabled).toBe(false);
    expect(mocks.refinement).not.toHaveBeenCalled();
  });

  it("blocks a stale finalization retry on CONFLICT, requires deliberate reload, then confirms only the refreshed version and CAS", async () => {
    const confirm = vi.spyOn(dom.window, "confirm").mockReturnValue(false);
    mocks.finalize
      .mockRejectedValueOnce({ data: { code: "CONFLICT" } })
      .mockResolvedValueOnce(finalResult(201));
    await render();
    await click(finalLabel);
    expect(host.textContent).not.toContain(finalTitle);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "המפה עודכנה מאז פתיחתה"
    );
    expect(button(finalLabel).disabled).toBe(true);
    expect(button("עריכת הסיכום האישי").disabled).toBe(true);
    await click(finalLabel);
    expect(mocks.finalize).toHaveBeenCalledTimes(1);
    await click("טעינת העמוד העדכני");
    expect(mocks.open).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    const refreshed = data();
    refreshed.publishedRevision = 4;
    refreshed.refinement!.baseRevision = 4;
    refreshed.preparation.updatedAt = 200;
    refreshed.published.intro = "SYNTHETIC_NEW_PUBLICATION";
    refreshed.refinement!.document.intro = "SYNTHETIC_CURRENT_OWNER";
    mocks.open.mockResolvedValue(refreshed);
    mocks.finalize.mockResolvedValue({
      saved: true,
      updatedAt: 201,
      completion: { ...completion(), publishedRevision: 4 },
    });
    await click("טעינת העמוד העדכני");
    expect(mocks.open).toHaveBeenCalledTimes(2);
    expect(button(finalLabel).disabled).toBe(false);
    expect(visible().textContent).toContain("SYNTHETIC_CURRENT_OWNER");
    await click(finalLabel);
    expect(mocks.finalize).toHaveBeenLastCalledWith({
      token,
      publishedRevision: 4,
      expectedUpdatedAt: 200,
    });
    expect(host.textContent).toContain(finalTitle);
  });

  it("disables approval and all section edit controls while the finalization mutation is pending", async () => {
    mocks.finalizing = true;
    await render();
    expect(button("שמירת האישור…").disabled).toBe(true);
    expect(button("עריכת הסיכום האישי").disabled).toBe(true);
    await click("שמירת האישור…");
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it("shows one client map only, removes original comparison and follow-up copy, and never renders the old response workflow", async () => {
    await render();
    const shown = visible();
    expect(
      shown.querySelectorAll('article[aria-label="מפת הקליק האישית"]')
    ).toHaveLength(1);
    expect(shown.textContent).toContain("SYNTHETIC_SAVED_OWNER_INTRO");
    expect(shown.textContent).not.toContain("SYNTHETIC_PUBLISHED_INTRO");
    expect(shown.textContent).not.toContain("SYNTHETIC_LEGACY_RESPONSE");
    expect(shown.querySelector('section[aria-label="תגובה למפה"]')).toBeNull();
    expect(shown.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(
      [...shown.querySelectorAll("summary")].some(item =>
        /מקורי|מקורית|מפת הילית/.test(item.textContent || "")
      )
    ).toBe(false);
    expect(shown.textContent).not.toMatch(
      /נברר יחד|עוד נשאר לברר|נשלים יחד|המשך ליווי|ליווי מתמשך|המפה המקורית|גרסת המקור|זה מרגיש מדויק לך\?/
    );
    expect(shown.textContent).toContain(
      "ייתכן שנגענו בהן בפגישה; אפשר להשלים כאן"
    );
    for (const label of [
      "הסיכום האישי",
      "הזוגיות הרצויה",
      "מה חשוב בחיפוש",
      "הגמישות שסיכמנו",
      "לשים לב בתחילת ההיכרות",
      "כיוון הקשר",
      "תקשורת וקרבה",
      "שגרה וקצב",
      "משפחה וילדים",
      "אורח חיים",
      "מרחק ומפגשים",
    ])
      expect(button(`עריכת ${label}`).textContent?.trim()).toBe("עריכה");
    expect(shown.innerHTML).not.toContain(token);
    expect(mocks.respond).not.toHaveBeenCalled();
  });

  it("never exports unsaved section words and exports/prints only saved content after finalization", async () => {
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    mocks.finalize.mockResolvedValue(finalResult());
    await render();
    await click("עריכת הסיכום האישי");
    await input(textarea("הסיכום האישי"), "SYNTHETIC_EXPORT_SAVED_ONLY");
    await click("הורדת המפה (Word)");
    await click("הדפסה או שמירה כ-PDF");
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.print).not.toHaveBeenCalled();
    expect(host.querySelector("[hidden]")?.textContent).not.toContain(
      "SYNTHETIC_EXPORT_SAVED_ONLY"
    );
    await click("שמירת הסעיף");
    await click(finalLabel);
    await click("הורדת המפה (Word)");
    expect(mocks.download).toHaveBeenCalledTimes(1);
    expect(mocks.download.mock.calls[0][0].refinement.document.intro).toBe(
      "SYNTHETIC_EXPORT_SAVED_ONLY"
    );
    await click("הדפסה או שמירה כ-PDF");
    const printNode = mocks.print.mock.calls[0][0] as HTMLElement;
    expect(printNode.hidden).toBe(true);
    expect(printNode.textContent).toContain("SYNTHETIC_EXPORT_SAVED_ONLY");
    await click("עריכת הסיכום האישי");
    await input(textarea("הסיכום האישי"), "SYNTHETIC_DO_NOT_EXPORT");
    expect(host.querySelector("[hidden]")?.textContent).not.toContain(
      "SYNTHETIC_DO_NOT_EXPORT"
    );
    await click("הורדת המפה (Word)");
    expect(mocks.download).toHaveBeenCalledTimes(1);
  });
});

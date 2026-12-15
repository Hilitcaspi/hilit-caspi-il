import * as React from "react";
import { act, createElement } from "react";
import { createRequire } from "node:module";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  emptyClickMap,
  type ClickMapDocument,
  type ClickMapProfileContext,
} from "@shared/clickMap";
import ClickMapOwnerWorkspace, {
  type SavedClickMapRefinement,
} from "./ClickMapOwnerWorkspace";
import ClickMapPublic from "../pages/ClickMapPublic";

// The suite must really execute with a DOM, never silently skip these regressions.
// CLICK_MAP_TEST_DOM may point to an external jsdom install in older checkouts.
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.CLICK_MAP_TEST_DOM || "jsdom");
const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  refinement: vi.fn(),
  preparation: vi.fn(),
  respond: vi.fn(),
  download: vi.fn(),
  print: vi.fn(),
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
const questions = [
  "SYNTHETIC_QUESTION_FIRST",
  "SYNTHETIC_QUESTION_SECOND",
  "SYNTHETIC_QUESTION_THIRD",
];
const makePublished = (): ClickMapDocument => ({
  ...emptyClickMap(),
  intro: "SYNTHETIC_STAFF_INTRO",
  relationship: "SYNTHETIC_STAFF_RELATIONSHIP",
  priorities: [
    {
      title: "SYNTHETIC_PRIORITY",
      detail: "SYNTHETIC_PRIORITY_DETAIL",
      source: "said",
    },
  ],
  flexibility: [
    {
      title: "SYNTHETIC_FLEXIBILITY",
      detail: "SYNTHETIC_FLEXIBILITY_DETAIL",
      source: "said",
    },
  ],
  watchFor: [
    {
      title: "SYNTHETIC_WATCH",
      detail: "SYNTHETIC_WATCH_DETAIL",
      source: "impression",
    },
  ],
  openQuestions: [...questions],
  compass: [
    {
      area: "direction",
      summary: "SYNTHETIC_DIRECTION",
      kind: "anchor",
      source: "said",
    },
  ],
});
const makeProfile = (): ClickMapProfileContext => ({
  photoUrl: "https://images.example.test/synthetic-owner.jpg",
  facts: [
    { key: "age", label: "גיל", value: "SYNTHETIC_AGE" },
    { key: "city", label: "מקום מגורים", value: "SYNTHETIC_CITY" },
  ],
  dna: {
    code: "anchor",
    label: "SYNTHETIC_DNA",
    subtitle: "SYNTHETIC_DNA_SUBTITLE",
  },
  knownAnswers: { family: "SYNTHETIC_PROFILE_FAMILY" },
});
const publicData = () => ({
  profile: { firstName: "SYNTHETIC_OWNER", gender: "female" as const },
  profileContext: makeProfile(),
  published: makePublished(),
  publishedRevision: 3,
  publishedAt: 90,
  preparation: {
    answers: {
      relationship: "SYNTHETIC_SAVED_PREP",
      family: "",
      additions: "SYNTHETIC_SAVED_ADDITION",
      strength: "SYNTHETIC_SAVED_STRENGTH",
    },
    updatedAt: 100,
  },
  refinement: null as SavedClickMapRefinement | null,
  response: null,
  expiresAt: 1800000000000,
});

let dom: any;
let root: Root | null;
let host: HTMLElement;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.download.mockResolvedValue(undefined);
  mocks.print.mockResolvedValue(undefined);
  dom = new JSDOM(
    "<!doctype html><html><body><div id='test'></div></body></html>",
    {
      url: "https://hilitcaspi.com/click-map",
    }
  );
  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLTextAreaElement",
    "HTMLSelectElement",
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
const render = async (element: React.ReactElement) => {
  if (!root) {
    const { createRoot } = await import("react-dom/client");
    root = createRoot(host);
  }
  await act(async () => root!.render(element));
};
const button = (text: string, scope: ParentNode = host): HTMLButtonElement => {
  const result = [...scope.querySelectorAll("button")].find(
    item => item.textContent?.trim() === text
  );
  expect(result, `button: ${text}`).toBeTruthy();
  return result!;
};
const click = async (text: string, scope: ParentNode = host) => {
  await act(async () => button(text, scope).click());
};
const field = (text: string, scope: ParentNode = host): HTMLTextAreaElement => {
  const label = [...scope.querySelectorAll("label")].find(item => {
    const labelOnly = item.cloneNode(true) as HTMLElement;
    labelOnly
      .querySelectorAll("textarea, select, input")
      .forEach(control => control.remove());
    return labelOnly.textContent?.trim() === text;
  });
  const result = label?.querySelector("textarea");
  expect(result, `textarea label: ${text}`).toBeTruthy();
  return result!;
};
const input = async (textarea: HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(textarea, value);
    textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
};
const submit = async (form: HTMLFormElement) => {
  await act(async () => {
    form.dispatchEvent(
      new dom.window.Event("submit", { bubbles: true, cancelable: true })
    );
  });
};
const ownerForm = () =>
  host.querySelector<HTMLFormElement>(
    'form[aria-label="עריכת המפה ותשובות לשאלות פתוחות"]'
  )!;
const preparationForm = () =>
  host.querySelector<HTMLFormElement>(
    'form[aria-label="הוספת נקודות אישיות למפה"]'
  )!;
const additionsField = () =>
  field("הנקודות שלך במפה · במילים שלך", preparationForm());
const mountPublic = async (data = publicData()) => {
  dom.window.location.hash = token;
  mocks.open.mockResolvedValue(data);
  await render(createElement(ClickMapPublic));
  expect(mocks.open).toHaveBeenCalledWith({ token });
};
const workspace = (
  published: ClickMapDocument,
  props: Partial<React.ComponentProps<typeof ClickMapOwnerWorkspace>> = {},
  key = "owner"
) =>
  createElement(ClickMapOwnerWorkspace, {
    key,
    token,
    published,
    publishedRevision: 3,
    firstName: "SYNTHETIC_OWNER",
    gender: "female",
    preparationUpdatedAt: 100,
    onSaved: vi.fn(),
    onReload: vi.fn(),
    ...props,
  });
const assertOriginalUnchanged = (
  published: ClickMapDocument,
  serialized: string
) => expect(JSON.stringify(published)).toBe(serialized);

// Real components and real DOM events; only RPC boundaries and native file/dialog helpers are mocked.
describe("owner refinement editing, saving and reloading", () => {
  it("saves a complete independently edited owner document, calls onSaved with that full document, and reloads it without mutating the original", async () => {
    const published = makePublished();
    const original = JSON.stringify(published);
    const onSaved = vi.fn();
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    await render(workspace(published, { onSaved }));
    expect(button("שמירת הדיוקים והתשובות").disabled).toBe(true);
    expect(mocks.refinement).not.toHaveBeenCalled();
    await click("עריכה ודיוק המפה");
    await input(field("הפתיחה בניסוח שלך"), "SYNTHETIC_OWNER_INTRO");
    await input(
      field("הזוגיות שחשוב לי לבנות"),
      "SYNTHETIC_OWNER_RELATIONSHIP"
    );
    for (const section of [
      "מה חשוב בחיפוש",
      "הגמישות שלי",
      "לשים לב בתחילת ההיכרות",
    ]) {
      await input(
        field(`${section} · כותרת 1`),
        `SYNTHETIC_OWNER_TITLE_${section}`
      );
      await input(
        field(`${section} · פירוט 1`),
        `SYNTHETIC_OWNER_DETAIL_${section}`
      );
    }
    await click("הוספת נקודה · מה חשוב בחיפוש");
    await input(field("מה חשוב בחיפוש · כותרת 2"), "SYNTHETIC_OWNER_EXTRA");
    await input(
      field("מה חשוב בחיפוש · פירוט 2"),
      "SYNTHETIC_OWNER_EXTRA_DETAIL"
    );
    await click(
      "הסרת נקודה",
      host.querySelector('section[aria-label="דיוק הגמישות שלי"]')!
    );
    const compassDetails = [...host.querySelectorAll("details")].find(
      item =>
        item.querySelector("summary")?.textContent === "דיוק ששת תחומי הקשר"
    )!;
    compassDetails.open = true;
    await input(field("כיוון הקשר · הניסוח שלך"), "SYNTHETIC_OWNER_DIRECTION");
    const directionKind = [...compassDetails.querySelectorAll("label")]
      .find(item => item.textContent?.startsWith("כיוון הקשר · משמעות בחיפוש"))!
      .querySelector("select")!;
    await act(async () => {
      directionKind.value = "flexible";
      directionKind.dispatchEvent(
        new dom.window.Event("change", { bubbles: true })
      );
    });
    await input(field(questions[0]), "SYNTHETIC_OWNER_ANSWER");
    const expected: ClickMapDocument = {
      ...published,
      intro: "SYNTHETIC_OWNER_INTRO",
      relationship: "SYNTHETIC_OWNER_RELATIONSHIP",
      priorities: [
        {
          title: "SYNTHETIC_OWNER_TITLE_מה חשוב בחיפוש",
          detail: "SYNTHETIC_OWNER_DETAIL_מה חשוב בחיפוש",
          source: "said",
        },
        {
          title: "SYNTHETIC_OWNER_EXTRA",
          detail: "SYNTHETIC_OWNER_EXTRA_DETAIL",
          source: "said",
        },
      ],
      flexibility: [],
      watchFor: [
        {
          title: "SYNTHETIC_OWNER_TITLE_לשים לב בתחילת ההיכרות",
          detail: "SYNTHETIC_OWNER_DETAIL_לשים לב בתחילת ההיכרות",
          source: "impression",
        },
      ],
      compass: [
        {
          area: "direction",
          summary: "SYNTHETIC_OWNER_DIRECTION",
          kind: "flexible",
          source: "said",
        },
      ],
    };
    const openAnswers = questions.map((question, index) => ({
      question,
      answer: index === 0 ? "SYNTHETIC_OWNER_ANSWER" : "",
    }));
    await submit(ownerForm());
    expect(mocks.refinement).toHaveBeenCalledTimes(1);
    expect(mocks.refinement).toHaveBeenCalledWith({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 100,
      document: expected,
      openAnswers,
    });
    const saved = {
      baseRevision: 3,
      document: expected,
      openAnswers,
      updatedAt: 101,
    };
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(onSaved.mock.calls[0][0].document).not.toBe(published);
    expect(button("שמירת הדיוקים והתשובות").disabled).toBe(true);
    assertOriginalUnchanged(published, original);
    await render(
      workspace(
        published,
        { refinement: saved, preparationUpdatedAt: 101 },
        "reloaded"
      )
    );
    const primaryMap = host.querySelector(
      'article[aria-label="מפת הקליק האישית"]'
    )!;
    expect(primaryMap.textContent).toContain("SYNTHETIC_OWNER_INTRO");
    expect(primaryMap.textContent).toContain("SYNTHETIC_OWNER_EXTRA");
    expect(primaryMap.textContent).not.toContain("SYNTHETIC_STAFF_INTRO");
    expect(field(questions[0]).value).toBe("SYNTHETIC_OWNER_ANSWER");
    await click("עריכה ודיוק המפה");
    expect(field("הזוגיות שחשוב לי לבנות").value).toBe(expected.relationship);
    expect(field("כיוון הקשר · הניסוח שלך").value).toBe(
      "SYNTHETIC_OWNER_DIRECTION"
    );
    expect(
      host.querySelector('section[aria-label="דיוק הגמישות שלי"] textarea')
    ).toBeNull();
    assertOriginalUnchanged(published, original);
  });

  it.each(questions)(
    "answers and explicitly clears %s with a persistent save/reload",
    async question => {
      const published = makePublished();
      const original = JSON.stringify(published);
      const onSaved = vi.fn();
      mocks.refinement
        .mockResolvedValueOnce({ saved: true, updatedAt: 101 })
        .mockResolvedValueOnce({ saved: true, updatedAt: 102 });
      await render(workspace(published, { onSaved }));
      await input(field(question), `  SYNTHETIC_ANSWER_${question}  `);
      await submit(ownerForm());
      const saved = onSaved.mock.calls[0][0] as SavedClickMapRefinement;
      expect(saved.openAnswers).toEqual(
        questions.map(value => ({
          question: value,
          answer: value === question ? `SYNTHETIC_ANSWER_${question}` : "",
        }))
      );
      expect(saved.document).toEqual(published);
      await render(
        workspace(
          published,
          { refinement: saved, preparationUpdatedAt: 101, onSaved },
          "answered"
        )
      );
      expect(field(question).value).toBe(`SYNTHETIC_ANSWER_${question}`);
      await input(field(question), "");
      await submit(ownerForm());
      expect(mocks.refinement).toHaveBeenLastCalledWith({
        token,
        publishedRevision: 3,
        expectedUpdatedAt: 101,
        document: published,
        openAnswers: questions.map(value => ({ question: value, answer: "" })),
      });
      const cleared = onSaved.mock.calls[1][0] as SavedClickMapRefinement;
      await render(
        workspace(
          published,
          { refinement: cleared, preparationUpdatedAt: 102 },
          "cleared"
        )
      );
      expect(field(question).value).toBe("");
      expect(button("שמירת הדיוקים והתשובות").disabled).toBe(true);
      assertOriginalUnchanged(published, original);
    }
  );

  it("keeps every existing answer when changing just one question", async () => {
    const published = makePublished();
    const refinement: SavedClickMapRefinement = {
      baseRevision: 3,
      document: structuredClone(published),
      openAnswers: questions.map(question => ({
        question,
        answer: `SYNTHETIC_EXISTING_${question}`,
      })),
      updatedAt: 100,
    };
    const original = JSON.stringify(refinement);
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    await render(workspace(published, { refinement }));
    await input(field(questions[1]), "SYNTHETIC_CHANGED_SECOND");
    await submit(ownerForm());
    expect(mocks.refinement.mock.calls[0][0].openAnswers).toEqual([
      refinement.openAnswers[0],
      { question: questions[1], answer: "SYNTHETIC_CHANGED_SECOND" },
      refinement.openAnswers[2],
    ]);
    expect(JSON.stringify(refinement)).toBe(original);
  });

  it("preserves edited summary and all answers after ordinary failure and retries the original CAS", async () => {
    const onSaved = vi.fn();
    mocks.refinement
      .mockRejectedValueOnce(new Error("SYNTHETIC_NETWORK_FAILURE"))
      .mockResolvedValueOnce({ saved: true, updatedAt: 101 });
    await render(workspace(makePublished(), { onSaved }));
    await click("עריכה ודיוק המפה");
    await input(field("הפתיחה בניסוח שלך"), "SYNTHETIC_UNSAVED_INTRO");
    for (const question of questions)
      await input(field(question), `SYNTHETIC_LOCAL_${question}`);
    await submit(ownerForm());
    expect(field("הפתיחה בניסוח שלך").value).toBe("SYNTHETIC_UNSAVED_INTRO");
    for (const question of questions)
      expect(field(question).value).toBe(`SYNTHETIC_LOCAL_${question}`);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "הטקסט שלך נשאר כאן"
    );
    expect(button("שמירת הדיוקים והתשובות").disabled).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
    await submit(ownerForm());
    expect(mocks.refinement).toHaveBeenCalledTimes(2);
    expect(mocks.refinement.mock.calls[1][0]).toEqual(
      mocks.refinement.mock.calls[0][0]
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("preserves local text on CONFLICT, blocks blind retries even after more edits, and reloads only after confirmation", async () => {
    const onReload = vi.fn();
    const onSaved = vi.fn();
    const confirm = vi.spyOn(dom.window, "confirm").mockReturnValue(false);
    mocks.refinement.mockRejectedValue({ data: { code: "CONFLICT" } });
    await render(workspace(makePublished(), { onSaved, onReload }));
    await click("עריכה ודיוק המפה");
    await input(field("הפתיחה בניסוח שלך"), "SYNTHETIC_CONFLICT_INTRO");
    await input(field(questions[0]), "SYNTHETIC_CONFLICT_ANSWER");
    await submit(ownerForm());
    expect(field("הפתיחה בניסוח שלך").value).toBe("SYNTHETIC_CONFLICT_INTRO");
    expect(field(questions[0]).value).toBe("SYNTHETIC_CONFLICT_ANSWER");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "הטקסט שלך נשאר כאן ולא נשמר"
    );
    expect(button("שמירת הדיוקים והתשובות").disabled).toBe(true);
    await input(field(questions[1]), "SYNTHETIC_MORE_LOCAL_TEXT");
    await submit(ownerForm());
    expect(mocks.refinement).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    await click("טעינת העמוד העדכני");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(onReload).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await click("טעינת העמוד העדכני");
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("shows a new publication rather than a stale owner map and carries answers only for exact matching questions, never by position", async () => {
    const published = {
      ...makePublished(),
      intro: "SYNTHETIC_NEW_PUBLICATION",
      relationship: "SYNTHETIC_NEW_RELATIONSHIP",
      openQuestions: [
        questions[2],
        "SYNTHETIC_NEW_QUESTION",
        `${questions[0]}?`,
        questions[1],
      ],
    };
    const stale: SavedClickMapRefinement = {
      baseRevision: 2,
      document: { ...makePublished(), intro: "SYNTHETIC_STALE_OWNER_INTRO" },
      openAnswers: questions.map(question => ({
        question,
        answer: `SYNTHETIC_OLD_${question}`,
      })),
      updatedAt: 99,
    };
    const original = JSON.stringify({ published, stale });
    const onSaved = vi.fn();
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    await render(workspace(published, { refinement: stale, onSaved }));
    expect(host.textContent).toContain("הילית פרסמה גרסה חדשה");
    const primaryMap = ownerForm().previousElementSibling!;
    expect(primaryMap.matches('article[aria-label="מפת הקליק האישית"]')).toBe(
      true
    );
    expect(primaryMap.textContent).toContain("SYNTHETIC_NEW_PUBLICATION");
    expect(primaryMap.textContent).not.toContain("SYNTHETIC_STALE_OWNER_INTRO");
    expect(field(questions[2]).value).toBe(`SYNTHETIC_OLD_${questions[2]}`);
    expect(field("SYNTHETIC_NEW_QUESTION").value).toBe("");
    expect(field(`${questions[0]}?`).value).toBe("");
    expect(field(questions[1]).value).toBe(`SYNTHETIC_OLD_${questions[1]}`);
    await click("עריכה ודיוק המפה");
    expect(field("הפתיחה בניסוח שלך").value).toBe("SYNTHETIC_NEW_PUBLICATION");
    await input(field("SYNTHETIC_NEW_QUESTION"), "SYNTHETIC_NEW_ANSWER");
    await submit(ownerForm());
    expect(onSaved.mock.calls[0][0].document).toEqual(published);
    expect(mocks.refinement.mock.calls[0][0].openAnswers).toEqual([
      { question: questions[2], answer: `SYNTHETIC_OLD_${questions[2]}` },
      { question: "SYNTHETIC_NEW_QUESTION", answer: "SYNTHETIC_NEW_ANSWER" },
      { question: `${questions[0]}?`, answer: "" },
      { question: questions[1], answer: `SYNTHETIC_OLD_${questions[1]}` },
    ]);
    expect(JSON.stringify({ published, stale })).toBe(original);
  });
});

describe("real public root shared contribution clock and saved product", () => {
  it("advances preparation CAS after a refinement save without dropping unsaved preparation or older saved answers", async () => {
    const data = publicData();
    const original = JSON.stringify(data);
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    mocks.preparation.mockResolvedValue({ saved: true, updatedAt: 102 });
    await mountPublic(data);
    await input(additionsField(), "SYNTHETIC_LOCAL_ADDITION");
    await input(field(questions[0]), "SYNTHETIC_NEW_OPEN_ANSWER");
    await click("עריכה ודיוק המפה");
    await input(field("הפתיחה בניסוח שלך"), "SYNTHETIC_REFINED_INTRO");
    await submit(ownerForm());
    expect(mocks.refinement.mock.calls[0][0].expectedUpdatedAt).toBe(100);
    expect(additionsField().value).toBe("SYNTHETIC_LOCAL_ADDITION");
    expect(button("הורדת המפה (Word)").disabled).toBe(true);
    await submit(preparationForm());
    expect(mocks.preparation).toHaveBeenCalledTimes(1);
    expect(mocks.preparation).toHaveBeenCalledWith({
      token,
      expectedUpdatedAt: 101,
      answers: { additions: "SYNTHETIC_LOCAL_ADDITION" },
    });
    expect(field(questions[0]).value).toBe("SYNTHETIC_NEW_OPEN_ANSWER");
    await click("הורדת המפה (Word)");
    const options = mocks.download.mock.calls[0][0];
    expect(options.preparation).toEqual({
      ...data.preparation.answers,
      additions: "SYNTHETIC_LOCAL_ADDITION",
    });
    expect(options.refinement).toEqual({
      baseRevision: 3,
      updatedAt: 101,
      document: { ...data.published, intro: "SYNTHETIC_REFINED_INTRO" },
      openAnswers: questions.map((question, index) => ({
        question,
        answer: index === 0 ? "SYNTHETIC_NEW_OPEN_ANSWER" : "",
      })),
    });
    expect(options.document).toEqual(data.published);
    expect(JSON.stringify(data)).toBe(original);
  });

  it("advances refinement CAS after a preparation save while retaining unsaved owner answers and the complete saved document", async () => {
    const data = publicData();
    const original = JSON.stringify(data);
    mocks.preparation.mockResolvedValue({ saved: true, updatedAt: 101 });
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 102 });
    await mountPublic(data);
    for (const question of questions)
      await input(field(question), `SYNTHETIC_LOCAL_${question}`);
    await click("עריכה ודיוק המפה");
    await input(
      field("הזוגיות שחשוב לי לבנות"),
      "SYNTHETIC_OWNER_RELATIONSHIP"
    );
    await input(additionsField(), "SYNTHETIC_PREP_FIRST");
    await submit(preparationForm());
    expect(mocks.preparation.mock.calls[0][0].expectedUpdatedAt).toBe(100);
    for (const question of questions)
      expect(field(question).value).toBe(`SYNTHETIC_LOCAL_${question}`);
    expect(field("הזוגיות שחשוב לי לבנות").value).toBe(
      "SYNTHETIC_OWNER_RELATIONSHIP"
    );
    expect(button("הורדת המפה (Word)").disabled).toBe(true);
    await submit(ownerForm());
    expect(mocks.refinement).toHaveBeenCalledTimes(1);
    expect(mocks.refinement).toHaveBeenCalledWith({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 101,
      document: {
        ...data.published,
        relationship: "SYNTHETIC_OWNER_RELATIONSHIP",
      },
      openAnswers: questions.map(question => ({
        question,
        answer: `SYNTHETIC_LOCAL_${question}`,
      })),
    });
    expect(button("הורדת המפה (Word)").disabled).toBe(false);
    await click("הורדת המפה (Word)");
    expect(mocks.download.mock.calls[0][0].preparation).toEqual({
      ...data.preparation.answers,
      additions: "SYNTHETIC_PREP_FIRST",
    });
    expect(mocks.download.mock.calls[0][0].refinement).toEqual({
      baseRevision: 3,
      updatedAt: 102,
      document: {
        ...data.published,
        relationship: "SYNTHETIC_OWNER_RELATIONSHIP",
      },
      openAnswers: questions.map(question => ({
        question,
        answer: `SYNTHETIC_LOCAL_${question}`,
      })),
    });
    expect(JSON.stringify(data)).toBe(original);
  });

  it("blocks Word and print while either form is dirty and exports/prints only fully saved owner content", async () => {
    const data = publicData();
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    mocks.preparation.mockResolvedValue({ saved: true, updatedAt: 102 });
    await mountPublic(data);
    expect(button("הורדת המפה (Word)").disabled).toBe(false);
    expect(button("הדפסה או שמירה כ-PDF").disabled).toBe(false);
    await input(field(questions[0]), "SYNTHETIC_SAVED_OWNER_ANSWER");
    expect(button("הורדת המפה (Word)").disabled).toBe(true);
    expect(button("הדפסה או שמירה כ-PDF").disabled).toBe(true);
    await click("הורדת המפה (Word)");
    await click("הדפסה או שמירה כ-PDF");
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.print).not.toHaveBeenCalled();
    await submit(ownerForm());
    expect(button("הורדת המפה (Word)").disabled).toBe(false);
    await input(additionsField(), "SYNTHETIC_SAVED_NEW_ADDITION");
    expect(button("הורדת המפה (Word)").disabled).toBe(true);
    expect(button("הדפסה או שמירה כ-PDF").disabled).toBe(true);
    await click("הורדת המפה (Word)");
    await click("הדפסה או שמירה כ-PDF");
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.print).not.toHaveBeenCalled();
    await submit(preparationForm());
    expect(button("הדפסה או שמירה כ-PDF").disabled).toBe(false);
    await click("הורדת המפה (Word)");
    expect(mocks.download).toHaveBeenCalledTimes(1);
    expect(mocks.download.mock.calls[0][0]).toEqual({
      firstName: data.profile.firstName,
      gender: data.profile.gender,
      profileContext: data.profileContext,
      document: data.published,
      publishedRevision: 3,
      preparation: {
        ...data.preparation.answers,
        additions: "SYNTHETIC_SAVED_NEW_ADDITION",
      },
      refinement: {
        baseRevision: 3,
        document: data.published,
        updatedAt: 101,
        openAnswers: questions.map((question, index) => ({
          question,
          answer: index === 0 ? "SYNTHETIC_SAVED_OWNER_ANSWER" : "",
        })),
      },
    });
    await click("הדפסה או שמירה כ-PDF");
    expect(mocks.print).toHaveBeenCalledTimes(1);
    const printNode = mocks.print.mock.calls[0][0] as HTMLElement;
    expect(printNode.hidden).toBe(true);
    expect(printNode.textContent).toContain("SYNTHETIC_SAVED_OWNER_ANSWER");
    expect(printNode.textContent).toContain("SYNTHETIC_SAVED_NEW_ADDITION");
    expect(printNode.textContent).toContain("SYNTHETIC_SAVED_PREP");
    expect(printNode.textContent).toContain("SYNTHETIC_SAVED_STRENGTH");
  });

  it("keeps export blocked and local words intact after a refinement save failure", async () => {
    mocks.refinement.mockRejectedValue(new Error("SYNTHETIC_OFFLINE"));
    await mountPublic();
    await input(field(questions[0]), "SYNTHETIC_NOT_SAVED");
    await submit(ownerForm());
    expect(field(questions[0]).value).toBe("SYNTHETIC_NOT_SAVED");
    expect(button("הורדת המפה (Word)").disabled).toBe(true);
    expect(button("הדפסה או שמירה כ-PDF").disabled).toBe(true);
    expect(host.querySelector("[hidden]")?.textContent).not.toContain(
      "SYNTHETIC_NOT_SAVED"
    );
  });

  it("resets both dirty forms and their export guard when the fragment owner changes", async () => {
    await mountPublic();
    await input(field(questions[0]), "SYNTHETIC_PREVIOUS_OWNER_ANSWER");
    await input(additionsField(), "SYNTHETIC_PREVIOUS_OWNER_ADDITION");
    expect(button("הורדת המפה (Word)").disabled).toBe(true);
    const nextData = publicData();
    nextData.profile.firstName = "SYNTHETIC_NEXT_OWNER";
    mocks.open.mockResolvedValue(nextData);
    await act(async () => {
      dom.window.location.hash = "b".repeat(64);
      dom.window.dispatchEvent(new dom.window.Event("hashchange"));
    });
    expect(host.textContent).toContain("SYNTHETIC_NEXT_OWNER");
    expect(field(questions[0]).value).toBe("");
    expect(additionsField().value).toBe("SYNTHETIC_SAVED_ADDITION");
    expect(host.textContent).not.toContain("SYNTHETIC_PREVIOUS_OWNER_ANSWER");
    expect(host.textContent).not.toContain("SYNTHETIC_PREVIOUS_OWNER_ADDITION");
    expect(button("הורדת המפה (Word)").disabled).toBe(false);
    expect(button("הדפסה או שמירה כ-PDF").disabled).toBe(false);
    expect(mocks.refinement).not.toHaveBeenCalled();
    expect(mocks.preparation).not.toHaveBeenCalled();
  });
});

describe("profile hierarchy and private photo rendering", () => {
  it("places supplied profile/photo/DNA above the map and export, uses no-referrer, and removes a failed image harmlessly", async () => {
    await mountPublic();
    const profile = host.querySelector<HTMLElement>(
      'section[aria-label="מה כבר ידוע מהפרופיל שלך"]'
    )!;
    const exportSection = host.querySelector(
      'section[aria-label="הורדת התוצר והדפסה"]'
    )!;
    const owner = host.querySelector(
      'section[aria-label="דיוק עצמי של המפה"]'
    )!;
    expect(
      profile.compareDocumentPosition(exportSection) &
        dom.window.Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      profile.compareDocumentPosition(owner) &
        dom.window.Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    const image = profile.querySelector("img")!;
    expect(image.getAttribute("src")).toBe(
      "https://images.example.test/synthetic-owner.jpg"
    );
    expect(image.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(image.alt).toBe("תמונת הפרופיל של SYNTHETIC_OWNER");
    expect(profile.textContent).toContain("SYNTHETIC_CITY");
    expect(profile.textContent).toContain("SYNTHETIC_DNA");
    await act(async () => image.dispatchEvent(new dom.window.Event("error")));
    expect(profile.querySelector("img")).toBeNull();
    expect(profile.textContent).toContain("SYNTHETIC_CITY");
    expect(field(questions[0])).toBeTruthy();
    expect(mocks.refinement).not.toHaveBeenCalled();
    expect(mocks.preparation).not.toHaveBeenCalled();
  });

  it("renders supplied facts and the whole working map when no profile photo is available", async () => {
    const data = publicData();
    delete data.profileContext.photoUrl;
    await mountPublic(data);
    const profile = host.querySelector(
      'section[aria-label="מה כבר ידוע מהפרופיל שלך"]'
    )!;
    expect(profile.querySelector("img")).toBeNull();
    expect(profile.textContent).toContain("SYNTHETIC_CITY");
    expect(profile.textContent).toContain("SYNTHETIC_DNA");
    expect(field(questions[0]).value).toBe("");
    expect(button("הורדת המפה (Word)").disabled).toBe(false);
  });

  it("does not invent a profile or block the owner form if the entire optional context is absent", async () => {
    const { profileContext: _unused, ...data } = publicData();
    dom.window.location.hash = token;
    mocks.open.mockResolvedValue(data);
    await render(createElement(ClickMapPublic));
    expect(
      host.querySelector('section[aria-label="מה כבר ידוע מהפרופיל שלך"]')
    ).toBeNull();
    expect(field(questions[0]).value).toBe("");
    expect(button("הורדת המפה (Word)").disabled).toBe(false);
    expect(host.textContent).toContain("SYNTHETIC_STAFF_RELATIONSHIP");
  });
});

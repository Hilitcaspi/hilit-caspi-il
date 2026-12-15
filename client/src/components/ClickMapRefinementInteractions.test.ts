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
  finalize: vi.fn(),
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
      finalize: {
        useMutation: () => ({ mutateAsync: mocks.finalize, isPending: false }),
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
    item =>
      item.textContent?.trim() === text ||
      item.getAttribute("aria-label") === text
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
  const result =
    [...scope.querySelectorAll("textarea")].find(
      item => item.getAttribute("aria-label") === text
    ) ?? label?.querySelector("textarea");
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
    'form[aria-label="עריכת סעיף במפה"], form[aria-label="השלמת פרטים במפה"]'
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
    onFinalized: vi.fn(),
    onReload: vi.fn(),
    ...props,
  });
const assertOriginalUnchanged = (
  published: ClickMapDocument,
  serialized: string
) => expect(JSON.stringify(published)).toBe(serialized);

// Real components and real DOM events; only RPC boundaries and native file/dialog helpers are mocked.
describe("owner per-section refinement editing, saving and reloading", () => {
  it.each([
    ["הסיכום האישי", "intro"],
    ["הזוגיות הרצויה", "relationship"],
  ] as const)(
    "saves and reloads %s alone with the full document and answers intact",
    async (label, key) => {
      const published = makePublished();
      const original = JSON.stringify(published);
      const onSaved = vi.fn();
      mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
      await render(workspace(published, { onSaved }));
      expect(
        host.querySelector('form[aria-label="עריכת סעיף במפה"]')
      ).toBeNull();
      await click(`עריכת ${label}`);
      expect(
        host.querySelectorAll('form[aria-label="עריכת סעיף במפה"]')
      ).toHaveLength(1);
      expect(button("עריכת כיוון הקשר").disabled).toBe(true);
      await input(field(label), `  SYNTHETIC_OWNER_${key}  `);
      await submit(ownerForm());
      const document = { ...published, [key]: `SYNTHETIC_OWNER_${key}` };
      const openAnswers = questions.map(question => ({ question, answer: "" }));
      expect(mocks.refinement).toHaveBeenCalledTimes(1);
      expect(mocks.refinement).toHaveBeenCalledWith({
        token,
        publishedRevision: 3,
        expectedUpdatedAt: 100,
        document,
        openAnswers,
      });
      const saved = { baseRevision: 3, document, openAnswers, updatedAt: 101 };
      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(onSaved).toHaveBeenCalledWith(saved);
      expect(onSaved.mock.calls[0][0].document).not.toBe(published);
      expect(
        host.querySelector('form[aria-label="עריכת סעיף במפה"]')
      ).toBeNull();
      await render(
        workspace(
          published,
          { refinement: saved, preparationUpdatedAt: 101 },
          "reloaded"
        )
      );
      const map = host.querySelector('article[aria-label="מפת הקליק האישית"]')!;
      expect(map.textContent).toContain(`SYNTHETIC_OWNER_${key}`);
      expect(map.textContent).not.toContain(published[key]);
      await click(`עריכת ${label}`);
      expect(field(label).value).toBe(`SYNTHETIC_OWNER_${key}`);
      assertOriginalUnchanged(published, original);
    }
  );

  it.each([
    ["מה חשוב בחיפוש", "priorities"],
    ["הגמישות שסיכמנו", "flexibility"],
    ["לשים לב בתחילת ההיכרות", "watchFor"],
  ] as const)(
    "edits, adds, removes, saves and reloads %s without touching other sections",
    async (label, key) => {
      const published = makePublished();
      const original = JSON.stringify(published);
      const onSaved = vi.fn();
      mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
      await render(workspace(published, { onSaved }));
      await click(`עריכת ${label}`);
      await input(field(`${label}: כותרת 1`), "SYNTHETIC_EDITED_TITLE");
      await input(field(`${label}: פירוט 1`), "SYNTHETIC_EDITED_DETAIL");
      await click("הוספת נקודה");
      await input(field(`${label}: כותרת 2`), "SYNTHETIC_EXTRA_TITLE");
      await input(field(`${label}: פירוט 2`), "SYNTHETIC_EXTRA_DETAIL");
      await click(`הסרת נקודה 1 מתוך ${label}`);
      expect(field(`${label}: כותרת 1`).value).toBe("SYNTHETIC_EXTRA_TITLE");
      await submit(ownerForm());
      const expected = {
        ...published,
        [key]: [
          {
            title: "SYNTHETIC_EXTRA_TITLE",
            detail: "SYNTHETIC_EXTRA_DETAIL",
            source: "said",
          },
        ],
      };
      expect(mocks.refinement.mock.calls[0][0]).toEqual({
        token,
        publishedRevision: 3,
        expectedUpdatedAt: 100,
        document: expected,
        openAnswers: questions.map(question => ({ question, answer: "" })),
      });
      const saved = onSaved.mock.calls[0][0] as SavedClickMapRefinement;
      await render(
        workspace(
          published,
          { refinement: saved, preparationUpdatedAt: 101 },
          "list-reload"
        )
      );
      expect(
        host.querySelector('article[aria-label="מפת הקליק האישית"]')!
          .textContent
      ).toContain("SYNTHETIC_EXTRA_TITLE");
      await click(`עריכת ${label}`);
      expect(field(`${label}: פירוט 1`).value).toBe("SYNTHETIC_EXTRA_DETAIL");
      assertOriginalUnchanged(published, original);
    }
  );

  it.each([
    ["כיוון הקשר", "direction", "flexible", "said"],
    ["תקשורת וקרבה", "communication", "anchor", "open"],
    ["שגרה וקצב", "routine", "flexible", "open"],
    ["משפחה וילדים", "family", "anchor", "open"],
    ["אורח חיים", "lifestyle", "clarify", "open"],
    ["מרחק ומפגשים", "distance", "flexible", "open"],
  ] as const)(
    "edits and reloads compass %s inline, preserving source and other sections",
    async (label, area, kind, source) => {
      const published = makePublished();
      const original = JSON.stringify(published);
      const onSaved = vi.fn();
      mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
      await render(workspace(published, { onSaved }));
      await click(`עריכת ${label}`);
      await input(field(label), `SYNTHETIC_OWNER_${area}`);
      const select = host.querySelector<HTMLSelectElement>(
        `select[aria-label="משמעות בחיפוש: ${label}"]`
      )!;
      await act(async () => {
        select.value = kind;
        select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
      });
      await submit(ownerForm());
      const expectedCompass =
        area === "direction"
          ? [{ area, summary: `SYNTHETIC_OWNER_${area}`, kind, source }]
          : [
              ...published.compass,
              { area, summary: `SYNTHETIC_OWNER_${area}`, kind, source },
            ];
      expect(mocks.refinement.mock.calls[0][0].document).toEqual({
        ...published,
        compass: expectedCompass,
      });
      const saved = onSaved.mock.calls[0][0] as SavedClickMapRefinement;
      await render(
        workspace(
          published,
          { refinement: saved, preparationUpdatedAt: 101 },
          "compass-reload"
        )
      );
      expect(
        host.querySelector('article[aria-label="מפת הקליק האישית"]')!
          .textContent
      ).toContain(`SYNTHETIC_OWNER_${area}`);
      await click(`עריכת ${label}`);
      expect(field(label).value).toBe(`SYNTHETIC_OWNER_${area}`);
      assertOriginalUnchanged(published, original);
    }
  );

  it.each([
    ["הסיכום האישי", "הסיכום האישי"],
    ["הזוגיות הרצויה", "הזוגיות הרצויה"],
    ["מה חשוב בחיפוש", "מה חשוב בחיפוש: כותרת 1"],
    ["הגמישות שסיכמנו", "הגמישות שסיכמנו: פירוט 1"],
    ["לשים לב בתחילת ההיכרות", "לשים לב בתחילת ההיכרות: פירוט 1"],
    ["כיוון הקשר", "כיוון הקשר"],
  ])(
    "cancels %s without saving, mutating inputs, or discarding a separate unsaved answer",
    async (label, fieldLabel) => {
      const published = makePublished();
      const original = JSON.stringify(published);
      const onSaved = vi.fn();
      await render(workspace(published, { onSaved }));
      await input(field(questions[0]), "SYNTHETIC_KEEP_UNSAVED_ANSWER");
      await click(`עריכת ${label}`);
      const old = field(fieldLabel).value;
      await input(field(fieldLabel), "SYNTHETIC_CANCEL_THIS");
      await click("ביטול");
      expect(
        host.querySelector('form[aria-label="עריכת סעיף במפה"]')
      ).toBeNull();
      expect(field(questions[0]).value).toBe("SYNTHETIC_KEEP_UNSAVED_ANSWER");
      await click(`עריכת ${label}`);
      expect(field(fieldLabel).value).toBe(old);
      expect(mocks.refinement).not.toHaveBeenCalled();
      expect(onSaved).not.toHaveBeenCalled();
      assertOriginalUnchanged(published, original);
    }
  );

  it("clears an entire list and persists the empty list without silently restoring staff content", async () => {
    const published = makePublished();
    const onSaved = vi.fn();
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    await render(workspace(published, { onSaved }));
    await click("עריכת הגמישות שסיכמנו");
    await click("הסרת נקודה 1 מתוך הגמישות שסיכמנו");
    await submit(ownerForm());
    expect(mocks.refinement.mock.calls[0][0].document.flexibility).toEqual([]);
    await render(
      workspace(
        published,
        { refinement: onSaved.mock.calls[0][0], preparationUpdatedAt: 101 },
        "clear-list"
      )
    );
    expect(
      host.querySelector('article[aria-label="מפת הקליק האישית"]')!.textContent
    ).not.toContain("SYNTHETIC_FLEXIBILITY");
    await click("עריכת הגמישות שסיכמנו");
    expect(
      host.querySelector('form[aria-label="עריכת סעיף במפה"] textarea')
    ).toBeNull();
  });

  it.each(questions)(
    "saves, collapses, reopens and explicitly clears %s across reloads",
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
      expect(saved.document).toEqual(published);
      expect(saved.openAnswers).toEqual(
        questions.map(value => ({
          question: value,
          answer: value === question ? `SYNTHETIC_ANSWER_${question}` : "",
        }))
      );
      expect(
        host.querySelector(`textarea[aria-label="${question}"]`)
      ).toBeNull();
      expect(host.textContent).toContain(`SYNTHETIC_ANSWER_${question}`);
      await render(
        workspace(
          published,
          { refinement: saved, preparationUpdatedAt: 101, onSaved },
          "answered"
        )
      );
      expect(
        host.querySelector(`textarea[aria-label="${question}"]`)
      ).toBeNull();
      await click(`עריכת תשובה: ${question}`);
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
      await render(
        workspace(
          published,
          { refinement: onSaved.mock.calls[1][0], preparationUpdatedAt: 102 },
          "cleared"
        )
      );
      expect(field(question).value).toBe("");
      expect(button("שמירת ההשלמות").disabled).toBe(true);
      assertOriginalUnchanged(published, original);
    }
  );

  it("keeps every existing answer and saved owner section when changing just one question", async () => {
    const published = makePublished();
    const refinement: SavedClickMapRefinement = {
      baseRevision: 3,
      document: {
        ...structuredClone(published),
        intro: "SYNTHETIC_PRIOR_OWNER_INTRO",
      },
      openAnswers: questions.map(question => ({
        question,
        answer: `SYNTHETIC_EXISTING_${question}`,
      })),
      updatedAt: 100,
    };
    const original = JSON.stringify(refinement);
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    await render(workspace(published, { refinement }));
    await click(`עריכת תשובה: ${questions[1]}`);
    await input(field(questions[1]), "SYNTHETIC_CHANGED_SECOND");
    await submit(ownerForm());
    expect(mocks.refinement.mock.calls[0][0].openAnswers).toEqual([
      refinement.openAnswers[0],
      { question: questions[1], answer: "SYNTHETIC_CHANGED_SECOND" },
      refinement.openAnswers[2],
    ]);
    expect(mocks.refinement.mock.calls[0][0].document).toEqual(
      refinement.document
    );
    expect(JSON.stringify(refinement)).toBe(original);
  });

  it("saves an open section together with already typed answers and collapses both after success", async () => {
    const published = makePublished();
    const onSaved = vi.fn();
    mocks.refinement.mockResolvedValue({ saved: true, updatedAt: 101 });
    await render(workspace(published, { onSaved }));
    for (const question of questions)
      await input(field(question), `SYNTHETIC_LOCAL_${question}`);
    await click("עריכת הסיכום האישי");
    await input(field("הסיכום האישי"), "SYNTHETIC_WITH_ANSWERS");
    await click("שמירת הסעיף");
    expect(mocks.refinement.mock.calls[0][0]).toEqual({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 100,
      document: { ...published, intro: "SYNTHETIC_WITH_ANSWERS" },
      openAnswers: questions.map(question => ({
        question,
        answer: `SYNTHETIC_LOCAL_${question}`,
      })),
    });
    expect(host.querySelectorAll("textarea")).toHaveLength(0);
    expect(host.querySelector('form[aria-label="עריכת סעיף במפה"]')).toBeNull();
  });

  it("retains edited section and all answers after ordinary failure and retries the identical original CAS", async () => {
    const onSaved = vi.fn();
    mocks.refinement
      .mockRejectedValueOnce(new Error("SYNTHETIC_NETWORK_FAILURE"))
      .mockResolvedValueOnce({ saved: true, updatedAt: 101 });
    await render(workspace(makePublished(), { onSaved }));
    for (const question of questions)
      await input(field(question), `SYNTHETIC_LOCAL_${question}`);
    await click("עריכת הסיכום האישי");
    await input(field("הסיכום האישי"), "SYNTHETIC_UNSAVED_INTRO");
    await submit(ownerForm());
    expect(field("הסיכום האישי").value).toBe("SYNTHETIC_UNSAVED_INTRO");
    for (const question of questions)
      expect(field(question).value).toBe(`SYNTHETIC_LOCAL_${question}`);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "הטקסט שלך נשאר כאן"
    );
    expect(button("שמירת הסעיף").closest("fieldset")!.disabled).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
    await submit(ownerForm());
    expect(mocks.refinement).toHaveBeenCalledTimes(2);
    expect(mocks.refinement.mock.calls[1][0]).toEqual(
      mocks.refinement.mock.calls[0][0]
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("retains section and answer text on CONFLICT, blocks blind retries, and reloads only after confirmation", async () => {
    const onReload = vi.fn();
    const onSaved = vi.fn();
    const confirm = vi.spyOn(dom.window, "confirm").mockReturnValue(false);
    mocks.refinement.mockRejectedValue({ data: { code: "CONFLICT" } });
    await render(workspace(makePublished(), { onSaved, onReload }));
    await input(field(questions[0]), "SYNTHETIC_CONFLICT_ANSWER");
    await click("עריכת הסיכום האישי");
    await input(field("הסיכום האישי"), "SYNTHETIC_CONFLICT_INTRO");
    await submit(ownerForm());
    expect(field("הסיכום האישי").value).toBe("SYNTHETIC_CONFLICT_INTRO");
    expect(field(questions[0]).value).toBe("SYNTHETIC_CONFLICT_ANSWER");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "הטקסט שלך נשאר כאן ולא נשמר"
    );
    expect(button("שמירת הסעיף").closest("fieldset")!.disabled).toBe(true);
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

  it("uses a new publication instead of stale owner text and carries answers by exact question only", async () => {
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
    expect(host.textContent).toContain("פורסם סיכום מעודכן");
    const primaryMap = host.querySelector(
      'article[aria-label="מפת הקליק האישית"]'
    )!;
    expect(primaryMap.textContent).toContain("SYNTHETIC_NEW_PUBLICATION");
    expect(primaryMap.textContent).not.toContain("SYNTHETIC_STALE_OWNER_INTRO");
    expect(host.textContent).toContain(`SYNTHETIC_OLD_${questions[2]}`);
    expect(field("SYNTHETIC_NEW_QUESTION").value).toBe("");
    expect(field(`${questions[0]}?`).value).toBe("");
    await click(`עריכת תשובה: ${questions[1]}`);
    expect(field(questions[1]).value).toBe(`SYNTHETIC_OLD_${questions[1]}`);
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
    await click("עריכת הסיכום האישי");
    await input(field("הסיכום האישי"), "SYNTHETIC_REFINED_INTRO");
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
    expect(
      host.querySelector(`textarea[aria-label="${questions[0]}"]`)
    ).toBeNull();
    expect(host.textContent).toContain("SYNTHETIC_NEW_OPEN_ANSWER");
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
    await click("עריכת הזוגיות הרצויה");
    await input(field("הזוגיות הרצויה"), "SYNTHETIC_OWNER_RELATIONSHIP");
    await input(additionsField(), "SYNTHETIC_PREP_FIRST");
    await submit(preparationForm());
    expect(mocks.preparation.mock.calls[0][0].expectedUpdatedAt).toBe(100);
    for (const question of questions)
      expect(field(question).value).toBe(`SYNTHETIC_LOCAL_${question}`);
    expect(field("הזוגיות הרצויה").value).toBe("SYNTHETIC_OWNER_RELATIONSHIP");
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
      completion: null,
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
    const owner = host.querySelector('article[aria-label="מפת הקליק האישית"]')!;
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

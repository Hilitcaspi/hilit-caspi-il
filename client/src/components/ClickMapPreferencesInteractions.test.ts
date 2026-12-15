import {
  act,
  createElement,
  useState,
  type ReactElement,
  type ComponentProps,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLICK_MAP_PREFERENCE_KINDS,
  CLICK_MAP_PREFERENCE_TOPICS,
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_PROFILE_PENDING_NOTE,
  emptyClickMap,
  type ClickMapDocument,
  type ClickMapPreference,
} from "../../../shared/clickMap";
import ClickMapView, {
  clickMapPreferenceSections,
  type ClickMapPreferenceSection,
} from "./ClickMapView";
import ClickMapOwnerWorkspace, {
  type SavedClickMapRefinement,
} from "./ClickMapOwnerWorkspace";
import ClickMapPrintProduct from "./ClickMapPrintProduct";
import ClickMapPublic from "../pages/ClickMapPublic";
import ClickMapEditor from "../pages/ClickMapEditor";

// All boundary operations are mocked. These tests never call a real API or database.
const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  refinement: vi.fn(),
  preparation: vi.fn(),
  finalize: vi.fn(),
  teamSave: vi.fn(),
  publish: vi.fn(),
  other: vi.fn(),
  download: vi.fn(),
  print: vi.fn(),
  refetch: vi.fn(),
  teamData: null as any,
}));
vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ user: { role: "admin" }, loading: false, error: null }),
}));
vi.mock("wouter", () => ({ useRoute: () => [true, { singleId: "7" }] }));
vi.mock("@shared/clickMapExport", () => ({
  downloadClickMapExport: mocks.download,
}));
vi.mock("@shared/clickMapWorksheet", () => ({
  downloadClickMapWorksheet: mocks.download,
}));
vi.mock("@/lib/printClickMap", () => ({ printClickMapProduct: mocks.print }));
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
      save: {
        useMutation: () => ({ mutateAsync: mocks.teamSave, isPending: false }),
      },
      publish: {
        useMutation: () => ({ mutateAsync: mocks.publish, isPending: false }),
      },
      createLink: {
        useMutation: () => ({ mutateAsync: mocks.other, isPending: false }),
      },
      revoke: {
        useMutation: () => ({ mutateAsync: mocks.other, isPending: false }),
      },
      get: {
        useQuery: () => ({
          data: mocks.teamData,
          isPending: false,
          isFetching: false,
          isError: false,
          refetch: mocks.refetch,
        }),
      },
    },
  },
}));

const token = "a".repeat(64);
const yes = clickMapPreferenceSections.lookingFor;
const no = clickMapPreferenceSections.notForMe;
const preference = (
  patch: Partial<ClickMapPreference> = {}
): ClickMapPreference => ({
  title: "SYNTHETIC_PREFERENCE",
  detail: "SYNTHETIC_DETAIL",
  source: "profile",
  topic: "appearance",
  kind: "important",
  ...patch,
});
const legacy = (): ClickMapDocument => {
  const { lookingFor: _yes, notForMe: _no, ...map } = emptyClickMap();
  return {
    ...map,
    intro: "SYNTHETIC_INTRO",
    relationship: "SYNTHETIC_RELATIONSHIP",
    priorities: [
      {
        title: "SYNTHETIC_PRIORITY",
        detail: "SYNTHETIC_OLD_DETAIL",
        source: "said",
      },
    ],
    flexibility: [
      { title: "SYNTHETIC_FLEXIBILITY", detail: "", source: "impression" },
    ],
    watchFor: [{ title: "SYNTHETIC_WATCH", detail: "", source: "said" }],
    compass: [
      {
        area: "direction",
        summary: "SYNTHETIC_COMPASS",
        kind: "anchor",
        source: "profile",
      },
    ],
  };
};
const publicData = (published: ClickMapDocument | null = legacy()) => ({
  profile: { firstName: "SYNTHETIC_OWNER", gender: "female" as const },
  published,
  publishedRevision: published ? 3 : null,
  publishedAt: 90,
  preparation: { answers: {}, updatedAt: 100 },
  refinement: null,
  completion: null,
  response: null,
  expiresAt: 1800000000000,
});
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState({}, "", `/click-map#${token}`);
  mocks.refinement.mockResolvedValue({ updatedAt: 200 });
  mocks.preparation.mockResolvedValue({ updatedAt: 300 });
  mocks.finalize.mockResolvedValue({
    updatedAt: 400,
    completion: {
      publishedRevision: 3,
      confirmedAt: 400,
      isCurrent: true,
      reviewedAt: null,
    },
  });
  mocks.teamSave.mockResolvedValue({ revision: 4 });
  mocks.refetch.mockResolvedValue({ data: mocks.teamData });
  mocks.download.mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const render = async (element: ReactElement) => {
  await act(async () => root.render(element));
};
const section = (label: string) => {
  const result = host.querySelector<HTMLElement>(
    `section[aria-label="${label}"]`
  );
  expect(result, label).not.toBeNull();
  return result!;
};
const button = (label: string, scope: ParentNode = host) => {
  const result = Array.from(scope.querySelectorAll("button")).find(
    item =>
      item.textContent?.trim() === label ||
      item.getAttribute("aria-label") === label
  );
  expect(result, label).toBeTruthy();
  return result!;
};
const click = async (label: string, scope: ParentNode = host) => {
  await act(async () => button(label, scope).click());
};
const input = async (
  label: string,
  value: string,
  scope: ParentNode = host
) => {
  const field = scope.querySelector<HTMLTextAreaElement>(
    `textarea[aria-label="${label}"]`
  );
  expect(field, label).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(field, value);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const select = async (label: string, value: string) => {
  const field = host.querySelector<HTMLSelectElement>(
    `select[aria-label="${label}"]`
  );
  expect(field, label).toBeTruthy();
  await act(async () => {
    field!.value = value;
    field!.dispatchEvent(new Event("change", { bubbles: true }));
  });
};
const submit = async (form: HTMLFormElement) => {
  await act(async () => {
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true })
    );
  });
};
const owner = (
  published: ClickMapDocument,
  patch: Partial<ComponentProps<typeof ClickMapOwnerWorkspace>> = {}
) => {
  const onSaved = vi.fn();
  const onFinalized = vi.fn();
  return {
    onSaved,
    onFinalized,
    element: createElement(ClickMapOwnerWorkspace, {
      token,
      published,
      publishedRevision: 3,
      firstName: "SYNTHETIC_OWNER",
      gender: "female",
      preparationUpdatedAt: 100,
      onSaved,
      onFinalized,
      onReload: vi.fn(),
      ...patch,
    }),
  };
};
const ownerForm = () =>
  host.querySelector<HTMLFormElement>('form[aria-label="עריכת סעיף במפה"]')!;
const editPreference = async (key: ClickMapPreferenceSection) => {
  await click(`עריכת ${clickMapPreferenceSections[key]}`);
};

describe("Click Map preferences: real DOM interactions with synthetic maps", () => {
  it("renders both ordered empty prompts on legacy maps without inventing a refusal", async () => {
    await render(
      createElement(ClickMapView, {
        document: legacy(),
        firstName: "",
        gender: "female",
      })
    );
    expect(section(yes).textContent).toContain("עדיין לא פורט");
    expect(section(no).textContent).toContain("אין כאן הנחה לגבי גבולות");
    expect(host.textContent).not.toMatch(/קעקוע|tattoo/i);
    const titles = Array.from(host.querySelectorAll("h2")).map(
      item => item.textContent
    );
    expect(titles.indexOf(yes)).toBeLessThan(titles.indexOf(no));
    expect(host.textContent).toContain("זה הסיכום מהפגישה שלנו");
  });
  it("groups actual preferences appearance first and labels every topic and kind", async () => {
    const topics = Object.keys(
      CLICK_MAP_PREFERENCE_TOPICS
    ) as ClickMapPreference["topic"][];
    const map = {
      ...legacy(),
      lookingFor: [...topics].reverse().map((topic, i) =>
        preference({
          topic,
          title: `SYNTHETIC_${topic}`,
          kind: i % 2 ? "important" : "flexible",
        })
      ),
      notForMe: [
        preference({
          title: "SYNTHETIC_BOUNDARY",
          kind: "boundary",
          topic: "lifestyle",
        }),
      ],
    };
    await render(
      createElement(ClickMapView, {
        document: map,
        firstName: "",
        gender: "male",
        preview: true,
      })
    );
    expect(
      Array.from(section(yes).querySelectorAll("h3")).map(
        item => item.textContent
      )
    ).toEqual(topics.map(topic => CLICK_MAP_PREFERENCE_TOPICS[topic]));
    expect(section(yes).textContent).toContain(
      CLICK_MAP_PREFERENCE_KINDS.flexible
    );
    expect(section(no).textContent).toContain(
      CLICK_MAP_PREFERENCE_KINDS.boundary
    );
    expect(section(no).textContent).toContain("SYNTHETIC_BOUNDARY");
    expect(section(yes).textContent).toContain("מהפרופיל שלך");
  });
  it("adds, edits, removes and cancels locally without calling a boundary API", async () => {
    await render(owner(legacy()).element);
    await editPreference("notForMe");
    await click(`הוספת נקודה מתוך ${no}`);
    const title = host.querySelector<HTMLTextAreaElement>(
      `textarea[aria-label="${no}: כותרת 1"]`
    )!;
    expect(title.value).toBe("");
    await input(`${no}: כותרת 1`, "SYNTHETIC_CANCELLED");
    await click(`הוספת נקודה מתוך ${no}`);
    await input(`${no}: כותרת 2`, "SYNTHETIC_SECOND");
    await click(`הסרת נקודה 1 מתוך ${no}`);
    expect(
      host.querySelector<HTMLTextAreaElement>(
        `textarea[aria-label="${no}: כותרת 1"]`
      )!.value
    ).toBe("SYNTHETIC_SECOND");
    await click("ביטול", ownerForm());
    expect(section(no).textContent).toContain("עדיין לא פורט");
    expect(host.textContent).not.toContain("SYNTHETIC_SECOND");
    expect(mocks.refinement).not.toHaveBeenCalled();
    expect(button("סיימתי ואישרתי את המפה").disabled).toBe(false);
  });
  it("saves actual preference fields through refinement CAS, preserving all legacy fields and answers", async () => {
    const published = legacy();
    published.openQuestions = ["SYNTHETIC_QUESTION"];
    const saved: SavedClickMapRefinement = {
      baseRevision: 3,
      document: published,
      openAnswers: [
        { question: "SYNTHETIC_QUESTION", answer: "SYNTHETIC_ANSWER" },
      ],
      updatedAt: 100,
    };
    const state = owner(published, { refinement: saved });
    await render(state.element);
    await editPreference("lookingFor");
    await click(`הוספת נקודה מתוך ${yes}`);
    await input(`${yes}: כותרת 1`, " SYNTHETIC_NEW_TITLE ");
    await input(`${yes}: פירוט 1`, " SYNTHETIC_NEW_DETAIL ");
    await select(`${yes}: תחום 1`, "distance");
    await select(`${yes}: משמעות בחיפוש 1`, "flexible");
    expect(button("סיימתי ואישרתי את המפה").disabled).toBe(true);
    await submit(ownerForm());
    expect(mocks.refinement).toHaveBeenCalledTimes(1);
    const payload = mocks.refinement.mock.calls[0][0];
    expect(payload).toEqual({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 100,
      document: {
        ...published,
        lookingFor: [
          {
            title: "SYNTHETIC_NEW_TITLE",
            detail: "SYNTHETIC_NEW_DETAIL",
            topic: "distance",
            kind: "flexible",
            source: "written",
          },
        ],
      },
      openAnswers: saved.openAnswers,
    });
    expect(payload.document).not.toHaveProperty("phase");
    expect(payload.document).not.toHaveProperty("notForMe");
    expect(state.onSaved).toHaveBeenCalledWith({
      baseRevision: 3,
      document: payload.document,
      openAnswers: saved.openAnswers,
      updatedAt: 200,
    });
    expect(section(yes).textContent).toContain("SYNTHETIC_NEW_TITLE");
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
  it("edits an existing preference without changing the opposite section or other legacy content", async () => {
    const published = {
      ...legacy(),
      lookingFor: [preference()],
      notForMe: [preference({ title: "SYNTHETIC_NO", kind: "boundary" })],
    };
    await render(owner(published).element);
    await editPreference("lookingFor");
    await input(`${yes}: כותרת 1`, "SYNTHETIC_EDITED");
    await submit(ownerForm());
    const saved = mocks.refinement.mock.calls[0][0].document;
    expect(saved.lookingFor[0]).toEqual({
      ...published.lookingFor[0],
      title: "SYNTHETIC_EDITED",
      source: "written",
    });
    expect(saved.notForMe).toEqual(published.notForMe);
    expect(saved.priorities).toEqual(published.priorities);
    expect(saved.compass).toEqual(published.compass);
  });
  it("persists deleting a preference as an empty section rather than leaving an invisible old boundary", async () => {
    await render(
      owner({ ...legacy(), notForMe: [preference({ kind: "boundary" })] })
        .element
    );
    await editPreference("notForMe");
    await click(`הסרת נקודה 1 מתוך ${no}`);
    await submit(ownerForm());
    expect(mocks.refinement.mock.calls[0][0].document.notForMe).toEqual([]);
    expect(section(no).textContent).toContain("עדיין לא פורט");
  });
  it.each(["network", "conflict"])(
    "retains local preference text after %s failure",
    async failure => {
      mocks.refinement.mockRejectedValueOnce(
        failure === "conflict"
          ? { data: { code: "CONFLICT" } }
          : new Error("synthetic network failure")
      );
      await render(owner(legacy()).element);
      await editPreference("notForMe");
      await click(`הוספת נקודה מתוך ${no}`);
      await input(`${no}: כותרת 1`, "SYNTHETIC_UNSAVED");
      await input(`${no}: פירוט 1`, "SYNTHETIC_UNSAVED_DETAIL");
      await submit(ownerForm());
      expect(
        host.querySelector<HTMLTextAreaElement>(
          `textarea[aria-label="${no}: כותרת 1"]`
        )!.value
      ).toBe("SYNTHETIC_UNSAVED");
      expect(
        host.querySelector<HTMLTextAreaElement>(
          `textarea[aria-label="${no}: פירוט 1"]`
        )!.value
      ).toBe("SYNTHETIC_UNSAVED_DETAIL");
      expect(host.querySelector('[role="alert"]')!.textContent).toContain(
        "נשאר כאן"
      );
      expect(button("סיימתי ואישרתי את המפה").disabled).toBe(true);
      if (failure === "conflict") {
        expect(button("שמירת הסעיף").closest("fieldset")!.disabled).toBe(true);
        expect(button("טעינת העמוד העדכני")).toBeTruthy();
      } else {
        await submit(ownerForm());
        expect(mocks.refinement).toHaveBeenCalledTimes(2);
        expect(section(no).textContent).toContain("SYNTHETIC_UNSAVED");
      }
    }
  );
  it("limits additions to 12 and allows editing or removing an existing entry", async () => {
    await render(
      owner({
        ...legacy(),
        lookingFor: Array.from({ length: 12 }, (_, index) =>
          preference({ title: `SYNTHETIC_${index}` })
        ),
      }).element
    );
    await editPreference("lookingFor");
    expect(button(`הוספת נקודה מתוך ${yes}`).disabled).toBe(true);
    await click(`הסרת נקודה 12 מתוך ${yes}`);
    expect(button(`הוספת נקודה מתוך ${yes}`).disabled).toBe(false);
    await click(`הוספת נקודה מתוך ${yes}`);
    expect(button(`הוספת נקודה מתוך ${yes}`).disabled).toBe(true);
    expect(
      host.querySelector<HTMLTextAreaElement>(
        `textarea[aria-label="${yes}: כותרת 12"]`
      )!.value
    ).toBe("");
  });
  it("invalid preference title cannot be saved even when submit is dispatched directly", async () => {
    await render(owner(legacy()).element);
    await editPreference("lookingFor");
    await click(`הוספת נקודה מתוך ${yes}`);
    await submit(ownerForm());
    expect(mocks.refinement).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(
      host.querySelector<HTMLTextAreaElement>(
        `textarea[aria-label="${yes}: כותרת 1"]`
      )!.maxLength
    ).toBe(240);
    expect(
      host.querySelector<HTMLTextAreaElement>(
        `textarea[aria-label="${yes}: פירוט 1"]`
      )!.maxLength
    ).toBe(1000);
  });
  it("save is not finalization, and explicit finalization uses the advanced CAS clock", async () => {
    const published = legacy();
    function Harness() {
      const [saved, setSaved] = useState<SavedClickMapRefinement | null>(null);
      const [updatedAt, setUpdatedAt] = useState<number | null>(100);
      return createElement(ClickMapOwnerWorkspace, {
        token,
        published,
        publishedRevision: 3,
        firstName: "",
        gender: "female",
        preparationUpdatedAt: updatedAt,
        refinement: saved,
        onSaved: next => {
          setSaved(next);
          setUpdatedAt(next.updatedAt);
        },
        onReload: vi.fn(),
        onFinalized: vi.fn(),
      });
    }
    await render(createElement(Harness));
    await editPreference("notForMe");
    await click(`הוספת נקודה מתוך ${no}`);
    await input(`${no}: כותרת 1`, "SYNTHETIC_FINAL_BOUNDARY");
    await submit(ownerForm());
    expect(mocks.finalize).not.toHaveBeenCalled();
    await click("סיימתי ואישרתי את המפה");
    expect(mocks.finalize).toHaveBeenCalledWith({
      token,
      publishedRevision: 3,
      expectedUpdatedAt: 200,
    });
  });
  it("published before maps show known information and preparation only, even with stale completion", async () => {
    const data = {
      ...publicData({
        ...legacy(),
        phase: "before",
        relationship: "",
        priorities: [],
        lookingFor: [preference()],
      }),
      completion: {
        publishedRevision: 3,
        confirmedAt: 99,
        isCurrent: true,
        reviewedAt: null,
      },
      preparation: {
        answers: {
          lookingFor: "SYNTHETIC_PREP_YES",
          notForMe: "SYNTHETIC_PREP_NO",
        },
        updatedAt: 100,
      },
    };
    mocks.open.mockResolvedValue(data);
    await render(createElement(ClickMapPublic));
    const visible = host.cloneNode(true) as HTMLElement;
    visible.querySelectorAll("[hidden]").forEach(item => item.remove());
    expect(visible.textContent).toContain("המידע הידוע לקראת הפגישה");
    expect(
      visible.querySelector('form[aria-label="שאלות הכנה אישיות"]')
    ).not.toBeNull();
    expect(
      visible.querySelector('section[aria-label="אישור הנוסח הסופי"]')
    ).toBeNull();
    expect(visible.textContent).not.toContain("זה הסיכום מהפגישה שלנו");
    expect(visible.textContent).not.toContain("סיימתי ואישרתי את המפה");
    expect(visible.textContent).toContain(CLICK_MAP_PROFILE_PENDING_NOTE);
    expect(
      visible.querySelectorAll(`button[aria-label="עריכת ${yes}"]`)
    ).toHaveLength(0);
    expect(visible.textContent).toContain("SYNTHETIC_PREFERENCE");
    await click("הורדת דף עבודה");
    expect(mocks.download).toHaveBeenCalledWith(
      expect.objectContaining({
        document: data.published,
        answers: data.preparation.answers,
      })
    );
    const form = host.querySelector<HTMLFormElement>(
      'form[aria-label="שאלות הכנה אישיות"]'
    )!;
    const q = CLICK_MAP_QUESTIONS.find(item => item.id === "notForMe")!;
    const label = Array.from(form.querySelectorAll("label")).find(item =>
      item.textContent?.includes(q.title)
    )!;
    const textarea = label.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(textarea, "SYNTHETIC_UPDATED_PREP_NO");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submit(form);
    expect(mocks.preparation).toHaveBeenCalledWith({
      token,
      answers: { notForMe: "SYNTHETIC_UPDATED_PREP_NO" },
      expectedUpdatedAt: 100,
    });
    expect(mocks.refinement).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
  it("ordinary unpublished preparation stays unpublished and shows both neutral sections", async () => {
    mocks.open.mockResolvedValue(publicData(null));
    await render(createElement(ClickMapPublic));
    expect(section(yes).textContent).toContain("עדיין לא פורט");
    expect(section(no).textContent).toContain("אין כאן הנחה");
    expect(
      host.querySelector('form[aria-label="שאלות הכנה אישיות"]')
    ).not.toBeNull();
    expect(
      host.querySelector('section[aria-label="אישור הנוסח הסופי"]')
    ).toBeNull();
    const meetingCount = CLICK_MAP_QUESTIONS.filter(
      item => item.phase === "meeting"
    ).length;
    expect(host.textContent).toContain(
      `${meetingCount} נושאים לפגישה · אפשר לענות כאן מראש`
    );
  });
  it("direct owner workspace before guard never offers finalization", async () => {
    await render(owner({ ...legacy(), phase: "before" }).element);
    expect(
      host.querySelector('section[aria-label="אישור הנוסח הסופי"]')
    ).toBeNull();
    expect(host.textContent).not.toContain("סיום ואישור");
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
  it("print includes actual preference kinds, opposite section, saved answers and legacy empty prompts", async () => {
    await render(
      createElement(ClickMapPrintProduct, {
        firstName: "SYNTHETIC_OWNER",
        gender: "female",
        published: {
          ...legacy(),
          lookingFor: [preference({ kind: "flexible" })],
          notForMe: [
            preference({ title: "SYNTHETIC_PRINT_NO", kind: "boundary" }),
          ],
        },
        publishedRevision: 3,
        preparation: { lookingFor: "SYNTHETIC_PRINT_ANSWER" },
      })
    );
    expect(host.textContent).toContain(CLICK_MAP_PREFERENCE_KINDS.flexible);
    expect(host.textContent).toContain(CLICK_MAP_PREFERENCE_KINDS.boundary);
    expect(host.textContent).toContain("SYNTHETIC_PRINT_NO");
    expect(host.textContent).toContain("SYNTHETIC_PRINT_ANSWER");
    await render(
      createElement(ClickMapPrintProduct, {
        firstName: "",
        gender: "male",
        published: legacy(),
        publishedRevision: 3,
      })
    );
    expect(section(yes).textContent).toContain("עדיין לא פורט");
    expect(section(no).textContent).toContain("אין כאן הנחה");
  });
  it("before print ignores stale owner refinements and completion", async () => {
    await render(
      createElement(ClickMapPrintProduct, {
        firstName: "",
        gender: "female",
        published: {
          ...legacy(),
          phase: "before",
          lookingFor: [preference({ title: "SYNTHETIC_KNOWN" })],
        },
        publishedRevision: 3,
        refinement: {
          baseRevision: 3,
          document: {
            ...legacy(),
            notForMe: [preference({ title: "SYNTHETIC_STALE" })],
          },
          openAnswers: [],
          updatedAt: 100,
        },
        completion: {
          publishedRevision: 3,
          confirmedAt: 99,
          isCurrent: true,
          reviewedAt: null,
        },
      })
    );
    expect(host.textContent).toContain("SYNTHETIC_KNOWN");
    expect(host.textContent).not.toContain("SYNTHETIC_STALE");
    expect(host.textContent).not.toContain("הנוסח הסופי אושר");
    expect(host.textContent).not.toContain("זה הסיכום מהפגישה שלנו");
  });
  it("staff uses the same editable fields and source selector, preserving the draft via existing save", async () => {
    const draft = {
      ...legacy(),
      phase: "before" as const,
      relationship: "",
      priorities: [],
    };
    mocks.teamData = {
      profile: { id: 7, firstName: "SYNTHETIC_OWNER", gender: "female" },
      draft,
      revision: 3,
      published: draft,
      publishedRevision: 3,
      publishedAt: 90,
      preparation: null,
      refinement: null,
      response: null,
      completion: null,
      link: {
        active: true,
        expiresAt: 1800000000000,
        url: `https://hilitcaspi.com/click-map#${token}`,
      },
    };
    await render(createElement(ClickMapEditor));
    expect(host.textContent).toContain("לפני הפגישה · מידע ידוע והכנה");
    expect(button("WhatsApp המפה אחרי הפגישה").disabled).toBe(true);
    expect(button("פרסום עדכון למפה").disabled).toBe(false);
    const draftForm = host.querySelector<HTMLFormElement>(
      'form[aria-label="עריכת טיוטת מפת הקליק"]'
    )!;
    await click(`הוספת נקודה מתוך ${no}`, draftForm);
    await input(`${no}: כותרת 1`, "SYNTHETIC_STAFF_BOUNDARY");
    await input(`${no}: פירוט 1`, "SYNTHETIC_STAFF_DETAIL");
    await select(`${no}: תחום 1`, "values");
    await select(`${no}: משמעות בחיפוש 1`, "boundary");
    await select(`${no}: מקור 1`, "said");
    await submit(draftForm);
    expect(mocks.teamSave).toHaveBeenCalledWith({
      singleId: 7,
      expectedRevision: 3,
      document: {
        ...draft,
        notForMe: [
          {
            title: "SYNTHETIC_STAFF_BOUNDARY",
            detail: "SYNTHETIC_STAFF_DETAIL",
            topic: "values",
            kind: "boundary",
            source: "said",
          },
        ],
      },
    });
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.other).not.toHaveBeenCalled();
  });
});

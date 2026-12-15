import * as React from "react";
import { act, createElement } from "react";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyClickMap } from "@shared/clickMap";
import ClickMapEditor from "../pages/ClickMapEditor";
import ClickMapPublic, {
  ClickMapPreparationForm,
} from "../pages/ClickMapPublic";

// These regressions must execute with a real DOM, never silently skip.
// CLICK_MAP_TEST_DOM may point to an external jsdom installation.
const require = createRequire(import.meta.url);
const DOM = require(process.env.CLICK_MAP_TEST_DOM || "jsdom").JSDOM;
const mocks = vi.hoisted(() => ({
  respond: vi.fn(),
  finalize: vi.fn(),
  open: vi.fn(),
  preparation: vi.fn(),
  refinement: vi.fn(),
  publish: vi.fn(),
  createLink: vi.fn(),
  save: vi.fn(),
  revoke: vi.fn(),
  teamData: null as any,
  refetch: vi.fn(),
}));
vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ user: { role: "admin" }, loading: false, error: null }),
}));
vi.mock("wouter", () => ({ useRoute: () => [true, { singleId: "7" }] }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    clickMap: {
      get: {
        useQuery: () => ({
          data: mocks.teamData,
          isPending: false,
          isFetching: false,
          isError: false,
          refetch: mocks.refetch,
        }),
      },
      respond: {
        useMutation: () => ({ mutateAsync: mocks.respond, isPending: false }),
      },
      finalize: {
        useMutation: () => ({ mutateAsync: mocks.finalize, isPending: false }),
      },
      open: {
        useMutation: () => ({ mutateAsync: mocks.open, isPending: false }),
      },
      savePreparation: {
        useMutation: () => ({
          mutateAsync: mocks.preparation,
          isPending: false,
        }),
      },
      saveRefinement: {
        useMutation: () => ({
          mutateAsync: mocks.refinement,
          isPending: false,
        }),
      },
      publish: {
        useMutation: () => ({ mutateAsync: mocks.publish, isPending: false }),
      },
      createLink: {
        useMutation: () => ({
          mutateAsync: mocks.createLink,
          isPending: false,
        }),
      },
      save: {
        useMutation: () => ({ mutateAsync: mocks.save, isPending: false }),
      },
      revoke: {
        useMutation: () => ({ mutateAsync: mocks.revoke, isPending: false }),
      },
    },
  },
}));
const token = "a".repeat(64);
let dom: any;
let root: any;
let host: HTMLElement;
const mount = async (element: React.ReactElement) => {
  const { createRoot } = await import("react-dom/client");
  root = createRoot(host);
  await act(async () => {
    root.render(element);
  });
};
const click = async (text: string) => {
  const button = [...host.querySelectorAll("button")].find(
    button => button.textContent?.trim() === text
  );
  expect(button, text).toBeTruthy();
  await act(async () => {
    button!.click();
  });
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
const submit = async () => {
  await act(async () => {
    host
      .querySelector("form")!
      .dispatchEvent(
        new dom.window.Event("submit", { bubbles: true, cancelable: true })
      );
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  dom = new DOM(
    "<!doctype html><html><body><div id='test'></div></body></html>",
    { url: "https://hilitcaspi.com/click-map" }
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
  const draft = {
    ...emptyClickMap(),
    relationship: "SYNTHETIC_RELATIONSHIP",
    priorities: [
      { title: "SYNTHETIC_PRIORITY", detail: "", source: "said" as const },
    ],
  };
  mocks.teamData = {
    profile: {
      id: 7,
      firstName: "SYNTHETIC_NAME",
      gender: "female",
      phone: "0501234567",
    },
    draft,
    revision: 3,
    published: draft,
    publishedRevision: 3,
    publishedAt: 100,
    preparation: {
      answers: {
        relationship: "SYNTHETIC_BEFORE",
        additions: "SYNTHETIC_ADDITION",
      },
      updatedAt: 100,
    },
    response: null,
    link: {
      active: true,
      expiresAt: 1800000000000,
      url: `https://hilitcaspi.com/click-map#${token}`,
    },
  };
  mocks.refetch.mockResolvedValue({ data: mocks.teamData });
});
afterEach(async () => {
  if (root) {
    await act(async () => root.unmount());
    root = null;
  }
  dom?.window.close();
  vi.unstubAllGlobals();
});

describe("real DOM contribution and staff interaction regressions", () => {
  it("sends only edited additions with CAS, keeps earlier preparation, and advances timestamp on a second save", async () => {
    const onSaved = vi.fn();
    mocks.preparation
      .mockResolvedValueOnce({ saved: true, updatedAt: 101 })
      .mockResolvedValueOnce({ saved: true, updatedAt: 102 });
    await mount(
      createElement(ClickMapPreparationForm, {
        token,
        mode: "after",
        initial: {
          answers: { relationship: "SYNTHETIC_KEEP", additions: "old" },
          updatedAt: 100,
        },
        onSaved,
      })
    );
    await input(host.querySelector("textarea")!, "SYNTHETIC_NEW");
    await submit();
    expect(mocks.preparation).toHaveBeenNthCalledWith(1, {
      token,
      answers: { additions: "SYNTHETIC_NEW" },
      expectedUpdatedAt: 100,
    });
    expect(onSaved).toHaveBeenLastCalledWith(
      { relationship: "SYNTHETIC_KEEP", additions: "SYNTHETIC_NEW" },
      101
    );
    await input(host.querySelector("textarea")!, "SYNTHETIC_SECOND");
    await submit();
    expect(mocks.preparation).toHaveBeenNthCalledWith(2, {
      token,
      answers: { additions: "SYNTHETIC_SECOND" },
      expectedUpdatedAt: 101,
    });
  });
  it("preserves owner words after CAS conflict and prevents a blind second save", async () => {
    mocks.preparation.mockRejectedValue({ data: { code: "CONFLICT" } });
    await mount(
      createElement(ClickMapPreparationForm, {
        token,
        mode: "after",
        initial: { answers: { relationship: "keep" }, updatedAt: 100 },
        onSaved: vi.fn(),
      })
    );
    await input(host.querySelector("textarea")!, "SYNTHETIC_LOCAL");
    await submit();
    expect(host.querySelector("textarea")!.value).toBe("SYNTHETIC_LOCAL");
    expect(host.textContent).toContain("הטקסט שלך נשאר כאן ולא נשמר");
    await submit();
    expect(mocks.preparation).toHaveBeenCalledTimes(1);
  });
  it("preserves text after ordinary failure and allows retry with the original CAS", async () => {
    mocks.preparation
      .mockRejectedValueOnce(new Error("synthetic network"))
      .mockResolvedValueOnce({ saved: true, updatedAt: 101 });
    await mount(
      createElement(ClickMapPreparationForm, {
        token,
        mode: "after",
        initial: null,
        onSaved: vi.fn(),
      })
    );
    await input(host.querySelector("textarea")!, "SYNTHETIC_RETRY");
    await submit();
    expect(host.querySelector("textarea")!.value).toBe("SYNTHETIC_RETRY");
    await submit();
    expect(mocks.preparation).toHaveBeenLastCalledWith({
      token,
      answers: { additions: "SYNTHETIC_RETRY" },
      expectedUpdatedAt: null,
    });
  });
  it("incorporates written additions only after a staff click, labels the source, and does not save or publish", async () => {
    await mount(createElement(ClickMapEditor));
    expect(
      [...host.querySelectorAll("textarea")].some(field =>
        field.value.includes("SYNTHETIC_ADDITION")
      )
    ).toBe(false);
    await click("שילוב בטיוטה · מה חשוב בחיפוש");
    expect(
      [...host.querySelectorAll("textarea")].some(field =>
        field.value.includes("תוספת בכתב של SYNTHETIC_NAME")
      )
    ).toBe(true);
    expect(
      [...host.querySelectorAll("textarea")].some(field =>
        field.value.includes(
          "המילים שלך · תוספת שנכתבה בעמוד האישי:\nSYNTHETIC_ADDITION"
        )
      )
    ).toBe(true);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.createLink).not.toHaveBeenCalled();
  });
  it("publishes with null token while retaining existing link and never rotates automatically", async () => {
    mocks.publish.mockResolvedValue({
      token: null,
      revision: 3,
      expiresAt: 1800000000000,
    });
    await mount(createElement(ClickMapEditor));
    await click("פרסום עדכון למפה");
    expect(host.textContent).toContain("הקישור לא יוחלף");
    expect(mocks.publish).not.toHaveBeenCalled();
    await click("אישור פרסום המפה");
    expect(mocks.publish).toHaveBeenCalledWith({
      singleId: 7,
      expectedRevision: 3,
    });
    expect(host.querySelector<HTMLInputElement>("input[readonly]")!.value).toBe(
      `https://hilitcaspi.com/click-map#${token}`
    );
    expect(mocks.createLink).not.toHaveBeenCalled();
    expect(host.textContent).toContain("הקישור הפעיל נשמר ולא הוחלף");
  });
  it("offers SMS manual copy fallback without creating a link or sending anything", async () => {
    await mount(createElement(ClickMapEditor));
    await click("העתקת SMS לפני הפגישה");
    expect(host.textContent).toContain("ההעתקה האוטומטית אינה זמינה");
    expect(
      host.querySelector<HTMLTextAreaElement>("textarea[readonly]")!.value
    ).toContain(`https://hilitcaspi.com/click-map#${token}`);
    expect(mocks.createLink).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});

describe("full personal page phases and fragment identity", () => {
  const publicData = (published: boolean) => ({
    profile: { firstName: "SYNTHETIC_PERSON", gender: "female" },
    profileContext: {
      facts: [{ key: "city", label: "מגורים", value: "SYNTHETIC_CITY" }],
      dna: {
        code: "anchor",
        label: "SYNTHETIC_DNA",
        subtitle: "SYNTHETIC_SUBTITLE",
      },
      knownAnswers: { family: "SYNTHETIC_FAMILY" },
    },
    published: published
      ? {
          ...emptyClickMap(),
          relationship: "SYNTHETIC_RELATIONSHIP",
          openQuestions: ["SYNTHETIC_OPEN"],
        }
      : null,
    publishedRevision: published ? 3 : null,
    publishedAt: 100,
    preparation: {
      answers: {
        relationship: "SYNTHETIC_PREP",
        additions: "SYNTHETIC_OWNER_WORDS",
        strength: "SYNTHETIC_STRENGTH",
      },
      updatedAt: 100,
    },
    response: null,
    expiresAt: 1800000000000,
  });
  it("renders before view with known facts and DNA, questions, and worksheet without save side effects", async () => {
    dom.window.location.hash = token;
    mocks.open.mockResolvedValue(publicData(false));
    await mount(createElement(ClickMapPublic));
    expect(host.textContent).toContain("כאן נבנה יחד את מפת הקליק שלך");
    expect(host.textContent).toContain("SYNTHETIC_CITY");
    expect(host.textContent).toContain("SYNTHETIC_DNA");
    expect(host.textContent).toContain("הורדת דף עבודה");
    expect(
      host.querySelector<HTMLTextAreaElement>(
        'textarea[aria-describedby="hint-family"]'
      )!.value
    ).toBe("SYNTHETIC_FAMILY");
    expect(mocks.preparation).not.toHaveBeenCalled();
    expect(host.innerHTML).not.toContain(token);
  });
  it("renders one after-publication map with self-completed required questions and explicit final approval, not legacy response radios", async () => {
    dom.window.location.hash = token;
    mocks.open.mockResolvedValue(publicData(true));
    await mount(createElement(ClickMapPublic));
    expect(host.textContent).toContain("SYNTHETIC_OWNER_WORDS");
    expect(host.textContent).toContain("SYNTHETIC_OPEN");
    expect(host.textContent).toContain("SYNTHETIC_STRENGTH");
    // Saved preparation intentionally exists in the hidden printable product.
    const visible = host.cloneNode(true) as HTMLElement;
    visible
      .querySelectorAll('[hidden], [aria-hidden="true"]')
      .forEach(node => node.remove());
    expect(visible.textContent).not.toContain("SYNTHETIC_PREP");
    expect(visible.textContent).not.toContain("לקראת הפגישה");
    expect(visible.textContent).not.toContain("לפני שניפגש");
    expect(
      host.querySelector('form[aria-label="שאלות הכנה אישיות"]')
    ).toBeNull();
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(host.querySelector('section[aria-label="תגובה למפה"]')).toBeNull();
    expect(
      visible.querySelectorAll('article[aria-label="מפת הקליק האישית"]')
    ).toHaveLength(1);
    expect(
      visible.querySelector('textarea[aria-label="SYNTHETIC_OPEN"]')
    ).not.toBeNull();
    expect(visible.textContent).toContain(
      "הנקודות הבאות מבקשות תשובה ברורה יותר. ייתכן שנגענו בהן בפגישה; אפשר להשלים כאן"
    );
    expect(visible.textContent).not.toMatch(
      /נברר יחד|עוד נשאר לברר|המפה המקורית|המשך ליווי/
    );
    const final = [...host.querySelectorAll("button")].find(
      item => item.textContent === "סיימתי ואישרתי את המפה"
    )!;
    expect(final.disabled).toBe(true);
    expect(mocks.preparation).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
    expect(mocks.respond).not.toHaveBeenCalled();
  });
  it("unmounts the previous owner on fragment changes and rejects a late response for that owner", async () => {
    let resolveOld: (value: any) => void = () => {};
    mocks.open
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveOld = resolve;
          })
      )
      .mockResolvedValueOnce({
        ...publicData(false),
        profile: { firstName: "SYNTHETIC_NEW_PERSON", gender: "male" },
      });
    dom.window.location.hash = token;
    await mount(createElement(ClickMapPublic));
    await act(async () => {
      dom.window.location.hash = "b".repeat(64);
      dom.window.dispatchEvent(new dom.window.Event("hashchange"));
    });
    expect(host.textContent).toContain("SYNTHETIC_NEW_PERSON");
    await act(async () => {
      resolveOld(publicData(true));
    });
    expect(host.textContent).toContain("SYNTHETIC_NEW_PERSON");
    expect(host.textContent).not.toContain("SYNTHETIC_PERSON");
    expect(host.textContent).not.toContain("SYNTHETIC_RELATIONSHIP");
  });
});

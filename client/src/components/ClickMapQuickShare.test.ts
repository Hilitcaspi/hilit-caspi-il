// Run with Vitest's programmatic startVitest and config:false, jsdom,
// esbuild.jsx:"automatic", and the project's @ / @shared aliases. The root
// config intentionally includes server tests only; no config changes are needed.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyClickMap } from "@shared/clickMap";
import { buildClickMapMessages } from "@shared/clickMapSharing";
import ClickMapQuickShare from "./ClickMapQuickShare";

const mocks = vi.hoisted(() => ({
  auth: {
    user: { id: 101, role: "admin" } as {
      id?: number;
      role: string;
      isTeamMember?: boolean;
    } | null,
    loading: false,
    error: null as Error | null,
  },
  data: undefined as any,
  pending: false,
  fetching: false,
  error: false,
  placeholder: false,
  query: vi.fn(),
  refetch: vi.fn(),
  mutation: vi.fn(),
}));
// Only the external auth/API dependencies are mocked. The component, message
// builders, phone parsing, icons, and React rendering all execute unchanged.
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => mocks.auth }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    clickMap: {
      get: {
        useQuery: (input: unknown, options: unknown) => {
          mocks.query(input, options);
          return {
            data: mocks.data,
            isPending: mocks.pending,
            isFetching: mocks.fetching,
            isError: mocks.error,
            isPlaceholderData: mocks.placeholder,
            refetch: mocks.refetch,
          };
        },
      },
      ...Object.fromEntries(
        ["save", "publish", "createLink", "revoke", "open", "markReviewed"].map(
          name => [name, { useMutation: mocks.mutation }]
        )
      ),
    },
  },
}));

const url = `https://hilitcaspi.com/click-map#${"a".repeat(64)}`;
const beforeLabel = "WhatsApp לפני הפגישה";
const afterLabel = "WhatsApp אחרי הפגישה";
const fixture = (singleId = 7) => ({
  profile: {
    id: singleId,
    firstName: `SYNTHETIC_NAME_${singleId}`,
    gender: "female" as const,
    phone: "0501234567",
  },
  draft: {
    ...emptyClickMap(),
    phase: "after" as const,
    openQuestions: ["UNSAVED_DRAFT_QUESTION"],
  },
  revision: 4,
  published: {
    ...emptyClickMap(),
    phase: "before" as "before" | "after" | undefined,
    intro: "SYNTHETIC_PREPARATION",
    openQuestions: ["PUBLISHED_QUESTION"],
  },
  publishedRevision: 3,
  publishedAt: 100,
  preparation: {
    answers: { relationship: "SYNTHETIC_SAVED_ANSWER" },
    updatedAt: 100,
  },
  refinement: {
    baseRevision: 3,
    document: {
      ...emptyClickMap(),
      openQuestions: ["REFINEMENT_NOT_PUBLICATION"],
    },
    openAnswers: [],
    updatedAt: 101,
  },
  profileContext: {
    facts: [],
    dna: { code: "anchor" as const, label: "SYNTHETIC_DNA", subtitle: "" },
    knownAnswers: {},
  },
  completion: null,
  response: null,
  link: { active: true, expiresAt: Date.now() + 60_000, url },
});
let root: Root;
let host: HTMLDivElement;
const render = async (singleId = 7, element?: ReactElement) => {
  await act(async () => {
    root.render(element ?? createElement(ClickMapQuickShare, { singleId }));
  });
};
const button = (label: string) =>
  [...host.querySelectorAll("button")].find(
    item => item.textContent?.trim() === label
  );
const click = async (label: string) => {
  expect(button(label), label).toBeTruthy();
  await act(async () => button(label)!.click());
};
const shareLinks = () => [
  ...host.querySelectorAll<HTMLAnchorElement>('a[href^="https://wa.me/"]'),
];
const open = async (singleId = 7) => {
  await render(singleId);
  await click("שיתוף מפת קליק");
};
const queryOptions = () => mocks.query.mock.calls.at(-1)![1];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.auth.user = { id: 101, role: "admin" };
  mocks.auth.loading = false;
  mocks.auth.error = null;
  mocks.data = fixture();
  mocks.pending = false;
  mocks.fetching = false;
  mocks.error = false;
  mocks.placeholder = false;
  mocks.refetch.mockResolvedValue({ data: mocks.data });
  // A regression that mounts any mutation hook fails immediately.
  mocks.mutation.mockImplementation(() => {
    throw new Error("Quick share must never mount a mutation hook");
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  expect(mocks.mutation).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("staff-only lazy quick share", () => {
  it("renders compact bounded controls in a synthetic 320px viewport", async () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(320);
    await open();
    const panel = host.querySelector<HTMLElement>(
      '[data-testid="click-map-quick-share-panel-7"]'
    )!;
    expect(window.innerWidth).toBe(320);
    expect(panel.className).toContain("min-w-0");
    expect(panel.className).toContain("overflow-y-auto");
    expect(panel.className).toContain("70dvh");
    expect(panel.className).toContain("[overflow-wrap:anywhere]");
    expect(panel.querySelector(".flex-wrap")).not.toBeNull();
    expect(shareLinks()).toHaveLength(1);
    expect(
      host.querySelector('[data-testid="click-map-quick-share-trigger-7"]')
    ).not.toBeNull();
    // jsdom has no layout engine: actual 320px overflow is parent browser QA.
  });
  it.each(["loading", "auth error", "anonymous", "ordinary user"])(
    "does not mount a map query or expose controls for %s",
    async mode => {
      mocks.auth.loading = mode === "loading";
      mocks.auth.error = mode === "auth error" ? new Error("synthetic") : null;
      mocks.auth.user =
        mode === "anonymous"
          ? null
          : { role: mode === "ordinary user" ? "user" : "admin" };
      await render();
      expect(host.textContent).toBe("");
      expect(mocks.query).not.toHaveBeenCalled();
    }
  );
  it("permits an explicit team member but not a truthy non-boolean team flag", async () => {
    mocks.auth.user = { role: "user", isTeamMember: true };
    await render();
    expect(button("שיתוף מפת קליק")).toBeTruthy();
    mocks.auth.user = { role: "user", isTeamMember: "true" as any };
    await render();
    expect(host.textContent).toBe("");
  });
  it.each([0, -1, NaN, Infinity, 1.5, 2147483648])(
    "does not query or offer an editor URL for invalid id %s",
    async singleId => {
      await render(singleId);
      expect(mocks.query).not.toHaveBeenCalled();
      expect(host.textContent).toContain("מזהה הפרופיל אינו תקין");
      expect(host.querySelector("a")).toBeNull();
    }
  );
  it("keeps all row queries disabled until only the chosen row expands", async () => {
    const rows = createElement(
      "div",
      {},
      ...[7, 8, 9].map(singleId =>
        createElement(ClickMapQuickShare, { singleId, key: singleId })
      )
    );
    await render(7, rows);
    expect(
      mocks.query.mock.calls.every(([, options]) => options.enabled === false)
    ).toBe(true);
    expect(shareLinks()).toHaveLength(0);
    mocks.query.mockClear();
    await click("שיתוף מפת קליק");
    expect(
      mocks.query.mock.calls
        .filter(([, options]) => options.enabled)
        .map(([input]) => input)
    ).toEqual([{ singleId: 7 }]);
    expect(queryOptions()).toMatchObject({
      enabled: true,
      retry: false,
      staleTime: 0,
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
    });
    await click("שיתוף מפת קליק");
    expect(queryOptions().enabled).toBe(false);
    expect(shareLinks()).toHaveLength(0);
    expect(mocks.refetch).not.toHaveBeenCalled();
  });
  it("does not bubble expansion or panel controls to a parent row action", async () => {
    const rowClick = vi.fn();
    await render(
      7,
      createElement(
        "div",
        { onClick: rowClick },
        createElement(ClickMapQuickShare, { singleId: 7 })
      )
    );
    await click("שיתוף מפת קליק");
    await click("רענון מצב השיתוף");
    for (const control of host.querySelectorAll("a, summary, section p")) {
      // Prevent only the external browser navigation, not event propagation.
      control.addEventListener("click", event => event.preventDefault(), {
        once: true,
      });
      await act(async () => {
        control.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true })
        );
      });
    }
    expect(rowClick).not.toHaveBeenCalled();
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });
});

describe("published phase, exact active URL, and manual recipient", () => {
  it("offers only preparation for a published before map, using saved preparation and DNA", async () => {
    await open();
    const [link] = shareLinks();
    expect(link.textContent?.trim()).toBe(beforeLabel);
    expect(button(afterLabel)?.disabled).toBe(true);
    const expected = buildClickMapMessages({
      firstName: mocks.data.profile.firstName,
      url,
      document: mocks.data.published,
      preparation: mocks.data.preparation.answers,
      profileContext: mocks.data.profileContext,
    }).beforeWhatsApp;
    expect(new URL(link.href).pathname).toBe("/972501234567");
    expect(new URL(link.href).searchParams.get("text")).toBe(expected);
    expect(expected).toContain(url);
    expect(expected).toContain("SYNTHETIC_DNA");
    expect(expected).not.toContain("1. איזו זוגיות חשוב לך לבנות עכשיו?");
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer");
    expect(link.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(host.textContent).toContain("אין שליחה אוטומטית");
    expect(host.textContent).toContain("סיכום אחרי הפגישה עדיין אינו זמין");
    expect(host.textContent).not.toContain("זה הסיכום מהפגישה שלנו");
    expect(mocks.refetch).not.toHaveBeenCalled();
  });
  it.each(["after", undefined])(
    "offers only the published meeting summary for phase %s (legacy omission means after)",
    async phase => {
      mocks.data.published.phase = phase;
      mocks.data.draft.phase = "before";
      await open();
      const [link] = shareLinks();
      expect(link.textContent?.trim()).toBe(afterLabel);
      expect(button(beforeLabel)?.disabled).toBe(true);
      const text = new URL(link.href).searchParams.get("text")!;
      expect(text).toContain("זה הסיכום מהפגישה שלנו");
      expect(text).toContain("PUBLISHED_QUESTION");
      expect(text).toContain(url);
      expect(text).not.toContain("UNSAVED_DRAFT_QUESTION");
      expect(text).not.toContain("REFINEMENT_NOT_PUBLICATION");
      expect(text).not.toContain("לקראת הפגישה שלנו");
    }
  );
  it.each([
    null,
    "",
    "invalid",
    "0501234567, 0521234567",
    "0501234567 / 0521234567",
    "0501234567 0521234567",
    "+972501234567 +972521234567",
  ])(
    "opens a generic recipient draft, never an ambiguous person, for phone %s",
    async phone => {
      mocks.data.profile.phone = phone;
      await open();
      const [link] = shareLinks();
      expect(new URL(link.href).pathname).toBe("/");
      expect(new URL(link.href).searchParams.get("text")).toContain(url);
      expect(host.textContent).toContain("יש לבחור את האדם המתאים ידנית");
    }
  );
  it("uses the current profile phone and returned link rather than other cached identity fields", async () => {
    const currentUrl = `https://hilitcaspi.com/click-map#${"b".repeat(64)}`;
    mocks.data.link.url = currentUrl;
    mocks.data.profile.phone = "+44 7700 900123";
    await open();
    const [link] = shareLinks();
    expect(new URL(link.href).pathname).toBe("/447700900123");
    expect(new URL(link.href).searchParams.get("text")).toContain(currentUrl);
    expect(new URL(link.href).searchParams.get("text")).not.toContain(url);
    expect(host.querySelector('a[href="/crm/click-map/7"]')).not.toBeNull();
  });
});

describe("loading, failure, and no automatic repair", () => {
  it.each(["pending", "background fetching"])(
    "disables both actions and hides cached URL/message while %s",
    async state => {
      mocks.pending = state === "pending";
      mocks.fetching = true;
      await open();
      expect(shareLinks()).toHaveLength(0);
      expect(button(beforeLabel)?.disabled).toBe(true);
      expect(button(afterLabel)?.disabled).toBe(true);
      expect(button("רענון מצב השיתוף")?.disabled).toBe(true);
      expect(host.textContent).toContain("השיתוף מושבת");
      expect(host.textContent).not.toContain(url);
      expect(host.querySelector('a[href="/crm/click-map/7"]')).not.toBeNull();
      await click("רענון מצב השיתוף");
      expect(mocks.refetch).not.toHaveBeenCalled();
      mocks.pending = false;
      mocks.fetching = false;
      await render();
      expect(shareLinks()).toHaveLength(1);
    }
  );
  it("does not share stale cached data after a query error and offers explicit retry", async () => {
    mocks.error = true;
    await open();
    expect(shareLinks()).toHaveLength(0);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "לא ניתן לטעון מצב שיתוף עדכני"
    );
    expect(host.textContent).not.toContain(url);
    await click("רענון מצב השיתוף");
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });
  it.each([
    ["no result", "לא נמצאה מפת קליק"],
    ["no publication", "טרם פורסמה מפה"],
    ["inactive", "אין קישור אישי פעיל"],
    ["expired", "אין קישור אישי פעיל"],
    ["missing expiration", "אין קישור אישי פעיל"],
    ["missing URL", "הכתובת שלו אינה זמינה לשחזור"],
    ["invalid URL", "הכתובת האישית אינה תקינה"],
    ["query tracking URL", "הכתובת האישית אינה תקינה"],
  ])(
    "keeps %s visible with editor recovery, not a silent mutation",
    async (state, message) => {
      if (state === "no result") mocks.data = undefined;
      if (state === "no publication") mocks.data.published = null;
      if (state === "inactive") mocks.data.link.active = false;
      if (state === "expired") mocks.data.link.expiresAt = Date.now() - 1;
      if (state === "missing expiration") mocks.data.link.expiresAt = null;
      if (state === "missing URL") mocks.data.link.url = null;
      if (state === "invalid URL")
        mocks.data.link.url = "https://example.com/click-map";
      if (state === "query tracking URL")
        mocks.data.link.url = `https://hilitcaspi.com/click-map?tracking=x#${"a".repeat(64)}`;
      await open();
      expect(shareLinks()).toHaveLength(0);
      expect(button(beforeLabel)?.disabled).toBe(true);
      expect(button(afterLabel)?.disabled).toBe(true);
      expect(host.textContent).toContain(message);
      expect(host.querySelector('a[href="/crm/click-map/7"]')).not.toBeNull();
      expect(mocks.refetch).not.toHaveBeenCalled();
    }
  );
  it("does not share even a valid active URL without a published map", async () => {
    mocks.data.published = null;
    mocks.data.draft.phase = "before";
    await open();
    expect(host.textContent).toContain("הטיוטה אינה משותפת");
    expect(shareLinks()).toHaveLength(0);
    expect(host.textContent).not.toContain(url);
  });
});

describe("identity, authorization, and pending-request boundaries", () => {
  it("resets expansion immediately on id change and rejects an old request's late result", async () => {
    await open();
    expect(shareLinks()).toHaveLength(1);
    mocks.fetching = true;
    await render(8);
    expect(button("שיתוף מפת קליק")?.getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(queryOptions().enabled).toBe(false);
    expect(mocks.query.mock.calls.at(-1)![0]).toEqual({ singleId: 8 });
    expect(shareLinks()).toHaveLength(0);
    await click("שיתוף מפת קליק");
    expect(shareLinks()).toHaveLength(0);
    // Previous request finishes after the new profile's controls expanded.
    mocks.fetching = false;
    await render(8);
    expect(shareLinks()).toHaveLength(0);
    expect(host.textContent).not.toContain("SYNTHETIC_NAME_7");
    expect(host.textContent).not.toContain(url);
    expect(host.querySelector('a[href="/crm/click-map/8"]')).not.toBeNull();
    mocks.data = fixture(8);
    mocks.data.profile.phone = "0521234567";
    mocks.data.link.url = `https://hilitcaspi.com/click-map#${"c".repeat(64)}`;
    await render(8);
    const [link] = shareLinks();
    expect(new URL(link.href).pathname).toBe("/972521234567");
    expect(new URL(link.href).searchParams.get("text")).toContain(
      "SYNTHETIC_NAME_8"
    );
    expect(new URL(link.href).searchParams.get("text")).not.toContain(
      "SYNTHETIC_NAME_7"
    );
    await render(7);
    expect(button("שיתוף מפת קליק")?.getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(shareLinks()).toHaveLength(0);
  });
  it("rejects placeholder data even if the returned profile id matches", async () => {
    mocks.placeholder = true;
    await open();
    expect(shareLinks()).toHaveLength(0);
    expect(host.textContent).not.toContain(url);
  });
  it("clears open controls when authorization disappears and starts collapsed on return", async () => {
    await open();
    mocks.auth.error = new Error("synthetic session failure");
    await render();
    expect(host.textContent).toBe("");
    mocks.auth.error = null;
    await render();
    expect(button("שיתוף מפת קליק")?.getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(queryOptions().enabled).toBe(false);
    expect(shareLinks()).toHaveLength(0);
  });
  it("resets expansion when the authenticated staff identity changes", async () => {
    await open();
    mocks.auth.user = { id: 102, role: "admin" };
    await render();
    expect(button("שיתוף מפת קליק")?.getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(shareLinks()).toHaveLength(0);
    expect(queryOptions().enabled).toBe(false);
  });
});

const renderDirect = (singleId = 7) =>
  render(
    singleId,
    createElement(ClickMapQuickShare, { singleId, direct: true })
  );
const directControl = (phase: "before" | "after", singleId = 7) =>
  host.querySelector<HTMLButtonElement | HTMLAnchorElement>(
    `[data-testid="click-map-quick-share-${phase}-${singleId}"]`
  )!;

describe("always-visible direct map share", () => {
  it("shows both compact controls immediately and enables a read-only staff GET without expansion", async () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(320);
    await renderDirect();
    const wrapper = host.querySelector<HTMLElement>(
      '[data-testid="click-map-direct-share-7"]'
    )!;
    expect(wrapper).not.toBeNull();
    expect(wrapper.className).toContain("min-w-0");
    expect(wrapper.className).toContain("max-w-full");
    expect(wrapper.querySelector(".flex-wrap")).not.toBeNull();
    expect(
      wrapper.querySelectorAll('[data-testid^="click-map-quick-share-"]')
    ).toHaveLength(2);
    expect(directControl("before").textContent?.trim()).toBe("מפה לפני");
    expect(directControl("after").textContent?.trim()).toBe("מפה אחרי");
    for (const phase of ["before", "after"] as const) {
      expect(directControl(phase).className).toContain("min-h-9");
      expect(directControl(phase).getAttribute("aria-label")).toContain(
        "שליחת מפת קליק"
      );
      expect(directControl(phase).title).toContain("הפגישה");
    }
    expect(button("שיתוף מפת קליק")).toBeUndefined();
    expect(mocks.query.mock.calls.at(-1)![0]).toEqual({ singleId: 7 });
    expect(queryOptions()).toMatchObject({
      enabled: true,
      retry: false,
      staleTime: 0,
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
    });
    expect(mocks.refetch).not.toHaveBeenCalled();
    // jsdom checks the responsive structure; actual narrow-screen layout is browser QA.
  });

  it.each(["loading", "auth error", "anonymous", "ordinary user"])(
    "does not auto-query or expose direct controls for %s",
    async mode => {
      mocks.auth.loading = mode === "loading";
      mocks.auth.error = mode === "auth error" ? new Error("synthetic") : null;
      mocks.auth.user =
        mode === "anonymous"
          ? null
          : { role: mode === "ordinary user" ? "user" : "admin" };
      await renderDirect();
      expect(host.textContent).toBe("");
      expect(mocks.query).not.toHaveBeenCalled();
    }
  );

  it("auto-loads for an explicit team member only", async () => {
    mocks.auth.user = { id: 102, role: "user", isTeamMember: true };
    await renderDirect();
    expect(queryOptions().enabled).toBe(true);
    expect(shareLinks()).toHaveLength(1);
    mocks.query.mockClear();
    mocks.auth.user = { id: 102, role: "user", isTeamMember: "true" as any };
    await renderDirect();
    expect(host.textContent).toBe("");
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it.each(["before", "after", undefined] as const)(
    "enables only the published %s phase (legacy means after) and opens a native manual draft",
    async phase => {
      mocks.data.published.phase = phase;
      mocks.data.draft.phase = phase === "before" ? "after" : "before";
      await renderDirect();
      const enabledPhase = phase === "before" ? "before" : "after";
      const disabledPhase = phase === "before" ? "after" : "before";
      const link = directControl(enabledPhase) as HTMLAnchorElement;
      const disabled = directControl(disabledPhase) as HTMLButtonElement;
      expect(shareLinks()).toHaveLength(1);
      expect(link.tagName).toBe("A");
      expect(disabled.tagName).toBe("BUTTON");
      expect(disabled.disabled).toBe(true);
      expect(disabled.title).toContain(
        disabledPhase === "before" ? "אינה מפורסמת" : "אינו מפורסם"
      );
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
      expect(link.getAttribute("referrerpolicy")).toBe("no-referrer");
      expect(link.title).toContain("לשלוח ידנית");
      const expected = buildClickMapMessages({
        firstName: mocks.data.profile.firstName,
        url,
        document: mocks.data.published,
        preparation: mocks.data.preparation.answers,
        profileContext: mocks.data.profileContext,
      })[enabledPhase === "before" ? "beforeWhatsApp" : "afterWhatsApp"];
      expect(new URL(link.href).pathname).toBe("/972501234567");
      expect(new URL(link.href).searchParams.get("text")).toBe(expected);
      expect(expected).not.toContain("UNSAVED_DRAFT_QUESTION");
      expect(expected).not.toContain("REFINEMENT_NOT_PUBLICATION");
      expect(mocks.refetch).not.toHaveBeenCalled();
    }
  );

  it("keeps both controls disabled with an editor recovery for an unsupported published stage", async () => {
    mocks.data.published.phase = "unsupported";
    await renderDirect();
    expect(shareLinks()).toHaveLength(0);
    for (const phase of ["before", "after"] as const) {
      expect((directControl(phase) as HTMLButtonElement).disabled).toBe(true);
      expect(directControl(phase).title).toContain(
        "שלב המפה המפורסמת אינו נתמך"
      );
    }
    expect(host.querySelector('a[href="/crm/click-map/7"]')).not.toBeNull();
    expect(host.textContent).not.toContain(url);
  });

  it.each(["pending", "background fetching"])(
    "keeps initial controls visible but disabled during %s, then enables the correct link",
    async state => {
      mocks.pending = state === "pending";
      mocks.fetching = state === "background fetching";
      await renderDirect();
      for (const phase of ["before", "after"] as const) {
        expect((directControl(phase) as HTMLButtonElement).disabled).toBe(true);
        expect(directControl(phase).title).toContain("השיתוף מושבת");
      }
      expect(shareLinks()).toHaveLength(0);
      expect(host.textContent).not.toContain(url);
      expect(
        host
          .querySelector('[data-testid="click-map-direct-share-7"]')
          ?.getAttribute("aria-busy")
      ).toBe("true");
      mocks.pending = false;
      mocks.fetching = false;
      await renderDirect();
      expect(directControl("before").tagName).toBe("A");
      expect((directControl("after") as HTMLButtonElement).disabled).toBe(true);
    }
  );

  it.each([
    ["missing", "לא נמצאה מפת קליק"],
    ["unpublished", "טרם פורסמה מפה"],
    ["error", "לא ניתן לטעון מצב שיתוף עדכני"],
  ])(
    "shows a compact %s reason and editor recovery without automatic repair",
    async (state, message) => {
      if (state === "missing") mocks.data = undefined;
      if (state === "unpublished") mocks.data.published = null;
      if (state === "error") mocks.error = true;
      await renderDirect();
      expect(shareLinks()).toHaveLength(0);
      for (const phase of ["before", "after"] as const) {
        expect((directControl(phase) as HTMLButtonElement).disabled).toBe(true);
        expect(directControl(phase).title).toContain(message);
      }
      expect(host.textContent).toContain(message);
      expect(host.querySelector('a[href="/crm/click-map/7"]')).not.toBeNull();
      if (state === "error")
        expect(host.querySelector('[role="alert"]')).not.toBeNull();
      expect(host.textContent).not.toContain(url);
      expect(host.textContent).not.toContain("UNSAVED_DRAFT_QUESTION");
      expect(mocks.refetch).not.toHaveBeenCalled();
    }
  );

  it("rejects the previous identity's result and placeholder data during automatic reload", async () => {
    await renderDirect();
    expect(shareLinks()).toHaveLength(1);
    mocks.fetching = true;
    await renderDirect(8);
    expect(queryOptions().enabled).toBe(true);
    expect(mocks.query.mock.calls.at(-1)![0]).toEqual({ singleId: 8 });
    expect(shareLinks()).toHaveLength(0);
    expect(directControl("before", 8)).not.toBeNull();
    mocks.fetching = false;
    await renderDirect(8);
    expect(shareLinks()).toHaveLength(0);
    expect(host.textContent).not.toContain("SYNTHETIC_NAME_7");
    expect(host.textContent).not.toContain(url);
    mocks.data = fixture(8);
    mocks.placeholder = true;
    await renderDirect(8);
    expect(shareLinks()).toHaveLength(0);
    mocks.placeholder = false;
    await renderDirect(8);
    expect(new URL(shareLinks()[0].href).searchParams.get("text")).toContain(
      "SYNTHETIC_NAME_8"
    );
  });

  it("clears direct links on authorization loss and withholds them during a staff identity reload", async () => {
    await renderDirect();
    mocks.auth.error = new Error("synthetic session failure");
    mocks.query.mockClear();
    await renderDirect();
    expect(host.textContent).toBe("");
    expect(mocks.query).not.toHaveBeenCalled();
    mocks.auth.error = null;
    mocks.auth.user = { id: 102, role: "admin" };
    mocks.fetching = true;
    await renderDirect();
    expect(queryOptions().enabled).toBe(true);
    expect(shareLinks()).toHaveLength(0);
    expect((directControl("before") as HTMLButtonElement).disabled).toBe(true);
    mocks.fetching = false;
    await renderDirect();
    expect(shareLinks()).toHaveLength(1);
  });

  it("stops all direct control and recovery clicks without a popup or async refetch", async () => {
    const rowClick = vi.fn();
    const popup = vi.spyOn(window, "open");
    const row = () =>
      createElement(
        "div",
        { onClick: rowClick },
        createElement(ClickMapQuickShare, { singleId: 7, direct: true })
      );
    await render(7, row());
    for (const control of host.querySelectorAll("a, button")) {
      control.addEventListener("click", event => event.preventDefault(), {
        once: true,
      });
      await act(async () => {
        control.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true })
        );
      });
    }
    mocks.data = undefined;
    await render(7, row());
    const editor = host.querySelector('a[href="/crm/click-map/7"]')!;
    editor.addEventListener("click", event => event.preventDefault(), {
      once: true,
    });
    await act(async () => {
      editor.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });
    expect(rowClick).not.toHaveBeenCalled();
    expect(popup).not.toHaveBeenCalled();
    expect(mocks.refetch).not.toHaveBeenCalled();
  });
});

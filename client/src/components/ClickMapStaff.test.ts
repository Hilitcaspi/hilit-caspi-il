import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyClickMap } from "@shared/clickMap";
import type {
  ClickMapActivityItem,
  ClickMapCompletion,
} from "@shared/clickMapCompletion";
import ClickMapActivity, {
  ClickMapReviewButton,
  clickMapCompletionStatus,
} from "./ClickMapActivity";
import ClickMapEditor from "../pages/ClickMapEditor";

const mocks = vi.hoisted(() => ({
  auth: {
    user: { role: "admin" } as { role: string; isTeamMember?: boolean } | null,
    loading: false,
    error: null as Error | null,
  },
  activity: { items: [] as ClickMapActivityItem[], unreadCount: 0 },
  activityError: false,
  activityQuery: vi.fn(),
  activityRefetch: vi.fn(),
  get: vi.fn(),
  teamData: null as any,
  review: vi.fn(),
  invalidateGet: vi.fn(),
  invalidateActivity: vi.fn(),
  otherMutation: vi.fn(),
  toast: vi.fn(),
  download: vi.fn(),
}));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => mocks.auth }));
vi.mock("wouter", () => ({ useRoute: () => [true, { singleId: "7" }] }));
vi.mock("sonner", () => ({ toast: { success: mocks.toast } }));
vi.mock("@shared/clickMapExport", () => ({
  downloadClickMapExport: mocks.download,
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      clickMap: {
        get: { invalidate: mocks.invalidateGet },
        activity: { invalidate: mocks.invalidateActivity },
      },
    }),
    clickMap: {
      activity: {
        useQuery: (input: unknown, options: unknown) => {
          mocks.activityQuery(input, options);
          return {
            data: mocks.activity,
            isError: mocks.activityError,
            isFetching: false,
            refetch: mocks.activityRefetch,
          };
        },
      },
      get: {
        useQuery: (...args: unknown[]) => {
          mocks.get(...args);
          return {
            data: mocks.teamData,
            isPending: false,
            isFetching: false,
            isError: false,
            refetch: vi.fn(),
          };
        },
      },
      markReviewed: {
        useMutation: () => ({ mutateAsync: mocks.review, isPending: false }),
      },
      ...Object.fromEntries(
        ["save", "publish", "createLink", "revoke"].map(key => [
          key,
          {
            useMutation: () => ({
              mutateAsync: mocks.otherMutation,
              isPending: false,
            }),
          },
        ])
      ),
    },
  },
}));

const completion = (
  patch: Partial<ClickMapCompletion> = {}
): ClickMapCompletion => ({
  publishedRevision: 3,
  confirmedAt: 1797242400000,
  isCurrent: true,
  reviewedAt: null,
  ...patch,
});
const item = (
  patch: Partial<ClickMapActivityItem> = {}
): ClickMapActivityItem => ({
  singleId: 7,
  firstName: "SYNTHETIC_NAME",
  updatedAt: 1797242400000,
  publishedRevision: 3,
  status: "finalized",
  completion: completion(),
  ...patch,
});
let root: Root;
let host: HTMLDivElement;
let focused: boolean;
let visibility: DocumentVisibilityState;
const render = async (
  element: ReactElement = createElement(ClickMapActivity)
) => {
  await act(async () => {
    root.render(element);
  });
};
const click = async (label: string) => {
  const button = [...host.querySelectorAll("button")].find(
    button => button.textContent?.trim() === label
  );
  expect(button).toBeTruthy();
  await act(async () => {
    button!.click();
  });
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  focused = true;
  visibility = "visible";
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility
  );
  mocks.auth.user = { role: "admin" };
  mocks.auth.loading = false;
  mocks.auth.error = null;
  mocks.activity = { items: [item()], unreadCount: 1 };
  mocks.activityError = false;
  mocks.review.mockResolvedValue({ reviewed: true });
  mocks.invalidateGet.mockResolvedValue(undefined);
  mocks.invalidateActivity.mockResolvedValue(undefined);
  const draft = {
    ...emptyClickMap(),
    relationship: "SYNTHETIC_RELATIONSHIP",
    priorities: [
      { title: "SYNTHETIC_PRIORITY", detail: "", source: "said" as const },
    ],
  };
  mocks.teamData = {
    profile: { id: 7, firstName: "SYNTHETIC_NAME", gender: "female" },
    draft,
    revision: 3,
    published: draft,
    publishedRevision: 3,
    publishedAt: 100,
    preparation: null,
    refinement: null,
    response: null,
    completion: null,
    link: { active: false, expiresAt: null },
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("staff final approval contract", () => {
  it("accepts only a current confirmation for the exact published revision", () => {
    expect(clickMapCompletionStatus(completion(), 3, true)).toBe("finalized");
    expect(clickMapCompletionStatus(null, 3, false)).toBe("awaiting");
    expect(clickMapCompletionStatus(undefined, 3, true)).toBe("edited");
    expect(
      clickMapCompletionStatus(completion({ isCurrent: false }), 3, true)
    ).toBe("edited");
    expect(clickMapCompletionStatus(completion(), 4, false)).toBe("awaiting");
    expect(clickMapCompletionStatus(completion(), null, false)).toBe(
      "awaiting"
    );
  });
  it("never treats an old approved response as final approval", async () => {
    mocks.teamData.response = {
      status: "approved",
      text: "old",
      revision: 3,
      updatedAt: 100,
    };
    await render(createElement(ClickMapEditor));
    const summary = host.querySelector(
      'section[aria-label="מצב האישור הסופי"]'
    )!;
    expect(summary.textContent).toContain("טרם אושר סופית");
    expect(summary.textContent).not.toContain("נוסח סופי אושר");
    expect(mocks.review).not.toHaveBeenCalled();
    expect(mocks.otherMutation).not.toHaveBeenCalled();
  });
  it("shows saved owner edit awaiting final approval with time", async () => {
    mocks.teamData.refinement = {
      baseRevision: 3,
      updatedAt: 1797242400000,
      document: mocks.teamData.draft,
      openAnswers: [],
    };
    await render(createElement(ClickMapEditor));
    const summary = host.querySelector(
      'section[aria-label="מצב האישור הסופי"]'
    )!;
    expect(summary.textContent).toContain("עודכנה, ממתינה לאישור סופי");
    expect(summary.textContent).toContain("שעון ישראל");
    expect(mocks.review).not.toHaveBeenCalled();
  });
  it("shows exact current confirmation and leaves it unread on opening editor", async () => {
    mocks.teamData.completion = completion();
    await render(createElement(ClickMapEditor));
    const summary = host.querySelector(
      'section[aria-label="מצב האישור הסופי"]'
    )!;
    expect(summary.textContent).toContain("נוסח סופי אושר");
    expect(summary.textContent).toContain("טרם נקרא בצוות");
    expect(summary.textContent).toContain("סימון כנקרא");
    expect(mocks.review).not.toHaveBeenCalled();
    await click("סימון כנקרא");
    expect(mocks.review).toHaveBeenCalledWith({
      singleId: 7,
      confirmedAt: completion().confirmedAt,
    });
    expect(mocks.invalidateGet).toHaveBeenCalledWith({ singleId: 7 });
    expect(mocks.invalidateActivity).toHaveBeenCalledOnce();
    expect(mocks.otherMutation).not.toHaveBeenCalled();
  });
  it("shows invalidated confirmation as prior only, without review control", async () => {
    mocks.teamData.completion = completion({ isCurrent: false });
    await render(createElement(ClickMapEditor));
    const summary = host.querySelector(
      'section[aria-label="מצב האישור הסופי"]'
    )!;
    expect(summary.textContent).toContain("טרם אושר סופית");
    expect(summary.textContent).toContain("אינו תקף לנוסח הנוכחי");
    expect(summary.querySelector("button")).toBeNull();
  });
});

describe("durable staff activity and mount-local notifications", () => {
  it.each(["loading", "error", "anonymous", "user"])(
    "fails closed without a query for %s auth",
    async mode => {
      mocks.auth.loading = mode === "loading";
      mocks.auth.error = mode === "error" ? new Error("auth") : null;
      mocks.auth.user =
        mode === "anonymous"
          ? null
          : { role: mode === "user" ? "user" : "admin" };
      await render();
      expect(host.textContent).toBe("");
      expect(mocks.activityQuery).not.toHaveBeenCalled();
      expect(mocks.toast).not.toHaveBeenCalled();
    }
  );
  it("allows an explicitly authenticated team member", async () => {
    mocks.auth.user = { role: "user", isTeamMember: true };
    await render();
    expect(mocks.activityQuery).toHaveBeenCalled();
  });
  it("polls at 60s only while visible and focused and enables focus refetch", async () => {
    await render();
    const options = () => mocks.activityQuery.mock.calls.at(-1)![1];
    expect(options()).toMatchObject({
      enabled: true,
      refetchInterval: 60_000,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
    });
    focused = false;
    await act(async () => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(options()).toMatchObject({ enabled: false, refetchInterval: false });
    focused = true;
    visibility = "hidden";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(options()).toMatchObject({ enabled: false, refetchInterval: false });
    visibility = "visible";
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(options()).toMatchObject({ enabled: true, refetchInterval: 60_000 });
  });
  it("retains an unread durable panel and protected links, never writes on opening", async () => {
    mocks.activity.items.push(
      item({
        singleId: 8,
        firstName: "EDITED",
        status: "edited",
        completion: null,
      })
    );
    await render();
    expect(host.querySelector("details")!.open).toBe(false);
    expect(host.querySelector("summary")!.textContent).toContain(
      "1 אישורים סופיים שלא נקראו"
    );
    expect(host.textContent).toContain("עודכנה, ממתינה לאישור סופי");
    const links = [...host.querySelectorAll("a")];
    expect(links.map(link => link.getAttribute("href"))).toEqual([
      "/crm/click-map/7",
      "/crm/click-map/8",
    ]);
    expect(
      links.every(link => !/token|#|\?/.test(link.getAttribute("href")!))
    ).toBe(true);
    await act(async () => {
      host.querySelector("summary")!.click();
    });
    expect(mocks.review).not.toHaveBeenCalled();
    expect(mocks.otherMutation).not.toHaveBeenCalled();
  });
  it("toasts each unread id+confirmation once per mount, including a later confirmation", async () => {
    await render();
    expect(mocks.toast).toHaveBeenCalledOnce();
    mocks.activity = { ...mocks.activity, items: [item()] };
    await render();
    expect(mocks.toast).toHaveBeenCalledOnce();
    mocks.activity = {
      ...mocks.activity,
      items: [item({ completion: completion({ confirmedAt: 1797242400001 }) })],
    };
    await render();
    expect(mocks.toast).toHaveBeenCalledTimes(2);
    expect(mocks.review).not.toHaveBeenCalled();
  });
  it("does not toast read, edited, stale or mismatched confirmations", async () => {
    mocks.activity.items = [
      item({ completion: completion({ reviewedAt: 1797242401000 }) }),
      item({ singleId: 8, status: "edited", completion: null }),
      item({ singleId: 9, completion: completion({ isCurrent: false }) }),
      item({ singleId: 10, publishedRevision: 4 }),
    ];
    await render();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
  it("does not toast in hidden/background state but alerts on return to focus", async () => {
    focused = false;
    await render();
    expect(mocks.toast).not.toHaveBeenCalled();
    focused = true;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(mocks.toast).toHaveBeenCalledOnce();
  });
  it("keeps query failure explicit rather than silently presenting fresh data", async () => {
    mocks.activityError = true;
    await render();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      "לא מצב מעודכן"
    );
    await click("רענון פעילות");
    expect(mocks.activityRefetch).toHaveBeenCalledOnce();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

describe("explicit review behavior", () => {
  it("marks only the exact current confirmation and invalidates both caches", async () => {
    await render(
      createElement(ClickMapReviewButton, {
        singleId: 7,
        completion: completion(),
      })
    );
    expect(mocks.review).not.toHaveBeenCalled();
    await click("סימון כנקרא");
    expect(mocks.review).toHaveBeenCalledWith({
      singleId: 7,
      confirmedAt: 1797242400000,
    });
    expect(mocks.invalidateGet).toHaveBeenCalledWith({ singleId: 7 });
    expect(mocks.invalidateActivity).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("נקרא בצוות");
  });
  it("keeps mutation error visible after rerender and permits an explicit retry", async () => {
    mocks.review.mockRejectedValueOnce(new Error("synthetic conflict"));
    const element = createElement(ClickMapReviewButton, {
      singleId: 7,
      completion: completion(),
    });
    await render(element);
    await click("סימון כנקרא");
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      "הסימון כנקרא לא הושלם"
    );
    expect(mocks.invalidateGet).not.toHaveBeenCalled();
    expect(mocks.invalidateActivity).not.toHaveBeenCalled();
    await render(element);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await click("סימון כנקרא");
    expect(mocks.review).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
  it("shows reviewed time and never automatically mutates", async () => {
    await render(
      createElement(ClickMapReviewButton, {
        singleId: 7,
        completion: completion({ reviewedAt: 1797242401000 }),
      })
    );
    expect(host.textContent).toContain("נקרא בצוות");
    expect(host.textContent).toContain("שעון ישראל");
    expect(host.querySelector("button")).toBeNull();
    expect(mocks.review).not.toHaveBeenCalled();
  });
});

describe("editor activity parity and export", () => {
  it("shows saved preparation as edited, consistently with activity, never finalized", async () => {
    mocks.teamData.preparation = {
      answers: { additions: "SYNTHETIC_ADDITION" },
      updatedAt: 1797242400000,
    };
    await render(createElement(ClickMapEditor));
    const summary = host.querySelector(
      'section[aria-label="מצב האישור הסופי"]'
    )!;
    expect(summary.textContent).toContain("עודכנה, ממתינה לאישור סופי");
    expect(summary.textContent).toContain("תשובות או עריכה אישית נשמרו");
    expect(summary.textContent).not.toContain("נוסח סופי אושר");
  });
  it("passes the current completion to the full Word export without content writes", async () => {
    mocks.teamData.completion = completion();
    mocks.download.mockResolvedValue(undefined);
    await render(createElement(ClickMapEditor));
    await click("הורדת המפה המלאה · Word");
    expect(mocks.download).toHaveBeenCalledOnce();
    expect(mocks.download).toHaveBeenCalledWith(
      expect.objectContaining({
        completion: completion(),
        document: mocks.teamData.published,
        publishedRevision: 3,
      })
    );
    expect(mocks.review).not.toHaveBeenCalled();
    expect(mocks.otherMutation).not.toHaveBeenCalled();
  });
});

// Run with the existing client aliases, jsdom and automatic JSX; all private API boundaries are mocked.
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PersonalMatchmakingPurchases from "./PersonalMatchmakingPurchases";
import {
  meetingInputValue,
  parseJerusalemMeetingInput,
} from "../lib/personalMatchmakingCrmPresentation";

const mocks = vi.hoisted(() => ({
  auth: {} as any,
  purchasesData: {} as any,
  candidatesData: {} as any,
  purchasesError: false,
  listFetch: vi.fn(),
  purchaseQuery: vi.fn(),
  candidateProps: vi.fn(),
  purchaseInvalidate: vi.fn(),
  candidateInvalidate: vi.fn(),
  setMeeting: vi.fn(),
  saveCandidate: vi.fn(),
  saveExternal: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => mocks.auth }));
vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));
vi.mock("./ClickMapQuickShare", () => ({
  default: ({ singleId }: { singleId: number }) =>
    createElement(
      "span",
      { "data-quick-share-single": singleId },
      "שיתוף מפת קליק"
    ),
}));
vi.mock("./PersonalMatchmakingCandidates", async importOriginal => {
  const actual =
    await importOriginal<typeof import("./PersonalMatchmakingCandidates")>();
  return {
    ...actual,
    default: (props: any) => {
      mocks.candidateProps(props);
      return createElement(actual.default, props);
    },
  };
});
vi.mock("@/lib/trpc", async () => {
  const { useState } = await import("react");
  const { useQuery } = await import("@tanstack/react-query");
  function useBoundary(call: any, options: any = {}) {
    const [isPending, setPending] = useState(false);
    return {
      isPending,
      mutate: (payload: any) => {
        setPending(true);
        void Promise.resolve()
          .then(() => call(payload))
          .then(
            value => {
              setPending(false);
              options.onSuccess?.(value, payload);
            },
            error => {
              setPending(false);
              options.onError?.(error);
            }
          );
      },
    };
  }
  return {
    trpc: {
      useUtils: () => ({
        personalMatchmaking: {
          candidates: { invalidate: mocks.candidateInvalidate },
          listPurchases: { invalidate: mocks.purchaseInvalidate },
        },
      }),
      personalMatchmaking: {
        listPurchases: {
          useQuery: (input: any, options: any) => {
            mocks.purchaseQuery(input, options);
            const result = useQuery({
              queryKey: ["mock-purchases", input],
              queryFn: () => mocks.listFetch(input),
              retry: false,
              ...options,
            });
            return {
              ...result,
              isError: result.isError || mocks.purchasesError,
            };
          },
        },
        candidates: {
          useQuery: () => ({
            data: mocks.candidatesData,
            isError: false,
            isLoading: false,
            isFetching: false,
          }),
        },
        searchCandidates: {
          useQuery: () => ({
            data: undefined,
            isError: false,
            isFetching: false,
          }),
        },
        saveCandidate: {
          useMutation: (options: any) =>
            useBoundary(mocks.saveCandidate, options),
        },
        saveExternalProposal: {
          useMutation: (options: any) =>
            useBoundary(mocks.saveExternal, options),
        },
        setMeeting: {
          useMutation: (options: any) => useBoundary(mocks.setMeeting, options),
        },
        // No create/send/assignment boundary is available: accidental live-style dispatch fails immediately.
      },
    },
  };
});

const owner = 7;
const meetingAt = new Date("2026-12-01T08:00:00Z").getTime();
const makePurchase = (patch: any = {}) => ({
  id: 41,
  singleId: owner,
  fullName: "שם בדיקה",
  status: "active",
  meetingAt,
  paidAt: meetingAt - 86400000,
  serviceEndsAt: meetingAt + 90 * 86400000,
  proposalTarget: 6,
  deliveredPersonalCount: 2,
  remainingPersonalCount: 4,
  priorityMeeting: false,
  email: "synthetic@example.test",
  phone: "0500000000",
  assignedProposals: [],
  externalProposals: [],
  ...patch,
});
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.auth = { user: { role: "admin" }, loading: false, error: null };
  mocks.purchasesData = { items: [makePurchase()], nextCursor: null };
  mocks.candidatesData = {
    items: [],
    hasMore: false,
    purchases: [makePurchase()],
  };
  mocks.purchasesError = false;
  mocks.listFetch.mockImplementation(async () => mocks.purchasesData);
  mocks.setMeeting.mockResolvedValue({ success: true });
  mocks.saveCandidate.mockResolvedValue({ saved: true });
  mocks.saveExternal.mockResolvedValue({ success: true });
  mocks.purchaseInvalidate.mockResolvedValue(undefined);
  mocks.candidateInvalidate.mockResolvedValue(undefined);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  vi.unstubAllGlobals();
});
const render = async (props: any = {}) => {
  await act(async () =>
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(PersonalMatchmakingPurchases, {
          onFindMatch: vi.fn(),
          ...props,
        })
      )
    )
  );
};
const button = (text: string, scope: ParentNode = host) => {
  const found = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
    item =>
      item.textContent?.trim() === text ||
      item.getAttribute("aria-label") === text
  );
  expect(found, `button: ${text}`).toBeTruthy();
  return found!;
};
const click = async (text: string, scope: ParentNode = host) => {
  await act(async () => {
    button(text, scope).click();
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 5));
  });
};
const open = () => click("רכישות שטרם הושלם להן פרופיל");
const setValue = async (
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string
) => {
  expect(element).toBeTruthy();
  await act(async () => {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      element,
      value
    );
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("compact purchase panel: real DOM and isolated private API", () => {
  it("starts closed with an accessible header and does not reconcile even cached purchases", async () => {
    client.setQueryData(
      ["mock-purchases", { cursor: undefined, limit: 30 }],
      mocks.purchasesData
    );
    await render();
    const header = button("רכישות שטרם הושלם להן פרופיל");
    expect(header.closest("h2")).toBeTruthy();
    expect(header.type).toBe("button");
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(
      document
        .getElementById(header.getAttribute("aria-controls")!)
        ?.hasAttribute("hidden")
    ).toBe(true);
    expect(host.querySelector("article")).toBeNull();
    expect(host.querySelector("input")).toBeNull();
    expect(mocks.listFetch).not.toHaveBeenCalled();
    expect(mocks.purchaseInvalidate).not.toHaveBeenCalled();
    expect(mocks.purchaseQuery.mock.calls.at(-1)![1]).toMatchObject({
      enabled: false,
      refetchOnWindowFocus: false,
    });
  });

  it.each([
    { user: null, loading: true, error: null },
    { user: { role: "user" }, loading: false, error: null },
    { user: { role: "admin" }, loading: false, error: new Error("AUTH") },
  ])("fails closed for unavailable or unauthorized staff: %j", async auth => {
    mocks.auth = auth;
    await render();
    expect(host.textContent).toBe("");
    expect(mocks.listFetch).not.toHaveBeenCalled();
    expect(mocks.purchaseQuery.mock.calls.at(-1)![1].enabled).toBe(false);
  });

  it("opens explicitly for a team member, keeps per-purchase targets and collapsed secondary details", async () => {
    mocks.auth = {
      user: { role: "user", isTeamMember: true },
      loading: false,
      error: null,
    };
    mocks.purchasesData.items = [
      makePurchase({ proposalTarget: 5, priorityMeeting: true }),
      makePurchase({
        id: 42,
        proposalTarget: 6,
        status: "completed",
        deliveredPersonalCount: 7,
      }),
    ];
    await render();
    button("רכישות שטרם הושלם להן פרופיל").focus();
    expect(document.activeElement).toBe(button("רכישות שטרם הושלם להן פרופיל"));
    await open();
    expect(
      button("רכישות שטרם הושלם להן פרופיל").getAttribute("aria-expanded")
    ).toBe("true");
    expect(mocks.listFetch).toHaveBeenCalledWith({
      cursor: undefined,
      limit: 30,
    });
    expect(host.querySelectorAll("article")).toHaveLength(2);
    expect(host.textContent).toContain("2 מתוך 5 התאמות קליק הוצעו בפועל");
    expect(host.textContent).toContain("7 מתוך 6 התאמות קליק הוצעו בפועל");
    expect(host.textContent).toContain("Plus · קדימות בקבלת תאריך");
    expect(host.textContent).not.toContain("רכישה 41");
    expect(
      [...host.querySelectorAll("details")].every(item => !item.open)
    ).toBe(true);
    expect(mocks.candidateProps).not.toHaveBeenCalled();
    expect(host.querySelector("a")).toBeNull();
    expect(host.querySelector("[data-quick-share-single]")).toBeNull();
  });

  it("hides without unmounting and preserves the admin meeting draft through reopening", async () => {
    await render();
    await open();
    const row = host.querySelector<HTMLElement>(
      '[data-personal-purchase="41"]'
    )!;
    const meetingEditor = row.querySelector<HTMLDetailsElement>(
      '[data-personal-meeting-editor="41"]'
    )!;
    meetingEditor.open = true;
    const meeting = row.querySelector<HTMLInputElement>(
      '[id="personal-meeting-41"]'
    )!;
    await setValue(meeting, "2026-12-02T10:30");
    await open();
    expect(
      button("רכישות שטרם הושלם להן פרופיל").getAttribute("aria-expanded")
    ).toBe("false");
    expect(row.isConnected).toBe(true);
    expect(row.closest("[hidden]")).toBeTruthy();
    expect(mocks.purchaseQuery.mock.calls.at(-1)![1]).toMatchObject({
      enabled: false,
      refetchOnWindowFocus: false,
    });
    const calls = mocks.listFetch.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await new Promise(resolve => setTimeout(resolve, 5));
    });
    expect(mocks.listFetch).toHaveBeenCalledTimes(calls);
    await open();
    expect(host.querySelector('[data-personal-purchase="41"]')).toBe(row);
    expect(meeting.value).toBe("2026-12-02T10:30");
    expect(meetingEditor.open).toBe(true);
    expect(mocks.setMeeting).not.toHaveBeenCalled();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    expect(mocks.saveExternal).not.toHaveBeenCalled();
  });

  it("keeps incomplete purchases primary and linked owners behind compact admin details", async () => {
    mocks.purchasesData.items = [
      makePurchase(),
      makePurchase({ id: 42, singleId: null, status: "pending_profile" }),
    ];
    const onOpenClickMember = vi.fn();
    const onFindMatch = vi.fn();
    await render({ onOpenClickMember, onFindMatch });
    await open();
    const linked = host.querySelector('[data-personal-purchase="41"]')!;
    const incomplete = host.querySelector('[data-personal-purchase="42"]')!;
    expect(linked.parentElement?.parentElement?.tagName).toBe("DETAILS");
    expect(incomplete.parentElement?.tagName).toBe("DIV");
    expect(host.querySelector("a")).toBeNull();
    expect(host.querySelector("[data-quick-share-single]")).toBeNull();
    expect(mocks.candidateProps).not.toHaveBeenCalled();
    await click("פתיחת סביבת Click של החבר", linked);
    expect(onOpenClickMember).toHaveBeenCalledWith(owner, 41);
    expect(onFindMatch).not.toHaveBeenCalled();
    expect(incomplete.textContent).not.toContain("פתיחת סביבת Click");
  });

  it.each(["pending_profile", "requires_review"])(
    "never mounts duplicate candidate / map UI for %s",
    async status => {
      mocks.purchasesData.items = [makePurchase({ status })];
      await render();
      await open();
      expect(mocks.candidateProps).not.toHaveBeenCalled();
      expect(host.querySelector("form")).toBeNull();
      expect(host.querySelector("a")).toBeNull();
    }
  );

  it("saves only explicitly valid past meetings, preserves Israel time and invalidates owner counts", async () => {
    await render();
    await open();
    const input = host.querySelector<HTMLInputElement>(
      '[id="personal-meeting-41"]'
    )!;
    expect(input.value).toBe(meetingInputValue(meetingAt));
    await setValue(input, "2099-01-01T10:00");
    await click("שמירת פגישה בפועל");
    expect(mocks.setMeeting).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalled();
    await setValue(input, "2026-12-02T10:30");
    await click("שמירת פגישה בפועל");
    expect(mocks.setMeeting).toHaveBeenCalledWith({
      purchaseId: 41,
      meetingAt: parseJerusalemMeetingInput("2026-12-02T10:30"),
    });
    expect(mocks.purchaseInvalidate).toHaveBeenCalled();
    expect(mocks.candidateInvalidate).toHaveBeenCalledWith({ singleId: owner });
  });

  it("keeps internal assigned history and coordinator information behind disclosure controls", async () => {
    mocks.purchasesData.items = [
      makePurchase({
        assignedProposals: [
          {
            id: "synthetic-history",
            candidateName: "מועמד סינתטי",
            matchId: 313,
            status: "delivered",
            sentAt: meetingAt,
          },
        ],
      }),
    ];
    await render();
    await open();
    const service = [...host.querySelectorAll("details")].find(
      item =>
        item.querySelector(":scope > summary")?.textContent ===
        "פרטי השירות והיסטוריית ההצעות"
    )!;
    expect(service.open).toBe(false);
    expect(service.textContent).toContain("מועמד סינתטי");
    expect(service.textContent).toContain("הצעה 313");
    expect(service.textContent).toContain("synthetic@example.test");
    expect(service.querySelectorAll("details")).toHaveLength(2);
  });

  it("does not create or send candidate / external records from purchase admin cards", async () => {
    await render();
    await open();
    expect(host.querySelector("form")).toBeNull();
    expect(host.textContent).not.toContain("תיעוד התאמת קליק מהמאגר");
    expect(host.textContent).not.toContain("תיעוד חיצוני של מחזור השירות הזה");
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    expect(mocks.saveExternal).not.toHaveBeenCalled();
  });

  it("retains refresh/error fallback with drafts and both cursor directions", async () => {
    mocks.purchasesData.nextCursor = 40;
    await render();
    await open();
    const input = host.querySelector<HTMLInputElement>(
      '[id="personal-meeting-41"]'
    )!;
    await setValue(input, "2026-12-02T10:30");
    mocks.purchasesError = true;
    await render();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      "הטיוטה הפתוחה נשמרת"
    );
    expect(input.value).toBe("2026-12-02T10:30");
    await click("רענון רכישות");
    expect(mocks.purchaseInvalidate).toHaveBeenCalledOnce();
    expect(button("הקודם").disabled).toBe(true);
    await click("הבא");
    expect(mocks.listFetch).toHaveBeenLastCalledWith({ cursor: 40, limit: 30 });
    expect(button("הקודם").disabled).toBe(false);
    await click("הקודם");
    expect(mocks.purchaseQuery.mock.calls.at(-1)![0]).toEqual({
      cursor: undefined,
      limit: 30,
    });
  });
});

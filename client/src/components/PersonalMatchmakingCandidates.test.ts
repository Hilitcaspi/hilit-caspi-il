import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PersonalMatchmakingCandidates, {
  ClickMemberServiceMetadata,
} from "./PersonalMatchmakingCandidates";
import ClickMemberWorkspace from "./ClickMemberWorkspace";
import PersonalMatchmakingPurchases from "./PersonalMatchmakingPurchases";
import PersonalMatchmakingExternalProposals from "./PersonalMatchmakingExternalProposals";
import ClickPotentialQuickSave from "./ClickPotentialQuickSave";

vi.mock("./ClickMapQuickShare", () => ({ default: () => null }));

const mocks = vi.hoisted(() => ({
  auth: {} as any,
  candidatesData: {} as any,
  candidatesError: false,
  candidatesFetching: false,
  purchasesData: {} as any,
  searchData: {} as any,
  searchError: false,
  saveCandidate: vi.fn(),
  saveExternal: vi.fn(),
  setMeeting: vi.fn(),
  candidateQuery: vi.fn(),
  searchQuery: vi.fn(),
  candidateInvalidate: vi.fn(),
  purchaseInvalidate: vi.fn(),
  candidateRefetch: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => mocks.auth }));
vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));
vi.mock("@/lib/trpc", async () => {
  const { useState } = await import("react");
  function useBoundary(call: any, options: any = {}) {
    const [isPending, setPending] = useState(false);
    const mutateAsync = async (payload: any) => {
      setPending(true);
      try {
        return await call(payload);
      } finally {
        setPending(false);
      }
    };
    return {
      isPending,
      mutateAsync,
      mutate: (payload: any) => {
        void mutateAsync(payload).then(
          value => options.onSuccess?.(value, payload),
          error => options.onError?.(error)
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
        candidates: {
          useQuery: (input: any, options: any) => {
            mocks.candidateQuery(input, options);
            return {
              data:
                options?.enabled === false ? undefined : mocks.candidatesData,
              isLoading: false,
              isPending: false,
              isError: mocks.candidatesError,
              isFetching: mocks.candidatesFetching,
              refetch: mocks.candidateRefetch,
            };
          },
        },
        searchCandidates: {
          useQuery: (input: any, options: any) => {
            mocks.searchQuery(input, options);
            return {
              data: options.enabled ? mocks.searchData : undefined,
              isError: mocks.searchError,
              isFetching: false,
            };
          },
        },
        listPurchases: {
          useQuery: () => ({
            data: mocks.purchasesData,
            isError: false,
            isLoading: false,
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
        // No match creation, assignment, approval or send boundary exists in the mock.
        // A regression calling any such procedure fails immediately.
      },
    },
  };
});

const owner = 7;
const candidateId = 8134;
const name = "נועם בדיקה";
const meetingAt = Date.now() - 7 * 86400000;
const makePurchase = (patch: any = {}) => ({
  id: 41,
  meetingAt,
  status: "active",
  proposalTarget: 6,
  deliveredPersonalCount: 2,
  remainingPersonalCount: 4,
  ...patch,
});
const makeCandidate = (patch: any = {}) => ({
  id: "a41b8c3a-8d9a-4dce-9217-0a973d007333",
  singleId: owner,
  candidateSingleId: candidateId,
  candidateName: name,
  age: 36,
  city: "חיפה",
  photoUrl: null,
  isActive: true,
  status: "potential",
  purchaseId: null,
  matchDate: null,
  notes: "הערה שמורה",
  revision: 3,
  createdAt: 1,
  updatedAt: 2,
  countsTowardTarget: false,
  ...patch,
});
const makeListPurchase = (patch: any = {}) => ({
  ...makePurchase(),
  singleId: owner,
  fullName: "שם בדיקה",
  paidAt: meetingAt - 86400000,
  serviceEndsAt: meetingAt + 90 * 86400000,
  priorityMeeting: false,
  email: "synthetic@example.test",
  phone: "",
  assignedProposals: [],
  externalProposals: [],
  ...patch,
});
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.auth = { user: { role: "admin" }, loading: false, error: null };
  mocks.candidatesData = {
    items: [],
    hasMore: false,
    purchases: [makePurchase()],
  };
  mocks.candidatesError = false;
  mocks.candidatesFetching = false;
  mocks.searchError = false;
  mocks.searchData = {
    items: [
      {
        id: candidateId,
        firstName: "נועם",
        lastName: "בדיקה",
        age: 36,
        city: "חיפה",
        photoUrl: "https://images.example.test/synthetic.jpg",
        isActive: false,
      },
    ],
    hasMore: false,
  };
  mocks.purchasesData = { items: [makeListPurchase()], nextCursor: null };
  mocks.saveCandidate.mockResolvedValue({ saved: true, revision: 4 });
  mocks.saveExternal.mockResolvedValue({ success: true });
  mocks.candidateInvalidate.mockResolvedValue(undefined);
  mocks.purchaseInvalidate.mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const render = async (element: React.ReactElement) => {
  await act(async () => root.render(element));
};
const workspace = (props: any = {}) =>
  createElement(PersonalMatchmakingCandidates, {
    singleId: owner,
    firstName: "שם בדיקה",
    ...props,
  });
const quick = () =>
  createElement(ClickPotentialQuickSave, {
    singleId: owner,
    firstName: "שם בדיקה",
    candidateSingleId: candidateId,
    candidateName: name,
  });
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
  await act(async () => button(text, scope).click());
};
const setValue = async (
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string
) => {
  expect(element).toBeTruthy();
  await act(async () => {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : element instanceof HTMLSelectElement
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      element,
      value
    );
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? "change" : "input", {
        bubbles: true,
      })
    );
  });
};
const submit = async () => {
  await act(async () =>
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
};
const checkbox = async () => {
  await act(async () =>
    host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
  );
};
const choose = async () => {
  await setValue(
    host.querySelector<HTMLInputElement>('input[type="search"]')!,
    "נועם"
  );
  expect(host.querySelector("form")!.textContent).not.toContain("השם שנבחר:");
  await click(`בחירת ${name}`);
};

describe("saved database potentials: real DOM, staff authorization and no dispatch", () => {
  it.each([
    { user: null, loading: true, error: null },
    { user: { role: "user" }, loading: false, error: null },
    { user: { role: "admin" }, loading: false, error: new Error("AUTH") },
  ])("fails closed before private workspace queries: %j", async auth => {
    mocks.auth = auth;
    await render(workspace());
    expect(host.textContent).toBe("");
    expect(mocks.candidateQuery).not.toHaveBeenCalled();
  });
  it("allows an authorized team member", async () => {
    mocks.auth = {
      user: { role: "user", isTeamMember: true },
      loading: false,
      error: null,
    };
    await render(workspace());
    expect(host.textContent).toContain("התאמות פוטנציאליות לשליחה");
  });
  it("saves a deliberately selected name as potential, with no purchase, count or numeric input", async () => {
    const onSaved = vi.fn();
    await render(workspace({ onSaved }));
    expect(host.querySelector("details")!.open).toBe(false);
    await click("הוספת פוטנציאל מהמאגר");
    expect(mocks.searchQuery.mock.calls.at(-1)![1].enabled).toBe(false);
    expect(button("שמירה כפוטנציאלית").disabled).toBe(true);
    await setValue(
      host.querySelector<HTMLInputElement>('input[type="search"]')!,
      "נ"
    );
    expect(mocks.searchQuery.mock.calls.at(-1)![1].enabled).toBe(false);
    await setValue(
      host.querySelector<HTMLInputElement>('input[type="search"]')!,
      "נועם"
    );
    expect(mocks.searchQuery.mock.calls.at(-1)).toEqual([
      { singleId: owner, query: "נועם" },
      { enabled: true, staleTime: 0 },
    ]);
    expect(host.querySelector("img")!.getAttribute("referrerpolicy")).toBe(
      "no-referrer"
    );
    expect(button("שמירה כפוטנציאלית").disabled).toBe(true);
    // Inactive profiles remain selectable; a different active match is not a UI blocker.
    expect(button(`בחירת ${name}`).disabled).toBe(false);
    await click(`בחירת ${name}`);
    expect(host.querySelector("form")!.textContent).toContain(
      `השם שנבחר: ${name}`
    );
    expect(host.querySelector("form")!.textContent).not.toContain(
      String(candidateId)
    );
    await setValue(host.querySelector("textarea")!, "תזכורת להמשך");
    await submit();
    expect(mocks.saveCandidate).toHaveBeenCalledOnce();
    expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
      singleId: owner,
      candidateSingleId: candidateId,
      status: "potential",
      purchaseId: null,
      matchDate: null,
      notes: "תזכורת להמשך",
    });
    expect(mocks.saveCandidate.mock.calls[0][0]).not.toHaveProperty(
      "expectedRevision"
    );
    expect(mocks.candidateInvalidate).toHaveBeenCalledWith({ singleId: owner });
    expect(mocks.purchaseInvalidate).toHaveBeenCalledOnce();
    expect(onSaved).toHaveBeenCalledOnce();
    expect(host.querySelector("form")).toBeNull();
    expect(host.querySelector('input[type="number"]')).toBeNull();
    expect(host.querySelector("a")).toBeNull();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      expect.stringContaining("לא נשלחה הודעה")
    );
  });
  it("direct actual proposal resolves the sole eligible cycle but requires person selection and explicit manual confirmation", async () => {
    await render(workspace());
    await click("תיעוד התאמת קליק מהמאגר");
    await choose();
    expect(host.querySelector("select")).toBeNull();
    expect(button("סימון כהתאמת קליק").disabled).toBe(true);
    await checkbox();
    expect(button("סימון כהתאמת קליק").disabled).toBe(false);
    await submit();
    expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
      status: "offered",
      purchaseId: 41,
      candidateSingleId: candidateId,
    });
    expect(mocks.saveCandidate.mock.calls[0][0].matchDate).toMatch(
      /^\d{4}-\d{2}-\d{2}$/
    );
  });
  it("keeps completed targets available and clamps no UI maximum", async () => {
    mocks.candidatesData.purchases = [
      makePurchase({
        status: "completed",
        deliveredPersonalCount: 7,
        remainingPersonalCount: 0,
      }),
    ];
    await render(workspace());
    expect(host.textContent).toContain("אפשר לתעד התאמות נוספות");
    await click("תיעוד התאמת קליק מהמאגר");
    await choose();
    expect(host.querySelector("select")).toBeNull();
    await checkbox();
    await submit();
    expect(mocks.saveCandidate).toHaveBeenCalledOnce();
    expect(mocks.saveCandidate.mock.calls[0][0].purchaseId).toBe(41);
  });
  it("permits potentials with no eligible meeting/purchase and explains blocked counting", async () => {
    mocks.candidatesData.purchases = [makePurchase({ meetingAt: null })];
    await render(workspace());
    await click("תיעוד התאמת קליק מהמאגר");
    await choose();
    expect(host.textContent).toContain("נדרשת רכישה תקינה ופגישה שכבר התקיימה");
    await checkbox();
    expect(button("סימון כהתאמת קליק").disabled).toBe(true);
    await submit();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    await click("שמירה כפוטנציאלית במקום ספירה");
    await submit();
    expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
      status: "potential",
      purchaseId: null,
      matchDate: null,
    });
  });
  it("enforces Israel calendar date lower and upper boundaries", async () => {
    await render(workspace());
    await click("תיעוד התאמת קליק מהמאגר");
    await choose();
    expect(host.querySelector("select")).toBeNull();
    await checkbox();
    const date = host.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(date.min).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(date.max).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await setValue(date, "2000-01-01");
    await submit();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    await setValue(date, "2099-01-01");
    await submit();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
  });
  it("reopens a profile only through the staff callback, never an ID-bearing public URL", async () => {
    mocks.candidatesData.items = [makeCandidate()];
    const onViewProfile = vi.fn();
    await render(workspace({ onViewProfile }));
    await click("פתיחת פרופיל");
    expect(onViewProfile).toHaveBeenCalledWith(candidateId);
    expect(host.querySelector("a")).toBeNull();
  });
  it("transitions a saved potential to offered using its original revision", async () => {
    mocks.candidatesData.items = [makeCandidate()];
    await render(workspace());
    await click("סימון כהתאמת קליק");
    expect(host.querySelector("textarea")!.value).toBe("הערה שמורה");
    expect(host.querySelector("select")).toBeNull();
    await checkbox();
    await submit();
    expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
      id: makeCandidate().id,
      expectedRevision: 3,
      status: "offered",
      purchaseId: 41,
    });
  });
  it("preserves name, notes and original CAS revision through a conflict and data refresh", async () => {
    mocks.candidatesData.items = [makeCandidate()];
    mocks.saveCandidate.mockRejectedValueOnce(
      Object.assign(new Error("התיעוד עודכן במקום אחר"), {
        data: { code: "CONFLICT" },
      })
    );
    await render(workspace());
    await click(`עריכת התיעוד של ${name}`);
    await setValue(host.querySelector("textarea")!, "טיוטה מקומית חשובה");
    await submit();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      "הטיוטה נשארת כאן"
    );
    expect(host.querySelector("textarea")!.value).toBe("טיוטה מקומית חשובה");
    mocks.candidatesData = {
      ...mocks.candidatesData,
      items: [makeCandidate({ revision: 4, notes: "עדכון אחר" })],
    };
    await render(workspace());
    expect(host.querySelector("textarea")!.value).toBe("טיוטה מקומית חשובה");
    await submit();
    expect(mocks.saveCandidate.mock.calls[1][0]).toEqual(
      mocks.saveCandidate.mock.calls[0][0]
    );
    expect(mocks.saveCandidate.mock.calls[1][0].expectedRevision).toBe(3);
  });
  it("preserves failed duplicate creation drafts without silently choosing an existing person", async () => {
    mocks.saveCandidate.mockRejectedValue(
      new Error("כבר קיימת התאמה שמורה עבור השם שנבחר")
    );
    await render(workspace());
    await click("הוספת פוטנציאל מהמאגר");
    await choose();
    await setValue(host.querySelector("textarea")!, "אין לאבד את ההערה");
    await submit();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      "כבר קיימת"
    );
    expect(host.querySelector("textarea")!.value).toBe("אין לאבד את ההערה");
    expect(mocks.candidateInvalidate).not.toHaveBeenCalled();
  });
  it("archives through explicit confirmation, keeps history notes and removes count/date links", async () => {
    mocks.candidatesData.items = [
      makeCandidate({
        status: "offered",
        purchaseId: 41,
        matchDate: "2025-01-01",
        countsTowardTarget: true,
      }),
    ];
    await render(workspace());
    await click(`העברה לארכיון של ${name}`);
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    expect(host.textContent).toContain("אם ההתאמה כבר הוצעה בפועל");
    await submit();
    expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
      status: "archived",
      expectedRevision: 3,
      purchaseId: null,
      matchDate: null,
      notes: "הערה שמורה",
    });
  });
  it("locks editing, close, archive and duplicate submissions while pending", async () => {
    let resolve!: (value: any) => void;
    mocks.saveCandidate.mockImplementation(
      () =>
        new Promise(done => {
          resolve = done;
        })
    );
    mocks.candidatesData.items = [makeCandidate()];
    await render(workspace());
    await click(`עריכת התיעוד של ${name}`);
    await submit();
    expect(host.querySelector("fieldset")!.disabled).toBe(true);
    expect(button(`העברה לארכיון של ${name}`).disabled).toBe(true);
    await submit();
    expect(mocks.saveCandidate).toHaveBeenCalledOnce();
    await act(async () => resolve({ saved: true }));
    expect(host.querySelector("form")).toBeNull();
  });
  it("resets local draft if a different owner is rendered", async () => {
    await render(workspace());
    await click("הוספת פוטנציאל מהמאגר");
    await choose();
    await setValue(host.querySelector("textarea")!, "הערה לפרופיל הקודם");
    await render(workspace({ singleId: 8 }));
    expect(host.querySelector("form")).toBeNull();
    expect(host.textContent).not.toContain("הערה לפרופיל הקודם");
  });
});

describe("purchase integration and external manual count tracking", () => {
  const external = (props: any = {}) =>
    createElement(PersonalMatchmakingExternalProposals, {
      purchaseId: 41,
      proposals: [],
      meetingAt,
      requiresReview: false,
      onSaved: vi.fn(),
      ...props,
    });
  it("purchase admin rows never mount duplicate candidates, maps or external editors", async () => {
    mocks.purchasesData.items = [makeListPurchase({ status: "completed" })];
    await render(
      createElement(PersonalMatchmakingPurchases, { onFindMatch: vi.fn() })
    );
    await click("רכישות שטרם הושלם להן פרופיל");
    expect(
      host
        .querySelector('details[data-personal-meeting-editor="41"]')!
        .hasAttribute("open")
    ).toBe(false);
    expect(host.querySelector("a")).toBeNull();
    expect(host.querySelector("[data-click-member]")).toBeNull();
    expect(mocks.candidateQuery).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("תיעוד חיצוני של מחזור השירות הזה");
    expect(host.querySelector('input[type="number"]')).toBeNull();
  });
  it("linked purchase navigation explicitly remains inside Click", async () => {
    const onOpenClickMember = vi.fn();
    const onFindMatch = vi.fn();
    await render(
      createElement(PersonalMatchmakingPurchases, {
        onFindMatch,
        onOpenClickMember,
      })
    );
    await click("רכישות שטרם הושלם להן פרופיל");
    await click("פתיחת סביבת Click של החבר");
    expect(onOpenClickMember).toHaveBeenCalledWith(owner, 41);
    expect(onFindMatch).not.toHaveBeenCalled();
  });
  it("refreshes eligible purchase/count data after saving the meeting", async () => {
    mocks.setMeeting.mockResolvedValue({ success: true });
    await render(
      createElement(PersonalMatchmakingPurchases, { onFindMatch: vi.fn() })
    );
    await click("רכישות שטרם הושלם להן פרופיל");
    await click("שמירת פגישה בפועל");
    expect(mocks.setMeeting).toHaveBeenCalledWith({
      purchaseId: 41,
      meetingAt: expect.any(Number),
    });
    expect(mocks.purchaseInvalidate).toHaveBeenCalled();
    expect(mocks.candidateInvalidate).toHaveBeenCalledWith({ singleId: owner });
  });
  it("new external proposal is an unchecked draft; explicit checkbox changes to proposed without contact success", async () => {
    const onSaved = vi.fn();
    await render(external({ onSaved }));
    await click("תיעוד התאמת קליק מחוץ למאגר");
    expect(
      host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked
    ).toBe(false);
    await setValue(
      host.querySelector<HTMLInputElement>('input[autocomplete="off"]')!,
      name
    );
    await submit();
    expect(mocks.saveExternal.mock.calls[0][0]).toMatchObject({
      status: "draft",
      candidateName: name,
      outcome: "unknown",
    });
    await click("תיעוד התאמת קליק מחוץ למאגר");
    await setValue(
      host.querySelector<HTMLInputElement>('input[autocomplete="off"]')!,
      name
    );
    await checkbox();
    expect(
      host.querySelector<HTMLSelectElement>('[id="external-41-status"]')!.value
    ).toBe("proposed");
    await submit();
    expect(mocks.saveExternal.mock.calls[1][0]).toMatchObject({
      status: "proposed",
      outcome: "unknown",
    });
    expect(onSaved).toHaveBeenCalledTimes(2);
  });
  it("external counting rejects missing/future meetings but drafts remain possible", async () => {
    await render(external({ meetingAt: Date.now() + 86400000 }));
    await click("תיעוד התאמת קליק מחוץ למאגר");
    await checkbox();
    expect(button("סימון כהתאמת קליק").disabled).toBe(true);
    await submit();
    expect(mocks.saveExternal).not.toHaveBeenCalled();
    await checkbox();
    expect(button("שמירת תיעוד ההתאמה").disabled).toBe(false);
  });
  it("external full tracking statuses, unsuccessful outcomes and CAS notes remain editable after errors", async () => {
    const proposal = {
      id: "synthetic",
      purchaseId: 41,
      candidateName: name,
      phone: "",
      matchDate: "2025-01-01",
      compatibilityNotes: "סיבה",
      outcome: "unsuccessful",
      notes: "הערה",
      status: "closed",
      followUpDate: null,
      revision: 4,
      countsTowardTarget: true,
      createdAt: 1,
      updatedAt: 2,
    };
    mocks.saveExternal.mockRejectedValueOnce(
      new Error("התיעוד עודכן במקום אחר")
    );
    await render(external({ proposals: [proposal] }));
    await click(`עריכת התאמה עם ${name}`);
    const options = [...host.querySelectorAll<HTMLSelectElement>("select")][0];
    expect([...options.options].map(option => option.value)).toEqual([
      "draft",
      "proposed",
      "in_contact",
      "closed",
      "void",
    ]);
    await setValue(
      host.querySelector<HTMLInputElement>('input[type="date"]')!,
      new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Jerusalem",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date())
    );
    await setValue(
      host.querySelector<HTMLTextAreaElement>('[id="external-41-notes"]')!,
      "הערה מקומית"
    );
    await submit();
    expect(
      host.querySelector<HTMLTextAreaElement>('[id="external-41-notes"]')!.value
    ).toBe("הערה מקומית");
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      "התיעוד עודכן"
    );
    expect(mocks.saveExternal.mock.calls[0][0]).toMatchObject({
      expectedRevision: 4,
      status: "closed",
      outcome: "unsuccessful",
      notes: "הערה מקומית",
    });
  });
  it("external manual tracking can be supplied inside the member's sent tab, exact cycle only", async () => {
    await render(
      createElement(ClickMemberWorkspace, {
        singleId: owner,
        preferredPurchaseId: 41,
        sentContent: external({
          onSaved: () => {
            void mocks.purchaseInvalidate();
            void mocks.candidateInvalidate({ singleId: owner });
          },
        }),
      })
    );
    const tab = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1];
    await act(async () => tab.click());
    await click("תיעוד התאמת קליק מחוץ למאגר");
    await setValue(
      host.querySelector<HTMLInputElement>('[id="external-41-name"]')!,
      name
    );
    await checkbox();
    await submit();
    expect(mocks.saveExternal.mock.calls[0][0].purchaseId).toBe(41);
    expect(mocks.purchaseInvalidate).toHaveBeenCalled();
    expect(mocks.candidateInvalidate).toHaveBeenCalledWith({ singleId: owner });
  });
});

describe("parent quick-save integration: reminders never send/count", () => {
  const openQuick = async () => {
    await click(`שמירה כפוטנציאלית של ${name} עבור שם בדיקה`);
  };
  it("saves only potential/null purchase/null date, notes and both invalidations", async () => {
    await render(quick());
    await openQuick();
    await setValue(host.querySelector("textarea")!, "תזכורת בלבד");
    await submit();
    expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
      singleId: owner,
      candidateSingleId: candidateId,
      status: "potential",
      purchaseId: null,
      matchDate: null,
      notes: "תזכורת בלבד",
    });
    expect(host.textContent).toContain("שמורה בקליק");
    expect(host.querySelector("form")).toBeNull();
    expect(mocks.candidateInvalidate).toHaveBeenCalledWith({ singleId: owner });
    expect(mocks.purchaseInvalidate).toHaveBeenCalledOnce();
  });
  it("recognizes an existing saved record without duplicate mutation", async () => {
    mocks.candidatesData.items = [makeCandidate()];
    await render(quick());
    await openQuick();
    expect(host.textContent).toContain("שמורה בקליק");
    expect(host.querySelector("form")).toBeNull();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
  });
  it("restores archived history using existing ID/revision and preserves local notes on conflict", async () => {
    mocks.candidatesData.items = [makeCandidate({ status: "archived" })];
    mocks.saveCandidate.mockRejectedValueOnce(
      new Error("התיעוד עודכן במקום אחר")
    );
    await render(quick());
    await openQuick();
    expect(host.querySelector("textarea")!.value).toBe("הערה שמורה");
    await setValue(host.querySelector("textarea")!, "הערה מקומית");
    await submit();
    expect(host.querySelector("textarea")!.value).toBe("הערה מקומית");
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      "התיעוד עודכן"
    );
    expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
      id: makeCandidate().id,
      expectedRevision: 3,
      status: "potential",
      notes: "הערה מקומית",
    });
    expect(mocks.candidateInvalidate).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    "freezes archived draft revision and original notes during background refresh, edited=%s",
    async edited => {
      mocks.candidatesData.items = [makeCandidate({ status: "archived" })];
      mocks.saveCandidate.mockRejectedValueOnce(
        new Error("התיעוד עודכן במקום אחר")
      );
      await render(quick());
      await openQuick();
      if (edited)
        await setValue(
          host.querySelector("textarea")!,
          "הערה מקומית שלא נדרסת"
        );
      mocks.candidatesData = {
        ...mocks.candidatesData,
        items: [
          makeCandidate({
            status: "archived",
            revision: 4,
            notes: "הערה חדשה של צוות אחר",
          }),
        ],
      };
      await render(quick());
      expect(host.querySelector("textarea")!.value).toBe(
        edited ? "הערה מקומית שלא נדרסת" : "הערה שמורה"
      );
      await submit();
      expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
        expectedRevision: 3,
        notes: edited ? "הערה מקומית שלא נדרסת" : "הערה שמורה",
      });
      expect(host.querySelector('[role="alert"]')!.textContent).toContain(
        "התיעוד עודכן"
      );
      expect(mocks.candidateInvalidate).not.toHaveBeenCalled();
    }
  );
  it("does not allow saving when the saved-list query failed", async () => {
    mocks.candidatesError = true;
    await render(quick());
    await openQuick();
    expect(button("שמירה כפוטנציאלית").disabled).toBe(true);
    await submit();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
  });
});

describe("focused Click member notebook", () => {
  const tabButton = (index: number) =>
    host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index];
  const selectTab = async (index: number) => {
    await act(async () => tabButton(index).click());
  };
  const panel = (index: number) =>
    host.querySelectorAll<HTMLElement>('[role="tabpanel"]')[index];

  it("has one branded notebook, three clearly separated tabs and real sent management only in the sent tab", async () => {
    await render(
      createElement(ClickMemberWorkspace, {
        singleId: owner,
        firstName: "שם בדיקה",
        children: createElement(
          "span",
          { "data-member-map": owner },
          "מפה ושיתוף"
        ),
        sentContent: createElement(
          "div",
          { "data-real-sent": true },
          "מעקב מסירה אמיתי"
        ),
      })
    );
    expect(host.querySelectorAll("[data-click-member]")).toHaveLength(1);
    expect(host.querySelector('[data-member-map="7"]')).toBeTruthy();
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(3);
    expect(tabButton(0).getAttribute("aria-selected")).toBe("true");
    expect(panel(0).hidden).toBe(false);
    expect(panel(1).hidden).toBe(true);
    expect(
      host.querySelector("[data-real-sent]")!.closest('[role="tabpanel"]')
    ).toBe(panel(1));
    await selectTab(1);
    expect(panel(0).hidden).toBe(true);
    expect(panel(1).hidden).toBe(false);
    expect(panel(1).textContent).toContain("תיעוד ידני אינו אישור מסירה");
    expect(host.querySelectorAll("details > summary")).toHaveLength(1);
    expect(
      host.querySelector('[aria-label="התקדמות קליק אישי לפי מחזור שירות"]')!
        .textContent
    ).toContain("פגישה");
    expect(
      host.querySelector('[aria-label="התקדמות קליק אישי לפי מחזור שירות"]')!
        .textContent
    ).toContain("2/6");
  });

  it("filters offered rows by exact purchase ID, keeps unbound owner potentials and never mixes other cycles", async () => {
    mocks.candidatesData.purchases = [
      makePurchase(),
      makePurchase({ id: 42, meetingAt: meetingAt - 86400000 }),
    ];
    mocks.candidatesData.items = [
      makeCandidate(),
      makeCandidate({
        id: "offered-current",
        candidateName: "הצעה במחזור הנבחר",
        status: "offered",
        purchaseId: 41,
        matchDate: "2026-12-10",
      }),
      makeCandidate({
        id: "offered-other",
        candidateName: "לא מהמחזור",
        status: "offered",
        purchaseId: 42,
      }),
      makeCandidate({
        id: "offered-unbound",
        candidateName: "לא משויכת ולכן לא במחזור",
        status: "offered",
        purchaseId: null,
      }),
      makeCandidate({
        id: "bound-other",
        candidateName: "פוטנציאל משויך למחזור אחר",
        purchaseId: 42,
      }),
      makeCandidate({
        id: "another-owner",
        candidateName: "לא שייך לחבר",
        singleId: 99,
      }),
    ];
    await render(workspace({ preferredPurchaseId: 41 }));
    expect(panel(0).textContent).toContain(name);
    expect(panel(0).textContent).toContain("פוטנציאל כללי של החבר");
    expect(tabButton(0).textContent).toContain("(1)");
    expect(panel(1).textContent).toContain("הצעה במחזור הנבחר");
    expect(panel(1).textContent).toContain("תיעוד ידני (1)");
    expect(host.textContent).not.toContain("לא מהמחזור");
    expect(host.textContent).not.toContain("לא משויכת ולכן לא במחזור");
    expect(host.textContent).not.toContain("פוטנציאל משויך למחזור אחר");
    expect(host.textContent).not.toContain("לא שייך לחבר");
    expect(panel(1).textContent).toContain("פגישה");
    expect(host.textContent).not.toContain("רכישה 41");
  });

  it("opens a potential pair through a callback without send, save or fake delivery", async () => {
    mocks.candidatesData.items = [makeCandidate()];
    const onInspectPair = vi.fn();
    await render(workspace({ onInspectPair }));
    await click("בדיקת הזוג ושליחה", panel(0));
    expect(onInspectPair).toHaveBeenCalledWith(candidateId);
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    expect(mocks.saveExternal).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(host.querySelector("form")).toBeNull();
    expect(panel(0).textContent).toContain("כבר הוצעה — תיעוד בלבד");
  });

  it("keeps draft notes, person, selected cycle and CAS through tab collapse and refresh", async () => {
    mocks.candidatesData.purchases = [makePurchase(), makePurchase({ id: 42 })];
    mocks.candidatesData.items = [makeCandidate()];
    await render(workspace());
    await click("כבר הוצעה — תיעוד בלבד", panel(0));
    await setValue(host.querySelector("textarea")!, "טיוטת זוג חשובה");
    await setValue(host.querySelector("select")!, "42");
    await checkbox();
    const form = host.querySelector("form");
    await selectTab(1);
    await selectTab(2);
    await selectTab(0);
    mocks.candidatesData.items = [
      makeCandidate({ revision: 7, notes: "הערה של צוות אחר" }),
    ];
    await render(workspace());
    expect(host.querySelector("form")).toBe(form);
    expect(host.querySelector("textarea")!.value).toBe("טיוטת זוג חשובה");
    expect(host.querySelector("select")!.value).toBe("42");
    await submit();
    expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
      expectedRevision: 3,
      purchaseId: 42,
      candidateSingleId: candidateId,
      notes: "טיוטת זוג חשובה",
    });
  });

  it("editing offered rows in their actual cycle locks the original ID without guessing", async () => {
    mocks.candidatesData.purchases = [makePurchase(), makePurchase({ id: 42 })];
    mocks.candidatesData.items = [
      makeCandidate({
        status: "offered",
        purchaseId: 41,
        matchDate: new Intl.DateTimeFormat("sv-SE", {
          timeZone: "Asia/Jerusalem",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date()),
      }),
    ];
    await render(workspace({ preferredPurchaseId: 41 }));
    await selectTab(1);
    await click(`עריכת התיעוד של ${name}`, panel(1));
    expect(host.querySelector("select")).toBeNull();
    expect(host.querySelector("form")!.textContent).toContain("המחזור המקורי");
    await submit();
    expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
      purchaseId: 41,
      expectedRevision: 3,
    });
  });

  it("shows an empty exact cycle without falling back to a different service", async () => {
    mocks.candidatesData.items = [
      makeCandidate({ status: "offered", purchaseId: 41 }),
    ];
    await render(workspace({ preferredPurchaseId: 99 }));
    expect(panel(1).textContent).toContain("אין תיעוד ידני");
    expect(host.textContent).toContain("מחזור השירות שנבחר אינו זמין");
    expect(
      host.querySelector('[aria-label="התקדמות קליק אישי לפי מחזור שירות"]')
    ).toBeNull();
  });

  it("uses RTL keyboard navigation and preserves proper tab focus", async () => {
    await render(workspace());
    tabButton(0).focus();
    await act(async () =>
      tabButton(0).dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })
      )
    );
    expect(tabButton(1).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabButton(1));
    expect(tabButton(1).tabIndex).toBe(0);
    expect(tabButton(0).tabIndex).toBe(-1);
  });

  it("warns that partial list counts are not total service delivery", async () => {
    mocks.candidatesData.hasMore = true;
    await render(workspace());
    expect(host.textContent).toContain(
      "מספרי הלשוניות מתייחסים לרשומות המוצגות בלבד"
    );
    expect(host.textContent).toContain(
      "מספר רשומות התיעוד אינו מספר ההודעות שנמסרו"
    );
  });
});

describe("parent Click workspace slots", () => {
  it("embedded mode has no duplicate header, tabs, service summary or nested notes disclosure", async () => {
    mocks.candidatesData.items = [
      makeCandidate(),
      makeCandidate({
        id: "sent",
        status: "offered",
        purchaseId: 41,
        candidateName: "תיעוד שניתן",
      }),
    ];
    const onInspectPair = vi.fn();
    await render(workspace({ embedded: true, onInspectPair }));
    expect(host.querySelector("header")).toBeNull();
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector("details")).toBeNull();
    expect(host.textContent).not.toContain("תיעוד שניתן");
    expect(host.textContent).toContain("הערה שמורה");
    await click("בדיקת הזוג ושליחה");
    expect(onInspectPair).toHaveBeenCalledWith(candidateId);
    await click("כבר הוצעה — תיעוד בלבד");
    expect(host.querySelector("form")).toBeTruthy();
    await checkbox();
    await submit();
    expect(mocks.saveCandidate.mock.calls[0][0]).toMatchObject({
      expectedRevision: 3,
      purchaseId: 41,
    });
  });

  it("read-only service metadata is compact, exact-cycle scoped and server-counted", async () => {
    mocks.candidatesData.purchases = [
      makePurchase(),
      makePurchase({
        id: 42,
        meetingAt: meetingAt - 86400000,
        deliveredPersonalCount: 9,
      }),
    ];
    await render(
      createElement(ClickMemberServiceMetadata, {
        singleId: owner,
        preferredPurchaseId: 41,
      })
    );
    expect(host.querySelector("details")).toBeNull();
    expect(host.querySelectorAll("li")).toHaveLength(1);
    expect(host.textContent).toContain("פגישה");
    expect(host.textContent).toContain("2/6");
    expect(host.textContent).not.toContain("9/6");
    expect(host.textContent).toContain("יעד המינימום אינו תקרה");
    expect(host.querySelector("input")).toBeNull();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    expect(mocks.setMeeting).not.toHaveBeenCalled();
  });

  it("read-only service metadata does not query before staff authorization", async () => {
    mocks.auth = { user: { role: "user" }, loading: false, error: null };
    await render(
      createElement(ClickMemberServiceMetadata, { singleId: owner })
    );
    expect(host.textContent).toBe("");
    expect(mocks.candidateQuery).not.toHaveBeenCalled();
  });
});

describe("embedded manual history slots", () => {
  it.each(["offered", "archived"] as const)(
    "exposes embedded %s without duplicate tablist",
    async status => {
      mocks.candidatesData.items = [
        makeCandidate({ status, purchaseId: status === "offered" ? 41 : null }),
      ];
      await render(
        workspace({
          embedded: true,
          embeddedTab: status,
          preferredPurchaseId: 41,
        })
      );
      expect(host.querySelector('[role="tablist"]')).toBeNull();
      expect(host.querySelector("details")).toBeNull();
      expect(host.textContent).toContain(name);
      if (status === "offered")
        expect(host.textContent).toContain("הצעות שכבר ניתנו · תיעוד ידני (1)");
      else expect(host.textContent).toContain("אינם נספרים");
    }
  );

  it("purchase admin opens the exact owner and cycle without duplicating the moved external editor", async () => {
    const onOpenClickMember = vi.fn();
    await render(
      createElement(PersonalMatchmakingPurchases, {
        onOpenClickMember,
      })
    );
    await click("רכישות שטרם הושלם להן פרופיל");
    await click("פתיחת סביבת Click של החבר");
    expect(onOpenClickMember).toHaveBeenCalledWith(owner, 41);
    expect(host.querySelector('[id="external-41-name"]')).toBeNull();
    expect(mocks.candidateQuery).not.toHaveBeenCalled();
    expect(mocks.saveExternal).not.toHaveBeenCalled();
  });
});

// Run: pnpm exec vitest run --config client/src/components/ClickCentralization.vitest.config.ts
// Real React DOM, candidates, recommendations, Gold, QuickSave, shared helpers, and Radix
// Dialog execute unchanged. Only auth, tRPC/provider hooks, and toast are mocked.
import { act, cloneElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyClickMap } from "@shared/clickMap";
import type { ClickGoldResponseNotification } from "@shared/clickGoldTracking";
import type { PersonalCandidateView } from "@shared/personalMatchmakingCandidates";
import type { PersonalRecommendationView } from "@shared/personalMatchmakingRecommendations";
import PersonalMatchmakingCandidates from "./PersonalMatchmakingCandidates";
import ClickSystemRecommendations from "./ClickSystemRecommendations";
import ClickPotentialToMember from "./ClickPotentialToMember";
import ClickPotentialQuickSave from "./ClickPotentialQuickSave";
import ClickProfileWorkspace from "./ClickProfileWorkspace";
import ClickSentMatches, { ClickServiceDetails } from "./ClickSentMatches";
import ClickGoldNotifications from "./ClickGoldNotifications";
import GoldMatchMessages, { type GoldStaffMapData } from "./GoldMatchMessages";

const mocks = vi.hoisted(() => ({
  auth: {
    user: { id: 900, role: "admin" } as any,
    loading: false,
    error: null as Error | null,
  },
  frames: {
    data: { items: [] as any[], hasMore: false },
    isPending: false,
    isFetching: false,
    isError: false,
  },
  candidates: {
    data: { items: [] as any[] },
    isPending: false,
    isFetching: false,
    isError: false,
  },
  recommendations: {
    data: { items: [] as PersonalRecommendationView[] },
    isPending: false,
    isFetching: false,
    isError: false,
    isPlaceholderData: false,
  },
  notifications: {
    data: [] as ClickGoldResponseNotification[],
    isPending: false,
    isFetching: false,
    isError: false,
  },
  maps: {} as Record<number, any>,
  frameQuery: vi.fn(),
  candidateQuery: vi.fn(),
  candidateSearchQuery: vi.fn(),
  recommendationQuery: vi.fn(),
  recommendationRefetch: vi.fn(),
  notificationQuery: vi.fn(),
  mapQuery: vi.fn(),
  frameRefetch: vi.fn(),
  notificationRefetch: vi.fn(),
  frameInvalidate: vi.fn(),
  candidateInvalidate: vi.fn(),
  purchaseInvalidate: vi.fn(),
  goldInvalidate: vi.fn(),
  indexInvalidate: vi.fn(),
  saveCandidate: vi.fn(),
  tagSent: vi.fn(),
  setMeeting: vi.fn(),
  markRead: vi.fn(),
  saveExternal: vi.fn(),
  forbidden: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  tagOptions: undefined as any,
  readOptions: undefined as any,
  meetingOptions: undefined as any,
  mutationPending: false,
}));

vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => mocks.auth }));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, error: mocks.error, info: mocks.info },
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      personalMatchmaking: {
        serviceFrames: { invalidate: mocks.frameInvalidate },
        candidates: { invalidate: mocks.candidateInvalidate },
        listPurchases: { invalidate: mocks.purchaseInvalidate },
        goldResponses: { invalidate: mocks.goldInvalidate },
      },
      matchmaking: { getCrmMatchIndex: { invalidate: mocks.indexInvalidate } },
    }),
    personalMatchmaking: {
      serviceFrames: {
        useQuery: (input: unknown, options: unknown) => {
          mocks.frameQuery(input, options);
          return { ...mocks.frames, refetch: mocks.frameRefetch };
        },
      },
      candidates: {
        useQuery: (input: unknown, options: unknown) => {
          mocks.candidateQuery(input, options);
          return mocks.candidates;
        },
      },
      searchCandidates: {
        useQuery: (input: unknown, options: unknown) => {
          mocks.candidateSearchQuery(input, options);
          return { data: { items: [], hasMore: false }, isFetching: false, isError: false };
        },
      },
      recommendations: {
        useQuery: (input: unknown, options: unknown) => {
          mocks.recommendationQuery(input, options);
          return { ...mocks.recommendations, refetch: mocks.recommendationRefetch };
        },
      },
      goldResponses: {
        useQuery: (input: unknown, options: unknown) => {
          mocks.notificationQuery(input, options);
          return { ...mocks.notifications, refetch: mocks.notificationRefetch };
        },
      },
      saveCandidate: {
        useMutation: () => ({
          mutate: mocks.saveCandidate,
          mutateAsync: mocks.saveCandidate,
          isPending: mocks.mutationPending,
        }),
      },
      tagSentProposal: {
        useMutation: (options: unknown) => {
          mocks.tagOptions = options;
          return { mutate: mocks.tagSent, isPending: mocks.mutationPending };
        },
      },
      setMeeting: {
        useMutation: (options: unknown) => {
          mocks.meetingOptions = options;
          return { mutate: mocks.setMeeting, isPending: mocks.mutationPending };
        },
      },
      markGoldResponsesRead: {
        useMutation: (options: unknown) => {
          mocks.readOptions = options;
          return { mutate: mocks.markRead, isPending: mocks.mutationPending };
        },
      },
      saveExternalProposal: {
        useMutation: (options: { onSuccess: () => void }) => ({
          mutate: (input: unknown) => {
            mocks.saveExternal(input);
            options.onSuccess();
          },
          isPending: false,
        }),
      },
      // Mounting a forbidden hook is itself a regression, not just calling mutate.
      assignProposal: { useMutation: mocks.forbidden },
    },
    clickMap: {
      get: {
        useQuery: (input: { singleId: number }, options: unknown) => {
          mocks.mapQuery(input, options);
          return (
            mocks.maps[input.singleId] ?? {
              data: undefined,
              isPending: false,
              isFetching: false,
              isError: false,
            }
          );
        },
      },
      save: { useMutation: mocks.forbidden },
      publish: { useMutation: mocks.forbidden },
    },
    matchmaking: {
      approveMatch: { useMutation: mocks.forbidden },
      sendMatch: { useMutation: mocks.forbidden },
      sendWhatsApp: { useMutation: mocks.forbidden },
    },
  },
}));

const now = Date.UTC(2026, 11, 18, 12);
const frame = (id = 51, overrides: Record<string, unknown> = {}) => ({
  id,
  singleId: 11,
  status: "active",
  paidAt: now - 2 * 86_400_000,
  meetingAt: now - 86_400_000,
  proposalTarget: 5,
  deliveredPersonalCount: 2,
  remainingPersonalCount: 3,
  serviceEndsAt: now + 60_000,
  externalProposals: [],
  ...overrides,
});
const match = (id = 71, overrides: Record<string, unknown> = {}) => ({
  id,
  singleAId: 11,
  singleBId: 22,
  singleAName: "אלון",
  singleBName: "דנה",
  status: "pending",
  ownerApprovedAt: now - 1_000,
  proposedAt: now - 500,
  createdAt: now - 5_000,
  approvedByA: false,
  approvedByB: false,
  tokenAUsedAt: null,
  tokenBUsedAt: null,
  proposalSource: "regular" as const,
  ...overrides,
});
const a = {
  id: 11,
  firstName: "אלון",
  lastName: "בדיקה",
  isPersonalMatchmaking: true,
  phone: "0501234567",
};
const b = {
  id: 22,
  firstName: "דנה",
  lastName: "בדיקה",
  isPersonalMatchmaking: false,
  phone: "0521234567",
};
const candidate = (
  status: PersonalCandidateView["status"] = "potential",
  overrides: Partial<PersonalCandidateView> = {}
): PersonalCandidateView => ({
  id: `synthetic-candidate-${status}`,
  singleId: a.id,
  candidateSingleId: b.id,
  candidateName: b.firstName,
  age: 34,
  city: "עיר בדיקה",
  photoUrl: null,
  isActive: false,
  status,
  purchaseId: null,
  matchDate: null,
  notes: "תיעוד סינתטי בלבד",
  revision: 1,
  createdAt: now - 1_000,
  updatedAt: now,
  countsTowardTarget: false,
  ...overrides,
});
const recommendation = (
  overrides: Partial<PersonalRecommendationView> = {}
): PersonalRecommendationView => ({
  id: "synthetic-recommendation",
  singleId: a.id,
  candidateSingleId: b.id,
  candidateName: b.firstName,
  age: 34,
  city: "עיר בדיקה",
  photoUrl: null,
  rank: 1,
  revision: 1,
  status: "recommended",
  staffRationale: "SYNTHETIC_STAFF_RATIONALE",
  clickNarrative: "SYNTHETIC_OWNER_NARRATIVE",
  otherNarrative: "SYNTHETIC_OTHER_NARRATIVE",
  concerns: [],
  sources: [],
  mapRevision: 1,
  score: 80,
  available: false,
  availabilityReason: "SYNTHETIC_CURRENT_CONNECTION",
  createdAt: now - 1_000,
  updatedAt: now,
  ...overrides,
});
const members = [
  { id: 22, firstName: "עצמה", isPersonalMatchmaking: true },
  { id: 11, firstName: "אלון", isPersonalMatchmaking: true },
  { id: 33, firstName: "תמר", isPersonalMatchmaking: true },
  { id: 44, firstName: "רגילה", isPersonalMatchmaking: false },
  { id: 45, firstName: "לא ידוע", isPersonalMatchmaking: null },
  { id: 46, firstName: "טקסט לא דגל", isPersonalMatchmaking: "true" as any },
];
const response = (
  choice: "yes" | "no",
  singleId = 11,
  readAt: number | null = null
): ClickGoldResponseNotification => ({
  id: `71:${singleId}:${now - 100}:${choice}`,
  matchId: 71,
  singleId,
  response: choice,
  respondedAt: now - 100,
  readAt,
});
const map = (id = 11): GoldStaffMapData => ({
  profile: { id, phone: "0541234567" },
  draft: { ...emptyClickMap(), phase: "before" },
  published: null,
  revision: 1,
  publishedRevision: null,
});

let root: Root;
let host: HTMLDivElement;
// A fresh element forces a rerender when an external query result changes,
// just as a real query subscription would, without remounting its state.
const render = async (element: ReactElement) => {
  await act(async () => {
    root.render(cloneElement(element));
  });
};
const getButton = (label: string, within: ParentNode = document.body) => {
  const result = Array.from(
    within.querySelectorAll<HTMLButtonElement>("button")
  ).find(
    button =>
      button.textContent?.trim() === label ||
      button.getAttribute("aria-label") === label
  );
  expect(result, `button ${label}`).toBeTruthy();
  return result!;
};
const click = async (label: string, within?: ParentNode) => {
  await act(async () => {
    getButton(label, within).click();
  });
};
const change = async (
  control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string
) => {
  expect(control).toBeTruthy();
  const prototype =
    control instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : control instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      control,
      value
    );
    control.dispatchEvent(
      new Event(control instanceof HTMLSelectElement ? "change" : "input", {
        bubbles: true,
      })
    );
  });
};
const toggle = async (details: HTMLDetailsElement, open: boolean) => {
  await act(async () => {
    details.open = open;
    details.dispatchEvent(new Event("toggle"));
  });
};
const links = () =>
  Array.from(
    document.body.querySelectorAll<HTMLAnchorElement>(
      'a[href^="https://wa.me/"]'
    )
  );
const sent = (
  matches = [match()],
  onPreparePair = vi.fn(),
  onChanged = vi.fn()
) => (
  <ClickSentMatches
    singleId={11}
    firstName="אלון"
    matches={matches}
    onPreparePair={onPreparePair}
    onChanged={onChanged}
  />
);
const chooser = (list = members) => (
  <ClickPotentialToMember
    candidateSingleId={22}
    candidateName="דנה"
    members={list}
  />
);
const gold = (
  overrides: Partial<Parameters<typeof GoldMatchMessages>[0]> = {}
) => <GoldMatchMessages personA={a} personB={b} {...overrides} />;
const openGold = async (element = gold()) => {
  await render(element);
  await click("הודעות התאמת זהב");
};
const openChooser = async () => {
  await render(chooser());
  await click("הצע התאמה פוטנציאלית למנוי קליק");
};
const choose = async (id: string) => {
  await change(host.querySelector("select")!, id);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("No actual network is permitted in this suite");
    })
  );
  mocks.forbidden.mockImplementation(() => {
    throw new Error(
      "Click preparation/read/tag must not mount a send/assign hook"
    );
  });
  mocks.auth.user = { id: 900, role: "admin" };
  mocks.auth.loading = false;
  mocks.auth.error = null;
  mocks.frames = {
    data: { items: [frame()], hasMore: false },
    isPending: false,
    isFetching: false,
    isError: false,
  };
  mocks.candidates = {
    data: { items: [] },
    isPending: false,
    isFetching: false,
    isError: false,
  };
  mocks.recommendations = {
    data: { items: [] },
    isPending: false,
    isFetching: false,
    isError: false,
    isPlaceholderData: false,
  };
  mocks.notifications = {
    data: [],
    isPending: false,
    isFetching: false,
    isError: false,
  };
  mocks.maps = {
    11: { data: map(), isPending: false, isFetching: false, isError: false },
  };
  mocks.mutationPending = false;
  mocks.saveCandidate.mockResolvedValue({});
  for (const invalidate of [
    mocks.frameInvalidate,
    mocks.candidateInvalidate,
    mocks.purchaseInvalidate,
    mocks.goldInvalidate,
    mocks.indexInvalidate,
  ])
    invalidate.mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  expect(mocks.forbidden).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("real Gold callbacks beside candidate, recommendation and sent rows", () => {
  const renderPair = (candidateId: number) => {
    const personB = [b, { ...b, id: 33, firstName: "תמר", phone: "0531234567" }]
      .find(person => person.id === candidateId);
    return personB ? <GoldMatchMessages personA={a} personB={personB} compact /> : null;
  };
  const noMutation = () => {
    for (const mutation of [mocks.saveCandidate, mocks.tagSent, mocks.setMeeting, mocks.markRead, mocks.saveExternal, mocks.forbidden]) {
      expect(mutation).not.toHaveBeenCalled();
    }
  };
  const closedGold = (row: Element, candidateId = 22) => {
    expect(row.querySelectorAll(`[data-gold-match-pair="11:${candidateId}"]`)).toHaveLength(1);
    const button = getButton("הודעות התאמת זהב", row);
    expect(button.disabled).toBe(false);
    expect(button.closest("details")).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector("textarea, form")).toBeNull();
    expect(links()).toHaveLength(0);
    expect(mocks.mapQuery.mock.calls.length).toBeGreaterThan(0);
    expect(mocks.mapQuery.mock.calls.every(([, options]) => options.enabled === false)).toBe(true);
    expect(Array.from(host.querySelectorAll("details")).every(details => !details.open)).toBe(true);
    noMutation();
  };
  const openedGold = (candidateId = 22, candidatePhone = "/972521234567") => {
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).toBeTruthy();
    expect(Array.from(dialog.querySelectorAll("textarea")).map(control => control.id)).toEqual([
      "gold-message-11", `gold-message-${candidateId}`,
    ]);
    expect(links().map(link => new URL(link.href).pathname)).toEqual(["/972501234567", candidatePhone]);
    links().forEach((link, index) => {
      expect(new URL(link.href).searchParams.get("text")).toBe(dialog.querySelectorAll<HTMLTextAreaElement>("textarea")[index].value);
      expect(link.getAttribute("aria-disabled")).toBeNull();
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
      expect(link.getAttribute("referrerpolicy")).toBe("no-referrer");
    });
    expect(dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
    expect(mocks.mapQuery.mock.calls.some(([input, options]) => input.singleId === 11 && options.enabled === true)).toBe(true);
    expect(mocks.mapQuery.mock.calls.every(([input, options]) => input.singleId === 11 || options.enabled === false)).toBe(true);
    expect(Array.from(host.querySelectorAll("details")).every(details => !details.open)).toBe(true);
    noMutation();
  };

  it.each(["potential", "offered", "archived"] as const)("renders Gold beside an inactive %s candidate without service eligibility or opening details", async status => {
    mocks.candidates.data.items = [candidate(status)];
    const actions = vi.fn(renderPair);
    const inspect = vi.fn();
    const profile = vi.fn();
    const rowClick = vi.fn();
    await render(<div onClick={rowClick}><PersonalMatchmakingCandidates
      singleId={11} firstName={a.firstName} embedded embeddedTab={status}
      renderGoldActions={actions} onInspectPair={inspect} onViewProfile={profile}
    /></div>);
    expect(actions).toHaveBeenCalledWith(22);
    const row = host.querySelector('[data-gold-match-pair="11:22"]')!.closest("li")!;
    expect(row.textContent).toContain(b.firstName);
    closedGold(row);
    expect(mocks.candidateSearchQuery.mock.calls.at(-1)![1]).toMatchObject({ enabled: false });
    await click("הודעות התאמת זהב", row);
    openedGold();
    expect(rowClick).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
    expect(profile).not.toHaveBeenCalled();
  });

  it.each([false, true])("keeps Gold available beside an unavailable recommendation (generated=%s), outside its explanation", async generated => {
    mocks.recommendations.data.items = [recommendation({ generated })];
    const actions = vi.fn(renderPair);
    const inspect = vi.fn();
    const prepare = vi.fn();
    const profile = vi.fn();
    const rowClick = vi.fn();
    await render(<div onClick={rowClick}><ClickSystemRecommendations
      singleId={11} firstName={a.firstName} embedded renderGoldActions={actions}
      onInspectPair={inspect} onPrepareForSend={prepare} onViewProfile={profile}
    /></div>);
    expect(actions).toHaveBeenCalledWith(22);
    const row = host.querySelector('[data-click-recommendation="synthetic-recommendation"]')!;
    expect(row.textContent).toContain("SYNTHETIC_CURRENT_CONNECTION");
    const preparation = generated ? "הכנה לבדיקת זוג" : "הכנה לשליחה";
    expect(getButton(preparation, row).disabled).toBe(true);
    closedGold(row);
    await click(preparation, row);
    await click("הודעות התאמת זהב", row);
    openedGold();
    expect(rowClick).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(profile).not.toHaveBeenCalled();
  });

  it.each(["A", "B"] as const)("uses the member on side %s and the exact sent counterpart without an eligible tagging frame", async side => {
    mocks.frames.data.items = [];
    const delivered = match(71, side === "B" ? {
      singleAId: 22, singleBId: 11, singleAName: b.firstName, singleBName: a.firstName,
    } : {});
    const actions = vi.fn(renderPair);
    const prepare = vi.fn();
    const changed = vi.fn();
    const rowClick = vi.fn();
    await render(<div onClick={rowClick}><ClickSentMatches
      singleId={11} firstName={a.firstName} matches={[delivered, match(72, { singleAId: 33, singleBId: 44 })]}
      renderGoldActions={actions} onPreparePair={prepare} onChanged={changed}
    /></div>);
    expect(actions.mock.calls).toEqual([[22]]);
    const row = host.querySelector('[data-click-sent-match="71"]')!;
    expect(row.textContent).toContain(b.firstName);
    expect(host.querySelector('[data-click-sent-match="72"]')).toBeNull();
    expect(getButton("בדיקת הזוג", row).disabled).toBe(false);
    expect(getButton("סימון כהתאמת קליק במסגרת הזו", row).disabled).toBe(true);
    closedGold(row);
    await click("הודעות התאמת זהב", row);
    openedGold();
    expect(rowClick).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("discards callback-mounted Gold edits and review when the row's pair changes", async () => {
    mocks.candidates.data.items = [candidate()];
    const element = <PersonalMatchmakingCandidates singleId={11} embedded renderGoldActions={renderPair} />;
    await render(element);
    await click("הודעות התאמת זהב");
    openedGold();
    await change(document.querySelector<HTMLTextAreaElement>("#gold-message-11")!, "טיוטה לזוג הקודם בלבד");
    await act(async () => { document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    mocks.candidates.data.items = [candidate("potential", { candidateSingleId: 33, candidateName: "תמר" })];
    await render(element);
    expect(host.querySelector('[data-gold-match-pair="11:22"]')).toBeNull();
    expect(host.querySelector('[data-gold-match-pair="11:33"]')).toBeTruthy();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(links()).toHaveLength(0);
    await click("הודעות התאמת זהב");
    openedGold(33, "/972531234567");
    expect(document.querySelector("#gold-message-22")).toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>("#gold-message-11")!.value).not.toContain("טיוטה לזוג הקודם בלבד");
  });
});

describe("member-scoped private potential chooser", () => {
  it("offers only other strict-boolean Click members and stops parent row clicks", async () => {
    const rowClick = vi.fn();
    await render(<div onClick={rowClick}>{chooser()}</div>);
    expect(host.querySelector("select")).toBeNull();
    await click("הצע התאמה פוטנציאלית למנוי קליק");
    expect(
      Array.from(host.querySelectorAll("option")).map(option => option.value)
    ).toEqual(["", "11", "33"]);
    await choose("11");
    expect(getButton("שמירה כפוטנציאלית של דנה עבור אלון")).toBeTruthy();
    expect(rowClick).not.toHaveBeenCalled();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    await render(
      chooser(members.filter(member => ![11, 33].includes(member.id)))
    );
    await click("הצע התאמה פוטנציאלית למנוי קליק");
    expect(host.textContent).toContain("אין כרגע מנוי קליק אחר");
    expect(host.querySelector("form")).toBeNull();
  });

  it("never mutates on selection or editor opening; only actual Save writes a private uncounted potential", async () => {
    await openChooser();
    await choose("11");
    expect(mocks.candidateQuery.mock.calls.at(-1)![1]).toMatchObject({
      enabled: false,
    });
    await click("שמירה כפוטנציאלית של דנה עבור אלון");
    expect(mocks.candidateQuery.mock.calls.at(-1)).toEqual([
      { singleId: 11 },
      { enabled: true, retry: false, refetchOnWindowFocus: false },
    ]);
    await change(host.querySelector("textarea")!, "הערה פרטית בלבד");
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    await click("שמירה כפוטנציאלית");
    expect(mocks.saveCandidate).toHaveBeenCalledOnce();
    expect(mocks.saveCandidate).toHaveBeenCalledWith({
      id: expect.any(String),
      singleId: 11,
      candidateSingleId: 22,
      status: "potential",
      purchaseId: null,
      matchDate: null,
      notes: "הערה פרטית בלבד",
    });
    expect(Object.keys(mocks.saveCandidate.mock.calls[0][0]).sort()).toEqual([
      "candidateSingleId",
      "id",
      "matchDate",
      "notes",
      "purchaseId",
      "singleId",
      "status",
    ]);
    expect(mocks.candidateInvalidate).toHaveBeenCalledWith({ singleId: 11 });
    expect(mocks.tagSent).not.toHaveBeenCalled();
    expect(mocks.saveExternal).not.toHaveBeenCalled();
    expect(host.textContent).toContain("שמורה בקליק");
  });

  it("switching the selected member discards the old member's draft and does not save either", async () => {
    await openChooser();
    await choose("11");
    await click("שמירה כפוטנציאלית של דנה עבור אלון");
    await change(host.querySelector("textarea")!, "לא להעביר למנוי אחר");
    await choose("33");
    expect(host.querySelector("textarea")).toBeNull();
    await click("שמירה כפוטנציאלית של דנה עבור תמר");
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("");
    expect(mocks.candidateQuery.mock.calls.at(-1)![0]).toEqual({
      singleId: 33,
    });
    await click("ביטול");
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
  });
});

describe("lazy mounted workspace and hidden child retention", () => {
  const workspace = () => (
    <ClickProfileWorkspace
      singleId={11}
      firstName="אלון"
      candidates={
        <ClickPotentialQuickSave
          singleId={11}
          firstName="אלון"
          candidateSingleId={22}
          candidateName="דנה"
        />
      }
      sent={sent()}
      service={<ClickServiceDetails singleId={11} />}
      pair={gold()}
    />
  );

  it("does not mount the three real sections before first expansion and keeps pair preparation outside details", async () => {
    await render(workspace());
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(0);
    expect(mocks.frameQuery).not.toHaveBeenCalled();
    expect(mocks.candidateQuery).not.toHaveBeenCalled();
    expect(getButton("הודעות התאמת זהב").closest("details")).toBeNull();
    expect(
      mocks.mapQuery.mock.calls.every(
        ([, options]) => options.enabled === false
      )
    ).toBe(true);
    await toggle(host.querySelector("details")!, true);
    const tabs = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    );
    expect(tabs.map(tab => tab.textContent)).toEqual([
      "מועמדויות והמלצות",
      "התאמות שנשלחו",
      "מסגרת ומפה",
    ]);
    expect(host.querySelectorAll('[role="tabpanel"]')).toHaveLength(3);
    for (const tab of tabs) {
      const panel = host.querySelector<HTMLElement>(
        `#${tab.getAttribute("aria-controls")}`
      )!;
      expect(panel.getAttribute("aria-labelledby")).toBe(tab.id);
      expect(panel.hidden).toBe(tab.getAttribute("aria-selected") !== "true");
    }
    expect(mocks.frameQuery).toHaveBeenCalledWith(
      { singleId: 11 },
      { staleTime: 0, retry: false }
    );
  });

  it("preserves actual QuickSave notes and meeting input across hidden tabs and collapse/reopen without saving", async () => {
    await render(workspace());
    const details = host.querySelector("details")!;
    await toggle(details, true);
    await click("שמירה כפוטנציאלית של דנה עבור אלון");
    const notes = host.querySelector<HTMLTextAreaElement>("textarea")!;
    await change(notes, "טיוטה נשארת בלשונית מוסתרת");
    await click("מסגרת ומפה");
    expect(notes.closest<HTMLElement>('[role="tabpanel"]')!.hidden).toBe(true);
    const date = host.querySelector<HTMLInputElement>(
      'input[type="datetime-local"]'
    )!;
    await change(date, "2026-12-17T10:30");
    await click("התאמות שנשלחו");
    expect(date.closest<HTMLElement>('[role="tabpanel"]')!.hidden).toBe(true);
    await toggle(details, false);
    await toggle(details, true);
    await click("מועמדויות והמלצות");
    expect(host.querySelector("textarea")).toBe(notes);
    expect(notes.value).toBe("טיוטה נשארת בלשונית מוסתרת");
    await click("מסגרת ומפה");
    expect(host.querySelector('input[type="datetime-local"]')).toBe(date);
    expect(date.value).toBe("2026-12-17T10:30");
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    expect(mocks.setMeeting).not.toHaveBeenCalled();
  });
});

describe("sent matches and the full serviceFrames view", () => {
  it("shows only member matches with delivery evidence, never draft dates or unrelated pairs, and never tags Boost", async () => {
    const prepare = vi.fn();
    await render(
      sent(
        [
          match(71),
          match(72, { proposalSource: "boost" }),
          match(73, {
            ownerApprovedAt: null,
            proposedAt: now,
            status: "pending",
          }),
          match(74, { singleAId: 33, singleBId: 44 }),
        ],
        prepare
      )
    );
    expect(
      Array.from(host.querySelectorAll("[data-click-sent-match]")).map(row =>
        row.getAttribute("data-click-sent-match")
      )
    ).toEqual(["71", "72"]);
    const boost = host.querySelector('[data-click-sent-match="72"]')!;
    expect(boost.textContent).toContain("Boost · אינה קליק");
    expect(
      Array.from(boost.querySelectorAll("button")).some(button =>
        button.textContent?.includes("סימון כהתאמת")
      )
    ).toBe(false);
    await click("בדיקת הזוג", boost);
    expect(prepare).toHaveBeenCalledWith(22);
    expect(mocks.tagSent).not.toHaveBeenCalled();
    expect(host.textContent).toContain("2/5 בקליק · נותרו 3");
  });

  it("tags the exact chosen member/counterpart/match/purchase for either side, without assigning or re-sending", async () => {
    const changed = vi.fn();
    await render(sent([match()], vi.fn(), changed));
    await click("סימון כהתאמת קליק במסגרת הזו");
    expect(mocks.tagSent).toHaveBeenLastCalledWith({
      singleId: 11,
      candidateSingleId: 22,
      purchaseId: 51,
      matchId: 71,
    });
    await render(
      sent(
        [
          match(75, {
            singleAId: 33,
            singleBId: 11,
            singleAName: "תמר",
            singleBName: "אלון",
          }),
        ],
        vi.fn(),
        changed
      )
    );
    await click("סימון כהתאמת קליק במסגרת הזו");
    expect(mocks.tagSent).toHaveBeenLastCalledWith({
      singleId: 11,
      candidateSingleId: 33,
      purchaseId: 51,
      matchId: 75,
    });
    expect(mocks.tagSent).toHaveBeenCalledTimes(2);
    expect(Object.keys(mocks.tagSent.mock.calls[1][0]).sort()).toEqual([
      "candidateSingleId",
      "matchId",
      "purchaseId",
      "singleId",
    ]);
    await act(async () => {
      mocks.tagOptions.onSuccess();
    });
    expect(mocks.frameInvalidate).toHaveBeenCalledWith({ singleId: 11 });
    expect(mocks.candidateInvalidate).toHaveBeenCalledWith({ singleId: 11 });
    expect(mocks.goldInvalidate).toHaveBeenCalledOnce();
    expect(mocks.purchaseInvalidate).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenCalledOnce();
    expect(mocks.success.mock.calls[0][0]).toContain("לא נשלחה הודעה נוספת");
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    expect(mocks.saveExternal).not.toHaveBeenCalled();
  });

  it("opens the real external editor only in its exact frame and saves an uncounted draft with member-scoped refresh", async () => {
    const changed = vi.fn();
    mocks.frames.data.items = [frame(51), frame(52)];
    await render(sent([], vi.fn(), changed));
    const frames = Array.from(
      host.querySelectorAll<HTMLDetailsElement>("details")
    );
    expect(frames).toHaveLength(2);
    expect(
      frames.every(details => details.querySelector("form") === null)
    ).toBe(true);
    await toggle(frames[1], true);
    await click("תיעוד התאמת קליק מחוץ למאגר", frames[1]);
    expect(frames[0].querySelector("form")).toBeNull();
    const form = frames[1].querySelector<HTMLFormElement>("form")!;
    expect(form.getAttribute("aria-label")).toBe("תיעוד התאמה חיצונית");
    await change(
      form.querySelector<HTMLInputElement>("#external-52-name")!,
      "שם חיצוני לבדיקה"
    );
    await change(
      form.querySelector<HTMLTextAreaElement>("#external-52-compatibility")!,
      "סיבה פנימית למסגרת השנייה"
    );
    expect(mocks.saveExternal).not.toHaveBeenCalled();
    expect(
      form.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked
    ).toBe(false);
    await click("שמירת תיעוד ההתאמה", form);
    expect(mocks.saveExternal).toHaveBeenCalledOnce();
    expect(mocks.saveExternal).toHaveBeenCalledWith({
      purchaseId: 52,
      id: expect.any(String),
      candidateName: "שם חיצוני לבדיקה",
      phone: "",
      matchDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      compatibilityNotes: "סיבה פנימית למסגרת השנייה",
      outcome: "unknown",
      notes: "",
      status: "draft",
      followUpDate: null,
    });
    expect(mocks.frameQuery).toHaveBeenCalledWith(
      { singleId: 11 },
      { staleTime: 0, retry: false }
    );
    expect(mocks.frameInvalidate).toHaveBeenCalledOnce();
    expect(mocks.frameInvalidate).toHaveBeenCalledWith({ singleId: 11 });
    expect(mocks.candidateInvalidate).toHaveBeenCalledOnce();
    expect(mocks.candidateInvalidate).toHaveBeenCalledWith({ singleId: 11 });
    expect(changed).toHaveBeenCalledOnce();
    expect(frames[1].querySelector("form")).toBeNull();
    expect(mocks.success).toHaveBeenCalledWith(
      "תיעוד ההתאמה נשמר והמעקב עודכן. לא נשלחה הודעה."
    );
    expect(mocks.tagSent).not.toHaveBeenCalled();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
  });

  it("requires an explicit multi-cycle choice and never falls back when that choice becomes invalid", async () => {
    mocks.frames.data.items = [
      frame(51),
      frame(52),
      frame(53, { meetingAt: now + 10_000 }),
      frame(54, { status: "requires_review" }),
    ];
    await render(sent());
    const tag = () => getButton("סימון כהתאמת קליק במסגרת הזו");
    expect(tag().disabled).toBe(true);
    await click("סימון כהתאמת קליק במסגרת הזו");
    expect(mocks.tagSent).not.toHaveBeenCalled();
    expect(
      Array.from(host.querySelectorAll("select option")).map(
        option => (option as HTMLOptionElement).value
      )
    ).toEqual(["", "51", "52"]);
    await choose("52");
    expect(tag().disabled).toBe(false);
    await click("סימון כהתאמת קליק במסגרת הזו");
    expect(mocks.tagSent.mock.calls[0][0].purchaseId).toBe(52);
    mocks.frames.data.items = [
      frame(51),
      frame(52, { status: "requires_review" }),
    ];
    await render(sent());
    expect(tag().disabled).toBe(true);
    await click("סימון כהתאמת קליק במסגרת הזו");
    expect(mocks.tagSent).toHaveBeenCalledOnce();
    mocks.frames.isFetching = true;
    await render(sent());
    expect(tag().disabled).toBe(true);
  });

  it("renders default yes/no flags as unanswered until their own confirmed token timestamp exists", async () => {
    await render(sent([match(71, { approvedByA: true, approvedByB: false })]));
    const row = host.querySelector('[data-click-sent-match="71"]')!;
    expect(row.textContent).toContain("אלון: טרם השיב · דנה: טרם השיב");
    await render(
      sent([
        match(71, {
          approvedByA: true,
          approvedByB: false,
          tokenAUsedAt: now - 200,
          tokenBUsedAt: now - 100,
        }),
      ])
    );
    expect(row.textContent).toContain("אלון: אישור · דנה: סירוב");
    expect(mocks.markRead).not.toHaveBeenCalled();
    expect(mocks.tagSent).not.toHaveBeenCalled();
  });

  it("explains the linked paid frame's missing meeting and edits it in the sent workspace without tagging or redirecting", async () => {
    mocks.frames.data.items = [frame(51, { status: "awaiting_meeting", meetingAt: null })];
    const element = sent();
    await render(element);
    expect(host.textContent).toContain("חסר רק מועד הפגישה");
    expect(host.textContent).toContain("לא תשלום נוסף");
    expect(getButton("סימון כהתאמת קליק במסגרת הזו").disabled).toBe(true);
    const details = host.querySelector<HTMLDetailsElement>('[data-click-sent-meeting="11"]')!;
    expect(details).toBeTruthy();
    await toggle(details, true);
    const date = details.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    await change(date, "2026-12-13T17:00");
    expect(mocks.setMeeting).not.toHaveBeenCalled();
    await click("שמירת מועד הפגישה", details);
    expect(mocks.setMeeting).toHaveBeenCalledWith({ purchaseId: 51, meetingAt: Date.parse("2026-12-13T15:00:00Z") });
    expect(mocks.tagSent).not.toHaveBeenCalled();
    mocks.frames.data.items = [frame(51, { meetingAt: Date.parse("2026-12-13T15:00:00Z"), paidAt: Date.parse("2026-12-08T15:00:00Z") })];
    await render(element);
    expect(getButton("סימון כהתאמת קליק במסגרת הזו").disabled).toBe(false);
    expect(host.querySelector('[data-click-sent-meeting="11"]')).toBeNull();
    expect(mocks.tagSent).not.toHaveBeenCalled();
    await click("סימון כהתאמת קליק במסגרת הזו");
    expect(mocks.tagSent).toHaveBeenCalledWith({ purchaseId: 51, matchId: 71, singleId: 11, candidateSingleId: 22 });
  });

  it("does not describe a missing link as unpaid or mount a payment or meeting mutation for an absent frame", async () => {
    mocks.frames.data.items = [];
    await render(sent());
    expect(host.textContent).toContain("צריך להשלים את השיוך שלה, לא לשלם שוב");
    expect(host.querySelector('[data-click-sent-meeting]')).toBeNull();
    expect(getButton("סימון כהתאמת קליק במסגרת הזו").disabled).toBe(true);
    expect(mocks.setMeeting).not.toHaveBeenCalled();
    expect(mocks.tagSent).not.toHaveBeenCalled();
  });

  it("uses the server's paid/meeting proof and exact recipient instead of enabling an invalid frame", async () => {
    for (const invalid of [frame(51, { paidAt: null }), frame(51, { paidAt: now }), frame(51, { singleId: 33 }), frame(51, { meetingAt: now + 1 })]) {
      mocks.frames.data.items = [invalid];
      await render(sent());
      expect(getButton("סימון כהתאמת קליק במסגרת הזו").disabled).toBe(true);
      await click("סימון כהתאמת קליק במסגרת הזו");
    }
    expect(mocks.tagSent).not.toHaveBeenCalled();
    expect(mocks.setMeeting).not.toHaveBeenCalled();
  });

  it("sets a past meeting for the exact frame, rejects a future date, and leaves reviewed frames disabled", async () => {
    mocks.frames.data.items = [
      frame(51, { meetingAt: null }),
      frame(52, { status: "requires_review", meetingAt: null }),
    ];
    await render(<ClickServiceDetails singleId={11} />);
    const dates = Array.from(
      host.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')
    );
    const buttons = Array.from(
      host.querySelectorAll<HTMLButtonElement>("button")
    );
    expect(buttons.every(button => button.disabled)).toBe(true);
    await change(dates[0], "2027-01-01T12:00");
    await act(async () => {
      buttons[0].click();
    });
    expect(mocks.setMeeting).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith(
      "יש להזין מועד פגישה שכבר התקיימה."
    );
    await change(dates[0], "2026-12-17T10:30");
    await act(async () => {
      buttons[0].click();
    });
    // The input is an actual Israel meeting time, not the runner's local zone.
    expect(mocks.setMeeting).toHaveBeenCalledWith({
      purchaseId: 51,
      meetingAt: Date.parse("2026-12-17T08:30:00Z"),
    });
    await change(dates[1], "2026-12-17T10:30");
    expect(buttons[1].disabled).toBe(true);
    await act(async () => {
      buttons[1].click();
    });
    expect(mocks.setMeeting).toHaveBeenCalledOnce();
    await act(async () => {
      mocks.meetingOptions.onSuccess();
    });
    expect(mocks.frameInvalidate).toHaveBeenCalledWith({ singleId: 11 });
    expect(mocks.purchaseInvalidate).toHaveBeenCalledOnce();
  });
});

describe("persistent dashboard-only confirmed Gold responses", () => {
  it("uses the dedicated minimal notifications API and sends exactly stored unread evidence on a read action", async () => {
    const yes = response("yes");
    const no = response("no", 22);
    const read = response("yes", 33, now);
    mocks.notifications.data = [yes, no, read];
    const view = vi.fn();
    await render(
      <ClickGoldNotifications matches={[match()]} onViewMatch={view} />
    );
    expect(mocks.notificationQuery.mock.calls.at(-1)).toEqual([
      undefined,
      {
        staleTime: 0,
        refetchInterval: 30_000,
        refetchOnWindowFocus: true,
        retry: false,
      },
    ]);
    expect(mocks.frameQuery).not.toHaveBeenCalled();
    expect(mocks.info).not.toHaveBeenCalled();
    expect(getButton("תשובות להתאמות קליק זהב · 2 חדשות")).toBeTruthy();
    await click("תשובות להתאמות קליק זהב · 2 חדשות");
    expect(host.textContent).toContain("אלון: אישור ההתאמה");
    expect(host.textContent).toContain("דנה: סירוב להתאמה");
    await click("פתיחת ההתאמה");
    expect(view).toHaveBeenCalledWith(71);
    expect(mocks.markRead).not.toHaveBeenCalled();
    await click("נקראה");
    expect(mocks.markRead).toHaveBeenLastCalledWith({
      responses: [
        {
          matchId: 71,
          singleId: 11,
          respondedAt: yes.respondedAt,
          response: "yes",
        },
      ],
    });
    await click("סימון החדשות כנקראו");
    expect(mocks.markRead).toHaveBeenLastCalledWith({
      responses: [
        {
          matchId: 71,
          singleId: 11,
          respondedAt: yes.respondedAt,
          response: "yes",
        },
        {
          matchId: 71,
          singleId: 22,
          respondedAt: no.respondedAt,
          response: "no",
        },
      ],
    });
    await act(async () => {
      mocks.readOptions.onSuccess();
    });
    expect(mocks.goldInvalidate).toHaveBeenCalledOnce();
    expect(mocks.indexInvalidate).toHaveBeenCalledOnce();
    expect(mocks.tagSent).not.toHaveBeenCalled();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(links()).toHaveLength(0);
  });

  it("keeps read responses server-owned, survives remount, and never derives decisions from default match flags", async () => {
    const yes = response("yes");
    mocks.notifications.data = [yes];
    const element = (
      <ClickGoldNotifications
        matches={[match(71, { approvedByA: false, approvedByB: false })]}
      />
    );
    await render(element);
    await click("סימון החדשות כנקראו");
    // Pending/failed writes do not optimistically destroy persisted evidence.
    expect(getButton("תשובות להתאמות קליק זהב · 1 חדשות")).toBeTruthy();
    await act(async () => {
      mocks.readOptions.onError(new Error("synthetic read failure"));
    });
    expect(mocks.error).toHaveBeenCalledWith("synthetic read failure");
    mocks.notifications.data = [{ ...yes, readAt: now }];
    await render(element);
    await render(<div />);
    await render(element);
    await click("תשובות להתאמות קליק זהב · 0 חדשות");
    expect(host.textContent).toContain("אישורים וסירובים נשמרים לצד ההתאמה");
    expect(host.textContent).not.toContain("אישור ההתאמה");
    mocks.notifications.data = [];
    await render(element);
    expect(getButton("תשובות להתאמות קליק זהב · 0 חדשות")).toBeTruthy();
    expect(mocks.markRead).toHaveBeenCalledOnce();
    expect(mocks.info).not.toHaveBeenCalled();
  });

  it("toasts only newly arriving persisted yes/no IDs once and exposes an explicit retry instead of sending anything", async () => {
    const element = <ClickGoldNotifications />;
    await render(element);
    const yes = response("yes");
    const no = response("no", 22);
    mocks.notifications.data = [yes, no];
    await render(element);
    expect(mocks.info.mock.calls.map(([text]) => text)).toEqual([
      "התקבלה תשובת אישור להתאמת קליק זהב. ההתראה נשמרה בדאשבורד.",
      "התקבלה תשובת סירוב להתאמת קליק זהב. ההתראה נשמרה בדאשבורד.",
    ]);
    mocks.notifications.data = [{ ...yes }, { ...no }];
    await render(element);
    expect(mocks.info).toHaveBeenCalledTimes(2);
    mocks.notifications.isError = true;
    await render(element);
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      "התשובות לא נטענו"
    );
    await click("ניסיון נוסף");
    expect(mocks.notificationRefetch).toHaveBeenCalledOnce();
    expect(mocks.markRead).not.toHaveBeenCalled();
    expect(links()).toHaveLength(0);
  });
});

describe("manual Gold WhatsApp recipient and review boundaries", () => {
  it("provides active recipient hrefs before review even when communication is blocked; confirmation or checkbox permits manual opening", async () => {
    const verify = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const popup = vi.spyOn(window, "open");
    await openGold(gold({ communicationBlocked: true, onVerifyPair: verify }));
    const [first, second] = links();
    expect(links()).toHaveLength(2);
    const review = document.querySelector<HTMLInputElement>(
      'input[type="checkbox"]'
    )!;
    expect(review.checked).toBe(false);
    expect(new URL(first.href).pathname).toBe("/972501234567");
    expect(new URL(second.href).pathname).toBe("/972521234567");
    expect(first.getAttribute("aria-disabled")).toBeNull();
    expect(first.target).toBe("_blank");
    expect(first.rel).toBe("noopener noreferrer");
    expect(first.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(new URL(first.href).searchParams.get("text")).toBe(
      document.querySelector<HTMLTextAreaElement>("#gold-message-11")!.value
    );
    const rejected = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      first.dispatchEvent(rejected);
    });
    expect(rejected.defaultPrevented).toBe(true);
    expect(confirm.mock.calls[0][0]).toContain("הנמען אלון");
    // Record the component's default-prevention result, then cancel browser navigation in this harness only.
    const cancellation: boolean[] = [];
    first.addEventListener("click", event => {
      cancellation.push(event.defaultPrevented);
      event.preventDefault();
    });
    confirm.mockReturnValue(true);
    await act(async () => {
      first.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });
    expect(cancellation.at(-1)).toBe(false);
    await act(async () => {
      review.click();
    });
    confirm.mockClear();
    await act(async () => {
      first.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(cancellation.at(-1)).toBe(false);
    expect(popup).not.toHaveBeenCalled();
    expect(mocks.markRead).not.toHaveBeenCalled();
    expect(mocks.tagSent).not.toHaveBeenCalled();
    await click("פתיחת בדיקת הזוג במערכת");
    expect(verify).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("blocks wrong-identity map data and its phone, then recovers only for the correct recipient without API sends", async () => {
    mocks.maps[11].data = map(99);
    await openGold(gold({ personA: { ...a, phone: null } }));
    expect(document.querySelector('[role="alert"]')!.textContent).toContain(
      "אינה שייכת לזוג הזה"
    );
    expect(links()).toHaveLength(0);
    expect(document.querySelector("textarea")).toBeNull();
    expect(
      mocks.mapQuery.mock.calls
        .filter(([, options]) => options.enabled)
        .map(([input]) => input.singleId)
    ).toEqual(expect.arrayContaining([11]));
    expect(
      mocks.mapQuery.mock.calls.every(
        ([input, options]) => input.singleId !== 22 || options.enabled === false
      )
    ).toBe(true);
    mocks.maps[11].data = map(11);
    await render(gold({ personA: { ...a, phone: null } }));
    expect(new URL(links()[0].href).pathname).toBe("/972541234567");
    expect(mocks.tagSent).not.toHaveBeenCalled();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
    expect(mocks.markRead).not.toHaveBeenCalled();
  });

  it("editing resets optional review and updates href verbatim; invalid phones disable only that recipient and a new pair cannot reuse edits", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await openGold(
      gold({ personB: { ...b, phone: "0521234567 / 0501234567" } })
    );
    expect(links()).toHaveLength(1);
    expect(getButton("פתיחה ב־WhatsApp").disabled).toBe(true);
    const review = document.querySelector<HTMLInputElement>(
      'input[type="checkbox"]'
    )!;
    await act(async () => {
      review.click();
    });
    expect(review.checked).toBe(true);
    const textarea =
      document.querySelector<HTMLTextAreaElement>("#gold-message-11")!;
    await change(textarea, "טיוטה פרטית שנבדקה מחדש");
    expect(review.checked).toBe(false);
    expect(new URL(links()[0].href).searchParams.get("text")).toBe(
      "טיוטה פרטית שנבדקה מחדש"
    );
    await click("הכנה מחדש של שתי הטיוטות");
    expect(confirm).toHaveBeenCalledOnce();
    expect(textarea.value).toBe("טיוטה פרטית שנבדקה מחדש");
    await render(
      gold({ personB: { ...b, id: 33, firstName: "תמר", phone: "0531234567" } })
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(links()).toHaveLength(0);
    await click("הודעות התאמת זהב");
    expect(links()).toHaveLength(2);
    expect(
      document.querySelector<HTMLTextAreaElement>("#gold-message-11")!.value
    ).not.toContain("טיוטה פרטית שנבדקה מחדש");
    expect(document.querySelector("#gold-message-22")).toBeNull();
    expect(document.querySelector("#gold-message-33")).not.toBeNull();
    expect(new URL(links()[1].href).pathname).toBe("/972531234567");
    expect(mocks.tagSent).not.toHaveBeenCalled();
    expect(mocks.saveCandidate).not.toHaveBeenCalled();
  });
});

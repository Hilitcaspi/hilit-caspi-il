import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  data: null as any,
  isLoading: false,
  isFetching: false,
  error: null as any,
  query: vi.fn(),
  mutationOptions: null as any,
  mutate: vi.fn(),
  refetch: vi.fn(),
  // Minimal hook slots for callback contracts; this is NOT a mounted React tree.
  hooks: null as null | { values: any[]; cursor: number },
}));
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useRef: (initial: unknown) => {
      if (!mocks.hooks) return actual.useRef(initial);
      const index = mocks.hooks.cursor++;
      return (mocks.hooks.values[index] ??= { current: initial });
    },
    useState: (initial: unknown) => {
      if (!mocks.hooks) return actual.useState(initial);
      const hooks = mocks.hooks;
      const index = hooks.cursor++;
      if (!(index in hooks.values)) hooks.values[index] = initial;
      return [
        hooks.values[index],
        (value: unknown) => {
          hooks.values[index] = value;
        },
      ];
    },
  };
});
vi.mock("wouter", () => ({ useSearch: () => window.location.search }));
vi.mock("../client/src/lib/trpc", () => ({
  trpc: {
    matchmaking: {
      getMatchDetails: {
        useQuery: (...args: unknown[]) => {
          mocks.query(...args);
          return {
            data: mocks.data,
            isLoading: mocks.isLoading,
            isFetching: mocks.isFetching,
            error: mocks.error,
            refetch: mocks.refetch,
          };
        },
      },
      respondToMatch: {
        useMutation: (options: unknown) => {
          mocks.mutationOptions = options;
          return { mutate: mocks.mutate, isPending: false };
        },
      },
    },
  },
}));
import MatchRespond, {
  getDisplayedSavedOutcome,
  getDisplayedSavedDecision,
  getResponseIntent,
  getSavedDecision,
  getSavedResponseOutcome,
  IntentConfirmationPanel,
  SaveErrorScreen,
  SavedResponseScreen,
  verifyMatchDecision,
} from "../client/src/pages/MatchRespond";

const base = () => ({
  status: "proposed",
  alreadyResponded: false,
  myDecision: null,
  isExpired: false,
  canRespond: true,
  closed: false,
  responseOutcome: null,
  proposalSource: "manual",
  myName: "Synthetic recipient",
  score: 88,
  partner: {
    firstName: "Synthetic partner",
    age: 35,
    city: "QA",
    isAnonymous: false,
    photoUrl: null,
    height: null,
    education: null,
    religiosity: null,
    occupation: "QA occupation",
    about: "QA profile",
    reasons: [],
  },
});
const page = () => renderToStaticMarkup(React.createElement(MatchRespond));
const location = (search: string) =>
  vi.stubGlobal("window", { location: { search } });
const source = readFileSync(
  new URL("../client/src/pages/MatchRespond.tsx", import.meta.url),
  "utf8"
);

// Traverse JSX elements only: no DOM, browser, event system, or React lifecycle.
function findElement(node: any, predicate: (element: any) => boolean): any {
  if (!node || typeof node !== "object") return undefined;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
  } else if (node.props) {
    if (predicate(node)) return node;
    return findElement(node.props.children, predicate);
  }
}
function callbackHarness() {
  mocks.hooks = { values: [], cursor: 0 };
  return () => {
    mocks.hooks!.cursor = 0;
    const root = MatchRespond();
    return (root.type as any)(root.props);
  };
}
const decisionHandler = (tree: any) =>
  findElement(tree, node => !!node.props.onDecision).props.onDecision;
// Flush only promises used by the direct async callback; no polling or timers.
const flushCallbacks = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.data = base();
  mocks.isLoading = false;
  mocks.isFetching = false;
  mocks.error = null;
  mocks.hooks = null;
  mocks.refetch.mockResolvedValue({ data: null });
  location("?token=synthetic");
});
afterEach(() => {
  mocks.hooks = null;
  vi.unstubAllGlobals();
});

describe("public match response page (SSR, not mounted browser tests)", () => {
  it("renders identical proposal before own vote even with legacy decline state", () => {
    const proposal = page();
    mocks.data = {
      ...base(),
      status: "rejected",
      myDecision: false,
      canRespondAfterDecline: true,
    };
    const html = page();
    expect(html).toEqual(proposal);
    expect(html).toContain("Synthetic partner");
    expect(html).toContain("אישור ושמירת תשובת כן");
    expect(html).toContain("אישור ושמירת תשובת לא");
    expect(html).not.toContain("משוב");
    expect(html).not.toContain("הפעם לא הייתה התאמה");
    expect(html).not.toContain("ההצעה הזו נסגרה");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it.each(["yes", "no"])(
    "shows unsubmitted response=%s prominently ABOVE profile without voting",
    response => {
      location(`?token=synthetic&response=${response}`);
      const html = page();
      const choice = response === "yes" ? "כן" : "לא";
      expect(html).toContain(`תשובת ${choice} עדיין לא נשמרה`);
      expect(html).toContain(`אישור ושמירת תשובת ${choice}`);
      expect(html).toContain("פתיחת הקישור מהאימייל אינה שומרת תשובה");
      expect(html).toContain("שינוי הבחירה לפני השמירה");
      expect(
        html.indexOf('aria-labelledby="intent-confirmation-heading"')
      ).toBeLessThan(html.indexOf("Synthetic partner"));
      expect(html.match(/<button/g)).toHaveLength(2);
      expect(html).toContain("QA profile");
      expect(html).not.toContain("הבחירה נשמרה");
      expect(mocks.mutate).not.toHaveBeenCalled();
      expect(mocks.refetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    "",
    "&response=maybe",
    "&response=YES",
    "&response=false",
    "&response=yes%20",
  ])(
    "offers normal explicit saving controls for missing/invalid intent %s",
    suffix => {
      location(`?token=synthetic${suffix}`);
      const html = page();
      expect(html).toContain("אישור ושמירת תשובת כן");
      expect(html).toContain("אישור ושמירת תשובת לא");
      expect(html).toContain("פתיחת הקישור אינה שומרת תשובה");
      expect(html).not.toContain("intent-confirmation-heading");
      expect(mocks.mutate).not.toHaveBeenCalled();
    }
  );

  it("keys local state by token only, isolating token navigation (element-key contract)", () => {
    const first = MatchRespond();
    expect(first.key).toBe("synthetic");
    location("?token=synthetic&response=no");
    expect(MatchRespond().key).toBe(first.key);
    expect(MatchRespond().props.intent).toBe("no");
    location("?token=synthetic-next&response=yes");
    const next = MatchRespond();
    expect(next.key).toBe("synthetic-next");
    expect(next.key).not.toBe(first.key);
    expect(next.props.token).toBe("synthetic-next");
    expect(page()).toContain("Synthetic partner");
    expect(mocks.query).toHaveBeenLastCalledWith(
      { token: "synthetic-next" },
      { enabled: true, retry: false }
    );
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.refetch).not.toHaveBeenCalled();
  });

  it("does not query or submit a missing token", () => {
    location("?response=yes");
    expect(page()).toContain("קישור לא תקין");
    expect(mocks.query).toHaveBeenLastCalledWith(
      { token: "" },
      { enabled: false, retry: false }
    );
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it.each(["matched", "waiting", "not_matched", "closed"] as const)(
    "confirms saved %s on replay",
    outcome => {
      mocks.data = {
        ...base(),
        alreadyResponded: true,
        canRespond: false,
        responseOutcome: outcome,
        myDecision: true,
      };
      const html = page();
      expect(html).toContain("הבחירה נשמרה");
      expect(html).toContain("התשובה שלך נשמרה: כן.");
      expect(html).not.toContain("אישור ושמירת תשובת");
      if (outcome === "not_matched")
        expect(html).toContain("הפעם לא הייתה התאמה");
      if (outcome === "matched") expect(html).toContain("יש התאמה הדדית");
      if (outcome === "waiting") {
        expect(html).toContain("ממתינים לתשובת הצד השני");
        expect(html).toContain("בדיקת עדכון");
      } else expect(html).not.toContain("בדיקת עדכון");
      expect(mocks.mutate).not.toHaveBeenCalled();
      expect(mocks.refetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    { decision: true, intent: "no", choice: "כן" },
    { decision: false, intent: "yes", choice: "לא" },
  ])(
    "confirms persisted $choice while ignoring opposite URL intent $intent",
    ({ decision, intent, choice }) => {
      location(`?token=synthetic&response=${intent}`);
      mocks.data = {
        ...base(),
        alreadyResponded: true,
        myDecision: decision,
        responseOutcome: "not_matched",
      };
      const html = page();
      expect(html).toContain(`התשובה שלך נשמרה: ${choice}.`);
      expect(html).not.toContain("עדיין לא נשמרה");
      expect(html).not.toContain("אישור ושמירת תשובת");
      expect(mocks.mutate).not.toHaveBeenCalled();
    }
  );

  it("never guesses a saved personal decision from an outcome or URL intent", () => {
    location("?token=synthetic&response=yes");
    mocks.data = {
      ...base(),
      alreadyResponded: true,
      responseOutcome: "waiting",
      myDecision: null,
    };
    expect(page()).toContain("הבחירה נשמרה");
    expect(page()).not.toContain("התשובה שלך נשמרה:");
  });

  it("keeps saved waiting confirmation on failed refresh and permits another check", () => {
    mocks.data = {
      ...base(),
      alreadyResponded: true,
      responseOutcome: "waiting",
    };
    mocks.error = new Error("Synthetic offline refresh failure");
    const html = page();
    expect(html).toContain("הבחירה נשמרה");
    expect(html).toContain("הבחירה שלך שמורה, ואפשר לנסות שוב");
    expect(html).toContain("בדיקת עדכון");
    expect(html).not.toContain("קישור לא תקין");
    expect(html).not.toContain("אישור ושמירת תשובת");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("disables only explicit update check during read-only refresh", () => {
    mocks.data = {
      ...base(),
      alreadyResponded: true,
      responseOutcome: "waiting",
    };
    mocks.isFetching = true;
    const html = page();
    expect(html).toContain("הבחירה נשמרה");
    expect(html).toContain("בודקים אם יש עדכון");
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.refetch).not.toHaveBeenCalled();
  });

  it("does not offer expired controls or claim an unused vote was saved", () => {
    mocks.data = { ...base(), isExpired: true, canRespond: false };
    const html = page();
    expect(html).toContain("עבר המועד להגיב");
    expect(html).not.toContain("הבחירה נשמרה");
    expect(html).not.toContain("אישור ושמירת תשובת");
  });

  it.each([{ closed: true }, { canRespond: false }])(
    "guards closure %j without claiming a vote",
    fields => {
      mocks.data = { ...base(), ...fields };
      const html = page();
      expect(html).toContain("ההצעה הזו נסגרה");
      expect(html).not.toContain("הבחירה נשמרה");
      expect(html).not.toContain("אישור ושמירת תשובת");
    }
  );

  it("does not put contact values or unsupported delivery promises in confirmation screens", () => {
    for (const outcome of ["matched", "waiting", "not_matched"] as const) {
      const html = renderToStaticMarkup(
        React.createElement(SavedResponseScreen, { outcome })
      );
      expect(html).not.toContain("mailto:");
      expect(html).not.toContain("tel:");
      expect(html).not.toContain("שלחתי לשניכם מייל");
    }
  });

  it.each([true, false])(
    "has accessible recovery text retaining the last explicit choice (verification failed=%s)",
    verificationFailed => {
      const html = renderToStaticMarkup(
        React.createElement(SaveErrorScreen, {
          decision: "no",
          verificationFailed,
          onRetry: vi.fn(),
        })
      );
      expect(html).toContain('role="alert"');
      expect(html).toContain("התשובה שניסית לשמור: לא.");
      expect(html).toContain("בדיקה וניסיון נוסף לשמירת תשובת לא");
      expect(html).toContain("עדיין אין אישור שהתשובה נשמרה");
      expect(html).not.toContain("הבחירה נשמרה");
    }
  );
});

describe("direct callback contracts with synthetic hook slots (NOT mounted browser integration)", () => {
  it("changing intent reveals both choices without saving", () => {
    location("?token=synthetic&response=no");
    const render = callbackHarness();
    const panel = findElement(
      render(),
      node => node.type === IntentConfirmationPanel
    );
    panel.props.onChangeChoice();
    const changed = findElement(
      render(),
      node => node.type === IntentConfirmationPanel
    );
    expect(changed.props.intent).toBeUndefined();
    expect(mocks.mutate).not.toHaveBeenCalled();
    mocks.hooks = null;
    const html = renderToStaticMarkup(
      React.createElement(IntentConfirmationPanel, changed.props)
    );
    expect(html).toContain("אישור ושמירת תשובת כן");
    expect(html).toContain("אישור ושמירת תשובת לא");
  });

  it.each(["yes", "no"] as const)(
    "intent %s writes only after explicit confirmation and guards rapid opposite clicks",
    intent => {
      location(`?token=synthetic&response=${intent}`);
      const render = callbackHarness();
      const panel = findElement(
        render(),
        node => node.type === IntentConfirmationPanel
      );
      const controls = IntentConfirmationPanel(panel.props).props.children[2];
      expect(mocks.mutate).not.toHaveBeenCalled();
      controls.props.children[0].props.onClick();
      panel.props.onDecision(intent === "yes" ? "no" : "yes");
      expect(mocks.mutate).toHaveBeenCalledOnce();
      expect(mocks.mutate).toHaveBeenCalledWith({
        token: "synthetic",
        response: intent,
      });
      expect(mocks.mutationOptions.retry).toBe(false);
    }
  );

  it("checks once after ambiguous failure, stays unsaved, and deliberate retry checks before same-choice POST", async () => {
    const render = callbackHarness();
    const originalChoice = decisionHandler(render());
    originalChoice("no");
    mocks.refetch.mockResolvedValue({ data: base(), isError: false });
    await mocks.mutationOptions.onError(new Error("Synthetic lost response"));
    expect(mocks.refetch).toHaveBeenCalledOnce();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    const recovery = render();
    expect(recovery.type).toBe(SaveErrorScreen);
    expect(recovery.props.decision).toBe("no");
    originalChoice("yes");
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    recovery.props.onRetry();
    recovery.props.onRetry();
    await flushCallbacks();
    expect(mocks.refetch).toHaveBeenCalledTimes(2);
    expect(mocks.mutate).toHaveBeenCalledTimes(2);
    expect(mocks.mutate).toHaveBeenNthCalledWith(2, {
      token: "synthetic",
      response: "no",
    });
  });

  it("recovers a committed write after lost POST response without a second mutation", async () => {
    const render = callbackHarness();
    decisionHandler(render())("no");
    mocks.refetch.mockResolvedValue({
      data: {
        ...base(),
        alreadyResponded: true,
        myDecision: false,
        responseOutcome: "not_matched",
      },
    });
    await mocks.mutationOptions.onError(new Error("Synthetic lost response"));
    const saved = render();
    expect(saved.type).toBe(SavedResponseScreen);
    expect(saved.props.decision).toBe("no");
    expect(saved.props.outcome).toBe("not_matched");
    expect(mocks.refetch).toHaveBeenCalledOnce();
    expect(mocks.mutate).toHaveBeenCalledOnce();
  });

  it.each([
    {
      name: "saved opposite choice",
      data: {
        ...base(),
        alreadyResponded: true,
        myDecision: false,
        responseOutcome: "not_matched",
      },
      type: SavedResponseScreen,
      extra: {},
    },
    {
      name: "expired",
      data: { ...base(), isExpired: true },
      type: null,
      extra: {},
    },
    {
      name: "closed",
      data: { ...base(), closed: true },
      type: null,
      extra: {},
    },
    {
      name: "ineligible",
      data: { ...base(), canRespond: false },
      type: null,
      extra: {},
    },
    {
      name: "failed verification retaining unused stale data",
      data: base(),
      type: SaveErrorScreen,
      extra: { isError: true, error: new Error("Synthetic GET failed") },
    },
    {
      name: "failed verification retaining saved stale data",
      data: { ...base(), alreadyResponded: true, myDecision: true },
      type: SaveErrorScreen,
      extra: { isError: true },
    },
    {
      name: "missing verification result",
      data: null,
      type: SaveErrorScreen,
      extra: {},
    },
  ])(
    "retry never writes when verification is $name",
    async ({ data, type, extra }) => {
      const render = callbackHarness();
      decisionHandler(render())("yes");
      mocks.refetch.mockResolvedValueOnce({ data: base() });
      await mocks.mutationOptions.onError(new Error("Synthetic POST failed"));
      const recovery = render();
      mocks.refetch.mockResolvedValueOnce({ data, ...extra });
      recovery.props.onRetry();
      recovery.props.onRetry();
      await flushCallbacks();
      expect(mocks.refetch).toHaveBeenCalledTimes(2);
      expect(mocks.mutate).toHaveBeenCalledOnce();
      const next = render();
      if (type) expect(next.type).toBe(type);
      if (type === SavedResponseScreen) expect(next.props.decision).toBe("no");
      if (type === SaveErrorScreen)
        expect(next.props.verificationFailed).toBe(true);
      if (!type)
        expect(["ExpiredScreen", "ClosedScreen"]).toContain(next.type.name);
    }
  );

  it("settles after a rejected verification promise and keeps explicit retry available", async () => {
    const render = callbackHarness();
    decisionHandler(render())("yes");
    mocks.refetch.mockRejectedValue(new Error("Synthetic GET offline"));
    await mocks.mutationOptions.onError(new Error("Synthetic POST offline"));
    expect(render().type).toBe(SaveErrorScreen);
    render().props.onRetry();
    await flushCallbacks();
    expect(render().type).toBe(SaveErrorScreen);
    expect(mocks.refetch).toHaveBeenCalledTimes(2);
    expect(mocks.mutate).toHaveBeenCalledOnce();
  });

  it.each([
    {
      res: { success: true, responseOutcome: "waiting" },
      submitted: "yes",
      expected: "yes",
    },
    {
      res: { success: true, responseOutcome: "not_matched" },
      submitted: "no",
      expected: "no",
    },
    {
      res: {
        alreadyResponded: true,
        myDecision: false,
        responseOutcome: "not_matched",
      },
      submitted: "yes",
      expected: "no",
    },
    {
      res: {
        alreadyResponded: true,
        myDecision: true,
        responseOutcome: "waiting",
      },
      submitted: "no",
      expected: "yes",
    },
    {
      res: {
        alreadyResponded: true,
        myDecision: null,
        responseOutcome: "waiting",
      },
      submitted: "yes",
      expected: undefined,
    },
  ])(
    "success/replay personal choice follows proof, not submitted input: $submitted/$expected",
    ({ res, submitted, expected }) => {
      const render = callbackHarness();
      decisionHandler(render())(submitted);
      mocks.mutationOptions.onSuccess(res, {
        token: "synthetic",
        response: submitted,
      });
      expect(render().props.decision).toBe(expected);
      expect(mocks.refetch).toHaveBeenCalledOnce();
    }
  );

  it("binds waiting refresh to supplied read-only action (element handler contract)", () => {
    const tree = SavedResponseScreen({
      outcome: "waiting",
      onRefresh: mocks.refetch,
    });
    const button = tree.props.children[1].props.children[0];
    expect(button.type).toBe("button");
    expect(button.props.type).toBe("button");
    expect(mocks.refetch).not.toHaveBeenCalled();
    button.props.onClick();
    expect(mocks.refetch).toHaveBeenCalledOnce();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
});

describe("intent, authoritative decision and error verification (pure/offline)", () => {
  it("accepts only literal yes/no intent", () => {
    expect(getResponseIntent("yes")).toBe("yes");
    expect(getResponseIntent("no")).toBe("no");
    for (const value of [null, "", "YES", "No", "false", "yes "])
      expect(getResponseIntent(value)).toBeUndefined();
  });

  it("proves personal choice only from alreadyResponded + myDecision or successful NEW write", () => {
    expect(getSavedDecision({ myDecision: false }, "yes")).toBeUndefined();
    expect(getSavedDecision({ success: true }, "no")).toBe("no");
    expect(
      getSavedDecision(
        { alreadyResponded: true, myDecision: true, success: true },
        "no"
      )
    ).toBe("yes");
    expect(
      getSavedDecision({ alreadyResponded: true, myDecision: false }, "yes")
    ).toBe("no");
    expect(getSavedDecision({ alreadyResponded: true }, "yes")).toBeUndefined();
    expect(
      getDisplayedSavedDecision(
        { alreadyResponded: true, myDecision: false },
        "yes"
      )
    ).toBe("no");
    expect(getDisplayedSavedDecision(base(), "yes")).toBe("yes");
    expect(
      getDisplayedSavedDecision({ alreadyResponded: true }, "yes")
    ).toBeUndefined();
  });

  it.each([
    {
      details: { ...base(), status: "rejected", myDecision: false },
      expected: "retryable",
    },
    {
      details: {
        ...base(),
        alreadyResponded: true,
        myDecision: true,
        isExpired: true,
      },
      expected: "saved",
    },
    { details: { ...base(), isExpired: true }, expected: "expired" },
    { details: { ...base(), status: "expired" }, expected: "expired" },
    { details: { ...base(), closed: true }, expected: "closed" },
    { details: { ...base(), canRespond: false }, expected: "closed" },
    { details: { alreadyResponded: false }, expected: "unverified" },
  ])(
    "classifies fresh verification as $expected without writes",
    async ({ details, expected }) => {
      const refresh = vi.fn().mockResolvedValue({ data: details });
      expect((await verifyMatchDecision(refresh)).kind).toBe(expected);
      expect(refresh).toHaveBeenCalledOnce();
      expect(mocks.mutate).not.toHaveBeenCalled();
    }
  );

  it.each([
    { isError: true, data: base() },
    { error: new Error("Synthetic failure"), data: base() },
    { isError: true, data: { alreadyResponded: true, myDecision: true } },
    { data: undefined },
  ])(
    "rejects failed or missing verification even with cached data: %j",
    async result => {
      expect(await verifyMatchDecision(async () => result)).toEqual({
        kind: "unverified",
      });
    }
  );
});

describe("saved-view precedence (pure, offline)", () => {
  it.each(["matched", "waiting", "not_matched", "closed"] as const)(
    "uses freshest saved %s over mutation fallback",
    outcome => {
      const details = {
        ...base(),
        alreadyResponded: true,
        responseOutcome: outcome,
      };
      expect(getDisplayedSavedOutcome(details, "waiting")).toBe(outcome);
      expect(getDisplayedSavedOutcome(details, "not_matched")).toBe(outcome);
    }
  );

  it("tracks later partner responses and closure from the same waiting mutation", () => {
    for (const responseOutcome of [
      "waiting",
      "matched",
      "not_matched",
      "closed",
    ] as const)
      expect(
        getDisplayedSavedOutcome(
          { alreadyResponded: true, responseOutcome },
          "waiting"
        )
      ).toBe(responseOutcome);
  });

  it("uses mutation only until details prove a saved vote, never promotes default false/rejected", () => {
    expect(getDisplayedSavedOutcome(undefined, "waiting")).toBe("waiting");
    expect(getDisplayedSavedOutcome(null, "not_matched")).toBe("not_matched");
    expect(getDisplayedSavedOutcome(base(), "matched")).toBe("matched");
    expect(
      getDisplayedSavedOutcome(
        {
          alreadyResponded: false,
          myDecision: false,
          status: "rejected",
          responseOutcome: "not_matched",
        },
        "waiting"
      )
    ).toBe("waiting");
    expect(
      getDisplayedSavedOutcome({
        alreadyResponded: false,
        myDecision: false,
        status: "rejected",
      })
    ).toBeUndefined();
    expect(getDisplayedSavedOutcome(base())).toBeUndefined();
  });
});

describe("post-save result contract (pure, offline)", () => {
  it("interprets saved late feedback as no match rather than refused write", () => {
    expect(
      getSavedResponseOutcome(
        { closed: true, lateFeedback: true, status: "rejected" },
        "yes"
      )
    ).toBe("not_matched");
  });
  it("requires evidence before treating false as a saved no", () => {
    expect(getSavedResponseOutcome({ myDecision: false })).toBe("waiting");
    expect(
      getSavedResponseOutcome(
        { alreadyResponded: false, myDecision: false },
        "yes"
      )
    ).toBe("waiting");
    expect(
      getSavedResponseOutcome({ alreadyResponded: true, myDecision: false })
    ).toBe("not_matched");
  });
  it("does not infer a decline from raw rejected lifecycle state", () => {
    expect(
      getSavedResponseOutcome(
        { status: "rejected", alreadyResponded: true, myDecision: true },
        "no"
      )
    ).toBe("closed");
    expect(
      getSavedResponseOutcome({ status: "rejected", myDecision: false }, "yes")
    ).toBe("closed");
  });
  it("uses explicit new no only after persistence, never on replay", () => {
    expect(getSavedResponseOutcome({}, "no")).toBe("waiting");
    expect(getSavedResponseOutcome({ success: true }, "no")).toBe(
      "not_matched"
    );
    expect(
      getSavedResponseOutcome(
        { success: true, alreadyResponded: true, myDecision: true },
        "no"
      )
    ).toBe("waiting");
  });
  it("honors authoritative outcome over legacy status", () => {
    expect(
      getSavedResponseOutcome({
        responseOutcome: "closed",
        status: "matched",
        alreadyResponded: true,
      })
    ).toBe("closed");
  });
  it("ignores replay input in favor of persisted yes/no", () => {
    expect(
      getSavedResponseOutcome(
        { alreadyResponded: true, myDecision: true, status: "proposed" },
        "no"
      )
    ).toBe("waiting");
    expect(
      getSavedResponseOutcome(
        { alreadyResponded: true, myDecision: false, status: "rejected" },
        "yes"
      )
    ).toBe("not_matched");
  });
  it("does not infer matched from unconfirmed raw matched state", () => {
    expect(
      getSavedResponseOutcome({ status: "matched", bothApproved: false }, "yes")
    ).toBe("waiting");
    expect(
      getSavedResponseOutcome({ status: "matched", bothApproved: true }, "yes")
    ).toBe("matched");
  });
});

describe("explicit-write/source safety contracts (not behavioral browser proof)", () => {
  it("has one guarded write site reached only from explicit decision/retry handlers", () => {
    expect(source).toMatch(
      /submissionInFlight\.current\s*\|\|\s*respond\.isPending/
    );
    expect(source).toContain("submissionInFlight.current = true");
    expect(source).toContain("lastSubmittedChoice.current !== null");
    expect(source).toContain("respond.mutate({ token, response })");
    expect(source.match(/respond\.mutate\(/g)).toHaveLength(1);
    expect(source).toContain('onClick={() => onDecision("yes")}');
    expect(source).toContain('onClick={() => onDecision("no")}');
    expect(source).toContain("onClick={() => onDecision(intent)}");
    expect(source).toContain("const response = lastSubmittedChoice.current");
    expect(source).toContain('if (verification.kind === "retryable")');
    expect(source).toContain(
      "refreshed.error || refreshed.isError || !refreshed.data"
    );
    expect(source).toContain("useSearch()");
    expect(source).toContain(
      "<MatchRespondForToken key={token} token={token} intent={intent} />"
    );
    expect(source).toContain('getResponseIntent(params.get("response"))');
    expect(source).not.toContain("useEffect");
    expect(source).not.toContain("mutateAsync");
    expect(source).not.toContain("canRespondAfterDecline");
    expect(source).not.toContain("refetchInterval");
    expect(source).not.toMatch(/setInterval|setTimeout/);
  });
});

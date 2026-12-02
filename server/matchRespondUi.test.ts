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
}));
vi.mock("wouter", () => ({
  useSearch: () => window.location.search,
}));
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
  getSavedResponseOutcome,
  SavedResponseScreen,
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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.data = base();
  mocks.isLoading = false;
  mocks.isFetching = false;
  mocks.error = null;
  mocks.refetch.mockResolvedValue({ data: null });
  vi.stubGlobal("window", { location: { search: "?token=synthetic" } });
});
afterEach(() => vi.unstubAllGlobals());

describe("public match response page", () => {
  it("renders identical proposal before own vote even with legacy decline state", () => {
    const proposal = page();
    mocks.data = {
      ...base(),
      status: "rejected",
      myDecision: false,
      canRespondAfterDecline: true,
    };
    const afterDecline = page();
    expect(afterDecline).toEqual(proposal);
    expect(afterDecline).toContain("Synthetic partner");
    expect(afterDecline).toContain("כן, מעניין אותי");
    expect(afterDecline).toContain("לא הפעם");
    expect(afterDecline).not.toContain("משוב");
    expect(afterDecline).not.toContain("הפעם לא הייתה התאמה");
    expect(afterDecline).not.toContain("ההצעה הזו נסגרה");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it.each(["yes", "no"])(
    "never votes automatically from legacy response=%s",
    response => {
      vi.stubGlobal("window", {
        location: { search: `?token=synthetic&response=${response}` },
      });
      expect(page()).toContain("כן, מעניין אותי");
      expect(mocks.mutate).not.toHaveBeenCalled();
      expect(mocks.refetch).not.toHaveBeenCalled();
    }
  );

  it("keys local vote state by token, not by legacy response query parameters", () => {
    // Element-key contract, not a mounted navigation integration test.
    const first = MatchRespond();
    expect(first.key).toBe("synthetic");
    vi.stubGlobal("window", {
      location: { search: "?token=synthetic&response=no" },
    });
    expect(MatchRespond().key).toBe(first.key);
    vi.stubGlobal("window", {
      location: { search: "?token=synthetic-next&response=yes" },
    });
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
    vi.stubGlobal("window", { location: { search: "?response=yes" } });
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
      expect(html).not.toContain("כן, מעניין אותי");
      expect(html).not.toContain("לא הפעם");
      if (outcome === "not_matched")
        expect(html).toContain("הפעם לא הייתה התאמה");
      if (outcome === "waiting")
        expect(html).toContain("ממתינים לתשובת הצד השני");
      if (outcome === "matched") expect(html).toContain("יש התאמה הדדית");
      if (outcome === "waiting") expect(html).toContain("בדיקת עדכון");
      else expect(html).not.toContain("בדיקת עדכון");
      expect(mocks.mutate).not.toHaveBeenCalled();
      expect(mocks.refetch).not.toHaveBeenCalled();
    }
  );

  it("keeps saved waiting confirmation when a refresh fails and permits another check", () => {
    mocks.data = { ...base(), alreadyResponded: true, responseOutcome: "waiting" };
    mocks.error = new Error("Synthetic offline refresh failure");
    const html = page();
    expect(html).toContain("הבחירה נשמרה");
    expect(html).toContain("הבחירה שלך שמורה, ואפשר לנסות שוב");
    expect(html).toContain("בדיקת עדכון");
    expect(html).not.toContain("קישור לא תקין");
    expect(html).not.toContain("כן, מעניין אותי");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("disables only the explicit update check during a read-only refresh", () => {
    mocks.data = { ...base(), alreadyResponded: true, responseOutcome: "waiting" };
    mocks.isFetching = true;
    const html = page();
    expect(html).toContain("הבחירה נשמרה");
    expect(html).toContain("בודקים אם יש עדכון");
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.refetch).not.toHaveBeenCalled();
  });

  it("binds waiting refresh to the supplied read-only action, not a vote", () => {
    // Direct element-handler contract; no browser click or mounted integration.
    const tree = SavedResponseScreen({
      outcome: "waiting",
      onRefresh: mocks.refetch,
    });
    const refreshGroup = tree.props.children[1];
    const button = refreshGroup.props.children[0];
    expect(button.type).toBe("button");
    expect(button.props.type).toBe("button");
    expect(mocks.refetch).not.toHaveBeenCalled();
    button.props.onClick();
    expect(mocks.refetch).toHaveBeenCalledOnce();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("does not show expired proposal controls or claim the unused vote was saved", () => {
    mocks.data = { ...base(), isExpired: true, canRespond: false };
    const html = page();
    expect(html).toContain("עבר המועד להגיב");
    expect(html).not.toContain("הבחירה נשמרה");
    expect(html).not.toContain("כן, מעניין אותי");
  });

  it.each([{ closed: true }, { canRespond: false }])(
    "guards manual closure %j without claiming a vote",
    fields => {
      mocks.data = { ...base(), ...fields };
      const html = page();
      expect(html).toContain("ההצעה הזו נסגרה");
      expect(html).not.toContain("הבחירה נשמרה");
      expect(html).not.toContain("כן, מעניין אותי");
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

  it("uses synchronous client double-submit guard and the explicit-only mutation", () => {
    const source = readFileSync(
      new URL("../client/src/pages/MatchRespond.tsx", import.meta.url),
      "utf8"
    );
    expect(source).toMatch(/submissionInFlight\.current\s*\|\|\s*respond\.isPending/);
    expect(source).toContain("submissionInFlight.current = true");
    expect(source).toContain("respond.mutate({ token, response })");
    expect(source).toContain('onClick={() => handleDecision("yes")}');
    expect(source).toContain('onClick={() => handleDecision("no")}');
    expect(source.match(/respond\.mutate\(/g)).toHaveLength(1);
    expect(source).toContain("useSearch()");
    expect(source).toContain("<MatchRespondForToken key={token} token={token} />");
    expect(source).not.toContain('params.get("response")');
    expect(source).not.toContain("canRespondAfterDecline");
    expect(source).not.toContain("refetchInterval");
    expect(source).not.toMatch(/setInterval|setTimeout/);
  });
});

describe("saved-view precedence (pure, offline)", () => {
  it.each(["matched", "waiting", "not_matched", "closed"] as const)(
    "uses latest saved %s instead of a frozen mutation result",
    outcome => {
      const details = { ...base(), alreadyResponded: true, responseOutcome: outcome };
      expect(getDisplayedSavedOutcome(details, "waiting")).toBe(outcome);
      expect(getDisplayedSavedOutcome(details, "not_matched")).toBe(outcome);
    }
  );

  it("tracks later partner responses and closure from the same waiting mutation", () => {
    for (const responseOutcome of ["waiting", "matched", "not_matched", "closed"] as const) {
      expect(
        getDisplayedSavedOutcome({ alreadyResponded: true, responseOutcome }, "waiting")
      ).toBe(responseOutcome);
    }
  });

  it("uses the mutation only as interim fallback when details do not yet prove a saved vote", () => {
    expect(getDisplayedSavedOutcome(undefined, "waiting")).toBe("waiting");
    expect(getDisplayedSavedOutcome(null, "not_matched")).toBe("not_matched");
    expect(getDisplayedSavedOutcome(base(), "matched")).toBe("matched");
    expect(
      getDisplayedSavedOutcome(
        { alreadyResponded: false, myDecision: false, status: "rejected", responseOutcome: "not_matched" },
        "waiting"
      )
    ).toBe("waiting");
    expect(getDisplayedSavedOutcome(base())).toBeUndefined();
  });

  it("never promotes unsaved raw rejection/default false to a saved screen", () => {
    expect(
      getDisplayedSavedOutcome({ alreadyResponded: false, myDecision: false, status: "rejected" })
    ).toBeUndefined();
  });
});

describe("post-save result contract", () => {
  it("interprets saved feedback as no match rather than a refused write", () => {
    expect(
      getSavedResponseOutcome(
        { closed: true, lateFeedback: true, status: "rejected" },
        "yes"
      )
    ).toBe("not_matched");
  });
  it("requires proof before treating default false as a saved no", () => {
    expect(getSavedResponseOutcome({ myDecision: false })).toBe("waiting");
    expect(
      getSavedResponseOutcome({ alreadyResponded: false, myDecision: false }, "yes")
    ).toBe("waiting");
    expect(
      getSavedResponseOutcome({ alreadyResponded: true, myDecision: false })
    ).toBe("not_matched");
  });
  it("does not infer a decline from a raw rejected lifecycle state", () => {
    expect(
      getSavedResponseOutcome({ status: "rejected", alreadyResponded: true, myDecision: true }, "no")
    ).toBe("closed");
    expect(
      getSavedResponseOutcome({ status: "rejected", myDecision: false }, "yes")
    ).toBe("closed");
  });
  it("uses an explicit new no only after successful persistence, never on replay", () => {
    expect(getSavedResponseOutcome({}, "no")).toBe("waiting");
    expect(getSavedResponseOutcome({ success: true }, "no")).toBe("not_matched");
    expect(
      getSavedResponseOutcome({ success: true, alreadyResponded: true, myDecision: true }, "no")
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
  it("ignores the replay input and confirms the persisted yes/no", () => {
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
  it("does not infer matched from an unconfirmed raw matched state", () => {
    expect(
      getSavedResponseOutcome({ status: "matched", bothApproved: false }, "yes")
    ).toBe("waiting");
    expect(
      getSavedResponseOutcome({ status: "matched", bothApproved: true }, "yes")
    ).toBe("matched");
  });
});

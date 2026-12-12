import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const mocks = vi.hoisted(() => ({
  forbidden: vi.fn(() => {
    throw new Error("No external effects allowed");
  }),
}));
vi.mock("./db", () => ({ getDb: mocks.forbidden }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
import {
  PERSONAL_MATCHMAKING_LAUNCH as policy,
  PERSONAL_MATCHMAKING_LAUNCH_END_TEXT,
  isPersonalMatchmakingLaunchActive,
} from "../shared/personalMatchmakingLaunch";
import {
  quotePersonalMatchmaking,
  verifyPersonalQuote,
  preparePersonalMatchmakingOrder,
  signPersonalQuote,
} from "./personalMatchmakingQuote";

const email = "coupon-extension-qa@example.invalid";
const mondayEnd = Date.parse("2026-12-15T00:00:00+02:00");
const saturday = Date.parse("2026-12-12T19:00:00+02:00");
const publicCodes = [
  {
    code: "CLICK",
    amountAgorot: 229500,
    databaseCreditAgorot: 0,
    launchDiscountAgorot: 25500,
  },
  {
    code: "CLICK10",
    amountAgorot: 229500,
    databaseCreditAgorot: 0,
    launchDiscountAgorot: 25500,
  },
  {
    code: "DATABASE10",
    amountAgorot: 202590,
    databaseCreditAgorot: 29900,
    launchDiscountAgorot: 22510,
  },
];
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", "synthetic-extension-quote-secret-20261212");
  vi.stubGlobal("fetch", mocks.forbidden);
});
afterEach(() => {
  expect(mocks.forbidden).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("owner-approved Monday 14 December Click extension", () => {
  it("ends exclusively at Tuesday midnight in Israel, with a matching Monday label", () => {
    expect(policy.endsAt).toBe(mondayEnd);
    expect(policy.timezone).toBe("Asia/Jerusalem");
    expect(PERSONAL_MATCHMAKING_LAUNCH_END_TEXT).toBe(
      "סוף יום שני, 14.12.2026, לפי שעון ישראל"
    );
    expect(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Jerusalem",
        weekday: "long",
      }).format(mondayEnd - 1)
    ).toBe("Monday");
    expect(isPersonalMatchmakingLaunchActive(saturday)).toBe(true);
    expect(isPersonalMatchmakingLaunchActive(mondayEnd - 1)).toBe(true);
    expect(isPersonalMatchmakingLaunchActive(mondayEnd)).toBe(false);
  });
  it.each(
    publicCodes.flatMap(row =>
      [saturday, Date.parse("2026-12-14T20:00:00+02:00"), mondayEnd - 1].map(
        at => ({ ...row, at })
      )
    )
  )(
    "keeps $code direct and priced correctly during the extension at $at",
    async ({ code, at, ...price }) => {
      const quote = await quotePersonalMatchmaking(
        { email, couponCode: code, launchRequested: false },
        at
      );
      expect(quote).toMatchObject({
        ...price,
        launchActive: true,
        requiresIdentityVerification: false,
        proposalTarget: 5,
        priorityMeeting: false,
      });
      expect(quote.expiresAt).toBe(Math.min(at + policy.quoteTtlMs, mondayEnd));
      expect(
        verifyPersonalQuote(quote.quoteToken, email, undefined, code)
      ).toMatchObject({
        ...price,
        issuedAt: at,
        expiresAt: quote.expiresAt,
        verifiedSingleId: null,
        version: "click-personal-20261208-v1",
      });
    }
  );
  it.each(
    publicCodes.flatMap(row =>
      [mondayEnd, mondayEnd + 1].map(at => ({ ...row, at }))
    )
  )(
    "rejects new $code after the final boundary at $at before any external effect",
    async ({ code, at }) => {
      await expect(
        quotePersonalMatchmaking(
          { email, couponCode: code, launchRequested: false },
          at
        )
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    }
  );
  it.each([saturday, mondayEnd, mondayEnd + 86400000])(
    "does not expire or change evergreen DATABASE299 at %s",
    async at => {
      const quote = await quotePersonalMatchmaking(
        { email, couponCode: "DATABASE299", launchRequested: false },
        at
      );
      expect(quote).toMatchObject({
        amountAgorot: 225100,
        databaseCreditAgorot: 29900,
        launchDiscountAgorot: 0,
        launchActive: false,
        requiresIdentityVerification: false,
      });
      expect(quote.expiresAt).toBe(at + policy.quoteTtlMs);
    }
  );
  it("does not revive an already expired signed quote when the launch window is extended", async () => {
    const quote = await quotePersonalMatchmaking(
      { email, couponCode: "CLICK10", launchRequested: false },
      saturday
    );
    const claims = verifyPersonalQuote(
      quote.quoteToken,
      email,
      undefined,
      "CLICK10"
    );
    const oldExpiry = Date.parse("2026-12-12T00:00:00+02:00");
    const oldToken = signPersonalQuote({
      ...claims,
      issuedAt: oldExpiry - 60000,
      expiresAt: oldExpiry,
    });
    const original = verifyPersonalQuote(oldToken, email, undefined, "CLICK10");
    await expect(
      preparePersonalMatchmakingOrder(
        original,
        { email, fullName: "Synthetic QA", trackingToken: "a".repeat(64) },
        saturday
      )
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
  it("keeps the landing and both wallet deadline notices on one shared label", () => {
    const page = readFileSync(
      resolve(process.cwd(), "client/src/pages/PersonalMatchmakingSales.tsx"),
      "utf8"
    );
    const wallet = readFileSync(
      resolve(process.cwd(), "client/src/components/GrowWallet.tsx"),
      "utf8"
    );
    expect(page.match(/PERSONAL_MATCHMAKING_LAUNCH_END_TEXT/g)?.length).toBe(3);
    expect(wallet.match(/PERSONAL_MATCHMAKING_LAUNCH_END_TEXT/g)?.length).toBe(
      3
    );
    for (const source of [page, wallet]) {
      expect(source).not.toMatch(
        /עד סוף (?:יום )?שישי|עד סוף 11\.12\.2026|11\.12\.2026, לפי שעון ישראל/
      );
      expect(source).toContain("ללא מייל אימות");
      expect(source).toContain("5 תשלומים");
    }
  });
});

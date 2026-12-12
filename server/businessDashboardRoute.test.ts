import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const mocks = vi.hoisted(() => ({
  overview: vi.fn(),
  getDb: vi.fn(),
  sendEmail: vi.fn(),
  sendSMS: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./brevo", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("./vibrate", () => ({ sendSMS: mocks.sendSMS }));
vi.mock("./businessDashboard", async importOriginal => ({
  ...(await importOriginal<typeof import("./businessDashboard")>()),
  getBusinessOverview: mocks.overview,
}));

import { dashboardRouter } from "./dashboardRouter";
import { BusinessDashboardUnavailableError } from "./businessDashboard";
import { israelLocalTimeUtc } from "./dashboardPeriods";

const input = {
  startDate: israelLocalTimeUtc(2026, 10, 1),
  endDate: israelLocalTimeUtc(2026, 10, 4),
  previousStartDate: israelLocalTimeUtc(2026, 9, 1),
  previousEndDate: israelLocalTimeUtc(2026, 9, 4),
  granularity: "day" as const,
};
const teamMember = {
  id: 7,
  email: "team@example.test",
  name: "צוות",
  role: "team" as const,
};
function context(overrides: Partial<TrpcContext> = {}) {
  return {
    user: null,
    teamMember: null,
    req: {} as TrpcContext["req"],
    res: { setHeader: vi.fn() } as unknown as TrpcContext["res"],
    ...overrides,
  } satisfies TrpcContext;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDb.mockRejectedValue(
    new Error("Tests must not reach a live database")
  );
  mocks.overview.mockResolvedValue({ safeMockReport: true });
});

describe("guarded read-only dashboard.businessOverview route", () => {
  it("denies anonymous callers before querying", async () => {
    const ctx = context();
    await expect(
      dashboardRouter.createCaller(ctx).businessOverview(input)
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.overview).not.toHaveBeenCalled();
    expect(ctx.res.setHeader).not.toHaveBeenCalled();
  });
  it("denies non-admin OAuth users, even when a team member is also present", async () => {
    for (const team of [null, teamMember]) {
      const ctx = context({
        user: { id: 1, role: "user" } as TrpcContext["user"],
        teamMember: team,
      });
      await expect(
        dashboardRouter.createCaller(ctx).businessOverview(input)
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(mocks.overview).not.toHaveBeenCalled();
  });
  it.each(["team", "admin"] as const)(
    "allows existing authenticated staff role %s and sets private no-store",
    async role => {
      const ctx = context({ teamMember: { ...teamMember, role } });
      expect(
        await dashboardRouter.createCaller(ctx).businessOverview(input)
      ).toEqual({ safeMockReport: true });
      expect(mocks.overview).toHaveBeenCalledWith(input);
      expect(ctx.res.setHeader).toHaveBeenCalledWith(
        "Cache-Control",
        "private, no-store"
      );
    }
  );
  it("allows an admin OAuth user", async () => {
    const ctx = context({
      user: { id: 1, role: "admin" } as TrpcContext["user"],
    });
    await dashboardRouter.createCaller(ctx).businessOverview(input);
    expect(mocks.overview).toHaveBeenCalledOnce();
  });
  it.each([
    { ...input, startDate: NaN },
    { ...input, endDate: Infinity },
    { ...input, previousStartDate: 0.5 },
    { ...input, previousEndDate: 0.5 },
    { ...input, endDate: input.startDate },
    { ...input, previousStartDate: input.previousEndDate },
    { ...input, previousEndDate: input.startDate + 1 },
    { ...input, endDate: input.startDate + 367 * 86_400_000 },
    { ...input, previousStartDate: input.previousEndDate - 367 * 86_400_000 },
    { ...input, granularity: "year" },
    { startDate: input.startDate, endDate: input.endDate },
  ])(
    "rejects invalid/ambiguous dates before adapter access ($granularity)",
    async bad => {
      const ctx = context({ teamMember });
      await expect(
        dashboardRouter.createCaller(ctx).businessOverview(bad as typeof input)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(mocks.overview).not.toHaveBeenCalled();
      expect(ctx.res.setHeader).not.toHaveBeenCalled();
    }
  );
  it("preserves explicit previous range and month granularity without inferring a replacement", async () => {
    const ctx = context({ teamMember });
    const explicit = {
      ...input,
      previousStartDate: israelLocalTimeUtc(2026, 8, 1),
      previousEndDate: israelLocalTimeUtc(2026, 8, 12),
      granularity: "month" as const,
    };
    await dashboardRouter.createCaller(ctx).businessOverview(explicit);
    expect(mocks.overview).toHaveBeenCalledWith(explicit);
  });
  it("does not leak raw SQL errors or PII and sets no-store on failure", async () => {
    mocks.overview.mockRejectedValueOnce(
      new Error("SQL credentials person@example.test")
    );
    const ctx = context({ teamMember });
    await expect(
      dashboardRouter.createCaller(ctx).businessOverview(input)
    ).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "נתוני העסק אינם זמינים כרגע",
    });
    expect(ctx.res.setHeader).toHaveBeenCalledWith(
      "Cache-Control",
      "private, no-store"
    );
  });
  it("surfaces capped report unavailability instead of fabricated exact partial totals", async () => {
    mocks.overview.mockRejectedValueOnce(
      new BusinessDashboardUnavailableError(true)
    );
    const ctx = context({ teamMember });
    await expect(
      dashboardRouter.createCaller(ctx).businessOverview(input)
    ).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: expect.stringContaining("לא מוצגים סכומים חלקיים"),
    });
  });
  it("is registered only as a query and has no sending, mutation or DB side effects", async () => {
    await dashboardRouter
      .createCaller(context({ teamMember }))
      .businessOverview(input);
    expect(dashboardRouter._def.procedures.businessOverview._def.type).toBe(
      "query"
    );
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.sendSMS).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import type { TrpcContext } from "./_core/context";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  createPool: vi.fn(),
  sendEmail: vi.fn(),
  sendSMS: vi.fn(),
  payment: vi.fn(),
  notify: vi.fn(),
  fetch: vi.fn(),
}));
// Hard barriers: these tests must never open a DB connection or call providers.
vi.mock("./db", () => ({ getDb: mocks.getDb, resetDb: vi.fn() }));
vi.mock("mysql2/promise", () => ({
  createPool: mocks.createPool,
  default: { createPool: mocks.createPool },
}));
vi.mock("./brevo", async importOriginal => ({
  ...(await importOriginal<typeof import("./brevo")>()),
  sendEmail: mocks.sendEmail,
}));
vi.mock("./vibrate", async importOriginal => ({
  ...(await importOriginal<typeof import("./vibrate")>()),
  sendSMS: mocks.sendSMS,
}));
vi.mock("./growPayment", async importOriginal => ({
  ...(await importOriginal<typeof import("./growPayment")>()),
  createPaymentProcess: mocks.payment,
}));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.notify }));
vi.stubGlobal("fetch", mocks.fetch);

import { appRouter } from "./routers";
import {
  aggregateDatabaseDemographics,
  type DatabaseDemographicsProfile,
} from "./databaseDemographics";
import { singles } from "../drizzle/schema";
import { databaseDemographicsCsv } from "../shared/databaseDemographics";

const member: NonNullable<TrpcContext["teamMember"]> = {
  id: 7,
  email: "staff@example.test",
  name: "Synthetic staff",
  role: "team",
};
const row: DatabaseDemographicsProfile = {
  isActive: true,
  isPaid: true,
  isSeed: false,
  gender: "female",
  age: 35,
  height: 170,
  city: "Tel Aviv",
  maritalStatus: "single",
  dnaType: "romantic",
  education: "bachelor",
  religiosity: "traditional",
  shomerShabbat: true,
};
function context(overrides: Partial<TrpcContext> = {}): TrpcContext {
  return {
    user: null,
    teamMember: null,
    req: {} as TrpcContext["req"],
    res: { setHeader: vi.fn() } as unknown as TrpcContext["res"],
    ...overrides,
  };
}
function transport(rows: DatabaseDemographicsProfile[] = [row]) {
  const writes = vi.fn(() => {
    throw new Error("Writes forbidden in demographics tests");
  });
  const where = vi.fn(async (_predicate: SQL) => rows);
  const from = vi.fn(() => ({ where }));
  const select = vi.fn((_projection: unknown) => ({ from }));
  const db = {
    select,
    insert: writes,
    update: writes,
    delete: writes,
    execute: writes,
  };
  mocks.getDb.mockResolvedValue(db);
  return { db, select, from, where, writes };
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const call of [
    mocks.getDb,
    mocks.createPool,
    mocks.sendEmail,
    mocks.sendSMS,
    mocks.payment,
    mocks.notify,
    mocks.fetch,
  ]) {
    call.mockImplementation(() => {
      throw new Error("External operation forbidden in test");
    });
  }
});

describe("actual matchmaking.getDatabaseDemographics team query", () => {
  it("rejects anonymous and non-admin OAuth users before any transport call", async () => {
    for (const ctx of [
      context(),
      context({ user: { id: 1, role: "user" } as TrpcContext["user"] }),
      context({
        user: { id: 1, role: "user" } as TrpcContext["user"],
        teamMember: member,
      }),
    ]) {
      await expect(
        appRouter.createCaller(ctx).matchmaking.getDatabaseDemographics({})
      ).rejects.toMatchObject({
        code: ctx.user ? "FORBIDDEN" : "UNAUTHORIZED",
      });
      expect(ctx.res.setHeader).not.toHaveBeenCalled();
    }
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each(["team", "admin"] as const)(
    "allows authenticated %s staff, sets private no-store, returns genuine aggregate from the mocked full snapshot",
    async role => {
      const io = transport([
        row,
        { ...row, gender: "male", city: "Haifa" },
        { ...row, gender: "male", city: "Beer Sheva" },
      ]);
      const ctx = context({ teamMember: { ...member, role } });
      const input = {
        regions: ["north", "center"] as ("north" | "center")[],
        minAge: 30,
        maxAge: 40,
        shomerShabbat: "yes" as const,
      };
      const result = await appRouter
        .createCaller(ctx)
        .matchmaking.getDatabaseDemographics(input);
      expect(result).toEqual(
        aggregateDatabaseDemographics(
          [
            row,
            { ...row, gender: "male", city: "Haifa" },
            { ...row, gender: "male", city: "Beer Sheva" },
          ],
          { ...input, regions: ["center", "north"] },
          result.calculatedAt
        )
      );
      expect(result).toMatchObject({
        baseCount: 3,
        filteredCount: 2,
        percentOfBase: 66.7,
      });
      expect(ctx.res.setHeader).toHaveBeenCalledWith(
        "Cache-Control",
        "private, no-store"
      );
      expect(io.writes).not.toHaveBeenCalled();
    }
  );
  it("allows OAuth admin and selects only necessary profile fields once without LIMIT or contact identifiers", async () => {
    const io = transport();
    await appRouter
      .createCaller(
        context({ user: { id: 1, role: "admin" } as TrpcContext["user"] })
      )
      .matchmaking.getDatabaseDemographics({});
    expect(io.select).toHaveBeenCalledOnce();
    expect(io.from).toHaveBeenCalledWith(singles);
    expect(io.where).toHaveBeenCalledOnce();
    const projection = io.select.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(projection)).toEqual([
      "isActive",
      "isPaid",
      "isSeed",
      "gender",
      "age",
      "height",
      "city",
      "maritalStatus",
      "dnaType",
      "education",
      "religiosity",
      "shomerShabbat",
    ]);
    for (const key of [
      "id",
      "firstName",
      "lastName",
      "email",
      "phone",
      "token",
      "birthDate",
      "photoUrl",
      "about",
    ])
      expect(projection).not.toHaveProperty(key);
    const query = new MySqlDialect().sqlToQuery(io.where.mock.calls[0][0]);
    expect(query.sql).toContain("`singles`.`isSeed`");
    expect(query.sql).toContain("`singles`.`isPaid`");
    expect(query.sql).toContain("`singles`.`isActive`");
    expect(query.params).toEqual([false, true, true]);
    // The fake has no .limit method: adding a truncation would make this actual route fail.
    expect(mocks.getDb).toHaveBeenCalledOnce();
  });
  it("uses complete rows beyond common limits and never returns individual profile/contact data", async () => {
    const secretRow = {
      ...row,
      id: 776193,
      firstName: "SECRET_NAME",
      email: "SECRET@example.test",
      phone: "SECRET_PHONE",
      token: "SECRET_TOKEN",
    };
    const io = transport(Array.from({ length: 6007 }, () => secretRow));
    const result = await appRouter
      .createCaller(context({ teamMember: member }))
      .matchmaking.getDatabaseDemographics({});
    expect(result.baseCount).toBe(6007);
    expect(result.filteredCount).toBe(6007);
    const json = JSON.stringify(result);
    const csv = databaseDemographicsCsv(result);
    for (const value of [
      "776193",
      "SECRET_NAME",
      "SECRET@example.test",
      "SECRET_PHONE",
      "SECRET_TOKEN",
      "Tel Aviv",
    ]) {
      expect(json).not.toContain(value);
      expect(csv).not.toContain(value);
    }
    expect(io.writes).not.toHaveBeenCalled();
  });
  it.each([
    { minAge: 60, maxAge: 30 },
    { minHeight: 190, maxHeight: 160 },
    { minAge: NaN },
    { regions: ["east"] },
    { gender: "invalid" },
    { from: 1 },
    { email: "anything@example.test" },
  ])("rejects invalid inputs before selecting", async input => {
    await expect(
      appRouter
        .createCaller(context({ teamMember: member }))
        .matchmaking.getDatabaseDemographics(input as never)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each(["missing", "failure"])(
    "surfaces %s database as safe failure, not zero or raw SQL/PII",
    async kind => {
      if (kind === "missing") mocks.getDb.mockResolvedValue(null);
      else
        mocks.getDb.mockRejectedValue(
          new Error("SQL password SECRET@example.test")
        );
      const ctx = context({ teamMember: member });
      await expect(
        appRouter.createCaller(ctx).matchmaking.getDatabaseDemographics({})
      ).rejects.toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "נתוני הדמוגרפיה אינם זמינים כרגע. לא מוצגים נתונים חלקיים.",
      });
      expect(ctx.res.setHeader).toHaveBeenCalledWith(
        "Cache-Control",
        "private, no-store"
      );
    }
  );
  it("does not return partial aggregates on SELECT failure", async () => {
    const io = transport();
    io.where.mockRejectedValueOnce(new Error("SQL_SECRET"));
    await expect(
      appRouter
        .createCaller(context({ teamMember: member }))
        .matchmaking.getDatabaseDemographics({})
    ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(io.writes).not.toHaveBeenCalled();
  });
  it("is query-only and has no DB connection/provider/checkout side effects", async () => {
    transport();
    await appRouter
      .createCaller(context({ teamMember: member }))
      .matchmaking.getDatabaseDemographics({});
    expect(
      appRouter._def.procedures["matchmaking.getDatabaseDemographics"]._def.type
    ).toBe("query");
    for (const call of [
      mocks.createPool,
      mocks.sendEmail,
      mocks.sendSMS,
      mocks.payment,
      mocks.notify,
      mocks.fetch,
    ])
      expect(call).not.toHaveBeenCalled();
  });
});

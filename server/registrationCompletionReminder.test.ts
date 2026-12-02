import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import { crmTeamTasks, singles, type Single } from "../drizzle/schema";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), notifyOwner: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.notifyOwner }));
import {
  isRegistrationCompletionReady,
  notifyRegistrationCompletionIfWatched,
  REGISTRATION_COMPLETION_TASK_SOURCE,
  REGISTRATION_COMPLETION_TITLE,
  REGISTRATION_COMPLETION_WATCH_TTL_MS,
} from "./registrationCompletionReminder";

const NOW = 1800000000000;
const dialect = new MySqlDialect();
function profile(overrides: Partial<Single> = {}): Single {
  return {
    id: 7, firstName: "Synthetic", lastName: "Member", email: "member@example.test",
    phone: "synthetic-private-phone", age: 31, city: "Synthetic city", gender: "female",
    seekingGender: "male", height: 168, photoUrl: "https://example.test/photo.jpg",
    dnaType: "anchor", occupation: "Synthetic occupation", religiosity: "secular",
    about: "A meaningful synthetic personal description",
    partnerDescription: "A meaningful synthetic partner description",
    minAgePreference: 29, maxAgePreference: 39, minHeightPreference: 170,
    maxHeightPreference: 190, religiosityPreference: "secular", locationPreference: "close",
    questionnaireCompletedAt: NOW - 1000, isPaid: true, isActive: true, isSeed: false,
    market: "il", ...overrides,
  } as Single;
}
function task(overrides: Record<string, unknown> = {}) {
  return { id: 10, crmLeadId: 20, singleId: null as number | null,
    createdBy: REGISTRATION_COMPLETION_TASK_SOURCE, taskType: "profile", status: "todo",
    dueAt: NOW + REGISTRATION_COMPLETION_WATCH_TTL_MS, completedAt: null,
    crmEmail: "member@example.test", ...overrides };
}

function harness(person: Single | null = profile(), initialTasks = [task()]) {
  const tasks = initialTasks.map(t => ({ ...t }));
  const queries: { table: unknown; sql: string; params: unknown[] }[] = [];
  const writes: Record<string, unknown>[] = [];
  const db = {
    select: vi.fn(() => {
      let table: unknown;
      let predicate: SQL;
      let joinedSingleId: unknown;
      const chain: any = {
        from: (t: unknown) => { table = t; return chain; },
        innerJoin: (t: unknown, p: SQL) => {
          if (t === singles) joinedSingleId = dialect.sqlToQuery(p).params[0];
          return chain;
        },
        where: (p: SQL) => { predicate = p; queries.push({ table, ...dialect.sqlToQuery(p) }); return chain; },
        orderBy: () => chain,
        limit: async (limit: number) => {
          const query = dialect.sqlToQuery(predicate);
          if (!person || person.id !== joinedSingleId) return [];
          const [source, type, status, now, singleId] = query.params;
          return tasks.filter(t => t.createdBy === source && t.taskType === type && t.status === status
            && Number(t.dueAt) > Number(now) && (t.singleId === null || t.singleId === singleId)
            && t.crmLeadId !== null && !!person.email?.trim()
            && String(t.crmEmail).trim().toLowerCase() === person.email.trim().toLowerCase())
            .slice(0, limit).map(t => ({ task: { ...t }, profile: { ...person } }));
        },
      };
      return chain;
    }),
    update: vi.fn(() => ({ set: (patch: Record<string, unknown>) => ({
      where: async (predicate: SQL) => {
        const query = dialect.sqlToQuery(predicate);
        queries.push({ table: crmTeamTasks, ...query });
        writes.push(patch);
        const t = tasks.find(t => t.id === query.params[0]);
        if (!t) return [{ affectedRows: 0 }];
        if (patch.status === "in_progress") {
          const [, source, type, crmLeadId, status, now, singleId] = query.params;
          if (t.createdBy !== source || t.taskType !== type || t.crmLeadId !== crmLeadId
            || t.status !== status || Number(t.dueAt) <= Number(now)
            || (t.singleId !== null && t.singleId !== singleId)) return [{ affectedRows: 0 }];
        } else {
          const [, source, status, singleId] = query.params;
          if (t.createdBy !== source || t.status !== status || t.singleId !== singleId) return [{ affectedRows: 0 }];
        }
        Object.assign(t, patch);
        return [{ affectedRows: 1 }];
      },
    }) })),
  };
  mocks.getDb.mockResolvedValue(db);
  return { db, tasks, queries, writes };
}

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.getDb.mockReset();
  mocks.notifyOwner.mockReset().mockResolvedValue(true);
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});

describe("registration completion readiness", () => {
  it("accepts only paid, active, non-seed IL full persisted registration", () => {
    expect(isRegistrationCompletionReady(profile())).toBe(true);
    for (const override of [
      { isPaid: false }, { isActive: false }, { isSeed: true }, { market: "us" },
      { market: null }, { email: null }, { photoUrl: null }, { photoUrl: " " },
      { dnaType: null }, { questionnaireCompletedAt: null }, { about: "על עצמי" },
      { partnerDescription: "מחפשת זוגיות" }, { minAgePreference: null },
      { minAgePreference: 50, maxAgePreference: 39 }, { minHeightPreference: null },
      { religiosityPreference: null }, { locationPreference: null }, { seekingGender: null },
    ] as Partial<Single>[]) expect(isRegistrationCompletionReady(profile(override))).toBe(false);
  });
});

describe("explicit CRM owner-watch consumption", () => {
  it("links a pending CRM-only watch to the exact persisted single and sends owner-safe content", async () => {
    const { tasks, queries } = harness(profile({ email: " Member@Example.test " }), [task({ crmEmail: " MEMBER@EXAMPLE.TEST " })]);
    await expect(notifyRegistrationCompletionIfWatched(7)).resolves.toMatchObject({ notified: true, taskId: 10 });
    expect(tasks[0]).toMatchObject({ singleId: 7, status: "done", completedAt: NOW });
    expect(mocks.notifyOwner).toHaveBeenCalledTimes(1);
    const payload = mocks.notifyOwner.mock.calls[0][0];
    expect(payload.title).toBe(REGISTRATION_COMPLETION_TITLE);
    expect(payload.content).toContain("Synthetic Member");
    expect(payload.content).toContain("ההרשמה של Synthetic Member הושלמה");
    expect(payload.content).toContain("חבילת נובמבר. אין שליחה אוטומטית.");
    expect(payload.content).not.toContain("https://");
    expect(payload.content).not.toMatch(/example\.test|synthetic-private-phone|photo\.jpg/);
    expect(queries.find(q => q.sql.includes("LOWER(TRIM"))?.sql)
      .toContain("LOWER(TRIM(`crm_leads`.`email`)) = LOWER(TRIM(`singles`.`email`))");
    expect(queries.some(q => q.sql.includes("`crm_lead_id` = ?"))).toBe(true);
  });

  it.each([
    { crmEmail: "unrelated@example.test" }, { crmEmail: "member+different@example.test" },
    { crmLeadId: null }, { singleId: 99 }, { createdBy: "manual" }, { taskType: "call" },
    { status: "done" }, { status: "cancelled" }, { status: "in_progress" },
    { dueAt: NOW }, { dueAt: NOW - 1 }, { dueAt: null },
  ])("never consumes an unrelated, completed, claimed or expired watch: %j", async override => {
    const { writes } = harness(profile(), [task(override)]);
    await expect(notifyRegistrationCompletionIfWatched(7)).resolves.toMatchObject({ notified: false, reason: "no_watch" });
    expect(mocks.notifyOwner).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it("does nothing without an explicit watch", async () => {
    const { writes } = harness(profile(), []);
    await expect(notifyRegistrationCompletionIfWatched(7)).resolves.toMatchObject({ reason: "no_watch" });
    expect(writes).toHaveLength(0);
    expect(mocks.notifyOwner).not.toHaveBeenCalled();
  });

  it("does not dispatch on a missing or incomplete profile", async () => {
    for (const person of [null, profile({ photoUrl: null }), profile({ questionnaireCompletedAt: null }), profile({ isPaid: false })]) {
      const { writes } = harness(person);
      await expect(notifyRegistrationCompletionIfWatched(7)).resolves.toMatchObject({ reason: person ? "not_ready" : "no_watch" });
      expect(writes).toHaveLength(0);
    }
    expect(mocks.notifyOwner).not.toHaveBeenCalled();
  });

  it("waits for a persisted late photo after questionnaire completion, then notifies once", async () => {
    const person = profile({ photoUrl: null });
    const { tasks } = harness(person);
    await expect(notifyRegistrationCompletionIfWatched(7)).resolves.toMatchObject({ reason: "not_ready" });
    expect(tasks[0].status).toBe("todo");
    expect(mocks.notifyOwner).not.toHaveBeenCalled();
    person.photoUrl = "https://example.test/late-photo.jpg";
    await expect(notifyRegistrationCompletionIfWatched(7)).resolves.toMatchObject({ notified: true });
    await notifyRegistrationCompletionIfWatched(7);
    expect(mocks.notifyOwner).toHaveBeenCalledTimes(1);
  });

  it("atomically claims once under concurrent completion and dedupes subsequent retries", async () => {
    const { tasks } = harness();
    const results = await Promise.all([
      notifyRegistrationCompletionIfWatched(7), notifyRegistrationCompletionIfWatched(7),
    ]);
    expect(results.filter(r => r.notified)).toHaveLength(1);
    expect(results.some(r => r.reason === "not_claimed")).toBe(true);
    await notifyRegistrationCompletionIfWatched(7);
    expect(mocks.notifyOwner).toHaveBeenCalledTimes(1);
    expect(tasks[0].status).toBe("done");
  });

  it.each(["false", "throw"])("resets an explicit notification %s failure; success retry is then deduped", async failure => {
    const { tasks } = harness();
    if (failure === "throw") mocks.notifyOwner.mockRejectedValueOnce(new Error("synthetic failure"));
    else mocks.notifyOwner.mockResolvedValueOnce(false);
    await expect(notifyRegistrationCompletionIfWatched(7)).resolves.toMatchObject({ reason: "notification_failed" });
    expect(tasks[0]).toMatchObject({ status: "todo", completedAt: null, singleId: 7 });
    await notifyRegistrationCompletionIfWatched(7);
    await notifyRegistrationCompletionIfWatched(7);
    expect(tasks[0]).toMatchObject({ status: "done", completedAt: NOW });
    expect(mocks.notifyOwner).toHaveBeenCalledTimes(2);
  });

  it("fails closed when the DB is unavailable", async () => {
    mocks.getDb.mockResolvedValue(null);
    await expect(notifyRegistrationCompletionIfWatched(7)).resolves.toMatchObject({ reason: "db_unavailable" });
    expect(mocks.notifyOwner).not.toHaveBeenCalled();
  });

  it("leaves an accepted-but-unacknowledged watch claimed instead of re-sending", async () => {
    const { db, tasks } = harness();
    db.update.mockImplementationOnce(() => ({ set: (patch: Record<string, unknown>) => ({ where: async () => {
      Object.assign(tasks[0], patch); return [{ affectedRows: 1 }];
    } }) }));
    db.update.mockImplementationOnce(() => ({ set: () => ({ where: async () => { throw new Error("synthetic DB acknowledgement failure"); } }) }));
    await expect(notifyRegistrationCompletionIfWatched(7)).rejects.toThrow("acknowledgement");
    expect(tasks[0].status).toBe("in_progress");
    await notifyRegistrationCompletionIfWatched(7);
    expect(mocks.notifyOwner).toHaveBeenCalledTimes(1);
  });
});

describe("narrow router wiring", () => {
  it("hooks only completed questionnaire paths after persistence and DNA linking", () => {
    const router = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    const procedure = router.slice(router.indexOf("    completeQuestionnaire: publicProcedure"), router.indexOf("    getDashboard: publicProcedure"));
    expect(procedure.match(/notifyRegistrationCompletionIfWatched\(profile.id\)/g)).toHaveLength(2);
    const normalHook = procedure.lastIndexOf("notifyRegistrationCompletionIfWatched(profile.id)");
    expect(normalHook).toBeGreaterThan(procedure.indexOf("questionnaireCompletedAt: now"));
    expect(normalHook).toBeGreaterThan(procedure.indexOf("await autoLinkDnaType"));
    expect(router.match(/notifyRegistrationCompletionIfWatched\(/g)).toHaveLength(7);
    for (const name of ["updateMissingFields", "updateSinglePhoto", "updateSingleInline", "savePhoto"]) {
      const start = router.indexOf(`    ${name}:`);
      const next = router.indexOf("\n    /**", start + 1);
      const body = router.slice(start, next > start ? next : undefined);
      expect(body).toContain("notifyRegistrationCompletionIfWatched(");
      expect(body.indexOf("notifyRegistrationCompletionIfWatched(")).toBeGreaterThan(body.indexOf("await db.update(singles)"));
    }
    const updates = router.slice(router.indexOf("  profileUpdates: router({"), router.indexOf("  events: router({"));
    const submit = updates.slice(updates.indexOf("    submit:"), updates.indexOf("    getMyPending:"));
    expect(submit).not.toContain("notifyRegistrationCompletionIfWatched(");
    const review = updates.slice(updates.indexOf("    review:"));
    expect(review.indexOf("notifyRegistrationCompletionIfWatched(req.singleId)")).toBeGreaterThan(review.indexOf("if (input.action === \"approve\")"));
    expect(review.indexOf("notifyRegistrationCompletionIfWatched(req.singleId)")).toBeGreaterThan(review.indexOf("await db.update(singles)"));
    const module = readFileSync(new URL("./registrationCompletionReminder.ts", import.meta.url), "utf8");
    expect(module).not.toMatch(/sendEmail\(|sendSMS\(|generateMatchesForSingle\(|setInterval\(|\.insert\(/);
  });
});

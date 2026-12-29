import { MySqlDialect } from "drizzle-orm/mysql-core";
import { singles } from "../drizzle/schema";
const token = "a".repeat(64);
/** Only the storage boundary is synthetic; validators, mappings, transactions,
 * predicates and route/service logic under test are real. No providers/DB connections.
 */
export function profileUpdateTestDb(initial: Record<string, any>[] = []) {
  let requests = structuredClone(initial);
  let profile: Record<string, any> = { id: 7, questionnaireToken: token, isPaid: true, consentEmailMarketing: false, questionnaireCompletedAt: 80 };
  let nextId = 56;
  let gate: Promise<unknown> = Promise.resolve();
  const effects: string[] = [];
  let failure: string | null = null;
  const dialect = new MySqlDialect();
  const matches = (row: Record<string, any>, where: any) => {
    if (!where) return true;
    const q = dialect.sqlToQuery(where);
    const columns = Array.from(q.sql.matchAll(/`(?:singles|profile_update_requests)`\.`(\w+)`\s*=\s*\?/g)).map(m => m[1]);
    return columns.every((column, i) => row[column] === q.params[i]);
  };
  const maybeFail = (kind: string) => { if (failure === kind) throw new Error("PRIVATE_SYNTHETIC_DB_ERROR"); };
  const db: any = {
    select: (projection?: any) => ({ from: (table: any) => {
      let where: any; let limit: number | undefined;
      const query: any = {
        where: (value: any) => { where = value; return query; }, limit: (value: number) => { limit = value; return query; },
        orderBy: () => query, for: (mode: string) => { effects.push(`lock:${table === singles ? "singles" : "requests"}:${mode}`); return query; },
        then: (resolve: any, reject: any) => Promise.resolve().then(() => {
          maybeFail("read");
          const data = (table === singles ? [profile] : requests).filter(row => matches(row, where)).slice(0, limit);
          return data.map(row => projection ? Object.fromEntries(Object.entries(projection).map(([key, column]: any) => [key, row[column.name]])) : structuredClone(row));
        }).then(resolve, reject),
      }; return query;
    } }),
    update: (table: any) => ({ set: (values: any) => ({ where: async (where: any) => {
      const kind = table === singles ? "profile-update" : "request-update";
      effects.push(kind); maybeFail(kind);
      if (failure === "silent-update") return [{}];
      for (const row of table === singles ? [profile] : requests) if (matches(row, where)) Object.assign(row, structuredClone(values));
      return [{ affectedRows: 1 }];
    } }) }),
    insert: () => ({ values: async (values: any) => {
      effects.push("insert"); maybeFail("insert");
      if (failure !== "silent-insert") requests.push({ id: nextId++, ...structuredClone(values) });
      return [{ affectedRows: 1 }];
    } }),
    delete: () => { throw new Error("Destructive replacement is forbidden"); },
    transaction: (run: any) => {
      const job = gate.then(async () => {
        effects.push("begin"); const snapshot = structuredClone({ requests, profile, nextId });
        try { const result = await run(db); effects.push("commit"); return result; }
        catch (error) { requests = snapshot.requests; profile = snapshot.profile; nextId = snapshot.nextId; effects.push("rollback"); throw error; }
      }); gate = job.catch(() => {}); return job;
    },
  };
  return { db, effects, fail: (kind: string) => { failure = kind; }, requests: () => structuredClone(requests), profile: () => structuredClone(profile) };
}


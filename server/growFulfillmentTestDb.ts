import { getTableColumns, getTableName, SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

type Row = Record<string, any>;
const dialect = new MySqlDialect();
const clone = <T>(value: T): T => structuredClone(value);
function duplicate() { return Object.assign(new Error("synthetic uniqueness collision"), { code: "ER_DUP_ENTRY", errno: 1062 }); }
/** Test-only SQL boundary: evaluates actual Drizzle predicates, rejects unsupported
 * SQL, implements uniqueness/CAS/rollback, and never opens a socket or database.
 */
export function createGrowTestDb() {
  let data = new Map<string, Row[]>();
  const operations: Array<{ kind: string; table: string; query?: string; values?: Row }> = [];
  const failures: Array<{ kind: string; table: string; test?: (value: Row) => boolean; error: Error }> = [];
  const matches = (table: any, row: Row, condition?: SQL): boolean => {
    if (!condition) return true;
    const compiled = dialect.sqlToQuery(condition);
    const columns = getTableColumns(table);
    const names = Object.fromEntries(Object.entries(columns).map(([key, value]: [string, any]) => [value.name, key]));
    let index = 0;
    let expression = compiled.sql.replace(/\?/g, () => `PARAM_${index++}`);
    const value = (text: string): any => {
      text = text.trim().replace(/^BINARY\s+/i, "");
      if (/^PARAM_\d+$/.test(text)) return compiled.params[Number(text.slice(6))];
      if (/^'.*'$/.test(text)) return text.slice(1, -1);
      if (/^\d+$/.test(text)) return Number(text);
      const column = /^`[^`]+`\.`([^`]+)`$/.exec(text);
      if (column) return row[names[column[1]]];
      const lowerTrim = /^LOWER\(TRIM\((.*)\)\)$/i.exec(text);
      if (lowerTrim) return String(value(lowerTrim[1]) ?? "").trim().toLowerCase();
      const lower = /^LOWER\((.*)\)$/i.exec(text);
      if (lower) return String(value(lower[1]) ?? "").toLowerCase();
      const trimmed = /^TRIM\((.*)\)$/i.exec(text);
      if (trimmed) return String(value(trimmed[1]) ?? "").trim();
      if (text.startsWith("REPLACE(REPLACE(TRIM(")) {
        const column = /`[^`]+`\.`([^`]+)`/.exec(text);
        if (!column) throw new Error(`Unsupported test expression ${text}`);
        return String(row[names[column[1]]] ?? "").trim().replace(/[- ]/g, "");
      }
      if (text.startsWith("(CASE WHEN JSON_VALID(")) {
        const column = /`[^`]+`\.`([^`]+)`/.exec(text);
        try { return JSON.parse(row[names[column![1]]] || "").processToken; } catch { return null; }
      }
      throw new Error(`Unsupported test SQL value: ${text}`);
    };
    const outer = (text: string) => {
      if (!text.startsWith("(")) return false;
      let depth = 0;
      for (let i = 0; i < text.length; i++) { if (text[i] === "(") depth++; if (text[i] === ")") depth--; if (!depth) return i === text.length - 1; }
      return false;
    };
    const evaluate = (input: string): boolean => {
      let text = input.trim();
      while (outer(text)) text = text.slice(1, -1).trim();
      for (const operator of [" OR ", " AND "]) {
        let depth = 0;
        for (let i = 0; i <= text.length - operator.length; i++) {
          if (text[i] === "(") depth++; if (text[i] === ")") depth--;
          if (!depth && text.slice(i, i + operator.length).toUpperCase() === operator) {
            const a = evaluate(text.slice(0, i)), b = evaluate(text.slice(i + operator.length));
            return operator === " AND " ? a && b : a || b;
          }
        }
      }
      const comparison = /^(.*?)\s*(<>|!=|>=|<=|=|>|<)\s*(.*?)$/.exec(text);
      if (comparison) {
        const a = value(comparison[1]), b = value(comparison[3]);
        switch (comparison[2]) { case "=": return a === b; case "<>": case "!=": return a !== b; case ">": return a > b; case "<": return a < b; case ">=": return a >= b; case "<=": return a <= b; }
      }
      const includes = /^(.*?)\s+IN\s*\((.*?)\)$/i.exec(text);
      if (includes) return includes[2].split(",").map(part => value(part)).includes(value(includes[1]));
      const isNull = /^(.*?)\s+IS\s+(NOT\s+)?NULL$/i.exec(text);
      if (isNull) return isNull[2] ? value(isNull[1]) != null : value(isNull[1]) == null;
      throw new Error(`Unsupported test SQL predicate: ${text}`);
    };
    expression = expression.replace(/\s+/g, " ");
    return evaluate(expression);
  };
  const fail = (kind: string, table: string, values: Row = {}) => {
    const index = failures.findIndex(item => item.kind === kind && item.table === table && (!item.test || item.test(values)));
    if (index !== -1) throw failures.splice(index, 1)[0].error;
  };
  const unique: Record<string, string[][]> = {
    lifecycle_run_claims: [["runKey"]], lifecycle_message_keys: [["messageKey"]], grow_payment_receipts: [["receiptKey"]],
    completed_payments: [["transactionId"], ["dedupeKey"]], product_access_tokens: [["token"]],
    plus_checkout_intents: [["email"], ["providerTransactionId"]], plus_pilot_members: [["singleId"]],
    match_boost_memberships: [["singleId"]], personal_matchmaking_purchases: [["transactionId"]],
  };
  const makeDb = (store: () => Map<string, Row[]>, touched?: Set<string>): any => ({
    select: (projection?: Record<string, any>) => {
      let table: any, condition: SQL | undefined, limit = Infinity;
      const query: any = {
        from: (input: any) => { table = input; return query; }, where: (input: SQL) => { condition = input; return query; },
        orderBy: () => query, limit: (input: number) => { limit = input; return query; }, for: (mode: string) => { if (mode !== "update") throw new Error("Unsupported lock"); return query; },
        then: (resolve: any, reject: any) => Promise.resolve().then(() => {
          const name = getTableName(table); fail("select", name);
          operations.push({ kind: "select", table: name, query: condition ? dialect.sqlToQuery(condition).sql : "" });
          const rows = (store().get(name) || []).filter(row => matches(table, row, condition)).slice(0, limit);
          if (!projection) return clone(rows);
          const columns = getTableColumns(table);
          return rows.map(row => Object.fromEntries(Object.entries(projection).map(([key, column]) => {
            const original = Object.entries(columns).find(([, item]) => item === column)?.[0];
            if (!original) throw new Error("Unsupported test projection"); return [key, row[original]];
          })));
        }).then(resolve, reject),
      }; return query;
    },
    insert: (table: any) => ({ values: (values: Row) => {
      let upsert: Row | undefined;
      const query: any = {
        onDuplicateKeyUpdate: (input: { set: Row }) => { upsert = input.set; return query; },
        then: (resolve: any, reject: any) => Promise.resolve().then(() => {
          const name = getTableName(table); fail("insert", name, values);
          const rows = store().get(name) || [];
          const existing = rows.find(row => (unique[name] || []).some(keys => keys.every(key => values[key] != null && row[key] === values[key])));
          if (existing) { if (!upsert) throw duplicate(); for (const [key, value] of Object.entries(upsert)) if (!(value instanceof SQL)) existing[key] = value; }
          else rows.push({ id: rows.length + 1, ...clone(values) });
          store().set(name, rows); touched?.add(name);
          operations.push({ kind: "insert", table: name, values: clone(values) });
          return [{ insertId: existing?.id || rows[rows.length - 1].id, affectedRows: 1 }];
        }).then(resolve, reject),
      }; return query;
    } }),
    update: (table: any) => ({ set: (values: Row) => ({ where: (condition: SQL) => Promise.resolve().then(() => {
      const name = getTableName(table); fail("update", name, values);
      const rows = (store().get(name) || []).filter(row => matches(table, row, condition));
      for (const row of rows) for (const [key, value] of Object.entries(values)) {
        if (value instanceof SQL) throw new Error("Unsupported test SQL update value"); row[key] = clone(value);
      }
      touched?.add(name); operations.push({ kind: "update", table: name, query: dialect.sqlToQuery(condition).sql, values: clone(values) });
      return [{ affectedRows: rows.length }];
    }) }) }),
    delete: (table: any) => ({ where: (condition: SQL) => Promise.resolve().then(() => {
      const name = getTableName(table);
      if (name !== "matchmaking_answers" || !condition) throw new Error("Only scoped questionnaire answer deletion is allowed");
      fail("delete", name);
      const rows = store().get(name) || [], kept = rows.filter(row => !matches(table, row, condition));
      store().set(name, kept); touched?.add(name);
      operations.push({ kind: "delete", table: name, query: dialect.sqlToQuery(condition).sql });
      return [{ affectedRows: rows.length - kept.length }];
    }) }),
  });
  let tail = Promise.resolve();
  const db = makeDb(() => data);
  db.transaction = async (work: (tx: any) => Promise<any>) => {
    const predecessor = tail;
    let release!: () => void;
    tail = new Promise<void>(resolve => { release = resolve; });
    await predecessor;
    const copy = clone(data), touched = new Set<string>();
    try { const result = await work(makeDb(() => copy, touched)); for (const name of Array.from(touched)) data.set(name, copy.get(name)!); return result; }
    finally { release(); }
  };
  return { db, operations, seed: (table: any, rows: Row[]) => data.set(getTableName(table), clone(rows)),
    rows: (table: any): Row[] => clone(data.get(getTableName(table)) || []),
    failNext: (kind: string, table: any, error = new Error("synthetic persistence unavailable"), test?: (values: Row) => boolean) => failures.push({ kind, table: getTableName(table), error, test }),
  };
}

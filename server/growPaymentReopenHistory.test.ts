import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ getDb: vi.fn(), fetch: vi.fn(), alert: vi.fn(), plus: vi.fn() }));
vi.mock("./db", () => ({ getDb: doubles.getDb }));
vi.mock("./paymentFailureAlert", () => ({ notifyPaymentFailure: doubles.alert }));
vi.mock("./plusDatabaseCheckout", () => ({ requirePlusDatabaseCheckout: doubles.plus }));
vi.mock("../shared/growApiSecurity", async original => ({
  ...await original<typeof import("../shared/growApiSecurity")>(), GROW_API_CHECKOUT_SUSPENDED: false,
}));
import { checkoutReservations, completedPayments, growPaymentReceipts, personalMatchmakingOrders } from "../drizzle/schema";
import { createCheckoutReservationFingerprint, markCheckoutReservationProviderConfirmed, withCheckoutReservation } from "./checkoutReservation";
import { GROW_CREDENTIAL_VERSION, GROW_PAGE_ASSOCIATIONS, getGrowCredentialContext } from "./growCredentials";
import { checkoutHistoryResult, parseOriginalGrowCheckout, type OriginalGrowCheckout } from "./growCheckoutBinding";
import { createPaymentProcess, approveTransaction } from "./growPayment";
import { verifyGrowTransaction } from "./growInquiry";
import { getOriginalGrowCheckout, recordGrowPaymentOnce, encryptGrowReferences, growReceiptKey, type AccountingInput } from "./growPaymentAccounting";

const now = Date.parse("2026-12-28T11:00:00Z");
const attempts = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
const email = "synthetic-history@example.test";
const customer = { fullName: "Synthetic Buyer", email, phone: "0500000000" };
const binding: OriginalGrowCheckout = { product: "guide", email, amountAgorot: 7450, processToken: "synthetic-old-process", ...{fullName:customer.fullName,phone:customer.phone}, credentialVersion: GROW_CREDENTIAL_VERSION };
const callback: AccountingInput = { ...binding, transactionId: "123456789", transactionToken: "Synthetic_Token-12345", processId: "12345", receivedAt: now, paymentDate: "28/12/26", statusCode: 2, requireCheckoutBinding: true };

/** Strict SQL/provider doubles: actual modules, no advisory/in-memory production fallback. */
function storage() {
  const rows = new Map<string, any>(), receipts: any[] = [], ledger: any[] = [], orders: any[] = [];
  let archiveFailure = false, failCas = false;
  const execute = vi.fn(async (query: string, values: any[] = []): Promise<any> => {
    if (query.startsWith("SELECT reservation_key")) return [[rows.get(values[0])].filter(Boolean), []];
    if (query.startsWith("INSERT IGNORE INTO checkout_reservations")) {
      if (values[1] === "grow_history" && archiveFailure) throw new Error("Synthetic archive unavailable");
      if (rows.has(values[0])) return [{ affectedRows: 0 }, []];
      const names = ["reservation_key", "scope_kind", "attempt_id", "binding_hmac", "owner_token", "state", "result_json", "diagnostic_test", "created_at", "updated_at"];
      rows.set(values[0], Object.fromEntries(names.map((name, i) => [name, values[i]])));
      return [{ affectedRows: 1 }, []];
    }
    if (query.startsWith("UPDATE checkout_reservations SET attempt_id")) {
      if (failCas) return [{ affectedRows: 0 }, []];
      const r = rows.get(values[5]);
      const takeover = query.includes("diagnostic_test = 0");
      const rotate = query.includes("state IN ('open','completed')");
      const matches = r && (takeover ? r.owner_token === values[6] && r.state === values[7] && !r.diagnostic_test
        : rotate ? ["open", "completed"].includes(r.state) && r.attempt_id === values[6] && r.owner_token === values[7]
        : r.state === "failed" && r.owner_token === values[6]);
      if (!matches) return [{ affectedRows: 0 }, []];
      Object.assign(r, { attempt_id: values[0], binding_hmac: values[1], owner_token: values[2], state: "creating", result_json: null, diagnostic_test: values[3], updated_at: values[4] });
      return [{ affectedRows: 1 }, []];
    }
    if (query.startsWith("UPDATE checkout_reservations SET state = 'completed'")) {
      let count = 0;
      for (const r of rows.values()) if ((["open", "uncertain"].includes(r.state) || r.scope_kind === "grow_history" && ["creating","failed"].includes(r.state)) && JSON.parse(r.result_json || "null")?.processToken === values[1]) {
        r.state = "completed"; r.updated_at = values[0]; count++;
      }
      return [{ affectedRows: count }, []];
    }
    if (query.startsWith("UPDATE checkout_reservations SET ")) {
      const sets = query.slice(33, query.indexOf(" WHERE")).split(", ").map(v => v.split(" = ")[0]);
      const r = rows.get(values[sets.length]);
      if (!r || r.owner_token !== values[sets.length + 1] || r.state !== values[sets.length + 2]) return [{affectedRows:0}, []];
      sets.forEach((name, i) => r[name] = values[i]); return [{affectedRows:1}, []];
    }
    if (query.startsWith("SELECT 1 FROM completed_payments")) return [[...ledger.filter(r => r.email === values[0] && values.slice(1).includes(r.product))].slice(0,1), []];
    if (query.startsWith("SELECT 1 FROM singles") || query.startsWith("SELECT 1 FROM payment_leads")) return [[], []];
    if (query.startsWith("SELECT 1 FROM checkout_reservations")) return [[...rows.values()].filter(r => r.state === "completed" && JSON.parse(r.result_json || "null")?.processToken === values[0]).slice(0,1), []];
    if (query.startsWith("SELECT r.product")) return [receipts.filter(r => ["verified","duplicate_existing"].includes(r.state)).flatMap(r => ledger.filter(p => growReceiptKey(p.transactionId) === r.receiptKey).map(p => ({...r,email:p.email,transactionId:p.transactionId}))), []];
    throw new Error(`Unexpected synthetic SQL operation: ${query.slice(0, 70)}`);
  });
  const select = vi.fn(() => {
    let table: unknown;
    const chain: any = { from: (t:unknown) => { table=t; return chain; }, where: () => chain, limit: async () => {
      if (table === personalMatchmakingOrders) return orders;
      if (table === checkoutReservations) return [...rows.values()].map(r => ({ resultJson:r.result_json }));
      if (table === growPaymentReceipts) return receipts;
      if (table === completedPayments) return ledger;
      throw new Error("Unexpected synthetic Drizzle table");
    } };
    return chain;
  });
  const db: any = { $client: { execute }, select,
    insert: vi.fn((table:unknown) => ({values:async (row:any) => {
      if (table === growPaymentReceipts) receipts.push({...row}); else if (table === completedPayments) ledger.push({...row}); else throw new Error("Unexpected write");
      return [{affectedRows:1}];
    }})),
    update: vi.fn((table:unknown) => ({set:(patch:any) => ({where:async () => {
      if (table !== growPaymentReceipts) throw new Error("Unexpected paid mutation"); Object.assign(receipts[0],patch); return [{affectedRows:1}];
    }})})),
  };
  db.transaction = vi.fn(async (fn:any) => fn(db));
  doubles.getDb.mockResolvedValue(db);
  return { rows, receipts, ledger, orders, db, execute, failArchive: () => {archiveFailure=true;}, failCas: () => {failCas=true;} };
}
function reservation(product = "guide", attempt = attempts[0]) {
  return { email, product, checkoutAttemptId:attempt, fingerprint:createCheckoutReservationFingerprint({email,product,identity:"synthetic-owner"}) };
}
function providerPaid(input = callback) {
  doubles.fetch.mockResolvedValueOnce(new Response(JSON.stringify({status:1,data:{status:"שולם",statusCode:2,sum:String(input.amountAgorot/100),paymentDate:input.paymentDate,
    transactionId:input.transactionId,transactionToken:input.transactionToken,processToken:input.processToken,processId:input.processId || "12345"}}), {status:200}));
}
beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.DATABASE_URL; delete process.env.LEGACY_DATABASE_URL;
  vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("JWT_SECRET", "synthetic-history-key-long-enough");
  vi.stubEnv("GROW_USER_ID", "synthetic-user_one"); vi.stubEnv("GROW_PLUS_USER_ID", "synthetic-plus_user");
  for (const key of new Set(Object.values(GROW_PAGE_ASSOCIATIONS))) vi.stubEnv(key, "");
  vi.stubEnv("GROW_PAGE_CODE_DATABASE", "synthetic-wallet_page"); vi.stubEnv("GROW_PAGE_CODE_PLUS", "synthetic-recurring_page");
  doubles.fetch.mockRejectedValue(new Error("Unexpected offline provider request")); vi.stubGlobal("fetch", doubles.fetch);
  doubles.alert.mockResolvedValue(undefined); doubles.plus.mockResolvedValue({id:1});
  vi.spyOn(Date,"now").mockReturnValue(now);
  for (const level of ["log","warn","error"] as const) vi.spyOn(console,level).mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("reopened Grow durable payment evidence", () => {
  it("archives original amount, process and identity before an authorized returning-buyer takeover", async () => {
    const h=storage();
    await withCheckoutReservation(reservation(), async () => ({processToken:binding.processToken,authCode:"synthetic-private-auth",checkoutBinding:binding}));
    const active=[...h.rows.values()][0]; active.updated_at=now-31000;
    await withCheckoutReservation(reservation("guide",attempts[1]), async () => ({processToken:"synthetic-new-process",checkoutBinding:{...binding,amountAgorot:14900,processToken:"synthetic-new-process"}}));
    const history=[...h.rows.values()].find(r => r.scope_kind === "grow_history");
    expect(JSON.parse(history.result_json)).toEqual({processToken:binding.processToken,checkoutBinding:binding});
    expect(history.result_json).not.toContain("synthetic-private-auth"); expect(h.rows.size).toBe(2);
    expect(await getOriginalGrowCheckout({processToken:binding.processToken})).toEqual(binding);
    const archive=h.execute.mock.calls.findIndex(([q,v]) => q.startsWith("INSERT IGNORE") && v?.[1] === "grow_history");
    const cas=h.execute.mock.calls.findIndex(([q]) => q.startsWith("UPDATE checkout_reservations SET attempt_id"));
    expect(archive).toBeLessThan(cas); expect(doubles.fetch).not.toHaveBeenCalled();
  });
  it("archive failure keeps the old row and prevents another provider create", async () => {
    const h=storage(); await withCheckoutReservation(reservation(),async () => ({processToken:binding.processToken,checkoutBinding:binding}));
    [...h.rows.values()][0].updated_at=now-31000; const snapshot=structuredClone([...h.rows.values()]);h.failArchive();
    const create=vi.fn(); await expect(withCheckoutReservation(reservation("guide",attempts[1]),create)).rejects.toThrow();
    expect([...h.rows.values()]).toEqual(snapshot); expect(create).not.toHaveBeenCalled();expect(doubles.fetch).not.toHaveBeenCalled();
  });
  it("a lost takeover CAS never calls provider or clears original authority", async () => {
    const h=storage();await withCheckoutReservation(reservation(),async () => ({processToken:binding.processToken,checkoutBinding:binding}));
    [...h.rows.values()][0].updated_at=now-31000;h.failCas();const create=vi.fn();
    await expect(withCheckoutReservation(reservation("guide",attempts[1]),create)).rejects.toMatchObject({state:"creating"});
    expect(await getOriginalGrowCheckout({processToken:binding.processToken})).toEqual(binding);expect(create).not.toHaveBeenCalled();
  });
  it.each(["open","uncertain","creating"])("late old callback after %s takeover uses original discounted amount", async state => {
    const h=storage();await withCheckoutReservation(reservation(),async () => ({processToken:binding.processToken,checkoutBinding:binding}));
    Object.assign([...h.rows.values()][0],{state,updated_at:now-121000});
    await withCheckoutReservation(reservation("guide",attempts[1]),async () => ({processToken:"synthetic-new-process",checkoutBinding:{...binding,amountAgorot:14900,processToken:"synthetic-new-process"}}));
    providerPaid();expect(await recordGrowPaymentOnce(callback)).toBe("recorded");expect(h.ledger[0].amountAgorot).toBe(7450);
    await markCheckoutReservationProviderConfirmed(binding.processToken);
    expect([...h.rows.values()].find(r => r.scope_kind !== "grow_history").state).toBe("open");
    expect([...h.rows.values()].find(r => r.scope_kind === "grow_history").state).toBe("completed");
    const snapshot=structuredClone(h.receipts);expect(await recordGrowPaymentOnce({...callback,amountAgorot:14900})).toBe("review");
    expect(h.receipts).toEqual(snapshot);expect(doubles.fetch).toHaveBeenCalledOnce();
  });
  it("paid recurring rotation preserves old Plus proof instead of rewriting its process", async () => {
    const h=storage();const plus={...binding,product:"plus",amountAgorot:9900};
    await withCheckoutReservation(reservation("plus"),async () => ({processToken:plus.processToken,checkoutBinding:plus}));
    [...h.rows.values()][0].state="completed";
    await withCheckoutReservation(reservation("plus",attempts[1]),async () => ({processToken:"synthetic-plus-renewal"}));
    expect(await getOriginalGrowCheckout({processToken:plus.processToken})).toEqual(plus);expect(h.rows.size).toBe(2);
  });
  it("legacy bindings remain readable but unresolved obsolete context cannot silently retry current credentials", async () => {
    const h=storage();const {credentialVersion:_,...legacy}=binding;
    await withCheckoutReservation(reservation(),async () => ({processToken:legacy.processToken,checkoutBinding:legacy}));
    expect(await getOriginalGrowCheckout({processToken:legacy.processToken})).toEqual(legacy);
    expect(await recordGrowPaymentOnce(callback)).toBe("pending");expect(h.receipts[0].category).toBe("legacy_credential_context_unavailable");
    expect(doubles.fetch).not.toHaveBeenCalled();expect(h.ledger).toHaveLength(0);
  });
  it("verified old ledger + receipt survives missing credential context and conflicting duplicates unchanged", async () => {
    const h=storage();h.receipts.push({receiptKey:growReceiptKey(callback.transactionId),product:binding.product,amountAgorot:binding.amountAgorot,state:"verified",referencesEncrypted:encryptGrowReferences(callback)});
    h.ledger.push({transactionId:callback.transactionId,email,product:binding.product,amountAgorot:binding.amountAgorot});
    const snapshot=structuredClone({receipts:h.receipts,ledger:h.ledger});
    expect(await recordGrowPaymentOnce(callback)).toBe("duplicate");expect(await recordGrowPaymentOnce({...callback,email:"other@example.test"})).toBe("review");
    expect({receipts:h.receipts,ledger:h.ledger}).toEqual(snapshot);expect(doubles.fetch).not.toHaveBeenCalled();
  });
  it("verified receipt plus legacy ledger resolves exact original process even without a reservation or new dedupe key",async () => {
    const h=storage();h.receipts.push({receiptKey:growReceiptKey(callback.transactionId),product:binding.product,amountAgorot:7450,state:"duplicate_existing",referencesEncrypted:encryptGrowReferences(callback)});
    h.ledger.push({transactionId:callback.transactionId,email,product:binding.product,amountAgorot:7450,dedupeKey:"legacy-key"});
    expect(await getOriginalGrowCheckout({processToken:binding.processToken})).toEqual({product:binding.product,email,amountAgorot:7450,processToken:binding.processToken,processId:callback.processId});
    expect(await getOriginalGrowCheckout({processToken:"SYNTHETIC-OLD-PROCESS"})).toBeNull();expect(doubles.fetch).not.toHaveBeenCalled();
  });
  it("exact personal order remains original amount/identity authority, not notification product", async () => {
    const h=storage();h.orders.push({processToken:binding.processToken,email,amountAgorot:202590,fullName:customer.fullName,phone:customer.phone,verifiedSingleId:12});
    expect(await getOriginalGrowCheckout({processToken:binding.processToken})).toMatchObject({product:"personal_matchmaking",amountAgorot:202590,verifiedSingleId:12});
    expect(await recordGrowPaymentOnce(callback)).toBe("review");expect(doubles.fetch).not.toHaveBeenCalled();
  });
  it.each([{boostRequestId:0},{verifiedSingleId:-1},{amountAgorot:2147483648},{phone:"not-a-phone"},{fullName:[]},{boostCheckoutReference:"bad"},{credentialVersion:{userId:"must-not-persist"}}])("invalid immutable metadata returns review before provider (%j)",async patch => {
    const h=storage();await withCheckoutReservation(reservation(),async () => ({processToken:binding.processToken,checkoutBinding:{...binding,...patch}}));
    expect(await getOriginalGrowCheckout({processToken:binding.processToken})).toBeNull();expect(await recordGrowPaymentOnce(callback)).toBe("review");
    expect(h.receipts[0].category).toBe("checkout_binding_invalid");expect(doubles.fetch).not.toHaveBeenCalled();expect(h.ledger).toHaveLength(0);
  });
  it("old Boost price binding without request identity never authorizes newest-request fallback",async () => {
    const h=storage();const boost={...binding,product:"match_boost",amountAgorot:1990};
    await withCheckoutReservation({...reservation("match_boost"),boostMatchId:22},async () => ({processToken:boost.processToken,checkoutBinding:boost}));
    expect(await recordGrowPaymentOnce({...callback,product:"match_boost",amountAgorot:1990})).toBe("review");
    expect(h.receipts[0].category).toBe("checkout_boost_context_missing");expect(doubles.fetch).not.toHaveBeenCalled();
  });
  it("history parser strips arbitrary raw credential fields and never invents a version", () => {
    const {credentialVersion:_,...legacy}=binding;
    expect(JSON.parse(checkoutHistoryResult(JSON.stringify({processToken:binding.processToken,authCode:"private-auth",userId:"synthetic-raw-user",checkoutBinding:{...legacy,pageCode:"synthetic-raw-page",credentials:{userId:"synthetic-raw-user"}}}))!))
      .toEqual({processToken:binding.processToken,checkoutBinding:legacy});
    expect(parseOriginalGrowCheckout({...binding,boostRequestId:12},binding.processToken)).toBeNull();
  });
});

describe("same credential resolver for create / inquiry / approve", () => {
  it.each(["database","guide","course","coaching","coaching_mas","session","personal_matchmaking","match_boost"])("one-off %s uses same fallback and accepts underscore/hyphen context", async product => {
    const context=getGrowCredentialContext(product);expect(context).toEqual({credentialVersion:GROW_CREDENTIAL_VERSION,userAssociation:"GROW_USER_ID",pageAssociation:"GROW_PAGE_CODE_DATABASE"});
    doubles.fetch.mockResolvedValueOnce(new Response(JSON.stringify({status:1,data:{authCode:"Synthetic_Auth-123",processToken:"Synthetic_Process-123"}}),{status:200}));
    await createPaymentProcess({...customer,product});
    doubles.fetch.mockResolvedValueOnce(new Response(JSON.stringify({status:1,data:{status:"שולם",statusCode:2,sum:"74.50"}}),{status:200}));
    expect(await verifyGrowTransaction({product,transactionId:callback.transactionId,transactionToken:callback.transactionToken,expectedAmountAgorot:7450})).toMatchObject({state:"confirmed"});
    doubles.fetch.mockResolvedValueOnce(new Response(JSON.stringify({status:1}),{status:200}));
    expect(await approveTransaction(callback.transactionId,{transactionToken:callback.transactionToken},product,{credentialVersion:GROW_CREDENTIAL_VERSION})).toBe(true);
    for (const [,init] of doubles.fetch.mock.calls) {
      const form=new URLSearchParams(String(init.body));expect(form.get("userId")).toBe("synthetic-user_one");expect(form.get("pageCode")).toBe("synthetic-wallet_page");
    }
    expect(doubles.fetch).toHaveBeenCalledTimes(3);
  });
  it("new dedicated pages are selected consistently, not overwritten by database Wallet",async () => {
    for (const product of ["personal_matchmaking","match_boost","live_october"] as const) {
      vi.stubEnv(GROW_PAGE_ASSOCIATIONS[product],`synthetic-${product}-page`);
      expect(getGrowCredentialContext(product)?.pageAssociation).toBe(GROW_PAGE_ASSOCIATIONS[product]);
      doubles.fetch.mockResolvedValueOnce(new Response(JSON.stringify({status:1,data:{status:"שולם",statusCode:2,sum:"74.50"}}),{status:200}));
      await verifyGrowTransaction({product,transactionId:callback.transactionId,transactionToken:callback.transactionToken,expectedAmountAgorot:7450});
      expect(new URLSearchParams(doubles.fetch.mock.calls.at(-1)![1].body).get("pageCode")).toBe(`synthetic-${product}-page`);
    }
  });
  it("resolves replacement configuration at call time without a stale module snapshot",async () => {
    vi.stubEnv("GROW_USER_ID","synthetic-replacement_user");vi.stubEnv("GROW_PAGE_CODE_GUIDE","synthetic-replacement_page");
    doubles.fetch.mockResolvedValueOnce(new Response(JSON.stringify({status:1,data:{authCode:"synthetic-auth",processToken:"synthetic-process"}}),{status:200}));
    await createPaymentProcess({...customer,product:"guide"});
    const form=new URLSearchParams(doubles.fetch.mock.calls[0][1].body);expect(form.get("userId")).toBe("synthetic-replacement_user");expect(form.get("pageCode")).toBe("synthetic-replacement_page");
  });
  it("Plus never falls back to Wallet when recurring identity is absent",async () => {
    vi.stubEnv("GROW_PLUS_USER_ID","");expect(getGrowCredentialContext("plus")).toBeNull();
    expect(await approveTransaction(callback.transactionId,{},"plus")).toBe(false);
    expect(await verifyGrowTransaction({...callback,product:"plus",expectedAmountAgorot:9900})).toEqual({state:"unavailable"});
    expect(doubles.fetch).not.toHaveBeenCalled();
  });
  it("server-bound TEST1 Plus inquiry and approval select Wallet, not recurring Plus",async () => {
    doubles.fetch.mockResolvedValueOnce(new Response(JSON.stringify({status:1,data:{status:"שולם",statusCode:2,sum:"1"}}),{status:200}));
    expect(await verifyGrowTransaction({product:"plus",transactionId:callback.transactionId,transactionToken:callback.transactionToken,expectedAmountAgorot:100,diagnosticTest:true})).toMatchObject({state:"confirmed"});
    doubles.fetch.mockResolvedValueOnce(new Response(JSON.stringify({status:1}),{status:200}));
    expect(await approveTransaction(callback.transactionId,{},"plus",{diagnosticTest:true,credentialVersion:GROW_CREDENTIAL_VERSION})).toBe(true);
    for (const [,init] of doubles.fetch.mock.calls) expect(new URLSearchParams(init.body).get("pageCode")).toBe("synthetic-wallet_page");
  });
  it("known obsolete context cannot induce inquiry or automatic approve/retry",async () => {
    expect(await verifyGrowTransaction({...callback,expectedAmountAgorot:7450,credentialVersion:"obsolete-generation"})).toEqual({state:"unavailable"});
    expect(await approveTransaction(callback.transactionId,{},"guide",{credentialVersion:"obsolete-generation"})).toBe(false);
    expect(doubles.fetch).not.toHaveBeenCalled();
  });
  it("explicitly missing original credential version is not silently relabeled as current",async () => {
    expect(await verifyGrowTransaction({...callback,expectedAmountAgorot:7450,credentialVersion:undefined})).toEqual({state:"unavailable"});
    expect(await approveTransaction(callback.transactionId,{},"guide",{credentialVersion:undefined})).toBe(false);
    expect(doubles.fetch).not.toHaveBeenCalled();
  });
  it("revoked provider response produces only one create attempt, never fallback retry",async () => {
    doubles.fetch.mockResolvedValueOnce(new Response(JSON.stringify({status:0,err:{id:900,message:"synthetic obsolete credential"}}),{status:200}));
    await expect(createPaymentProcess({...customer,product:"guide"})).rejects.toMatchObject({outcome:"safe_rejected"});
    expect(doubles.fetch).toHaveBeenCalledOnce();
  });
});

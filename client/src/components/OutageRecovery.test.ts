import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpLink } from "@trpc/client";
import superjson from "superjson";
import { mkdirSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trpc } from "@/lib/trpc";
import GrowWallet from "./GrowWallet";
import OutageInterestForm, { OUTAGE_PRODUCT_LABELS } from "./OutageInterestForm";
import OutageRecoveryPopup from "./OutageRecoveryPopup";
import { GROW_API_CHECKOUT_SUSPENDED } from "@shared/growApiSecurity";
import { OUTAGE_RECOVERY_PRODUCTS } from "@shared/outageRecovery";
import { resolveOutageRecoveryPrefill } from "@/lib/outageRecoveryCoupon";

const NOW = Date.UTC(2026, 11, 26, 16, 0);
const END = Date.parse("2026-12-30T00:00:00+02:00");
let scenario = 0;
let serverNow: number;
const BUYER = { prefillName: "אדם לדוגמה", prefillEmail: "synthetic@example.test", prefillPhone: "0500000000" };
let root: Root;
let host: HTMLDivElement;
let queryClient: QueryClient;
let client: ReturnType<typeof trpc.createClient>;
let transport: ReturnType<typeof vi.fn>;
let savedPayloads: unknown[];
let status: { suspended: boolean; promotion: { active: boolean; code: string; percent: number; startedAt: number | null; endsAt: number | null } };
let saveResult: unknown;
let saveError: boolean;
let missingDate: boolean;
let releaseSave: (() => void) | undefined;
let holdSave: boolean;
let provider: NonNullable<Window["growPayment"]>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  vi.setSystemTime(NOW);
  serverNow = NOW;
  scenario += 1;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", "/database");
  sessionStorage.clear();
  localStorage.clear();
  savedPayloads = [];
  saveResult = { success: true };
  Object.defineProperty(navigator, "clipboard", { configurable: true, get: () => undefined });
  saveError = false;
  missingDate = false;
  holdSave = false;
  releaseSave = undefined;
  status = { suspended: false, promotion: { active: true, code: "LOVE20", percent: 20, startedAt: NOW - 60_000 - scenario, endsAt: END } };
  provider = { init: vi.fn(), renderPaymentOptions: vi.fn(), updateEvents: vi.fn() };
  window.growPayment = provider;
  transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("/api/trpc/outageRecovery.")) throw new Error(`Forbidden side effect: ${url}`);
    if (url.includes("saveInterest")) {
      savedPayloads.push(superjson.deserialize(JSON.parse(String(init?.body))));
      if (holdSave) await new Promise<void>(resolve => { releaseSave = resolve; });
      if (saveError) throw new Error("Synthetic disconnected request");
      return new Response(JSON.stringify({ result: { data: superjson.serialize(saveResult) } }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ result: { data: superjson.serialize(status) } }), { status: 200, headers: { "content-type": "application/json", ...(missingDate ? {} : { date: new Date(serverNow).toUTCString() }) } });
  });
  vi.stubGlobal("fetch", transport);
  vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(() => { throw new Error("External requests forbidden"); });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client = trpc.createClient({ links: [httpLink({ url: "/api/trpc", transformer: superjson })] });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  queryClient.clear();
  expect(provider.init).not.toHaveBeenCalled();
  expect(provider.renderPaymentOptions).not.toHaveBeenCalled();
  expect(provider.updateEvents).not.toHaveBeenCalled();
  expect(document.querySelector("script[data-grow-sdk]")).toBeNull();
  expect(document.querySelector('script[src*="apple-pay"]')).toBeNull();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "clipboard");
  delete window.growPayment;
});
async function advance(ms = 25) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function render(element: ReturnType<typeof createElement>) {
  await act(async () => root.render(createElement(trpc.Provider, { client, queryClient }, createElement(QueryClientProvider, { client: queryClient }, element))));
  await advance();
}
const field = (name: string) => host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
async function fill(name: string, value: string) {
  await act(async () => {
    const input = field(name);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function choose(name: "emailConsent" | "smsConsent") {
  await act(async () => field(name).click());
}
async function submit() {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await advance();
}
const popup = () => document.querySelector<HTMLElement>('[data-testid="outage-recovery-popup"]');

describe("rendered independent outage interest form", () => {
  it.each(["?coupon=LOVE20", "?coupon=love20&utm_campaign=recovery", "?coupon=%20LOVE20%20"])("prefills an explicit recovery URL %s without granting payment authority", search => {
    expect(resolveOutageRecoveryPrefill({ search })).toBe("LOVE20");
    expect(resolveOutageRecoveryPrefill({ search, isResume: true })).toBeUndefined();
    expect(resolveOutageRecoveryPrefill({ search, prefillCoupon: "MATCH500" })).toBe("MATCH500");
  });
  it.each(["", "?coupon=LOVE10", "?coupon=MEAHAVA20", "?coupon=LOVE20&coupon=BACK10"])("never invents or stacks a recovery code for %s", search => {
    expect(resolveOutageRecoveryPrefill({ search })).toBeUndefined();
  });
  it("keeps explicit original resume coupon", () => {
    expect(resolveOutageRecoveryPrefill({ search: "?coupon=LOVE20", isResume: true, prefillCoupon: "DATABASE299" })).toBe("DATABASE299");
  });
  it.each(OUTAGE_RECOVERY_PRODUCTS)("supports %s in actual suspended wallet without any checkout requests", async product => {
    expect(GROW_API_CHECKOUT_SUSPENDED).toBe(true);
    await render(createElement(GrowWallet, { product, ...BUYER, prefillCoupon: "LOVE20" }));
    expect(host.textContent).toContain(OUTAGE_PRODUCT_LABELS[product]);
    expect(host.textContent).toContain("רגע קטן לפני שממשיכים");
    expect(host.textContent).not.toMatch(/₪|20%|התשלום נכשל|לא חויב|מאובטח|SDK|—/);
    expect(field("name").value).toBe(BUYER.prefillName);
    expect(field("email").value).toBe(BUYER.prefillEmail);
    expect(field("phone").value).toBe(BUYER.prefillPhone);
    expect(field("emailConsent").checked).toBe(false);
    expect(field("smsConsent").checked).toBe(false);
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    expect(transport).not.toHaveBeenCalled();
    await choose("smsConsent");
    await submit();
    expect(savedPayloads).toEqual([{ name: BUYER.prefillName, email: BUYER.prefillEmail, phone: BUYER.prefillPhone, product, emailConsent: false, smsConsent: true }]);
    expect(host.textContent).toContain("הפרטים נשמרו.");
  });

  it("prevents a request without dedicated opt-in, including programmatic submit", async () => {
    await render(createElement(OutageInterestForm, { product: "guide", ...BUYER }));
    await submit();
    expect(savedPayloads).toEqual([]);
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("לפחות ערוץ אחד");
    expect(host.textContent).toContain("לא הרשמה לדיוור קבוע");
    expect(host.textContent).toContain("קישור להסרה");
    expect(host.querySelector('[data-behavior-private]')).not.toBeNull();
  });

  it.each(["emailConsent", "smsConsent"] as const)("saves only selected %s, once, after confirmed success, with no PII storage", async channel => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    holdSave = true;
    await render(createElement(OutageInterestForm, { product: "personal_matchmaking", ...BUYER }));
    await choose(channel);
    await act(async () => {
      const form = host.querySelector("form")!;
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await advance();
    expect(savedPayloads).toHaveLength(1);
    expect(host.textContent).not.toContain("הפרטים נשמרו");
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    expect(field("name").disabled).toBe(true);
    await act(async () => releaseSave!());
    await advance();
    expect(host.querySelector('[role="status"]')!.textContent).toContain("נעדכן בערוצים שבחרת");
    expect(savedPayloads[0]).toMatchObject({ emailConsent: channel === "emailConsent", smsConsent: channel === "smsConsent" });
    expect(setItem).not.toHaveBeenCalled();
  });

  it.each(["network", "unconfirmed"])("preserves all fields and consents after %s failure and allows retry", async failure => {
    saveError = failure === "network";
    saveResult = failure === "unconfirmed" ? {} : { success: true };
    await render(createElement(OutageInterestForm, { product: "course", ...BUYER }));
    await fill("name", "דוגמה נוספת");
    await choose("emailConsent");
    await choose("smsConsent");
    await submit();
    expect(host.textContent).not.toContain("הפרטים נשמרו");
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("לא הצלחנו לאשר");
    expect(field("name").value).toBe("דוגמה נוספת");
    expect(field("email").value).toBe(BUYER.prefillEmail);
    expect(field("phone").value).toBe(BUYER.prefillPhone);
    expect(field("emailConsent").checked && field("smsConsent").checked).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
    saveError = false;
    saveResult = { success: true };
    await submit();
    expect(savedPayloads).toHaveLength(2);
    expect(host.textContent).toContain("הפרטים נשמרו.");
  });

  it.each([ ["name", "בודד"], ["email", "invalid"], ["phone", "123"] ])("validates %s before any side effect", async (name, value) => {
    await render(createElement(OutageInterestForm, { product: "database", ...BUYER }));
    await choose("emailConsent");
    await fill(name, value);
    await submit();
    expect(savedPayloads).toEqual([]);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("syncs late current-state prefill without overwriting edited fields", async () => {
    await render(createElement(OutageInterestForm, { product: "plus" }));
    await fill("name", "שם שנערך");
    await render(createElement(OutageInterestForm, { product: "plus", ...BUYER }));
    expect(field("name").value).toBe("שם שנערך");
    expect(field("email").value).toBe(BUYER.prefillEmail);
    expect(field("phone").value).toBe(BUYER.prefillPhone);
  });
});

describe("rendered public recovery popup with authoritative global window", () => {
  it.each(["/crm", "/crm/dashboard", "/click-map", "/crm/click-map/10", "/my-profile", "/join", "/join/token", "/matches", "/match/respond", "/personal-matchmaking/continue", "/thank-you/database", "/guide/access", "/course/view", "/dna", "/compass", "/unsubscribe", "/team/login", "/database?email=synthetic%40example.test", "/personal-matchmaking?personalToken=synthetic", "/database#synthetic-secret"])("does not mount or query status on sensitive %s", async path => {
    window.history.replaceState(null, "", path);
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).toBeNull();
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(["suspended", "inactive", "future", "expired", "missing-window", "missing-date", "wrong-code", "wrong-percent", "different-deadline"])("does not show %s campaign", async state => {
    if (state === "suspended") status.suspended = true;
    if (state === "inactive") status.promotion.active = false;
    if (state === "future") status.promotion.startedAt = NOW + 60_000;
    if (state === "expired") status.promotion.endsAt = NOW - 1;
    if (state === "missing-window") status.promotion.endsAt = null;
    if (state === "missing-date") missingDate = true;
    if (state === "wrong-code") status.promotion.code = "UNAPPROVED";
    if (state === "wrong-percent") status.promotion.percent = 25;
    if (state === "different-deadline") status.promotion.endsAt = END + 1000;
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).toBeNull();
  });

  it("uses HTTP server time despite a wildly wrong visitor clock, with Israel absolute deadline and service links", async () => {
    vi.setSystemTime(Date.UTC(2040, 0, 1));
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).not.toBeNull();
    expect(popup()!.textContent).toContain("מחווה חדפעמית בעקבות התקלה");
    expect(popup()!.textContent).toContain("20%");
    expect(popup()!.textContent).toContain("LOVE20");
    expect(popup()!.textContent).toContain("עד סוף יום שלישי, 29.12");
    expect(popup()!.textContent).toContain("לפי שעון ישראל");
    expect(popup()!.querySelector("time")!.getAttribute("datetime")).toBe(new Date(status.promotion.endsAt!).toISOString());
    expect(popup()!.querySelector("time")!.textContent).toContain("23:59");
    expect(popup()!.querySelector("time")!.textContent).toContain("29 בדצמבר");
    expect(popup()!.querySelectorAll("nav a")).toHaveLength(5);
    expect(popup()!.textContent).toContain("לא כולל מנוי Plus");
    expect(popup()!.textContent).not.toMatch(/כל המוצרים|מעולם|—|48 שעות|MEAHAVA20/);
    expect(transport.mock.calls[0][1]).toMatchObject({ cache: "no-store", credentials: "same-origin" });
  });

  it("renders personal editorial copy, brand typography, safe owner portrait and all five original links", async () => {
    window.history.replaceState(null, "", "/database?coupon=LOVE20&utm_campaign=recovery");
    await render(createElement(OutageRecoveryPopup));
    const notice = popup()!;
    expect(notice.textContent).toContain("רציתי להחזיר לכם קצת אהבה");
    expect(notice.textContent).toContain("אני מצטערת על התקלה");
    expect(notice.textContent).toContain("הטבה כזו עוד לא הייתה, והיא לא תחזור");
    expect(notice.textContent).toContain("מעתיקים את הקוד ומדביקים בשדה קוד ההטבה בקופה.");
    expect(notice.textContent).toContain("ללא כפל קופונים");
    expect(notice.querySelector("bdi")!.parentElement!.parentElement!.textContent).toContain("עד 29.12 בשעה 23:59, לפי שעון ישראל");
    expect(notice.textContent).not.toMatch(/—|\/|synthetic@example\.test|0500000000/);
    expect(notice.style.fontFamily).toContain("Rubik");
    expect(notice.getAttribute("data-behavior-private")).toBe("true");
    expect(notice.querySelector("table")).toBeNull();
    expect(notice.querySelector("bdi")!.textContent).toBe("20%");
    const image = notice.querySelector("img")!;
    expect(image.getAttribute("alt")).toBe("הילית כספי");
    expect(image.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(image.getAttribute("src")).toBe("https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-about_1da3754a.jpg");
    expect(Array.from(notice.querySelectorAll("nav a"), link => [link.textContent, link.getAttribute("href")])).toEqual([
      ["מאגר", "/database?coupon=LOVE20"], ["מדריך", "/guide?coupon=LOVE20"], ["קורס", "/course?coupon=LOVE20"],
      ["פגישה אישית", "/single-session?coupon=LOVE20"], ["קליק אישי", "/personal-matchmaking?coupon=LOVE20"],
    ]);
    expect(transport).toHaveBeenCalledOnce();
    expect(String(transport.mock.calls[0][0])).not.toContain("utm_campaign");
  });

  it("never writes to clipboard on mount and reports success only after the clicked write resolves", async () => {
    let resolveCopy!: () => void;
    const writeText = vi.fn(() => new Promise<void>(resolve => { resolveCopy = resolve; }));
    const clipboard = { writeText };
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue(clipboard as Clipboard);
    await render(createElement(OutageRecoveryPopup));
    const notice = popup()!;
    const button = Array.from(notice.querySelectorAll<HTMLButtonElement>("button")).find(item => item.textContent === "העתקת הקוד")!;
    const code = notice.querySelector("code")!;
    expect(writeText).not.toHaveBeenCalled();
    expect(code.textContent).toBe("LOVE20");
    expect(code.classList.contains("select-all")).toBe(true);
    expect(code.tabIndex).toBe(0);
    expect(code.getAttribute("aria-label")).toContain("LOVE20");
    for (const id of button.getAttribute("aria-describedby")!.split(" ")) expect(document.getElementById(id)).not.toBeNull();
    await act(async () => { button.click(); button.click(); });
    expect(writeText).toHaveBeenCalledOnce();
    expect(writeText).toHaveBeenCalledWith("LOVE20");
    expect(button.disabled).toBe(true);
    expect(notice.textContent).not.toContain("הקוד הועתק");
    await act(async () => resolveCopy());
    expect(button.disabled).toBe(false);
    expect(button.textContent).toContain("הקוד הועתק");
    const statusMessage = notice.querySelector('[role="status"]')!;
    expect(statusMessage.getAttribute("aria-live")).toBe("polite");
    expect(statusMessage.textContent).toBe("הקוד הועתק. עכשיו מדביקים אותו בקופה.");
    expect(transport).toHaveBeenCalledOnce();
  });

  it.each(["rejected", "unavailable"])("keeps a selectable manual fallback after %s clipboard and allows explicit retry", async failure => {
    const writeText = vi.fn().mockRejectedValue(new Error("Synthetic clipboard denied"));
    let clipboard = failure === "unavailable" ? undefined : { writeText };
    vi.spyOn(navigator, "clipboard", "get").mockImplementation(() => clipboard as Clipboard);
    await render(createElement(OutageRecoveryPopup));
    const notice = popup()!;
    const button = Array.from(notice.querySelectorAll<HTMLButtonElement>("button")).find(item => item.textContent === "העתקת הקוד")!;
    await act(async () => button.click());
    expect(notice.textContent).not.toContain("הקוד הועתק");
    const error = notice.querySelector('[role="alert"]')!;
    expect(error.getAttribute("aria-live")).toBe("assertive");
    expect(error.textContent).toContain("אפשר לסמן את LOVE20 ולהעתיק ידנית");
    expect(notice.querySelector("code")!.textContent).toBe("LOVE20");
    expect(button.disabled).toBe(false);
    expect(button.textContent).toContain("העתקת הקוד");
    writeText.mockResolvedValue(undefined);
    clipboard = { writeText };
    await act(async () => button.click());
    expect(notice.querySelector('[role="alert"]')).toBeNull();
    expect(notice.querySelector('[role="status"]')!.textContent).toContain("הקוד הועתק");
    expect(transport).toHaveBeenCalledOnce();
  });

  it.each(["/database", "/guide", "/course", "/single-session", "/personal-matchmaking"])("dismisses the campaign on the preserved %s product link", async path => {
    await render(createElement(OutageRecoveryPopup));
    const link = popup()!.querySelector<HTMLAnchorElement>(`a[href="${path}?coupon=LOVE20"]`)!;
    link.addEventListener("click", event => event.preventDefault());
    await act(async () => link.click());
    await advance();
    expect(popup()).toBeNull();
    expect(sessionStorage.getItem(`hilit_outage_recovery_dismissed:${status.promotion.startedAt}`)).toBe("1");
  });

  it("expires using elapsed server time without waiting for a new query or restarting for a visitor", async () => {
    serverNow = END - 3000;
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).not.toBeNull();
    await advance(2100);
    expect(popup()).toBeNull();
    expect(transport).toHaveBeenCalledOnce();
  });

  it("dismisses the exact campaign for this session, but a different global startedAt can appear", async () => {
    const start = status.promotion.startedAt!;
    await render(createElement(OutageRecoveryPopup));
    await act(async () => popup()!.querySelector<HTMLButtonElement>('[aria-label="סגירת ההטבה"]')!.click());
    await advance();
    expect(popup()).toBeNull();
    expect(sessionStorage.getItem(`hilit_outage_recovery_dismissed:${start}`)).toBe("1");
    expect(localStorage.length).toBe(0);
    await render(createElement("div"));
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).toBeNull();
    status.promotion.startedAt = NOW - 30000;
    await act(async () => { await queryClient.invalidateQueries(); });
    await advance();
    expect(popup()).not.toBeNull();
  });

  it("removes an open popup immediately on private navigation", async () => {
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).not.toBeNull();
    await act(async () => window.history.replaceState(null, "", "/my-profile"));
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).toBeNull();
  });

  it("keeps session dismissal working when browser storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage blocked"); });
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).not.toBeNull();
    await act(async () => popup()!.querySelector<HTMLButtonElement>('[aria-label="סגירת ההטבה"]')!.click());
    await render(createElement("div"));
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).toBeNull();
  });

  it("supports Escape dismissal with the actual accessible dialog", async () => {
    await render(createElement(OutageRecoveryPopup));
    expect(popup()!.getAttribute("role")).toBe("dialog");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await advance();
    expect(popup()).toBeNull();
  });

  it("removes stale open state on a failed server status refresh", async () => {
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).not.toBeNull();
    transport.mockRejectedValue(new Error("Synthetic status unavailable"));
    await act(async () => { await queryClient.invalidateQueries(); });
    await advance();
    expect(popup()).toBeNull();
  });

  it("can export actual rendered synthetic states for isolated visual inspection", async () => {
    const destination = process.env.OUTAGE_QA_DIRECTORY;
    if (!destination) return;
    mkdirSync(destination, { recursive: true });
    const save = (name: string, html: string) => writeFileSync(`${destination}/${name}.html`, `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:16px;background:#f3eef8"><main style="max-width:520px;margin:auto">${html}</main></body></html>\n`);
    await render(createElement(OutageInterestForm, { product: "personal_matchmaking", ...BUYER }));
    save("form", host.innerHTML);
    await choose("emailConsent");
    await submit();
    save("success", host.innerHTML);
    await render(createElement(OutageRecoveryPopup));
    expect(popup()).not.toBeNull();
    save("popup", document.querySelector('[data-slot="dialog-overlay"]')!.outerHTML + popup()!.outerHTML);
  });
});

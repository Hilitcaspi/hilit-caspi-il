/**
 * Grow Payment SDK — Server-side helpers
 * ─────────────────────────────────────────────────────────────────────────────
 * Wraps the Grow createPaymentProcess API so the
 * frontend can open the inline wallet without ever touching the Grow API directly.
 *
 * Grow docs: https://grow-il.readme.io/reference/post_api-light-server-1-0-createpaymentprocess
 *
 * Production credentials come from env vars:
 *   GROW_USER_ID  / GROW_PAGE_CODE_DATABASE
 *   GROW_PAGE_CODE_GUIDE / GROW_PAGE_CODE_COURSE
 *   GROW_PAGE_CODE_COACHING / GROW_PAGE_CODE_SESSION
 */

// Native fetch uses the supported server-side transport. Provider suspension
// must never be bypassed with an alternate relay or automatic create retry.
import { GROW_API_CHECKOUT_SUSPENDED, GROW_API_SUSPENSION_MESSAGE } from "../shared/growApiSecurity";
import { normalizeIsraeliPhone } from "../shared/profileValidation";
import { PLUS_HOLIDAY_LAUNCH_COHORT } from "./plusLaunchOffer";
import { requirePlusDatabaseCheckout } from "./plusDatabaseCheckout";
import { isClosedSeasonalProduct, TU_BAV_CLOSED_MESSAGE } from "../shared/closedSeasonalOffers";
import {
  isNovemberBundleOfferActive,
  NOVEMBER_BUNDLE_PRICE,
  NOVEMBER_BUNDLE_PRODUCT,
} from "../shared/novemberBundleOffer";

export const PAYMENT_PHONE_INVALID = "PAYMENT_PHONE_INVALID";

export type GrowCreateProcessOutcome = "uncertain" | "safe_rejected";

/**
 * A POST that may have reached Grow must not be retried automatically. The
 * checkout router uses this typed error to retain its durable create guard.
 */
export class GrowCreateProcessError extends Error {
  readonly outcome: GrowCreateProcessOutcome;
  readonly safeRejected: boolean;

  constructor(message: string, outcome: GrowCreateProcessOutcome) {
    super(message);
    this.name = "GrowCreateProcessError";
    this.outcome = outcome;
    this.safeRejected = outcome === "safe_rejected";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isGrowCreateOutcomeUncertain(error: unknown): error is GrowCreateProcessError {
  return error instanceof GrowCreateProcessError && error.outcome === "uncertain";
}

export function isGrowCreateDefinitelyRejected(error: unknown): error is GrowCreateProcessError {
  return error instanceof GrowCreateProcessError && error.outcome === "safe_rejected";
}

export function isGrowPhoneValidationFailure(payload: unknown): boolean {
  const candidate = payload as { err?: { id?: number; message?: string } | string } | null;
  const id = typeof candidate?.err === "object" ? candidate.err?.id : undefined;
  const message = typeof candidate?.err === "object" ? candidate.err?.message : candidate?.err;
  return id === 946 || typeof message === "string" && /phone.*(?:לא תקין|invalid)|שדה חובה phone/i.test(message);
}

/** Provider error codes only: never retain free-text errors or response references. */
export function getGrowProviderErrorCode(payload: unknown): number | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const err = (payload as { err?: unknown }).err;
  if (!err || typeof err !== "object" || Array.isArray(err)) return undefined;
  const id = (err as { id?: unknown }).id;
  if (typeof id === "number" && Number.isInteger(id) && id >= 0 && id <= 999999) return id;
  if (typeof id === "string" && /^\d{1,6}$/.test(id)) return Number(id);
  return undefined;
}

function logGrowCreateFailure(
  product: string,
  phase: "configuration" | "transport" | "provider_response",
  outcome: GrowCreateProcessOutcome,
  httpStatus?: number,
  payload?: unknown,
): number | undefined {
  const providerErrorCode = getGrowProviderErrorCode(payload);
  // A fixed allowlist prevents a client-supplied product or provider text from
  // turning this diagnostic event into a contact/credential/reference log.
  console.warn("[GrowPayment] create_failure", {
    product: Object.prototype.hasOwnProperty.call(PRODUCT_CONFIGS, product) ? product : "unknown",
    phase,
    outcome,
    ...(httpStatus === undefined ? {} : { httpStatus }),
    ...(providerErrorCode === undefined ? {} : { providerErrorCode }),
  });
  return providerErrorCode;
}

function growProviderCodeLabel(code: number | undefined): string {
  return code === undefined ? "" : `, code ${code}`;
}

// ─── Environment ──────────────────────────────────────────────────────────────
const IS_GROW_PROD = true; // Production — using secure.meshulam.co.il

const GROW_API_BASE = IS_GROW_PROD
  ? "https://secure.meshulam.co.il"
  : "https://sandbox.meshulam.co.il";

const GROW_API_URL = `${GROW_API_BASE}/api/light/server/1.0/createPaymentProcess`;
const GROW_APPROVE_URL = `${GROW_API_BASE}/api/light/server/1.0/approveTransaction`;
const GROW_PLUS_API_URL = "https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess";
const GROW_PLUS_APPROVE_URL = "https://secure.meshulam.co.il/api/light/server/1.0/approveTransaction";

// Honest server transport: never impersonate a browser or bypass provider WAF.
const SERVER_HEADERS = { Accept: "application/json", "User-Agent": "HilitCaspi-Server/1.0" };
const GROW_SERVER_ENDPOINTS = new Set([GROW_API_URL, GROW_APPROVE_URL, GROW_PLUS_API_URL, GROW_PLUS_APPROVE_URL]);
function safeGrowCredential(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(value);
}
function safeGrowOpaqueIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,255}$/.test(value);
}
function safeHostedPaymentUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "secure.meshulam.co.il"
      && !url.username && !url.password && !url.port
      && !Array.from(url.searchParams.keys()).some(key => /^(?:userid|pagecode)$/i.test(key));
  } catch { return false; }
}

// Merchant identifiers are server-only protected values. Never fall back to
// checked-in identifiers, including after a provider credential rotation.
const GROW_USER_ID = process.env.GROW_USER_ID?.trim() || "";

// Preserve the existing shared one-time page via its protected configuration.
// Plus remains dedicated and must never fall back to this page.
const PROD_PAGE_CODE = process.env.GROW_PAGE_CODE_DATABASE?.trim() || "";

const PAGE_CODES: Record<string, string> = {
  database: process.env.GROW_PAGE_CODE_DATABASE || PROD_PAGE_CODE,
  guide:    process.env.GROW_PAGE_CODE_GUIDE    || PROD_PAGE_CODE,
  course:   process.env.GROW_PAGE_CODE_COURSE   || PROD_PAGE_CODE,
  coaching:     process.env.GROW_PAGE_CODE_COACHING     || PROD_PAGE_CODE,
  coaching_mas: process.env.GROW_PAGE_CODE_COACHING_MAS || PROD_PAGE_CODE,
  personal_matchmaking: process.env.GROW_PAGE_CODE_PERSONAL_MATCHMAKING || PROD_PAGE_CODE,
  session:      process.env.GROW_PAGE_CODE_SESSION      || PROD_PAGE_CODE,
  bundle_tubav: process.env.GROW_PAGE_CODE_DATABASE   || PROD_PAGE_CODE,
  bundle_new_year: process.env.GROW_PAGE_CODE_DATABASE || PROD_PAGE_CODE,
  [NOVEMBER_BUNDLE_PRODUCT]: process.env.GROW_PAGE_CODE_DATABASE || PROD_PAGE_CODE,
  // Boost is a one-time micro-payment and may safely use the existing one-time
  // wallet page. Product identity is preserved by its unique description and
  // by the pending Boost request created before Grow is opened.
  match_boost: process.env.GROW_PAGE_CODE_MATCH_BOOST || process.env.GROW_PAGE_CODE_DATABASE || PROD_PAGE_CODE,
  live_october: process.env.GROW_PAGE_CODE_LIVE_OCTOBER || process.env.GROW_PAGE_CODE_DATABASE || PROD_PAGE_CODE,
  // Plus uses the dedicated recurring-payment Production branch below. Never
  // fall back to a regular production payment page for this product.
  plus:         process.env.GROW_PAGE_CODE_PLUS || "",
};

const SITE_BASE = "https://hilitcaspi.com";

async function postGrowCreatePayment(url: string, body: string, timeoutMs = 12000): Promise<Response> {
  if (!GROW_SERVER_ENDPOINTS.has(url)) throw new Error("grow_endpoint_not_allowed");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await globalThis.fetch(url, {
      method: "POST",
      redirect: "error",
      body,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        ...SERVER_HEADERS,
      },
      signal: controller.signal,
    });
    // Keep the timeout active until the response body is consumed, not merely
    // until headers arrive; never retry an ambiguous create/body failure.
    const text = await response.text();
    return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
  } finally {
    clearTimeout(timer);
  }
}

async function postGrowCreatePaymentForm(url: string, body: FormData, timeoutMs = 12000): Promise<Response> {
  if (!GROW_SERVER_ENDPOINTS.has(url)) throw new Error("grow_endpoint_not_allowed");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await globalThis.fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { ...SERVER_HEADERS },
      body,
      signal: controller.signal,
    });
    // Keep the timeout active until the response body is consumed, not merely
    // until headers arrive; never retry an ambiguous create/body failure.
    const text = await response.text();
    return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
  } finally {
    clearTimeout(timer);
  }
}

// ─── Product definitions ──────────────────────────────────────────────────────
export interface ProductConfig {
  description: string;
  sum: number;
  paymentNum?: number;   // fixed number of installments (1 = single charge)
  maxPaymentNum?: number; // let user choose up to N installments
}

export const PRODUCT_CONFIGS: Record<string, ProductConfig> = {
  database:     { description: "מאגר הרווקים של הילית כספי",                         sum: 299,  paymentNum: 1 },
  guide:        { description: "מדריך לבחור נכון של הילית כספי",                      sum: 149,  paymentNum: 1 },
  course:       { description: "קורס המסע של הילית כספי",                             sum: 249,  paymentNum: 1 },
  coaching:     { description: "ליווי אישי - תהליך הבנה (8 פגישות) עם הילית כספי",  sum: 3360, maxPaymentNum: 8 },
  coaching_mas: { description: "ליווי אישי - תהליך המסע (12 פגישות) עם הילית כספי", sum: 4800, maxPaymentNum: 10 },
  personal_matchmaking: { description: "קליק אישי - מסלול השידוכים האישי עם הילית כספי", sum: 2550, maxPaymentNum: 5 },
  session:      { description: "פגישת היכרות עם הילית כספי",                          sum: 500,  paymentNum: 1 },
  bundle_tubav: { description: "חבילת טו באב - מאגר + מדריך לבחור נכון",            sum: 349,  paymentNum: 1 },
  bundle_new_year: { description: "חבילת שנה חדשה - מאגר + מדריך לבחור נכון + קורס המסע", sum: 399, paymentNum: 1 },
  [NOVEMBER_BUNDLE_PRODUCT]: { description: "חבילת נובמבר - מאגר + הקורס המלא המסע לזוגיות", sum: NOVEMBER_BUNDLE_PRICE, paymentNum: 1 },
  match_boost:  { description: "Boost - הצעת התאמה אלגוריתמית",                       sum: 19.90, paymentNum: 1 },
  live_october: { description: "כרטיס ללייב סודות ההתאמה המושלמת 31.10.2026", sum: 149, paymentNum: 1 },
  plus:         { description: "Database Plus - מנוי חודשי",                         sum: 99 },
};

export type PlusCheckoutMode = "production" | "unconfigured";
export const PLUS_CHECKOUT_PUBLICLY_AVAILABLE = true;

export function getPlusCheckoutConfig(): {
  configured: boolean;
  mode: PlusCheckoutMode;
  checkoutAmount: number | null;
  displayAmount: number;
} {
  if (!PLUS_CHECKOUT_PUBLICLY_AVAILABLE) {
    return { configured: false, mode: "unconfigured", checkoutAmount: null, displayAmount: 99 };
  }
  const productionConfigured = Boolean(
    safeGrowCredential(process.env.GROW_PLUS_USER_ID?.trim())
    && safeGrowCredential(process.env.GROW_PAGE_CODE_PLUS?.trim()),
  );
  if (productionConfigured) {
    return { configured: true, mode: "production", checkoutAmount: 99, displayAmount: 99 };
  }
  return { configured: false, mode: "unconfigured", checkoutAmount: null, displayAmount: 99 };
}

// ─── createPaymentProcess ─────────────────────────────────────────────────────
export interface CreatePaymentInput {
  product: string;
  fullName: string;
  email: string;
  phone?: string;
  /** Internal-only original price calculated by server checkout/quote logic. */
  sum?: number;
  /** Internal-only TEST1 diagnostic marker. Never accepted from a client. */
  diagnosticTest?: boolean;
  /** Personal questionnaire token used to return Plus/Boost members to their account. */
  personalToken?: string;
  /** Signed server-generated reference used to bind a Boost webhook to one request. */
  webhookReference?: string;
  /** Signed non-PII reference used to bind a public Plus webhook to one checkout. */
  plusWebhookReference?: string;
  /** Signed reference for the October live ticket tier, without personal details. */
  liveWebhookReference?: string;
  /** Signed reference binding a recovery-campaign checkout to one recipient offer. */
  recoveryWebhookReference?: string;
  /** Browser origin used for the hosted Plus recurring-payment callback. */
  origin?: string;
  /** Campaign identifier used only to render the matching post-payment offer state. */
  utmCampaign?: string;
}

export interface CreatePaymentResult {
  authCode: string;
  processToken?: string;
  url?: string;
  checkoutMode?: PlusCheckoutMode;
}

export async function createPaymentProcess(input: CreatePaymentInput): Promise<CreatePaymentResult> {
  // This is intentionally a new-checkout gate only. A verified Grow callback
  // from a process created while the campaign was open is fulfilled elsewhere
  // even after the public offer has expired.
  if (input.product === NOVEMBER_BUNDLE_PRODUCT && !isNovemberBundleOfferActive()) {
    throw new GrowCreateProcessError("הטבת נובמבר הסתיימה ואינה פתוחה לרכישות חדשות", "safe_rejected");
  }
  if (isClosedSeasonalProduct(input.product)) {
    throw new GrowCreateProcessError(TU_BAV_CLOSED_MESSAGE, "safe_rejected");
  }
  if (GROW_API_CHECKOUT_SUSPENDED) {
    throw new GrowCreateProcessError(GROW_API_SUSPENSION_MESSAGE, "safe_rejected");
  }
  if (input.product === "plus") {
    try {
      await requirePlusDatabaseCheckout(input.email, input.personalToken);
    } catch (error: any) {
      throw new GrowCreateProcessError("Plus checkout is unavailable", "safe_rejected");
    }
  }
  const { notifyPaymentFailure } = await import("./paymentFailureAlert");
  const config = PRODUCT_CONFIGS[input.product];
  if (!config) throw new GrowCreateProcessError("Unknown payment product", "safe_rejected");
  const normalizedPhone = input.phone ? normalizeIsraeliPhone(input.phone) : null;
  if (input.phone && !normalizedPhone) {
    throw new GrowCreateProcessError(PAYMENT_PHONE_INVALID, "safe_rejected");
  }

  // TEST1 remains a regular, one-time provider process even for Plus. It must
  // never enter Grow's recurring branch or create a standing instruction.
  const plusCheckout = input.product === "plus" && !input.diagnosticTest ? getPlusCheckoutConfig() : null;
  if (plusCheckout && !plusCheckout.configured) {
    logGrowCreateFailure(input.product, "configuration", "safe_rejected");
    throw new GrowCreateProcessError("The Database Plus payment product is not configured yet", "safe_rejected");
  }

  if (plusCheckout?.mode === "production") {
    const pageCode = process.env.GROW_PAGE_CODE_PLUS?.trim() || "";
    const userId = process.env.GROW_PLUS_USER_ID?.trim() || "";
    // Callback destinations are server-authoritative, never caller-controlled.
    const callbackBase = SITE_BASE;
    const form = new FormData();
    form.append("userId", userId);
    form.append("pageCode", pageCode);
    form.append("chargeType", "1");
    form.append("sum", String(config.sum));
    form.append("description", "Database Plus Monthly");
    form.append("pageField[invoiceName]", input.fullName);
    form.append("pageField[fullName]", input.fullName);
    form.append("pageField[phone]", normalizedPhone || "");
    form.append("pageField[email]", input.email);
    const plusSuccessUrl = new URL(`${callbackBase}/thank-you/plus`);
    if (input.personalToken) {
      plusSuccessUrl.searchParams.set("email", input.email);
      plusSuccessUrl.searchParams.set("token", input.personalToken);
    }
    if (input.utmCampaign === PLUS_HOLIDAY_LAUNCH_COHORT) {
      plusSuccessUrl.searchParams.set("offer", "third_match");
    }
    form.append("successUrl", plusSuccessUrl.toString());
    form.append("cancelUrl", callbackBase);
    const notifyUrl = new URL(`${callbackBase}/api/grow/webhook`);
    if (input.plusWebhookReference) notifyUrl.searchParams.set("plus_ref", input.plusWebhookReference);
    if (input.recoveryWebhookReference) notifyUrl.searchParams.set("recovery_ref", input.recoveryWebhookReference);
    form.append("notifyUrl", notifyUrl.toString());

    let response: Response;
    try {
      response = await postGrowCreatePaymentForm(GROW_PLUS_API_URL, form);
    } catch {
      logGrowCreateFailure(input.product, "transport", "uncertain");
      const message = "Grow Live create outcome is uncertain: network failure";
      void notifyPaymentFailure({
        customerName: input.fullName,
        customerEmail: input.email,
        customerPhone: normalizedPhone || undefined,
        product: input.product,
        amount: config.sum,
        errorMessage: message,
        stage: "createProcess",
      });
      throw new GrowCreateProcessError(message, "uncertain");
    }
    const responseText = await response.text();
    type PlusCreatePayload = {
      status?: number | boolean;
      data?: { url?: string; processToken?: string };
      err?: string;
    };
    let payload: PlusCreatePayload | null = null;
    try {
      payload = JSON.parse(responseText) as PlusCreatePayload;
    } catch {
      // A successful HTTP response with malformed content cannot prove whether a
      // process was created, so it is intentionally treated as indeterminate.
    }
    const accepted = payload?.status === 1 || payload?.status === true;
    const hasProviderIdentity = safeHostedPaymentUrl(payload?.data?.url)
      && safeGrowOpaqueIdentifier(payload?.data?.processToken)
      && payload?.data?.processToken !== userId && payload?.data?.processToken !== pageCode
      && !payload!.data!.url!.includes(userId) && !payload!.data!.url!.includes(pageCode);
    if (!response.ok || !accepted || !hasProviderIdentity) {
      const safeRejected = (response.ok || (response.status >= 400 && response.status < 500))
        && (payload?.status === 0 || payload?.status === false);
      const code = logGrowCreateFailure(input.product, "provider_response",
        safeRejected ? "safe_rejected" : "uncertain", response.status, payload);
      const message = safeRejected
        ? `Grow Live rejected the request (HTTP ${response.status}${growProviderCodeLabel(code)})`
        : `Grow Live create outcome is uncertain (HTTP ${response.status}${growProviderCodeLabel(code)})`;
      void notifyPaymentFailure({
        customerName: input.fullName,
        customerEmail: input.email,
        customerPhone: normalizedPhone || undefined,
        product: input.product,
        amount: config.sum,
        errorMessage: message,
        stage: "createProcess",
      });
      throw new GrowCreateProcessError(message, safeRejected ? "safe_rejected" : "uncertain");
    }
    return {
      authCode: "",
      processToken: payload!.data!.processToken!,
      url: payload!.data!.url!,
      checkoutMode: "production",
    };
  }

  // The dedicated Plus page is recurring-only. An authorized diagnostic uses
  // the ordinary one-time page while retaining the original product identity
  // in its description, tracking row, and server-side webhook policy.
  const providerProduct = input.diagnosticTest && input.product === "plus" ? "database" : input.product;
  const pageCode = PAGE_CODES[providerProduct];
  const growUserId = GROW_USER_ID;
  if (!safeGrowCredential(pageCode) || !safeGrowCredential(growUserId)) {
    logGrowCreateFailure(input.product, "configuration", "safe_rejected");
    throw new GrowCreateProcessError("The selected Grow payment product is not configured yet", "safe_rejected");
  }
  const sum = input.sum ?? config.sum;
  if (!Number.isFinite(sum) || sum <= 0 || !Number.isSafeInteger(Math.round(sum * 100))) {
    throw new GrowCreateProcessError("Invalid internal payment amount", "safe_rejected");
  }
  if (input.product === NOVEMBER_BUNDLE_PRODUCT) {
    const permittedSum = input.diagnosticTest ? 1 : NOVEMBER_BUNDLE_PRICE;
    if (sum !== permittedSum) {
      throw new GrowCreateProcessError("מחיר חבילת נובמבר אינו תקין", "safe_rejected");
    }
  }

  const params = new URLSearchParams();
  params.append("pageCode", pageCode);
  params.append("userId", growUserId);
  params.append("sum", String(sum));
  params.append("description", config.description);
  const SUCCESS_PATHS: Record<string, string> = {
    guide:        "/thank-you/digital",
    database:     "/thank-you/database",
    course:       "/thank-you/course",
    coaching:     "/thank-you/coaching",
    coaching_mas: "/thank-you/coaching",
    session:      "/thank-you/session",
    personal_matchmaking: "/thank-you/personal-matchmaking",
    bundle_tubav: "/thank-you/bundle",
    bundle_new_year: "/thank-you/new-year-love",
    [NOVEMBER_BUNDLE_PRODUCT]: "/thank-you/november-love",
    match_boost:  "/thank-you/match-boost",
    live_october: "/live/thank-you",
    plus:         "/thank-you/plus",
  };
  const successPath = SUCCESS_PATHS[input.product] || "/thank-you/digital";
  // A TEST1 payment is never product fulfillment. If Grow navigates after an
  // inline payment, return to a neutral tagged URL rather than a real product
  // thank-you page that could imply membership, a Boost, or delivered access.
  const successUrl = new URL(input.diagnosticTest
    ? `${SITE_BASE}/?test_checkout=1`
    : `${SITE_BASE}${successPath}`);
  if (input.product === "database" && input.liveWebhookReference) successUrl.searchParams.set("offer", "live");
  if (input.product === "plus" || input.product === "match_boost") {
    successUrl.searchParams.set("email", input.email);
    if (input.personalToken) successUrl.searchParams.set("token", input.personalToken);
  }
  params.append("successUrl", successUrl.toString());
  params.append("cancelUrl", `${SITE_BASE}`);
  const notifyUrl = new URL(`${SITE_BASE}${input.liveWebhookReference ? "/api/grow/live-webhook" : "/api/grow/webhook"}`);
  if (input.webhookReference) notifyUrl.searchParams.set("boost_ref", input.webhookReference);
  if (input.plusWebhookReference) notifyUrl.searchParams.set("plus_ref", input.plusWebhookReference);
  if (input.liveWebhookReference) notifyUrl.searchParams.set("live_ref", input.liveWebhookReference);
  if (input.recoveryWebhookReference) notifyUrl.searchParams.set("recovery_ref", input.recoveryWebhookReference);
  params.append("notifyUrl", notifyUrl.toString());
  params.append("pageField[fullName]", input.fullName);
  params.append("pageField[email]", input.email);
  if (normalizedPhone) params.append("pageField[phone]", normalizedPhone);

  if (input.diagnosticTest) {
    params.append("paymentNum", "1");
  } else if (config.paymentNum) {
    params.append("paymentNum", String(config.paymentNum));
  } else if (config.maxPaymentNum) {
    params.append("maxPaymentNum", String(config.maxPaymentNum));
  }

  let res: Response;
  let responseText = "";
  try {
    res = await postGrowCreatePayment(GROW_API_URL, params.toString());
  } catch {
    logGrowCreateFailure(input.product, "transport", "uncertain");
    const message = "Grow create outcome is uncertain: network failure";
    void notifyPaymentFailure({
      customerName: input.fullName,
      customerEmail: input.email,
      customerPhone: normalizedPhone || undefined,
      product: input.product,
      amount: sum,
      errorMessage: message,
      stage: "createProcess",
    });
    throw new GrowCreateProcessError(message, "uncertain");
  }

  responseText = await res.text();

  type OneTimeCreatePayload = {
    status?: number | boolean | string;
    data?: { authCode?: string; processToken?: string };
    err?: unknown;
  };
  let json: OneTimeCreatePayload | null = null;
  try {
    json = JSON.parse(responseText) as OneTimeCreatePayload;
  } catch {
    // HTTP success with a non-JSON body can still represent a provider-created
    // process. Never retry it or represent it as a definite rejection.
  }
  const accepted = json?.status === 1 || json?.status === true || json?.status === "1";
  const hasProviderIdentity = safeGrowOpaqueIdentifier(json?.data?.authCode)
    && json?.data?.authCode !== growUserId && json?.data?.authCode !== pageCode
    && (json?.data?.processToken === undefined || safeGrowOpaqueIdentifier(json?.data?.processToken)
      && json?.data?.processToken !== growUserId && json?.data?.processToken !== pageCode);
  const providerRejected = json?.status === 0 || json?.status === false || json?.status === "0";
  const safeRejected = res.status >= 400 && res.status < 500 && providerRejected
    || res.ok && providerRejected;

  if (!res.ok || !json || !accepted || !hasProviderIdentity) {
    const phoneValidationFailure = isGrowPhoneValidationFailure(json);
    const outcome: GrowCreateProcessOutcome = safeRejected ? "safe_rejected" : "uncertain";
    const code = logGrowCreateFailure(input.product, "provider_response",
      phoneValidationFailure ? "safe_rejected" : outcome, res.status, json);
    const message = phoneValidationFailure
      ? PAYMENT_PHONE_INVALID
      : outcome === "safe_rejected"
        ? `Grow rejected the create request (HTTP ${res.status}${growProviderCodeLabel(code)})`
        : `Grow create outcome is uncertain (HTTP ${res.status}${growProviderCodeLabel(code)})`;
    if (!phoneValidationFailure) {
      void notifyPaymentFailure({
        customerName: input.fullName,
        customerEmail: input.email,
        customerPhone: normalizedPhone || undefined,
        product: input.product,
        amount: sum,
        errorMessage: message,
        stage: "createProcess",
      });
    }
    throw new GrowCreateProcessError(message, phoneValidationFailure ? "safe_rejected" : outcome);
  }
  const successfulJson = json;

  console.log("[GrowPayment] createPaymentProcess response", {
    accepted: true,
    hasAuthCode: Boolean(successfulJson.data?.authCode),
    hasProcessToken: Boolean(successfulJson.data?.processToken),
  });

  return {
    authCode: successfulJson.data!.authCode!,
    processToken: successfulJson.data?.processToken,
  };
}

// ─── approveTransaction ───────────────────────────────────────────────────────
// According to Grow docs, approveTransaction must send ALL fields received from
// the server notification (webhook), not just transactionId.
// See: https://grow-il.readme.io/reference/post_api-light-server-1-0-approvetransaction-4
export async function approveTransaction(
  transactionId: string,
  webhookData?: Record<string, any>,
  product?: string
): Promise<boolean> {
  // Even a public duplicate webhook must not induce a provider API call during
  // Grow's security suspension. Existing verified accounting remains intact.
  if (GROW_API_CHECKOUT_SUSPENDED) return false;
  const data = webhookData ?? {};
  const isPlus = product === "plus";
  const growUserId = isPlus
    ? process.env.GROW_PLUS_USER_ID?.trim() || ""
    : GROW_USER_ID;
  const pageCode = isPlus
    ? process.env.GROW_PAGE_CODE_PLUS?.trim() || ""
    : product ? (PAGE_CODES[product] || "") : PROD_PAGE_CODE;
  const approveUrl = isPlus ? GROW_PLUS_APPROVE_URL : GROW_APPROVE_URL;

  // Missing or unknown configuration is not a reason to send an invalid
  // approval, or to use a merchant identifier in place of a payment page.
  if (!safeGrowCredential(pageCode) || !safeGrowCredential(growUserId)) return false;
  if (!/^\d{3,30}$/.test(transactionId) || !data || typeof data !== "object" || Array.isArray(data)) return false;
  if (data.transactionId !== undefined && String(data.transactionId) !== transactionId) return false;
  for (const key of ["transactionToken", "processToken"]) {
    if (data[key] !== undefined && !safeGrowOpaqueIdentifier(data[key])) return false;
  }
  // Only documented scalar fields may be forwarded; arbitrary objects and line
  // breaks must not become provider parameters or leak through transport errors.
  const approvalFields = ["transactionId", "transactionToken", "transactionTypeId", "paymentType", "sum", "firstPaymentSum", "periodicalPaymentSum", "paymentsNum", "allPaymentsNum", "paymentDate", "asmachta", "description", "fullName", "payerPhone", "payerEmail", "cardSuffix", "cardType", "cardTypeCode", "cardBrand", "cardBrandCode", "cardExp", "processId", "processToken"];
  for (const key of approvalFields) {
    const value = data[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string" && typeof value !== "number" || typeof value === "number" && !Number.isFinite(value)
      || String(value).length > 2000 || /[\r\n\x00]/.test(String(value))) return false;
  }

  const params = new URLSearchParams();
  // Required: pageCode and userId
  params.append("pageCode", pageCode);
  params.append("userId", growUserId);

  // Required: transaction identifiers
  params.append("transactionId", String(transactionId));
  if (data.transactionToken)  params.append("transactionToken",  String(data.transactionToken));
  if (data.transactionTypeId) params.append("transactionTypeId", String(data.transactionTypeId));
  if (data.paymentType)       params.append("paymentType",       String(data.paymentType));

  // Required: payment amounts
  if (data.sum !== undefined)                params.append("sum",                  String(data.sum));
  if (data.firstPaymentSum !== undefined)    params.append("firstPaymentSum",      String(data.firstPaymentSum));
  if (data.periodicalPaymentSum !== undefined) params.append("periodicalPaymentSum", String(data.periodicalPaymentSum));
  if (data.paymentsNum !== undefined)        params.append("paymentsNum",          String(data.paymentsNum));
  if (data.allPaymentsNum !== undefined)     params.append("allPaymentsNum",       String(data.allPaymentsNum));
  if (data.paymentDate)                      params.append("paymentDate",          String(data.paymentDate));
  if (data.asmachta !== undefined)           params.append("asmachta",             String(data.asmachta));

  // Required: description and payer info
  if (data.description)  params.append("description",  String(data.description));
  if (data.fullName)     params.append("fullName",     String(data.fullName));
  if (data.payerPhone)   params.append("payerPhone",   String(data.payerPhone));
  if (data.payerEmail)   params.append("payerEmail",   String(data.payerEmail));

  // Required: card info
  if (data.cardSuffix !== undefined)   params.append("cardSuffix",   String(data.cardSuffix));
  if (data.cardType)                   params.append("cardType",     String(data.cardType));
  if (data.cardTypeCode !== undefined) params.append("cardTypeCode", String(data.cardTypeCode));
  if (data.cardBrand)                  params.append("cardBrand",    String(data.cardBrand));
  if (data.cardBrandCode !== undefined) params.append("cardBrandCode", String(data.cardBrandCode));
  if (data.cardExp !== undefined)      params.append("cardExp",      String(data.cardExp));

  // Required: process identifiers
  if (data.processId)    params.append("processId",    String(data.processId));
  if (data.processToken) params.append("processToken", String(data.processToken));

  try {
    const res = await postGrowCreatePayment(approveUrl, params.toString(), 8_000);
    if (!res.ok) return false;
    const json = (await res.json()) as { status?: unknown } | null;
    const acknowledged = json?.status === true || json?.status === 1 || json?.status === "1";
    console.log("[GrowPayment] approval_result", { acknowledged });
    return acknowledged;
  } catch {
    console.error("[GrowPayment] approval_unavailable");
    return false;
  }
}

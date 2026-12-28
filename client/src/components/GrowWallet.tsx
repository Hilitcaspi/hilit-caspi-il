import { isPlusBonusCouponCode } from "@shared/plusWednesdayOffer";
import { LIVE_POST_DATABASE_CODE, LIVE_POST_PLUS_CODE } from "@shared/livePostOffer";
import { boostEntryChannelFromSearch } from "../../../shared/boostEntryChannel";
import { BOOST_NEW_CHECKOUT_ATTEMPT_REQUIRED } from "../../../shared/boostCheckoutRecovery";
import { GROW_API_CHECKOUT_SUSPENDED, GROW_API_SUSPENSION_MESSAGE } from "@shared/growApiSecurity";
/*
 * GrowWallet — Payment component using Grow Wallet SDK
 * ─────────────────────────────────────────────────────────────────────────────
 * Flow:
 * 1. On mount: preloads SDK script in background (fast, ~1s).
 * 2. On click: bounded public init/readiness → createProcess → one SDK render.
 * 3. SDK success only starts exact-process, read-only server reconciliation.
 *    It never proves payment, fulfillment or permission to retry a new process.
 */

import { useState, useCallback, useEffect, useRef, useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Loader2 } from "lucide-react";
import OutageInterestForm from "@/components/OutageInterestForm";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { gaBeginCheckout } from "@/lib/ga";
import { trackInitiateCheckout } from "@/lib/metaPixel";
import { resolveOutageRecoveryPrefill } from "@/lib/outageRecoveryCoupon";
import {
  rememberPersonalMatchmakingCheckoutProof,
  personalMatchmakingQuoteInput,
  personalMatchmakingQuoteKey,
  readPersonalMatchmakingQuote,
  formatPersonalMatchmakingMoney,
  PERSONAL_MATCHMAKING_PRIORITY_TEXT,
  readPersonalMatchmakingResume,
  type PersonalMatchmakingResume,
  type PersonalMatchmakingQuote,
} from "@/lib/personalMatchmakingCheckout";
import { preloadApplePaySDKScript } from "@/lib/applePaySdk";
import { track, trackCheckoutStage } from "@/lib/track";
import { classifyCheckoutErrorReason, type CheckoutReason, type CheckoutStage } from "@shared/checkoutFunnel";
import { isPersonalMatchmakingClickDecemberActive, isPersonalMatchmakingLaunchActive, PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT, PERSONAL_MATCHMAKING_LAUNCH_END_TEXT } from "@shared/personalMatchmakingLaunch";
import {
  isGrowPaymentOutcomeUnknown,
  isGrowPaymentRendererReady,
} from "@/lib/growSdkReadiness";
import { normalizeIsraeliPhone } from "@shared/profileValidation";
import {
  getMetaBrowserIdentifiers,
  rememberPurchaseTrackingToken,
} from "@/lib/purchaseTracking";
import { isExpectedCheckoutRejection } from "@shared/paymentFailureClassification";
import {
  hasCompleteCheckoutPrefill,
  isValidCheckoutEmail,
  isValidCheckoutFullName,
  normalizeCheckoutFullName,
} from "@shared/checkoutIdentity";
import {
  getFirstTouchAcquisition,
  getLastUtmAcquisition,
} from "@/lib/acquisitionTracking";
import {
  acquireCheckoutOwner,
  checkoutAttemptStorageKey,
  completeCheckoutOwner,
  createNextDiagnosticCheckoutAttempt,
  createFreshProductionCheckoutAttempt,
  getOrCreateCheckoutAttemptId,
  isCheckoutAttemptCompleted,
  isCheckoutOwner,
  releaseCheckoutOwner,
  type CheckoutOwnerLease,
} from "@/lib/checkoutSafety";

// ─── Grow SDK config ─────────────────────────────────────────────────────────
const GROW_ENV = "PRODUCTION" as string; // "DEV" for sandbox, "PRODUCTION" for live
const GROW_VERSION = 1;

const PRODUCT_CONFIGS: Record<
  string,
  {
    description: string;
    sum: number;
    paymentNum?: number;
    maxPaymentNum?: number;
  }
> = {
  database: {
    description: "מאגר הרווקים של הילית כספי",
    sum: 299,
    paymentNum: 1,
  },
  guide: {
    description: "מדריך לבחור נכון של הילית כספי",
    sum: 149,
    paymentNum: 1,
  },
  course: { description: "קורס המסע של הילית כספי", sum: 249, paymentNum: 1 },
  coaching: {
    description: "ליווי אישי - תהליך הבנה (8 פגישות) עם הילית כספי",
    sum: 3360,
    maxPaymentNum: 8,
  },
  coaching_mas: {
    description: "ליווי אישי - תהליך המסע (12 פגישות) עם הילית כספי",
    sum: 4800,
    maxPaymentNum: 10,
  },
  personal_matchmaking: {
    description: "קליק אישי - מסלול השידוכים האישי עם הילית כספי",
    sum: 2550,
    maxPaymentNum: 5,
  },
  session: {
    description: "פגישה בודדת עם הילית כספי",
    sum: 500,
    paymentNum: 1,
  },
  bundle_tubav: {
    description: "חבילת טו באב - מאגר + מדריך לבחור נכון",
    sum: 349,
    paymentNum: 1,
  },
  bundle_new_year: {
    description: "חבילת שנה חדשה - מאגר + מדריך לבחור נכון + קורס המסע",
    sum: 399,
    paymentNum: 1,
  },
  bundle_november: {
    description: "חבילת נובמבר - מאגר + הקורס המלא המסע לזוגיות",
    sum: 349,
    paymentNum: 1,
  },
  match_boost: {
    description: "Boost - הצעת התאמה אלגוריתמית",
    sum: 19.9,
    paymentNum: 1,
  },
  live_october: {
    description: "כרטיס ללייב סודות ההתאמה המושלמת 31.10.2026",
    sum: 149,
    paymentNum: 1,
  },
  plus: { description: "Database Plus - מנוי חודשי", sum: 99 },
};

const SITE_BASE = window.location.origin;

// NOTE: createPaymentProcess is handled server-side via tRPC (payment.createProcess)
// This avoids CORS issues and keeps credentials secure on the server.

// Future approved integration: official SDK without a global fetch monkey-patch.
// No SDK is loaded or opened while Grow's security suspension remains active.
const GROW_SDK_URL = "https://cdn.meshulam.co.il/sdk/gs.min.js";

// ─── SDK Script Preloader ─────────────────────────────────────────────────────
// Just loads the script tag — does NOT call init()
let scriptLoadPromise: Promise<void> | null = null;
// Verification hides the global root without asking the SDK to mutate/cancel.
// Restore only roots we hid, once a new checkout legitimately owns the SDK.
const verifiedHiddenWalletRoots = new WeakSet<HTMLElement>();

function isAmbiguousGrowSdkFailure(response: unknown): boolean {
  if (isGrowPaymentOutcomeUnknown(response)) return true;
  try {
    // Native services replace transport/provider details with these generic
    // messages. Neither proves that a token/Bit charge did not happen.
    return /תוצאת התשלום אינה ידועה|חיוב העסקה בביט נכשל|אירעה שגיאה בתהליך/.test(JSON.stringify(response) || "");
  } catch {
    return true;
  }
}

function preloadGrowSDKScript(): Promise<void> {
  if (GROW_API_CHECKOUT_SUSPENDED) return Promise.resolve();
  if (scriptLoadPromise) return scriptLoadPromise;
  scriptLoadPromise = new Promise((resolve, reject) => {
    if (isGrowPaymentRendererReady(window)) {
      resolve();
      return;
    }
    const existing = document.querySelector("script[data-grow-sdk]");
    if (existing) {
      // Already injected — poll until growPayment appears
      let tries = 0;
      const poll = setInterval(() => {
        tries++;
        if (isGrowPaymentRendererReady(window)) {
          clearInterval(poll);
          resolve();
        } else if (tries > 100) {
          clearInterval(poll);
          scriptLoadPromise = null;
          reject(new Error("SDK script load timeout"));
        }
      }, 50);
      return;
    }
    const script = document.createElement("script");
    script.type = "text/javascript";
    script.async = true;
    script.src = GROW_SDK_URL;
    script.setAttribute("data-grow-sdk", "true");
    script.onload = () => {
      let tries = 0;
      const poll = setInterval(() => {
        tries++;
        if (isGrowPaymentRendererReady(window)) {
          clearInterval(poll);
          resolve();
        } else if (tries > 100) {
          clearInterval(poll);
          scriptLoadPromise = null;
          reject(
            new Error("Grow SDK API did not initialize after script load")
          );
        }
      }, 50);
    };
    script.onerror = () => {
      scriptLoadPromise = null; // allow retry
      reject(new Error("Failed to load Grow SDK script"));
    };
    const first = document.getElementsByTagName("script")[0];
    if (first?.parentNode) first.parentNode.insertBefore(script, first);
    else document.head.appendChild(script);
  });
  return scriptLoadPromise;
}

// No private loader globals or undocumented DOM shell gate the official SDK.
const GROW_RUNTIME_TIMEOUT_MS = 35_000;

function boundedGrowOperation<T>(operation: PromiseLike<T> | T, timeoutMs: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    Promise.resolve(operation).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function waitForGrowRuntime(
  timeoutMs = GROW_RUNTIME_TIMEOUT_MS
): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const poll = setInterval(() => {
      if (isGrowPaymentRendererReady(window)) {
        clearInterval(poll);
        resolve();
        return;
      }
      if (Date.now() > deadline) {
        clearInterval(poll);
        reject(
          new Error("Grow payment renderer timeout after " + timeoutMs + "ms")
        );
      }
    }, 100);
  });
}

async function renderGrowPaymentOptions(
  authCode: string,
  logStep: (step: string, detail?: string) => void,
  isCurrentAttempt: () => boolean
): Promise<void> {
  if (!isCurrentAttempt()) return;
  await waitForGrowRuntime();
  if (!isCurrentAttempt()) return;
  const sdk = window.growPayment;
  if (!sdk || !isGrowPaymentRendererReady(window)) {
    throw new Error("מערכת התשלום לא נטענה במלואה. אפשר לרענן את העמוד ולנסות שוב.");
  }
  const root = document.getElementById("Gr0W8-wallet-root");
  if (root && verifiedHiddenWalletRoots.has(root)) {
    root.style.removeProperty("display");
    verifiedHiddenWalletRoots.delete(root);
  }
  // Exactly one public draw. The official contract does not promise the retired
  // loader's root ID, visibility timing, proxy or Worker fallback.
  await boundedGrowOperation(sdk.renderPaymentOptions(authCode), GROW_RUNTIME_TIMEOUT_MS, "Grow payment render timeout");
  logStep("5_renderPaymentOptions_attempt", "attempt=1");
}

// ─── Declare global types ─────────────────────────────────────────────────────
declare global {
  interface Window {
    growPayment?: {
      init: (config: any) => void | Promise<void>;
      renderPaymentOptions: (authCode: string) => void | Promise<void>;
      updateEvents?: (events: any) => void;
    };
  }
}

// ─── Props ────────────────────────────────────────────────────────────────────
export interface GrowConfirmedPayment {
  status: 1;
  serverVerified: true;
  paymentConfirmed: true;
  product: string;
  amountAgorot: number;
  currency: "ILS";
  confirmedAt: number;
  /** Current checkoutStatus proves payment only, not dispatch or retained credit. */
  boostFulfillment?: "unknown";
}

interface GrowWalletProps {
  product:
    | "database"
    | "guide"
    | "course"
    | "coaching"
    | "coaching_mas"
    | "personal_matchmaking"
    | "session"
    | "bundle_tubav"
    | "bundle_new_year"
    | "bundle_november"
    | "match_boost"
    | "plus"
    | "live_october";
  buttonLabel?: string;
  buttonClassName?: string;
  prefillName?: string;
  prefillEmail?: string;
  prefillPhone?: string;
  customerGender?: "female" | "male";
  prefillCoupon?: string;
  onSuccess?: (response: any, appliedCouponCode?: string) => void;
  /** Payment-only callback. In particular, Boost dispatch is not implied. */
  onPaymentConfirmed?: (response: GrowConfirmedPayment, appliedCouponCode?: string) => void;
  onFailure?: (response: any) => void;
  termsPath?: string;
  personalToken?: string;
  /** Campaign intent only. Pricing and entitlements are verified by the server. */
  personalMatchmakingLaunchRequested?: boolean;
  /** Authenticated existing process. This mode can never call createProcess. */
  personalMatchmakingResume?: PersonalMatchmakingResume;
  /** Unpredictable draft bearer proof; only the server may authorize its use. */
  registrationResumeToken?: string;
  boostMatchId?: number;
  showCoupon?: boolean;
  /** Campaign checkout can keep the entered identity visible instead of collapsing the form. */
  keepDetailsVisible?: boolean;
  onFreeAccessCode?: (
    code: string,
    email: string
  ) => Promise<{ valid: boolean; error?: string }>;
  plusConsents?: {
    renewalAccepted: boolean;
    termsAccepted: boolean;
    boostAccepted: boolean;
  };
}

type CheckoutCallbacks = Pick<GrowWalletProps, "onSuccess" | "onPaymentConfirmed" | "onFailure">;
type CouponApplyOutcome = "applied" | "free_access" | "invalid" | "error";

function isDefinitivePreProviderValidationRejection(error: any): boolean {
  // The router exposes this exact marker only when creation was safely rejected.
  // Transport text merely containing it is not proof. Generic business rejections
  // are not proof either: they include already-open/processing checkouts.
  if (error?.message === "PAYMENT_PHONE_INVALID") return true;
  // tRPC schema issues run before the mutation/reservation/provider. Require the
  // structured envelope and editable-field issues, not generic BAD_REQUEST text.
  if (error?.data?.code !== "BAD_REQUEST" || error?.data?.path !== "payment.createProcess") return false;
  try {
    const issues: unknown = JSON.parse(error.message);
    return Array.isArray(issues) && issues.length > 0 && issues.every(issue =>
      typeof issue?.code === "string" && Array.isArray(issue.path) &&
      issue.path.length === 1 && ["fullName", "email", "phone", "couponCode"].includes(issue.path[0])
    );
  } catch {
    return false;
  }
}

interface LocalCheckoutAttempt {
  attemptId: string;
  storageKey: string;
  fullName: string;
  email: string;
  phone: string;
  couponCode?: string;
  personalMatchmakingQuote?: PersonalMatchmakingQuote;
  personalMatchmakingQuoteKey?: string;
  personalToken?: string;
  callbacks: CheckoutCallbacks;
  lease?: CheckoutOwnerLease;
  authCode?: string;
  processCreated?: boolean;
  processToken?: string | null;
  outcomeUnknown?: boolean;
  purchaseTrackingToken?: string;
  reconciling?: boolean;
  checkStatus?: () => Promise<void>;
  statusToastId?: string | number;
  terminal: boolean;
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function GrowWallet({
  product,
  buttonLabel = "לרכישה",
  buttonClassName = "",
  prefillName,
  prefillEmail,
  prefillPhone,
  customerGender,
  prefillCoupon: suppliedPrefillCoupon,
  onSuccess,
  onPaymentConfirmed,
  onFailure,
  termsPath,
  personalToken,
  personalMatchmakingLaunchRequested = false,
  personalMatchmakingResume,
  registrationResumeToken,
  boostMatchId,
  showCoupon = true,
  keepDetailsVisible = false,
  onFreeAccessCode,
  plusConsents,
}: GrowWalletProps) {
  const prefillCoupon = resolveOutageRecoveryPrefill({
    search: window.location.search,
    prefillCoupon: suppliedPrefillCoupon,
    isResume: Boolean(personalMatchmakingResume || registrationResumeToken),
  });
  const [name, setName] = useState(prefillName || "");
  const [email, setEmail] = useState(prefillEmail || "");
  const [phone, setPhone] = useState(prefillPhone || "");
  // Preparation is a short, pre-overlay spinner. A visible Grow overlay has its
  // own state so the form is frozen without pretending the page is still loading.
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const [paymentStatusAmbiguous, setPaymentStatusAmbiguous] = useState(false);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [paymentCompleted, setPaymentCompleted] = useState(false);
  const [boostRecoveryAvailable, setBoostRecoveryAvailable] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const instanceId = useId();
  const [couponCode, setCouponCode] = useState(prefillCoupon || "");
  const [couponApplied, setCouponApplied] = useState<{
    code: string;
    discountPercent?: number;
    discountAmount?: number;
    fixedPrice?: number;
  } | null>(null);
  const [couponError, setCouponError] = useState("");
  const [couponLoading, setCouponLoading] = useState(false);
  const [matchmakingQuote, setMatchmakingQuote] = useState<{ key: string; generation: number; quote: PersonalMatchmakingQuote } | null>(null);
  const [matchmakingQuoteLoading, setMatchmakingQuoteLoading] = useState(false);
  const [matchmakingQuoteError, setMatchmakingQuoteError] = useState("");
  const [matchmakingLaunchDeclined, setMatchmakingLaunchDeclined] = useState(false);

  const validateCouponMutation = trpc.coupons.validate.useMutation();
  const saveLeadMutation = trpc.coupons.saveLead.useMutation();
  const createProcessMutation = trpc.payment.createProcess.useMutation();
  const reportFailureMutation = trpc.payment.reportFailure.useMutation();
  const utils = trpc.useUtils();
  const mountedRef = useRef(true);
  const autoCouponKeyRef = useRef("");
  const activeCheckoutCouponRef = useRef<string | undefined>(undefined);
  const checkoutLockRef = useRef(false);
  const checkoutAttemptRef = useRef<LocalCheckoutAttempt | null>(null);
  const identityTouchedRef = useRef({ name: false, email: false, phone: false });
  const customerInputFrozen = walletLoading || walletOpen || paymentStatusAmbiguous || paymentCompleted ||
    (product === "personal_matchmaking" && Boolean(checkoutAttemptRef.current?.processCreated));
  const customerIdentityFrozen = customerInputFrozen || Boolean(personalMatchmakingResume);
  const quoteRequestRef = useRef<{ key: string; generation: number; promise: Promise<CouponApplyOutcome> } | null>(null);
  const quoteGenerationRef = useRef(0);
  const quoteInput = personalMatchmakingQuoteInput({ email, personalToken, couponCode, launchRequested: personalMatchmakingLaunchRequested && !matchmakingLaunchDeclined });
  const quoteKey = personalMatchmakingQuoteKey(quoteInput);
  const latestQuoteKeyRef = useRef(quoteKey);
  latestQuoteKeyRef.current = quoteKey;
  // An already-created provider process retains its original server price.
  // Quote expiry forbids a new process, not displaying/reopening that same one.
  const boundQuote = checkoutAttemptRef.current?.processCreated && checkoutAttemptRef.current.personalMatchmakingQuoteKey === quoteKey
    ? checkoutAttemptRef.current.personalMatchmakingQuote : undefined;
  const currentMatchmakingQuote = boundQuote || personalMatchmakingResume?.quote || (matchmakingQuote?.key === quoteKey
    ? readPersonalMatchmakingQuote(matchmakingQuote.quote) : undefined);

  // Recognize server-priced MATCH upgrades from the quote, including immutable
  // resumed processes. A zero-discount legacy quote must never claim the new 10%.
  const currentQuoteCoupon = (boundQuote ? checkoutAttemptRef.current?.couponCode : personalMatchmakingResume?.couponCode) ?? quoteInput.couponCode;
  const isSessionUpgradeQuote = Boolean(currentMatchmakingQuote && !currentMatchmakingQuote.launchActive &&
    ["MATCH500", "MATCH800"].includes(currentQuoteCoupon || "") &&
    [50000, 80000].includes(currentMatchmakingQuote.databaseCreditAgorot));
  const isOutageRecoveryQuote = Boolean(currentMatchmakingQuote && !currentMatchmakingQuote.launchActive && ["LOVE20", "LOVE299"].includes(currentQuoteCoupon || ""));
  const isOutageRecoveryCoupon = ["LOVE20", "LOVE299"].includes(quoteInput.couponCode || "");
  const isSessionUpgradeCoupon = ["MATCH500", "MATCH800"].includes(quoteInput.couponCode || "");
  const isClickDecemberCoupon = quoteInput.couponCode === "CLICK10" && isPersonalMatchmakingClickDecemberActive();
  const isClickDecemberQuote = Boolean(currentMatchmakingQuote && !currentMatchmakingQuote.launchActive &&
    currentMatchmakingQuote.databaseCreditAgorot === 0 && currentMatchmakingQuote.launchDiscountAgorot === 25500 && currentMatchmakingQuote.amountAgorot === 229500);

  const invalidateMatchmakingQuote = () => {
    if (product !== "personal_matchmaking") return;
    quoteGenerationRef.current += 1;
    quoteRequestRef.current = null;
    pendingPayAfterCouponRef.current = false;
    setMatchmakingQuote(null);
    setMatchmakingQuoteLoading(false);
    setMatchmakingQuoteError("");
  };

  const requestMatchmakingQuote = (): Promise<CouponApplyOutcome> => {
    if (GROW_API_CHECKOUT_SUSPENDED) return Promise.resolve("invalid");
    if (product !== "personal_matchmaking" || customerInputFrozen || checkoutLockRef.current) return Promise.resolve("invalid");
    if (!isValidCheckoutEmail(quoteInput.email)) {
      setMatchmakingQuoteError("כדי לבדוק את המחיר וההטבות, יש להזין כתובת אימייל תקינה.");
      return Promise.resolve("invalid");
    }
    const inFlight = quoteRequestRef.current;
    if (inFlight?.key === quoteKey && inFlight.generation === quoteGenerationRef.current) return inFlight.promise;
    const generation = ++quoteGenerationRef.current;
    setMatchmakingQuote(null);
    setMatchmakingQuoteLoading(true);
    setMatchmakingQuoteError("");
    const promise = (async (): Promise<CouponApplyOutcome> => {
      try {
        const result = await utils.client.personalMatchmaking.quote.mutate(quoteInput);
        if (!mountedRef.current || generation !== quoteGenerationRef.current || latestQuoteKeyRef.current !== quoteKey) return "invalid";
        const quote = readPersonalMatchmakingQuote(result);
        if (!quote) throw new Error("הצעת המחיר אינה זמינה או שפג תוקפה. יש לבדוק שוב לפני התשלום.");
        setMatchmakingQuote({ key: quoteKey, generation, quote });
        return quote.requiresIdentityVerification ? "invalid" : "applied";
      } catch (error: unknown) {
        if (mountedRef.current && generation === quoteGenerationRef.current && latestQuoteKeyRef.current === quoteKey) {
          setMatchmakingQuoteError(error instanceof Error ? error.message : "לא ניתן לאמת כרגע את המחיר וההטבות. אפשר לבדוק שוב.");
        }
        return "error";
      } finally {
        if (mountedRef.current && generation === quoteGenerationRef.current) {
          quoteRequestRef.current = null;
          setMatchmakingQuoteLoading(false);
        }
      }
    })();
    quoteRequestRef.current = { key: quoteKey, generation, promise };
    return promise;
  };

  useEffect(() => {
    if (GROW_API_CHECKOUT_SUSPENDED) return;
    if (product !== "personal_matchmaking" || personalMatchmakingResume || customerInputFrozen) return;
    invalidateMatchmakingQuote();
    if (!isValidCheckoutEmail(quoteInput.email)) return;
    const timer = setTimeout(() => { void requestMatchmakingQuote(); }, 300);
    return () => clearTimeout(timer);
  }, [product, quoteKey, customerInputFrozen]);

  useEffect(() => {
    if (product !== "personal_matchmaking" || personalMatchmakingResume || !currentMatchmakingQuote || customerInputFrozen) return;
    const timer = setTimeout(() => {
      invalidateMatchmakingQuote();
      setMatchmakingQuoteError("תוקף הצעת המחיר הסתיים. יש לבדוק מחדש את המחיר וההטבות.");
    }, Math.min(currentMatchmakingQuote.expiresAt - Date.now(), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [product, matchmakingQuote, customerInputFrozen]);

  // A saved registration draft can arrive after the wallet has mounted. Keep a
  // pristine wallet synchronized with it, but never overwrite a user's edit or
  // mutate an identity once it has been used for a checkout attempt.
  useEffect(() => {
    if (checkoutAttemptRef.current || checkoutLockRef.current || customerInputFrozen) return;
    if (!identityTouchedRef.current.name && prefillName !== undefined) setName(prefillName || "");
    if (!identityTouchedRef.current.email && prefillEmail !== undefined) setEmail(prefillEmail || "");
    if (!identityTouchedRef.current.phone && prefillPhone !== undefined) setPhone(prefillPhone || "");
  }, [prefillName, prefillEmail, prefillPhone, customerInputFrozen]);

  // The landing offer can arrive after mount, before an email is entered.
  // Show the code only: the dedicated server quote must still verify it.
  useEffect(() => {
    if (product !== "personal_matchmaking" || checkoutAttemptRef.current ||
        checkoutLockRef.current || customerInputFrozen) return;
    const requestedCode = prefillCoupon?.trim().toUpperCase();
    if (requestedCode) setCouponCode(requestedCode);
  }, [prefillCoupon, product, customerInputFrozen]);

  useEffect(() => {
    // A late landing-offer click must not change an in-flight personal checkout.
    // Personal matchmaking uses only its dedicated server quote, never coupons.validate.
    if (GROW_API_CHECKOUT_SUSPENDED) return;
    if (product === "personal_matchmaking") return;
    const requestedCode = prefillCoupon?.trim().toUpperCase();
    const normalizedEmail = email.trim().toLowerCase();
    if (!requestedCode || !normalizedEmail) return;
    const attemptKey = `${requestedCode}:${product}:${normalizedEmail}`;
    if (autoCouponKeyRef.current === attemptKey) return;
    autoCouponKeyRef.current = attemptKey;
    setCouponCode(requestedCode);
    setCouponError("");
    validateCouponMutation
      .mutateAsync({
        code: requestedCode,
        product,
        email: normalizedEmail,
        personalToken,
      })
      .then(result => {
        if (result.valid) {
          setCouponApplied({
            code: result.code,
            discountPercent: result.discountPercent,
            discountAmount: result.discountAmount,
            fixedPrice: result.fixedPrice,
          });
        } else {
          setCouponError((result as any).error || "קוד קופון לא תקין");
        }
      })
      .catch(() =>
        setCouponError("לא ניתן היה לאמת את ההטבה. אפשר לנסות שוב.")
      );
  }, [prefillCoupon, email, product]);

  // Track processToken from createProcess so we can include it in failure reports
  const lastProcessTokenRef = useRef<string | null>(null);

  // Server-side step logger for debugging payment flow on mobile
  const logStepMutation = trpc.payment.logStep.useMutation();

  // One in-flight validation per typed code: a blur and a pay click share it.
  const couponValidationRef = useRef<{ code: string; promise: Promise<CouponApplyOutcome> } | null>(null);
  // Set when the pay click validated a typed code; payment continues once it is applied.
  const pendingPayAfterCouponRef = useRef(false);
  const couponInputId = `gw-coupon-${instanceId}`;

  const handleApplyCoupon = (): Promise<CouponApplyOutcome> => {
    if (GROW_API_CHECKOUT_SUSPENDED) return Promise.resolve("invalid");
    if (product === "personal_matchmaking") return requestMatchmakingQuote();
    const normalizedCode = couponCode.trim();
    if (!normalizedCode) return Promise.resolve("invalid");
    const inFlight = couponValidationRef.current;
    if (inFlight && inFlight.code === normalizedCode.toUpperCase()) return inFlight.promise;
    const promise = applyCouponCode(normalizedCode);
    couponValidationRef.current = { code: normalizedCode.toUpperCase(), promise };
    void promise.finally(() => {
      if (couponValidationRef.current?.promise === promise) couponValidationRef.current = null;
    });
    return promise;
  };

  const applyCouponCode = async (normalizedCode: string): Promise<CouponApplyOutcome> => {
    if (GROW_API_CHECKOUT_SUSPENDED) return "invalid";
    setCouponError("");
    setCouponLoading(true);
    try {
      const result = await validateCouponMutation.mutateAsync({
        code: normalizedCode,
        product,
        email: email.trim() || undefined,
        personalToken,
      });
      if (result.valid) {
        setCouponApplied({
          code: result.code,
          discountPercent: result.discountPercent,
          discountAmount: result.discountAmount,
          fixedPrice: result.fixedPrice,
        });
        const label =
          result.code === "PLUSGIFT"
            ? "בוסט נוסף במתנה לאחר הצטרפות ראשונה ל־Plus; המחיר נשאר 99 ₪ לחודש"
            : isPlusBonusCouponCode(result.code)
              ? "3 הצעות ידניות במחזור הראשון; המחיר נשאר 99 ₪"
              : result.fixedPrice
                ? `מחיר מיוחד: ₪${result.fixedPrice}`
                : result.discountPercent
                  ? `${result.discountPercent}% הנחה`
                  : result.discountAmount
                    ? `₪${result.discountAmount} הנחה`
                    : "כרטיס ללייב במתנה";
        toast.success(`קוד הוחל! ${label}`);
        return "applied";
      } else if (product === "database" && onFreeAccessCode) {
        const freeAccess = await onFreeAccessCode(normalizedCode, email.trim());
        if (!freeAccess.valid) {
          setCouponError(
            freeAccess.error || (result as any).error || "קוד לא תקין"
          );
          return "invalid";
        }
        return "free_access";
      } else {
        setCouponError((result as any).error || "קוד קופון לא תקין");
        return "invalid";
      }
    } catch {
      setCouponError("שגיאה בבדיקת הקופון. אפשר לנסות שוב.");
      return "error";
    } finally {
      setCouponLoading(false);
    }
  };

  // Keep latest callbacks in ref so they don't stale-close
  const callbacksRef = useRef({ onSuccess, onPaymentConfirmed, onFailure });
  useEffect(() => {
    callbacksRef.current = { onSuccess, onPaymentConfirmed, onFailure };
  }, [onSuccess, onPaymentConfirmed, onFailure]);

  // Preload SDK script on mount (background, no init yet)
  useEffect(() => {
    if (GROW_API_CHECKOUT_SUSPENDED) return;
    preloadGrowSDKScript().catch(err => {
      console.warn("[GrowWallet] Script preload failed:", err);
    });
  }, [product]);

  // Hosted Plus has no embedded wallet; TEST1 still uses the one-time SDK flow.
  useEffect(() => {
    if (GROW_API_CHECKOUT_SUSPENDED) return;
    if (product !== "plus" || prefillCoupon?.trim().toUpperCase() === "TEST1" ||
        couponApplied?.code === "TEST1" || couponCode.trim().toUpperCase() === "TEST1") {
      void preloadApplePaySDKScript().catch(() => {});
    }
  }, [product, prefillCoupon, couponApplied?.code, couponCode]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const attempt = checkoutAttemptRef.current;
      if (attempt?.lease) releaseCheckoutOwner(attempt.lease);
    };
  }, []);

  const handlePay = useCallback(async () => {
    if (GROW_API_CHECKOUT_SUSPENDED) {
      toast.message(GROW_API_SUSPENSION_MESSAGE);
      return;
    }
    // This ref is intentionally set before the first await. React state alone
    // cannot prevent two click handlers from entering in the same event turn.
    if (checkoutLockRef.current || checkoutAttemptRef.current?.outcomeUnknown ||
        (checkoutAttemptRef.current?.processCreated && !checkoutAttemptRef.current.authCode) ||
        paymentCompleted || paymentStatusAmbiguous) return;

    const fullName = normalizeCheckoutFullName(name);
    const userEmail = email.trim();
    const userPhone = normalizeIsraeliPhone(phone);
    const isDiagnosticCheckout =
      prefillCoupon?.trim().toUpperCase() === "TEST1" ||
      couponApplied?.code === "TEST1" ||
      couponCode.trim().toUpperCase() === "TEST1";
    // Anonymous funnel diagnostics only; TEST1 owner checks are excluded.
    const stage = (value: CheckoutStage, reason: CheckoutReason | "-" = "-") => {
      if (isDiagnosticCheckout) return;
      try { trackCheckoutStage(product, value, reason); } catch {}
    };

    if (!isValidCheckoutFullName(fullName)) {
      stage("validation_error", "name");
      toast.error("שם מלא נדרש — יש להזין שם פרטי ושם משפחה.");
      return;
    }
    if (!isValidCheckoutEmail(userEmail)) {
      stage("validation_error", "email");
      toast.error("אימייל לא תקין — יש להזין כתובת אימייל תקינה.");
      return;
    }
    if (!userPhone) {
      stage("validation_error", "phone");
      toast.error(
        "מספר הטלפון אינו תקין. יש להזין מספר ישראלי מלא, לדוגמה 050-0000000."
      );
      return;
    }
    if (name !== fullName) setName(fullName);
    if (phone !== userPhone) setPhone(userPhone);
    if (!ageConfirmed) {
      stage("validation_error", "age");
      toast.error(product === "personal_matchmaking" ? "יש לאשר שהגיל הוא 18 ומעלה." : "יש לאשר שאתה/את בן/בת 18 ומעלה.");
      return;
    }
    if (termsPath && !termsAccepted) {
      stage("validation_error", "terms");
      toast.error("יש לאשר את התקנון לפני התשלום.");
      return;
    }
    // A database gift-page visitor must never pay for a plain database order
    // just because the automatic LIVE coupon validation is still pending.
    if (
      (prefillCoupon?.trim().toUpperCase() === "TEST1" ||
       (product === "database" && ["LIVE", LIVE_POST_DATABASE_CODE].includes(prefillCoupon?.trim().toUpperCase() || ""))) &&
      couponApplied?.code !== prefillCoupon?.trim().toUpperCase()
    ) {
      stage("validation_error", "coupon_pending");
      toast.error(
        "ממתינים לאימות קוד ההטבה. אין לבצע תשלום בלי שהקוד מופיע בקופה."
      );
      return;
    }
    if (product === "personal_matchmaking") {
      const prior = checkoutAttemptRef.current;
      if (prior?.personalMatchmakingQuoteKey && prior.personalMatchmakingQuoteKey !== quoteKey &&
          (prior.processCreated || prior.authCode || prior.processToken)) {
        toast.error("כבר נפתח תהליך תשלום לפרטים הקודמים. יש לבדוק את אותו תהליך לפני כל שינוי.");
        return;
      }
      // A closed wallet reopens its exact immutable process, even after quote expiry.
      // No process exists yet: require a current, displayed, authenticated quote.
      if (!prior?.authCode && !personalMatchmakingResume) {
        if (currentMatchmakingQuote && matchmakingQuote?.generation !== quoteGenerationRef.current) {
          // Input handlers invalidate this ref synchronously, before React can
          // commit the disabled state or replace an old click handler closure.
          toast.error("הפרטים השתנו. יש לבדוק מחדש את המחיר וההטבות לפני התשלום.");
          return;
        }
        if (!currentMatchmakingQuote) {
          const outcome = await requestMatchmakingQuote();
          if (outcome === "applied") toast.message("המחיר וההטבות נבדקו. יש לעיין בסיכום וללחוץ שוב כדי להמשיך לתשלום.");
          return;
        }
        if (currentMatchmakingQuote.requiresIdentityVerification) {
          toast.error("לא התקבלה הצעת מחיר תקפה. יש לבדוק מחדש את המחיר וההטבה לפני המשך התשלום.");
          return;
        }
      }
    }
    if (
      product !== "personal_matchmaking" &&
      showCoupon &&
      couponCode.trim() &&
      couponApplied?.code !== couponCode.trim().toUpperCase()
    ) {
      // A typed code that was never applied: validate it now instead of
      // blocking. Payment continues automatically once the code is applied.
      const outcome = await handleApplyCoupon();
      if (outcome === "applied") {
        pendingPayAfterCouponRef.current = true;
        return;
      }
      if (outcome === "free_access") return;
      stage("validation_error", "coupon_unverified");
      try {
        const field = document.getElementById(couponInputId);
        field?.scrollIntoView?.({ behavior: "smooth", block: "center" });
        (field as HTMLInputElement | null)?.focus?.();
      } catch {}
      toast.error(
        "קוד ההנחה שהוזן לא הופעל. אפשר לתקן אותו, או למחוק אותו ולהמשיך במחיר הרגיל."
      );
      return;
    }

    const storageKey = checkoutAttemptStorageKey({
      product,
      email: userEmail,
      boostMatchId,
    });
    let attempt = checkoutAttemptRef.current;
    if (attempt && attempt.storageKey !== storageKey &&
        (attempt.processCreated || attempt.authCode || attempt.processToken || attempt.purchaseTrackingToken)) {
      // Editing an email after closing a wallet must not discard an open process.
      toast.error("כבר נפתח תהליך תשלום לפרטים הקודמים. אין לפתוח תשלום נוסף לפני בדיקה.");
      return;
    }
    if (!attempt || attempt.storageKey !== storageKey || attempt.terminal) {
      attempt = {
        attemptId: personalMatchmakingResume?.attemptId || getOrCreateCheckoutAttemptId({
          product,
          email: userEmail,
          boostMatchId,
        }),
        storageKey,
        fullName,
        email: userEmail,
        phone: userPhone,
        couponCode: product === "personal_matchmaking" ? quoteInput.couponCode : couponApplied?.code,
        personalMatchmakingQuote: product === "personal_matchmaking" ? currentMatchmakingQuote : undefined,
        personalMatchmakingQuoteKey: product === "personal_matchmaking" ? quoteKey : undefined,
        personalToken,
        // Snapshot callbacks with the identity. A later render must not make a
        // delayed SDK callback act on a different customer or component.
        callbacks: { ...callbacksRef.current },
        terminal: false,
      };
      checkoutAttemptRef.current = attempt;
      if (personalMatchmakingResume && product === "personal_matchmaking") {
        // Only an authenticated server snapshot seeds this attempt. A later
        // SELECT below rechecks ownership and payment before every wallet draw.
        attempt.authCode = personalMatchmakingResume.authCode;
        attempt.processToken = personalMatchmakingResume.processToken;
        attempt.purchaseTrackingToken = personalMatchmakingResume.purchaseTrackingToken;
        attempt.processCreated = true;
      }
    }
    if (product === "personal_matchmaking" && !attempt.processCreated && !attempt.authCode && !attempt.processToken) {
      // Before provider creation, replace a stale input/quote snapshot while
      // preserving the existing idempotency key. After creation it is immutable.
      attempt.fullName = fullName;
      attempt.email = userEmail;
      attempt.phone = userPhone;
      attempt.couponCode = quoteInput.couponCode;
      attempt.personalToken = personalToken;
      attempt.personalMatchmakingQuote = currentMatchmakingQuote;
      attempt.personalMatchmakingQuoteKey = quoteKey;
      attempt.callbacks = { ...callbacksRef.current };
    }

    if (isCheckoutAttemptCompleted(attempt.attemptId)) {
      attempt.terminal = true;
      checkoutLockRef.current = true;
      setPaymentCompleted(true);
      toast.message("תהליך התשלום הזה כבר הושלם. התשלום מאומת מול השרת לאחר קבלת אישור מתאים.");
      return;
    }

    checkoutLockRef.current = true;
    const lease = acquireCheckoutOwner(attempt.attemptId, instanceId);
    if (!lease) {
      checkoutLockRef.current = false;
      toast.error(
        "תהליך תשלום כבר פתוח בעמוד זה. אפשר לסיים או לסגור אותו לפני פתיחה נוספת."
      );
      return;
    }
    attempt.lease = lease;
    setWalletLoading(true);
    setWalletOpen(false);
    setPaymentStatusAmbiguous(false);

    const isCurrentAttempt = () => mountedRef.current &&
      checkoutAttemptRef.current === attempt &&
      !attempt.terminal &&
      !attempt.outcomeUnknown &&
      isCheckoutOwner(lease);
    const releaseRecoverableAttempt = (ambiguous = false) => {
      if (!isCurrentAttempt()) return;
      // React may not have committed the disabled button yet. Keep the unknown
      // outcome sticky in the attempt ref as well as the visible UI state.
      if (ambiguous) attempt.outcomeUnknown = true;
      releaseCheckoutOwner(lease);
      attempt.lease = undefined;
      checkoutLockRef.current = false;
      setWalletLoading(false);
      setWalletOpen(false);
      setPaymentStatusAmbiguous(ambiguous);
    };
    const logStep = (step: string, detail?: string) => {
      try {
        logStepMutation.mutate({
          product,
          step,
          detail: detail || "",
          email: attempt.email,
        });
      } catch {}
    };
    const reportSdkFailure = (response: any) => {
      const fullRaw = JSON.stringify(response)?.slice(0, 500) || "(empty)";
      const errMsg =
        typeof response === "string"
          ? response
          : response?.message
            ? `${response.message}${response.status !== undefined ? ` (קוד: ${response.status})` : ""}`
            : fullRaw.slice(0, 200);
      reportFailureMutation.mutate({
        customerName: attempt.fullName,
        customerEmail: attempt.email,
        customerPhone: attempt.phone,
        product,
        errorMessage: `${errMsg} | RAW: ${fullRaw}`,
        stage: "sdk_failure",
        processToken:
          attempt.processToken || lastProcessTokenRef.current || undefined,
      });
    };

    // This is a bounded, SELECT-only reconciliation, never a payment retry.
    // The proof stays on this immutable attempt, not the shared analytics token.
    const reconcilePayment = async () => {
      const stillThisAttempt = () => mountedRef.current &&
        checkoutAttemptRef.current === attempt && !attempt.terminal;
      if (attempt.reconciling || attempt.terminal || !attempt.outcomeUnknown ||
          attempt.couponCode === "TEST1") return;
      if (!attempt.purchaseTrackingToken || !attempt.processToken) return;
      if (!stillThisAttempt()) return;
      attempt.reconciling = true;
      setCheckingPayment(true);
      const deadline = Date.now() + 60_000;
      try {
        for (let check = 0; check < 30 && Date.now() < deadline && stillThisAttempt(); check++) {
          try {
            const result = await boundedGrowOperation(utils.client.payment.checkoutStatus.query({
              trackingToken: attempt.purchaseTrackingToken,
              processToken: attempt.processToken,
              expectedProduct: product,
            }), Math.min(5000, deadline - Date.now()), "Checkout status timeout");
            if (!stillThisAttempt()) return;
            if (result?.status === "confirmed" && result.product === product &&
                result.currency === "ILS" && Number.isSafeInteger(result.amountAgorot) &&
                result.amountAgorot > 0 && Number.isSafeInteger(result.confirmedAt) &&
                result.confirmedAt > 0 && result.confirmedAt <= Date.now()) {
              // Never steal the global SDK or close another widget's overlay.
              const confirmationLease = isCheckoutOwner(attempt.lease)
                ? attempt.lease
                : acquireCheckoutOwner(attempt.attemptId, instanceId);
              if (!confirmationLease) return;
              attempt.terminal = true;
              attempt.outcomeUnknown = false;
              const root = document.getElementById("Gr0W8-wallet-root");
              if (root?.style) {
                verifiedHiddenWalletRoots.add(root);
                root.style.display = "none";
              }
              completeCheckoutOwner(confirmationLease);
              attempt.lease = undefined;
              checkoutLockRef.current = true;
              setWalletLoading(false);
              setWalletOpen(false);
              setPaymentStatusAmbiguous(false);
              setCheckingPayment(false);
              setPaymentCompleted(true);
              if (attempt.statusToastId !== undefined) toast.dismiss(attempt.statusToastId);
              const confirmed: GrowConfirmedPayment = { status: 1, serverVerified: true,
                paymentConfirmed: true, product: result.product, amountAgorot: result.amountAgorot,
                currency: result.currency, confirmedAt: result.confirmedAt,
                ...(product === "match_boost" ? { boostFulfillment: "unknown" as const } : {}) };
              toast.success(product === "match_boost"
                ? "התשלום אושר. מצב שליחת ה־Boost או שמירת הקרדיט עדיין דורש בדיקה באזור האישי."
                : "התשלום אושר! הרכישה הושלמה בהצלחה.");
              attempt.callbacks.onPaymentConfirmed?.(confirmed, attempt.couponCode);
              // Both callbacks confirm payment only. Consumers must not infer
              // Boost delivery/retained credit from the payment-only status API.
              attempt.callbacks.onSuccess?.(confirmed, attempt.couponCode);
              return;
            }
            // Invalid/review/unavailable are not proof of an unpaid purchase.
            if (!result || result.status !== "pending") return;
          } catch {
            // A connection failure never clears the unknown outcome or auth.
          }
          if (check < 29 && Date.now() < deadline && stillThisAttempt()) {
            await new Promise(resolve => setTimeout(resolve, Math.min(2000, deadline - Date.now())));
          }
        }
      } finally {
        attempt.reconciling = false;
        if (stillThisAttempt()) setCheckingPayment(false);
      }
    };
    attempt.checkStatus = reconcilePayment;

    // Only failures from the server-side process creation step are critical
    // createProcess incidents. SDK boot/render failures are recoverable client
    // failures and must not trigger the operational createProcess SMS alert.
    let failureStage: "createProcess" | "sdk_failure" =
      product === "plus" ? "createProcess" : "sdk_failure";

    let applePayReady = Promise.resolve();
    try {
      if (personalMatchmakingResume) {
        if (product !== "personal_matchmaking") throw new Error("קישור ההמשך תקף לקליק אישי בלבד.");
        const fresh = readPersonalMatchmakingResume(await utils.client.personalMatchmaking.resumeCheckout.query({
          trackingToken: personalMatchmakingResume.purchaseTrackingToken,
          processToken: personalMatchmakingResume.processToken,
          expectedProduct: "personal_matchmaking",
        }));
        if (!isCurrentAttempt()) return;
        if (!fresh || fresh.processToken !== attempt.processToken || fresh.authCode !== attempt.authCode ||
            fresh.attemptId !== attempt.attemptId || fresh.purchaseTrackingToken !== attempt.purchaseTrackingToken ||
            fresh.email !== attempt.email || fresh.fullName !== attempt.fullName || fresh.phone !== attempt.phone ||
            fresh.quote.amountAgorot !== attempt.personalMatchmakingQuote?.amountAgorot ||
            fresh.quote.proposalTarget !== attempt.personalMatchmakingQuote?.proposalTarget) {
          throw new Error("לא ניתן לאמת את תהליך התשלום המקורי. אין לפתוח תשלום נוסף; אפשר לפנות לתמיכה.");
        }
        rememberPersonalMatchmakingCheckoutProof({ trackingToken: fresh.purchaseTrackingToken, processToken: fresh.processToken });
        rememberPurchaseTrackingToken(fresh.purchaseTrackingToken);
        lastProcessTokenRef.current = fresh.processToken;
      }
      // Plus returns a hosted recurring-payment URL, so it must not depend on
      // the regular Grow wallet SDK. An authorized TEST1 Plus checkout is a
      // one-time diagnostic wallet, and therefore still initializes the SDK.
      if (product !== "plus" || attempt.couponCode === "TEST1") {
        // Start before native boot: the shared loader's total 5s timeout runs
        // concurrently, never an additional 5s wait after native readiness.
        // Apple is optional; failure/hang must not block card checkout or alert.
        applePayReady = preloadApplePaySDKScript().catch(() => {});
        logStep("1_script_load_start");
        await boundedGrowOperation(preloadGrowSDKScript(), 10_000, "Grow SDK script load timeout");
        if (!isCurrentAttempt()) return;
        if (!window.growPayment)
          throw new Error("Grow SDK not available after script load");
        logStep("1_script_load_done");

        logStep("2_init_start");
        await boundedGrowOperation(window.growPayment.init({
          environment: GROW_ENV,
          version: GROW_VERSION,
          events: {
            onSuccess: (r: any) => {
              if (!mountedRef.current || checkoutAttemptRef.current !== attempt || attempt.terminal) return;
              // Public onSuccess is an untrusted browser hint, including a
              // plausible confirmation number. It must never terminalize or
              // feed a purchase measurement/fulfillment callback directly.
              if (isCurrentAttempt()) {
                stage("sdk_success");
                releaseRecoverableAttempt(true);
                attempt.statusToastId = toast.message(attempt.couponCode === "TEST1"
                  ? "התקבל אירוע בדיקה מהארנק בלבד. החיוב לא אומת באתר; לא הופעל שירות ולא נשלחה התאמה. אין לשלם שוב לפני בדיקה."
                  : "התקבל אישור מהארנק. מאמתים את התשלום מול האתר; אין לשלם שוב.");
              } else {
                attempt.outcomeUnknown = true;
                // An old callback for this SAME immutable process may arrive
                // during a legitimate reopen. Stop that draw and release only
                // this attempt's lease, never another widget's owner.
                if (isCheckoutOwner(attempt.lease)) {
                  releaseCheckoutOwner(attempt.lease);
                  attempt.lease = undefined;
                  checkoutLockRef.current = false;
                }
                setWalletLoading(false);
                setWalletOpen(false);
                setPaymentStatusAmbiguous(true);
              }
              void reconcilePayment();
            },
            onFailure: (r: any) => {
              if (!isCurrentAttempt()) return;
              const ambiguousFailure = isAmbiguousGrowSdkFailure(r);
              stage("sdk_failure", ambiguousFailure ? "outcome_unknown" : "other");
              releaseRecoverableAttempt(ambiguousFailure);
              attempt.statusToastId = toast.error(ambiguousFailure
                ? "מצב התשלום אינו ברור. אין לשלם שוב לפני בדיקה; אפשר לפנות אלינו לבירור."
                : "התשלום נכשל. אפשר לפתוח שוב את אותו תהליך תשלום.");
              if (ambiguousFailure) void reconcilePayment();
              reportSdkFailure(r);
              // Pending is not failed: a page callback may display a terminal
              // failure or unmount us before the provider-confirmed ledger lands.
              if (!ambiguousFailure) attempt.callbacks.onFailure?.(r);
            },
            onTimeout: (r: any) => {
              if (!isCurrentAttempt()) return;
              // Expiry is not terminal unpaid proof. Keep authCode/processToken
              // and the dedupe UUID; only reconciliation can authorize recovery.
              logStep("sdk_timeout", "outcome_unknown");
              stage("sdk_timeout", "outcome_unknown");
              releaseRecoverableAttempt(true);
              attempt.statusToastId = toast.error(
                "מצב התשלום אינו ברור. אין לשלם שוב לפני בדיקה; אפשר לפנות אלינו לבירור."
              );
              void reconcilePayment();
              reportSdkFailure(r);
            },
            onCancel: () => {
              if (!isCurrentAttempt()) return;
              stage("sdk_closed");
              releaseRecoverableAttempt(Boolean(attempt.processCreated && !attempt.authCode));
            },
            onPaymentCancel: () => {
              if (!isCurrentAttempt()) return;
              stage("sdk_closed");
              releaseRecoverableAttempt(Boolean(attempt.processCreated && !attempt.authCode));
            },
            onClose: () => {
              if (!isCurrentAttempt()) return;
              stage("sdk_closed");
              // Closing is recoverable: keep the immutable authCode/process
              // client-side and reopen it, rather than creating a new purchase.
              releaseRecoverableAttempt(Boolean(attempt.processCreated && !attempt.authCode));
            },
            onWalletChange: (state: unknown) => {
              if (state !== "close" || !isCurrentAttempt()) return;
              stage("sdk_closed");
              releaseRecoverableAttempt(Boolean(attempt.processCreated && !attempt.authCode));
            },
            onError: (e: any) => {
              if (!isCurrentAttempt()) return;
              stage("error", "outcome_unknown");
              // This may arrive after a provider action. Preserve the process
              // and block another payment until its outcome has been verified.
              releaseRecoverableAttempt(true);
              attempt.statusToastId = toast.error(
                "מצב התשלום עדיין אינו ברור. אין לשלם שוב לפני בדיקה; אפשר לפנות אלינו לבירור."
              );
              void reconcilePayment();
              reportSdkFailure(e);
            },
          },
        }), GROW_RUNTIME_TIMEOUT_MS, "Grow SDK init timeout");

        if (!isCurrentAttempt()) return;
        logStep("2_init_done");
        logStep("3_wait_runtime_start");
        await waitForGrowRuntime(GROW_RUNTIME_TIMEOUT_MS);
        if (!isCurrentAttempt()) return;
        logStep("3_wait_runtime_done");
      }

      // A recoverable close may reopen the same provider process. Unknown
      // outcomes/expiry are blocked; never mint another purchase or nonce here.
      if (!attempt.authCode) {
        if (personalMatchmakingResume) throw new Error("קישור ההמשך אינו מאפשר פתיחת תשלום חדש.");
        const baseCheckoutPrice = PRODUCT_CONFIGS[product]?.sum ?? 0;
        const trackedCheckoutPrice = product === "personal_matchmaking"
          ? attempt.personalMatchmakingQuote!.amountAgorot / 100
          : (isPlusBonusCouponCode(attempt.couponCode) || attempt.couponCode === LIVE_POST_PLUS_CODE)
          ? baseCheckoutPrice
          : (couponApplied?.fixedPrice ??
            (couponApplied?.discountAmount
              ? Math.max(1, baseCheckoutPrice - couponApplied.discountAmount)
              : couponApplied?.discountPercent
                ? Math.max(
                    1,
                    Math.round(
                      baseCheckoutPrice *
                        (1 - couponApplied.discountPercent / 100)
                    )
                  )
                : baseCheckoutPrice));
        const checkoutDescription =
          PRODUCT_CONFIGS[product]?.description ?? product;
        if (attempt.couponCode !== "TEST1") {
          gaBeginCheckout(product);
          trackInitiateCheckout({
            value: trackedCheckoutPrice,
            currency: "ILS",
            content_name: checkoutDescription,
          });
          track({
            eventType: "button_click",
            metadata: {
              product,
              action: "initiate_checkout",
              value: trackedCheckoutPrice,
            },
          });
        }

        // Calculate discounted price if coupon is applied. The authoritative
        // final price remains server-validated; this is retained for pricing flow parity.
        const basePrice = PRODUCT_CONFIGS[product]?.sum ?? 0;
        let finalPrice: number | undefined = undefined;
        if (couponApplied && !isPlusBonusCouponCode(couponApplied.code) && couponApplied.code !== LIVE_POST_PLUS_CODE && couponApplied.code !== LIVE_POST_DATABASE_CODE) {
          if (couponApplied.fixedPrice) finalPrice = couponApplied.fixedPrice;
          else if (couponApplied.discountAmount)
            finalPrice = Math.max(1, basePrice - couponApplied.discountAmount);
          else if (couponApplied.discountPercent)
            finalPrice = Math.max(
              1,
              Math.round(basePrice * (1 - couponApplied.discountPercent / 100))
            );
        }
        const lastUtm = getLastUtmAcquisition();
        const {
          utmSource,
          utmMedium,
          utmCampaign,
          utmContent,
          utmTerm,
          metaCampaignId,
          metaAdSetId,
          metaAdId,
          metaPlacement,
          siteSourceName,
        } = lastUtm || {};
        const attributionTerm =
          [utmTerm, metaPlacement, siteSourceName]
            .filter(Boolean)
            .join("|")
            .slice(0, 200) || undefined;

        let ga4ClientId: string | undefined;
        try {
          const gaCookie = document.cookie
            .split("; ")
            .find(row => row.startsWith("_ga="));
          if (gaCookie) {
            const parts = gaCookie.split("=")[1].split(".");
            if (parts.length >= 4) ga4ClientId = parts.slice(2).join(".");
          }
        } catch {}
        let ga4SessionId: string | undefined;
        try {
          const sessionCookie = document.cookie
            .split("; ")
            .find(row => row.startsWith("_ga_ZH1CYQCTMN="));
          if (sessionCookie) {
            const parts = sessionCookie.split("=")[1].split(".");
            if (parts.length >= 3 && parts[2]) ga4SessionId = parts[2];
          }
        } catch {}
        const { fbp, fbc } = getMetaBrowserIdentifiers();

        // TEST1 must not create phantom production cart-abandonment leads.
        if (attempt.couponCode !== "TEST1") {
          try {
            await saveLeadMutation.mutateAsync({
              name: attempt.fullName,
              email: attempt.email,
              phone: attempt.phone || "",
              product,
            });
          } catch {
            /* non-blocking */
          }
        }
        if (!isCurrentAttempt()) return;

        // Only a new createProcess call gets a short-lived capability. Existing
        // authCode/resume-only paths never issue one or create another process.
        const { paymentIntent } = await utils.client.payment.issueCheckoutIntent.mutate({
          product,
          email: attempt.email,
          checkoutAttemptId: attempt.attemptId,
          couponCode: attempt.couponCode || undefined,
          personalToken: attempt.personalToken,
          quoteToken: product === "personal_matchmaking" ? attempt.personalMatchmakingQuote?.quoteToken : undefined,
          registrationResumeToken: product === "database" ? registrationResumeToken : undefined,
          boostMatchId: product === "match_boost" ? boostMatchId : undefined,
        });
        if (!isCurrentAttempt()) return;
        logStep("4_createProcess_start");
        failureStage = "createProcess";
        // Synchronous guard: a close while this mutation is in flight must not
        // allow another creation before its authorization is available.
        attempt.processCreated = true;
        const result = await createProcessMutation.mutateAsync({
          paymentIntent,
          product: product as
            | "database"
            | "guide"
            | "course"
            | "coaching"
            | "coaching_mas"
            | "personal_matchmaking"
            | "session"
            | "bundle_tubav"
            | "bundle_new_year"
            | "bundle_november"
            | "match_boost"
            | "plus"
            | "live_october",
          fullName: attempt.fullName,
          email: attempt.email,
          phone: attempt.phone || undefined,
          couponCode: attempt.couponCode || undefined,
          utmSource,
          utmMedium,
          utmCampaign,
          utmContent,
          utmTerm: attributionTerm,
          metaCampaignId,
          metaAdSetId,
          metaAdId,
          firstTouch: getFirstTouchAcquisition(),
          ga4ClientId,
          ga4SessionId,
          fbp,
          fbc,
          personalToken: attempt.personalToken,
          quoteToken: product === "personal_matchmaking" ? attempt.personalMatchmakingQuote?.quoteToken : undefined,
          // A server-verified registration token may only continue an existing
          // matching open database checkout; it is never a provider credential.
          registrationResumeToken:
            product === "database" ? registrationResumeToken : undefined,
          boostTermsAccepted: product === "match_boost" ? true : undefined,
          boostMatchId: product === "match_boost" ? boostMatchId : undefined,
          boostEntryChannel:
            product === "match_boost"
              ? boostEntryChannelFromSearch(window.location.search)
              : undefined,
          plusRenewalAccepted:
            product === "plus" && plusConsents?.renewalAccepted
              ? true
              : undefined,
          plusTermsAccepted:
            product === "plus" && plusConsents?.termsAccepted
              ? true
              : undefined,
          plusBoostAccepted:
            product === "plus" && plusConsents?.boostAccepted
              ? true
              : undefined,
          origin: product === "plus" ? window.location.origin : undefined,
          // The server treats this as an idempotency/continuation key. It is an
          // opaque UUID; no token, payment data, or personal data is persisted here.
          checkoutAttemptId: attempt.attemptId,
        } as any);
        if (!mountedRef.current || checkoutAttemptRef.current !== attempt || attempt.terminal) return;

        // A fulfilled but malformed createProcess response is NOT permission to
        // create again. Keep this attempt blocked even when its auth is missing.
        failureStage = "sdk_failure";
        if (!result || typeof result !== "object") {
          throw new Error("אישור פתיחת התשלום אינו תקין. אין לשלם שוב לפני בדיקה.");
        }
        rememberPurchaseTrackingToken(result.purchaseTrackingToken);
        activeCheckoutCouponRef.current = attempt.couponCode;
        attempt.processToken = typeof result.processToken === "string" && result.processToken.trim()
          ? result.processToken : null;
        attempt.purchaseTrackingToken = typeof result.purchaseTrackingToken === "string" && /^[a-f0-9]{64}$/.test(result.purchaseTrackingToken)
          ? result.purchaseTrackingToken : undefined;
        lastProcessTokenRef.current = attempt.processToken;
        if (product === "personal_matchmaking") {
          rememberPersonalMatchmakingCheckoutProof({
            trackingToken: attempt.purchaseTrackingToken,
            processToken: attempt.processToken,
          });
        }

        if (!isCurrentAttempt()) {
          // Closing during creation released the SDK, not the immutable proof.
          // Retain it for SELECT-only recovery; never draw a closed attempt.
          if (attempt.outcomeUnknown) void reconcilePayment();
          return;
        }
        if (result.url) {
          // Hosted Plus bypasses the embedded SDK. Releasing before navigation
          // avoids a stale page-level owner if navigation is blocked by a browser.
          releaseCheckoutOwner(lease);
          attempt.lease = undefined;
          checkoutLockRef.current = false;
          setWalletLoading(false);
          window.location.assign(result.url);
          return;
        }

        if (typeof result.authCode !== "string" || !result.authCode.trim() || !attempt.processToken) {
          throw new Error("אישור פתיחת התשלום אינו תקין. אין לשלם שוב לפני בדיקה.");
        }
        attempt.authCode = result.authCode;
        logStep(
          "4_createProcess_done",
          `authCode=${result.authCode ? "present" : "missing"} processToken=${result.processToken ? "present" : "missing"}`
        );
        failureStage = "sdk_failure";
        logStep("5_renderPaymentOptions_start");
        // Only a recoverable close reaches the cached-attempt redraw branch.
        await applePayReady;
        if (!isCurrentAttempt()) return;
        await renderGrowPaymentOptions(result.authCode, logStep, isCurrentAttempt);
        if (!isCurrentAttempt()) return;
        setWalletLoading(false);
        setWalletOpen(true);
        stage("wallet_opened");
        logStep("5_renderPaymentOptions_done");
        return;
      }

      if (!isCurrentAttempt()) return;
      failureStage = "sdk_failure";
      logStep("5_renderPaymentOptions_start");
      // Re-check after the network round-trip as the SDK mutates its global
      // object asynchronously during initialization on some first loads.
      await applePayReady;
      if (!isCurrentAttempt()) return;
      await renderGrowPaymentOptions(attempt.authCode!, logStep, isCurrentAttempt);
      if (!isCurrentAttempt()) return;
      setWalletLoading(false);
      setWalletOpen(true);
      stage("wallet_opened");
      logStep("5_renderPaymentOptions_done");
    } catch (err: any) {
      if (!isCurrentAttempt()) return;
      const technicalMessage = String(err?.message || "Unknown");
      const errDetail = `${technicalMessage} | stack: ${err?.stack?.slice(0, 200) || "N/A"}`;
      const expectedRejection = isExpectedCheckoutRejection(technicalMessage);
      const safeInputRejection = failureStage === "createProcess" &&
        isDefinitivePreProviderValidationRejection(err) &&
        !attempt.outcomeUnknown && !attempt.authCode && !attempt.processToken && !attempt.purchaseTrackingToken;
      const verifiedBoostRecovery = product === "match_boost" && failureStage === "createProcess" &&
        err?.data?.code === "CONFLICT" && technicalMessage === BOOST_NEW_CHECKOUT_ATTEMPT_REQUIRED &&
        attempt.couponCode !== "TEST1" && !attempt.outcomeUnknown &&
        !attempt.authCode && !attempt.processToken && !attempt.purchaseTrackingToken &&
        !isCheckoutAttemptCompleted(attempt.attemptId);
      stage(expectedRejection || safeInputRejection ? "rejected" : "error", classifyCheckoutErrorReason(technicalMessage));
      logStep(expectedRejection || safeInputRejection ? "REJECTED" : "ERROR", errDetail);
      releaseRecoverableAttempt(
        !safeInputRejection && Boolean(attempt.authCode || attempt.processCreated)
      );
      if (verifiedBoostRecovery) {
        // Only the server's authenticated, request-specific proof offers this
        // action. Keep payment blocked until the buyer deliberately prepares a
        // new UUID; never discard an authorization or browser terminal marker.
        setBoostRecoveryAvailable(true);
        attempt.statusToastId = toast.message(BOOST_NEW_CHECKOUT_ATTEMPT_REQUIRED);
        return;
      }
      if (safeInputRejection) {
        // Retire the rejected input snapshot, not the stored UUID. The next click
        // snapshots corrected fields/coupon under the SAME idempotency key. Ref
        // identity also invalidates callbacks from this rejected attempt.
        attempt.processCreated = false;
        checkoutAttemptRef.current = null;
      }
      if (attempt.outcomeUnknown) void reconcilePayment();
      const isConnectivityFailure =
        /Grow API error|fetch failed|Failed to fetch|HTTP\s*\d+/i.test(
          technicalMessage
        );
      if (safeInputRejection && technicalMessage === "PAYMENT_PHONE_INVALID") {
        toast.error("מספר הטלפון אינו תקין. יש לבדוק את הספרות ולנסות שוב.");
        return;
      }
      const alreadyOwnsDatabase =
        product === "bundle_november" &&
        technicalMessage.includes("התשלום עבור מוצר זה כבר זוהה");
      attempt.statusToastId = toast.error(
        alreadyOwnsDatabase
          ? "כבר קיימת רכישת מאגר לכתובת המייל הזו. כדי למנוע חיוב כפול, לא נפתח תשלום נוסף."
          : isConnectivityFailure
            ? "לא ניתן להתחבר כרגע למערכת התשלום. אפשר לנסות שוב בעוד כמה רגעים."
            : technicalMessage
      );
      if (!expectedRejection && !safeInputRejection) {
        reportFailureMutation.mutate({
          customerName: attempt.fullName,
          customerEmail: attempt.email,
          customerPhone: attempt.phone,
          product,
          errorMessage: errDetail.slice(0, 300),
          stage: failureStage,
          processToken: attempt.processToken || undefined,
        });
      }
    }
  }, [
    name,
    email,
    phone,
    product,
    termsPath,
    termsAccepted,
    ageConfirmed,
    personalToken,
    registrationResumeToken,
    personalMatchmakingResume,
    boostMatchId,
    quoteKey,
    currentMatchmakingQuote,
    matchmakingQuote,
    personalMatchmakingLaunchRequested,
    matchmakingLaunchDeclined,
    couponApplied,
    couponCode,
    showCoupon,
    prefillCoupon,
    plusConsents,
    instanceId,
    paymentCompleted,
    paymentStatusAmbiguous,
  ]);

  // Continue the click that validated a typed code, after React committed it.
  useEffect(() => {
    if (product === "personal_matchmaking") return;
    if (!pendingPayAfterCouponRef.current) return;
    if (!couponApplied || couponApplied.code !== couponCode.trim().toUpperCase()) return;
    pendingPayAfterCouponRef.current = false;
    void handlePay();
  }, [couponApplied, couponCode, handlePay]);

  // A local reset cannot retire a possibly paid process. Preserve resume and
  // attempt guards: unknown outcomes, including exhausted polling, stay blocked.
  // Only a pre-provider attempt with no process/proof can be reset here.
  const personalRetryAvailable = product === "personal_matchmaking" && !personalMatchmakingResume &&
    !walletLoading && !walletOpen && !paymentCompleted && Boolean(checkoutAttemptRef.current) &&
    checkoutAttemptRef.current?.couponCode !== "TEST1" &&
    !paymentStatusAmbiguous && !checkoutAttemptRef.current?.outcomeUnknown &&
    !checkoutAttemptRef.current?.processCreated && !checkoutAttemptRef.current?.authCode &&
    !checkoutAttemptRef.current?.processToken && !checkoutAttemptRef.current?.purchaseTrackingToken;
  const preparePersonalCheckoutRetry = () => {
    const prior = checkoutAttemptRef.current;
    if (!personalRetryAvailable || !prior || prior.terminal || checkoutLockRef.current ||
        isCheckoutAttemptCompleted(prior.attemptId) ||
        !createFreshProductionCheckoutAttempt({ product, email: prior.email }, prior.couponCode, prior.attemptId)) {
      toast.message("לא ניתן להכין ניסיון חדש בזמן שתהליך תשלום פעיל בעמוד.");
      return;
    }
    // Retire callbacks and reconciliation from the old attempt without marking
    // it paid, mutating its provider process or deleting any payment evidence.
    prior.terminal = true;
    if (prior.statusToastId !== undefined) toast.dismiss(prior.statusToastId);
    checkoutAttemptRef.current = null;
    checkoutLockRef.current = false;
    lastProcessTokenRef.current = null;
    activeCheckoutCouponRef.current = undefined;
    setPaymentStatusAmbiguous(false);
    setCheckingPayment(false);
    invalidateMatchmakingQuote();
    toast.message("ניסיון חדש הוכן. יש לבדוק את המחיר וההטבות וללחוץ להמשך התשלום.");
  };

  const hasAllDetails = hasCompleteCheckoutPrefill(
    { fullName: name, email, phone },
    normalizeIsraeliPhone(phone),
  );

  if (GROW_API_CHECKOUT_SUSPENDED) {
    return (
      <OutageInterestForm key={product} product={product} prefillName={name} prefillEmail={email} prefillPhone={phone} />
    );
  }

  return (
    <div
      className="grow-wallet-container bg-white rounded-2xl p-6 shadow-lg"
      dir="rtl"
      style={{ color: "#191265" }}
    >
      {(keepDetailsVisible || !hasAllDetails) && (
        <div className="flex flex-col gap-3 mb-4">
          <div>
            <Label
              htmlFor={`gw-name-${instanceId}`}
              className="text-sm font-medium mb-1 block"
              style={{ color: "#191265" }}
            >
              שם מלא
            </Label>
            <Input
              id={`gw-name-${instanceId}`}
              type="text"
              value={name}
              disabled={customerIdentityFrozen}
              onChange={e => {
                identityTouchedRef.current.name = true;
                setName(e.target.value);
              }}
              placeholder="שם פרטי ושם משפחה"
              style={{ color: "#1a1a1a", backgroundColor: "white" }}
              className="text-right placeholder:text-gray-400 border-gray-300 focus:border-[#191265]"
            />
          </div>
          <div>
            <Label
              htmlFor={`gw-email-${instanceId}`}
              className="text-sm font-medium mb-1 block"
              style={{ color: "#191265" }}
            >
              אימייל
            </Label>
            <Input
              id={`gw-email-${instanceId}`}
              type="email"
              value={email}
              disabled={customerIdentityFrozen}
              onChange={e => {
                identityTouchedRef.current.email = true;
                invalidateMatchmakingQuote();
                setEmail(e.target.value);
                setCouponApplied(null);
                setCouponError("");
              }}
              placeholder="your@email.com"
              style={{ color: "#1a1a1a", backgroundColor: "white" }}
              className="text-right placeholder:text-gray-400 border-gray-300 focus:border-[#191265]"
            />
          </div>
          <div>
            <Label
              htmlFor={`gw-phone-${instanceId}`}
              className="text-sm font-medium mb-1 block"
              style={{ color: "#191265" }}
            >
              טלפון <span className="text-red-500">*</span>
            </Label>
            <Input
              id={`gw-phone-${instanceId}`}
              type="tel"
              value={phone}
              disabled={customerIdentityFrozen}
              onChange={e => {
                identityTouchedRef.current.phone = true;
                setPhone(e.target.value);
              }}
              placeholder="050-0000000"
              style={{ color: "#1a1a1a", backgroundColor: "white" }}
              className="text-right placeholder:text-gray-400 border-gray-300 focus:border-[#191265]"
            />
          </div>
        </div>
      )}

      {/* Coupon field */}
      {showCoupon && product === "personal_matchmaking" && (
        <div className="mb-4">
          <Label htmlFor={couponInputId} className="mb-1.5 block text-sm font-bold">יש לך קוד הטבה?</Label>
          <div className="flex gap-2">
            <Input id={couponInputId} value={couponCode} disabled={customerInputFrozen}
              aria-describedby={`${couponInputId}-love-helper`}
              onChange={e => { invalidateMatchmakingQuote(); setCouponCode(e.target.value.toUpperCase()); }}
              onBlur={() => { if (couponCode.trim() && !customerInputFrozen) void requestMatchmakingQuote(); }}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void requestMatchmakingQuote(); } }}
              placeholder="קוד הטבה" dir="ltr" className="text-right text-sm" />
            <button type="button" onClick={() => { void requestMatchmakingQuote(); }}
              disabled={matchmakingQuoteLoading || customerInputFrozen || !couponCode.trim()}
              className="shrink-0 rounded-xl bg-[#191265] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {matchmakingQuoteLoading ? "בודקים..." : "בדיקת הקוד"}
            </button>
          </div>
          <p id={`${couponInputId}-love-helper`} className="mt-2 text-xs leading-6 text-[#746d7c]">בשדה הזה אפשר להזין LOVE20 או LOVE299. קוד LOVE299 כבר כולל קיזוז של 299 ₪ ממחיר קליק אישי ואז 20% הנחה על היתרה, פעם אחת — אין צורך בקוד נוסף ואין שילוב עם קיזוז או הנחה אחרים. המחווה בתוקף עד סוף יום שלישי, 29.12.2026, לפי שעון ישראל, לאחר אימות בשרת.</p>
          {isSessionUpgradeCoupon || isSessionUpgradeQuote ?
            <p className="mt-2 text-xs leading-6 text-[#746d7c]">קוד השדרוג הוזן בשדה הקופון הקיים. הקיזוז וההנחה שאושרו מופיעים בסיכום הקופה; המחיר הסופי נקבע בהצעת השרת. הכניסה למאגר כלולה במסלול לאחר אישור התשלום, ללא תשלום נוסף.</p> :
            isOutageRecoveryCoupon || isOutageRecoveryQuote ?
              <p className="mt-2 text-xs leading-6 text-[#746d7c]">קוד {currentQuoteCoupon || quoteInput.couponCode} הוא מחווה בעקבות התקלה. תוקף ההטבה, הקיזוז והמחיר הסופי נבדקים בשרת ומופיעים בסיכום הקופה. הקוד אינו מאמת חברות במאגר ואינו מעניק גישה אישית או הטבת Plus.</p> :
            isClickDecemberCoupon ?
              <p className="mt-2 text-xs leading-6 text-[#746d7c]">קוד CLICK10 וגם CLICK מעניקים 10% הנחה על קליק אישי עד {PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT}: 2,295 ₪ במקום 2,550 ₪, לאחר אימות בקופה. ללא מייל אימות וללא שילוב קוד נוסף.</p> :
              <p className="mt-2 text-xs leading-6 text-[#746d7c]">קוד DATABASE299 מקזז 299 ₪ ללא מייל אימות. {isPersonalMatchmakingLaunchActive() && <>עד {PERSONAL_MATCHMAKING_LAUNCH_END_TEXT}, DATABASE10 מקזז 299 ₪ ומעניק 10% נוספים על היתרה; CLICK10 וגם CLICK מעניקים 10% הנחה. </>}אפשר לשלם ישירות. הכניסה למאגר כלולה במסלול לאחר אישור התשלום.</p>}
          {quoteInput.launchRequested && isPersonalMatchmakingLaunchActive() && <p className="mt-1 text-xs leading-6 text-[#59406f]">10% הנחת ההשקה מתבקשים בנפרד משדה הקוד. ההנחה מחושבת פעם אחת ומאומתת בשרת. קוד אחר אינו משתלב בה אוטומטית.</p>}
        </div>
      )}
      {showCoupon && product !== "personal_matchmaking" && (
        <div
          className={
            product === "live_october"
              ? "mb-4 rounded-xl border border-[#d8c695] bg-[#fffaf0] p-4"
              : "mb-4"
          }
        >
          {couponApplied ? (
            <p className="mb-1.5 text-sm font-bold text-[#191265]">
              קוד ההטבה שלך
            </p>
          ) : (
            <label
              htmlFor={`gw-coupon-${instanceId}`}
              className="mb-1.5 block text-sm font-bold text-[#191265]"
            >
              {product === "live_october"
                ? "יש לך קוד הטבה? מזינים אותו כאן"
                : product === "database"
                  ? "יש לך קוד הנחה לרכישה?"
                  : "יש לך קוד קופון?"}
            </label>
          )}
          {couponApplied ? (
            <div className="flex items-center justify-between bg-green-50 border border-green-300 rounded-xl px-4 py-2.5">
              <span className="text-green-700 text-sm font-bold">
                ✓ קופון "{couponApplied.code}" הוחל
                {couponApplied.code === "PLUSGIFT"
                  ? " · בוסט נוסף במתנה בהצטרפות ראשונה, במחיר הרגיל של 99 ₪ לחודש"
                  : ""}
                {isPlusBonusCouponCode(couponApplied.code)
                  ? " — 3 הצעות ידניות במחזור הראשון, במחיר 99 ₪"
                  : ""}
                {couponApplied.code === LIVE_POST_PLUS_CODE
                  ? " — 3 הצעות ידניות במחזור הראשון, במחיר 99 ₪"
                  : ""}
                {couponApplied.code === LIVE_POST_DATABASE_CODE
                  ? " — הצעת התאמה ראשונה בתוך 48 שעות מאישור התשלום והשלמת הפרופיל"
                  : ""}
                {couponApplied.discountPercent
                  ? ` — ${couponApplied.discountPercent}% הנחה`
                  : ""}
                {couponApplied.discountAmount
                  ? ` — ₪${couponApplied.discountAmount} הנחה`
                  : ""}
                {couponApplied.fixedPrice
                  ? ` — מחיר לתשלום: ₪${couponApplied.fixedPrice}`
                  : ""}
                {couponApplied.fixedPrice !== undefined && (
                      <span
                        className="mt-2 flex items-baseline gap-3"
                        aria-label={`במקום ${PRODUCT_CONFIGS[product]?.sum ?? "המחיר הרגיל"} שקלים, מחיר המבצע ${couponApplied.fixedPrice.toFixed(2)} שקלים`}
                      >
                      <del className="text-sm font-normal text-gray-500">
                        ₪{PRODUCT_CONFIGS[product]?.sum ?? "—"}
                      </del>
                      <span className="text-xl font-extrabold text-[#191265]">
                        ₪{couponApplied.fixedPrice.toFixed(2)}
                      </span>
                    </span>
                  )}
              </span>
              <button
                onClick={() => {
                  setCouponApplied(null);
                  setCouponCode("");
                }}
                disabled={customerInputFrozen}
                className="text-xs text-gray-400 hover:text-red-500 transition-colors mr-2"
              >
                ✕
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Input
                id={couponInputId}
                type="text"
                value={couponCode}
                disabled={customerInputFrozen}
                aria-invalid={couponError ? true : undefined}
                aria-describedby={couponError ? `${couponInputId}-error` : undefined}
                onChange={e => {
                  setCouponCode(e.target.value.toUpperCase());
                  setCouponApplied(null);
                  setCouponError("");
                  pendingPayAfterCouponRef.current = false;
                }}
                onBlur={() => {
                  if (couponCode.trim() && !couponLoading && !customerInputFrozen) void handleApplyCoupon();
                }}
                placeholder={
                  product === "database" ? "הכנס/י קוד הנחה" : "הכנס קוד קופון"
                }
                className="text-right text-sm"
                style={{ color: "#1a1a1a", backgroundColor: "white" }}
                onKeyDown={e => {
                  if (e.key === "Enter") handleApplyCoupon();
                }}
              />
              <button
                onClick={() => { void handleApplyCoupon(); }}
                disabled={!couponCode.trim() || couponLoading || customerInputFrozen}
                className="shrink-0 bg-[#191265] text-white text-sm font-bold px-4 py-2 rounded-xl hover:bg-[#1800ad] transition-colors disabled:opacity-50"
              >
                {couponLoading ? "..." : "החל"}
              </button>
            </div>
          )}
          {couponError && (
            <p id={`${couponInputId}-error`} role="alert" className="text-red-600 text-xs mt-1">{couponError}</p>
          )}
        </div>
      )}

      {/* Age confirmation */}
      <div className="flex items-start gap-2 mb-2">
        <Checkbox
          id={`gw-age-${instanceId}`}
          checked={ageConfirmed}
          disabled={customerInputFrozen}
          onCheckedChange={v => setAgeConfirmed(!!v)}
          className="mt-0.5 shrink-0"
        />
        <label
          htmlFor={`gw-age-${instanceId}`}
          className="text-sm cursor-pointer leading-snug"
          style={{ color: "#191265" }}
        >
          {customerGender === "male"
            ? "אני מאשר שאני בן 18 ומעלה"
            : customerGender === "female"
              ? "אני מאשרת שאני בת 18 ומעלה"
              : "אני מעל גיל 18"}
        </label>
      </div>

      {termsPath && (
        <div className="flex items-start gap-2 mb-3">
          <Checkbox
            id={`gw-terms-${instanceId}`}
            checked={termsAccepted}
            disabled={customerInputFrozen}
            onCheckedChange={v => setTermsAccepted(!!v)}
            className="mt-0.5 shrink-0"
          />
          <label
            htmlFor={`gw-terms-${instanceId}`}
            className="text-sm cursor-pointer leading-snug"
            style={{ color: "#191265" }}
          >
            {product === "match_boost"
              ? "קראתי, הבנתי ואישרתי את "
              : "קראתי ואישרתי את "}
            <a
              href={termsPath}
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold hover:opacity-80 mx-1"
              onClick={e => e.stopPropagation()}
            >
              תקנון ומדיניות ביטול
            </a>
            {product === "match_boost" &&
              " כולל קבלת הצעות Boost אלגוריתמיות, שליחת שם, תמונה ופרטי פרופיל לשני הצדדים בעת שליחת ההצעה, ואישור נפרד של כל צד"}
          </label>
        </div>
      )}

      {product === "personal_matchmaking" && (
        <div data-testid="personal-matchmaking-total" aria-live="polite" aria-atomic="true" className="mb-4 rounded-xl border border-[#ded5eb] bg-[#f3eef8] p-4 text-[#191265]">
          <p className="text-sm font-bold">סיכום המחיר והמסלול</p>
          <p className="mt-2 text-sm">אפשר לשלם בעד 5 תשלומים</p>
          {matchmakingQuoteLoading ? <p className="mt-2 text-sm">בודקים את המחיר וההטבות מול המערכת...</p> :
            currentMatchmakingQuote?.requiresIdentityVerification ? <p className="mt-2 text-sm leading-7">לא התקבלה הצעת מחיר תקפה. יש לבדוק מחדש את המחיר וההטבה לפני המשך התשלום.</p> : currentMatchmakingQuote ? <>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex items-start justify-between gap-3"><dt>מחיר המסלול</dt><dd className="whitespace-nowrap">{currentMatchmakingQuote.amountAgorot < currentMatchmakingQuote.baseAgorot ? <del className="text-[#746d7c]">{formatPersonalMatchmakingMoney(currentMatchmakingQuote.baseAgorot)}</del> : formatPersonalMatchmakingMoney(currentMatchmakingQuote.baseAgorot)}</dd></div>
                <div className="flex items-start justify-between gap-3"><dt>{currentQuoteCoupon === "LOVE299" ? "קיזוז LOVE299 במסגרת המחווה" : currentMatchmakingQuote.databaseCreditAgorot === 50000 ? "קיזוז פגישת ההיכרות" : currentMatchmakingQuote.databaseCreditAgorot === 80000 ? "קיזוז הפגישה והמאגר יחד" : "קיזוז מאגר במסגרת ההטבה"}</dt><dd className="whitespace-nowrap">{currentMatchmakingQuote.databaseCreditAgorot > 0 ? "−" : ""}{formatPersonalMatchmakingMoney(currentMatchmakingQuote.databaseCreditAgorot)}</dd></div>
                {(currentMatchmakingQuote.launchDiscountAgorot > 0 || currentMatchmakingQuote.launchActive) && <div className="flex items-start justify-between gap-3"><dt>{isOutageRecoveryQuote ? "20% בעקבות התקלה על היתרה" : isSessionUpgradeQuote ? "10% הנחה נוספת על היתרה" : isClickDecemberQuote ? "10% הנחת CLICK10" : currentMatchmakingQuote.launchDiscountAgorot > 0 ? "10% הנחת השקה על היתרה" : "הנחת השקה"}</dt><dd className="whitespace-nowrap">{currentMatchmakingQuote.launchDiscountAgorot > 0 ? "−" : ""}{formatPersonalMatchmakingMoney(currentMatchmakingQuote.launchDiscountAgorot)}</dd></div>}
                <div className="flex items-start justify-between gap-3 border-t border-[#ded5eb] pt-3 font-bold"><dt>סה״כ לתשלום</dt><dd className="whitespace-nowrap text-xl">{formatPersonalMatchmakingMoney(currentMatchmakingQuote.amountAgorot)}</dd></div>
              </dl>
              <p className="mt-3 text-sm font-bold">המסלול שאושר: לפחות {currentMatchmakingQuote.proposalTarget} הצעות אישיות ופגישה של 60 דקות עם הילית.</p>
              {currentMatchmakingQuote.priorityMeeting && <p className="mt-2 text-xs leading-6">{PERSONAL_MATCHMAKING_PRIORITY_TEXT}</p>}
              <p className="mt-2 text-xs leading-6">3 חודשים ממועד הפגישה בפועל. ממשיכים עד השלמת כל {currentMatchmakingQuote.proposalTarget} ההצעות ללא תוספת תשלום. אין התחייבות לדייט או לזוגיות.</p>
              {currentMatchmakingQuote.databaseCreditAgorot > 0 && <p className="mt-1 text-xs leading-6">הקיזוז הוא ממחיר המסלול ואינו החזר כספי.</p>}
              <p className="mt-2 text-xs font-bold leading-6">אפשר להמשיך ישירות לתשלום, ללא מייל אימות. לאחר אישור התשלום, הרכישה תירשם והגישה למאגר כלולה במסלול. אם עדיין אין לך פרופיל, יישלח למייל קישור להרשמה למאגר ללא תשלום נוסף.</p>
              {currentMatchmakingQuote.launchActive && <p className="mt-1 text-xs leading-6">הטבות ההשקה בתוקף עד {PERSONAL_MATCHMAKING_LAUNCH_END_TEXT}. הזכאות נבדקת שוב לפני פתיחת התשלום.</p>}
              {isClickDecemberQuote && <p className="mt-1 text-xs leading-6">הטבת CLICK10 לרכישה חדשה בתוקף עד {PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT}. תהליך תשלום שכבר נפתח נשמר במחיר שאושר.</p>}
            </> : <p className="mt-2 text-sm leading-7">המחיר וההטבות יוצגו לאחר בדיקה בשרת. יש להזין אימייל ולבדוק את הסיכום לפני התשלום.</p>}
          {matchmakingQuoteError && <p role="alert" className="mt-2 text-sm leading-6 text-red-700">{matchmakingQuoteError}</p>}
          {!personalMatchmakingResume && !customerInputFrozen && !matchmakingQuoteLoading && <button type="button" onClick={() => { void requestMatchmakingQuote(); }} className="mt-3 min-h-10 text-sm font-bold underline underline-offset-2">{currentMatchmakingQuote ? "בדיקה מחדש של המחיר וההטבות" : "בדיקת מחיר והטבות"}</button>}
          {quoteInput.launchRequested && matchmakingQuoteError && !customerInputFrozen && !matchmakingQuoteLoading && <button type="button" className="mt-2 block min-h-10 text-xs font-bold underline underline-offset-2" onClick={() => {
            invalidateMatchmakingQuote();
            setMatchmakingLaunchDeclined(true);
            if (["CLICK10", "DATABASE10"].includes(quoteInput.couponCode || "")) setCouponCode("");
          }}>בחירה בהסרת ההטבה ובבדיקת מחיר ללא ההנחה</button>}
        </div>
      )}

      <button
        onClick={handlePay}
        disabled={
          walletLoading || walletOpen || paymentCompleted || paymentStatusAmbiguous || !ageConfirmed || (!!termsPath && !termsAccepted) ||
          (product === "personal_matchmaking" && !checkoutAttemptRef.current?.authCode && (matchmakingQuoteLoading || !currentMatchmakingQuote || currentMatchmakingQuote.requiresIdentityVerification))
        }
        className={`w-full flex items-center justify-center gap-2 bg-[#ffe27c] text-[#191265] font-bold text-lg py-4 rounded-2xl hover:bg-[#ffd84a] transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] shadow-lg disabled:opacity-60 disabled:cursor-not-allowed disabled:scale-100 ${buttonClassName}`}
      >
        {paymentCompleted ? (
          <span>{product === "match_boost" ? "התשלום אושר — מצב ה־Boost נבדק בנפרד" : "התשלום אושר מול האתר"}</span>
        ) : walletLoading ? (
          <>
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>מכינים תשלום...</span>
          </>
        ) : walletOpen ? (
          <span>התשלום פתוח</span>
        ) : paymentStatusAmbiguous ? (
          <span>{checkingPayment ? "מאמתים את אישור התשלום..." : "מצב התשלום דורש בדיקה"}</span>
        ) : (
          <span>
            {couponApplied?.code === "TEST1"
              ? "תשלום בדיקה — 1 ₪"
              : couponApplied?.fixedPrice !== undefined
              ? `לרכישה המאובטחת ₪${couponApplied.fixedPrice.toFixed(2)} ←`
              : buttonLabel}
          </span>
        )}
      </button>

      {paymentCompleted && couponApplied?.code === "TEST1" && (
        <button
          type="button"
          className="mt-3 w-full rounded-xl border border-[#191265]/20 py-3 text-sm font-bold text-[#191265]"
          onClick={() => {
            const prior = checkoutAttemptRef.current;
            if (!prior?.terminal || prior.couponCode !== "TEST1" || !createNextDiagnosticCheckoutAttempt(
              { product, email: prior.email, boostMatchId }, prior.couponCode, prior.attemptId,
            )) {
              toast.message("לא ניתן להכין בדיקה חדשה כרגע. אין לשלם שוב לפני אימות הבדיקה הקודמת.");
              return;
            }
            checkoutAttemptRef.current = null;
            checkoutLockRef.current = false;
            setPaymentCompleted(false);
            toast.message("בדיקה חדשה הוכנה. פתיחת תשלום נוסף תתאפשר רק לאחר אישור הבדיקה הקודמת בשרת.");
          }}
        >
          הכנת בדיקה חדשה — חיוב נוסף של 1 ₪
        </button>
      )}

      {paymentStatusAmbiguous && !walletLoading && !walletOpen && !paymentCompleted && (
        <div className="mt-3 rounded-xl bg-amber-50 p-4 text-center text-sm leading-6 text-amber-900" role="status" aria-live="polite">
          <p>{boostRecoveryAvailable ? BOOST_NEW_CHECKOUT_ATTEMPT_REQUIRED : checkingPayment
            ? personalRetryAvailable ? "בודקים את אישור העסקה מול האתר." : "בודקים את אישור העסקה מול האתר. אין צורך לשלם שוב."
            : personalRetryAvailable
              ? "אישור תשלום לא התקבל באתר. אם לא חויבת, אפשר להכין ניסיון תשלום חדש למטה."
              : "אישור העסקה עדיין לא אומת באתר. כדי להימנע מחיוב נוסף, אין לשלם שוב."}</p>
          {boostRecoveryAvailable && product === "match_boost" && (
            <button type="button" className="mt-2 font-bold underline" onClick={() => {
              const prior = checkoutAttemptRef.current;
              if (!prior || prior.terminal || prior.authCode || prior.processToken || prior.purchaseTrackingToken ||
                  !createFreshProductionCheckoutAttempt({ product, email: prior.email, boostMatchId }, prior.couponCode, prior.attemptId)) {
                toast.message("לא ניתן להכין תשלום חדש כרגע. אין לשלם שוב לפני בדיקה.");
                return;
              }
              if (prior.statusToastId !== undefined) toast.dismiss(prior.statusToastId);
              checkoutAttemptRef.current = null;
              checkoutLockRef.current = false;
              setBoostRecoveryAvailable(false);
              setPaymentStatusAmbiguous(false);
              toast.message("ניסיון חדש הוכן. אפשר להמשיך לתשלום Boost; הזכאות תיבדק שוב בשרת.");
            }}>הכנת תשלום חדש לבוסט הזה</button>
          )}
          {!checkingPayment && checkoutAttemptRef.current?.purchaseTrackingToken && checkoutAttemptRef.current?.processToken && (
            <button type="button" className="mt-2 font-bold underline" onClick={() => void checkoutAttemptRef.current?.checkStatus?.()}>
              בדיקת אישור התשלום בלבד
            </button>
          )}
          <a className="mt-2 block font-bold underline" target="_blank" rel="noopener noreferrer"
             href={`https://wa.me/972552442334?text=${encodeURIComponent(`היי הילית, ניסיתי לרכוש באתר ${PRODUCT_CONFIGS[product]?.description || "מוצר"} ואשמח לעזרה בבדיקת אישור התשלום`)}`}>
            עזרה בבדיקת התשלום בוואטסאפ
          </a>
        </div>
      )}

      {personalRetryAvailable && (
        <div className="mt-3 rounded-xl border border-[#ded5eb] bg-[#f3eef8] p-4 text-sm leading-6" data-testid="personal-checkout-retry">
          <p>ניסיון קודם שלא הושלם לא צריך לעצור אותך. אם כבר מופיע חיוב בכרטיס, אין לשלם שוב.</p>
          <button type="button" className="mt-2 min-h-11 w-full rounded-xl border border-[#191265]/30 px-3 py-2 font-bold text-[#191265]" onClick={preparePersonalCheckoutRetry}>
            ניסיון תשלום חדש
          </button>
        </div>
      )}

      <div
        className="flex justify-center items-center gap-4 mt-3 text-xs opacity-70"
        style={{ color: "#191265" }}
      >
        <span>🔒 תשלום מאובטח</span>
        {product === "match_boost" ? (
          <span>✓ חיוב חד־פעמי</span>
        ) : product === "live_october" ? (
          <span>✓ שובר אישי לאחר אישור התשלום</span>
        ) : product === "personal_matchmaking" ? (
          <span>פריסה לבחירה</span>
        ) : (
          <span>⚡ גישה מיידית</span>
        )}
        {product === "live_october" ? (
          <span>✓ קישור כניסה יישלח לקראת האירוע</span>
        ) : product === "personal_matchmaking" ? (
          <span>יצירת קשר לתיאום בתוך יום עסקים</span>
        ) : (
          product !== "match_boost" && <span>✓ תוכן מעשי וישים</span>
        )}
      </div>
      {product !== "match_boost" && (
        <p
          className="text-center text-xs mt-1 opacity-60"
          style={{ color: "#191265" }}
        >
          תשלום מאובטח באמצעות Grow Payments
        </p>
      )}
    </div>
  );
}

import { useRef, useState, useEffect, useId, type MutableRefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { httpLink } from "@trpc/client";
import superjson from "superjson";
import { Check, Copy, Heart, X } from "lucide-react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { BEHAVIOR_PAGES, publicBehaviorPath } from "@shared/businessBehavior";
import { isClickMapPath } from "@shared/clickMapPrivacy";
import { OUTAGE_RECOVERY_CODE, OUTAGE_RECOVERY_ENDS_AT, OUTAGE_RECOVERY_PERCENT } from "@shared/outageRecovery";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

const DISMISS_PREFIX = "hilit_outage_recovery_dismissed:";
const dismissedInDocument = new Set<number>();
type ServerClock = { serverAt: number; monotonicAt: number };

/** Reuse the exact public-route catalogue, never a broad prefix or a personal URL. */
export function isOutagePopupPage(value: string): boolean {
  const path = value.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  if (isClickMapPath(path)) return false;
  const publicPath = publicBehaviorPath(path);
  if (!publicPath || BEHAVIOR_PAGES[publicPath]?.stageOnly) return false;
  const query = new URLSearchParams(value.split("?", 2)[1]?.split("#", 1)[0]);
  if (value.includes("#")) return false;
  return !Array.from(query.keys()).some(key => /token|email|phone|name|personal|profile|process|receipt|proof|access|key|single|matchid/i.test(key));
}

function wasDismissed(startedAt: number): boolean {
  if (dismissedInDocument.has(startedAt)) return true;
  try { return sessionStorage.getItem(`${DISMISS_PREFIX}${startedAt}`) === "1"; } catch { return false; }
}

const PRODUCTS = [
  { label: "מאגר", path: "/database" },
  { label: "מדריך", path: "/guide" },
  { label: "קורס", path: "/course" },
  { label: "פגישה אישית", path: "/single-session" },
  { label: "קליק אישי", path: "/personal-matchmaking" },
] as const;

function RecoveryCode() {
  const id = useId();
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "error">("idle");
  const copying = useRef(false);

  async function copyCode() {
    if (copying.current) return;
    copying.current = true;
    setCopyState("copying");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(OUTAGE_RECOVERY_CODE);
      setCopyState("copied");
    } catch {
      setCopyState("error");
    } finally {
      copying.current = false;
    }
  }

  return (
    <div className="px-6 pt-5 sm:px-9">
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#d9c9c4] bg-[#fffdf9] p-2 pr-5">
        <code dir="ltr" tabIndex={0} aria-label="קוד ההטבה LOVE20" className="select-all rounded font-['Rubik',sans-serif] text-2xl font-semibold tracking-[0.12em] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#191265]">{OUTAGE_RECOVERY_CODE}</code>
        <button type="button" onClick={copyCode} disabled={copyState === "copying"} aria-describedby={`${id}-instruction ${id}-status`} className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#191265] px-4 py-3 text-sm font-medium text-[#fffdf9] transition-colors hover:bg-[#30277b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265] disabled:cursor-wait disabled:opacity-70 motion-reduce:transition-none">
          {copyState === "copied" ? <Check aria-hidden="true" className="h-4 w-4" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
          {copyState === "copying" ? "מעתיקים..." : copyState === "copied" ? "הקוד הועתק" : "העתקת הקוד"}
        </button>
      </div>
      <p id={`${id}-instruction`} className="mt-3 text-center text-sm leading-6 text-[#514966]">מעתיקים את הקוד ומדביקים בשדה קוד ההטבה בקופה.</p>
      <p id={`${id}-status`} role={copyState === "error" ? "alert" : "status"} aria-live={copyState === "error" ? "assertive" : "polite"} aria-atomic="true" className={`mt-1 min-h-5 text-center text-xs leading-5 ${copyState === "error" ? "text-[#973b4c]" : "text-[#514966]"}`}>
        {copyState === "copied" ? "הקוד הועתק. עכשיו מדביקים אותו בקופה." : copyState === "error" ? "ההעתקה לא הצליחה. אפשר לסמן את LOVE20 ולהעתיק ידנית." : copyState === "copying" ? "מעתיקים את הקוד..." : ""}
      </p>
    </div>
  );
}

function RecoveryNotice({ clock }: { clock: MutableRefObject<ServerClock | null> }) {
  const query = trpc.outageRecovery.status.useQuery(undefined, {
    retry: false,
    staleTime: 0,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    refetchOnMount: "always",
    trpc: { context: { skipBatch: true } },
  });
  const [, tick] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const promotion = query.data?.promotion;
  const startedAt = promotion?.startedAt;
  const endsAt = promotion?.endsAt;
  const now = clock.current ? clock.current.serverAt + Math.max(0, performance.now() - clock.current.monotonicAt) : null;
  const valid = query.isFetchedAfterMount && !query.isError && query.data?.suspended === false && promotion?.active === true &&
    promotion.code === OUTAGE_RECOVERY_CODE && promotion.percent === OUTAGE_RECOVERY_PERCENT && endsAt === OUTAGE_RECOVERY_ENDS_AT &&
    typeof startedAt === "number" && Number.isFinite(startedAt) && typeof endsAt === "number" && Number.isFinite(endsAt) &&
    now !== null && startedAt <= now && now < endsAt && endsAt > startedAt;
  const open = valid && dismissed !== startedAt && !wasDismissed(startedAt!);

  useEffect(() => {
    if (!open || typeof endsAt !== "number") return;
    const interval = window.setInterval(() => tick(value => value + 1), 1000);
    const deadline = window.setTimeout(() => tick(value => value + 1), Math.max(0, Math.min(endsAt - (now ?? endsAt), 2_147_483_647)));
    return () => { window.clearInterval(interval); window.clearTimeout(deadline); };
  }, [open, endsAt, query.dataUpdatedAt]);

  function dismiss() {
    if (typeof startedAt !== "number") return;
    dismissedInDocument.add(startedAt);
    try { sessionStorage.setItem(`${DISMISS_PREFIX}${startedAt}`, "1"); } catch { /* In-memory dismissal still works when storage is blocked. */ }
    setDismissed(startedAt);
  }

  // Unmount, rather than animate out, as soon as the authoritative window expires.
  if (!open || typeof endsAt !== "number" || now === null) return null;
  const remainingMinutes = Math.ceil((endsAt - now) / 60_000);
  const remainingHours = Math.floor(remainingMinutes / 60);
  const deadlineText = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(endsAt - 1);

  return (
    <Dialog open onOpenChange={value => { if (!value) dismiss(); }}>
      <DialogContent dir="rtl" data-behavior-private="true" data-testid="outage-recovery-popup" showCloseButton={false} className="block max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-[1.75rem] border-[#dfd0c9] bg-[#fbf8f2] p-0 text-right text-[#191265] shadow-[0_24px_90px_rgba(25,18,101,0.2)] sm:max-w-[540px] motion-reduce:animate-none" style={{ fontFamily: "Rubik, sans-serif" }}>
        <DialogClose aria-label="סגירת ההטבה" className="absolute left-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full text-[#66596b] hover:bg-[#efe4df] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265]"><X aria-hidden="true" className="h-5 w-5" /></DialogClose>
        <div className="px-6 pb-5 pt-6 sm:px-9 sm:pt-7">
          <div className="mb-4 flex items-center gap-3 pl-11">
            <img src="https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-about_1da3754a.jpg" alt="הילית כספי" width={56} height={56} referrerPolicy="no-referrer" className="h-14 w-14 shrink-0 rounded-full border-2 border-white object-cover object-top shadow-sm" />
            <div><p className="text-sm font-medium">ממני, אליכם</p><p className="mt-1 text-xs text-[#66596b]">הילית כספי <Heart aria-hidden="true" className="mr-1 inline h-3 w-3 text-[#a56879]" /></p></div>
          </div>
          <DialogTitle className="text-[1.7rem] font-semibold leading-[1.25] tracking-tight sm:text-[2rem]">רציתי להחזיר לכם <br />קצת אהבה</DialogTitle>
          <DialogDescription className="mt-3 text-sm leading-6 text-[#514966]">אני מצטערת על התקלה ועל ההמתנה. עכשיו אפשר שוב להמשיך לתשלום, ורציתי להגיד תודה על הסבלנות שלכם, עם מחווה מהלב.</DialogDescription>
        </div>
        <div className="relative mx-3 overflow-hidden rounded-2xl bg-[#ead5d5] px-4 pb-5 pt-4 text-center sm:mx-5">
          <Heart aria-hidden="true" className="pointer-events-none absolute -left-5 top-5 h-28 w-28 -rotate-12 text-[#d3afb6]/35" strokeWidth={0.8} />
          <p className="relative text-xs font-medium text-[#665064]">מחווה חדפעמית בעקבות התקלה</p>
          <p className="relative mt-1 leading-none"><bdi className="text-[5.75rem] font-semibold tracking-[-0.06em] sm:text-[6.5rem]">20%</bdi><span className="mr-2 text-xl font-medium">הנחה</span></p>
          <p className="relative mt-3 text-lg font-semibold leading-6">הטבה כזו עוד לא הייתה, <br />והיא לא תחזור</p>
          <p className="relative mt-2 text-xs leading-5 text-[#665064]">עד 29.12 בשעה 23:59, לפי שעון ישראל</p>
        </div>
        <RecoveryCode />
        <div className="px-6 pb-5 pt-3 sm:px-9">
          <p className="mb-2 text-center text-xs text-[#66596b]">לאן הלב לוקח אתכם?</p>
          <nav aria-label="בחירת שירות" className="flex flex-wrap justify-center gap-2">{PRODUCTS.map(product => <a key={product.path} href={`${product.path}?coupon=LOVE20`} onClick={dismiss} className="flex min-h-11 items-center justify-center rounded-full border border-[#d9c9c4] px-4 py-2 text-sm font-medium transition-colors hover:border-[#a56879] hover:bg-[#f2e5e3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265] motion-reduce:transition-none">{product.label}</a>)}</nav>
        </div>
        <div className="border-t border-[#e3d8d0] bg-[#f4ede5] px-6 pb-3 pt-4 text-center sm:px-9">
          <p className="text-sm font-medium leading-6">עד סוף יום שלישי, 29.12, לפי שעון ישראל.</p>
          <p className="mt-1 text-xs leading-5 text-[#66596b]"><time dateTime={new Date(endsAt).toISOString()}>{deadlineText}</time></p>
          <p data-testid="outage-countdown" className="text-xs leading-5 text-[#66596b]">נותרו {remainingHours > 0 ? `${remainingHours} שעות ו־` : ""}{remainingMinutes % 60} דקות.</p>
          <p className="mt-2 text-xs leading-5 text-[#66596b]">לא כולל מנוי Plus. ללא כפל קופונים. תנאי ההטבה והמחיר הסופי בקופה.</p>
          <DialogClose className="mt-2 min-h-11 text-xs font-medium text-[#66596b] underline underline-offset-4">אפשר לסגור ולהמשיך באתר</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A public status-only transport: HTTP Date supplies server time, with no identity or staff headers. */
function PublicRecoveryStatus() {
  const queryClient = useQueryClient();
  const clock = useRef<ServerClock | null>(null);
  const [client] = useState(() => trpc.createClient({
    links: [httpLink({
      url: "/api/trpc",
      transformer: superjson,
      async fetch(input, init) {
        const requestAt = performance.now();
        const response = await globalThis.fetch(input, { ...init, credentials: "same-origin", cache: "no-store" });
        const receivedAt = performance.now();
        const serverAt = Date.parse(response.headers.get("date") ?? "");
        // HTTP Date has one-second precision. Include transit time and the rounding
        // margin so the popup may close slightly early, never knowingly late.
        clock.current = response.ok && Number.isFinite(serverAt) ? { serverAt: serverAt + (receivedAt - requestAt) + 1000, monotonicAt: receivedAt } : null;
        return response;
      },
    })],
  }));
  return <trpc.Provider client={client} queryClient={queryClient}><RecoveryNotice clock={clock} /></trpc.Provider>;
}

export default function OutageRecoveryPopup() {
  const [location] = useLocation();
  const url = `${location}${window.location.search}${window.location.hash}`;
  if (!isOutagePopupPage(url)) return null;
  return <PublicRecoveryStatus />;
}

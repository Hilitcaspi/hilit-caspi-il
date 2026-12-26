import { useRef, useState, useEffect, type MutableRefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { httpLink } from "@trpc/client";
import superjson from "superjson";
import { Heart, X } from "lucide-react";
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
      <DialogContent dir="rtl" data-behavior-private="true" data-testid="outage-recovery-popup" showCloseButton={false} className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl border-[#dfd4ec] bg-[#fbf8f2] p-5 text-right text-[#191265] sm:max-w-lg sm:p-8 motion-reduce:animate-none" style={{ fontFamily: "Rubik, sans-serif" }}>
        <DialogClose aria-label="סגירת ההטבה" className="absolute left-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-[#6d5a80] hover:bg-[#eee7f4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265]"><X aria-hidden="true" className="h-5 w-5" /></DialogClose>
        <div className="flex items-center gap-3 pl-11"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#f3eef8]"><Heart aria-hidden="true" className="h-6 w-6" /></span><p className="text-sm font-medium text-[#6d5a80]">מהלב, הילית כספי</p></div>
        <DialogTitle className="mt-1 text-2xl font-bold leading-snug">חזרנו, עם מחווה מהלב</DialogTitle>
        <DialogDescription className="text-sm leading-7 text-[#5e5271]">אני מצטערת על העיכוב בזמן התקלה. אפשר שוב להמשיך לתשלום, והכנתי הטבה מיוחדת כאות תודה על הסבלנות.</DialogDescription>
        <div className="rounded-2xl border border-[#dfd4ec] bg-[#f3eef8] p-5 text-center">
          <p className="text-sm font-medium">מחווה חדפעמית בעקבות התקלה</p>
          <p className="mt-2 text-4xl font-bold"><bdi>20%</bdi><span className="mr-2 text-xl">הנחה</span></p>
          <p className="mt-3 text-xs text-[#6d5a80]">קוד ההטבה בקופה</p><p dir="ltr" className="mt-1 select-all text-2xl font-bold tracking-wider">LOVE20</p>
        </div>
        <p className="text-sm leading-7">אפשר להכיר את המאגר, המדריך, הקורס, הפגישה האישית וקליק אישי. תנאי ההטבה והמחיר הסופי נבדקים בקופה, ללא שילוב אוטומטי עם הטבות אחרות.</p>
        <nav aria-label="בחירת שירות" className="flex flex-wrap gap-2">{PRODUCTS.map(product => <a key={product.path} href={`${product.path}?coupon=LOVE20`} onClick={dismiss} className="flex min-h-11 items-center justify-center rounded-xl border border-[#d8cde8] bg-white px-4 py-2 text-sm font-semibold hover:bg-[#f3eef8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265]">{product.label}</a>)}</nav>
        <div className="rounded-xl bg-white px-4 py-3 text-xs leading-6 text-[#5e5271]"><p className="font-semibold text-[#191265]">עד סוף יום שלישי, 29.12, לפי שעון ישראל.</p><p>ההטבה מסתיימת ב־<time dateTime={new Date(endsAt).toISOString()}>{deadlineText}</time>, באותו מועד לכולם.</p><p data-testid="outage-countdown">נותרו {remainingHours > 0 ? `${remainingHours} שעות ו־` : ""}{remainingMinutes % 60} דקות.</p></div>
        <DialogClose className="min-h-11 rounded-xl text-sm font-medium text-[#6d5a80] underline underline-offset-4">אפשר לסגור ולהמשיך באתר</DialogClose>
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

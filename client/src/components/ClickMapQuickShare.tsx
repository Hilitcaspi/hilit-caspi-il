import { useId, useState } from "react";
import { ChevronDown, MessageCircle, RefreshCw } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import {
  buildClickMapMessages,
  clickMapWhatsAppPhone,
  clickMapWhatsAppUrl,
} from "@shared/clickMapSharing";

const buttonClass =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#191265]/40";
const shareClass = `${buttonClass} border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100`;

/** Staff-only convenience control. No mutations, token creation or sending. */
export default function ClickMapQuickShare({ singleId }: { singleId: number }) {
  const { user, loading, error } = useAuth();
  const authorized =
    !loading &&
    !error &&
    Boolean(
      user &&
        (user.role === "admin" ||
          ("isTeamMember" in user && user.isTeamMember === true))
    );
  if (!authorized) return null;
  if (!Number.isSafeInteger(singleId) || singleId < 1 || singleId > 2147483647)
    return (
      <span dir="rtl" className="text-xs text-[#665a77]" role="status">
        שיתוף מפת קליק אינו זמין: מזהה הפרופיל אינו תקין.
      </span>
    );

  // Remount the query observer and expansion state on identity changes. An old
  // request may finish in its own cache, but never becomes another person's UI.
  return (
    <QuickShareControls
      key={`${singleId}:${user?.id ?? "staff"}`}
      singleId={singleId}
      authorized={authorized}
    />
  );
}

function QuickShareControls({
  singleId,
  authorized,
}: {
  singleId: number;
  authorized: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const query = trpc.clickMap.get.useQuery(
    { singleId },
    {
      enabled: authorized && expanded,
      retry: false,
      staleTime: 0,
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
    }
  );
  const data =
    query.data?.profile.id === singleId && !query.isPlaceholderData
      ? query.data
      : undefined;
  const loading = query.isFetching || query.isPending;
  let messages: ReturnType<typeof buildClickMapMessages> | null = null;
  let unavailable = "";

  if (expanded && !loading) {
    if (query.isError)
      unavailable =
        "לא ניתן לטעון מצב שיתוף עדכני. ייתכן שהפרופיל אינו זמין לקליק אישי. לא נוצרה מפה ולא הוחלף קישור.";
    else if (!data)
      unavailable =
        "לא נמצאה מפת קליק זמינה לפרופיל הזה. אפשר לפתוח את העורך ולבדוק; לא נוצרה מפה אוטומטית.";
    else if (!data.published)
      unavailable =
        "טרם פורסמה מפה. יש לבדוק ולפרסם בעורך את מפת ההכנה או את סיכום הפגישה לפני שיתוף. הטיוטה אינה משותפת.";
    else if (
      !data.link.active ||
      data.link.expiresAt === null ||
      data.link.expiresAt <= Date.now()
    )
      unavailable =
        "אין קישור אישי פעיל. יש לבדוק בעורך אם הקישור בוטל או פג תוקפו; אין כאן יצירה או החלפה אוטומטית.";
    else if (!data.link.url)
      unavailable =
        "קיים קישור פעיל, אך הכתובת שלו אינה זמינה לשחזור. יש לבדוק בעורך ולהחליף רק באישור מפורש; הקישור לא הוחלף כאן.";
    else {
      try {
        messages = buildClickMapMessages({
          firstName: data.profile.firstName,
          url: data.link.url,
          document: data.published,
          preparation: data.preparation?.answers ?? null,
          profileContext: data.profileContext,
        });
      } catch {
        unavailable =
          "הכתובת האישית אינה תקינה לשיתוף. יש לבדוק את הקישור בעורך; לא שונה דבר.";
      }
    }
  }

  // Omitted phase is the legacy after-meeting contract. Never rely on the
  // helper's after -> before fallback, or send preparation for an after map.
  const publishedBefore = data?.published?.phase === "before";
  const canBefore = Boolean(messages && publishedBefore);
  const canAfter = Boolean(messages && data?.published && !publishedBefore);
  const readyText = canBefore
    ? messages!.beforeWhatsApp
    : canAfter
      ? messages!.afterWhatsApp
      : null;

  return (
    <div
      dir="rtl"
      className="min-w-0 max-w-full text-[#191265]"
      onClick={event => event.stopPropagation()}
    >
      <button
        type="button"
        data-testid={`click-map-quick-share-trigger-${singleId}`}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={event => {
          event.stopPropagation();
          setExpanded(current => !current);
        }}
        className={`${buttonClass} border-[#191265]/20 bg-[#f3eef8] hover:bg-[#e9e0f3]`}
      >
        <MessageCircle size={14} aria-hidden="true" />
        שיתוף מפת קליק
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {expanded && (
        <section
          id={panelId}
          data-testid={`click-map-quick-share-panel-${singleId}`}
          aria-label="שיתוף מפת קליק ב־WhatsApp"
          aria-busy={loading}
          className="mt-2 min-w-0 max-w-md max-h-[min(70dvh,28rem)] overflow-y-auto overscroll-contain rounded-xl border border-[#191265]/15 bg-white p-3 text-xs [overflow-wrap:anywhere]"
          onClick={event => event.stopPropagation()}
        >
          <p className="leading-5 text-[#665a77]">
            פתיחת WhatsApp מכינה טיוטת הודעה בלבד. יש לבדוק את הנמען והנוסח
            וללחוץ על שליחה בעצמך; אין שליחה אוטומטית.
          </p>
          {loading ? (
            <p role="status" className="mt-2 leading-5">
              טוענת את המפה המפורסמת והקישור הפעיל… השיתוף מושבת עד לסיום
              הטעינה.
            </p>
          ) : unavailable ? (
            <p
              role={query.isError ? "alert" : "status"}
              className="mt-2 leading-5 text-amber-900"
            >
              {unavailable}
            </p>
          ) : messages ? (
            <p role="status" className="mt-2 leading-5">
              {data?.profile.firstName} · גרסה מפורסמת {data?.publishedRevision}
              {publishedBefore
                ? " · מפת הכנה לפני הפגישה. סיכום אחרי הפגישה עדיין אינו זמין."
                : " · סיכום אחרי הפגישה. לשיתוף הכנה יש לפרסם מפת הכנה בעורך."}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {canBefore ? (
              <a
                data-testid={`click-map-quick-share-before-${singleId}`}
                href={clickMapWhatsAppUrl(
                  data?.profile.phone,
                  messages!.beforeWhatsApp
                )}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                className={shareClass}
              >
                WhatsApp לפני הפגישה
              </a>
            ) : (
              <button type="button" disabled className={shareClass}>
                WhatsApp לפני הפגישה
              </button>
            )}
            {canAfter ? (
              <a
                data-testid={`click-map-quick-share-after-${singleId}`}
                href={clickMapWhatsAppUrl(
                  data?.profile.phone,
                  messages!.afterWhatsApp
                )}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                className={shareClass}
              >
                WhatsApp אחרי הפגישה
              </a>
            ) : (
              <button type="button" disabled className={shareClass}>
                WhatsApp אחרי הפגישה
              </button>
            )}
          </div>
          {readyText && (
            <>
              {!clickMapWhatsAppPhone(data?.profile.phone) && (
                <p className="mt-2 leading-5 text-[#665a77]">
                  אין מספר טלפון יחיד ותקין בפרופיל. WhatsApp ייפתח ללא נמען; יש
                  לבחור את האדם המתאים ידנית.
                </p>
              )}
              <details className="mt-2">
                <summary className="cursor-pointer py-1 font-medium">
                  בדיקת נוסח לפני פתיחה
                </summary>
                <p className="mt-1 whitespace-pre-wrap break-words leading-5 text-[#665a77]">
                  {readyText}
                </p>
              </details>
            </>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <a
              href={`/crm/click-map/${singleId}`}
              className="font-medium underline underline-offset-4"
            >
              פתיחת עורך מפת הקליק
            </a>
            <button
              type="button"
              disabled={loading}
              onClick={() => void query.refetch()}
              className={`${buttonClass} border-[#191265]/15 hover:bg-[#f3eef8]`}
            >
              <RefreshCw size={12} aria-hidden="true" /> רענון מצב השיתוף
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

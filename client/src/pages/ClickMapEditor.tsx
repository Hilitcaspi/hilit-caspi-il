import { useEffect, useRef, useState } from "react";
import { useRoute } from "wouter";
import {
  Copy,
  Download,
  Eye,
  Link2,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { clickMapReturnHref } from "@/lib/clickNavigation";
import {
  CLICK_MAP_AREAS,
  CLICK_MAP_KINDS,
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_EXERCISES,
  CLICK_MAP_RESPONSE_LABELS,
  CLICK_MAP_SOURCES,
  clickMapDocumentSchema,
  clickMapPublishable,
  clickMapShareUrl,
  type ClickMapDocument,
  type ClickMapPoint,
  type ClickMapPreparation,
  type ClickMapProfileContext,
  type ClickMapResponse,
} from "@shared/clickMap";
import ClickMapView, {
  ClickMapPreferenceEditor,
  clickMapPreferenceSections,
  type ClickMapPreferenceSection,
  clickMapDate,
  clickMapErrorCode,
  clickMapField,
  clickMapPanel,
  clickMapPrimaryButton,
  clickMapSecondaryButton,
} from "@/components/ClickMapView";

import ClickMapProfile from "@/components/ClickMapProfileContext";
import {
  buildClickMapMessages,
  clickMapWhatsAppUrl,
} from "@shared/clickMapSharing";
import { downloadClickMapWorksheet } from "@shared/clickMapWorksheet";
import { downloadClickMapExport } from "@shared/clickMapExport";
import type { ClickMapRefinement } from "@shared/clickMapRefinement";
import type { ClickMapCompletion } from "@shared/clickMapCompletion";
import {
  CLICK_MAP_ACTIVITY_LABELS,
  ClickMapReviewButton,
  clickMapCompletionStatus,
} from "@/components/ClickMapActivity";

type PointSection = "priorities" | "flexibility" | "watchFor";
type CompassItem = ClickMapDocument["compass"][number];
const pointSections: { key: PointSection; title: string; hint: string }[] = [
  {
    key: "priorities",
    title: "מה חשוב בחיפוש",
    hint: "נקודות מרכזיות לבחירת ההצעות. לפחות נקודה אחת נדרשת לפרסום.",
  },
  {
    key: "flexibility",
    title: "הגמישות שסוכמה",
    hint: "רק גמישות שסוכמה עם האדם; לא מסיקים פתיחות לבד.",
  },
  {
    key: "watchFor",
    title: "לשים לב בתחילת ההיכרות",
    hint: "נקודות לשיחה ולהתבוננות, לא מסקנות על מועמדים אחרים.",
  },
];

export function clickMapSingleId(value: string | undefined): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id <= 2147483647 ? id : null;
}

function SourceSelect({
  value,
  onChange,
}: {
  value: ClickMapPoint["source"];
  onChange: (value: ClickMapPoint["source"]) => void;
}) {
  return (
    <label className="block min-w-0 text-xs font-medium">
      מקור הנקודה
      <select
        value={value}
        onChange={event =>
          onChange(event.target.value as ClickMapPoint["source"])
        }
        className={clickMapField}
      >
        {Object.entries(CLICK_MAP_SOURCES).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

function PointsEditor({
  title,
  hint,
  points,
  onChange,
}: {
  title: string;
  hint: string;
  points: ClickMapPoint[];
  onChange: (points: ClickMapPoint[]) => void;
}) {
  const update = (index: number, patch: Partial<ClickMapPoint>) =>
    onChange(
      points.map((point, i) => (i === index ? { ...point, ...patch } : point))
    );
  return (
    <section className={clickMapPanel} aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium">{title}</h2>
        <span className="text-xs text-[#665a77]">{points.length}/8 נקודות</span>
      </div>
      <p className="mt-2 text-xs leading-6 text-[#665a77]">{hint}</p>
      <div className="mt-4 space-y-4">
        {points.map((point, index) => (
          <div
            key={index}
            className="rounded-xl border border-[#191265]/10 bg-[#fbf8f2] p-4"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-medium">נקודה {index + 1}</p>
              <button
                type="button"
                aria-label={`הסרת נקודה ${index + 1} מתוך ${title}`}
                onClick={() => onChange(points.filter((_, i) => i !== index))}
                className={clickMapSecondaryButton}
              >
                <Trash2 size={15} aria-hidden="true" /> הסרה
              </button>
            </div>
            <label className="block text-sm font-medium">
              כותרת הנקודה · חובה
              <textarea
                rows={2}
                maxLength={240}
                required
                value={point.title}
                autoComplete="off"
                onChange={event => update(index, { title: event.target.value })}
                className={`${clickMapField} resize-y`}
              />
            </label>
            <label className="mt-3 block text-xs font-medium">
              פרט קצר
              <textarea
                rows={3}
                maxLength={1000}
                value={point.detail}
                autoComplete="off"
                onChange={event =>
                  update(index, { detail: event.target.value })
                }
                className={`${clickMapField} resize-y`}
              />
            </label>
            <div className="mt-3">
              <SourceSelect
                value={point.source}
                onChange={source => update(index, { source })}
              />
            </div>
          </div>
        ))}
      </div>
      <button
        type="button"
        disabled={points.length >= 8}
        onClick={() =>
          onChange([...points, { title: "", detail: "", source: "said" }])
        }
        className={`${clickMapSecondaryButton} mt-4`}
      >
        <Plus size={16} aria-hidden="true" /> הוספת נקודה
      </button>
    </section>
  );
}

function CompassEditor({
  items,
  onChange,
}: {
  items: ClickMapDocument["compass"];
  onChange: (items: ClickMapDocument["compass"]) => void;
}) {
  const update = (
    area: CompassItem["area"],
    patch: Partial<Omit<CompassItem, "area">>
  ) => {
    const item = items.find(item => item.area === area);
    onChange(
      item
        ? items.map(item => (item.area === area ? { ...item, ...patch } : item))
        : [
            ...items,
            { area, summary: "", kind: "clarify", source: "open", ...patch },
          ]
    );
  };
  return (
    <section className={clickMapPanel} aria-label="עריכת מצפן הקשר">
      <h2 className="text-lg font-medium">מצפן הקשר · שישה תחומים</h2>
      <p className="mt-2 text-xs leading-6 text-[#665a77]">
        תחום שעדיין לא סוכם יופיע כנושא פתוח לבירור. אין ציונים או אחוזים.
      </p>
      <div className="mt-5 grid min-w-0 gap-4 md:grid-cols-2">
        {Object.entries(CLICK_MAP_AREAS).map(([key, label]) => {
          const area = key as CompassItem["area"];
          const item = items.find(item => item.area === area);
          return (
            <div
              key={area}
              className="min-w-0 rounded-xl border border-[#191265]/10 bg-[#f3eef8]/50 p-4"
            >
              <h3 className="text-sm font-medium">{label}</h3>
              <label className="mt-3 block text-xs font-medium">
                סיכום התחום
                <textarea
                  rows={3}
                  maxLength={600}
                  value={item?.summary ?? ""}
                  autoComplete="off"
                  onChange={event =>
                    update(area, { summary: event.target.value })
                  }
                  className={`${clickMapField} resize-y`}
                />
              </label>
              <label className="mt-3 block text-xs font-medium">
                משמעות בחיפוש
                <select
                  value={item?.kind ?? "clarify"}
                  onChange={event =>
                    update(area, {
                      kind: event.target.value as CompassItem["kind"],
                    })
                  }
                  className={clickMapField}
                >
                  {Object.entries(CLICK_MAP_KINDS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="mt-3">
                <SourceSelect
                  value={item?.source ?? "open"}
                  onChange={source => update(area, { source })}
                />
              </div>
              {item && (
                <button
                  type="button"
                  className={`${clickMapSecondaryButton} mt-3`}
                  onClick={() =>
                    onChange(items.filter(item => item.area !== area))
                  }
                >
                  איפוס התחום לבירור
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function AuthorizedEditor({ singleId }: { singleId: number }) {
  const query = trpc.clickMap.get.useQuery(
    { singleId },
    { enabled: true, retry: false, refetchOnWindowFocus: false }
  );
  if (!query.data)
    return (
      <div className={`${clickMapPanel} mx-auto mt-8 max-w-2xl`}>
        {query.isPending ? (
          <p role="status">טוענת את מפת הקליק…</p>
        ) : (
          <>
            <h1 className="text-xl font-medium">לא ניתן לפתוח את המפה</h1>
            <p role="alert" className="mt-3 text-sm leading-7 text-[#665a77]">
              ייתכן שהפרופיל אינו זמין לקליק אישי או שהטעינה נכשלה. לא נוצרה מפה
              חדשה.
            </p>
            <button
              className={`${clickMapSecondaryButton} mt-4`}
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
            >
              <RefreshCw size={16} aria-hidden="true" /> ניסיון נוסף
            </button>
          </>
        )}
      </div>
    );
  return (
    <DraftWorkspace
      singleId={singleId}
      data={query.data}
      refreshing={query.isFetching}
      refreshError={query.isError}
      refetch={query.refetch}
    />
  );
}

type DateValue = string | number | Date | null;
type TeamData = {
  profile: {
    id: number;
    firstName: string;
    gender: "male" | "female";
    phone?: string | null;
  };
  profileContext?: ClickMapProfileContext;
  draft: ClickMapDocument;
  revision: number;
  published: ClickMapDocument | null;
  publishedRevision: number | null;
  publishedAt: DateValue;
  preparation: { answers: ClickMapPreparation; updatedAt: DateValue } | null;
  refinement?: (ClickMapRefinement & { updatedAt: number }) | null;
  completion?: ClickMapCompletion | null;
  response:
    | (ClickMapResponse & { revision: number; updatedAt: DateValue })
    | null;
  link: { active: boolean; expiresAt: DateValue; url?: string | null };
};
function DraftWorkspace({
  singleId,
  data,
  refreshing,
  refreshError,
  refetch,
}: {
  singleId: number;
  data: TeamData;
  refreshing: boolean;
  refreshError: boolean;
  refetch: () => Promise<unknown>;
}) {
  const [document, setDocument] = useState<ClickMapDocument>(() =>
    structuredClone(data.draft)
  );
  const [baseline, setBaseline] = useState(() => JSON.stringify(data.draft));
  const [revision, setRevision] = useState(data.revision);
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    "publish" | "prep" | "revoke" | null
  >(null);
  const [link, setLink] = useState<
    | {
        url: string | null;
        expiresAt: string | number | Date | null;
      }
    | null
    | undefined
  >(undefined);
  const [copyMessage, setCopyMessage] = useState("");
  const [copyFallback, setCopyFallback] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const save = trpc.clickMap.save.useMutation();
  const publish = trpc.clickMap.publish.useMutation();
  const createLink = trpc.clickMap.createLink.useMutation();
  const revoke = trpc.clickMap.revoke.useMutation();
  const dirty = JSON.stringify(document) !== baseline;
  const busy =
    save.isPending ||
    publish.isPending ||
    createLink.isPending ||
    revoke.isPending;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    // Background metadata refresh must not replace an edited or conflicted draft.
    if (
      !dirty &&
      !conflict &&
      data.revision >= revision &&
      data.revision !== revision
    ) {
      setDocument(structuredClone(data.draft));
      setBaseline(JSON.stringify(data.draft));
      setRevision(data.revision);
    }
  }, [data.draft, data.revision, dirty, conflict, revision]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const change = <K extends keyof ClickMapDocument>(
    key: K,
    value: ClickMapDocument[K]
  ) => {
    setDocument(current => ({ ...current, [key]: value }));
    setMessage("");
  };
  const explicitRefresh = async () => {
    if (
      busy ||
      (dirty &&
        !window.confirm(
          "יש שינויים שלא נשמרו. טעינה מחדש תחליף אותם בטיוטה שבשרת. להמשיך?"
        ))
    )
      return;
    setError("");
    // Only an explicit, successful refresh can discard local text after conflict.
    const result = (await refetch()) as { data?: TeamData; error?: unknown };
    if (result.error || !result.data) {
      setError("הטיוטה לא רועננה. הטקסט המקומי נשאר ללא שינוי.");
      return;
    }
    setDocument(structuredClone(result.data.draft));
    setBaseline(JSON.stringify(result.data.draft));
    setRevision(result.data.revision);
    setConflict(false);
    setMessage("הטיוטה נטענה מחדש מהשרת.");
  };
  const failure = (value: unknown, fallback: string) => {
    if (clickMapErrorCode(value) === "CONFLICT") {
      setConflict(true);
      setError(
        "הגרסה השתנתה בשרת. השינויים המקומיים לא נדרסו ולא נשמרו. אפשר להעתיק טקסט לפני טעינה מפורשת של הטיוטה העדכנית."
      );
    } else setError(fallback);
  };
  const manageLink = async () => {
    if (busy || !confirmAction) return;
    setError("");
    setMessage("");
    setCopyMessage("");
    const action = confirmAction;
    setConfirmAction(null);
    try {
      if (action === "publish") {
        if (dirty || conflict || !clickMapPublishable(document)) return;
        const result = await publish.mutateAsync({
          singleId,
          expectedRevision: revision,
        });
        if (result.token)
          setLink({
            url: clickMapShareUrl(result.token),
            expiresAt: result.expiresAt,
          });
        setMessage(
          `גרסה ${result.revision} פורסמה באותו עמוד אישי. ${result.token ? "נוצר קישור כי לא היה קישור פעיל." : "הקישור הפעיל נשמר ולא הוחלף."} לא נשלחה הודעה.`
        );
      } else if (action === "prep") {
        const result = await createLink.mutateAsync({ singleId });
        setLink({
          url: clickMapShareUrl(result.token),
          expiresAt: result.expiresAt,
        });
        setMessage(
          "נוצר קישור אישי חדש והקישור הקודם בוטל. כל התשובות נשמרו. המפה לא פורסמה ולא נשלחה הודעה."
        );
      } else {
        await revoke.mutateAsync({ singleId });
        setLink(null);
        setMessage("הקישור האישי בוטל. לא נשלחה הודעה.");
      }
      await refetch();
    } catch (value) {
      failure(
        value,
        "הפעולה לא הושלמה. אין אישור שנוצר או בוטל קישור. יש לרענן את המצב לפני ניסיון נוסף."
      );
    }
  };

  const activeLink = link !== undefined ? link !== null : data.link.active;
  const shareUrl = activeLink ? (link?.url ?? data.link.url ?? "") : "";
  const publishedBefore = data.published?.phase === "before";
  const draftBefore = document.phase === "before";
  let messages: ReturnType<typeof buildClickMapMessages> | null = null;
  if (shareUrl) {
    try {
      messages = buildClickMapMessages({
        firstName: data.profile.firstName,
        url: shareUrl,
        document: data.published,
        preparation: data.preparation?.answers ?? null,
        profileContext: data.profileContext,
      });
    } catch {
      /* A legacy or invalid URL must never be offered as a share message. */
    }
  }
  const copyText = async (text: string, success: string) => {
    setCopyMessage("");
    setCopyFallback("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("unavailable");
      await navigator.clipboard.writeText(text);
      setCopyMessage(success);
    } catch {
      setCopyFallback(text);
      setCopyMessage(
        "ההעתקה האוטומטית אינה זמינה. אפשר לבחור ולהעתיק ידנית את הטקסט בשדה שמופיע כאן. לא נשלחה הודעה."
      );
    }
  };
  const incorporationPoints =
    (data.preparation?.answers.additions?.trim() ?? "")
      .match(/[\s\S]{1,850}/g)
      ?.map((part, index) => ({
        title: `תוספת בכתב של ${data.profile.firstName.slice(0, 80)} · ${index + 1}`,
        detail: `המילים שלך · תוספת שנכתבה בעמוד האישי:\n${part}`,
        source: "written" as const,
      })) ?? [];
  const incorporate = (section: "watchFor" | "priorities") => {
    if (
      busy ||
      !incorporationPoints.length ||
      document[section].length + incorporationPoints.length > 8
    )
      return;
    change(section, [...document[section], ...incorporationPoints]);
    setMessage(
      "התוספת הכתובה נכנסה לטיוטה עם מקור ברור. יש לשמור ולפרסם בנפרד; הפרופיל והמפה המפורסמת לא השתנו."
    );
  };

  const responseStale =
    data.response !== null && data.response.revision !== data.publishedRevision;
  const refinementStale =
    Boolean(data.refinement) &&
    (!data.published ||
      data.refinement?.baseRevision !== data.publishedRevision);
  const completionStatus = clickMapCompletionStatus(
    data.completion,
    data.publishedRevision,
    Boolean(data.preparation) || (Boolean(data.refinement) && !refinementStale)
  );
  return (
    <div className="mx-auto max-w-6xl min-w-0 space-y-6 py-6 sm:py-9">
      <a href={clickMapReturnHref(singleId, window.location.search)} className={clickMapSecondaryButton} data-click-map-member-return>
        חזרה לכרטיס הקליק של {data.profile.firstName}
      </a>
      <header className="rounded-2xl bg-[#f3eef8] p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-xs text-[#665a77]">
              <ShieldCheck size={16} aria-hidden="true" /> סביבת עבודה לצוות
              בלבד
            </p>
            <h1 className="mt-3 break-words text-2xl font-medium">
              מפת הקליק · {data.profile.firstName}
            </h1>
            <p className="mt-3 text-sm text-[#665a77]">
              {draftBefore
                ? "לפני הפגישה · מידע ידוע והכנה"
                : "אחרי הפגישה · סיכום אישי"}{" "}
              · טיוטה {revision} ·{" "}
              {dirty ? "יש שינויים שלא נשמרו" : "כל השינויים בטיוטה שמורים"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPreview(current => !current)}
              className={clickMapSecondaryButton}
            >
              <Eye size={16} aria-hidden="true" />
              {preview ? "חזרה לעריכה" : "תצוגה מקדימה"}
            </button>
            <button
              type="button"
              onClick={() => void explicitRefresh()}
              disabled={busy || refreshing}
              className={clickMapSecondaryButton}
            >
              <RefreshCw size={16} aria-hidden="true" /> טעינה מחדש
            </button>
          </div>
        </div>
        <p className="mt-4 text-xs leading-6 text-[#665a77]">
          שמירת טיוטה אינה פרסום. פרסום חושף רק את הגרסה השמורה, ולא את העריכה
          המקומית. אין שינוי בפרופיל ואין שליחת הודעות.
        </p>
      </header>
      {refreshError && (
        <p
          role="alert"
          className="rounded-xl bg-amber-50 p-4 text-sm leading-7 text-amber-900"
        >
          רענון הנתונים נכשל. מוצג המידע האחרון שנטען, ולא מצב מעודכן. הטקסט
          המקומי נשמר בעמוד.
        </p>
      )}
      {data.revision > revision && (
        <p
          role="alert"
          className="rounded-xl bg-amber-50 p-4 text-sm leading-7 text-amber-900"
        >
          בשרת קיימת טיוטה חדשה יותר ({data.revision}). העריכה המקומית לא
          הוחלפה. יש לטעון מחדש לפני שמירה או פרסום.
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm leading-7 text-rose-900"
        >
          {error}
          {conflict && (
            <button
              type="button"
              onClick={() => void explicitRefresh()}
              disabled={busy || refreshing}
              className={`${clickMapSecondaryButton} mt-3`}
            >
              טעינת הטיוטה העדכנית
            </button>
          )}
        </div>
      )}
      {message && (
        <p
          role="status"
          className="rounded-xl bg-[#f3eef8] p-4 text-sm leading-7"
        >
          {message}
        </p>
      )}

      <ClickMapProfile context={data.profileContext} />
      <section className={clickMapPanel} aria-label="מצב האישור הסופי">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-medium">מצב האישור הסופי</h2>
            <p
              className={`mt-2 text-sm font-medium ${completionStatus === "finalized" ? "text-emerald-800" : "text-[#665a77]"}`}
            >
              {publishedBefore
                ? "לפני הפגישה · שאלות הכנה בלבד, ללא אישור סופי"
                : data.published
                  ? CLICK_MAP_ACTIVITY_LABELS[completionStatus]
                  : "טרם פורסמה מפה · טרם אושר סופית"}
            </p>
            {!publishedBefore &&
            completionStatus === "finalized" &&
            data.completion ? (
              <p className="mt-2 text-xs leading-6 text-[#665a77]">
                אושר במפורש בעמוד האישי ·{" "}
                {clickMapDate(data.completion.confirmedAt)} · שעון ישראל · גרסה{" "}
                {data.completion.publishedRevision}
                {data.completion.reviewedAt === null ? " · טרם נקרא בצוות" : ""}
              </p>
            ) : (
              <p className="mt-2 text-xs leading-6 text-[#665a77]">
                {completionStatus === "edited"
                  ? `תשובות או עריכה אישית נשמרו ${clickMapDate(data.preparation?.updatedAt ?? data.refinement?.updatedAt)} · שעון ישראל. `
                  : ""}
                {publishedBefore
                  ? "שאלות ההכנה ניתנות למילוי בעמוד האישי. אישור סופי זמין רק לאחר פרסום סיכום אחרי הפגישה."
                  : "שמירת עריכה או תגובה למפה אינה אישור סופי. נדרש אישור מפורש לנוסח הנוכחי."}
              </p>
            )}
            {!publishedBefore &&
              data.completion &&
              completionStatus !== "finalized" && (
                <p className="mt-2 text-xs leading-6 text-[#665a77]">
                  אישור קודם מ־{clickMapDate(data.completion.confirmedAt)} ·
                  שעון ישראל, לגרסה {data.completion.publishedRevision}, אינו
                  תקף לנוסח הנוכחי.
                </p>
              )}
          </div>
          {!publishedBefore &&
            completionStatus === "finalized" &&
            data.completion && (
              <ClickMapReviewButton
                key={`${singleId}:${data.completion.confirmedAt}`}
                singleId={singleId}
                completion={data.completion}
              />
            )}
        </div>
        <p className="mt-3 text-xs leading-6 text-[#665a77]">
          האישור מופיע בלוח פעילות מפת הקליק ב־CRM. פתיחת המפה אינה מסמנת אותו
          כנקרא. אין שליחת דוא״ל או התראת דפדפן.
        </p>
      </section>
      {data.refinement && (
        <section
          className={clickMapPanel}
          aria-label="הגרסה האישית השמורה לצוות"
        >
          <h2 className="text-lg font-medium">
            הדיוק האישי של {data.profile.firstName}
          </h2>
          <p className="mt-2 text-sm leading-7 text-[#665a77]">
            גרסה עצמית שנשמרה בעמוד האישי, ולא סיכום חדש או אישור של הילית.
            תצוגה לקריאה בלבד; אינה מועתקת לטיוטה ואינה נשמרת או מתפרסמת על ידי
            הצוות אוטומטית.
          </p>
          <p className="mt-2 text-xs leading-7 text-[#665a77]">
            מבוססת על פרסום {data.refinement.baseRevision} · נשמרה{" "}
            {clickMapDate(data.refinement.updatedAt)} · שעון ישראל
          </p>
          {refinementStale ? (
            <p
              role="status"
              className="mt-3 rounded-xl bg-amber-50 p-4 text-sm leading-7 text-amber-900"
            >
              הדיוק האישי מתייחס לגרסה קודמת, ולא למפה המפורסמת הנוכחית
              {data.publishedRevision != null
                ? ` (${data.publishedRevision})`
                : ""}
              . הוא נשמר לעיון בלבד ואינו נכלל בהורדת המפה הנוכחית.
            </p>
          ) : (
            <p className="mt-3 text-sm leading-7">
              הדיוק האישי מתייחס לגרסה המפורסמת הנוכחית ונכלל בהורדת המפה.
            </p>
          )}
          <details className="mt-4 rounded-xl border border-[#191265]/10 p-4">
            <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">
              צפייה במפה העצמית ובתשובות לשאלות הפתוחות
            </summary>
            <div className="mt-4">
              <ClickMapView
                document={data.refinement.document}
                firstName={data.profile.firstName}
                gender={data.profile.gender}
                ownerVersion
                openAnswers={data.refinement.openAnswers}
              />
            </div>
          </details>
        </section>
      )}
      <section className={clickMapPanel} aria-label="שיתוף העמוד האישי ופרסום">
        <h2 className="flex items-center gap-2 text-lg font-medium">
          <Link2 size={19} aria-hidden="true" />
          שיתוף העמוד האישי
        </h2>
        <p className="mt-2 text-sm leading-7 text-[#665a77]">
          פתיחת WhatsApp מכינה הודעה בלבד; השליחה נעשית ידנית על ידך. אין משלוח
          אוטומטי.
        </p>
        <p className="mt-2 text-xs leading-7 text-[#665a77]">
          {data.published
            ? `גרסה מפורסמת: ${data.publishedRevision} · ${clickMapDate(data.publishedAt)}`
            : "עדיין אין מפה מפורסמת."}{" "}
          {activeLink
            ? `קישור פעיל עד ${clickMapDate(link?.expiresAt ?? data.link.expiresAt)}.`
            : "אין קישור אישי פעיל."}
        </p>
        {activeLink && !shareUrl && (
          <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs leading-7 text-amber-900">
            זהו קישור ישן שהכתובת שלו אינה זמינה להצגה מחדש. כדי לשתף יש לבצע
            החלפה מפורשת אחת; הקישור הישן יבוטל, וכל התשובות יישמרו.
          </p>
        )}
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {messages ? (
            <a
              href={clickMapWhatsAppUrl(
                data.profile.phone,
                messages.beforeWhatsApp
              )}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className={clickMapPrimaryButton}
            >
              WhatsApp לפני הפגישה
            </a>
          ) : (
            <button disabled type="button" className={clickMapPrimaryButton}>
              WhatsApp לפני הפגישה
            </button>
          )}
          {messages && data.published && !publishedBefore ? (
            <a
              href={clickMapWhatsAppUrl(
                data.profile.phone,
                messages.afterWhatsApp
              )}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className={clickMapSecondaryButton}
            >
              WhatsApp המפה אחרי הפגישה
            </a>
          ) : (
            <button disabled type="button" className={clickMapSecondaryButton}>
              WhatsApp המפה אחרי הפגישה
            </button>
          )}
          <button
            type="button"
            disabled={!messages}
            className={clickMapSecondaryButton}
            onClick={() =>
              messages &&
              void copyText(
                messages.beforeSms,
                "ה-SMS הועתק. יש לשלוח אותו ידנית."
              )
            }
          >
            <Copy size={16} aria-hidden="true" />
            העתקת SMS לפני הפגישה
          </button>
          <button
            type="button"
            disabled={downloading}
            className={clickMapSecondaryButton}
            onClick={async () => {
              setDownloading(true);
              setError("");
              try {
                await downloadClickMapWorksheet({
                  firstName: data.profile.firstName,
                  profileContext: data.profileContext,
                  answers: data.preparation?.answers,
                  document: data.published,
                });
              } catch {
                setError(
                  "דף העבודה לא הורד. הנתונים נשארו ללא שינוי; אפשר לנסות שוב."
                );
              } finally {
                setDownloading(false);
              }
            }}
          >
            <Download size={16} aria-hidden="true" />
            {downloading ? "מכינה דף עבודה…" : "הורדת דף עבודה"}
          </button>
          {data.published && (
            <button
              type="button"
              disabled={exporting}
              className={clickMapSecondaryButton}
              onClick={async () => {
                setExporting(true);
                setError("");
                try {
                  await downloadClickMapExport({
                    firstName: data.profile.firstName,
                    gender: data.profile.gender,
                    profileContext: data.profileContext,
                    document: data.published,
                    publishedRevision: data.publishedRevision,
                    preparation: data.preparation?.answers,
                    refinement: data.refinement,
                    completion: data.completion,
                  });
                } catch {
                  setError(
                    "המפה המלאה לא הורדה. הנתונים נשארו ללא שינוי; אפשר לנסות שוב."
                  );
                } finally {
                  setExporting(false);
                }
              }}
            >
              <Download size={16} aria-hidden="true" />
              {exporting ? "מכינה את המפה המלאה…" : "הורדת המפה המלאה · Word"}
            </button>
          )}
        </div>
        {data.published && (
          <p className="mt-3 text-xs leading-7 text-[#665a77]">
            הורדת המפה המלאה כוללת רק את הפרסום והתשובות שנשמרו
            {data.refinement && !refinementStale
              ? ", כולל הדיוק העצמי הנוכחי"
              : ""}
            . שינויים מקומיים בטיוטה אינם נכללים. הקובץ נוצר במחשב, ללא שמירה או
            שינוי בפרופיל.
          </p>
        )}
        {messages && (
          <details className="mt-4 rounded-xl border border-[#191265]/10 px-4">
            <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
              נוסחי ההודעות · לבדיקה לפני שליחה
            </summary>
            <div className="space-y-4 pb-4">
              {[
                {
                  title: "WhatsApp לפני הפגישה",
                  text: messages.beforeWhatsApp,
                },
                {
                  title: "WhatsApp המפה אחרי הפגישה",
                  text: messages.afterWhatsApp,
                },
                { title: "SMS לפני הפגישה", text: messages.beforeSms },
              ]
                .filter(
                  item =>
                    !publishedBefore ||
                    item.title !== "WhatsApp המפה אחרי הפגישה"
                )
                .map(item => (
                  <div key={item.title}>
                    <h3 className="text-xs font-medium">{item.title}</h3>
                    <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-6">
                      {item.text}
                    </p>
                  </div>
                ))}
            </div>
          </details>
        )}
        {shareUrl && (
          <div className="mt-4 min-w-0 rounded-xl bg-[#fbf8f2] p-4">
            <label className="block text-sm font-medium">
              הקישור האישי · לאדם המתאים בלבד
              <input
                type="text"
                readOnly
                dir="ltr"
                value={shareUrl}
                onFocus={event => event.currentTarget.select()}
                className={`${clickMapField} text-left`}
              />
            </label>
            <button
              type="button"
              className={`${clickMapSecondaryButton} mt-2`}
              onClick={() =>
                void copyText(shareUrl, "הקישור הועתק. לא נשלחה הודעה.")
              }
            >
              <Copy size={16} aria-hidden="true" />
              העתקת הקישור
            </button>
          </div>
        )}
        {copyFallback && (
          <label className="mt-3 block text-xs font-medium">
            טקסט להעתקה ידנית
            <textarea
              readOnly
              rows={4}
              value={copyFallback}
              onFocus={event => event.currentTarget.select()}
              className={clickMapField}
            />
          </label>
        )}
        {copyMessage && (
          <p role="status" className="mt-3 text-xs leading-6">
            {copyMessage}
          </p>
        )}
        <div className="mt-5 border-t border-[#191265]/10 pt-4">
          <h3 className="text-sm font-medium">פרסום וניהול הקישור</h3>
          <p className="mt-2 text-xs leading-7 text-[#665a77]">
            פרסום מעדכן את המפה באותו עמוד ובאותו קישור פעיל. רק החלפה מפורשת של
            הקישור מבטלת את הקודם; התשובות נשמרות.
          </p>
          {!clickMapPublishable(document) && (
            <p className="mt-2 text-xs leading-6 text-[#665a77]">
              {draftBefore
                ? "לפרסום מידע ידוע והכנה נדרשת פתיחה אישית."
                : "לפרסום נדרשים תיאור זוגיות רצויה ולפחות נקודה אחת של מה חשוב בחיפוש."}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={
                busy ||
                dirty ||
                conflict ||
                data.revision > revision ||
                !clickMapPublishable(document)
              }
              onClick={() => setConfirmAction("publish")}
              className={clickMapPrimaryButton}
            >
              {data.published ? "פרסום עדכון למפה" : "פרסום המפה"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmAction("prep")}
              className={clickMapSecondaryButton}
            >
              {activeLink ? "החלפת הקישור · ביטול הקודם" : "יצירת קישור אישי"}
            </button>
            <button
              type="button"
              disabled={busy || !activeLink}
              onClick={() => setConfirmAction("revoke")}
              className={clickMapSecondaryButton}
            >
              ביטול הקישור הקיים
            </button>
          </div>
        </div>
        {confirmAction && (
          <div
            className="mt-4 rounded-xl border border-[#191265]/20 bg-[#f3eef8] p-4"
            aria-label="אישור פעולה בקישור"
          >
            <p className="text-sm leading-7">
              {confirmAction === "publish"
                ? `לפרסם את הטיוטה השמורה ${revision}? ${activeLink ? "המפה תתעדכן באותו עמוד ובאותו קישור פעיל; הקישור לא יוחלף." : "אם אין קישור פעיל, ייווצר קישור אישי."} לא תישלח הודעה.`
                : confirmAction === "prep"
                  ? `${activeLink ? "להחליף את הקישור ולבטל את הקישור הקודם?" : "ליצור קישור אישי?"} כל התשובות יישמרו. הטיוטה לא תפורסם ולא תישלח הודעה.`
                  : "לבטל את הקישור הקיים? הוא לא יאפשר עוד גישה לעמוד. התשובות יישמרו."}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={
                  busy || (confirmAction === "publish" && (dirty || conflict))
                }
                onClick={() => void manageLink()}
                className={clickMapPrimaryButton}
              >
                אישור{" "}
                {confirmAction === "revoke"
                  ? "ביטול הקישור"
                  : confirmAction === "prep"
                    ? activeLink
                      ? "החלפת הקישור"
                      : "יצירת קישור"
                    : "פרסום המפה"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmAction(null)}
                className={clickMapSecondaryButton}
              >
                חזרה ללא פעולה
              </button>
            </div>
          </div>
        )}
        {busy && (
          <p role="status" className="mt-3 text-sm">
            הפעולה מתבצעת…
          </p>
        )}
        {data.published && (
          <details className="mt-5 rounded-xl border border-[#191265]/10 p-4">
            <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">
              סיכום הצוות המקורי · גרסה {data.publishedRevision} · לעיון פנימי
            </summary>
            <div className="mt-4">
              <ClickMapView
                document={data.published}
                firstName={data.profile.firstName}
                gender={data.profile.gender}
                additions={data.preparation?.answers.additions}
              />
            </div>
          </details>
        )}
      </section>

      {data.preparation?.answers.additions?.trim() && (
        <section className={clickMapPanel} aria-label="המילים האישיות לצד המפה">
          <h2 className="text-lg font-medium">
            הנקודות שלך במפה · תוספות בכתב
          </h2>
          <p className="mt-2 text-xs leading-6 text-[#665a77]">
            המילים של {data.profile.firstName}, לצד המפה ולא חלק מהסיכום של
            הילית. שילוב בטיוטה דורש בחירה מפורשת.
          </p>
          <blockquote className="mt-3 whitespace-pre-wrap break-words rounded-xl bg-[#f3eef8] p-4 text-sm leading-7">
            {data.preparation.answers.additions}
          </blockquote>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={
                busy ||
                document.watchFor.length + incorporationPoints.length > 8 ||
                incorporationPoints.every(point =>
                  document.watchFor.some(
                    existing => existing.detail === point.detail
                  )
                )
              }
              onClick={() => incorporate("watchFor")}
              className={clickMapSecondaryButton}
            >
              שילוב בטיוטה · לשים לב בהיכרות
            </button>
            <button
              type="button"
              disabled={
                busy ||
                document.priorities.length + incorporationPoints.length > 8 ||
                incorporationPoints.every(point =>
                  document.priorities.some(
                    existing => existing.detail === point.detail
                  )
                )
              }
              onClick={() => incorporate("priorities")}
              className={clickMapSecondaryButton}
            >
              שילוב בטיוטה · מה חשוב בחיפוש
            </button>
          </div>
          <p className="mt-2 text-xs leading-6 text-[#665a77]">
            השילוב מסומן כתוספת בכתב; אין שמירה או פרסום אוטומטיים. עד 8 נקודות
            בכל חלק.
          </p>
        </section>
      )}

      <form
        aria-label="עריכת טיוטת מפת הקליק"
        onSubmit={async event => {
          event.preventDefault();
          if (busy || !dirty || conflict || data.revision > revision) return;
          setError("");
          setMessage("");
          const parsed = clickMapDocumentSchema.safeParse(document);
          if (!parsed.success) {
            setError(
              "הטיוטה לא נשמרה. נדרשת כותרת לכל נקודה ושאלה: עד 12 העדפות בכל סעיף חדש ועד 8 נקודות בכל חלק אחר. יש לבדוק גם את מגבלות האורך."
            );
            return;
          }
          try {
            const result = await save.mutateAsync({
              singleId,
              expectedRevision: revision,
              document: parsed.data,
            });
            setDocument(parsed.data);
            setBaseline(JSON.stringify(parsed.data));
            setRevision(result.revision);
            setMessage(
              `טיוטה ${result.revision} נשמרה. היא לא פורסמה ולא נשלחה הודעה.`
            );
            await refetch();
          } catch (value) {
            failure(
              value,
              "הטיוטה לא נשמרה. השינויים נשארו בעמוד; אפשר לנסות שוב."
            );
          }
        }}
      >
        {preview ? (
          <ClickMapView
            document={document}
            firstName={data.profile.firstName}
            gender={data.profile.gender}
            additions={data.preparation?.answers.additions}
            preview
          />
        ) : (
          <fieldset disabled={busy} className="min-w-0 space-y-5">
            <section
              className={clickMapPanel}
              aria-label="הפתיחה והזוגיות הרצויה"
            >
              <h2 className="text-lg font-medium">פנייה אישית והכיוון לקשר</h2>
              <label className="mt-4 block text-sm font-medium">
                שלב המפה
                <select
                  aria-label="שלב המפה"
                  value={document.phase ?? "after"}
                  onChange={event =>
                    change("phase", event.target.value as "before" | "after")
                  }
                  className={clickMapField}
                >
                  <option value="before">לפני הפגישה · מידע ידוע והכנה</option>
                  <option value="after">אחרי הפגישה · סיכום אישי</option>
                </select>
              </label>
              <label className="mt-4 block text-sm font-medium">
                הפתיחה מהילית
                <textarea
                  rows={5}
                  maxLength={1800}
                  autoComplete="off"
                  value={document.intro}
                  onChange={event => change("intro", event.target.value)}
                  className={`${clickMapField} resize-y`}
                />
              </label>
              <label className="mt-5 block text-sm font-medium">
                הזוגיות הרצויה{!draftBefore && " · נדרש לפרסום"}
                <textarea
                  rows={5}
                  maxLength={1800}
                  autoComplete="off"
                  value={document.relationship}
                  onChange={event => change("relationship", event.target.value)}
                  className={`${clickMapField} resize-y`}
                />
              </label>
            </section>
            {(
              Object.keys(
                clickMapPreferenceSections
              ) as ClickMapPreferenceSection[]
            ).map(section => (
              <section
                key={section}
                className={clickMapPanel}
                aria-label={clickMapPreferenceSections[section]}
              >
                <h2 className="text-lg font-medium">
                  {clickMapPreferenceSections[section]}
                </h2>
                <p className="my-3 text-xs leading-6 text-[#665a77]">
                  רק מידע שנאמר, נכתב או ידוע מהפרופיל. יש להפריד העדפה, גמישות
                  וגבול; אין להסיק סירוב ממידע חסר.
                </p>
                <ClickMapPreferenceEditor
                  section={section}
                  preferences={document[section] ?? []}
                  onChange={preferences => change(section, preferences)}
                  showSources
                />
              </section>
            ))}
            <CompassEditor
              items={document.compass}
              onChange={items => change("compass", items)}
            />
            {pointSections.map(section => (
              <PointsEditor
                key={section.key}
                title={section.title}
                hint={section.hint}
                points={document[section.key]}
                onChange={points => change(section.key, points)}
              />
            ))}
            <section className={clickMapPanel} aria-label="עריכת שאלות פתוחות">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-medium">שאלות פתוחות</h2>
                <span className="text-xs text-[#665a77]">
                  {document.openQuestions.length}/8
                </span>
              </div>
              <div className="mt-4 space-y-3">
                {document.openQuestions.map((question, index) => (
                  <div
                    key={index}
                    className="min-w-0 rounded-xl bg-[#f3eef8]/50 p-3"
                  >
                    <label className="block text-xs font-medium">
                      שאלה {index + 1}
                      <textarea
                        rows={2}
                        required
                        maxLength={240}
                        autoComplete="off"
                        value={question}
                        onChange={event =>
                          change(
                            "openQuestions",
                            document.openQuestions.map((value, i) =>
                              i === index ? event.target.value : value
                            )
                          )
                        }
                        className={`${clickMapField} resize-y`}
                      />
                    </label>
                    <button
                      type="button"
                      aria-label={`הסרת שאלה ${index + 1}`}
                      onClick={() =>
                        change(
                          "openQuestions",
                          document.openQuestions.filter((_, i) => i !== index)
                        )
                      }
                      className={`${clickMapSecondaryButton} mt-2`}
                    >
                      <Trash2 size={15} aria-hidden="true" /> הסרה
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={document.openQuestions.length >= 8}
                onClick={() =>
                  change("openQuestions", [...document.openQuestions, ""])
                }
                className={`${clickMapSecondaryButton} mt-4`}
              >
                <Plus size={16} aria-hidden="true" /> הוספת שאלה
              </button>
            </section>
          </fieldset>
        )}
        <div className="sticky bottom-0 z-10 mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-[#191265]/15 bg-[#fbf8f2]/95 p-3 shadow-sm backdrop-blur-sm">
          <button
            type="submit"
            disabled={!dirty || busy || conflict || data.revision > revision}
            className={clickMapPrimaryButton}
          >
            <Save size={16} aria-hidden="true" />
            {save.isPending ? "שומרת טיוטה…" : "שמירת טיוטה"}
          </button>
          <span className="text-xs text-[#665a77]">
            {dirty
              ? "שינויים שטרם נשמרו · לא יפורסמו"
              : "הטיוטה שמורה · אפשר לפרסם במפורש"}
          </span>
        </div>
      </form>

      <section className={clickMapPanel} aria-label="תשובות ותגובה לצוות">
        <h2 className="text-lg font-medium">תשובות והדיוק האישי</h2>
        <p className="mt-2 text-xs leading-6 text-[#665a77]">
          תגובות קודמות נשמרות לעיון בלבד; גם תגובה שסומנה כמדויקת אינה אישור
          סופי לנוסח.
        </p>
        {data.response ? (
          <div
            className={`mt-4 rounded-xl border p-4 ${responseStale ? "border-amber-200 bg-amber-50" : "border-[#191265]/10 bg-[#f3eef8]"}`}
          >
            <h3 className="text-sm font-medium">
              {CLICK_MAP_RESPONSE_LABELS[data.response.status]} · תגובה לגרסה{" "}
              {data.response.revision}
            </h3>
            {responseStale && (
              <p className="mt-2 text-sm font-medium text-amber-900">
                תגובה לגרסה קודמת — אינה אישור או תגובה לגרסה המפורסמת הנוכחית.
              </p>
            )}
            {data.response.text && (
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-7">
                {data.response.text}
              </p>
            )}
            <p className="mt-3 text-xs text-[#665a77]">
              נשמרה {clickMapDate(data.response.updatedAt)} · שעון ישראל
            </p>
          </div>
        ) : (
          <p className="mt-3 text-sm text-[#665a77]">
            עדיין לא נשמרה תגובה למפה.
          </p>
        )}
        <details className="mt-5 rounded-xl border border-[#191265]/10 p-4">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#191265]">
            התשובות האישיות ושאלות העבודה
            {data.preparation
              ? ` · נשמרו ${clickMapDate(data.preparation.updatedAt)}`
              : " · טרם נשמרו"}
          </summary>
          <dl className="mt-3 space-y-5">
            {CLICK_MAP_QUESTIONS.map(question => (
              <div key={question.id}>
                <dt className="text-sm font-medium">
                  {question.title}
                  <span className="mr-2 text-xs font-normal text-[#665a77]">
                    {question.phase === "before" ? "לפני הפגישה" : "בפגישה"}
                  </span>
                </dt>
                <dd className="mt-2 whitespace-pre-wrap break-words text-sm leading-7 text-[#534965]">
                  {Object.prototype.hasOwnProperty.call(
                    data.preparation?.answers ?? {},
                    question.id
                  )
                    ? data.preparation?.answers[question.id]?.trim() ||
                      "טרם נענתה"
                    : data.profileContext?.knownAnswers[
                        question.id as "family" | "distance" | "pace"
                      ] || "טרם נענתה"}
                </dd>
                <dd className="mt-1 text-xs leading-6 text-[#665a77]">
                  {!Object.prototype.hasOwnProperty.call(
                    data.preparation?.answers ?? {},
                    question.id
                  ) &&
                    data.profileContext?.knownAnswers[
                      question.id as "family" | "distance" | "pace"
                    ] && (
                      <span className="block">
                        נקודת פתיחה מהפרופיל · נדרשת השלמה בפגישה, לא תשובה
                        מפורטת.
                      </span>
                    )}
                  {question.hint}
                </dd>
              </div>
            ))}
          </dl>
        </details>
        <details className="mt-3 rounded-xl border border-[#191265]/10 p-4">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">
            התרגולים האישיים · לבחירה, לא שאלות חובה
          </summary>
          <dl className="mt-3 space-y-4">
            {CLICK_MAP_EXERCISES.map(exercise => (
              <div key={exercise.id}>
                <dt className="text-sm font-medium">{exercise.title}</dt>
                <dd className="mt-2 whitespace-pre-wrap break-words text-sm leading-7">
                  {data.preparation?.answers[exercise.id]?.trim() ||
                    "לא מולא · לא חובה"}
                </dd>
                <dd className="mt-1 text-xs text-[#665a77]">
                  מילים שנכתבו בעמוד האישי, לא סיכום של הילית.
                </dd>
              </div>
            ))}
          </dl>
        </details>
        <button
          type="button"
          disabled={busy || refreshing}
          onClick={() => void refetch()}
          className={`${clickMapSecondaryButton} mt-4`}
        >
          <RefreshCw size={16} aria-hidden="true" /> רענון תשובות ומצב פרסום
        </button>
      </section>
    </div>
  );
}

export default function ClickMapEditor() {
  const { user, loading, error, refresh } = useAuth();
  const [, params] = useRoute("/crm/click-map/:singleId");
  const singleId = clickMapSingleId(params?.singleId);
  const authorized =
    !loading &&
    !error &&
    Boolean(
      user &&
        (user.role === "admin" ||
          ("isTeamMember" in user && user.isTeamMember === true))
    );
  return (
    <main
      dir="rtl"
      style={{ fontFamily: "Rubik, sans-serif" }}
      className="min-h-screen bg-[#fbf8f2] px-4 text-[#191265] sm:px-7"
    >
      <nav className="mx-auto flex max-w-6xl items-center border-b border-[#191265]/15 py-4">
        <a href={clickMapReturnHref(singleId, window.location.search)} className={clickMapSecondaryButton}>
          {singleId === null ? "חזרה לטאב קליק" : "חזרה לכרטיס הקליק שממנו נפתחה המפה"}
        </a>
      </nav>
      {loading ? (
        <p role="status" className="mx-auto max-w-2xl py-10">
          בודקת הרשאת צוות…
        </p>
      ) : !authorized ? (
        <section className={`${clickMapPanel} mx-auto mt-8 max-w-2xl`}>
          <h1 className="text-xl font-medium">העמוד זמין לצוות מורשה בלבד</h1>
          <p className="mt-3 text-sm leading-7 text-[#665a77]">
            {error
              ? "לא ניתן לאמת את ההרשאה כרגע. מידע אישי לא נטען."
              : "יש להתחבר לחשבון צוות כדי לערוך מפת קליק."}
          </p>
          {error && (
            <button
              type="button"
              onClick={() => void refresh()}
              className={`${clickMapSecondaryButton} mt-4`}
            >
              בדיקת הרשאה מחדש
            </button>
          )}
        </section>
      ) : singleId === null ? (
        <section className={`${clickMapPanel} mx-auto mt-8 max-w-2xl`}>
          <h1 className="text-xl font-medium">כתובת הפרופיל אינה תקינה</h1>
          <p className="mt-3 text-sm leading-7 text-[#665a77]">
            יש לפתוח את המפה מתוך כרטיס קליק אישי באזור הצוות. לא נטען או נוצר
            מידע.
          </p>
        </section>
      ) : (
        <AuthorizedEditor key={singleId} singleId={singleId} />
      )}
    </main>
  );
}

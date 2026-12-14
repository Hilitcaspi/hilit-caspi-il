import { useEffect, useRef, useState } from "react";
import { useRoute } from "wouter";
import {
  Copy,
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
import {
  CLICK_MAP_AREAS,
  CLICK_MAP_KINDS,
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_RESPONSE_LABELS,
  CLICK_MAP_SOURCES,
  clickMapDocumentSchema,
  clickMapPublishable,
  clickMapShareUrl,
  type ClickMapDocument,
  type ClickMapPoint,
  type ClickMapPreparation,
  type ClickMapResponse,
} from "@shared/clickMap";
import ClickMapView, {
  clickMapDate,
  clickMapErrorCode,
  clickMapField,
  clickMapPanel,
  clickMapPrimaryButton,
  clickMapSecondaryButton,
} from "@/components/ClickMapView";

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
  profile: { id: number; firstName: string; gender: "male" | "female" };
  draft: ClickMapDocument;
  revision: number;
  published: ClickMapDocument | null;
  publishedRevision: number | null;
  publishedAt: DateValue;
  preparation: { answers: ClickMapPreparation; updatedAt: DateValue } | null;
  response:
    | (ClickMapResponse & { revision: number; updatedAt: DateValue })
    | null;
  link: { active: boolean; expiresAt: DateValue };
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
  const [link, setLink] = useState<{
    url: string;
    expiresAt: string | number | Date | null;
  } | null>(null);
  const [copyMessage, setCopyMessage] = useState("");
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
    setLink(null);
    const action = confirmAction;
    setConfirmAction(null);
    try {
      if (action === "publish") {
        if (dirty || conflict || !clickMapPublishable(document)) return;
        const result = await publish.mutateAsync({
          singleId,
          expectedRevision: revision,
        });
        setLink({
          url: clickMapShareUrl(result.token),
          expiresAt: result.expiresAt,
        });
        setMessage(
          `גרסה ${result.revision} פורסמה ונוצר קישור חדש. הקישור הקודם בוטל. לא נשלחה הודעה.`
        );
      } else if (action === "prep") {
        const result = await createLink.mutateAsync({ singleId });
        setLink({
          url: clickMapShareUrl(result.token),
          expiresAt: result.expiresAt,
        });
        setMessage(
          "נוצר קישור אישי חדש והקישור הקודם בוטל. המפה לא פורסמה ולא נשלחה הודעה."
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

  const responseStale =
    data.response !== null && data.response.revision !== data.publishedRevision;
  return (
    <div className="mx-auto max-w-6xl min-w-0 space-y-6 py-6 sm:py-9">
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
              טיוטה {revision} ·{" "}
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
              "הטיוטה לא נשמרה. נדרשת כותרת לכל נקודה ושאלה, ועד 8 נקודות בכל חלק. יש לבדוק גם את מגבלות האורך."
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
                הזוגיות הרצויה · נדרש לפרסום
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

      <section className={clickMapPanel} aria-label="פרסום וקישורים אישיים">
        <h2 className="flex items-center gap-2 text-lg font-medium">
          <Link2 size={19} aria-hidden="true" /> פרסום וקישור אישי
        </h2>
        <p className="mt-3 text-sm leading-7 text-[#665a77]">
          {data.published
            ? `גרסה מפורסמת: ${data.publishedRevision} · ${clickMapDate(data.publishedAt)}`
            : "עדיין אין מפה מפורסמת."}
        </p>
        <p className="mt-2 text-xs leading-7 text-[#665a77]">
          {data.link.active
            ? `קישור פעיל עד ${clickMapDate(data.link.expiresAt)} לפי שעון ישראל.`
            : "אין קישור אישי פעיל."}{" "}
          מטעמי פרטיות, קישור קודם אינו מוצג מחדש.
        </p>
        <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs leading-7 text-amber-900">
          כל יצירת קישור חדש, גם בהכנה וגם בפרסום, מבטלת את הקישור הקודם. אם כבר
          פורסמה מפה, קישור ההכנה מאפשר גם לקרוא אותה. אין משלוח אוטומטי.
        </p>
        {!clickMapPublishable(document) && (
          <p className="mt-3 text-xs leading-6 text-[#665a77]">
            לפרסום נדרשים תיאור זוגיות רצויה ולפחות נקודה אחת של מה חשוב בחיפוש.
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-3">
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
            פרסום מפה ויצירת קישור חדש
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmAction("prep")}
            className={clickMapSecondaryButton}
          >
            קישור הכנה חדש
          </button>
          <button
            type="button"
            disabled={busy || (!data.link.active && !link)}
            onClick={() => setConfirmAction("revoke")}
            className={clickMapSecondaryButton}
          >
            ביטול הקישור הקיים
          </button>
        </div>
        {confirmAction && (
          <div
            className="mt-4 rounded-xl border border-[#191265]/20 bg-[#f3eef8] p-4"
            aria-label="אישור פעולה בקישור"
          >
            <p className="text-sm leading-7">
              {confirmAction === "publish"
                ? `לפרסם את הטיוטה השמורה ${revision} ולבטל את הקישור הקודם?`
                : confirmAction === "prep"
                  ? "ליצור קישור הכנה חדש ולבטל את הקישור הקודם, בלי לפרסם טיוטה?"
                  : "לבטל את הקישור הקיים? הוא לא יאפשר עוד גישה לעמוד."}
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
                    ? "יצירת קישור הכנה"
                    : "פרסום ויצירת קישור"}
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
        {link && (
          <div className="mt-5 min-w-0 rounded-xl border border-[#191265]/15 bg-[#fbf8f2] p-4">
            <label className="block text-sm font-medium">
              הקישור האישי החדש · להעתקה ושליחה ידנית בלבד
              <input
                type="text"
                readOnly
                dir="ltr"
                value={link.url}
                onFocus={event => event.currentTarget.select()}
                className={`${clickMapField} text-left`}
              />
            </label>
            <button
              type="button"
              className={`${clickMapSecondaryButton} mt-3`}
              onClick={async () => {
                try {
                  if (!navigator.clipboard?.writeText)
                    throw new Error("unavailable");
                  await navigator.clipboard.writeText(link.url);
                  setCopyMessage("הקישור הועתק. לא נשלחה הודעה.");
                } catch {
                  setCopyMessage(
                    "ההעתקה האוטומטית אינה זמינה. אפשר לבחור ולהעתיק ידנית את הקישור מהשדה שמעל."
                  );
                }
              }}
            >
              <Copy size={16} aria-hidden="true" /> העתקת הקישור
            </button>
            <p className="mt-2 text-xs leading-6 text-[#665a77]">
              תוקף עד {clickMapDate(link.expiresAt)} · שעון ישראל. הקישור מאפשר
              גישה למידע אישי; יש לשלוח רק לאדם המתאים.
            </p>
            {copyMessage && (
              <p role="status" className="mt-2 text-xs leading-6">
                {copyMessage}
              </p>
            )}
          </div>
        )}
        {data.published && (
          <details className="mt-5 rounded-xl border border-[#191265]/10 p-4">
            <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#191265]">
              צפייה בגרסה שפורסמה · {data.publishedRevision}
            </summary>
            <div className="mt-4">
              <ClickMapView
                document={data.published}
                firstName={data.profile.firstName}
                gender={data.profile.gender}
              />
            </div>
          </details>
        )}
      </section>

      <section className={clickMapPanel} aria-label="תשובות ותגובה לצוות">
        <h2 className="text-lg font-medium">תשובות והדיוק האישי</h2>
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
            תשובות הכנה ושאלות לפגישה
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
                  {data.preparation?.answers[question.id]?.trim() ||
                    "טרם נענתה"}
                </dd>
                <dd className="mt-1 text-xs leading-6 text-[#665a77]">
                  {question.hint}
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
        <a href="/crm" className={clickMapSecondaryButton}>
          חזרה לאזור הצוות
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

import { useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  CLICK_MAP_AREAS,
  CLICK_MAP_KINDS,
  clickMapDocumentSchema,
  type ClickMapDocument,
  type ClickMapPoint,
} from "@shared/clickMap";
import type { ClickMapRefinement } from "@shared/clickMapRefinement";
import ClickMapView, {
  clickMapDate,
  clickMapErrorCode,
  clickMapField,
  clickMapPanel,
  clickMapPrimaryButton,
  clickMapSecondaryButton,
} from "./ClickMapView";

export type SavedClickMapRefinement = ClickMapRefinement & {
  updatedAt: number;
};
const sections = [
  { key: "priorities", title: "מה חשוב בחיפוש" },
  { key: "flexibility", title: "הגמישות שלי" },
  { key: "watchFor", title: "לשים לב בתחילת ההיכרות" },
] as const;
const snapshot = (
  document: ClickMapDocument,
  openAnswers: ClickMapRefinement["openAnswers"]
) => JSON.stringify({ document, openAnswers });

export default function ClickMapOwnerWorkspace({
  token,
  published,
  publishedRevision,
  firstName,
  gender,
  refinement,
  preparationUpdatedAt,
  additions,
  onSaved,
  onReload,
  onDirtyChange,
}: {
  token: string;
  published: ClickMapDocument;
  publishedRevision: number;
  firstName: string;
  gender: "male" | "female";
  refinement?: SavedClickMapRefinement | null;
  preparationUpdatedAt: number | null;
  additions?: string;
  onSaved: (refinement: SavedClickMapRefinement) => void;
  onReload: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const currentRefinement =
    refinement?.baseRevision === publishedRevision ? refinement : null;
  const initialDocument = currentRefinement?.document ?? published;
  // Answers are keyed by the original question, not its position. A new publication
  // never reattaches an old answer to a different question at the same index.
  const initialAnswers = published.openQuestions.map(question => ({
    question,
    answer:
      refinement?.openAnswers.find(item => item.question === question)
        ?.answer ?? "",
  }));
  const [draft, setDraft] = useState<ClickMapDocument>(() =>
    structuredClone(initialDocument)
  );
  const [openAnswers, setOpenAnswers] = useState(() => initialAnswers);
  const [baseline, setBaseline] = useState(() =>
    snapshot(initialDocument, initialAnswers)
  );
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState(false);
  const save = trpc.clickMap.saveRefinement.useMutation();
  const dirty = snapshot(draft, openAnswers) !== baseline;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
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
    setDraft(current => ({ ...current, [key]: value }));
    setMessage("");
  };
  const updatePoint = (
    key: (typeof sections)[number]["key"],
    index: number,
    patch: Partial<ClickMapPoint>
  ) =>
    change(
      key,
      draft[key].map((point, i) =>
        i === index ? { ...point, ...patch } : point
      )
    );
  return (
    <div className="space-y-5">
      <section
        className={`${clickMapPanel} border-[#191265]/20`}
        aria-label="דיוק עצמי של המפה"
      >
        <h2 className="text-xl font-medium">המפה שלך, במילים המדויקות לך</h2>
        <p className="mt-2 text-sm leading-7 text-[#665a77]">
          אפשר לערוך את הסיכום, לענות על השאלות שנשארו ולהוסיף את מה שחשוב לך.
          אחרי שמירה הכול יופיע גם אצל הילית, בלי צורך בפגישה נוספת. המקור של
          הילית נשמר בנפרד.
        </p>
        <button
          type="button"
          className={`${clickMapPrimaryButton} mt-4`}
          aria-expanded={editing}
          aria-controls="owner-map-fields"
          onClick={() => setEditing(value => !value)}
        >
          {editing ? "סגירת עריכת הסיכום" : "עריכה ודיוק המפה"}
        </button>
        {currentRefinement && (
          <p className="mt-3 text-xs text-[#665a77]">
            הגרסה שלך נשמרה: {clickMapDate(currentRefinement.updatedAt)} · שעון
            ישראל
          </p>
        )}
        {refinement && !currentRefinement && (
          <div className="mt-4 rounded-xl bg-amber-50 p-3 text-sm leading-7 text-amber-900">
            הילית פרסמה גרסה חדשה. הדיוקים הקודמים שלך נשמרו בנפרד ואינם מחליפים
            אותה. תשובות לשאלות שלא השתנו נשארו בשדות להמשך.{" "}
            <details className="mt-2">
              <summary className="cursor-pointer">
                הגרסה האישית הקודמת שלך
              </summary>
              <div className="mt-3">
                <ClickMapView
                  document={refinement.document}
                  firstName={firstName}
                  gender={gender}
                  ownerVersion
                  openAnswers={refinement.openAnswers}
                />
              </div>
            </details>
          </div>
        )}
      </section>
      <ClickMapView
        document={currentRefinement?.document ?? published}
        firstName={firstName}
        gender={gender}
        additions={additions}
        ownerVersion={Boolean(currentRefinement)}
        hideOpenQuestions
      />
      <form
        aria-label="עריכת המפה ותשובות לשאלות פתוחות"
        className="space-y-5"
        onSubmit={async event => {
          event.preventDefault();
          if (!dirty || save.isPending || conflict) return;
          setError("");
          setMessage("");
          const parsed = clickMapDocumentSchema.safeParse(draft);
          if (
            !parsed.success ||
            openAnswers.some(item => item.answer.length > 1400)
          ) {
            setError(
              "הדיוקים לא נשמרו. יש למלא כותרת לכל נקודה ולבדוק את מגבלות האורך."
            );
            return;
          }
          try {
            const cleanedAnswers = openAnswers.map(item => ({
              ...item,
              answer: item.answer.trim(),
            }));
            const result = await save.mutateAsync({
              token,
              publishedRevision,
              expectedUpdatedAt: preparationUpdatedAt,
              document: parsed.data,
              openAnswers: cleanedAnswers,
            });
            setDraft(parsed.data);
            setOpenAnswers(cleanedAnswers);
            setBaseline(snapshot(parsed.data, cleanedAnswers));
            setEditing(false);
            onSaved({
              baseRevision: publishedRevision,
              document: parsed.data,
              openAnswers: cleanedAnswers,
              updatedAt: result.updatedAt,
            });
            setMessage(
              "הדיוקים והתשובות שלך נשמרו במפה ומופיעים גם אצל הילית. אפשר לחזור ולערוך, להוריד או להדפיס."
            );
          } catch (failure) {
            if (clickMapErrorCode(failure) === "CONFLICT") {
              setConflict(true);
              setError(
                "המפה או התשובות עודכנו ממקום אחר. הטקסט שלך נשאר כאן ולא נשמר. כדאי להעתיק אותו לפני טעינת העמוד העדכני."
              );
            } else
              setError(
                "השמירה לא הושלמה. הטקסט שלך נשאר כאן; אפשר לנסות שוב. אם הקישור פג או הוחלף, יש לבקש מהילית קישור חדש."
              );
          }
        }}
      >
        <fieldset disabled={save.isPending} className="min-w-0 space-y-5">
          {editing && (
            <div id="owner-map-fields" className={`${clickMapPanel} space-y-5`}>
              <h2 className="text-xl font-medium">דיוק הסיכום שלך</h2>
              <p className="text-xs leading-6 text-[#665a77]">
                זה הניסוח האישי שלך על בסיס הסיכום. השמירה אינה משנה את מפת
                הילית המקורית או את הפרופיל במאגר.
              </p>
              <label className="block text-sm font-medium">
                הפתיחה בניסוח שלך
                <textarea
                  rows={3}
                  maxLength={1800}
                  value={draft.intro}
                  onChange={event => change("intro", event.target.value)}
                  autoComplete="off"
                  className={clickMapField}
                />
              </label>
              <label className="block text-sm font-medium">
                הזוגיות שחשוב לי לבנות
                <textarea
                  aria-label="הזוגיות שחשוב לי לבנות"
                  rows={4}
                  maxLength={1800}
                  value={draft.relationship}
                  onChange={event => change("relationship", event.target.value)}
                  autoComplete="off"
                  className={clickMapField}
                />
              </label>
              {sections.map(section => (
                <section
                  key={section.key}
                  className="space-y-3 rounded-xl bg-[#f3eef8]/60 p-4"
                  aria-label={`דיוק ${section.title}`}
                >
                  <h3 className="font-medium">{section.title}</h3>
                  {draft[section.key].map((point, index) => (
                    <div key={index} className="rounded-xl bg-white p-3">
                      <label className="block text-sm">
                        {section.title} · כותרת {index + 1}
                        <textarea
                          rows={2}
                          required
                          maxLength={240}
                          value={point.title}
                          onChange={event =>
                            updatePoint(section.key, index, {
                              title: event.target.value,
                            })
                          }
                          autoComplete="off"
                          className={clickMapField}
                        />
                      </label>
                      <label className="mt-3 block text-sm">
                        {section.title} · פירוט {index + 1}
                        <textarea
                          rows={3}
                          maxLength={1000}
                          value={point.detail}
                          onChange={event =>
                            updatePoint(section.key, index, {
                              detail: event.target.value,
                            })
                          }
                          autoComplete="off"
                          className={clickMapField}
                        />
                      </label>
                      <button
                        type="button"
                        aria-label={`הסרת נקודה ${index + 1} מתוך ${section.title}`}
                        className={`${clickMapSecondaryButton} mt-3`}
                        onClick={() =>
                          change(
                            section.key,
                            draft[section.key].filter((_, i) => i !== index)
                          )
                        }
                      >
                        <Trash2 size={14} aria-hidden="true" /> הסרת נקודה
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={draft[section.key].length >= 8}
                    className={clickMapSecondaryButton}
                    onClick={() =>
                      change(section.key, [
                        ...draft[section.key],
                        { title: "", detail: "", source: "said" },
                      ])
                    }
                  >
                    <Plus size={14} aria-hidden="true" /> הוספת נקודה ·{" "}
                    {section.title}
                  </button>
                </section>
              ))}
              <details className="rounded-xl border border-[#191265]/10 px-4">
                <summary className="min-h-11 cursor-pointer py-3 font-medium">
                  דיוק ששת תחומי הקשר
                </summary>
                <div className="grid gap-4 pb-4 sm:grid-cols-2">
                  {Object.entries(CLICK_MAP_AREAS).map(([key, label]) => {
                    const area =
                      key as ClickMapDocument["compass"][number]["area"];
                    const item = draft.compass.find(
                      value => value.area === area
                    );
                    const update = (
                      patch: Partial<ClickMapDocument["compass"][number]>
                    ) =>
                      change(
                        "compass",
                        item
                          ? draft.compass.map(value =>
                              value.area === area
                                ? { ...value, ...patch }
                                : value
                            )
                          : [
                              ...draft.compass,
                              {
                                area,
                                summary: "",
                                kind: "clarify",
                                source: "open",
                                ...patch,
                              },
                            ]
                      );
                    return (
                      <div key={area}>
                        <label className="block text-sm">
                          {label} · הניסוח שלך
                          <textarea
                            rows={3}
                            maxLength={600}
                            value={item?.summary ?? ""}
                            onChange={event =>
                              update({ summary: event.target.value })
                            }
                            autoComplete="off"
                            className={clickMapField}
                          />
                        </label>
                        <label className="mt-2 block text-xs">
                          {label} · משמעות בחיפוש
                          <select
                            value={item?.kind ?? "clarify"}
                            onChange={event =>
                              update({
                                kind: event.target.value as
                                  | "anchor"
                                  | "flexible"
                                  | "clarify",
                              })
                            }
                            className={clickMapField}
                          >
                            {Object.entries(CLICK_MAP_KINDS).map(
                              ([value, title]) => (
                                <option key={value} value={value}>
                                  {value === "clarify" ? "פתוח להשלמה" : title}
                                </option>
                              )
                            )}
                          </select>
                        </label>
                      </div>
                    );
                  })}
                </div>
              </details>
            </div>
          )}
          {openAnswers.length > 0 && (
            <section
              className={`${clickMapPanel} bg-[#f3eef8]`}
              aria-label="מענה לשאלות פתוחות"
            >
              <h2 className="text-xl font-medium">השאלות שנשארו פתוחות</h2>
              <p className="mt-2 text-sm leading-7 text-[#665a77]">
                אפשר לענות כאן ולשמור. התשובות יצטרפו למפה ויהיו זמינות להילית,
                בלי לתאם פגישה נוספת.
              </p>
              <div className="mt-5 space-y-5">
                {openAnswers.map((item, index) => (
                  <label
                    key={item.question}
                    className="block text-sm font-medium"
                  >
                    {item.question}
                    <textarea
                      aria-label={item.question}
                      rows={3}
                      maxLength={1400}
                      value={item.answer}
                      autoComplete="off"
                      onChange={event => {
                        setOpenAnswers(current =>
                          current.map((answer, i) =>
                            i === index
                              ? { ...answer, answer: event.target.value }
                              : answer
                          )
                        );
                        setMessage("");
                      }}
                      className={clickMapField}
                    />
                  </label>
                ))}
              </div>
            </section>
          )}
          <div className={clickMapPanel}>
            {dirty && (
              <p className="mb-3 text-sm leading-7">
                יש שינויים שטרם נשמרו. יש לשמור כדי שיופיעו גם אצל הילית ובתוצר
                להורדה.
              </p>
            )}
            <button
              type="submit"
              disabled={!dirty || conflict}
              className={clickMapPrimaryButton}
            >
              {save.isPending ? "שמירת הדיוקים…" : "שמירת הדיוקים והתשובות"}
            </button>
            {error && (
              <p
                role="alert"
                className="mt-4 rounded-xl bg-rose-50 p-3 text-sm leading-7 text-rose-900"
              >
                {error}
              </p>
            )}
            {conflict && (
              <button
                type="button"
                className={`${clickMapSecondaryButton} mt-3`}
                onClick={() => {
                  if (
                    window.confirm(
                      "טעינה מחדש תסגור את הטקסט שלא נשמר. כדאי להעתיק אותו קודם. להמשיך?"
                    )
                  )
                    onReload();
                }}
              >
                טעינת העמוד העדכני
              </button>
            )}
            {message && (
              <p
                role="status"
                className="mt-4 rounded-xl bg-[#f3eef8] p-3 text-sm leading-7"
              >
                {message}
              </p>
            )}
          </div>
        </fieldset>
      </form>
      <details className={`${clickMapPanel} text-sm`}>
        <summary className="min-h-11 cursor-pointer py-2 font-medium">
          המפה המקורית של הילית · נשמרת בנפרד
        </summary>
        <div className="mt-4">
          <ClickMapView
            document={published}
            firstName={firstName}
            gender={gender}
          />
        </div>
      </details>
    </div>
  );
}

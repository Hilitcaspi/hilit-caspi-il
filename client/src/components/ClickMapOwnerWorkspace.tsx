import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  CLICK_MAP_AREAS,
  CLICK_MAP_KINDS,
  clickMapDocumentSchema,
  type ClickMapDocument,
  type ClickMapPoint,
} from "@shared/clickMap";
import type { ClickMapRefinement } from "@shared/clickMapRefinement";
import type { ClickMapCompletion } from "@shared/clickMapCompletion";
import ClickMapView, {
  ClickMapPreferenceEditor,
  clickMapDate,
  clickMapErrorCode,
  clickMapField,
  clickMapPanel,
  clickMapPrimaryButton,
  clickMapSecondaryButton,
  type ClickMapEditableSection,
} from "./ClickMapView";

export type SavedClickMapRefinement = ClickMapRefinement & {
  updatedAt: number;
};
const sections = {
  priorities: "מה חשוב בחיפוש",
  flexibility: "הגמישות שסיכמנו",
  watchFor: "לשים לב בתחילת ההיכרות",
} as const;
const snapshot = (
  document: ClickMapDocument,
  openAnswers: ClickMapRefinement["openAnswers"]
) => JSON.stringify({ document, openAnswers });
type Props = {
  token: string;
  published: ClickMapDocument;
  publishedRevision: number;
  firstName: string;
  gender: "male" | "female";
  refinement?: SavedClickMapRefinement | null;
  preparationUpdatedAt: number | null;
  completion?: ClickMapCompletion | null;
  additions?: string;
  onSaved: (refinement: SavedClickMapRefinement) => void;
  onFinalized: (completion: ClickMapCompletion, updatedAt: number) => void;
  onReload: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  otherDirty?: boolean;
};
export default function ClickMapOwnerWorkspace({
  token,
  published,
  publishedRevision,
  firstName,
  gender,
  refinement,
  preparationUpdatedAt,
  completion,
  additions,
  onSaved,
  onFinalized,
  onReload,
  onDirtyChange,
  otherDirty = false,
}: Props) {
  const currentRefinement =
    refinement?.baseRevision === publishedRevision ? refinement : null;
  const initialDocument = currentRefinement?.document ?? published;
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
    snapshot(
      initialDocument,
      refinement && !currentRefinement
        ? published.openQuestions.map(question => ({ question, answer: "" }))
        : initialAnswers
    )
  );
  const [activeSection, setActiveSection] =
    useState<ClickMapEditableSection | null>(null);
  const sectionStart = useRef<ClickMapDocument | null>(null);
  const [editingAnswers, setEditingAnswers] = useState(
    () =>
      new Set(
        initialAnswers
          .filter(item => !item.answer.trim())
          .map(item => item.question)
      )
  );
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState(false);
  const save = trpc.clickMap.saveRefinement.useMutation();
  const finalize = trpc.clickMap.finalize.useMutation();
  const dirty = snapshot(draft, openAnswers) !== baseline;
  const pending = save.isPending || finalize.isPending;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const isFinal = Boolean(completion?.isCurrent && !dirty && !otherDirty);
  useEffect(() => {
    onDirtyChange?.(dirty || activeSection !== null);
  }, [dirty, activeSection, onDirtyChange]);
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
    key: keyof typeof sections,
    index: number,
    patch: Partial<ClickMapPoint>
  ) =>
    change(
      key,
      draft[key].map((point, i) =>
        i === index ? { ...point, ...patch } : point
      )
    );
  const cancelSection = () => {
    if (sectionStart.current && activeSection) {
      const original = sectionStart.current;
      if (activeSection.startsWith("compass:"))
        change("compass", original.compass);
      else {
        const key = activeSection as
          | "intro"
          | "relationship"
          | "lookingFor"
          | "notForMe"
          | keyof typeof sections;
        change(key, original[key]);
      }
    }
    setActiveSection(null);
    setError("");
  };
  const saveChanges = async (event?: FormEvent) => {
    event?.preventDefault();
    if (pending || conflict) return;
    if (!dirty) {
      setActiveSection(null);
      return;
    }
    setError("");
    setMessage("");
    const parsed = clickMapDocumentSchema.safeParse(draft);
    if (
      !parsed.success ||
      openAnswers.some(item => item.answer.length > 1400)
    ) {
      setError("יש למלא כותרת לכל נקודה ולבדוק את מגבלות האורך לפני שמירה.");
      return;
    }
    const cleanedAnswers = openAnswers.map(item => ({
      ...item,
      answer: item.answer.trim(),
    }));
    try {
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
      setActiveSection(null);
      setEditingAnswers(
        new Set(
          cleanedAnswers.filter(item => !item.answer).map(item => item.question)
        )
      );
      onSaved({
        baseRevision: publishedRevision,
        document: parsed.data,
        openAnswers: cleanedAnswers,
        updatedAt: result.updatedAt,
      });
      setMessage("השינויים נשמרו במפה. בסיום יש ללחוץ על אישור הנוסח הסופי.");
    } catch (failure) {
      if (clickMapErrorCode(failure) === "CONFLICT") {
        setConflict(true);
        setError(
          "המפה עודכנה ממקום אחר. הטקסט שלך נשאר כאן ולא נשמר. יש להעתיק אותו לפני טעינת העמוד העדכני."
        );
      } else setError("השמירה לא הושלמה. הטקסט שלך נשאר כאן ואפשר לנסות שוב.");
    }
  };
  const renderEditor = (section: ClickMapEditableSection) => {
    let fields;
    if (section === "intro" || section === "relationship") {
      const title = section === "intro" ? "הסיכום האישי" : "הזוגיות הרצויה";
      fields = (
        <label className="block text-sm font-medium">
          {title}
          <textarea
            aria-label={title}
            rows={5}
            maxLength={1800}
            value={draft[section]}
            onChange={event => change(section, event.target.value)}
            autoComplete="off"
            className={clickMapField}
          />
        </label>
      );
    } else if (section.startsWith("compass:")) {
      const area = section.slice(8) as keyof typeof CLICK_MAP_AREAS;
      const item = draft.compass.find(point => point.area === area);
      const update = (patch: Partial<ClickMapDocument["compass"][number]>) =>
        change(
          "compass",
          item
            ? draft.compass.map(point =>
                point.area === area ? { ...point, ...patch } : point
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
      fields = (
        <>
          <label className="block text-sm font-medium">
            {CLICK_MAP_AREAS[area]}
            <textarea
              aria-label={CLICK_MAP_AREAS[area]}
              rows={4}
              maxLength={600}
              value={item?.summary ?? ""}
              onChange={event => update({ summary: event.target.value })}
              autoComplete="off"
              className={clickMapField}
            />
          </label>
          <label className="mt-3 block text-sm">
            משמעות בחיפוש
            <select
              aria-label={`משמעות בחיפוש: ${CLICK_MAP_AREAS[area]}`}
              value={item?.kind ?? "clarify"}
              onChange={event =>
                update({
                  kind: event.target.value as "anchor" | "flexible" | "clarify",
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
        </>
      );
    } else if (section === "lookingFor" || section === "notForMe") {
      fields = (
        <ClickMapPreferenceEditor
          section={section}
          preferences={draft[section] ?? []}
          onChange={preferences => change(section, preferences)}
        />
      );
    } else {
      const key = section as keyof typeof sections;
      fields = (
        <div className="space-y-3">
          {draft[key].map((point, index) => (
            <div
              key={index}
              className="rounded-xl border border-[#191265]/10 bg-white p-3"
            >
              <label className="block text-sm">
                כותרת {index + 1}
                <textarea
                  aria-label={`${sections[key]}: כותרת ${index + 1}`}
                  rows={2}
                  required
                  maxLength={240}
                  value={point.title}
                  onChange={event =>
                    updatePoint(key, index, { title: event.target.value })
                  }
                  className={clickMapField}
                  autoComplete="off"
                />
              </label>
              <label className="mt-3 block text-sm">
                פירוט
                <textarea
                  aria-label={`${sections[key]}: פירוט ${index + 1}`}
                  rows={3}
                  maxLength={1000}
                  value={point.detail}
                  onChange={event =>
                    updatePoint(key, index, { detail: event.target.value })
                  }
                  className={clickMapField}
                  autoComplete="off"
                />
              </label>
              <button
                type="button"
                className={`${clickMapSecondaryButton} mt-3`}
                aria-label={`הסרת נקודה ${index + 1} מתוך ${sections[key]}`}
                onClick={() =>
                  change(
                    key,
                    draft[key].filter((_, i) => i !== index)
                  )
                }
              >
                <Trash2 size={14} aria-hidden="true" /> הסרת נקודה
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={draft[key].length >= 8}
            className={clickMapSecondaryButton}
            onClick={() =>
              change(key, [
                ...draft[key],
                { title: "", detail: "", source: "said" },
              ])
            }
          >
            <Plus size={14} aria-hidden="true" /> הוספת נקודה
          </button>
        </div>
      );
    }
    return (
      <form
        onSubmit={saveChanges}
        className="mt-3 rounded-xl border border-[#191265]/15 bg-[#f3eef8]/80 p-3 sm:p-4"
        aria-label="עריכת סעיף במפה"
      >
        <fieldset disabled={pending || conflict} className="min-w-0">
          {fields}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="submit" className={clickMapPrimaryButton}>
              שמירת הסעיף
            </button>
            <button
              type="button"
              className={clickMapSecondaryButton}
              onClick={cancelSection}
            >
              ביטול
            </button>
          </div>
        </fieldset>
      </form>
    );
  };
  const missingAnswers = openAnswers.filter(item => !item.answer.trim()).length;
  // A preparation publication is not a meeting summary or a finalization flow.
  if (published.phase === "before")
    return (
      <ClickMapView
        document={published}
        firstName={firstName}
        gender={gender}
        hideOpenQuestions
      />
    );
  return (
    <div className="space-y-5">
      <p className="px-1 text-sm leading-7 text-[#665a77]">
        ריכזתי כאן את מה שסיפרת ואת הדברים שסיכמנו בפגישה. אם משהו אינו מדויק
        לך, אפשר לערוך ליד הסעיף. פרטים חסרים יש למלא כאן, ובסיום לאשר את המפה.
      </p>
      {refinement && !currentRefinement && (
        <p
          role="status"
          className="rounded-xl bg-[#f3eef8] p-3 text-sm leading-7"
        >
          פורסם סיכום מעודכן. יש לבדוק את הנוסח שמופיע כאן ולאשר אותו בסיום.
          תשובות שכבר נתת לשאלות זהות מופיעות בשדות.
        </p>
      )}
      <ClickMapView
        document={draft}
        firstName={firstName}
        gender={gender}
        additions={additions}
        ownerVersion={Boolean(currentRefinement)}
        hideOpenQuestions
        editing={{
          activeSection,
          onEdit: section => {
            sectionStart.current = structuredClone(draft);
            setActiveSection(section);
            setError("");
            setMessage("");
          },
          renderEditor,
          disabled: pending || conflict,
        }}
      />
      {openAnswers.length > 0 && (
        <section
          className={`${clickMapPanel} bg-[#f3eef8]`}
          aria-label="פרטים להשלמה שלך"
        >
          <h2 className="text-xl font-medium">הפרטים שלך להשלמת המפה</h2>
          <p className="mt-2 text-sm leading-7 text-[#665a77]">
            הנקודות הבאות מבקשות תשובה ברורה יותר. ייתכן שנגענו בהן בפגישה; אפשר
            להשלים כאן כדי שהמפה תשקף את מה שחשוב לך. אם נושא אינו רלוונטי, אפשר
            לציין זאת בתשובה.
          </p>
          <form
            onSubmit={saveChanges}
            className="mt-4 space-y-4"
            aria-label="השלמת פרטים במפה"
          >
            <fieldset
              disabled={pending || conflict || activeSection !== null}
              className="min-w-0 space-y-4"
            >
              {openAnswers.map((item, index) => (
                <div
                  key={item.question}
                  className="rounded-xl bg-white/80 p-3 sm:p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <label
                      htmlFor={`completion-answer-${index}`}
                      className="text-sm font-medium leading-7"
                    >
                      {item.question}
                    </label>
                    {!editingAnswers.has(item.question) && (
                      <button
                        type="button"
                        aria-label={`עריכת תשובה: ${item.question}`}
                        className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-xs text-[#665a77]"
                        onClick={() =>
                          setEditingAnswers(
                            current =>
                              new Set(Array.from(current).concat(item.question))
                          )
                        }
                      >
                        <Pencil size={13} aria-hidden="true" /> עריכה
                      </button>
                    )}
                  </div>
                  {editingAnswers.has(item.question) ? (
                    <textarea
                      id={`completion-answer-${index}`}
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
                  ) : (
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7">
                      {item.answer}
                    </p>
                  )}
                </div>
              ))}
              {(dirty || editingAnswers.size > 0) && (
                <button
                  type="submit"
                  disabled={!dirty}
                  className={clickMapPrimaryButton}
                >
                  שמירת ההשלמות
                </button>
              )}
            </fieldset>
          </form>
        </section>
      )}
      {dirty && (
        <p className="px-1 text-sm leading-7 text-[#665a77]">
          יש שינויים שלא נשמרו. יש לשמור אותם בסעיף לפני אישור המפה.
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-xl bg-rose-50 p-3 text-sm leading-7 text-rose-900"
        >
          {error}
        </p>
      )}
      {conflict && (
        <button
          type="button"
          className={clickMapSecondaryButton}
          onClick={() => {
            if (
              window.confirm(
                "טעינה מחדש תסגור את הטקסט שלא נשמר. יש להעתיק אותו קודם. להמשיך?"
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
          className="rounded-xl bg-[#f3eef8] p-3 text-sm leading-7"
        >
          {message}
        </p>
      )}
      <section
        className={`${clickMapPanel} ${isFinal ? "border-emerald-200 bg-emerald-50/60" : "border-[#191265]/20"}`}
        aria-label="אישור הנוסח הסופי"
      >
        <h2 className="flex items-center gap-2 text-xl font-medium">
          {isFinal && <Check size={20} aria-hidden="true" />}
          {isFinal ? "המפה אושרה בנוסח הסופי שלך" : "סיום ואישור המפה"}
        </h2>
        {isFinal ? (
          <p className="mt-3 text-sm leading-7">
            האישור נשמר ב־{clickMapDate(completion?.confirmedAt)} ומופיע אצל
            הילית. אפשר להוריד או להדפיס את התוצר. עריכה נוספת תחייב אישור מחדש.
          </p>
        ) : (
          <>
            <p className="mt-3 text-sm leading-7">
              לאחר בדיקת הסיכום, השלמת הפרטים ושמירת השינויים, יש לאשר שזה הנוסח
              הסופי שמשקף אותך. האישור יופיע אצל הילית.
            </p>
            {missingAnswers > 0 && (
              <p className="mt-2 text-sm text-[#665a77]">
                יש להשלים {missingAnswers} תשובות לפני האישור הסופי.
              </p>
            )}
            {otherDirty && (
              <p className="mt-2 text-sm text-[#665a77]">
                יש לשמור גם את התוספות והתרגילים לפני האישור הסופי.
              </p>
            )}
            <button
              type="button"
              className={`${clickMapPrimaryButton} mt-4`}
              disabled={
                pending ||
                conflict ||
                dirty ||
                otherDirty ||
                activeSection !== null ||
                missingAnswers > 0
              }
              onClick={async () => {
                setError("");
                setMessage("");
                try {
                  const result = await finalize.mutateAsync({
                    token,
                    publishedRevision,
                    expectedUpdatedAt: preparationUpdatedAt,
                  });
                  onFinalized(result.completion, result.updatedAt);
                } catch (failure) {
                  if (clickMapErrorCode(failure) === "CONFLICT") {
                    setConflict(true);
                    setError(
                      "המפה עודכנה מאז פתיחתה. האישור לא נשמר. יש לטעון את הנוסח העדכני לפני אישור."
                    );
                  } else if (
                    clickMapErrorCode(failure) === "PRECONDITION_FAILED"
                  )
                    setError(
                      "יש למלא ולשמור את הפרטים להשלמה לפני האישור הסופי."
                    );
                  else
                    setError(
                      "האישור לא נשמר. המידע השמור נשאר במפה ואפשר לנסות שוב."
                    );
                }
              }}
            >
              {finalize.isPending ? "שמירת האישור…" : "סיימתי ואישרתי את המפה"}
            </button>
          </>
        )}
      </section>
    </div>
  );
}

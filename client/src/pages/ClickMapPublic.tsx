import { useEffect, useRef, useState } from "react";
import { Check, Download, LockKeyhole, Printer, RefreshCw } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_EXERCISES,
  CLICK_MAP_PROFILE_PENDING_NOTE,
  CLICK_MAP_RESPONSE_LABELS,
  clickMapTokenSchema,
  clickMapPreparationSchema,
  clickMapResponseSchema,
  type ClickMapDocument,
  type ClickMapProfileContext,
  type ClickMapPreparation,
  type ClickMapResponse,
} from "@shared/clickMap";
import ClickMapView, {
  ClickMapPreferences,
  clickMapDate,
  clickMapErrorCode,
  clickMapField,
  clickMapPanel,
  clickMapPrimaryButton,
  clickMapSecondaryButton,
} from "@/components/ClickMapView";

import ClickMapProfile from "@/components/ClickMapProfileContext";
import { downloadClickMapWorksheet } from "@shared/clickMapWorksheet";
import { downloadClickMapExport } from "@shared/clickMapExport";
import ClickMapOwnerWorkspace, {
  type SavedClickMapRefinement,
} from "@/components/ClickMapOwnerWorkspace";
import ClickMapPrintProduct from "@/components/ClickMapPrintProduct";
import { printClickMapProduct } from "@/lib/printClickMap";
import type { ClickMapCompletion } from "@shared/clickMapCompletion";

type DateValue = string | number | Date | null;
type SavedResponse = ClickMapResponse & {
  revision: number;
  updatedAt: DateValue;
};
type PublicMap = {
  profile: { firstName: string; gender: "male" | "female" };
  profileContext?: ClickMapProfileContext;
  published: ClickMapDocument | null;
  publishedRevision: number | null;
  publishedAt: DateValue;
  preparation: { answers: ClickMapPreparation; updatedAt: DateValue } | null;
  refinement?: SavedClickMapRefinement | null;
  completion?: ClickMapCompletion | null;
  response: SavedResponse | null;
  expiresAt: DateValue;
};

export function clickMapInitialAnswers(
  initial: PublicMap["preparation"],
  profileContext?: ClickMapProfileContext
): ClickMapPreparation {
  return { ...profileContext?.knownAnswers, ...initial?.answers };
}

export function clickMapAnswerChanges(
  answers: ClickMapPreparation,
  saved: ClickMapPreparation
): ClickMapPreparation {
  return Object.fromEntries(
    Object.entries(answers).filter(
      ([key, value]) => value !== saved[key as keyof ClickMapPreparation]
    )
  );
}

function preparationTimestamp(value: DateValue | undefined): number | null {
  if (value === null || value === undefined) return null;
  const number =
    value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(number) ? number : null;
}

export function ClickMapPreparationForm({
  token,
  initial,
  onSaved,
  profileContext,
  firstName,
  document,
  mode = "before",
  onReload,
  onDirtyChange,
}: {
  token: string;
  initial: PublicMap["preparation"];
  onSaved: (answers?: ClickMapPreparation, updatedAt?: number) => void;
  profileContext?: ClickMapProfileContext;
  firstName?: string;
  document?: ClickMapDocument | null;
  mode?: "before" | "after";
  onReload?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [answers, setAnswers] = useState<ClickMapPreparation>(() =>
    mode === "before"
      ? clickMapInitialAnswers(initial, profileContext)
      : { ...initial?.answers }
  );
  const [saved, setSaved] = useState<ClickMapPreparation>(() => ({
    ...initial?.answers,
  }));
  const [updatedAt, setUpdatedAt] = useState(() =>
    preparationTimestamp(initial?.updatedAt)
  );
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const save = trpc.clickMap.savePreparation.useMutation();
  const changes = clickMapAnswerChanges(answers, saved);
  const dirty = Object.keys(changes).length > 0;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  // A refinement save on this page advances the shared contribution CAS clock.
  // Synchronize only the clock; never discard this form's unsaved text.
  useEffect(() => {
    setUpdatedAt(preparationTimestamp(initial?.updatedAt));
  }, [initial?.updatedAt]);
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
  const update = (key: keyof ClickMapPreparation, value: string) => {
    setAnswers(current => ({ ...current, [key]: value }));
    setMessage("");
  };
  const questionField = (
    question:
      | (typeof CLICK_MAP_QUESTIONS)[number]
      | (typeof CLICK_MAP_EXERCISES)[number]
  ) => {
    const fromProfile =
      mode === "before" &&
      !Object.prototype.hasOwnProperty.call(saved, question.id) &&
      Boolean(
        profileContext?.knownAnswers[
          question.id as "family" | "distance" | "pace"
        ]
      );
    return (
      <label key={question.id} className="block min-w-0">
        <span className="text-sm font-medium leading-7">{question.title}</span>
        <span
          id={`hint-${question.id}`}
          className="mt-1 block text-xs leading-6 text-[#665a77]"
        >
          {question.hint}
        </span>
        {fromProfile && (
          <span className="mt-2 block rounded-lg bg-[#ffe27c]/40 p-2 text-xs leading-6">
            נקודת פתיחה מתוך הפרופיל שלך · אפשר לערוך. זו אינה תשובה מלאה: כדאי
            להוסיף כאן דוגמה, פניות מעשית או משמעות אישית.
          </span>
        )}
        {mode === "after" && saved[question.id]?.trim() && (
          <span className="mt-2 block rounded-lg bg-[#f3eef8] p-3 text-sm leading-7">
            <span className="block text-xs text-[#665a77]">
              המילים שלך · תרגול שמור
            </span>
            <span className="whitespace-pre-wrap break-words">
              {saved[question.id]}
            </span>
          </span>
        )}
        <textarea
          rows={3}
          maxLength={1400}
          value={answers[question.id] ?? ""}
          aria-describedby={`hint-${question.id}`}
          autoComplete="off"
          onChange={event => update(question.id, event.target.value)}
          className={`${clickMapField} resize-y`}
        />
      </label>
    );
  };
  const beforeQuestions = CLICK_MAP_QUESTIONS.filter(
    question => question.phase === "before"
  );
  const unanswered = beforeQuestions.filter(
    question => !saved[question.id]?.trim()
  );
  const answered = beforeQuestions.filter(question =>
    Boolean(saved[question.id]?.trim())
  );
  const meetingQuestions = CLICK_MAP_QUESTIONS.filter(
    question => question.phase === "meeting"
  );
  return (
    <form
      className={clickMapPanel}
      aria-label={
        mode === "before" ? "שאלות הכנה אישיות" : "הוספת נקודות אישיות למפה"
      }
      onSubmit={async event => {
        event.preventDefault();
        if (save.isPending || !dirty || conflict) return;
        setError("");
        setMessage("");
        const parsed = clickMapPreparationSchema.safeParse(changes);
        if (!parsed.success) {
          setError(
            "אפשר לכתוב עד 1,400 תווים בכל תשובה או תרגול, ועד 4,000 בתוספות למפה."
          );
          return;
        }
        try {
          const result = await save.mutateAsync({
            token,
            answers: parsed.data,
            expectedUpdatedAt: updatedAt,
          });
          const merged = { ...saved, ...parsed.data };
          setAnswers(merged);
          setSaved(merged);
          setUpdatedAt(result.updatedAt);
          setMessage(
            mode === "before"
              ? "התשובות נשמרו. אפשר לחזור ולהוסיף; לא פורסמה מפה ולא נשלחה הודעה."
              : "הנקודות שלך נשמרו לצד המפה במילים שלך. המפה של הילית והפרופיל לא השתנו, ולא נשלחה הודעה."
          );
          onSaved(merged, result.updatedAt);
        } catch (failure) {
          if (clickMapErrorCode(failure) === "CONFLICT") {
            setConflict(true);
            setError(
              "התשובות עודכנו ממקום אחר. הטקסט שלך נשאר כאן ולא נשמר. כדאי להעתיק אותו, ואז לטעון במפורש את העמוד העדכני."
            );
          } else
            setError(
              "השמירה לא הושלמה. הטקסט נשאר כאן; אפשר לנסות שוב. אם הקישור הוחלף או פג תוקף, יש לבקש מהילית קישור חדש."
            );
        }
      }}
    >
      <h2 className="text-xl font-medium">
        {mode === "before" ? "כמה מילים לפני הפגישה" : "להוסיף את הנקודות שלך"}
      </h2>
      <p className="mt-2 text-sm leading-7 text-[#665a77]">
        {mode === "before"
          ? "אפשר לענות כאן בתוך המפה וללחוץ על שמירת התשובות לקראת הפגישה."
          : "מה עוד חשוב לך שיהיה במפה? אפשר להוסיף דוגמה או נקודה שלא קיבלה מקום, ולהמשיך בתרגילים בקצב שלך."}
      </p>
      {updatedAt && (
        <p className="mt-2 text-xs text-[#665a77]">
          שמירה אחרונה: {clickMapDate(updatedAt)} · שעון ישראל
        </p>
      )}
      <fieldset disabled={save.isPending} className="mt-5 min-w-0 space-y-5">
        {mode === "before" ? (
          <>
            {unanswered.map(questionField)}
            {answered.length > 0 && (
              <details className="rounded-xl border border-[#191265]/10 bg-[#f3eef8]/60 px-4">
                <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
                  התשובות שכבר נתת · {answered.length} · פתיחה לעדכון
                </summary>
                <div className="space-y-5 pb-5 pt-2">
                  {answered.map(questionField)}
                </div>
              </details>
            )}
            <details className="rounded-xl border border-[#191265]/10 bg-[#f3eef8]/60 px-4">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
                {meetingQuestions.length} נושאים לפגישה · אפשר לענות כאן מראש
              </summary>
              <div className="space-y-5 pb-5 pt-2">
                {meetingQuestions.map(questionField)}
              </div>
            </details>
          </>
        ) : (
          <label className="block text-sm font-medium">
            הנקודות שלך במפה · במילים שלך
            <textarea
              rows={4}
              maxLength={4000}
              value={answers.additions ?? ""}
              autoComplete="off"
              onChange={event => update("additions", event.target.value)}
              className={`${clickMapField} resize-y`}
            />
          </label>
        )}
        <details className="rounded-xl border border-[#191265]/10 px-4">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
            תרגולים קטנים לבחירה · לא חובה
          </summary>
          <p className="pb-3 text-xs leading-6 text-[#665a77]">
            אפשר לבחור תרגול אחד שמתאים לך, או להשאיר הכול ריק. זו הזמנה
            להתבוננות, לא עוד שאלון.
          </p>
          <div className="space-y-5 pb-5">
            {CLICK_MAP_EXERCISES.map(questionField)}
          </div>
        </details>
        {dirty && (
          <p className="text-xs text-[#665a77]">
            יש שינויים שטרם נשמרו. יציאה מהעמוד עלולה למחוק אותם.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={!dirty || conflict}
            className={clickMapPrimaryButton}
          >
            {save.isPending
              ? "שומרת…"
              : mode === "before"
                ? "שמירת התשובות"
                : "שמירת הנקודות והתרגולים"}
          </button>
          {mode === "before" && (
            <button
              type="button"
              disabled={downloading}
              className={clickMapSecondaryButton}
              onClick={async () => {
                setDownloading(true);
                setError("");
                try {
                  await downloadClickMapWorksheet({
                    firstName,
                    profileContext,
                    answers,
                    document,
                  });
                } catch {
                  setError(
                    "דף העבודה לא הורד. התשובות נשארו כאן; אפשר לנסות שוב."
                  );
                } finally {
                  setDownloading(false);
                }
              }}
            >
              <Download size={16} aria-hidden="true" />
              {downloading ? "מכינה דף עבודה…" : "הורדת דף עבודה"}
            </button>
          )}
        </div>
        <p className="text-xs leading-6 text-[#665a77]">
          השמירה נפרדת מסיכום המפה ואינה משנה את פרופיל המאגר.
        </p>
      </fieldset>
      {error && (
        <p
          role="alert"
          className="mt-4 rounded-xl bg-rose-50 p-3 text-sm leading-7 text-rose-900"
        >
          {error}
        </p>
      )}
      {conflict && onReload && (
        <button
          type="button"
          className={`${clickMapSecondaryButton} mt-3`}
          onClick={() => {
            if (
              window.confirm(
                "טעינה מחדש תסגור את הטקסט שלא נשמר. כדאי להעתיק אותו לפני ההמשך. להמשיך?"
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
    </form>
  );
}

export function ClickMapResponseForm({
  token,
  publishedRevision,
  initial,
  onReload,
}: {
  token: string;
  publishedRevision: number;
  initial: SavedResponse | null;
  onReload: () => void;
}) {
  const [status, setStatus] = useState<ClickMapResponse["status"] | null>(null);
  const [text, setText] = useState("");
  const [savedResponse, setSavedResponse] = useState<SavedResponse | null>(
    initial
  );
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const respond = trpc.clickMap.respond.useMutation();
  const oldResponse =
    savedResponse !== null && savedResponse.revision !== publishedRevision;
  return (
    <section className={clickMapPanel} aria-label="תגובה למפה">
      <h2 className="text-xl font-medium">זה מרגיש מדויק לך?</h2>
      <p className="mt-2 text-sm leading-7 text-[#665a77]">
        התגובה תישמר לצד גרסה {publishedRevision}. שינוי בנוסח נעשה ישירות בסעיף
        המתאים במפה.
      </p>
      {savedResponse && (
        <div
          className={`mt-4 rounded-xl border p-4 ${oldResponse ? "border-amber-200 bg-amber-50" : "border-[#191265]/10 bg-[#f3eef8]"}`}
        >
          <p className="flex items-center gap-2 text-sm font-medium">
            <Check size={17} aria-hidden="true" /> התגובה השמורה שלך · גרסה{" "}
            {savedResponse.revision}
          </p>
          {oldResponse && (
            <p className="mt-2 text-sm font-medium text-amber-900">
              התגובה הזו מתייחסת לגרסה קודמת, לא למפה הנוכחית.
            </p>
          )}
          <p className="mt-2 text-sm">
            {CLICK_MAP_RESPONSE_LABELS[savedResponse.status]}
          </p>
          {savedResponse.text && (
            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7">
              {savedResponse.text}
            </p>
          )}
          {savedResponse.updatedAt && (
            <p className="mt-2 text-xs text-[#665a77]">
              {clickMapDate(savedResponse.updatedAt)} · שעון ישראל
            </p>
          )}
        </div>
      )}
      <form
        className="mt-5"
        onSubmit={async event => {
          event.preventDefault();
          if (!status || respond.isPending || stale) return;
          const parsed = clickMapResponseSchema.safeParse({ status, text });
          setError("");
          setMessage("");
          if (!parsed.success) {
            setError("כדי לתקן או לברר, חשוב לכתוב מה נרצה לדייק.");
            return;
          }
          try {
            await respond.mutateAsync({
              token,
              publishedRevision,
              response: parsed.data,
            });
            setSavedResponse({
              ...parsed.data,
              revision: publishedRevision,
              updatedAt: null,
            });
            setMessage(
              `התגובה נשמרה לגרסה ${publishedRevision}. לא נשלחה הודעה ולא שונה הפרופיל שלך.`
            );
            setStatus(null);
            setText("");
          } catch (failure) {
            if (clickMapErrorCode(failure) === "CONFLICT") {
              setStale(true);
              setError(
                "פורסמה גרסה חדשה מאז פתיחת העמוד. התגובה לא נשמרה. יש לטעון את המפה העדכנית ולבדוק אותה לפני תגובה חדשה."
              );
            } else
              setError(
                "התגובה לא נשמרה. הטקסט נשאר כאן; אפשר לנסות שוב. אם הקישור הוחלף או פג תוקף, יש לבקש מהילית קישור חדש."
              );
          }
        }}
      >
        <fieldset
          disabled={respond.isPending || stale}
          className="min-w-0 space-y-4"
        >
          <legend className="mb-3 text-sm font-medium">
            בחירת תגובה · לא נשלח דבר בלי שמירה
          </legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {Object.entries(CLICK_MAP_RESPONSE_LABELS).map(([value, label]) => (
              <label
                key={value}
                className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-3 text-sm focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#191265] ${status === value ? "border-[#191265] bg-[#ffe27c]/60" : "border-[#191265]/20 bg-white"}`}
              >
                <input
                  type="radio"
                  name="click-map-response"
                  value={value}
                  checked={status === value}
                  onChange={() => {
                    setStatus(value as ClickMapResponse["status"]);
                    setMessage("");
                  }}
                  className="h-4 w-4 shrink-0 accent-[#191265]"
                />
                {label}
              </label>
            ))}
          </div>
          <label className="block text-sm font-medium">
            {status === "approved"
              ? "משהו שחשוב לך להוסיף? · לא חובה"
              : "מה נרצה לתקן או לברר?"}
            <textarea
              rows={4}
              maxLength={4000}
              required={status !== null && status !== "approved"}
              value={text}
              autoComplete="off"
              onChange={event => setText(event.target.value)}
              className={`${clickMapField} resize-y`}
            />
          </label>
          <button
            type="submit"
            disabled={!status || (status !== "approved" && !text.trim())}
            className={clickMapPrimaryButton}
          >
            {respond.isPending
              ? "שומרת את התגובה…"
              : `שמירת תגובה לגרסה ${publishedRevision}`}
          </button>
        </fieldset>
        {error && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-rose-50 p-3 text-sm leading-7 text-rose-900"
          >
            {error}
          </p>
        )}
        {stale && (
          <button
            type="button"
            className={`${clickMapSecondaryButton} mt-3`}
            onClick={() => {
              if (
                !text.trim() ||
                window.confirm(
                  "טעינת המפה העדכנית תסגור את טקסט התגובה שלא נשמר. כדאי להעתיק אותו לפני ההמשך. להמשיך?"
                )
              )
                onReload();
            }}
          >
            <RefreshCw size={16} aria-hidden="true" /> טעינת המפה העדכנית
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
      </form>
    </section>
  );
}

export default function ClickMapPublic() {
  const [fragment, setFragment] = useState(() =>
    typeof window === "undefined" ? "" : window.location.hash
  );
  useEffect(() => {
    const changed = () => setFragment(window.location.hash);
    const events = ["hashchange", "popstate", "pushState", "replaceState"];
    events.forEach(event => window.addEventListener(event, changed));
    return () =>
      events.forEach(event => window.removeEventListener(event, changed));
  }, []);
  // Changing the bearer unmounts the old person, pending request and every form.
  return <ClickMapPublicDocument key={fragment} />;
}

function ClickMapPublicDocument() {
  // Only the raw fragment is accepted. Never mirror this bearer to browser storage.
  const [token] = useState(() => {
    if (typeof window === "undefined") return null;
    const parsed = clickMapTokenSchema.safeParse(window.location.hash.slice(1));
    return parsed.success ? parsed.data : null;
  });
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<PublicMap | null>(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [ownerDirty, setOwnerDirty] = useState(false);
  const [preparationDirty, setPreparationDirty] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const printProduct = useRef<HTMLDivElement>(null);
  const open = trpc.clickMap.open.useMutation();
  const openRef = useRef(open.mutateAsync);
  openRef.current = open.mutateAsync;
  const request = useRef<{ key: string; promise: Promise<PublicMap> } | null>(
    null
  );

  useEffect(() => {
    // Keep the fragment for refresh, remove ALL query parameters without reading them.
    if (window.location.search)
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.hash}`
      );
  }, []);

  useEffect(() => {
    if (!token) return;
    const key = `${token}:${attempt}`;
    // Reuse the in-flight POST when StrictMode replays the effect. Do not make the
    // mutation object or its result an effect dependency (that loops indefinitely).
    if (request.current?.key !== key)
      request.current = { key, promise: openRef.current({ token }) };
    let active = true;
    setLoading(true);
    setError("");
    setUnavailable(false);
    request.current.promise
      .then(result => {
        if (!active) return;
        setData(result);
        setLoading(false);
      })
      .catch(failure => {
        if (!active) return;
        const code = clickMapErrorCode(failure);
        const invalid =
          code === "NOT_FOUND" ||
          code === "UNAUTHORIZED" ||
          code === "FORBIDDEN" ||
          code === "BAD_REQUEST";
        setUnavailable(invalid);
        setError(
          invalid
            ? "הקישור אינו זמין. ייתכן שפג תוקפו או שהוחלף. אפשר לבקש מהילית קישור אישי חדש."
            : "לא הצלחנו לטעון את העמוד. זו אינה מפה ריקה; אפשר לנסות שוב."
        );
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, attempt]);

  const reload = () => {
    setData(null);
    setAttempt(current => current + 1);
  };
  const before = !data?.published || data.published.phase === "before";
  const preparation =
    data && token ? (
      <ClickMapPreparationForm
        key={`prep-${attempt}`}
        token={token}
        initial={data.preparation}
        firstName={data.profile.firstName}
        profileContext={data.profileContext}
        document={data.published}
        mode={before ? "before" : "after"}
        onReload={reload}
        onDirtyChange={setPreparationDirty}
        onSaved={(answers, updatedAt) => {
          if (answers && updatedAt !== undefined)
            setData(current =>
              current
                ? {
                    ...current,
                    preparation: { answers, updatedAt },
                    completion: current.completion
                      ? { ...current.completion, isCurrent: false }
                      : null,
                  }
                : current
            );
        }}
      />
    ) : null;
  return (
    <main
      dir="rtl"
      style={{ fontFamily: "Rubik, sans-serif" }}
      className="min-h-screen bg-[#fbf8f2] px-4 py-7 text-[#191265] sm:px-7 sm:py-10"
    >
      <div className="mx-auto max-w-5xl min-w-0">
        <div className="mb-7 flex items-center justify-between gap-3 border-b border-[#191265]/15 pb-4">
          <span className="text-sm font-medium">הילית כספי · קליק אישי</span>
          <span className="flex items-center gap-1.5 text-xs text-[#665a77]">
            <LockKeyhole size={14} aria-hidden="true" /> עמוד אישי
          </span>
        </div>
        {!token ? (
          <section className={`${clickMapPanel} mx-auto max-w-xl`}>
            <h1 className="text-2xl font-medium">כאן מתחילה המפה האישית שלך</h1>
            <p className="mt-3 text-sm leading-7 text-[#665a77]">
              כדי לפתוח את העמוד צריך את הקישור האישי המלא שקיבלת מהילית. אם
              הקישור חסר או לא תקין, אפשר לבקש קישור חדש.
            </p>
          </section>
        ) : loading ? (
          <div
            role="status"
            aria-live="polite"
            className={`${clickMapPanel} mx-auto max-w-xl`}
          >
            <p className="text-base font-medium">פותחת את העמוד האישי שלך…</p>
            <p className="mt-2 text-sm text-[#665a77]">רגע של סבלנות.</p>
          </div>
        ) : error ? (
          <section className={`${clickMapPanel} mx-auto max-w-xl`}>
            <h1 className="text-2xl font-medium">
              {unavailable ? "הקישור לא זמין כרגע" : "ננסה שוב?"}
            </h1>
            <p role="alert" className="mt-3 text-sm leading-7 text-[#665a77]">
              {error}
            </p>
            {!unavailable && (
              <button
                className={`${clickMapSecondaryButton} mt-5`}
                onClick={reload}
              >
                <RefreshCw size={16} aria-hidden="true" /> ניסיון טעינה נוסף
              </button>
            )}
          </section>
        ) : (
          data && (
            <div className="space-y-7">
              <ClickMapProfile
                context={data.profileContext}
                firstName={data.profile.firstName}
              />
              <section
                className={clickMapPanel}
                aria-label="הורדת התוצר והדפסה"
              >
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={clickMapSecondaryButton}
                    disabled={exporting || ownerDirty || preparationDirty}
                    onClick={async () => {
                      setExporting(true);
                      setExportError("");
                      try {
                        await downloadClickMapExport({
                          firstName: data.profile.firstName,
                          gender: data.profile.gender,
                          profileContext: data.profileContext,
                          document: data.published,
                          publishedRevision: data.publishedRevision,
                          preparation: data.preparation?.answers,
                          refinement: before ? null : data.refinement,
                          completion: before ? null : data.completion,
                        });
                      } catch {
                        setExportError(
                          "התוצר לא הורד. המידע השמור נשאר במפה; אפשר לנסות שוב."
                        );
                      } finally {
                        setExporting(false);
                      }
                    }}
                  >
                    <Download size={16} aria-hidden="true" />
                    {exporting
                      ? "הכנת התוצר…"
                      : data.published
                        ? "הורדת המפה (Word)"
                        : "הורדת התשובות (Word)"}
                  </button>
                  <button
                    type="button"
                    className={clickMapSecondaryButton}
                    disabled={exporting || ownerDirty || preparationDirty}
                    onClick={async () => {
                      if (!printProduct.current) return;
                      setExporting(true);
                      setExportError("");
                      try {
                        await printClickMapProduct(printProduct.current);
                      } catch {
                        setExportError(
                          "חלון ההדפסה לא נפתח. אפשר לנסות שוב או להוריד את קובץ ה-Word."
                        );
                      } finally {
                        setExporting(false);
                      }
                    }}
                  >
                    <Printer size={16} aria-hidden="true" />
                    הדפסה או שמירה כ-PDF
                  </button>
                </div>
                <p className="mt-3 text-xs leading-6 text-[#665a77]">
                  {ownerDirty || preparationDirty
                    ? "יש לשמור את השינויים לפני הורדה או הדפסה."
                    : "התוצר כולל את המפה והתשובות שנשמרו. בחלון ההדפסה אפשר לבחור שמירה כ-PDF."}
                </p>
                {exportError && (
                  <p role="alert" className="mt-3 text-sm text-rose-900">
                    {exportError}
                  </p>
                )}
              </section>
              {data.published ? (
                <>
                  {before ? (
                    <>
                      <ClickMapView
                        document={data.published}
                        firstName={data.profile.firstName}
                        gender={data.profile.gender}
                        hideOpenQuestions
                      />
                      <p className="rounded-xl bg-[#f3eef8] p-4 text-sm leading-7">
                        {CLICK_MAP_PROFILE_PENDING_NOTE}
                      </p>
                    </>
                  ) : data.publishedRevision !== null ? (
                    <ClickMapOwnerWorkspace
                      key={`owner-${attempt}-${data.publishedRevision}`}
                      token={token}
                      published={data.published}
                      publishedRevision={data.publishedRevision}
                      firstName={data.profile.firstName}
                      gender={data.profile.gender}
                      refinement={data.refinement}
                      completion={data.completion}
                      otherDirty={preparationDirty}
                      preparationUpdatedAt={preparationTimestamp(
                        data.preparation?.updatedAt
                      )}
                      additions={data.preparation?.answers.additions}
                      onReload={reload}
                      onDirtyChange={setOwnerDirty}
                      onSaved={refinement =>
                        setData(current =>
                          current
                            ? {
                                ...current,
                                refinement,
                                completion: current.completion
                                  ? { ...current.completion, isCurrent: false }
                                  : null,
                                preparation: {
                                  answers: current.preparation?.answers ?? {},
                                  updatedAt: refinement.updatedAt,
                                },
                              }
                            : current
                        )
                      }
                      onFinalized={(completion, updatedAt) =>
                        setData(current =>
                          current
                            ? {
                                ...current,
                                completion,
                                preparation: {
                                  answers: current.preparation?.answers ?? {},
                                  updatedAt,
                                },
                              }
                            : current
                        )
                      }
                    />
                  ) : (
                    <ClickMapView
                      document={data.published}
                      firstName={data.profile.firstName}
                      gender={data.profile.gender}
                    />
                  )}
                  <p className="text-xs leading-6 text-[#665a77]">
                    {before && "מידע ידוע והכנה לפגישה · "}
                    גרסה {data.publishedRevision ?? "—"} · פורסמה{" "}
                    {clickMapDate(data.publishedAt)} · שעון ישראל
                  </p>
                  {preparation}
                </>
              ) : (
                <>
                  <header className="rounded-3xl bg-[#f3eef8] p-5 sm:p-8">
                    <p className="text-xs font-medium">
                      קליק אישי · {data.profile.firstName}
                    </p>
                    <h1 className="mt-3 break-words text-2xl font-medium sm:text-3xl">
                      כאן נבנה יחד את מפת הקליק שלך
                    </h1>
                    <p className="mt-3 max-w-2xl text-sm leading-7">
                      {data.profileContext?.dna
                        ? "כבר יש כאן את המידע שסיפרת בפרופיל ואת ה-DNA שלך. "
                        : data.profileContext?.facts.length
                          ? "כבר יש כאן את המידע שסיפרת בפרופיל. "
                          : "נתחיל ממה שכבר סיפרת, ונוסיף את מה שחשוב לך עכשיו. "}
                      כמה שאלות קצרות יעזרו לנו להכיר את מה שלא רואים בפרופיל;
                      אפשר לענות עליהן כאן לקראת הפגישה.
                    </p>
                    <p className="mt-3 max-w-2xl text-sm leading-7">
                      אחריה תופיע כאן המפה האישית שלך, עם מקום לנקודות שלך
                      ולעריכה בכל סעיף. בסיום יש לשמור ולאשר את הנוסח הסופי.
                    </p>
                    <p className="mt-3 rounded-xl bg-white/70 p-3 text-sm leading-7">
                      {CLICK_MAP_PROFILE_PENDING_NOTE}
                    </p>
                    <p className="mt-3 text-sm">בחום, הילית</p>
                  </header>
                  <ClickMapPreferences document={{}} />
                  {preparation}
                  <p className="text-xs leading-7 text-[#665a77]">
                    המפה עדיין לא פורסמה. שמירת תשובות אינה מפרסמת מפה ואינה
                    מהווה אישור שלה.
                  </p>
                </>
              )}
              <div hidden aria-hidden="true" ref={printProduct}>
                <ClickMapPrintProduct
                  firstName={data.profile.firstName}
                  gender={data.profile.gender}
                  profileContext={data.profileContext}
                  published={data.published}
                  publishedRevision={data.publishedRevision}
                  preparation={data.preparation?.answers}
                  refinement={before ? null : data.refinement}
                  completion={before ? null : data.completion}
                />
              </div>
              <p className="border-t border-[#191265]/10 pt-4 text-xs leading-7 text-[#665a77]">
                הקישור אישי ומאפשר גישה למפה ולתשובות שלך. לא כדאי להעביר אותו
                לאחרים.
                {data.expiresAt && (
                  <>
                    {" "}
                    תוקף הקישור עד {clickMapDate(data.expiresAt)} לפי שעון
                    ישראל.
                  </>
                )}
              </p>
            </div>
          )
        )}
      </div>
    </main>
  );
}

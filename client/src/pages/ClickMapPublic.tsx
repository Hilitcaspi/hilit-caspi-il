import { useEffect, useRef, useState } from "react";
import { Check, LockKeyhole, RefreshCw } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_RESPONSE_LABELS,
  clickMapTokenSchema,
  clickMapPreparationSchema,
  clickMapResponseSchema,
  type ClickMapDocument,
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

type DateValue = string | number | Date | null;
type SavedResponse = ClickMapResponse & {
  revision: number;
  updatedAt: DateValue;
};
type PublicMap = {
  profile: { firstName: string; gender: "male" | "female" };
  published: ClickMapDocument | null;
  publishedRevision: number | null;
  publishedAt: DateValue;
  preparation: { answers: ClickMapPreparation; updatedAt: DateValue } | null;
  response: SavedResponse | null;
  expiresAt: DateValue;
};

export function ClickMapPreparationForm({
  token,
  initial,
  onSaved,
}: {
  token: string;
  initial: PublicMap["preparation"];
  onSaved: () => void;
}) {
  const [answers, setAnswers] = useState<ClickMapPreparation>(() => ({
    ...initial?.answers,
  }));
  const [saved, setSaved] = useState<ClickMapPreparation>(() => ({
    ...initial?.answers,
  }));
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const save = trpc.clickMap.savePreparation.useMutation();
  const hasAnswer = Object.values(answers).some(value => value?.trim());
  const dirty = JSON.stringify(answers) !== JSON.stringify(saved);
  const questionField = (question: (typeof CLICK_MAP_QUESTIONS)[number]) => (
    <label key={question.id} className="block min-w-0">
      <span className="text-sm font-medium leading-7">{question.title}</span>
      <span
        id={`hint-${question.id}`}
        className="mt-1 block text-xs leading-6 text-[#665a77]"
      >
        {question.hint}
      </span>
      <textarea
        rows={3}
        maxLength={1400}
        value={answers[question.id] ?? ""}
        aria-describedby={`hint-${question.id}`}
        autoComplete="off"
        onChange={event => {
          setAnswers(current => ({
            ...current,
            [question.id]: event.target.value,
          }));
          setMessage("");
        }}
        className={`${clickMapField} resize-y`}
      />
    </label>
  );
  return (
    <form
      className={clickMapPanel}
      aria-label="שאלות הכנה אישיות"
      onSubmit={async event => {
        event.preventDefault();
        if (save.isPending || !hasAnswer) return;
        setError("");
        setMessage("");
        const parsed = clickMapPreparationSchema.safeParse(answers);
        if (!parsed.success) {
          setError(
            "אחת התשובות ארוכה מדי. אפשר לכתוב עד 1,400 תווים בכל שאלה."
          );
          return;
        }
        try {
          await save.mutateAsync({ token, answers: parsed.data });
          setSaved({ ...answers });
          setMessage(
            "תשובות ההכנה נשמרו. אפשר לחזור ולהוסיף בהמשך. לא פורסמה מפה ולא נשלחה הודעה."
          );
          onSaved();
        } catch {
          setError(
            "התשובות לא נשמרו. הטקסט נשאר כאן; אפשר לנסות שוב. אם הקישור פג תוקף או הוחלף, יש לבקש מהילית קישור חדש."
          );
        }
      }}
    >
      <h2 className="text-xl font-medium">לפני שניפגש</h2>
      <p className="mt-2 text-sm leading-7 text-[#665a77]">
        ארבע שאלות קצרות שיעזרו לי להכיר אותך. אין צורך לענות על הכול עכשיו.
      </p>
      {initial?.updatedAt && (
        <p className="mt-2 text-xs text-[#665a77]">
          שמירה קודמת: {clickMapDate(initial.updatedAt)} · שעון ישראל
        </p>
      )}
      <fieldset disabled={save.isPending} className="mt-6 min-w-0 space-y-6">
        {CLICK_MAP_QUESTIONS.filter(
          question => question.phase === "before"
        ).map(questionField)}
        <details className="rounded-xl border border-[#191265]/10 bg-[#f3eef8]/60 px-4">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#191265]">
            עוד שש שאלות לפגישה · לבחירתך
          </summary>
          <div className="space-y-6 pb-5 pt-2">
            {CLICK_MAP_QUESTIONS.filter(
              question => question.phase === "meeting"
            ).map(questionField)}
          </div>
        </details>
        {dirty && (
          <p className="text-xs text-[#665a77]">
            יש תשובות שטרם נשמרו. יציאה מהעמוד עלולה למחוק אותן.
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
        {message && (
          <p
            role="status"
            className="rounded-xl bg-[#f3eef8] p-3 text-sm leading-7"
          >
            {message}
          </p>
        )}
        <button
          type="submit"
          disabled={!hasAnswer || !dirty}
          className={clickMapPrimaryButton}
        >
          {save.isPending ? "שומרת את התשובות…" : "שמירת תשובות ההכנה"}
        </button>
        <p className="text-xs leading-6 text-[#665a77]">
          התשובות נשמרות בנפרד מהמפה ואינן משנות את פרופיל המאגר.
        </p>
      </fieldset>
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
        זו מפה לשיחה, ואפשר לדייק אותה יחד. התגובה תישמר לצד גרסה{" "}
        {publishedRevision}.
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
  const [preparationSaved, setPreparationSaved] = useState(false);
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
  const preparation =
    data && token ? (
      <ClickMapPreparationForm
        key={`prep-${attempt}`}
        token={token}
        initial={data.preparation}
        onSaved={() => setPreparationSaved(true)}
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
              {data.published ? (
                <>
                  <ClickMapView
                    document={data.published}
                    firstName={data.profile.firstName}
                    gender={data.profile.gender}
                  />
                  <p className="text-xs leading-6 text-[#665a77]">
                    גרסה {data.publishedRevision ?? "—"} · פורסמה{" "}
                    {clickMapDate(data.publishedAt)} · שעון ישראל
                  </p>
                  {data.publishedRevision !== null && (
                    <ClickMapResponseForm
                      key={`response-${attempt}-${data.publishedRevision}`}
                      token={token}
                      publishedRevision={data.publishedRevision}
                      initial={data.response}
                      onReload={reload}
                    />
                  )}
                  <details className="rounded-2xl border border-[#191265]/10 bg-white/50 p-4 sm:p-5">
                    <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#191265]">
                      תשובות ההכנה והשאלות לפגישה
                      {preparationSaved ? " · נשמרו בעמוד הזה" : ""}
                    </summary>
                    <div className="pt-4">{preparation}</div>
                  </details>
                </>
              ) : (
                <>
                  <header className="rounded-3xl bg-[#f3eef8] p-6 sm:p-9">
                    <p className="text-xs font-medium">לקראת הפגישה שלנו</p>
                    <h1 className="mt-4 break-words text-3xl font-medium">
                      {data.profile.firstName
                        ? `${data.profile.firstName}, `
                        : ""}
                      נעים להכיר קצת יותר
                    </h1>
                    <p className="mt-4 max-w-2xl text-sm leading-7">
                      כאן אפשר לשתף במה שחשוב לך לפני הפגישה. אחריה אכין את המפה
                      האישית שלך, ואז תהיה לך אפשרות לקרוא ולדייק אותה יחד איתי.
                    </p>
                    <p className="mt-4 text-sm">בחום, הילית</p>
                  </header>
                  {preparation}
                  <p className="text-xs leading-7 text-[#665a77]">
                    המפה עדיין לא פורסמה. שמירת תשובות אינה מפרסמת מפה ואינה
                    מהווה אישור שלה.
                  </p>
                </>
              )}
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

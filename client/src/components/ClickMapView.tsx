import type { ReactNode } from "react";
import {
  Compass,
  Heart,
  MessageCircle,
  CalendarDays,
  Users,
  Leaf,
  MapPin,
  ArrowUpLeft,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  CLICK_MAP_AREAS,
  CLICK_MAP_KINDS,
  CLICK_MAP_SOURCES,
  CLICK_MAP_PREFERENCE_TOPICS,
  CLICK_MAP_PREFERENCE_KINDS,
  type ClickMapDocument,
  type ClickMapPoint,
  type ClickMapPreference,
} from "@shared/clickMap";

export const clickMapButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#191265] disabled:cursor-not-allowed disabled:opacity-45";
export const clickMapPrimaryButton = `${clickMapButton} bg-[#191265] text-white hover:bg-[#302780]`;
export const clickMapSecondaryButton = `${clickMapButton} border border-[#191265]/20 bg-white/80 text-[#191265] hover:bg-[#f3eef8]`;
export const clickMapField =
  "mt-2 block min-h-11 w-full min-w-0 rounded-xl border border-[#191265]/20 bg-white px-3 py-2.5 text-sm leading-6 text-[#191265] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265] disabled:opacity-60";
export const clickMapPanel =
  "min-w-0 rounded-2xl border border-[#191265]/10 bg-white/75 p-5 sm:p-7";

export function clickMapDate(
  value: string | number | Date | null | undefined
): string {
  if (value === null || value === undefined || value === "") return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("he-IL", {
    timeZone: "Asia/Jerusalem",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}
export function clickMapErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("data" in error))
    return undefined;
  const data = error.data;
  if (typeof data !== "object" || data === null || !("code" in data))
    return undefined;
  return typeof data.code === "string" ? data.code : undefined;
}
const areaIcons = {
  direction: Heart,
  communication: MessageCircle,
  routine: CalendarDays,
  family: Users,
  lifestyle: Leaf,
  distance: MapPin,
} as const;
const kindStyles = {
  anchor: "bg-[#ffe27c] text-[#191265]",
  flexible: "bg-[#f3eef8] text-[#191265]",
  clarify: "border border-[#191265]/20 bg-white text-[#191265]",
} as const;

export function ClickMapSource({
  source,
}: {
  source: ClickMapPoint["source"];
}) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs leading-5 text-[#665a77]">
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${source === "said" ? "bg-[#191265]" : source === "impression" ? "bg-[#9783b5]" : "border border-[#9783b5]"}`}
      />
      {CLICK_MAP_SOURCES[source]}
    </span>
  );
}
export type ClickMapEditableSection =
  | "intro"
  | "relationship"
  | "priorities"
  | "flexibility"
  | "watchFor"
  | "lookingFor"
  | "notForMe"
  | `compass:${keyof typeof CLICK_MAP_AREAS}`;
export type ClickMapEditingControls = {
  activeSection: ClickMapEditableSection | null;
  onEdit: (section: ClickMapEditableSection) => void;
  renderEditor: (section: ClickMapEditableSection) => ReactNode;
  disabled?: boolean;
};
function EditButton({
  section,
  label,
  editing,
}: {
  section: ClickMapEditableSection;
  label: string;
  editing?: ClickMapEditingControls;
}) {
  if (!editing || editing.activeSection === section) return null;
  return (
    <button
      type="button"
      aria-label={`עריכת ${label}`}
      disabled={editing.disabled || editing.activeSection !== null}
      onClick={() => editing.onEdit(section)}
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[#665a77] hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#191265] disabled:opacity-40"
    >
      <Pencil size={13} aria-hidden="true" /> עריכה
    </button>
  );
}
function Points({
  title,
  subtitle,
  points,
  tone,
  section,
  editing,
  showSources,
}: {
  title: string;
  subtitle: string;
  points: ClickMapPoint[];
  tone: "yellow" | "lavender" | "white";
  section: "priorities" | "flexibility" | "watchFor";
  editing?: ClickMapEditingControls;
  showSources: boolean;
}) {
  if (!points.length && !editing) return null;
  return (
    <section className="min-w-0" aria-label={title}>
      <div className="mb-4 flex items-start justify-between gap-2">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className={`mt-2 h-3 w-3 shrink-0 rounded-full ${tone === "yellow" ? "bg-[#ffe27c]" : tone === "lavender" ? "bg-[#c5b3db]" : "border border-[#191265]/40"}`}
          />
          <div>
            <h2 className="text-xl font-medium tracking-tight">{title}</h2>
            <p className="mt-1 text-sm leading-6 text-[#665a77]">{subtitle}</p>
          </div>
        </div>
        <EditButton section={section} label={title} editing={editing} />
      </div>
      {editing?.activeSection === section ? (
        editing.renderEditor(section)
      ) : points.length ? (
        <ul className="grid min-w-0 gap-3 sm:grid-cols-2">
          {points.map((point, index) => (
            <li
              key={index}
              className={`relative min-w-0 rounded-2xl border border-[#191265]/10 p-5 ${tone === "lavender" ? "bg-[#f3eef8]" : "bg-white/80"}`}
            >
              <h3 className="break-words text-base font-medium leading-7">
                {point.title}
              </h3>
              {point.detail && (
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7 text-[#534965]">
                  {point.detail}
                </p>
              )}
              {showSources && (
                <div className="mt-3 border-t border-[#191265]/10 pt-3">
                  <ClickMapSource source={point.source} />
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm leading-7 text-[#665a77]">
          אפשר להוסיף כאן את הפרטים שלך.
        </p>
      )}
    </section>
  );
}
export const clickMapPreferenceSections = {
  lookingFor: "מה כן · מה חשוב לי למצוא",
  notForMe: "מה לא · מה לא מתאים לי",
} as const;
export type ClickMapPreferenceSection = keyof typeof clickMapPreferenceSections;
const preferenceTopics: ClickMapPreference["topic"][] = [
  "appearance",
  "lifestyle",
  "distance",
  "family",
  "values",
  "communication",
  "routine",
];

/** Shared fields for owner and staff; edits stay in the same document. */
export function ClickMapPreferenceEditor({
  section,
  preferences,
  onChange,
  showSources = false,
}: {
  section: ClickMapPreferenceSection;
  preferences: ClickMapPreference[];
  onChange: (preferences: ClickMapPreference[]) => void;
  showSources?: boolean;
}) {
  const title = clickMapPreferenceSections[section];
  const update = (index: number, patch: Partial<ClickMapPreference>) =>
    onChange(
      preferences.map((point, i) =>
        i === index
          ? {
              ...point,
              ...patch,
              ...(!showSources ? { source: "written" as const } : {}),
            }
          : point
      )
    );
  return (
    <div className="min-w-0 space-y-3" aria-label={`עריכת ${title}`}>
      <p className="text-xs leading-6 text-[#665a77]">
        {preferences.length}/12 נקודות · רק העדפות שלך, ללא הנחות או דוגמאות
        מוכנות.
      </p>
      {preferences.map((point, index) => (
        <div
          key={index}
          className="min-w-0 rounded-xl border border-[#191265]/10 bg-white p-3 sm:p-4"
        >
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="block min-w-0 text-sm">
              תחום
              <select
                aria-label={`${title}: תחום ${index + 1}`}
                value={point.topic}
                onChange={event =>
                  update(index, {
                    topic: event.target.value as ClickMapPreference["topic"],
                  })
                }
                className={clickMapField}
              >
                {preferenceTopics.map(topic => (
                  <option key={topic} value={topic}>
                    {CLICK_MAP_PREFERENCE_TOPICS[topic]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block min-w-0 text-sm">
              משמעות בחיפוש
              <select
                aria-label={`${title}: משמעות בחיפוש ${index + 1}`}
                value={point.kind}
                onChange={event =>
                  update(index, {
                    kind: event.target.value as ClickMapPreference["kind"],
                  })
                }
                className={clickMapField}
              >
                {Object.entries(CLICK_MAP_PREFERENCE_KINDS).map(
                  ([kind, label]) => (
                    <option key={kind} value={kind}>
                      {label}
                    </option>
                  )
                )}
              </select>
            </label>
          </div>
          <label className="mt-3 block text-sm">
            כותרת {index + 1} · חובה
            <textarea
              aria-label={`${title}: כותרת ${index + 1}`}
              rows={2}
              required
              maxLength={240}
              value={point.title}
              onChange={event => update(index, { title: event.target.value })}
              autoComplete="off"
              className={clickMapField}
            />
          </label>
          <label className="mt-3 block text-sm">
            פירוט
            <textarea
              aria-label={`${title}: פירוט ${index + 1}`}
              rows={3}
              maxLength={1000}
              value={point.detail}
              onChange={event => update(index, { detail: event.target.value })}
              autoComplete="off"
              className={clickMapField}
            />
          </label>
          {showSources && (
            <label className="mt-3 block text-sm">
              מקור הנקודה
              <select
                aria-label={`${title}: מקור ${index + 1}`}
                value={point.source}
                onChange={event =>
                  update(index, {
                    source: event.target.value as ClickMapPreference["source"],
                  })
                }
                className={clickMapField}
              >
                {Object.entries(CLICK_MAP_SOURCES).map(([source, label]) => (
                  <option key={source} value={source}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            aria-label={`הסרת נקודה ${index + 1} מתוך ${title}`}
            onClick={() => onChange(preferences.filter((_, i) => i !== index))}
            className={`${clickMapSecondaryButton} mt-3`}
          >
            <Trash2 size={14} aria-hidden="true" /> הסרת נקודה
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={preferences.length >= 12}
        aria-label={`הוספת נקודה מתוך ${title}`}
        onClick={() =>
          onChange([
            ...preferences,
            {
              title: "",
              detail: "",
              topic: "appearance",
              kind: section === "notForMe" ? "boundary" : "important",
              source: "written",
            },
          ])
        }
        className={clickMapSecondaryButton}
      >
        <Plus size={14} aria-hidden="true" /> הוספת נקודה
      </button>
    </div>
  );
}

export function ClickMapPreferences({
  document,
  editing,
  showSources = false,
}: {
  document: Pick<ClickMapDocument, "lookingFor" | "notForMe">;
  editing?: ClickMapEditingControls;
  showSources?: boolean;
}) {
  return (
    <div className="space-y-6">
      {(
        Object.keys(clickMapPreferenceSections) as ClickMapPreferenceSection[]
      ).map(section => {
        const title = clickMapPreferenceSections[section];
        const points = document[section] ?? [];
        return (
          <section
            key={section}
            aria-label={title}
            className="min-w-0 rounded-2xl border border-[#191265]/10 bg-[#f3eef8]/60 p-4 sm:p-6"
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-xl font-medium tracking-tight">{title}</h2>
              <EditButton section={section} label={title} editing={editing} />
            </div>
            {editing?.activeSection === section ? (
              editing.renderEditor(section)
            ) : points.length ? (
              <div className="mt-4 space-y-4">
                {preferenceTopics.map(topic => {
                  const group = points.filter(point => point.topic === topic);
                  if (!group.length) return null;
                  return (
                    <div key={topic}>
                      <h3 className="mb-2 text-sm font-medium text-[#665a77]">
                        {CLICK_MAP_PREFERENCE_TOPICS[topic]}
                      </h3>
                      <ul className="grid min-w-0 gap-2 sm:grid-cols-2">
                        {group.map((point, index) => (
                          <li
                            key={index}
                            className="min-w-0 rounded-xl border border-[#191265]/10 bg-[#fbf8f2] p-3 sm:p-4"
                          >
                            <span
                              className={`mb-2 inline-block rounded-lg px-2 py-1 text-xs ${point.kind === "flexible" ? "bg-[#f3eef8]" : point.kind === "boundary" ? "border border-[#191265]/20 bg-white" : "bg-[#ffe27c]/60"}`}
                            >
                              {CLICK_MAP_PREFERENCE_KINDS[point.kind]}
                            </span>
                            <h4 className="break-words text-sm font-medium leading-7">
                              {point.title}
                            </h4>
                            {point.detail && (
                              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-7 text-[#534965]">
                                {point.detail}
                              </p>
                            )}
                            {showSources && (
                              <div className="mt-2">
                                <ClickMapSource source={point.source} />
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="mt-3 text-sm leading-7 text-[#665a77]">
                {section === "lookingFor"
                  ? "עדיין לא פורט כאן מה חשוב לך למצוא. אפשר לציין את ההעדפות שלך ומה גמיש עבורך."
                  : "עדיין לא פורט כאן מה לא מתאים לך. אין כאן הנחה לגבי גבולות או העדפות שלך; אפשר לציין אותם במילים שלך."}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}

export type ClickMapViewProps = {
  document: ClickMapDocument;
  firstName: string;
  gender: "male" | "female";
  preview?: boolean;
  additions?: string;
  ownerVersion?: boolean;
  openAnswers?: { question: string; answer: string }[];
  hideOpenQuestions?: boolean;
  editing?: ClickMapEditingControls;
};
export default function ClickMapView({
  document,
  firstName,
  gender,
  preview = false,
  additions,
  ownerVersion = false,
  openAnswers = [],
  hideOpenQuestions = false,
  editing,
}: ClickMapViewProps) {
  const before = document.phase === "before";
  return (
    <article
      dir="rtl"
      style={{ fontFamily: "Rubik, sans-serif" }}
      className="mx-auto w-full max-w-5xl min-w-0 bg-[#fbf8f2] text-[#191265]"
      aria-label="מפת הקליק האישית"
    >
      <header className="relative overflow-hidden rounded-3xl border border-[#191265]/10 bg-[#f3eef8] px-5 py-7 sm:px-10 sm:py-10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-12 -top-16 h-52 w-52 rounded-full border border-[#191265]/10"
        />
        <div className="relative">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
            <span>קליק אישי · הילית כספי</span>
            {ownerVersion && (
              <span className="rounded-full bg-[#ffe27c] px-3 py-1">
                כולל העדכונים שלך
              </span>
            )}
            {preview && (
              <span className="rounded-full bg-white px-3 py-1">
                תצוגה מקדימה · לא פורסם
              </span>
            )}
          </div>
          <div
            className="my-5 h-1 w-10 rounded-full bg-[#ffe27c]"
            aria-hidden="true"
          />
          <h1 className="break-words text-3xl font-medium leading-tight tracking-tight sm:text-4xl">
            מפת הקליק האישית שלך
          </h1>
          <p className="mt-3 text-sm leading-7 text-[#665a77]">
            {firstName ? `${firstName}, ` : ""}
            {before
              ? "כאן מרוכז המידע הידוע לקראת הפגישה, וההעדפות שכבר שיתפת. אפשר להשלים את שאלות ההכנה כאן בעמוד."
              : "זה הסיכום מהפגישה שלנו: הזוגיות שחשובה לך והדברים שאקח בחשבון בחיפוש."}
          </p>
          <div className="mt-4 flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              {editing?.activeSection === "intro"
                ? editing.renderEditor("intro")
                : document.intro && (
                    <p className="whitespace-pre-wrap break-words text-base leading-8">
                      {document.intro}
                    </p>
                  )}
            </div>
            <EditButton
              section="intro"
              label="הסיכום האישי"
              editing={editing}
            />
          </div>
          {!ownerVersion && (
            <p className="mt-4 text-sm font-medium">בחום, הילית</p>
          )}
        </div>
      </header>
      <div className="space-y-8 px-1 py-7 sm:space-y-10 sm:py-9">
        {(document.relationship || editing) && (
          <section
            className="min-w-0 border-r-4 border-[#ffe27c] pr-4"
            aria-label="הזוגיות הרצויה"
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-xl font-medium">
                הזוגיות {gender === "female" ? "שאת רוצה" : "שאתה רוצה"} לבנות
              </h2>
              <EditButton
                section="relationship"
                label="הזוגיות הרצויה"
                editing={editing}
              />
            </div>
            {editing?.activeSection === "relationship" ? (
              editing.renderEditor("relationship")
            ) : (
              <p className="mt-3 max-w-3xl whitespace-pre-wrap break-words text-base leading-8">
                {document.relationship}
              </p>
            )}
          </section>
        )}
        <ClickMapPreferences
          document={document}
          editing={editing}
          showSources={preview}
        />
        <section aria-label="מצפן הקשר בשישה תחומים" className="min-w-0">
          <h2 className="flex items-center gap-2 text-2xl font-medium">
            <Compass size={23} aria-hidden="true" /> מצפן הקשר שלך
          </h2>
          <p className="mt-3 text-sm leading-7 text-[#665a77]">
            {before
              ? "המידע הידוע והנושאים להכנה, לפי תחומי הקשר. מידע חסר אפשר להשלים בשאלות ההכנה."
              : "הדברים שסיכמנו בפגישה, לפי תחומי הקשר. מידע חסר אפשר להשלים ישירות בכל סעיף."}
          </p>
          <ul className="mt-5 grid min-w-0 grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3 sm:gap-5">
            {Object.entries(CLICK_MAP_AREAS).map(([area, label]) => {
              const item = document.compass.find(point => point.area === area);
              const Icon = areaIcons[area as keyof typeof areaIcons];
              const kind = item?.kind ?? "clarify";
              const key = `compass:${area}` as ClickMapEditableSection;
              return (
                <li
                  key={area}
                  className={`min-w-0 rounded-2xl border border-[#191265]/15 bg-white p-3.5 sm:p-5 ${editing?.activeSection === key ? "min-[360px]:col-span-2 sm:col-span-3" : ""}`}
                >
                  <div className="flex items-start justify-between gap-1">
                    <div>
                      <Icon
                        size={20}
                        strokeWidth={1.5}
                        aria-hidden="true"
                        className="mb-2 text-[#7c6896]"
                      />
                      <h3 className="text-sm font-medium leading-6 sm:text-base">
                        {label}
                      </h3>
                    </div>
                    <EditButton section={key} label={label} editing={editing} />
                  </div>
                  {editing?.activeSection === key ? (
                    editing.renderEditor(key)
                  ) : (
                    <>
                      <span
                        className={`mt-2 inline-block rounded-lg px-2 py-1 text-[11px] font-medium leading-5 ${kindStyles[kind]}`}
                      >
                        {CLICK_MAP_KINDS[kind]}
                      </span>
                      <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-[#534965]">
                        {item?.summary ||
                          "אפשר להשלים כאן מה חשוב לך בתחום הזה."}
                      </p>
                      {preview && (
                        <div className="mt-3">
                          <ClickMapSource source={item?.source ?? "open"} />
                        </div>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        <Points
          title="מה חשוב בחיפוש"
          subtitle="הדברים המרכזיים שאקח בחשבון בבחירת ההצעות."
          points={document.priorities}
          tone="yellow"
          section="priorities"
          editing={editing}
          showSources={preview}
        />
        <Points
          title={before ? "העדפות עם מקום לגמישות" : "הגמישות שסיכמנו"}
          subtitle={
            before
              ? "הגמישות שכבר ציינת במידע הקיים."
              : "ההעדפות שסיכמנו שאפשר להיות גמישים בהן."
          }
          points={document.flexibility}
          tone="lavender"
          section="flexibility"
          editing={editing}
          showSources={preview}
        />
        <Points
          title="לשים לב בתחילת ההיכרות"
          subtitle={
            before
              ? "נקודות מתוך המידע הקיים לקראת ההיכרות."
              : "הנקודות האישיות שעלו בפגישה ורלוונטיות להיכרות הבאה שלך."
          }
          points={document.watchFor}
          tone="white"
          section="watchFor"
          editing={editing}
          showSources={preview}
        />
        {additions?.trim() && (
          <section
            className="rounded-2xl border-r-4 border-[#ffe27c] bg-white/80 p-5 sm:p-7"
            aria-label="הנקודות שלך במפה"
          >
            <h2 className="text-xl font-medium">התוספות שלך</h2>
            <blockquote className="mt-3 whitespace-pre-wrap break-words text-sm leading-7">
              {additions}
            </blockquote>
          </section>
        )}
        {!hideOpenQuestions && document.openQuestions.length > 0 && (
          <section
            className="rounded-2xl bg-[#f3eef8] p-5 sm:p-7"
            aria-label="פרטים להשלמה שלך"
          >
            <h2 className="text-xl font-medium">ההשלמות שלך במפה</h2>
            <ul className="mt-4 space-y-3">
              {document.openQuestions.map((question, index) => (
                <li key={index} className="text-sm leading-7">
                  <div className="flex items-start gap-2">
                    <ArrowUpLeft
                      size={17}
                      className="mt-1 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="whitespace-pre-wrap break-words">
                      {question}
                    </span>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap break-words rounded-xl bg-white/80 p-3">
                    {openAnswers
                      .find(item => item.question === question)
                      ?.answer?.trim() || "להשלמה שלך במפה"}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
        <footer className="border-t border-[#191265]/15 pt-5 text-xs leading-7 text-[#665a77]">
          מפה אישית לחיפוש ולהיכרות. העדכונים כאן נשמרים במפה ואינם משנים
          אוטומטית את פרופיל המאגר.
        </footer>
      </div>
    </article>
  );
}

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
} from "lucide-react";
import {
  CLICK_MAP_AREAS,
  CLICK_MAP_KINDS,
  CLICK_MAP_SOURCES,
  type ClickMapDocument,
  type ClickMapPoint,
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
            {firstName ? `${firstName}, ` : ""}זה הסיכום מהפגישה שלנו: הזוגיות
            שחשובה לך והדברים שאקח בחשבון בחיפוש.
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
        <section aria-label="מצפן הקשר בשישה תחומים" className="min-w-0">
          <h2 className="flex items-center gap-2 text-2xl font-medium">
            <Compass size={23} aria-hidden="true" /> מצפן הקשר שלך
          </h2>
          <p className="mt-3 text-sm leading-7 text-[#665a77]">
            הדברים שסיכמנו בפגישה, לפי שישה תחומים. מידע חסר אפשר להשלים ישירות
            בכל סעיף.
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
          title="הגמישות שסיכמנו"
          subtitle="ההעדפות שסיכמנו שאפשר להיות גמישים בהן."
          points={document.flexibility}
          tone="lavender"
          section="flexibility"
          editing={editing}
          showSources={preview}
        />
        <Points
          title="לשים לב בתחילת ההיכרות"
          subtitle="הנקודות האישיות שעלו בפגישה ורלוונטיות להיכרות הבאה שלך."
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

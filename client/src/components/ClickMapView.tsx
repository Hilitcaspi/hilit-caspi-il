import {
  Compass,
  Heart,
  MessageCircle,
  CalendarDays,
  Users,
  Leaf,
  MapPin,
  ArrowUpLeft,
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

function Points({
  title,
  subtitle,
  points,
  tone,
  ownerVersion = false,
}: {
  title: string;
  subtitle: string;
  points: ClickMapPoint[];
  tone: "yellow" | "lavender" | "white";
  ownerVersion?: boolean;
}) {
  if (!points.length) return null;
  return (
    <section className="min-w-0" aria-label={title}>
      <div className="mb-4 flex items-start gap-3">
        <span
          aria-hidden="true"
          className={`mt-1 h-3 w-3 shrink-0 rounded-full ${tone === "yellow" ? "bg-[#ffe27c]" : tone === "lavender" ? "bg-[#c5b3db]" : "border border-[#191265]/40"}`}
        />
        <div>
          <h2 className="text-xl font-medium tracking-tight">{title}</h2>
          <p className="mt-1 text-sm leading-6 text-[#665a77]">{subtitle}</p>
        </div>
      </div>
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
            <div className="mt-3 border-t border-[#191265]/10 pt-3">
              {ownerVersion ? (
                <span className="text-xs text-[#665a77]">
                  הגרסה האישית שלך · אחרי דיוק
                </span>
              ) : (
                <ClickMapSource source={point.source} />
              )}
            </div>
          </li>
        ))}
      </ul>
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
}: ClickMapViewProps) {
  return (
    <article
      dir="rtl"
      style={{ fontFamily: "Rubik, sans-serif" }}
      className="mx-auto w-full max-w-5xl min-w-0 bg-[#fbf8f2] text-[#191265]"
      aria-label="מפת הקליק האישית"
    >
      <header className="relative overflow-hidden rounded-3xl border border-[#191265]/10 bg-[#f3eef8] px-5 py-8 sm:px-10 sm:py-11">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-12 -top-16 h-52 w-52 rounded-full border border-[#191265]/10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-4 -top-8 h-36 w-36 rounded-full border border-[#191265]/10"
        />
        <div className="relative max-w-2xl">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium tracking-wide">
            <span>קליק אישי · הילית כספי</span>
            {ownerVersion && (
              <span className="rounded-full bg-[#ffe27c] px-3 py-1">
                הגרסה שלך · אחרי דיוק אישי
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
            {firstName ? `${firstName}, ` : ""}מה חשוב לך, מה אפשר לבחון יחד ומה
            עוד נרצה לדייק.
          </p>
          {document.intro && (
            <p className="mt-5 whitespace-pre-wrap break-words text-base leading-8">
              {document.intro}
            </p>
          )}
          <p className="mt-5 text-sm font-medium">
            {ownerVersion
              ? "מבוסס על מפת הילית, עם העריכה והתשובות שלך"
              : "בחום, הילית"}
          </p>
        </div>
      </header>

      <div className="space-y-9 px-1 py-8 sm:space-y-11 sm:py-10">
        {document.relationship && (
          <section
            className="min-w-0 border-r-4 border-[#ffe27c] pr-5"
            aria-label="הזוגיות הרצויה"
          >
            <p className="text-xs font-medium text-[#665a77]">הכיוון שלנו</p>
            <h2 className="mt-2 text-xl font-medium">
              הזוגיות {gender === "female" ? "שאת רוצה" : "שאתה רוצה"} לבנות
            </h2>
            <p className="mt-3 max-w-3xl whitespace-pre-wrap break-words text-base leading-8">
              {document.relationship}
            </p>
          </section>
        )}

        <section aria-label="מצפן הקשר בשישה תחומים" className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#665a77]">
                שישה תחומים, תמונה אחת
              </p>
              <h2 className="mt-2 flex items-center gap-2 text-2xl font-medium">
                <Compass size={23} aria-hidden="true" /> מצפן הקשר שלך
              </h2>
            </div>
            <span className="rounded-full border border-[#191265]/15 px-3 py-2 text-xs">
              כיוונים לשיחה, לא ציונים
            </span>
          </div>
          <p className="mt-3 text-sm leading-7 text-[#665a77]">
            כל תחום מציין מה חשוב בחיפוש, היכן יש גמישות ומה עדיין פתוח לבירור.
          </p>
          <div className="relative mt-6">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-4 left-1/2 w-px bg-[#191265]/15 sm:hidden"
            />
            <svg
              aria-hidden="true"
              focusable="false"
              className="pointer-events-none absolute inset-0 hidden h-full w-full text-[#191265]/15 sm:block"
              viewBox="0 0 600 400"
              preserveAspectRatio="none"
            >
              <path
                d="M100 90 L300 200 L500 90 M100 310 L300 200 L500 310 M300 90 L300 310"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <circle
                cx="300"
                cy="200"
                r="7"
                fill="#ffe27c"
                stroke="currentColor"
              />
            </svg>
            <ul className="relative grid min-w-0 grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-8">
              {Object.entries(CLICK_MAP_AREAS).map(([area, label]) => {
                const item = document.compass.find(
                  point => point.area === area
                );
                const Icon = areaIcons[area as keyof typeof areaIcons];
                const kind = item?.kind ?? "clarify";
                return (
                  <li
                    key={area}
                    className="relative min-w-0 rounded-2xl border border-[#191265]/15 bg-white p-3.5 sm:p-5"
                  >
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-1 right-1/2 h-2 w-2 rounded-full border border-[#191265]/30 bg-[#fbf8f2]"
                    />
                    <Icon
                      size={20}
                      strokeWidth={1.5}
                      aria-hidden="true"
                      className="mb-3 text-[#7c6896]"
                    />
                    <h3 className="text-sm font-medium leading-6 sm:text-base">
                      {label}
                    </h3>
                    <span
                      className={`mt-2 inline-block rounded-lg px-2 py-1 text-[11px] font-medium leading-5 ${kindStyles[kind]}`}
                    >
                      {CLICK_MAP_KINDS[kind]}
                    </span>
                    <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-[#534965]">
                      {item?.summary || "עדיין לא סוכם בתחום הזה."}
                    </p>
                    <div className="mt-3">
                      {ownerVersion ? (
                        <span className="text-xs text-[#665a77]">
                          הגרסה האישית שלך · אחרי דיוק
                        </span>
                      ) : (
                        <ClickMapSource source={item?.source ?? "open"} />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <Points
          title="מה חשוב בחיפוש"
          subtitle="הדברים המרכזיים שילוו את בחירת ההצעות."
          points={document.priorities}
          tone="yellow"
          ownerVersion={ownerVersion}
        />
        <Points
          title="הגמישות שסיכמנו"
          subtitle={
            ownerVersion
              ? "הגמישות בניסוח שלך, כדי שההעדפות יהיו ברורות."
              : "רק מה שסוכם בינינו; כל גמישות נוספת דורשת בירור איתך."
          }
          points={document.flexibility}
          tone="lavender"
          ownerVersion={ownerVersion}
        />
        <Points
          title="לשים לב בתחילת ההיכרות"
          subtitle="נקודות לשיחה ולהתבוננות, לא מסקנות על אדם אחר."
          points={document.watchFor}
          tone="white"
          ownerVersion={ownerVersion}
        />

        {additions?.trim() && (
          <section
            className="rounded-2xl border-r-4 border-[#ffe27c] bg-white/80 p-5 sm:p-7"
            aria-label="הנקודות שלך במפה"
          >
            <h2 className="text-xl font-medium">הנקודות שלך במפה</h2>
            <p className="mt-2 text-xs leading-6 text-[#665a77]">
              המילים שלך · תוספות שנשמרו לצד המפה, ולא סיכום של הילית.
            </p>
            <blockquote className="mt-3 whitespace-pre-wrap break-words text-sm leading-7">
              {additions}
            </blockquote>
          </section>
        )}

        {!hideOpenQuestions && document.openQuestions.length > 0 && (
          <section
            className="rounded-2xl bg-[#f3eef8] p-5 sm:p-7"
            aria-label="שאלות פתוחות"
          >
            <h2 className="text-xl font-medium">שאלות להשלמה שלך</h2>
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
                      ?.answer?.trim() || "טרם נשמרה תשובה"}
                  </p>
                </li>
              ))}
            </ul>
            <div className="mt-4">
              <ClickMapSource source="open" />
            </div>
          </section>
        )}

        <footer className="border-t border-[#191265]/15 pt-5 text-xs leading-7 text-[#665a77]">
          זו מפה אישית לחיפוש ולהיכרות, לא אבחון או הבטחה להתאמה.{" "}
          {ownerVersion
            ? "זו הגרסה שדייקת בעצמך; סיכום הילית המקורי נשמר בנפרד."
            : "אמירה מהשיחה, התרשמות לדיוק ונושא פתוח מסומנים בנפרד."}{" "}
          המפה אינה משנה את הפרופיל או את שאלון המאגר.
        </footer>
      </div>
    </article>
  );
}

import type { ClickMapProfileContext as ProfileContext } from "@shared/clickMap";
import { clickMapPanel } from "./ClickMapView";

export default function ClickMapProfileContext({
  context,
}: {
  context?: ProfileContext;
}) {
  if (!context || (!context.facts.length && !context.dna)) return null;
  return (
    <section className={clickMapPanel} aria-label="מה כבר ידוע מהפרופיל שלך">
      <h2 className="text-lg font-medium">מתחילים ממה שכבר סיפרת</h2>
      <p className="mt-2 text-xs leading-6 text-[#665a77]">
        מתוך הפרופיל ושאלון ה-DNA שלך. זה בסיס לשיחה, לא מסקנה סופית; אפשר לדייק
        ולהוסיף במפה בלי לשנות את הפרופיל.
      </p>
      {context.dna && (
        <div className="mt-4 rounded-xl border border-[#191265]/10 bg-[#f3eef8] p-4">
          <p className="text-xs text-[#665a77]">ה-DNA שלך · מתוך השאלון</p>
          <h3 className="mt-1 text-base font-medium">{context.dna.label}</h3>
          <p className="mt-2 text-sm leading-6">{context.dna.subtitle}</p>
        </div>
      )}
      {context.facts.length > 0 && (
        <details className="mt-3 rounded-xl border border-[#191265]/10 px-4">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#191265]">
            המידע הקיים מהפרופיל · {context.facts.length} פרטים
          </summary>
          <dl className="grid gap-3 pb-4 sm:grid-cols-2">
            {context.facts.map(fact => (
              <div key={fact.key} className="min-w-0">
                <dt className="text-xs text-[#665a77]">{fact.label}</dt>
                <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-6">
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}

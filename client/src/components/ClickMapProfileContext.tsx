import { useState } from "react";
import type { ClickMapProfileContext as ProfileContext } from "@shared/clickMap";
import { clickMapPanel } from "./ClickMapView";

export default function ClickMapProfileContext({
  context,
  firstName,
}: {
  context?: ProfileContext;
  firstName?: string;
}) {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  if (!context || (!context.facts.length && !context.dna && !context.photoUrl))
    return null;
  const summaryKeys = ["age", "city", "occupation", "maritalStatus"];
  const summary = context.facts.filter(fact => summaryKeys.includes(fact.key));
  const more = context.facts.filter(fact => !summaryKeys.includes(fact.key));
  return (
    <section className={clickMapPanel} aria-label="מה כבר ידוע מהפרופיל שלך">
      <div className="flex items-start gap-4">
        {context.photoUrl && failedPhoto !== context.photoUrl && (
          <img
            src={context.photoUrl}
            alt={
              firstName ? `תמונת הפרופיל של ${firstName}` : "תמונת הפרופיל שלך"
            }
            referrerPolicy="no-referrer"
            onError={() => setFailedPhoto(context.photoUrl ?? null)}
            className="h-20 w-20 shrink-0 rounded-2xl border border-[#191265]/10 object-cover sm:h-24 sm:w-24"
            width={96}
            height={96}
          />
        )}
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-medium">מתחילים ממה שכבר סיפרת</h2>
          <p className="mt-2 text-xs leading-6 text-[#665a77]">
            מתוך הפרופיל ושאלון ה-DNA שלך. אפשר לדייק ולהוסיף במפה בלי לשנות את
            הפרופיל במאגר.
          </p>
          {summary.length > 0 && (
            <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
              {summary.map(fact => (
                <div key={fact.key} className="min-w-0">
                  <dt className="text-[11px] text-[#665a77]">{fact.label}</dt>
                  <dd className="break-words text-sm leading-6">
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
      {context.dna && (
        <div className="mt-4 rounded-xl border border-[#191265]/10 bg-[#f3eef8] p-4">
          <p className="text-xs text-[#665a77]">ה-DNA שלך · מתוך השאלון</p>
          <h3 className="mt-1 text-base font-medium">{context.dna.label}</h3>
          <p className="mt-2 text-sm leading-6">{context.dna.subtitle}</p>
        </div>
      )}
      {more.length > 0 && (
        <details className="mt-3 rounded-xl border border-[#191265]/10 px-4">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#191265]">
            עוד מהפרופיל שלך · {more.length} פרטים
          </summary>
          <dl className="grid gap-3 pb-4 sm:grid-cols-2">
            {more.map(fact => (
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

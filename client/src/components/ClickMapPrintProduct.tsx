import {
  CLICK_MAP_EXERCISES,
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_PROFILE_PENDING_NOTE,
  type ClickMapDocument,
  type ClickMapPreparation,
  type ClickMapProfileContext,
} from "@shared/clickMap";
import type { SavedClickMapRefinement } from "./ClickMapOwnerWorkspace";
import ClickMapView, {
  ClickMapPreferences,
  clickMapDate,
} from "./ClickMapView";
import type { ClickMapCompletion } from "@shared/clickMapCompletion";

export default function ClickMapPrintProduct({
  firstName,
  gender,
  profileContext,
  published,
  publishedRevision,
  preparation,
  refinement,
  completion,
}: {
  firstName: string;
  gender: "male" | "female";
  profileContext?: ClickMapProfileContext;
  published: ClickMapDocument | null;
  publishedRevision: number | null;
  preparation?: ClickMapPreparation;
  refinement?: SavedClickMapRefinement | null;
  completion?: ClickMapCompletion | null;
}) {
  const before = !published || published.phase === "before";
  const current =
    !before && refinement?.baseRevision === publishedRevision
      ? refinement
      : null;
  return (
    <div dir="rtl" className="click-map-print-product">
      <header>
        <p>הילית כספי · קליק אישי</p>
        <h1>
          {firstName ? `מפת הקליק של ${firstName}` : "מפת הקליק האישית שלך"}
        </h1>
        {before && <p>מידע ידוע ושאלות הכנה לקראת הפגישה</p>}
        {!before && completion?.isCurrent && (
          <p>הנוסח הסופי אושר: {clickMapDate(completion.confirmedAt)}</p>
        )}
      </header>
      {profileContext && (
        <section>
          <h2>מהפרופיל שלך</h2>
          {profileContext.photoUrl && (
            <img
              src={profileContext.photoUrl}
              alt="תמונת הפרופיל שלך"
              referrerPolicy="no-referrer"
              width={96}
              height={96}
            />
          )}
          {profileContext.dna && (
            <p>
              <strong>ה-DNA שלך: {profileContext.dna.label}</strong>
              <br />
              {profileContext.dna.subtitle}
            </p>
          )}
          <dl>
            {profileContext.facts.map(fact => (
              <div key={fact.key}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {published ? (
        <ClickMapView
          document={current?.document ?? published}
          firstName={firstName}
          gender={gender}
          ownerVersion={Boolean(current)}
          openAnswers={current?.openAnswers}
          hideOpenQuestions={before}
          additions={preparation?.additions}
        />
      ) : (
        <>
          <p>{CLICK_MAP_PROFILE_PENDING_NOTE}</p>
          <ClickMapPreferences document={{}} />
        </>
      )}
      {CLICK_MAP_QUESTIONS.some(question =>
        preparation?.[question.id]?.trim()
      ) && (
        <section>
          <h2>{before ? "שאלות ההכנה והתשובות שלך" : "התשובות האישיות שלך"}</h2>
          {CLICK_MAP_QUESTIONS.filter(question =>
            preparation?.[question.id]?.trim()
          ).map(question => (
            <section key={question.id}>
              <h3>
                {!before && question.id === "knowMe"
                  ? "מה חשוב להכיר עליך?"
                  : question.title}
              </h3>
              <p>{preparation?.[question.id]}</p>
            </section>
          ))}
        </section>
      )}
      {CLICK_MAP_EXERCISES.some(question =>
        preparation?.[question.id]?.trim()
      ) && (
        <section>
          <h2>התרגילים שלך</h2>
          {CLICK_MAP_EXERCISES.filter(question =>
            preparation?.[question.id]?.trim()
          ).map(question => (
            <section key={question.id}>
              <h3>{question.title}</h3>
              <p>{preparation?.[question.id]}</p>
            </section>
          ))}
        </section>
      )}
      {!published && preparation?.additions?.trim() && (
        <section>
          <h2>הנקודות שלך</h2>
          <p>{preparation.additions}</p>
        </section>
      )}
      <footer>
        עותק אישי של המידע שנשמר במפה. שינויים בעותק אינם מסתנכרנים עם האתר.
      </footer>
    </div>
  );
}

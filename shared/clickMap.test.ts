import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  CLICK_MAP_PREFERENCE_KINDS,
  CLICK_MAP_PREFERENCE_TOPICS,
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_SOURCES,
  clickMapDocumentSchema,
  clickMapPointSchema,
  clickMapPreferenceSchema,
  clickMapPreparationSchema,
  clickMapPublishable,
  emptyClickMap,
  orderClickMapPreferences,
  type ClickMapDocument,
  type ClickMapPreference,
} from "./clickMap";
import { clickMapRefinementSchema } from "./clickMapRefinement";

const legacy: ClickMapDocument = {
  intro: "SYNTHETIC_INTRO",
  relationship: "SYNTHETIC_RELATIONSHIP",
  priorities: [{ title: "SYNTHETIC_PRIORITY", detail: "", source: "said" }],
  flexibility: [
    { title: "SYNTHETIC_FLEXIBLE", detail: "", source: "impression" },
  ],
  watchFor: [],
  openQuestions: ["SYNTHETIC_QUESTION"],
  compass: [{ area: "direction", summary: "", kind: "anchor", source: "open" }],
};
const preference: ClickMapPreference = {
  title: "SYNTHETIC_PREFERENCE",
  detail: "SYNTHETIC_DETAIL",
  source: "written",
  topic: "appearance",
  kind: "important",
};

test("legacy documents and refinements parse without adding defaults or changing publication bytes/hash", () => {
  const bytes = JSON.stringify(legacy);
  const parsed = clickMapDocumentSchema.parse(JSON.parse(bytes));
  assert.equal(JSON.stringify(parsed), bytes);
  assert.equal(
    createHash("sha256").update(JSON.stringify(parsed)).digest("hex"),
    createHash("sha256").update(bytes).digest("hex")
  );
  for (const field of ["phase", "lookingFor", "notForMe"])
    assert.ok(!Object.hasOwn(parsed, field), field);
  const refinement = { baseRevision: 3, document: legacy, openAnswers: [] };
  assert.equal(
    JSON.stringify(clickMapRefinementSchema.parse(refinement)),
    JSON.stringify(refinement)
  );
  assert.equal(
    clickMapPublishable(parsed),
    true,
    "absent phase keeps legacy after contract"
  );
  assert.deepEqual(emptyClickMap().lookingFor, []);
  assert.deepEqual(emptyClickMap().notForMe, []);
  assert.ok(!Object.hasOwn(emptyClickMap(), "phase"));
});

test("optional preferences remain optional, bounded and strict with all source/topic/kind values", () => {
  for (const source of Object.keys(CLICK_MAP_SOURCES)) {
    assert.equal(
      clickMapPointSchema.safeParse({ title: "נקודה", detail: "", source })
        .success,
      true
    );
    for (const topic of Object.keys(CLICK_MAP_PREFERENCE_TOPICS))
      for (const kind of Object.keys(CLICK_MAP_PREFERENCE_KINDS))
        assert.equal(
          clickMapPreferenceSchema.safeParse({
            ...preference,
            source,
            topic,
            kind,
          }).success,
          true
        );
    assert.equal(
      clickMapDocumentSchema.safeParse({
        ...legacy,
        compass: [{ area: "direction", summary: "", kind: "anchor", source }],
      }).success,
      true
    );
  }
  for (const key of ["lookingFor", "notForMe"] as const) {
    assert.equal(
      clickMapDocumentSchema.safeParse({ ...legacy, [key]: undefined }).success,
      true
    );
    assert.equal(
      clickMapDocumentSchema.safeParse({ ...legacy, [key]: null }).success,
      false
    );
    assert.equal(
      clickMapDocumentSchema.safeParse({ ...legacy, [key]: [] }).success,
      true
    );
    assert.equal(
      clickMapDocumentSchema.safeParse({
        ...legacy,
        [key]: Array(12).fill(preference),
      }).success,
      true
    );
    assert.equal(
      clickMapDocumentSchema.safeParse({
        ...legacy,
        [key]: Array(13).fill(preference),
      }).success,
      false
    );
  }
  assert.equal(
    clickMapPreferenceSchema.safeParse({
      ...preference,
      title: "א".repeat(240),
      detail: "א".repeat(1000),
    }).success,
    true
  );
  for (const invalid of [
    { ...preference, title: " " },
    { ...preference, title: "א".repeat(241) },
    { ...preference, detail: "א".repeat(1001) },
    { ...preference, source: "guessed" },
    { ...preference, topic: "personalityScore" },
    { ...preference, kind: "rejection" },
    { ...preference, inferredRefusal: true },
    { ...preference, detail: undefined },
    { ...preference, kind: undefined },
  ])
    assert.equal(clickMapPreferenceSchema.safeParse(invalid).success, false);
});

test("before publishes known information with intro only; after keeps legacy requirements", () => {
  assert.equal(
    clickMapPublishable({
      ...emptyClickMap(),
      phase: "before",
      intro: "ידוע מהפרופיל",
    }),
    true
  );
  assert.equal(
    clickMapPublishable({ ...legacy, phase: "before", intro: " " }),
    false
  );
  assert.equal(
    clickMapPublishable({
      ...emptyClickMap(),
      phase: "after",
      intro: "ידוע מהפרופיל",
    }),
    false
  );
  assert.equal(clickMapPublishable({ ...legacy, phase: "after" }), true);
  for (const phase of ["before", "after"])
    assert.equal(
      clickMapDocumentSchema.safeParse({ ...legacy, phase }).success,
      true
    );
  assert.equal(
    clickMapDocumentSchema.safeParse({ ...legacy, phase: "meeting" }).success,
    false
  );
});

test("new fields survive document/refinement JSON persistence without changing order or inventing opposite preferences", () => {
  const document = {
    ...legacy,
    phase: "after" as const,
    lookingFor: [preference],
    notForMe: [],
  };
  const saved = clickMapDocumentSchema.parse(
    JSON.parse(JSON.stringify(document))
  );
  assert.deepEqual(saved, document);
  const refinement = {
    baseRevision: 2,
    document: saved,
    openAnswers: [{ question: "SYNTHETIC_QUESTION", answer: "תשובה" }],
  };
  assert.deepEqual(
    clickMapRefinementSchema.parse(JSON.parse(JSON.stringify(refinement))),
    refinement
  );
  assert.deepEqual(
    saved.notForMe,
    [],
    "positive criteria never generate refusal"
  );
  assert.equal(CLICK_MAP_SOURCES.profile, "מהפרופיל שלך");
  assert.equal(CLICK_MAP_SOURCES.written, "מהתשובות שלך");
});

test("preference order is stable and follows topic depth without mutating input", () => {
  const topics = Object.keys(
    CLICK_MAP_PREFERENCE_TOPICS
  ) as ClickMapPreference["topic"][];
  assert.deepEqual(topics, [
    "appearance",
    "lifestyle",
    "distance",
    "family",
    "values",
    "communication",
    "routine",
  ]);
  const input = topics.toReversed().map(topic => ({ ...preference, topic }));
  input.push({ ...preference, title: "SECOND_APPEARANCE" });
  const before = JSON.stringify(input);
  const ordered = orderClickMapPreferences(input);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(
    ordered.map(item => item.topic),
    ["appearance", ...topics]
  );
  assert.equal(ordered[1].title, "SECOND_APPEARANCE");
  assert.deepEqual(orderClickMapPreferences(undefined), []);
});

test("preparation and confirmed criteria questions persist by unique IDs, not question position", () => {
  const before = CLICK_MAP_QUESTIONS.filter(q => q.phase === "before");
  assert.equal(before.length, 6);
  assert.equal(
    new Set(CLICK_MAP_QUESTIONS.map(q => q.id)).size,
    CLICK_MAP_QUESTIONS.length
  );
  assert.equal(
    before.find(q => q.id === "lookingFor")?.title,
    "מה כן · מה חשוב לי למצוא"
  );
  assert.equal(
    before.find(q => q.id === "notForMe")?.title,
    "מה לא · מה לא מתאים לי"
  );
  assert.equal(
    CLICK_MAP_QUESTIONS.find(q => q.id === "confirmedCriteria")?.title,
    "מה כן, מה לא ובמה יש גמישות — האם הסיכום משקף אותך?"
  );
  const answers = {
    lookingFor: "SYNTHETIC_YES",
    notForMe: "",
    confirmedCriteria: "SYNTHETIC_CONFIRMED",
  };
  assert.deepEqual(
    clickMapPreparationSchema.parse(JSON.parse(JSON.stringify(answers))),
    answers
  );
  for (const id of Object.keys(answers)) {
    assert.equal(
      clickMapPreparationSchema.safeParse({ [id]: "א".repeat(1400) }).success,
      true
    );
    assert.equal(
      clickMapPreparationSchema.safeParse({ [id]: "א".repeat(1401) }).success,
      false
    );
  }
  assert.equal(
    clickMapPreparationSchema.safeParse({ inferredRefusal: "לא" }).success,
    false
  );
  for (const question of before.filter(
    q => q.id === "lookingFor" || q.id === "notForMe"
  )) {
    for (const topic of [
      "מראה",
      "משיכה",
      "אורח",
      "מרחק",
      "משפחה",
      "ילדים",
      "ערכים",
      "תקשורת",
      "קרבה",
      "שגרה",
    ])
      assert.ok(question.hint.includes(topic), topic);
    assert.ok(
      !question.hint.includes("למשל"),
      "no suggested disqualifications"
    );
  }
});

import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import test from "node:test";
import {
  CLICK_MAP_AREAS,
  CLICK_MAP_EXERCISES,
  CLICK_MAP_KINDS,
  CLICK_MAP_PREFERENCE_KINDS,
  CLICK_MAP_PREFERENCE_TOPICS,
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_SOURCES,
  emptyClickMap,
  type ClickMapDocument,
  type ClickMapPreparation,
  type ClickMapProfileContext,
} from "./clickMap";
import {
  buildClickMapExport,
  downloadClickMapExport,
  type ClickMapExportOptions,
} from "./clickMapExport";

/** Inspect actual DOCX ZIP parts using Node only. */
function xmlParts(bytes: Uint8Array): Map<string, string> {
  const data = Buffer.from(bytes);
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--;
  assert.ok(end >= 0, "genuine ZIP end-of-directory record");
  const entries = data.readUInt16LE(end + 10);
  let position = data.readUInt32LE(end + 16);
  const parts = new Map<string, string>();
  for (let index = 0; index < entries; index++) {
    assert.equal(data.readUInt32LE(position), 0x02014b50);
    const method = data.readUInt16LE(position + 10);
    const length = data.readUInt32LE(position + 20);
    const nameLength = data.readUInt16LE(position + 28);
    const extraLength = data.readUInt16LE(position + 30);
    const commentLength = data.readUInt16LE(position + 32);
    const name = data
      .subarray(position + 46, position + 46 + nameLength)
      .toString("utf8");
    const local = data.readUInt32LE(position + 42);
    const start =
      local +
      30 +
      data.readUInt16LE(local + 26) +
      data.readUInt16LE(local + 28);
    const packed = data.subarray(start, start + length);
    assert.ok(method === 8 || method === 0);
    if (name.endsWith(".xml") || name.endsWith(".rels"))
      parts.set(
        name,
        (method === 8 ? inflateRawSync(packed) : packed).toString("utf8")
      );
    position += 46 + nameLength + extraLength + commentLength;
  }
  assert.ok(parts.has("[Content_Types].xml"));
  assert.ok(parts.has("word/document.xml"));
  return parts;
}
const escape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const map: ClickMapDocument = {
  intro: "SYNTHETIC_INTRO & פתיחה",
  relationship: "SYNTHETIC_RELATIONSHIP <כיוון>",
  lookingFor: [
    {
      title: "SYNTHETIC_YES_ROUTINE",
      detail: "SYNTHETIC_YES_DETAIL",
      topic: "routine",
      kind: "flexible",
      source: "written",
    },
    {
      title: "SYNTHETIC_YES_APPEARANCE",
      detail: "SYNTHETIC_PROFILE_DETAIL",
      topic: "appearance",
      kind: "important",
      source: "profile",
    },
  ],
  notForMe: [
    {
      title: "SYNTHETIC_NO_FAMILY",
      detail: "SYNTHETIC_BOUNDARY_DETAIL",
      topic: "family",
      kind: "boundary",
      source: "said",
    },
  ],
  priorities: [
    {
      title: "SYNTHETIC_PRIORITY",
      detail: "כל הפרטים חשובים\nSYNTHETIC_PRIORITY_DETAIL",
      source: "said",
    },
  ],
  flexibility: [
    {
      title: "SYNTHETIC_FLEXIBILITY",
      detail: "SYNTHETIC_FLEXIBILITY_DETAIL",
      source: "impression",
    },
  ],
  watchFor: [
    {
      title: "SYNTHETIC_WATCH",
      detail: "SYNTHETIC_WATCH_DETAIL",
      source: "open",
    },
  ],
  openQuestions: ["SYNTHETIC_QUESTION_1", "SYNTHETIC_QUESTION_2"],
  compass: Object.keys(CLICK_MAP_AREAS).map((area, index) => ({
    area: area as keyof typeof CLICK_MAP_AREAS,
    summary: `SYNTHETIC_COMPASS_${area}`,
    source: index % 2 ? "open" : "said",
    kind: index % 2 ? "clarify" : "anchor",
  })),
};
const context: ClickMapProfileContext = {
  facts: [{ key: "city", label: "מקום מגורים", value: "SYNTHETIC_CITY" }],
  dna: {
    code: "anchor",
    label: "SYNTHETIC_DNA",
    subtitle: "SYNTHETIC_DNA_SUBTITLE",
  },
  knownAnswers: {
    family: "SYNTHETIC_KNOWN_FAMILY",
    distance: "SYNTHETIC_KNOWN_DISTANCE",
    pace: "SYNTHETIC_KNOWN_PACE",
  },
};
const preparation: ClickMapPreparation = Object.fromEntries([
  ...CLICK_MAP_QUESTIONS.map(q => [
    q.id,
    `SYNTHETIC_PREP_${q.id} & תשובה\nשורה נוספת`,
  ]),
  ...CLICK_MAP_EXERCISES.map(q => [q.id, `SYNTHETIC_EXERCISE_${q.id} <תרגיל>`]),
  ["additions", "SYNTHETIC_ADDITIONS"],
]);
const options = (): ClickMapExportOptions => ({
  firstName: "SYNTHETIC_NAME",
  gender: "female",
  document: structuredClone(map),
  profileContext: structuredClone(context),
  preparation: structuredClone(preparation),
  publishedRevision: 7,
});
const xmlFor = async (input: ClickMapExportOptions) =>
  xmlParts(await buildClickMapExport(input)).get("word/document.xml")!;

test("exports a genuine complete branded DOCX: all map sections, profile, DNA, preparation and exercises", async () => {
  const input = options();
  const before = JSON.stringify(input);
  const bytes = await buildClickMapExport(input);
  assert.ok(bytes instanceof Uint8Array);
  const parts = xmlParts(bytes);
  const xml = parts.get("word/document.xml")!;
  assert.equal(JSON.stringify(input), before, "no mutation of saved data");
  for (const value of [
    map.intro,
    map.relationship,
    ...map.lookingFor!.flatMap(p => [p.title, p.detail]),
    ...map.notForMe!.flatMap(p => [p.title, p.detail]),
    ...map.priorities.flatMap(p => [p.title, p.detail]),
    ...map.flexibility.flatMap(p => [p.title, p.detail]),
    ...map.watchFor.flatMap(p => [p.title, p.detail]),
    ...map.openQuestions,
    ...map.compass.map(p => p.summary),
    ...Object.values(preparation),
  ]) {
    for (const line of value!.split("\n"))
      assert.ok(xml.includes(escape(line)), line);
  }
  for (const question of CLICK_MAP_QUESTIONS)
    assert.ok(
      xml.includes(
        escape(
          question.id === "knowMe" ? "מה חשוב להכיר עליך?" : question.title
        )
      ),
      question.id
    );
  for (const exercise of CLICK_MAP_EXERCISES)
    assert.ok(xml.includes(escape(exercise.title)), exercise.id);
  for (const label of Object.values(CLICK_MAP_AREAS))
    assert.ok(xml.includes(label));
  for (const label of Object.values(CLICK_MAP_PREFERENCE_KINDS))
    assert.ok(xml.includes(label));
  assert.ok(xml.includes("מה כן · מה חשוב לי למצוא"));
  assert.ok(xml.includes("מה לא · מה לא מתאים לי"));
  assert.ok(
    xml.indexOf("SYNTHETIC_YES_APPEARANCE") <
      xml.indexOf("SYNTHETIC_YES_ROUTINE")
  );
  assert.ok(xml.includes(CLICK_MAP_PREFERENCE_TOPICS.appearance));
  for (const value of [
    "SYNTHETIC_CITY",
    "SYNTHETIC_DNA",
    "SYNTHETIC_DNA_SUBTITLE",
    ...Object.values(context.knownAnswers),
  ])
    assert.ok(xml.includes(value!));
  for (const text of [
    "סיכום הפגישה והעדכונים שלך",
    "זה הסיכום מהפגישה שלנו. ריכזתי את מה שסיפרת",
    "הזוגיות שאת רוצה לבנות",
    "מהשיחה שלנו",
    "התרשמות מהפגישה",
    "להשלמה במפה",
    "פרטים להשלמה שלך",
    "יש לתת אישור סופי שהמפה מדויקת לך",
    "התשובות האישיות שנשמרו",
    "הנקודות שלך במפה",
    "עריכה בקובץ אינה מסתנכרנת אוטומטית",
  ])
    assert.ok(xml.includes(text));
  assert.ok(xml.includes('<w:jc w:val="start"'));
  assert.ok(xml.includes("<w:bidi"));
  assert.ok(xml.includes("<w:rtl"));
  assert.ok(xml.includes('w:val="he-IL"'));
  assert.ok(
    xml.includes("191265") && xml.includes("F3EEF8") && xml.includes("FFE27C")
  );
  assert.ok(
    parts.get("word/fontTable.xml")!.includes('<w:altName w:val="Arial"')
  );
  assert.ok(
    [...parts].some(
      ([name, text]) =>
        /^word\/footer\d+\.xml$/.test(name) &&
        text.includes("מפת הקליק האישית שלך") &&
        !text.includes("Hilit Caspi") &&
        text.includes('w:instr="PAGE"')
    )
  );
  assert.ok(
    !xml.includes("לפני שניפגש") &&
      !xml.includes("לפני הפגישה") &&
      !xml.includes("נשלים יחד בפגישה")
  );
  assert.ok(!parts.get("docProps/core.xml")!.includes("SYNTHETIC_NAME"));
});

test("current refinement replaces the complete map and pairs answers in one neutral effective summary", async () => {
  const input = options();
  input.refinement = {
    baseRevision: 7,
    updatedAt: 123,
    document: {
      ...structuredClone(map),
      intro: "SYNTHETIC_OWNER_INTRO",
      relationship: "SYNTHETIC_OWNER_RELATIONSHIP",
      openQuestions: ["SYNTHETIC_QUESTION_2", "SYNTHETIC_QUESTION_1"],
    },
    openAnswers: [
      {
        question: "SYNTHETIC_QUESTION_1",
        answer: "SYNTHETIC_OWNER_ANSWER_1 & <מילים>\nעוד שורה",
      },
      { question: "SYNTHETIC_QUESTION_2", answer: "SYNTHETIC_OWNER_ANSWER_2" },
      { question: "REMOVED_QUESTION", answer: "DO_NOT_EXPORT_ORPHAN" },
    ],
  };
  const before = JSON.stringify(input);
  const xml = await xmlFor(input);
  assert.equal(JSON.stringify(input), before);
  assert.ok(xml.includes("SYNTHETIC_OWNER_INTRO"));
  assert.ok(xml.includes("SYNTHETIC_OWNER_RELATIONSHIP"));
  assert.ok(
    !xml.includes("SYNTHETIC_INTRO") && !xml.includes("SYNTHETIC_RELATIONSHIP")
  );
  assert.equal((xml.match(/סיכום הפגישה והעדכונים שלך/g) ?? []).length, 1);
  assert.ok(!xml.includes("גרסה אישית בעריכה עצמית"));
  assert.ok(!xml.includes("אינה גרסה חדשה שנכתבה או אושרה על ידי הילית"));
  assert.ok(!xml.includes("הפתיחה מהילית"));
  assert.ok(!xml.includes("גרסת הפרסום"));
  assert.ok(xml.includes("פתיחה אישית"));
  for (const label of Object.values(CLICK_MAP_SOURCES))
    assert.ok(xml.includes(label), label);
  assert.ok(xml.includes("SYNTHETIC_OWNER_ANSWER_1 &amp; &lt;מילים&gt;"));
  assert.ok(
    xml.indexOf("SYNTHETIC_OWNER_ANSWER_2") <
      xml.indexOf("SYNTHETIC_OWNER_ANSWER_1")
  );
  assert.ok(!xml.includes("DO_NOT_EXPORT_ORPHAN"));
});

test("intentional document and answer clears never fall back to Hilit's published words", async () => {
  const input = options();
  input.refinement = {
    baseRevision: 7,
    document: { ...emptyClickMap(), openQuestions: ["SYNTHETIC_QUESTION_1"] },
    openAnswers: [{ question: "SYNTHETIC_QUESTION_1", answer: "" }],
  };
  input.preparation = { family: "", additions: "" };
  const xml = await xmlFor(input);
  for (const value of [
    "SYNTHETIC_INTRO",
    "SYNTHETIC_RELATIONSHIP",
    "SYNTHETIC_PRIORITY",
    "SYNTHETIC_FLEXIBILITY",
    "SYNTHETIC_WATCH",
    "SYNTHETIC_YES_",
    "SYNTHETIC_NO_",
    "SYNTHETIC_COMPASS_",
    "SYNTHETIC_QUESTION_2",
    "SYNTHETIC_ADDITIONS",
  ])
    assert.ok(!xml.includes(value), value);
  assert.ok(xml.includes("פרטים להשלמה שלך · טרם נשמרה תשובה."));
  assert.equal((xml.match(/פרטים להשלמה שלך במפה\./g) ?? []).length, 6);
  const familyAnswer = xml.slice(
    xml.indexOf(escape(CLICK_MAP_QUESTIONS.find(q => q.id === "family")!.title))
  );
  assert.ok(
    !familyAnswer.includes("SYNTHETIC_KNOWN_FAMILY"),
    "profile starting point never overwrites explicitly cleared preparation"
  );
});

test("stale or unidentifiable refinements cannot override current published map or leak old answers", async () => {
  for (const revision of [8, null, undefined]) {
    const input = options();
    input.publishedRevision = revision;
    input.refinement = {
      baseRevision: 7,
      document: { ...emptyClickMap(), intro: "STALE_OWNER_TEXT" },
      openAnswers: [
        { question: map.openQuestions[0], answer: "STALE_OWNER_ANSWER" },
      ],
    };
    const xml = await xmlFor(input);
    assert.ok(xml.includes("SYNTHETIC_INTRO"));
    assert.ok(
      !xml.includes("STALE_OWNER_TEXT") && !xml.includes("STALE_OWNER_ANSWER")
    );
    assert.ok(xml.includes("סיכום הפגישה והעדכונים שלך"));
    assert.ok(!xml.includes("גרסת פרסום אחרת"));
  }
});

test("published and refined DOCX use the same neutral labels and never promise follow-up or Hilit authorship for owner edits", async () => {
  const forbidden = [
    "נברר יחד",
    "נותר לנו לברר",
    "נמשיך לדייק",
    "מה עוד נרצה לדייק",
    "נשאר משהו לברר",
    "עוד נשאר לברר",
    "פתוח לבירור",
    "פגישה נוספת",
    "מקורית של הילית",
    "המפה המקורית",
    "הפתיחה מהילית",
    "ההתרשמות שלי, לדיוק שלך",
    "הסיכום המקורי שלה נשמר בנפרד",
  ];
  for (const mode of ["published", "refined", "stale", "empty"] as const) {
    const input = options();
    if (mode === "refined" || mode === "stale")
      input.refinement = {
        baseRevision: mode === "refined" ? 7 : 6,
        document: structuredClone(map),
        openAnswers: [],
      };
    if (mode === "empty") input.document = emptyClickMap();
    const parts = xmlParts(await buildClickMapExport(input));
    const xml = parts.get("word/document.xml")!;
    for (const phrase of forbidden)
      assert.ok(!xml.includes(phrase), `${mode}: ${phrase}`);
    assert.ok(xml.includes(CLICK_MAP_KINDS.clarify));
    assert.ok(xml.includes(CLICK_MAP_SOURCES.open));
    assert.ok(xml.includes("אישור סופי"));
    const core = parts.get("docProps/core.xml")!;
    assert.ok(
      !core.includes("Hilit Caspi"),
      "creator is the export tool, not the author of owner text"
    );
    for (const [name, text] of parts)
      if (/^word\/footer\d+\.xml$/.test(name))
        assert.ok(
          !text.includes("הילית כספי") && !text.includes("Hilit Caspi")
        );
  }
});

test("pre-publication exports current preparation without fabricating a map or DNA", async () => {
  const xml = await xmlFor({
    firstName: "בדיקה",
    gender: "male",
    document: null,
    preparation: {
      relationship: "CURRENT_UNSAVED_PREPARATION",
      additions: "CURRENT_WORDS",
    },
    refinement: { baseRevision: 1, document: map, openAnswers: [] },
    publishedRevision: 1,
  });
  assert.ok(xml.includes("הכנה אישית לפני הפגישה"));
  assert.ok(xml.includes("המפה טרם פורסמה"));
  assert.ok(
    xml.includes("CURRENT_UNSAVED_PREPARATION") && xml.includes("CURRENT_WORDS")
  );
  assert.ok(
    !xml.includes("SYNTHETIC_INTRO") && !xml.includes("ה־DNA הזוגי שלך:")
  );
  assert.ok(!xml.includes("מצפן הקשר שלך"));
  const published = await xmlFor({
    firstName: "",
    gender: "male",
    document: emptyClickMap(),
    profileContext: { facts: [], dna: null, knownAnswers: {} },
  });
  assert.ok(published.includes("הזוגיות שאתה רוצה לבנות"));
  assert.ok(!published.includes("ה־DNA הזוגי שלך:"));
});

test("privacy: allowlisted content only, no photos, network calls, bearer/URL exports, or XML injection", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => {
    throw new Error("Unexpected network call");
  }) as typeof fetch;
  try {
    const token = "b".repeat(64);
    const privateExtras = {
      ...context,
      photoUrl: "https://private-photo.example.test/photo.jpg?private=1",
      staffNote: "DO_NOT_EXPORT_STAFF",
      token,
      email: "DO_NOT_EXPORT_EMAIL",
    };
    const input = options();
    input.profileContext = privateExtras;
    input.firstName = `שם <בדיקה> & \u0000 ${token}`;
    input.document!.intro = `תוכן <script>alert('x')</script> & ${token} https://hilitcaspi.com/click-map#${token}\u0000`;
    input.preparation = {
      additions: `https://private-api.example.test/api?token=secret ${token}`,
    };
    input.refinement = {
      baseRevision: 7,
      document: input.document!,
      openAnswers: [
        {
          question: map.openQuestions[0],
          answer: `https://answer.example.test/${token}`,
        },
      ],
    };
    const parts = xmlParts(await buildClickMapExport(input));
    const xml = parts.get("word/document.xml")!;
    const all = [...parts.values()].join("\n");
    assert.ok(xml.includes("&lt;script&gt;") && xml.includes("&amp;"));
    assert.ok(!xml.includes("<script>") && !xml.includes("\u0000"));
    for (const secret of [
      token,
      "private-photo.example.test",
      "private-api.example.test",
      "answer.example.test",
      "hilitcaspi.com",
      "DO_NOT_EXPORT_STAFF",
      "DO_NOT_EXPORT_EMAIL",
    ])
      assert.ok(!all.includes(secret), secret);
    for (const [name, text] of parts)
      if (name.endsWith(".rels"))
        assert.ok(!text.includes('TargetMode="External"'), name);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("download uses Office MIME and the full-product filename; local object URL is cleaned up", async () => {
  await assert.rejects(downloadClickMapExport(options()), /בדפדפן בלבד/);
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    "document"
  );
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let clicked = false,
    appended = false,
    removed = false,
    revoked = "",
    mime = "";
  let cleanup: (() => void) | undefined;
  const anchor = {
    href: "",
    download: "",
    style: { display: "" },
    click: () => {
      clicked = true;
    },
    remove: () => {
      removed = true;
    },
  };
  try {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        setTimeout: (callback: () => void, delay: number) => {
          assert.equal(delay, 1000);
          cleanup = callback;
          return 1;
        },
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        createElement: (tag: string) => {
          assert.equal(tag, "a");
          return anchor;
        },
        body: {
          appendChild: () => {
            appended = true;
          },
        },
      },
    });
    URL.createObjectURL = (blob: Blob) => {
      mime = blob.type;
      return "blob:map-export-test";
    };
    URL.revokeObjectURL = (url: string) => {
      revoked = url;
    };
    await downloadClickMapExport(options());
    assert.ok(clicked && appended && removed);
    assert.equal(
      mime,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert.equal(anchor.download, "מפת-הקליק-האישית.docx");
    assert.equal(anchor.href, "blob:map-export-test");
    assert.equal(revoked, "");
    cleanup!();
    assert.equal(revoked, "blob:map-export-test");
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalDocument)
      Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("DOCX includes only a current revision-bound final approval and never asks to approve it again", async () => {
  const input = options();
  input.completion = {
    publishedRevision: 7,
    confirmedAt: 1797328800000,
    isCurrent: true,
    reviewedAt: null,
  };
  const current = await xmlFor(input);
  assert.ok(current.includes("הנוסח הסופי אושר:"));
  assert.ok(current.includes("העדכונים ששמרת ואישרת במפה האישית שלך"));
  assert.ok(!current.includes("יש לתת אישור סופי שהמפה מדויקת לך"));
  for (const completion of [
    { ...input.completion, isCurrent: false },
    { ...input.completion, publishedRevision: 6 },
    null,
  ]) {
    const stale = await xmlFor({ ...input, completion });
    assert.ok(!stale.includes("הנוסח הסופי אושר:"));
    assert.ok(stale.includes("יש לתת אישור סופי שהמפה מדויקת לך"));
  }
  const before = await xmlFor({ ...input, document: null });
  assert.ok(!before.includes("הנוסח הסופי אושר:"));
});

test("before-stage DOCX exports saved preferences/profile/written facts without implying a completed meeting or final approval", async () => {
  const input = options();
  input.document!.phase = "before";
  input.document!.compass[0].source = "impression";
  input.completion = {
    publishedRevision: 7,
    confirmedAt: 1797328800000,
    isCurrent: true,
    reviewedAt: null,
  };
  const before = JSON.stringify(input);
  const parts = xmlParts(await buildClickMapExport(input));
  const xml = parts.get("word/document.xml")!;
  assert.equal(JSON.stringify(input), before);
  assert.ok(xml.includes("הכנה אישית והעדכונים שלך · לפני הפגישה"));
  assert.ok(xml.includes("זו מפת הכנה לפני הפגישה, לא סיכום פגישה"));
  for (const marker of [
    "SYNTHETIC_YES_APPEARANCE",
    "SYNTHETIC_YES_DETAIL",
    "SYNTHETIC_NO_FAMILY",
    "SYNTHETIC_BOUNDARY_DETAIL",
    "SYNTHETIC_PREP_lookingFor",
    "SYNTHETIC_PREP_notForMe",
    "SYNTHETIC_PREP_confirmedCriteria",
    "SYNTHETIC_CITY",
  ])
    assert.ok(xml.includes(marker), marker);
  assert.ok(xml.includes("מהפרופיל שלך"));
  assert.ok(xml.includes("מהתשובות שלך"));
  assert.ok(xml.includes("התרשמות · לא עובדה שנמסרה"));
  for (const phrase of [
    "זה הסיכום מהפגישה שלנו",
    "סיכום הפגישה והעדכונים שלך",
    "התרשמות מהפגישה",
    "הנוסח הסופי אושר:",
    "אישור סופי",
  ])
    assert.ok(!xml.includes(phrase), phrase);
  assert.ok(parts.get("docProps/core.xml")!.includes("הכנה אישית לפני הפגישה"));
});

test("legacy and intentionally empty preference sections export neutral notes without deriving refusals", async () => {
  for (const map of [
    { ...emptyClickMap(), lookingFor: undefined, notForMe: undefined },
    emptyClickMap(),
    { ...emptyClickMap(), phase: "before" as const },
  ]) {
    const xml = await xmlFor({ firstName: "", gender: "male", document: map });
    assert.ok(xml.includes("מה כן · מה חשוב לי למצוא"));
    assert.ok(xml.includes("מה לא · מה לא מתאים לי"));
    assert.equal(
      (
        xml.match(
          /לא נמסרו פרטים בחלק הזה\. מידע חסר אינו העדפה, תנאי או סירוב\./g
        ) ?? []
      ).length,
      2
    );
    assert.ok(!xml.includes("SYNTHETIC_NO_"));
  }
});

test("preference text uses export privacy filtering and never serializes staff extras", async () => {
  const input = options();
  const token = "c".repeat(64);
  input.document!.lookingFor = [
    {
      title: `SYNTHETIC_SAFE_TITLE ${token}`,
      detail: `<script>SYNTHETIC_SAFE_DETAIL</script> https://hilitcaspi.com/click-map#${token}`,
      source: "profile",
      topic: "appearance",
      kind: "important",
      ...{ staffNote: "DO_NOT_EXPORT_PREFERENCE_STAFF" },
    },
  ];
  input.document!.notForMe = [];
  const parts = xmlParts(await buildClickMapExport(input));
  const all = [...parts.values()].join("\n");
  assert.ok(all.includes("SYNTHETIC_SAFE_TITLE"));
  assert.ok(all.includes("&lt;script&gt;SYNTHETIC_SAFE_DETAIL&lt;/script&gt;"));
  for (const secret of [
    token,
    "hilitcaspi.com",
    "DO_NOT_EXPORT_PREFERENCE_STAFF",
  ])
    assert.ok(!all.includes(secret), secret);
  assert.ok(
    !all.includes("SYNTHETIC_NO_"),
    "empty refusal list does not fall back"
  );
});

test("preference refinements replace whole saved arrays only on the current publication revision", async () => {
  const input = options();
  const refinement = {
    baseRevision: 7,
    document: {
      ...structuredClone(map),
      lookingFor: [
        {
          title: "SYNTHETIC_OWNER_YES",
          detail: "SYNTHETIC_OWNER_DETAIL",
          source: "written" as const,
          topic: "values" as const,
          kind: "flexible" as const,
        },
      ],
      notForMe: [],
    },
    openAnswers: [],
  };
  const current = await xmlFor({ ...input, refinement });
  assert.ok(current.includes("SYNTHETIC_OWNER_YES"));
  assert.ok(current.includes("SYNTHETIC_OWNER_DETAIL"));
  assert.ok(!current.includes("SYNTHETIC_YES_APPEARANCE"));
  assert.ok(!current.includes("SYNTHETIC_NO_FAMILY"));
  const stale = await xmlFor({
    ...input,
    refinement: { ...refinement, baseRevision: 6 },
  });
  assert.ok(stale.includes("SYNTHETIC_YES_APPEARANCE"));
  assert.ok(stale.includes("SYNTHETIC_NO_FAMILY"));
  assert.ok(!stale.includes("SYNTHETIC_OWNER_YES"));
});

test("published before map cannot become a completed-meeting export through a leftover refinement", async () => {
  const input = options();
  input.document!.phase = "before";
  input.refinement = {
    baseRevision: 7,
    document: {
      ...structuredClone(map),
      intro: "DO_NOT_EXPORT_OLD_MEETING",
      phase: "after",
    },
    openAnswers: [
      { question: map.openQuestions[0], answer: "DO_NOT_EXPORT_OLD_ANSWER" },
    ],
  };
  const xml = await xmlFor(input);
  assert.ok(xml.includes("הכנה אישית והעדכונים שלך · לפני הפגישה"));
  assert.ok(!xml.includes("DO_NOT_EXPORT_OLD_MEETING"));
  assert.ok(!xml.includes("DO_NOT_EXPORT_OLD_ANSWER"));
  assert.ok(!xml.includes("זה הסיכום מהפגישה שלנו"));
});

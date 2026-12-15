import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import test from "node:test";
import {
  CLICK_MAP_EXERCISES,
  CLICK_MAP_PREFERENCE_KINDS,
  CLICK_MAP_PREFERENCE_TOPICS,
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_SOURCES,
  emptyClickMap,
  type ClickMapPreparation,
  type ClickMapProfileContext,
} from "./clickMap";
import {
  buildClickMapWorksheet,
  downloadClickMapWorksheet,
} from "./clickMapWorksheet";

/** Read the DOCX ZIP central directory using Node only (no additional test dependency). */
function xmlParts(bytes: Uint8Array): Map<string, string> {
  const data = Buffer.from(bytes);
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--;
  assert.ok(end >= 0, "ZIP end-of-directory record");
  const entries = data.readUInt16LE(end + 10);
  let position = data.readUInt32LE(end + 16);
  const parts = new Map<string, string>();
  for (let index = 0; index < entries; index++) {
    assert.equal(data.readUInt32LE(position), 0x02014b50);
    const method = data.readUInt16LE(position + 10);
    const compressedLength = data.readUInt32LE(position + 20);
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
    const packed = data.subarray(start, start + compressedLength);
    const content = method === 8 ? inflateRawSync(packed) : packed;
    if (name.endsWith(".xml") || name.endsWith(".rels"))
      parts.set(name, content.toString("utf8"));
    position += 46 + nameLength + extraLength + commentLength;
  }
  return parts;
}
function xmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const profileContext: ClickMapProfileContext = {
  facts: [{ key: "city", label: "מקום מגורים", value: "חיפה (בדיקה בלבד)" }],
  dna: { code: "anchor", label: "העוגן", subtitle: "אמון, שיחה ויציבות." },
  knownAnswers: {
    pace: "פעמיים בשבוע",
    family: "פתיחות למשפחה קיימת",
    distance: "חצי שעה נסיעה",
  },
};

test("generic worksheet contains all current questions and unlocked multiline controls with dynamic counts", async () => {
  const bytes = await buildClickMapWorksheet();
  assert.ok(bytes instanceof Uint8Array);
  const parts = xmlParts(bytes);
  const xml = parts.get("word/document.xml")!;
  assert.ok(xml.includes("מפת הקליק האישית שלך"));
  assert.ok(xml.includes("דף אישי למילוי לפני הפגישה"));
  for (const question of CLICK_MAP_QUESTIONS) {
    assert.ok(xml.includes(xmlEscape(question.title)), question.id);
    assert.ok(xml.includes(`w:tag w:val="worksheet-${question.id}"`));
  }
  for (const phase of ["before", "meeting"] as const) {
    const count = CLICK_MAP_QUESTIONS.filter(q => q.phase === phase).length;
    assert.ok(
      xml.includes(
        `${phase === "before" ? "לפני שניפגש" : "לפגישה שנקבעה"} | ${count} שאלות`
      )
    );
  }
  const controls =
    CLICK_MAP_QUESTIONS.length + CLICK_MAP_EXERCISES.length + 1 + 4;
  assert.equal((xml.match(/<w:sdt>/g) ?? []).length, controls);
  assert.equal((xml.match(/<w:text w:multiLine="1"/g) ?? []).length, controls);
  assert.ok(!xml.includes("<w:lock"));
  assert.ok(!xml.includes("<w:dataBinding"));
  assert.ok(!xml.includes("<undefined"));
  assert.ok(xml.includes("<w:sdt><w:sdtPr>"));
  assert.ok(!xml.includes("ה־DNA הזוגי שלך:"));
  assert.ok(!xml.includes("מה כבר ידוע מהפרופיל שלך"));
  assert.ok(xml.includes("שם פרטי"));
  assert.ok(xml.includes("מה טוב בי להביא לקשר"));
  assert.ok(xml.includes("אינה מסתנכרנת אוטומטית"));
  assert.ok(xml.includes("הורדת הקובץ אינה משנה את הפרופיל"));
  assert.ok(xml.includes("שמירת התשובות"));
  assert.ok(xml.includes('<w:jc w:val="start"'));
  assert.ok(xml.includes("<w:bidi"));
  assert.ok(!xml.includes('w:type="page"'));
  assert.ok(
    parts.get("word/fontTable.xml")!.includes('<w:altName w:val="Arial"')
  );
  const footer = [...parts]
    .filter(([name]) => /^word\/footer\d+\.xml$/.test(name))
    .map(([, text]) => text)
    .join("");
  assert.ok(footer.includes("Hilit Caspi"));
  assert.ok(footer.includes('w:instr="PAGE"'));
  assert.ok(!parts.get("docProps/core.xml")!.includes("שם פרטי"));
  for (const [name, text] of parts) {
    if (name.endsWith(".rels"))
      assert.ok(!text.includes('TargetMode="External"'), name);
  }
});

test("personalized worksheet preserves all saved answers and only supplied owner facts", async () => {
  const answers: ClickMapPreparation = Object.fromEntries([
    ...CLICK_MAP_QUESTIONS.map(q => [
      q.id,
      `תשובה ${q.id} & דיוק\nעוד שורה חשובה.`,
    ]),
    ...CLICK_MAP_EXERCISES.map(q => [q.id, `תרגיל ${q.id} <פתוח>`]),
    ["additions", "משהו נוסף שחשוב לי להביא"],
  ]);
  const contextWithPrivateExtras = {
    ...profileContext,
    staffNote: "PRIVATE-STAFF-NOTE",
    token: "a".repeat(64),
    email: "private@example.test",
  };
  const options = {
    firstName: "דוגמה",
    profileContext: contextWithPrivateExtras,
    answers,
  };
  const original = JSON.stringify(options);
  const parts = xmlParts(await buildClickMapWorksheet(options));
  const xml = parts.get("word/document.xml")!;
  assert.equal(
    JSON.stringify(options),
    original,
    "build must not mutate profile or answers"
  );
  assert.ok(xml.includes("דף העבודה של דוגמה"));
  assert.ok(xml.includes("חיפה (בדיקה בלבד)"));
  assert.ok(xml.includes("ה־DNA הזוגי שלך: העוגן"));
  assert.ok(xml.includes("אמון, שיחה ויציבות."));
  assert.equal(
    (xml.match(/<w:sdt>/g) ?? []).length,
    CLICK_MAP_QUESTIONS.length + CLICK_MAP_EXERCISES.length + 1
  );
  for (const value of Object.values(answers)) {
    for (const line of value!.split("\n"))
      assert.ok(xml.includes(xmlEscape(line)), line);
  }
  for (const value of Object.values(profileContext.knownAnswers))
    assert.ok(xml.includes(value!));
  const allParts = [...parts.values()].join("\n");
  assert.ok(!allParts.includes("PRIVATE-STAFF-NOTE"));
  assert.ok(!allParts.includes("private@example.test"));
  assert.ok(!allParts.includes("a".repeat(64)));
  assert.ok(!parts.get("docProps/core.xml")!.includes("דוגמה"));
});

test("bearer links and XML-invalid control characters are never exported", async () => {
  const token = "b".repeat(64);
  const xml = xmlParts(
    await buildClickMapWorksheet({
      answers: {
        additions: `לפגישה\u0000 https://hilitcaspi.com/click-map#${token} https://example.test/private?token=secret ${token}`,
      },
    })
  ).get("word/document.xml")!;
  assert.ok(xml.includes("לפגישה"));
  assert.ok(!xml.includes(token));
  assert.ok(!xml.includes("https://hilitcaspi.com"));
  assert.ok(!xml.includes("https://example.test"));
  assert.ok(!xml.includes("\u0000"));
});

test("no-profile and null-DNA inputs remain generic without fabricated labels", async () => {
  const parts = xmlParts(
    await buildClickMapWorksheet({
      profileContext: { facts: [], dna: null, knownAnswers: {} },
    })
  );
  const xml = parts.get("word/document.xml")!;
  assert.ok(xml.includes("אין פרטים זמינים מהפרופיל"));
  assert.ok(!xml.includes("ה־DNA הזוגי שלך:"));
});

test("worksheet keeps scheduled-meeting context without vague shared-refinement promises", async () => {
  for (const context of [
    undefined,
    profileContext,
    { facts: [], dna: null, knownAnswers: {} },
  ]) {
    const xml = xmlParts(
      await buildClickMapWorksheet({ profileContext: context })
    ).get("word/document.xml")!;
    assert.ok(
      xml.includes(
        `לפגישה שנקבעה | ${CLICK_MAP_QUESTIONS.filter(q => q.phase === "meeting").length} שאלות`
      )
    );
    assert.ok(xml.includes("תמונה רצויה לתיאור במילים שלך"));
    for (const phrase of [
      "נברר יחד",
      "נותר לנו לברר",
      "נמשיך לדייק",
      "מה עוד נרצה לדייק",
      "נשלים יחד",
      "נשלים ונדייק",
      "לדיוק יחד",
      "פרטים להשלמה יחד",
    ])
      assert.ok(!xml.includes(phrase), phrase);
  }
});

test("download is browser-only, uses Office MIME, clicks an anchor and revokes its object URL", async () => {
  await assert.rejects(downloadClickMapWorksheet(), /בדפדפן בלבד/);
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    "document"
  );
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let clicked = false;
  let appended = false;
  let removed = false;
  let mime = "";
  let revoked = "";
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
        createElement: (name: string) => {
          assert.equal(name, "a");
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
      return "blob:worksheet-test";
    };
    URL.revokeObjectURL = (url: string) => {
      revoked = url;
    };
    await downloadClickMapWorksheet({ firstName: "בדיקה" });
    assert.ok(appended && clicked && removed);
    assert.equal(
      mime,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert.equal(anchor.download, "מפת-קליק-למילוי.docx");
    assert.equal(anchor.href, "blob:worksheet-test");
    assert.equal(revoked, "");
    cleanup!();
    assert.equal(revoked, "blob:worksheet-test");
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

test("worksheet includes ordered saved preference lists, kinds and profile/written attribution without mutation", async () => {
  const document = {
    ...emptyClickMap(),
    phase: "before" as const,
    lookingFor: [
      {
        title: "SYNTHETIC_YES_ROUTINE",
        detail: "SYNTHETIC_WRITTEN_DETAIL",
        topic: "routine" as const,
        kind: "flexible" as const,
        source: "written" as const,
      },
      {
        title: "SYNTHETIC_YES_APPEARANCE",
        detail: "SYNTHETIC_PROFILE_DETAIL",
        topic: "appearance" as const,
        kind: "important" as const,
        source: "profile" as const,
      },
    ],
    notForMe: [
      {
        title: "SYNTHETIC_NO_FAMILY",
        detail: "SYNTHETIC_NO_DETAIL",
        topic: "family" as const,
        kind: "boundary" as const,
        source: "said" as const,
      },
    ],
  };
  const options = {
    document,
    answers: {
      lookingFor: "SYNTHETIC_YES_ANSWER",
      notForMe: "SYNTHETIC_NO_ANSWER",
      confirmedCriteria: "SYNTHETIC_CONFIRMED_ANSWER",
    },
    profileContext,
  };
  const before = JSON.stringify(options);
  const parts = xmlParts(await buildClickMapWorksheet(options));
  const xml = parts.get("word/document.xml")!;
  assert.equal(JSON.stringify(options), before);
  assert.ok(xml.includes("מה כן · מה חשוב לי למצוא"));
  assert.ok(xml.includes("מה לא · מה לא מתאים לי"));
  assert.ok(
    xml.indexOf("SYNTHETIC_YES_APPEARANCE") <
      xml.indexOf("SYNTHETIC_YES_ROUTINE")
  );
  for (const marker of [
    "SYNTHETIC_WRITTEN_DETAIL",
    "SYNTHETIC_PROFILE_DETAIL",
    "SYNTHETIC_NO_DETAIL",
    ...Object.values(options.answers),
    ...Object.values(CLICK_MAP_PREFERENCE_KINDS),
    CLICK_MAP_PREFERENCE_TOPICS.appearance,
    CLICK_MAP_SOURCES.profile,
    CLICK_MAP_SOURCES.written,
  ])
    assert.ok(xml.includes(marker), marker);
  assert.ok(xml.includes("זו הכנה, ולא סיכום פגישה"));
  assert.ok(!xml.includes("התרשמות מהפגישה"));
  assert.ok(!xml.includes("מהשיחה שלנו"));
});

test("worksheet prints neutral empty preference sections for legacy, new and generic maps", async () => {
  for (const document of [
    undefined,
    { ...emptyClickMap(), lookingFor: undefined, notForMe: undefined },
    emptyClickMap(),
  ]) {
    const xml = xmlParts(await buildClickMapWorksheet({ document })).get(
      "word/document.xml"
    )!;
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

test("preference worksheet fields retain link/token/XML filtering and only allowed content", async () => {
  const token = "c".repeat(64);
  const document = {
    ...emptyClickMap(),
    phase: "before" as const,
    lookingFor: [
      {
        title: `SYNTHETIC_TITLE ${token}`,
        detail: `<tag>SYNTHETIC_DETAIL</tag> https://hilitcaspi.com/click-map#${token}`,
        source: "impression" as const,
        topic: "values" as const,
        kind: "important" as const,
        staffNote: "PRIVATE_PREFERENCE_NOTE",
      },
    ],
  };
  const all = [
    ...xmlParts(await buildClickMapWorksheet({ document })).values(),
  ].join("\n");
  assert.ok(all.includes("SYNTHETIC_TITLE"));
  assert.ok(all.includes("&lt;tag&gt;SYNTHETIC_DETAIL&lt;/tag&gt;"));
  assert.ok(all.includes("התרשמות · לא עובדה שנמסרה"));
  for (const secret of [
    token,
    "hilitcaspi.com",
    "PRIVATE_PREFERENCE_NOTE",
    "התרשמות מהפגישה",
  ])
    assert.ok(!all.includes(secret), secret);
});

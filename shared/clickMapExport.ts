import {
  CLICK_MAP_AREAS,
  CLICK_MAP_EXERCISES,
  CLICK_MAP_KINDS,
  CLICK_MAP_PREFERENCE_KINDS,
  CLICK_MAP_PREFERENCE_TOPICS,
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_SOURCES,
  orderClickMapPreferences,
  type ClickMapDocument,
  type ClickMapPoint,
  type ClickMapPreparation,
  type ClickMapProfileContext,
} from "./clickMap";
import type { ClickMapRefinement } from "./clickMapRefinement";
import type { ClickMapCompletion } from "./clickMapCompletion";
import type { FileChild, IParagraphOptions, IRunOptions } from "docx";

export type ClickMapExportOptions = {
  firstName: string;
  gender: "male" | "female";
  profileContext?: ClickMapProfileContext;
  document: ClickMapDocument | null;
  preparation?: ClickMapPreparation;
  refinement?: (ClickMapRefinement & { updatedAt?: number }) | null;
  publishedRevision?: number | null;
  completion?: ClickMapCompletion | null;
};

const BRAND = {
  purple: "191265",
  lavender: "F3EEF8",
  yellow: "FFE27C",
  ink: "534965",
  muted: "665A77",
  border: "DDD5E8",
};
const OFFICE_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Keep text literal and omit bearer URLs/tokens, including those pasted into answers. */
function documentText(value: string | undefined): string {
  return (value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/https?:\/\/[^\s<>]+/gi, "[קישור — אינו נכלל בקובץ]")
    .replace(/\b[a-f0-9]{64}\b/gi, "[קישור אישי]")
    .replace(/\r\n?/g, "\n")
    .trim();
}

/**
 * Genuine DOCX, built entirely on this device. No fetch, uploads, photos or mutations.
 * Reads only the explicitly mapped owner facts and content; never serializes API objects.
 * A refinement replaces the whole document (including intentional clears) only on its base revision.
 */
export async function buildClickMapExport({
  firstName,
  gender,
  profileContext,
  document: published,
  preparation,
  refinement,
  publishedRevision,
  completion,
}: ClickMapExportOptions): Promise<Uint8Array> {
  const {
    AlignmentType,
    BorderStyle,
    Document,
    Footer,
    Packer,
    Paragraph,
    SimpleField,
    TextRun,
  } = await import("docx");
  const effectiveRefinement =
    published &&
    published.phase !== "before" &&
    publishedRevision != null &&
    refinement?.baseRevision === publishedRevision
      ? refinement
      : null;
  const map = effectiveRefinement ? effectiveRefinement.document : published;
  const beforeMeeting = !map || map.phase === "before";
  const font = {
    ascii: "Rubik",
    hAnsi: "Rubik",
    cs: "Rubik",
    eastAsia: "Arial",
  };
  const run = (text: string, options: IRunOptions = {}) =>
    new TextRun({
      text: documentText(text),
      font,
      size: 23,
      sizeComplexScript: 23,
      color: BRAND.ink,
      rightToLeft: true,
      language: { value: "he-IL", bidirectional: "he-IL" },
      ...options,
    });
  const paragraph = (text: string, options: IParagraphOptions = {}) =>
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.START,
      spacing: { after: 100, line: 310 },
      widowControl: true,
      children: [run(text)],
      ...options,
    });
  const note = (text: string) =>
    paragraph(text, {
      children: [
        run(text, { size: 20, sizeComplexScript: 20, color: BRAND.muted }),
      ],
      spacing: { after: 90, line: 270 },
    });
  const heading = (text: string) =>
    paragraph(text, {
      keepNext: true,
      spacing: { before: 240, after: 110, line: 350 },
      shading: { fill: BRAND.lavender },
      border: {
        bottom: {
          style: BorderStyle.SINGLE,
          color: BRAND.border,
          size: 4,
          space: 5,
        },
      },
      children: [
        run(text, {
          bold: true,
          boldComplexScript: true,
          color: BRAND.purple,
          size: 29,
          sizeComplexScript: 29,
        }),
      ],
    });
  const label = (text: string) =>
    paragraph(text, {
      keepNext: true,
      spacing: { before: 110, after: 50, line: 300 },
      children: [
        run(text, { bold: true, boldComplexScript: true, color: BRAND.purple }),
      ],
    });
  // Explicit paragraphs preserve multiline answers and allow them to flow across pages.
  const text = (value: string | undefined, empty = "פרטים להשלמה שלך.") =>
    (documentText(value) || empty).split("\n").map(line => paragraph(line));
  const name = documentText(firstName);
  const children: FileChild[] = [
    label("קליק אישי · הילית כספי"),
    paragraph("מפת הקליק האישית שלך", {
      keepNext: true,
      spacing: { before: 100, after: 130, line: 500 },
      border: {
        bottom: {
          style: BorderStyle.SINGLE,
          color: BRAND.yellow,
          size: 14,
          space: 8,
        },
      },
      children: [
        run("מפת הקליק האישית שלך", {
          bold: true,
          boldComplexScript: true,
          color: BRAND.purple,
          size: 40,
          sizeComplexScript: 40,
        }),
      ],
    }),
  ];
  if (name) children.push(paragraph(`המפה האישית של ${name}`));
  if (map) {
    children.push(
      label(
        beforeMeeting
          ? "הכנה אישית והעדכונים שלך · לפני הפגישה"
          : "סיכום הפגישה והעדכונים שלך"
      )
    );
    if (
      !beforeMeeting &&
      completion?.isCurrent &&
      completion.publishedRevision === publishedRevision
    ) {
      children.push(
        note(
          `הנוסח הסופי אושר: ${new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", dateStyle: "medium", timeStyle: "short" }).format(new Date(completion.confirmedAt))}`
        )
      );
    }
    children.push(
      note(
        beforeMeeting
          ? "זו מפת הכנה לפני הפגישה, לא סיכום פגישה. היא מרכזת מידע ידוע מהפרופיל ומהתשובות שלך, לצד הנקודות שציינת לקראת הפגישה. אפשר להשלים ולשמור עדכונים ישירות במפה האישית."
          : completion?.isCurrent &&
              completion.publishedRevision === publishedRevision
            ? "סיכום הפגישה והעדכונים ששמרת ואישרת במפה האישית שלך."
            : "זה הסיכום מהפגישה שלנו. ריכזתי את מה שסיפרת במפה האישית שלך, לצד העדכונים שלך. פרטים חסרים מיועדים להשלמה שלך ישירות במפה. לאחר בדיקת הסיכום ושמירת העדכונים בעמוד האישי, יש לתת אישור סופי שהמפה מדויקת לך."
      )
    );
  } else {
    children.push(label("הכנה אישית לפני הפגישה · המפה טרם פורסמה"));
    children.push(
      note(
        "אלו הפרטים והתשובות האישיות הזמינים כעת להכנה לפני הפגישה, ולא סיכום פגישה. אפשר למלא רק מה שנוח לך לקראת הפגישה שנקבעה."
      )
    );
  }

  if (profileContext) {
    children.push(heading("מה כבר ידוע מהפרופיל שלך"));
    children.push(
      note("מתוך הפרופיל ושאלון ה-DNA שלך · מידע אישי שנמסר, לא אבחון.")
    );
    const facts = profileContext.facts.filter(fact => documentText(fact.value));
    if (!facts.length)
      children.push(note("אין פרטים זמינים מהפרופיל בחלק זה."));
    for (const fact of facts) {
      children.push(label(fact.label), ...text(fact.value));
    }
    if (profileContext.dna) {
      children.push(
        label(`ה־DNA הזוגי שלך: ${documentText(profileContext.dna.label)}`)
      );
      children.push(...text(profileContext.dna.subtitle));
    }
    // Known enums remain attributed profile facts, never a fallback over a cleared saved answer.
    const knownLabels = {
      family: "משפחה וילדים",
      distance: "מרחק ומפגשים",
      pace: "קצב היכרות",
    } as const;
    for (const key of ["family", "distance", "pace"] as const) {
      const value = documentText(profileContext.knownAnswers[key]);
      if (value)
        children.push(
          note(
            `${knownLabels[key]} · נקודת פתיחה מהפרופיל, לא תשובה מפורטת: ${value}`
          )
        );
    }
  }

  const sourceNote = (source: ClickMapPoint["source"]) =>
    note(
      beforeMeeting && source === "said"
        ? "ממה שסיפרת"
        : beforeMeeting && source === "impression"
          ? "התרשמות · לא עובדה שנמסרה"
          : CLICK_MAP_SOURCES[source]
    );
  for (const [key, title] of [
    ["lookingFor", "מה כן · מה חשוב לי למצוא"],
    ["notForMe", "מה לא · מה לא מתאים לי"],
  ] as const) {
    children.push(heading(title));
    const preferences = orderClickMapPreferences(map?.[key]);
    if (!preferences.length)
      children.push(
        note("לא נמסרו פרטים בחלק הזה. מידע חסר אינו העדפה, תנאי או סירוב.")
      );
    for (const preference of preferences) {
      children.push(
        label(
          `${CLICK_MAP_PREFERENCE_TOPICS[preference.topic]} · ${CLICK_MAP_PREFERENCE_KINDS[preference.kind]} · ${preference.title}`
        ),
        ...text(preference.detail, ""),
        sourceNote(preference.source)
      );
    }
  }

  if (map) {
    children.push(heading("פתיחה אישית"));
    children.push(...text(map.intro));
    children.push(
      heading(`הזוגיות ${gender === "female" ? "שאת רוצה" : "שאתה רוצה"} לבנות`)
    );
    children.push(...text(map.relationship));
    children.push(heading("מצפן הקשר שלך · שישה תחומים"));
    children.push(
      note(
        "כיוונים לחיפוש, לא ציונים. תחום שחסרים בו פרטים מיועד להשלמה שלך במפה."
      )
    );
    for (const [area, title] of Object.entries(CLICK_MAP_AREAS)) {
      const item = map.compass.find(point => point.area === area);
      children.push(
        label(`${title} · ${CLICK_MAP_KINDS[item?.kind ?? "clarify"]}`)
      );
      children.push(...text(item?.summary, "פרטים להשלמה שלך במפה."));
      children.push(sourceNote(item?.source ?? "open"));
    }
    for (const [key, title] of [
      ["priorities", "מה חשוב בחיפוש"],
      ["flexibility", "הגמישות בחיפוש"],
      ["watchFor", "לשים לב בתחילת ההיכרות"],
    ] as const) {
      children.push(heading(title));
      if (!map[key].length) children.push(note("לא נרשמו נקודות בחלק הזה."));
      for (const point of map[key]) {
        children.push(
          label(point.title),
          ...text(point.detail),
          sourceNote(point.source)
        );
      }
    }
    children.push(heading("פרטים להשלמה שלך"));
    children.push(
      note(
        beforeMeeting
          ? "אפשר להשלים את התשובות בעצמך ישירות במפה ולשמור לקראת הפגישה."
          : "אפשר להשלים את התשובות בעצמך ישירות במפה ולשמור, ואז לתת אישור סופי למפה."
      )
    );
    if (!map.openQuestions.length)
      children.push(note("לא נרשמו פרטים נוספים להשלמה בחלק הזה."));
    map.openQuestions.forEach((question, index) => {
      const answer = effectiveRefinement?.openAnswers.find(
        item => item.question === question
      )?.answer;
      children.push(label(`${index + 1}. ${question}`));
      children.push(...text(answer, "פרטים להשלמה שלך · טרם נשמרה תשובה."));
    });
  }

  children.push(
    heading(map ? "התשובות האישיות שנשמרו" : "השאלות שלך להכנה ולשיחה")
  );
  children.push(
    note(
      "התשובות שלך במילים שלך. תשובה ריקה נשארת ריקה ואינה מוחלפת במידע מהפרופיל."
    )
  );
  for (const question of CLICK_MAP_QUESTIONS) {
    children.push(
      label(
        !beforeMeeting && question.id === "knowMe"
          ? "מה חשוב להכיר עליך?"
          : question.title
      )
    );
    children.push(...text(preparation?.[question.id], "פרטים להשלמה שלך."));
  }
  children.push(heading("התרגולים האישיים · לבחירה"));
  children.push(note("תרגול אישי במילים שלך · לבחירה, לא חובה."));
  for (const exercise of CLICK_MAP_EXERCISES) {
    children.push(label(exercise.title));
    children.push(...text(preparation?.[exercise.id], "לא מולא · לא חובה."));
  }
  children.push(heading("הנקודות שלך במפה · תוספות אישיות"));
  children.push(...text(preparation?.additions, "לא נשמרו תוספות אישיות."));
  children.push(
    note(
      "זו מפה אישית לחיפוש, לא אבחון או הבטחה להתאמה. הורדת הקובץ אינה משנה את הפרופיל, את המפה השמורה או את שאלון המאגר. עריכה בקובץ אינה מסתנכרנת אוטומטית לעמוד האישי. " +
        (beforeMeeting
          ? "כדי לשמור עדכונים לקראת הפגישה, יש לערוך ולשמור ישירות במפה שבעמוד האישי."
          : "כדי לשמור עדכונים ולתת אישור סופי, יש לערוך ולשמור ישירות במפה שבעמוד האישי.")
    )
  );

  const output = new Document({
    title: "מפת הקליק האישית שלך",
    subject: beforeMeeting
      ? "הכנה אישית לפני הפגישה"
      : "המפה האישית והתשובות שנשמרו",
    creator: "מפת הקליק האישית שלך",
    description: "ייצוא אישי של מפת הקליק, התשובות והתרגולים.",
    keywords: "",
    styles: {
      default: {
        document: {
          run: {
            font,
            size: 23,
            sizeComplexScript: 23,
            rightToLeft: true,
            color: BRAND.ink,
          },
          paragraph: { spacing: { line: 310, after: 100 } },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: {
              top: 900,
              bottom: 900,
              left: 1000,
              right: 1000,
              footer: 400,
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              paragraph("", {
                border: {
                  top: {
                    style: BorderStyle.SINGLE,
                    color: BRAND.border,
                    size: 3,
                    space: 5,
                  },
                },
                children: [
                  run("מפת הקליק האישית שלך · עמוד ", {
                    size: 18,
                    sizeComplexScript: 18,
                  }),
                  new SimpleField("PAGE", "1"),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  const fontTable =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:font w:name="Rubik"><w:altName w:val="Arial"/><w:family w:val="swiss"/></w:font><w:font w:name="Arial"><w:family w:val="swiss"/></w:font></w:fonts>';
  return new Uint8Array(
    await Packer.toArrayBuffer(output, false, [
      { path: "word/fontTable.xml", data: fontTable },
    ])
  );
}

/** Download only: does not save data, request a photo or call a private API. */
export async function downloadClickMapExport(
  options: ClickMapExportOptions
): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("הורדת המפה זמינה בדפדפן בלבד.");
  }
  const bytes = await buildClickMapExport(options);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const url = URL.createObjectURL(new Blob([buffer], { type: OFFICE_MIME }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "מפת-הקליק-האישית.docx";
  anchor.style.display = "none";
  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

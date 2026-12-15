import {
  CLICK_MAP_EXERCISES,
  CLICK_MAP_PREFERENCE_KINDS,
  CLICK_MAP_PREFERENCE_TOPICS,
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_SOURCES,
  orderClickMapPreferences,
  type ClickMapDocument,
  type ClickMapPreparation,
  type ClickMapProfileContext,
} from "./clickMap";
import type { FileChild, IParagraphOptions, IRunOptions } from "docx";

export type ClickMapWorksheetOptions = {
  firstName?: string;
  profileContext?: ClickMapProfileContext;
  answers?: ClickMapPreparation;
  document?: ClickMapDocument | null;
};

const BRAND = {
  purple: "191265",
  lavender: "F3EEF8",
  ink: "534965",
  muted: "665A77",
  border: "DDD5E8",
};
const OFFICE_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Keep user text as text, remove invalid XML characters and never export a map URL/token. */
function documentText(value: string | undefined): string {
  return (value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/https?:\/\/[^\s<>]+/gi, "[קישור — אינו נכלל בדף העבודה]")
    .replace(/\b[a-f0-9]{64}\b/gi, "[קישור אישי]")
    .replace(/\r\n?/g, "\n")
    .trim();
}

/**
 * Build locally, without fetching a profile, uploading a file or changing saved data.
 * All profile information must come from the owner's allowlisted ClickMapProfileContext.
 * The answer controls are native, unlocked multiline Word plain-text content controls.
 */
export async function buildClickMapWorksheet({
  firstName,
  profileContext,
  answers,
  document: map,
}: ClickMapWorksheetOptions = {}): Promise<Uint8Array> {
  const beforeMeeting = !map || map.phase === "before";
  const beforeCount = CLICK_MAP_QUESTIONS.filter(
    q => q.phase === "before"
  ).length;
  const meetingCount = CLICK_MAP_QUESTIONS.filter(
    q => q.phase === "meeting"
  ).length;
  const {
    AlignmentType,
    BorderStyle,
    Document,
    FileChild: DocxFileChild,
    Footer,
    ImportedXmlComponent,
    Packer,
    Paragraph,
    SimpleField,
    Table,
    TableCell,
    TableLayoutType,
    TableRow,
    TextRun,
    WidthType,
    XmlComponent,
  } = await import("docx");

  // Rubik is the website typeface; Arial covers Latin/fallback scripts in Word.
  // A font-table altName below explicitly requests Arial if Rubik is unavailable.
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
      spacing: { before: 0, after: 100, line: 310 },
      widowControl: true,
      children: [run(text)],
      ...options,
    });
  const note = (text: string, keepNext = false) =>
    paragraph(text, {
      spacing: { after: 70, line: 265 },
      keepNext,
      children: [
        run(text, { size: 20, sizeComplexScript: 20, color: BRAND.muted }),
      ],
    });
  const heading = (text: string) =>
    paragraph(text, {
      spacing: { before: 220, after: 110, line: 340 },
      keepNext: true,
      shading: { fill: BRAND.lavender },
      border: {
        bottom: {
          color: BRAND.border,
          style: BorderStyle.SINGLE,
          size: 4,
          space: 5,
        },
      },
      children: [
        run(text, {
          bold: true,
          boldComplexScript: true,
          color: BRAND.purple,
          size: 28,
          sizeComplexScript: 28,
        }),
      ],
    });

  class Content extends XmlComponent {
    constructor(children: FileChild[]) {
      super("w:sdtContent");
      this.root.push(...children);
    }
  }
  let controlId = 100;
  class AnswerControl extends DocxFileChild {
    constructor(tag: string, label: string, value?: string, compact = false) {
      super("w:sdt");
      const answer = documentText(value);
      const properties = new ImportedXmlComponent("w:sdtPr");
      properties.push(
        new ImportedXmlComponent("w:alias", { "w:val": documentText(label) })
      );
      properties.push(
        new ImportedXmlComponent("w:tag", { "w:val": `worksheet-${tag}` })
      );
      properties.push(
        new ImportedXmlComponent("w:id", { "w:val": String(controlId++) })
      );
      properties.push(
        new ImportedXmlComponent("w:text", { "w:multiLine": "1" })
      );
      this.root.push(properties);
      const lines = answer
        ? answer.split("\n")
        : ["כתיבה כאן — אפשר להוסיף שורות.", ...(compact ? [] : [""])];
      this.root.push(
        new Content(
          lines.map((line, index) =>
            paragraph(line, {
              spacing: {
                before: 0,
                after: index === lines.length - 1 ? 110 : 0,
                line: compact ? 280 : 310,
              },
              // Do not keep long answers together: the worksheet expands naturally across pages.
              keepNext: index < lines.length - 1 && !answer,
              border:
                index === lines.length - 1
                  ? {
                      bottom: {
                        color: BRAND.border,
                        style: BorderStyle.SINGLE,
                        size: 3,
                        space: 3,
                      },
                    }
                  : undefined,
              children: [
                run(
                  line,
                  answer
                    ? {}
                    : {
                        color: BRAND.muted,
                        size: 20,
                        sizeComplexScript: 20,
                        italics: true,
                        italicsComplexScript: true,
                      }
                ),
              ],
            })
          )
        )
      );
    }
  }

  const children: FileChild[] = [
    paragraph("הילית כספי | היכרות אישית וזוגיות", {
      spacing: { after: 120 },
      children: [
        run("הילית כספי | היכרות אישית וזוגיות", {
          color: BRAND.purple,
          bold: true,
          boldComplexScript: true,
          size: 20,
          sizeComplexScript: 20,
        }),
      ],
    }),
    paragraph("מפת הקליק האישית שלך", {
      spacing: { after: 60, line: 460 },
      keepNext: true,
      children: [
        run("מפת הקליק האישית שלך", {
          color: BRAND.purple,
          bold: true,
          boldComplexScript: true,
          size: 40,
          sizeComplexScript: 40,
        }),
      ],
    }),
    paragraph(
      beforeMeeting ? "דף אישי למילוי לפני הפגישה" : "דף אישי לעדכון המפה",
      {
        spacing: { after: 160 },
        keepNext: true,
        children: [
          run(
            beforeMeeting
              ? "דף אישי למילוי לפני הפגישה"
              : "דף אישי לעדכון המפה",
            {
              color: BRAND.muted,
              size: 26,
              sizeComplexScript: 26,
            }
          ),
        ],
      }
    ),
  ];
  const name = documentText(firstName);
  if (name) children.push(paragraph(`דף העבודה של ${name}`));
  children.push(
    paragraph(
      [
        profileContext
          ? "הפרטים שכבר מילאת בפרופיל מופיעים כאן, כדי שלא יהיה צורך להתחיל מחדש. אפשר לערוך ולהשלים את התשובות שלך."
          : "לא צורף מידע אישי מהפרופיל לדף זה. אפשר למלא את הפרטים שחשוב להכיר.",
        beforeMeeting
          ? `בדף יש ${beforeCount} שאלות להכנה לפני הפגישה ו־${meetingCount} שאלות לפגישה שנקבעה. אין צורך לענות על הכול עכשיו. זו הכנה, ולא סיכום פגישה.`
          : `בדף יש ${beforeCount} שאלות הכנה ו־${meetingCount} שאלות מהפגישה. אפשר לעיין בתשובות ששמרת ולעדכן אותן.`,
      ].join(" ")
    )
  );
  children.push(
    note(
      "אפשר להקליד בשדות המסומנים ולהוסיף שורות ב־Word, או להדפיס ולכתוב ביד. השדות פתוחים לעריכה."
    )
  );

  children.push(
    heading(profileContext ? "מה כבר ידוע מהפרופיל שלך" : "פרטים להשלמה שלך")
  );
  if (profileContext) {
    const facts = profileContext.facts.filter(fact => documentText(fact.value));
    if (facts.length) {
      // Only explicitly supplied facts are printed; no private notes, codes or extra object properties.
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          layout: TableLayoutType.FIXED,
          columnWidths: [3400, 6400],
          borders: {
            top: { style: BorderStyle.NONE },
            bottom: { style: BorderStyle.NONE },
            left: { style: BorderStyle.NONE },
            right: { style: BorderStyle.NONE },
            insideHorizontal: {
              style: BorderStyle.SINGLE,
              color: BRAND.border,
              size: 3,
            },
            insideVertical: { style: BorderStyle.NONE },
          },
          visuallyRightToLeft: true,
          rows: facts.map(
            fact =>
              new TableRow({
                children: [
                  new TableCell({
                    margins: { top: 70, bottom: 70, left: 100, right: 100 },
                    shading: { fill: BRAND.lavender },
                    children: [
                      paragraph(fact.label, {
                        spacing: { after: 0, line: 285 },
                        children: [
                          run(fact.label, {
                            bold: true,
                            boldComplexScript: true,
                            size: 21,
                            sizeComplexScript: 21,
                          }),
                        ],
                      }),
                    ],
                  }),
                  new TableCell({
                    margins: { top: 70, bottom: 70, left: 100, right: 100 },
                    children: [
                      paragraph(fact.value, {
                        spacing: { after: 0, line: 285 },
                      }),
                    ],
                  }),
                ],
              })
          ),
        })
      );
      children.push(paragraph("", { spacing: { after: 30, line: 80 } }));
    } else {
      children.push(
        note(
          "אין פרטים זמינים מהפרופיל בדף זה. אפשר להוסיף את הפרטים שלך בתשובות בהמשך."
        )
      );
    }
    if (profileContext.dna) {
      children.push(
        paragraph(
          `ה־DNA הזוגי שלך: ${documentText(profileContext.dna.label)}`,
          {
            spacing: { before: 90, after: 50 },
            keepNext: true,
            children: [
              run(
                `ה־DNA הזוגי שלך: ${documentText(profileContext.dna.label)}`,
                { bold: true, boldComplexScript: true, color: BRAND.purple }
              ),
            ],
          }
        )
      );
      children.push(note(profileContext.dna.subtitle));
    }
  } else {
    children.push(
      note(
        "השדות הבאים ריקים בכוונה. אפשר למלא רק מה שנוח לך, ואת השאר להשלים בפגישה."
      )
    );
    for (const [id, label] of [
      ["name", "שם פרטי"],
      ["ageCity", "גיל ומקום מגורים"],
      ["familyStatus", "מצב משפחתי וילדים"],
      ["routineProfile", "עיסוק ושגרה שחשוב להכיר"],
    ]) {
      children.push(
        paragraph(label, { keepNext: true, spacing: { after: 35, line: 265 } })
      );
      children.push(new AnswerControl(`profile-${id}`, label, undefined, true));
    }
  }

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
        paragraph(
          `${CLICK_MAP_PREFERENCE_TOPICS[preference.topic]} · ${CLICK_MAP_PREFERENCE_KINDS[preference.kind]} · ${preference.title}`,
          { keepNext: true }
        )
      );
      const detail = documentText(preference.detail);
      if (detail)
        children.push(...detail.split("\n").map(line => paragraph(line)));
      children.push(
        note(
          beforeMeeting && preference.source === "said"
            ? "ממה שסיפרת"
            : beforeMeeting && preference.source === "impression"
              ? "התרשמות · לא עובדה שנמסרה"
              : CLICK_MAP_SOURCES[preference.source]
        )
      );
    }
  }

  for (const phase of ["before", "meeting"] as const) {
    const questions = CLICK_MAP_QUESTIONS.filter(
      question => question.phase === phase
    );
    children.push(
      heading(
        phase === "before"
          ? `${beforeMeeting ? "לפני שניפגש" : "שאלות ההכנה שלך"} | ${questions.length} שאלות`
          : `${beforeMeeting ? "לפגישה שנקבעה" : "שאלות מהפגישה"} | ${questions.length} שאלות`
      )
    );
    children.push(
      note(
        phase === "before"
          ? "אפשר לכתוב כמה משפטים על מה שחשוב לך עכשיו. גם תשובה קצרה מספיקה."
          : beforeMeeting
            ? "אין צורך להשלים את החלק הזה מראש. אפשר להוסיף מחשבות עכשיו, או להשאיר מקום לשיחה."
            : "אפשר לעיין בתשובות שנשמרו ולעדכן את הפרטים שלך ישירות במפה.",
        true
      )
    );
    questions.forEach((question, index) => {
      children.push(
        paragraph(`${index + 1}. ${question.title}`, {
          spacing: { before: 140, after: 50, line: 300 },
          keepNext: true,
          children: [
            run(`${index + 1}. ${question.title}`, {
              bold: true,
              boldComplexScript: true,
              color: BRAND.purple,
            }),
          ],
        })
      );
      children.push(note(question.hint, true));
      if (
        profileContext &&
        (question.id === "family" ||
          question.id === "distance" ||
          question.id === "pace")
      ) {
        const known = documentText(profileContext.knownAnswers[question.id]);
        if (known)
          children.push(note(`מהפרופיל, לעיון ולעדכון שלך: ${known}`, true));
      }
      children.push(
        new AnswerControl(question.id, question.title, answers?.[question.id])
      );
    });
  }

  children.push(heading("מה טוב בי להביא לקשר"));
  const strength = CLICK_MAP_EXERCISES.find(
    exercise => exercise.id === "strength"
  )!;
  children.push(
    paragraph(strength.title, { keepNext: true, spacing: { after: 50 } })
  );
  children.push(note(strength.hint, true));
  children.push(
    new AnswerControl(strength.id, strength.title, answers?.strength)
  );

  children.push(heading("שני תרגילים קצרים | לבחירתך"));
  children.push(
    note("אפשר לבחור תרגיל אחד, למלא את שניהם או להשאיר לפגישה.", true)
  );
  children.push(
    paragraph("1. יום רגיל בזוגיות בעוד שנה", {
      keepNext: true,
      spacing: { after: 50 },
      children: [
        run("1. יום רגיל בזוגיות בעוד שנה", {
          bold: true,
          boldComplexScript: true,
          color: BRAND.purple,
        }),
      ],
    })
  );
  const future = CLICK_MAP_EXERCISES.find(
    exercise => exercise.id === "futureVision"
  )!;
  children.push(note(future.hint, true));
  children.push(
    new AnswerControl(future.id, future.title, answers?.futureVision)
  );
  children.push(
    paragraph("2. מחשבה → ניסוח אמין שמאפשר עוד אפשרות → צעד קטן", {
      keepNext: true,
      spacing: { before: 100, after: 50 },
      children: [
        run("2. מחשבה → ניסוח אמין שמאפשר עוד אפשרות → צעד קטן", {
          bold: true,
          boldComplexScript: true,
          color: BRAND.purple,
        }),
      ],
    })
  );
  for (const id of ["beliefHolding", "beliefOpening", "nextStep"] as const) {
    const exercise = CLICK_MAP_EXERCISES.find(item => item.id === id)!;
    children.push(
      paragraph(exercise.title, {
        keepNext: true,
        spacing: { before: 75, after: 35, line: 285 },
      })
    );
    children.push(note(exercise.hint, true));
    children.push(
      new AnswerControl(exercise.id, exercise.title, answers?.[id], true)
    );
  }
  children.push(heading("משהו נוסף שחשוב לי להביא לפגישה"));
  children.push(
    new AnswerControl("additions", "תוספות אישיות", answers?.additions)
  );
  children.push(
    note(
      "עריכה בקובץ נעשית במחשב שלך ואינה מסתנכרנת אוטומטית. כדי לשמור במפה האישית, יש להיכנס לקישור האישי שקיבלת, להקליד או להעתיק את התשובות וללחוץ על ״שמירת התשובות״. הורדת הקובץ אינה משנה את הפרופיל, וגם שמירת התשובות במפה אינה מעדכנת אותו."
    )
  );

  const document = new Document({
    title: "מפת הקליק האישית שלך",
    subject: beforeMeeting
      ? "דף אישי למילוי לפני הפגישה"
      : "דף אישי לעדכון המפה",
    creator: "Hilit Caspi",
    lastModifiedBy: "Hilit Caspi",
    description: "דף עבודה אישי למילוי ולשיחה עם הילית כספי.",
    keywords: "",
    features: { updateFields: true },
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
              header: 350,
              footer: 400,
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              paragraph("", {
                spacing: { before: 50, after: 0 },
                border: {
                  top: {
                    color: BRAND.border,
                    style: BorderStyle.SINGLE,
                    size: 3,
                    space: 5,
                  },
                },
                children: [
                  run("הילית כספי | Hilit Caspi · עמוד", {
                    size: 18,
                    sizeComplexScript: 18,
                    color: BRAND.muted,
                  }),
                  new TextRun({
                    text: " ",
                    font,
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
  // A conventional font fallback, without embedding fonts or any external assets/URLs.
  const fontTable =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:font w:name="Rubik"><w:altName w:val="Arial"/><w:family w:val="swiss"/><w:pitch w:val="variable"/></w:font><w:font w:name="Arial"><w:family w:val="swiss"/><w:pitch w:val="variable"/></w:font></w:fonts>';
  return new Uint8Array(
    await Packer.toArrayBuffer(document, false, [
      { path: "word/fontTable.xml", data: fontTable },
    ])
  );
}

/** Download a local Word file. Does not save answers, mutate a profile or send any data. */
export async function downloadClickMapWorksheet(
  options: ClickMapWorksheetOptions = {}
): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("הורדת דף העבודה זמינה בדפדפן בלבד.");
  }
  const bytes = await buildClickMapWorksheet(options);
  // Copy into an owned ArrayBuffer: compatible with Blob typings that exclude SharedArrayBuffer.
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const url = URL.createObjectURL(new Blob([buffer], { type: OFFICE_MIME }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "מפת-קליק-למילוי.docx";
  anchor.style.display = "none";
  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    // Safari/Firefox need the object URL to survive the click's current task.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

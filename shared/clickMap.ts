import { z } from "zod";

export const CLICK_MAP_AREAS = {
  direction: "כיוון הקשר",
  communication: "תקשורת וקרבה",
  routine: "שגרה וקצב",
  family: "משפחה וילדים",
  lifestyle: "אורח חיים",
  distance: "מרחק ומפגשים",
} as const;
export const CLICK_MAP_KINDS = {
  anchor: "חשוב בחיפוש",
  flexible: "יש מקום לגמישות",
  clarify: "להשלמה שלך",
} as const;
export const CLICK_MAP_SOURCES = {
  said: "מהשיחה שלנו",
  impression: "התרשמות מהפגישה",
  open: "להשלמה במפה",
  profile: "מהפרופיל שלך",
  written: "מהתשובות שלך",
} as const;
/** Ordered from outward preferences to the needs of a shared relationship. */
export const CLICK_MAP_PREFERENCE_TOPICS = {
  appearance: "מראה ומשיכה",
  lifestyle: "אורח חיים",
  distance: "מרחק ומפגשים",
  family: "משפחה וילדים",
  values: "ערכים וכיוון הקשר",
  communication: "תקשורת וקרבה",
  routine: "שגרה וקצב",
} as const;
export const CLICK_MAP_PREFERENCE_KINDS = {
  important: "חשוב לי",
  flexible: "יש מקום לגמישות",
  boundary: "גבול ברור",
} as const;
const clickMapSourceSchema = z.enum([
  "said",
  "impression",
  "open",
  "profile",
  "written",
]);
const shortText = z.string().trim().max(240);
export const clickMapPointSchema = z
  .object({
    title: shortText.min(1),
    detail: z.string().trim().max(1000),
    source: clickMapSourceSchema,
  })
  .strict();
export const clickMapPreferenceSchema = z
  .object({
    title: shortText.min(1),
    detail: z.string().trim().max(1000),
    source: clickMapSourceSchema,
    topic: z.enum([
      "appearance",
      "lifestyle",
      "distance",
      "family",
      "values",
      "communication",
      "routine",
    ]),
    kind: z.enum(["important", "flexible", "boundary"]),
  })
  .strict();
export const clickMapDocumentSchema = z
  .object({
    intro: z.string().trim().max(1800),
    relationship: z.string().trim().max(1800),
    // No defaults: parsing a legacy publication must preserve its byte shape/binding.
    phase: z.enum(["before", "after"]).optional(),
    lookingFor: z.array(clickMapPreferenceSchema).max(12).optional(),
    notForMe: z.array(clickMapPreferenceSchema).max(12).optional(),
    priorities: z.array(clickMapPointSchema).max(8),
    flexibility: z.array(clickMapPointSchema).max(8),
    watchFor: z.array(clickMapPointSchema).max(8),
    openQuestions: z.array(shortText.min(1)).max(8),
    compass: z
      .array(
        z
          .object({
            area: z.enum([
              "direction",
              "communication",
              "routine",
              "family",
              "lifestyle",
              "distance",
            ]),
            summary: z.string().trim().max(600),
            kind: z.enum(["anchor", "flexible", "clarify"]),
            source: clickMapSourceSchema,
          })
          .strict()
      )
      .max(6)
      .refine(
        items => new Set(items.map(item => item.area)).size === items.length,
        "כל תחום מופיע במפה פעם אחת"
      ),
  })
  .strict();
export type ClickMapDocument = z.infer<typeof clickMapDocumentSchema>;
export type ClickMapPoint = z.infer<typeof clickMapPointSchema>;
export type ClickMapPreference = z.infer<typeof clickMapPreferenceSchema>;
/** Stable topic ordering for display/export; never changes stored content or infers a preference. */
export function orderClickMapPreferences(
  items: readonly ClickMapPreference[] | undefined
): ClickMapPreference[] {
  const topics = Object.keys(CLICK_MAP_PREFERENCE_TOPICS);
  return [...(items ?? [])].sort(
    (left, right) => topics.indexOf(left.topic) - topics.indexOf(right.topic)
  );
}
export const emptyClickMap = (): ClickMapDocument => ({
  intro: "",
  relationship: "",
  lookingFor: [],
  notForMe: [],
  priorities: [],
  flexibility: [],
  watchFor: [],
  openQuestions: [],
  compass: [],
});

export const CLICK_MAP_QUESTIONS = [
  {
    id: "relationship",
    phase: "before",
    title: "איזו זוגיות חשוב לך לבנות עכשיו?",
    hint: "מה היית רוצה להרגיש בקשר, ומה היית רוצה שיקרה בו ביום־יום?",
  },
  {
    id: "knowMe",
    phase: "before",
    title: "מה הכי חשוב שאבין עליך לפני שניפגש?",
    hint: "משהו שלא רואים בפרופיל, ושיכול לעזור לי להכיר אותך באמת.",
  },
  {
    id: "changed",
    phase: "before",
    title: "מה השתנה מאז מילוי הפרופיל?",
    hint: "אפשר לציין גם שאין שינוי. שינויים במפה אינם מעדכנים אוטומטית את הפרופיל.",
  },
  {
    id: "essentials",
    phase: "before",
    title: "אילו שני דברים חיוניים לך, ובמה יש מקום לגמישות?",
    hint: "נפריד בין מה שחשוב לקשר לבין העדפה שאפשר לבדוק כשיש חיבור.",
  },
  {
    id: "lookingFor",
    phase: "before",
    title: "מה כן · מה חשוב לי למצוא",
    hint: "מה חשוב לך למצוא באדם ובקשר? אפשר להתחיל במראה ובמשיכה, להמשיך באורח החיים, במרחק ובאפשרות להיפגש, במשפחה ובילדים, ולתאר את הערכים, התקשורת, הקרבה והשגרה הרצויים לך. כתיבה במילים שלך תעזור להבין מה חשוב, היכן יש גמישות ומה חיוני עבורך. אין צורך למלא תחום שאין לך לגביו העדפה ברורה.",
  },
  {
    id: "notForMe",
    phase: "before",
    title: "מה לא · מה לא מתאים לי",
    hint: "מה ידוע לך שלא מתאים לך באדם או בקשר? אפשר להתייחס למראה ולמשיכה, לאורח החיים, למרחק ולמפגשים, למשפחה ולילדים, לערכים, לתקשורת, לקרבה ולשגרה — רק בתחומים שבהם יש לך עמדה משלך. חשוב להבחין בין גבול ברור לבין העדפה שאפשר לבחון בגמישות. מה שלא ציינת אינו נחשב לסירוב או לתנאי, ואפשר להשאיר תחום ריק או לציין שעוד אין לך תשובה.",
  },
  {
    id: "pace",
    phase: "meeting",
    title: "איזה קצב היכרות וכמה מפגשים בשבוע מרגישים לך נכון?",
    hint: "נבדוק גם פניות מעשית, ולא רק רצון בקשר.",
  },
  {
    id: "family",
    phase: "meeting",
    title: "מה חשוב לך בנושא ילדים ומשפחה קיימת?",
    hint: "ילדים בעתיד, ילדים נוספים, פתיחות למשפחה קיימת והמשמעות של 'פתוח'.",
  },
  {
    id: "distance",
    phase: "meeting",
    title: "איזה זמן נסיעה מעשי לך, והאם מעבר מגורים על הפרק?",
    hint: "מה אפשרי בשבוע רגיל, ואיך נוח לחלק את הנסיעות?",
  },
  {
    id: "routine",
    phase: "meeting",
    title: "איך היית רוצה שייראה שבוע משותף?",
    hint: "עבודה, פנאי, זמן בבית, בוקר וערב, שבת וחגים.",
  },
  {
    id: "communication",
    phase: "meeting",
    title: "איזו תקשורת נעימה לך, ומה עוזר אחרי אי־הבנה?",
    hint: "כדאי לתאר דוגמה אחת: איך נראה עניין הדדי, ומה עוזר לחזור לשיחה?",
  },
  {
    id: "flexibility",
    phase: "meeting",
    title: "כשיש חיבור אבל פער בהעדפה, מה אפשר לבחון ומה נשאר גבול ברור?",
    hint: "נסכם מה אפשר להציע רק לאחר בירור נקודתי איתך.",
  },
  {
    id: "confirmedCriteria",
    phase: "meeting",
    title: "מה כן, מה לא ובמה יש גמישות — האם הסיכום משקף אותך?",
    hint: "נעבור על ההעדפות והצרכים שציינת, מהמראה ואורח החיים ועד הערכים, הקרבה והשגרה. חשוב לוודא שהסיכום מבחין בין מה שחשוב לך, מה שניתן לבחון בגמישות וגבול שאמרת במפורש. נתקן ניסוח שאינו משקף אותך ולא נוסיף תנאים שלא ציינת.",
  },
] as const;
export const CLICK_MAP_EXERCISES = [
  {
    id: "strength",
    title: "איזו חוזקה שלך חשוב לך להביא לקשר?",
    hint: "אפשר להיזכר ברגע של הקשבה, נדיבות, אומץ או נוכחות. מה עבד שם, ומה אפשר לקחת ממנו להיכרות הבאה?",
  },
  {
    id: "futureVision",
    title: "יום רגיל בזוגיות שנעים לי בה",
    hint: "כמה שורות על יום בעוד שנה: איך מרגישים יחד, מה עושים, ואיך יש מקום לשניכם. זו תמונה רצויה לתיאור במילים שלך, לא הבטחה לעתיד.",
  },
  {
    id: "beliefHolding",
    title: "מחשבה שחוזרת ומצמצמת לי אפשרויות",
    hint: "למשל: אם לא היה קליק מיד, אין סיכוי. אפשר להשאיר ריק אם זה לא מתאים כרגע.",
  },
  {
    id: "beliefOpening",
    title: "ניסוח שמאפשר לי לבדוק אפשרות נוספת",
    hint: "משפט אמין בשבילך, למשל: אפשר לבדוק אם מתפתחים עניין ונינוחות, בלי לוותר על מה שחשוב לי.",
  },
  {
    id: "nextStep",
    title: "צעד קטן שאפשר לנסות בהיכרות הקרובה",
    hint: "פעולה שיש לך השפעה עליה, כמו לשאול שאלה בכנות, לתאם מפגש או לומר מה נעים לך.",
  },
] as const;
export const clickMapPreparationSchema = z
  .object({
    ...(Object.fromEntries(
      CLICK_MAP_QUESTIONS.map(q => [
        q.id,
        z.string().trim().max(1400).optional(),
      ])
    ) as Record<
      (typeof CLICK_MAP_QUESTIONS)[number]["id"],
      z.ZodOptional<z.ZodString>
    >),
    ...(Object.fromEntries(
      CLICK_MAP_EXERCISES.map(q => [
        q.id,
        z.string().trim().max(1400).optional(),
      ])
    ) as Record<
      (typeof CLICK_MAP_EXERCISES)[number]["id"],
      z.ZodOptional<z.ZodString>
    >),
    additions: z.string().trim().max(4000).optional(),
  })
  .strict();
export type ClickMapPreparation = z.infer<typeof clickMapPreparationSchema>;
export const CLICK_MAP_PROFILE_PENDING_NOTE =
  "אם עדיין אין לך פרופיל במאגר, הנתונים כאן יתמלאו לאחר פתיחת הפרופיל ויתנו לי את התמונה המלאה. אל דאגה, אפשר כבר לענות על השאלות ולשמור כאן.";
/** Owner's existing information only, never staff notes, contact details,
 * other candidates, quiz tokens or compatibility scores. */
export type ClickMapProfileContext = {
  photoUrl?: string | null;
  facts: { key: string; label: string; value: string }[];
  dna: {
    code: "leader" | "romantic" | "free_spirit" | "anchor";
    label: string;
    subtitle: string;
  } | null;
  knownAnswers: Pick<ClickMapPreparation, "family" | "distance" | "pace">;
};
export const clickMapResponseSchema = z
  .object({
    status: z.enum(["approved", "correction", "clarify"]),
    text: z.string().trim().max(4000),
  })
  .strict()
  .refine(
    value => value.status === "approved" || value.text.length > 0,
    "חשוב לכתוב את העדכון או את הפרטים להשלמה שלך"
  );
export type ClickMapResponse = z.infer<typeof clickMapResponseSchema>;
export const clickMapTokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const clickMapRevisionSchema = z.number().int().min(0).max(2147483646);
export const CLICK_MAP_RESPONSE_LABELS = {
  approved: "זה מדויק לי",
  correction: "עדכון שלך",
  clarify: "פרטים להשלמה שלך",
} as const;
export function clickMapPublishable(document: ClickMapDocument): boolean {
  if (document.phase === "before") return Boolean(document.intro.trim());
  return Boolean(
    document.relationship.trim() && document.priorities.length > 0
  );
}
export function clickMapShareUrl(token: string): string {
  return `https://hilitcaspi.com/click-map#${clickMapTokenSchema.parse(token)}`;
}

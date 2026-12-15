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
} as const;
const shortText = z.string().trim().max(240);
export const clickMapPointSchema = z
  .object({
    title: shortText.min(1),
    detail: z.string().trim().max(1000),
    source: z.enum(["said", "impression", "open"]),
  })
  .strict();
export const clickMapDocumentSchema = z
  .object({
    intro: z.string().trim().max(1800),
    relationship: z.string().trim().max(1800),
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
            source: z.enum(["said", "impression", "open"]),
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
export const emptyClickMap = (): ClickMapDocument => ({
  intro: "",
  relationship: "",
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
  return Boolean(
    document.relationship.trim() && document.priorities.length > 0
  );
}
export function clickMapShareUrl(token: string): string {
  return `https://hilitcaspi.com/click-map#${clickMapTokenSchema.parse(token)}`;
}

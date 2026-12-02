export type PurchaseFlags = {
  database?: boolean;
  guide?: boolean;
  course?: boolean;
  session?: boolean;
  coaching?: boolean;
};

export type UpsellOffer = {
  id: string;
  eyebrow: string;
  title: string;
  text: string;
  primaryLabel: string;
  primaryHref: string;
  secondaryLabel?: string;
  secondaryHref?: string;
};

const SESSION: UpsellOffer = {
  id: "intro_session",
  eyebrow: "רוצה שנכיר אותך מעבר לטופס?",
  title: "פגישת היכרות אישית",
  text: "60 דקות עם הילית או עם איש מקצוע מהצוות ב־500 ₪, שמתקזזים מחבילת ליווי אם ממשיכים. פגישה למיפוי ודיוק, ללא התחייבות להצעות היכרות.",
  primaryLabel: "לפרטי הפגישה",
  primaryHref: "/single-session",
  secondaryLabel: "למאגר הרווקים",
  secondaryHref: "/database",
};

const COURSE: UpsellOffer = {
  id: "relationship_course",
  eyebrow: "רוצה להפוך ידע לתהליך?",
  title: "הקורס הדיגיטלי למציאת זוגיות",
  text: "תהליך מעשי ומסודר שעוזר לזהות דפוסים, לדייק בחירה ולהגיע לדייטים מוכנים יותר.",
  primaryLabel: "לפרטי הקורס",
  primaryHref: "/course",
  secondaryLabel: "פגישת היכרות",
  secondaryHref: "/single-session",
};

const DATABASE: UpsellOffer = {
  id: "singles_database",
  eyebrow: "מהבנה להזדמנויות חדשות",
  title: "מאגר הרווקים והרווקות",
  text: "299 ₪ בתשלום חד־פעמי. פרופיל מפורט, שאלון התאמה ובדיקה אנושית של הצעות מול חברים פעילים במאגר.",
  primaryLabel: "להצטרפות למאגר",
  primaryHref: "/database",
  secondaryLabel: "פגישת היכרות",
  secondaryHref: "/single-session",
};

const COACHING: UpsellOffer = {
  id: "personal_coaching",
  eyebrow: "רוצה להעמיק מעבר לפגישה אחת?",
  title: "תהליך ליווי אישי",
  text: "עם הילית או עם איש מקצוע מהצוות: 8 פגישות ב־3,360 ₪ או 12 ב־4,800 ₪. עבודה על דפוסים ויישום, ללא התחייבות להצעות היכרות.",
  primaryLabel: "לפרטי הליווי",
  primaryHref: "/coaching",
  secondaryLabel: "למאגר הרווקים",
  secondaryHref: "/database",
};

const EXCLUDED_PREFIXES = [
  "/crm", "/admin", "/team", "/terms", "/match", "/my-profile", "/unsubscribe",
  "/join", "/upload-photo", "/course/view", "/guide/view", "/guide/access",
  "/database", "/maagar", "/dna", "/dna-quiz", "/thank-you/database",
  "/database-plus", "/thank-you/plus", "/lead", "/live",
];

export function selectSmartUpsell(path: string, purchases: PurchaseFlags): UpsellOffer | null {
  if (EXCLUDED_PREFIXES.some(prefix => path.startsWith(prefix))) return null;

  if (path.startsWith("/thank-you/session")) return purchases.coaching ? DATABASE : COACHING;
  if (path.startsWith("/thank-you/course")) return purchases.session ? DATABASE : SESSION;
  if (path.startsWith("/thank-you/digital") || path.startsWith("/thank-you/bundle")) return purchases.course ? SESSION : COURSE;
  if (path.startsWith("/thank-you/coaching")) return purchases.database ? null : DATABASE;

  if (path.startsWith("/single-session")) return purchases.coaching ? DATABASE : COACHING;
  if (path.startsWith("/coaching")) return purchases.database ? null : DATABASE;
  if (path.startsWith("/course")) return purchases.session ? DATABASE : SESSION;
  if (path.startsWith("/guide")) return purchases.course ? SESSION : COURSE;
  if (path.startsWith("/tu-bav")) return purchases.session ? COURSE : SESSION;

  if (path === "/" || path.startsWith("/blog") || path.startsWith("/signs") || path.startsWith("/brain") || path.startsWith("/lamekabel")) {
    if (!purchases.database) return DATABASE;
    if (!purchases.session) return SESSION;
    if (!purchases.course) return COURSE;
    return null;
  }

  return null;
}

export function purchaseFromThankYouPath(path: string): keyof PurchaseFlags | null {
  if (path.startsWith("/thank-you/database")) return "database";
  if (path.startsWith("/thank-you/course")) return "course";
  if (path.startsWith("/thank-you/session")) return "session";
  if (path.startsWith("/thank-you/coaching")) return "coaching";
  if (path.startsWith("/thank-you/digital")) return "guide";
  return null;
}

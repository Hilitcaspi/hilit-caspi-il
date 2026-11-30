import { useEffect, useState } from "react";
import { Link } from "wouter";
import { track } from "@/lib/track";
import { trackLead, trackViewContent } from "@/lib/metaPixel";

const HERO_IMG =
  "https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-hero_30e4b53c.png";
const ABOUT_IMG =
  "https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-about_1da3754a.jpg";
const CAMPAIGN = "personal_matchmaking_3m5matches";
const WHATSAPP_URL =
  "https://wa.me/972552442334?text=" +
  encodeURIComponent(
    "היי הילית, הגעתי למסלול האישי של עד 5 הצעות התאמה בתוך 3 חודשים. אשמח להשאיר פרטים ולבדוק אם זה מתאים לי."
  );

const processSteps = [
  {
    number: "01",
    title: "פגישה אישית 1:1",
    text: "נכיר את האדם שמאחורי הפרופיל: הסיפור שלך, מה חשוב לך באמת, מה כבר ניסית ומה את או אתה מחפש בקשר.",
  },
  {
    number: "02",
    title: "מיפוי מדויק",
    text: "נשלב היכרות עמוקה, פרטי חיים, העדפות, דפוסים ושאלוני התאמה כדי להבין מי יכול להתאים לך גם מעבר לרשימה על הנייר.",
  },
  {
    number: "03",
    title: "חיפוש בתוך המאגר",
    text: "הילית עוברת על המועמדים הרלוונטיים במאגר ומפעילה שיקול דעת אנושי, מקצועי ואישי לפני שמציעים התאמה.",
  },
  {
    number: "04",
    title: "עד 5 הצעות בתוך 3 חודשים",
    text: "במהלך התקופה תקבלו עד 5 הצעות התאמה שנראות רלוונטיות עבורכם, עם הסבר למה החיבור עשוי להתאים.",
  },
];

const included = [
  "פגישה אישית 1:1 עם הילית",
  "מיפוי של האדם, הצרכים והכיוון הזוגי שלך",
  "חיפוש אישי בתוך מאגר הרווקים והרווקות של הילית",
  "עד 5 הצעות התאמה במהלך 3 חודשים",
  "הסבר אישי על ההיגיון מאחורי כל הצעה",
  "אפשרות לפגישה ברמת השרון, בתל אביב או דרך Zoom",
];

const faqs = [
  {
    question: "למי המסלול מתאים?",
    answer:
      "למי שרוצים להכיר בצורה רצינית ומדויקת יותר, מרגישים שהיכרות טכנית לא מספיקה להם, ומעוניינים בעין מקצועית שמכירה אותם לפני שמציעים להם אדם אחר.",
  },
  {
    question: "מה המשמעות של עד 5 הצעות התאמה?",
    answer:
      "במהלך 3 חודשים ניתן לקבל עד 5 הצעות התאמה שהילית מצאה כרלוונטיות עבורך. זו התחייבות למספר הצעות חיפוש, לא הבטחה ששני הצדדים ירצו להמשיך, שיתפתח קשר או שתיווצר זוגיות.",
  },
  {
    question: "איפה מתקיימת הפגישה?",
    answer:
      "לבחירתכם: פגישה אישית ברמת השרון, בתל אביב או דרך Zoom. את הבחירה עושים בתיאום לאחר השיחה הראשונית.",
  },
  {
    question: "האם חייבים להיות חברים במאגר לפני שמצטרפים?",
    answer:
      "לא. במסלול הזה נבדוק יחד את הדרך הנכונה להצטרף למאגר ונסביר מה נדרש כדי שאפשר יהיה לחפש עבורך בצורה רצינית ומדויקת.",
  },
  {
    question: "האם ההצעות כוללות פרטי קשר?",
    answer:
      "לא באופן אוטומטי. כל הצעה עוברת דרך תהליך ההיכרות והאישור המקובל, ורק כאשר יש רצון הדדי להתקדם ממשיכים לשלב הבא.",
  },
  {
    question: "איך מקבלים פרטים על המחיר?",
    answer:
      "המסלול נמצא כעת בשלב התאמה אישית וקביעת הפרטים. השאירו הודעה בוואטסאפ ונשלח לכם את המחיר, התנאים והשלבים הבאים לפני כל רכישה.",
  },
];

function scrollToContact() {
  document.getElementById("personal-matchmaking-contact")?.scrollIntoView({
    behavior: "smooth",
    block: "center",
  });
}

function handleContactClick(content: string) {
  track({
    eventType: "whatsapp_click",
    page: "/personal-matchmaking",
    utmCampaign: CAMPAIGN,
    metadata: { placement: content, offer: "up_to_5_matches_3_months" },
  });
  trackLead({ content_name: "מסלול אישי עד 5 התאמות" });
}

export default function PersonalMatchmakingSales() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    document.title = "מסלול אישי למציאת זוגיות | הילית כספי";
    const description =
      "מסלול אישי עם הילית כספי: פגישה 1:1 ועד 5 הצעות התאמה בתוך 3 חודשים, ברמת השרון, בתל אביב או דרך Zoom.";
    let meta = document.querySelector('meta[name="description"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "description");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", description);
    track({
      eventType: "product_click",
      page: "/personal-matchmaking",
      utmCampaign: CAMPAIGN,
      metadata: {
        product: "personal_matchmaking",
        promise: "up_to_5_matches_3_months",
      },
    });
    trackViewContent({
      content_name: "מסלול אישי עד 5 התאמות",
      content_category: "matchmaking",
    });

    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <div
      className="min-h-screen bg-[#f0eadc] font-rubik text-[#191265]"
      dir="rtl"
    >
      <nav
        className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${
          scrolled
            ? "bg-[#191265]/95 shadow-lg backdrop-blur-md"
            : "bg-[#191265]"
        }`}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 md:px-8">
          <Link
            href="/"
            className="text-lg font-black text-white transition-colors hover:text-[#ffe27c]"
          >
            הילית כספי
          </Link>
          <div className="hidden items-center gap-6 text-sm text-white/75 md:flex">
            <a
              href="#how-it-works"
              className="transition-colors hover:text-white"
            >
              איך זה עובד
            </a>
            <a href="#included" className="transition-colors hover:text-white">
              מה כלול
            </a>
            <a href="#faq" className="transition-colors hover:text-white">
              שאלות נפוצות
            </a>
          </div>
          <button
            type="button"
            onClick={scrollToContact}
            className="rounded-full bg-[#ffe27c] px-4 py-2 text-sm font-black text-[#191265] transition-transform hover:scale-105 hover:bg-white"
          >
            לבדוק התאמה למסלול
          </button>
        </div>
      </nav>

      <main>
        <section className="overflow-hidden bg-[#191265] px-5 pb-20 pt-32 text-white md:px-8 md:pb-28 md:pt-40">
          <div className="mx-auto grid max-w-6xl items-center gap-14 md:grid-cols-[0.9fr_1.1fr]">
            <div className="order-2 text-right md:order-1">
              <div className="mb-6 inline-flex rounded-full border border-[#ffe27c]/50 bg-[#ffe27c]/10 px-4 py-2 text-sm font-bold text-[#ffe27c]">
                מסלול אישי עם הילית כספי
              </div>
              <h1 className="max-w-3xl text-4xl font-black leading-[1.08] tracking-tight md:text-6xl">
                לא עוד התאמה על הנייר.
                <span className="mt-2 block text-[#ffe27c]">
                  היכרות שמתחילה בהיכרות איתכם.
                </span>
              </h1>
              <p className="mt-7 max-w-2xl text-lg leading-8 text-white/78 md:text-xl">
                פגישה אישית 1:1, היכרות עמוקה עם מי שאתם, וחיפוש מקצועי בתוך
                המאגר של הילית. במהלך 3 חודשים תקבלו עד 5 הצעות התאמה שנבחרו
                עבורכם ולא רק לפי נתונים טכניים.
              </p>
              <div className="mt-7 flex flex-wrap gap-2 text-sm text-white/90">
                <span className="rounded-full border border-white/20 bg-white/10 px-4 py-2">
                  פגישה ברמת השרון
                </span>
                <span className="rounded-full border border-white/20 bg-white/10 px-4 py-2">
                  פגישה בתל אביב
                </span>
                <span className="rounded-full border border-white/20 bg-white/10 px-4 py-2">
                  Zoom לבחירתכם
                </span>
              </div>
              <div className="mt-9 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <a
                  href={WHATSAPP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => handleContactClick("hero")}
                  className="inline-flex w-full items-center justify-center rounded-2xl bg-[#ffe27c] px-7 py-4 text-base font-black text-[#191265] shadow-xl transition-all hover:scale-[1.02] hover:bg-white sm:w-auto"
                >
                  רוצה לבדוק אם זה מתאים לי
                </a>
                <a
                  href="#how-it-works"
                  className="text-sm font-bold text-white/70 underline underline-offset-4 hover:text-[#ffe27c]"
                >
                  לראות איך התהליך עובד
                </a>
              </div>
              <p className="mt-5 text-xs leading-6 text-white/48">
                השיחה הראשונית אינה מחייבת רכישה. קודם מכירים, מסבירים ובודקים
                אם המסלול מתאים.
              </p>
            </div>
            <div className="order-1 flex justify-center md:order-2">
              <div className="relative max-w-sm">
                <div className="absolute -inset-8 rounded-[3rem] bg-[#ffe27c]/20 blur-3xl" />
                <img
                  src={HERO_IMG}
                  alt="הילית כספי"
                  className="relative w-full rounded-[2.2rem] object-cover shadow-2xl"
                />
                <div className="absolute -bottom-5 -right-5 rounded-2xl bg-white px-5 py-4 text-center shadow-2xl">
                  <div className="text-3xl font-black text-[#191265]">עד 5</div>
                  <div className="text-xs font-bold text-[#727272]">
                    הצעות התאמה
                    <br />
                    במהלך 3 חודשים
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="bg-[#ffe27c] px-5 py-6 md:px-8">
          <div className="mx-auto grid max-w-5xl gap-4 text-center md:grid-cols-3 md:text-right">
            <div>
              <div className="text-sm font-black text-[#191265]">
                היכרות אמיתית
              </div>
              <div className="mt-1 text-sm text-[#191265]/70">
                מכירים את מי שאתם, לא רק את מה שכתוב בטופס
              </div>
            </div>
            <div>
              <div className="text-sm font-black text-[#191265]">
                בחירה מקצועית
              </div>
              <div className="mt-1 text-sm text-[#191265]/70">
                הצעות שנבדקות גם דרך עין אנושית ושיקול דעת
              </div>
            </div>
            <div>
              <div className="text-sm font-black text-[#191265]">קצב אישי</div>
              <div className="mt-1 text-sm text-[#191265]/70">
                חלון של 3 חודשים במקום מרדף אחרי התאמות
              </div>
            </div>
          </div>
        </section>

        <section className="bg-white px-5 py-20 md:px-8 md:py-28">
          <div className="mx-auto max-w-4xl text-center">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#1800ad]">
              למה המסלול הזה קיים
            </p>
            <h2 className="mt-4 text-3xl font-black leading-tight md:text-5xl">
              כי התאמה טובה מתחילה בהבנה של האדם
            </h2>
            <p className="mx-auto mt-6 max-w-3xl text-base leading-8 text-[#727272] md:text-lg">
              מאגר גדול יכול לפתוח אפשרויות, אבל הוא לא מחליף היכרות. במסלול הזה
              הילית פוגשת אתכם, מקשיבה למה שלא תמיד נכנס לשאלון, ומחברת בין
              מידע, ניסיון מקצועי והיכרות אנושית.
            </p>
            <div className="mt-12 grid gap-5 text-right md:grid-cols-3">
              {[
                [
                  "לא רק גיל ומגורים",
                  "מתייחסים גם לאופי, לזמינות רגשית, לאורח החיים ולדברים שחשובים לכם בקשר.",
                ],
                [
                  "לא רק אלגוריתם",
                  "הנתונים עוזרים למקד את החיפוש, אבל ההצעה עוברת דרך שיקול דעת אנושי.",
                ],
                [
                  "לא עוד ניסיון אקראי",
                  "מקבלים תהליך עם התחלה ברורה, חלון זמן והבנה של מה מחפשים עבורכם.",
                ],
              ].map(([title, text]) => (
                <div
                  key={title}
                  className="rounded-3xl border border-[#191265]/10 bg-[#f0eadc] p-6"
                >
                  <div className="mb-3 h-2 w-12 rounded-full bg-[#ffe27c]" />
                  <h3 className="text-lg font-black">{title}</h3>
                  <p className="mt-3 text-sm leading-7 text-[#727272]">
                    {text}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section
          id="how-it-works"
          className="bg-[#f0eadc] px-5 py-20 md:px-8 md:py-28"
        >
          <div className="mx-auto max-w-5xl">
            <div className="max-w-2xl text-right">
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#1800ad]">
                איך זה עובד
              </p>
              <h2 className="mt-4 text-3xl font-black leading-tight md:text-5xl">
                ארבעה שלבים בדרך להצעה מדויקת יותר
              </h2>
            </div>
            <div className="mt-12 grid gap-5 md:grid-cols-2">
              {processSteps.map(step => (
                <div
                  key={step.number}
                  className="flex gap-5 rounded-3xl bg-white p-7 shadow-sm"
                >
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#191265] text-lg font-black text-[#ffe27c]">
                    {step.number}
                  </div>
                  <div>
                    <h3 className="text-xl font-black">{step.title}</h3>
                    <p className="mt-2 text-sm leading-7 text-[#727272]">
                      {step.text}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section
          id="included"
          className="bg-[#191265] px-5 py-20 text-white md:px-8 md:py-28"
        >
          <div className="mx-auto grid max-w-5xl gap-14 md:grid-cols-[1fr_0.85fr] md:items-center">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#ffe27c]">
                מה כלול במסלול
              </p>
              <h2 className="mt-4 text-3xl font-black leading-tight md:text-5xl">
                מסלול אחד שמחזיק את התמונה המלאה
              </h2>
              <div className="mt-8 space-y-4">
                {included.map(item => (
                  <div key={item} className="flex items-start gap-3">
                    <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#ffe27c] text-xs font-black text-[#191265]">
                      ✓
                    </span>
                    <p className="text-base leading-7 text-white/80">{item}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-[2rem] border border-white/15 bg-white/10 p-8">
              <div className="text-sm font-bold text-[#ffe27c]">
                מה חשוב לדעת
              </div>
              <p className="mt-4 text-lg font-bold leading-8">
                5 הצעות הן 5 הזדמנויות שנבחנות עבורך. הן לא הבטחה לתוצאה, אלא
                התחייבות לתהליך חיפוש אישי ומסודר.
              </p>
              <p className="mt-5 text-sm leading-7 text-white/65">
                ההצעה נשלחת רק כאשר הילית חושבת שיש בסיס רלוונטי להיכרות. כל צד
                בוחר בעצמו אם להתקדם, ואין חשיפה של פרטי קשר ללא רצון הדדי.
              </p>
              <a
                href={WHATSAPP_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleContactClick("included")}
                className="mt-8 inline-flex w-full items-center justify-center rounded-2xl bg-[#ffe27c] px-6 py-4 text-center font-black text-[#191265] transition-transform hover:scale-[1.02] hover:bg-white"
              >
                לקבלת פרטי המסלול
              </a>
            </div>
          </div>
        </section>

        <section className="bg-white px-5 py-20 md:px-8 md:py-28">
          <div className="mx-auto grid max-w-5xl gap-12 md:grid-cols-[0.8fr_1.2fr] md:items-center">
            <div className="relative mx-auto max-w-sm">
              <div className="absolute -inset-5 rounded-[2.5rem] bg-[#ffe27c]/35 blur-2xl" />
              <img
                src={ABOUT_IMG}
                alt="הילית כספי"
                className="relative w-full rounded-[2rem] object-cover shadow-xl"
              />
            </div>
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#1800ad]">
                מי עומדת מאחורי המסלול
              </p>
              <h2 className="mt-4 text-3xl font-black md:text-5xl">
                הילית כספי
              </h2>
              <p className="mt-6 text-base leading-8 text-[#727272] md:text-lg">
                שדכנית ומאמנת זוגיות שמביאה לתהליך שילוב של היכרות אנושית,
                ניסיון מקצועי, שאלות עומק וכלים מעולמות הפסיכולוגיה של מערכות
                יחסים.
              </p>
              <p className="mt-4 text-base leading-8 text-[#727272] md:text-lg">
                המטרה היא לא למצוא לכם מישהו שנראה מתאים רק בפרופיל, אלא להבין
                עם מי יכול להיות לכם בסיס אמיתי להיכרות טובה.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <span className="rounded-full bg-[#f0eadc] px-4 py-2 text-sm font-bold">
                  מעל 200 זוגות שחוברו
                </span>
                <span className="rounded-full bg-[#f0eadc] px-4 py-2 text-sm font-bold">
                  שידוך עם עומק אנושי
                </span>
                <span className="rounded-full bg-[#f0eadc] px-4 py-2 text-sm font-bold">
                  מאגר איכותי ופעיל
                </span>
              </div>
            </div>
          </div>
        </section>

        <section id="faq" className="bg-[#f0eadc] px-5 py-20 md:px-8 md:py-28">
          <div className="mx-auto max-w-4xl">
            <p className="text-center text-sm font-bold uppercase tracking-[0.2em] text-[#1800ad]">
              לפני שמתחילים
            </p>
            <h2 className="mt-4 text-center text-3xl font-black md:text-5xl">
              שאלות נפוצות
            </h2>
            <div className="mt-10 space-y-4">
              {faqs.map(faq => (
                <details
                  key={faq.question}
                  className="group rounded-2xl bg-white p-6 shadow-sm"
                >
                  <summary className="cursor-pointer list-none pr-8 text-lg font-black marker:hidden before:float-right before:-mr-7 before:text-2xl before:text-[#1800ad] before:content-['+'] group-open:before:content-['−']">
                    {faq.question}
                  </summary>
                  <p className="mt-4 max-w-3xl text-sm leading-7 text-[#727272]">
                    {faq.answer}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section
          id="personal-matchmaking-contact"
          className="bg-[#191265] px-5 py-20 text-center text-white md:px-8 md:py-28"
        >
          <div className="mx-auto max-w-3xl">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#ffe27c]">
              הצעד הבא
            </p>
            <h2 className="mt-4 text-3xl font-black leading-tight md:text-5xl">
              רוצים לבדוק אם הילית יכולה לעזור לכם למצוא את החיבור הנכון?
            </h2>
            <p className="mx-auto mt-6 max-w-2xl text-base leading-8 text-white/70 md:text-lg">
              שלחו הודעה קצרה. נחזור אליכם עם פרטי המסלול, המחיר והתהליך, ונבדוק
              יחד אם זו הדרך המתאימה לכם.
            </p>
            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => handleContactClick("bottom")}
              className="mt-9 inline-flex w-full max-w-md items-center justify-center rounded-2xl bg-[#ffe27c] px-8 py-5 text-lg font-black text-[#191265] shadow-2xl transition-all hover:scale-[1.02] hover:bg-white"
            >
              לדבר עם הילית בוואטסאפ
            </a>
            <p className="mt-5 text-xs text-white/45">
              הפנייה אינה מחייבת רכישה. המחיר והתנאים יימסרו לפני כל תשלום.
            </p>
          </div>
        </section>
      </main>

      <footer className="bg-[#100c47] px-5 py-8 text-center text-sm text-white/55">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-4 md:flex-row">
          <Link
            href="/"
            className="font-bold text-white/75 hover:text-[#ffe27c]"
          >
            הילית כספי
          </Link>
          <div className="flex gap-5">
            <Link href="/privacy" className="hover:text-white">
              מדיניות פרטיות
            </Link>
            <Link href="/terms/single-session" className="hover:text-white">
              תקנון האתר
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

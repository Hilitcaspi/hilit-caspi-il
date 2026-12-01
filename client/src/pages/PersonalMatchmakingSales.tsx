import { useEffect, useState } from "react";
import { Link } from "wouter";
import { track } from "@/lib/track";
import { trackLead, trackViewContent } from "@/lib/metaPixel";
import DatabaseTestimonials from "@/components/DatabaseTestimonials";
import GrowWallet from "@/components/GrowWallet";

const HERO_IMG =
  "https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-hero_30e4b53c.png";
const ABOUT_IMG =
  "https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-about_1da3754a.jpg";
const PROFILE_IMG =
  "https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-profile_6821862b.jpg";
const CAMPAIGN = "personal_matchmaking_3m5matches";
const BASE_PRICE = 2550;
const DATABASE_COUPON = "DATABASE299";
const WHATSAPP_URL =
  "https://wa.me/972552442334?text=" +
  encodeURIComponent(
    "היי הילית, הגעתי למסלול השידוך האישי שלך. אני רוצה לשמוע על פגישה אישית, 5 התאמות לפחות בתוך 3 חודשים והכניסה למאגר."
  );

const steps = [
  [
    "01",
    "נפגשים אישית עם הילית",
    "פגישה אישית 1:1 איתי. אני מכירה אתכם, מקשיבה לסיפור שלכם ומבינה מה אתם באמת מחפשים, גם מעבר למה שנכנס לשאלון.",
  ],
  [
    "02",
    "אני בונה את תמונת ההתאמה",
    "אני מחברת בין האישיות, שלב החיים, הערכים, הדפוסים, הרצונות והפרטים המעשיים שחשובים בקשר אמיתי.",
  ],
  [
    "03",
    "אני מחפשת עבורכם באופן אישי",
    "אני עוברת על המאגר בעצמי, בודקת את שני הצדדים וחושבת מי באמת עשוי להתאים לכם. במידת הצורך אני מחפשת גם במעגלים שאינם במאגר.",
  ],
  [
    "04",
    "שולחים, מדייקים וממשיכים יחד",
    "תקבלו לפחות 5 הצעות התאמה בתוך 3 חודשים, עם תקשורת אישית איתי גם בוואטסאפ כדי לדייק את ההצעות וללוות אתכם לאורך הדרך.",
  ],
];

const faq = [
  [
    "מה בדיוק כולל המסלול?",
    "פגישה אישית 1:1 עם הילית, כניסה למאגר, חיפוש אישי אחר התאמות, לפחות 5 הצעות התאמה בתוך 3 חודשים, ותקשורת אישית איתי לאורך התהליך, כולל בוואטסאפ לצורך דיוק ההצעות.",
  ],
  [
    "מה ההבדל בין המסלול הזה לבין הליווי?",
    "במסלול הזה הפגישה וההתאמות הן איתי באופן אישי. זה מסלול שידוך ממוקד: אני מכירה אתכם, מחפשת עבורכם ושולחת התאמות. במסלול הליווי העבודה יכולה להיעשות גם עם איש או אשת צוות שעובדים בשיטה שלי.",
  ],
  [
    "האם אני חייב או חייבת להיות במאגר?",
    "הכניסה למאגר כלולה במסלול, ללא עלות נוספת. גם לאחר שלושת החודשים ממשיכים להיות חברים במאגר ללא תשלום נוסף, בהתאם לתנאי השירות.",
  ],
  [
    "כבר רכשתי את המאגר. מה קורה במקרה כזה?",
    "למי שכבר רכשו את המאגר תהיה אפשרות להזין קוד ייעודי ולקבל זיכוי של 299 ש״ח על עלות המאגר. הקוד ותנאי הזיכוי יוגדרו בעת פתיחת המכירה, לפני התשלום.",
  ],
  [
    "האם ההתאמות מגיעות רק מתוך המאגר?",
    "לא בהכרח. המאגר הוא נקודת הפתיחה המרכזית, אבל כאשר אני מזהה התאמה רלוונטית במעגלים נוספים, אפשר לבדוק גם אותה, בכפוף להסכמה ולתהליך המתאים.",
  ],
  [
    "האם 5 התאמות מבטיחות זוגיות?",
    "לא. 5 הצעות הן התחייבות לתהליך חיפוש ולהצעות שנראות לי רלוונטיות עבורכם. כל אדם בוחר בעצמו אם להתקדם, ואין הבטחה ששני הצדדים ירצו להמשיך או שתיווצר זוגיות.",
  ],
];

function recordCta(placement: string) {
  track({
    eventType: "whatsapp_click",
    page: "/personal-matchmaking",
    utmCampaign: CAMPAIGN,
    metadata: { placement, offer: "personal_matchmaking_5_plus_matches" },
  });
  trackLead({ content_name: "מסלול שידוך אישי עם הילית" });
}

function scrollToContact() {
  document.getElementById("personal-matchmaking-contact")?.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth",
    block: "center",
  });
}

export default function PersonalMatchmakingSales() {
  const [scrolled, setScrolled] = useState(false);
  const requestedCoupon = new URLSearchParams(window.location.search).get("coupon")?.toUpperCase();
  const prefillCoupon = requestedCoupon === DATABASE_COUPON ? DATABASE_COUPON : undefined;

  useEffect(() => {
    document.title = "דוך שידוך | השידוך האישי והחדשני עם הילית כספי";
    let meta = document.querySelector('meta[name="description"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "description");
      document.head.appendChild(meta);
    }
    meta.setAttribute(
      "content",
      "דוך שידוך — מסלול השידוכים האישי והחדשני של הילית כספי: פגישה של 60 דקות, חיפוש אישי ולפחות 5 הצעות התאמה בתוך 3 חודשים."
    );
    track({
      eventType: "product_click",
      page: "/personal-matchmaking",
      utmCampaign: CAMPAIGN,
      metadata: {
        product: "personal_matchmaking",
        promise: "5_plus_matches_3_months",
      },
    });
    trackViewContent({
      content_name: "השידוך האישי עם הילית",
      content_category: "matchmaking",
    });
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <div
      className="personal-matchmaking min-h-screen bg-[#f6efe7] font-rubik text-[#191265]"
      dir="rtl"
    >
      <style>{`
        .personal-matchmaking section[id] { scroll-margin-top: 90px; }
        .personal-matchmaking a:focus-visible, .personal-matchmaking button:focus-visible, .personal-matchmaking summary:focus-visible { outline: 3px solid #ba8e00; outline-offset: 5px; }
        .personal-matchmaking a, .personal-matchmaking button { transition: transform 160ms ease-out, background-color 160ms ease-out; }
        .personal-matchmaking button:active, .personal-matchmaking a:active { transform: scale(.98); }
        @media(prefers-reduced-motion: reduce) { .personal-matchmaking * { scroll-behavior: auto !important; transition: none !important; } }
      `}</style>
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
            className="text-lg font-black text-white hover:text-[#ffe27c]"
          >
            הילית כספי
          </Link>
          <div className="hidden items-center gap-6 text-sm text-white/75 md:flex">
            <a href="#promise" className="hover:text-white">
              מה מקבלים
            </a>
            <a href="#process" className="hover:text-white">
              איך זה עובד
            </a>
            <a href="#stories" className="hover:text-white">
              מה אומרים
            </a>
            <a href="#faq" className="hover:text-white">
              שאלות נפוצות
            </a>
          </div>
          <button
            type="button"
            onClick={scrollToContact}
            className="rounded-full bg-[#ffe27c] px-4 py-2 text-sm font-black text-[#191265] hover:bg-white"
          >
            לדבר עם הילית
          </button>
        </div>
      </nav>

      <main>
        <section className="relative overflow-hidden bg-[#191265] px-5 pb-20 pt-32 text-white md:px-8 md:pb-28 md:pt-40">
          <div className="absolute -left-24 top-28 h-72 w-72 rounded-full bg-[#6d43b5]/25 blur-3xl" />
          <div className="absolute -right-20 bottom-0 h-80 w-80 rounded-full bg-[#ffe27c]/10 blur-3xl" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-14 md:grid-cols-[0.9fr_1.1fr]">
            <div className="order-1 text-right">
              <div className="mb-6 inline-flex rounded-full border border-[#ffe27c]/55 bg-[#ffe27c]/10 px-4 py-2 text-sm font-bold text-[#ffe27c]">
                דוך שידוך · מסלול השידוכים האישי והחדשני של הילית כספי
              </div>
              <h1 className="max-w-3xl text-4xl font-black leading-[1.07] tracking-tight md:text-6xl">
                אני פוגשת אתכם.
                <span className="mt-2 block text-[#ffe27c]">מכירה אתכם לעומק.</span>
                <span className="mt-2 block">ומחברת אתכם לאהבה — גם מעבר למסך.</span>
              </h1>
              <p className="mt-7 max-w-2xl text-lg leading-8 text-white/82 md:text-xl">
                פגישה אישית של 60 דקות איתי, כניסה למאגר הגדול והחכם שבניתי,
                וחיפוש אישי אחר האנשים שבאמת יכולים להתאים לכם — מתוך המאגר וגם
                דרך החיבורים שאני מייצרת מהשטח. בתוך 3 חודשים אשלח לכם{" "}
                <strong className="text-[#ffe27c]">5 הצעות התאמה לפחות</strong>,
                ואהיה איתכם לאורך הדרך כדי לדייק כל הצעה.
              </p>
              <div className="mt-7 grid max-w-xl gap-3 text-sm text-white/90 sm:grid-cols-2">
                {[
                  "פגישה אישית של 60 דקות עם הילית",
                  "5 התאמות לפחות בתוך 3 חודשים",
                  "תקשורת אישית איתי גם בוואטסאפ",
                  "המאגר הוא בסיס — לא הגבול",
                ].map(item => (
                  <div
                    key={item}
                    className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/8 px-4 py-3"
                  >
                    <span className="text-[#ffe27c]">✓</span>
                    {item}
                  </div>
                ))}
              </div>
              <div className="mt-9 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <a
                  href={WHATSAPP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => recordCta("hero")}
                  className="inline-flex w-full items-center justify-center rounded-2xl bg-[#ffe27c] px-7 py-4 text-base font-black text-[#191265] shadow-xl hover:scale-[1.02] hover:bg-white sm:w-auto"
                >
                  אני רוצה לדבר עם הילית
                </a>
                <a
                  href="#promise"
                  className="text-sm font-bold text-white/72 underline underline-offset-4 hover:text-[#ffe27c]"
                >
                  להבין בדיוק מה כלול
                </a>
              </div>
              <p className="mt-5 text-xs leading-6 text-white/50">
                השיחה הראשונית אינה מחייבת רכישה. קודם מכירים ובודקים התאמה
                למסלול.
              </p>
              <div className="mt-7 rounded-3xl border border-[#ffe27c]/35 bg-white/10 p-5 text-right backdrop-blur-sm">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-white/65">מסלול דוך שידוך · תשלום חד־פעמי</p>
                    <p className="mt-1 text-4xl font-black text-[#ffe27c]">₪{BASE_PRICE.toLocaleString("he-IL")}</p>
                  </div>
                  <p className="max-w-[13rem] text-xs leading-5 text-white/65">
                    למי שכבר במאגר: קוד <strong className="text-white">database299</strong> מזכה ב־₪299 על עלות המאגר.
                  </p>
                </div>
                <div className="mt-4 rounded-2xl bg-white p-3 text-[#191265]">
                  <GrowWallet
                    product="personal_matchmaking"
                    buttonLabel="להתחיל את הדוך שידוך שלי"
                    termsPath="/terms/single-session"
                    prefillCoupon={prefillCoupon}
                    onSuccess={() => { window.location.href = "/thank-you/session"; }}
                  />
                </div>
                <p className="mt-3 text-center text-xs leading-5 text-white/55">הפגישה והמסלול מתקיימים לאחר השלמת התשלום ובהתאם לתנאי השירות.</p>
              </div>
            </div>
            <div className="order-2 flex justify-center">
              <div className="relative max-w-sm">
                <div className="absolute -inset-8 rounded-[3rem] bg-[#ffe27c]/20 blur-3xl" />
                <img
                  src={HERO_IMG}
                  alt="הילית כספי"
                  className="relative w-full rounded-[2.2rem] object-cover shadow-2xl"
                />
                <div className="absolute -bottom-5 -right-5 rounded-2xl bg-white px-5 py-4 text-center shadow-2xl">
                  <div className="text-3xl font-black text-[#191265]">5+</div>
                  <div className="text-xs font-bold text-[#727272]">
                    הצעות התאמה
                    <br />
                    שנבחרות אישית עבורך
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="promise" className="bg-[#ffe27c] px-5 py-8 md:px-8">
          <div className="mx-auto grid max-w-6xl gap-5 md:grid-cols-4">
            {[
              ["איתך בחדר", "פגישה אישית איתי, לא עם איש צוות"],
              ["איתך בחיפוש", "אני עוברת, בודקת ומחברת"],
              ["איתך בדרך", "אפשר לדייק איתי גם בוואטסאפ"],
              ["איתך גם אחר כך", "נשארים במאגר ללא עלות נוספת"],
            ].map(([title, text]) => (
              <div key={title} className="text-center md:text-right">
                <div className="text-base font-black text-[#191265]">
                  {title}
                </div>
                <div className="mt-1 text-sm leading-6 text-[#191265]/72">
                  {text}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white px-5 py-20 md:px-8 md:py-28">
          <div className="mx-auto max-w-5xl">
            <div className="grid gap-12 md:grid-cols-[1fr_0.9fr] md:items-center">
              <div>
                <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#1800ad]">
                  למה יצרתי את המסלול הזה
                </p>
                <h2 className="mt-4 text-3xl font-black leading-tight md:text-5xl">
                  כי לפעמים אתם לא צריכים עוד אפליקציה. אתם צריכים שמישהו יכיר
                  אתכם באמת.
                </h2>
                <p className="mt-6 text-base leading-8 text-[#727272] md:text-lg">
                  המאגר הוא בסיס מדהים ורחב, אבל הוא לא כל הסיפור. במסלול הזה אני
                  לא מקבלת אתכם רק כפרופיל: אני פוגשת אתכם, שומעת את מה שלא תמיד
                  כותבים, ומביאה לחיפוש גם את ההיכרות, האינטואיציה והחיבורים שלי
                  מהשטח.
                </p>
                <p className="mt-4 text-base leading-8 text-[#727272] md:text-lg">
                  אני מכירה את שני הצדדים של ההתאמה. לכן אני לא שולחת לכם רשימה,
                  אלא בודקת התאמה ומסבירה למה אני חושבת שכדאי לתת לה הזדמנות.
                </p>
              </div>
              <div className="rounded-[2rem] bg-[#191265] p-8 text-white shadow-xl">
                <div className="text-6xl font-black text-[#ffe27c]">5+</div>
                <h3 className="mt-3 text-2xl font-black">הצעות התאמה אישיות</h3>
                <p className="mt-4 text-sm leading-7 text-white/72">
                  לא הצעות אקראיות, לא התאמות אוטומטיות, ולא הבטחה שכל אדם
                  יתאים. חיפוש אישי, בדיקה של שני הצדדים והצעות שנשלחות כי אני
                  באמת רואה בהן פוטנציאל.
                </p>
                <div className="mt-6 border-t border-white/15 pt-5 text-sm font-bold text-[#ffe27c]">
                  ואם עדיין לא נמצאו 5 התאמות בתוך התקופה, ממשיכים לחפש ולשלוח
                  עד שמגיעים ל־5 הצעות, בכפוף לתנאי השירות.
                </div>
              </div>
            </div>
          </div>
        </section>

        <section
          id="process"
          className="bg-[#f6efe7] px-5 py-20 md:px-8 md:py-28"
        >
          <div className="mx-auto max-w-6xl">
            <div className="max-w-3xl">
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#1800ad]">
                איך זה עובד
              </p>
              <h2 className="mt-4 text-3xl font-black leading-tight md:text-5xl">
                השידוך מתחיל בפגישה איתי, לא בלחיצה על כפתור
              </h2>
              <p className="mt-5 text-lg leading-8 text-[#727272]">
                אני רוצה להבין אתכם לפני שאני מציעה לכם מישהו. זו בדיוק הסיבה
                שהמסלול הזה נבנה סביב קשר אישי איתי.
              </p>
            </div>
            <div className="mt-12 grid gap-5 md:grid-cols-2">
              {steps.map(([number, title, text]) => (
                <article
                  key={number}
                  className="flex gap-5 rounded-3xl bg-white p-7 shadow-sm"
                >
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#191265] text-lg font-black text-[#ffe27c]">
                    {number}
                  </div>
                  <div>
                    <h3 className="text-xl font-black">{title}</h3>
                    <p className="mt-3 text-sm leading-7 text-[#727272]">
                      {text}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-[#191265] px-5 py-20 text-white md:px-8 md:py-28">
          <div className="mx-auto grid max-w-6xl gap-14 md:grid-cols-[0.85fr_1.15fr] md:items-center">
            <div className="relative mx-auto max-w-sm">
              <div className="absolute -inset-5 rounded-[2.5rem] bg-[#ffe27c]/20 blur-2xl" />
              <img
                src={ABOUT_IMG}
                alt="הילית כספי בפגישה אישית"
                className="relative w-full rounded-[2rem] object-cover shadow-2xl"
              />
            </div>
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#ffe27c]">
                מה כלול
              </p>
              <h2 className="mt-4 text-3xl font-black leading-tight md:text-5xl">
                אתם מקבלים אותי בתוך התהליך
              </h2>
              <div className="mt-8 grid gap-4 sm:grid-cols-2">
                {[
                  "פגישה אישית של 60 דקות עם הילית",
                  "כניסה למאגר הגדול והחכם של הילית",
                  "לפחות 5 הצעות התאמה בתוך 3 חודשים",
                  "הסבר אישי על כל התאמה",
                  "תקשורת אישית עם הילית בוואטסאפ",
                  "חיבורים גם מחוץ למאגר, כשיש התאמה רלוונטית",
                  "אין עלויות נוספות במהלך המסלול",
                  "ממשיכים להיות במאגר גם לאחר 3 החודשים",
                ].map(item => (
                  <div
                    key={item}
                    className="flex items-start gap-3 rounded-2xl border border-white/12 bg-white/7 p-4 text-sm leading-6 text-white/85"
                  >
                    <span className="mt-0.5 text-[#ffe27c]">✓</span>
                    {item}
                  </div>
                ))}
              </div>
              <p className="mt-7 text-sm leading-7 text-white/58">
                הפגישה אורכת 60 דקות ויכולה להתקיים ברמת השרון, בתל אביב או דרך Zoom, לפי בחירתכם.
              </p>
            </div>
          </div>
        </section>

        <section className="bg-white px-5 py-20 md:px-8 md:py-28">
          <div className="mx-auto grid max-w-5xl gap-12 md:grid-cols-[0.75fr_1.25fr] md:items-center">
            <div className="flex justify-center">
              <div className="relative">
                <div className="absolute -inset-4 rounded-full bg-[#ffe27c]/45 blur-2xl" />
                <img
                  src={PROFILE_IMG}
                  alt="הילית כספי"
                  className="relative h-56 w-56 rounded-full object-cover shadow-xl md:h-72 md:w-72"
                />
              </div>
            </div>
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#1800ad]">
                למה אני
              </p>
              <h2 className="mt-4 text-3xl font-black md:text-5xl">
                היכולת שלי היא לראות את שני האנשים
              </h2>
              <p className="mt-6 text-base leading-8 text-[#727272] md:text-lg">
                אני מביאה לשידוך שילוב של ניסיון, אינטואיציה, שאלות עומק והיכרות
                עם הדינמיקה שנוצרת בין אנשים. אני לא מחפשת רק מי עומד בדרישות.
                אני מנסה להבין ליד מי אתם יכולים להיות אתם.
              </p>
              <p className="mt-4 text-base leading-8 text-[#727272] md:text-lg">
                במהלך השנים אנשים המליצו עליי בגלל האכפתיות, הדיוק והיכולת שלי
                לחבר בין אנשים שלא תמיד היו מוצאים אחד את השני לבד.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <span className="rounded-full bg-[#f6efe7] px-4 py-2 text-sm font-bold">
                  400 זוגות שיצרתי ביניהם חיבור בשנה האחרונה
                </span>
                <span className="rounded-full bg-[#f6efe7] px-4 py-2 text-sm font-bold">
                  שידוך אישי ולא טכני
                </span>
                <span className="rounded-full bg-[#f6efe7] px-4 py-2 text-sm font-bold">
                  מאגר איכותי ופעיל
                </span>
              </div>
            </div>
          </div>
        </section>

        <section
          id="stories"
          className="bg-[#f6efe7] px-5 py-16 md:px-8 md:py-24"
        >
          <div className="mx-auto max-w-5xl text-center">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#1800ad]">
              מה אומרים אנשים שעברו את הדרך
            </p>
            <h2 className="mt-4 text-3xl font-black md:text-5xl">
              החוויה האישית היא חלק מההתאמה
            </h2>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-8 text-[#727272]">
              לא מציגים כאן הבטחות. מציגים את מה שאנשים הרגישו בתהליך: אכפתיות,
              הבנה, התאמות אחרות וחוויה אנושית יותר.
            </p>
          </div>
          <div className="mx-auto mt-8 max-w-6xl overflow-hidden rounded-[2rem] bg-white shadow-sm">
            <DatabaseTestimonials />
          </div>
          {/* Approved couple photos can be added here when supplied by the owner. */}
        </section>

        <section className="bg-[#fff8e8] px-5 py-14 md:px-8 md:py-20">
          <div className="mx-auto grid max-w-5xl gap-6 md:grid-cols-2 md:items-center">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#8a6500]">
                כבר רכשתם את המאגר?
              </p>
              <h2 className="mt-3 text-3xl font-black">
                המסלול האישי לא מתחיל מאפס
              </h2>
            </div>
            <div className="rounded-3xl border border-[#e8c968] bg-white p-6 text-sm leading-7 text-[#65552a]">
              למי שכבר רכשו את המאגר: מזינים בקופה את הקוד <strong>database299</strong>
              ומקבלים זיכוי של 299 ש״ח על עלות המאגר. הקוד תקף למסלול הזה בלבד.
            </div>
          </div>
        </section>

        <section id="faq" className="bg-white px-5 py-20 md:px-8 md:py-28">
          <div className="mx-auto max-w-4xl">
            <p className="text-center text-sm font-bold uppercase tracking-[0.2em] text-[#1800ad]">
              לפני שמתחילים
            </p>
            <h2 className="mt-4 text-center text-3xl font-black md:text-5xl">
              כל מה שחשוב לדעת
            </h2>
            <div className="mt-10 space-y-4">
              {faq.map(([question, answer]) => (
                <details
                  key={question}
                  className="group rounded-2xl bg-[#f6efe7] p-6"
                >
                  <summary className="cursor-pointer list-none pr-8 text-lg font-black before:float-right before:-mr-7 before:text-2xl before:text-[#1800ad] before:content-['+'] group-open:before:content-['−']">
                    {question}
                  </summary>
                  <p className="mt-4 text-sm leading-7 text-[#727272]">
                    {answer}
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
            <img
              src={PROFILE_IMG}
              alt="הילית כספי"
              className="mx-auto h-20 w-20 rounded-full border-4 border-white/30 object-cover shadow-xl"
            />
            <p className="mt-5 text-sm font-bold uppercase tracking-[0.2em] text-[#ffe27c]">
              הצעד הראשון הוא שיחה איתי
            </p>
            <h2 className="mt-4 text-3xl font-black leading-tight md:text-5xl">
              רוצים שאכיר אתכם ואבדוק מי יכול להתאים לכם?
            </h2>
            <p className="mx-auto mt-6 max-w-2xl text-base leading-8 text-white/72 md:text-lg">
              אפשר להתחיל עכשיו בתשלום המאובטח, או לשלוח לי הודעה קצרה בוואטסאפ
              אם תרצו לשאול שאלה לפני שמתחילים.
            </p>
            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => recordCta("bottom")}
              className="mt-9 inline-flex w-full max-w-md items-center justify-center rounded-2xl bg-[#ffe27c] px-8 py-5 text-lg font-black text-[#191265] shadow-2xl hover:scale-[1.02] hover:bg-white"
            >
              יש לי שאלה לפני שמתחילים
            </a>
            <p className="mt-5 text-xs text-white/45">
              המחיר: ₪2,550 בתשלום חד־פעמי. קוד database299 מיועד רק למי שכבר רכשו את המאגר.
            </p>
          </div>
        </section>

        <section className="bg-[#f6efe7] px-5 py-8 text-center text-xs leading-6 text-[#72665e] md:px-8">
          <p className="mx-auto max-w-4xl">
            המסלול כולל התחייבות לחיפוש ולהצגת 5 הצעות התאמה לפחות, ובמקרה שלא
            נמצאו 5 הצעות בתקופת 3 החודשים, יימשך החיפוש עד השלמתן, בהתאם לתנאי
            השירות. אין התחייבות ששני הצדדים יאשרו את ההיכרות, ימשיכו בקשר או
            שתיווצר זוגיות. פרטי המחיר, הזיכוי, תנאי החברות והביטול יפורטו
            בתקנון המעודכן לפני הרכישה.
          </p>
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
            <Link href="/terms/database" className="hover:text-white">
              תקנון המאגר
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

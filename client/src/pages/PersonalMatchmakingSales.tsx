import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowDown, ArrowLeft, Check, Heart, MessageCircle, Plus, Sparkles } from "lucide-react";
import GrowWallet from "@/components/GrowWallet";
import PersonalMatchmakingStories from "@/components/PersonalMatchmakingStories";
import PersonalMatchmakingJourney from "@/components/PersonalMatchmakingJourney";
import PersonalMatchmakingMedia from "@/components/PersonalMatchmakingMedia";
import PersonalMatchmakingMapBenefit from "@/components/PersonalMatchmakingMapBenefit";
import PersonalMatchmakingUpgradeCredit from "@/components/PersonalMatchmakingUpgradeCredit";
import { track } from "@/lib/track";
import { trackLead, trackViewContent } from "@/lib/metaPixel";
import { PERSONAL_MATCHMAKING_FAQ, PERSONAL_MATCHMAKING_OFFER } from "@shared/personalMatchmakingOffer";
import { personalMatchmakingLaunchFromSearch, PERSONAL_MATCHMAKING_PRIORITY_TEXT } from "@/lib/personalMatchmakingCheckout";
import { isPersonalMatchmakingClickDecemberActive, isPersonalMatchmakingLaunchActive, normalizePersonalMatchmakingCouponCode, PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT, PERSONAL_MATCHMAKING_LAUNCH_END_TEXT } from "@shared/personalMatchmakingLaunch";

const HERO_IMG = "https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-hero_30e4b53c.png";
const ABOUT_IMG = "https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-about_1da3754a.jpg";
const CAMPAIGN = "personal_matchmaking_3m5matches";
const WHATSAPP_URL = "https://wa.me/972552442334?text=" + encodeURIComponent("היי הילית, אשמח לפרטים על קליק אישי, הפגישה איתך והחיפוש האישי אחריה.");
const includes = ["60 דקות איתי, הילית כספי, באופן אישי", "מפת קליק אישית אחרי הפגישה, לדיוק ואישור שלך", "חיפוש ובחירה אישית של לפחות 5 הצעות", "הסבר למה אני מאמינה בכל חיבור", "תקשורת אישית בוואטסאפ לדיוק ההצעות", "כניסה למאגר והמשך חברות גם לאחר המסלול", "המשך חיפוש עד השלמת 5 הצעות, ללא תוספת תשלום"];

export default function PersonalMatchmakingSales() {
  const [showSticky, setShowSticky] = useState(false);
  const [requestedCoupon, setRequestedCoupon] = useState(() => {
    const code = normalizePersonalMatchmakingCouponCode(new URLSearchParams(window.location.search).get("coupon") || undefined);
    return code && ["DATABASE299", "DATABASE10", "CLICK10", "MATCH500", "MATCH800", "LOVE20"].includes(code) ? code : undefined;
  });
  const [entry] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return { email: params.get("email")?.trim() || "", token: params.get("token") || "", launchRequested: personalMatchmakingLaunchFromSearch(window.location.search) };
  });
  const [checkoutVisible, setCheckoutVisible] = useState(false);
  const memberLaunch = isPersonalMatchmakingLaunchActive();
  const clickDecember = requestedCoupon === "CLICK10" && isPersonalMatchmakingClickDecemberActive();
  const showLaunchNotice = memberLaunch && (entry.launchRequested || requestedCoupon === "CLICK10" || requestedCoupon === "DATABASE10") && !["MATCH500", "MATCH800"].includes(requestedCoupon || "");

  useEffect(() => {
    document.title = "שידוך אישי עם הילית כספי | קליק אישי, בדרך לאהבה";
    trackViewContent({ content_name: "קליק אישי עם הילית כספי", content_category: "matchmaking" });
    track({ eventType: "product_click", page: "/personal-matchmaking", utmCampaign: CAMPAIGN, metadata: { product: "personal_matchmaking", promise: "5_plus_matches_3_months" } });
    const onScroll = () => {
      const hero = document.getElementById("pm-hero");
      setShowSticky(Boolean(hero && hero.getBoundingClientRect().bottom < 70));
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    const target = document.getElementById("personal-matchmaking-checkout");
    const observer = target && typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([entry]) => setCheckoutVisible(entry.isIntersecting), { threshold: 0.01 }) : null;
    if (target) observer?.observe(target);
    return () => { window.removeEventListener("scroll", onScroll); observer?.disconnect(); };
  }, []);

  useEffect(() => {
    if (window.location.hash !== "#personal-matchmaking-checkout") return;
    const frame = requestAnimationFrame(() => {
      document.getElementById("personal-matchmaking-checkout")?.scrollIntoView({ behavior: "instant", block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function scrollTo(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
  }
  function goToCheckout(placement: string, withCoupon = false) {
    if (withCoupon) setRequestedCoupon(memberLaunch ? "DATABASE10" : PERSONAL_MATCHMAKING_OFFER.coupon);
    track({ eventType: "product_click", page: "/personal-matchmaking", utmCampaign: CAMPAIGN, metadata: { placement, action: "checkout_scroll", product: "personal_matchmaking" } });
    scrollTo("personal-matchmaking-checkout");
  }
  function selectUpgradeCoupon(code: "MATCH500" | "MATCH800") {
    // One replacement code, never a credit stack or evidence of meeting attendance.
    // GrowWallet keeps the current identity and verifies the server quote before payment.
    setRequestedCoupon(code);
    track({ eventType: "product_click", page: "/personal-matchmaking", metadata: { placement: "upgrade_credit", action: "coupon_prefill", product: "personal_matchmaking", coupon: code } });
  }
  function recordQuestion(placement: string) {
    track({ eventType: "whatsapp_click", page: "/personal-matchmaking", utmCampaign: CAMPAIGN, metadata: { placement, offer: "personal_matchmaking_5_plus_matches" } });
    trackLead({ content_name: "שאלה על קליק אישי" });
  }
  const ctaClass = "pm-primary inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#ffe27c] px-6 py-3.5 text-sm font-bold text-[#191265] hover:bg-[#f7d451] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#b28600] md:text-base";

  return <div className="pm-page min-h-screen bg-[#fbf8f2] font-rubik text-[#191265]" dir="rtl">
    <style>{`
      .pm-page section[id] { scroll-margin-top: 80px; }
      #personal-matchmaking-checkout { scroll-margin-top: 90px; }
      .pm-page button, .pm-page a { transition: background-color 160ms ease-out, transform 160ms ease-out; }
      .pm-page button:active { transform: scale(.98); }
      .pm-page a:focus-visible, .pm-page button:focus-visible, .pm-page summary:focus-visible { outline: 3px solid #b28600; outline-offset: 4px; }
      .pm-page summary::-webkit-details-marker { display:none; }
      .pm-page details[open] .pm-faq-plus { transform: rotate(45deg); }
      .pm-page .pm-step[data-state="active"] { box-shadow: 0 7px 20px rgba(25,18,101,.13); }
      .pm-page .pm-story-track { scrollbar-width: thin; scrollbar-color: #c4b282 transparent; }
      @media (max-width: 767px) { body:has(.pm-page) button[aria-label="חזרה לראש העמוד"] { bottom: max(.75rem, env(safe-area-inset-bottom, 0px)) !important; } }
      @media (prefers-reduced-motion: reduce) { .pm-page *, .pm-page *::before { animation: none !important; transition: none !important; scroll-behavior: auto !important; } }
    `}</style>
    <nav aria-label="ניווט מסלול קליק אישי" className="sticky top-0 z-40 border-b border-white/10 bg-[#191265] text-white">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-2.5 md:px-8">
        <Link href="/" className="py-2 text-base font-bold md:text-lg">הילית כספי<span className="mr-2 hidden text-sm font-normal text-white/60 sm:inline">| קליק אישי</span></Link>
        <div className="hidden gap-6 text-sm text-white/80 lg:flex"><a href="#process">איך זה עובד?</a><a href="#about-hilit">מי אני?</a><a href="#stories">סיפורים מהדרך</a></div>
        <button type="button" onClick={() => goToCheckout("nav")} className="min-h-11 rounded-full border border-[#ffe27c]/60 px-4 py-2 text-xs font-bold text-[#ffe27c] hover:bg-white/10 sm:text-sm">לפרטי המסלול</button>
      </div>
    </nav>
    <main>
      <section id="pm-hero" className="overflow-hidden rounded-b-[2rem] bg-[#191265] text-white md:rounded-b-[3rem]">
        <div className="mx-auto grid max-w-6xl items-center gap-7 px-5 pb-7 pt-7 md:grid-cols-[1.1fr_.9fr] md:gap-14 md:px-8 md:py-14">
          <div>
            <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#ffe27c]/25 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#ffe27c]"><Sparkles size={14} aria-hidden="true"/> קליק אישי · השידוך האישי עם הילית כספי</p>
            <h1 className="max-w-2xl text-[2rem] font-bold leading-[1.22] tracking-tight sm:text-5xl lg:text-[3.6rem]">אהבה שמתאימה לך.<span className="mt-1 block text-[#ffe27c]">שידוך שמתחיל איתי.</span></h1>
            <p className="mt-4 max-w-xl text-[.95rem] leading-7 text-white/90 md:mt-5 md:text-lg md:leading-8">פגישה אישית של <strong className="text-white">60 דקות איתי, הילית כספי</strong>. אני מכירה אותך, מבינה מה חשוב לך, ואחריה מחפשת עבורך <strong className="text-white">לפחות 5 הצעות התאמה לאורך 3 חודשים</strong>, מתוך המאגר וגם ממעגלים נוספים לפי הצורך.</p>
            <p className="mt-3 max-w-lg text-sm leading-7 text-white/75 md:text-base">לא רק פגישת ייעוץ. היכרות אישית שממשיכה לחיפוש ולחיבורים שאני מאמינה בהם. זו הדרך הכי אישית וממוקדת שלי לעזור לך למצוא אהבה.</p>
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 md:mt-7">
              <button type="button" onClick={() => scrollTo("process")} className={ctaClass}>איך הקליק מתחיל? <ArrowDown size={17} aria-hidden="true"/></button>
              <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" onClick={() => recordQuestion("hero_questions")} className="inline-flex min-h-11 items-center gap-1.5 text-xs text-white/90 underline decoration-white/35 underline-offset-4"><MessageCircle size={16} aria-hidden="true"/> לפרטים בוואטסאפ</a>
            </div>
          </div>
          <div className="relative mx-auto w-full max-w-[440px] md:max-w-none">
            <picture>
              <source type="image/webp" srcSet="/manus-storage/hilit-hero-seo-480_e0de1569.webp 480w, /manus-storage/hilit-hero-seo-800_c1688eef.webp 800w" sizes="(min-width: 768px) 480px, calc(100vw - 40px)" />
              <img src={HERO_IMG} alt="הילית כספי, פגישה אישית והיכרות לפני בחירת ההתאמות" width={1080} height={1440} fetchPriority="high" decoding="async" className="aspect-[4/3] w-full rounded-[1.5rem] object-cover object-[50%_24%] md:aspect-[4/5] md:rounded-t-[8rem] md:rounded-b-[2rem]"/>
            </picture>
            <div className="absolute bottom-3 right-3 left-3 flex items-center justify-between gap-3 rounded-xl bg-[#fffdf8]/95 px-4 py-3 text-[#191265] backdrop-blur-sm md:bottom-4 md:right-4 md:left-4">
              <div><p className="text-sm font-bold">נעים להכיר, אני הילית כספי</p><p className="mt-0.5 text-[.7rem] text-[#6b6579]">שדכנית, מאמנת למציאת זוגיות ומרצה</p></div>
              <Heart size={23} className="shrink-0 text-[#a58b4a]" aria-hidden="true"/>
            </div>
          </div>
        </div>
      </section>

      {clickDecember && <aside aria-label="הטבת CLICK10 לקליק אישי" className="mx-auto mt-5 max-w-3xl rounded-2xl border border-[#ded5eb] bg-[#f3eef8] px-5 py-4 text-sm leading-7 text-[#59406f]">
        <p className="font-bold">קוד CLICK10 וגם CLICK מעניקים 10% הנחה על קליק אישי עד {PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT}.</p>
        <p>2,295 ₪ במקום 2,550 ₪, לאחר אימות הקוד בקופה. אפשר לשלם ישירות, ללא מייל אימות. אין שילוב עם קוד אחר. הכניסה למאגר כלולה במסלול לאחר אישור התשלום.</p>
      </aside>}
      {showLaunchNotice && <aside aria-label="הטבת השקה לקליק אישי" className="mx-auto mt-5 max-w-3xl rounded-2xl border border-[#ded5eb] bg-[#f3eef8] px-5 py-4 text-sm leading-7 text-[#59406f]">
        <p className="font-bold">לרגל השקת קליק אישי: 10% הנחה עד {PERSONAL_MATCHMAKING_LAUNCH_END_TEXT}.</p>
        <p>ההנחה מתבקשת אוטומטית מהקישור ומחושבת בקופה. קוד DATABASE10 מקזז 299 ₪ ומעניק 10% על היתרה. אפשר לשלם ישירות, ללא המתנה למייל אימות. הכניסה למאגר כלולה במסלול לאחר אישור התשלום.</p>
        <p>לחברי Plus פעילים שהזכאות שלהם אומתה: 6 הצעות במקום 5. {PERSONAL_MATCHMAKING_PRIORITY_TEXT} גם הטבות אלה מסתיימות באותו מועד.</p>
      </aside>}

      <section id="process" className="px-5 pb-10 pt-9 md:px-8 md:py-16">
        <div className="mx-auto max-w-3xl">
          <p className="text-xs font-medium text-[#8b7137]">הדרך שלנו, במבט אחד</p>
          <h2 className="mt-2 text-2xl font-bold leading-tight md:text-4xl">פגישה אחת. חיפוש אישי.<br className="sm:hidden"/> הזדמנויות חדשות לאהבה.</h2>
          <p className="mt-3 text-sm leading-7 text-[#746c7c]">קודם נפגשים. אחר כך אני בוחרת עבורך הצעות, ואנחנו מדייקים יחד לאורך הדרך. בוחרים שלב כדי לקרוא את הפרטים.</p>
          <PersonalMatchmakingJourney />
          <p className="mt-4 text-xs leading-6 text-[#746c7c]">שלושת החודשים מתחילים בפגישה שלנו. אם לא הושלמו 5 הצעות בתקופה הזו, אני ממשיכה לחפש עד השלמתן ללא תשלום נוסף.</p>
        </div>
      </section>

      <PersonalMatchmakingMapBenefit />

      <section id="why" className="border-y border-[#191265]/8 bg-[#f1eadf] px-5 py-9 md:px-8 md:py-14">
        <div className="mx-auto grid max-w-5xl items-start gap-6 md:grid-cols-[.8fr_1.2fr] md:gap-14">
          <div><p className="text-xs font-medium text-[#806938]">שירות חדש שנולד מהשטח</p><h2 className="mt-2 text-2xl font-bold leading-snug md:text-3xl">״הילית, אני רוצה שתכירי אותי.<br/>ואז תמצאי לי.״</h2></div>
          <div className="space-y-4 text-sm leading-7 text-[#625c6c] md:text-base md:leading-8">
            <p>זה מה ששמעתי שוב ושוב מאנשים במאגר. רצון לשבת איתי, לספר לי על החיים שלהם, ולהרגיש שמי שמחפשת עבורם באמת מכירה אותם.</p>
            <p>קליק אישי נולד בדיוק מהבקשה הזו, וממה שאני הכי אוהבת והכי טובה בו: להכיר אנשים, לזהות חיבור שלא תמיד רואים על הנייר ולתת לו הזדמנות לקרות.</p>
            <p>המאגר נשאר הבסיס הרחב והחכם לחיפוש. כאן מתווספת אליו היכרות אישית איתי, אינטואיציה, ניסיון והחיבורים שלי גם מעבר למאגר. <strong className="font-medium text-[#191265]">לא במקום המאגר. שכבה אישית נוספת, בתוכו ומעבר לו.</strong></p>
          </div>
        </div>
      </section>

      <section id="about-hilit" aria-labelledby="pm-about-title" className="px-5 pt-10 md:px-8 md:pt-16">
        <div className="mx-auto grid max-w-5xl overflow-hidden rounded-3xl border border-[#ded5eb] bg-[#f3eef8] md:grid-cols-[.75fr_1.25fr]">
          <div className="flex items-center gap-4 border-b border-[#ded5eb] p-5 md:flex-col md:items-start md:justify-center md:gap-5 md:border-b-0 md:border-l md:p-8">
            <img src={ABOUT_IMG} alt="הילית כספי, שדכנית, מאמנת למציאת זוגיות ומרצה" width={1536} height={2730} loading="lazy" decoding="async" className="h-28 w-24 shrink-0 rounded-2xl object-cover object-top md:h-48 md:w-40"/>
            <div><p className="text-sm font-bold">נעים להכיר, אני הילית כספי</p><p className="mt-2 text-xs leading-6 text-[#71617f]">שדכנית, מאמנת למציאת זוגיות ומרצה.</p><p className="mt-3 text-sm font-bold leading-6 text-[#59406f]">בשנה האחרונה שידכתי מעל 400 זוגות.</p></div>
          </div>
          <div className="p-5 md:p-8">
            <h2 id="pm-about-title" className="text-2xl font-bold leading-snug md:text-3xl">הכלים חשובים.<br/>האינטואיציה שלי עושה את ההבדל.</h2>
            <div className="mt-4 space-y-4 text-sm leading-7 text-[#625c6c] md:text-base md:leading-8">
              <p>אני פוגשת אנשים דרך המאגר, ההרצאות והעשייה שלי, ומכירה מעגלים רחבים של אנשים איכותיים. החיבורים שלי לא מתחילים ונגמרים באתר.</p>
              <p>מה שמייחד אותי הוא היכולת לראות מעבר לרשימת נתונים. לשמוע איך אדם מדבר, להרגיש מה חשוב לו, ולחשוב על מי שהקצב, ההומור והלב שלו יכולים לפגוש את זה. אני משלבת את האינטואיציה הזו עם היכרות אישית, שאלות עומק והמידע שבמאגר.</p>
              <p>בקליק אישי אני מכירה אותך בעצמי ובוחרת את ההצעות באופן אישי. כל הצעה מגיעה עם הסבר למה אני מאמינה בחיבור הזה. אפשר לשתף אותי במשוב בוואטסאפ, והבחירה אם להתקדם תמיד נשארת שלך.</p>
            </div>
          </div>
        </div>
      </section>

      <section id="stories" className="px-5 py-10 md:px-8 md:py-16">
        <div className="mx-auto max-w-6xl">
          <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div><p className="text-xs font-medium text-[#806938]">מאות חיבורים. סיפורים אישיים.</p><h2 className="mt-2 text-2xl font-bold leading-tight md:text-4xl">הכי מרגש אותי?<br/>מה שקורה אחרי ההיכרות.</h2></div>
            <p className="max-w-sm text-sm leading-7 text-[#625c6c]">מילים מאנשים שהכירו את הדרך שלי.<br/>לכל חיבור סיפור משלו.</p>
          </div>
          <PersonalMatchmakingStories />
          <div className="mt-6 flex flex-wrap items-center gap-4"><button type="button" onClick={() => goToCheckout("stories")} className={ctaClass}>גם אני רוצה לתת לזה הזדמנות <ArrowLeft size={17} aria-hidden="true"/></button><span className="text-xs text-[#746c7c]">הפגישה ובחירת ההצעות איתי, באופן אישי.</span></div>
        </div>
      </section>

      <PersonalMatchmakingMedia />

      <section id="join" className="px-5 py-10 md:px-8 md:py-16">
        <div className="mx-auto max-w-5xl">
          <p className="text-xs font-medium text-[#806938]">הצעד הבא הוא שלנו</p><h2 className="mt-2 mb-6 text-2xl font-bold leading-tight md:text-4xl">נכיר אותך. לא רק את הפרופיל שלך.</h2>
          <div className="grid overflow-hidden rounded-[1.5rem] border border-[#191265]/10 bg-white shadow-[0_16px_50px_rgba(25,18,101,.06)] md:grid-cols-2">
            <div className="bg-[#191265] p-6 text-white md:p-8">
              <p className="text-sm font-medium text-[#ffe27c]">קליק אישי עם הילית כספי</p><h3 className="mt-2 text-xl font-bold">פגישה אחת. חיפוש אישי. חיבורים חדשים.</h3>
              <div className="my-6"><p className="text-sm font-bold">המחיר וההטבות המאומתים מופיעים בסיכום הקופה</p><p className="mt-2 text-xs text-white/75">פריסה עד 5 תשלומים · המשך חיפוש עד השלמת כל 5 או 6 ההצעות במסלול שאושר, ללא תוספת תשלום</p></div>
              <ul className="space-y-3">{includes.map(item => <li key={item} className="flex items-start gap-2 text-sm leading-6 text-white/90"><Check size={16} className="mt-1 shrink-0 text-[#ffe27c]" aria-hidden="true"/>{item}</li>)}</ul>
              <div className="mt-6 rounded-xl border border-[#ffe27c]/30 bg-white/5 p-4"><p className="text-sm font-bold text-[#ffe27c]">כבר שילמת על המאגר?</p><p className="mt-2 text-xs leading-6 text-white/85">קוד <b dir="ltr" className="text-white">{memberLaunch ? "DATABASE10" : "DATABASE299"}</b> {memberLaunch ? `מקזז 299 ₪ ונותן 10% נוספים על היתרה עד ${PERSONAL_MATCHMAKING_LAUNCH_END_TEXT}. אפשר להמשיך ישירות לתשלום, ללא המתנה למייל אימות.` : "מקזז 299 ₪ במסלול קליק אישי בלבד. אפשר להמשיך ישירות לתשלום, ללא מייל אימות."} זהו קיזוז ממחיר המסלול, לא החזר כספי.</p><button type="button" onClick={() => goToCheckout("member_offer", true)} className="mt-2 min-h-11 text-xs font-bold text-[#ffe27c] underline underline-offset-4">להחלת הקוד בקופה</button></div>
            </div>
            <div id="personal-matchmaking-checkout" className="p-5 sm:p-6 md:p-8">
              <h3 className="text-xl font-bold">מכאן מתחילים</h3><p className="mt-2 mb-5 text-sm leading-7 text-[#625c6c]">אחרי אישור התשלום ניצור קשר בתוך יום עסקים לתיאום הפגישה האישית שלנו.</p>
              <PersonalMatchmakingUpgradeCredit selectedCoupon={requestedCoupon} onSelect={selectUpgradeCoupon}/>
              <GrowWallet product="personal_matchmaking" buttonLabel="להצטרפות לקליק אישי" termsPath="/terms/personal-matchmaking" prefillEmail={entry.email || undefined} personalToken={entry.token || undefined} personalMatchmakingLaunchRequested={entry.launchRequested} keepDetailsVisible prefillCoupon={requestedCoupon} onSuccess={() => { window.location.href = "/thank-you/personal-matchmaking"; }}/>
              <p className="mt-4 text-xs leading-6 text-[#746d7c]">הפגישה האישית היא של 60 דקות. 3 החודשים מתחילים ממועד הפגישה בפועל. החיפוש נמשך עד השלמת כל 5 או 6 ההצעות במסלול שאושר, ללא תוספת תשלום. אין התחייבות לדייט או לזוגיות. ללקוחות חדשים, הגישה למאגר כלולה במחיר והשלמת הפרופיל היא שלב נפרד. <Link href="/terms/personal-matchmaking" className="underline underline-offset-2">לתנאי המסלול המלאים</Link></p>
              <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" onClick={() => recordQuestion("checkout_questions")} className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-full border border-[#191265]/20 px-4 py-3 text-xs font-bold hover:bg-[#fbf8f2]"><MessageCircle size={17} aria-hidden="true"/> יש שאלה לפני הרכישה? נדבר בוואטסאפ</a>
            </div>
          </div>
        </div>
      </section>

      <section id="faq" className="border-t border-[#191265]/10 bg-white px-5 py-9 md:px-8 md:py-14"><div className="mx-auto grid max-w-5xl gap-5 md:grid-cols-[.65fr_1.35fr] md:gap-12"><div><p className="text-xs font-medium text-[#806938]">מה עוד חשוב לדעת?</p><h2 className="mt-2 text-2xl font-bold md:text-3xl">שאלות קטנות,<br/>לפני צעד גדול.</h2></div><div>{PERSONAL_MATCHMAKING_FAQ.map(item => <details key={item.question} className="group border-b border-[#191265]/12 py-3"><summary className="flex min-h-11 cursor-pointer list-none items-start justify-between gap-4 py-2 text-sm font-bold"><span>{item.question}</span><Plus size={17} aria-hidden="true" className="pm-faq-plus mt-0.5 shrink-0 transition-transform"/></summary><p className="mt-2 pb-2 text-sm leading-7 text-[#625c6c]">{item.answer}</p></details>)}</div></div></section>

      <section className="bg-[#191265] px-5 py-10 text-center text-white md:px-8 md:py-14"><div className="mx-auto max-w-xl"><Heart size={26} className="mx-auto text-[#ffe27c]" aria-hidden="true"/><h2 className="mt-3 text-2xl font-bold leading-tight md:text-4xl">הסיפור הבא יכול להתחיל<br/>בפגישה שלנו.</h2><button type="button" onClick={() => goToCheckout("final")} className={`${ctaClass} mt-5`}>בואו נתחיל <ArrowLeft size={17} aria-hidden="true"/></button></div></section>

      <section aria-label="לקרוא עוד על שידוך אישי" className="bg-[#f6f1e8] px-5 py-7 md:px-8"><details className="mx-auto max-w-5xl"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-sm font-bold"><span>עוד על שידוך אישי והיכרויות</span><Plus size={17} className="pm-faq-plus shrink-0" aria-hidden="true"/></summary><div className="mt-4 grid gap-3 md:grid-cols-3">{[
        { slug: "personal-matchmaking-how-it-works", title: "שידוך אישי: איך זה עובד ולמי זה מתאים?" },
        { slug: "matchmaker-or-dating-apps", title: "שדכנית או אפליקציות היכרויות?" },
        { slug: "second-chapter-personal-matchmaking", title: "שידוכים לפרק ב: בחירה שמתאימה לחיים היום" },
      ].map(article => <Link key={article.slug} href={`/blog/${article.slug}`} className="flex items-start justify-between gap-3 rounded-xl border border-[#191265]/10 bg-white p-4 text-sm font-medium leading-7">{article.title}<ArrowLeft size={16} className="mt-1 shrink-0" aria-hidden="true"/></Link>)}</div></details></section>
    </main>
    <footer className="bg-[#100c47] px-5 py-6 pb-28 text-xs text-white/75 md:pb-6"><div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4"><Link href="/">הילית כספי</Link><div className="flex flex-wrap gap-5"><Link href="/terms/personal-matchmaking">תקנון קליק אישי וביטול עסקה</Link><Link href="/terms/database">תקנון המאגר</Link><Link href="/privacy">פרטיות</Link></div></div></footer>
    {showSticky && !checkoutVisible && <div data-testid="pm-mobile-sticky" className="fixed bottom-0 inset-x-0 z-30 flex items-center justify-between gap-3 border-t border-[#191265]/15 bg-[#fffdf9]/95 pl-4 pr-16 py-2.5 pb-[max(.625rem,env(safe-area-inset-bottom))] shadow-lg backdrop-blur md:hidden"><a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" onClick={() => recordQuestion("sticky_questions")} aria-label="פרטים נוספים על קליק אישי בוואטסאפ" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#191265]/20"><MessageCircle size={21} aria-hidden="true"/></a><button type="button" onClick={() => goToCheckout("mobile_sticky")} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full bg-[#ffe27c] px-4 py-3 text-sm font-bold">נשמע כמו הקליק שלי <ArrowLeft size={16} aria-hidden="true"/></button></div>}
  </div>;
}

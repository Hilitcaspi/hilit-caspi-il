import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, Check, Heart, MessageCircle, Plus, ShieldCheck } from "lucide-react";
import GrowWallet from "@/components/GrowWallet";
import PersonalMatchmakingStories from "@/components/PersonalMatchmakingStories";
import { track } from "@/lib/track";
import { trackLead, trackViewContent } from "@/lib/metaPixel";
import { PERSONAL_MATCHMAKING_FAQ, PERSONAL_MATCHMAKING_OFFER } from "@shared/personalMatchmakingOffer";
import { PERSONAL_MATCHMAKING_MEDIA } from "@shared/personalMatchmakingMedia";

const HERO_IMG = "https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-hero_30e4b53c.png";
const ABOUT_IMG = "https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-about_1da3754a.jpg";
const CAMPAIGN = "personal_matchmaking_3m5matches";
const WHATSAPP_URL = "https://wa.me/972552442334?text=" + encodeURIComponent("היי הילית, יש לי שאלה על קליק אישי, המסלול האישי עם פגישה איתך ו־5 הצעות התאמה.");

const steps = [
  { num: "01", title: "קובעים פגישה איתי", text: "מצטרפים למסלול כאן באתר. לאחר אישור התשלום ניצור קשר בתוך יום עסקים ונקבע את הפגישה האישית שלנו." },
  { num: "02", title: "אני מכירה את האדם שמאחורי הפרופיל", text: "60 דקות איתי, הילית כספי. נדבר על החיים, הרצונות ומה באמת חשוב בקשר הבא. ברמת השרון, בתל אביב או ב־Zoom." },
  { num: "03", title: "מכאן, אני מחפשת עבורך", text: "מיד אחרי הפגישה מתחיל החיפוש. אני מחברת בין ההיכרות שלנו, המידע במאגר והאינטואיציה שלי, ובמידת הצורך פונה גם למעגלים נוספים." },
  { num: "04", title: "חיבורים שאני מאמינה בהם", text: "לפחות 5 הצעות התאמה לאורך 3 חודשים מהפגישה, עם הסבר אישי ודיוק בוואטסאפ. אם לא הושלמו 5 בזמן הזה, ממשיכים לחפש עד השלמתן ללא תשלום נוסף." },
];
const includes = ["פגישה אישית של 60 דקות עם הילית עצמה", "חיפוש ובחירה אישית של לפחות 5 הצעות", "הסבר למה אני מאמינה בכל חיבור", "תקשורת אישית בוואטסאפ לדיוק ההצעות", "כניסה למאגר והמשך חברות גם לאחר המסלול", "חיפוש נוסף עד השלמת 5 הצעות, ללא תוספת תשלום"];

export default function PersonalMatchmakingSales() {
  const [showSticky, setShowSticky] = useState(false);
  const [couponRequested, setCouponRequested] = useState(() => new URLSearchParams(window.location.search).get("coupon")?.toUpperCase() === PERSONAL_MATCHMAKING_OFFER.coupon);
  const [checkoutVisible, setCheckoutVisible] = useState(false);

  useEffect(() => {
    document.title = "שידוך אישי עם הילית כספי | קליק אישי, בדרך לאהבה";
    trackViewContent({ content_name: "קליק אישי עם הילית כספי", content_category: "matchmaking" });
    track({ eventType: "product_click", page: "/personal-matchmaking", utmCampaign: CAMPAIGN, metadata: { product: "personal_matchmaking", promise: "5_plus_matches_3_months" } });
    const onScroll = () => setShowSticky(window.scrollY > 450);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    const target = document.getElementById("personal-matchmaking-checkout");
    const observer = target ? new IntersectionObserver(([entry]) => setCheckoutVisible(entry.isIntersecting), { threshold: 0.08 }) : null;
    if (target) observer?.observe(target);
    return () => { window.removeEventListener("scroll", onScroll); observer?.disconnect(); };
  }, []);

  function goToCheckout(placement: string, withCoupon = false) {
    if (withCoupon) setCouponRequested(true);
    track({ eventType: "product_click", page: "/personal-matchmaking", utmCampaign: CAMPAIGN, metadata: { placement, action: "checkout_scroll", product: "personal_matchmaking" } });
    document.getElementById("personal-matchmaking-checkout")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }
  function recordQuestion() {
    track({ eventType: "whatsapp_click", page: "/personal-matchmaking", utmCampaign: CAMPAIGN, metadata: { placement: "checkout_questions", offer: "personal_matchmaking_5_plus_matches" } });
    trackLead({ content_name: "שאלה על קליק אישי" });
  }
  const ctaClass = "pm-primary inline-flex min-h-14 items-center justify-center gap-3 rounded-full bg-[#ffe27c] px-7 py-4 text-base font-bold text-[#191265] hover:bg-[#f7d451] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#b28600]";

  return <div className="pm-page min-h-screen bg-[#fbf8f2] font-rubik text-[#191265]" dir="rtl">
    <style>{`
      .pm-page section[id] { scroll-margin-top: 90px; }
      #personal-matchmaking-checkout { scroll-margin-top: 90px; }
      .pm-page button, .pm-page a { transition: background-color 160ms ease-out, transform 160ms ease-out; }
      .pm-page button:active { transform: scale(.98); }
      .pm-page a:focus-visible, .pm-page summary:focus-visible { outline: 3px solid #b28600; outline-offset: 4px; }
      .pm-page summary::-webkit-details-marker { display:none; }
      .pm-page details[open] .pm-faq-plus { transform: rotate(45deg); }
      @media (prefers-reduced-motion: reduce) { .pm-page *, .pm-page *::before { transition: none !important; scroll-behavior: auto !important; } }
    `}</style>
    <nav aria-label="ניווט מסלול קליק אישי" className="sticky top-0 z-40 border-b border-white/10 bg-[#191265] text-white">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-3 md:px-8">
        <Link href="/" className="text-lg font-bold">הילית כספי<span className="mr-2 hidden text-sm font-normal text-white/60 sm:inline">| קליק אישי</span></Link>
        <div className="hidden gap-6 text-sm text-white/80 lg:flex"><a href="#process">התהליך</a><a href="#stories">סיפורים מהדרך</a><a href="#faq">שאלות נפוצות</a></div>
        <button type="button" onClick={() => goToCheckout("nav")} className="rounded-full bg-[#ffe27c] px-5 py-2.5 text-sm font-bold text-[#191265]">להצטרפות למסלול</button>
      </div>
    </nav>
    <main>
      <section className="overflow-hidden bg-[#191265] text-white">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 pb-14 pt-12 md:grid-cols-[1.15fr_.85fr] md:gap-16 md:px-8 md:py-20">
          <div>
            <p className="mb-5 flex items-center gap-2 text-sm font-medium text-[#ffe27c]"><Heart size={17} aria-hidden="true"/> קליק אישי · השידוך האישי עם הילית כספי</p>
            <h1 className="max-w-2xl text-[2.15rem] font-bold leading-[1.2] tracking-tight sm:text-5xl lg:text-[4.25rem]">אהבה שמתאימה לך.<span className="mt-2 block text-[#ffe27c]">שידוך שמתחיל איתי.</span></h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-white/85">נפגשים. מכירים באמת. ואז אני מחפשת עבורך חיבורים שאני מאמינה בהם. זו הדרך הכי אישית וממוקדת שלי לעזור לך למצוא אהבה.</p>
            <p className="mt-5 max-w-xl text-base leading-7 text-white/75">פגישה אישית של <strong className="text-white">60 דקות איתי</strong>, ואחריה <strong className="text-white">לפחות 5 הצעות התאמה בתוך 3 חודשים</strong>. מתוך המאגר וגם ממעגלים נוספים, לפי הצורך.</p>
            <div className="mt-8 flex flex-wrap items-center gap-4"><button type="button" onClick={() => goToCheckout("hero")} className={ctaClass}>אני רוצה להתחיל <ArrowLeft size={19} aria-hidden="true"/></button><span className="text-sm text-white/80"><b className="text-lg text-white">2,550 ₪</b> · תשלום חד־פעמי</span></div>
            <p className="mt-4 text-sm leading-6 text-white/65">כבר שילמת על המאגר? <button type="button" onClick={() => goToCheckout("hero_member", true)} className="font-medium text-[#ffe27c] underline underline-offset-4">קוד database299 מעניק זיכוי של 299 ₪</button></p>
            <p className="mt-5 flex items-start gap-2 text-xs leading-5 text-white/65"><ShieldCheck size={16} className="shrink-0" aria-hidden="true"/> אחרי אישור התשלום ניצור קשר בתוך יום עסקים לתיאום הפגישה.</p>
          </div>
          <div className="relative mx-auto w-full max-w-[360px] md:max-w-none">
            <img src={HERO_IMG} alt="הילית כספי, פגישה אישית והיכרות לפני בחירת ההתאמות" width={1080} height={1440} fetchPriority="high" decoding="async" className="aspect-[4/5] w-full rounded-t-[10rem] rounded-b-[2rem] object-cover object-top"/>
            <div className="absolute -bottom-5 right-4 left-4 rounded-2xl bg-[#fffdf8] p-5 text-[#191265] shadow-xl"><p className="text-lg font-bold">״בשנה האחרונה שידכתי מעל 400 זוגות.״</p><p className="mt-1 text-sm text-[#6b6579]">ועכשיו אני רוצה להכיר גם את הסיפור שלך. הילית</p></div>
          </div>
        </div>
      </section>
      <section aria-label="המסלול במבט אחד" className="border-b border-[#191265]/10 bg-[#f3ecdf] px-5 py-7 md:px-8">
        <div className="mx-auto grid max-w-6xl grid-cols-3 gap-3 text-center"><div><b className="block text-2xl md:text-3xl">60 דקות</b><span className="mt-1 block text-xs leading-5 text-[#665f70] md:text-sm">פגישה עם הילית עצמה</span></div><div className="border-x border-[#191265]/15"><b className="block text-2xl md:text-3xl">5 הצעות לפחות</b><span className="mt-1 block text-xs leading-5 text-[#665f70] md:text-sm">בחירה אישית אחרי ההיכרות</span></div><div><b className="block text-2xl md:text-3xl">3 חודשים</b><span className="mt-1 block text-xs leading-5 text-[#665f70] md:text-sm">והמשך חיפוש עד השלמת 5</span></div></div>
      </section>
      <section id="why" className="px-5 py-16 md:px-8 md:py-24">
        <div className="mx-auto grid max-w-5xl gap-10 md:grid-cols-[.9fr_1.1fr] md:gap-16">
          <div><p className="text-sm font-medium text-[#806938]">שירות חדש שנולד מהשטח</p><h2 className="mt-4 text-3xl font-bold leading-tight md:text-4xl">״הילית, אני רוצה שתכירי אותי. ואז תמצאי לי.״</h2></div>
          <div className="space-y-5 text-base leading-8 text-[#625c6c]"><p>זה מה ששמעתי שוב ושוב מאנשים במאגר. לא עוד רשימה של פרופילים, אלא מישהי שתשב מולם, תבין את החיים שלהם ותראה את האדם שיכול להתאים להם.</p><p>קליק אישי נולד בדיוק מהבקשה הזו, וממה שאני הכי אוהבת והכי טובה בו: להכיר אנשים, לזהות חיבור שלא תמיד רואים על הנייר ולתת לו הזדמנות לקרות.</p><p>המאגר נשאר הבסיס הרחב והחכם לחיפוש. כאן מתווספת אליו היכרות אישית איתי, אינטואיציה, ניסיון והחיבורים שלי גם מעבר למאגר. <strong className="font-medium text-[#191265]">לא במקום המאגר. הרבה יותר אישי בתוכו ומעבר לו.</strong></p></div>
        </div>
      </section>
      <section id="process" className="bg-white px-5 py-16 md:px-8 md:py-24">
        <div className="mx-auto max-w-6xl"><div className="max-w-2xl"><p className="text-sm font-medium text-[#806938]">מהרכישה ועד ההיכרות הבאה</p><h2 className="mt-3 text-3xl font-bold leading-tight md:text-4xl">קודם נפגשים. אחר כך מחברים.</h2><p className="mt-4 text-base leading-7 text-[#625c6c]">מסלול ברור, עם אדם אמיתי שמכיר אותך ומוביל את החיפוש.</p></div>
          <div className="mt-10 grid gap-8 md:grid-cols-2 lg:grid-cols-4">{steps.map(step => <article key={step.num} className="border-t border-[#191265]/20 pt-5"><span className="text-sm font-medium text-[#9e8240]">{step.num}</span><h3 className="mt-4 text-xl font-bold leading-7">{step.title}</h3><p className="mt-4 text-sm leading-7 text-[#625c6c]">{step.text}</p></article>)}</div>
          <div className="mt-10 rounded-2xl bg-[#fbf8f2] px-6 py-5 text-sm leading-7 text-[#625c6c]"><strong className="text-[#191265]">אין צורך לנחש מה קורה עכשיו.</strong> כל הצעה מגיעה עם הסבר למה אני מאמינה בחיבור הזה. אפשר לשתף אותי במשוב בוואטסאפ, כדי שההצעה הבאה תהיה מדויקת יותר. פרטי הקשר נחשפים רק אחרי אישור שני הצדדים.</div>
        </div>
      </section>
      <section id="about-hilit" className="px-5 py-16 md:px-8 md:py-24">
        <div className="mx-auto grid max-w-5xl items-start gap-10 md:grid-cols-[.8fr_1.2fr] md:gap-16">
          <div className="relative">
            <img src={ABOUT_IMG} alt="הילית כספי, שדכנית, מאמנת למציאת זוגיות ומרצה" loading="lazy" decoding="async" width={1536} height={2730} className="aspect-[4/5] max-h-[530px] w-full rounded-[2rem] object-cover object-top"/>
            <div className="mx-4 -mt-10 relative rounded-2xl bg-[#191265] p-5 text-white shadow-lg"><b className="text-3xl text-[#ffe27c]">מעל 400 זוגות</b><p className="mt-2 text-sm leading-6 text-white/80">שידכתי בשנה האחרונה. מאחורי כל חיבור יש שני אנשים וסיפור חדש.</p></div>
          </div>
          <div>
            <p className="text-sm font-medium text-[#806938]">נעים להכיר, אני הילית כספי</p>
            <h2 className="mt-3 text-3xl font-bold leading-tight md:text-4xl">הכלים חשובים.<br/>האינטואיציה שלי עושה את ההבדל.</h2>
            <p className="mt-6 text-base leading-8 text-[#625c6c]">אני שדכנית, מאמנת למציאת זוגיות ומרצה. אני פוגשת אנשים דרך המאגר, ההרצאות והעשייה שלי, ומכירה מעגלים רחבים של אנשים איכותיים. החיבורים שלי לא מתחילים ונגמרים באתר.</p>
            <p className="mt-4 text-base leading-8 text-[#625c6c]">מה שמייחד אותי הוא היכולת לראות מעבר לרשימת נתונים. לשמוע איך אדם מדבר, להרגיש מה חשוב לו, ולחשוב על מי שהקצב, ההומור והלב שלו יכולים לפגוש את זה. אני משלבת את האינטואיציה הזו עם היכרות אישית, שאלות עומק והמידע שבמאגר.</p>
            <p className="mt-4 text-base leading-8 text-[#625c6c]">גם עם קריירה מצליחה, משפחה וחיים מלאים, לא תמיד פשוט לפגוש את האדם הנכון. בקליק אישי אני מכירה אותך בעצמי, מקשיבה למה שחשוב לך ומחפשת חיבורים שאני מאמינה בהם, מתוך המאגר וגם במעגלים נוספים לפי הצורך.</p>
            <p className="mt-4 text-base leading-8 text-[#625c6c]">לצד ההעדפות שלך, יכולות להגיע גם הצעות שלא היו עולות בחיפוש עצמאי. כל הצעה תגיע עם הסבר למה אני חושבת ששווה להכיר, וההחלטה להתקדם נשארת שלך.</p>
            <button type="button" onClick={() => goToCheckout("personal_story")} className="mt-6 inline-flex items-center gap-2 font-bold underline underline-offset-4">זה בדיוק מה שחיפשתי <ArrowLeft size={17} aria-hidden="true"/></button>
          </div>
        </div>
      </section>
      <section aria-label="עוד היכרות עם הילית" className="px-5 pb-16 md:px-8 md:pb-20">
        <div className="mx-auto grid max-w-5xl overflow-hidden rounded-[2rem] border border-[#191265]/10 bg-white sm:grid-cols-[.7fr_1.3fr]">
          <img src={PERSONAL_MATCHMAKING_MEDIA.podcastImage} alt="הילית כספי בהקלטת הפודקאסט" width={1179} height={2556} loading="lazy" decoding="async" className="h-56 w-full object-cover object-[50%_35%] sm:h-full sm:max-h-80"/>
          <div className="p-7 md:p-9"><p className="text-sm font-medium text-[#806938]">עוד זווית על הדרך שלי</p><h2 className="mt-3 text-2xl font-bold leading-tight">לפני שניפגש, אפשר להכיר קצת יותר.</h2><p className="mt-4 text-sm leading-7 text-[#625c6c]">על היכרויות, זוגיות והחיבורים שלא תמיד רואים על הנייר. כאן אפשר לקרוא עליי ולפגוש את התוכן שלי.</p><div className="mt-5 flex flex-wrap gap-x-5 gap-y-4">{PERSONAL_MATCHMAKING_MEDIA.links.map(link => <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4">{link.label}<ArrowLeft size={14} aria-hidden="true"/></a>)}</div></div>
        </div>
      </section>
      <section id="stories" className="bg-[#f1eadf] px-5 py-16 md:px-8 md:py-20">
        <div className="mx-auto max-w-6xl"><div className="mb-9 max-w-2xl"><p className="text-sm font-medium text-[#806938]">מאות חיבורים. סיפורים אישיים.</p><h2 className="mt-3 text-3xl font-bold leading-tight md:text-4xl">הכי מרגש אותי?<br/>לשמוע מה קרה אחרי ההיכרות.</h2><p className="mt-4 text-base leading-7 text-[#625c6c]">מילים מאנשים שהכירו את הדרך שלי. לכל חיבור סיפור משלו.</p></div><PersonalMatchmakingStories /></div>
      </section>
      <section id="join" className="px-5 py-16 md:px-8 md:py-24">
        <div className="mx-auto max-w-6xl"><p className="text-sm font-medium text-[#806938]">הצעד הבא בדרך לאהבה</p><h2 className="mt-3 mb-10 text-3xl font-bold leading-tight md:text-4xl">נכיר אותך. לא רק את הפרופיל שלך.</h2>
          <div className="grid overflow-hidden rounded-[2rem] border border-[#191265]/10 bg-white shadow-[0_16px_50px_rgba(25,18,101,.06)] md:grid-cols-2">
            <div className="bg-[#191265] p-7 text-white md:p-10"><p className="text-sm font-medium text-[#ffe27c]">קליק אישי עם הילית כספי</p><h3 className="mt-3 text-2xl font-bold">פגישה אחת. חיפוש אישי. חיבורים חדשים.</h3><div className="my-7"><span className="text-5xl font-bold">{PERSONAL_MATCHMAKING_OFFER.price.toLocaleString("he-IL")} ₪</span><p className="mt-2 text-sm text-white/65">תשלום חד־פעמי · הכניסה למאגר כלולה</p></div>
              <ul className="space-y-4">{includes.map(item => <li key={item} className="flex items-start gap-3 text-sm leading-6 text-white/85"><Check size={17} className="mt-1 shrink-0 text-[#ffe27c]" aria-hidden="true"/>{item}</li>)}</ul>
              <div className="mt-8 rounded-2xl border border-[#ffe27c]/35 bg-white/5 p-5"><p className="font-bold text-[#ffe27c]">כבר שילמת על המאגר?</p><p className="mt-2 text-sm leading-6 text-white/80">קוד <b dir="ltr" className="text-white">database299</b> מזכה ב־299 ₪. אחרי החלת הקוד בקופה משלמים <b className="text-white">2,251 ₪</b>.</p><button type="button" onClick={() => goToCheckout("member_offer", true)} className="mt-3 text-sm font-bold text-[#ffe27c] underline underline-offset-4">להזין את הקוד בקופה</button></div>
            </div>
            <div id="personal-matchmaking-checkout" className="p-7 md:p-10"><h3 className="text-2xl font-bold">מכאן מתחילים</h3><p className="mt-3 mb-6 text-sm leading-7 text-[#625c6c]">ממלאים פרטים ומשלימים תשלום מאובטח. ניצור קשר בתוך יום עסקים לתיאום הפגישה האישית עם הילית.</p>
              <GrowWallet product="personal_matchmaking" buttonLabel="להצטרפות לקליק אישי" termsPath="/terms/personal-matchmaking" prefillCoupon={couponRequested ? PERSONAL_MATCHMAKING_OFFER.coupon : undefined} onSuccess={(result) => {
                window.location.href = "/thank-you/personal-matchmaking";
              }}/>
              <p className="mt-5 text-xs leading-6 text-[#746d7c]">החיפוש מתחיל לאחר הפגישה. היעד הוא לפחות 5 הצעות בתוך 3 חודשים; אם לא הושלמו, החיפוש נמשך עד השלמתן. אין התחייבות לדייט או לזוגיות. <Link href="/terms/personal-matchmaking" className="underline underline-offset-2">לתנאי המסלול המלאים</Link></p>
              <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" onClick={recordQuestion} className="mt-6 inline-flex items-center gap-2 text-sm font-medium underline underline-offset-4"><MessageCircle size={17} aria-hidden="true"/> יש שאלה לפני הרכישה? אפשר לדבר בוואטסאפ</a>
            </div>
          </div>
        </div>
      </section>
      <section id="faq" className="border-t border-[#191265]/10 bg-white px-5 py-16 md:px-8 md:py-20"><div className="mx-auto grid max-w-6xl gap-8 md:grid-cols-[.65fr_1.35fr] md:gap-16"><div><p className="text-sm font-medium text-[#806938]">כדי שהכול יהיה ברור</p><h2 className="mt-3 text-3xl font-bold leading-tight md:text-4xl">לפני שמתחילים</h2><p className="mt-4 text-sm leading-7 text-[#625c6c]">הדרך אישית. ההתחייבות ברורה. כאן התשובות למה שחשוב לדעת.</p></div><div>{PERSONAL_MATCHMAKING_FAQ.map(item => <details key={item.question} className="group border-b border-[#191265]/15 py-5"><summary className="flex cursor-pointer list-none items-start justify-between gap-5 text-base font-bold"><span>{item.question}</span><Plus size={19} aria-hidden="true" className="pm-faq-plus mt-1 shrink-0 transition-transform"/></summary><p className="mt-4 text-sm leading-7 text-[#625c6c]">{item.answer}</p></details>)}</div></div></section>
      <section className="bg-[#191265] px-5 py-16 text-center text-white md:px-8 md:py-20"><div className="mx-auto max-w-2xl"><p className="text-sm text-[#ffe27c]">הילית כספי · קליק אישי</p><h2 className="mt-4 text-3xl font-bold leading-tight md:text-5xl">הסיפור הבא יכול להתחיל<br/>בפגישה שלנו.</h2><p className="mt-5 text-base leading-8 text-white/75">אני רוצה להכיר אותך, להבין מה חשוב לך ולחפש חיבורים שבאמת שווה לתת להם הזדמנות.</p><button type="button" onClick={() => goToCheckout("final")} className={`${ctaClass} mt-7`}>אני רוצה להתחיל <ArrowLeft size={19} aria-hidden="true"/></button><p className="mt-4 text-xs text-white/60">2,550 ₪ · תשלום חד־פעמי · קשר לתיאום בתוך יום עסקים</p></div></section>
      <section aria-label="לקרוא עוד על שידוך אישי" className="border-t border-[#191265]/10 bg-[#f6f1e8] px-5 py-12 md:px-8">
        <div className="mx-auto max-w-6xl">
          <p className="text-sm font-medium text-[#806938]">לבחור בדרך שמתאימה לך</p>
          <h2 className="mt-2 text-2xl font-bold">עוד על שידוך אישי והיכרויות</h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {[
              { slug: "personal-matchmaking-how-it-works", title: "שידוך אישי: איך זה עובד ולמי זה מתאים?", text: "מה כוללים הפגישה והחיפוש, ומה חשוב לבדוק לפני שבוחרים שירות." },
              { slug: "matchmaker-or-dating-apps", title: "שדכנית או אפליקציות היכרויות?", text: "לא אותה דרך במחיר אחר. ההבדלים שיכולים לעזור לך לבחור." },
              { slug: "second-chapter-personal-matchmaking", title: "שידוכים לפרק ב: בחירה שמתאימה לחיים היום", text: "איך נותנים מקום לרצונות, לקצב החיים ולמה שחשוב לך בקשר חדש." },
            ].map(article => <Link key={article.slug} href={`/blog/${article.slug}`} className="rounded-2xl border border-[#191265]/10 bg-white p-5 transition-colors hover:border-[#191265]/35 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#191265]"><h3 className="text-base font-bold leading-7">{article.title}</h3><p className="mt-2 text-sm leading-7 text-[#625c6c]">{article.text}</p><span className="mt-4 inline-flex items-center gap-2 text-sm font-bold">לקריאה <ArrowLeft size={15} aria-hidden="true" /></span></Link>)}
          </div>
        </div>
      </section>
    </main>
    <footer className="bg-[#100c47] px-5 py-7 pb-28 text-sm text-white/65 md:pb-7"><div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4"><Link href="/">הילית כספי</Link><div className="flex flex-wrap gap-5"><Link href="/terms/personal-matchmaking">תקנון קליק אישי וביטול עסקה</Link><Link href="/terms/database">תקנון המאגר</Link><Link href="/privacy">פרטיות</Link></div></div></footer>
    {showSticky && !checkoutVisible && <div className="fixed bottom-0 inset-x-0 z-30 flex items-center justify-between gap-4 border-t border-[#191265]/15 bg-[#fffdf9]/95 px-5 py-3 pb-[max(.75rem,env(safe-area-inset-bottom))] shadow-lg backdrop-blur md:hidden"><div><b className="text-sm">קליק אישי</b><p className="text-xs text-[#625c6c]">2,550 ₪ · תשלום חד־פעמי</p></div><button type="button" onClick={() => goToCheckout("mobile_sticky")} className="rounded-full bg-[#ffe27c] px-5 py-3 text-sm font-bold">להתחיל עכשיו</button></div>}
  </div>;
}

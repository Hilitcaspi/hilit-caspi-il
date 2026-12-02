import React from "react";
import { ArrowLeft, Check, HeartHandshake } from "lucide-react";
import { PERSONAL_MATCHMAKING_OFFER as OFFER } from "@shared/personalMatchmakingOffer";

export default function PersonalMatchmakingFeature({ placement = "home_products", variant = "featured" }: { placement?: string; variant?: "featured" | "card" }) {
  const productLink = `/personal-matchmaking?from=${encodeURIComponent(placement)}`;
  if (variant === "card") {
    return (
      <article data-testid="personal-matchmaking-feature" data-variant="card" className="flex w-full flex-col rounded-3xl border border-[#ffe27c]/60 bg-[#f5eedc] p-6 text-right text-[#191265] shadow-lg">
        <div className="mb-4 flex items-start justify-between gap-3">
          <span className="rounded-full bg-[#191265] px-3 py-1 text-xs font-bold text-[#ffe27c]">שירות השידוכים האישי החדש</span>
          <HeartHandshake className="h-8 w-8 shrink-0" aria-hidden="true" />
        </div>
        <h3 className="mb-1 text-xl font-black">קליק אישי</h3>
        <p className="mb-3 text-lg font-black">{OFFER.price.toLocaleString("he-IL")} ₪</p>
        <p className="mb-4 text-sm leading-7 text-[#191265]/80">פגישה של 60 דקות עם הילית עצמה, ואחריה חיפוש אישי ובחירה של הצעות מתוך המאגר וממעגלים נוספים לפי הצורך.</p>
        <ul className="mb-4 space-y-2 text-sm font-medium">
          {["לפחות 5 הצעות התאמה במהלך 3 חודשים מהפגישה", "המאגר כלול. תקשורת אישית לדיוק ההצעות"].map(text => <li key={text} className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{text}</li>)}
        </ul>
        <p className="mb-5 text-xs leading-6 text-[#191265]/75">כבר שילמת על המאגר? {OFFER.coupon} מקזז {OFFER.credit} ₪. המחיר לאחר החלת הקוד: {OFFER.memberPrice.toLocaleString("he-IL")} ₪.</p>
        <a href={productLink} className="mt-auto inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#191265] px-4 py-3 text-center text-sm font-black text-white transition-colors hover:bg-[#332477] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#191265] active:scale-[.97]">לכל הפרטים ולהצטרפות לקליק אישי <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" /></a>
        <p className="mt-4 text-xs leading-6 text-[#191265]/65">אם לא הושלמו 5 הצעות, ממשיכים עד השלמתן ללא תוספת תשלום, לפי תנאי השירות. ההתחייבות היא להצעות, לא לדייטים או לזוגיות.</p>
      </article>
    );
  }
  return (
    <article data-testid="personal-matchmaking-feature" className="relative overflow-hidden rounded-3xl border border-[#ffe27c]/50 bg-[#f5eedc] text-[#191265] shadow-[0_18px_50px_rgba(0,0,0,.12)] md:grid md:grid-cols-[1.35fr_.65fr]">
      <div className="relative z-10 p-7 md:p-9">
        <span className="inline-flex items-center gap-2 rounded-full bg-[#191265] px-3 py-1.5 text-xs font-bold text-[#ffe27c]"><HeartHandshake className="h-4 w-4" aria-hidden="true" /> שירות השידוכים האישי החדש</span>
        <h3 className="mt-5 text-3xl font-black md:text-4xl">קליק אישי</h3>
        <p className="mt-3 max-w-xl text-xl font-bold leading-8">נפגשים באמת. כדי למצוא חיבור ששווה להכיר.</p>
        <p className="mt-3 max-w-xl text-sm leading-7 text-[#191265]/75">שירות שנולד מהשטח ומהכוח של הילית לחבר בין אנשים. היכרות אישית איתך, אינטואיציה ובחירה של הצעות מתוך המאגר וממעגלים נוספים לפי הצורך.</p>
        <ul className="my-5 space-y-2 text-sm font-medium">
          {["פגישה של 60 דקות עם הילית עצמה", "לפחות 5 הצעות התאמה במהלך 3 חודשים", "כניסה למאגר ותקשורת אישית לדיוק ההצעות"].map(text => <li key={text} className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{text}</li>)}
        </ul>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <strong className="text-3xl font-black">{OFFER.price.toLocaleString("he-IL")} ₪</strong><span className="text-sm text-[#191265]/70">תשלום חד־פעמי. המאגר כלול.</span>
        </div>
        <p className="mt-2 text-xs leading-6 text-[#191265]/75">כבר שילמת על המאגר? הקוד {OFFER.coupon} מקזז {OFFER.credit} ₪. המחיר לאחר החלת הקוד: {OFFER.memberPrice.toLocaleString("he-IL")} ₪.</p>
        <a href={productLink} className="mt-5 inline-flex min-h-12 items-center justify-center gap-3 rounded-xl bg-[#191265] px-6 py-3 text-sm font-black text-white transition-colors hover:bg-[#332477] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#191265] active:scale-[.97]">לכל הפרטים ולהצטרפות לקליק אישי <ArrowLeft className="h-4 w-4" aria-hidden="true" /></a>
        <p className="mt-4 max-w-xl text-xs leading-6 text-[#191265]/65">אם לא הושלמו 5 הצעות בתקופה הזו, החיפוש נמשך עד השלמתן ללא תוספת תשלום, לפי תנאי השירות. ההתחייבות היא להצעות, לא לדייטים או לזוגיות. אחרי אישור התשלום ניצור קשר בתוך יום עסקים לתיאום הפגישה.</p>
      </div>
      <div className="relative hidden min-h-full md:block">
        <img src="https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-about_1da3754a.jpg" alt="הילית כספי, הפגישה ובחירת ההצעות בקליק אישי הן איתה באופן אישי" loading="lazy" decoding="async" width="1536" height="2730" className="absolute inset-0 h-full w-full object-cover object-[center_30%]" />
        <div className="absolute inset-0 bg-gradient-to-l from-[#f5eedc]/15 to-transparent" />
      </div>
    </article>
  );
}

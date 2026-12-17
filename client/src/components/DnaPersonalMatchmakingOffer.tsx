import { ArrowLeft, Check } from "lucide-react";

export const DNA_PERSONAL_MATCHMAKING_HREF = "/personal-matchmaking?from=dna_result";

export default function DnaPersonalMatchmakingOffer({ onContinue }: { onContinue: () => void }) {
  return (
    <section
      aria-labelledby="dna-click-offer-title"
      data-testid="dna-result-personal-matchmaking-offer"
      className="!mt-12 border-t border-[#ded5eb] pt-8 text-right text-[#191265]"
    >
      <p data-testid="dna-click-offer-kicker" className="mb-4 text-sm font-bold">השירות הכי מלא והכי אישי שלי</p>
      <div className="rounded-3xl border border-[#ded5eb] bg-[#f3eef8] p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-3 sm:gap-4">
          <img
            src="/manus-storage/hilit-dna-profile-240_2633cb2b.webp"
            alt="הילית כספי"
            width={80}
            height={80}
            loading="lazy"
            decoding="async"
            className="h-16 w-16 shrink-0 rounded-full object-cover object-[center_20%] sm:h-20 sm:w-20"
          />
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#71617f]">קליק אישי · המסלול המלא</p>
            <h3 id="dna-click-offer-title" className="mt-2 text-2xl font-black leading-snug sm:text-3xl">תנו לי למצוא לכם אהבה</h3>
          </div>
        </div>
        <p className="mt-5 text-sm leading-7 text-[#594b68]">לא רק כניסה למאגר או פגישה: במסלול הזה נכיר אישית, ואז אני אחפש ואבחר עבורכם הצעות התאמה בעצמי. הכל כלול בשירות אחד.</p>
        <ul className="mt-5 space-y-4 text-sm leading-6">
          {[
            { title: "כניסה למאגר השידוכים", description: "הפרופיל וההעדפות שלכם הם חלק מבסיס החיפוש." },
            { title: "פגישה אישית של 60 דקות איתי, הילית כספי", description: "נגדיר את הזוגיות הרצויה ואת הדברים שחשוב לכם שאחפש." },
            { title: "התחייבות ללפחות 5 הצעות התאמה", description: "אני בוחרת אותן אישית עבורכם, בתוך 3 חודשים ממועד הפגישה בפועל." },
          ].map(benefit => <li key={benefit.title} className="flex items-start gap-2"><Check size={18} aria-hidden="true" className="mt-1 shrink-0"/><div><strong className="block font-bold">{benefit.title}</strong><p className="mt-1 text-[#594b68]">{benefit.description}</p></div></li>)}
        </ul>
        <p className="mt-5 rounded-xl bg-white/80 px-4 py-3 text-sm leading-7 text-[#594b68]">אם לא הושלמו 5 הצעות בתוך 3 חודשים, אמשיך לחפש ללא תשלום נוסף עד להשלמת 5 הצעות.</p>
        <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div><p className="text-2xl font-black">2,550 ₪</p><p className="mt-1 text-xs text-[#71617f]">המאגר, הפגישה והחיפוש האישי כלולים</p></div>
          <a
            href={DNA_PERSONAL_MATCHMAKING_HREF}
            onClick={onContinue}
            data-testid="dna-result-personal-matchmaking-cta"
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#191265] px-5 py-3 text-sm font-black text-white transition-colors hover:bg-[#1800ad] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#191265]"
          >לפרטים על קליק אישי <ArrowLeft size={17} aria-hidden="true"/></a>
        </div>
        <p className="mt-4 text-xs leading-6 text-[#71617f]">ההתחייבות היא להצעות התאמה, לא ל־5 דייטים או לזוגיות מובטחת. כל היכרות תלויה גם ברצון של שני הצדדים.</p>
      </div>
    </section>
  );
}

import { ArrowLeft, Check } from "lucide-react";

export const DNA_PERSONAL_MATCHMAKING_HREF = "/personal-matchmaking?from=dna_result";

export default function DnaPersonalMatchmakingOffer({ onContinue }: { onContinue: () => void }) {
  return (
    <section
      aria-labelledby="dna-click-offer-title"
      data-testid="dna-result-personal-matchmaking-offer"
      className="rounded-3xl border border-[#ded5eb] bg-[#f3eef8] p-6 text-right text-[#191265] shadow-sm sm:p-8"
    >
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
          <p className="text-xs font-bold text-[#71617f]">קליק אישי · פגישה וחיפוש אישי עם הילית</p>
          <h3 id="dna-click-offer-title" className="mt-2 text-xl font-black leading-snug sm:text-2xl">תנו לי למצוא לכם אהבה</h3>
        </div>
      </div>
      <p className="mt-5 text-sm leading-7 text-[#594b68]">למי שרוצים מעבר לכניסה למאגר או לפגישת היכרות בלבד: נכיר באופן אישי, ואחר כך אני אחפש ואבחר עבורכם הצעות התאמה בעצמי.</p>
      <ul className="mt-4 space-y-3 text-sm leading-6">
        {[
          "פגישה אישית של 60 דקות איתי, הילית כספי",
          "כניסה למאגר השידוכים, הכלולה במסלול",
          "לפחות 5 הצעות התאמה שאני בוחרת אישית, לאורך 3 חודשים ממועד הפגישה בפועל",
        ].map(benefit => <li key={benefit} className="flex items-start gap-2"><Check size={17} aria-hidden="true" className="mt-1 shrink-0"/><span>{benefit}</span></li>)}
      </ul>
      <p className="mt-4 rounded-xl bg-white/70 px-4 py-3 text-sm leading-7 text-[#594b68]">אם לא הושלמו 5 הצעות בתוך 3 חודשים, אמשיך לחפש עד השלמתן ללא תשלום נוסף.</p>
      <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div><p className="text-xl font-black">2,550 ₪</p><p className="mt-1 text-xs text-[#71617f]">הפגישה, המאגר והחיפוש האישי כלולים</p></div>
        <a
          href={DNA_PERSONAL_MATCHMAKING_HREF}
          onClick={onContinue}
          data-testid="dna-result-personal-matchmaking-cta"
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#ffe27c] px-5 py-3 text-sm font-black text-[#191265] transition-colors hover:bg-[#f7d451] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#191265]"
        >לפרטים על קליק אישי <ArrowLeft size={17} aria-hidden="true"/></a>
      </div>
      <p className="mt-4 text-xs leading-6 text-[#71617f]">ההתחייבות היא להצעות התאמה, לא ל־5 דייטים או לזוגיות מובטחת. כל היכרות תלויה גם ברצון של שני הצדדים.</p>
    </section>
  );
}

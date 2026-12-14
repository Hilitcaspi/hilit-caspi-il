import { ArrowLeft, Check, Compass, MessageCircle } from "lucide-react";

export default function PersonalMatchmakingMapBenefit() {
  return <section id="personal-map" className="px-5 pb-10 md:px-8 md:pb-16" aria-labelledby="personal-map-title">
    <div className="mx-auto max-w-5xl overflow-hidden rounded-[1.75rem] border border-[#ded5eb] bg-[#f3eef8] md:flex">
      <div className="bg-[#191265] p-5 text-white md:w-2/5 md:p-8">
        <Compass className="text-[#ffe27c]" size={28} aria-hidden="true" />
        <p className="mt-4 text-xs font-medium text-[#ffe27c]">תוצר אישי מהפגישה שלנו</p>
        <h2 id="personal-map-title" className="mt-2 text-2xl font-bold leading-snug md:text-3xl">מפת הקליק<br/>האישית שלך.</h2>
        <p className="mt-3 text-sm leading-7 text-white/80">מה חשוב לך בקשר. מה אקח בחשבון בחיפוש. ואיפה יש מקום לתת לחיבור להפתיע.</p>
      </div>
      <div className="min-w-0 flex-1 p-5 md:p-8">
        <p className="text-base font-bold leading-7">חשוב לי לא רק להכיר אותך, אלא גם לוודא שהבנתי אותך נכון.</p>
        <p className="mt-3 text-sm leading-7 text-[#625c6c]">הכול במקום אישי אחד. לפני הפגישה: הפרטים שכבר מילאתם וכמה שאלות קצרות להיכרות. אחריה: מפת הקליק שלכם, עם מה שחשוב בחיפוש והגמישות שסיכמנו. אפשר לאשר, לדייק ולהוסיף נקודות במילים שלכם.</p>
        <div className="mt-5 flex flex-wrap items-center gap-2 text-xs font-medium" aria-label="משאלות הכנה למפה מדויקת">
          <span className="rounded-full border border-[#ded5eb] bg-[#fffdf9] px-3 py-2">מכינים את הפגישה</span><ArrowLeft size={14} aria-hidden="true" />
          <span className="rounded-full border border-[#ded5eb] bg-[#fffdf9] px-3 py-2">מקבלים מפה אישית</span><ArrowLeft size={14} aria-hidden="true" />
          <span className="rounded-full bg-[#ffe27c] px-3 py-2">מדייקים יחד</span>
        </div>
        <details className="mt-5 border-t border-[#191265]/10 pt-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-bold"><MessageCircle size={16} aria-hidden="true" /> איך המפה עוזרת לי לבחור עבורכם?</summary>
          <p className="mt-2 text-sm leading-7 text-[#625c6c]">המאגר וה־DNA שכבר מילאתם נותנים את בסיס החיפוש. המפה מוסיפה את מה שלמדתי על הקצב, התקשורת והזוגיות הרצויה לכם. כשחסר מידע על אדם שנראה רלוונטי, אני יודעת מה חשוב לברר לפני שאבחר להציע את החיבור.</p>
          <p className="mt-3 flex items-start gap-2 text-xs leading-6 text-[#71617f]"><Check size={15} className="mt-1 shrink-0" aria-hidden="true" /> סיכום אישי שאפשר לדייק לאורך הדרך, כחלק מהחיפוש וההיכרות איתי.</p>
        </details>
      </div>
    </div>
  </section>;
}

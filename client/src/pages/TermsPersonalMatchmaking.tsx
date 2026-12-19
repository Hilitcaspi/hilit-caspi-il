import { Link } from "wouter";
import { PERSONAL_MATCHMAKING_TERMS, PERSONAL_MATCHMAKING_TERMS_UPDATED } from "@shared/personalMatchmakingOffer";

export default function TermsPersonalMatchmaking() {
  return <main dir="rtl" className="min-h-screen bg-[#fbf8f2] px-5 py-10 font-rubik text-[#191265] md:py-16">
    <div className="mx-auto max-w-3xl"><Link href="/personal-matchmaking" className="text-sm font-medium underline underline-offset-4">חזרה לקליק אישי</Link>
      <p className="mt-8 text-sm text-[#706978]">עודכן: {PERSONAL_MATCHMAKING_TERMS_UPDATED}</p><h1 className="mt-3 text-3xl font-bold md:text-4xl">תקנון קליק אישי</h1><p className="mt-4 text-base leading-7 text-[#625c6c]">מסלול השידוכים האישי עם הילית כספי. התנאים מפרטים מה כלול, איך נבחרות ההצעות ומה קורה אם נדרש זמן נוסף.</p>
      <div className="mt-8 space-y-8 rounded-3xl border border-[#191265]/10 bg-white p-6 md:p-10">{PERSONAL_MATCHMAKING_TERMS.map((section, index) => <section key={section.title}><h2 className="text-lg font-bold">{index + 1}. {section.title}</h2><p className="mt-3 text-sm leading-8 text-[#625c6c]">{section.text}</p></section>)}
      <div className="flex flex-wrap gap-4 border-t border-[#191265]/10 pt-6 text-sm"><a href="mailto:hilitcaspi@gmail.com" className="underline">פנייה ובקשת ביטול בדוא״ל</a><a href="tel:0552442334" className="underline">פנייה בטלפון</a><a href="https://wa.me/972552442334" target="_blank" rel="noopener noreferrer" className="underline">פנייה בוואטסאפ</a><Link href="/privacy" className="underline">מדיניות פרטיות</Link><Link href="/terms/database" className="underline">תקנון המאגר</Link></div></div>
    </div>
  </main>;
}

type UpgradeCode = "MATCH500" | "MATCH800";

type Props = {
  selectedCoupon?: string;
  onSelect: (code: UpgradeCode) => void;
};

export default function PersonalMatchmakingUpgradeCredit({ selectedCoupon, onSelect }: Props) {
  return (
    <details data-testid="pm-upgrade-credit" className="mb-5 rounded-xl border border-[#ded5eb] bg-[#f3eef8] p-4 text-[#191265]">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-bold">
        <span>כבר רכשתם פגישה אישית? יש קיזוז לשדרוג לקליק אישי</span>
        <span aria-hidden="true" className="shrink-0 text-lg">+</span>
      </summary>
      <div className="mt-3 space-y-3 text-xs leading-6 text-[#62546f]">
        <p>מחיר קליק אישי הוא 2,550 ₪. אפשר לבחור את הקוד שמתאים לרכישות שלכם ולהעביר אותו לקופה:</p>
        <div className="rounded-lg bg-white/80 p-3">
          <p className="font-bold text-[#191265]">רכשתם פגישה אישית ב־500 ₪?</p>
          <p>קוד <b dir="ltr">MATCH500</b> מקזז 500 ₪ ממחיר קליק אישי: <strong className="text-[#191265]">2,050 ₪ במקום 2,550 ₪.</strong></p>
          <button type="button" data-testid="pm-upgrade-match500" onClick={() => onSelect("MATCH500")} className="mt-1 min-h-11 font-bold text-[#191265] underline underline-offset-4">להעברת MATCH500 לקופה</button>
        </div>
        <div className="rounded-lg bg-white/80 p-3">
          <p className="font-bold text-[#191265]">רכשתם גם פגישה אישית וגם כניסה למאגר?</p>
          <p>קוד <b dir="ltr">MATCH800</b> מקזז 800 ₪ בסך הכול: <strong className="text-[#191265]">1,750 ₪ במקום 2,550 ₪.</strong></p>
          <button type="button" data-testid="pm-upgrade-match800" onClick={() => onSelect("MATCH800")} className="mt-1 min-h-11 font-bold text-[#191265] underline underline-offset-4">להעברת MATCH800 לקופה</button>
        </div>
        <p>קוד אחד בלבד בכל רכישה, ללא כפל עם DATABASE299 או קופונים אחרים. זהו קיזוז ממחיר המסלול, לא החזר כספי. אפשר לשלם ישירות, ללא מייל אימות; המחיר הסופי מופיע בסיכום הקופה לפני התשלום.</p>
        <p>הקיזוז הוא כספי בלבד ואינו מאשר שהפגישה כבר התקיימה. גם בשדרוג ניצור קשר בתוך יום עסקים לתיאום המשך התהליך. אם הפגישה טרם התקיימה, נתאם אותה; אם כבר התקיימה, נבדוק יחד את המשך המסלול. שלושת חודשי החיפוש מתחילים רק ממועד הפגישה בפועל, ולא מהזנת הקוד.</p>
        {(selectedCoupon === "MATCH500" || selectedCoupon === "MATCH800") && <p role="status" className="font-bold text-[#191265]">קוד <b dir="ltr">{selectedCoupon}</b> הועבר לשדה הקופון. יש לבדוק את המחיר בסיכום הקופה לפני התשלום.</p>}
      </div>
    </details>
  );
}

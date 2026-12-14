import { useEffect, useRef, useState } from "react";
import { CheckCircle2, CircleAlert, Clock3, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { trackPersonalMatchmakingPurchase } from "@/lib/personalMatchmakingMeasurement";
import {
  PERSONAL_MATCHMAKING_PRODUCT as PRODUCT,
  readPersonalMatchmakingCheckoutProof,
  personalMatchmakingReceiptStatus,
  personalMatchmakingReceiptBenefits,
  personalMatchmakingReceiptLinks,
  PERSONAL_MATCHMAKING_PRIORITY_TEXT,
  type PersonalMatchmakingReceiptBenefits,
  type PersonalMatchmakingReceiptLinks,
  type PersonalMatchmakingReceiptStatus as ReceiptStatus,
} from "@/lib/personalMatchmakingCheckout";

export {
  PERSONAL_MATCHMAKING_THANK_YOU_PATH,
  PERSONAL_MATCHMAKING_PROOF_KEY,
  rememberPersonalMatchmakingCheckoutProof,
  readPersonalMatchmakingCheckoutProof,
  personalMatchmakingReceiptStatus,
  type PersonalMatchmakingCheckoutProof,
} from "@/lib/personalMatchmakingCheckout";

const SUPPORT_URL = "https://wa.me/972552442334?text=" + encodeURIComponent(
  "שלום, אשמח לעזרה בבדיקת תשלום למסלול השידוך האישי עם הילית."
);

export default function ThankYouPersonalMatchmaking() {
  // Snapshot the product-specific proof. Global analytics storage may be cleared
  // independently and must never change which checkout is being verified here.
  const [proof] = useState(readPersonalMatchmakingCheckoutProof);
  const [receiptStatus, setReceiptStatus] = useState<ReceiptStatus>(proof ? "checking" : "unavailable");
  const [receiptBenefits, setReceiptBenefits] = useState<PersonalMatchmakingReceiptBenefits>();
  const [receiptLinks, setReceiptLinks] = useState<PersonalMatchmakingReceiptLinks>();
  const [checkCycle, setCheckCycle] = useState(0);
  const checking = useRef(false);
  const utils = trpc.useUtils();

  useEffect(() => {
    document.title = "בדיקת תשלום | השידוך האישי עם הילית כספי";
  }, []);

  useEffect(() => {
    if (!proof) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let requestTimer: ReturnType<typeof setTimeout> | undefined;
    let measurementTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelRequest: (() => void) | undefined;
    let attempts = 0;
    const maxAttempts = checkCycle === 0 ? 30 : 5;
    checking.current = true;

    const measureReceipt = (result: unknown, attempt = 0) => {
      if (stopped || attempt >= 10) return;
      if (trackPersonalMatchmakingPurchase(result)) return;
      measurementTimer = setTimeout(() => measureReceipt(result, attempt + 1), 1_000);
    };

    const checkReceipt = async () => {
      if (stopped) return;
      attempts += 1;
      let status: ReceiptStatus;
      try {
        const result = await Promise.race([
          utils.client.personalMatchmaking.receiptStatus.query({
            trackingToken: proof.trackingToken,
            processToken: proof.processToken,
            expectedProduct: PRODUCT,
          }),
          new Promise<never>((_resolve, reject) => {
            cancelRequest = () => reject(new Error("Receipt check stopped"));
            requestTimer = setTimeout(() => reject(new Error("Receipt check timed out")), 10_000);
          }),
        ]);
        if (stopped) return;
        status = personalMatchmakingReceiptStatus(result);
        setReceiptBenefits(personalMatchmakingReceiptBenefits(result));
        setReceiptLinks(personalMatchmakingReceiptLinks(result, window.location.origin));
        if (status === "confirmed") measureReceipt(result);
      } catch {
        if (stopped) return;
        // Stop on network/timeout errors instead of stacking requests.
        status = "needs_help";
      } finally {
        if (requestTimer !== undefined) clearTimeout(requestTimer);
        requestTimer = undefined;
        cancelRequest = undefined;
      }
      if (status === "pending" && attempts >= maxAttempts) status = "needs_help";
      setReceiptStatus(status);
      if (status === "pending") timer = setTimeout(checkReceipt, 2_000);
      else checking.current = false;
    };

    void checkReceipt();
    return () => {
      stopped = true;
      checking.current = false;
      if (timer !== undefined) clearTimeout(timer);
      if (requestTimer !== undefined) clearTimeout(requestTimer);
      if (measurementTimer !== undefined) clearTimeout(measurementTimer);
      cancelRequest?.();
    };
  }, [proof, checkCycle, utils.client]);

  const checkAgain = () => {
    if (!proof || checking.current || receiptStatus !== "needs_help") return;
    checking.current = true;
    setReceiptStatus("checking");
    setCheckCycle(cycle => cycle + 1);
  };

  const confirmed = receiptStatus === "confirmed";
  const pending = receiptStatus === "checking" || receiptStatus === "pending";

  return (
    <main dir="rtl" className="min-h-screen bg-[#f6efe7] px-5 py-12 font-rubik text-[#191265] md:py-20">
      <div className="mx-auto max-w-2xl overflow-hidden rounded-[2rem] border border-[#191265]/10 bg-[#fffdf9] shadow-xl">
        <header role="status" aria-live="polite" aria-atomic="true" className="bg-[#191265] px-6 py-10 text-center text-white md:px-10">
          {confirmed ? <CheckCircle2 aria-hidden="true" className="mx-auto h-12 w-12 text-[#ffe27c]" /> :
            pending ? <Clock3 aria-hidden="true" className="mx-auto h-12 w-12 text-[#ffe27c]" /> :
              <CircleAlert aria-hidden="true" className="mx-auto h-12 w-12 text-[#ffe27c]" />}
          <p className="mt-5 text-sm font-bold text-[#ffe27c]">השידוך האישי עם הילית כספי</p>
          <h1 className="mt-3 text-3xl font-black leading-tight md:text-4xl">
            {confirmed ? "התשלום אומת בהצלחה" : pending ? "בודקים את אישור התשלום" : "עדיין אין אישור תשלום מאומת"}
          </h1>
          <p className="mx-auto mt-4 max-w-lg text-base leading-7 text-white/85">
            {confirmed
              ? "תודה על הבחירה במסלול השידוך האישי. הצוות ייצור קשר בתוך יום עסקים אחד לתיאום פגישה אישית של 60 דקות עם הילית."
              : pending
                ? "המעבר לעמוד הזה אינו אישור תשלום. מתבצעת בדיקה מאובטחת של תהליך התשלום מול המערכת. אין לשלם שוב לפני בירור."
                : receiptStatus === "needs_help"
                  ? "הבדיקה נעצרה ללא אישור. זה אינו אומר שהתשלום נכשל. אפשר לבדוק שוב את אותו תהליך או לפנות לצוות. אין לשלם שוב לפני בירור."
                  : "לא ניתן לאמת כאן את התשלום. לעיתים פרטי הבדיקה אינם זמינים בדפדפן הזה. אם נעשה ניסיון תשלום, אפשר לפנות לצוות לבירור. אין לשלם שוב לפני בירור."}
          </p>
        </header>

        <div className="space-y-7 p-6 md:p-10">
          {confirmed ? (
            <>
              {receiptLinks?.registrationUrl ? <section className="rounded-2xl border border-[#ded5eb] bg-[#f3eef8] p-5">
                <h2 className="font-bold">השלמת הפרופיל היא השלב הבא</h2>
                <p className="mt-2 text-sm leading-7 text-[#55516c]">הגישה למאגר כלולה במחיר המסלול. לרוכשים חדשים יישלח למייל קישור להרשמה למאגר, ללא תשלום נוסף. אפשר להמשיך גם מהכפתור כאן. לאחר השלמת הפרופיל, הרכישה תשויך אליו אוטומטית.</p>
                <a href={receiptLinks.registrationUrl} referrerPolicy="no-referrer" className="mt-4 inline-flex min-h-12 items-center justify-center rounded-xl bg-[#ffe27c] px-5 py-3 text-sm font-bold text-[#191265]">להשלמת ההרשמה למאגר, ללא תשלום נוסף</a>
              </section> : receiptLinks?.personalAreaUrl ? <a href={receiptLinks.personalAreaUrl} referrerPolicy="no-referrer" className="inline-flex min-h-12 items-center justify-center rounded-xl bg-[#ffe27c] px-5 py-3 text-sm font-bold">כניסה לאזור האישי שלך</a> :
                <p className="rounded-2xl bg-[#f3eef8] p-5 text-sm leading-7 text-[#55516c]">לרוכשים חדשים יישלח למייל קישור להרשמה למאגר ללא תשלום נוסף. הצוות ייצור קשר בתוך יום עסקים אחד לתיאום הפגישה, ואפשר לפנות אליו גם לעזרה בהשלמת הפרופיל.</p>}
              <section aria-labelledby="personal-matchmaking-next-steps">
                <h2 id="personal-matchmaking-next-steps" className="text-2xl font-black">מה קורה עכשיו?</h2>
                <ol className="mt-5 space-y-5">
                  {[
                    { title: "תיאום הפגישה", text: "הצוות ייצור קשר בתוך יום עסקים אחד. יחד נתאם פגישה אישית של 60 דקות עם הילית, להיכרות ולדיוק מה שחשוב בקשר." },
                    { title: "חיפוש אישי אחרי הפגישה", text: receiptBenefits ? `לאחר הפגישה מתחיל החיפוש האישי של הילית. המסלול שאושר כולל לפחות ${receiptBenefits.proposalTarget} הצעות התאמה במהלך 3 חודשים ממועד הפגישה בפועל. אם נדרש זמן נוסף, החיפוש יימשך עד להשלמת כל ${receiptBenefits.proposalTarget} ההצעות ללא תוספת תשלום.` : "לאחר הפגישה בפועל מתחיל החיפוש האישי של הילית. פרטי יעד ההצעות במסלול יופיעו לאחר אימות פרטי השירות במערכת." },
                    { title: "המאגר כלול במסלול", text: "ללקוחות חדשים, הגישה למאגר כלולה במחיר וקישור ההרשמה יישלח במייל לאחר אישור התשלום. השלמת הפרופיל מחברת אותו לרכישת קליק אישי, ללא תשלום נוסף. הקיזוז הוא ממחיר המסלול ואינו החזר כספי." },
                  ].map((step, index) => (
                    <li key={step.title} className="flex items-start gap-4">
                      <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#ffe27c] font-black">{index + 1}</span>
                      <div><h3 className="font-bold">{step.title}</h3><p className="mt-1 text-sm leading-7 text-[#55516c]">{step.text}</p></div>
                    </li>
                  ))}
                </ol>
              </section>
              {receiptBenefits?.priorityMeeting && <p className="rounded-2xl border border-[#ded5eb] bg-[#f3eef8] p-5 text-sm leading-7">{PERSONAL_MATCHMAKING_PRIORITY_TEXT}</p>}
              <section className="rounded-2xl border border-[#191265]/15 bg-[#f6efe7] p-5">
                <h2 className="flex items-center gap-2 font-bold"><ShieldCheck aria-hidden="true" className="h-5 w-5 shrink-0" />הפרטיות נשמרת בכל שלב</h2>
                <p className="mt-2 text-sm leading-7 text-[#55516c]">פרטי קשר נמסרים רק אחרי אישור הדדי של שני הצדדים. אין התחייבות לדייט או לזוגיות.</p>
              </section>
              <p className="text-sm leading-7 text-[#55516c]">העמוד מאמת את התשלום ואת פרטי השירות הזמינים במערכת. יצירת הקשר בתוך יום עסקים היא לצורך תיאום, ולא התחייבות שהפגישה תתקיים באותו יום.</p>
            </>
          ) : pending ? (
            <p className="rounded-2xl bg-[#f6efe7] p-5 text-sm leading-7 text-[#55516c]">ממתינים לאישור מאובטח. העמוד יתעדכן אם יתקבל אישור בזמן הבדיקה. תיאום הפגישה והשלבים הבאים יוצגו רק אחרי אימות הרכישה.</p>
          ) : receiptStatus === "needs_help" ? (
            <div className="rounded-2xl bg-[#f6efe7] p-5 text-center">
              <p className="text-sm leading-7 text-[#55516c]">בדיקה חוזרת בודקת רק את אותו תהליך תשלום, עד 5 פעמים. היא אינה פותחת רכישה או חיוב חדש.</p>
              <button type="button" onClick={checkAgain} className="mt-4 rounded-xl bg-[#191265] px-6 py-3 font-bold text-white hover:bg-[#302785] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">בדיקת סטטוס שוב ללא חיוב</button>
            </div>
          ) : null}

          <div className="border-t border-[#191265]/10 pt-6 text-center">
            <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-xl border border-[#191265] px-6 py-3 font-bold hover:bg-[#f6efe7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">עזרה בבדיקת התשלום ובתיאום</a>
            <p className="mt-3 text-xs leading-6 text-[#55516c]">אין צורך בתשלום נוסף כדי לבדוק את הסטטוס. פנייה לצוות נעשית רק ביוזמה שלך.</p>
            <a href="/" className="mt-5 inline-block text-sm underline underline-offset-4">חזרה לעמוד הבית</a>
          </div>
        </div>
      </div>
    </main>
  );
}

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Check, Heart, Loader2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { isValidCheckoutEmail, isValidCheckoutFullName, normalizeCheckoutFullName } from "@shared/checkoutIdentity";
import { normalizeIsraeliPhone } from "@shared/profileValidation";

export const OUTAGE_PRODUCT_LABELS = {
  database: "מאגר השידוכים",
  guide: "המדריך לבחור נכון",
  course: "קורס המסע",
  coaching: "ליווי אישי בתהליך הבנה",
  coaching_mas: "ליווי אישי בתהליך המסע",
  personal_matchmaking: "קליק אישי",
  session: "פגישה אישית",
  bundle_tubav: "חבילת טו באב",
  bundle_new_year: "חבילת שנה חדשה",
  bundle_november: "חבילת נובמבר",
  match_boost: "Boost",
  plus: "מאגר Plus",
  live_october: "כרטיס ללייב",
} as const;

export type OutageProduct = keyof typeof OUTAGE_PRODUCT_LABELS;

type Props = {
  product: OutageProduct;
  prefillName?: string;
  prefillEmail?: string;
  prefillPhone?: string;
};

/** Service interest only. Never opens checkout, quotes a price or stores identity in the browser. */
export default function OutageInterestForm({ product, prefillName = "", prefillEmail = "", prefillPhone = "" }: Props) {
  const id = useId();
  const [name, setName] = useState(prefillName);
  const [email, setEmail] = useState(prefillEmail);
  const [phone, setPhone] = useState(prefillPhone);
  const [emailConsent, setEmailConsent] = useState(false);
  const [smsConsent, setSmsConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const touched = useRef({ name: false, email: false, phone: false });
  const locked = useRef(false);
  const mounted = useRef(true);
  const mutation = trpc.outageRecovery.saveInterest.useMutation({ retry: false });

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Late checkout prefill is useful, but may never overwrite an edit or a submitted snapshot.
  useEffect(() => {
    if (locked.current || saved) return;
    if (!touched.current.name) setName(prefillName);
    if (!touched.current.email) setEmail(prefillEmail);
    if (!touched.current.phone) setPhone(prefillPhone);
  }, [prefillName, prefillEmail, prefillPhone, saved]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || saved) return;
    setError("");
    if (!emailConsent && !smsConsent) {
      setError("כדי לבקש עדכון, יש לבחור לפחות ערוץ אחד.");
      return;
    }
    const fullName = normalizeCheckoutFullName(name);
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedPhone = normalizeIsraeliPhone(phone);
    if (!isValidCheckoutFullName(fullName)) {
      setError("יש להזין שם פרטי ושם משפחה.");
      return;
    }
    if (!isValidCheckoutEmail(normalizedEmail)) {
      setError("יש להזין כתובת אימייל תקינה.");
      return;
    }
    if (!normalizedPhone) {
      setError("יש להזין מספר טלפון ישראלי תקין.");
      return;
    }
    // Lock before awaiting, including two submits in the same React event turn.
    locked.current = true;
    setSubmitting(true);
    try {
      const result = await mutation.mutateAsync({ name: fullName, email: normalizedEmail, phone: normalizedPhone, product, emailConsent, smsConsent });
      if (result?.success !== true) throw new Error("Interest was not confirmed");
      if (mounted.current) setSaved(true);
    } catch {
      if (mounted.current) setError("לא הצלחנו לאשר את שמירת הפרטים כרגע. הפרטים נשארו כאן, ואפשר לנסות שוב.");
      locked.current = false;
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  }

  const fieldClass = "mt-1.5 min-h-12 w-full rounded-xl border border-[#d8cde8] bg-white px-3 py-2.5 text-base text-[#191265] placeholder:text-[#8b8298] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265] disabled:opacity-60";
  const checkboxClass = "mt-1 h-5 w-5 shrink-0 accent-[#191265] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265]";

  return (
    <section dir="rtl" data-behavior-private="true" data-testid="outage-interest" aria-labelledby={`${id}-title`} className="grow-wallet-container overflow-hidden rounded-3xl border border-[#dfd4ec] bg-[#fbf8f2] text-[#191265] shadow-[0_12px_40px_rgba(25,18,101,0.08)]" style={{ fontFamily: "Rubik, sans-serif" }}>
      <div className="flex items-center gap-3 border-b border-[#e7deee] bg-[#f3eef8] px-5 py-4 sm:px-6">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white"><Heart aria-hidden="true" className="h-5 w-5" /></span>
        <div><p className="text-xs font-medium text-[#6d5a80]">הילית כספי</p><p className="mt-0.5 text-sm font-semibold">{OUTAGE_PRODUCT_LABELS[product]}</p></div>
      </div>
      <div className="p-5 sm:p-6">
        <h3 id={`${id}-title`} className="text-xl font-bold sm:text-2xl">רגע קטן לפני שממשיכים</h3>
        {saved ? (
          <div role="status" aria-live="polite" className="mt-5 rounded-2xl border border-[#d8cde8] bg-white p-5">
            <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#f3eef8]"><Check aria-hidden="true" className="h-5 w-5" /></span>
            <p className="font-bold">הפרטים נשמרו.</p>
            <p className="mt-2 text-sm leading-7">נעדכן בערוצים שבחרת כשאפשר יהיה להמשיך, עם ההטבה שהבטחנו.</p>
            <p className="mt-3 text-xs leading-6 text-[#6d5a80]">העדכון מיועד לחזרת התשלום ולהטבה בלבד. בהודעה יהיה קישור להסרה.</p>
          </div>
        ) : (
          <>
            <p className="mt-3 text-sm leading-7 text-[#5e5271]">יש כרגע תקלה זמנית בתשלום. אני מצטערת על העיכוב. אפשר להשאיר כאן פרטים, וברגע שהסליקה תחזור נעדכן עם הטבה מיוחדת.</p>
            <form onSubmit={submit} noValidate aria-busy={submitting} aria-describedby={`${id}-purpose`} className="mt-5 space-y-4">
              <div><label htmlFor={`${id}-name`} className="text-sm font-medium">שם מלא</label><input id={`${id}-name`} name="name" autoComplete="name" required maxLength={120} disabled={submitting} value={name} onChange={e => { touched.current.name = true; setName(e.target.value); }} placeholder="שם פרטי ושם משפחה" className={fieldClass} /></div>
              <div><label htmlFor={`${id}-email`} className="text-sm font-medium">אימייל</label><input id={`${id}-email`} name="email" type="email" dir="ltr" autoComplete="email" required maxLength={254} disabled={submitting} value={email} onChange={e => { touched.current.email = true; setEmail(e.target.value); }} placeholder="name@example.com" className={`${fieldClass} text-right`} /></div>
              <div><label htmlFor={`${id}-phone`} className="text-sm font-medium">טלפון</label><input id={`${id}-phone`} name="phone" type="tel" dir="ltr" autoComplete="tel" required maxLength={30} disabled={submitting} value={phone} onChange={e => { touched.current.phone = true; setPhone(e.target.value); }} placeholder="050 0000000" className={`${fieldClass} text-right`} /></div>
              <fieldset disabled={submitting} className="rounded-2xl bg-[#f3eef8] p-4">
                <legend className="px-1 text-sm font-semibold">איך נוח לך לקבל את העדכון?</legend>
                <p id={`${id}-purpose`} className="mb-2 text-xs leading-6 text-[#5e5271]">הבחירה היא אישור לעדכון חד פעמי על חזרת התשלום ולהטבה מיוחדת, לא הרשמה לדיוור קבוע. בהודעה יהיה קישור להסרה. הסרות וחסימות קודמות נשמרות.</p>
                <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm leading-6"><input type="checkbox" name="emailConsent" checked={emailConsent} onChange={e => setEmailConsent(e.target.checked)} className={checkboxClass} /><span>אפשר לשלוח לי את העדכון וההטבה במייל</span></label>
                <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm leading-6"><input type="checkbox" name="smsConsent" checked={smsConsent} onChange={e => setSmsConsent(e.target.checked)} className={checkboxClass} /><span>אפשר לשלוח לי את העדכון וההטבה בסמס</span></label>
              </fieldset>
              {error && <p role="alert" className="rounded-xl bg-[#fff0ef] px-3 py-2 text-sm leading-6 text-[#9a3448]">{error}</p>}
              <button type="submit" disabled={submitting || (!emailConsent && !smsConsent)} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#191265] px-4 py-3 text-base font-bold text-white hover:bg-[#302579] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265] disabled:cursor-not-allowed disabled:bg-[#ded6e8] disabled:text-[#6c5f7c]">{submitting && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}{submitting ? "שומרים את הפרטים..." : "אשמח לעדכון ולהטבה"}</button>
              {!emailConsent && !smsConsent && <p className="text-center text-xs leading-6 text-[#6d5a80]">כדי לבקש עדכון, יש לבחור לפחות ערוץ אחד.</p>}
              <p className="text-center text-xs leading-6 text-[#6d5a80]">זהו טופס עדכון בלבד, לא הזמנה או תשלום.</p>
            </form>
          </>
        )}
      </div>
    </section>
  );
}

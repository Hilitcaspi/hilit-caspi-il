import { useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { isValidCheckoutEmail } from "@shared/checkoutIdentity";

const HELP_URL = "https://wa.me/972552442334?text=" + encodeURIComponent("היי, נתקעתי באימות ההטבה לחברי המאגר בקופת קליק אישי. אשמח לעזרה.");

type Props = {
  email: string;
  couponCode: "DATABASE10" | "DATABASE299";
  launchRequested: boolean;
  disabled: boolean;
};

/** A request sends a bearer to the registered inbox, never back to this browser.
 * Only opening that link lets the server verify the member and quote again.
 * The parent keys this component by quote input to isolate different identities.
 */
export default function PersonalMatchmakingMemberAccess({ email, couponCode, launchRequested, disabled }: Props) {
  const request = trpc.personalMatchmaking.requestMemberCheckoutLink.useMutation();
  const inFlight = useRef(false);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState("");
  const validEmail = isValidCheckoutEmail(email.trim());

  async function requestLink() {
    if (disabled || requested || inFlight.current || !validEmail) return;
    inFlight.current = true;
    setError("");
    try {
      await request.mutateAsync({ email: email.trim().toLowerCase(), couponCode, launchRequested });
      setRequested(true);
    } catch {
      setError("לא ניתן לבקש קישור כרגע. אפשר לנסות שוב או לפנות לשירות הלקוחות.");
    } finally {
      inFlight.current = false;
    }
  }

  return <div data-testid="personal-member-access" className="mt-3 rounded-xl border border-[#d5c6e6] bg-white p-4 text-sm leading-7">
    <p className="font-bold">כבר שילמת על המאגר? נשמור על הקיזוז שלך.</p>
    <p className="mt-1 text-xs leading-6">אפשר לבקש קישור אישי לכתובת המייל של המאגר. פתיחת הקישור תחזיר ישירות לקופה לבדיקת הקיזוז והטבות Plus, בלי לעבור דרך האזור האישי.</p>
    {requested ? <p role="status" className="mt-3 text-xs leading-6 font-medium">הבקשה התקבלה. אם קיימת זכאות והכתובת יכולה לקבל מיילים, יישלח קישור אישי להמשך התשלום. מומלץ לבדוק גם בספאם. אם הקישור לא מגיע, שירות הלקוחות יעזור.</p> : <button type="button" onClick={() => { void requestLink(); }} disabled={disabled || request.isPending || !validEmail} className="mt-3 min-h-11 w-full rounded-xl bg-[#191265] px-4 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#191265]">
      {request.isPending ? "מבקשים קישור אישי..." : "שלחו לי קישור אישי להמשך עם ההטבה"}
    </button>}
    {!validEmail && <p className="mt-2 text-xs">יש להזין למעלה את כתובת המייל שבה נרשמת למאגר.</p>}
    {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
    <a href={HELP_URL} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-11 items-center text-xs font-bold underline underline-offset-2">לא מגיע קישור? עזרה אישית בשירות הלקוחות</a>
    <p className="mt-1 text-xs text-[#746d7c]">בקשת קישור אינה הרשמה לדיוור ואינה פתיחת תשלום.</p>
  </div>;
}

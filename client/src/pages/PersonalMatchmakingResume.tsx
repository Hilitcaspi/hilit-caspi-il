import { useEffect, useState } from "react";
import GrowWallet from "@/components/GrowWallet";
import { trpc } from "@/lib/trpc";
import {
  readPersonalMatchmakingCheckoutProof,
  readPersonalMatchmakingResume,
  rememberPersonalMatchmakingCheckoutProof,
  type PersonalMatchmakingResume as Resume,
} from "@/lib/personalMatchmakingCheckout";

const SUPPORT = "https://wa.me/972552442334?text=" + encodeURIComponent("שלום, ניסיתי להשלים רכישה של קליק אישי ואשמח לעזרה בבדיקת התשלום הקיים.");

export function readResumeLinkProof(hash: string) {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const trackingToken = params.get("proof") || "";
  const processToken = params.get("process") || "";
  if (!/^[a-f0-9]{64}$/.test(trackingToken) || !processToken.trim() || processToken.length > 255) return undefined;
  return { trackingToken, processToken, expectedProduct: "personal_matchmaking" as const };
}

export default function PersonalMatchmakingResume() {
  const [proof] = useState(() => window.location.hash
    ? readResumeLinkProof(window.location.hash)
    : readPersonalMatchmakingCheckoutProof());
  const [resume, setResume] = useState<Resume>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const utils = trpc.useUtils();

  useEffect(() => {
    document.title = "המשך תשלום מאובטח | קליק אישי עם הילית כספי";
    // The bearer is in the fragment, not the server URL or an outbound referrer.
    window.history.replaceState(window.history.state, "", window.location.pathname);
    const meta = document.createElement("meta");
    meta.name = "referrer"; meta.content = "no-referrer";
    document.head.appendChild(meta);
    let stopped = false;
    if (!proof) {
      setError("הקישור האישי חסר או שאינו תקין. אפשר לפנות אלינו לעזרה בהמשך התשלום.");
      setLoading(false);
      return () => { meta.remove(); };
    }
    // A stored bearer is not a paid state. Every display/open is server checked.
    rememberPersonalMatchmakingCheckoutProof(proof);
    void utils.client.personalMatchmaking.resumeCheckout.query(proof).then(value => {
      if (stopped) return;
      const result = readPersonalMatchmakingResume(value);
      if (!result || result.processToken !== proof.processToken || result.purchaseTrackingToken !== proof.trackingToken) {
        throw new Error("לא ניתן לאמת את תהליך התשלום המקורי. אפשר לפנות אלינו לעזרה.");
      }
      setResume(result);
    }).catch((err: unknown) => {
      if (!stopped) setError(err instanceof Error ? err.message : "לא ניתן לבדוק כרגע את התשלום. אין לשלם שוב לפני בירור.");
    }).finally(() => { if (!stopped) setLoading(false); });
    return () => { stopped = true; meta.remove(); };
  }, [proof, utils.client]);

  return <main dir="rtl" className="min-h-screen bg-[#f6f0fa] px-4 py-8 font-rubik text-[#191265] md:py-14">
    <div className="mx-auto max-w-xl overflow-hidden rounded-3xl border border-[#ded5eb] bg-white shadow-lg">
      <header className="bg-[#191265] px-6 py-7 text-white">
        <p className="text-sm text-[#ffe27c]">הילית כספי · קליק אישי</p>
        <h1 className="mt-3 text-2xl font-bold">ממשיכים מהתשלום שכבר התחיל</h1>
        <p className="mt-3 text-sm leading-7 text-white/85">זהו המשך של אותו תהליך, עם המחיר וההטבות המקוריים. הקישור אינו פותח הזמנה חדשה ואינו מחייב בעצמו.</p>
      </header>
      <div className="p-4 sm:p-6">
        {loading ? <p role="status" className="py-5 text-center">בודקים את פרטי התשלום המקורי...</p> : error ? <div role="alert" className="rounded-xl bg-amber-50 p-4 text-sm leading-7 text-amber-900">{error}<p className="mt-2">אם כבר התקבל אישור תשלום, אין לשלם שוב.</p></div> : resume ? <>
          <p className="mb-4 text-sm leading-7">אפשר לעיין בסיכום, לאשר את התקנון ולהמשיך לתשלום. לפני פתיחת הקופה נבדוק שוב שלא נקלט תשלום.</p>
          <GrowWallet product="personal_matchmaking" personalMatchmakingResume={resume}
            prefillName={resume.fullName} prefillEmail={resume.email} prefillPhone={resume.phone}
            prefillCoupon={resume.couponCode} showCoupon={false} keepDetailsVisible
            termsPath="/terms/personal-matchmaking" buttonLabel="להמשך אותו תשלום מאובטח"
            onSuccess={() => { window.location.href = "/thank-you/personal-matchmaking"; }} />
        </> : null}
        <div className="mt-5 space-y-3 border-t border-[#ded5eb] pt-5 text-center text-sm">
          {proof && <a href="/thank-you/personal-matchmaking" referrerPolicy="no-referrer" className="block min-h-11 py-2 font-bold underline">כבר שולם? בדיקת אישור התשלום בלבד</a>}
          <a href={SUPPORT} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="inline-flex min-h-11 items-center rounded-full border border-[#191265]/30 px-5 py-2 font-bold">עזרה אישית בוואטסאפ</a>
        </div>
      </div>
    </div>
  </main>;
}

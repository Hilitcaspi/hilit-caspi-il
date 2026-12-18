import { isPersonalMatchmakingLaunchActive, PERSONAL_MATCHMAKING_LAUNCH_END_TEXT } from "@shared/personalMatchmakingLaunch";
import { personalMatchmakingMemberLink } from "@/lib/personalMatchmakingMemberLink";

export default function PersonalMatchmakingMemberOffer({ email, token }: { email: string; token: string }) {
  const href = personalMatchmakingMemberLink(email, token);
  if (!href) return null;
  const launch = isPersonalMatchmakingLaunchActive();
  return <section className="rounded-2xl border border-violet-200 bg-[#f5eefb] p-5 text-right text-[#191265]">
    <h4 className="text-lg font-bold">ניפגש? קליק אישי עם הילית</h4>
    <p className="mt-2 text-sm leading-7">פגישה אישית של שעה עם הילית, ואחריה חיפוש אישי של הצעות התאמה עבורך.</p>
    <p className="mt-2 text-xs leading-6 text-[#655774]">{launch
      ? `עד ${PERSONAL_MATCHMAKING_LAUNCH_END_TEXT}, קוד DATABASE10 מקזז 299 ₪ ומעניק 10% נוספים על היתרה. אפשר לשלם ישירות, בלי להמתין למייל אימות. הטבות Plus נוספות נשמרות לחברות מאומתת.`
      : "קוד DATABASE299 מקזז 299 ₪ ללא צורך במייל אימות. אפשר להמשיך ישירות לתשלום, והמחיר מאומת בקופה."}</p>
    <a href={href} referrerPolicy="no-referrer" className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl bg-[#191265] px-5 py-3 text-sm font-bold text-white">לבדיקת ההטבה שלי בקליק אישי</a>
  </section>;
}

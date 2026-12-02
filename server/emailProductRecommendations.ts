/** Pure copy builders for explicitly selected evergreen product recommendations only.
 * Never attach these blocks in the sender, base template or transactional match flow.
 */
import { PERSONAL_MATCHMAKING_OFFER } from "../shared/personalMatchmakingOffer";

const offer = PERSONAL_MATCHMAKING_OFFER;
const formatPrice = (price: number) => price.toLocaleString("en-US");

export function personalMatchmakingEmailUrl(sourceEmail: string): string {
  const params = new URLSearchParams({
    utm_source: "email",
    utm_medium: "brevo",
    utm_campaign: "personal_matchmaking_3m5matches",
    utm_content: sourceEmail,
  });
  return `https://hilitcaspi.com/personal-matchmaking?${params}`;
}

const personalMatchmakingDescription = `קליק אישי הוא מסלול שידוך אישי: פגישה של ${offer.meetingMinutes} דקות עם הילית כספי עצמה, ולאחריה חיפוש ובחירה אישית של ההצעות בידי הילית עצמה, במטרה להציג לפחות ${offer.proposalTarget} הצעות התאמה במהלך 3 חודשים ממועד הפגישה. אם לא הושלמו 5 הצעות בתקופה הזו, החיפוש נמשך עד השלמתן ללא תשלום נוסף, לפי תנאי השירות.`;
const personalMatchmakingScope = "הכניסה למאגר כלולה והחברות בו נמשכת גם לאחר המסלול, לפי תנאי המאגר. החיפוש עשוי לכלול גם מעגלים נוספים, לפי הצורך ובכפוף להסכמה ולפרטיות. ההתחייבות היא לפגישה, לחיפוש ולהצעות, לא לחמישה דייטים, לעניין הדדי או לזוגיות. פרטי קשר נמסרים רק לאחר אישור שני הצדדים.";
const personalMatchmakingPrice = `מחיר חד־פעמי: ₪${formatPrice(offer.price)}. למי שכבר רכשו את המאגר בלבד: החלת הקוד ${offer.coupon} בקופה מקזזת ₪${offer.credit}, לתשלום של ₪${formatPrice(offer.memberPrice)}. הקוד תקף למסלול הזה בלבד ואינו החזר נפרד על רכישת העבר.`;

export function personalMatchmakingEmailHtml(sourceEmail: string): string {
  const url = personalMatchmakingEmailUrl(sourceEmail).replaceAll("&", "&amp;");
  return `<div style="background:#f9f6f0;border:1px solid #e7dfce;border-radius:12px;padding:20px;margin:24px 0;direction:rtl;text-align:right;">
    <h3 style="color:#191265;font-size:18px;margin:0 0 12px;">אפשרות נוספת: קליק אישי</h3>
    <p>${personalMatchmakingDescription}</p>
    <p>${personalMatchmakingScope}</p>
    <p>${personalMatchmakingPrice}</p>
    <a href="${url}" class="secondary-cta" style="color:#191265;font-weight:700;">לפרטי קליק אישי ולתנאי השירות ←</a>
  </div>`;
}

export function personalMatchmakingEmailText(sourceEmail: string): string {
  return `אפשרות נוספת: קליק אישי\n${personalMatchmakingDescription}\n${personalMatchmakingScope}\n${personalMatchmakingPrice}\nלפרטים ולתנאים: ${personalMatchmakingEmailUrl(sourceEmail)}`;
}

export const SESSION_EMAIL_DETAILS = "פגישה אישית של 60 דקות במחיר ₪500, עם הילית או עם מלווה מקצועי מהצוות, לפי ההצעה והתיאום. אם ממשיכים לתהליך ליווי מלא, ₪500 מתקזזים ממחירו לפי תנאי השירות. אין חובה להמשיך, והפגישה אינה כוללת התחייבות להצעות התאמה או לזוגיות.";
export const COACHING_EMAIL_DETAILS = "הליווי הוא תהליך לעבודה על דפוסים, בחירה, תקשורת והתנהלות בדייטים, עם הילית או עם הצוות לפי ההצעה והתיאום. תהליך הבנה: 8 פגישות, ₪420 לפגישה, ₪3,360 בסך הכול. תהליך המסע: 12 פגישות, ₪400 לפגישה, ₪4,800 בסך הכול. שני המסלולים כוללים כניסה למאגר ללא תשלום נוסף. פגישת ההיכרות ב־₪500 מתקזזת אם ממשיכים לליווי. הליווי אינו מבטיח הצעות היכרות, זוגיות או נישואין; תנאי המאגר חלים על שירות ההתאמה הכלול.";

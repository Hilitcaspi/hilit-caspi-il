export type BoostOpportunityPreview = {
  age: number | null;
  region: string | null;
  occupation: string | null;
  height: number | null;
  education: string | null;
};

type BoostOpportunityCopyInput = { firstName: string; score: number; link: string; preview?: BoostOpportunityPreview };

// The same generic silhouette as the personal area, never a member's photo URL.
const BOOST_ANONYMOUS_THUMBNAIL_URL = "https://hilitcaspi.com/email-assets/boost-anonymous-thumbnail.png";

function escapeHtml(value: string | number): string {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function previewFacts(preview?: BoostOpportunityPreview): Array<[string, string]> {
  if (!preview) return [];
  const facts: Array<[string, string]> = [];
  if (Number.isInteger(preview.age) && preview.age! >= 18 && preview.age! <= 120) facts.push(["גיל", String(preview.age)]);
  if (preview.region) facts.push(["אזור", preview.region]);
  if (preview.occupation) facts.push(["תחום עיסוק", preview.occupation]);
  if (Number.isFinite(preview.height) && preview.height! >= 100 && preview.height! <= 250) facts.push(["גובה", `${preview.height} ס״מ`]);
  if (preview.education) facts.push(["השכלה", preview.education]);
  return facts;
}

export function buildBoostOpportunityCopy(input: BoostOpportunityCopyInput) {
  const { firstName, score, link } = input;
  const facts = previewFacts(input.preview);
  const cardHeading = facts.length
    ? `<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 16px"><tr><td width="80" style="width:80px;vertical-align:middle"><img src="${BOOST_ANONYMOUS_THUMBNAIL_URL}" width="80" height="80" alt="צללית אנונימית, לא תמונת הפרופיל" style="display:block;width:80px;height:80px;border:0;border-radius:14px;background:#2c175f;color:#fff;font-size:11px" /></td><td style="padding-right:14px;vertical-align:middle"><p style="margin:0;font-size:20px;line-height:1.4;font-weight:900">${score}% התאמה במסלול Boost</p></td></tr></table>`
    : `<p style="margin:0 0 12px;font-size:20px;font-weight:900">${score}% התאמה במסלול Boost</p>`;
  const teaser = facts.length
    ? `<p style="margin:0 0 12px">זו טעימה מההצעה שמחכה לך באזור האישי:</p><table role="presentation" style="width:100%;border-collapse:collapse">${facts.map(([label, value]) => `<tr><td style="padding:5px 0;font-size:14px;color:#625966">${escapeHtml(label)}</td><td style="padding:5px 0;font-size:15px;font-weight:600;text-align:left">${escapeHtml(value)}</td></tr>`).join("")}</table><p style="margin:14px 0 0;font-size:13px">הפרטים מוצגים באופן אנונימי. זו אפשרות אלגוריתמית, ולא בחירה אישית של הילית. הזמינות נבדקת שוב בכניסה.</p>`
    : `<p style="margin:0">מצאנו עבורך אפשרות נוספת להיכרות. הפרטים האנונימיים של ההצעה מחכים באזור האישי.</p>`;
  const teaserText = facts.length ? `טעימה מההצעה שמחכה באזור האישי:\n${facts.map(([label, value]) => `${label}: ${value}`).join("\n")}\nהפרטים אנונימיים. זו אפשרות אלגוריתמית, ולא בחירה אישית של הילית. הזמינות נבדקת שוב בכניסה.` : "";
  const included = "הצעות ההתאמה הרגילות במאגר כלולות בהרשמה שלך, ללא תשלום נוסף לכל הצעה רגילה.";
  const optional = "Boost הוא אפשרות נוספת לבחירה, למי שרוצה לבחון גם התאמות של 60% עד 79%. אין חובה להשתמש בו, והוא אינו תנאי לקבלת ההתאמות הרגילות של המאגר.";
  const payment = "הצפייה בפרטים אינה כרוכה בתשלום. רק אם בוחרים לשלוח Boost ואין קרדיט זמין או הטבת Plus זמינה, השליחה כרוכה בתשלום חד־פעמי של 19.90 ₪. אם יש קרדיט או הטבה זמינים, אפשר לממש אותם בהתאם לתנאים במקום לשלם שוב.";
  const control = "פתיחת הקישור במייל אינה שולחת הצעה ואינה מחייבת. אפשר לראות את הפרטים באזור האישי ולהחליט אם ההזדמנות הזו מתאימה לך.";
  return {
    subject: `${firstName}, אפשרות נוספת לבחירה: ${score}% התאמה`,
    headline: `עוד אפשרות להיכרות, לבחירתך`,
    bodyHtml: `<p><strong>${included}</strong></p><div class="card">${cardHeading}${teaser}<p style="margin:16px 0 0"><a href="${escapeHtml(link)}" style="color:#191265;font-weight:700">לפתיחת ההצעה הזו באזור האישי</a></p></div><p>${optional}</p><p>${payment}</p><p><strong>הבחירה נשארת אצלך:</strong> ${control}</p>`,
    ctaLabel: "לצפייה באפשרות הנוספת",
    textBody: `${firstName}, עוד אפשרות להיכרות, לבחירתך: ${score}% התאמה במסלול Boost.\n\n${included}\n\n${teaserText ? `${teaserText}\nלפתיחת ההצעה הזו: ${link}\n\n` : ""}${optional}\n\n${payment}\n\n${control}\n\nלצפייה באפשרות הנוספת: ${link}\n\nהילית כספי`,
  };
}

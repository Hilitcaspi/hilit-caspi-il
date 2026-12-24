export const EMAIL_CONTACT_WHATSAPP_URL = "https://wa.me/972552442334";
export const EMAIL_NO_REPLY_NOTICE = "אין להשיב למייל זה";

const NOTICE_MARKER = 'data-hilit-email-contact="notice-v1"';
const FOOTER_MARKER = 'data-hilit-email-contact="footer-v1"';

/** Exact legacy copy only: queued emails must not still invite replies by email. */
export function redirectLegacyEmailReplies(content: string): string {
  return content
    .replaceAll("אפשר לענות על המייל הזה ישירות, או לשלוח לי וואטסאפ:", "אפשר לשלוח לי תשובה בווטסאפ:")
    .replaceAll("אפשר לענות על המייל הזה, או לשלוח וואטסאפ:", "אפשר לשלוח תשובה בווטסאפ:")
    .replaceAll("פשוט ענה למייל הזה עם ערך אחד שחשוב לך בבת זוג.", "אפשר לשלוח לי בווטסאפ ערך אחד שחשוב לך בקשר.")
    .replaceAll("פשוט כתבי לי במייל עם ערך אחד שחשוב לך בבן זוג.", "אפשר לשלוח לי בווטסאפ ערך אחד שחשוב לך בקשר.")
    .replaceAll("פשוט כתבי לי במייל עם הפרטים - אני קוראת הכול.", "אפשר לשלוח לי את הפרטים בווטסאפ. אני קוראת הכול.")
    .replaceAll("(ענה למייל הזה)", "(בהודעה בווטסאפ)")
    .replaceAll("(כתבי לי במייל)", "(בהודעה בווטסאפ)");
}

function contactBlock(kind: "notice" | "footer", english: boolean): string {
  const direction = english ? "ltr" : "rtl";
  const notice = english ? "Please do not reply to this email" : EMAIL_NO_REPLY_NOTICE;
  const label = english ? "Contact us on WhatsApp" : "יצירת קשר בווטסאפ";
  const content = kind === "notice"
    ? notice
    : `<a href="${EMAIL_CONTACT_WHATSAPP_URL}" target="_blank" rel="noopener noreferrer" style="display:inline-block;box-sizing:border-box;min-height:44px;padding:11px 16px;border:1px solid #cfc9df;border-radius:8px;background:#ffffff;color:#191265;font-family:'Rubik',Arial,sans-serif;font-size:12px;font-weight:500;line-height:20px;text-decoration:none;">${label}</a>`;
  return `<table role="presentation" ${kind === "notice" ? NOTICE_MARKER : FOOTER_MARKER} dir="${direction}" lang="${english ? "en" : "he"}" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;margin:0 auto;border-collapse:collapse;background:#f0eadc;"><tr><td align="center" style="padding:${kind === "notice" ? "10px 16px" : "12px 16px 16px"};color:#666666;font-family:'Rubik',Arial,sans-serif;font-size:12px;font-weight:400;line-height:18px;text-align:center;">${content}</td></tr></table>`;
}

/** Add after a leading hidden preheader so inbox previews keep their existing copy. */
function prependNotice(body: string, notice: string): string {
  const leadingDiv = body.match(/^\s*<div\b[^>]*>[\s\S]*?<\/div\s*>\s*/i);
  if (leadingDiv && /(?:display\s*:\s*none|max-height\s*:\s*0|mso-hide\s*:\s*all)/i.test(leadingDiv[0].split(">", 1)[0])) {
    return leadingDiv[0] + notice + body.slice(leadingDiv[0].length);
  }
  return notice + body;
}

/** Pure, idempotent content decoration; never changes recipients, links or delivery state. */
export function addEmailContactNotice(input: { htmlContent: string; textContent?: string }): {
  htmlContent: string;
  textContent?: string;
} {
  let htmlContent = redirectLegacyEmailReplies(input.htmlContent);
  const english = /<html\b[^>]*\blang\s*=\s*["']en(?:-[^"']*)?["']/i.test(htmlContent);
  if (!htmlContent.includes(NOTICE_MARKER)) {
    const notice = contactBlock("notice", english);
    const bodyTag = /<body\b[^>]*>/i.exec(htmlContent);
    if (bodyTag) {
      const start = bodyTag.index + bodyTag[0].length;
      htmlContent = htmlContent.slice(0, start) + prependNotice(htmlContent.slice(start), notice);
    } else {
      htmlContent = prependNotice(htmlContent, notice);
    }
  }
  if (!htmlContent.includes(FOOTER_MARKER)) {
    const footer = contactBlock("footer", english);
    htmlContent = /<\/body\s*>/i.test(htmlContent)
      ? htmlContent.replace(/<\/body\s*>/i, closing => footer + closing)
      : htmlContent + footer;
  }

  let textContent = input.textContent;
  if (textContent) {
    textContent = redirectLegacyEmailReplies(textContent);
    const notice = english ? "Please do not reply to this email" : EMAIL_NO_REPLY_NOTICE;
    const contact = `${english ? "Contact us on WhatsApp" : "יצירת קשר בווטסאפ"}: ${EMAIL_CONTACT_WHATSAPP_URL}`;
    if (!textContent.startsWith(notice + "\n\n")) textContent = notice + "\n\n" + textContent;
    if (!textContent.endsWith("\n\n" + contact)) textContent += "\n\n" + contact;
  }
  return { htmlContent, textContent };
}

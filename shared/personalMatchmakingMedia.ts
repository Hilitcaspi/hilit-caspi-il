/** Owner media and public links verified on 2026-12-03.
 * TV: IMG_7187.PNG specifically selected by the owner, re-encoded without cropping.
 * Article: oui creative / AT (sponsored).
 * Podcast: official cover and show identity verified on Spotify and Apple.
 * Keep links for compatibility with existing consumers; cards power the new UI.
 */
const ARTICLE_URL = "https://www.atmag.co.il/ppost/%D7%94%D7%90%D7%99%D7%A9%D7%94-%D7%A9%D7%A4%D7%99%D7%A6%D7%97%D7%94-%D7%90%D7%AA-%D7%A7%D7%95%D7%93-%D7%94%D7%94%D7%AA%D7%90%D7%9E%D7%94-%D7%94%D7%96%D7%95%D7%92%D7%99%D7%AA/";
const TV_URL = "https://www.instagram.com/reel/Df4-8TasyeI/";
const PODCAST_IMAGE = "/manus-storage/public/podcast-show_697dd337.webp";
export const PERSONAL_MATCHMAKING_MEDIA = {
  podcastImage: PODCAST_IMAGE,
  links: [
    { label: "לכתבה במגזין את", href: ARTICLE_URL },
    { label: "לראיון בפותחים יום, ערוץ 13", href: TV_URL },
    { label: "התוכן שלי באינסטגרם", href: "https://www.instagram.com/hilitcaspi_relationship/" },
    { label: "העדכונים שלי בפייסבוק", href: "https://www.facebook.com/hilitcaspirelationship/" },
  ],
  cards: [
    { id: "tv", label: "פותחים יום · רשת 13", title: "על אהבה, באולפן הבוקר", cta: "לצפייה בריאיון", href: TV_URL, image: "/manus-storage/public/personal-matchmaking-ch13-owner-selected_a857c4c3.webp", alt: "הילית כספי בראיון בתוכנית פותחים יום, רשת 13", credit: "מתוך פותחים יום, רשת 13", imageFit: "contain" },
    { id: "article", label: "מגזין את", title: "האישה שפיצחה את קוד ההתאמה הזוגית", cta: "לקריאת הכתבה", href: ARTICLE_URL, image: "/manus-storage/public/atmag-article_f8572e25.webp", alt: "הילית כספי בצילום מתוך הכתבה במגזין את", credit: "כתבה מקודמת · צילום: oui creative", imageFit: "cover" },
    { id: "podcast", label: "הפודקאסט שלי", title: "למה אתם עדיין רווקים?", cta: "להאזנה לפודקאסט", href: "https://open.spotify.com/show/56zE77LSAS1RDvQbTwXq8n", image: PODCAST_IMAGE, alt: "הילית כספי ועדי קירשן בעטיפה הרשמית של הפודקאסט למה אתם עדיין רווקים", credit: "הילית כספי ועדי קירשן · Spotify", imageFit: "contain" },
  ],
  podcastPlatforms: [
    { label: "Spotify", href: "https://open.spotify.com/show/56zE77LSAS1RDvQbTwXq8n" },
    { label: "Apple Podcasts", href: "https://podcasts.apple.com/il/podcast/id1853852800" },
  ],
  socialLinks: [
    { id: "instagram", label: "Instagram", href: "https://www.instagram.com/hilitcaspi_relationship/" },
    { id: "facebook", label: "Facebook", href: "https://www.facebook.com/hilitcaspirelationship/" },
    { id: "tiktok", label: "TikTok", href: "https://www.tiktok.com/@hilitcaspi_relationship" },
  ],
} as const;

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PERSONAL_MATCHMAKING_MEDIA } from "../shared/personalMatchmakingMedia";
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const page = read("client/src/pages/PersonalMatchmakingSales.tsx");
const section = (id: string) => page.slice(page.indexOf(`<section id="${id}"`)).split("</section>")[0];

describe("owner-requested clear personal matchmaking content (offline)", () => {
  it("explains the actual service visibly in the hero, not only inside tabs or FAQ", () => {
    const hero = section("pm-hero");
    for (const text of ["60 דקות איתי, הילית כספי", "לפחות 5 הצעות התאמה לאורך 3 חודשים", "מתוך המאגר וגם ממעגלים נוספים", "לא רק פגישת ייעוץ"]) expect(hero).toContain(text);
    expect(hero).not.toMatch(/<details|₪|GrowWallet/);
  });
  it("restores the field-born service story and explicitly builds on the database", () => {
    const why = section("why");
    for (const text of ["שירות חדש שנולד מהשטח", "שמעתי שוב ושוב מאנשים במאגר", "קליק אישי נולד בדיוק מהבקשה הזו", "המאגר נשאר הבסיס הרחב והחכם", "שכבה אישית נוספת"]) expect(why).toContain(text);
    expect(why).not.toContain("<details");
  });
  it("restores a visible Hilit biography, intuition and real-world circles before proof and checkout", () => {
    const about = section("about-hilit");
    for (const text of ["שדכנית, מאמנת למציאת זוגיות ומרצה", "האינטואיציה שלי עושה את ההבדל", "מעגלים רחבים של אנשים איכותיים", "אני מכירה אותך בעצמי", "בשנה האחרונה שידכתי מעל 400 זוגות"]) expect(about).toContain(text);
    expect(about).not.toContain("<details");
    expect(page.indexOf('<section id="about-hilit"')).toBeLessThan(page.indexOf('<section id="stories"'));
    expect(page.indexOf('<section id="join"')).toBeGreaterThan(page.indexOf("<PersonalMatchmakingMedia"));
  });
  it("uses exactly the owner-selected CH13 screenshot and preserves its full frame", () => {
    const tv = PERSONAL_MATCHMAKING_MEDIA.cards.find(card => card.id === "tv");
    expect(tv?.image).toBe("/manus-storage/public/personal-matchmaking-ch13-owner-selected_a857c4c3.webp");
    expect(tv?.imageFit).toBe("contain");
    expect(tv?.href).toBe("https://www.instagram.com/reel/Df4-8TasyeI/");
  });
  it("removes atmosphere assets and captions rather than merely hiding them", () => {
    const stories = read("client/src/components/PersonalMatchmakingStories.tsx");
    expect(stories).not.toMatch(/AT​MOSPHERE|ATMOSPHERE|pm-atmosphere|couple-coffee|couple-cafe|צילומי אווירה|<figure/);
    expect(stories).toContain("publicProof.approvedTestimonials.useQuery");
    expect(stories).toContain("ApprovedPortrait");
  });
});

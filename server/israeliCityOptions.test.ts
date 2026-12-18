import { describe, expect, it } from "vitest";
import { ISRAELI_CITY_OPTIONS } from "../shared/israeliCityOptions";
import { CBS_LOCALITY_REGION_ROWS } from "../shared/israeliLocalityRegions";
import { getIsraeliSearchRegion } from "../shared/israeliSearchRegions";

// Snapshot of the existing registration/questionnaire choices, before adding
// Gan HaDarom. Preserve legacy spellings and their relative Hebrew sort order.
const LEGACY_CHOICES = [
  "תל אביב", "יפו", "רמת גן", "גבעתיים", "בני ברק",
  "בת ים", "חולון", "אור יהודה", "אזור", "בני עיש",
  "גבעת שמואל", "רמת השרון", "קריית אונו",
  "ראשון לציון", "פתח תקווה", "רחובות", "הרצליה", "רעננה",
  "כפר סבא", "הוד השרון", "ראש העין", "לוד", "רמלה",
  "נס ציונה", "יבנה", "גן יבנה", "נתניה", "שוהם", "הדרום", "חריש",
  "חדרה", "פרדס חנה", "בנימינה", "זכרון יעקב", "קיסריה", "עמק חפר",
  "ירושלים", "מודיעין", "מודיעין מכבים רעות", "בית שמש",
  "ביתר", "מעלה אדומים", "מעלה החמישה", "קריית מלאכי", "אלעד מנשה",
  "חיפה", "קריית אתא", "קריית ביאליק", "קריית ים", "קריית מוצקין",
  "נשר", "טירת הכרמל", "זיכרון יעקב", "באקה אלגרבייה", "אום אלפחם",
  "עכו", "נהריה", "קריית שמונה", "צפת", "טבריה",
  "מגדל", "יקנעם", "אופק", "בית שאן", "ראש פינה", "קריית ימק",
  "אשדוד", "אשקלון", "באר שבע", "אילת", "עפולה",
  "קריית גת", "דימונה", "נתיבות", "שדרות", "אופקים",
  "רהט", "לקיה", "ערד", "מיתר ביקע", "העמק הגדול", "מגדל העמק",
  "אריאל", "מאלה אדומים", "עפרה", "ביתאל", "אלקנה",
].sort((a, b) => a.localeCompare(b, "he"));

describe("Israeli city choices: Gan HaDarom", () => {
  it("adds the exact Hebrew choice once without removing, renaming or reordering existing choices", () => {
    expect(ISRAELI_CITY_OPTIONS.filter(city => city === "גן הדרום")).toHaveLength(1);
    expect(ISRAELI_CITY_OPTIONS.filter(city => city !== "גן הדרום")).toEqual(LEGACY_CHOICES);
    expect(ISRAELI_CITY_OPTIONS).toEqual([...LEGACY_CHOICES, "גן הדרום"].sort((a, b) => a.localeCompare(b, "he")));
    expect(new Set(ISRAELI_CITY_OPTIONS).size).toBe(ISRAELI_CITY_OPTIONS.length);
    expect(ISRAELI_CITY_OPTIONS).not.toContain("");
  });

  it("uses the existing official locality and district-4 center classification, not the word הדרום", () => {
    expect(CBS_LOCALITY_REGION_ROWS.find(([code]) => code === 1072)).toEqual([
      1072, "גן הדרום", 4, "GAN HADAROM", "Gan HaDarom",
    ]);
    expect(getIsraeliSearchRegion("גן הדרום")).toBe("center");
    expect(getIsraeliSearchRegion("Gan HaDarom")).toBe("center");
    expect(getIsraeliSearchRegion("")).toBeNull();
    expect(getIsraeliSearchRegion("SYNTHETIC_UNKNOWN_CITY")).toBeNull();
  });
});
